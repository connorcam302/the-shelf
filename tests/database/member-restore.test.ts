import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import pg from 'pg';
import { eq, sql } from 'drizzle-orm';
import { loadEnvConfig } from '@next/env';
import { assignments, recentPairings } from '../../src/db/schema';
import { migrate } from '../../scripts/database/migrate.mjs';
import { grantAdmin } from '../../scripts/database/grant-admin.mjs';
import { pruneAuthUsers } from '../../scripts/database/prune-auth-users.mjs';
import { closeDatabase, withActor } from '../../src/server/database';
import { acceptInvitation, getClubSnapshot, openRound, resolveSessionMember } from '../../src/server/club-membership';
import { getClubHistory } from '../../src/server/club-history';
import { addShelfItem, createRound, drawType, rejectAssignment, setDrawParticipation } from '../../src/server/club-repository';
import { createAdminInvitation, createAdminMember, createAdminMemberInvitation, getAdminSnapshot, linkAdminMember, removeAdminMember,
  restoreAdminMember } from '../../src/server/admin-repository';

loadEnvConfig(process.cwd());

const game = (title: string) => ({ title, mediaType: 'game' as const, cover: '', platforms: ['PC'], hours: 5, note: 'Worth it.', color: '#405b4e' });
const later = (days: number) => new Date(Date.now() + days * 86400000).toISOString();
const pairs = (rows: { recipientId: string; contributorId: string }[]) => rows.map(row => `${row.recipientId}<${row.contributorId}`).sort();

test('restoring removed members, reveal privacy for organizers, pruning sign-ins (013)', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL && process.env.DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.notEqual(process.env.NODE_ENV, 'production');
  const previousUrl = process.env.DATABASE_URL;
  const name = `game_shelf_restore_test_${randomUUID().replaceAll('-', '')}`;
  const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL);
  const runtimeUrl = new URL(previousUrl);
  const admin = new pg.Client({ connectionString: ownerUrl.toString() });
  await admin.connect();
  let owner: pg.Client | undefined;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    ownerUrl.pathname = runtimeUrl.pathname = `/${name}`;
    await migrate(ownerUrl.toString(), { quiet: true });
    process.env.DATABASE_URL = runtimeUrl.toString();
    owner = new pg.Client({ connectionString: ownerUrl.toString() });
    await owner.connect();
    const db = owner;

    async function signIn(subject: string, displayName: string) {
      const authId = `auth-${subject}`;
      await db.query(`INSERT INTO game_shelf_auth."user" (id, name, email, "emailVerified") VALUES ($1,$2,$3,true) ON CONFLICT (id) DO NOTHING`,
        [authId, displayName, `${subject}@example.test`]);
      await db.query(`INSERT INTO game_shelf_auth.account (id,"accountId","providerId","userId") VALUES ($1,$2,'google',$3)
        ON CONFLICT ("providerId","accountId") DO NOTHING`, [randomUUID(), subject, authId]);
      const token = randomBytes(32).toString('base64url');
      await db.query('INSERT INTO game_shelf_auth.session (id, token, "userId", "expiresAt") VALUES ($1,$2,$3,$4)',
        [randomUUID(), token, authId, new Date(Date.now() + 3600_000)]);
      return token;
    }

    // Alice: organizer and administrator. Bob, Carol and Dave join by invitation.
    const { stdout } = await promisify(execFile)(process.execPath, ['scripts/database/invite-organizer.mjs', '--club-name', 'Restore club'], {
      cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', MIGRATION_DATABASE_URL: ownerUrl.toString() },
    });
    const aliceSession = await signIn('alice', 'Alice Admin');
    assert.equal(await acceptInvitation(aliceSession, stdout.match(/#([A-Za-z0-9_-]{43})/)![1], ['PC']), 'accepted');
    await grantAdmin(ownerUrl.toString(), 'alice@example.test');
    const alice = (await resolveSessionMember(aliceSession))!;
    const { rows: [club] } = await db.query('SELECT id FROM game_shelf.clubs');
    const sessions: Record<string, string> = {};
    const ids: Record<string, string> = {};
    for (const person of ['bob', 'carol', 'dave']) {
      sessions[person] = await signIn(person, person[0].toUpperCase() + person.slice(1));
      const token = await createAdminInvitation(aliceSession, { clubId: club.id, role: 'member', days: 7 });
      assert.equal(await acceptInvitation(sessions[person], token, ['PC']), 'accepted');
      ids[person] = (await resolveSessionMember(sessions[person]))!;
    }
    const { bob, carol, dave } = ids;
    const label: Record<string, string> = { [alice]: 'alice', [bob]: 'bob', [carol]: 'carol' };
    const named = (rows: { recipientId: string; contributorId: string }[]) =>
      pairs(rows.map(row => ({ recipientId: label[row.recipientId], contributorId: label[row.contributorId] })));
    for (const [member, prefix] of [[alice, 'Alpha'], [bob, 'Bravo'], [carol, 'Charlie'], [dave, 'Delta']] as const) {
      for (const n of [1, 2, 3]) await addShelfItem(member, game(`${prefix} ${n}`));
    }

    // Month 1: Alice, Bob and Carol, drawn but not revealed.
    const year = new Date().getUTCFullYear() + 5;
    const round1 = await createRound(alice, club.id, { month: `${year}-01-01`, title: 'Month one', perMember: { game: 1 }, submissionDeadline: later(1), revealAt: later(3) });
    for (const member of [alice, bob, carol]) await setDrawParticipation(member, 'game', true);
    const first = named((await drawType(alice, 'game')).assignments);
    const { rows: [draw1] } = await db.query(`SELECT id FROM game_shelf.draws WHERE round_id = $1 AND media_type = 'game'`, [round1.id]);

    await t.test('organizers no longer read assignments before the reveal', async () => {
      assert.equal((await withActor(alice, tx => tx.select().from(assignments))).length, 0, 'the organizer sees none');
      assert.equal((await withActor(bob, tx => tx.select().from(assignments))).length, 0);
      assert.equal((await withActor(alice, tx => tx.select().from(recentPairings))).length, 0);
      assert.deepEqual((await getClubSnapshot(alice)).assignments, []);
      // The admin desk still counts them (a definer function), without naming anyone.
      assert.equal((await getAdminSnapshot(aliceSession)).rounds.find(round => round.id === round1.id)?.assignmentCount, 3);
    });

    // Month 2 opens after month 1's deadline, before its reveal; joining closes before the draw.
    await db.query(`UPDATE game_shelf.rounds SET submission_deadline = now() - interval '1 minute' WHERE id = $1`, [round1.id]);
    await openRound(alice, { month: `${year}-02`, submissionDeadline: later(1), revealAt: later(2), perMember: { game: 1 } });
    for (const member of [alice, bob, carol]) await setDrawParticipation(member, 'game', true);
    const { rows: [round2] } = await db.query('SELECT id FROM game_shelf.rounds WHERE club_id = $1 AND month = $2', [club.id, `${year}-02-01`]);
    const { rows: [draw2] } = await db.query(`SELECT id FROM game_shelf.draws WHERE round_id = $1 AND media_type = 'game'`, [round2.id]);
    await db.query(`UPDATE game_shelf.rounds SET submission_deadline = now() - interval '1 minute' WHERE id = $1`, [round2.id]);

    await t.test('the organizer’s draw still avoids unrevealed recent pairings after the deadline', async () => {
      const history = (actor: string) => withActor(actor, async tx => (await tx.execute(
        sql`SELECT recipient_id FROM game_shelf_private.draw_pairing_history(${draw2.id})`)).rows);
      assert.equal((await history(alice)).length, 3, 'organizers get the club’s history until the draw is run');
      assert.deepEqual(await history(bob), [], 'members only while joining is open');
      const second = await drawType(alice, 'game');
      assert.deepEqual(second.repeatedPairings, []);
      assert.notDeepEqual(named(second.assignments), first);
      assert.deepEqual(await history(alice), [], 'nothing once the draw has been run');
    });

    // Both months are revealed.
    await db.query(`UPDATE game_shelf.rounds SET reveal_at = now() - interval '1 second' WHERE club_id = $1`, [club.id]);

    await t.test('after the reveal organizers read the club’s assignments, members their own; swaps and history work', async () => {
      const forAlice = await withActor(alice, tx => tx.select().from(assignments).where(eq(assignments.drawId, draw2.id)));
      assert.equal(forAlice.length, 3);
      const forBob = await withActor(bob, tx => tx.select().from(assignments).where(eq(assignments.drawId, draw2.id)));
      assert.deepEqual(forBob.map(row => row.recipientId), [bob]);
      const before = forBob[0].pickId;
      assert.notEqual(await rejectAssignment(bob, forBob[0].id), before, 'a recipient can still swap');
      const history = await getClubHistory(alice);
      assert.deepEqual(named(history.rounds.find(round => round.id === round1.id)!.draws.find(draw => draw.id === draw1.id)!.assignments), first);
    });

    await t.test('only administrators restore, and only former members', async () => {
      await removeAdminMember(aliceSession, { clubId: club.id, memberId: carol });
      const desk = await getAdminSnapshot(aliceSession);
      const former = desk.formerMembers.find(member => member.id === carol);
      assert.ok(former && former.leftAt && former.accountId === null, 'listed as a former member, sign-in unlinked');
      assert.ok(!desk.members.some(member => member.id === carol));
      await assert.rejects(restoreAdminMember(sessions.bob, { clubId: club.id, memberId: carol }), /Administrator access/);
      await assert.rejects(restoreAdminMember(aliceSession, { clubId: club.id, memberId: bob }), /already a current member/);
      await assert.rejects(restoreAdminMember(aliceSession, { clubId: club.id, memberId: randomUUID() }), /not found/);
      const runtime = new pg.Client({ connectionString: runtimeUrl.toString() });
      await runtime.connect();
      try {
        await assert.rejects(runtime.query('SELECT game_shelf_private.admin_restore_member($1, $2, $3)', ['', club.id, carol]), /Administrator access/);
        await assert.rejects(runtime.query('UPDATE game_shelf.memberships SET left_at = NULL'), /permission denied/);
        await assert.rejects(runtime.query('SELECT for_user_id FROM game_shelf.invitations'), /permission denied/);
      } finally { await runtime.end(); }
    });

    await t.test('a restored member keeps their record; access returns once their account is linked again', async () => {
      assert.equal(await restoreAdminMember(aliceSession, { clubId: club.id, memberId: carol }), false, 'no linked account');
      await assert.rejects(restoreAdminMember(aliceSession, { clubId: club.id, memberId: carol }), /already a current member/);
      assert.equal(await resolveSessionMember(sessions.carol), null, 'not until a Google account is linked');
      const desk = await getAdminSnapshot(aliceSession);
      assert.ok(desk.members.some(member => member.id === carol && member.accountId === null));
      assert.ok(!desk.formerMembers.some(member => member.id === carol));

      await linkAdminMember(aliceSession, carol, 'carol');
      assert.equal(await resolveSessionMember(sessions.carol), carol, 'the same club user as before');
      const snapshot = await getClubSnapshot(carol);
      assert.ok(snapshot.members.some(member => member.id === carol));
      assert.ok(!snapshot.formerMembers?.some(member => member.id === carol));
      assert.equal(snapshot.shelves.filter(item => item.contributorId === carol).length, 3, 'her shelf is back');
      const history = await getClubHistory(carol);
      const past = history.rounds.find(round => round.id === round1.id)!.draws.find(draw => draw.id === draw1.id)!;
      assert.ok(past.assignments.some(entry => entry.recipientId === carol), 'her past months are intact');
      assert.equal((await withActor(carol, tx => tx.select().from(assignments).where(eq(assignments.drawId, draw2.id)))).length, 1,
        'she reads her own revealed assignment again');
    });

    const ginaSession = await signIn('gina', 'Gina Elsewhere');
    await t.test('a sign-in link ties a Google account to the existing member and restores them', async () => {
      // Gina belongs to another club, so her Google account is linked to a different club user.
      const { rows: [other] } = await db.query(`INSERT INTO game_shelf.clubs (name) VALUES ('Other club') RETURNING id`);
      const { rows: [gina] } = await db.query(`INSERT INTO game_shelf.users (display_name, initials, platforms) VALUES ('Gina', 'G', '{PC}') RETURNING id`);
      await db.query(`INSERT INTO game_shelf.memberships (club_id, user_id, role) VALUES ($1, $2, 'member')`, [other.id, gina.id]);
      await db.query(`INSERT INTO game_shelf_private.identities (provider, subject, user_id) VALUES ('google', 'gina', $1)`, [gina.id]);

      await removeAdminMember(aliceSession, { clubId: club.id, memberId: dave });
      assert.equal(await resolveSessionMember(sessions.dave), null);
      await assert.rejects(createAdminMemberInvitation(sessions.bob, { clubId: club.id, memberId: dave, days: 7 }), /Administrator access/);
      await assert.rejects(createAdminMemberInvitation(aliceSession, { clubId: club.id, memberId: bob, days: 7 }), /already have a linked Google account/);
      await assert.rejects(createAdminMemberInvitation(aliceSession, { clubId: club.id, memberId: dave, days: 31 }), /between 1 and 30 days/);
      const token = await createAdminMemberInvitation(aliceSession, { clubId: club.id, memberId: dave, days: 7 });
      const { rows: [stored] } = await db.query('SELECT role, for_user_id FROM game_shelf.invitations WHERE for_user_id = $1', [dave]);
      assert.deepEqual(stored, { role: 'member', for_user_id: dave });
      assert.equal((await getAdminSnapshot(aliceSession)).invitations.find(invitation => invitation.forUserId === dave)?.acceptedAt, null);

      assert.equal(await acceptInvitation(ginaSession, token, ['PC']), 'wrong_account');
      assert.equal(await acceptInvitation(sessions.bob, token, ['PC']), 'already_member');
      assert.equal(await acceptInvitation(sessions.dave, token, ['Switch']), 'accepted');
      assert.equal(await resolveSessionMember(sessions.dave), dave, 'the same club user, history and all');
      const { rows: [membership] } = await db.query('SELECT left_at FROM game_shelf.memberships WHERE club_id = $1 AND user_id = $2', [club.id, dave]);
      assert.equal(membership.left_at, null);
      const { rows: [profile] } = await db.query('SELECT platforms FROM game_shelf.users WHERE id = $1', [dave]);
      assert.deepEqual(profile.platforms, ['PC'], 'their saved platforms are kept');
      assert.equal(await acceptInvitation(sessions.dave, token, ['PC']), 'already_member');
      assert.equal((await getClubSnapshot(dave)).shelves.filter(item => item.contributorId === dave).length, 3);
    });

    await t.test('removing a member revokes their pending sign-in link', async () => {
      await createAdminMember(aliceSession, { clubId: club.id, displayName: 'Hal', initials: 'H', platforms: ['PC'], role: 'member' });
      const { rows: [hal] } = await db.query(`SELECT id FROM game_shelf.users WHERE display_name = 'Hal'`);
      const token = await createAdminMemberInvitation(aliceSession, { clubId: club.id, memberId: hal.id, days: 7 });
      await removeAdminMember(aliceSession, { clubId: club.id, memberId: hal.id });
      const halSession = await signIn('hal', 'Hal');
      assert.equal(await acceptInvitation(halSession, token, ['PC']), 'invalid');
      assert.equal(await resolveSessionMember(halSession), null);
    });

    await t.test('pruning deletes only old sign-ins that never joined', async () => {
      const outsideAdmin = await signIn('outside-admin', 'Olga Outside');
      await grantAdmin(ownerUrl.toString(), 'outside-admin@example.test');
      assert.ok(outsideAdmin);
      await signIn('stranger', 'Old Stranger');
      await signIn('newcomer', 'New Visitor');
      await signIn('lurker', 'Old But Active');
      // Everyone signed up 40 days ago except the newcomer; only the lurker has used a session since.
      await db.query(`UPDATE game_shelf_auth."user" SET "createdAt" = now() - interval '40 days' WHERE id <> 'auth-newcomer'`);
      await db.query(`UPDATE game_shelf_auth.session SET "createdAt" = now() - interval '40 days', "updatedAt" = now() - interval '40 days'
        WHERE "userId" <> 'auth-lurker'`);
      const users = async () => (await db.query('SELECT id FROM game_shelf_auth."user" ORDER BY id')).rows.map(row => row.id);
      const everyone = await users();

      // Hal never linked an account (his link was revoked) and Gina is linked in another club.
      const expected = { users: 2, accounts: 2, sessions: 2 };
      assert.deepEqual(await pruneAuthUsers(ownerUrl.toString(), { dryRun: true }), expected);
      assert.deepEqual(await users(), everyone, 'a dry run deletes nothing');
      const { stdout: dry } = await promisify(execFile)(process.execPath, ['scripts/database/prune-auth-users.mjs', '--dry-run'], {
        cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', MIGRATION_DATABASE_URL: ownerUrl.toString() },
      });
      assert.match(dry, /Dry run: would delete 2 sign-ins that never joined \(older than 30 days\): 2 accounts, 2 sessions\./);
      assert.deepEqual(await pruneAuthUsers(ownerUrl.toString(), { days: 41, dryRun: true }), { users: 0, accounts: 0, sessions: 0 });
      await assert.rejects(pruneAuthUsers(ownerUrl.toString(), { days: 0 }), /--days/);

      assert.deepEqual(await pruneAuthUsers(ownerUrl.toString()), expected);
      const left = await users();
      assert.deepEqual(everyone.filter(id => !left.includes(id)).sort(), ['auth-hal', 'auth-stranger']);
      for (const kept of ['auth-alice', 'auth-bob', 'auth-carol', 'auth-dave', 'auth-gina', 'auth-outside-admin', 'auth-newcomer', 'auth-lurker']) {
        assert.ok(left.includes(kept), kept);
      }
      assert.equal((await db.query(`SELECT count(*)::int AS n FROM game_shelf_auth.account WHERE "userId" IN ('auth-hal', 'auth-stranger')`)).rows[0].n, 0);
      assert.equal(await resolveSessionMember(sessions.bob), bob, 'members keep their sessions');
      assert.deepEqual(await pruneAuthUsers(ownerUrl.toString()), { users: 0, accounts: 0, sessions: 0 });
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

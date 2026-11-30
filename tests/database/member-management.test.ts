import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import pg from 'pg';
import { eq, sql } from 'drizzle-orm';
import { loadEnvConfig } from '@next/env';
import { shelfItems, users } from '../../src/db/schema';
import { migrate } from '../../scripts/database/migrate.mjs';
import { grantAdmin } from '../../scripts/database/grant-admin.mjs';
import { closeDatabase, withActor } from '../../src/server/database';
import { acceptInvitation, createInvitation, getClubSnapshot, openRound, resolveSessionMember } from '../../src/server/club-membership';
import { getClubHistory } from '../../src/server/club-history';
import { addShelfItem, createRound, drawType, saveReview, setClubPairingWindow, setDrawParticipation, setOwnPlatforms,
  updateProgress } from '../../src/server/club-repository';
import { createAdminInvitation, getAdminSnapshot, removeAdminMember, updateAdminMember } from '../../src/server/admin-repository';

loadEnvConfig(process.cwd());

const game = (title: string, platforms: string[]) => ({ title, mediaType: 'game' as const, cover: '', platforms, hours: 5, note: 'Worth it.', color: '#405b4e' });
const later = (days: number) => new Date(Date.now() + days * 86400000).toISOString();

test('member management: own platforms, removing members, the pairing window', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL && process.env.DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.notEqual(process.env.NODE_ENV, 'production');
  const previousUrl = process.env.DATABASE_URL;
  const name = `game_shelf_members_test_${randomUUID().replaceAll('-', '')}`;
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
    const { stdout } = await promisify(execFile)(process.execPath, ['scripts/database/invite-organizer.mjs', '--club-name', 'Members club'], {
      cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', MIGRATION_DATABASE_URL: ownerUrl.toString() },
    });
    const aliceSession = await signIn('alice', 'Alice Admin');
    assert.equal(await acceptInvitation(aliceSession, stdout.match(/#([A-Za-z0-9_-]{43})/)![1], ['PC', 'Switch']), 'accepted');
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

    // Shelves: Alice and Carol each have a PC-only and a Switch-only game; Bob and Dave a PC game.
    for (const [member, items] of [[alice, [game('Alpha PC', ['PC']), game('Alpha Switch', ['Switch'])]],
      [carol, [game('Carol PC', ['PC']), game('Carol Switch', ['Switch'])]], [bob, [game('Bob PC', ['PC'])]], [dave, [game('Dave PC', ['PC'])]]] as const) {
      for (const item of items) await addShelfItem(member, item);
    }

    // Month 1: Alice, Bob and Carol, drawn and revealed; Bob finishes and reviews his game.
    const year = new Date().getUTCFullYear() + 4;
    const round1 = await createRound(alice, club.id, { month: `${year}-01-01`, title: 'Month one', perMember: { game: 1 }, submissionDeadline: later(1), revealAt: later(2) });
    for (const member of [alice, bob, carol]) await setDrawParticipation(member, 'game', true);
    await drawType(alice, 'game');
    await db.query(`UPDATE game_shelf.rounds SET submission_deadline = now() - interval '2 days', reveal_at = now() - interval '1 day' WHERE id = $1`, [round1.id]);
    const { rows: [bobsPast] } = await db.query('SELECT id FROM game_shelf.assignments WHERE round_id = $1 AND recipient_id = $2', [round1.id, bob]);
    await updateProgress(bob, bobsPast.id, 'Finished');
    await saveReview(bob, bobsPast.id, { rating: 4, body: 'Lovely.', amount: 'finished', hoursPlayed: 6, recommend: true, spoiler: false });

    // Month 2: everyone joins the game draw, one item each.
    await openRound(alice, { month: `${year}-02`, submissionDeadline: later(1), revealAt: later(2), perMember: { game: 1 } });
    for (const member of [alice, bob, carol, dave]) await setDrawParticipation(member, 'game', true);
    const { rows: [round2] } = await db.query('SELECT id FROM game_shelf.rounds WHERE club_id = $1 AND month = $2', [club.id, `${year}-02-01`]);
    const { rows: [gameDraw] } = await db.query(`SELECT id FROM game_shelf.draws WHERE round_id = $1 AND media_type = 'game'`, [round2.id]);
    const picks = async () => (await db.query('SELECT contributor_id, platforms FROM game_shelf.draw_picks WHERE draw_id = $1', [gameDraw.id])).rows as { contributor_id: string; platforms: string[] }[];

    await t.test('members change their own platforms; at least one is required; open draws are reshuffled for them', async () => {
      await assert.rejects(setOwnPlatforms(bob, []), /at least one platform/);
      await assert.rejects(setOwnPlatforms(bob, ['Dreamcast']), /valid platforms/);
      // Bob can now only play Switch games: someone else must offer one on the communal shelf.
      await setOwnPlatforms(bob, ['Switch', 'Switch']);
      const [row] = await withActor(bob, tx => tx.select({ platforms: users.platforms }).from(users).where(eq(users.id, bob)));
      assert.deepEqual(row.platforms, ['Switch']);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        // Re-selection is random; whatever it picks, Bob is always offered a Switch game.
        await setOwnPlatforms(bob, ['Switch']);
        assert.ok((await picks()).some(pick => pick.contributor_id !== bob && pick.platforms.includes('Switch')));
      }
      // The runtime can't write platforms (or anyone's profile) directly.
      await assert.rejects(withActor(bob, tx => tx.update(users).set({ platforms: ['PC'] }).where(eq(users.id, bob))), /permission denied/);
      await assert.rejects(withActor(randomUUID(), tx => tx.execute(sql`SELECT game_shelf_private.set_own_platforms(ARRAY['PC'])`)), /not a member/);
    });

    await t.test('only organizers set the pairing window, between 0 and 24', async () => {
      await assert.rejects(setClubPairingWindow(bob, 2), /Only this club’s organizer/);
      await assert.rejects(setClubPairingWindow(alice, 25), /between 0 and 24/);
      await setClubPairingWindow(alice, 5);
      assert.equal((await getClubSnapshot(bob)).club.pairingHistoryRounds, 5);
    });

    // Joining closes; the organizer hasn't run the draw yet.
    await db.query(`UPDATE game_shelf.rounds SET submission_deadline = now() - interval '1 minute' WHERE id = $1`, [round2.id]);

    await t.test('platforms are locked while a closed game draw waits to be run', async () => {
      await assert.rejects(setOwnPlatforms(bob, ['PC']), /platforms are locked/);
    });

    // Carol becomes an organizer and creates an invitation that nobody has used yet.
    await updateAdminMember(aliceSession, { clubId: club.id, memberId: carol, displayName: 'Carol', initials: 'C', platforms: ['PC'], role: 'organizer' });
    await createInvitation(carol);
    const outsideAdmin = await signIn('outside-admin', 'Olga Outside');
    await grantAdmin(ownerUrl.toString(), 'outside-admin@example.test');

    await t.test('only administrators remove members, never themselves or the last organizer', async () => {
      await assert.rejects(removeAdminMember(sessions.bob, { clubId: club.id, memberId: dave }), /Administrator access/);
      await assert.rejects(removeAdminMember(aliceSession, { clubId: club.id, memberId: alice }), /remove yourself/);
      const runtime = new pg.Client({ connectionString: runtimeUrl.toString() });
      await runtime.connect();
      try {
        await assert.rejects(runtime.query('UPDATE game_shelf.memberships SET left_at = now()'), /permission denied/);
        await assert.rejects(runtime.query('SELECT game_shelf_private.apply_draw_picks($1, $2)', [gameDraw.id, '{}']), /permission denied/);
      } finally { await runtime.end(); }
    });

    await t.test('removing a member ends all their access but keeps their history', async () => {
      // An administrator outside the club removes Carol, after the draw's deadline.
      await removeAdminMember(outsideAdmin, { clubId: club.id, memberId: carol });
      await assert.rejects(removeAdminMember(outsideAdmin, { clubId: club.id, memberId: carol }), /not found/);
      await assert.rejects(removeAdminMember(outsideAdmin, { clubId: club.id, memberId: alice }), /at least one organizer/);

      assert.equal(await resolveSessionMember(sessions.carol), null, 'her session no longer resolves to a member');
      assert.equal((await db.query('SELECT count(*)::int AS n FROM game_shelf_private.identities WHERE user_id = $1', [carol])).rows[0].n, 0);
      await assert.rejects(getClubSnapshot(carol), /not a member/);
      await assert.rejects(getClubHistory(carol), /not a member/);
      assert.deepEqual(await withActor(carol, tx => tx.select().from(shelfItems)), [], 'row-level security hides everything');
      assert.deepEqual((await withActor(carol, tx => tx.execute(sql`SELECT * FROM game_shelf.draw_picks`))).rows, []);
      assert.deepEqual((await withActor(carol, tx => tx.execute(sql`SELECT id FROM game_shelf_private.past_assignments(${`{${gameDraw.id}}`}::uuid[])`))).rows, []);
      await assert.rejects(setOwnPlatforms(carol, ['PC']), /not a member/);
      await assert.rejects(createInvitation(carol), /not a member/);
      const { rows: invitations } = await db.query('SELECT revoked_at FROM game_shelf.invitations WHERE created_by = $1', [carol]);
      assert.ok(invitations.length === 1 && invitations[0].revoked_at, 'her pending invitation is revoked');

      // The open draw no longer has her, and its shelf was re-selected for the others.
      const { rows: participants } = await db.query('SELECT user_id FROM game_shelf.draw_participants WHERE draw_id = $1', [gameDraw.id]);
      assert.deepEqual(participants.map(row => row.user_id).sort(), [alice, bob, dave].sort());
      const shelf = await picks();
      assert.equal(shelf.length, 3);
      assert.ok(!shelf.some(pick => pick.contributor_id === carol));
      assert.ok(shelf.some(pick => pick.contributor_id !== bob && pick.platforms.includes('Switch')));

      // Current members: she is a former member, named only for history.
      const snapshot = await getClubSnapshot(bob);
      assert.ok(!snapshot.members.some(member => member.id === carol));
      assert.deepEqual(snapshot.formerMembers?.map(member => member.name), ['Carol']);
      assert.ok(!snapshot.shelves.some(item => item.contributorId === carol));
      const desk = await getAdminSnapshot(aliceSession);
      assert.ok(!desk.members.some(member => member.id === carol));
      assert.equal(desk.clubs[0].memberCount, 3);
      assert.equal(desk.members.find(member => member.id === alice)?.isSelf, true);

      // Month 1 still reads as it was, with her assignment and Bob's review.
      const history = await getClubHistory(bob);
      const past = history.rounds.find(round => round.id === round1.id)!.draws.find(draw => draw.mediaType === 'game')!;
      assert.equal(past.assignments.length, 3);
      assert.ok(past.assignments.some(entry => entry.recipientId === carol));
      assert.equal(past.reviews.length, 1);
    });

    await t.test('the reshuffled draw still runs, giving Bob a game he can play', async () => {
      const result = await drawType(alice, 'game');
      assert.equal(result.assignments.length, 3);
      const { rows: [mine] } = await db.query(`SELECT p.platforms FROM game_shelf.assignments a JOIN game_shelf.draw_picks p ON p.id = a.pick_id
        WHERE a.draw_id = $1 AND a.recipient_id = $2`, [gameDraw.id, bob]);
      assert.ok(mine.platforms.includes('Switch'));
    });

    await t.test('a removed member who is invited again joins as a new member', async () => {
      const token = await createAdminInvitation(aliceSession, { clubId: club.id, role: 'member', days: 7 });
      assert.equal(await acceptInvitation(sessions.carol, token, ['PC']), 'accepted');
      const again = await resolveSessionMember(sessions.carol);
      assert.ok(again && again !== carol);
      assert.equal((await getClubSnapshot(again!)).formerMembers?.length, 1);
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

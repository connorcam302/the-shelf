import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import pg from 'pg';
import { sql } from 'drizzle-orm';
import { loadEnvConfig } from '@next/env';
import { invitations, memberships } from '../../src/db/schema';
import { migrate } from '../../scripts/database/migrate.mjs';
import { DEFAULT_ROOM_DESIGN } from '../../src/lib/room-design';
import { closeDatabase, withActor } from '../../src/server/database';
import { addShelfItem, createDraw, drawType, saveRoomDesign, setDrawParticipation } from '../../src/server/club-repository';
import { acceptInvitation, createClub, createInvitation, getClubSnapshot, hashInvitationToken,
  getPersonalSnapshot, resolveSessionMember, resolveSessionPerson, revokeInvitation } from '../../src/server/club-membership';

loadEnvConfig(process.cwd());

test('invitations are the only path from a verified Google account to a club membership', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL && process.env.DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.notEqual(process.env.NODE_ENV, 'production');
  const previousUrl = process.env.DATABASE_URL;
  const name = `game_shelf_membership_test_${randomUUID().replaceAll('-', '')}`;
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

    /** A Better Auth user, Google account and database session, as the OAuth callback would create them. */
    async function signIn(subject: string, displayName: string, { verified = true, expiresIn = 3600 } = {}) {
      const authId = `auth-${subject}`;
      await owner!.query(`INSERT INTO game_shelf_auth."user" (id, name, email, "emailVerified") VALUES ($1,$2,$3,$4)
        ON CONFLICT (id) DO UPDATE SET "emailVerified" = EXCLUDED."emailVerified"`, [authId, displayName, `${subject}@example.test`, verified]);
      await owner!.query(`INSERT INTO game_shelf_auth.account (id,"accountId","providerId","userId") VALUES ($1,$2,'google',$3)
        ON CONFLICT ("providerId","accountId") DO NOTHING`, [randomUUID(), subject, authId]);
      const token = randomBytes(32).toString('base64url');
      await owner!.query('INSERT INTO game_shelf_auth.session (id, token, "userId", "expiresAt") VALUES ($1,$2,$3,$4)',
        [randomUUID(), token, authId, new Date(Date.now() + expiresIn * 1000)]);
      return token;
    }
    const bootstrap = async () => {
      const { stdout } = await promisify(execFile)(process.execPath, ['scripts/database/invite-organizer.mjs', '--club-name', 'Test club', '--origin', 'https://games.example'], {
        cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', MIGRATION_DATABASE_URL: ownerUrl.toString() },
      });
      const link = stdout.match(/https:\/\/games\.example\/invite#([A-Za-z0-9_-]{43})/);
      assert.ok(link, stdout);
      return link[1];
    };

    const organizerSession = await signIn('google-organizer', 'Olive Organizer');
    const memberSession = await signIn('google-member', 'Mo Member');
    const outsiderSession = await signIn('google-outsider', 'Otto Outsider');
    let organizerId = '', memberId = '', organizerToken = '';

    await t.test('a signed-in account without an invitation is not a member and cannot create one', async () => {
      assert.equal(await resolveSessionMember(outsiderSession), null);
      const runtime = new pg.Client({ connectionString: runtimeUrl.toString() });
      await runtime.connect();
      try {
        await assert.rejects(runtime.query("INSERT INTO game_shelf.users (display_name, initials) VALUES ('Self', 'S')"), /permission denied/);
        await assert.rejects(runtime.query('SELECT * FROM game_shelf_private.identities'), /permission denied/);
        await assert.rejects(runtime.query('SELECT game_shelf_private.session_identity($1)', [outsiderSession]), /permission denied/);
      } finally { await runtime.end(); }
    });

    await t.test('the owner bootstraps the first organizer with a hashed, single-use invitation', async () => {
      organizerToken = await bootstrap();
      const { rows } = await owner!.query('SELECT token_hash, role, created_by FROM game_shelf.invitations');
      assert.equal(rows.length, 1);
      assert.equal(rows[0].token_hash, hashInvitationToken(organizerToken));
      assert.notEqual(rows[0].token_hash, organizerToken);
      assert.equal(rows[0].role, 'organizer');
      assert.equal(rows[0].created_by, null);
      assert.equal(await resolveSessionMember(organizerSession), null);
      assert.equal(await acceptInvitation(organizerSession, organizerToken, ['PC', 'Switch']), 'accepted');
      organizerId = (await resolveSessionMember(organizerSession))!;
      assert.match(organizerId, /^[0-9a-f-]{36}$/);
      const snapshot = await getClubSnapshot(organizerId);
      assert.equal(snapshot.me.role, 'organizer');
      assert.equal(snapshot.club.name, 'Test club');
      assert.deepEqual(snapshot.members.map(member => [member.name, member.initials, member.platforms]), [['Olive Organizer', 'OO', ['PC', 'Switch']]]);
      assert.equal(snapshot.invitations?.[0].status, 'accepted');
      // A second bootstrap reuses the existing club instead of creating another.
      await bootstrap();
      assert.equal((await owner!.query('SELECT * FROM game_shelf.clubs')).rowCount, 1);
    });

    await t.test('an invitation cannot be reused by another account, and accepting twice is harmless', async () => {
      assert.equal(await acceptInvitation(outsiderSession, organizerToken, ['PC']), 'used');
      assert.equal(await resolveSessionMember(outsiderSession), null);
      assert.equal(await acceptInvitation(organizerSession, organizerToken, ['PC']), 'already_member');
      assert.equal((await owner!.query('SELECT * FROM game_shelf.memberships')).rowCount, 1);
    });

    await t.test('forged, expired and unverified sessions cannot accept invitations or act as members', async () => {
      const token = await createInvitation(organizerId);
      const expiredSession = await signIn('google-expired', 'Expired Session', { expiresIn: -60 });
      const unverifiedSession = await signIn('google-unverified', 'Unverified', { verified: false });
      for (const session of [randomBytes(32).toString('base64url'), expiredSession, unverifiedSession, organizerId]) {
        assert.equal(await acceptInvitation(session, token, ['PC']), 'unauthenticated');
      }
      assert.equal(await resolveSessionMember(expiredSession), null);
      // The organizer's member UUID is not a session token.
      assert.equal(await resolveSessionMember(organizerId), null);
      assert.equal(await acceptInvitation(memberSession, 'not-a-real-token', ['PC']), 'invalid');
      assert.equal(await acceptInvitation(memberSession, randomBytes(32).toString('base64url'), ['PC']), 'invalid');
      await assert.rejects(acceptInvitation(memberSession, token, ['Dreamcast']), /check constraint/);
      assert.equal(await resolveSessionMember(memberSession), null, 'A failed acceptance must roll back completely.');
    });

    await t.test('an organizer invites a member; concurrent acceptance of one link admits one account', async () => {
      const token = await createInvitation(organizerId);
      const rivalSession = await signIn('google-rival', 'Rival Account');
      const results = await Promise.all([acceptInvitation(memberSession, token, ['PlayStation']), acceptInvitation(rivalSession, token, ['PC'])]);
      assert.deepEqual([...results].sort(), ['accepted', 'used']);
      const winner = results[0] === 'accepted' ? memberSession : rivalSession;
      memberId = (await resolveSessionMember(winner))!;
      assert.ok(memberId);
      assert.equal(await resolveSessionMember(results[0] === 'accepted' ? rivalSession : memberSession), null);
      const snapshot = await getClubSnapshot(memberId);
      assert.equal(snapshot.me.role, 'member');
      assert.equal(snapshot.invitations, null, 'Members never see invitations.');
      assert.equal(snapshot.members.length, 2);
      if (winner !== memberSession) {
        // Keep the rest of the scenario on the expected member account.
        assert.equal(await acceptInvitation(memberSession, await createInvitation(organizerId), ['PlayStation']), 'accepted');
        memberId = (await resolveSessionMember(memberSession))!;
      }
    });

    await t.test('expired and revoked invitations are refused', async () => {
      const expired = randomBytes(32).toString('base64url');
      const { rows: [club] } = await owner!.query('SELECT id FROM game_shelf.clubs');
      await owner!.query(`INSERT INTO game_shelf.invitations (club_id, token_hash, created_by, created_at, expires_at)
        VALUES ($1, $2, $3, now() - interval '8 days', now() - interval '1 day')`, [club.id, hashInvitationToken(expired), organizerId]);
      assert.equal(await acceptInvitation(outsiderSession, expired, ['PC']), 'expired');
      const revoked = await createInvitation(organizerId);
      const { rows: [pending] } = await owner!.query('SELECT id FROM game_shelf.invitations WHERE token_hash=$1', [hashInvitationToken(revoked)]);
      await assert.rejects(revokeInvitation(memberId, pending.id), /unavailable/);
      await revokeInvitation(organizerId, pending.id);
      await assert.rejects(revokeInvitation(organizerId, pending.id), /unavailable/);
      assert.equal(await acceptInvitation(outsiderSession, revoked, ['PC']), 'invalid');
      assert.equal(await resolveSessionMember(outsiderSession), null);
      const statuses = (await getClubSnapshot(organizerId)).invitations!.map(invitation => invitation.status);
      assert.ok(statuses.includes('expired') && statuses.includes('revoked') && statuses.includes('accepted'));
    });

    await t.test('organizer-only operations are enforced by the server and again by row security', async () => {
      await assert.rejects(createInvitation(memberId), /Only an organizer/);
      const { rows: [club] } = await owner!.query('SELECT id FROM game_shelf.clubs');
      const forge = (actor: string, createdBy: string, role?: string) => withActor(actor, transaction => transaction.execute(role
        ? sql`INSERT INTO game_shelf.invitations (club_id, token_hash, created_by, expires_at, role) VALUES (${club.id}, ${'a'.repeat(64)}, ${createdBy}, now() + interval '1 day', ${role})`
        : sql`INSERT INTO game_shelf.invitations (club_id, token_hash, created_by, expires_at) VALUES (${club.id}, ${'a'.repeat(64)}, ${createdBy}, now() + interval '1 day')`));
      await assert.rejects(forge(memberId, memberId), /row-level security/);
      await assert.rejects(forge(memberId, organizerId), /row-level security/);
      await assert.rejects(forge(organizerId, memberId), /row-level security/);
      // Even organizers cannot mint organizer invitations, accept on someone's behalf, or promote anyone.
      await assert.rejects(forge(organizerId, organizerId, 'organizer'), /permission denied/);
      await assert.rejects(withActor(organizerId, transaction => transaction.update(invitations).set({ acceptedBy: memberId })), /permission denied/);
      await assert.rejects(withActor(organizerId, transaction => transaction.update(memberships).set({ role: 'organizer' })), /permission denied/);
      await assert.rejects(withActor(memberId, transaction => transaction.insert(memberships).values({ clubId: club.id, userId: memberId, role: 'organizer' })), /permission denied/);
      await assert.rejects(withActor(organizerId, transaction => transaction.execute(sql`SELECT token_hash FROM game_shelf.invitations`)), /permission denied/);
      await assert.rejects(createDraw(memberId, 'game'), /Only this club/);
      await assert.rejects(setDrawParticipation(memberId, 'game', true), /no open games draw/);
      await createDraw(organizerId, 'game');
      // This draw is about membership, not shelf size: one game each is enough here.
      await owner!.query('UPDATE game_shelf.clubs SET min_shelf_items = 1');
      await assert.rejects(createDraw(organizerId, 'game'), /already open/);
      const game = (title: string, platforms: string[]) => ({ title, cover: '', platforms, hours: 5, note: 'Worth it.', color: '#405b4e' });
      await addShelfItem(organizerId, game('Shared on PlayStation', ['PlayStation']));
      await addShelfItem(memberId, game('Shared on Switch', ['Switch', 'PC']));
      await setDrawParticipation(organizerId, 'game', true);
      await setDrawParticipation(memberId, 'game', true);
      await assert.rejects(drawType(memberId, 'game'), /Only this club/);
      await drawType(organizerId, 'game');
      const after = await getClubSnapshot(memberId);
      const drawn = after.draws.find(draw => draw.mediaType === 'game')!;
      assert.equal(drawn.status, 'drawn');
      const mine = after.assignments.find(assignment => assignment.mediaType === 'game');
      assert.equal(mine?.contributorId, organizerId, 'the assignment is readable as soon as the draw starts');
      assert.equal(drawn.picks.find(pick => pick.id === mine?.gameId)?.title, 'Shared on PlayStation');
      assert.ok((await getClubSnapshot(organizerId)).assignments.every(assignment => assignment.id !== mine?.id), 'nobody else sees it');
      await createDraw(organizerId, 'game');
      const next = await getClubSnapshot(memberId);
      assert.deepEqual(next.draws.map(draw => [draw.mediaType, draw.status, draw.perMember]), [['game', 'open', 5], ['game', 'drawn', 5]],
        'the started draw stays until the next starts');
      assert.equal(next.assignments[0]?.id, mine?.id);
    });

    await t.test('someone not in a club yet has their own shelves and room, and keeps them when they join', async () => {
      const design = { ...DEFAULT_ROOM_DESIGN, palette: { ...DEFAULT_ROOM_DESIGN.palette, floor: '#123456' } };
      const newcomerSession = await signIn('google-newcomer', 'Nell Newcomer');
      assert.equal(await resolveSessionMember(newcomerSession), null, 'a person is not a member');
      const personId = (await resolveSessionPerson(newcomerSession))!;
      assert.ok(personId);
      assert.equal(await resolveSessionPerson(newcomerSession), personId, 'the same user every time');
      assert.equal(await resolveSessionPerson('forged-session'), null);
      await Promise.all([resolveSessionPerson(newcomerSession), resolveSessionPerson(newcomerSession)]);
      assert.equal((await owner!.query("SELECT count(*)::int AS n FROM game_shelf_private.identities WHERE subject = 'google-newcomer'")).rows[0].n, 1);

      await addShelfItem(personId, { title: 'Celeste', cover: '', platforms: ['PC'], hours: 12, note: 'Climb it.', color: '#405b4e' });
      await saveRoomDesign(personId, design);
      const mine = await getPersonalSnapshot(personId);
      assert.deepEqual(mine.members.map(member => member.id), [personId]);
      assert.deepEqual(mine.shelves.map(item => item.title), ['Celeste']);
      assert.deepEqual(mine.rooms[personId], design);
      assert.equal((await getClubSnapshot(organizerId)).shelves.some(item => item.contributorId === personId), false, 'clubs can’t see a non-member’s shelves');
      await assert.rejects(getClubSnapshot(personId), /not a member/);
      await assert.rejects(setDrawParticipation(personId, 'game', true), /not a member/);

      assert.equal(await acceptInvitation(newcomerSession, await createInvitation(organizerId), ['Switch']), 'accepted');
      assert.equal(await resolveSessionMember(newcomerSession), personId, 'joining keeps the same user');
      const club = await getClubSnapshot(organizerId);
      assert.deepEqual(club.rooms[personId], design, 'the club sees the room they made before joining');
      assert.deepEqual(club.shelves.filter(item => item.contributorId === personId).map(item => item.title), ['Celeste']);
      assert.deepEqual(club.members.find(member => member.id === personId)?.platforms, ['Switch'], 'platforms come from the invitation');

      // Removed from every club, they keep the same shelves and room.
      await owner!.query('DELETE FROM game_shelf.memberships WHERE user_id=$1', [personId]);
      assert.equal(await resolveSessionPerson(newcomerSession), personId);
      assert.deepEqual((await getPersonalSnapshot(personId)).shelves.map(item => item.title), ['Celeste']);
    });

    await t.test('removing a membership immediately removes access, even with a live session', async () => {
      const leaverSession = await signIn('google-leaver', 'Lee Leaver');
      assert.equal(await acceptInvitation(leaverSession, await createInvitation(organizerId), ['PC']), 'accepted');
      const leaverId = (await resolveSessionMember(leaverSession))!;
      assert.ok(leaverId);
      await owner!.query('DELETE FROM game_shelf.memberships WHERE user_id=$1', [leaverId]);
      assert.equal(await resolveSessionMember(leaverSession), null);
      await assert.rejects(getClubSnapshot(leaverId), /not a member/);
      // Deleting the Better Auth session also ends a member's access.
      await owner!.query('DELETE FROM game_shelf_auth.session WHERE token=$1', [memberSession]);
      assert.equal(await resolveSessionMember(memberSession), null);
      assert.equal(await resolveSessionMember(organizerSession), organizerId);
    });

    await t.test('someone without a club can start one and organize it; members can’t start another', async () => {
      const founderSession = await signIn('google-founder', 'Fern Founder');
      const founderId = (await resolveSessionPerson(founderSession))!;
      assert.equal(await createClub(founderSession, '   ', ['PC']), 'invalid_name');
      assert.equal(await createClub(founderSession, 'x'.repeat(101), ['PC']), 'invalid_name');
      assert.equal(await createClub('forged-session', 'Forged club', ['PC']), 'unauthenticated');
      const results = await Promise.all([createClub(founderSession, '  Fern’s Friday Club ', ['Switch']), createClub(founderSession, 'Twice', ['PC'])]);
      assert.deepEqual(results.sort(), ['already_member', 'created'], 'a double submit makes one club');
      assert.equal(await resolveSessionMember(founderSession), founderId, 'the founder is now a member');
      const club = await getClubSnapshot(founderId);
      assert.ok(['Fern’s Friday Club', 'Twice'].includes(club.club.name), 'the name is trimmed');
      assert.equal(club.me.role, 'organizer');
      assert.deepEqual(club.members.map(member => member.id), [founderId]);
      assert.equal(await acceptInvitation(await signIn('google-friend', 'Fay Friend'), await createInvitation(founderId), ['PC']), 'accepted', 'the founder can invite');
      assert.equal(await createClub(organizerSession, 'Second club', ['PC']), 'already_member');
      const runtime = new pg.Client({ connectionString: runtimeUrl.toString() });
      await runtime.connect();
      try { await assert.rejects(runtime.query("INSERT INTO game_shelf.clubs (name) VALUES ('Direct')"), /permission denied/); }
      finally { await runtime.end(); }
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

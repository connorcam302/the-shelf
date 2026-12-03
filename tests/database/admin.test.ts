import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import pg from 'pg';
import { loadEnvConfig } from '@next/env';
import { migrate } from '../../scripts/database/migrate.mjs';
import { grantAdmin } from '../../scripts/database/grant-admin.mjs';
import { closeDatabase } from '../../src/server/database';
import { acceptInvitation, getClubSnapshot, resolveSessionMember, resolveSessionPerson } from '../../src/server/club-membership';
import { addShelfItem, saveRoomDesign } from '../../src/server/club-repository';
import { EMPTY_ROOM_DESIGN, addShelf } from '../../src/lib/room-design';
import { createAdminInvitation, createAdminMember, createAdminRound, getAdminSnapshot, isAdminSession, linkAdminMember,
  revokeAdminInvitation, setAdminDiscord, updateAdminMember } from '../../src/server/admin-repository';

loadEnvConfig(process.cwd());

test('the admin desk is owner-granted, session-bound and cannot be reached by naming an account', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL && process.env.DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.notEqual(process.env.NODE_ENV, 'production');
  const previousUrl = process.env.DATABASE_URL;
  const name = `game_shelf_admin_test_${randomUUID().replaceAll('-', '')}`;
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

    const { stdout } = await promisify(execFile)(process.execPath, ['scripts/database/invite-organizer.mjs', '--club-name', 'Desk club'], {
      cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', MIGRATION_DATABASE_URL: ownerUrl.toString() },
    });
    const adminSession = await signIn('desk-admin', 'Dana Admin');
    assert.equal(await acceptInvitation(adminSession, stdout.match(/#([A-Za-z0-9_-]{43})/)![1], ['PC']), 'accepted');
    const adminMemberId = (await resolveSessionMember(adminSession))!;
    const { rows: [club] } = await owner.query('SELECT id FROM game_shelf.clubs');
    const deadline = new Date(Date.now() + 86400000).toISOString(), revealAt = new Date(Date.now() + 2 * 86400000).toISOString();

    await t.test('organizers are not administrators until the owner grants it', async () => {
      assert.equal(await isAdminSession(adminSession), false);
      await assert.rejects(getAdminSnapshot(adminSession), /Administrator access/);
      await assert.rejects(createAdminMember(adminSession, { clubId: club.id, displayName: 'Nope', initials: 'N', platforms: ['PC'], role: 'member' }), /Administrator access/);
      await grantAdmin(ownerUrl.toString(), 'desk-admin@example.test');
      assert.equal(await isAdminSession(adminSession), true);
      const snapshot = await getAdminSnapshot(adminSession);
      assert.equal(snapshot.clubs[0].name, 'Desk club');
      assert.deepEqual(snapshot.members.map(member => [member.displayName, member.role, member.accountId, member.email]),
        [['Dana Admin', 'organizer', 'desk-admin', 'desk-admin@example.test']]);
    });

    await t.test('admin authority needs a live verified session, not an account name or member ID', async () => {
      const expired = await signIn('desk-admin', 'Dana Admin', { expiresIn: -60 });
      for (const token of ['desk-admin', adminMemberId, expired, randomBytes(32).toString('base64url')]) {
        assert.equal(await isAdminSession(token), false);
        await assert.rejects(getAdminSnapshot(token), /Administrator access/);
      }
      await owner!.query(`UPDATE game_shelf_auth."user" SET "emailVerified" = false WHERE id = 'auth-desk-admin'`);
      assert.equal(await isAdminSession(adminSession), false, 'An unverified account loses admin access.');
      await owner!.query(`UPDATE game_shelf_auth."user" SET "emailVerified" = true WHERE id = 'auth-desk-admin'`);
      const runtime = new pg.Client({ connectionString: runtimeUrl.toString() });
      await runtime.connect();
      try {
        await assert.rejects(runtime.query('SELECT * FROM game_shelf_private.admin_accounts'), /permission denied/);
        await assert.rejects(runtime.query("INSERT INTO game_shelf_private.admin_accounts (subject) VALUES ('forged')"), /permission denied/);
        await assert.rejects(runtime.query('SELECT game_shelf_private.require_admin($1)', [adminSession]), /permission denied/);
      } finally { await runtime.end(); }
    });

    let friendId = '';
    await t.test('admins add members, edit platforms and roles, and keep at least one organizer', async () => {
      await createAdminMember(adminSession, { clubId: club.id, displayName: 'Fran Friend', initials: 'ff', platforms: ['Switch'], role: 'member' });
      let snapshot = await getAdminSnapshot(adminSession);
      const fran = snapshot.members.find(member => member.displayName === 'Fran Friend')!;
      friendId = fran.id;
      assert.equal(fran.initials, 'FF');
      assert.equal(fran.accountId, null);
      await updateAdminMember(adminSession, { clubId: club.id, memberId: fran.id, displayName: 'Fran Friend', initials: 'FF', platforms: ['Switch', 'PC'], role: 'member' });
      await assert.rejects(updateAdminMember(adminSession, { clubId: club.id, memberId: adminMemberId, displayName: 'Dana Admin', initials: 'DA', platforms: ['PC'], role: 'member' }), /at least one organizer/);
      await assert.rejects(createAdminMember(adminSession, { clubId: club.id, displayName: 'Bad', initials: 'B', platforms: ['Dreamcast'], role: 'member' }), /check constraint/);
      snapshot = await getAdminSnapshot(adminSession);
      assert.deepEqual(snapshot.members.find(member => member.id === fran.id)?.platforms, ['Switch', 'PC']);
    });

    await t.test('linking a signed-in account grants access; unlinking removes it immediately', async () => {
      const friendSession = await signIn('fran-google', 'Fran F');
      assert.equal(await resolveSessionMember(friendSession), null);
      assert.ok((await getAdminSnapshot(adminSession)).accounts.some(account => account.accountId === 'fran-google' && !account.linkedMemberId));
      await assert.rejects(linkAdminMember(adminSession, friendId, 'not-a-signed-in-account'), /verified Google account was not found/);
      await linkAdminMember(adminSession, friendId, 'fran-google');
      assert.equal(await resolveSessionMember(friendSession), friendId);
      await assert.rejects(linkAdminMember(adminSession, adminMemberId, 'fran-google'), /already linked to another member/);
      await linkAdminMember(adminSession, friendId, null);
      assert.equal(await resolveSessionMember(friendSession), null);
      await linkAdminMember(adminSession, friendId, 'fran-google');
      assert.equal(await resolveSessionMember(friendSession), friendId);
    });

    await t.test('admins set and clear members’ Discord IDs; nobody else can', async () => {
      const friendSession = await signIn('fran-google', 'Fran F');
      await assert.rejects(setAdminDiscord(friendSession, friendId, '123456789012345678'), /Administrator access/);
      await assert.rejects(setAdminDiscord(adminSession, friendId, '12345'), /17 to 20 digits/);
      await setAdminDiscord(adminSession, friendId, ' 123456789012345678 ');
      assert.equal((await getAdminSnapshot(adminSession)).members.find(member => member.id === friendId)?.discordId, '123456789012345678');
      await assert.rejects(setAdminDiscord(adminSession, adminMemberId, '123456789012345678'), /already set for another member/);
      await setAdminDiscord(adminSession, friendId, null);
      assert.equal((await getAdminSnapshot(adminSession)).members.find(member => member.id === friendId)?.discordId, null);
    });

    await t.test('linking an account that already filled its own shelves folds them into the member', async () => {
      // Gil signed in before an admin made them a member, and started their shelves and room.
      const gilSession = await signIn('gil-google', 'Gil G');
      const early = (await resolveSessionPerson(gilSession))!;
      await addShelfItem(early, { title: 'Tunic', cover: '', platforms: ['PC'], hours: 12, note: 'A fox.', color: '#405b4e' });
      const room = addShelf(EMPTY_ROOM_DESIGN, 'game');
      assert.equal(typeof room, 'object');
      await saveRoomDesign(early, room);
      await createAdminMember(adminSession, { clubId: club.id, displayName: 'Gil Member', initials: 'GM', platforms: ['PC'], role: 'member' });
      const gil = (await getAdminSnapshot(adminSession)).members.find(member => member.displayName === 'Gil Member')!;
      await linkAdminMember(adminSession, gil.id, 'gil-google');
      assert.equal(await resolveSessionMember(gilSession), gil.id);
      const snapshot = await getClubSnapshot(adminMemberId);
      assert.deepEqual(snapshot.shelves.filter(item => item.contributorId === gil.id).map(item => item.title), ['Tunic']);
      assert.deepEqual(snapshot.rooms[gil.id], room);
      assert.equal((await owner!.query('SELECT count(*)::int AS n FROM game_shelf.users WHERE id = $1', [early])).rows[0].n, 0, 'the early user is gone');
    });

    await t.test('admins open one round at a time and issue organizer or member invitations', async () => {
      const month = new Date().toISOString().slice(0, 7);
      await createAdminRound(adminSession, { clubId: club.id, month: `${month}-01`, title: 'Desk round', submissionDeadline: deadline, revealAt, maxNominations: 4 });
      await assert.rejects(createAdminRound(adminSession, { clubId: club.id, month: '2099-01-01', title: 'Too soon', submissionDeadline: deadline, revealAt, maxNominations: 3 }), /open draws/);
      assert.equal((await getAdminSnapshot(adminSession)).rounds[0].maxNominations, 4);
      const token = await createAdminInvitation(adminSession, { clubId: club.id, role: 'organizer', days: 3 });
      const coSession = await signIn('co-organizer', 'Cory Co');
      assert.equal(await acceptInvitation(coSession, token, ['Xbox']), 'accepted');
      const co = (await getAdminSnapshot(adminSession)).members.find(member => member.displayName === 'Cory Co');
      assert.equal(co?.role, 'organizer');
      const revoked = await createAdminInvitation(adminSession, { clubId: club.id, role: 'member', days: 7 });
      const pending = (await getAdminSnapshot(adminSession)).invitations.find(invitation => !invitation.acceptedAt && !invitation.revokedAt)!;
      await revokeAdminInvitation(adminSession, pending.id);
      await assert.rejects(revokeAdminInvitation(adminSession, pending.id), /unavailable or was already used/);
      assert.equal(await acceptInvitation(await signIn('late-friend', 'Late Friend'), revoked, ['PC']), 'invalid');
      await assert.rejects(createAdminInvitation(adminSession, { clubId: club.id, role: 'member', days: 31 }), /between 1 and 30 days/);
    });

    await t.test('the owner can revoke admin access, which takes effect on the next request', async () => {
      await grantAdmin(ownerUrl.toString(), 'desk-admin@example.test', { revoke: true });
      assert.equal(await isAdminSession(adminSession), false);
      await assert.rejects(getAdminSnapshot(adminSession), /Administrator access/);
      assert.equal(await resolveSessionMember(adminSession), adminMemberId, 'Club membership is independent of admin access.');
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

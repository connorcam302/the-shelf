import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { sql } from 'drizzle-orm';
import { loadEnvConfig } from '@next/env';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase, withActor } from '../../src/server/database';
import { addShelfItem, createRound, saveRoomDesign, setDrawParticipation } from '../../src/server/club-repository';
import { finishIntro, getClubSnapshot } from '../../src/server/club-membership';
import { resetDevLoginAccount } from '../../src/server/dev-login';
import { DEFAULT_ROOM_DESIGN } from '../../src/lib/room-design';

loadEnvConfig(process.cwd());

const game = (title: string) => ({ title, mediaType: 'game' as const, cover: '', platforms: ['PC'], hours: 5, note: 'Worth it.', color: '#405b4e' });

test('the intro walkthrough greets new members once, and dev reset makes a dummy member new again', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured.');
  const name = `game_shelf_intro_test_${randomUUID().replaceAll('-', '')}`;
  const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL);
  const runtimeUrl = new URL(process.env.DATABASE_URL);
  const admin = new pg.Client({ connectionString: ownerUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  ownerUrl.pathname = runtimeUrl.pathname = `/${name}`;
  const previous = { database: process.env.DATABASE_URL, migration: process.env.MIGRATION_DATABASE_URL, devLogin: process.env.DEV_LOGIN };
  const owner = new pg.Client({ connectionString: ownerUrl.toString() });
  try {
    // An existing member from before 010 has already found their way around.
    await migrate(ownerUrl.toString(), { quiet: true, through: '009_shelf_minimum.sql' });
    await owner.connect();
    const [veteran, newcomer, club] = [randomUUID(), randomUUID(), randomUUID()];
    await owner.query("INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,'Vera','V','{PC}')", [veteran]);
    await owner.query("INSERT INTO game_shelf.clubs (id, name) VALUES ($1, 'Intro club')", [club]);
    await owner.query("INSERT INTO game_shelf.memberships (club_id, user_id, role) VALUES ($1,$2,'organizer')", [club, veteran]);
    await migrate(ownerUrl.toString(), { quiet: true });
    await owner.query("INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,'Nia','N','{PC}')", [newcomer]);
    await owner.query("INSERT INTO game_shelf.memberships (club_id, user_id) VALUES ($1,$2)", [club, newcomer]);
    process.env.DATABASE_URL = runtimeUrl.toString();

    await t.test('existing members skip it, new members see it until they finish', async () => {
      assert.equal((await getClubSnapshot(veteran)).me.introDone, true);
      assert.equal((await getClubSnapshot(newcomer)).me.introDone, false);
      await finishIntro(newcomer);
      assert.equal((await getClubSnapshot(newcomer)).me.introDone, true);
      const { rows: [first] } = await owner.query('SELECT intro_completed_at FROM game_shelf.memberships WHERE user_id = $1', [newcomer]);
      await finishIntro(newcomer);
      const { rows: [again] } = await owner.query('SELECT intro_completed_at FROM game_shelf.memberships WHERE user_id = $1', [newcomer]);
      assert.deepEqual(again.intro_completed_at, first.intro_completed_at, 'finishing again keeps the first time');
    });

    await t.test('members can only mark their own intro, and nothing else on a membership', async () => {
      await owner.query('UPDATE game_shelf.memberships SET intro_completed_at = NULL WHERE user_id = $1', [veteran]);
      const changed = await withActor(newcomer, transaction => transaction.execute(
        sql`UPDATE game_shelf.memberships SET intro_completed_at = now() WHERE user_id = ${veteran}`));
      assert.equal(changed.rowCount, 0);
      assert.equal((await getClubSnapshot(veteran)).me.introDone, false);
      await assert.rejects(withActor(newcomer, transaction => transaction.execute(
        sql`UPDATE game_shelf.memberships SET role = 'organizer' WHERE user_id = ${newcomer}`)), { code: '42501' });
    });

    await t.test('dev reset empties a dummy member and shows them the intro again', async () => {
      const subject = 'dev-login:nia';
      await owner.query(`INSERT INTO game_shelf_auth."user" (id, name, email, "emailVerified") VALUES ('dev-login-nia', 'Nia', 'nia@dev-login.test', true)`);
      await owner.query(`INSERT INTO game_shelf_auth.account (id, "accountId", "providerId", "userId") VALUES ('dev-login-nia', $1, 'google', 'dev-login-nia')`, [subject]);
      await owner.query(`INSERT INTO game_shelf_private.identities (provider, subject, user_id) VALUES ('google', $1, $2)`, [subject, newcomer]);
      const year = new Date().getUTCFullYear() + 3;
      await createRound(veteran, club, { month: `${year}-01-01`, title: `January ${year}`, submissionDeadline: new Date(Date.now() + 86_400_000).toISOString(), revealAt: new Date(Date.now() + 2 * 86_400_000).toISOString() });
      for (let index = 0; index < 5; index += 1) await addShelfItem(newcomer, game(`Game ${index}`));
      await setDrawParticipation(newcomer, 'game', true);
      await saveRoomDesign(newcomer, DEFAULT_ROOM_DESIGN);
      await finishIntro(newcomer);

      process.env.MIGRATION_DATABASE_URL = ownerUrl.toString();
      process.env.DEV_LOGIN = 'true';
      assert.equal(await resetDevLoginAccount('dev-login-nia'), 'Nia');
      const snapshot = await getClubSnapshot(newcomer);
      assert.equal(snapshot.me.introDone, false);
      assert.equal(snapshot.shelves.filter(item => item.contributorId === newcomer).length, 0);
      assert.equal(snapshot.rooms[newcomer], undefined);
      assert.ok(snapshot.draws.every(draw => !draw.participantIds.includes(newcomer)));

      // Only dummy accounts can be reset.
      await owner.query(`INSERT INTO game_shelf_auth."user" (id, name, email, "emailVerified") VALUES ('real', 'Real', 'real@example.com', true)`);
      await owner.query(`INSERT INTO game_shelf_auth.account (id, "accountId", "providerId", "userId") VALUES ('real', '1234567890', 'google', 'real')`);
      await assert.rejects(resetDevLoginAccount('real'));
      process.env.DEV_LOGIN = 'false';
      await assert.rejects(resetDevLoginAccount('dev-login-nia'), /unavailable/);
    });
  } finally {
    process.env.DATABASE_URL = previous.database;
    process.env.MIGRATION_DATABASE_URL = previous.migration;
    if (previous.devLogin === undefined) delete process.env.DEV_LOGIN; else process.env.DEV_LOGIN = previous.devLogin;
    await closeDatabase();
    await owner.end().catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

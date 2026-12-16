import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { sql } from 'drizzle-orm';
import { loadEnvConfig } from '@next/env';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase, withActor } from '../../src/server/database';
import { addShelfItem, createDraw, drawType, setDrawParticipation, updateProgress } from '../../src/server/club-repository';
import { getClubSnapshot } from '../../src/server/club-membership';
import { runDueDraws } from '../../src/server/draw-scheduler';

loadEnvConfig(process.cwd());

const game = (title: string) => ({ title, mediaType: 'game' as const, cover: '', platforms: ['PC'], hours: 5, note: 'Worth it.', color: '#405b4e' });

test('65% finished schedules the next draw three days on, and the scheduler runs it (029)', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured.');
  assert.notEqual(process.env.NODE_ENV, 'production', 'Database tests are for development only.');
  const previousUrl = process.env.DATABASE_URL;
  const name = `game_shelf_schedule_test_${randomUUID().replaceAll('-', '')}`;
  const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL), runtimeUrl = new URL(previousUrl);
  const admin = new pg.Client({ connectionString: ownerUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  ownerUrl.pathname = runtimeUrl.pathname = `/${name}`;
  let owner: pg.Client | undefined;
  try {
    await migrate(ownerUrl.toString(), { quiet: true });
    process.env.DATABASE_URL = runtimeUrl.toString();
    owner = new pg.Client({ connectionString: ownerUrl.toString() });
    await owner.connect();
    const [alice, bob, carol, dana, club] = Array.from({ length: 5 }, randomUUID);
    for (const [id, displayName] of [[alice, 'Alice'], [bob, 'Bob'], [carol, 'Carol'], [dana, 'Dana']]) {
      await owner.query("INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,$2,$3,'{PC}')", [id, displayName, displayName[0]]);
    }
    await owner.query("INSERT INTO game_shelf.clubs (id, name, min_shelf_items) VALUES ($1, 'Schedule club', 1)", [club]);
    await owner.query("INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,'organizer'),($1,$3,'member'),($1,$4,'member'),($1,$5,'member')",
      [club, alice, bob, carol, dana]);
    for (const member of [alice, bob, carol, dana]) for (let index = 0; index < 12; index++) await addShelfItem(member, game(`${member.slice(0, 6)} game ${index}`));
    const first = await createDraw(alice, 'game');
    for (const member of [alice, bob, carol, dana]) await setDrawParticipation(member, 'game', true);
    await drawType(alice, 'game');
    const assignmentOf = async (member: string) => (await getClubSnapshot(member)).assignments.find(entry => entry.drawId === first.id)!.id;
    const scheduled = async () => (await owner!.query('SELECT next_draw_at FROM game_shelf.draws WHERE id = $1', [first.id])).rows[0].next_draw_at as Date | null;

    await t.test('nothing is scheduled below 65%; Stopped counts as done', async () => {
      assert.equal(await updateProgress(bob, await assignmentOf(bob), 'Finished'), null);
      assert.equal(await updateProgress(carol, await assignmentOf(carol), 'Stopped'), null, '2 of 4 is 50%');
      assert.equal(await updateProgress(dana, await assignmentOf(dana), 'Playing'), null);
      assert.equal(await scheduled(), null);
    });

    await t.test('only the recipient can check their own assignment', async () => {
      const bobs = await assignmentOf(bob);
      await assert.rejects(withActor(carol, tx => tx.execute(sql`SELECT game_shelf_private.check_draw_progress(${bobs})`)), /unavailable/);
    });

    await t.test('crossing 65% schedules the next draw once, naming only the people still going', async () => {
      const notice = await updateProgress(alice, await assignmentOf(alice), 'Finished');
      assert.ok(notice, '3 of 4 done is 75%');
      assert.deepEqual([notice.clubName, notice.mediaType, notice.finished, notice.total], ['Schedule club', 'game', 3, 4]);
      assert.deepEqual(notice.remaining.map(person => person.displayName), ['Dana']);
      const at = await scheduled();
      assert.ok(at && Math.abs(at.getTime() - Date.now() - 3 * 86_400_000) < 60_000, 'three days from now');
      assert.equal((await getClubSnapshot(dana)).draws.find(draw => draw.id === first.id)!.nextDrawAt, at.toISOString(), 'members can see when');
      assert.equal(await updateProgress(bob, await assignmentOf(bob), 'Playing'), null);
      assert.equal(await updateProgress(bob, await assignmentOf(bob), 'Finished'), null, 'announced only once');
      assert.equal((await scheduled())!.getTime(), at.getTime(), 'and the time doesn’t move');
    });

    await t.test('the scheduler leaves draws that aren’t due yet', async () => {
      assert.equal(await runDueDraws(), 0);
      assert.ok(await scheduled());
    });

    await t.test('when it’s due, the scheduler opens and starts the next draw as the organizer', async () => {
      // Open it ahead of time with the people who finished, as the organizer might.
      await createDraw(alice, 'game');
      for (const member of [alice, bob, carol]) await setDrawParticipation(member, 'game', true);
      await owner!.query("UPDATE game_shelf.draws SET next_draw_at = now() - interval '1 minute' WHERE id = $1", [first.id]);
      assert.equal(await runDueDraws(), 1);
      const { rows } = await owner!.query("SELECT id, status FROM game_shelf.draws WHERE club_id = $1 AND media_type = 'game' ORDER BY created_at", [club]);
      assert.deepEqual(rows.map(row => row.status), ['archived', 'drawn']);
      assert.equal(await runDueDraws(), 0, 'it runs once');
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

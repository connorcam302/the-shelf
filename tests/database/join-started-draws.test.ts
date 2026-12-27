import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { sql } from 'drizzle-orm';
import { loadEnvConfig } from '@next/env';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase, withActor } from '../../src/server/database';
import { addShelfItem, createDraw, drawType, joinStartedDraw, rejectAssignment, setDrawParticipation, updateProgress } from '../../src/server/club-repository';
import { getClubSnapshot } from '../../src/server/club-membership';

loadEnvConfig(process.cwd());

const game = (title: string, platforms = ['PC']) => ({ title, mediaType: 'game' as const, cover: '', platforms, hours: 5, note: 'Worth it.', color: '#405b4e' });

test('members can join a draw that has already started (034)', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured.');
  assert.notEqual(process.env.NODE_ENV, 'production', 'Database tests are for development only.');
  const previousUrl = process.env.DATABASE_URL;
  const name = `game_shelf_late_test_${randomUUID().replaceAll('-', '')}`;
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
    const [alice, bob, carol, dana, erin, frank, xbox, outsider, club, otherClub] = Array.from({ length: 10 }, randomUUID);
    const people = [[alice, 'Alice'], [bob, 'Bob'], [carol, 'Carol'], [dana, 'Dana'], [erin, 'Erin'], [frank, 'Frank'], [xbox, 'Xbox'], [outsider, 'Outsider']];
    for (const [id, displayName] of people) {
      await owner.query('INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,$2,$3,$4)', [id, displayName, displayName[0], [id === xbox ? 'Xbox' : 'PC']]);
    }
    await owner.query("INSERT INTO game_shelf.clubs (id, name) VALUES ($1, 'Late club'), ($2, 'Other club')", [club, otherClub]);
    for (const [id] of people) {
      await owner.query('INSERT INTO game_shelf.memberships (club_id, user_id, role) VALUES ($1,$2,$3)', [id === outsider ? otherClub : club, id, id === alice || id === outsider ? 'organizer' : 'member']);
    }
    for (const [id, displayName] of people) if (id !== frank) for (let index = 0; index < 12; index++) await addShelfItem(id, game(`${displayName} game ${index}`, [id === xbox ? 'Xbox' : 'PC']));

    const first = await createDraw(alice, 'game');
    for (const member of [alice, bob, carol]) await setDrawParticipation(member, 'game', true);
    await assert.rejects(joinStartedDraw(dana, 'game'), /no started games draw/, 'nothing has started yet');
    await drawType(alice, 'game');
    const rowsOf = async (draw: string) => (await owner!.query('SELECT recipient_id, contributor_id, pick_id, normalized_title FROM game_shelf.assignments WHERE draw_id = $1 ORDER BY recipient_id', [draw])).rows;
    const assignmentOf = async (member: string) => (await getClubSnapshot(member)).assignments.find(entry => entry.mediaType === 'game')!;

    await t.test('a latecomer is drawn something and nobody else’s item changes', async () => {
      const before = await rowsOf(first.id);
      await joinStartedDraw(dana, 'game');
      const after = await rowsOf(first.id);
      assert.deepEqual(after.filter(row => row.recipient_id !== dana), before);
      const mine = after.find(row => row.recipient_id === dana)!;
      assert.ok([alice, bob, carol].includes(mine.contributor_id));
      assert.ok(!before.some(row => row.normalized_title === mine.normalized_title));
      const snapshot = await getClubSnapshot(dana);
      assert.equal((await assignmentOf(dana)).gameId, mine.pick_id);
      assert.ok(snapshot.draws.find(draw => draw.id === first.id)!.participantIds.includes(dana));
      assert.equal(snapshot.drawn.find(entry => entry.recipientId === dana)!.unwrappedAt, null, 'it starts wrapped');
      await assert.rejects(joinStartedDraw(dana, 'game'), /already in this draw/);
    });

    await t.test('the next latecomer gets theirs from the last one, who wasn’t giving to anyone', async () => {
      await joinStartedDraw(erin, 'game');
      assert.equal((await assignmentOf(erin)).contributorId, dana);
    });

    await t.test('a latecomer can swap like anyone else', async () => {
      const before = await assignmentOf(erin);
      await rejectAssignment(erin, before.id);
      const after = await assignmentOf(erin);
      assert.notEqual(after.gameId, before.gameId);
      assert.equal(after.contributorId, before.contributorId);
    });

    await t.test('short shelves, incompatible platforms and outsiders are refused, and nothing is left behind', async () => {
      await assert.rejects(joinStartedDraw(frank, 'game'), /Put 5 games on your shelf/);
      await assert.rejects(joinStartedDraw(xbox, 'game'), /Nobody in this draw has anything left/);
      await assert.rejects(withActor(outsider, tx => tx.execute(sql`SELECT game_shelf_private.join_started_draw(${first.id})`)), /unavailable/);
      const { rows } = await owner!.query('SELECT user_id FROM game_shelf.draw_participants WHERE draw_id = $1', [first.id]);
      assert.deepEqual(rows.map(row => row.user_id).sort(), [alice, bob, carol, dana, erin].sort());
    });

    await t.test('the runtime can’t get round it, and a started draw can’t be left', async () => {
      await assert.rejects(withActor(xbox, tx => tx.execute(sql`INSERT INTO game_shelf.draw_participants (draw_id, club_id, user_id) VALUES (${first.id}, ${club}, ${xbox})`)), /row-level security/);
      await withActor(dana, tx => tx.execute(sql`DELETE FROM game_shelf.draw_participants WHERE draw_id = ${first.id} AND user_id = ${dana}`));
      assert.equal((await owner!.query('SELECT 1 FROM game_shelf.draw_participants WHERE draw_id = $1 AND user_id = $2', [first.id, dana])).rowCount, 1);
    });

    let second: { id: string };
    await t.test('while the next draw is open, people join that one instead', async () => {
      second = await createDraw(alice, 'game');
      for (let index = 0; index < 5; index++) await addShelfItem(frank, game(`Frank game ${index}`));
      await assert.rejects(joinStartedDraw(frank, 'game'), /next draw is already open/);
    });

    await t.test('someone who didn’t complete the draw before can’t slip into this one late', async () => {
      for (const member of [alice, bob, carol]) {
        await updateProgress(member, (await assignmentOf(member)).id, 'Finished');
        await setDrawParticipation(member, 'game', true);
      }
      await drawType(alice, 'game');
      const draw = (await getClubSnapshot(dana)).draws.find(entry => entry.id === second.id)!;
      assert.deepEqual([...draw.unfinishedIds].sort(), [dana, erin].sort());
      await assert.rejects(joinStartedDraw(dana, 'game'), /sitting this one out/);
      await assert.rejects(withActor(dana, tx => tx.execute(sql`SELECT game_shelf_private.join_started_draw(${second.id})`)), /Finish or stop/);
      const cooling = new Set((await rowsOf(first.id)).map(row => row.normalized_title));
      await joinStartedDraw(frank, 'game');
      const franks = (await rowsOf(second.id)).find(row => row.recipient_id === frank)!;
      assert.ok(!cooling.has(franks.normalized_title), 'nothing drawn last time');
    });

    await t.test('people joining at the same moment each get something different', async () => {
      const film = (title: string) => ({ ...game(title), mediaType: 'film' as const, creator: 'Someone', platforms: [], hours: 2 });
      for (const [id, displayName] of people) if (id !== outsider) for (let index = 0; index < 6; index++) await addShelfItem(id, film(`${displayName} film ${index}`));
      const films = await createDraw(alice, 'film');
      for (const member of [alice, bob]) await setDrawParticipation(member, 'film', true);
      await drawType(alice, 'film');
      await Promise.all([carol, dana, erin, frank].map(member => joinStartedDraw(member, 'film')));
      const rows = await rowsOf(films.id);
      assert.equal(rows.length, 6);
      assert.equal(new Set(rows.map(row => row.normalized_title)).size, 6);
      assert.ok(rows.every(row => row.recipient_id !== row.contributor_id));
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import pg from 'pg';
import { and, eq, sql } from 'drizzle-orm';
import { assignments, draws, playthroughNotes, shelfItems } from '../../src/db/schema';
import { loadEnvConfig } from '@next/env';
import { migrate } from '../../scripts/database/migrate.mjs';
import { databaseReady, withActor, closeDatabase } from '../../src/server/database';
import { GET as health } from '../../src/app/api/health/route';
import { addPlaythroughNote, addShelfItem, createDraw, drawType, listClubs, removeShelfItem, setDrawParticipation,
  markUnwrapped, updateProgress } from '../../src/server/club-repository';
import { getClubSnapshot } from '../../src/server/club-membership';
import { SHELF_CAPACITY } from '../../src/lib/club-api';

loadEnvConfig(process.cwd());

test('shared PostgreSQL enforces club access and persists complete monthly draws', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured.');
  assert.notEqual(process.env.NODE_ENV, 'production', 'Database tests are for development only.');
  const previousUrl = process.env.DATABASE_URL;
  const name = `game_shelf_test_${randomUUID().replaceAll('-', '')}`;
  const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL);
  const runtimeUrl = new URL(previousUrl);
  const admin = new pg.Client({ connectionString: ownerUrl.toString() });
  await admin.connect();
  let owner: pg.Client | undefined;
  try {
    // Every test run gets its own database. No truncation or deletion of the working club.
    await admin.query(`CREATE DATABASE "${name}"`);
    ownerUrl.pathname = `/${name}`;
    runtimeUrl.pathname = `/${name}`;
    await migrate(ownerUrl.toString(), { quiet: true });
    await migrate(ownerUrl.toString(), { quiet: true });
    process.env.DATABASE_URL = runtimeUrl.toString();
    owner = new pg.Client({ connectionString: ownerUrl.toString() });
    await owner.connect();
    const alice = randomUUID(), bob = randomUUID(), outsider = randomUUID(), club = randomUUID();
    for (const [id, name] of [[alice, 'Alice'], [bob, 'Bob'], [outsider, 'Outsider']]) {
      await owner.query('INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,$2,$3,$4)', [id, name, name[0], ['PC']]);
    }
    // These draws use one-game shelves; the five-item minimum is covered in personal-rooms.test.ts.
    await owner.query("INSERT INTO game_shelf.clubs (id,name,min_shelf_items) VALUES ($1,'Test club',1)", [club]);
    await owner.query("INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,'organizer'),($1,$3,'member')", [club, alice, bob]);
    const game = (title: string) => ({ title, cover: '', platforms: ['PC'], hours: 5, note: 'Worth playing.', color: '#405b4e' });
    const { id: drawId } = await createDraw(alice, 'game');

    await t.test('runtime role and schema are ready; missing actor and outsiders see no club data', async () => {
      assert.equal(await databaseReady(), true);
      const response = await health();
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: 'ok', database: 'ready' });
      assert.equal((await listClubs(alice)).length, 1);
      assert.equal((await listClubs(outsider)).length, 0);
      await assert.rejects(getClubSnapshot(outsider), /not a member/);
      const runtime = new pg.Client({ connectionString: runtimeUrl.toString() });
      await runtime.connect();
      try {
        for (const table of ['rounds', 'draws', 'shelf_items', 'draw_picks', 'rooms']) {
          assert.equal((await runtime.query(`SELECT * FROM game_shelf.${table}`)).rowCount, 0, table);
        }
        await assert.rejects(runtime.query("INSERT INTO game_shelf.clubs(name) VALUES ('Untrusted')"), /permission denied/);
      } finally { await runtime.end(); }
    });

    await t.test('only an organizer can create a draw; outsiders cannot join it', async () => {
      await assert.rejects(createDraw(bob, 'film'), /Only this club/);
      await assert.rejects(withActor(bob, transaction => transaction.insert(draws).values({ clubId: club, mediaType: 'film' })), /row-level security/);
      await assert.rejects(setDrawParticipation(outsider, 'game', true), /not a member/);
    });

    let aGame: Awaited<ReturnType<typeof addShelfItem>>;
    let bGame: Awaited<ReturnType<typeof addShelfItem>>;
    await t.test('members keep their own shelves; duplicate titles, forged owners and other-member edits are blocked', async () => {
      aGame = await addShelfItem(alice, game('TUNIC'));
      bGame = await addShelfItem(bob, game('Celeste'));
      assert.equal((await getClubSnapshot(bob)).shelves.length, 2);
      await assert.rejects(addShelfItem(alice, game(' tunic! ')), (error: Error & { code?: string; cause?: { code?: string } }) => {
        assert.equal(error.code ?? error.cause?.code, '23505');
        return true;
      });
      await assert.rejects(removeShelfItem(bob, aGame.id), /no longer on your shelf/);
      await assert.rejects(withActor(bob, transaction => transaction.insert(shelfItems).values({
        ownerId: alice, mediaType: 'game', title: 'Forged', normalizedTitle: 'forged', platforms: ['PC'], hours: 5, note: 'No',
      })), /row-level security/);
      // Client-supplied normalized titles are replaced by the database.
      await assert.rejects(withActor(alice, transaction => transaction.insert(shelfItems).values({
        ownerId: alice, mediaType: 'game', title: 'TUNIC!', normalizedTitle: 'fake-unique-title', platforms: ['PC'], hours: 5, note: 'No',
      })), /duplicate key/);
      await setDrawParticipation(alice, 'game', true);
      await setDrawParticipation(bob, 'game', true);
    });

    await t.test('shelf capacity survives concurrent requests', async () => {
      const filler = Array.from({ length: SHELF_CAPACITY - 3 }, (_, index) => `Filler ${index}`);
      for (const title of filler) await owner!.query(`INSERT INTO game_shelf.shelf_items (owner_id, media_type, title, normalized_title, platforms, hours, note)
        VALUES ($1, 'game', $2, 'x', '{PC}', 3, 'Filler.')`, [alice, title]);
      const result = await Promise.allSettled(['One', 'Two', 'Three'].map(title => addShelfItem(alice, game(title))));
      assert.equal(result.filter(item => item.status === 'fulfilled').length, 2);
      assert.equal((await getClubSnapshot(alice)).shelves.filter(item => item.contributorId === alice && item.mediaType === 'game').length, SHELF_CAPACITY);
      await owner!.query("DELETE FROM game_shelf.shelf_items WHERE owner_id = $1 AND title <> 'TUNIC'", [alice]);
    });

    await t.test('films and albums persist on their own shelves, visible only to people who share a club', async () => {
      const film = { ...game('TUNIC'), mediaType: 'film' as const, creator: 'A director', platforms: [], hours: 1.95 };
      const saved = await addShelfItem(alice, film);
      assert.equal(saved.mediaType, 'film');
      assert.equal(saved.creator, 'A director');
      assert.equal(saved.hours, 1.95);
      await addShelfItem(alice, { ...film, mediaType: 'music', creator: 'An artist', hours: 0.75 });
      const snapshot = await getClubSnapshot(bob);
      assert.equal(snapshot.shelves.filter(item => item.mediaType === 'film').length, 1);
      assert.equal(snapshot.shelves.filter(item => item.mediaType === 'music').length, 1);
      // Anyone can fill their own shelves; another club's members just can't see them.
      await addShelfItem(outsider, { ...film, title: 'Outsider film' });
      assert.equal((await getClubSnapshot(bob)).shelves.some(item => item.title === 'Outsider film'), false);
      await assert.rejects(removeShelfItem(bob, saved.id), /no longer on your shelf/);
      await assert.rejects(addShelfItem(bob, { ...film, title: 'Invalid platforms', platforms: ['PC'] }), /check constraint/);
    });

    await t.test('partial and self assignments roll back without storing a draw', async () => {
      const pick = async (contributor: string) => (await owner!.query('SELECT id, normalized_title FROM game_shelf.draw_picks WHERE draw_id=$1 AND contributor_id=$2', [drawId, contributor])).rows[0];
      const bobPick = await pick(bob), alicePick = await pick(alice);
      await assert.rejects(withActor(alice, async transaction => {
        await transaction.insert(assignments).values({ clubId: club, drawId, recipientId: alice, contributorId: bob, pickId: bobPick.id, normalizedTitle: bobPick.normalized_title });
        await transaction.update(draws).set({ status: 'drawn' }).where(eq(draws.id, drawId));
      }), /assign every participant/);
      await assert.rejects(withActor(alice, async transaction => {
        await transaction.insert(assignments).values({ clubId: club, drawId, recipientId: alice, contributorId: alice, pickId: alicePick.id, normalizedTitle: alicePick.normalized_title });
      }), /check constraint/);
      assert.equal((await owner!.query('SELECT * FROM game_shelf.assignments WHERE draw_id=$1', [drawId])).rowCount, 0);
      assert.equal((await getClubSnapshot(alice)).draws.find(draw => draw.mediaType === 'game')?.status, 'open');
    });

    await t.test('only one concurrent organizer draw can commit; participation locks afterward', async () => {
      await assert.rejects(drawType(bob, 'game'), /Only this club/);
      const results = await Promise.allSettled([drawType(alice, 'game'), drawType(alice, 'game')]);
      assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
      assert.equal((await owner!.query('SELECT * FROM game_shelf.assignments WHERE draw_id=$1', [drawId])).rowCount, 2);
      await assert.rejects(setDrawParticipation(bob, 'game', false), /no open games draw/);
      // The member's shelf stays theirs to change; the drawn communal shelf keeps its copies.
      const picksBefore = (await owner!.query('SELECT * FROM game_shelf.draw_picks WHERE draw_id=$1', [drawId])).rowCount;
      await addShelfItem(bob, game('Late'));
      assert.equal((await owner!.query('SELECT * FROM game_shelf.draw_picks WHERE draw_id=$1', [drawId])).rowCount, picksBefore);
      await assert.rejects(withActor(alice, transaction => transaction.update(draws).set({ status: 'open' }).where(eq(draws.id, drawId))), /cannot be reopened/);
    });

    let bobAssignment: string;
    await t.test('a started draw’s assignments are readable straight away by the club, and only its own are the member’s to track', async () => {
      const [mine] = (await getClubSnapshot(bob)).assignments;
      assert.equal(mine?.contributorId, alice);
      bobAssignment = mine.id;
      // Until they've unwrapped it, what someone was drawn is theirs alone (026): not even the organizer reads it.
      const readable = (actor: string) => withActor(actor, transaction => transaction.select({ recipientId: assignments.recipientId }).from(assignments).where(eq(assignments.drawId, drawId)));
      assert.deepEqual((await readable(bob)).map(row => row.recipientId), [bob]);
      assert.deepEqual((await readable(alice)).map(row => row.recipientId), [alice]);
      assert.deepEqual((await getClubSnapshot(alice)).drawn.map(entry => entry.recipientId), [alice]);
      const ownWrapped = (await getClubSnapshot(bob)).drawn.find(entry => entry.id === bobAssignment)!;
      assert.equal(ownWrapped.unwrappedAt, null, 'the recipient sees their own, still wrapped');
      // The club sees that it's there, wrapped, with who and when but nothing about what (027).
      const aliceSees = await getClubSnapshot(alice);
      assert.deepEqual(aliceSees.wrapped.map(entry => entry.id), [bobAssignment]);
      assert.deepEqual(Object.keys(aliceSees.wrapped[0]).sort(), ['current', 'drawId', 'drawnAt', 'id', 'mediaType', 'recipientId']);
      assert.equal(aliceSees.wrapped[0].recipientId, bob);
      assert.deepEqual((await getClubSnapshot(bob)).wrapped.map(entry => entry.recipientId).filter(id => id === bob), [], 'your own are in drawn, not wrapped');
      // Only the recipient can unwrap it, and the database says when, once.
      await assert.rejects(markUnwrapped(alice, bobAssignment), /unavailable/);
      await markUnwrapped(bob, bobAssignment);
      const first = (await getClubSnapshot(bob)).drawn.find(entry => entry.id === bobAssignment)!.unwrappedAt;
      assert.ok(first && Math.abs(Date.parse(first) - Date.now()) < 60_000);
      await withActor(bob, transaction => transaction.update(assignments).set({ unwrappedAt: new Date('2020-01-01') }).where(eq(assignments.id, bobAssignment)));
      await markUnwrapped(bob, bobAssignment);
      assert.equal((await getClubSnapshot(bob)).drawn.find(entry => entry.id === bobAssignment)!.unwrappedAt, first, 'unwrapping can’t be redone or back-dated');
      // What everyone was drawn is the club's to see once it's unwrapped (025, 026), so a member's room can show it.
      assert.equal((await readable(alice)).length, 2);
      assert.ok((await getClubSnapshot(alice)).assignments.every(assignment => assignment.id !== bobAssignment), 'the organizer’s ordinary view holds only their own');
      const drawn = (await getClubSnapshot(alice)).drawn;
      assert.deepEqual(drawn.map(entry => entry.recipientId).sort(), [alice, bob].sort());
      const bobs = drawn.find(entry => entry.id === bobAssignment)!;
      assert.equal(bobs.contributorId, alice);
      assert.equal(bobs.item.contributorId, alice);
      assert.equal(bobs.current, true);
      assert.equal(bobs.unwrappedAt, first);
      assert.equal(bobs.progressAt, null);
      assert.ok((await getClubSnapshot(alice)).wrapped.every(entry => entry.id !== bobAssignment), 'once unwrapped it leaves the wrapped list');
      // Another club's members see none of it.
      assert.deepEqual(await withActor(outsider, transaction => transaction.select().from(assignments).where(eq(assignments.drawId, drawId))), []);
    });

    await t.test('progress and notes persist across connections; members cannot alter someone else’s result', async () => {
      await updateProgress(bob, bobAssignment, 'Playing');
      await addPlaythroughNote(bob, bobAssignment, 'A favourite moment.');
      await assert.rejects(updateProgress(alice, bobAssignment, 'Finished'), /unavailable/);
      await assert.rejects(updateProgress(bob, bobAssignment, 'Invalid'), /check constraint/);
      await closeDatabase();
      const saved = (await getClubSnapshot(bob)).assignments[0];
      assert.equal(saved.progress, 'Playing');
      assert.equal(saved.notes[0].body, 'A favourite moment.');
      assert.deepEqual((await getClubSnapshot(alice)).assignments.flatMap(assignment => assignment.notes), []);
      // Progress, and when it changed, are part of the club's view of the draw; notes are not.
      const seen = (await getClubSnapshot(alice)).drawn.find(entry => entry.id === bobAssignment);
      assert.equal(seen?.progress, 'Playing');
      assert.ok(seen?.progressAt && Date.parse(seen.progressAt) >= Date.parse(seen.unwrappedAt!));
      assert.deepEqual(await withActor(alice, transaction => transaction.select().from(playthroughNotes).where(eq(playthroughNotes.assignmentId, bobAssignment))), []);
    });

    await t.test('impossible draws leave draws and results untouched', async () => {
      const impossible = await createDraw(alice, 'game');
      await owner!.query("DELETE FROM game_shelf.shelf_items WHERE media_type = 'game'");
      await addShelfItem(alice, game('Shared title'));
      await addShelfItem(bob, game('Shared-title!'));
      // Both were in the last game draw, so they must have finished it to join this one (030).
      await owner!.query("UPDATE game_shelf.assignments SET progress = 'Finished' WHERE club_id = $1", [club]);
      await setDrawParticipation(alice, 'game', true);
      await setDrawParticipation(bob, 'game', true);
      await assert.rejects(drawType(alice, 'game'), /fair draw is not possible/);
      assert.equal((await getClubSnapshot(alice)).draws.find(draw => draw.mediaType === 'game')?.status, 'open');
      assert.equal((await owner!.query('SELECT * FROM game_shelf.assignments WHERE draw_id=$1', [impossible.id])).rowCount, 0);
    });

    await t.test('transaction actor state never carries over to another user on a pooled connection', async () => {
      for (let i = 0; i < 5; i++) {
        assert.equal((await listClubs(alice)).length, 1);
        assert.equal((await listClubs(outsider)).length, 0);
      }
      const client = await (await import('../../src/server/database')).getPool().connect();
      try { assert.equal((await client.query("SELECT nullif(current_setting('game_shelf.actor_id', true),'') AS actor")).rows[0].actor, null); }
      finally { client.release(); }
    });

    await t.test('Drizzle transactions retain isolation and roll back writes and actor state after callback errors', async () => {
      const failure = new Error('Callback failed after writing');
      await assert.rejects(withActor(alice, async transaction => {
        const { rows: settings } = await transaction.execute<{ actor: string; isolation: string }>(sql`SELECT
          current_setting('game_shelf.actor_id') AS actor, current_setting('transaction_isolation') AS isolation`);
        assert.equal(settings[0].actor, alice);
        assert.equal(settings[0].isolation, 'repeatable read');
        await transaction.insert(shelfItems).values({
          ownerId: alice, mediaType: 'game', title: 'Rolled back', normalizedTitle: 'rolledback',
          platforms: ['PC'], hours: 5, note: 'Must not persist.',
        });
        throw failure;
      }, 'repeatable read'), error => error === failure);
      assert.equal((await withActor(alice, transaction => transaction.select().from(shelfItems).where(and(eq(shelfItems.ownerId, alice), eq(shelfItems.title, 'Rolled back'))))).length, 0);
      assert.equal((await listClubs(outsider)).length, 0);
      const client = await (await import('../../src/server/database')).getPool().connect();
      try { assert.equal((await client.query("SELECT nullif(current_setting('game_shelf.actor_id', true),'') AS actor")).rows[0].actor, null); }
      finally { client.release(); }
      await assert.rejects(listClubs('you'), /verified member UUID/);
    });

    await t.test('Drizzle column mappings preserve dates, UTC timestamps, decimal durations and bigint IDs', async () => {
      await owner!.query("UPDATE game_shelf.draws SET created_at = '2027-01-08T15:30:12.345+01:00' WHERE id = $1", [drawId]);
      const mapped = (await getClubSnapshot(bob)).draws.find(draw => draw.id === drawId);
      assert.equal(mapped?.createdAt, '2027-01-08T14:30:12.345Z');
      assert.match(mapped?.drawnAt ?? '', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      const saved = await addShelfItem(alice, { ...game("A friend's game"), igdbId: 123456 });
      assert.deepEqual((await getClubSnapshot(bob)).shelves.find(item => item.id === saved.id), saved);
      assert.equal(saved.title, "A friend's game");
      assert.equal(saved.igdbId, 123456);
      assert.equal(typeof saved.hours, 'number');
    });

    await t.test('Drizzle demo seed is repeatable and preserves existing shelves', async () => {
      const runSeed = () => promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/database/seed.ts'], {
        cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', MIGRATION_DATABASE_URL: ownerUrl.toString() },
      });
      assert.match((await runSeed()).stdout, /Seeded 4 demo members, their shelves and an open draw for each media type/);
      const demoClub = '00000000-0000-4000-8000-000000000001';
      // Shelves belong to people; the demo club's are its members' shelves.
      const demoShelves = `SELECT s.id FROM game_shelf.shelf_items s JOIN game_shelf.memberships m ON m.user_id = s.owner_id WHERE m.club_id = $1`;
      const demoItem = (await owner!.query(`${demoShelves} LIMIT 1`, [demoClub])).rows[0].id;
      await owner!.query("UPDATE game_shelf.shelf_items SET note='Preserved edit' WHERE id=$1", [demoItem]);
      const before = (await owner!.query(`SELECT count(*)::int AS n FROM (${demoShelves}) s`, [demoClub])).rows[0].n;
      assert.match((await runSeed()).stdout, /already exists/);
      assert.equal((await owner!.query('SELECT note FROM game_shelf.shelf_items WHERE id=$1', [demoItem])).rows[0].note, 'Preserved edit');
      assert.equal((await owner!.query(`SELECT count(*)::int AS n FROM (${demoShelves}) s`, [demoClub])).rows[0].n, before);
      const picks = (await owner!.query(`SELECT d.media_type, count(p.id)::int AS n FROM game_shelf.draws d LEFT JOIN game_shelf.draw_picks p ON p.draw_id = d.id
        WHERE d.club_id=$1 GROUP BY 1 ORDER BY 1`, [demoClub])).rows;
      // The demo "you" has fewer than five of each, so only the three friends are in the draws.
      assert.deepEqual(picks.map(row => row.n), [15, 15, 15], 'each demo communal shelf has five from each member whose shelf counts');
    });

    await t.test('application refuses an owner connection that would bypass row security', async () => {
      await closeDatabase();
      process.env.DATABASE_URL = ownerUrl.toString();
      await assert.rejects(listClubs(alice), /restricted runtime role/);
      const response = await health();
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { status: 'unavailable', database: 'unavailable' });
      await closeDatabase();
      process.env.DATABASE_URL = runtimeUrl.toString();
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

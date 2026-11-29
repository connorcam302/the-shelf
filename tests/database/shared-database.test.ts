import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import pg from 'pg';
import { eq, sql } from 'drizzle-orm';
import { assignments, nominations, rounds } from '../../src/db/schema';
import { loadEnvConfig } from '@next/env';
import { migrate } from '../../scripts/database/migrate.mjs';
import { databaseReady, withActor, closeDatabase } from '../../src/server/database';
import { GET as health } from '../../src/app/api/health/route';
import { addNomination, addPlaythroughNote, createRound, drawRound, getRoundState, listClubs,
  removeNomination, setParticipation, updateProgress } from '../../src/server/club-repository';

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
    await owner.query("INSERT INTO game_shelf.clubs (id,name) VALUES ($1,'Test club')", [club]);
    await owner.query("INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,'organizer'),($1,$3,'member')", [club, alice, bob]);
    const makeRound = (month: string) => createRound(alice, club, {
      month, title: 'Test round', submissionDeadline: new Date(Date.now() + 86400000).toISOString(),
      revealAt: new Date(Date.now() + 172800000).toISOString(), maxNominations: 3,
    });
    const game = (title: string) => ({ title, cover: '', platforms: ['PC'], hours: 5, note: 'Worth playing.', color: '#405b4e' });
    const round = await makeRound('2026-10-01');

    await t.test('runtime role and schema are ready; missing actor and outsiders see no club data', async () => {
      assert.equal(await databaseReady(), true);
      const response = await health();
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: 'ok', database: 'ready' });
      assert.equal(typeof round.submissionDeadline, 'string');
      assert.equal((await listClubs(alice)).length, 1);
      assert.equal((await listClubs(outsider)).length, 0);
      await assert.rejects(getRoundState(outsider, round.id), /unavailable/);
      const runtime = new pg.Client({ connectionString: runtimeUrl.toString() });
      await runtime.connect();
      try {
        assert.equal((await runtime.query('SELECT * FROM game_shelf.rounds')).rowCount, 0);
        assert.equal((await runtime.query('SELECT * FROM game_shelf.nominations')).rowCount, 0);
        await assert.rejects(runtime.query("INSERT INTO game_shelf.clubs(name) VALUES ('Untrusted')"), /permission denied/);
      } finally { await runtime.end(); }
    });

    await t.test('only an organizer can create a round; outsiders cannot join', async () => {
      await assert.rejects(createRound(bob, club, { month: '2026-11-01', title: 'Blocked',
        submissionDeadline: new Date(Date.now() + 86400000).toISOString(),
        revealAt: new Date(Date.now() + 172800000).toISOString(), maxNominations: 3 }), /row-level security/);
      await assert.rejects(setParticipation(outsider, round.id, true), /unavailable/);
      await setParticipation(alice, round.id, true);
      await setParticipation(bob, round.id, true);
    });

    let aGame: Awaited<ReturnType<typeof addNomination>>;
    let bGame: Awaited<ReturnType<typeof addNomination>>;
    await t.test('members share nominations; duplicate titles, forged contributors, and other-member edits are blocked', async () => {
      aGame = await addNomination(alice, round.id, game('TUNIC'));
      bGame = await addNomination(bob, round.id, game('Celeste'));
      assert.equal((await getRoundState(bob, round.id)).games.length, 2);
      await assert.rejects(addNomination(alice, round.id, game(' tunic! ')), (error: Error & { code?: string }) => {
        assert.equal(error.code, '23505');
        assert.match(error.message, /duplicate key/);
        return true;
      });
      await assert.rejects(removeNomination(bob, aGame.id), /unavailable/);
      await assert.rejects(withActor(bob, transaction => transaction.insert(nominations).values({
        roundId: round.id, clubId: club, contributorId: alice, title: 'Forged', normalizedTitle: 'forged', platforms: ['PC'], hours: 5, note: 'No',
      })), /row-level security/);
      // Client-supplied normalized titles are replaced by the database.
      await assert.rejects(withActor(alice, transaction => transaction.insert(nominations).values({
        roundId: round.id, clubId: club, contributorId: alice, title: 'TUNIC!', normalizedTitle: 'fake-unique-title', platforms: ['PC'], hours: 5, note: 'No',
      })), /duplicate key/);
    });

    await t.test('nomination limits survive concurrent requests', async () => {
      const result = await Promise.allSettled(['One', 'Two', 'Three'].map(title => addNomination(alice, round.id, game(title))));
      assert.equal(result.filter(item => item.status === 'fulfilled').length, 2);
      assert.equal((await getRoundState(alice, round.id)).games.filter(g => g.contributorId === alice).length, 3);
    });

    await t.test('films and albums persist with separate limits and membership security', async () => {
      const film = { ...game('TUNIC'), mediaType: 'film' as const, creator: 'A director', platforms: [], hours: 1.95 };
      const saved = await addNomination(alice, round.id, film);
      assert.equal(saved.mediaType, 'film');
      assert.equal(saved.creator, 'A director');
      assert.equal(saved.hours, 1.95);
      const result = await Promise.allSettled(['Film two', 'Film three', 'Film four'].map(title => addNomination(alice, round.id, { ...film, title })));
      assert.equal(result.filter(item => item.status === 'fulfilled').length, 2);
      await addNomination(alice, round.id, { ...film, mediaType: 'music', creator: 'An artist', hours: 0.75 });
      const state = await getRoundState(bob, round.id);
      assert.equal(state.collection.filter(item => item.mediaType === 'film').length, 3);
      assert.equal(state.collection.filter(item => item.mediaType === 'music').length, 1);
      assert.ok(state.games.every(item => item.mediaType === 'game'));
      await assert.rejects(addNomination(outsider, round.id, { ...film, title: 'Outsider film' }), /unavailable/);
      await assert.rejects(removeNomination(bob, saved.id), /unavailable/);
      await assert.rejects(addNomination(bob, round.id, { ...film, title: 'Invalid platforms', platforms: ['PC'] }), /check constraint/);
    });

    await t.test('partial and self assignments roll back without storing a draw', async () => {
      await assert.rejects(withActor(alice, async transaction => {
        await transaction.execute(sql`INSERT INTO game_shelf.assignments
          (round_id,club_id,recipient_id,contributor_id,nomination_id,normalized_title)
          SELECT round_id,club_id,${alice},contributor_id,id,normalized_title FROM game_shelf.nominations WHERE id = ${bGame.id}`);
        await transaction.update(rounds).set({ status: 'drawn' }).where(eq(rounds.id, round.id));
      }), /assign every participant/);
      await assert.rejects(withActor(alice, async transaction => {
        await transaction.execute(sql`INSERT INTO game_shelf.assignments
          (round_id,club_id,recipient_id,contributor_id,nomination_id,normalized_title)
          SELECT round_id,club_id,${alice},contributor_id,id,normalized_title FROM game_shelf.nominations WHERE id = ${aGame.id}`);
      }), /check constraint/);
      assert.equal((await owner!.query('SELECT * FROM game_shelf.assignments WHERE round_id=$1', [round.id])).rowCount, 0);
      assert.equal((await getRoundState(alice, round.id)).round.status, 'open');
    });

    await t.test('only one concurrent organizer draw can commit; nominations and participation lock afterward', async () => {
      await assert.rejects(drawRound(bob, round.id), /Only this club/);
      const results = await Promise.allSettled([drawRound(alice, round.id), drawRound(alice, round.id)]);
      assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
      assert.equal((await owner!.query('SELECT * FROM game_shelf.assignments WHERE round_id=$1', [round.id])).rowCount, 2);
      await assert.rejects(addNomination(bob, round.id, game('Late')), /closed/);
      await assert.rejects(setParticipation(bob, round.id, false), /closed/);
      await assert.rejects(withActor(alice, transaction => transaction.update(rounds).set({ status: 'open' }).where(eq(rounds.id, round.id))), /cannot be reopened/);
    });

    let bobAssignment: string;
    await t.test('assignments stay private until reveal, including the ordinary organizer view', async () => {
      assert.equal((await getRoundState(bob, round.id)).assignment, null);
      assert.equal((await getRoundState(alice, round.id)).assignment, null);
      bobAssignment = (await owner!.query('SELECT id FROM game_shelf.assignments WHERE round_id=$1 AND recipient_id=$2', [round.id, bob])).rows[0].id;
      await assert.rejects(updateProgress(bob, bobAssignment, 'Playing'), /until the reveal/);
      await assert.rejects(addPlaythroughNote(bob, bobAssignment, 'Too early'), /until the reveal/);
      assert.equal((await withActor(bob, transaction => transaction.select().from(assignments).where(eq(assignments.roundId, round.id)))).length, 0);
      // Owner advances the fixture clock; runtime roles cannot rewrite deadlines.
      await owner!.query("UPDATE game_shelf.rounds SET submission_deadline=now()-interval '2 days', reveal_at=now()-interval '1 day' WHERE id=$1", [round.id]);
      assert.equal((await getRoundState(bob, round.id)).assignment?.contributorId, alice);
    });

    await t.test('progress and notes persist across connections; members cannot alter someone else’s result', async () => {
      await updateProgress(bob, bobAssignment, 'Playing');
      await addPlaythroughNote(bob, bobAssignment, 'A favourite moment.');
      await assert.rejects(updateProgress(alice, bobAssignment, 'Finished'), /unavailable/);
      await assert.rejects(updateProgress(bob, bobAssignment, 'Invalid'), /check constraint/);
      await closeDatabase();
      const saved = await getRoundState(bob, round.id);
      assert.equal(saved.assignment?.progress, 'Playing');
      assert.equal(saved.notes[0].body, 'A favourite moment.');
      assert.equal((await getRoundState(alice, round.id)).notes.length, 0);
    });

    await t.test('impossible draws leave rounds and results untouched', async () => {
      const impossible = await makeRound('2026-11-01');
      await setParticipation(alice, impossible.id, true);
      await setParticipation(bob, impossible.id, true);
      await addNomination(alice, impossible.id, game('Shared title'));
      await addNomination(bob, impossible.id, game('Shared-title!'));
      await assert.rejects(drawRound(alice, impossible.id), /fair draw is not possible/);
      assert.equal((await getRoundState(alice, impossible.id)).round.status, 'open');
      assert.equal((await owner!.query('SELECT * FROM game_shelf.assignments WHERE round_id=$1', [impossible.id])).rowCount, 0);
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
      const rollback = await makeRound('2026-12-01');
      const failure = new Error('Callback failed after writing');
      await assert.rejects(withActor(alice, async transaction => {
        const { rows: settings } = await transaction.execute<{ actor: string; isolation: string }>(sql`SELECT
          current_setting('game_shelf.actor_id') AS actor, current_setting('transaction_isolation') AS isolation`);
        assert.equal(settings[0].actor, alice);
        assert.equal(settings[0].isolation, 'repeatable read');
        await transaction.insert(nominations).values({
          roundId: rollback.id, clubId: club, contributorId: alice, title: 'Rolled back', normalizedTitle: 'rolledback',
          platforms: ['PC'], hours: 5, note: 'Must not persist.',
        });
        throw failure;
      }, 'repeatable read'), error => error === failure);
      assert.equal((await getRoundState(alice, rollback.id)).collection.length, 0);
      assert.equal((await listClubs(outsider)).length, 0);
      const client = await (await import('../../src/server/database')).getPool().connect();
      try { assert.equal((await client.query("SELECT nullif(current_setting('game_shelf.actor_id', true),'') AS actor")).rows[0].actor, null); }
      finally { client.release(); }
      await assert.rejects(listClubs('you'), /verified member UUID/);
    });

    await t.test('Drizzle column mappings preserve dates, UTC timestamps, decimal durations and bigint IDs', async () => {
      const year = new Date().getUTCFullYear() + 1;
      const mapped = await createRound(alice, club, {
        month: `${year}-01-01`, title: 'Typed values', maxNominations: 3,
        submissionDeadline: `${year}-01-08T15:30:12.345+01:00`, revealAt: `${year}-01-09T15:30:12.345+01:00`,
      });
      assert.equal(mapped.month, `${year}-01-01`);
      assert.equal(mapped.submissionDeadline, `${year}-01-08T14:30:12.345Z`);
      assert.equal(mapped.revealAt, `${year}-01-09T14:30:12.345Z`);
      const saved = await addNomination(alice, mapped.id, { ...game("A friend's game"), igdbId: 123456 });
      const state = await getRoundState(bob, mapped.id);
      assert.deepEqual(state.round, mapped);
      assert.deepEqual(state.games[0], saved);
      assert.equal(saved.title, "A friend's game");
      assert.equal(saved.igdbId, 123456);
      assert.equal(typeof saved.hours, 'number');
    });

    await t.test('Drizzle demo seed is repeatable and preserves existing nominations', async () => {
      const runSeed = () => promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/database/seed.ts'], {
        cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', MIGRATION_DATABASE_URL: ownerUrl.toString() },
      });
      assert.match((await runSeed()).stdout, /Seeded 4 demo members and 8 nominations/);
      const demoRound = '00000000-0000-4000-8000-000000000002';
      const demoNomination = (await owner!.query('SELECT id FROM game_shelf.nominations WHERE round_id=$1 LIMIT 1', [demoRound])).rows[0].id;
      await owner!.query("UPDATE game_shelf.nominations SET note='Preserved edit' WHERE id=$1", [demoNomination]);
      assert.match((await runSeed()).stdout, /already exists/);
      assert.equal((await owner!.query('SELECT note FROM game_shelf.nominations WHERE id=$1', [demoNomination])).rows[0].note, 'Preserved edit');
      assert.equal((await owner!.query('SELECT * FROM game_shelf.nominations WHERE round_id=$1', [demoRound])).rowCount, 8);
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

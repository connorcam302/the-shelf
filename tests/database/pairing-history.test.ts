import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { eq, sql } from 'drizzle-orm';
import { loadEnvConfig } from '@next/env';
import { clubs, draws, recentPairings } from '../../src/db/schema';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase, withActor } from '../../src/server/database';
import { addShelfItem, createRound, drawType, setDrawParticipation, setPairingHistoryRounds } from '../../src/server/club-repository';
import { MIN_SHELF_ITEMS } from '../../src/lib/media';

loadEnvConfig(process.cwd());

const pairs = (rows: { recipientId: string; contributorId: string }[]) =>
  rows.map(row => `${row.recipientId}<${row.contributorId}`).sort();

test('database draws avoid recent pairings within each club’s configured window', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured.');
  assert.notEqual(process.env.NODE_ENV, 'production', 'Database tests are for development only.');
  const previousUrl = process.env.DATABASE_URL;
  const name = `game_shelf_pairing_test_${randomUUID().replaceAll('-', '')}`;
  const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL);
  const runtimeUrl = new URL(previousUrl);
  const admin = new pg.Client({ connectionString: ownerUrl.toString() });
  await admin.connect();
  let owner: pg.Client | undefined;
  try {
    // An isolated database per run; the working club is never touched.
    await admin.query(`CREATE DATABASE "${name}"`);
    ownerUrl.pathname = runtimeUrl.pathname = `/${name}`;
    await migrate(ownerUrl.toString(), { quiet: true });
    process.env.DATABASE_URL = runtimeUrl.toString();
    owner = new pg.Client({ connectionString: ownerUrl.toString() });
    await owner.connect();
    const alice = randomUUID(), bob = randomUUID(), carol = randomUUID(), outsider = randomUUID(), club = randomUUID();
    for (const [id, displayName] of [[alice, 'Alice'], [bob, 'Bob'], [carol, 'Carol'], [outsider, 'Outsider']]) {
      await owner.query('INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,$2,$3,$4)', [id, displayName, displayName[0], ['PC']]);
    }
    await owner.query("INSERT INTO game_shelf.clubs (id,name) VALUES ($1,'History club')", [club]);
    await owner.query("INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,'organizer'),($1,$3,'member'),($1,$4,'member')", [club, alice, bob, carol]);
    const label = { [alice]: 'alice', [bob]: 'bob', [carol]: 'carol' } as Record<string, string>;
    const named = (rows: { recipientId: string; contributorId: string }[]) =>
      pairs(rows.map(row => ({ recipientId: label[row.recipientId], contributorId: label[row.contributorId] })));
    const year = new Date().getUTCFullYear() + 2;
    // Each member keeps a fresh shelf of five games per month and gives one, so every draw uses all three.
    const openRound = async (month: number) => {
      const round = await createRound(alice, club, {
        month: `${year}-${String(month).padStart(2, '0')}-01`, title: `Round ${month}`, perMember: { game: 1 },
        submissionDeadline: new Date(Date.now() + 86400000).toISOString(), revealAt: new Date(Date.now() + 172800000).toISOString(),
      });
      for (const [member, title] of [[alice, 'Outer Wilds'], [bob, 'Celeste'], [carol, 'TUNIC']]) {
        await owner!.query('DELETE FROM game_shelf.shelf_items WHERE owner_id = $1', [member]);
        for (let index = 0; index < MIN_SHELF_ITEMS; index++) {
          await addShelfItem(member, { title: `${title} ${month}.${index}`, cover: '', platforms: ['PC'], hours: 5, note: 'Worth playing.', color: '#405b4e' });
        }
        await setDrawParticipation(member, 'game', true);
      }
      return round;
    };
    const drawRound = async (_actor: string, roundId: string) => drawType(alice, 'game', roundId);
    const gameDraw = async (roundId: string) => (await withActor(alice, transaction => transaction.select({ id: draws.id }).from(draws)
      .where(sql`${draws.roundId} = ${roundId} AND ${draws.mediaType} = 'game'`)))[0].id;
    // With three people there are exactly two possible draws: the two 3-cycles.
    const cycleA = pairs([{ recipientId: 'alice', contributorId: 'bob' }, { recipientId: 'bob', contributorId: 'carol' }, { recipientId: 'carol', contributorId: 'alice' }]);
    const cycleB = pairs([{ recipientId: 'alice', contributorId: 'carol' }, { recipientId: 'bob', contributorId: 'alice' }, { recipientId: 'carol', contributorId: 'bob' }]);

    let first: string[], second: string[];
    await t.test('new clubs default to a three-round window; the next draw avoids last round’s pairings', async () => {
      const [settings] = await withActor(alice, transaction => transaction.select({ historyRounds: clubs.pairingHistoryRounds }).from(clubs).where(eq(clubs.id, club)));
      assert.equal(settings.historyRounds, 3);
      const january = await drawRound(alice, (await openRound(1)).id);
      assert.deepEqual(january.repeatedPairings, []);
      first = named(january.assignments);
      assert.ok([cycleA, cycleB].some(cycle => cycle.join() === first.join()));
      const february = await drawRound(alice, (await openRound(2)).id);
      second = named(february.assignments);
      assert.notDeepEqual(second, first);
      assert.deepEqual(february.repeatedPairings, []);
    });

    await t.test('when every possible draw repeats, the draw still succeeds and reports the repeats', async () => {
      const march = await drawRound(alice, (await openRound(3)).id);
      // Both cycles were used in the last three rounds, so all three pairings must repeat.
      assert.equal(march.assignments.length, 3);
      assert.equal(march.repeatedPairings.length, 3);
      assert.equal(march.repeatsMinimal, true);
      const stored = (await owner!.query('SELECT a.recipient_id AS "recipientId", a.contributor_id AS "contributorId" FROM game_shelf.assignments a JOIN game_shelf.rounds r ON r.id = a.round_id WHERE r.club_id = $1 AND r.month = $2', [club, `${year}-03-01`])).rows;
      assert.deepEqual(named(stored), named(march.assignments));
      // The less recent cycle (two rounds ago) is repeated rather than last round's.
      assert.deepEqual(named(march.assignments), first);
      assert.ok(march.repeatedPairings.every(pairing => pairing.roundsAgo === 2));
    });

    await t.test('organizers can narrow the window; members, outsiders and invalid values are refused', async () => {
      await assert.rejects(setPairingHistoryRounds(bob, club, 1), /Only this club/);
      await assert.rejects(setPairingHistoryRounds(outsider, club, 1), /Only this club/);
      await assert.rejects(setPairingHistoryRounds(alice, club, 25), /between 0 and 24/);
      await assert.rejects(setPairingHistoryRounds(alice, club, 1.5), /between 0 and 24/);
      await assert.rejects(withActor(alice, transaction => transaction.update(clubs).set({ name: 'Renamed' }).where(eq(clubs.id, club))), /permission denied/);
      await assert.rejects(withActor(alice, transaction => transaction.execute(sql`UPDATE game_shelf.clubs SET pairing_history_rounds = 99 WHERE id = ${club}`)), /check constraint/);
      await setPairingHistoryRounds(alice, club, 1);
      // Only March (cycle "first") is recent now, so April must use the other cycle.
      const april = await drawRound(alice, (await openRound(4)).id);
      assert.deepEqual(named(april.assignments), second);
      assert.deepEqual(april.repeatedPairings, []);
    });

    await t.test('the history view honours row-level security and the club window', async () => {
      const may = await openRound(5);
      const mayDraw = await gameDraw(may.id);
      const forOrganizer = await withActor(alice, transaction => transaction.select().from(recentPairings).where(eq(recentPairings.drawId, mayDraw)));
      assert.equal(forOrganizer.length, 3);
      assert.ok(forOrganizer.every(row => row.roundsAgo === 1));
      await setPairingHistoryRounds(alice, club, 3);
      const wider = await withActor(alice, transaction => transaction.select().from(recentPairings).where(eq(recentPairings.drawId, mayDraw)));
      assert.deepEqual(wider.map(row => row.roundsAgo).sort(), [1, 1, 1, 2, 2, 2, 3, 3, 3]);
      // Draws are private until reveal; open rounds never contribute history.
      assert.equal((await withActor(bob, transaction => transaction.select().from(recentPairings))).length, 0);
      assert.equal((await withActor(outsider, transaction => transaction.select().from(recentPairings))).length, 0);
      await owner!.query("UPDATE game_shelf.rounds r SET submission_deadline=now()-interval '2 days', reveal_at=now()-interval '1 day' WHERE club_id=$1 AND EXISTS (SELECT FROM game_shelf.draws d WHERE d.round_id = r.id AND d.status = 'drawn')", [club]);
      const forBob = await withActor(bob, transaction => transaction.select().from(recentPairings).where(eq(recentPairings.drawId, mayDraw)));
      assert.equal(forBob.length, 3);
      assert.ok(forBob.every(row => row.recipientId === bob));
      const runtime = new pg.Client({ connectionString: runtimeUrl.toString() });
      await runtime.connect();
      try { assert.equal((await runtime.query('SELECT * FROM game_shelf.recent_pairings')).rowCount, 0); }
      finally { await runtime.end(); }
    });

    await t.test('a zero window disables the preference without weakening hard rules', async () => {
      await setPairingHistoryRounds(alice, club, 0);
      const draw = await drawRound(alice, (await withActor(alice, transaction => transaction.execute<{ id: string }>(sql`SELECT round_id AS id FROM game_shelf.draws WHERE club_id = ${club} AND media_type = 'game' AND status = 'open'`))).rows[0].id);
      assert.deepEqual(draw.repeatedPairings, []);
      assert.ok([cycleA, cycleB].some(cycle => cycle.join() === named(draw.assignments).join()));
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

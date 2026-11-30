import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { sql } from 'drizzle-orm';
import { loadEnvConfig } from '@next/env';
import { assignments } from '../../src/db/schema';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase, withActor } from '../../src/server/database';
import { addShelfItem, createRound, drawType, saveReview, setDrawParticipation, updateProgress } from '../../src/server/club-repository';
import { getClubSnapshot, openRound } from '../../src/server/club-membership';
import { getClubHistory } from '../../src/server/club-history';
import type { ReviewInput } from '../../src/lib/reviews';

loadEnvConfig(process.cwd());

const item = (title: string, mediaType: 'game' | 'film' = 'game') => mediaType === 'game'
  ? { title, mediaType, cover: '', platforms: ['PC'], hours: 5, note: 'Worth it.', color: '#405b4e' }
  : { title, mediaType, creator: 'A director', cover: '', platforms: [], hours: 2, note: 'Worth it.', color: '#405b4e' };
const review = (change: Partial<ReviewInput> = {}): ReviewInput => ({ rating: 4, body: 'Lovely.', amount: 'finished', hoursPlayed: null, recommend: true, spoiler: false, ...change });
const later = (days: number) => new Date(Date.now() + days * 86400000).toISOString();

test('past months: revealed history for the club, nothing unrevealed, nothing from other clubs', async t => {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured.');
  assert.notEqual(process.env.NODE_ENV, 'production', 'Database tests are for development only.');
  const previousUrl = process.env.DATABASE_URL;
  const name = `game_shelf_history_test_${randomUUID().replaceAll('-', '')}`;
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
    const db = owner;

    const [alice, bob, carol, olive, oscar, club, otherClub] = Array.from({ length: 7 }, randomUUID);
    for (const [id, displayName] of [[alice, 'Alice'], [bob, 'Bob'], [carol, 'Carol'], [olive, 'Olive'], [oscar, 'Oscar']]) {
      await db.query('INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,$2,$3,$4)', [id, displayName, displayName[0], ['PC']]);
    }
    await db.query("INSERT INTO game_shelf.clubs (id,name) VALUES ($1,'History club'),($2,'Other club')", [club, otherClub]);
    await db.query(`INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,'organizer'),($1,$3,'member'),($1,$4,'member'),
      ($5,$6,'organizer'),($5,$7,'member')`, [club, alice, bob, carol, otherClub, olive, oscar]);
    const year = new Date().getUTCFullYear() + 5;
    const month = (index: number) => `${year}-${String(index).padStart(2, '0')}`;
    /** Ends a round's joining (and its reveal unless `revealed` is false), as time passing would. */
    const endRound = (roundId: string, revealed = true) => db.query(`UPDATE game_shelf.rounds SET submission_deadline = now() - interval '2 days',
      reveal_at = ${revealed ? "now() - interval '1 day'" : "now() + interval '5 days'"} WHERE id = $1`, [roundId]);
    const roundId = async (clubId: string, index: number) => (await db.query('SELECT id FROM game_shelf.rounds WHERE club_id = $1 AND month = $2', [clubId, `${month(index)}-01`])).rows[0].id as string;
    const drawIds = async (index: number) => (await db.query(`SELECT d.id FROM game_shelf.draws d JOIN game_shelf.rounds r ON r.id = d.round_id
      WHERE r.club_id = $1 AND r.month = $2`, [club, `${month(index)}-01`])).rows.map(row => row.id as string);
    const pastAssignments = (actor: string, ids: string[]) => withActor(actor, async tx =>
      (await tx.execute<{ id: string; recipient_id: string }>(sql`SELECT id, recipient_id FROM game_shelf_private.past_assignments(${`{${ids.join(',')}}`}::uuid[])`)).rows);

    for (const [member, game, film] of [[alice, 'Alpha Quest', 'Alpha Film'], [bob, 'Beta Hunt', 'Beta Film'], [carol, 'Gamma Drift', 'Gamma Film']] as const) {
      await addShelfItem(member, item(game));
      await addShelfItem(member, item(`${game} II`));
      await addShelfItem(member, item(film, 'film'));
    }
    for (const [member, game] of [[olive, 'Other One'], [oscar, 'Other Two']] as const) await addShelfItem(member, item(game));

    // Month 1: drawn, archived when month 2 opens, but its reveal is still to come.
    await createRound(alice, club, { month: `${month(1)}-01`, title: 'Month one', perMember: { game: 1 }, submissionDeadline: later(1), revealAt: later(2) });
    for (const member of [alice, bob, carol]) await setDrawParticipation(member, 'game', true);
    await drawType(alice, 'game');
    await endRound(await roundId(club, 1), false);

    // Month 2: games drawn and revealed; films joined but never run, so skipped.
    await openRound(alice, { month: month(2), submissionDeadline: later(1), revealAt: later(2), perMember: { game: 1, film: 1 } });
    for (const member of [alice, bob, carol]) await setDrawParticipation(member, 'game', true);
    for (const member of [alice, bob]) await setDrawParticipation(member, 'film', true);
    await drawType(alice, 'game');
    await endRound(await roundId(club, 2));

    await t.test('the latest round is never history, even once revealed', async () => {
      const history = await getClubHistory(bob);
      assert.deepEqual(history.rounds.map(round => round.month), [`${month(1)}-01`], 'only earlier rounds');
      assert.deepEqual(await pastAssignments(bob, await drawIds(2)), [], 'the current month keeps its own privacy');
      assert.deepEqual(await pastAssignments(alice, await drawIds(2)), [], 'organizers too');
    });

    // The other club has a past, revealed round of its own.
    await createRound(olive, otherClub, { month: `${month(1)}-01`, title: 'Other one', perMember: { game: 1 }, submissionDeadline: later(1), revealAt: later(2) });
    for (const member of [olive, oscar]) await setDrawParticipation(member, 'game', true);
    await drawType(olive, 'game');
    await endRound(await roundId(otherClub, 1));
    await createRound(olive, otherClub, { month: `${month(2)}-01`, title: 'Other two', submissionDeadline: later(1), revealAt: later(2) });

    // Month 3 opens: month 2 becomes history, its game draw archived and its film draw skipped.
    await openRound(alice, { month: month(3), submissionDeadline: later(1), revealAt: later(2) });
    const bobsPastGame = (await db.query(`SELECT a.id FROM game_shelf.assignments a JOIN game_shelf.rounds r ON r.id = a.round_id
      WHERE a.recipient_id = $1 AND r.month = $2`, [bob, `${month(2)}-01`])).rows[0].id as string;

    await t.test('members see who received what in revealed past draws', async () => {
      const history = await getClubHistory(carol);
      assert.deepEqual(history.rounds.map(round => round.month), [`${month(2)}-01`, `${month(1)}-01`], 'newest first');
      const [second, first] = history.rounds;
      const games = second.draws.find(draw => draw.mediaType === 'game')!;
      assert.equal(games.status, 'archived');
      assert.equal(games.revealed, true);
      assert.deepEqual(games.assignments.map(entry => entry.recipientId).sort(), [alice, bob, carol].sort(), 'everyone’s, not only Carol’s');
      for (const entry of games.assignments) {
        const pick = games.picks.find(candidate => candidate.id === entry.pickId)!;
        assert.equal(pick.contributorId, entry.contributorId);
        assert.notEqual(entry.recipientId, entry.contributorId);
        assert.equal(entry.progress, 'Not started');
      }
      const films = second.draws.find(draw => draw.mediaType === 'film')!;
      assert.equal(films.status, 'skipped');
      assert.deepEqual(films.participantIds.sort(), [alice, bob].sort());
      assert.deepEqual([films.assignments, films.reviews], [[], []]);
      assert.equal(second.draws.length, 3, 'all three draws, even those that never ran');
      // Month 1 was drawn but never revealed: its communal shelf, but no assignments.
      const hidden = first.draws.find(draw => draw.mediaType === 'game')!;
      assert.equal(hidden.status, 'archived');
      assert.equal(hidden.revealed, false);
      assert.equal(hidden.picks.length, 3);
      assert.deepEqual([hidden.assignments, hidden.reviews], [[], []]);
    });

    await t.test('unrevealed draws stay hidden at the database, for organizers too', async () => {
      const ids = await drawIds(1);
      assert.deepEqual(await pastAssignments(bob, ids), []);
      assert.deepEqual(await pastAssignments(alice, ids), []);
      assert.deepEqual((await getClubHistory(alice)).rounds.find(round => round.month === `${month(1)}-01`)!.draws.flatMap(draw => draw.assignments), []);
      // Members still read only their own assignments directly (008); history goes through past_assignments.
      const direct = await withActor(bob, tx => tx.select({ recipientId: assignments.recipientId }).from(assignments));
      assert.deepEqual([...new Set(direct.map(row => row.recipientId))], [bob]);
    });

    await t.test('other clubs see none of it, and their history is their own', async () => {
      assert.deepEqual(await pastAssignments(olive, await drawIds(2)), [], 'a revealed past draw of another club');
      const theirs = await getClubHistory(oscar);
      assert.deepEqual(theirs.rounds.map(round => round.title), ['Other one']);
      assert.deepEqual(theirs.rounds[0].draws.find(draw => draw.mediaType === 'game')!.assignments.map(entry => entry.recipientId).sort(), [olive, oscar].sort());
      const ours = await getClubHistory(bob);
      assert.ok(ours.rounds.every(round => round.title !== 'Other one'));
    });

    await t.test('a member reviews their own past assignment from history, and the reminder goes', async () => {
      assert.deepEqual((await getClubSnapshot(bob)).pastReviewsDue, []);
      await updateProgress(bob, bobsPastGame, 'Finished');
      const due = (await getClubSnapshot(bob)).pastReviewsDue;
      assert.equal(due.length, 1);
      assert.equal(due[0].assignmentId, bobsPastGame);
      assert.equal(due[0].roundTitle, (await db.query('SELECT title FROM game_shelf.rounds WHERE id = $1', [await roundId(club, 2)])).rows[0].title);
      assert.equal(due[0].mediaType, 'game');
      assert.deepEqual((await getClubSnapshot(carol)).pastReviewsDue, [], 'nobody else is reminded about Bob’s');
      await saveReview(bob, bobsPastGame, review({ spoiler: true, body: 'The butler did it.' }));
      assert.deepEqual((await getClubSnapshot(bob)).pastReviewsDue, []);
      await saveReview(bob, bobsPastGame, review({ rating: 2.5, spoiler: true, body: 'On reflection, the butler did it.' }));
      const games = (await getClubHistory(carol)).rounds[0].draws.find(draw => draw.mediaType === 'game')!;
      const reviews = games.reviews.filter(entry => entry.assignmentId === bobsPastGame);
      assert.equal(reviews.length, 1, 'edited in place');
      assert.equal(reviews[0].rating, 2.5);
      assert.equal(reviews[0].spoiler, true, 'spoilers are flagged for the UI to fold, not removed');
      assert.equal(games.assignments.find(entry => entry.id === bobsPastGame)!.progress, 'Finished', 'progress is shared once revealed');
      await assert.rejects(saveReview(carol, bobsPastGame, review()), /unavailable/, 'only the recipient reviews it');
    });

    await t.test('history pages back through older months', async () => {
      const first = await getClubHistory(bob, { limit: 1 });
      assert.deepEqual(first.rounds.map(round => round.month), [`${month(2)}-01`]);
      assert.equal(first.hasMore, true);
      const next = await getClubHistory(bob, { limit: 1, before: first.rounds[0].month });
      assert.deepEqual(next.rounds.map(round => round.month), [`${month(1)}-01`]);
      assert.equal(next.hasMore, false);
      // A cursor at or after the latest round still never reaches it.
      assert.deepEqual((await getClubHistory(bob, { before: `${year + 3}-01-01` })).rounds.map(round => round.month), [`${month(2)}-01`, `${month(1)}-01`]);
    });

    await t.test('the runtime role cannot call it without being a member', async () => {
      const stranger = randomUUID();
      await db.query("INSERT INTO game_shelf.users (id, display_name, initials) VALUES ($1, 'Stranger', 'S')", [stranger]);
      assert.deepEqual(await pastAssignments(stranger, await drawIds(2)), []);
      await assert.rejects(getClubHistory(stranger), /not a member/);
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

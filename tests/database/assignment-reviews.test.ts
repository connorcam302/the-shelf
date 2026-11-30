import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { and, eq, sql } from 'drizzle-orm';
import { loadEnvConfig } from '@next/env';
import { assignmentReviews, draws, shelfItems } from '../../src/db/schema';
import { migrate } from '../../scripts/database/migrate.mjs';
import { closeDatabase, withActor } from '../../src/server/database';
import { addShelfItem, createRound, drawType, rejectAssignment, saveReview, setDrawParticipation, updateProgress } from '../../src/server/club-repository';
import { getClubSnapshot } from '../../src/server/club-membership';
import type { ReviewInput } from '../../src/lib/reviews';

loadEnvConfig(process.cwd());

const game = (title: string) => ({ title, mediaType: 'game' as const, cover: '', platforms: ['PC'], hours: 5, note: 'Worth it.', color: '#405b4e' });
const review = (change: Partial<ReviewInput> = {}): ReviewInput => ({ rating: 4.5, body: 'Loved the ending.', amount: 'finished', hoursPlayed: 12, recommend: true, spoiler: false, ...change });
const normalize = (title: string) => title.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A fresh database per run; the working club is never touched. */
async function isolatedDatabase(prefix: string) {
  assert.ok(process.env.MIGRATION_DATABASE_URL, 'Run bun run db:setup before database tests.');
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured.');
  assert.notEqual(process.env.NODE_ENV, 'production', 'Database tests are for development only.');
  const name = `${prefix}_${randomUUID().replaceAll('-', '')}`;
  const ownerUrl = new URL(process.env.MIGRATION_DATABASE_URL);
  const runtimeUrl = new URL(process.env.DATABASE_URL);
  const admin = new pg.Client({ connectionString: ownerUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  ownerUrl.pathname = runtimeUrl.pathname = `/${name}`;
  await migrate(ownerUrl.toString(), { quiet: true });
  const owner = new pg.Client({ connectionString: ownerUrl.toString() });
  await owner.connect();
  return {
    owner, runtimeUrl,
    async drop() {
      await owner.end();
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
    },
  };
}

test('finished-it reviews: recipient-only, revealed, and recorded as consumed', async t => {
  const previousUrl = process.env.DATABASE_URL;
  const db = await isolatedDatabase('game_shelf_reviews_test');
  const { owner } = db;
  try {
    process.env.DATABASE_URL = db.runtimeUrl.toString();
    const [alice, bob, carol, outsider, club, otherClub] = Array.from({ length: 6 }, randomUUID);
    for (const [id, name] of [[alice, 'Alice'], [bob, 'Bob'], [carol, 'Carol'], [outsider, 'Outsider']] as const) {
      await owner.query('INSERT INTO game_shelf.users (id, display_name, initials, platforms) VALUES ($1,$2,$3,$4)', [id, name, name[0], ['PC']]);
    }
    await owner.query("INSERT INTO game_shelf.clubs (id,name) VALUES ($1,'Review club'),($2,'Other club')", [club, otherClub]);
    await owner.query("INSERT INTO game_shelf.memberships (club_id,user_id,role) VALUES ($1,$2,'organizer'),($1,$3,'member'),($1,$4,'member'),($5,$6,'organizer')",
      [club, alice, bob, carol, otherClub, outsider]);
    const year = new Date().getUTCFullYear() + 4;
    const later = (days: number) => new Date(Date.now() + days * 86400000).toISOString();
    const round = await createRound(alice, club, { month: `${year}-01-01`, title: 'January', perMember: { game: 1 }, submissionDeadline: later(1), revealAt: later(2) });
    for (const [member, title] of [[alice, 'Alpha Quest'], [bob, 'Beta Hunt'], [carol, 'Gamma Drift']] as const) {
      await addShelfItem(member, game(title));
      await setDrawParticipation(member, 'game', true);
    }
    await drawType(alice, 'game');
    const mine = async (member: string) => (await getClubSnapshot(member)).assignments.find(entry => entry.mediaType === 'game')!;
    const consumedFor = async (member: string) => (await owner.query('SELECT normalized_title, assignment_id FROM game_shelf.consumed_items WHERE member_id = $1', [member])).rows;

    await t.test('nobody can review before the reveal', async () => {
      const id = (await owner.query('SELECT id FROM game_shelf.assignments WHERE recipient_id = $1', [bob])).rows[0].id as string;
      await assert.rejects(saveReview(bob, id, review()), /unavailable until the reveal/);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`SELECT game_shelf_private.save_review(${id}, 4, 'Early', 'finished', NULL, true, false)`)), /after the reveal/);
    });

    await owner.query("UPDATE game_shelf.rounds SET submission_deadline = now() - interval '2 days', reveal_at = now() - interval '1 day' WHERE id = $1", [round.id]);
    const bobs = await mine(bob);
    const bobsTitle = (await getClubSnapshot(bob)).draws.find(draw => draw.mediaType === 'game')!.picks.find(pick => pick.id === bobs.gameId)!.title;

    await t.test('a review needs the assignment marked finished or stopped', async () => {
      assert.equal(bobs.review, null);
      await updateProgress(bob, bobs.id, 'Playing');
      await assert.rejects(saveReview(bob, bobs.id, review()), /Mark it finished or stopped/);
    });

    await t.test('the recipient saves a review, and the title is recorded as consumed', async () => {
      await updateProgress(bob, bobs.id, 'Finished');
      await saveReview(bob, bobs.id, review({ rating: 0 }));
      const after = await mine(bob);
      assert.equal(after.review?.rating, 0, '0 is a valid rating');
      assert.equal(after.review?.body, 'Loved the ending.');
      assert.equal(after.review?.pickId, bobs.gameId);
      assert.equal(after.canSwap, false, 'a reviewed assignment cannot be swapped');
      assert.deepEqual(await consumedFor(bob), [{ normalized_title: normalize(bobsTitle), assignment_id: bobs.id }]);
    });

    await t.test('editing updates the one review and keeps one consumed row', async () => {
      await saveReview(bob, bobs.id, review({ rating: 3.5, body: '  On reflection, a bit long.  ', amount: 'most', hoursPlayed: null, spoiler: true }));
      const rows = await owner.query('SELECT rating::text, body, amount, hours_played, spoiler FROM game_shelf.assignment_reviews WHERE reviewer_id = $1', [bob]);
      assert.deepEqual(rows.rows, [{ rating: '3.5', body: 'On reflection, a bit long.', amount: 'most', hours_played: null, spoiler: true }]);
      assert.equal((await consumedFor(bob)).length, 1);
    });

    await t.test('only the recipient can write it, and only through save_review', async () => {
      await assert.rejects(saveReview(carol, bobs.id, review()), /unavailable/);
      await assert.rejects(withActor(carol, tx => tx.execute(sql`SELECT game_shelf_private.save_review(${bobs.id}, 1, 'Forged', 'finished', NULL, false, false)`)), /unavailable/);
      await assert.rejects(withActor(outsider, tx => tx.execute(sql`SELECT game_shelf_private.save_review(${bobs.id}, 1, 'Forged', 'finished', NULL, false, false)`)), /unavailable/);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`INSERT INTO game_shelf.assignment_reviews (assignment_id, club_id, reviewer_id, draw_id, pick_id, media_type, rating, body, amount, recommend)
        SELECT id, club_id, recipient_id, draw_id, pick_id, 'game', 5, 'Direct', 'finished', true FROM game_shelf.assignments WHERE id = ${bobs.id}`)), /permission denied/);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`UPDATE game_shelf.assignment_reviews SET rating = 5 WHERE assignment_id = ${bobs.id}`)), /permission denied/);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`DELETE FROM game_shelf.assignment_reviews WHERE assignment_id = ${bobs.id}`)), /permission denied/);
      await assert.rejects(withActor(bob, tx => tx.execute(sql`INSERT INTO game_shelf.consumed_items (club_id, member_id, media_type, normalized_title, title)
        VALUES (${club}, ${bob}, 'game', 'x', 'x')`)), /permission denied/);
    });

    await t.test('the database checks the rating, review, amount and hours', async () => {
      const call = (rating: string, body: string, amount: string, hours: string) => withActor(bob, tx => tx.execute(
        sql`SELECT game_shelf_private.save_review(${bobs.id}, ${rating}::numeric, ${body}, ${amount}, nullif(${hours}, '')::integer, true, false)`));
      await assert.rejects(call('4.25', 'Fine', 'finished', ''), /check constraint/);
      await assert.rejects(call('5.5', 'Fine', 'finished', ''), /check constraint/);
      await assert.rejects(call('-0.5', 'Fine', 'finished', ''), /check constraint/);
      await assert.rejects(call('4', '   ', 'finished', ''), /check constraint/);
      await assert.rejects(call('4', 'x'.repeat(601), 'finished', ''), /check constraint/);
      await assert.rejects(call('4', 'Fine', 'once', ''), /assignment_reviews_amount_check/, 'an album amount is not a game amount');
      await assert.rejects(call('4', 'Fine', 'finished', '5001'), /check constraint/);
      await assert.rejects(saveReview(bob, bobs.id, review({ amount: 'all' })), /how much of it you played/);
      await call('5', 'Fine', 'finished', '');
      assert.equal((await mine(bob)).review?.rating, 5);
    });

    await t.test('a reviewed assignment cannot be swapped away', async () => {
      // The contributor has something else to swap to, so only the review stands in the way.
      await addShelfItem(bobs.contributorId, game('Spare Parts'));
      await assert.rejects(rejectAssignment(bob, bobs.id), /reviewed this one/);
    });

    await t.test('stopping part way can be reviewed too', async () => {
      const carols = await mine(carol);
      await updateProgress(carol, carols.id, 'Stopped');
      await saveReview(carol, carols.id, review({ rating: 1.5, amount: 'barely', recommend: false }));
      assert.equal((await consumedFor(carol)).length, 1);
    });

    await t.test('club members read revealed reviews; other clubs read none', async () => {
      const snapshot = await getClubSnapshot(alice);
      const reviews = snapshot.draws.find(draw => draw.mediaType === 'game')!.reviews;
      assert.deepEqual(reviews.map(entry => entry.reviewerId).sort(), [bob, carol].sort());
      assert.equal(reviews.find(entry => entry.reviewerId === bob)?.spoiler, false);
      assert.equal((await withActor(outsider, tx => tx.select().from(assignmentReviews))).length, 0);
      // Alice hasn't finished hers, so she has no review.
      assert.equal((await mine(alice)).review, null);
    });

    await t.test('reviews stay editable after the next round opens', async () => {
      await owner.query("UPDATE game_shelf.draws SET status = 'archived' WHERE round_id = $1 AND status = 'drawn'", [round.id]);
      await owner.query("UPDATE game_shelf.draws SET status = 'skipped' WHERE round_id = $1 AND status = 'open'", [round.id]);
      await saveReview(bob, bobs.id, review({ rating: 4 }));
      assert.equal((await owner.query('SELECT rating::float AS r FROM game_shelf.assignment_reviews WHERE reviewer_id = $1', [bob])).rows[0].r, 4);
    });

    await t.test('later draws never give a reviewed title to its reviewer', async () => {
      const next = await createRound(alice, club, { month: `${year}-02-01`, title: 'February', perMember: { game: 1 }, submissionDeadline: later(1), revealAt: later(2) });
      // Bob and the contributor of what he reviewed; that contributor now has a second game too.
      const contributor = bobs.contributorId;
      await addShelfItem(contributor, game('Second Wind'));
      await setDrawParticipation(bob, 'game', true);
      await setDrawParticipation(contributor, 'game', true);
      const [draw] = await withActor(bob, tx => tx.select().from(draws).where(and(eq(draws.roundId, next.id), eq(draws.mediaType, 'game'))));
      const items = await withActor(bob, tx => tx.select().from(shelfItems).where(eq(shelfItems.mediaType, 'game')));
      const reviewed = items.find(item => item.ownerId === contributor && item.title === bobsTitle)!;
      const second = items.find(item => item.ownerId === contributor && item.title === 'Second Wind')!;
      const bobsOwn = items.find(item => item.ownerId === bob)!;
      // Force a communal shelf whose only option for Bob is the title he reviewed: the draw refuses it.
      await withActor(alice, tx => tx.execute(sql`SELECT game_shelf_private.replace_draw_picks(${draw.id}, ${`{${reviewed.id},${bobsOwn.id}}`}::uuid[])`));
      await assert.rejects(drawType(alice, 'game'), /No compatible game for Bob/);
      // So does the database, even for a hand-written assignment.
      const picks = (await owner.query('SELECT id, contributor_id, normalized_title FROM game_shelf.draw_picks WHERE draw_id = $1', [draw.id])).rows;
      const forbidden = picks.find(pick => pick.contributor_id === contributor);
      await owner.query('BEGIN');
      await assert.rejects(owner.query(`INSERT INTO game_shelf.assignments (round_id, club_id, draw_id, recipient_id, contributor_id, pick_id, normalized_title)
        VALUES ($1, $2, $3, $4, $5, $6, $7)`, [next.id, club, draw.id, bob, contributor, forbidden.id, forbidden.normalized_title]), /already had that title/);
      await owner.query('ROLLBACK');
      await withActor(alice, tx => tx.execute(sql`SELECT game_shelf_private.replace_draw_picks(${draw.id}, ${`{${second.id},${bobsOwn.id}}`}::uuid[])`));
      await drawType(alice, 'game');
      const assigned = (await owner.query(`SELECT p.title FROM game_shelf.assignments a JOIN game_shelf.draw_picks p ON p.id = a.pick_id
        WHERE a.draw_id = $1 AND a.recipient_id = $2`, [draw.id, bob])).rows;
      assert.deepEqual(assigned, [{ title: 'Second Wind' }]);
    });
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = previousUrl;
    await db.drop();
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoMembers, normalizeTitle } from './club';
import { demoHistory, demoPastRounds, monthsBefore } from './demo-history';
import { historyMonthName, mergeHistory, parseHistoryCursor, reviewsDue, updateHistoryAssignment, type ClubHistory } from './history';
import { parseReview } from './reviews';

/** The month the preview runs in these tests; its sample history is the two months before. */
const PREVIEW_MONTH = '2026-10-01';

test('history cursors accept a round month only', () => {
  assert.equal(parseHistoryCursor('2026-09'), '2026-09-01');
  assert.equal(parseHistoryCursor('2026-09-01'), '2026-09-01');
  for (const value of [null, undefined, '', '2026-13', '2026-9', '2026-09-15', '2026-09-01T00:00', "2026-09'; DROP TABLE rounds; --", '../2026-09']) {
    assert.equal(parseHistoryCursor(value), null, String(value));
  }
});

test('month names drop the year only within the current year', () => {
  const today = new Date('2026-11-30T12:00:00Z');
  assert.equal(historyMonthName('2026-09-01', today), 'September');
  assert.equal(historyMonthName('2025-12-01', today), 'December 2025');
});

test('monthsBefore steps back across years', () => {
  assert.equal(monthsBefore('2026-10-01', 1), '2026-09-01');
  assert.equal(monthsBefore('2026-01-01', 1), '2025-12-01');
  assert.equal(monthsBefore('2026-02-01', 14), '2024-12-01');
});

test('the preview history follows the current month, across years', () => {
  assert.deepEqual(demoHistory('2027-01-01').rounds.map(round => [round.month, round.title]), [['2026-12-01', 'December 2026'], ['2026-11-01', 'November 2026']]);
});

test('the preview history is a believable, private-by-default past', () => {
  const history = demoHistory(PREVIEW_MONTH);
  assert.deepEqual(history.rounds.map(round => round.month), ['2026-09-01', '2026-08-01'], 'newest first, before the preview month');
  const members = new Map(demoMembers.map(member => [member.id, member]));
  for (const round of history.rounds) {
    for (const draw of round.draws) {
      if (!draw.revealed) { assert.deepEqual([draw.assignments, draw.reviews], [[], []], 'unrevealed draws show no assignments or reviews'); continue; }
      assert.equal(new Set(draw.picks.map(pick => normalizeTitle(pick.title))).size, draw.picks.length, 'one copy of each title');
      assert.equal(new Set(draw.assignments.map(entry => entry.pickId)).size, draw.assignments.length, 'each pick drawn once');
      for (const assignment of draw.assignments) {
        const pick = draw.picks.find(entry => entry.id === assignment.pickId);
        assert.ok(pick, 'assignments come from the communal shelf');
        assert.notEqual(assignment.recipientId, assignment.contributorId, 'nobody receives their own');
        assert.equal(pick.contributorId, assignment.contributorId);
        if (draw.mediaType === 'game') assert.ok(pick.platforms.some(platform => members.get(assignment.recipientId)!.platforms.includes(platform)), 'playable');
      }
      for (const review of draw.reviews) {
        const assignment = draw.assignments.find(entry => entry.id === review.assignmentId)!;
        assert.equal(review.reviewerId, assignment.recipientId, 'reviews are by the recipient');
        assert.ok(['Finished', 'Stopped'].includes(assignment.progress), 'only finished or stopped assignments are reviewed');
        assert.equal(typeof parseReview(review, draw.mediaType), 'object', 'sample reviews pass validation');
      }
    }
  }
  const received = history.rounds.flatMap(round => round.draws.flatMap(draw => draw.assignments.map(assignment =>
    `${assignment.recipientId}:${draw.mediaType}:${normalizeTitle(draw.picks.find(pick => pick.id === assignment.pickId)!.title)}`)));
  assert.equal(new Set(received).size, received.length, 'nobody is given the same title twice');
  assert.ok(history.rounds[0].draws.some(draw => draw.reviews.some(review => review.spoiler)), 'a spoiler review to fold away');
  assert.ok(history.rounds[1].draws.some(draw => draw.status === 'skipped'), 'a draw that never ran');
});

test('reviews due: own finished or stopped assignments without a review', () => {
  const history = demoHistory(PREVIEW_MONTH);
  const due = reviewsDue(history.rounds, 'you');
  assert.equal(due.length, 1, 'Connor finished last month’s game without reviewing it');
  assert.equal(due[0].mediaType, 'game');
  assert.equal(due[0].roundTitle, 'September 2026');
  assert.ok(due[0].title.length > 0);
  // Others' unreviewed assignments are never the member's reminder.
  assert.ok(reviewsDue(history.rounds, 'maya').every(entry => history.rounds.some(round => round.draws.some(draw =>
    draw.assignments.some(assignment => assignment.id === entry.assignmentId && assignment.recipientId === 'maya')))));
});

test('saving a past review or progress updates just that assignment', () => {
  const history = demoHistory(PREVIEW_MONTH);
  const [due] = reviewsDue(history.rounds, 'you');
  const draw = history.rounds[0].draws.find(entry => entry.mediaType === 'game')!;
  const pickId = draw.assignments.find(entry => entry.id === due.assignmentId)!.pickId;
  const review = { rating: 3.5, body: 'Better than I expected.', amount: 'most' as const, hoursPlayed: 4, recommend: true, spoiler: false,
    assignmentId: due.assignmentId, reviewerId: 'you', pickId, mediaType: 'game' as const, updatedAt: '2026-11-30T12:00:00.000Z' };
  const reviewed = updateHistoryAssignment(history, due.assignmentId, { review });
  assert.deepEqual(reviewsDue(reviewed.rounds, 'you'), []);
  const edited = updateHistoryAssignment(reviewed, due.assignmentId, { review: { ...review, rating: 4 } });
  assert.equal(edited.rounds[0].draws[0].reviews.filter(entry => entry.assignmentId === due.assignmentId).length, 1, 'editing replaces the review');
  const playing = updateHistoryAssignment(history, due.assignmentId, { progress: 'Playing' });
  assert.deepEqual(reviewsDue(playing.rounds, 'you'), [], 'not finished: no reminder');
  assert.equal(history.rounds[0].draws[0].reviews.length, demoHistory(PREVIEW_MONTH).rounds[0].draws[0].reviews.length, 'the original is unchanged');
});

test('history pages merge newest first without duplicates', () => {
  const [september, august] = demoHistory(PREVIEW_MONTH).rounds;
  const first: ClubHistory = { rounds: [september], hasMore: true };
  const merged = mergeHistory(first, { rounds: [september, august], hasMore: false });
  assert.deepEqual(merged.rounds.map(round => round.id), [september.id, august.id]);
  assert.equal(merged.hasMore, false);
  assert.equal(mergeHistory(null, first), first);
});

test('the demo seed plan is shared by preview and database seed', () => {
  const plan = demoPastRounds();
  assert.deepEqual(plan.map(round => round.monthsAgo), [1, 2]);
  for (const draw of plan.flatMap(round => round.draws)) {
    if (draw.status === 'skipped') { assert.equal(draw.assignments.length, 0); continue; }
    assert.equal(draw.assignments.length, draw.participantIds.length, 'a complete draw assigns everyone');
    for (const entry of draw.assignments) assert.ok(draw.pickItemIds.includes(entry.itemId));
  }
});

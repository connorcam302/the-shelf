import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseClubAction } from './club-api';
import { REVIEW_AMOUNTS, REVIEW_MAX_LENGTH, amountLabel, needsReview, parseReview, ratingLabel, validRating, playTargetHours, playTargetText } from './reviews';

const review = { rating: 3.5, body: '  Gorgeous, and the ending landed.  ', amount: 'finished', hoursPlayed: 22, recommend: true, spoiler: false };

test('ratings run from 0 to 5 in half stars, and 0 is a real rating', () => {
  for (const rating of [0, 0.5, 1, 2.5, 4.5, 5]) assert.equal(validRating(rating), true, String(rating));
  for (const rating of [-0.5, 5.5, 0.25, 3.3, NaN, Infinity, '3', null, undefined]) assert.equal(validRating(rating), false, String(rating));
  assert.deepEqual(parseReview({ ...review, rating: 0 }, 'game'), { ...review, rating: 0, body: review.body.trim() });
  assert.equal(typeof parseReview({ ...review, rating: undefined }, 'game'), 'string', 'a rating is required');
});

test('the review is required, trimmed and short', () => {
  assert.equal((parseReview(review, 'game') as { body: string }).body, 'Gorgeous, and the ending landed.');
  for (const body of ['', '   ', 'x'.repeat(REVIEW_MAX_LENGTH + 1), 'bad\u0000byte', 42, undefined]) {
    assert.equal(typeof parseReview({ ...review, body }, 'game'), 'string', JSON.stringify(body));
  }
  assert.equal(typeof parseReview({ ...review, body: `  ${'x'.repeat(REVIEW_MAX_LENGTH)}  ` }, 'game'), 'object', 'the cap applies after trimming');
});

test('how much they got through uses each media type’s own words', () => {
  assert.deepEqual(REVIEW_AMOUNTS.game.map(option => option.label), ['Finished it', 'Most of it', 'About half', 'A little', 'Barely started']);
  assert.equal(typeof parseReview({ ...review, amount: 'once', hoursPlayed: null }, 'music'), 'object');
  assert.equal(typeof parseReview({ ...review, amount: 'once' }, 'game'), 'string', 'an album amount is not a game amount');
  assert.equal(typeof parseReview({ ...review, amount: 'all', hoursPlayed: null }, 'film'), 'object');
  assert.equal(typeof parseReview({ ...review, amount: undefined }, 'film'), 'string', 'the amount is required');
  // Without a media type (the API's shape check), any media type's amount passes; the server checks again.
  assert.equal(typeof parseReview({ ...review, amount: 'many' }), 'object');
  assert.equal(typeof parseReview({ ...review, amount: 'loads' }), 'string');
  assert.equal(amountLabel('film', 'part'), 'Part of it');
});

test('hours played are required whole hours for games, and for games only', () => {
  for (const hoursPlayed of [undefined, null, '']) assert.equal(parseReview({ ...review, hoursPlayed }, 'game'), 'Enter roughly how many hours you played.');
  // The API's shape check doesn't know the media type yet; the server re-checks with it.
  assert.equal((parseReview({ ...review, hoursPlayed: undefined }) as { hoursPlayed: number | null }).hoursPlayed, null);
  assert.equal((parseReview({ ...review, hoursPlayed: 0 }, 'game') as { hoursPlayed: number | null }).hoursPlayed, 0);
  for (const hoursPlayed of [-1, 2.5, 5001, '12']) assert.equal(typeof parseReview({ ...review, hoursPlayed }, 'game'), 'string', String(hoursPlayed));
  assert.equal(typeof parseReview({ ...review, amount: 'all', hoursPlayed: 2 }, 'film'), 'string');
});

test('the play target is 15 hours, or the whole game if it is shorter', () => {
  assert.equal(playTargetHours(40), 15);
  assert.equal(playTargetHours(15), 15);
  assert.equal(playTargetHours(6), 6);
  assert.equal(playTargetHours(0.5), 1);
  assert.equal(playTargetText(40), 'Play at least 15 hours.');
  assert.equal(playTargetText(6), 'Play it to the end (about 6 hours).');
  assert.equal(playTargetText(1), 'Play it to the end (about 1 hour).');
});

test('recommend is required; spoiler defaults to false', () => {
  assert.equal(typeof parseReview({ ...review, recommend: undefined }, 'game'), 'string');
  assert.equal(typeof parseReview({ ...review, recommend: 'yes' }, 'game'), 'string');
  assert.equal((parseReview({ ...review, spoiler: undefined }, 'game') as { spoiler: boolean }).spoiler, false);
  assert.equal(typeof parseReview({ ...review, spoiler: 'true' }, 'game'), 'string');
  for (const value of [null, [], 'great', 5]) assert.equal(typeof parseReview(value, 'game'), 'string');
});

test('finishing or stopping asks for a review until one is saved', () => {
  assert.equal(needsReview('Finished', null), true);
  assert.equal(needsReview('Stopped', null), true);
  assert.equal(needsReview('Finished', { rating: 4 }), false);
  assert.equal(needsReview('Playing', null), false);
  assert.equal(needsReview('Not started', null), false);
});

test('ratings read naturally', () => {
  assert.equal(ratingLabel(0), 'No stars');
  assert.equal(ratingLabel(0.5), '½ star');
  assert.equal(ratingLabel(1), '1 star');
  assert.equal(ratingLabel(3.5), '3½ stars');
  assert.equal(ratingLabel(5), '5 stars');
});

const assignment = '6f1c3c8e-4b8f-4f39-9a51-0b1b8e0a6d2a';

test('the review action validates its review and discards identities', () => {
  const parsed = parseClubAction({ action: 'review', assignmentId: assignment, reviewerId: 'someone-else', review: { ...review, reviewerId: 'x', clubId: 'y' } });
  assert.deepEqual(parsed, { action: 'review', assignmentId: assignment, review: { ...review, body: review.body.trim() } });
  for (const value of [{ action: 'review', review }, { action: 'review', assignmentId: 'mine', review }, { action: 'review', assignmentId: assignment },
    { action: 'review', assignmentId: assignment, review: { ...review, rating: 4.2 } }]) {
    assert.equal(typeof parseClubAction(value), 'string', JSON.stringify(value));
  }
});

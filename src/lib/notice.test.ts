import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTION_NOTICE_BONUS_MS, MAX_NOTICE_MS, MIN_NOTICE_MS, noticeDuration } from './notice';

test('short notices stay for the minimum time', () => {
  assert.equal(noticeDuration('Your progress was saved.'), MIN_NOTICE_MS);
});

test('a notice with Undo stays longer than the same notice without it', () => {
  const text = 'Yoshi was taken off your shelf.';
  assert.equal(noticeDuration(text, true), noticeDuration(text) + ACTION_NOTICE_BONUS_MS);
});

test('longer notices stay longer, up to a limit', () => {
  const medium = 'Your browser storage is full. These changes are available for this session only.';
  assert.ok(noticeDuration(medium) > MIN_NOTICE_MS);
  assert.equal(noticeDuration('word '.repeat(200), true), MAX_NOTICE_MS);
});

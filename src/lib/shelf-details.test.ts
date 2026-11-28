import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseWallArtwork, clockHandAngles } from './shelf-details';

test('wall artwork samples the whole collection and skips empty covers', () => {
  const games = [
    { id: 'empty', title: 'Empty', cover: ' ' },
    { id: 'first', title: 'First', cover: '/first.jpg' },
    { id: 'last', title: 'Last', cover: '/last.jpg' },
  ];
  assert.equal(chooseWallArtwork(games, () => 0).id, 'first');
  assert.equal(chooseWallArtwork(games, () => 0.999).id, 'last');
  assert.equal(chooseWallArtwork([]).cover, '/covers/journey.jpg');
});

test('clock hands use local time, interpolate the hour, and wrap at noon', () => {
  const halfPastThree = clockHandAngles(new Date(2026, 9, 6, 15, 30));
  assert.ok(Math.abs(halfPastThree.minute + Math.PI) < 1e-12);
  assert.equal(halfPastThree.hour, -3.5 * Math.PI / 6);
  const noon = clockHandAngles(new Date(2026, 9, 6, 12, 0));
  assert.equal(Math.abs(noon.hour), 0);
  assert.equal(Math.abs(noon.minute), 0);
  assert.deepEqual(noon, clockHandAngles(new Date(2026, 9, 7, 0, 0)));
});

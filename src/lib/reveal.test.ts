import assert from 'node:assert/strict';
import test from 'node:test';
import { demoGames, demoMembers } from './club';
import { createTeaseOrder } from './reveal';

test('anticipation uses unique, playable games from friends and never changes the winner', () => {
  const before = JSON.stringify(demoGames);
  const result = createTeaseOrder(demoGames, 'tunic', demoMembers[0], () => 0);
  assert.equal(result.length, 4);
  assert.equal(new Set(result).size, 4);
  assert.ok(!result.includes('tunic'));
  assert.ok(result.every(id => demoGames.find(game => game.id === id)?.contributorId !== 'you'));
  assert.equal(JSON.stringify(demoGames), before);
});

test('a small candidate pool does not repeat boxes or invent nominations', () => {
  assert.deepEqual(createTeaseOrder([demoGames[0], demoGames[6]], 'tunic', demoMembers[0]), []);
  assert.deepEqual(createTeaseOrder(demoGames, 'tunic', { ...demoMembers[0], platforms: ['unsupported'] }), []);
  assert.equal(createTeaseOrder([demoGames[2], demoGames[6]], 'tunic', demoMembers[0]).length, 1);
});

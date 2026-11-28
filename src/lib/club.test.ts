import assert from 'node:assert/strict';
import test from 'node:test';
import { demoGames, demoMembers, generateAssignments, normalizeTitle, upgradeDemoGames, DEMO_SEED_VERSION, type Game, type Member } from './club';
import { existsSync } from 'node:fs';

const member = (id: string, platforms = ['PC']): Member => ({ id, name: id, initials: id, platforms });
const game = (id: string, contributorId: string, title = id, platforms = ['PC']): Game => ({
  id, contributorId, title, platforms, cover: '', hours: 1, note: '', color: '',
});

test('starter shelf has at least 64 distinct games with local covers and valid contributors', () => {
  assert.ok(demoGames.length >= 64);
  assert.equal(new Set(demoGames.map(game => game.id)).size, demoGames.length);
  assert.equal(new Set(demoGames.map(game => normalizeTitle(game.title))).size, demoGames.length);
  for (const game of demoGames) {
    assert.ok(demoMembers.some(member => member.id === game.contributorId));
    assert.ok(game.note.trim().length > 0);
    assert.ok(game.hours > 0 && game.platforms.includes('PC'));
    assert.ok(existsSync(new URL(`../../public${game.cover}`, import.meta.url)), `Missing cover for ${game.title}`);
  }
  assert.ok(demoGames.filter(game => game.contributorId === 'you').length < 3);
});

test('older shelves upgrade without replacing custom games or restoring removed original nominations', () => {
  const custom = game('custom', 'you', 'Hades');
  const saved = [...demoGames.slice(1, 8), custom];
  const before = JSON.stringify(saved);
  const upgraded = upgradeDemoGames(saved);
  assert.equal(upgraded.length, 63);
  assert.ok(upgraded.includes(custom));
  assert.ok(!upgraded.some(game => game.id === 'outer-wilds'));
  assert.equal(upgraded.filter(game => normalizeTitle(game.title) === 'hades').length, 1);
  assert.equal(JSON.stringify(saved), before);
  assert.deepEqual(upgradeDemoGames(upgraded), upgraded);
  const removed = upgraded.filter(game => game.id !== 'bastion');
  assert.equal(upgradeDemoGames(removed, DEMO_SEED_VERSION), removed);
});

test('demo draws always satisfy all invariants and do not mutate their input', () => {
  const before = JSON.stringify({ demoMembers, demoGames });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const draw = generateAssignments(demoMembers, demoGames);
    assert.equal(draw.length, demoMembers.length);
    assert.equal(new Set(draw.map((a) => a.recipientId)).size, draw.length);
    assert.equal(new Set(draw.map((a) => a.contributorId)).size, draw.length);
    assert.equal(new Set(draw.map((a) => a.gameId)).size, draw.length);
    const titles: string[] = [];
    for (const assignment of draw) {
      assert.notEqual(assignment.recipientId, assignment.contributorId);
      const selected = demoGames.find((g) => g.id === assignment.gameId)!;
      const recipient = demoMembers.find((m) => m.id === assignment.recipientId)!;
      assert.equal(selected.contributorId, assignment.contributorId);
      assert.ok(selected.platforms.some((p) => recipient.platforms.includes(p)));
      titles.push(normalizeTitle(selected.title));
    }
    assert.equal(new Set(titles).size, draw.length);
  }
  assert.equal(JSON.stringify({ demoMembers, demoGames }), before);
});

test('two members swap contributors', () => {
  assert.deepEqual(generateAssignments([member('a'), member('b')], [game('a1', 'a'), game('b1', 'b')]), [
    { recipientId: 'a', contributorId: 'b', gameId: 'b1' },
    { recipientId: 'b', contributorId: 'a', gameId: 'a1' },
  ]);
});

test('selects games compatible with recipients, including normalized platform names', () => {
  const members = [member('a', ['switch']), member('b', ['PC'])];
  const games = [game('a1', 'a', 'One', ['PC']), game('b1', 'b', 'Two', [' Switch ']), game('b2', 'b', 'Three', ['Xbox'])];
  assert.equal(generateAssignments(members, games)[0].gameId, 'b1');
});

test('joint matching chooses an alternative when two contributors share a title', () => {
  const members = [member('a'), member('b'), member('c')];
  const games = [game('a1', 'a', 'Shared Game'), game('b1', 'b', ' shared-game! '), game('b2', 'b', 'Alternative'), game('c1', 'c', 'Third')];
  for (let i = 0; i < 30; i += 1) {
    const draw = generateAssignments(members, games);
    assert.ok(draw.some((a) => a.gameId === 'b2'));
    assert.ok(!draw.some((a) => a.gameId === 'b1'));
  }
});

test('rejects unavoidable duplicate titles even when submission IDs differ', () => {
  assert.throws(() => generateAssignments([member('a'), member('b')], [game('a1', 'a', 'TUNIC'), game('b1', 'b', 'tunic!')]), /different titles/);
});

test('rejects impossible contributor matching even if each recipient has a compatible game', () => {
  const members = [member('a', ['PC']), member('b', ['PC']), member('c', ['Switch'])];
  const games = [game('a1', 'a', 'One', ['Switch']), game('b1', 'b', 'Two', ['Switch']), game('c1', 'c', 'Three', ['PC'])];
  assert.throws(() => generateAssignments(members, games), /fair draw is not possible/);
});

test('explains missing submissions and missing compatible games', () => {
  assert.throws(() => generateAssignments([member('a'), member('b')], [game('a1', 'a')]), /b must submit/);
  assert.throws(() => generateAssignments([member('a', ['Xbox']), member('b')], [game('a1', 'a'), game('b1', 'b')]), /No compatible game for a/);
  assert.throws(() => generateAssignments([member('a')], []), /At least two/);
});

test('rejects ambiguous IDs and ignores games from nonparticipants', () => {
  assert.throws(() => generateAssignments([member('a'), member('a')], []), /unique member ID/);
  assert.throws(() => generateAssignments([member('a'), member('b')], [game('same', 'a'), game('same', 'b')]), /unique game ID/);
  const draw = generateAssignments([member('a'), member('b')], [game('a1', 'a'), game('b1', 'b'), game('outsider', 'c')]);
  assert.ok(draw.every((a) => a.gameId !== 'outsider'));
});

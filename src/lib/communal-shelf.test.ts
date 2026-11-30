import assert from 'node:assert/strict';
import test from 'node:test';
import { drawAssignments, normalizeTitle, seededRandom, type Game, type Member } from './club';
import { chooseReplacement, fairShares, isFairSplit, selectCommunalShelf } from './communal-shelf';

const member = (id: string, platforms = ['PC']): Member => ({ id, name: id, initials: id, platforms });
const item = (id: string, contributorId: string, title = id, platforms = ['PC']): Game => ({
  id, contributorId, title, platforms, cover: '', hours: 1, note: 'n', color: '#405b4e',
});
const shelf = (owner: string, count: number, platforms = ['PC']) =>
  Array.from({ length: count }, (_, index) => item(`${owner}-${index}`, owner, `${owner} title ${index}`, platforms));
const countBy = (picks: Game[]) => picks.reduce<Record<string, number>>((counts, pick) => ({ ...counts, [pick.contributorId]: (counts[pick.contributorId] ?? 0) + 1 }), {});

test('everyone gives the same share when every shelf is big enough', () => {
  const members = ['a', 'b', 'c'].map(id => member(id));
  const result = selectCommunalShelf({ participants: members, items: members.flatMap(m => shelf(m.id, 10)), perMember: 3, random: seededRandom(1) });
  assert.deepEqual(countBy(result.picks), { a: 3, b: 3, c: 3 });
  assert.equal(result.drawable, true);
  assert.equal(new Set(result.picks.map(pick => pick.id)).size, 9);
});

test('a short shelf spills its shortfall evenly over the others (8 each, one member has 5)', () => {
  const sizes = { short: 5, b: 20, c: 20, d: 20 };
  for (let seed = 0; seed < 30; seed += 1) {
    const shares = fairShares(sizes, 8, ['short', 'b', 'c', 'd'].sort(() => seededRandom(seed)() - 0.5));
    assert.equal(shares.short, 5);
    assert.deepEqual([shares.b, shares.c, shares.d].sort(), [9, 9, 9]);
    assert.ok(isFairSplit(sizes, shares, 8));
  }
  const uneven = fairShares({ short: 6, b: 20, c: 20, d: 20 }, 8, ['short', 'b', 'c', 'd']);
  assert.equal(uneven.short, 6);
  assert.deepEqual([uneven.b, uneven.c, uneven.d].sort(), [8, 9, 9]);
});

test('spill-over stops at what members have, and the total is everything available', () => {
  const shares = fairShares({ a: 1, b: 2, c: 30 }, 5, ['a', 'b', 'c']);
  assert.deepEqual(shares, { a: 1, b: 2, c: 12 });
  const tiny = fairShares({ a: 1, b: 2 }, 5, ['a', 'b']);
  assert.deepEqual(tiny, { a: 1, b: 2 });
  assert.ok(isFairSplit({ a: 1, b: 2 }, tiny, 5));
});

test('the fairness check rejects uneven or short splits', () => {
  const sizes = { a: 5, b: 20, c: 20, d: 20 };
  assert.equal(isFairSplit(sizes, { a: 5, b: 11, c: 8, d: 8 }, 8), false, 'spill-over must be even');
  assert.equal(isFairSplit(sizes, { a: 4, b: 9, c: 9, d: 10 }, 8), false, 'everyone gives their base share');
  assert.equal(isFairSplit(sizes, { a: 5, b: 8, c: 8, d: 8 }, 8), false, 'the shortfall must be made up');
  assert.equal(isFairSplit(sizes, { a: 5, b: 9, c: 9, d: 9, x: 1 }, 8), false, 'only participants contribute');
  assert.equal(isFairSplit({ a: 3, b: 3 }, { a: 4, b: 2 }, 3), false, 'nobody gives more than they have');
});

test('each re-selection is random, and a seed makes it reproducible', () => {
  const members = ['a', 'b', 'c'].map(id => member(id));
  const items = members.flatMap(m => shelf(m.id, 12));
  const ids = (seed: number) => selectCommunalShelf({ participants: members, items, perMember: 3, random: seededRandom(seed) }).picks.map(pick => pick.id).sort().join();
  assert.equal(ids(7), ids(7));
  assert.ok(new Set([1, 2, 3, 4, 5, 6].map(ids)).size > 1);
});

test('a new participant changes the shelf: the total grows and they contribute their share', () => {
  const members = ['a', 'b'].map(id => member(id));
  const items = [...shelf('a', 6), ...shelf('b', 6), ...shelf('c', 6)];
  const before = selectCommunalShelf({ participants: members, items, perMember: 2, random: seededRandom(3) });
  const after = selectCommunalShelf({ participants: [...members, member('c')], items, perMember: 2, random: seededRandom(4) });
  assert.equal(before.picks.length, 4);
  assert.ok(!before.picks.some(pick => pick.contributorId === 'c'), 'non-participants’ shelves are never sampled');
  assert.deepEqual(countBy(after.picks), { a: 2, b: 2, c: 2 });
});

test('titles another participant already contributed are only used to fill a share', () => {
  const members = ['a', 'b'].map(id => member(id));
  const items = [item('a1', 'a', 'Celeste'), item('a2', 'a', 'Tunic'), item('b1', 'b', 'Celeste'), item('b2', 'b', 'Firewatch'), item('b3', 'b', 'Hades')];
  for (let seed = 0; seed < 20; seed += 1) {
    const { picks } = selectCommunalShelf({ participants: members, items, perMember: 2, random: seededRandom(seed) });
    assert.equal(new Set(picks.map(pick => normalizeTitle(pick.title))).size, picks.length);
  }
});

test('games: re-samples until a complete draw is possible', () => {
  // Only one of a's games runs on b's Switch; a random two-of-ten sample usually misses it.
  const members = [member('a', ['PC', 'Switch']), member('b', ['Switch'])];
  const items = [...shelf('a', 9, ['PC']), item('a-switch', 'a', 'Switch game', ['Switch']), ...shelf('b', 4, ['Switch'])];
  const result = selectCommunalShelf({ participants: members, items, perMember: 2, mediaType: 'game', random: seededRandom(11) });
  assert.equal(result.drawable, true);
  assert.ok(result.picks.some(pick => pick.id === 'a-switch'));
  assert.doesNotThrow(() => drawAssignments(members, result.picks));
});

test('films and music ignore platforms; consumed titles count against a draw', () => {
  const members = [member('a', ['PC']), member('b', ['Xbox'])];
  const films = [item('fa', 'a', 'Paddington 2', []), item('fb', 'b', 'Arrival', [])];
  assert.equal(selectCommunalShelf({ participants: members, items: films, perMember: 1, mediaType: 'film' }).drawable, true);
  const consumed = { b: new Set([normalizeTitle('Paddington 2')]) };
  assert.equal(selectCommunalShelf({ participants: members, items: films, perMember: 1, mediaType: 'film', consumedTitles: consumed }).drawable, false);
  assert.throws(() => drawAssignments(members, films, { mediaType: 'film', consumedTitles: consumed }), /haven’t already seen or heard/);
});

test('fewer than two participants is never drawable but still lists their share', () => {
  const result = selectCommunalShelf({ participants: [member('a')], items: shelf('a', 5), perMember: 3 });
  assert.equal(result.drawable, false);
  assert.equal(result.picks.length, 3);
});

test('a replacement comes from the same contributor: communal shelf first, then their own shelf', () => {
  const recipient = member('r', ['PC']);
  const picks = [item('p1', 'c', 'Rejected'), item('p2', 'c', 'Other pick'), item('p3', 'x', 'Someone else’s')].map(pick => ({ ...pick, shelfItemId: `s-${pick.id}` }));
  const assignedTitles = new Set([normalizeTitle('Rejected'), normalizeTitle('Someone else’s')]);
  const consumed = new Set([normalizeTitle('Rejected')]);
  const base = { recipient, contributorId: 'c', mediaType: 'game' as const, picks, assignedTitles, consumed, random: seededRandom(2) };
  const ownShelf = [item('s-p1', 'c', 'Rejected'), item('s-p2', 'c', 'Other pick'), item('extra', 'c', 'Extra'), item('console', 'c', 'Console only', ['Xbox'])];
  assert.deepEqual(chooseReplacement({ ...base, shelf: ownShelf }), { source: 'pick', pickId: 'p2' });
  // Once the other pick is taken, fall back to the rest of their shelf, skipping incompatible platforms.
  const taken = new Set([...assignedTitles, normalizeTitle('Other pick')]);
  assert.deepEqual(chooseReplacement({ ...base, assignedTitles: taken, shelf: ownShelf }), { source: 'shelf', itemId: 'extra' });
  // Nothing left the recipient can receive.
  const nothing = chooseReplacement({ ...base, assignedTitles: taken, shelf: ownShelf, consumed: new Set([...consumed, normalizeTitle('Extra')]) });
  assert.equal(nothing, null);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { canReceive, drawAssignments, normalizeTitle, seededRandom, type Game, type Member, type PastPairing } from './club';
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

test('games: the pairing is chosen first, so the recipient’s only playable game goes on the shelf', () => {
  // Only one of a's games runs on b's Switch; a random two-of-ten sample would usually miss it.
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
  const impossible = selectCommunalShelf({ participants: members, items: films, perMember: 1, mediaType: 'film', consumedTitles: consumed });
  assert.equal(impossible.drawable, false);
  assert.equal(impossible.pairing, null);
  assert.match(impossible.problem ?? '', /haven’t already seen or heard/, 'explains why, like the draw');
  assert.equal(impossible.picks.length, 2, 'the shelf is still shown');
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

// ---- Pairing first: who gets whose media, then the shelf, then the items ----

const past = (recipientId: string, contributorId: string, roundsAgo = 1): PastPairing => ({ recipientId, contributorId, roundsAgo });
const PLATFORMS = ['PC', 'Switch', 'PlayStation'];

function randomClub(random: () => number) {
  const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
  const some = () => { const chosen = PLATFORMS.filter(() => random() < 0.5); return chosen.length ? chosen : [pick(PLATFORMS)]; };
  const size = 2 + Math.floor(random() * 6);
  const members = Array.from({ length: size }, (_, i) => member(`m${i}`, some()));
  const titles = Array.from({ length: size * 3 }, (_, i) => `Title ${i}`);
  const items = members.flatMap(m => Array.from({ length: 1 + Math.floor(random() * 8) }, (_, j) => item(`${m.id}-${j}`, m.id, pick(titles), some())));
  const consumedTitles = Object.fromEntries(members.map(m => [m.id, titles.filter(() => random() < 0.1).map(normalizeTitle)]));
  const recentPairings = members.flatMap(r => members.filter(c => c !== r && random() < 0.35).map(c => past(r.id, c.id, 1 + Math.floor(random() * 3))));
  return { members, items, consumedTitles, recentPairings, perMember: 1 + Math.floor(random() * 4) };
}

test('property: the pairing comes first, every recipient’s contributor offers something they can receive, and shares stay fair', () => {
  const generator = seededRandom(20261130);
  let drawable = 0, impossible = 0;
  for (let index = 0; index < 400; index += 1) {
    const club = randomClub(generator);
    const label = `case ${index}`;
    const options = { mediaType: 'game' as const, consumedTitles: club.consumedTitles, recentPairings: club.recentPairings, historyRounds: 3 };
    const input = { participants: club.members, items: club.items, perMember: club.perMember, ...options, random: seededRandom(index) };
    const shelf = selectCommunalShelf(input);
    const sizes = Object.fromEntries(club.members.map(m => [m.id, club.items.filter(i => i.contributorId === m.id).length]));
    assert.ok(isFairSplit(sizes, countBy(shelf.picks), club.perMember), `fair shares: ${label}`);
    assert.equal(new Set(shelf.picks.map(pick => pick.id)).size, shelf.picks.length, label);
    assert.deepEqual(selectCommunalShelf({ ...input, random: seededRandom(index) }), shelf, `deterministic: ${label}`);
    let draw;
    try { draw = drawAssignments(club.members, club.items, { ...options, random: seededRandom(index) }); } catch { draw = null; }
    if (!shelf.pairing) {
      assert.equal(shelf.drawable, false, label);
      assert.equal(draw, null, `no pairing only when no draw is possible from the whole shelves: ${label}`);
      impossible += 1;
      continue;
    }
    drawable += 1;
    assert.equal(shelf.drawable, true, label);
    const { pairings, repeatedPairings } = shelf.pairing;
    // A derangement: everyone gives once and receives once, never from themselves.
    assert.deepEqual(pairings.map(p => p.recipientId), club.members.map(m => m.id), label);
    assert.equal(new Set(pairings.map(p => p.contributorId)).size, pairings.length, label);
    assert.ok(pairings.every(p => p.recipientId !== p.contributorId), label);
    // Each contributor's share includes something their recipient can receive, with no title reserved twice.
    const reservedTitles = new Set<string>();
    for (const { recipientId, contributorId, itemId } of pairings) {
      const reserved = shelf.picks.find(pick => pick.id === itemId);
      assert.ok(reserved, `the reserved item is on the shelf: ${label}`);
      assert.equal(reserved.contributorId, contributorId, label);
      const recipient = club.members.find(m => m.id === recipientId)!;
      assert.ok(canReceive(recipient, reserved, 'game', club.consumedTitles[recipientId]), label);
      reservedTitles.add(normalizeTitle(reserved.title));
    }
    assert.equal(reservedTitles.size, pairings.length, label);
    // Repeats are as few as a draw from the whole shelves could manage, and a draw from the picks matches it.
    assert.ok(draw, label);
    assert.equal(repeatedPairings.length, draw.repeatedPairings.length, `fewest repeats: ${label}`);
    const fromPicks = drawAssignments(club.members, shelf.picks, { ...options, random: seededRandom(index + 1) });
    assert.equal(fromPicks.repeatedPairings.length, repeatedPairings.length, `the draw keeps the pairing’s quality: ${label}`);
  }
  assert.ok(drawable > 150 && impossible > 10, JSON.stringify({ drawable, impossible }));
});

test('the shelf is built for a pairing that avoids last round’s pairings', () => {
  const members = ['a', 'b', 'c'].map(id => member(id));
  const items = members.flatMap(m => shelf(m.id, 6));
  const recentPairings = [past('a', 'b'), past('b', 'c'), past('c', 'a')];
  for (let seed = 0; seed < 20; seed += 1) {
    const result = selectCommunalShelf({ participants: members, items, perMember: 2, recentPairings, random: seededRandom(seed) });
    assert.deepEqual(result.pairing?.pairings.map(p => `${p.recipientId}<${p.contributorId}`), ['a<c', 'b<a', 'c<b']);
    assert.deepEqual(result.pairing?.repeatedPairings, []);
    const draw = drawAssignments(members, result.picks, { recentPairings, random: seededRandom(seed) });
    assert.deepEqual(draw.repeatedPairings, []);
  }
});

test('equally good pairings are chosen at random', () => {
  const members = ['a', 'b', 'c', 'd'].map(id => member(id));
  const items = members.flatMap(m => shelf(m.id, 4));
  const seen = new Set<string>();
  for (let seed = 0; seed < 40; seed += 1) {
    const { pairing } = selectCommunalShelf({ participants: members, items, perMember: 2, random: seededRandom(seed) });
    seen.add(pairing!.pairings.map(p => p.contributorId).join());
  }
  assert.ok(seen.size >= 5, `${seen.size} distinct pairings`); // of the 9 derangements of four people
});

test('a recipient who can only receive from one contributor is paired with them, and that share carries it', () => {
  // c only plays on Switch, and only b owns a Switch game: b must give to c, and b's one-item share is that game.
  const members = [member('a'), member('b'), member('c', ['Switch'])];
  const items = [...shelf('a', 5, ['PC']), ...shelf('b', 5), item('b-switch', 'b', 'Switch only', ['Switch']), ...shelf('c', 5, ['Switch', 'PC'])];
  for (let seed = 0; seed < 20; seed += 1) {
    const result = selectCommunalShelf({ participants: members, items, perMember: 1, random: seededRandom(seed) });
    assert.deepEqual(result.pairing?.pairings.find(p => p.recipientId === 'c'), { recipientId: 'c', contributorId: 'b', itemId: 'b-switch' });
    assert.deepEqual(result.picks.filter(pick => pick.contributorId === 'b').map(pick => pick.id), ['b-switch']);
    const draw = drawAssignments(members, result.picks, { random: seededRandom(seed) });
    assert.equal(draw.assignments.find(a => a.recipientId === 'c')?.gameId, 'b-switch');
  }
});

test('two participants with nothing for each other: the shelf is still listed and the reason is given', () => {
  const members = [member('a', ['Switch']), member('b', ['PC'])];
  const result = selectCommunalShelf({ participants: members, items: [...shelf('a', 3, ['PC']), ...shelf('b', 3, ['PC'])], perMember: 2, random: seededRandom(1) });
  assert.equal(result.drawable, false);
  assert.equal(result.pairing, null);
  assert.match(result.problem ?? '', /No compatible game for a/);
  assert.deepEqual(countBy(result.picks), { a: 2, b: 2 });
});

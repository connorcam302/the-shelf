import assert from 'node:assert/strict';
import test from 'node:test';
import { assignPairedItems, choosePairing, demoGames, demoMembers, drawAssignments, generateAssignments, normalizeTitle, seededRandom, upgradeDemoGames,
  DEFAULT_PAIRING_HISTORY_ROUNDS, DEMO_SEED_VERSION, type Assignment, type Game, type Member, type PastPairing } from './club';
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
  assert.throws(() => generateAssignments([member('a'), member('b')], [game('a1', 'a')]), /b must have at least one game/);
  assert.throws(() => generateAssignments([member('a', ['Xbox']), member('b')], [game('a1', 'a'), game('b1', 'b')]), /No compatible game for a/);
  assert.throws(() => generateAssignments([member('a')], []), /At least two/);
});

test('rejects ambiguous IDs and ignores games from nonparticipants', () => {
  assert.throws(() => generateAssignments([member('a'), member('a')], []), /unique member ID/);
  assert.throws(() => generateAssignments([member('a'), member('b')], [game('same', 'a'), game('same', 'b')]), /unique ID/);
  const draw = generateAssignments([member('a'), member('b')], [game('a1', 'a'), game('b1', 'b'), game('outsider', 'c')]);
  assert.ok(draw.every((a) => a.gameId !== 'outsider'));
});

// ---- Pairing history (PROJECT_PLAN.md §7 soft constraint, §15 property-based tests) ----

const past = (recipientId: string, contributorId: string, roundsAgo = 1): PastPairing => ({ recipientId, contributorId, roundsAgo });

test('defaults to avoiding pairings from the last three rounds', () => {
  assert.equal(DEFAULT_PAIRING_HISTORY_ROUNDS, 3);
});

test('avoids last round’s pairings when another complete draw exists', () => {
  const members = [member('a'), member('b'), member('c')];
  const games = [game('a1', 'a'), game('b1', 'b'), game('c1', 'c')];
  const recentPairings = [past('a', 'b'), past('b', 'c'), past('c', 'a')];
  for (let seed = 0; seed < 40; seed += 1) {
    const result = drawAssignments(members, games, { recentPairings, random: seededRandom(seed) });
    assert.deepEqual(result.assignments.map((a) => `${a.recipientId}<${a.contributorId}`), ['a<c', 'b<a', 'c<b']);
    assert.deepEqual(result.repeatedPairings, []);
  }
});

test('still draws when only repeat pairings are possible, and reports the unavoidable repeats', () => {
  const result = drawAssignments([member('a'), member('b')], [game('a1', 'a'), game('b1', 'b')], {
    recentPairings: [past('a', 'b', 2), past('b', 'a', 1), past('b', 'a', 3)],
  });
  assert.deepEqual(result.assignments, [
    { recipientId: 'a', contributorId: 'b', gameId: 'b1' },
    { recipientId: 'b', contributorId: 'a', gameId: 'a1' },
  ]);
  // Each repeat is reported once, with its most recent occurrence.
  assert.deepEqual(result.repeatedPairings, [past('a', 'b', 2), past('b', 'a', 1)]);
});

test('repeats as few pairings as possible when some are unavoidable', () => {
  // d can only play c's game, so d<c must repeat; everyone else can avoid last round.
  const members = [member('a'), member('b'), member('c'), member('d', ['Switch'])];
  const games = [game('a1', 'a'), game('b1', 'b'), game('c1', 'c', 'c1', ['PC', 'Switch']), game('d1', 'd')];
  const recentPairings = [past('d', 'c'), past('a', 'b'), past('c', 'd')];
  for (let seed = 0; seed < 40; seed += 1) {
    const result = drawAssignments(members, games, { recentPairings, random: seededRandom(seed) });
    assert.deepEqual(result.repeatedPairings, [past('d', 'c')]);
  }
});

test('only pairings within the configured window count, and zero disables the preference', () => {
  const members = [member('a'), member('b'), member('c')];
  const games = [game('a1', 'a'), game('b1', 'b'), game('c1', 'c')];
  const fourRoundsAgo = [past('a', 'b', 4), past('b', 'c', 4), past('c', 'a', 4)];
  const defaultWindow = new Set<string>();
  const disabled = new Set<string>();
  for (let seed = 0; seed < 40; seed += 1) {
    // Default window (3): a pairing four rounds ago is not recent, so both derangements remain possible.
    const draw = drawAssignments(members, games, { recentPairings: fourRoundsAgo, random: seededRandom(seed) });
    assert.deepEqual(draw.repeatedPairings, []);
    defaultWindow.add(draw.assignments.map((a) => a.contributorId).join());
    // A wider window makes the same history count, leaving only the other derangement.
    const wider = drawAssignments(members, games, { recentPairings: fourRoundsAgo, historyRounds: 4, random: seededRandom(seed) });
    assert.deepEqual(wider.assignments.map((a) => a.contributorId), ['c', 'a', 'b']);
    // Zero disables the preference: last round's pairings are neither avoided nor reported.
    const off = drawAssignments(members, games, { recentPairings: [past('a', 'b'), past('b', 'c'), past('c', 'a')], historyRounds: 0, random: seededRandom(seed) });
    assert.deepEqual(off.repeatedPairings, []);
    disabled.add(off.assignments.map((a) => a.contributorId).join());
  }
  assert.equal(defaultWindow.size, 2);
  assert.equal(disabled.size, 2);
  assert.throws(() => drawAssignments(members, games, { historyRounds: -1 }), /whole number/);
  assert.throws(() => drawAssignments(members, games, { historyRounds: 1.5 }), /whole number/);
});

test('a seeded draw is reproducible', () => {
  const recentPairings = demoMembers.flatMap((m, i) => [past(m.id, demoMembers[(i + 1) % demoMembers.length].id)]);
  for (let seed = 0; seed < 10; seed += 1) {
    const first = drawAssignments(demoMembers, demoGames, { recentPairings, random: seededRandom(seed) });
    assert.deepEqual(drawAssignments(demoMembers, demoGames, { recentPairings, random: seededRandom(seed) }), first);
    assert.deepEqual(first.repeatedPairings, []);
  }
});

const PLATFORMS = ['PC', 'Switch', 'PlayStation', 'Xbox'];
const TITLES = Array.from({ length: 24 }, (_, i) => `Title ${String.fromCharCode(65 + i)}`);

type Scenario = { members: Member[]; games: Game[]; recentPairings: PastPairing[]; historyRounds: number };

function randomScenario(random: () => number, size: number, maxGames: number): Scenario {
  const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)];
  const subset = (items: string[]) => {
    const chosen = items.filter(() => random() < 0.45);
    return chosen.length ? chosen : [pick(items)];
  };
  const members = Array.from({ length: size }, (_, i) => member(`m${i}`, subset(PLATFORMS)));
  // A small title pool and sparse platforms produce title clashes and thin compatibility graphs.
  const titlePool = TITLES.slice(0, Math.max(2, Math.ceil(size * (0.8 + random()))));
  const games = members.flatMap((m) => Array.from({ length: 1 + Math.floor(random() * maxGames) }, (_, j) =>
    game(`${m.id}-g${j}`, m.id, pick(titlePool), subset(PLATFORMS))));
  const historyRounds = Math.floor(random() * 5);
  const recentPairings: PastPairing[] = [];
  for (const recipient of members) {
    for (const contributor of members) {
      if (recipient !== contributor && random() < 0.4) recentPairings.push(past(recipient.id, contributor.id, 1 + Math.floor(random() * 5)));
    }
  }
  return { members, games, recentPairings, historyRounds };
}

/** Exhaustive oracle: fewest recent pairings repeated by any complete valid draw, or null if none exists. */
function fewestRepeats({ members, games, recentPairings, historyRounds }: Scenario): number | null {
  const recent = new Set(recentPairings.filter((p) => p.roundsAgo <= historyRounds).map((p) => `${p.recipientId}>${p.contributorId}`));
  const compatible = (recipient: Member, g: Game) => g.contributorId !== recipient.id &&
    g.platforms.some((p) => recipient.platforms.map((x) => x.toLowerCase()).includes(p.toLowerCase()));
  let best: number | null = null;
  const contributors = new Set<string>();
  const titles = new Set<string>();
  (function visit(index: number, repeats: number) {
    if (best !== null && repeats >= best) return;
    if (index === members.length) { best = repeats; return; }
    const recipient = members[index];
    for (const g of games) {
      const title = normalizeTitle(g.title);
      if (!compatible(recipient, g) || contributors.has(g.contributorId) || titles.has(title)) continue;
      contributors.add(g.contributorId); titles.add(title);
      visit(index + 1, repeats + (recent.has(`${recipient.id}>${g.contributorId}`) ? 1 : 0));
      contributors.delete(g.contributorId); titles.delete(title);
    }
  })(0, 0);
  return best;
}

function assertHardRules({ members, games, recentPairings, historyRounds }: Scenario, assignments: Assignment[], repeatedPairings: PastPairing[], label: string) {
  assert.equal(assignments.length, members.length, label);
  assert.deepEqual(assignments.map((a) => a.recipientId), members.map((m) => m.id), label);
  assert.equal(new Set(assignments.map((a) => a.contributorId)).size, assignments.length, label);
  assert.equal(new Set(assignments.map((a) => a.gameId)).size, assignments.length, label);
  const titles = new Set<string>();
  for (const a of assignments) {
    const selected = games.find((g) => g.id === a.gameId)!;
    const recipient = members.find((m) => m.id === a.recipientId)!;
    assert.notEqual(a.recipientId, a.contributorId, label);
    assert.equal(selected.contributorId, a.contributorId, label);
    assert.ok(selected.platforms.some((p) => recipient.platforms.includes(p)), label);
    titles.add(normalizeTitle(selected.title));
  }
  assert.equal(titles.size, assignments.length, label);
  // Reported repeats are exactly the drawn pairings that appear in the window, at their most recent occurrence.
  const expected = assignments.flatMap((a) => {
    const hits = recentPairings.filter((p) => p.recipientId === a.recipientId && p.contributorId === a.contributorId && p.roundsAgo <= historyRounds);
    return hits.length ? [past(a.recipientId, a.contributorId, Math.min(...hits.map((p) => p.roundsAgo)))] : [];
  });
  assert.deepEqual(repeatedPairings, expected, label);
}

test('property: draws keep every hard rule and repeat only when no fresher complete draw exists', () => {
  const generator = seededRandom(20261129);
  let drawn = 0, impossible = 0, forcedRepeats = 0;
  for (let caseIndex = 0; caseIndex < 1500; caseIndex += 1) {
    const size = 2 + Math.floor(generator() * 5); // 2–6 participants
    const scenario = randomScenario(generator, size, 3);
    const label = `case ${caseIndex}: ${JSON.stringify(scenario)}`;
    const oracle = fewestRepeats(scenario);
    const seed = Math.floor(generator() * 2 ** 32);
    if (oracle === null) {
      assert.throws(() => drawAssignments(scenario.members, scenario.games, { ...scenario, random: seededRandom(seed) }), label);
      impossible += 1;
      continue;
    }
    const result = drawAssignments(scenario.members, scenario.games, { ...scenario, random: seededRandom(seed) });
    assertHardRules(scenario, result.assignments, result.repeatedPairings, label);
    assert.equal(result.repeatedPairings.length, oracle, `fewest possible repeats: ${label}`);
    assert.equal(result.repeatsMinimal, true, label);
    assert.deepEqual(drawAssignments(scenario.members, scenario.games, { ...scenario, random: seededRandom(seed) }), result, `deterministic: ${label}`);
    drawn += 1;
    if (oracle > 0) forcedRepeats += 1;
  }
  // The generator must exercise every branch: fresh draws, forced repeats and impossible pools.
  assert.ok(drawn > 300 && impossible > 100 && forcedRepeats > 50, JSON.stringify({ drawn, impossible, forcedRepeats }));
});

test('property: larger groups keep hard rules and the history preference stays cheap', () => {
  const generator = seededRandom(7);
  let drawn = 0;
  const started = performance.now();
  for (let caseIndex = 0; caseIndex < 150; caseIndex += 1) {
    const size = 7 + Math.floor(generator() * 10); // 7–16 participants
    const scenario = randomScenario(generator, size, 3);
    const label = `case ${caseIndex}: ${JSON.stringify(scenario)}`;
    let result;
    try { result = drawAssignments(scenario.members, scenario.games, { ...scenario, random: seededRandom(caseIndex) }); }
    catch (error) { assert.match((error as Error).message, /fair draw is not possible|No compatible game/, label); continue; }
    assertHardRules(scenario, result.assignments, result.repeatedPairings, label);
    // Without history the same pool must also be drawable: the preference never removes valid draws.
    assert.doesNotThrow(() => drawAssignments(scenario.members, scenario.games, { random: seededRandom(caseIndex) }), label);
    drawn += 1;
  }
  assert.ok(drawn > 30, `drawn ${drawn}`);
  assert.ok(performance.now() - started < 20000, 'property cases should finish quickly');
});

test('the repeat search limit bounds work without weakening hard rules or the minimal flag', () => {
  const generator = seededRandom(424242);
  let stoppedEarly = 0, minimalAnyway = 0;
  for (let caseIndex = 0; caseIndex < 800; caseIndex += 1) {
    const scenario = randomScenario(generator, 2 + Math.floor(generator() * 5), 3);
    const label = `case ${caseIndex}: ${JSON.stringify(scenario)}`;
    const oracle = fewestRepeats(scenario);
    if (oracle === null) continue;
    // With no improvement budget the first valid draw is kept and honestly labelled.
    const result = drawAssignments(scenario.members, scenario.games, { ...scenario, random: seededRandom(caseIndex), repeatSearchLimit: 0 });
    assertHardRules(scenario, result.assignments, result.repeatedPairings, label);
    assert.ok(result.repeatedPairings.length >= oracle, label);
    if (result.repeatsMinimal) {
      assert.equal(result.repeatedPairings.length, 0, `only a repeat-free draw is minimal without searching: ${label}`);
      minimalAnyway += 1;
    } else stoppedEarly += 1;
  }
  assert.ok(stoppedEarly > 20 && minimalAnyway > 100, JSON.stringify({ stoppedEarly, minimalAnyway }));
  assert.throws(() => drawAssignments([member('a'), member('b')], [game('a1', 'a'), game('b1', 'b')], { repeatSearchLimit: -1 }), /zero or more/);
  assert.throws(() => drawAssignments([member('a'), member('b')], [game('a1', 'a'), game('b1', 'b')], { repeatSearchLimit: Number.NaN }), /zero or more/);
});

// ---- Pairing first: choosePairing, then assignPairedItems ----

test('the pairing is chosen first: a derangement with a receivable, distinctly titled item reserved for each pair', () => {
  const members = [member('a'), member('b'), member('c', ['Switch'])];
  const games = [game('a1', 'a', 'Shared'), game('a2', 'a', 'Switch game', ['Switch']), game('b1', 'b', 'shared!'), game('b2', 'b', 'Other'), game('c1', 'c')];
  for (let seed = 0; seed < 30; seed += 1) {
    const { pairings, repeatedPairings, repeatsMinimal } = choosePairing(members, games, { random: seededRandom(seed) });
    assert.deepEqual(pairings.map((p) => p.recipientId), ['a', 'b', 'c']);
    assert.equal(new Set(pairings.map((p) => p.contributorId)).size, 3);
    assert.ok(pairings.every((p) => p.recipientId !== p.contributorId));
    // c can only play a's Switch game, so a gives to c.
    assert.deepEqual(pairings.find((p) => p.recipientId === 'c'), { recipientId: 'c', contributorId: 'a', itemId: 'a2' });
    const reserved = pairings.map((p) => games.find((g) => g.id === p.itemId)!);
    assert.ok(reserved.every((g, i) => g.contributorId === pairings[i].contributorId));
    assert.equal(new Set(reserved.map((g) => normalizeTitle(g.title))).size, 3);
    assert.deepEqual(repeatedPairings, []);
    assert.equal(repeatsMinimal, true);
  }
});

test('a pairing is only made where the contributor has something the recipient can receive', () => {
  // b has consumed everything a owns, so b can't be paired with a; with three people that leaves one cycle.
  const members = [member('a'), member('b'), member('c')];
  const games = [game('a1', 'a', 'Alpha'), game('b1', 'b'), game('c1', 'c')];
  for (let seed = 0; seed < 20; seed += 1) {
    const { pairings } = choosePairing(members, games, { consumedTitles: { b: [normalizeTitle('Alpha')] }, random: seededRandom(seed) });
    assert.deepEqual(pairings.map((p) => `${p.recipientId}<${p.contributorId}`), ['a<b', 'b<c', 'c<a']);
  }
  assert.throws(() => choosePairing([member('a'), member('b')], [game('a1', 'a', 'Alpha'), game('b1', 'b')], { consumedTitles: { b: ['alpha'] } }), /No compatible game for b/);
});

test('items follow the pairing: each recipient gets a random receivable item from their paired contributor', () => {
  const members = [member('a'), member('b'), member('c')];
  const games = [game('a1', 'a'), game('a2', 'a'), game('a3', 'a', 'Xbox only', ['Xbox']), game('b1', 'b'), game('b2', 'b'), game('c1', 'c'), game('c2', 'c')];
  const pairing = [{ recipientId: 'a', contributorId: 'c' }, { recipientId: 'b', contributorId: 'a' }, { recipientId: 'c', contributorId: 'b' }];
  const fromA = new Set<string>();
  for (let seed = 0; seed < 40; seed += 1) {
    const assignments = assignPairedItems(members, games, pairing, { random: seededRandom(seed) })!;
    assert.deepEqual(assignments.map((a) => `${a.recipientId}<${a.contributorId}`), ['a<c', 'b<a', 'c<b']);
    assert.ok(assignments.every((a) => games.find((g) => g.id === a.gameId)!.contributorId === a.contributorId));
    fromA.add(assignments[1].gameId);
  }
  assert.deepEqual([...fromA].sort(), ['a1', 'a2'], 'random among eligible, never an incompatible game');
  // Unique titles: two contributors' only items share a title.
  const clash = [game('a1', 'a', 'Same'), game('b1', 'b', 'same'), game('c1', 'c')];
  assert.equal(assignPairedItems(members, clash, pairing), null);
  // Not a pairing: someone gives to themselves, or a contributor gives twice.
  assert.equal(assignPairedItems(members, games, [{ recipientId: 'a', contributorId: 'a' }, { recipientId: 'b', contributorId: 'c' }, { recipientId: 'c', contributorId: 'b' }]), null);
  assert.equal(assignPairedItems(members, games, [{ recipientId: 'a', contributorId: 'b' }, { recipientId: 'b', contributorId: 'a' }, { recipientId: 'c', contributorId: 'a' }]), null);
});

test('equally good pairings are chosen at random, reproducibly with a seed', () => {
  const members = ['a', 'b', 'c', 'd'].map((id) => member(id));
  const games = members.flatMap((m) => [game(`${m.id}1`, m.id), game(`${m.id}2`, m.id)]);
  const recentPairings = [past('a', 'b'), past('b', 'a')];
  const seen = new Set<string>();
  for (let seed = 0; seed < 60; seed += 1) {
    const result = choosePairing(members, games, { recentPairings, random: seededRandom(seed) });
    assert.deepEqual(result.repeatedPairings, []);
    assert.deepEqual(choosePairing(members, games, { recentPairings, random: seededRandom(seed) }), result);
    seen.add(result.pairings.map((p) => p.contributorId).join());
  }
  // Four of the nine derangements of four people avoid both a<b and b<a; each turns up.
  assert.equal(seen.size, 4);
});

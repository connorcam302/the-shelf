import { additionalDemoGames } from './demo-catalog';
import type { MediaType } from './media';

export type Member = {
  id: string;
  name: string;
  initials: string;
  platforms: string[];
};

export type Game = {
  id: string;
  title: string;
  contributorId: string;
  cover: string;
  igdbId?: number;
  /** Missing on older saved nominations, which are games. */
  mediaType?: 'game' | 'film' | 'music';
  creator?: string;
  platforms: string[];
  hours: number;
  note: string;
  color: string;
};

export type MediaItem = Game;

export type Assignment = {
  recipientId: string;
  contributorId: string;
  gameId: string;
};

export const DEFAULT_MONTH = 'October 2026';
export const DEMO_SEED_VERSION = 2;

export const demoMembers: Member[] = [
  { id: 'you', name: 'Connor', initials: 'CO', platforms: ['PC', 'Switch', 'PlayStation'] },
  { id: 'maya', name: 'Maya', initials: 'MA', platforms: ['PC', 'Switch'] },
  { id: 'sam', name: 'Sam', initials: 'SA', platforms: ['PC', 'PlayStation'] },
  { id: 'alex', name: 'Alex', initials: 'AL', platforms: ['PC', 'Switch', 'PlayStation'] },
];

export const demoGames: Game[] = [
  {
    id: 'outer-wilds', title: 'Outer Wilds', contributorId: 'you',
    cover: '/covers/outer-wilds.jpg', platforms: ['PC', 'Switch', 'PlayStation'],
    hours: 16, color: '#c57b43',
    note: 'Go in knowing as little as possible. Make yourself a cup of tea and follow your curiosity.',
  },
  {
    id: 'firewatch', title: 'Firewatch', contributorId: 'you',
    cover: '/covers/firewatch.jpg', platforms: ['PC', 'Switch', 'PlayStation'],
    hours: 5, color: '#c8874b',
    note: 'A long walk in the woods, a voice on the radio, and a story that stayed with me.',
  },
  {
    id: 'a-short-hike', title: 'A Short Hike', contributorId: 'maya',
    cover: '/covers/a-short-hike.jpg', platforms: ['PC', 'Switch', 'PlayStation'],
    hours: 3, color: '#6f9985',
    note: 'For an evening when you need a little breathing room. Take the scenic route.',
  },
  {
    id: 'spiritfarer', title: 'Spiritfarer', contributorId: 'maya',
    cover: '/covers/spiritfarer.jpg', platforms: ['PC', 'Switch', 'PlayStation'],
    hours: 25, color: '#617b95',
    note: 'Build a home on the water and look after some lovely souls. Bring tissues for the goodbyes.',
  },
  {
    id: 'hollow-knight', title: 'Hollow Knight', contributorId: 'sam',
    cover: '/covers/hollow-knight.jpg', platforms: ['PC', 'Switch', 'PlayStation'],
    hours: 27, color: '#7e879c',
    note: 'Get a little lost in Hallownest. The quiet moments between battles are my favourite part.',
  },
  {
    id: 'stardew-valley', title: 'Stardew Valley', contributorId: 'sam',
    cover: '/covers/stardew-valley.jpg', platforms: ['PC', 'Switch', 'PlayStation'],
    hours: 20, color: '#89927f',
    note: 'Try a season on the farm. There is no rush, and nobody minds if you spend all day fishing.',
  },
  {
    id: 'tunic', title: 'TUNIC', contributorId: 'alex',
    cover: '/covers/tunic.jpg', platforms: ['PC', 'Switch', 'PlayStation'],
    hours: 12, color: '#719d91',
    note: 'Remember getting a new game and poring over its manual? This captures that feeling.',
  },
  {
    id: 'celeste', title: 'Celeste', contributorId: 'alex',
    cover: '/covers/celeste.jpg', platforms: ['PC', 'Switch', 'PlayStation'],
    hours: 8, color: '#b98494',
    note: 'A mountain worth climbing. Assist Mode is there if you want to enjoy the journey your way.',
  },
  ...additionalDemoGames,
];

/** Upgrade an older shelf once, retaining user games, edits and removed nominations. */
export function upgradeDemoGames(games: Game[], seedVersion = 1): Game[] {
  if (seedVersion >= DEMO_SEED_VERSION) return games;
  const ids = new Set(games.map(game => game.id));
  const titles = new Set(games.map(game => normalizeTitle(game.title)));
  return [...games, ...additionalDemoGames.filter(game => !ids.has(game.id) && !titles.has(normalizeTitle(game.title)))];
}

export function normalizeTitle(title: string): string {
  return title.normalize('NFKC').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]/gu, '');
}

/** How many earlier drawn rounds count as "recent" when none is configured (PROJECT_PLAN.md open decision 9). */
export const DEFAULT_PAIRING_HISTORY_ROUNDS = 3;

/** A recipient→contributor pairing from an earlier draw. roundsAgo 1 is the most recent earlier draw. */
export type PastPairing = { recipientId: string; contributorId: string; roundsAgo: number };

export type DrawOptions = {
  /** Which shelf is being drawn. Platforms only constrain games. Defaults to game. */
  mediaType?: MediaType;
  /**
   * Normalized titles each recipient has already consumed (rejected because they had played,
   * watched or listened to it). A recipient is never drawn one of these again.
   */
  consumedTitles?: Readonly<Record<string, ReadonlySet<string> | readonly string[]>>;
  /** Pairings from earlier rounds. Only those within historyRounds are avoided. */
  recentPairings?: PastPairing[];
  /** Number of earlier rounds to avoid repeating; 0 disables the preference. */
  historyRounds?: number;
  /** Source of randomness in [0, 1). Defaults to Math.random; pass seededRandom() for reproducible draws. */
  random?: () => number;
  /**
   * Upper bound on search steps spent reducing repeats after a valid draw is found
   * (default DEFAULT_REPEAT_SEARCH_LIMIT). Never affects hard rules or whether a draw is possible.
   */
  repeatSearchLimit?: number;
};

/**
 * Work cap for minimising repeats. Realistic clubs need well under 1% of it. Pathological pools
 * (very dense history plus scarce, clashing titles in large groups) stop here instead of blocking the server.
 */
export const DEFAULT_REPEAT_SEARCH_LIMIT = 20_000;

export type DrawResult = {
  assignments: Assignment[];
  /** Recent pairings this draw repeats, each with its most recent occurrence. */
  repeatedPairings: PastPairing[];
  /**
   * True when no valid draw repeats fewer recent pairings, so repeatedPairings is empty whenever
   * a draw without repeats exists. False only if the repeat search limit stopped the search first.
   */
  repeatsMinimal: boolean;
};

/** Small deterministic PRNG (mulberry32) for reproducible draws and tests. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

const pairingKey = (recipientId: string, contributorId: string) => JSON.stringify([recipientId, contributorId]);

/**
 * A matching that gives every row (array index) its own key (Kuhn's algorithm), as key → row,
 * or null when some row cannot be matched. Rows and keys are tried in the order given.
 */
function perfectMatching(edges: readonly (readonly string[])[]): Map<string, number> | null {
  const { owner, size } = matchRows(edges);
  return size === edges.length ? owner : null;
}

/** Size of a maximum bipartite matching from rows to keys. */
const matchingSize = (edges: readonly (readonly string[])[]) => matchRows(edges).size;

function matchRows(edges: readonly (readonly string[])[]): { owner: Map<string, number>; size: number } {
  const owner = new Map<string, number>();
  function augment(row: number, seen: Set<string>): boolean {
    for (const key of edges[row]) {
      if (seen.has(key)) continue;
      seen.add(key);
      const current = owner.get(key);
      if (current === undefined || augment(current, seen)) {
        owner.set(key, row);
        return true;
      }
    }
    return false;
  }
  let size = 0;
  for (let row = 0; row < edges.length; row += 1) {
    if (augment(row, new Set())) size += 1;
  }
  return { owner, size };
}

/**
 * Cost of a minimum-cost assignment of every row to a distinct column (Hungarian algorithm,
 * O(rows² × columns)), or Infinity when none exists. Needs rows ≤ columns; Infinity marks a missing edge.
 */
function minimumAssignmentCost(costs: number[][]): number {
  const rows = costs.length;
  if (!rows) return 0;
  const columns = costs[0].length;
  if (columns < rows) return Infinity;
  // Finite stand-in for a missing edge: larger than any total of real edges (each cost is 0 or 1).
  const missing = rows + 1;
  const cost = (row: number, column: number) => Number.isFinite(costs[row][column]) ? costs[row][column] : missing;
  const u = new Array<number>(rows + 1).fill(0);
  const v = new Array<number>(columns + 1).fill(0);
  const match = new Array<number>(columns + 1).fill(0); // match[column] = row, 1-based; 0 = free
  const way = new Array<number>(columns + 1).fill(0);
  for (let row = 1; row <= rows; row += 1) {
    match[0] = row;
    let column0 = 0;
    const minimum = new Array<number>(columns + 1).fill(Infinity);
    const used = new Array<boolean>(columns + 1).fill(false);
    do {
      used[column0] = true;
      const row0 = match[column0];
      let delta = Infinity, column1 = 0;
      for (let column = 1; column <= columns; column += 1) {
        if (used[column]) continue;
        const reduced = cost(row0 - 1, column - 1) - u[row0] - v[column];
        if (reduced < minimum[column]) { minimum[column] = reduced; way[column] = column0; }
        if (minimum[column] < delta) { delta = minimum[column]; column1 = column; }
      }
      for (let column = 0; column <= columns; column += 1) {
        if (used[column]) { u[match[column]] += delta; v[column] -= delta; } else minimum[column] -= delta;
      }
      column0 = column1;
    } while (match[column0] !== 0);
    do { const column1 = way[column0]; match[column0] = match[column1]; column0 = column1; } while (column0);
  }
  let total = 0;
  for (let column = 1; column <= columns; column += 1) {
    if (!match[column]) continue;
    const value = costs[match[column] - 1][column - 1];
    if (!Number.isFinite(value)) return Infinity;
    total += value;
  }
  return total;
}

type Candidate = { game: Game; title: string };

const NOUNS: Record<MediaType, { one: string; many: string }> = {
  game: { one: 'game', many: 'games' },
  film: { one: 'film', many: 'films' },
  music: { one: 'album', many: 'albums' },
};

/** Whether `recipient` may be drawn `item` from another member: platforms for games, and never a title they have consumed. */
export function canReceive(recipient: Member, item: Game, mediaType: MediaType = 'game', consumed?: ReadonlySet<string> | readonly string[]): boolean {
  if (item.contributorId === recipient.id) return false;
  const title = normalizeTitle(item.title);
  if (!title) return false;
  if (consumed && (consumed instanceof Set ? consumed.has(title) : (consumed as readonly string[]).includes(title))) return false;
  if (mediaType !== 'game') return true;
  const platforms = new Set(recipient.platforms.map((platform) => platform.toLowerCase().trim()));
  return item.platforms.some((platform) => platforms.has(platform.toLowerCase().trim()));
}

/** Finds a complete draw, or throws without returning a partial assignment. */
export function generateAssignments(members: Member[], games: Game[], options: DrawOptions = {}): Assignment[] {
  return drawAssignments(members, games, options).assignments;
}

/**
 * One recipient→contributor pair of a draw's pairing. itemId is an item from the contributor that
 * the recipient can receive, reserved so that every recipient has one and no two share a title.
 */
export type Pairing = { recipientId: string; contributorId: string; itemId: string };

export type PairingResult = {
  /** In the order of the members passed in. */
  pairings: Pairing[];
  /** Recent pairings this pairing repeats, each with its most recent occurrence. */
  repeatedPairings: PastPairing[];
  /** As DrawResult.repeatsMinimal. */
  repeatsMinimal: boolean;
};

type Pool = {
  mediaType: MediaType;
  random: () => number;
  /** Per recipient, per contributor: the contributor's items the recipient can receive, shuffled. */
  receivable: Map<string, Map<string, Candidate[]>>;
  repeatOf: (recipientId: string, contributorId: string) => PastPairing | undefined;
  historyRounds: number;
};

/** Validates a draw's inputs and works out who can receive what. Throws the draw's explainable errors. */
function preparePool(members: readonly Member[], games: readonly Game[], options: DrawOptions): Pool {
  const random = options.random ?? Math.random;
  const mediaType = options.mediaType ?? 'game';
  const noun = NOUNS[mediaType];
  const historyRounds = options.historyRounds ?? DEFAULT_PAIRING_HISTORY_ROUNDS;
  if (!Number.isInteger(historyRounds) || historyRounds < 0) {
    throw new Error('The number of recent rounds to avoid repeating must be a whole number of zero or more.');
  }
  if (members.length < 2) {
    throw new Error(`At least two people need to join before you can draw ${noun.many}.`);
  }
  const memberIds = new Set(members.map((member) => member.id));
  if (memberIds.size !== members.length) {
    throw new Error('Each participant needs a unique member ID.');
  }
  if (new Set(games.map((game) => game.id)).size !== games.length) {
    throw new Error(`Each ${noun.one} on the shelf needs a unique ID.`);
  }
  const activeGames = games.filter((game) => memberIds.has(game.contributorId));
  const missing = members.filter((member) => !activeGames.some((game) => game.contributorId === member.id));
  if (missing.length) {
    throw new Error(`${missing.map((member) => member.name).join(', ')} must have at least one ${noun.one} on the shelf before the draw.`);
  }
  // Most recent occurrence of each directed pairing within the configured window.
  const recent = new Map<string, PastPairing>();
  for (const pairing of options.recentPairings ?? []) {
    if (!Number.isInteger(pairing.roundsAgo) || pairing.roundsAgo < 1 || pairing.roundsAgo > historyRounds) continue;
    const key = pairingKey(pairing.recipientId, pairing.contributorId);
    const existing = recent.get(key);
    if (!existing || pairing.roundsAgo < existing.roundsAgo) {
      recent.set(key, { recipientId: pairing.recipientId, contributorId: pairing.contributorId, roundsAgo: pairing.roundsAgo });
    }
  }
  const receivable = new Map(members.map((member) => {
    const consumed = options.consumedTitles?.[member.id];
    const byContributor = new Map<string, Candidate[]>();
    for (const game of shuffled(activeGames.filter((game) => canReceive(member, game, mediaType, consumed)), random)) {
      if (!byContributor.has(game.contributorId)) byContributor.set(game.contributorId, []);
      byContributor.get(game.contributorId)!.push({ game, title: normalizeTitle(game.title) });
    }
    return [member.id, byContributor];
  }));
  const stranded = members.filter((member) => receivable.get(member.id)!.size === 0);
  if (stranded.length) {
    throw new Error(mediaType === 'game'
      ? `No compatible game for ${stranded.map((member) => member.name).join(', ')}. Add a game from another person on a platform they can play.`
      : `No ${noun.one} for ${stranded.map((member) => member.name).join(', ')} that they haven’t already seen or heard. Add more ${noun.many} from other people.`);
  }
  return { mediaType, random, receivable, historyRounds, repeatOf: (recipientId, contributorId) => recent.get(pairingKey(recipientId, contributorId)) };
}

function impossibleDraw(mediaType: MediaType): Error {
  const noun = NOUNS[mediaType];
  return new Error(mediaType === 'game'
    ? 'A fair draw is not possible with these submissions. Add different titles or games on more shared platforms, then try again. Nobody has been assigned a game.'
    : `A fair draw is not possible with this shelf. Add different ${noun.many}, then try again. Nobody has been assigned ${noun.one === 'album' ? 'an album' : 'a film'}.`);
}

/**
 * Step one of a draw: who gets whose media. Chooses a recipient→contributor pairing in which
 * nobody gets their own, every member gives to exactly one other and receives from exactly one,
 * and each recipient is paired only with a contributor who has something they can receive
 * (`canReceive`), with distinct titles across the whole pairing. Among such pairings it repeats as
 * few recent pairings as possible (options.recentPairings within options.historyRounds), chosen at
 * random among equally good ones. Each pair carries one reserved item proving it can be drawn.
 * Throws the draw's explainable errors when no pairing exists.
 */
export function choosePairing(members: Member[], items: Game[], options: DrawOptions = {}): PairingResult {
  const pool = preparePool(members, items, options);
  const { random, receivable, repeatOf, historyRounds } = pool;
  const weight = (repeat: PastPairing | undefined) => repeat ? historyRounds + 1 - repeat.roundsAgo : 0;
  // Contributors each recipient may be paired with: fresh pairings first; when a repeat is needed,
  // the least recent one first; otherwise in random order.
  const contributorsFor = new Map(members.map((member) => {
    const contributors = shuffled([...receivable.get(member.id)!.keys()], random);
    contributors.sort((a, b) => weight(repeatOf(member.id, a)) - weight(repeatOf(member.id, b)));
    return [member.id, contributors];
  }));
  const titlesFor = new Map(members.map((member) => [member.id, new Map([...receivable.get(member.id)!].map(([contributorId, candidates]) =>
    [contributorId, [...new Set(candidates.map(({ title }) => title))]]))]));
  const order = shuffled(members, random);

  let steps = 0;
  let stepLimit = Infinity;
  const exhausted = Symbol('repeat search limit');
  /** A pairing that repeats at most `maxRepeats` recent pairings, with a title for each recipient. */
  function solve(maxRepeats: number): { paired: Map<string, string>; titleOf: Map<string, string> } | null {
    const paired = new Map<string, string>();
    const titleOf = new Map<string, string>();
    const usedContributors = new Set<string>();
    const usedTitles = new Set<string>();
    function search(remaining: Member[], budget: number): boolean {
      if (!remaining.length) return true;
      steps += 1;
      if (steps > stepLimit) throw exhausted;
      const options = remaining.map((member) => ({
        member,
        choices: contributorsFor.get(member.id)!.flatMap((contributorId) => {
          if (usedContributors.has(contributorId) || (budget <= 0 && repeatOf(member.id, contributorId))) return [];
          const titles = titlesFor.get(member.id)!.get(contributorId)!.filter((title) => !usedTitles.has(title));
          return titles.length ? [{ contributorId, titles }] : [];
        }),
      }));
      if (options.some(({ choices }) => !choices.length)) return false;
      // Prune with relaxations of the three-way recipient/contributor/title matching. Ignoring titles,
      // every completion is a perfect assignment of the remaining recipients to free contributors, so
      // it repeats at least as many pairings as the cheapest one (fresh 0, repeat 1). Every completion
      // also needs perfect recipient→title and contributor→title matchings.
      const columns = [...new Set(options.flatMap(({ choices }) => choices.map(({ contributorId }) => contributorId)))];
      if (columns.length < remaining.length) return false;
      const fewestRepeats = minimumAssignmentCost(options.map(({ member, choices }) => columns.map((id) =>
        !choices.some(({ contributorId }) => contributorId === id) ? Infinity : repeatOf(member.id, id) ? 1 : 0)));
      if (fewestRepeats > budget) return false;
      if (matchingSize(options.map(({ choices }) => [...new Set(choices.flatMap(({ titles }) => titles))])) < remaining.length) return false;
      const titlesByContributor = new Map<string, Set<string>>();
      for (const { choices } of options) {
        for (const { contributorId, titles } of choices) {
          if (!titlesByContributor.has(contributorId)) titlesByContributor.set(contributorId, new Set());
          for (const title of titles) titlesByContributor.get(contributorId)!.add(title);
        }
      }
      if (matchingSize([...titlesByContributor.values()].map((titles) => [...titles])) < remaining.length) return false;
      // Pair the recipient with the fewest currently valid contributors first; contributors in their
      // (fresh-first, otherwise random) order, then that contributor's titles in random order.
      options.sort((a, b) => a.choices.length - b.choices.length);
      const next = options[0];
      const rest = remaining.filter((member) => member.id !== next.member.id);
      for (const { contributorId, titles } of next.choices) {
        paired.set(next.member.id, contributorId);
        usedContributors.add(contributorId);
        for (const title of titles) {
          titleOf.set(next.member.id, title);
          usedTitles.add(title);
          if (search(rest, budget - (repeatOf(next.member.id, contributorId) ? 1 : 0))) return true;
          usedTitles.delete(title);
          titleOf.delete(next.member.id);
        }
        usedContributors.delete(contributorId);
        paired.delete(next.member.id);
      }
      return false;
    }
    return search(order, maxRepeats) ? { paired, titleOf } : null;
  }

  let best = solve(members.length);
  if (!best) throw impossibleDraw(pool.mediaType);
  // The first pairing already prefers fresh pairs. Keep asking for one with fewer repeats;
  // the first impossible request proves the current pairing uses the fewest possible.
  const repeatsIn = ({ paired }: NonNullable<typeof best>) => [...paired].filter(([recipientId, contributorId]) => repeatOf(recipientId, contributorId)).length;
  const limit = options.repeatSearchLimit ?? DEFAULT_REPEAT_SEARCH_LIMIT;
  if (!(limit >= 0)) throw new Error('The repeat search limit must be zero or more.');
  steps = 0;
  stepLimit = limit;
  let repeatsMinimal = true;
  try {
    while (repeatsIn(best) > 0) {
      const better = solve(repeatsIn(best) - 1);
      if (!better) break;
      best = better;
    }
  } catch (error) {
    if (error !== exhausted) throw error;
    repeatsMinimal = false;
  }
  const { paired, titleOf } = best;
  const reserved = new Map(members.map((member) => [member.id, receivable.get(member.id)!.get(paired.get(member.id)!)!
    .find((candidate) => candidate.title === titleOf.get(member.id))!.game.id]));
  const pairings = members.map((member) => ({ recipientId: member.id, contributorId: paired.get(member.id)!, itemId: reserved.get(member.id)! }));
  return {
    pairings,
    repeatedPairings: pairings.flatMap(({ recipientId, contributorId }) => {
      const repeat = repeatOf(recipientId, contributorId);
      return repeat ? [{ ...repeat }] : [];
    }),
    repeatsMinimal,
  };
}

/**
 * Step three of a draw: gives each recipient one item, chosen at random, from their paired
 * contributor's items that they can receive, with no title given to two recipients. Returns null
 * when `pairing` is not a complete pairing of `members` (everyone gives once and receives once,
 * never their own) or no such choice exists.
 */
export function assignPairedItems(members: Member[], items: Game[], pairing: readonly Pick<Pairing, 'recipientId' | 'contributorId'>[],
  options: Pick<DrawOptions, 'mediaType' | 'consumedTitles' | 'random'> = {}): Assignment[] | null {
  const random = options.random ?? Math.random;
  const mediaType = options.mediaType ?? 'game';
  const ids = new Set(members.map((member) => member.id));
  const contributorOf = new Map(pairing.map(({ recipientId, contributorId }) => [recipientId, contributorId]));
  if (ids.size !== members.length || pairing.length !== members.length || contributorOf.size !== members.length
    || new Set(pairing.map(({ contributorId }) => contributorId)).size !== members.length
    || pairing.some(({ recipientId, contributorId }) => recipientId === contributorId || !ids.has(recipientId) || !ids.has(contributorId))) return null;
  const order = shuffled(members, random);
  const eligible = order.map((member) => shuffled(items.filter((item) => item.contributorId === contributorOf.get(member.id)
    && canReceive(member, item, mediaType, options.consumedTitles?.[member.id])), random));
  const titles = perfectMatching(eligible.map((list) => [...new Set(list.map((item) => normalizeTitle(item.title)))]));
  if (!titles) return null;
  const chosen = new Map<string, Game>();
  for (const [title, index] of titles) chosen.set(order[index].id, eligible[index].find((item) => normalizeTitle(item.title) === title)!);
  return members.map((member) => {
    const item = chosen.get(member.id)!;
    return { recipientId: member.id, contributorId: item.contributorId, gameId: item.id };
  });
}

/**
 * Finds a complete draw in two steps: first the pairing (`choosePairing`), which repeats as few
 * recent recipient→contributor pairings as possible, then one item per recipient from their paired
 * contributor (`assignPairedItems`). Throws without a partial result.
 */
export function drawAssignments(members: Member[], games: Game[], options: DrawOptions = {}): DrawResult {
  const { pairings, repeatedPairings, repeatsMinimal } = choosePairing(members, games, options);
  // The reserved items already form a valid choice, so a random one always exists.
  const assignments = assignPairedItems(members, games, pairings, options)
    ?? pairings.map(({ recipientId, contributorId, itemId }) => ({ recipientId, contributorId, gameId: itemId }));
  return { assignments, repeatedPairings, repeatsMinimal };
}

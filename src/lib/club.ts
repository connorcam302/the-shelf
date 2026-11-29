import { additionalDemoGames } from './demo-catalog';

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
  /** Pairings from earlier rounds. Only those within historyRounds are avoided. */
  recentPairings?: PastPairing[];
  /** Number of earlier rounds to avoid repeating; 0 disables the preference. */
  historyRounds?: number;
  /** Source of randomness in [0, 1). Defaults to Math.random; pass seededRandom() for reproducible draws. */
  random?: () => number;
};

export type DrawResult = {
  assignments: Assignment[];
  /**
   * Recent pairings the draw had to repeat. The draw always uses the fewest repeats possible,
   * so this is empty whenever any complete draw without repeats exists.
   */
  repeatedPairings: PastPairing[];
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

/** Size of a maximum bipartite matching (Kuhn's algorithm) from recipients (array index) to string keys. */
function maximumMatching(edges: string[][]): number {
  const owner = new Map<string, number>();
  function augment(recipient: number, seen: Set<string>): boolean {
    for (const contributor of edges[recipient]) {
      if (seen.has(contributor)) continue;
      seen.add(contributor);
      const current = owner.get(contributor);
      if (current === undefined || augment(current, seen)) {
        owner.set(contributor, recipient);
        return true;
      }
    }
    return false;
  }
  let size = 0;
  for (let recipient = 0; recipient < edges.length; recipient += 1) {
    if (augment(recipient, new Set())) size += 1;
  }
  return size;
}

type Candidate = { game: Game; title: string; repeat?: PastPairing };

/** Finds a complete draw, or throws without returning a partial assignment. */
export function generateAssignments(members: Member[], games: Game[], options: DrawOptions = {}): Assignment[] {
  return drawAssignments(members, games, options).assignments;
}

/**
 * Finds a complete draw that satisfies every hard rule and, among those, repeats as few
 * recent recipient→contributor pairings as possible. Throws without a partial result.
 */
export function drawAssignments(members: Member[], games: Game[], options: DrawOptions = {}): DrawResult {
  const random = options.random ?? Math.random;
  const historyRounds = options.historyRounds ?? DEFAULT_PAIRING_HISTORY_ROUNDS;
  if (!Number.isInteger(historyRounds) || historyRounds < 0) {
    throw new Error('The number of recent rounds to avoid repeating must be a whole number of zero or more.');
  }
  if (members.length < 2) {
    throw new Error('At least two people need to join before you can draw games.');
  }
  const memberIds = new Set(members.map((member) => member.id));
  if (memberIds.size !== members.length) {
    throw new Error('Each participant needs a unique member ID.');
  }
  if (new Set(games.map((game) => game.id)).size !== games.length) {
    throw new Error('Each submitted game needs a unique game ID.');
  }
  const activeGames = games.filter((game) => memberIds.has(game.contributorId));
  const missing = members.filter((member) => !activeGames.some((game) => game.contributorId === member.id));
  if (missing.length) {
    throw new Error(`${missing.map((member) => member.name).join(', ')} must submit at least one game before the draw.`);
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
  const candidates = new Map(members.map((member) => {
    const platforms = new Set(member.platforms.map((platform) => platform.toLowerCase().trim()));
    const compatible: Candidate[] = shuffled(activeGames.filter((game) =>
      game.contributorId !== member.id &&
      normalizeTitle(game.title).length > 0 &&
      game.platforms.some((platform) => platforms.has(platform.toLowerCase().trim())),
    ), random).map((game) => ({ game, title: normalizeTitle(game.title), repeat: recent.get(pairingKey(member.id, game.contributorId)) }));
    // Fresh pairings first; when a repeat is needed, try the least recent one first.
    compatible.sort((a, b) => (a.repeat ? historyRounds + 1 - a.repeat.roundsAgo : 0) - (b.repeat ? historyRounds + 1 - b.repeat.roundsAgo : 0));
    return [member.id, compatible];
  }));
  const stranded = members.filter((member) => candidates.get(member.id)?.length === 0);
  if (stranded.length) {
    throw new Error(`No compatible game for ${stranded.map((member) => member.name).join(', ')}. Add a game from another person on a platform they can play.`);
  }

  const order = shuffled(members, random);
  // Search for a complete draw that repeats at most `maxRepeats` recent pairings.
  function solve(maxRepeats: number): { recipientId: string; candidate: Candidate }[] | null {
    const usedContributors = new Set<string>();
    const usedTitles = new Set<string>();
    const chosen: { recipientId: string; candidate: Candidate }[] = [];
    function search(remaining: Member[], budget: number): boolean {
      if (!remaining.length) return true;
      const options = remaining.map((member) => ({
        member,
        choices: candidates.get(member.id)!.filter((candidate) =>
          !usedContributors.has(candidate.game.contributorId) && !usedTitles.has(candidate.title) &&
          (!candidate.repeat || budget > 0),
        ),
      }));
      // Prune with relaxations of the three-way recipient/contributor/title matching: every completion
      // needs perfect recipient→contributor, recipient→title and contributor→title matchings, and at
      // least (remaining - largest fresh-pairing matching) repeated pairings.
      const matched = maximumMatching(options.map(({ choices }) => [...new Set(choices.map(({ game }) => game.contributorId))]));
      if (matched < remaining.length) return false;
      const titled = maximumMatching(options.map(({ choices }) => [...new Set(choices.map(({ title }) => title))]));
      if (titled < remaining.length) return false;
      // Every participant contributes exactly once, so each unused contributor also needs its own title.
      const titlesByContributor = new Map<string, Set<string>>();
      for (const { choices } of options) {
        for (const { game, title } of choices) {
          if (!titlesByContributor.has(game.contributorId)) titlesByContributor.set(game.contributorId, new Set());
          titlesByContributor.get(game.contributorId)!.add(title);
        }
      }
      if (maximumMatching([...titlesByContributor.values()].map((titles) => [...titles])) < remaining.length) return false;
      if (budget < remaining.length) {
        const fresh = maximumMatching(options.map(({ choices }) => [...new Set(choices.filter((choice) => !choice.repeat).map(({ game }) => game.contributorId))]));
        if (remaining.length - fresh > budget) return false;
      }
      // Pick the recipient with the fewest currently valid choices first.
      options.sort((a, b) => a.choices.length - b.choices.length);
      const next = options[0];
      const rest = remaining.filter((member) => member.id !== next.member.id);
      for (const candidate of next.choices) {
        usedContributors.add(candidate.game.contributorId);
        usedTitles.add(candidate.title);
        chosen.push({ recipientId: next.member.id, candidate });
        if (search(rest, budget - (candidate.repeat ? 1 : 0))) return true;
        chosen.pop();
        usedTitles.delete(candidate.title);
        usedContributors.delete(candidate.game.contributorId);
      }
      return false;
    }
    return search(order, maxRepeats) ? chosen : null;
  }

  let best = solve(members.length);
  if (!best) {
    throw new Error('A fair draw is not possible with these submissions. Add different titles or games on more shared platforms, then try again. Nobody has been assigned a game.');
  }
  // The first draw already prefers fresh pairings; prove the repeat count is minimal by
  // searching again with each smaller budget, fewest first.
  const firstRepeats = best.filter(({ candidate }) => candidate.repeat).length;
  for (let maxRepeats = 0; maxRepeats < firstRepeats; maxRepeats += 1) {
    const better = solve(maxRepeats);
    if (better) { best = better; break; }
  }
  const byRecipient = new Map(best.map((choice) => [choice.recipientId, choice.candidate]));
  const ordered = members.map((member) => ({ recipientId: member.id, candidate: byRecipient.get(member.id)! }));
  return {
    assignments: ordered.map(({ recipientId, candidate }) => ({ recipientId, contributorId: candidate.game.contributorId, gameId: candidate.game.id })),
    repeatedPairings: ordered.flatMap(({ candidate }) => candidate.repeat ? [{ ...candidate.repeat }] : []),
  };
}

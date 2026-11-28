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

function shuffled<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** Finds a complete draw, or throws without returning a partial assignment. */
export function generateAssignments(members: Member[], games: Game[]): Assignment[] {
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
  const candidates = new Map(members.map((member) => {
    const platforms = new Set(member.platforms.map((platform) => platform.toLowerCase().trim()));
    return [member.id, shuffled(activeGames.filter((game) =>
      game.contributorId !== member.id &&
      normalizeTitle(game.title).length > 0 &&
      game.platforms.some((platform) => platforms.has(platform.toLowerCase().trim())),
    ))];
  }));
  const stranded = members.filter((member) => candidates.get(member.id)?.length === 0);
  if (stranded.length) {
    throw new Error(`No compatible game for ${stranded.map((member) => member.name).join(', ')}. Add a game from another person on a platform they can play.`);
  }

  const usedContributors = new Set<string>();
  const usedTitles = new Set<string>();
  const assignments: Assignment[] = [];
  function search(remaining: Member[]): boolean {
    if (!remaining.length) return true;
    // Pick the recipient with the fewest currently valid choices first.
    const options = remaining.map((member) => ({
      member,
      games: candidates.get(member.id)!.filter((game) =>
        !usedContributors.has(game.contributorId) && !usedTitles.has(normalizeTitle(game.title)),
      ),
    })).sort((a, b) => a.games.length - b.games.length);
    const next = options[0];
    for (const game of next.games) {
      const title = normalizeTitle(game.title);
      usedContributors.add(game.contributorId);
      usedTitles.add(title);
      assignments.push({ recipientId: next.member.id, contributorId: game.contributorId, gameId: game.id });
      if (search(remaining.filter((member) => member.id !== next.member.id))) return true;
      assignments.pop();
      usedTitles.delete(title);
      usedContributors.delete(game.contributorId);
    }
    return false;
  }
  if (!search(shuffled(members))) {
    throw new Error('A fair draw is not possible with these submissions. Add different titles or games on more shared platforms, then try again. Nobody has been assigned a game.');
  }
  return members.map((member) => assignments.find((assignment) => assignment.recipientId === member.id)!);
}

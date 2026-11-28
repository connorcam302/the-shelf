import type { Game, Member } from './club';

export const TEASE_INTERVAL_MS = 650;
export const WINNER_ENTRANCE_MS = 1000;

/** Presentation only: the assignment is already fixed by the monthly draw. */
export function createTeaseOrder(games: Game[], winnerId: string, recipient: Member, random = Math.random): string[] {
  const platforms = recipient.platforms.map(platform => platform.trim().toLowerCase());
  const candidates = games.filter(game => game.id !== winnerId && game.contributorId !== recipient.id && game.platforms.some(platform => platforms.includes(platform.trim().toLowerCase()))).map(game => game.id);
  for (let index = candidates.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [candidates[index], candidates[other]] = [candidates[other], candidates[index]];
  }
  return candidates.slice(0, 4);
}

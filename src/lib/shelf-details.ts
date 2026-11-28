import type { Game } from './club';

export type WallArtwork = Pick<Game, 'id' | 'title' | 'cover'>;

export function chooseWallArtwork(games: readonly WallArtwork[], random = Math.random): WallArtwork {
  const candidates = games.filter(game => game.cover.trim().length > 0);
  if (!candidates.length) return { id: 'journey', title: 'Journey', cover: '/covers/journey.jpg' };
  const game = candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
  return { id: game.id, title: game.title, cover: game.cover };
}

// The face has two hands, so one update per minute is sufficient. Negative Z
// rotation turns clockwise from twelve o'clock in the scene's XY plane.
export function clockHandAngles(date: Date) {
  return {
    hour: -((date.getHours() % 12) + date.getMinutes() / 60) * Math.PI / 6,
    minute: -date.getMinutes() * Math.PI / 30,
  };
}

import type { Game } from './club';

export type WallArtwork = Pick<Game, 'id' | 'title' | 'cover'>;

// The face has two hands, so one update per minute is sufficient. Negative Z
// rotation turns clockwise from twelve o'clock in the scene's XY plane.
export function clockHandAngles(date: Date) {
  return {
    hour: -((date.getHours() % 12) + date.getMinutes() / 60) * Math.PI / 6,
    minute: -date.getMinutes() * Math.PI / 30,
  };
}

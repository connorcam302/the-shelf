import type { MediaItem } from './club';
import { additionalDemoMedia, demoMedia } from './media-catalog';

export type MediaType = 'game' | 'film' | 'music';
export const MEDIA_TYPES: MediaType[] = ['game', 'film', 'music'];
// Units sit about 2.2 m apart along the back wall (1 unit ≈ 11.6 cm, from a
// 17 cm game case), leaving room for a real armchair, table and doorway.
export const MEDIA_UNITS = {
  game: { label: 'Games', singular: 'game', countLabel: 'games', description: 'The walnut game shelf', finish: 'Walnut · controllers & adventures', x: 0 },
  film: { label: 'Films', singular: 'film', countLabel: 'films', description: 'The cinema cabinet', finish: 'Charcoal · stories for the screen', x: 19 },
  music: { label: 'Music', singular: 'album', countLabel: 'albums', description: 'The CD collection', finish: 'Oak · CDs & a stereo', x: 38 },
} as const;

export const mediaTypeOf = (item: Pick<MediaItem, 'mediaType'>): MediaType => item.mediaType ?? 'game';
export const mediaFacts = (item: MediaItem) => mediaTypeOf(item) === 'game' ? item.platforms.join(' / ') : item.creator || (mediaTypeOf(item) === 'film' ? 'Film' : 'Album');
export const mediaDuration = (item: MediaItem) => mediaTypeOf(item) === 'game' ? `About ${item.hours} hours` : `${Math.round(item.hours * 60)} min`;

export const COLLECTION_SEED_VERSION = 2;

/** Add each seed expansion once, preserving edits and previously removed recommendations. */
export function upgradeMediaCollection(items: MediaItem[], version = 0): MediaItem[] {
  if (version >= COLLECTION_SEED_VERSION) return items;
  const ids = new Set(items.map(item => item.id));
  const additions = version < 1 ? demoMedia : additionalDemoMedia;
  return [...items, ...additions.filter(item => !ids.has(item.id))];
}

export function cameraJourney(progress: number, from: number, to: number) {
  const p = Math.max(0, Math.min(1, progress));
  const ease = (value: number) => value * value * (3 - 2 * value);
  const travelZoom = 0.66;
  if (p < 0.25) return { x: from, zoom: 1 - ease(p / 0.25) * (1 - travelZoom), phase: 'zoom-out' };
  if (p < 0.75) return { x: from + (to - from) * ease((p - 0.25) / 0.5), zoom: travelZoom, phase: 'pan' };
  return { x: to, zoom: travelZoom + ease((p - 0.75) / 0.25) * (1 - travelZoom), phase: p === 1 ? 'settled' : 'zoom-in' };
}

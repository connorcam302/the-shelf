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

/**
 * A shelf counts once it holds this many items: only then can its owner join that shelf's draw.
 * The default for every club; the database keeps each club's own value in clubs.min_shelf_items (009).
 */
export const MIN_SHELF_ITEMS = 5;
/** How many more items a shelf of `size` needs before it counts. */
export const shelfShortfall = (size: number, minimum = MIN_SHELF_ITEMS) => Math.max(0, minimum - size);
/** Why a shelf of `size` can't join its draw yet. */
export const shelfTooShortMessage = (type: MediaType, size: number, minimum = MIN_SHELF_ITEMS) => {
  const unit = MEDIA_UNITS[type], noun = minimum === 1 ? (type === 'music' ? 'an album' : `a ${unit.singular}`) : `${minimum} ${unit.countLabel}`;
  return `Put ${noun} on your shelf to join this draw.${size ? ` Add ${shelfShortfall(size, minimum)} more.` : ''}`;
};

export const mediaTypeOf = (item: Pick<MediaItem, 'mediaType'>): MediaType => item.mediaType ?? 'game';
export const mediaFacts = (item: MediaItem) => mediaTypeOf(item) === 'game' ? item.platforms.join(' / ') : item.creator || (mediaTypeOf(item) === 'film' ? 'Film' : 'Album');
export const mediaDuration = (item: MediaItem) => mediaTypeOf(item) === 'game' ? `About ${item.hours} hours` : `${Math.round(item.hours * 60)} min`;

export const COLLECTION_SEED_VERSION = 2;

/** The demo member who stands for you. You start like a new account: nothing on your shelves. */
export const DEMO_SELF_ID = 'you';
const fromFriends = <T extends Pick<MediaItem, 'contributorId'>>(items: readonly T[]) => items.filter(item => item.contributorId !== DEMO_SELF_ID);

/** Add each seed expansion once, preserving edits and previously removed recommendations. Seeds never fill your own shelves. */
export function upgradeMediaCollection(items: MediaItem[], version = 0): MediaItem[] {
  if (version >= COLLECTION_SEED_VERSION) return items;
  const ids = new Set(items.map(item => item.id));
  const additions = version < 1 ? demoMedia : additionalDemoMedia;
  return [...items, ...fromFriends(additions).filter(item => !ids.has(item.id))];
}

/** The demo club's starting shelves: everything the friends own, and an empty room for you. */
export const startingDemoCollection = (games: readonly MediaItem[]) => upgradeMediaCollection(fromFriends(games));

export function cameraJourney(progress: number, from: number, to: number) {
  const p = Math.max(0, Math.min(1, progress));
  const ease = (value: number) => value * value * (3 - 2 * value);
  const travelZoom = 0.66;
  if (p < 0.25) return { x: from, zoom: 1 - ease(p / 0.25) * (1 - travelZoom), phase: 'zoom-out' };
  if (p < 0.75) return { x: from + (to - from) * ease((p - 0.25) / 0.5), zoom: travelZoom, phase: 'pan' };
  return { x: to, zoom: travelZoom + ease((p - 0.75) / 0.25) * (1 - travelZoom), phase: p === 1 ? 'settled' : 'zoom-in' };
}

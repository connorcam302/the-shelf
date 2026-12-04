import type { ClubDrawn } from './club-api';
import { MEDIA_TYPES, type MediaType } from './media';

/** What the laptop's log can narrow to, besides the media type. */
export const LOG_STATUSES = ['all', 'not-started', 'playing', 'finished', 'stopped', 'reviewed', 'unreviewed'] as const;
export type LogStatus = typeof LOG_STATUSES[number];
export const LOG_SORTS = ['newest', 'oldest', 'rating-high', 'rating-low', 'title'] as const;
export type LogSort = typeof LOG_SORTS[number];
export type LogQuery = { search: string; type: MediaType | 'all'; status: LogStatus; sort: LogSort };
export const DEFAULT_LOG_QUERY: LogQuery = { search: '', type: 'all', status: 'all', sort: 'newest' };

const PROGRESS_FOR: Partial<Record<LogStatus, string>> = { 'not-started': 'Not started', playing: 'Playing', finished: 'Finished', stopped: 'Stopped' };
const fold = (text: string) => text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
const time = (entry: ClubDrawn) => entry.drawnAt ? Date.parse(entry.drawnAt) : 0;

/**
 * The entries to show for a query, in order. Search matches every word against the title, its
 * creator, whose shelf it came from and the review (not a review marked as spoilers, so a search
 * never gives one away). Entries still `wrapped` for the viewer only show unfiltered, at the top:
 * matching their title would give away what's inside.
 */
export function filterDrawn(entries: readonly ClubDrawn[], query: LogQuery, options: { nameOf: (id: string) => string; wrapped?: (entry: ClubDrawn) => boolean }): ClubDrawn[] {
  const words = fold(query.search).split(/\s+/).filter(Boolean);
  const narrowed = query.status !== 'all' || words.length > 0;
  const shown = entries.filter(entry => {
    if (options.wrapped?.(entry)) return !narrowed && (query.type === 'all' || entry.mediaType === query.type);
    if (query.type !== 'all' && entry.mediaType !== query.type) return false;
    if (query.status === 'reviewed' && !entry.review) return false;
    if (query.status === 'unreviewed' && entry.review) return false;
    const progress = PROGRESS_FOR[query.status];
    if (progress && entry.progress !== progress) return false;
    if (!words.length) return true;
    const haystack = fold([entry.item.title, entry.item.creator ?? '', options.nameOf(entry.contributorId),
      entry.review && !entry.review.spoiler ? entry.review.body : ''].join(' '));
    return words.every(word => haystack.includes(word));
  });
  const rating = (entry: ClubDrawn) => entry.review?.rating;
  return shown.map((entry, index) => ({ entry, index })).sort((a, b) => {
    const wrappedA = options.wrapped?.(a.entry) ? 0 : 1, wrappedB = options.wrapped?.(b.entry) ? 0 : 1;
    if (wrappedA !== wrappedB) return wrappedA - wrappedB;
    switch (query.sort) {
      case 'oldest': return time(a.entry) - time(b.entry) || b.index - a.index;
      case 'title': return a.entry.item.title.localeCompare(b.entry.item.title, 'en', { sensitivity: 'base' }) || a.index - b.index;
      case 'rating-high':
      case 'rating-low': {
        // Unrated items go last either way.
        const ra = rating(a.entry), rb = rating(b.entry);
        if (ra === undefined || rb === undefined) return ra === undefined && rb === undefined ? a.index - b.index : ra === undefined ? 1 : -1;
        return (query.sort === 'rating-high' ? rb - ra : ra - rb) || a.index - b.index;
      }
      default: return time(b.entry) - time(a.entry) || a.index - b.index;
    }
  }).map(({ entry }) => entry);
}

/** Totals for the log's header: how much they've been drawn, finished and reviewed, and how their ratings spread over one to five stars. */
export function drawnStats(entries: readonly ClubDrawn[]) {
  const reviewed = entries.filter(entry => entry.review);
  const stars = [1, 2, 3, 4, 5].map(star => reviewed.filter(entry => Math.min(5, Math.floor(entry.review!.rating)) === star).length);
  return {
    drawn: entries.length,
    finished: entries.filter(entry => entry.progress === 'Finished').length,
    reviewed: reviewed.length,
    average: reviewed.length ? reviewed.reduce((sum, entry) => sum + entry.review!.rating, 0) / reviewed.length : null,
    stars,
    byType: Object.fromEntries(MEDIA_TYPES.map(type => [type, entries.filter(entry => entry.mediaType === type).length])) as Record<MediaType, number>,
  };
}

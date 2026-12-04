import type { ClubDrawn, ClubWrapped } from './club-api';
import { MEDIA_TYPES, type MediaType } from './media';

/** What the laptop's log can narrow to, besides the media type. */
export const LOG_STATUSES = ['all', 'not-started', 'playing', 'finished', 'stopped', 'reviewed', 'unreviewed'] as const;
export type LogStatus = typeof LOG_STATUSES[number];
export const LOG_SORTS = ['recent', 'newest', 'oldest', 'rating-high', 'rating-low', 'title'] as const;
export type LogSort = typeof LOG_SORTS[number];
export type LogQuery = { search: string; type: MediaType | 'all'; status: LogStatus; sort: LogSort };
export const DEFAULT_LOG_QUERY: LogQuery = { search: '', type: 'all', status: 'all', sort: 'newest' };

const PROGRESS_FOR: Partial<Record<LogStatus, string>> = { 'not-started': 'Not started', playing: 'Playing', finished: 'Finished', stopped: 'Stopped' };
const fold = (text: string) => text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
const time = (entry: ClubDrawn) => entry.drawnAt ? Date.parse(entry.drawnAt) : 0;

export type Activity = { kind: 'drawn' | 'unwrapped' | 'started' | 'finished' | 'stopped' | 'reviewed'; at: string };
const PROGRESS_ACTIVITY: Record<string, Activity['kind']> = { Playing: 'started', Finished: 'finished', Stopped: 'stopped' };

/**
 * The latest thing to happen to something drawn: reviewed, its progress changed, unwrapped, or
 * drawn. Null when nothing has a time (the preview keeps none).
 */
export function latestActivity(entry: ClubDrawn): Activity | null {
  const events: (Activity | null)[] = [
    entry.drawnAt ? { kind: 'drawn', at: entry.drawnAt } : null,
    entry.unwrappedAt ? { kind: 'unwrapped', at: entry.unwrappedAt } : null,
    // Back to Not started is a swap: the unwrapping stands for it.
    entry.progressAt && PROGRESS_ACTIVITY[entry.progress] ? { kind: PROGRESS_ACTIVITY[entry.progress], at: entry.progressAt } : null,
    entry.review && entry.reviewedAt ? { kind: 'reviewed', at: entry.reviewedAt } : null,
  ];
  // Later wins; on a tie, the later step (a review saved as it was finished counts as the review).
  return events.reduce<Activity | null>((latest, event) => event && (!latest || Date.parse(event.at) >= Date.parse(latest.at)) ? event : latest, null);
}
const activityTime = (entry: ClubDrawn) => { const latest = latestActivity(entry); return latest ? Date.parse(latest.at) : 0; };

/**
 * A clubmate's draw they haven't unwrapped, as an entry on everyone's log (027). It carries no item:
 * the title stays empty and the shelf it came from unknown, so nothing about it can be shown or
 * searched. Pass `theirs` to filterDrawn to sort and filter it as one.
 */
export function wrappedEntry(wrapped: ClubWrapped): ClubDrawn {
  return { ...wrapped, contributorId: '', progress: 'Not started', review: null, unwrappedAt: null, progressAt: null, reviewedAt: null,
    item: { id: wrapped.id, title: '', contributorId: '', cover: '', mediaType: wrapped.mediaType, platforms: [], hours: 0, note: '', color: '' } };
}

/**
 * The entries to show for a query, in order. Search matches every word against the title, its
 * creator, whose shelf it came from and the review (not a review marked as spoilers, so a search
 * never gives one away), and on everyone's log who was drawn it. Entries still `wrapped` for the viewer only show unfiltered, at the top:
 * matching their title would give away what's inside. A clubmate's still wrapped (`theirs`) is likewise
 * hidden by a search or a progress filter, but keeps its place by when it was drawn, and goes last when sorting by title or rating.
 */
export function filterDrawn(entries: readonly ClubDrawn[], query: LogQuery, options: { nameOf: (id: string) => string; wrapped?: (entry: ClubDrawn) => boolean;
  /** For a log of everyone's draws: search also matches who was drawn it. */
  everyone?: boolean;
  /** A clubmate's draw they haven't unwrapped yet (see wrappedEntry). */
  theirs?: (entry: ClubDrawn) => boolean }): ClubDrawn[] {
  const words = fold(query.search).split(/\s+/).filter(Boolean);
  const narrowed = query.status !== 'all' || words.length > 0;
  const shown = entries.filter(entry => {
    if (options.wrapped?.(entry) || options.theirs?.(entry)) return !narrowed && (query.type === 'all' || entry.mediaType === query.type);
    if (query.type !== 'all' && entry.mediaType !== query.type) return false;
    if (query.status === 'reviewed' && !entry.review) return false;
    if (query.status === 'unreviewed' && entry.review) return false;
    const progress = PROGRESS_FOR[query.status];
    if (progress && entry.progress !== progress) return false;
    if (!words.length) return true;
    const haystack = fold([entry.item.title, entry.item.creator ?? '', options.nameOf(entry.contributorId), options.everyone ? options.nameOf(entry.recipientId) : '',
      entry.review && !entry.review.spoiler ? entry.review.body : ''].join(' '));
    return words.every(word => haystack.includes(word));
  });
  const rating = (entry: ClubDrawn) => entry.review?.rating;
  return shown.map((entry, index) => ({ entry, index })).sort((a, b) => {
    const wrappedA = options.wrapped?.(a.entry) ? 0 : 1, wrappedB = options.wrapped?.(b.entry) ? 0 : 1;
    if (wrappedA !== wrappedB) return wrappedA - wrappedB;
    switch (query.sort) {
      case 'oldest': return time(a.entry) - time(b.entry) || b.index - a.index;
      case 'title': {
        const untitledA = options.theirs?.(a.entry) ? 1 : 0, untitledB = options.theirs?.(b.entry) ? 1 : 0;
        if (untitledA !== untitledB) return untitledA - untitledB;
        return a.entry.item.title.localeCompare(b.entry.item.title, 'en', { sensitivity: 'base' }) || a.index - b.index;
      }
      case 'rating-high':
      case 'rating-low': {
        // Unrated items go last either way.
        const ra = rating(a.entry), rb = rating(b.entry);
        if (ra === undefined || rb === undefined) return ra === undefined && rb === undefined ? a.index - b.index : ra === undefined ? 1 : -1;
        return (query.sort === 'rating-high' ? rb - ra : ra - rb) || a.index - b.index;
      }
      case 'recent': return activityTime(b.entry) - activityTime(a.entry) || time(b.entry) - time(a.entry) || a.index - b.index;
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

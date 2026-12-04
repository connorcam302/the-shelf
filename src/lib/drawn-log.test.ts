import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ClubDrawn } from './club-api';
import { DEFAULT_LOG_QUERY, drawnStats, filterDrawn, latestActivity, wrappedEntry, type LogQuery } from './drawn-log';
import type { MediaType } from './media';

const entry = (id: string, title: string, options: { type?: MediaType; drawnAt?: string; progress?: string; rating?: number; body?: string; spoiler?: boolean; creator?: string; contributorId?: string } = {}): ClubDrawn => ({
  id, drawId: `draw-${id}`, mediaType: options.type ?? 'game', drawnAt: options.drawnAt ?? '2026-01-01T00:00:00Z', recipientId: 'maya',
  contributorId: options.contributorId ?? 'sam', progress: options.progress ?? 'Not started', current: false,
  item: { id: `item-${id}`, title, contributorId: options.contributorId ?? 'sam', cover: '', mediaType: options.type ?? 'game', creator: options.creator, platforms: [], hours: 1, note: '', color: '#000' },
  review: options.rating ? { rating: options.rating, body: options.body ?? '', spoiler: options.spoiler ?? false } : null,
  unwrappedAt: null, progressAt: null, reviewedAt: null,
});

const entries = [
  entry('a', 'Pentiment', { drawnAt: '2026-03-01T00:00:00Z', progress: 'Finished', rating: 4.5, body: 'A gorgeous mystery' }),
  entry('b', 'Stardew Valley', { drawnAt: '2026-01-01T00:00:00Z', progress: 'Playing' }),
  entry('c', 'In Rainbows', { type: 'music', drawnAt: '2026-02-01T00:00:00Z', progress: 'Finished', rating: 3, body: 'The ending twist', spoiler: true, creator: 'Radiohead', contributorId: 'alex' }),
  entry('d', 'Amélie', { type: 'film', drawnAt: '2026-04-01T00:00:00Z', progress: 'Stopped', rating: 2 }),
];
const names: Record<string, string> = { sam: 'Sam', alex: 'Alex' };
const run = (query: Partial<LogQuery>, wrapped?: (entry: ClubDrawn) => boolean) =>
  filterDrawn(entries, { ...DEFAULT_LOG_QUERY, ...query }, { nameOf: id => names[id] ?? '', wrapped }).map(found => found.id);

test('the log is newest first by default, and sorts by date, title or rating', () => {
  assert.deepEqual(run({}), ['d', 'a', 'c', 'b']);
  assert.deepEqual(run({ sort: 'oldest' }), ['b', 'c', 'a', 'd']);
  assert.deepEqual(run({ sort: 'title' }), ['d', 'c', 'a', 'b']);
  // Unrated items go last whichever way the ratings run.
  assert.deepEqual(run({ sort: 'rating-high' }), ['a', 'c', 'd', 'b']);
  assert.deepEqual(run({ sort: 'rating-low' }), ['d', 'c', 'a', 'b']);
});

test('filters by media type, progress and whether it was reviewed', () => {
  assert.deepEqual(run({ type: 'music' }), ['c']);
  assert.deepEqual(run({ status: 'finished' }), ['a', 'c']);
  assert.deepEqual(run({ status: 'playing' }), ['b']);
  assert.deepEqual(run({ status: 'reviewed' }), ['d', 'a', 'c']);
  assert.deepEqual(run({ status: 'unreviewed' }), ['b']);
});

test('search matches every word across title, creator, whose shelf and the review, ignoring case and accents', () => {
  assert.deepEqual(run({ search: 'amelie' }), ['d']);
  assert.deepEqual(run({ search: 'radiohead' }), ['c']);
  assert.deepEqual(run({ search: 'alex' }), ['c']);
  assert.deepEqual(run({ search: 'gorgeous' }), ['a']);
  assert.deepEqual(run({ search: 'gorgeous valley' }), []);
  // A review marked as spoilers is never searched, so a search can't give it away.
  assert.deepEqual(run({ search: 'twist' }), []);
});

test('on everyone’s log, search also matches who was drawn it', () => {
  const find = (everyone: boolean) => filterDrawn(entries, { ...DEFAULT_LOG_QUERY, search: 'maya' }, { nameOf: id => ({ ...names, maya: 'Maya' })[id] ?? '', everyone }).length;
  assert.equal(find(false), 0);
  assert.equal(find(true), entries.length);
});

test('the latest activity is whichever happened last, and sorts the log', () => {
  const drawn = entry('x', 'Outer Wilds', { drawnAt: '2026-05-01T00:00:00Z', progress: 'Finished', rating: 5 });
  assert.deepEqual(latestActivity({ ...drawn, review: null }), { kind: 'drawn', at: '2026-05-01T00:00:00Z' });
  const unwrapped = { ...drawn, review: null, unwrappedAt: '2026-05-02T00:00:00Z' };
  assert.equal(latestActivity(unwrapped)?.kind, 'unwrapped');
  const finished = { ...unwrapped, progressAt: '2026-05-09T00:00:00Z' };
  assert.equal(latestActivity(finished)?.kind, 'finished');
  const reviewed = { ...drawn, unwrappedAt: '2026-05-02T00:00:00Z', progressAt: '2026-05-09T00:00:00Z', reviewedAt: '2026-05-09T00:00:00Z' };
  assert.deepEqual(latestActivity(reviewed), { kind: 'reviewed', at: '2026-05-09T00:00:00Z' }, 'reviewing as you finish counts as the review');
  // A swap back to Not started isn't news of its own.
  assert.equal(latestActivity({ ...unwrapped, progress: 'Not started', progressAt: '2026-05-09T00:00:00Z' })?.kind, 'unwrapped');
  assert.equal(latestActivity({ ...drawn, drawnAt: null, review: null }), null);
  // An old draw reviewed today comes before a newer draw with no news.
  const old = { ...entry('o', 'Old', { drawnAt: '2026-01-01T00:00:00Z' }), unwrappedAt: '2026-01-01T00:00:00Z', progress: 'Finished', progressAt: '2026-06-01T00:00:00Z' };
  const fresh = entry('n', 'New', { drawnAt: '2026-05-01T00:00:00Z' });
  assert.deepEqual(filterDrawn([fresh, old], { ...DEFAULT_LOG_QUERY, sort: 'recent' }, { nameOf: () => '' }).map(found => found.id), ['o', 'n']);
});

test('something still wrapped shows only in the unfiltered log, at the top', () => {
  const wrapped = (found: ClubDrawn) => found.id === 'b';
  assert.deepEqual(run({ sort: 'oldest' }, wrapped), ['b', 'c', 'a', 'd']);
  assert.deepEqual(run({ sort: 'title' }, wrapped)[0], 'b');
  assert.deepEqual(run({ search: 'stardew' }, wrapped), []);
  assert.deepEqual(run({ status: 'playing' }, wrapped), []);
  assert.deepEqual(run({ type: 'film' }, wrapped), ['d']);
});

test('stats count what was drawn, finished and reviewed, and spread the ratings by star', () => {
  const stats = drawnStats(entries);
  assert.equal(stats.drawn, 4);
  assert.equal(stats.finished, 2);
  assert.equal(stats.reviewed, 3);
  assert.equal(stats.average, (4.5 + 3 + 2) / 3);
  assert.deepEqual(stats.stars, [0, 1, 1, 1, 0]);
  assert.deepEqual(stats.byType, { game: 2, film: 1, music: 1 });
  assert.equal(drawnStats([]).average, null);
});

test('a clubmate’s wrapped draw keeps its place by date, and never matches a search or progress filter', () => {
  const present = wrappedEntry({ id: 'w', drawId: 'draw-w', mediaType: 'game', drawnAt: '2026-02-15T00:00:00Z', recipientId: 'alex', current: true });
  const theirs = (found: ClubDrawn) => found.id === 'w';
  const log = (query: Partial<LogQuery>) => filterDrawn([...entries, present], { ...DEFAULT_LOG_QUERY, ...query },
    { nameOf: id => names[id] ?? '', theirs, everyone: true }).map(found => found.id);
  assert.deepEqual(log({}), ['d', 'a', 'w', 'c', 'b']);
  assert.deepEqual(log({ sort: 'recent' }), ['d', 'a', 'w', 'c', 'b']);
  assert.equal(log({ sort: 'title' }).at(-1), 'w');
  assert.equal(log({ sort: 'rating-high' }).at(-1), 'w');
  assert.deepEqual(log({ type: 'game' }), ['a', 'w', 'b']);
  assert.deepEqual(log({ type: 'film' }), ['d']);
  assert.ok(!log({ search: 'alex' }).includes('w'));
  assert.ok(!log({ status: 'not-started' }).includes('w'));
  assert.equal(drawnStats([...entries, present]).drawn, 5);
  assert.equal(present.item.title, '');
});

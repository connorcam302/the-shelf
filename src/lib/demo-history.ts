import { demoGames, demoMembers, type Game } from './club';
import type { DrawStatus } from './club-api';
import type { ClubHistory, HistoryDraw } from './history';
import { MEDIA_TYPES, mediaTypeOf, upgradeMediaCollection, type MediaType } from './media';
import type { ClubReview, ReviewInput } from './reviews';

// Sample past months for the browser-local preview and the database demo seed: one fully
// revealed month with reviews, and an earlier one where only the games draw ran. Connor (the
// preview's "you") finished last month's game without reviewing it, so the month page shows its
// reminder. Fictional members and the demo catalogue only.

export type DemoPastAssignment = { recipientId: string; contributorId: string; itemId: string; progress: string; review?: ReviewInput };
export type DemoPastDraw = { mediaType: MediaType; status: Extract<DrawStatus, 'archived' | 'skipped'>; participantIds: string[]; pickItemIds: string[]; assignments: DemoPastAssignment[] };
export type DemoPastRound = { monthsAgo: number; draws: DemoPastDraw[] };

type Ring = [recipient: string, contributor: string][];
/** Who gives to whom: everyone receives from the next person round the ring, never from themselves. */
const LAST_MONTH: Ring = [['you', 'maya'], ['maya', 'sam'], ['sam', 'alex'], ['alex', 'you']];
/** The month before goes the other way round, so nobody is given the same title twice. */
const MONTH_BEFORE: Ring = [['you', 'alex'], ['alex', 'sam'], ['sam', 'maya'], ['maya', 'you']];

const REVIEWS: Record<MediaType, Partial<Record<string, ReviewInput>>> = {
  game: {
    maya: { rating: 4.5, body: 'Lost a whole weekend to this and regret nothing. The last hour is something special.', amount: 'finished', hoursPlayed: 14, recommend: true, spoiler: false },
    sam: { rating: 3, body: 'Lovely to look at, but the middle dragged for me. I stopped once the twist landed: the mentor was behind it all along.', amount: 'half', hoursPlayed: 6, recommend: false, spoiler: true },
    alex: { rating: 5, body: 'Exactly my kind of game. Thank you, Connor.', amount: 'finished', hoursPlayed: 9, recommend: true, spoiler: false },
  },
  film: {
    you: { rating: 4, body: 'Quietly brilliant. I kept thinking about the final scene on the walk home.', amount: 'all', hoursPlayed: null, recommend: true, spoiler: false },
    maya: { rating: 3.5, body: 'Slow start, but it earns every minute.', amount: 'all', hoursPlayed: null, recommend: true, spoiler: false },
    alex: { rating: 2, body: 'Not for me, though I can see why Connor loves it.', amount: 'most', hoursPlayed: null, recommend: false, spoiler: false },
  },
  music: {
    sam: { rating: 4.5, body: 'On repeat all month. Track four is the one.', amount: 'many', hoursPlayed: null, recommend: true, spoiler: false },
  },
};
const PROGRESS: Record<MediaType, Record<string, string>> = {
  // Connor finished his game but hasn't reviewed it yet: the reminder.
  game: { you: 'Finished', maya: 'Finished', sam: 'Stopped', alex: 'Finished' },
  film: { you: 'Finished', maya: 'Finished', sam: 'Playing', alex: 'Stopped' },
  music: { you: 'Playing', maya: 'Not started', sam: 'Finished', alex: 'Playing' },
};
const FIRST_MONTH: ReviewInput = { rating: 4, body: 'A good one to start the club with.', amount: 'finished', hoursPlayed: null, recommend: true, spoiler: false };

const compatible = (item: Game, recipientId: string, mediaType: MediaType) =>
  mediaType !== 'game' || item.platforms.some(platform => demoMembers.find(member => member.id === recipientId)?.platforms.includes(platform));

type Outcome = { progress: string; review?: ReviewInput };

function pastDraw(collection: Game[], mediaType: MediaType, ring: Ring, offset: number, outcome: (recipientId: string) => Outcome): DemoPastDraw {
  const participantIds = demoMembers.map(member => member.id);
  // Two from each shelf, a different slice per month where the shelf is long enough.
  const shelf = (owner: string) => {
    const items = collection.filter(item => item.contributorId === owner && mediaTypeOf(item) === mediaType);
    const start = Math.max(0, Math.min(offset, items.length - 2));
    return items.slice(start, start + 2);
  };
  const pickItemIds = participantIds.flatMap(owner => shelf(owner).map(item => item.id));
  const assignments = ring.map(([recipientId, contributorId]): DemoPastAssignment => {
    const item = shelf(contributorId).find(candidate => compatible(candidate, recipientId, mediaType)) ?? shelf(contributorId)[0];
    const { progress, review } = outcome(recipientId);
    return { recipientId, contributorId, itemId: item.id, progress, ...(review ? { review } : {}) };
  });
  return { mediaType, status: 'archived', participantIds, pickItemIds, assignments };
}

/** The sample past rounds, newest first, in terms of demo member and catalogue IDs. */
export function demoPastRounds(collection: Game[] = upgradeMediaCollection(demoGames)): DemoPastRound[] {
  return [
    { monthsAgo: 1, draws: MEDIA_TYPES.map(type => pastDraw(collection, type, LAST_MONTH, 2, recipient => ({ progress: PROGRESS[type][recipient], review: REVIEWS[type][recipient] }))) },
    { monthsAgo: 2, draws: [
      pastDraw(collection, 'game', MONTH_BEFORE, 4, () => ({ progress: 'Finished', review: FIRST_MONTH })),
      // The next round opened before these ran, so they closed without a draw.
      { mediaType: 'film', status: 'skipped', participantIds: ['you', 'maya'], pickItemIds: [], assignments: [] },
      { mediaType: 'music', status: 'skipped', participantIds: [], pickItemIds: [], assignments: [] },
    ] },
  ];
}

const pad = (value: number) => String(value).padStart(2, '0');
/** The first of the month `monthsAgo` before `month` (YYYY-MM-01). */
export function monthsBefore(month: string, monthsAgo: number): string {
  const [year, index] = month.split('-').map(Number);
  const total = year * 12 + (index - 1) - monthsAgo;
  return `${Math.floor(total / 12)}-${pad(total % 12 + 1)}-01`;
}

/** The preview's history: the sample rounds before October 2026, its sample month. */
export function demoHistory(collection: Game[] = upgradeMediaCollection(demoGames)): ClubHistory {
  const byId = new Map(collection.map(item => [item.id, item]));
  return { hasMore: false, rounds: demoPastRounds(collection).map(round => {
    const month = monthsBefore('2026-10-01', round.monthsAgo);
    const key = month.slice(0, 7);
    const title = new Date(`${month}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return { id: `preview-${key}`, month, title, revealAt: `${key}-08T18:00:00.000Z`,
      draws: round.draws.map((draw): HistoryDraw => {
        const pickId = (itemId: string) => `preview-${key}-${itemId}`;
        const picks = draw.pickItemIds.flatMap(itemId => { const item = byId.get(itemId); return item ? [{ ...item, id: pickId(itemId) }] : []; });
        const assignments = draw.assignments.map(entry => ({ id: `preview-${key}-${draw.mediaType}-${entry.recipientId}`, recipientId: entry.recipientId,
          contributorId: entry.contributorId, pickId: pickId(entry.itemId), progress: entry.progress }));
        const reviews = draw.assignments.flatMap((entry, index): ClubReview[] => entry.review ? [{ ...entry.review, assignmentId: assignments[index].id,
          reviewerId: entry.recipientId, pickId: pickId(entry.itemId), mediaType: draw.mediaType, updatedAt: `${key}-20T12:00:00.000Z` }] : []);
        return { id: `preview-${key}-${draw.mediaType}`, mediaType: draw.mediaType, status: draw.status, revealed: draw.status === 'archived',
          participantIds: draw.participantIds, picks, assignments, reviews };
      }) };
  }) };
}

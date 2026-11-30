import type { Game } from './club';
import type { DrawStatus } from './club-api';
import type { MediaType } from './media';
import { needsReview, type ClubReview } from './reviews';

// Past months: earlier rounds' draws, who received what from whom and what they made of it.
// Shared by the history API, ClubProvider and the "Past months" panel. The latest round is
// never part of history; it lives on the month page.

/** Rounds per history page. Older months load on request, so the panel stays light. */
export const HISTORY_PAGE_SIZE = 6;

/** Someone's assignment in a past draw. Only revealed draws have any. */
export type HistoryAssignment = {
  id: string;
  recipientId: string;
  contributorId: string;
  /** The pick on that draw's communal shelf. */
  pickId: string;
  progress: string;
};

export type HistoryDraw = {
  id: string;
  mediaType: MediaType;
  status: DrawStatus;
  /** Drawn, and its reveal time has passed. Assignments and reviews are empty otherwise. */
  revealed: boolean;
  participantIds: string[];
  /** The communal shelf, including any swap replacements. */
  picks: Game[];
  assignments: HistoryAssignment[];
  reviews: ClubReview[];
};

export type HistoryRound = { id: string; title: string; month: string; revealAt: string; draws: HistoryDraw[] };

export type ClubHistory = {
  /** Newest first. */
  rounds: HistoryRound[];
  /** Pass the last round's month as `before` to load older ones. */
  hasMore: boolean;
};

export type HistoryResponse = { history?: ClubHistory; error?: string };

/** The member's own finished or stopped assignment in an earlier round that still has no review. */
export type PastReviewDue = { assignmentId: string; roundId: string; roundTitle: string; mediaType: MediaType; title: string; progress: string };

/** A history page cursor: a round month as YYYY-MM or YYYY-MM-DD. Anything else is no cursor. */
export function parseHistoryCursor(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(0[1-9]|1[0-2])(?:-01)?$/.exec(value);
  return match ? `${match[1]}-${match[2]}-01` : null;
}

/** "September" or "September 2025" when the year differs from `today`'s. */
export function historyMonthName(month: string, today = new Date()): string {
  const date = new Date(`${month.slice(0, 7)}-01T12:00:00Z`);
  const sameYear = date.getUTCFullYear() === today.getUTCFullYear();
  return date.toLocaleDateString('en-GB', { month: 'long', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' });
}

/** Own assignments in these rounds that ask for a review, newest round first. */
export function reviewsDue(rounds: HistoryRound[], meId: string): PastReviewDue[] {
  return rounds.flatMap(round => round.draws.flatMap(draw => draw.assignments
    .filter(assignment => assignment.recipientId === meId && needsReview(assignment.progress, draw.reviews.find(review => review.assignmentId === assignment.id)))
    .map(assignment => ({ assignmentId: assignment.id, roundId: round.id, roundTitle: round.title, mediaType: draw.mediaType,
      title: draw.picks.find(pick => pick.id === assignment.pickId)?.title ?? 'your assignment', progress: assignment.progress }))));
}

/** Joins pages, newest first, keeping one copy of each round. */
export function mergeHistory(current: ClubHistory | null, page: ClubHistory): ClubHistory {
  if (!current) return page;
  const seen = new Set(current.rounds.map(round => round.id));
  return { rounds: [...current.rounds, ...page.rounds.filter(round => !seen.has(round.id))].sort((a, b) => b.month.localeCompare(a.month)), hasMore: page.hasMore };
}

/** Replaces one assignment's progress and the member's review of it, wherever it is in history. */
export function updateHistoryAssignment(history: ClubHistory, assignmentId: string, change: { progress?: string; review?: ClubReview }): ClubHistory {
  return { ...history, rounds: history.rounds.map(round => ({ ...round, draws: round.draws.map(draw => {
    if (!draw.assignments.some(assignment => assignment.id === assignmentId)) return draw;
    return { ...draw,
      assignments: draw.assignments.map(assignment => assignment.id === assignmentId && change.progress ? { ...assignment, progress: change.progress } : assignment),
      reviews: change.review ? [...draw.reviews.filter(review => review.assignmentId !== assignmentId), change.review] : draw.reviews };
  }) })) };
}

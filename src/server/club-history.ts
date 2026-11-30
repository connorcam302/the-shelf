import 'server-only';
import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { assignmentReviews, drawParticipants, drawPicks, draws, rounds } from '@/db/schema';
import { HISTORY_PAGE_SIZE, type ClubHistory, type HistoryAssignment, type HistoryDraw } from '@/lib/history';
import { MEDIA_TYPES } from '@/lib/media';
import { withActor } from './database';
import { currentMembership, toReview } from './club-membership';
import { toGame } from './club-repository';

/**
 * The actor's club's earlier rounds, newest first: each draw's communal shelf, and once it is
 * revealed, who received what from whom, their progress and reviews. The latest round is never
 * included. `before` (a round month, YYYY-MM-01) pages back to older rounds.
 *
 * Assignments come only from game_shelf_private.past_assignments (migration 011), which returns
 * revealed draws of the caller's own club in rounds before its latest. Reviews are filtered by
 * row-level security (009) and again here to revealed draws.
 */
export async function getClubHistory(actorId: string, options: { before?: string | null; limit?: number } = {}): Promise<ClubHistory> {
  const limit = Math.min(Math.max(1, options.limit ?? HISTORY_PAGE_SIZE), 24);
  return withActor(actorId, async transaction => {
    const { clubId } = await currentMembership(transaction, actorId);
    const [latest] = await transaction.select({ month: rounds.month }).from(rounds).where(eq(rounds.clubId, clubId)).orderBy(desc(rounds.month)).limit(1);
    if (!latest) return { rounds: [], hasMore: false };
    const before = options.before && options.before < latest.month ? options.before : latest.month;
    const roundRows = await transaction.select().from(rounds).where(and(eq(rounds.clubId, clubId), lt(rounds.month, before)))
      .orderBy(desc(rounds.month)).limit(limit + 1);
    const page = roundRows.slice(0, limit);
    if (!page.length) return { rounds: [], hasMore: false };

    const drawRows = await transaction.select({ draw: draws, revealed: sql<boolean>`game_shelf_private.draw_revealed(${draws.id})` })
      .from(draws).where(inArray(draws.roundId, page.map(round => round.id)));
    const drawIds = drawRows.map(row => row.draw.id);
    const revealedIds = drawRows.filter(row => row.revealed).map(row => row.draw.id);
    const participantRows = await transaction.select({ drawId: drawParticipants.drawId, userId: drawParticipants.userId })
      .from(drawParticipants).where(inArray(drawParticipants.drawId, drawIds)).orderBy(asc(drawParticipants.joinedAt));
    const pickRows = await transaction.select().from(drawPicks).where(inArray(drawPicks.drawId, drawIds))
      .orderBy(asc(drawPicks.position), asc(drawPicks.id));
    const reviewRows = revealedIds.length ? await transaction.select().from(assignmentReviews).where(inArray(assignmentReviews.drawId, revealedIds))
      .orderBy(asc(assignmentReviews.createdAt), asc(assignmentReviews.assignmentId)) : [];
    const { rows: assignmentRows } = revealedIds.length ? await transaction.execute<{
      id: string; draw_id: string; recipient_id: string; contributor_id: string; pick_id: string; progress: string;
    }>(sql`SELECT id, draw_id, recipient_id, contributor_id, pick_id, progress
      FROM game_shelf_private.past_assignments(${`{${revealedIds.join(',')}}`}::uuid[])`) : { rows: [] };

    return {
      hasMore: roundRows.length > limit,
      rounds: page.map(round => ({
        id: round.id, title: round.title, month: round.month, revealAt: round.revealAt.toISOString(),
        draws: MEDIA_TYPES.flatMap(type => drawRows.filter(row => row.draw.roundId === round.id && row.draw.mediaType === type)).map(({ draw, revealed }): HistoryDraw => ({
          id: draw.id, mediaType: draw.mediaType, status: draw.status, revealed,
          participantIds: participantRows.filter(row => row.drawId === draw.id).map(row => row.userId),
          picks: pickRows.filter(row => row.drawId === draw.id).map(toGame),
          assignments: revealed ? assignmentRows.filter(row => row.draw_id === draw.id).map((row): HistoryAssignment => ({
            id: row.id, recipientId: row.recipient_id, contributorId: row.contributor_id, pickId: row.pick_id, progress: row.progress,
          })) : [],
          reviews: revealed ? reviewRows.filter(row => row.drawId === draw.id).map(toReview) : [],
        })),
      })),
    };
  }, 'repeatable read');
}

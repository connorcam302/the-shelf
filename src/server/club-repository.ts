import 'server-only';
import { and, asc, eq, sql } from 'drizzle-orm';
import { artworkAssets, assignments, clubs, memberships, nominations, participants, playthroughNotes, recentPairings, rounds, users } from '@/db/schema';
import { drawAssignments, normalizeTitle, type Assignment, type DrawResult, type Game, type Member } from '@/lib/club';
import { mediaTypeOf } from '@/lib/media';
import { withActor } from './database';

export class ClubDataError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export type Round = {
  id: string; clubId: string; month: string; title: string;
  submissionDeadline: string; revealAt: string; maxNominations: number;
  status: 'open' | 'drawn' | 'archived';
};
export type SavedAssignment = Assignment & { id: string; progress: string };

const toRound = (row: typeof rounds.$inferSelect): Round => ({
  id: row.id, clubId: row.clubId, month: row.month, title: row.title,
  submissionDeadline: row.submissionDeadline.toISOString(), revealAt: row.revealAt.toISOString(),
  maxNominations: row.maxNominations, status: row.status,
});
const toGame = (row: typeof nominations.$inferSelect): Game => ({
  id: row.id, title: row.title, contributorId: row.contributorId, cover: row.cover,
  mediaType: row.mediaType, creator: row.creator, platforms: row.platforms, hours: row.hours, note: row.note, color: row.color,
  ...(row.igdbId ? { igdbId: row.igdbId } : {}),
});
const memberColumns = { id: users.id, name: users.displayName, initials: users.initials, platforms: users.platforms };

export async function listClubs(actorId: string): Promise<{ id: string; name: string }[]> {
  return withActor(actorId, transaction => transaction.select({ id: clubs.id, name: clubs.name }).from(clubs).orderBy(asc(clubs.createdAt)));
}

export async function createRound(actorId: string, clubId: string, input: Omit<Round, 'id' | 'clubId' | 'status'>): Promise<Round> {
  return withActor(actorId, async transaction => {
    const [round] = await transaction.insert(rounds).values({
      clubId, month: input.month, title: input.title,
      submissionDeadline: new Date(input.submissionDeadline), revealAt: new Date(input.revealAt), maxNominations: input.maxNominations,
    }).returning();
    return toRound(round);
  });
}

export async function getRoundState(actorId: string, roundId: string) {
  return withActor(actorId, async transaction => {
    const [row] = await transaction.select().from(rounds).where(eq(rounds.id, roundId));
    if (!row) throw new ClubDataError('This round is unavailable.', 404);
    const round = toRound(row);
    const members: Member[] = await transaction.select(memberColumns).from(users)
      .innerJoin(memberships, eq(memberships.userId, users.id))
      .where(eq(memberships.clubId, round.clubId)).orderBy(asc(memberships.joinedAt), asc(users.id));
    const collection = await transaction.select().from(nominations).where(eq(nominations.roundId, roundId))
      .orderBy(asc(nominations.createdAt), asc(nominations.id));
    const participantRows = await transaction.select({ userId: participants.userId }).from(participants).where(eq(participants.roundId, roundId));
    const [assignment] = await transaction.select({
      id: assignments.id, recipientId: assignments.recipientId, contributorId: assignments.contributorId,
      gameId: assignments.nominationId, progress: assignments.progress,
    }).from(assignments).where(and(eq(assignments.roundId, roundId), eq(assignments.recipientId, actorId),
      sql`game_shelf_private.round_revealed(${assignments.roundId})`));
    const notes = await transaction.select({ id: playthroughNotes.id, body: playthroughNotes.body, spoiler: playthroughNotes.spoiler })
      .from(playthroughNotes).innerJoin(assignments, eq(assignments.id, playthroughNotes.assignmentId))
      .where(and(eq(assignments.roundId, roundId), eq(playthroughNotes.authorId, actorId)))
      .orderBy(asc(playthroughNotes.createdAt), asc(playthroughNotes.id));
    return { round, members, collection: collection.map(toGame), games: collection.filter(row => row.mediaType === 'game').map(toGame),
      participantIds: participantRows.map(row => row.userId), assignment: assignment || null, notes };
  }, 'repeatable read');
}

export async function setParticipation(actorId: string, roundId: string, joined: boolean): Promise<void> {
  await withActor(actorId, async transaction => {
    const [round] = await transaction.select({ clubId: rounds.clubId }).from(rounds).where(eq(rounds.id, roundId));
    if (!round) throw new ClubDataError('This round is unavailable.', 404);
    if (joined) {
      await transaction.insert(participants).values({ roundId, clubId: round.clubId, userId: actorId }).onConflictDoNothing();
    } else {
      const result = await transaction.delete(participants).where(and(eq(participants.roundId, roundId), eq(participants.userId, actorId)));
      if (!result.rowCount) throw new ClubDataError('Participation could not be changed. The round may be closed.', 409);
    }
  });
}

export async function addNomination(actorId: string, roundId: string, game: Omit<Game, 'id' | 'contributorId'>): Promise<Game> {
  return withActor(actorId, async transaction => {
    const [round] = await transaction.select({ clubId: rounds.clubId }).from(rounds).where(eq(rounds.id, roundId));
    if (!round) throw new ClubDataError('This round is unavailable.', 404);
    // An uploaded cover must be an image this club recorded; linking it keeps the
    // nomination and its artwork in the same club (see migration 005).
    const uploadedKey = /^\/api\/artwork\/([0-9a-f]{64})\/display\.webp$/.exec(game.cover)?.[1];
    let artworkAssetId: string | null = null;
    if (uploadedKey) {
      const [asset] = await transaction.select({ id: artworkAssets.id }).from(artworkAssets)
        .where(and(eq(artworkAssets.clubId, round.clubId), eq(artworkAssets.storageKey, uploadedKey)));
      if (!asset) throw new ClubDataError('That cover art is unavailable. Upload the image again.', 404);
      artworkAssetId = asset.id;
    }
    const [nomination] = await transaction.insert(nominations).values({
      roundId, clubId: round.clubId, contributorId: actorId, title: game.title.trim(), normalizedTitle: normalizeTitle(game.title),
      cover: game.cover, artworkAssetId, platforms: game.platforms, hours: game.hours, note: game.note.trim(), color: game.color,
      igdbId: game.igdbId || null, mediaType: mediaTypeOf(game), creator: game.creator?.trim() || '',
    }).returning();
    return toGame(nomination);
  });
}

export async function removeNomination(actorId: string, nominationId: string): Promise<void> {
  await withActor(actorId, async transaction => {
    const result = await transaction.delete(nominations).where(and(eq(nominations.id, nominationId), eq(nominations.contributorId, actorId)));
    if (!result.rowCount) throw new ClubDataError('The nomination is unavailable or the round is closed.', 409);
  });
}

/** Club setting: how many earlier drawn rounds the draw avoids repeating pairings from (0 disables). */
export async function setPairingHistoryRounds(actorId: string, clubId: string, historyRounds: number): Promise<void> {
  if (!Number.isInteger(historyRounds) || historyRounds < 0 || historyRounds > 24) {
    throw new ClubDataError('Choose between 0 and 24 recent rounds.');
  }
  await withActor(actorId, async transaction => {
    const result = await transaction.update(clubs).set({ pairingHistoryRounds: historyRounds })
      .where(and(eq(clubs.id, clubId), sql`game_shelf_private.is_organizer(${clubs.id})`));
    if (!result.rowCount) throw new ClubDataError('Only this club’s organizer can change draw settings.', 403);
  });
}

/**
 * Draws and saves a complete round. Among valid draws it repeats as few recipient→contributor
 * pairings from the club's recent rounds as possible; repeatedPairings lists any that were unavoidable.
 */
export async function drawRound(actorId: string, roundId: string): Promise<DrawResult> {
  return withActor(actorId, async transaction => {
    const [round] = await transaction.select({ status: rounds.status, clubId: rounds.clubId }).from(rounds)
      .where(and(eq(rounds.id, roundId), sql`game_shelf_private.is_organizer(${rounds.clubId})`)).for('update');
    if (!round) throw new ClubDataError('Only this club’s organizer can run the draw.', 403);
    if (round.status !== 'open') throw new ClubDataError('This round already has a saved draw.', 409);
    const members: Member[] = await transaction.select(memberColumns).from(users)
      .innerJoin(participants, eq(participants.userId, users.id)).where(eq(participants.roundId, roundId));
    const nominationRows = await transaction.select().from(nominations).where(and(eq(nominations.roundId, roundId), eq(nominations.mediaType, 'game')));
    const [club] = await transaction.select({ historyRounds: clubs.pairingHistoryRounds }).from(clubs).where(eq(clubs.id, round.clubId));
    // The view applies the club's window; organizers can read the club's full assignment history.
    const history = await transaction.select({
      recipientId: recentPairings.recipientId, contributorId: recentPairings.contributorId, roundsAgo: recentPairings.roundsAgo,
    }).from(recentPairings).where(eq(recentPairings.roundId, roundId));
    const result = drawAssignments(members, nominationRows.map(toGame), { recentPairings: history, historyRounds: club.historyRounds });
    for (const assignment of result.assignments) {
      const nomination = nominationRows.find(row => row.id === assignment.gameId);
      if (!nomination) throw new ClubDataError('The drawn nomination is unavailable.', 409);
      await transaction.insert(assignments).values({
        roundId, clubId: nomination.clubId, recipientId: assignment.recipientId, contributorId: nomination.contributorId,
        nominationId: nomination.id, normalizedTitle: nomination.normalizedTitle,
      });
    }
    await transaction.update(rounds).set({ status: 'drawn' }).where(eq(rounds.id, roundId));
    return result;
  });
}

export async function updateProgress(actorId: string, assignmentId: string, progress: string): Promise<void> {
  await withActor(actorId, async transaction => {
    const result = await transaction.update(assignments).set({ progress }).where(and(eq(assignments.id, assignmentId), eq(assignments.recipientId, actorId)));
    if (!result.rowCount) throw new ClubDataError('Your assignment is unavailable until the reveal.', 403);
  });
}

export async function addPlaythroughNote(actorId: string, assignmentId: string, body: string, spoiler = false): Promise<string> {
  return withActor(actorId, async transaction => {
    const [assignment] = await transaction.select({ clubId: assignments.clubId }).from(assignments)
      .where(and(eq(assignments.id, assignmentId), eq(assignments.recipientId, actorId),
        sql`game_shelf_private.round_revealed(${assignments.roundId})`));
    if (!assignment) throw new ClubDataError('Your assignment is unavailable until the reveal.', 403);
    const [note] = await transaction.insert(playthroughNotes).values({ assignmentId, clubId: assignment.clubId, authorId: actorId, body: body.trim(), spoiler }).returning({ id: playthroughNotes.id });
    return note.id;
  });
}

import 'server-only';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { artworkAssets, assignments, clubs, consumedItems, drawParticipants, drawPicks, draws, memberships, playthroughNotes,
  roomLayouts, rounds, shelfItems, users } from '@/db/schema';
import { drawAssignments, normalizeTitle, type DrawResult, type Game, type Member } from '@/lib/club';
import { DEFAULT_PER_MEMBER, type ShelfItemInput } from '@/lib/club-api';
import { selectCommunalShelf, type CommunalShelfInput } from '@/lib/communal-shelf';
import { MEDIA_TYPES, mediaTypeOf, type MediaType } from '@/lib/media';
import { parseReview, type ReviewInput } from '@/lib/reviews';
import { withActor, type ActorTransaction } from './database';

export class ClubDataError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const NOUN: Record<MediaType, string> = { game: 'game', film: 'film', music: 'album' };

type ItemRow = typeof shelfItems.$inferSelect | typeof drawPicks.$inferSelect;
/** A shelf item or communal-shelf pick, shaped like the UI's media item. contributorId is its owner. */
export const toGame = (row: ItemRow): Game => ({
  id: row.id, title: row.title, contributorId: 'ownerId' in row ? row.ownerId : row.contributorId, cover: row.cover,
  mediaType: row.mediaType, ...(row.mediaType !== 'game' ? { creator: row.creator } : {}),
  platforms: row.platforms, hours: row.hours, note: row.note, color: row.color,
  ...(row.igdbId ? { igdbId: row.igdbId } : {}),
});
const memberColumns = { id: users.id, name: users.displayName, initials: users.initials, platforms: users.platforms };

/** The actor's club: one club per member in this release, the oldest membership. */
async function actorClub(transaction: ActorTransaction, actorId: string): Promise<{ clubId: string; role: 'organizer' | 'member' }> {
  const [membership] = await transaction.select({ clubId: memberships.clubId, role: memberships.role }).from(memberships)
    .where(and(eq(memberships.userId, actorId), isNull(memberships.leftAt))).orderBy(asc(memberships.joinedAt), asc(memberships.clubId)).limit(1);
  if (!membership) throw new ClubDataError('You are not a member of this club.', 403);
  return membership;
}

/** The latest round's draw for a media type, or that round's when `roundId` is given. */
async function currentDraw(transaction: ActorTransaction, clubId: string, mediaType: MediaType, roundId?: string) {
  const [row] = await transaction.select({ draw: draws, deadline: rounds.submissionDeadline }).from(draws)
    .innerJoin(rounds, eq(rounds.id, draws.roundId))
    .where(and(eq(draws.clubId, clubId), eq(draws.mediaType, mediaType), roundId ? eq(draws.roundId, roundId) : undefined))
    .orderBy(desc(rounds.month)).limit(1);
  if (!row) throw new ClubDataError('The organizer hasn’t opened a round yet.', 409);
  return row;
}

/** Clubs the actor belongs to (row-level security does the filtering). */
export async function listClubs(actorId: string): Promise<{ id: string; name: string }[]> {
  return withActor(actorId, transaction => transaction.select({ id: clubs.id, name: clubs.name }).from(clubs).orderBy(asc(clubs.createdAt)));
}

export type NewRound ={ month: string; title: string; submissionDeadline: string; revealAt: string; perMember?: Partial<Record<MediaType, number>> };

/** Organizer only (RLS): inserts a round and its three draws in the caller's transaction. */
export async function insertRound(transaction: ActorTransaction, clubId: string, input: NewRound): Promise<{ id: string }> {
  const [round] = await transaction.insert(rounds).values({
    clubId, month: input.month, title: input.title,
    submissionDeadline: new Date(input.submissionDeadline), revealAt: new Date(input.revealAt),
  }).returning({ id: rounds.id });
  await transaction.insert(draws).values(MEDIA_TYPES.map(mediaType => ({
    roundId: round.id, clubId, mediaType, perMember: input.perMember?.[mediaType] ?? DEFAULT_PER_MEMBER,
  })));
  return round;
}

/** Organizer only (RLS): a round and its three draws. */
export async function createRound(actorId: string, clubId: string, input: NewRound): Promise<{ id: string }> {
  return withActor(actorId, transaction => insertRound(transaction, clubId, input));
}

/**
 * Re-selects an open draw's communal shelf. First it chooses who would get whose media (the
 * pairing with the fewest repeats of the club's recent pairings, from draw_pairing_history, 010),
 * then a random, fair share of every participant's own shelf in which each contributor offers
 * something their recipient can receive. The pairing only shapes the picks: it is never stored or
 * returned, and drawType chooses it again from the picks, so it stays secret until the reveal.
 * Runs in the same transaction as whatever changed its inputs. replace_draw_picks checks the
 * shares; the draw lock serializes concurrent changes.
 */
async function reselect(transaction: ActorTransaction, drawId: string): Promise<void> {
  await transaction.execute(sql`SELECT game_shelf_private.lock_draw(${drawId})`);
  const [draw] = await transaction.select({ clubId: draws.clubId, mediaType: draws.mediaType, perMember: draws.perMember,
    open: sql<boolean>`game_shelf_private.draw_open(${draws.id})` }).from(draws).where(eq(draws.id, drawId));
  if (!draw?.open) return;
  const participants: Member[] = await transaction.select(memberColumns).from(users)
    .innerJoin(drawParticipants, eq(drawParticipants.userId, users.id)).where(eq(drawParticipants.drawId, drawId));
  const ids = participants.map(member => member.id);
  const items = ids.length ? (await transaction.select().from(shelfItems).where(and(eq(shelfItems.clubId, draw.clubId),
    eq(shelfItems.mediaType, draw.mediaType), inArray(shelfItems.ownerId, ids)))).map(toGame) : [];
  const consumed = ids.length ? await transaction.select({ memberId: consumedItems.memberId, title: consumedItems.normalizedTitle })
    .from(consumedItems).where(and(eq(consumedItems.clubId, draw.clubId), eq(consumedItems.mediaType, draw.mediaType), inArray(consumedItems.memberId, ids))) : [];
  const consumedTitles: Record<string, string[]> = {};
  for (const row of consumed) (consumedTitles[row.memberId] ??= []).push(row.title);
  const [club] = await transaction.select({ historyRounds: clubs.pairingHistoryRounds }).from(clubs).where(eq(clubs.id, draw.clubId));
  const history = ids.length > 1 ? (await transaction.execute<{ recipient_id: string; contributor_id: string; rounds_ago: number }>(
    sql`SELECT recipient_id, contributor_id, rounds_ago FROM game_shelf_private.draw_pairing_history(${drawId})`)).rows : [];
  const recentPairings = history.map(row => ({ recipientId: row.recipient_id, contributorId: row.contributor_id, roundsAgo: Number(row.rounds_ago) }));
  const picks = communalShelfIds({ participants, items, perMember: draw.perMember, mediaType: draw.mediaType, consumedTitles,
    recentPairings, historyRounds: club?.historyRounds });
  await transaction.execute(sql`SELECT game_shelf_private.replace_draw_picks(${drawId}, ${uuidArray(picks)}::uuid[])`);
}

/** The item IDs of a freshly selected communal shelf, pairing first (see reselect). The admin desk's re-selection uses it too. */
export function communalShelfIds(input: CommunalShelfInput): string[] {
  return selectCommunalShelf(input).picks.map(pick => pick.id);
}
/** A PostgreSQL array literal of UUIDs (already validated IDs from the database). */
export const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`;
const textArray = (values: readonly string[]) => sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;

/** Re-selects the open draws of `mediaType` that `ownerId` takes part in, after their shelf changed. */
async function reselectForOwner(transaction: ActorTransaction, clubId: string, ownerId: string, mediaType: MediaType): Promise<void> {
  const open = await transaction.select({ id: draws.id }).from(draws)
    .innerJoin(drawParticipants, and(eq(drawParticipants.drawId, draws.id), eq(drawParticipants.userId, ownerId)))
    .where(and(eq(draws.clubId, clubId), eq(draws.mediaType, mediaType), eq(draws.status, 'open')));
  for (const { id } of open) await reselect(transaction, id);
}

/** Puts an item on the actor's own shelf. An uploaded cover must be artwork this club recorded (005). */
export async function addShelfItem(actorId: string, item: ShelfItemInput): Promise<Game> {
  return withActor(actorId, async transaction => {
    const { clubId } = await actorClub(transaction, actorId);
    const uploadedKey = /^\/api\/artwork\/([0-9a-f]{64})\/display\.webp$/.exec(item.cover)?.[1];
    let artworkAssetId: string | null = null;
    if (uploadedKey) {
      const [asset] = await transaction.select({ id: artworkAssets.id }).from(artworkAssets)
        .where(and(eq(artworkAssets.clubId, clubId), eq(artworkAssets.storageKey, uploadedKey)));
      if (!asset) throw new ClubDataError('That cover art is unavailable. Upload the image again.', 404);
      artworkAssetId = asset.id;
    }
    const mediaType = mediaTypeOf(item);
    const [row] = await transaction.insert(shelfItems).values({
      clubId, ownerId: actorId, mediaType, title: item.title.trim(), normalizedTitle: normalizeTitle(item.title),
      creator: item.creator?.trim() || '', cover: item.cover, artworkAssetId, platforms: item.platforms, hours: item.hours,
      note: item.note.trim(), color: item.color, igdbId: item.igdbId || null,
    }).returning();
    await reselectForOwner(transaction, clubId, actorId, mediaType);
    return toGame(row);
  });
}

/** Takes an item off the actor's own shelf. Communal shelves keep their copies of earlier draws. */
export async function removeShelfItem(actorId: string, itemId: string): Promise<void> {
  await withActor(actorId, async transaction => {
    const [removed] = await transaction.delete(shelfItems).where(and(eq(shelfItems.id, itemId), eq(shelfItems.ownerId, actorId)))
      .returning({ clubId: shelfItems.clubId, mediaType: shelfItems.mediaType });
    if (!removed) throw new ClubDataError('That item is no longer on your shelf.', 409);
    await reselectForOwner(transaction, removed.clubId, actorId, removed.mediaType);
  });
}

/** Joins or leaves the current round's draw for a media type, then re-selects its communal shelf. */
export async function setDrawParticipation(actorId: string, mediaType: MediaType, joined: boolean): Promise<void> {
  await withActor(actorId, async transaction => {
    const { clubId } = await actorClub(transaction, actorId);
    const { draw } = await currentDraw(transaction, clubId, mediaType);
    if (joined) {
      const [own] = await transaction.select({ id: shelfItems.id }).from(shelfItems)
        .where(and(eq(shelfItems.clubId, clubId), eq(shelfItems.ownerId, actorId), eq(shelfItems.mediaType, mediaType))).limit(1);
      if (!own) throw new ClubDataError(`Put a ${NOUN[mediaType]} on your shelf before joining this draw.`, 409);
      await transaction.insert(drawParticipants).values({ drawId: draw.id, clubId, userId: actorId }).onConflictDoNothing();
    } else {
      const result = await transaction.delete(drawParticipants).where(and(eq(drawParticipants.drawId, draw.id), eq(drawParticipants.userId, actorId)));
      if (!result.rowCount) throw new ClubDataError('Participation could not be changed. The draw may be closed.', 409);
    }
    await reselect(transaction, draw.id);
  });
}

/** Organizer only: how many items each participant gives to a draw's communal shelf. */
export async function setDrawSize(actorId: string, mediaType: MediaType, perMember: number): Promise<void> {
  await withActor(actorId, async transaction => {
    const { clubId } = await actorClub(transaction, actorId);
    const { draw } = await currentDraw(transaction, clubId, mediaType);
    const result = await transaction.update(draws).set({ perMember })
      .where(and(eq(draws.id, draw.id), sql`game_shelf_private.is_organizer(${draws.clubId})`));
    if (!result.rowCount) throw new ClubDataError('Only this club’s organizer can change the draw.', 403);
    await reselect(transaction, draw.id);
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

/** Organizer only: the pairing window of the actor's own club. Re-selects the club's open draws, whose shelves depend on it. */
export async function setClubPairingWindow(actorId: string, historyRounds: number): Promise<void> {
  if (!Number.isInteger(historyRounds) || historyRounds < 0 || historyRounds > 24) {
    throw new ClubDataError('Choose between 0 and 24 recent rounds.');
  }
  await withActor(actorId, async transaction => {
    const { clubId } = await actorClub(transaction, actorId);
    const result = await transaction.update(clubs).set({ pairingHistoryRounds: historyRounds })
      .where(and(eq(clubs.id, clubId), sql`game_shelf_private.is_organizer(${clubs.id})`));
    if (!result.rowCount) throw new ClubDataError('Only this club’s organizer can change draw settings.', 403);
    const open = await transaction.select({ id: draws.id }).from(draws).where(and(eq(draws.clubId, clubId), eq(draws.status, 'open')));
    for (const { id } of open) await reselect(transaction, id);
  });
}

/**
 * The actor's own platforms. set_own_platforms (012) checks and saves them, refusing while the
 * actor is in a game draw that has closed but not been run. Then every open game draw they are in
 * is re-selected in the same transaction, so its communal shelf still supports the pairing-first draw.
 */
export async function setOwnPlatforms(actorId: string, platforms: string[]): Promise<void> {
  await withActor(actorId, async transaction => {
    const { clubId } = await actorClub(transaction, actorId);
    await transaction.execute(sql`SELECT game_shelf_private.set_own_platforms(${textArray(platforms)})`);
    await reselectForOwner(transaction, clubId, actorId, 'game');
  });
}

/**
 * Organizer only: draws and saves a complete assignment from a draw's communal shelf. It chooses
 * the recipient→contributor pairing first, repeating as few recent pairings of this media type as
 * possible (the shelf was built so a pairing as good as that exists), then gives each recipient a
 * random item from their contributor's picks, never a title they've already had.
 */
export async function drawType(actorId: string, mediaType: MediaType, roundId?: string): Promise<DrawResult> {
  return withActor(actorId, async transaction => {
    const { clubId } = await actorClub(transaction, actorId);
    const { draw: current } = await currentDraw(transaction, clubId, mediaType, roundId);
    const [draw] = await transaction.select().from(draws)
      .where(and(eq(draws.id, current.id), sql`game_shelf_private.is_organizer(${draws.clubId})`)).for('update');
    if (!draw) throw new ClubDataError('Only this club’s organizer can run the draw.', 403);
    if (draw.status !== 'open') throw new ClubDataError('This draw has already been saved.', 409);
    const participants: Member[] = await transaction.select(memberColumns).from(users)
      .innerJoin(drawParticipants, eq(drawParticipants.userId, users.id)).where(eq(drawParticipants.drawId, draw.id));
    const picks = await transaction.select().from(drawPicks).where(eq(drawPicks.drawId, draw.id));
    const [club] = await transaction.select({ historyRounds: clubs.pairingHistoryRounds }).from(clubs).where(eq(clubs.id, clubId));
    // The club's pairing history between this draw's participants. Organizers can't read unrevealed
    // assignments (013), so it comes from draw_pairing_history, which serves them until the draw is run.
    const history = (await transaction.execute<{ recipient_id: string; contributor_id: string; rounds_ago: number }>(
      sql`SELECT recipient_id, contributor_id, rounds_ago FROM game_shelf_private.draw_pairing_history(${draw.id})`)).rows
      .map(row => ({ recipientId: row.recipient_id, contributorId: row.contributor_id, roundsAgo: Number(row.rounds_ago) }));
    const consumed = await transaction.select({ memberId: consumedItems.memberId, title: consumedItems.normalizedTitle })
      .from(consumedItems).where(and(eq(consumedItems.clubId, clubId), eq(consumedItems.mediaType, mediaType)));
    const consumedTitles: Record<string, string[]> = {};
    for (const row of consumed) (consumedTitles[row.memberId] ??= []).push(row.title);
    const result = drawAssignments(participants, picks.map(toGame), { mediaType, recentPairings: history, historyRounds: club.historyRounds, consumedTitles });
    for (const assignment of result.assignments) {
      const pick = picks.find(row => row.id === assignment.gameId);
      if (!pick) throw new ClubDataError('The drawn item is unavailable.', 409);
      await transaction.insert(assignments).values({
        roundId: draw.roundId, clubId, drawId: draw.id, recipientId: assignment.recipientId, contributorId: pick.contributorId,
        pickId: pick.id, normalizedTitle: pick.normalizedTitle,
      });
    }
    await transaction.update(draws).set({ status: 'drawn' }).where(eq(draws.id, draw.id));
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
    const [assignment] = await transaction.select({ clubId: assignments.clubId, pickId: assignments.pickId }).from(assignments)
      .where(and(eq(assignments.id, assignmentId), eq(assignments.recipientId, actorId),
        sql`game_shelf_private.draw_revealed(${assignments.drawId})`));
    if (!assignment) throw new ClubDataError('Your assignment is unavailable until the reveal.', 403);
    const [note] = await transaction.insert(playthroughNotes).values({ assignmentId, clubId: assignment.clubId, authorId: actorId,
      pickId: assignment.pickId, body: body.trim(), spoiler }).returning({ id: playthroughNotes.id });
    return note.id;
  });
}

/**
 * Swaps the actor's revealed assignment, which they've already played, watched or heard, for
 * another item from the same contributor. The database chooses and checks it (migration 008).
 */
export async function rejectAssignment(actorId: string, assignmentId: string): Promise<string> {
  return withActor(actorId, async transaction => {
    const { rows } = await transaction.execute<{ pick: string }>(sql`SELECT game_shelf_private.reject_assignment(${assignmentId}) AS pick`);
    return rows[0].pick;
  });
}

/**
 * Saves the actor's review of their own revealed assignment, marked Finished or Stopped, and
 * records its title as consumed so they are never drawn it again. Calling it again edits the
 * review. save_review (migration 009) checks ownership, the reveal and the progress, and writes
 * both rows in this transaction.
 */
export async function saveReview(actorId: string, assignmentId: string, input: ReviewInput): Promise<void> {
  await withActor(actorId, async transaction => {
    const [assignment] = await transaction.select({ mediaType: draws.mediaType }).from(assignments)
      .innerJoin(draws, eq(draws.id, assignments.drawId))
      .where(and(eq(assignments.id, assignmentId), eq(assignments.recipientId, actorId)));
    if (!assignment) throw new ClubDataError('Your assignment is unavailable until the reveal.', 403);
    const review = parseReview(input, assignment.mediaType);
    if (typeof review === 'string') throw new ClubDataError(review);
    await transaction.execute(sql`SELECT game_shelf_private.save_review(${assignmentId}, ${review.rating}, ${review.body},
      ${review.amount}, ${review.hoursPlayed}::integer, ${review.recommend}, ${review.spoiler})`);
  });
}

/** Saves the actor's own room design. Validate it with parseRoomDesign first. */
export async function saveRoomDesign(actorId: string, design: unknown): Promise<void> {
  await withActor(actorId, async transaction => {
    const { clubId } = await actorClub(transaction, actorId);
    await transaction.insert(roomLayouts).values({ clubId, ownerId: actorId, design })
      .onConflictDoUpdate({ target: [roomLayouts.clubId, roomLayouts.ownerId], set: { design, updatedAt: sql`now()` } });
  });
}

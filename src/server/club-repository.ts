import 'server-only';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { artworkAssets, assignments, clubs, drawParticipants, drawPicks, draws, memberships, playthroughNotes,
  recentPairings, reviews, rooms, shelfItems, users } from '@/db/schema';
import { drawAssignments, normalizeTitle, type DrawResult, type Game, type Member } from '@/lib/club';
import { COMPLETED_PROGRESS, DRAW_SHARE_MINIMUM, REVIEWABLE_PROGRESS, drawShare, type Progress, type ReviewInput, type ShelfItemInput } from '@/lib/club-api';
import { selectCommunalShelf } from '@/lib/communal-shelf';
import type { CountdownNotice, DrawNotice } from '@/lib/draw-notifications';
import { MEDIA_UNITS, mediaTypeOf, shelfTooShortMessage, type MediaType } from '@/lib/media';
import { withActor, type ActorTransaction } from './database';

export class ClubDataError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}


type ItemRow = typeof shelfItems.$inferSelect | typeof drawPicks.$inferSelect;
/** A shelf item or communal-shelf pick, shaped like the UI's media item. contributorId is its owner. */
export const toGame = (row: ItemRow): Game => ({
  id: row.id, title: row.title, contributorId: 'ownerId' in row ? row.ownerId : row.contributorId, cover: row.cover,
  mediaType: row.mediaType, ...(row.mediaType !== 'game' ? { creator: row.creator } : {}),
  platforms: row.platforms, hours: row.hours, note: row.note, color: row.color,
  ...(row.igdbId ? { igdbId: row.igdbId } : {}),
  ...(row.tmdbId ? { tmdbId: row.tmdbId } : {}),
  ...(row.musicbrainzId ? { musicbrainzId: row.musicbrainzId } : {}),
});
const memberColumns = { id: users.id, name: users.displayName, initials: users.initials, platforms: users.platforms };

/** The actor's club: one club per member in this release, the oldest membership. */
async function actorClub(transaction: ActorTransaction, actorId: string): Promise<{ clubId: string; role: 'organizer' | 'member' }> {
  const [membership] = await transaction.select({ clubId: memberships.clubId, role: memberships.role }).from(memberships)
    .where(eq(memberships.userId, actorId)).orderBy(asc(memberships.joinedAt), asc(memberships.clubId)).limit(1);
  if (!membership) throw new ClubDataError('You are not a member of this club.', 403);
  return membership;
}

const NOUNS: Record<MediaType, string> = { game: 'games', film: 'films', music: 'music' };

/** The club's open draw for a media type (there is at most one), or that draw when `drawId` is given. */
async function currentDraw(transaction: ActorTransaction, clubId: string, mediaType: MediaType, drawId?: string) {
  const [draw] = await transaction.select().from(draws)
    .where(and(eq(draws.clubId, clubId), eq(draws.mediaType, mediaType), drawId ? eq(draws.id, drawId) : eq(draws.status, 'open')))
    .orderBy(desc(draws.createdAt)).limit(1);
  if (!draw) throw new ClubDataError(`There’s no open ${NOUNS[mediaType]} draw right now.`, 409);
  return { draw };
}

/** Clubs the actor belongs to (row-level security does the filtering). */
export async function listClubs(actorId: string): Promise<{ id: string; name: string }[]> {
  return withActor(actorId, transaction => transaction.select({ id: clubs.id, name: clubs.name }).from(clubs).orderBy(asc(clubs.createdAt)));
}

/**
 * Organizer only (RLS): opens a draw for a media type that members can join until it's started.
 * A club has one open draw per media type. Everyone who finished or stopped their item in the last draw of this type and
 * asked to be put in the next one, and whose shelf still counts, is carried over (030). Each
 * person's share follows from the participants (014).
 */
export async function createDraw(actorId: string, mediaType: MediaType): Promise<{ id: string }> {
  return withActor(actorId, async transaction => {
    const { clubId, role } = await actorClub(transaction, actorId);
    if (role !== 'organizer') throw new ClubDataError('Only this club’s organizer can create a draw.', 403);
    const [open] = await transaction.select({ id: draws.id }).from(draws)
      .where(and(eq(draws.clubId, clubId), eq(draws.mediaType, mediaType), eq(draws.status, 'open'))).limit(1);
    if (open) throw new ClubDataError(`A ${NOUNS[mediaType]} draw is already open. Start or cancel it first.`, 409);
    const [draw] = await transaction.insert(draws).values({ clubId, mediaType, perMember: DRAW_SHARE_MINIMUM })
      .returning({ id: draws.id });
    await transaction.execute(sql`SELECT game_shelf_private.carry_over_participants(${draw.id})`);
    await reselect(transaction, draw.id);
    return draw;
  });
}

/** Organizer only: cancels the open draw of a media type without starting it. Nobody is assigned anything. */
export async function cancelDraw(actorId: string, mediaType: MediaType): Promise<void> {
  await withActor(actorId, async transaction => {
    const { clubId } = await actorClub(transaction, actorId);
    const { draw } = await currentDraw(transaction, clubId, mediaType);
    const result = await transaction.update(draws).set({ status: 'skipped' })
      .where(and(eq(draws.id, draw.id), eq(draws.status, 'open'), sql`game_shelf_private.is_organizer(${draws.clubId})`));
    if (!result.rowCount) throw new ClubDataError('Only this club’s organizer can cancel the draw.', 403);
  });
}

/**
 * Titles each participant of an open draw has already had, so they're never drawn them again:
 * ones they rejected as already had, and everything they were drawn in earlier draws of its
 * type (032). Read through had_titles, since wrapped draws are hidden from the club.
 */
async function hadTitles(transaction: ActorTransaction, drawId: string): Promise<Record<string, string[]>> {
  const { rows } = await transaction.execute<{ member_id: string; normalized_title: string }>(
    sql`SELECT member_id, normalized_title FROM game_shelf_private.had_titles(${drawId})`);
  const titles: Record<string, string[]> = {};
  for (const row of rows) (titles[row.member_id] ??= []).push(row.normalized_title);
  return titles;
}

/**
 * Titles drawn in the latest started draw of an open draw's type, which sit this draw out for
 * everyone (033). Read through cooling_titles, since wrapped draws are hidden from the club.
 */
async function coolingTitles(transaction: ActorTransaction, drawId: string): Promise<Set<string>> {
  const { rows } = await transaction.execute<{ title: string }>(
    sql`SELECT title FROM game_shelf_private.cooling_titles(${drawId}) AS t(title)`);
  return new Set(rows.map(row => row.title));
}

/**
 * Re-selects an open draw's communal shelf: a random, fair share of every participant's own
 * shelf, leaving out anything drawn last time. Runs in the same transaction as whatever changed its inputs. replace_draw_picks
 * checks the shares; the draw lock serializes concurrent changes.
 */
async function reselect(transaction: ActorTransaction, drawId: string): Promise<void> {
  await transaction.execute(sql`SELECT game_shelf_private.lock_draw(${drawId})`);
  const [draw] = await transaction.select({ clubId: draws.clubId, mediaType: draws.mediaType,
    open: sql<boolean>`game_shelf_private.draw_open(${draws.id})` }).from(draws).where(eq(draws.id, drawId));
  if (!draw?.open) return;
  const participants: Member[] = await transaction.select(memberColumns).from(users)
    .innerJoin(drawParticipants, eq(drawParticipants.userId, users.id)).where(eq(drawParticipants.drawId, drawId));
  const ids = participants.map(member => member.id);
  const cooling = await coolingTitles(transaction, drawId);
  const items = ids.length ? (await transaction.select().from(shelfItems).where(and(
    eq(shelfItems.mediaType, draw.mediaType), inArray(shelfItems.ownerId, ids))))
    .filter(item => !cooling.has(item.normalizedTitle)).map(toGame) : [];
  const consumedTitles = await hadTitles(transaction, drawId);
  const { picks } = selectCommunalShelf({ participants, items, perMember: drawShare(participants.length), mediaType: draw.mediaType, consumedTitles });
  await transaction.execute(sql`SELECT game_shelf_private.replace_draw_picks(${drawId}, ${`{${picks.map(pick => pick.id).join(',')}}`}::uuid[])`);
}

/** Re-selects the open draws of `mediaType` that `ownerId` takes part in, in any club, after their shelf changed. */
async function reselectForOwner(transaction: ActorTransaction, ownerId: string, mediaType: MediaType): Promise<void> {
  const open = await transaction.select({ id: draws.id }).from(draws)
    .innerJoin(drawParticipants, and(eq(drawParticipants.drawId, draws.id), eq(drawParticipants.userId, ownerId)))
    .where(and(eq(draws.mediaType, mediaType), eq(draws.status, 'open')));
  for (const { id } of open) await reselect(transaction, id);
}

/**
 * Puts an item on the actor's own shelf. Shelves belong to the person, so this works before
 * they've joined a club. An uploaded cover must be artwork they recorded themselves (016).
 */
export async function addShelfItem(actorId: string, item: ShelfItemInput): Promise<Game> {
  return withActor(actorId, async transaction => {
    const uploadedKey = /^\/api\/artwork\/([0-9a-f]{64})\/display\.webp$/.exec(item.cover)?.[1];
    let artworkAssetId: string | null = null;
    if (uploadedKey) {
      const [asset] = await transaction.select({ id: artworkAssets.id }).from(artworkAssets)
        .where(and(eq(artworkAssets.uploadedBy, actorId), eq(artworkAssets.storageKey, uploadedKey)));
      if (!asset) throw new ClubDataError('That cover art is unavailable. Upload the image again.', 404);
      artworkAssetId = asset.id;
    }
    const mediaType = mediaTypeOf(item);
    const [row] = await transaction.insert(shelfItems).values({
      ownerId: actorId, mediaType, title: item.title.trim(), normalizedTitle: normalizeTitle(item.title),
      creator: item.creator?.trim() || '', cover: item.cover, artworkAssetId, platforms: item.platforms, hours: item.hours,
      note: item.note.trim(), color: item.color, igdbId: item.igdbId || null,
      tmdbId: item.tmdbId || null, musicbrainzId: item.musicbrainzId || null,
    }).returning();
    await reselectForOwner(transaction, actorId, mediaType);
    return toGame(row);
  });
}

/** Takes an item off the actor's own shelf. Communal shelves keep their copies of earlier draws. */
export async function removeShelfItem(actorId: string, itemId: string): Promise<void> {
  await withActor(actorId, async transaction => {
    const [removed] = await transaction.delete(shelfItems).where(and(eq(shelfItems.id, itemId), eq(shelfItems.ownerId, actorId)))
      .returning({ mediaType: shelfItems.mediaType });
    if (!removed) throw new ClubDataError('That item is no longer on your shelf.', 409);
    await reselectForOwner(transaction, actorId, removed.mediaType);
  });
}

/** Members who haven't completed (finished or stopped) what they were drawn in the draw before `drawId` can't be in it (030). The database checks it too. */
async function assertFinishedLast(transaction: ActorTransaction, drawId: string, actorId: string, mediaType: MediaType): Promise<void> {
  const { rows: [{ unfinished }] } = await transaction.execute<{ unfinished: boolean }>(
    sql`SELECT game_shelf_private.unfinished_previous(${drawId}, ${actorId}) AS unfinished`);
  if (unfinished) throw new ClubDataError(`Mark the ${MEDIA_UNITS[mediaType].singular} you were drawn last time as finished or stopped to join this draw.`, 409);
}

/** Joining a draw needs a shelf that meets the club's minimum (009). The database checks it too. */
async function assertShelfFull(transaction: ActorTransaction, clubId: string, actorId: string, mediaType: MediaType): Promise<void> {
  const [{ size }] = await transaction.select({ size: sql<number>`count(*)::int` }).from(shelfItems)
    .where(and(eq(shelfItems.ownerId, actorId), eq(shelfItems.mediaType, mediaType)));
  const [{ minimum }] = await transaction.select({ minimum: clubs.minShelfItems }).from(clubs).where(eq(clubs.id, clubId));
  if (size < minimum) throw new ClubDataError(shelfTooShortMessage(mediaType, size, minimum), 409);
}

/** Joins or leaves the open draw for a media type, then re-selects its communal shelf. */
export async function setDrawParticipation(actorId: string, mediaType: MediaType, joined: boolean): Promise<void> {
  await withActor(actorId, async transaction => {
    const { clubId } = await actorClub(transaction, actorId);
    const { draw } = await currentDraw(transaction, clubId, mediaType);
    if (joined) {
      await assertShelfFull(transaction, clubId, actorId, mediaType);
      await assertFinishedLast(transaction, draw.id, actorId, mediaType);
      await transaction.insert(drawParticipants).values({ drawId: draw.id, clubId, userId: actorId }).onConflictDoNothing();
    } else {
      const result = await transaction.delete(drawParticipants).where(and(eq(drawParticipants.drawId, draw.id), eq(drawParticipants.userId, actorId)));
      if (!result.rowCount) throw new ClubDataError('Participation could not be changed. The draw may be closed.', 409);
    }
    await reselect(transaction, draw.id);
  });
}

/**
 * Joins the started draw of a media type part-way through. The database chooses the actor's item
 * and leaves everyone else's alone (034). Not possible while the next draw is open: join that.
 */
export async function joinStartedDraw(actorId: string, mediaType: MediaType): Promise<void> {
  await withActor(actorId, async transaction => {
    const { clubId } = await actorClub(transaction, actorId);
    const [draw] = await transaction.select({ id: draws.id }).from(draws)
      .where(and(eq(draws.clubId, clubId), eq(draws.mediaType, mediaType), eq(draws.status, 'drawn'))).limit(1);
    if (!draw) throw new ClubDataError(`There’s no started ${NOUNS[mediaType]} draw to join.`, 409);
    await assertShelfFull(transaction, clubId, actorId, mediaType);
    const { rows: [{ unfinished }] } = await transaction.execute<{ unfinished: boolean }>(
      sql`SELECT game_shelf_private.unfinished_previous(${draw.id}, ${actorId}) AS unfinished`);
    if (unfinished) throw new ClubDataError(`You didn’t finish or stop the ${MEDIA_UNITS[mediaType].singular} you got in the draw before this one, so you’re sitting this one out.`, 409);
    await transaction.execute(sql`SELECT game_shelf_private.join_started_draw(${draw.id})`);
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
 * Organizer only: starts a draw, saving a complete assignment from its communal shelf. Among valid
 * draws it repeats as few recent recipient→contributor pairings of this media type as possible,
 * and never gives anyone a title they've already had. The previous started draw of this type is
 * archived, which ends its swaps. Assignments are readable straight away.
 */
export async function drawType(actorId: string, mediaType: MediaType, drawId?: string): Promise<DrawResult & { notice: DrawNotice }> {
  return withActor(actorId, async transaction => {
    const { clubId } = await actorClub(transaction, actorId);
    const { draw: current } = await currentDraw(transaction, clubId, mediaType, drawId);
    const [draw] = await transaction.select().from(draws)
      .where(and(eq(draws.id, current.id), sql`game_shelf_private.is_organizer(${draws.clubId})`)).for('update');
    if (!draw) throw new ClubDataError('Only this club’s organizer can start the draw.', 403);
    if (draw.status !== 'open') throw new ClubDataError('This draw has already been saved.', 409);
    // Anyone who hasn't finished or stopped what they were drawn last time sits this one out (030).
    const { rows: [{ removed }] } = await transaction.execute<{ removed: number }>(
      sql`SELECT game_shelf_private.remove_unfinished_participants(${draw.id}) AS removed`);
    // A swap in the last draw can change what's cooling after this shelf was selected.
    const cooling = await coolingTitles(transaction, draw.id);
    const stale = (await transaction.select({ title: drawPicks.normalizedTitle }).from(drawPicks).where(eq(drawPicks.drawId, draw.id)))
      .some(pick => cooling.has(pick.title));
    if (removed || stale) await reselect(transaction, draw.id);
    const participants: Member[] = await transaction.select(memberColumns).from(users)
      .innerJoin(drawParticipants, eq(drawParticipants.userId, users.id)).where(eq(drawParticipants.drawId, draw.id));
    const picks = await transaction.select().from(drawPicks).where(eq(drawPicks.drawId, draw.id));
    const [club] = await transaction.select({ historyRounds: clubs.pairingHistoryRounds }).from(clubs).where(eq(clubs.id, clubId));
    const history = await transaction.select({
      recipientId: recentPairings.recipientId, contributorId: recentPairings.contributorId, roundsAgo: recentPairings.roundsAgo,
    }).from(recentPairings).where(eq(recentPairings.drawId, draw.id));
    const consumedTitles = await hadTitles(transaction, draw.id);
    const result = drawAssignments(participants, picks.map(toGame), { mediaType, recentPairings: history, historyRounds: club.historyRounds, consumedTitles });
    for (const assignment of result.assignments) {
      const pick = picks.find(row => row.id === assignment.gameId);
      if (!pick) throw new ClubDataError('The drawn item is unavailable.', 409);
      await transaction.insert(assignments).values({
        roundId: draw.roundId, clubId, drawId: draw.id, recipientId: assignment.recipientId, contributorId: pick.contributorId,
        pickId: pick.id, normalizedTitle: pick.normalizedTitle,
      });
    }
    await transaction.update(draws).set({ status: 'archived' })
      .where(and(eq(draws.clubId, clubId), eq(draws.mediaType, mediaType), eq(draws.status, 'drawn')));
    await transaction.update(draws).set({ status: 'drawn' }).where(eq(draws.id, draw.id));
    // Who to tell, read as the organizer in the same transaction; sending waits until it commits.
    const { rows: [{ notice }] } = await transaction.execute<{ notice: DrawNotice }>(sql`SELECT game_shelf_private.draw_notice(${draw.id}) AS notice`);
    return { ...result, notice };
  });
}

/** Records that the actor has unwrapped what they were drawn, so the club can see it (026). Unwrapping twice changes nothing. */
export async function markUnwrapped(actorId: string, assignmentId: string): Promise<void> {
  await withActor(actorId, async transaction => {
    // The database keeps the first time and sets it itself; this only says "now".
    const result = await transaction.update(assignments).set({ unwrappedAt: new Date() }).where(and(eq(assignments.id, assignmentId), eq(assignments.recipientId, actorId)));
    if (!result.rowCount) throw new ClubDataError('That assignment is unavailable.', 403);
  });
}

/**
 * Sets the actor's progress on their assignment. If that takes the draw to 65% done (Finished or
 * Stopped) for the first time, the next draw is scheduled three days on (029) and the countdown
 * notice is returned for the route to send; otherwise null.
 */
export async function updateProgress(actorId: string, assignmentId: string, progress: string): Promise<CountdownNotice | null> {
  return withActor(actorId, async transaction => {
    const result = await transaction.update(assignments).set({ progress }).where(and(eq(assignments.id, assignmentId), eq(assignments.recipientId, actorId)));
    if (!result.rowCount) throw new ClubDataError('That assignment is unavailable.', 403);
    const { rows: [{ notice }] } = await transaction.execute<{ notice: CountdownNotice | null }>(
      sql`SELECT game_shelf_private.check_draw_progress(${assignmentId}) AS notice`);
    return notice;
  });
}

/**
 * The recipient's answer, once they've finished their item, to "put me in the next draw of this
 * type?". Saying yes while the next draw is already open puts them in it now (if their shelf is
 * full enough); otherwise createDraw carries them over when it opens (030).
 */
export async function setEnrolNext(actorId: string, assignmentId: string, enrol: boolean): Promise<void> {
  await withActor(actorId, async transaction => {
    const [assignment] = await transaction.select({ progress: assignments.progress, clubId: assignments.clubId, mediaType: draws.mediaType, status: draws.status })
      .from(assignments).innerJoin(draws, eq(draws.id, assignments.drawId))
      .where(and(eq(assignments.id, assignmentId), eq(assignments.recipientId, actorId)));
    if (!assignment) throw new ClubDataError('That assignment is unavailable.', 403);
    if (!COMPLETED_PROGRESS.includes(assignment.progress as Progress)) throw new ClubDataError('Mark it finished or stopped first.', 409);
    const result = await transaction.update(assignments).set({ enrolNext: enrol }).where(and(eq(assignments.id, assignmentId), eq(assignments.recipientId, actorId)));
    if (!result.rowCount) throw new ClubDataError('That assignment is unavailable.', 403);
    // Only the latest started draw's next draw is the open one.
    if (!enrol || assignment.status !== 'drawn') return;
    const [open] = await transaction.select({ id: draws.id }).from(draws)
      .where(and(eq(draws.clubId, assignment.clubId), eq(draws.mediaType, assignment.mediaType), eq(draws.status, 'open'))).limit(1);
    if (!open) return;
    const [inAlready] = await transaction.select({ userId: drawParticipants.userId }).from(drawParticipants)
      .where(and(eq(drawParticipants.drawId, open.id), eq(drawParticipants.userId, actorId)));
    if (inAlready) return;
    await assertShelfFull(transaction, assignment.clubId, actorId, assignment.mediaType);
    await transaction.insert(drawParticipants).values({ drawId: open.id, clubId: assignment.clubId, userId: actorId }).onConflictDoNothing();
    await reselect(transaction, open.id);
  });
}

export async function addPlaythroughNote(actorId: string, assignmentId: string, body: string, spoiler = false): Promise<string> {
  return withActor(actorId, async transaction => {
    const [assignment] = await transaction.select({ clubId: assignments.clubId, pickId: assignments.pickId }).from(assignments)
      .where(and(eq(assignments.id, assignmentId), eq(assignments.recipientId, actorId),
        sql`game_shelf_private.draw_revealed(${assignments.drawId})`));
    if (!assignment) throw new ClubDataError('That assignment is unavailable.', 403);
    const [note] = await transaction.insert(playthroughNotes).values({ assignmentId, clubId: assignment.clubId, authorId: actorId,
      pickId: assignment.pickId, body: body.trim(), spoiler }).returning({ id: playthroughNotes.id });
    return note.id;
  });
}

/**
 * Rates and reviews (or re-rates) the actor's finished or stopped assignment, for the whole club
 * to see. `rating` is 1–5 in half stars; the database checks the assignment again (migration 024).
 */
export async function saveReview(actorId: string, assignmentId: string, review: ReviewInput): Promise<void> {
  await withActor(actorId, async transaction => {
    const [assignment] = await transaction.select({ clubId: assignments.clubId, drawId: assignments.drawId, pickId: assignments.pickId, progress: assignments.progress })
      .from(assignments).where(and(eq(assignments.id, assignmentId), eq(assignments.recipientId, actorId),
        sql`game_shelf_private.draw_revealed(${assignments.drawId})`));
    if (!assignment) throw new ClubDataError('That assignment is unavailable.', 403);
    if (!REVIEWABLE_PROGRESS.includes(assignment.progress as Progress)) throw new ClubDataError('Mark it finished or stopped before reviewing it.', 409);
    const values = { halfStars: Math.round(review.rating * 2), body: review.body.trim(), spoiler: review.spoiler };
    await transaction.insert(reviews).values({ assignmentId, clubId: assignment.clubId, authorId: actorId, drawId: assignment.drawId, pickId: assignment.pickId, ...values })
      .onConflictDoUpdate({ target: reviews.assignmentId, set: values });
  });
}

/** Takes the actor's review of an assignment down. */
export async function removeReview(actorId: string, assignmentId: string): Promise<void> {
  await withActor(actorId, async transaction => {
    await transaction.delete(reviews).where(and(eq(reviews.assignmentId, assignmentId), eq(reviews.authorId, actorId)));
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

/** Saves the actor's own room, the one every club they're in sees. Validate it with checkRoomDesign first. */
export async function saveRoomDesign(actorId: string, design: unknown): Promise<void> {
  await withActor(actorId, async transaction => {
    await transaction.insert(rooms).values({ ownerId: actorId, design })
      .onConflictDoUpdate({ target: rooms.ownerId, set: { design, updatedAt: sql`now()` } });
  });
}

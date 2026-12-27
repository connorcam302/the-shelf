import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, DrizzleQueryError, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import { assignments, clubJoinCodes, clubs, drawParticipants, drawPicks, draws, memberships, playthroughNotes, reviews, rooms,
  shelfItems, users, wrappedDraws } from '@/db/schema';
import type { Game, Member } from '@/lib/club';
import { COMPLETED_PROGRESS, type ClubAssignment, type ClubDraw, type ClubDrawn, type ClubReview, type ClubSnapshot, type ClubWrapped, type PublicRoom } from '@/lib/club-api';
import { MEDIA_TYPES, MIN_SHELF_ITEMS } from '@/lib/media';
import { assertRuntimeRole, getDatabase, withActor, type ActorTransaction } from './database';
import { ClubDataError, toGame } from './club-repository';

/**
 * The only way to obtain a database actor. The member is resolved inside
 * PostgreSQL from the live, verified session token, never from request input.
 */
// Session tokens are query parameters here: surface only PostgreSQL's own error, never Drizzle's
// wrapper, whose message repeats the parameters.
export async function sessionQuery<T>(operation: (transaction: ActorTransaction) => Promise<T>): Promise<T> {
  try { return await getDatabase().transaction(operation); }
  catch (error) {
    if (error instanceof DrizzleQueryError) throw error.cause instanceof Error ? error.cause : new Error('Database query failed.');
    throw error;
  }
}

export async function resolveSessionMember(sessionToken: string): Promise<string | null> {
  return sessionQuery(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows } = await transaction.execute<{ member: string | null }>(sql`SELECT game_shelf_private.session_member(${sessionToken}) AS member`);
    return rows[0]?.member ?? null;
  });
}

/** The user for a live, verified session, in a club or not. Created on first use (016). */
export async function resolveSessionPerson(sessionToken: string): Promise<string | null> {
  return sessionQuery(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows } = await transaction.execute<{ person: string | null }>(sql`SELECT game_shelf_private.session_person(${sessionToken}) AS person`);
    return rows[0]?.person ?? null;
  });
}

export type AcceptStatus = 'accepted' | 'already_member' | 'unauthenticated' | 'invalid' | 'expired' | 'used';

export const hashInvitationToken = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');
export const newInvitationToken = () => randomBytes(32).toString('base64url');
export const validInvitationToken = (token: unknown): token is string => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);

export async function acceptInvitation(sessionToken: string, token: string, platforms: string[]): Promise<AcceptStatus> {
  if (!validInvitationToken(token)) return 'invalid';
  return sessionQuery(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows } = await transaction.execute<{ status: AcceptStatus }>(sql`SELECT status FROM game_shelf_private.accept_invitation(
      ${sessionToken}, ${hashInvitationToken(token)}, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(platforms)}::jsonb)))`);
    return rows[0]?.status ?? 'invalid';
  });
}

export type JoinStatus = 'joined' | 'already_member' | 'in_other_club' | 'unauthenticated' | 'invalid';

/** Joins the club whose join code this is, as a member, unless the person is already in a club (019). */
export async function joinClub(sessionToken: string, code: string, platforms: string[]): Promise<JoinStatus> {
  return sessionQuery(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows } = await transaction.execute<{ status: JoinStatus }>(sql`SELECT status FROM game_shelf_private.join_club(
      ${sessionToken}, ${code.slice(0, 32)}, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(platforms)}::jsonb)))`);
    return rows[0]?.status ?? 'invalid';
  });
}

export type CreateClubStatus = 'created' | 'already_member' | 'unauthenticated' | 'invalid_name';

/** Starts a club with the session's person as its organizer, unless they're already in one (018). */
export async function createClub(sessionToken: string, name: string, platforms: string[]): Promise<CreateClubStatus> {
  return sessionQuery(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows } = await transaction.execute<{ status: CreateClubStatus }>(sql`SELECT status FROM game_shelf_private.create_club(
      ${sessionToken}, ${name}, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(platforms)}::jsonb)))`);
    return rows[0]?.status ?? 'unauthenticated';
  });
}

type Membership = { clubId: string; clubName: string; minShelfItems: number; role: 'organizer' | 'member'; introCompletedAt: Date | null };

export async function currentMembership(transaction: ActorTransaction, actorId: string): Promise<Membership> {
  // One club per member in this release: the oldest membership is the active club.
  const [membership] = await transaction.select({ clubId: clubs.id, clubName: clubs.name, minShelfItems: clubs.minShelfItems, role: memberships.role, introCompletedAt: memberships.introCompletedAt })
    .from(memberships).innerJoin(clubs, eq(clubs.id, memberships.clubId))
    .where(eq(memberships.userId, actorId)).orderBy(asc(memberships.joinedAt), asc(clubs.id)).limit(1);
  if (!membership) throw new ClubDataError('You are not a member of this club.', 403);
  return membership;
}

/**
 * What every member of the club was drawn in its started draws, newest first, with the item from
 * the draw's communal shelf and any shared review. Clubmates can read these (025) once the
 * recipient has unwrapped them (026); the actor's own are included either way.
 */
async function drawnHistory(transaction: ActorTransaction, clubId: string, actorId: string): Promise<ClubDrawn[]> {
  const rows = await transaction.select({ assignment: assignments, draw: { mediaType: draws.mediaType, status: draws.status, drawnAt: draws.drawnAt, createdAt: draws.createdAt }, pick: drawPicks })
    .from(assignments).innerJoin(draws, eq(draws.id, assignments.drawId)).innerJoin(drawPicks, eq(drawPicks.id, assignments.pickId))
    // RLS already hides others' wrapped draws (026); this says so here too.
    .where(and(eq(assignments.clubId, clubId), inArray(draws.status, ['drawn', 'archived']),
      or(eq(assignments.recipientId, actorId), isNotNull(assignments.unwrappedAt))))
    .orderBy(desc(sql`coalesce(${draws.drawnAt}, ${draws.createdAt})`), asc(assignments.recipientId));
  if (!rows.length) return [];
  const reviewRows = await transaction.select().from(reviews).where(inArray(reviews.assignmentId, rows.map(row => row.assignment.id)));
  return rows.map(({ assignment, draw, pick }): ClubDrawn => {
    // A review is about the item it was written for; a swap clears it (024).
    const review = reviewRows.find(row => row.assignmentId === assignment.id && row.pickId === assignment.pickId);
    return {
      id: assignment.id, drawId: assignment.drawId, mediaType: draw.mediaType, drawnAt: (draw.drawnAt ?? draw.createdAt).toISOString(),
      recipientId: assignment.recipientId, contributorId: assignment.contributorId, progress: assignment.progress,
      current: draw.status === 'drawn', item: toGame(pick),
      review: review ? { rating: review.halfStars / 2, body: review.body, spoiler: review.spoiler } : null,
      unwrappedAt: assignment.unwrappedAt?.toISOString() ?? null, progressAt: assignment.progressAt?.toISOString() ?? null,
      reviewedAt: review?.updatedAt.toISOString() ?? null,
    };
  });
}

/**
 * The actor's club, everyone's shelves and rooms, and each media type's open and latest started
 * draws, shaped for the UI. Only the actor's own assignments are included.
 */
export async function getClubSnapshot(actorId: string): Promise<ClubSnapshot> {
  return withActor(actorId, async transaction => {
    const membership = await currentMembership(transaction, actorId);
    const members: Member[] = await transaction.select({ id: users.id, name: users.displayName, initials: users.initials, platforms: users.platforms })
      .from(users).innerJoin(memberships, eq(memberships.userId, users.id))
      .where(eq(memberships.clubId, membership.clubId)).orderBy(asc(memberships.joinedAt), asc(users.id));
    // Shelves belong to people, not clubs: this club's members' shelves.
    const shelves = await transaction.select().from(shelfItems).where(inArray(shelfItems.ownerId, members.map(member => member.id)))
      .orderBy(asc(shelfItems.createdAt), asc(shelfItems.id));
    // Rooms belong to people, not clubs: this club's members' rooms, wherever they were made.
    const roomRows = members.length ? await transaction.select({ ownerId: rooms.ownerId, design: rooms.design }).from(rooms)
      .where(inArray(rooms.ownerId, members.map(member => member.id))) : [];
    const snapshot: ClubSnapshot = {
      club: { id: membership.clubId, name: membership.clubName, minShelfItems: membership.minShelfItems }, me: { id: actorId, role: membership.role, introDone: !!membership.introCompletedAt }, members,
      shelves: shelves.map(toGame), rooms: Object.fromEntries(roomRows.map(row => [row.ownerId, row.design])),
      draws: [], assignments: [], reviews: [], drawn: [], wrapped: [], joinCode: null,
    };
    // Per media type: the open draw members can join, and the latest started draw (their assignment).
    const drawRows = (await transaction.select().from(draws)
      .where(and(eq(draws.clubId, membership.clubId), inArray(draws.status, ['open', 'drawn', 'archived'])))
      .orderBy(desc(draws.createdAt), desc(draws.id)))
      .filter((draw, index, all) => {
        const started = draw.status !== 'open';
        return all.findIndex(other => other.mediaType === draw.mediaType && (other.status !== 'open') === started) === index;
      });
    if (drawRows.length) {
      const drawIds = drawRows.map(draw => draw.id);
      const participantRows = await transaction.select({ drawId: drawParticipants.drawId, userId: drawParticipants.userId })
        .from(drawParticipants).where(inArray(drawParticipants.drawId, drawIds)).orderBy(asc(drawParticipants.joinedAt));
      const pickRows = await transaction.select().from(drawPicks).where(inArray(drawPicks.drawId, drawIds))
        .orderBy(asc(drawPicks.position), asc(drawPicks.id));
      snapshot.draws = MEDIA_TYPES.flatMap(type => drawRows.filter(draw => draw.mediaType === type)).map((draw): ClubDraw => ({
        id: draw.id, mediaType: draw.mediaType, perMember: draw.perMember, status: draw.status,
        createdAt: draw.createdAt.toISOString(), drawnAt: draw.drawnAt?.toISOString() ?? null,
        nextDrawAt: draw.status === 'drawn' ? draw.nextDrawAt?.toISOString() ?? null : null,
        participantIds: participantRows.filter(row => row.drawId === draw.id).map(row => row.userId),
        unfinishedIds: [],
        picks: pickRows.filter(row => row.drawId === draw.id).map(toGame),
      }));
      const startedIds = drawRows.filter(draw => draw.status !== 'open').map(draw => draw.id);
      // Who completed (finished or stopped) the latest started draws. Tracking progress unwraps an assignment, so RLS shows them all (026).
      const finishedRows = startedIds.length ? await transaction.select({ drawId: assignments.drawId, recipientId: assignments.recipientId })
        .from(assignments).where(and(inArray(assignments.drawId, startedIds), inArray(assignments.progress, [...COMPLETED_PROGRESS]))) : [];
      for (const open of snapshot.draws.filter(draw => draw.status === 'open')) {
        const started = snapshot.draws.find(draw => draw.mediaType === open.mediaType && draw.status !== 'open');
        if (!started) continue;
        // Everyone in a started draw was drawn something.
        open.unfinishedIds = started.participantIds.filter(id => !finishedRows.some(row => row.drawId === started.id && row.recipientId === id));
      }
      // Who can't join a started draw late: they didn't complete the one before it (034).
      const current = drawRows.filter(draw => draw.status === 'drawn').map(draw => draw.id);
      const shutOut = current.length ? await transaction.select({ drawId: draws.id, userId: memberships.userId }).from(draws)
        .innerJoin(memberships, eq(memberships.clubId, draws.clubId))
        .where(and(inArray(draws.id, current), sql`game_shelf_private.unfinished_previous(${draws.id}, ${memberships.userId})`)) : [];
      for (const started of snapshot.draws.filter(draw => draw.status === 'drawn')) {
        started.unfinishedIds = shutOut.filter(row => row.drawId === started.id).map(row => row.userId);
      }
      const mine = startedIds.length ? await transaction.select({
        id: assignments.id, drawId: assignments.drawId, pickId: assignments.pickId, contributorId: assignments.contributorId, progress: assignments.progress,
        enrolNext: assignments.enrolNext,
      }).from(assignments).where(and(inArray(assignments.drawId, startedIds), eq(assignments.recipientId, actorId))) : [];
      const notes = mine.length ? await transaction.select({ assignmentId: playthroughNotes.assignmentId, pickId: playthroughNotes.pickId,
        id: playthroughNotes.id, body: playthroughNotes.body, spoiler: playthroughNotes.spoiler })
        .from(playthroughNotes).where(and(inArray(playthroughNotes.assignmentId, mine.map(row => row.id)), eq(playthroughNotes.authorId, actorId)))
        .orderBy(asc(playthroughNotes.createdAt), asc(playthroughNotes.id)) : [];
      snapshot.assignments = mine.map((row): ClubAssignment => {
        const draw = drawRows.find(entry => entry.id === row.drawId)!;
        return { id: row.id, drawId: row.drawId, mediaType: draw.mediaType, gameId: row.pickId, contributorId: row.contributorId,
          progress: row.progress, canSwap: draw.status === 'drawn', enrolNext: row.enrolNext,
          // Notes about an item swapped away stay with that item, out of the current assignment.
          notes: notes.filter(note => note.assignmentId === row.id && note.pickId === row.pickId).map(({ id, body, spoiler }) => ({ id, body, spoiler })) };
      });
      // Reviews are the club's to read (024), so everyone's from the started draws.
      const reviewRows = startedIds.length ? await transaction.select().from(reviews)
        .where(inArray(reviews.drawId, startedIds)).orderBy(desc(reviews.updatedAt), asc(reviews.assignmentId)) : [];
      snapshot.reviews = reviewRows.map((row): ClubReview => ({
        assignmentId: row.assignmentId, drawId: row.drawId, authorId: row.authorId, gameId: row.pickId,
        rating: row.halfStars / 2, body: row.body, spoiler: row.spoiler, updatedAt: row.updatedAt.toISOString(),
      }));
    }
    snapshot.drawn = await drawnHistory(transaction, membership.clubId, actorId);
    // Others' draws they haven't unwrapped: only who, when and the type (027).
    snapshot.wrapped = (await transaction.select().from(wrappedDraws)
      .where(and(eq(wrappedDraws.clubId, membership.clubId), ne(wrappedDraws.recipientId, actorId)))
      .orderBy(desc(wrappedDraws.drawnAt), asc(wrappedDraws.recipientId)))
      .map((row): ClubWrapped => ({ id: row.id, drawId: row.drawId, mediaType: row.mediaType, drawnAt: row.drawnAt.toISOString(), recipientId: row.recipientId, current: row.current }));
    if (membership.role === 'organizer') {
      // RLS shows the code to organizers only.
      const [row] = await transaction.select({ code: clubJoinCodes.code }).from(clubJoinCodes).where(eq(clubJoinCodes.clubId, membership.clubId));
      snapshot.joinCode = row?.code ?? null;
    }
    return snapshot;
  }, 'repeatable read');
}

/**
 * For someone not in a club yet: only their own shelves and room, in the shape of a club snapshot
 * (an empty club with them as its only member), so the UI can treat it the same way.
 */
export async function getPersonalSnapshot(actorId: string): Promise<ClubSnapshot> {
  return withActor(actorId, async transaction => {
    const [me] = await transaction.select({ id: users.id, name: users.displayName, initials: users.initials, platforms: users.platforms })
      .from(users).where(eq(users.id, actorId));
    if (!me) throw new ClubDataError('Your account is unavailable.', 404);
    const shelves = await transaction.select().from(shelfItems).where(eq(shelfItems.ownerId, actorId))
      .orderBy(asc(shelfItems.createdAt), asc(shelfItems.id));
    const [room] = await transaction.select({ design: rooms.design }).from(rooms).where(eq(rooms.ownerId, actorId));
    return {
      club: { id: '', name: '', minShelfItems: MIN_SHELF_ITEMS }, me: { id: actorId, role: 'member', introDone: true }, members: [me],
      shelves: shelves.map(toGame), rooms: room ? { [actorId]: room.design } : {}, draws: [], assignments: [], reviews: [], drawn: [], wrapped: [], joinCode: null,
    };
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type PublicRoomRow = { id: string; name: string; initials: string; design: unknown;
  shelves: (Omit<Game, 'contributorId' | 'igdbId' | 'tmdbId' | 'musicbrainzId'> & { igdbId: number | null; tmdbId: number | null; musicbrainzId: string | null })[] };

/**
 * Anyone's room by its owner's id, for its shareable link: no actor is needed, and PostgreSQL
 * returns only that one person's name, room and shelves (020). Null when there is no such person.
 */
export async function getPublicRoom(ownerId: string): Promise<PublicRoom | null> {
  if (!UUID.test(ownerId)) return null;
  return sessionQuery(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows } = await transaction.execute<{ room: PublicRoomRow | null }>(sql`SELECT game_shelf_private.public_room(${ownerId}::uuid) AS room`);
    const room = rows[0]?.room;
    if (!room) return null;
    return {
      owner: { id: room.id, name: room.name, initials: room.initials, platforms: [] },
      design: room.design,
      shelves: room.shelves.map(({ igdbId, tmdbId, musicbrainzId, creator, ...item }): Game => ({
        ...item, hours: Number(item.hours), contributorId: room.id,
        ...(item.mediaType !== 'game' ? { creator } : {}),
        ...(igdbId ? { igdbId: Number(igdbId) } : {}), ...(tmdbId ? { tmdbId: Number(tmdbId) } : {}), ...(musicbrainzId ? { musicbrainzId } : {}),
      })),
    };
  });
}

/** Organizer only (checked inside PostgreSQL): replaces the club's join code, so old links stop working. */
export async function resetJoinCode(actorId: string): Promise<string> {
  return withActor(actorId, async transaction => {
    const membership = await currentMembership(transaction, actorId);
    if (membership.role !== 'organizer') throw new ClubDataError('Only an organizer can change the join code.', 403);
    const { rows } = await transaction.execute<{ code: string }>(sql`SELECT game_shelf_private.reset_join_code(${membership.clubId}) AS code`);
    return rows[0].code;
  });
}

/** Records that the actor finished or skipped the intro walkthrough. Keeps the first time. */
export async function finishIntro(actorId: string): Promise<void> {
  await withActor(actorId, async transaction => {
    const { clubId } = await currentMembership(transaction, actorId);
    await transaction.update(memberships).set({ introCompletedAt: sql`coalesce(${memberships.introCompletedAt}, now())` })
      .where(and(eq(memberships.clubId, clubId), eq(memberships.userId, actorId)));
  });
}

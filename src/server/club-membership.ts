import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, DrizzleQueryError, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { assignmentReviews, assignments, clubs, drawParticipants, drawPicks, draws, invitations, memberships, playthroughNotes, roomLayouts, rounds,
  shelfItems, users } from '@/db/schema';
import type { Member } from '@/lib/club';
import { INVITATION_DAYS, type ClubAssignment, type ClubDraw, type ClubInvitation, type ClubSnapshot, type PerMember } from '@/lib/club-api';
import { MEDIA_TYPES } from '@/lib/media';
import { REVIEWABLE_PROGRESS, type ClubReview } from '@/lib/reviews';
import { assertRuntimeRole, getDatabase, withActor, type ActorTransaction } from './database';
import { ClubDataError, insertRound, toGame } from './club-repository';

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

/** wrong_account (013): a sign-in link for one member, opened with a Google account linked to someone else. */
export type AcceptStatus = 'accepted' | 'already_member' | 'unauthenticated' | 'invalid' | 'expired' | 'used' | 'wrong_account';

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

const invitationStatus = (row: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date }): ClubInvitation['status'] =>
  row.acceptedAt ? 'accepted' : row.revokedAt ? 'revoked' : row.expiresAt.getTime() <= Date.now() ? 'expired' : 'pending';

/** A review row, shaped for the UI. */
export const toReview = (row: typeof assignmentReviews.$inferSelect): ClubReview => ({
  assignmentId: row.assignmentId, reviewerId: row.reviewerId, pickId: row.pickId, mediaType: row.mediaType, rating: row.rating,
  body: row.body, amount: row.amount as ClubReview['amount'], hoursPlayed: row.hoursPlayed, recommend: row.recommend, spoiler: row.spoiler,
  updatedAt: row.updatedAt.toISOString(),
});

type Membership = { clubId: string; clubName: string; role: 'organizer' | 'member'; pairingHistoryRounds: number };

export async function currentMembership(transaction: ActorTransaction, actorId: string): Promise<Membership> {
  // One club per member in this release: the oldest membership is the active club.
  const [membership] = await transaction.select({ clubId: clubs.id, clubName: clubs.name, role: memberships.role,
    pairingHistoryRounds: clubs.pairingHistoryRounds })
    .from(memberships).innerJoin(clubs, eq(clubs.id, memberships.clubId))
    .where(and(eq(memberships.userId, actorId), isNull(memberships.leftAt))).orderBy(asc(memberships.joinedAt), asc(clubs.id)).limit(1);
  if (!membership) throw new ClubDataError('You are not a member of this club.', 403);
  return membership;
}

/**
 * The actor's club, everyone's shelves and rooms, and the latest round's draws, shaped for the UI.
 * Unrevealed assignments are never included.
 */
export async function getClubSnapshot(actorId: string): Promise<ClubSnapshot> {
  return withActor(actorId, async transaction => {
    const membership = await currentMembership(transaction, actorId);
    // Current members, and former ones (removed by an administrator, 012) only so earlier months can name them.
    const everyone = await transaction.select({ id: users.id, name: users.displayName, initials: users.initials, platforms: users.platforms,
      leftAt: memberships.leftAt })
      .from(users).innerJoin(memberships, eq(memberships.userId, users.id))
      .where(eq(memberships.clubId, membership.clubId)).orderBy(asc(memberships.joinedAt), asc(users.id));
    const members: Member[] = everyone.filter(row => !row.leftAt).map(({ leftAt: _left, ...member }) => member);
    const formerMembers: Member[] = everyone.filter(row => row.leftAt).map(({ leftAt: _left, ...member }) => member);
    const current = new Set(members.map(member => member.id));
    // A removed member's own shelves and room stay in the database but leave the club's view.
    const shelves = (await transaction.select().from(shelfItems).where(eq(shelfItems.clubId, membership.clubId))
      .orderBy(asc(shelfItems.createdAt), asc(shelfItems.id))).filter(row => current.has(row.ownerId));
    const roomRows = (await transaction.select({ ownerId: roomLayouts.ownerId, design: roomLayouts.design }).from(roomLayouts)
      .where(eq(roomLayouts.clubId, membership.clubId))).filter(row => current.has(row.ownerId));
    const snapshot: ClubSnapshot = {
      club: { id: membership.clubId, name: membership.clubName, pairingHistoryRounds: membership.pairingHistoryRounds },
      me: { id: actorId, role: membership.role }, members, formerMembers,
      shelves: shelves.map(toGame), rooms: Object.fromEntries(roomRows.map(row => [row.ownerId, row.design])),
      round: null, draws: [], assignments: [], pastReviewsDue: [], invitations: null,
    };
    const [round] = await transaction.select().from(rounds).where(eq(rounds.clubId, membership.clubId)).orderBy(desc(rounds.month)).limit(1);
    if (round) {
      const now = Date.now();
      snapshot.round = { id: round.id, title: round.title, month: round.month, submissionDeadline: round.submissionDeadline.toISOString(),
        revealAt: round.revealAt.toISOString(), open: round.submissionDeadline.getTime() > now, revealed: round.revealAt.getTime() <= now };
      const drawRows = await transaction.select({ draw: draws, open: sql<boolean>`game_shelf_private.draw_open(${draws.id})`,
        revealed: sql<boolean>`game_shelf_private.draw_revealed(${draws.id})` }).from(draws).where(eq(draws.roundId, round.id));
      const drawIds = drawRows.map(row => row.draw.id);
      const participantRows = drawIds.length ? await transaction.select({ drawId: drawParticipants.drawId, userId: drawParticipants.userId })
        .from(drawParticipants).where(inArray(drawParticipants.drawId, drawIds)).orderBy(asc(drawParticipants.joinedAt)) : [];
      const pickRows = drawIds.length ? await transaction.select().from(drawPicks).where(inArray(drawPicks.drawId, drawIds))
        .orderBy(asc(drawPicks.position), asc(drawPicks.id)) : [];
      // RLS shows reviews to the club only once their draw is revealed (009).
      const reviewRows = drawIds.length ? await transaction.select().from(assignmentReviews).where(inArray(assignmentReviews.drawId, drawIds))
        .orderBy(asc(assignmentReviews.createdAt), asc(assignmentReviews.assignmentId)) : [];
      snapshot.draws = MEDIA_TYPES.flatMap(type => drawRows.filter(row => row.draw.mediaType === type)).map(({ draw, open, revealed }): ClubDraw => ({
        id: draw.id, mediaType: draw.mediaType, perMember: draw.perMember, status: draw.status, open, revealed,
        participantIds: participantRows.filter(row => row.drawId === draw.id).map(row => row.userId),
        picks: pickRows.filter(row => row.drawId === draw.id).map(toGame),
        reviews: revealed ? reviewRows.filter(row => row.drawId === draw.id).map(toReview) : [],
      }));
      const revealedIds = drawRows.filter(row => row.revealed).map(row => row.draw.id);
      // RLS already hides assignments before reveal; the explicit check keeps organizers' ordinary view private too.
      const mine = revealedIds.length ? await transaction.select({
        id: assignments.id, drawId: assignments.drawId, pickId: assignments.pickId, contributorId: assignments.contributorId, progress: assignments.progress,
      }).from(assignments).where(and(inArray(assignments.drawId, revealedIds), eq(assignments.recipientId, actorId))) : [];
      const notes = mine.length ? await transaction.select({ assignmentId: playthroughNotes.assignmentId, pickId: playthroughNotes.pickId,
        id: playthroughNotes.id, body: playthroughNotes.body, spoiler: playthroughNotes.spoiler })
        .from(playthroughNotes).where(and(inArray(playthroughNotes.assignmentId, mine.map(row => row.id)), eq(playthroughNotes.authorId, actorId)))
        .orderBy(asc(playthroughNotes.createdAt), asc(playthroughNotes.id)) : [];
      snapshot.assignments = mine.map((row): ClubAssignment => {
        const draw = drawRows.find(entry => entry.draw.id === row.drawId)!.draw;
        const reviewRow = reviewRows.find(entry => entry.assignmentId === row.id);
        const review = reviewRow ? toReview(reviewRow) : null;
        return { id: row.id, drawId: row.drawId, mediaType: draw.mediaType, gameId: row.pickId, contributorId: row.contributorId,
          progress: row.progress, canSwap: draw.status === 'drawn' && !review, review,
          // Notes about an item swapped away stay with that item, out of the current assignment.
          notes: notes.filter(note => note.assignmentId === row.id && note.pickId === row.pickId).map(({ id, body, spoiler }) => ({ id, body, spoiler })) };
      });
      // Earlier months' own assignments, finished or stopped but not reviewed: the month page nudges
      // towards them in Past months. Only the actor's own, revealed ones (assignment_read, 008).
      snapshot.pastReviewsDue = (await transaction.select({ assignmentId: assignments.id, roundId: rounds.id, roundTitle: rounds.title,
        mediaType: draws.mediaType, title: drawPicks.title, progress: assignments.progress }).from(assignments)
        .innerJoin(draws, eq(draws.id, assignments.drawId)).innerJoin(rounds, eq(rounds.id, draws.roundId))
        .innerJoin(drawPicks, eq(drawPicks.id, assignments.pickId))
        .leftJoin(assignmentReviews, eq(assignmentReviews.assignmentId, assignments.id))
        .where(and(eq(assignments.recipientId, actorId), eq(assignments.clubId, membership.clubId), lt(rounds.month, round.month),
          inArray(assignments.progress, [...REVIEWABLE_PROGRESS]), isNull(assignmentReviews.assignmentId),
          sql`game_shelf_private.draw_revealed(${draws.id})`))
        .orderBy(desc(rounds.month), asc(draws.mediaType)).limit(10));
    }
    if (membership.role === 'organizer') {
      const rows = await transaction.select({
        id: invitations.id, createdAt: invitations.createdAt, expiresAt: invitations.expiresAt,
        acceptedBy: invitations.acceptedBy, acceptedAt: invitations.acceptedAt, revokedAt: invitations.revokedAt,
      }).from(invitations).where(eq(invitations.clubId, membership.clubId)).orderBy(desc(invitations.createdAt)).limit(20);
      snapshot.invitations = rows.map(row => ({ id: row.id, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
        status: invitationStatus(row), acceptedBy: row.acceptedBy }));
    }
    return snapshot;
  }, 'repeatable read');
}

/** Organizer only (RLS-enforced): returns the raw token once. Only its hash is stored. */
export async function createInvitation(actorId: string): Promise<string> {
  const token = newInvitationToken();
  await withActor(actorId, async transaction => {
    const membership = await currentMembership(transaction, actorId);
    if (membership.role !== 'organizer') throw new ClubDataError('Only an organizer can invite members.', 403);
    // Explicit columns: the runtime may insert only these (Drizzle would name every column).
    await transaction.execute(sql`INSERT INTO game_shelf.invitations (club_id, token_hash, created_by, expires_at)
      VALUES (${membership.clubId}, ${hashInvitationToken(token)}, ${actorId}, now() + make_interval(days => ${INVITATION_DAYS}))`);
  });
  return token;
}

export async function revokeInvitation(actorId: string, invitationId: string): Promise<void> {
  await withActor(actorId, async transaction => {
    const result = await transaction.update(invitations).set({ revokedAt: sql`now()` })
      .where(and(eq(invitations.id, invitationId), sql`${invitations.acceptedAt} IS NULL`, sql`${invitations.revokedAt} IS NULL`));
    if (!result.rowCount) throw new ClubDataError('That invitation is unavailable or was already used.', 409);
  });
}

/**
 * Organizer only: opens the next month's round with a draw per media type. The latest round's
 * deadline must have passed. Its draws close: run ones are archived (ending swaps), and ones
 * never run are skipped. Each new draw keeps the previous share size unless `perMember` says.
 */
export async function openRound(actorId: string, input: { month: string; submissionDeadline: string; revealAt: string; perMember?: PerMember }): Promise<void> {
  if (Date.parse(input.submissionDeadline) <= Date.now()) throw new ClubDataError('Choose a submission deadline in the future.', 400);
  const month = `${input.month}-01`;
  const title = new Date(`${month}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  await withActor(actorId, async transaction => {
    const current = await currentMembership(transaction, actorId);
    if (current.role !== 'organizer') throw new ClubDataError('Only an organizer can open a round.', 403);
    const [latest] = await transaction.select({ id: rounds.id, month: rounds.month, deadline: rounds.submissionDeadline }).from(rounds)
      .where(eq(rounds.clubId, current.clubId)).orderBy(desc(rounds.month)).limit(1);
    const previous: PerMember = {};
    if (latest) {
      if (month <= latest.month) throw new ClubDataError('Choose a month after the latest round.', 409);
      const latestDraws = await transaction.select({ mediaType: draws.mediaType, status: draws.status, perMember: draws.perMember })
        .from(draws).where(eq(draws.roundId, latest.id));
      if (latest.deadline.getTime() > Date.now() && latestDraws.some(draw => draw.status === 'open')) {
        throw new ClubDataError('Wait for the current round’s deadline, then run its draws, before opening another.', 409);
      }
      for (const draw of latestDraws) previous[draw.mediaType] = draw.perMember;
      // guard_draw allows only open → skipped after the deadline and drawn → archived.
      await transaction.update(draws).set({ status: sql`CASE ${draws.status} WHEN 'open' THEN 'skipped' ELSE 'archived' END` })
        .where(and(eq(draws.clubId, current.clubId), inArray(draws.status, ['open', 'drawn'])));
    }
    await insertRound(transaction, current.clubId, { month, title, submissionDeadline: input.submissionDeadline, revealAt: input.revealAt,
      perMember: { ...previous, ...input.perMember } });
  });
}

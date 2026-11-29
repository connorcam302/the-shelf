import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, DrizzleQueryError, eq, sql } from 'drizzle-orm';
import { assignments, clubs, invitations, memberships, nominations, participants, playthroughNotes, rounds, users } from '@/db/schema';
import type { Game, Member } from '@/lib/club';
import { INVITATION_DAYS, type ClubInvitation, type ClubSnapshot } from '@/lib/club-api';
import { assertRuntimeRole, getDatabase, withActor, type ActorTransaction } from './database';
import { ClubDataError, createRound } from './club-repository';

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

const toGame = (row: typeof nominations.$inferSelect): Game => ({
  id: row.id, title: row.title, contributorId: row.contributorId, cover: row.cover,
  mediaType: row.mediaType, ...(row.mediaType !== 'game' ? { creator: row.creator } : {}),
  platforms: row.platforms, hours: row.hours, note: row.note, color: row.color,
  ...(row.igdbId ? { igdbId: row.igdbId } : {}),
});

const invitationStatus = (row: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date }): ClubInvitation['status'] =>
  row.acceptedAt ? 'accepted' : row.revokedAt ? 'revoked' : row.expiresAt.getTime() <= Date.now() ? 'expired' : 'pending';

type Membership = { clubId: string; clubName: string; role: 'organizer' | 'member' };

export async function currentMembership(transaction: ActorTransaction, actorId: string): Promise<Membership> {
  // One club per member in this release: the oldest membership is the active club.
  const [membership] = await transaction.select({ clubId: clubs.id, clubName: clubs.name, role: memberships.role })
    .from(memberships).innerJoin(clubs, eq(clubs.id, memberships.clubId))
    .where(eq(memberships.userId, actorId)).orderBy(asc(memberships.joinedAt), asc(clubs.id)).limit(1);
  if (!membership) throw new ClubDataError('You are not a member of this club.', 403);
  return membership;
}

/** The actor's club and its latest round, shaped for the UI. Unrevealed assignments are never included. */
export async function getClubSnapshot(actorId: string): Promise<ClubSnapshot> {
  return withActor(actorId, async transaction => {
    const membership = await currentMembership(transaction, actorId);
    const members: Member[] = await transaction.select({ id: users.id, name: users.displayName, initials: users.initials, platforms: users.platforms })
      .from(users).innerJoin(memberships, eq(memberships.userId, users.id))
      .where(eq(memberships.clubId, membership.clubId)).orderBy(asc(memberships.joinedAt), asc(users.id));
    const [roundRow] = await transaction.select({
      round: rounds, open: sql<boolean>`game_shelf_private.round_open(${rounds.id})`, revealed: sql<boolean>`game_shelf_private.round_revealed(${rounds.id})`,
    }).from(rounds).where(eq(rounds.clubId, membership.clubId)).orderBy(desc(rounds.month)).limit(1);
    let snapshot: ClubSnapshot = {
      club: { id: membership.clubId, name: membership.clubName }, me: { id: actorId, role: membership.role }, members,
      round: null, collection: [], participantIds: [], assignment: null, notes: [], invitations: null,
    };
    if (roundRow) {
      const { round, open, revealed } = roundRow;
      const collection = await transaction.select().from(nominations).where(eq(nominations.roundId, round.id))
        .orderBy(asc(nominations.createdAt), asc(nominations.id));
      const participantRows = await transaction.select({ userId: participants.userId }).from(participants).where(eq(participants.roundId, round.id));
      // RLS already hides assignments before reveal; the explicit check keeps organizers' ordinary view private too.
      const [assignment] = revealed ? await transaction.select({
        id: assignments.id, gameId: assignments.nominationId, contributorId: assignments.contributorId, progress: assignments.progress,
      }).from(assignments).where(and(eq(assignments.roundId, round.id), eq(assignments.recipientId, actorId))) : [];
      const notes = assignment ? await transaction.select({ id: playthroughNotes.id, body: playthroughNotes.body, spoiler: playthroughNotes.spoiler })
        .from(playthroughNotes).where(and(eq(playthroughNotes.assignmentId, assignment.id), eq(playthroughNotes.authorId, actorId)))
        .orderBy(asc(playthroughNotes.createdAt), asc(playthroughNotes.id)) : [];
      snapshot = {
        ...snapshot,
        round: { id: round.id, title: round.title, month: round.month, submissionDeadline: round.submissionDeadline.toISOString(),
          revealAt: round.revealAt.toISOString(), maxNominations: round.maxNominations, status: round.status, open, revealed },
        collection: collection.map(toGame), participantIds: participantRows.map(row => row.userId), assignment: assignment ?? null, notes,
      };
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

/** The round all member actions apply to. Clients never choose a round. */
export async function getCurrentRoundId(actorId: string): Promise<string> {
  return withActor(actorId, async transaction => {
    const membership = await currentMembership(transaction, actorId);
    const [round] = await transaction.select({ id: rounds.id }).from(rounds).where(eq(rounds.clubId, membership.clubId)).orderBy(desc(rounds.month)).limit(1);
    if (!round) throw new ClubDataError('The organizer hasn’t opened a round yet.', 409);
    return round.id;
  });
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

/** Organizer only: opens the next month's round once the previous one has been drawn. */
export async function openRound(actorId: string, input: { month: string; submissionDeadline: string; revealAt: string }): Promise<void> {
  const membership = await withActor(actorId, async transaction => {
    const current = await currentMembership(transaction, actorId);
    if (current.role !== 'organizer') throw new ClubDataError('Only an organizer can open a round.', 403);
    const [latest] = await transaction.select({ month: rounds.month, status: rounds.status }).from(rounds)
      .where(eq(rounds.clubId, current.clubId)).orderBy(desc(rounds.month)).limit(1);
    if (latest?.status === 'open') throw new ClubDataError('Finish the current round’s draw before opening another.', 409);
    if (latest && `${input.month}-01` <= latest.month) throw new ClubDataError('Choose a month after the latest round.', 409);
    return current;
  });
  if (Date.parse(input.submissionDeadline) <= Date.now()) throw new ClubDataError('Choose a submission deadline in the future.', 400);
  const month = `${input.month}-01`;
  const title = new Date(`${month}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  await createRound(actorId, membership.clubId, { month, title, submissionDeadline: input.submissionDeadline, revealAt: input.revealAt, maxNominations: 3 });
}


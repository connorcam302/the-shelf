import 'server-only';
import { sql } from 'drizzle-orm';
import type { Game, Member, PastPairing } from '@/lib/club';
import type { MediaType } from '@/lib/media';
import { assertRuntimeRole, type ActorTransaction } from './database';
import { hashInvitationToken, newInvitationToken, sessionQuery } from './club-membership';
import { communalShelfIds, uuidArray } from './club-repository';

// Every call passes the caller's verified session token. PostgreSQL re-checks the
// session and the owner-managed admin allowlist inside each function.

export type AdminClub = { id: string; name: string; createdAt: string; memberCount: number };
export type AdminMember = {
  id: string; clubId: string; displayName: string; initials: string; platforms: string[];
  role: 'organizer' | 'member'; joinedAt: string; accountId: string | null; email: string | null;
  /** The signed-in administrator's own membership (012), which they can't remove. */
  isSelf?: boolean;
};
/** A member an administrator removed (012), who can be restored (013). */
export type AdminFormerMember = Omit<AdminMember, 'isSelf'> & { leftAt: string };
export type AdminRound = {
  id: string; clubId: string; month: string; title: string; submissionDeadline: string; revealAt: string;
  maxNominations: number; status: 'open' | 'drawn' | 'archived'; participantCount: number;
  nominationCount: number; assignmentCount: number;
};
export type AdminAccount = { accountId: string; email: string; name: string; linkedMemberId: string | null };
export type AdminInvitation = {
  id: string; clubId: string; role: 'organizer' | 'member'; createdAt: string; expiresAt: string;
  acceptedBy: string | null; acceptedAt: string | null; revokedAt: string | null;
  /** A sign-in link for this one existing member (013), or null for an ordinary invitation. */
  forUserId?: string | null;
};
export type AdminSnapshot = {
  clubs: AdminClub[]; members: AdminMember[]; formerMembers: AdminFormerMember[]; rounds: AdminRound[]; accounts: AdminAccount[]; invitations: AdminInvitation[];
};

const platformArray = (platforms: string[]) => sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(platforms)}::jsonb))`;

async function call<T>(query: ReturnType<typeof sql>): Promise<T | undefined> {
  return sessionQuery(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows } = await transaction.execute<{ result: T }>(query);
    return rows[0]?.result;
  });
}

export async function isAdminSession(sessionToken: string): Promise<boolean> {
  return (await call<boolean>(sql`SELECT game_shelf_private.is_admin(${sessionToken}) AS result`)) === true;
}

export async function getAdminSnapshot(sessionToken: string): Promise<AdminSnapshot> {
  const snapshot = await call<AdminSnapshot>(sql`SELECT game_shelf_private.admin_snapshot(${sessionToken}) AS result`);
  return { clubs: [], members: [], formerMembers: [], rounds: [], accounts: [], invitations: [], ...snapshot };
}

export async function createAdminMember(sessionToken: string, input: { clubId: string; displayName: string; initials: string; platforms: string[]; role: 'organizer' | 'member' }) {
  await call(sql`SELECT game_shelf_private.admin_create_member(${sessionToken}, ${input.clubId}::uuid, ${input.displayName},
    ${input.initials}, ${platformArray(input.platforms)}, ${input.role}) AS result`);
}

/** Edits a member; any open game draw they are in is re-selected for their (possibly new) platforms. */
export async function updateAdminMember(sessionToken: string, input: { clubId: string; memberId: string; displayName: string; initials: string; platforms: string[]; role: 'organizer' | 'member' }) {
  await sessionQuery(async transaction => {
    await assertRuntimeRole(transaction);
    await transaction.execute(sql`SELECT game_shelf_private.admin_update_member(${sessionToken}, ${input.clubId}::uuid, ${input.memberId}::uuid,
      ${input.displayName}, ${input.initials}, ${platformArray(input.platforms)}, ${input.role})`);
    const { rows: [row] } = await transaction.execute<{ result: string[] }>(
      sql`SELECT game_shelf_private.admin_member_open_draws(${sessionToken}, ${input.memberId}::uuid) AS result`);
    for (const drawId of row.result) await reselectAsAdmin(transaction, sessionToken, drawId);
  });
}

export async function linkAdminMember(sessionToken: string, memberId: string, accountId: string | null) {
  await call(sql`SELECT game_shelf_private.admin_link_member(${sessionToken}, ${memberId}::uuid, ${accountId}) AS result`);
}

export async function createAdminRound(sessionToken: string, input: { clubId: string; month: string; title: string; submissionDeadline: string; revealAt: string; maxNominations: number }) {
  await call(sql`SELECT game_shelf_private.admin_create_round(${sessionToken}, ${input.clubId}::uuid, ${input.month}::date, ${input.title},
    ${input.submissionDeadline}::timestamptz, ${input.revealAt}::timestamptz, ${input.maxNominations}) AS result`);
}

/** Returns the raw token once; only its hash is stored. */
export async function createAdminInvitation(sessionToken: string, input: { clubId: string; role: 'organizer' | 'member'; days: number }): Promise<string> {
  const token = newInvitationToken();
  await call(sql`SELECT game_shelf_private.admin_create_invitation(${sessionToken}, ${input.clubId}::uuid, ${hashInvitationToken(token)},
    ${input.role}, ${input.days}) AS result`);
  return token;
}

/**
 * A single-use sign-in link for one club member without a linked Google account (013): accepting
 * it links the signed-in account to that existing member, keeping their history, and restores
 * them if they are a former member. Returns the raw token once.
 */
export async function createAdminMemberInvitation(sessionToken: string, input: { clubId: string; memberId: string; days: number }): Promise<string> {
  const token = newInvitationToken();
  await call(sql`SELECT game_shelf_private.admin_create_member_invitation(${sessionToken}, ${input.clubId}::uuid, ${input.memberId}::uuid,
    ${hashInvitationToken(token)}, ${input.days}) AS result`);
  return token;
}

/**
 * Restores a removed member (admin_restore_member, 013): the same club user is a current member
 * again, with their history, shelves and room. Returns whether they still have a linked Google
 * account; if not, link one or send them a sign-in link (createAdminMemberInvitation).
 */
export async function restoreAdminMember(sessionToken: string, input: { clubId: string; memberId: string }): Promise<boolean> {
  return (await call<boolean>(sql`SELECT game_shelf_private.admin_restore_member(${sessionToken}, ${input.clubId}::uuid, ${input.memberId}::uuid) AS result`)) === true;
}

export async function revokeAdminInvitation(sessionToken: string, invitationId: string) {
  await call(sql`SELECT game_shelf_private.admin_revoke_invitation(${sessionToken}, ${invitationId}::uuid) AS result`);
}

type DrawInputs = {
  open: boolean; mediaType: MediaType; perMember: number; historyRounds: number;
  participants: Member[];
  items: { id: string; ownerId: string; title: string; creator: string; platforms: string[]; hours: number | string }[];
  consumed: { memberId: string; title: string }[];
  history: PastPairing[];
};

/**
 * Re-selects a draw's communal shelf as an administrator, who need not belong to the club: the
 * same shelf builder as a member's reselect(), fed by admin_draw_inputs and written through
 * admin_replace_draw_picks (012), which re-check the session and apply replace_draw_picks' checks.
 */
async function reselectAsAdmin(transaction: ActorTransaction, sessionToken: string, drawId: string): Promise<void> {
  const { rows: [row] } = await transaction.execute<{ result: DrawInputs }>(
    sql`SELECT game_shelf_private.admin_draw_inputs(${sessionToken}, ${drawId}::uuid) AS result`);
  const inputs = row.result;
  if (!inputs.open) return;
  const consumedTitles: Record<string, string[]> = {};
  for (const entry of inputs.consumed) (consumedTitles[entry.memberId] ??= []).push(entry.title);
  const items: Game[] = inputs.items.map(item => ({ id: item.id, title: item.title, contributorId: item.ownerId, cover: '', mediaType: inputs.mediaType,
    ...(inputs.mediaType !== 'game' ? { creator: item.creator } : {}), platforms: item.platforms, hours: Number(item.hours), note: '', color: '#405b4e' }));
  const picks = communalShelfIds({ participants: inputs.participants, items, perMember: inputs.perMember, mediaType: inputs.mediaType,
    consumedTitles, recentPairings: inputs.history, historyRounds: inputs.historyRounds });
  await transaction.execute(sql`SELECT game_shelf_private.admin_replace_draw_picks(${sessionToken}, ${drawId}::uuid, ${uuidArray(picks)}::uuid[])`);
}

/**
 * Removes a member from a club (admin_remove_member, 012): their membership ends but their history
 * stays. The draws they left are re-selected in the same transaction, so they stay runnable.
 */
export async function removeAdminMember(sessionToken: string, input: { clubId: string; memberId: string }): Promise<void> {
  await sessionQuery(async transaction => {
    await assertRuntimeRole(transaction);
    const { rows: [row] } = await transaction.execute<{ result: string[] }>(sql`SELECT game_shelf_private.admin_remove_member(${sessionToken},
      ${input.clubId}::uuid, ${input.memberId}::uuid) AS result`);
    for (const drawId of row.result) await reselectAsAdmin(transaction, sessionToken, drawId);
  });
}

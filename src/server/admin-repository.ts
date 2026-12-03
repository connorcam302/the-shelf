import 'server-only';
import { sql } from 'drizzle-orm';
import { assertRuntimeRole } from './database';
import { hashInvitationToken, newInvitationToken, sessionQuery } from './club-membership';

// Every call passes the caller's verified session token. PostgreSQL re-checks the
// session and the owner-managed admin allowlist inside each function.

export type AdminClub = { id: string; name: string; createdAt: string; memberCount: number };
export type AdminMember = {
  id: string; clubId: string; displayName: string; initials: string; platforms: string[];
  role: 'organizer' | 'member'; joinedAt: string; accountId: string | null; email: string | null;
  /** For @mentions when a draw runs (023). */
  discordId: string | null;
};
export type AdminRound = {
  id: string; clubId: string; month: string; title: string; submissionDeadline: string; revealAt: string;
  maxNominations: number; status: 'open' | 'drawn' | 'archived'; participantCount: number;
  nominationCount: number; assignmentCount: number;
};
export type AdminAccount = { accountId: string; email: string; name: string; linkedMemberId: string | null };
export type AdminInvitation = {
  id: string; clubId: string; role: 'organizer' | 'member'; createdAt: string; expiresAt: string;
  acceptedBy: string | null; acceptedAt: string | null; revokedAt: string | null;
};
export type AdminSnapshot = { clubs: AdminClub[]; members: AdminMember[]; rounds: AdminRound[]; accounts: AdminAccount[]; invitations: AdminInvitation[] };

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
  return snapshot ?? { clubs: [], members: [], rounds: [], accounts: [], invitations: [] };
}

export async function createAdminMember(sessionToken: string, input: { clubId: string; displayName: string; initials: string; platforms: string[]; role: 'organizer' | 'member' }) {
  await call(sql`SELECT game_shelf_private.admin_create_member(${sessionToken}, ${input.clubId}::uuid, ${input.displayName},
    ${input.initials}, ${platformArray(input.platforms)}, ${input.role}) AS result`);
}

export async function updateAdminMember(sessionToken: string, input: { clubId: string; memberId: string; displayName: string; initials: string; platforms: string[]; role: 'organizer' | 'member' }) {
  await call(sql`SELECT game_shelf_private.admin_update_member(${sessionToken}, ${input.clubId}::uuid, ${input.memberId}::uuid,
    ${input.displayName}, ${input.initials}, ${platformArray(input.platforms)}, ${input.role}) AS result`);
}

export async function linkAdminMember(sessionToken: string, memberId: string, accountId: string | null) {
  await call(sql`SELECT game_shelf_private.admin_link_member(${sessionToken}, ${memberId}::uuid, ${accountId}) AS result`);
}

export async function setAdminDiscord(sessionToken: string, memberId: string, discordId: string | null) {
  await call(sql`SELECT game_shelf_private.admin_set_discord(${sessionToken}, ${memberId}::uuid, ${discordId}) AS result`);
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

export async function revokeAdminInvitation(sessionToken: string, invitationId: string) {
  await call(sql`SELECT game_shelf_private.admin_revoke_invitation(${sessionToken}, ${invitationId}::uuid) AS result`);
}

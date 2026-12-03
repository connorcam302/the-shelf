import { PLATFORMS } from './club-api';

// Request shapes for /api/admin. The administrator is never named in a request:
// the server passes the verified session token to PostgreSQL, which checks it.

export type AdminAction =
  | { action: 'create-member'; clubId: string; displayName: string; initials: string; platforms: string[]; role: 'organizer' | 'member' }
  | { action: 'update-member'; clubId: string; memberId: string; displayName: string; initials: string; platforms: string[]; role: 'organizer' | 'member' }
  | { action: 'link-member'; memberId: string; accountId: string | null }
  | { action: 'set-discord'; memberId: string; discordId: string | null }
  | { action: 'create-round'; clubId: string; month: string; title: string; submissionDeadline: string; revealAt: string; maxNominations: number }
  | { action: 'create-invitation'; clubId: string; role: 'organizer' | 'member'; days: number }
  | { action: 'revoke-invitation'; invitationId: string }
  | { action: 'draw'; roundId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown) => typeof value === 'string' && UUID.test(value) ? value : null;
const text = (value: unknown, max: number) => typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= max
  && !/[\x00-\x1f]/.test(value) ? value.trim() : null;
const role = (value: unknown) => value === 'organizer' || value === 'member' ? value : null;
function platforms(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 4 || new Set(value).size !== value.length) return null;
  return value.every(item => (PLATFORMS as readonly unknown[]).includes(item)) ? value as string[] : null;
}

export function parseAdminAction(value: unknown): AdminAction | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'Choose an action.';
  const body = value as Record<string, unknown>;
  switch (body.action) {
    case 'create-member': case 'update-member': {
      const clubId = id(body.clubId), memberId = id(body.memberId), displayName = text(body.displayName, 80);
      const initials = text(body.initials, 4), memberRole = role(body.role), memberPlatforms = platforms(body.platforms);
      if (!clubId || !displayName || !initials || !memberRole || !memberPlatforms || (body.action === 'update-member' && !memberId)) {
        return 'Complete the member’s name, initials, role and at least one platform.';
      }
      return body.action === 'create-member'
        ? { action: 'create-member', clubId, displayName, initials, platforms: memberPlatforms, role: memberRole }
        : { action: 'update-member', clubId, memberId: memberId!, displayName, initials, platforms: memberPlatforms, role: memberRole };
    }
    case 'link-member': {
      const memberId = id(body.memberId);
      const accountId = body.accountId === null || body.accountId === '' ? null : text(body.accountId, 255);
      if (!memberId || (body.accountId !== null && body.accountId !== '' && !accountId)) return 'Choose a member and a verified account.';
      return { action: 'link-member', memberId, accountId };
    }
    case 'set-discord': {
      const memberId = id(body.memberId);
      const raw = typeof body.discordId === 'string' ? body.discordId.trim() : body.discordId;
      const discordId = raw === null || raw === '' ? null : typeof raw === 'string' && /^[0-9]{17,20}$/.test(raw) ? raw : undefined;
      if (!memberId) return 'Choose a member.';
      if (discordId === undefined) return 'A Discord user ID is 17 to 20 digits.';
      return { action: 'set-discord', memberId, discordId };
    }
    case 'create-round': {
      const clubId = id(body.clubId), title = text(body.title, 100);
      const month = typeof body.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])-01$/.test(body.month) ? body.month : null;
      const deadline = typeof body.submissionDeadline === 'string' ? Date.parse(body.submissionDeadline) : NaN;
      const reveal = typeof body.revealAt === 'string' ? Date.parse(body.revealAt) : NaN;
      const limit = Number.isInteger(body.maxNominations) && Number(body.maxNominations) >= 1 && Number(body.maxNominations) <= 10 ? Number(body.maxNominations) : null;
      if (!clubId || !title || !month || !Number.isFinite(deadline) || !Number.isFinite(reveal) || !limit) return 'Complete the round’s title, month, dates and recommendation limit.';
      if (reveal < deadline) return 'The reveal must be at or after the submission deadline.';
      return { action: 'create-round', clubId, title, month, submissionDeadline: new Date(deadline).toISOString(), revealAt: new Date(reveal).toISOString(), maxNominations: limit };
    }
    case 'create-invitation': {
      const clubId = id(body.clubId), invitationRole = role(body.role ?? 'member');
      const days = body.days === undefined ? 7 : Number.isInteger(body.days) && Number(body.days) >= 1 && Number(body.days) <= 30 ? Number(body.days) : null;
      if (!clubId || !invitationRole || !days) return 'Choose a club, a role and 1–30 days.';
      return { action: 'create-invitation', clubId, role: invitationRole, days };
    }
    case 'revoke-invitation': {
      const invitationId = id(body.invitationId);
      return invitationId ? { action: 'revoke-invitation', invitationId } : 'That invitation is unavailable.';
    }
    case 'draw': {
      const roundId = id(body.roundId);
      return roundId ? { action: 'draw', roundId } : 'Choose a round.';
    }
    default:
      return 'Choose an action.';
  }
}

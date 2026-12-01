import { parseAdminAction, type AdminAction } from '@/lib/admin-api';
import { invitationLink } from '@/lib/club-api';
import { getSiteOrigin } from '@/lib/auth/config';
import { createAdminInvitation, createAdminMember, createAdminMemberInvitation, createAdminRound, getAdminSnapshot, linkAdminMember,
  removeAdminMember, restoreAdminMember, revokeAdminInvitation, updateAdminMember } from '@/server/admin-repository';
import { getAdminAccess, getClubAccess } from '@/server/club-access';
import { ClubDataError, drawType } from '@/server/club-repository';
import { errorResponse, json, readJson, sameOriginJson } from '@/server/member-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const denied = () => json({ error: 'Administrator access is required.' }, 403);

function adminError(error: unknown): Response {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  // Messages raised by the admin functions themselves are safe to show.
  if (code === 'P0002' && message) return json({ error: message }, 404);
  if (code === '23514' && message && ['A club must keep at least one organizer.', 'Finish the open round’s draw before opening another.', 'Invitations last between 1 and 30 days.',
    'You can’t remove yourself from the club.', 'The communal shelf is closed for this draw.',
    'They are already a current member of this club.', 'They already have a linked Google account.'].includes(message)) {
    return json({ error: message }, 409);
  }
  if (code === '23505') return json({ error: message === 'That Google account is already linked to another member.' ? message : 'That round month or account link already exists.' }, 409);
  if (code === '23503') return json({ error: 'The selected club or member is unavailable.' }, 400);
  return errorResponse(error);
}

async function perform(sessionToken: string, action: AdminAction): Promise<{ invitationUrl?: string; linked?: boolean } | Response> {
  switch (action.action) {
    case 'create-member': await createAdminMember(sessionToken, action); break;
    case 'update-member': await updateAdminMember(sessionToken, action); break;
    case 'link-member': await linkAdminMember(sessionToken, action.memberId, action.accountId); break;
    case 'remove-member': await removeAdminMember(sessionToken, action); break;
    case 'restore-member': return { linked: await restoreAdminMember(sessionToken, action) };
    case 'create-round': await createAdminRound(sessionToken, action); break;
    case 'revoke-invitation': await revokeAdminInvitation(sessionToken, action.invitationId); break;
    case 'create-invitation': {
      const origin = getSiteOrigin();
      if (!origin) throw new ClubDataError('The site address isn’t configured.', 503);
      return { invitationUrl: invitationLink(origin, await createAdminInvitation(sessionToken, action)) };
    }
    case 'create-member-invitation': {
      const origin = getSiteOrigin();
      if (!origin) throw new ClubDataError('The site address isn’t configured.', 503);
      return { invitationUrl: invitationLink(origin, await createAdminMemberInvitation(sessionToken, action)) };
    }
    case 'draw': {
      // Draws run as the administrator's own organizer membership, under row security.
      const access = await getClubAccess();
      if (access.kind !== 'member') return json({ error: 'Link your account to an organizer in this club to run its draw.' }, 403);
      try { await drawType(access.memberId, 'game', action.roundId); }
      catch (error) {
        if (error instanceof Error && !(error instanceof ClubDataError) && !('code' in error)) throw new ClubDataError(error.message, 409);
        throw error;
      }
      break;
    }
  }
  return {};
}

export async function GET() {
  const admin = await getAdminAccess();
  if (!admin) return denied();
  try { return json({ snapshot: await getAdminSnapshot(admin.sessionToken) }); }
  catch (error) { return adminError(error); }
}

export async function POST(request: Request) {
  const blocked = sameOriginJson(request);
  if (blocked) return blocked;
  const admin = await getAdminAccess();
  if (!admin) return denied();
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const action = parseAdminAction(body);
  if (typeof action === 'string') return json({ error: action }, 400);
  try {
    const result = await perform(admin.sessionToken, action);
    if (result instanceof Response) return result;
    return json({ ...result, snapshot: await getAdminSnapshot(admin.sessionToken) });
  } catch (error) { return adminError(error); }
}

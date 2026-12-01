import { PLATFORMS } from '@/lib/club-api';
import { getVerifiedSession } from '@/lib/auth/server';
import { isAuthRequired } from '@/lib/auth/config';
import { acceptInvitation } from '@/server/club-membership';
import { errorResponse, json, readJson, sameOriginJson } from '@/server/member-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const messages = {
  accepted: 'Welcome to the club.',
  already_member: 'You’re already a member of this club.',
  unauthenticated: 'Sign in with Google to accept this invitation.',
  invalid: 'This invitation link isn’t valid. Ask the organizer for a new one.',
  expired: 'This invitation has expired. Ask the organizer for a new one.',
  used: 'This invitation has already been used. Ask the organizer for a new one.',
  wrong_account: 'This link is for another club member’s account. Sign in with the Google account you used before, or ask an administrator for help.',
} as const;

export async function POST(request: Request) {
  const blocked = sameOriginJson(request);
  if (blocked) return blocked;
  if (!isAuthRequired()) return json({ error: 'Invitations need Google sign-in, which isn’t configured in this preview.' }, 404);
  const session = await getVerifiedSession();
  if (!session) return json({ status: 'unauthenticated', error: messages.unauthenticated }, 401);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const { token, platforms = ['PC'] } = (body ?? {}) as { token?: unknown; platforms?: unknown };
  if (!Array.isArray(platforms) || !platforms.length || platforms.length > 4 || new Set(platforms).size !== platforms.length
    || platforms.some(platform => !(PLATFORMS as readonly unknown[]).includes(platform))) {
    return json({ error: 'Choose the platforms you can play on.' }, 400);
  }
  try {
    // The identity comes from the session token, checked again inside PostgreSQL.
    const status = await acceptInvitation(session.sessionToken, typeof token === 'string' ? token : '', platforms as string[]);
    const ok = status === 'accepted' || status === 'already_member';
    return json(ok ? { status, message: messages[status] } : { status, error: messages[status] },
      ok ? 200 : status === 'unauthenticated' ? 401 : status === 'invalid' ? 404 : status === 'wrong_account' ? 409 : 410);
  } catch (error) { return errorResponse(error); }
}

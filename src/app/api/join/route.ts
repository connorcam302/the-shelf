import { normalizeJoinCode, PLATFORMS } from '@/lib/club-api';
import { getVerifiedSession } from '@/lib/auth/server';
import { isAuthRequired } from '@/lib/auth/config';
import { joinClub } from '@/server/club-membership';
import { errorResponse, json, readJson, sameOriginJson } from '@/server/member-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const messages = {
  joined: 'Welcome to the club.',
  already_member: 'You’re already a member of this club.',
  in_other_club: 'This account is already in another club. Each account belongs to one club for now.',
  unauthenticated: 'Sign in with Google to join a club.',
  invalid: 'That join code doesn’t match a club. Check it with the organizer; they may have made a new one.',
} as const;

export async function POST(request: Request) {
  const blocked = sameOriginJson(request);
  if (blocked) return blocked;
  if (!isAuthRequired()) return json({ error: 'Joining needs Google sign-in, which isn’t configured in this preview.' }, 404);
  const session = await getVerifiedSession();
  if (!session) return json({ status: 'unauthenticated', error: messages.unauthenticated }, 401);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const { code, platforms = ['PC'] } = (body ?? {}) as { code?: unknown; platforms?: unknown };
  if (!Array.isArray(platforms) || !platforms.length || platforms.length > 4 || new Set(platforms).size !== platforms.length
    || platforms.some(platform => !(PLATFORMS as readonly unknown[]).includes(platform))) {
    return json({ error: 'Choose the platforms you can play on.' }, 400);
  }
  const joinCode = normalizeJoinCode(code);
  if (!joinCode) return json({ status: 'invalid', error: messages.invalid }, 404);
  try {
    // The identity comes from the session token, checked again inside PostgreSQL.
    const status = await joinClub(session.sessionToken, joinCode, platforms as string[]);
    const ok = status === 'joined' || status === 'already_member';
    return json(ok ? { status, message: messages[status] } : { status, error: messages[status] },
      ok ? 200 : status === 'unauthenticated' ? 401 : status === 'invalid' ? 404 : 409);
  } catch (error) { return errorResponse(error); }
}

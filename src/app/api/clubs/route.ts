import { PLATFORMS } from '@/lib/club-api';
import { getVerifiedSession } from '@/lib/auth/server';
import { isAuthRequired } from '@/lib/auth/config';
import { createClub } from '@/server/club-membership';
import { errorResponse, json, readJson, sameOriginJson } from '@/server/member-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const messages = {
  created: 'Your club is ready.',
  already_member: 'You’re already in a club.',
  unauthenticated: 'Sign in with Google to start a club.',
  invalid_name: 'Give the club a name of up to 100 characters.',
} as const;

/** Starts a club for someone signed in who isn't in one; they become its organizer. */
export async function POST(request: Request) {
  const blocked = sameOriginJson(request);
  if (blocked) return blocked;
  if (!isAuthRequired()) return json({ error: 'Starting a club needs Google sign-in, which isn’t configured in this preview.' }, 404);
  const session = await getVerifiedSession();
  if (!session) return json({ status: 'unauthenticated', error: messages.unauthenticated }, 401);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const { name, platforms = ['PC'] } = (body ?? {}) as { name?: unknown; platforms?: unknown };
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) return json({ status: 'invalid_name', error: messages.invalid_name }, 400);
  if (!Array.isArray(platforms) || !platforms.length || platforms.length > 4 || new Set(platforms).size !== platforms.length
    || platforms.some(platform => !(PLATFORMS as readonly unknown[]).includes(platform))) {
    return json({ error: 'Choose the platforms you can play on.' }, 400);
  }
  try {
    // The person comes from the session token, checked again inside PostgreSQL.
    const status = await createClub(session.sessionToken, name, platforms as string[]);
    return status === 'created' ? json({ status, message: messages[status] }, 201)
      : json({ status, error: messages[status] }, status === 'unauthenticated' ? 401 : status === 'invalid_name' ? 400 : 409);
  } catch (error) { return errorResponse(error); }
}

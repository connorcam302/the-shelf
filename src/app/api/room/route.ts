import { isAuthRequired } from '@/lib/auth/config';
import { getVerifiedSession } from '@/lib/auth/server';
import { checkRoomDesign } from '@/lib/room-design';
import { saveSessionRoom } from '@/server/session-room';
import { errorResponse, json, readJson, sameOriginJson } from '@/server/member-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Saves the signed-in person's room, for people who aren't in a club yet (members save through
 * /api/club, which returns the club snapshot). The account comes from the verified session only.
 */
export async function POST(request: Request) {
  const blocked = sameOriginJson(request);
  if (blocked) return blocked;
  if (!isAuthRequired()) return json({ error: 'Rooms are saved on this device in the preview.' }, 404);
  const session = await getVerifiedSession();
  if (!session) return json({ error: 'Sign in to save your room.' }, 401);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const design = checkRoomDesign((body as { design?: unknown } | null)?.design);
  if (typeof design === 'string') return json({ error: design }, 400);
  try {
    if (!await saveSessionRoom(session.sessionToken, design)) return json({ error: 'Sign in to save your room.' }, 401);
    return json({ design });
  } catch (error) { return errorResponse(error); }
}

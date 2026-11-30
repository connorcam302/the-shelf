import type { NextRequest } from 'next/server';
import { parseHistoryCursor } from '@/lib/history';
import { getClubHistory } from '@/server/club-history';
import { clubMember } from '@/server/club-actor';
import { errorResponse, json } from '@/server/member-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Past months for the signed-in member's club, newest first, one page at a time.
 * `?before=YYYY-MM` loads the rounds before that month. The actor comes from the session only.
 */
export async function GET(request: NextRequest) {
  const actor = await clubMember();
  if (actor instanceof Response) return actor;
  const raw = request.nextUrl.searchParams.get('before');
  const before = parseHistoryCursor(raw);
  if (raw && !before) return json({ error: 'Choose a month as YYYY-MM.' }, 400);
  try { return json({ history: await getClubHistory(actor.memberId, { before }) }); }
  catch (error) { return errorResponse(error); }
}

import { IgdbError, searchGames } from '@/lib/igdb';
import { getClubAccess } from '@/server/club-access';

export async function GET(request: Request) {
  // Members only (or the unconfigured preview), so signed-in outsiders can't spend the IGDB quota.
  const access = await getClubAccess();
  if (access.kind === 'anonymous') return Response.json({ error: 'Sign in to search for games.' }, { status: 401 });
  if (access.kind !== 'member' && access.kind !== 'preview') return Response.json({ error: 'Game search is for club members.' }, { status: 403 });
  const query = new URL(request.url).searchParams.get('q')?.trim() || '';
  if (query.length < 2 || query.length > 100 || /[\x00-\x1f]/.test(query)) {
    return Response.json({ error: 'Enter a game name between 2 and 100 characters.' }, { status: 400 });
  }
  try { return Response.json({ games: await searchGames(query) }); }
  catch (error) {
    return Response.json({ error: error instanceof IgdbError ? error.message : 'Game search is unavailable. Try again or enter your game manually.' }, { status: error instanceof IgdbError ? error.status : 502 });
  }
}

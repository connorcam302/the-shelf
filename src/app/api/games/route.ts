import { IgdbError, searchGames } from '@/lib/igdb';
import { isAuthRequired } from '@/lib/auth/config';
import { getAuthUser } from '@/lib/auth/server';

export async function GET(request: Request) {
  if (isAuthRequired() && !await getAuthUser()) return Response.json({ error: 'Sign in to search for games.' }, { status: 401 });
  const query = new URL(request.url).searchParams.get('q')?.trim() || '';
  if (query.length < 2 || query.length > 100 || /[\x00-\x1f]/.test(query)) {
    return Response.json({ error: 'Enter a game name between 2 and 100 characters.' }, { status: 400 });
  }
  try { return Response.json({ games: await searchGames(query) }); }
  catch (error) {
    return Response.json({ error: error instanceof IgdbError ? error.message : 'Game search is unavailable. Try again or enter your game manually.' }, { status: error instanceof IgdbError ? error.status : 502 });
  }
}

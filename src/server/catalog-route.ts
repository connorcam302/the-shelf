import { isAuthRequired } from '@/lib/auth/config';
import { getAuthUser } from '@/lib/auth/server';
import { CatalogError } from '@/lib/catalog';

type CatalogRoute<Id> = {
  /** "film" or "album", for messages. */
  noun: string;
  search: (query: string) => Promise<unknown>;
  /** Parses `?id=`, or returns null when it is malformed. */
  parseId: (value: string) => Id | null;
  details: (id: Id) => Promise<unknown>;
};

/** `GET ?q=` searches the catalogue; `GET ?id=` fetches one result's details. Signed-in members only when auth is required. */
export function catalogRoute<Id>({ noun, search, parseId, details }: CatalogRoute<Id>) {
  const unavailable = `${noun[0].toUpperCase()}${noun.slice(1)} search is unavailable. Try again or enter your ${noun} manually.`;
  return async function GET(request: Request) {
    if (isAuthRequired() && !await getAuthUser()) return Response.json({ error: `Sign in to search for ${noun}s.` }, { status: 401 });
    const params = new URL(request.url).searchParams;
    try {
      const rawId = params.get('id');
      if (rawId !== null) {
        const id = parseId(rawId.trim());
        if (id === null) return Response.json({ error: `Choose a ${noun} from the search results.` }, { status: 400 });
        return Response.json({ details: await details(id) });
      }
      const query = params.get('q')?.trim() || '';
      if (query.length < 2 || query.length > 100 || /[\x00-\x1f]/.test(query)) {
        return Response.json({ error: `Enter a ${noun} name between 2 and 100 characters.` }, { status: 400 });
      }
      return Response.json({ results: await search(query) });
    } catch (error) {
      return Response.json({ error: error instanceof CatalogError ? error.message : unavailable }, { status: error instanceof CatalogError ? error.status : 502 });
    }
  };
}

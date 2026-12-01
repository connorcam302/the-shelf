import { CatalogError, TtlCache, clip, requestSpacer, yearOf } from './catalog';
import type { FilmDetails, FilmSearchResult } from './catalog-types';

const API = 'https://api.themoviedb.org/3';
const searches = new TtlCache<FilmSearchResult[]>(5 * 60_000);
const details = new TtlCache<FilmDetails>(60 * 60_000);
// TMDB allows around 50 requests a second; stay well under it.
const spaceRequest = requestSpacer(100, 2000, 'Film search is busy. Try again in a moment.');

const poster = (path: unknown, size: 'w185' | 'w500') =>
  typeof path === 'string' && /^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(path) ? `https://image.tmdb.org/t/p/${size}${path}` : '';

async function tmdb(path: string, params: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const token = process.env.TMDB_READ_ACCESS_TOKEN?.trim();
  if (!token) throw new CatalogError('Film search is not connected yet. You can still enter a film manually.', 503);
  const url = new URL(`${API}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  await spaceRequest();
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    cache: 'no-store', signal: AbortSignal.timeout(10000),
  });
  if (response.status === 404) throw new CatalogError('That film is no longer on TMDB. Search again or enter it manually.', 404);
  if (response.status === 429) throw new CatalogError('Film search is busy. Try again in a moment.', 429);
  if (response.status === 401) throw new CatalogError('Film search could not connect. Please try again later.');
  if (!response.ok) throw new CatalogError('Film search is unavailable. Try again or enter your film manually.');
  const data = await response.json();
  if (typeof data !== 'object' || data === null) throw new CatalogError('Film search returned an unexpected response. Please try again.');
  return data;
}

const toResult = (film: Record<string, unknown>): FilmSearchResult => ({
  id: film.id as number, title: clip(film.title as string), year: yearOf(film.release_date),
  thumbnail: poster(film.poster_path, 'w185'), url: `https://www.themoviedb.org/movie/${film.id}`,
});
const isFilm = (film: unknown): film is Record<string, unknown> => typeof film === 'object' && film !== null
  && Number.isSafeInteger((film as Record<string, unknown>).id) && (film as Record<string, unknown>).id as number > 0
  && typeof (film as Record<string, unknown>).title === 'string' && ((film as Record<string, unknown>).title as string).trim() !== '';

export async function searchFilms(query: string): Promise<FilmSearchResult[]> {
  const key = query.toLowerCase();
  const saved = searches.get(key);
  if (saved) return saved;
  const data = await tmdb('/search/movie', { query, include_adult: 'false', page: '1' });
  if (!Array.isArray(data.results)) throw new CatalogError('Film search returned an unexpected response. Please try again.');
  const films = data.results.filter(isFilm).slice(0, 10).map(toResult);
  searches.set(key, films);
  return films;
}

/** The director, runtime and poster for one film. */
export async function filmDetails(id: number): Promise<FilmDetails> {
  const saved = details.get(String(id));
  if (saved) return saved;
  const film = await tmdb(`/movie/${id}`, { append_to_response: 'credits' });
  if (!isFilm(film)) throw new CatalogError('Film search returned an unexpected response. Please try again.');
  const crew = (film.credits as { crew?: unknown } | undefined)?.crew;
  const directors = Array.isArray(crew) ? [...new Set(crew
    .filter(person => person?.job === 'Director' && typeof person.name === 'string' && person.name.trim())
    .map(person => (person.name as string).trim()))] : [];
  const runtime = film.runtime;
  const result: FilmDetails = {
    ...toResult(film), creator: clip(directors.join(', ')), cover: poster(film.poster_path, 'w500'),
    ...(typeof runtime === 'number' && Number.isInteger(runtime) && runtime > 0 && runtime <= 1500 ? { minutes: runtime } : {}),
  };
  details.set(String(id), result);
  return result;
}

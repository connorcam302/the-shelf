import packageJson from '../../package.json';
import { CatalogError, TtlCache, clip, requestSpacer, yearOf } from './catalog';
import type { AlbumDetails, AlbumSearchResult } from './catalog-types';

const API = 'https://musicbrainz.org/ws/2';
const COVERS = 'https://coverartarchive.org/release-group';
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const searches = new TtlCache<AlbumSearchResult[]>(5 * 60_000);
const details = new TtlCache<AlbumDetails>(60 * 60_000);
// MusicBrainz allows one request a second per client; a little slack avoids its 503s.
const spaceRequest = requestSpacer(1100, 3500, 'Album search is busy. Try again in a moment.');

/** MusicBrainz asks every client to say who it is and how to reach whoever runs it. */
function userAgent() {
  const contact = process.env.MUSICBRAINZ_CONTACT?.trim();
  if (!contact) throw new CatalogError('Album search is not connected yet. You can still enter an album manually.', 503);
  return `TheShelf/${packageJson.version} ( ${contact} )`;
}

/** Escapes Lucene syntax so a member's search is read as plain words. */
export const luceneEscape = (text: string) => text.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1');

async function musicbrainz(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const agent = userAgent();
  const url = new URL(`${API}${path}`);
  for (const [key, value] of Object.entries({ ...params, fmt: 'json' })) url.searchParams.set(key, value);
  const request = async () => {
    await spaceRequest();
    return fetch(url, { headers: { 'User-Agent': agent, Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(10000) });
  };
  let response = await request();
  // MusicBrainz answers 503 when a client goes over its rate limit, which other software on the
  // same server's address can cause too. One retry, in the next free slot, usually gets through.
  if (response.status === 503) response = await request();
  if (response.status === 404) throw new CatalogError('That album is no longer on MusicBrainz. Search again or enter it manually.', 404);
  if (response.status === 503 || response.status === 429) throw new CatalogError('Album search is busy. Try again in a moment.', 429);
  if (!response.ok) throw new CatalogError('Album search is unavailable. Try again or enter your album manually.');
  const data = await response.json();
  if (typeof data !== 'object' || data === null) throw new CatalogError('Album search returned an unexpected response. Please try again.');
  return data;
}

type Credit = { name?: unknown; joinphrase?: unknown };
const artistOf = (credits: unknown) => Array.isArray(credits)
  ? clip(credits.map((credit: Credit) => `${typeof credit.name === 'string' ? credit.name : ''}${typeof credit.joinphrase === 'string' ? credit.joinphrase : ''}`).join('').trim())
  : '';
const isGroup = (group: unknown): group is Record<string, unknown> => typeof group === 'object' && group !== null
  && typeof (group as Record<string, unknown>).id === 'string' && MBID.test((group as Record<string, unknown>).id as string)
  && typeof (group as Record<string, unknown>).title === 'string' && ((group as Record<string, unknown>).title as string).trim() !== '';

function toResult(group: Record<string, unknown>): AlbumSearchResult {
  const id = group.id as string;
  const types = [group['primary-type'], ...(Array.isArray(group['secondary-types']) ? group['secondary-types'] : [])]
    .filter((type): type is string => typeof type === 'string' && type.trim() !== '');
  return {
    id, title: clip(group.title as string), creator: artistOf(group['artist-credit']), year: yearOf(group['first-release-date']),
    kind: types.join(' · ') || 'Album', thumbnail: `${COVERS}/${id}/front-250`, url: `https://musicbrainz.org/release-group/${id}`,
  };
}

export async function searchAlbums(query: string): Promise<AlbumSearchResult[]> {
  const key = query.toLowerCase();
  const saved = searches.get(key);
  if (saved) return saved;
  // Unfielded words match the title and the artist, so "ok computer radiohead" finds it.
  const data = await musicbrainz('/release-group/', { query: `(${luceneEscape(query)}) AND primarytype:(album OR ep)`, limit: '10' });
  if (!Array.isArray(data['release-groups'])) throw new CatalogError('Album search returned an unexpected response. Please try again.');
  const albums = data['release-groups'].filter(isGroup).map(toResult);
  searches.set(key, albums);
  return albums;
}

type Release = { id?: unknown; status?: unknown; date?: unknown };
/** A sort key that puts a full date before a partial one in the same year or month: 1997-05-21 < 1997-05 < 1997. */
const dateKey = (date: unknown) => typeof date === 'string' && /^\d{4}/.test(date) ? `${date}~` : '9999~';

/** The earliest official release, which stands for the album's original running order. */
function representativeRelease(releases: unknown): string | undefined {
  if (!Array.isArray(releases)) return undefined;
  const valid = releases.filter((release: Release) => typeof release.id === 'string' && MBID.test(release.id));
  const rank = (release: Release) => [release.status === 'Official' ? 0 : 1, dateKey(release.date)] as const;
  return valid.sort((a, b) => {
    const [ra, rb] = [rank(a), rank(b)];
    return ra[0] - rb[0] || ra[1].localeCompare(rb[1]);
  })[0]?.id as string | undefined;
}

/** The total length in minutes, only when every track lists one. */
function releaseMinutes(release: Record<string, unknown>): number | undefined {
  const tracks = Array.isArray(release.media) ? release.media.flatMap((medium: { tracks?: unknown }) => Array.isArray(medium.tracks) ? medium.tracks : []) : [];
  if (!tracks.length) return undefined;
  let total = 0;
  for (const track of tracks) {
    const length = track?.length ?? track?.recording?.length;
    if (typeof length !== 'number' || !(length > 0)) return undefined;
    total += length;
  }
  const minutes = Math.round(total / 60000);
  return minutes >= 1 && minutes <= 1500 ? minutes : undefined;
}

/** Whether the Cover Art Archive has a front cover for this release group. */
async function hasCover(id: string, agent: string): Promise<boolean> {
  try {
    const response = await fetch(`${COVERS}/${id}`, { headers: { 'User-Agent': agent, Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!response.ok) return false;
    const data = await response.json();
    return Array.isArray(data?.images) && data.images.some((image: { front?: unknown }) => image?.front === true);
  } catch { return false; }
}

/** The artist, cover and length for one release group. */
export async function albumDetails(id: string): Promise<AlbumDetails> {
  const mbid = id.toLowerCase();
  if (!MBID.test(mbid)) throw new CatalogError('Choose an album from the search results.', 400);
  const saved = details.get(mbid);
  if (saved) return saved;
  const agent = userAgent();
  const [group, coverExists] = await Promise.all([
    musicbrainz(`/release-group/${mbid}`, { inc: 'artist-credits+releases' }),
    hasCover(mbid, agent),
  ]);
  if (!isGroup(group)) throw new CatalogError('Album search returned an unexpected response. Please try again.');
  const releaseId = representativeRelease(group.releases);
  let minutes: number | undefined, lengthFailed = false;
  if (releaseId) {
    // The length is a nicety: the form still works if this lookup fails.
    try { minutes = releaseMinutes(await musicbrainz(`/release/${releaseId}`, { inc: 'recordings' })); }
    catch { lengthFailed = true; }
  }
  const result: AlbumDetails = { ...toResult(group), cover: coverExists ? `${COVERS}/${mbid}/front-500` : '', ...(minutes ? { minutes } : {}) };
  // Keep a failed length lookup out of the cache, so choosing the album again can fill it in.
  if (!lengthFailed) details.set(mbid, result);
  return result;
}

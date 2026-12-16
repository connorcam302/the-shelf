// Fetching catalogue cover art (IGDB, TMDB, Cover Art Archive) so the server can keep its own copy.
// Free of Next.js and database imports, so the app, the owner-run backfill and tests share it.
import { ARTWORK_MAX_BYTES, ArtworkError, readBodyWithLimit, sniffArtworkType, type ArtworkType } from './artwork';

/** The catalogue cover URLs the app stores. Anything else (uploads, data URIs, sample covers) is left alone. */
const REMOTE_COVERS = [
  /^https:\/\/images\.igdb\.com\/igdb\/image\/upload\/t_[a-z0-9_]+\/[A-Za-z0-9_-]+\.(jpg|png|webp)$/,
  /^https:\/\/image\.tmdb\.org\/t\/p\/[a-z0-9]+\/[A-Za-z0-9_-]+\.(jpg|png|webp)$/,
  /^https:\/\/coverartarchive\.org\/release-group\/[0-9a-f-]{36}\/front(-\d+)?$/,
];

export const isRemoteCover = (url: string) => REMOTE_COVERS.some(pattern => pattern.test(url));

// Cover Art Archive answers with a redirect to archive.org, which redirects again to one of its
// download servers (ia800…, dn7…). Every hop must stay on these hosts, over HTTPS.
const ALLOWED_HOSTS = ['images.igdb.com', 'image.tmdb.org', 'coverartarchive.org', 'archive.org'];
const allowedHop = (url: URL) => url.protocol === 'https:' && !url.username && !url.password && (url.port === '' || url.port === '443')
  && (ALLOWED_HOSTS.includes(url.hostname) || url.hostname.endsWith('.archive.org'));

const MAX_REDIRECTS = 4;

export type RemoteCoverOptions = { fetch?: typeof fetch; timeoutMs?: number };

/**
 * Downloads a catalogue cover, following redirects by hand so each hop is checked. At most
 * ARTWORK_MAX_BYTES are read, and the bytes must be a JPEG, PNG or WebP image.
 */
export async function fetchRemoteCover(source: string, { fetch: fetcher = fetch, timeoutMs = 20_000 }: RemoteCoverOptions = {}): Promise<{ bytes: Uint8Array; type: ArtworkType }> {
  if (!isRemoteCover(source)) throw new ArtworkError('That cover isn’t from a catalogue the shelf stores.', 400);
  const signal = AbortSignal.timeout(timeoutMs);
  let url = new URL(source);
  for (let hop = 0; ; hop += 1) {
    if (!allowedHop(url)) throw new ArtworkError('The cover redirected somewhere unexpected.', 502);
    const response = await fetcher(url, { redirect: 'manual', signal, headers: { Accept: 'image/webp,image/png,image/jpeg' } });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get('location');
      if (!location || hop >= MAX_REDIRECTS) throw new ArtworkError('The cover redirected too many times.', 502);
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ArtworkError(`The cover could not be downloaded (${response.status}).`, response.status === 404 ? 404 : 502);
    }
    const bytes = await readBodyWithLimit(response.body, ARTWORK_MAX_BYTES);
    const type = sniffArtworkType(bytes);
    if (!type) throw new ArtworkError('The cover wasn’t a JPG, PNG or WebP image.', 415);
    return { bytes, type };
  }
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { ARTWORK_MAX_BYTES } from './artwork';
import { fetchRemoteCover, isRemoteCover } from './remote-cover';

const IGDB = 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1wyy.jpg';
const TMDB = 'https://image.tmdb.org/t/p/w500/pEzNVQfdzYDzVK0XqxERIw2x2se.jpg';
const CAA = 'https://coverartarchive.org/release-group/041e3a5d-6441-4b82-bbc5-554bc8c09f82/front-500';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);

const image = (bytes: Uint8Array = JPEG) => new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
const redirect = (location: string, status = 302) => new Response(null, { status, headers: { Location: location } });

/** A fetch that answers from a table of URLs and records what was asked for. */
function fakeFetch(routes: Record<string, () => Response>) {
  const requested: string[] = [];
  const fetcher = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = String(input);
    requested.push(url);
    assert.equal(init?.redirect, 'manual', 'redirects are followed by hand');
    const route = routes[url];
    return route ? route() : new Response('missing', { status: 404 });
  }) as typeof fetch;
  return { fetcher, requested };
}

test('only catalogue cover URLs are stored', () => {
  for (const url of [IGDB, TMDB, CAA, `${CAA.replace('-500', '')}`]) assert.equal(isRemoteCover(url), true, url);
  for (const url of ['', '/covers/abzu.jpg', `/api/artwork/${'a'.repeat(64)}/display.webp`, 'data:image/png;base64,AAAA',
    'http://image.tmdb.org/t/p/w500/a.jpg', 'https://image.tmdb.org.evil.test/t/p/w500/a.jpg', 'https://images.igdb.com/igdb/image/upload/t_cover_big/../../x.jpg',
    'https://coverartarchive.org/release/041e3a5d-6441-4b82-bbc5-554bc8c09f82/front', 'https://archive.org/download/x/y.jpg']) {
    assert.equal(isRemoteCover(url), false, url);
  }
});

test('downloads a cover directly', async () => {
  const { fetcher } = fakeFetch({ [TMDB]: () => image() });
  const { bytes, type } = await fetchRemoteCover(TMDB, { fetch: fetcher });
  assert.equal(type, 'image/jpeg');
  assert.deepEqual([...bytes], [...JPEG]);
});

test('follows Cover Art Archive redirects to archive.org download servers', async () => {
  const archive = 'https://archive.org/download/mbid-1/mbid-1-2_thumb500.jpg';
  const server = 'https://dn710009.ca.archive.org/0/items/mbid-1/mbid-1-2_thumb500.jpg';
  const { fetcher, requested } = fakeFetch({ [CAA]: () => redirect(archive, 307), [archive]: () => redirect(server), [server]: () => image() });
  assert.equal((await fetchRemoteCover(CAA, { fetch: fetcher })).type, 'image/jpeg');
  assert.deepEqual(requested, [CAA, archive, server]);
});

test('refuses redirects off the catalogue hosts, to plain HTTP or other ports', async () => {
  for (const target of ['https://example.com/cover.jpg', 'http://archive.org/download/x.jpg', 'https://archive.org.evil.test/x.jpg',
    'https://archive.org:8443/x.jpg', 'https://user:pass@archive.org/x.jpg', 'http://169.254.169.254/latest/meta-data']) {
    const { fetcher, requested } = fakeFetch({ [CAA]: () => redirect(target), [target]: () => image() });
    await assert.rejects(fetchRemoteCover(CAA, { fetch: fetcher }), /redirected somewhere unexpected/, target);
    assert.deepEqual(requested, [CAA], `${target} is never requested`);
  }
});

test('gives up after too many redirects', async () => {
  const hop = (n: number) => `https://archive.org/download/loop-${n}.jpg`;
  const routes: Record<string, () => Response> = { [CAA]: () => redirect(hop(0)) };
  for (let n = 0; n < 10; n += 1) routes[hop(n)] = () => redirect(hop(n + 1));
  await assert.rejects(fetchRemoteCover(CAA, { fetch: fakeFetch(routes).fetcher }), /too many times/);
});

test('refuses anything that is not a cover image', async () => {
  await assert.rejects(fetchRemoteCover('https://example.com/a.jpg'), /isn’t from a catalogue/);
  await assert.rejects(fetchRemoteCover(TMDB, { fetch: fakeFetch({}).fetcher }), /could not be downloaded \(404\)/);
  await assert.rejects(fetchRemoteCover(TMDB, { fetch: fakeFetch({ [TMDB]: () => image(new TextEncoder().encode('<html>')) }).fetcher }), /JPG, PNG or WebP/);
  const huge = new Uint8Array(ARTWORK_MAX_BYTES + 1);
  huge.set(JPEG);
  await assert.rejects(fetchRemoteCover(TMDB, { fetch: fakeFetch({ [TMDB]: () => image(huge) }).fetcher }), /smaller than 2 MB/);
});

test('stops a download that takes too long', async () => {
  const fetcher = ((_: URL, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
  })) as typeof fetch;
  await assert.rejects(fetchRemoteCover(IGDB, { fetch: fetcher, timeoutMs: 20 }), /timeout|aborted/i);
});

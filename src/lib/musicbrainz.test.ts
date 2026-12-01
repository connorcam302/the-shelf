import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CatalogError } from './catalog';
import { albumDetails, luceneEscape, searchAlbums } from './musicbrainz';

const OK_COMPUTER = 'b1392450-e666-3926-a536-22c65f834433';
const FIRST_PRESSING = '1834eae1-741b-3c03-9ca5-0df3decb43ea';
const LATER_PRESSING = '425d8db9-88a3-31e2-bd23-b1a967626dd5';
const YEAR_ONLY = '3c8cbdc8-555f-3987-8f03-6baf9488d1b0';
const NO_COVER = '9e2fbd1c-7f43-4a1e-8b58-9e1b6a3c0f11';

test('search words are escaped so Lucene syntax is read as plain text', () => {
  assert.equal(luceneEscape('AC/DC: Back in Black (Live)'), 'AC\\/DC\\: Back in Black \\(Live\\)');
  assert.equal(luceneEscape('a && b || !c'), 'a \\&\\& b \\|\\| \\!c');
});

test('MusicBrainz identifies the app, normalizes and caches results, and details fill artist, cover and length', async () => {
  const originalFetch = globalThis.fetch;
  const originalContact = process.env.MUSICBRAINZ_CONTACT;
  const requests: { url: URL; init?: RequestInit }[] = [];
  try {
    delete process.env.MUSICBRAINZ_CONTACT;
    await assert.rejects(searchAlbums('Missing contact'), (error: unknown) => error instanceof CatalogError && error.status === 503);
    process.env.MUSICBRAINZ_CONTACT = 'https://shelf.example/about';
    globalThis.fetch = async (url, init) => {
      const target = new URL(String(url));
      requests.push({ url: target, init });
      if (target.hostname === 'coverartarchive.org') return target.pathname.endsWith(OK_COMPUTER)
        ? Response.json({ images: [{ front: false }, { front: true }] }) : new Response(null, { status: 404 });
      if (target.pathname === '/ws/2/release-group/') return Response.json({ 'release-groups': [
        { id: OK_COMPUTER, title: 'OK Computer', 'primary-type': 'Album', 'first-release-date': '1997-05-21', 'artist-credit': [{ name: 'Radiohead', joinphrase: '' }] },
        { id: NO_COVER, title: 'Collab', 'primary-type': 'EP', 'secondary-types': ['Live'], 'artist-credit': [{ name: 'A', joinphrase: ' & ' }, { name: 'B' }] },
        { id: 'not-an-mbid', title: 'Invalid' },
      ] });
      if (target.pathname === `/ws/2/release-group/${OK_COMPUTER}`) return Response.json({
        id: OK_COMPUTER, title: 'OK Computer', 'primary-type': 'Album', 'first-release-date': '1997-05-21', 'artist-credit': [{ name: 'Radiohead', joinphrase: '' }],
        releases: [{ id: LATER_PRESSING, status: 'Official', date: '1997-06-16' }, { id: YEAR_ONLY, status: 'Official', date: '1997' }, { id: 'bad' }, { id: FIRST_PRESSING, status: 'Official', date: '1997-05-21' }],
      });
      if (target.pathname === `/ws/2/release-group/${NO_COVER}`) return Response.json({ id: NO_COVER, title: 'Collab', 'artist-credit': [{ name: 'A' }],
        releases: [{ id: LATER_PRESSING, status: 'Official' }] });
      if (target.pathname === `/ws/2/release/${FIRST_PRESSING}`) return Response.json({ media: [
        { tracks: [{ length: 600_000 }, { length: 1_200_000 }] }, { tracks: [{ recording: { length: 1_500_000 } }] },
      ] });
      if (target.pathname === `/ws/2/release/${LATER_PRESSING}`) return Response.json({ media: [{ tracks: [{ length: 300_000 }, { length: null }] }] });
      return new Response(null, { status: 404 });
    };

    const albums = await searchAlbums('OK Computer (1997)');
    assert.deepEqual(albums.map(album => album.id), [OK_COMPUTER, NO_COVER]);
    assert.deepEqual(albums[0], { id: OK_COMPUTER, title: 'OK Computer', creator: 'Radiohead', year: 1997, kind: 'Album',
      thumbnail: `https://coverartarchive.org/release-group/${OK_COMPUTER}/front-250`, url: `https://musicbrainz.org/release-group/${OK_COMPUTER}` });
    assert.equal(albums[1].creator, 'A & B');
    assert.equal(albums[1].kind, 'EP · Live');
    assert.equal(requests[0].url.searchParams.get('query'), '(OK Computer \\(1997\\)) AND primarytype:(album OR ep)');
    assert.equal(requests[0].url.searchParams.get('fmt'), 'json');
    assert.match((requests[0].init?.headers as Record<string, string>)['User-Agent'], /^TheShelf\/\d+\.\d+\.\d+ \( https:\/\/shelf\.example\/about \)$/);
    await searchAlbums('ok computer (1997)');
    assert.equal(requests.length, 1, 'Searches are cached case-insensitively.');

    const started = Date.now();
    const album = await albumDetails(OK_COMPUTER.toUpperCase());
    assert.equal(album.cover, `https://coverartarchive.org/release-group/${OK_COMPUTER}/front-500`);
    assert.equal(album.minutes, 55, 'The earliest official release sets the length, a full date ahead of a bare year.');
    assert.ok(!requests.some(request => request.url.pathname === `/ws/2/release/${YEAR_ONLY}`));
    assert.ok(requests.some(request => request.url.pathname === `/ws/2/release/${FIRST_PRESSING}`));
    assert.ok(Date.now() - started >= 1000, 'MusicBrainz requests are spaced about a second apart.');

    const withoutCover = await albumDetails(NO_COVER);
    assert.equal(withoutCover.cover, '');
    assert.equal(withoutCover.minutes, undefined, 'A release with a track of unknown length has no total.');
    await assert.rejects(albumDetails('../../etc'), (error: unknown) => error instanceof CatalogError && error.status === 400);

    let refusals = 1;
    globalThis.fetch = async () => refusals-- > 0 ? new Response(null, { status: 503 }) : Response.json({ 'release-groups': [] });
    assert.deepEqual(await searchAlbums('Retried once'), [], 'One 503 is retried in the next slot.');
    globalThis.fetch = async () => new Response(null, { status: 503 });
    await assert.rejects(searchAlbums('Busy service'), (error: unknown) => error instanceof CatalogError && error.status === 429);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalContact === undefined) delete process.env.MUSICBRAINZ_CONTACT; else process.env.MUSICBRAINZ_CONTACT = originalContact;
  }
});

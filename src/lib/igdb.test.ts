import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchGames, IgdbError } from './igdb';

test('IGDB credentials stay in upstream requests, search is escaped, and results are normalized and cached', async () => {
  const originalFetch = globalThis.fetch;
  const originalId = process.env.IGDB_CLIENT_ID;
  const originalSecret = process.env.IGDB_CLIENT_SECRET;
  const requests: { url: string; init?: RequestInit }[] = [];
  try {
    delete process.env.IGDB_CLIENT_ID;
    delete process.env.IGDB_CLIENT_SECRET;
    await assert.rejects(searchGames('Missing credentials'), (error: unknown) => error instanceof IgdbError && error.status === 503);
    process.env.IGDB_CLIENT_ID = 'test-id'; process.env.IGDB_CLIENT_SECRET = 'test-secret';
    globalThis.fetch = async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('oauth2')) return Response.json({ access_token: 'private-token', expires_in: 3600 });
      return Response.json([{ id: 42, name: 'Test Game', cover: { image_id: 'co123' }, platforms: [{ name: 'PC (Microsoft Windows)' }, { name: 'PlayStation 5' }, { name: 'PlayStation 4' }, { name: 'Nintendo Switch' }], first_release_date: 1609459200 }, { id: 43, name: 'No art' }]);
    };
    const query = 'Test "Game";';
    const games = await searchGames(query);
    assert.deepEqual(games[0].platforms, ['PC', 'PlayStation', 'Switch']);
    assert.equal(games[0].year, 2021);
    assert.equal(games[0].cover, 'https://images.igdb.com/igdb/image/upload/t_cover_big/co123.jpg');
    assert.equal(games[1].cover, '');
    assert.deepEqual(games[1].platforms, []);
    assert.ok(String(requests[1].init?.body).startsWith(`search ${JSON.stringify(query)};`));
    assert.equal((requests[1].init?.headers as Record<string, string>).Authorization, 'Bearer private-token');
    assert.ok(!JSON.stringify(games).includes('private-token'));
    await searchGames(query);
    assert.equal(requests.length, 2);
    globalThis.fetch = async () => new Response(null, { status: 429 });
    await assert.rejects(searchGames('Busy service'), (error: unknown) => error instanceof IgdbError && error.status === 429);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalId === undefined) delete process.env.IGDB_CLIENT_ID; else process.env.IGDB_CLIENT_ID = originalId;
    if (originalSecret === undefined) delete process.env.IGDB_CLIENT_SECRET; else process.env.IGDB_CLIENT_SECRET = originalSecret;
  }
});

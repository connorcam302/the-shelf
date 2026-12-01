import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CatalogError } from './catalog';
import { filmDetails, searchFilms } from './tmdb';

test('TMDB token stays server-side, results are normalized and cached, and details fill director and runtime', async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.TMDB_READ_ACCESS_TOKEN;
  const requests: { url: URL; init?: RequestInit }[] = [];
  try {
    delete process.env.TMDB_READ_ACCESS_TOKEN;
    await assert.rejects(searchFilms('Missing token'), (error: unknown) => error instanceof CatalogError && error.status === 503);
    process.env.TMDB_READ_ACCESS_TOKEN = 'private-token';
    globalThis.fetch = async (url, init) => {
      const target = new URL(String(url));
      requests.push({ url: target, init });
      if (target.pathname === '/3/search/movie') return Response.json({ results: [
        { id: 603, title: 'The Matrix', release_date: '1999-03-31', poster_path: '/matrix.jpg' },
        { id: 7, title: 'No poster', release_date: '', poster_path: null },
        { id: 8, title: 'Bad poster', poster_path: 'https://evil.example/x.jpg' },
        { id: -1, title: 'Invalid' }, { id: 9, title: '' },
      ] });
      if (target.pathname === '/3/movie/603') return Response.json({ id: 603, title: 'The Matrix', release_date: '1999-03-31', poster_path: '/matrix.jpg', runtime: 136,
        credits: { crew: [{ job: 'Director', name: 'Lana Wachowski' }, { job: 'Producer', name: 'Joel Silver' }, { job: 'Director', name: 'Lilly Wachowski' }] } });
      return new Response(null, { status: 404 });
    };
    const query = 'The Matrix & "friends"';
    const films = await searchFilms(query);
    assert.deepEqual(films.map(film => film.id), [603, 7, 8]);
    assert.deepEqual(films[0], { id: 603, title: 'The Matrix', year: 1999, thumbnail: 'https://image.tmdb.org/t/p/w185/matrix.jpg', url: 'https://www.themoviedb.org/movie/603' });
    assert.equal(films[1].thumbnail, '');
    assert.equal(films[1].year, undefined);
    assert.equal(films[2].thumbnail, '', 'Only TMDB poster paths become image URLs.');
    assert.equal(requests[0].url.searchParams.get('query'), query);
    assert.equal(requests[0].url.searchParams.get('include_adult'), 'false');
    assert.equal((requests[0].init?.headers as Record<string, string>).Authorization, 'Bearer private-token');
    assert.ok(!requests[0].url.toString().includes('private-token'), 'The token never goes in the URL.');
    assert.ok(!JSON.stringify(films).includes('private-token'));
    await searchFilms(query.toUpperCase());
    assert.equal(requests.length, 1, 'Searches are cached case-insensitively.');

    const film = await filmDetails(603);
    assert.equal(film.creator, 'Lana Wachowski, Lilly Wachowski');
    assert.equal(film.minutes, 136);
    assert.equal(film.cover, 'https://image.tmdb.org/t/p/w500/matrix.jpg');
    assert.equal(requests[1].url.searchParams.get('append_to_response'), 'credits');
    await assert.rejects(filmDetails(404), (error: unknown) => error instanceof CatalogError && error.status === 404);

    globalThis.fetch = async () => new Response(null, { status: 429 });
    await assert.rejects(searchFilms('Busy service'), (error: unknown) => error instanceof CatalogError && error.status === 429);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TMDB_READ_ACCESS_TOKEN; else process.env.TMDB_READ_ACCESS_TOKEN = originalToken;
  }
});

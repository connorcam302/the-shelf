import type { GameSearchResult } from './igdb-types';

export class IgdbError extends Error {
  constructor(message: string, public status = 502) { super(message); }
}
let token: { value: string; expires: number } | undefined;
let pendingToken: Promise<string> | undefined;
const cache = new Map<string, { expires: number; games: GameSearchResult[] }>();
let nextRequest = 0;

async function accessToken(clientId: string, secret: string): Promise<string> {
  if (token && token.expires > Date.now()) return token.value;
  if (pendingToken) return pendingToken;
  pendingToken = (async () => {
    const response = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST', body: new URLSearchParams({ client_id: clientId, client_secret: secret, grant_type: 'client_credentials' }),
      cache: 'no-store', signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new IgdbError('Game search could not connect. Please try again later.');
    const data = await response.json();
    if (typeof data.access_token !== 'string' || typeof data.expires_in !== 'number') throw new IgdbError('Game search could not connect. Please try again later.');
    token = { value: data.access_token, expires: Date.now() + Math.max(0, data.expires_in - 60) * 1000 };
    return token.value;
  })();
  try { return await pendingToken; } finally { pendingToken = undefined; }
}

export async function searchGames(query: string): Promise<GameSearchResult[]> {
  const clientId = process.env.IGDB_CLIENT_ID;
  const secret = process.env.IGDB_CLIENT_SECRET;
  if (!clientId || !secret) throw new IgdbError('Game search is not connected yet. You can still enter a game manually.', 503);
  const key = query.toLowerCase();
  const saved = cache.get(key);
  if (saved && saved.expires > Date.now()) return saved.games;
  // Reserve a slot synchronously so concurrent searches share the upstream rate limit.
  const slot = Math.max(Date.now(), nextRequest);
  if (slot - Date.now() > 2000) throw new IgdbError('Game search is busy. Try again in a moment.', 429);
  nextRequest = slot + 275;
  await new Promise(resolve => setTimeout(resolve, Math.max(0, slot - Date.now())));
  const request = async () => fetch('https://api.igdb.com/v4/games', {
    method: 'POST', headers: { 'Client-ID': clientId, Authorization: `Bearer ${await accessToken(clientId, secret)}`, 'Content-Type': 'text/plain' },
    body: `search ${JSON.stringify(query)}; fields name,url,cover.image_id,platforms.name,first_release_date; limit 10;`,
    cache: 'no-store', signal: AbortSignal.timeout(10000),
  });
  let response = await request();
  if (response.status === 401) { token = undefined; response = await request(); }
  if (!response.ok) throw new IgdbError(response.status === 429 ? 'Game search is busy. Try again in a moment.' : 'Game search is unavailable. Try again or enter your game manually.', response.status === 429 ? 429 : 502);
  const data = await response.json();
  if (!Array.isArray(data)) throw new IgdbError('Game search returned an unexpected response. Please try again.');
  const games: GameSearchResult[] = data.filter(g => typeof g.id === 'number' && typeof g.name === 'string').map(g => {
    const names: string[] = (g.platforms || []).map((p: { name: string }) => p.name).filter((n: unknown) => typeof n === 'string');
    const platforms = new Set<string>();
    for (const name of names) {
      if (/PC \(Microsoft Windows\)|Linux|Mac/i.test(name)) platforms.add('PC');
      if (/Nintendo Switch/i.test(name)) platforms.add('Switch');
      if (/PlayStation/i.test(name)) platforms.add('PlayStation');
      if (/Xbox/i.test(name)) platforms.add('Xbox');
    }
    const imageId = g.cover?.image_id;
    return { id: g.id, title: g.name, ...(typeof g.url === 'string' && g.url.startsWith('https://www.igdb.com/games/') ? { url: g.url } : {}), cover: typeof imageId === 'string' && /^[a-zA-Z0-9_-]+$/.test(imageId) ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${imageId}.jpg` : '', platforms: [...platforms], platformNames: names,
      ...(typeof g.first_release_date === 'number' ? { year: new Date(g.first_release_date * 1000).getUTCFullYear() } : {}) };
  });
  if (cache.size >= 100) cache.delete(cache.keys().next().value!);
  cache.set(key, { games, expires: Date.now() + 300000 });
  return games;
}

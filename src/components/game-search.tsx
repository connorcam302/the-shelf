'use client';

import { useEffect, useState } from 'react';
import { Gamepad2 } from 'lucide-react';
import type { GameSearchResult } from '@/lib/igdb-types';

export default function GameSearch({ onSelect, query, selected, onQueryChange }: { onSelect: (game: GameSearchResult | null) => void; query: string; selected: GameSearchResult | null; onQueryChange: (query: string) => void }) {
  const [games, setGames] = useState<GameSearchResult[]>([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (selected || query.trim().length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true); setStatus('Searching for games…');
      try {
        const response = await fetch(`/api/games?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Game search is unavailable. Try again.');
        if (!controller.signal.aborted) {
          setGames(data.games); setStatus(data.games.length ? `${data.games.length} ${data.games.length === 1 ? 'result' : 'results'}.` : 'No games found. Try another name or enter this game manually.');
        }
      } catch (error) {
        if (!controller.signal.aborted) setStatus(error instanceof Error ? error.message : 'Game search is unavailable. Try again.');
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, selected]);

  return <div className="game-search">
    <label>Game title<input name="title" required maxLength={100} autoComplete="off" placeholder="Search for a game…" value={query} aria-describedby="game-search-status" onChange={event => {
      onQueryChange(event.target.value); onSelect(null); setGames([]); setLoading(false); setStatus('');
    }} /></label>
    <p id="game-search-status" className="search-status" role="status">{selected ? 'Cover and platforms filled in. Check the platform selection.' : status || 'You can also enter a title manually.'}</p>
    {!selected && games.length > 0 && <ul className="search-results" aria-label="Game search results" aria-busy={loading}>{games.map(game => <li key={game.id}><button type="button" className="search-result" onClick={() => {
      onQueryChange(game.title); setGames([]); setStatus(''); onSelect(game);
    }}>
      {game.cover ? <img src={game.cover} alt="" onError={event => { event.currentTarget.style.visibility = 'hidden'; }} /> : <span className="search-cover-fallback"><Gamepad2 size={20} /></span>}
      <span><strong>{game.title}</strong><span>{game.year ? `${game.year} · ` : ''}{game.platformNames.join(' / ') || 'Platforms not listed'}</span></span>
    </button></li>)}</ul>}
    {selected && <div className="selected-search-game">{selected.cover && <img src={selected.cover} alt={`${selected.title} box art`} />}<span><strong>{selected.title}</strong>{selected.url && <a href={selected.url} target="_blank" rel="noreferrer">View on IGDB</a>}<button type="button" className="text-button" onClick={() => { onQueryChange(''); onSelect(null); setStatus(''); }}>Choose another game</button></span></div>}
    <a className="search-credit" href="https://www.igdb.com/" target="_blank" rel="noreferrer">Game data and artwork from IGDB</a>
  </div>;
}

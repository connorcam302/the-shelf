'use client';

import { useEffect, useRef, useState } from 'react';
import { Disc3, Film } from 'lucide-react';
import type { AlbumDetails, AlbumSearchResult, FilmDetails, FilmSearchResult } from '@/lib/catalog-types';

export type CatalogItem = FilmDetails | AlbumDetails;
type Kind = 'film' | 'music';
type Result = FilmSearchResult | AlbumSearchResult;

const COPY = {
  film: { endpoint: '/api/films', noun: 'film', label: 'Film title', placeholder: 'Search for a film…', source: 'TMDB', art: 'poster', Icon: Film },
  music: { endpoint: '/api/albums', noun: 'album', label: 'Album title', placeholder: 'Search for an album or artist…', source: 'MusicBrainz', art: 'cover', Icon: Disc3 },
} as const;

const facts = (result: Result) => 'creator' in result
  ? [result.creator, result.year, result.kind].filter(Boolean).join(' · ')
  : result.year ? String(result.year) : 'Year not listed';

/** Title search for films (TMDB) and albums (MusicBrainz). Choosing a result fetches its creator, length and art. */
export default function CatalogSearch({ kind, query, selected, onQueryChange, onSelect }: {
  kind: Kind; query: string; selected: CatalogItem | null;
  onQueryChange: (query: string) => void; onSelect: (item: CatalogItem | null) => void;
}) {
  const copy = COPY[kind];
  const [results, setResults] = useState<Result[]>([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [choosing, setChoosing] = useState<string | number | null>(null);
  const detailsRequest = useRef<AbortController | null>(null);
  // The title of the result last chosen: no need to search for it again, even if its details failed to load.
  const chosenTitle = useRef<string | null>(null);
  useEffect(() => () => detailsRequest.current?.abort(), []);

  useEffect(() => {
    if (selected || choosing !== null || query === chosenTitle.current || query.trim().length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true); setStatus(`Searching for ${copy.noun}s…`);
      try {
        const response = await fetch(`${copy.endpoint}?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `${copy.source} search is unavailable. Try again.`);
        if (!controller.signal.aborted) {
          setResults(data.results);
          setStatus(data.results.length ? `${data.results.length} ${data.results.length === 1 ? 'result' : 'results'}.` : `No ${copy.noun}s found. Try another name or enter this ${copy.noun} manually.`);
        }
      } catch (error) {
        if (!controller.signal.aborted) setStatus(error instanceof Error ? error.message : `${copy.source} search is unavailable. Try again.`);
      } finally { if (!controller.signal.aborted) setLoading(false); }
    // MusicBrainz allows one request a second, so album searches wait a little longer for typing to settle.
    }, kind === 'music' ? 700 : 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, selected, choosing, kind, copy]);

  async function choose(result: Result) {
    detailsRequest.current?.abort();
    const controller = new AbortController();
    detailsRequest.current = controller;
    chosenTitle.current = result.title; onQueryChange(result.title); setResults([]); setChoosing(result.id); setStatus(`Filling in the ${copy.noun}’s details…`);
    try {
      const response = await fetch(`${copy.endpoint}?id=${encodeURIComponent(String(result.id))}`, { signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (!controller.signal.aborted) { onSelect(data.details); setStatus(''); }
    } catch (error) {
      if (!controller.signal.aborted) setStatus(`${error instanceof Error && error.message ? error.message : `The ${copy.noun}’s details could not be loaded.`} Fill in the rest yourself.`);
    } finally { if (!controller.signal.aborted) setChoosing(null); }
  }

  const filled = selected && [selected.creator ? (kind === 'film' ? 'director' : 'artist') : '', selected.minutes ? 'length' : '', selected.cover ? copy.art : ''].filter(Boolean);
  return <div className={`game-search catalog-search media-${kind}`}>
    <label>{copy.label}<input name="title" required maxLength={100} autoComplete="off" placeholder={copy.placeholder} value={query} aria-describedby={`${kind}-search-status`} onChange={event => {
      detailsRequest.current?.abort(); setChoosing(null); chosenTitle.current = null;
      onQueryChange(event.target.value); onSelect(null); setResults([]); setLoading(false); setStatus('');
    }} /></label>
    <p id={`${kind}-search-status`} className="search-status" role="status">{selected
      ? filled?.length ? `Filled in the ${filled.join(', ').replace(/, ([^,]*)$/, ' and $1')}. Check them below.` : `Nothing more to fill in from ${copy.source}. Add the details below.`
      : status || 'You can also enter a title manually.'}</p>
    {!selected && results.length > 0 && <ul className="search-results" aria-label={`${copy.source} search results`} aria-busy={loading}>{results.map(result => <li key={result.id}><button type="button" className="search-result" onClick={() => choose(result)}>
      {result.thumbnail ? <img src={result.thumbnail} alt="" onError={event => { event.currentTarget.style.visibility = 'hidden'; }} /> : <span className="search-cover-fallback"><copy.Icon size={20} /></span>}
      <span><strong>{result.title}</strong><span>{facts(result)}</span></span>
    </button></li>)}</ul>}
    {selected && <div className="selected-search-game">{selected.cover && <img src={selected.cover} alt={`${selected.title} ${copy.art}`} />}<span>
      <strong>{selected.title}</strong>
      <a href={selected.url} target="_blank" rel="noreferrer">View on {copy.source}</a>
      <button type="button" className="text-button" onClick={() => { chosenTitle.current = null; onQueryChange(''); onSelect(null); setStatus(''); }}>Choose another {copy.noun}</button>
    </span></div>}
    {kind === 'film'
      ? <p className="search-credit">Film data and posters from <a href="https://www.themoviedb.org/" target="_blank" rel="noreferrer">TMDB</a>. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
      : <p className="search-credit">Album data from <a href="https://musicbrainz.org/" target="_blank" rel="noreferrer">MusicBrainz</a>, covers from the <a href="https://coverartarchive.org/" target="_blank" rel="noreferrer">Cover Art Archive</a>.</p>}
  </div>;
}

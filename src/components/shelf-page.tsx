'use client';

import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Disc3, Film, Gamepad2, LocateFixed, Search, X } from 'lucide-react';
import { type Game } from '@/lib/club';
import type { NominationInput } from '@/lib/club-api';
import { ArtworkError, uploadArtwork } from '@/lib/artwork';
import { MEDIA_TYPES, MEDIA_UNITS, mediaTypeOf, mediaDuration, type MediaType } from '@/lib/media';
import GameSearch from './game-search';
import CatalogSearch from './catalog-search';
import { useClub } from './club-provider';
import { useOutsideDismiss } from './use-outside-dismiss';

export default function ShelfPage() {
  const { preview, members, meId, busy, nominationLimit, collection, addRecommendation, mediaType, changeMediaType, selectedId, setSelectedId, showForm, setShowForm, setMessage, draft, setDraft, clearDraft, inspectedId, setInspectedId, boxFace, setBoxFace, travelling, roomOwnerId, roomOwner, ownRoom } = useClub();
  // The owner of a room seen from its public link isn't one of your club's members.
  const people = useMemo(() => roomOwner && !members.includes(roomOwner) ? [...members, roomOwner] : members, [members, roomOwner]);
  const games = collection.filter(item => mediaTypeOf(item) === mediaType);
  const unit = MEDIA_UNITS[mediaType];
  const owner = roomOwner;
  const shelfTitle = !roomOwnerId ? 'The communal shelf' : ownRoom ? 'Your shelves' : `${owner?.name ?? 'A friend'}’s shelves`;
  const mine = games.filter(game => game.contributorId === meId).length;
  const [searchOpen, setSearchOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [contributor, setContributor] = useState('');
  const [browseOpen, setBrowseOpen] = useState(false);
  const [selectionNotice, setSelectionNotice] = useState('');
  const selectionOrigin = useRef<HTMLElement | null>(null);
  const catalogGame = draft.catalogGame;
  const catalogItem = mediaType === 'game' ? null : draft.catalogItem;
  const filteredGames = games.filter(game => game.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) && (!contributor || game.contributorId === contributor));
  const indexEntry = filteredGames.some(game => game.id === selectedId) ? selectedId : filteredGames[0]?.id;
  const formHeading = useRef<HTMLHeadingElement>(null);
  const previousUnit = MEDIA_TYPES[(MEDIA_TYPES.indexOf(mediaType) + 2) % 3];
  const nextUnit = MEDIA_TYPES[(MEDIA_TYPES.indexOf(mediaType) + 1) % 3];

  useLayoutEffect(() => () => setInspectedId(null), []);

  useEffect(() => { setInspectedId(null); setQuery(''); setContributor(''); }, [mediaType]);

  useEffect(() => {
    if (!searchOpen) return;
    document.querySelector<HTMLInputElement>('#collection-search-panel input')?.focus({ preventScroll: true });
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setSearchOpen(false); document.querySelector<HTMLButtonElement>('.collection-toggle')?.focus({ preventScroll: true }); }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [searchOpen]);

  function moveToUnit(next: MediaType) {
    if (next === mediaType || travelling) return;
    setInspectedId(null);
    changeMediaType(next);
  }

  // Clicking outside Find a title or the add form closes it, like its close button. Their own
  // buttons toggle them, so pressing those is left to the button.
  const searchPanel = useRef<HTMLElement>(null);
  const formPanel = useRef<HTMLElement>(null);
  useOutsideDismiss(searchPanel, () => setSearchOpen(false), { enabled: searchOpen, ignore: '.collection-toggle' });
  useOutsideDismiss(formPanel, () => closeForm(), { enabled: showForm, ignore: '#add-game-button' });

  useEffect(() => { if (showForm) formHeading.current?.focus(); }, [showForm]);

  function closeForm() {
    setShowForm(false);
    requestAnimationFrame(() => document.getElementById('add-game-button')?.focus({ preventScroll: true }));
  }

  useEffect(() => {
    if (!showForm) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); closeForm(); } };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [showForm]);
  useEffect(() => {
    if (showForm) setInspectedId(null);
  }, [showForm]);

  // While a case is held up, step to its neighbours on the shelf, in shelf order, wrapping at the ends.
  const inspectedIndex = games.findIndex(game => game.id === inspectedId);
  const neighbour = (step: -1 | 1) => inspectedIndex < 0 ? null : games[(inspectedIndex + step + games.length) % games.length];
  const previousItem = games.length > 1 ? neighbour(-1) : null;
  const nextItem = games.length > 1 ? neighbour(1) : null;
  function stepInspected(step: -1 | 1) {
    const target = games.length > 1 ? neighbour(step) : null;
    if (!target || travelling) return;
    setSelectedId(target.id);
    setSelectionNotice(`${target.title}. ${mediaDuration(target)}, from ${people.find(member => member.id === target.contributorId)?.name || 'a friend'}’s shelf.`);
    setInspectedId(target.id); setBoxFace('back');
  }

  useEffect(() => {
    if (!inspectedId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); returnToShelf(); return; }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="toolbar"], [role="separator"]')) return;
      event.preventDefault();
      stepInspected(event.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  async function addGame(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (!ownRoom) { setMessage('You can add to the shelves in your own room.'); return; }
    const title = draft.title.trim();
    if (!title || !draft.note.trim()) { setMessage('Add a title and a personal recommendation before saving.'); return; }
    const platforms = mediaType === 'game' ? data.getAll('platform').map(String) : [];
    if (mediaType !== 'game' && !draft.creator.trim()) { setMessage(mediaType === 'film' ? 'Add the director’s name before saving.' : 'Add the artist’s name before saving.'); return; }
    if (mediaType === 'game' && !platforms.length) { setMessage('Choose at least one platform for your game.'); return; }
    if (games.some(g => g.contributorId === meId && g.title.trim().toLowerCase() === title.toLowerCase())) {
      setMessage('You already have that title on this shelf. Try a different recommendation.'); return;
    }
    if (mine >= nominationLimit) { setMessage(`Your ${unit.label.toLowerCase()} shelf is full at ${nominationLimit}. Take one off to make room for another.`); return; }
    const file = draft.coverFile;
    if (file && file.size > 2 * 1024 * 1024) { setMessage('Choose an image smaller than 2 MB.'); return; }
    if (file?.size && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setMessage('Use a JPG, PNG, or WebP image.'); return; }
    setSaving(true);
    try {
      // Club members store art on the server; the preview keeps it in the browser.
      const cover = !file?.size ? catalogGame?.cover || catalogItem?.cover || '' : !preview ? (await uploadArtwork(file)).urls.display : await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file);
      });
      const nomination: NominationInput = { title, mediaType, ...(mediaType !== 'game' ? { creator: draft.creator.trim() } : {}), cover, platforms,
        ...(mediaType === 'game' && catalogGame ? { igdbId: catalogGame.id } : {}),
        ...(mediaType === 'film' && catalogItem ? { tmdbId: Number(catalogItem.id) } : {}),
        ...(mediaType === 'music' && catalogItem ? { musicbrainzId: String(catalogItem.id) } : {}),
        hours: mediaType === 'game' ? Number(data.get('hours')) : Number(data.get('minutes')) / 60, note: String(data.get('note') || '').trim(), color: '#405b4e' };
      // Club mode saves through the member API; the server assigns the contributor from the session.
      const game = await addRecommendation(nomination);
      if (!game) return;
      setSelectedId(game.id); setQuery(''); setContributor(''); clearDraft(); closeForm();
      setMessage(`${title} is on your shelf.`);
    } catch (error) { setMessage(error instanceof ArtworkError ? error.message : 'The image could not be read. Choose another image and try again.'); }
    finally { setSaving(false); }
  }

  const announce = (id: string) => {
    const game = games.find(item => item.id === id);
    if (game) setSelectionNotice(`${game.title} selected. ${mediaDuration(game)}, from ${people.find(member => member.id === game.contributorId)?.name || 'a friend'}’s shelf.`);
  };
  const selectGame = useCallback((id: string) => {
    if (travelling) return;
    selectionOrigin.current = document.activeElement instanceof HTMLButtonElement && document.activeElement.dataset.gameId ? document.activeElement : null;
    setSelectedId(id); setShowForm(false); announce(id);
    setInspectedId(id); setBoxFace('back'); setSearchOpen(false);
  }, [games, people, travelling]);
  const returnToShelf = useCallback(() => {
    setInspectedId(null);
    requestAnimationFrame(() => {
      const origin = selectionOrigin.current;
      if (origin?.isConnected && origin.getClientRects().length) origin.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>('.game-case[tabindex="0"], .collection-toggle, .collection-browse summary')?.focus({ preventScroll: true });
    });
  }, []);

  function navigateGames(event: React.KeyboardEvent<HTMLElement>, items: Game[]) {
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-game-id]'));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0 || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    // Arrows only move through the list; Enter or a click brings the case forward (and closes the list).
    buttons[next].focus(); setSelectedId(items[next].id); announce(items[next].id);
  }

  return <div className={`shelf-page ${inspectedId ? 'is-inspecting' : ''} ${showForm ? 'is-submitting' : ''}`}>
        <p className="sr-only" id="shelf-keyboard-help">Use Left and Right arrow keys to choose a title, or Home and End to jump to the first and last titles.</p>
        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{selectionNotice}</p>
        <div className="shelf-toolbar"><div className="collection-label"><h2>{shelfTitle}</h2><span>{games.length} {unit.countLabel}</span></div>
          <div className="shelf-tools">{/* The overview is its own place in the room, so stepping back to it navigates. */}
            {!roomOwnerId && <Link id="whole-room-button" className="button secondary" href="/"><LocateFixed size={16} aria-hidden="true" />See the whole room</Link>}
            <button className="button secondary collection-toggle" aria-expanded={searchOpen} aria-controls="collection-search-panel" onClick={() => setSearchOpen(previous => !previous)}><Search size={16} />Find a title</button></div>
        </div>
        <p className="sr-only" role="status">{travelling ? `Moving to ${unit.label.toLowerCase()}` : `Viewing ${unit.label.toLowerCase()}`}</p>
        <section ref={searchPanel} id="collection-search-panel" className="collection-browse" hidden={!searchOpen} aria-label={`Find ${unit.singular} in the collection`}>
          <div className="search-panel-heading"><h2>Find a recommendation</h2><button className="icon-button" aria-label="Close collection search" onClick={() => setSearchOpen(false)}><X size={18} /></button></div>
          <div className="collection-search"><label>Find {mediaType === 'game' ? 'a game' : mediaType === 'film' ? 'a film' : 'an album'}<input type="search" value={query} onChange={event => { setQuery(event.target.value); setBrowseOpen(true); }} placeholder="Search the collection…" /></label><label>Recommended by<select value={contributor} onChange={event => { setContributor(event.target.value); setBrowseOpen(true); }}><option value="">Everyone</option>{members.map(member => <option key={member.id} value={member.id}>{member.name}{member.id === meId ? ' (you)' : ''}</option>)}</select></label>{(query || contributor) && <button className="text-button" onClick={() => { setQuery(''); setContributor(''); }}>Clear filters</button>}</div>
          <details open={browseOpen} onToggle={event => setBrowseOpen(event.currentTarget.open)}><summary>Browse {mediaType === 'music' ? 'album' : unit.singular} titles ({filteredGames.length})</summary>
            <p className="browse-help" role="status">{filteredGames.length ? 'Use arrow keys to browse titles.' : 'No titles match. Try another title or clear the filters.'}</p>
            <div className="game-index" role="toolbar" aria-label={`Choose ${unit.singular}`} aria-describedby="shelf-keyboard-help" onKeyDown={event => navigateGames(event, filteredGames)}>{filteredGames.map(game => <button key={game.id} data-game-id={game.id} tabIndex={indexEntry === game.id ? 0 : -1} onClick={() => selectGame(game.id)} aria-pressed={selectedId === game.id}>{game.title}</button>)}</div>
          </details>
        </section>
        <div className={`shelf-layout ${showForm ? '' : 'spatial-layout'}`}>
          <section className={`shelf-room media-${mediaType} spatial-room`} aria-label={`${shelfTitle}: ${unit.label.toLowerCase()}`}>
            <nav className="scene-navigation" aria-label="Shelving units">
              {inspectedId
                ? <button className="scene-arrow previous" aria-label={previousItem ? `Previous: ${previousItem.title}` : `No other ${unit.countLabel}`} title={previousItem ? `Previous: ${previousItem.title}` : undefined} disabled={travelling || !previousItem} onClick={() => stepInspected(-1)}><ArrowLeft size={22} /></button>
                : <button className="scene-arrow previous" aria-label={`Go to ${MEDIA_UNITS[previousUnit].label}`} title={`Previous: ${MEDIA_UNITS[previousUnit].label}`} disabled={travelling} onClick={() => moveToUnit(previousUnit)}><ArrowLeft size={22} /></button>}
              <div className="unit-choices">{MEDIA_TYPES.map(type => {
                const Icon = type === 'game' ? Gamepad2 : type === 'film' ? Film : Disc3;
                return <button key={type} aria-pressed={mediaType === type} disabled={travelling} onClick={() => moveToUnit(type)}><Icon size={16} /><span>{MEDIA_UNITS[type].label}</span><span className="unit-count">{collection.filter(item => mediaTypeOf(item) === type).length}</span></button>;
              })}</div>
              {inspectedId
                ? <button className="scene-arrow next" aria-label={nextItem ? `Next: ${nextItem.title}` : `No other ${unit.countLabel}`} title={nextItem ? `Next: ${nextItem.title}` : undefined} disabled={travelling || !nextItem} onClick={() => stepInspected(1)}><ArrowRight size={22} /></button>
                : <button className="scene-arrow next" aria-label={`Next: ${MEDIA_UNITS[nextUnit].label}`} title={`Next: ${MEDIA_UNITS[nextUnit].label}`} disabled={travelling} onClick={() => moveToUnit(nextUnit)}><ArrowRight size={22} /></button>}
            </nav>
            {inspectedId && <div className="inspection-actions"><button className="button secondary" onClick={() => setBoxFace(previous => previous === 'back' ? 'front' : 'back')}>{boxFace === 'back' ? 'Show cover' : 'Show back'}</button><button className="button primary" onClick={returnToShelf}>Return to shelf</button></div>}
            <div className="room-footer"><span className="sr-only">{travelling ? 'Moving between shelving units…' : 'Pick a spine to take a closer look'}</span></div>
          </section>

          {showForm && <aside ref={formPanel} className="details-panel" aria-label="Add your recommendation">
            <div className="panel-top"><button className="icon-button" aria-label="Close submission form" onClick={closeForm}><X size={18} /></button></div>
              <h2 ref={formHeading} tabIndex={-1}>Add {mediaType === 'music' ? 'an album' : `a ${unit.singular}`}</h2><p className="form-intro">It goes on your own {unit.label.toLowerCase()} shelf. When you join a {unit.label.toLowerCase()} draw, some of your shelf is picked at random for the communal shelf. Your draft is kept while you browse, until you reload the page.</p>
              <form onSubmit={addGame} className="submission-form">
                {mediaType === 'game' ? <GameSearch query={draft.title} selected={catalogGame} onQueryChange={title => setDraft(previous => ({ ...previous, title }))} onSelect={game => setDraft(previous => ({ ...previous, catalogGame: game, ...(game ? { platforms: game.platforms } : {}) }))} /> : <><CatalogSearch kind={mediaType} query={draft.title} selected={catalogItem} onQueryChange={title => setDraft(previous => ({ ...previous, title }))} onSelect={item => setDraft(previous => ({ ...previous, catalogItem: item,
                  ...(item ? { title: item.title, ...(item.creator ? { creator: item.creator } : {}), ...(item.minutes ? { hours: String(item.minutes) } : {}) } : {}) }))} /><label>{mediaType === 'film' ? 'Director' : 'Artist'}<input value={draft.creator} onChange={event => setDraft(previous => ({ ...previous, creator: event.target.value }))} maxLength={100} required /></label></>}
                <label>Cover art <span>{catalogGame?.cover || catalogItem?.cover ? '(optional replacement, up to 2 MB)' : '(optional, up to 2 MB)'}</span><input key={mediaType} type="file" name="cover" accept="image/jpeg,image/png,image/webp" onChange={event => { const coverFile = event.target.files?.[0] || null; setDraft(previous => ({ ...previous, coverFile })); }} /></label>
                {draft.coverFile && <p className="draft-cover">Retained box art: {draft.coverFile.name}<button type="button" className="text-button" onClick={() => { setDraft(previous => ({ ...previous, coverFile: null })); const input = document.querySelector<HTMLInputElement>('input[name="cover"]'); if (input) input.value = ''; }}>Remove box art</button></p>}
                {mediaType === 'game' && <fieldset><legend>Available on</legend><div className="platform-options">{['PC', 'Switch', 'PlayStation', 'Xbox'].map(platform => <label key={platform}><input type="checkbox" name="platform" value={platform} checked={draft.platforms.includes(platform)} onChange={event => setDraft(previous => ({ ...previous, platforms: event.target.checked ? [...previous.platforms, platform] : previous.platforms.filter(value => value !== platform) }))} />{platform}</label>)}</div></fieldset>}
                {mediaType === 'game' ? <label>Approximate playtime (hours)<input type="number" name="hours" min="1" max="300" value={draft.hours} onChange={event => setDraft(previous => ({ ...previous, hours: event.target.value }))} required /></label> : <label>{mediaType === 'film' ? 'Runtime (minutes)' : 'Album length (minutes)'}<input type="number" name="minutes" min="1" max="1500" value={draft.hours} onChange={event => setDraft(previous => ({ ...previous, hours: event.target.value }))} required /></label>}
                <label>Why you love it<textarea name="note" value={draft.note} onChange={event => setDraft(previous => ({ ...previous, note: event.target.value }))} required rows={3} maxLength={600} /></label>
                <button className="button primary full-width" disabled={saving || busy || !ownRoom || mine >= nominationLimit}>{saving ? `Adding your ${unit.singular}…` : 'Put it on the shelf'}</button>
                {mine >= nominationLimit && <p className="form-limit">Your {unit.label.toLowerCase()} shelf is full at {nominationLimit}.</p>}
                <button type="button" className="text-button discard-draft" disabled={saving} onClick={() => { clearDraft(); closeForm(); }}>Discard draft</button>
              </form>
          </aside>}
        </div>
      </div>;
}

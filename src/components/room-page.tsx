'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Gift, LocateFixed, Laptop, Maximize2, Minimize2, Monitor, Paintbrush, Plus, ZoomIn, ZoomOut } from 'lucide-react';
import { MEDIA_TYPES, MEDIA_UNITS, mediaTypeOf, shelfShortfall, type MediaType } from '@/lib/media';
import { useClub } from './club-provider';
import { PanelLink } from './room-panels';
import RoomEditor from './room-editor';
import ComputerScreen from './computer-screen';
import ShelfPage from './shelf-page';
import { placedShelves } from '@/lib/room-design';
import type { PublicRoom } from '@/lib/club-api';
import { sendRoomView } from './shelf-scene';
import { hasComputer } from './room-furnishings';

const WIDTH_KEY = 'room-editor-width';
const ADD_SHELF: Record<MediaType, string> = { game: 'Add a games shelf', film: 'Add a film shelf', music: 'Add a music shelf' };
const MIN_WIDTH = 380, DEFAULT_WIDTH = 480, GUTTER = 56;
const maxWidth = () => Math.max(MIN_WIDTH, (typeof window === 'undefined' ? 1200 : window.innerWidth) - GUTTER);

/**
 * The customisation panel's size over the 3D room: drag its left edge (or focus the handle and
 * use the arrow keys) to resize it, or expand it to nearly the full width. Remembered on this device.
 */
function usePanelWidth() {
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  useEffect(() => {
    try { const saved = Number(localStorage.getItem(WIDTH_KEY)); if (saved >= MIN_WIDTH) setWidth(Math.min(saved, maxWidth())); } catch { /* Default size. */ }
  }, []);
  const set = (next: number) => {
    const clamped = Math.round(Math.min(maxWidth(), Math.max(MIN_WIDTH, next)));
    setWidth(clamped);
    try { localStorage.setItem(WIDTH_KEY, String(clamped)); } catch { /* Session only. */ }
  };
  return [width, set] as const;
}

/** Zoom, pan and reset buttons for the room while customising; the mouse wheel, pinching and dragging do the same. */
function RoomViewControls() {
  const PAN = 90;
  return <div className="room-view-controls" role="group" aria-label="Look around the room">
    <button className="icon-button" aria-label="Zoom in" title="Zoom in" onClick={() => sendRoomView({ type: 'in' })}><ZoomIn size={18} /></button>
    <button className="icon-button" aria-label="Zoom out" title="Zoom out" onClick={() => sendRoomView({ type: 'out' })}><ZoomOut size={18} /></button>
    <span className="room-view-divider" aria-hidden="true" />
    <button className="icon-button" aria-label="Look left" title="Look left" onClick={() => sendRoomView({ type: 'pan', x: PAN, y: 0 })}><ArrowLeft size={18} /></button>
    <button className="icon-button" aria-label="Look up" title="Look up" onClick={() => sendRoomView({ type: 'pan', x: 0, y: PAN })}><ArrowUp size={18} /></button>
    <button className="icon-button" aria-label="Look down" title="Look down" onClick={() => sendRoomView({ type: 'pan', x: 0, y: -PAN })}><ArrowDown size={18} /></button>
    <button className="icon-button" aria-label="Look right" title="Look right" onClick={() => sendRoomView({ type: 'pan', x: -PAN, y: 0 })}><ArrowRight size={18} /></button>
    <span className="room-view-divider" aria-hidden="true" />
    <button className="icon-button" aria-label="Show the whole room" title="Show the whole room" onClick={() => sendRoomView({ type: 'reset' })}><LocateFixed size={18} /></button>
  </div>;
}

/**
 * Someone's room: their own shelves, and for your own room, the editor to customise it.
 * `visit` is the room's public record, for someone outside your club or when signed out.
 */
export default function RoomPage({ visit }: { visit?: PublicRoom }) {
  const { mode, solo, roomOwner, addVisit, meId, roomOwnerId, ownRoom, myRoom, roomDesign, editingDesign, setEditingDesign, saveRoom, busy, setMessage, shelves, setSceneInsets, collection, atShelf, setAtShelf, changeMediaType, setShowForm, minShelfItems, addShelfToRoom, roomDrawn, openDrawn, computerOpen, setComputerOpen, setPanel } = useClub();
  const [width, setWidth] = usePanelWidth();
  const [tall, setTall] = useState(false);
  useEffect(() => { if (visit) addVisit(visit); }, [visit, addVisit]);
  const resize = useRef<{ pointer: number; x: number; width: number } | null>(null);
  const layout = useRef<HTMLDivElement>(null);
  const customising = ownRoom && !!editingDesign;

  // Tell the room which part of the screen the panel covers, so it's framed in the space beside it.
  useEffect(() => {
    if (!customising) { setSceneInsets(null); return; }
    const measure = () => {
      const panel = layout.current?.getBoundingClientRect();
      if (!panel) return;
      const header = document.querySelector('.site-header')?.getBoundingClientRect().bottom ?? 0;
      // Beside the room on wider screens; a sheet across the bottom on phones. the space below is kept for the view buttons.
      const beside = panel.width < window.innerWidth * 0.8;
      setSceneInsets(beside ? [header + 12, window.innerWidth - panel.left + 12, 112, 16] : [header + 12, 12, window.innerHeight - panel.top + 60, 12]);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (layout.current) observer.observe(layout.current);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); setSceneInsets(null); };
  }, [customising, width, tall, setSceneInsets]);
  // Before the visit reaches the club state, the page already knows whose room it is.
  const owner = roomOwner ?? (visit?.owner.id === roomOwnerId ? visit?.owner : undefined);
  if (!owner) return <section className="room-missing"><h2>This room isn’t here</h2><p>{mode === 'guest' ? 'That room couldn’t be found.' : <>That member isn’t in this club. <PanelLink panel="members">See everyone’s rooms</PanelLink>.</>}</p></section>;

  if (ownRoom && editingDesign) {
    const saved = myRoom;
    const expanded = width >= maxWidth() - 4;
    const frameControls = <button className="icon-button room-editor-expand" aria-label={expanded || tall ? 'Make the panel smaller' : 'Make the panel bigger'}
      aria-pressed={expanded || tall} onClick={() => {
        if (window.innerWidth <= 700) setTall(previous => !previous);
        else setWidth(expanded ? DEFAULT_WIDTH : maxWidth());
      }}>{expanded || tall ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>;
    return <><RoomViewControls /><div ref={layout} className={`room-editor-layout over-scene ${tall ? 'tall' : ''}`} style={{ width }}>
      <div className="room-editor-resize" role="separator" aria-orientation="vertical" tabIndex={0} aria-label="Resize the customisation panel"
        aria-valuemin={MIN_WIDTH} aria-valuemax={maxWidth()} aria-valuenow={width}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); resize.current = { pointer: event.pointerId, x: event.clientX, width }; }}
        onPointerMove={event => { if (resize.current?.pointer === event.pointerId) setWidth(resize.current.width + resize.current.x - event.clientX); }}
        onPointerUp={event => { if (resize.current?.pointer === event.pointerId) { resize.current = null; event.currentTarget.releasePointerCapture(event.pointerId); } }}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft') { event.preventDefault(); setWidth(width + 40); }
          else if (event.key === 'ArrowRight') { event.preventDefault(); setWidth(width - 40); }
          else if (event.key === 'Home') { event.preventDefault(); setWidth(MIN_WIDTH); }
          else if (event.key === 'End') { event.preventDefault(); setWidth(maxWidth()); }
        }} />
      <RoomEditor value={editingDesign} onChange={setEditingDesign} saving={busy} dirty={JSON.stringify(editingDesign) !== JSON.stringify(saved)} frameControls={frameControls}
        pictures={shelves.filter(item => item.contributorId === meId && item.cover)}
        onDiscard={() => { setEditingDesign(null); requestAnimationFrame(() => document.getElementById('customise-room-button')?.focus({ preventScroll: true })); }}
        onSave={async () => {
          if (await saveRoom(editingDesign)) { setEditingDesign(null); requestAnimationFrame(() => document.getElementById('customise-room-button')?.focus({ preventScroll: true })); setMessage(solo ? 'Your room is saved. It comes with you when you join a club.' : 'Your room is saved. Friends see it when they visit.'); }
        }} />
    </div></>;
  }

  // Up at the laptop, its screen is all there is to read.
  if (computerOpen && !atShelf) return <ComputerScreen />;
  /** The computer (a desk's laptop or a computer desk) that shows what the room's owner was drawn: the first in the room. */
  const desk = roomDesign.furniture.find(piece => hasComputer(piece.kind));

  // A room opens on the whole room; the shelves' floor labels take you up to one.
  const wholeRoom = !atShelf;
  const sizes = Object.fromEntries(MEDIA_TYPES.map(type => [type, collection.filter(item => mediaTypeOf(item) === type).length])) as Record<MediaType, number>;
  // Shelves stand in a room only once its owner has added them; in someone else's room, only once they hold something.
  const placed = placedShelves(roomDesign);
  const shown = ownRoom ? placed : placed.filter(type => sizes[type]);
  const unplaced = ownRoom ? MEDIA_TYPES.filter(type => !placed.includes(type)) : [];
  // Draws need a club; someone not in one yet just sees what's on each shelf.
  const countLabel = (type: MediaType) => {
    const size = sizes[type], unit = MEDIA_UNITS[type], short = shelfShortfall(size, minShelfItems);
    if (!size) return ownRoom ? (solo ? 'Empty' : `Add ${minShelfItems} ${unit.countLabel} to join draws`) : '';
    const count = `${size} ${size === 1 ? unit.singular : unit.countLabel}`;
    return ownRoom && short && !solo ? `${count} · ${short} more to join draws` : count;
  };
  /** Adds a shelf unit to your room, then goes up to it to start filling it. */
  async function addUnit(type: MediaType) {
    if (!await addShelfToRoom(type)) return;
    changeMediaType(type); setAtShelf(true); setShowForm(true);
  }
  const device = desk?.kind === 'pc-desk' ? 'computer' : 'laptop';
  const laptopLabel = ownRoom ? `Read your reviews on the ${device}` : `Read ${owner.name}’s reviews on the ${device}`;
  const drawnLabel = ownRoom ? 'What you’ve been drawn' : `What ${owner.name} has been drawn`;
  const intro = !ownRoom ? `${owner.name}’s own shelves and room.`
    : !placed.length ? 'Your room is empty. Add a shelf for games, films or music to start filling it, and customise the rest however you like.'
    : solo ? 'Your own shelves and room. They come with you when you join a club.'
    : `Your own shelves. With ${minShelfItems} or more on a shelf you can join its draw.`;
  return <>
    <div className="room-bar">
      <p>{intro}</p>
      {/* One compact toolbar: short labels on screen, the full action in each button's name and tooltip. */}
      <div className="room-actions" role="group" aria-label={ownRoom ? 'Your room' : `${owner.name}’s room`}>
        {atShelf && <button id="whole-room-button" className="room-action" onClick={() => setAtShelf(false)}><LocateFixed size={16} aria-hidden="true" />See the whole room</button>}
        {desk && wholeRoom && <button id="computer-button" className="room-action" title={laptopLabel} aria-label={laptopLabel}
          onClick={() => { setPanel(null); setComputerOpen(desk.id); }}>{device === 'computer' ? <Monitor size={16} aria-hidden="true" /> : <Laptop size={16} aria-hidden="true" />}Reviews</button>}
        {roomDrawn.length > 0 && <button id="drawn-button" className="room-action" title={drawnLabel} aria-label={`${drawnLabel} (${roomDrawn.length})`}
          onClick={() => openDrawn()}><Gift size={16} aria-hidden="true" />Drawn<span className="room-action-count">{roomDrawn.length}</span></button>}
        {ownRoom && <button id="customise-room-button" className="room-action" title="Customise your room" aria-label="Customise your room"
          onClick={() => setEditingDesign(myRoom)}><Paintbrush size={16} aria-hidden="true" />Customise</button>}
        {wholeRoom && unplaced.length > 0 && <div className="room-add-shelves" role="group" aria-labelledby="room-add-shelves-label">
          <span id="room-add-shelves-label" className="room-actions-label">{placed.length ? 'Add a shelf' : 'Add shelves'}</span>
          {unplaced.map(type => <button key={type} type="button" className="room-action is-add" disabled={busy} title={ADD_SHELF[type]} aria-label={ADD_SHELF[type]}
            onClick={() => void addUnit(type)}><Plus size={14} aria-hidden="true" />{MEDIA_UNITS[type].label}</button>)}
        </div>}
      </div>
    </div>
    {wholeRoom ? <nav className="home-shelves room-shelves" aria-label={ownRoom ? 'Your shelves' : `${owner.name}’s shelves`}>
      {!shown.length && !ownRoom && <p className="room-shelves-empty">{owner.name} hasn’t put anything on their shelves yet.</p>}
      {shown.map(type => <button key={type} type="button" data-unit={type} className={sizes[type] ? undefined : 'is-empty'}
        onClick={() => { changeMediaType(type); setAtShelf(true); if (ownRoom && !sizes[type]) setShowForm(true); }}>
        <span>{sizes[type] ? MEDIA_UNITS[type].label : `Fill your ${MEDIA_UNITS[type].label.toLowerCase()} shelf`}<ArrowRight size={18} aria-hidden="true" /></span>
        <span className="home-shelf-count">{countLabel(type)}</span>
      </button>)}
    </nav> : <ShelfPage />}
  </>;
}

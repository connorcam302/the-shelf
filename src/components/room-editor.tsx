'use client';

import { useEffect, useRef, useState } from 'react';
import { Plus, RotateCcw, RotateCw, Trash2, X } from 'lucide-react';
import { DOOR, ROOM, WALL_Z, WINDOW } from '@/lib/room-layout';
import { BLOCKED, DEFAULT_ROOM_DESIGN, FURNITURE_CATALOGUE, FURNITURE_KINDS, FURNITURE_SWATCHES, MAX_FURNITURE, PALETTE_SWATCHES, PLACEABLE,
  freeSpot, pieceColour, placePiece, type FurnitureKind, type FurniturePiece, type RoomDesign, type RoomPalette } from '@/lib/room-design';

/** One scene unit is about 11.6 cm (a 17 cm game case is 1.47 units). */
const METRES_PER_UNIT = 0.116;
const STEP = 0.5, BIG_STEP = 2, TURN = Math.PI / 12;
const VIEW = { x: ROOM.left - 1, z: WALL_Z - 1.2, width: ROOM.right - ROOM.left + 2, height: PLACEABLE.front - WALL_Z + 2.2 };
const PALETTE_PARTS: { key: keyof RoomPalette; label: string }[] = [
  { key: 'wall', label: 'Walls' }, { key: 'trim', label: 'Woodwork' }, { key: 'floor', label: 'Floor' }, { key: 'curtain', label: 'Curtains' },
];
const SHORT: Record<FurnitureKind, string> = { armchair: 'Chair', lamp: 'Lamp', table: 'Table', plant: 'Plant', guitar: 'Guitar', rug: 'Rug' };

const metres = (value: number) => `${(value * METRES_PER_UNIT).toFixed(1)} m`;
const describe = (piece: FurniturePiece) => `${FURNITURE_CATALOGUE[piece.kind].label}, ${metres(piece.x - ROOM.left)} from the window wall and ${metres(piece.z - WALL_Z)} out from the back wall, turned ${Math.round(piece.turn * 180 / Math.PI)}°`;
const swatchName = (part: keyof RoomPalette, colour: string) => PALETTE_SWATCHES[part].find(swatch => swatch.colour === colour)?.name ?? 'Custom';

type Props = {
  value: RoomDesign;
  onChange: (design: RoomDesign) => void;
  onSave: () => void;
  onDiscard: () => void;
  saving: boolean;
  dirty: boolean;
};

/**
 * A top-down floor plan of the room. Pieces are buttons: drag them, or select one and use the
 * arrow keys (Shift for bigger steps), Q and E to turn, and Delete to take it out. Every change
 * shows in the 3D room straight away; nothing is saved until Save.
 */
export default function RoomEditor({ value, onChange, onSave, onDiscard, saving, dirty }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const plan = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; dx: number; dz: number; pointer: number } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const selected = value.furniture.find(piece => piece.id === selectedId) ?? null;

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  function update(piece: FurniturePiece, announce = true): boolean {
    const next = placePiece(value, piece);
    if (typeof next === 'string') { setAnnouncement(`${FURNITURE_CATALOGUE[piece.kind].label} can’t go there. ${next}`); return false; }
    onChange(next);
    if (announce) setAnnouncement(describe(next.furniture.find(item => item.id === piece.id)!));
    return true;
  }

  function focusPiece(id: string) {
    requestAnimationFrame(() => plan.current?.querySelector<SVGGElement>(`[data-piece-id="${id}"]`)?.focus({ preventScroll: true }));
  }

  function remove(piece: FurniturePiece) {
    onChange({ ...value, furniture: value.furniture.filter(item => item.id !== piece.id) });
    setSelectedId(null);
    setAnnouncement(`${FURNITURE_CATALOGUE[piece.kind].label} taken out of the room.`);
  }

  function add(kind: FurnitureKind) {
    const spot = freeSpot(value, kind);
    if (!spot) { setAnnouncement('There’s no free floor left for that.'); return; }
    const piece: FurniturePiece = { id: `${kind}-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, kind, ...spot, turn: 0 };
    if (update(piece, false)) {
      setSelectedId(piece.id); focusPiece(piece.id);
      setAnnouncement(`${FURNITURE_CATALOGUE[kind].label} added. ${describe(piece)}. Use the arrow keys to move it.`);
    }
  }

  function toPlan(event: React.PointerEvent): { x: number; z: number } | null {
    const matrix = plan.current?.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: point.x, z: point.y };
  }

  function onPointerDown(event: React.PointerEvent<SVGGElement>, piece: FurniturePiece) {
    const point = toPlan(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: piece.id, dx: piece.x - point.x, dz: piece.z - point.z, pointer: event.pointerId };
    setSelectedId(piece.id);
  }
  function onPointerMove(event: React.PointerEvent<SVGGElement>, piece: FurniturePiece) {
    if (drag.current?.id !== piece.id || drag.current.pointer !== event.pointerId) return;
    const point = toPlan(event);
    if (!point) return;
    // Snap to tenths so saved designs stay tidy. Blocked spots are skipped while dragging.
    const x = Math.round((point.x + drag.current.dx) * 10) / 10, z = Math.round((point.z + drag.current.dz) * 10) / 10;
    const next = placePiece(value, { ...piece, x, z });
    if (typeof next !== 'string') onChange(next);
  }
  function onPointerUp(event: React.PointerEvent<SVGGElement>, piece: FurniturePiece) {
    if (drag.current?.id !== piece.id) return;
    drag.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    const placed = value.furniture.find(item => item.id === piece.id);
    if (placed) setAnnouncement(describe(placed));
  }

  function onKeyDown(event: React.KeyboardEvent<SVGGElement>, piece: FurniturePiece) {
    const step = event.shiftKey ? BIG_STEP : STEP;
    const moves: Record<string, Partial<FurniturePiece>> = {
      ArrowLeft: { x: piece.x - step }, ArrowRight: { x: piece.x + step }, ArrowUp: { z: piece.z - step }, ArrowDown: { z: piece.z + step },
      q: { turn: piece.turn + TURN }, Q: { turn: piece.turn + TURN }, e: { turn: piece.turn - TURN }, E: { turn: piece.turn - TURN },
    };
    if (moves[event.key]) { event.preventDefault(); setSelectedId(piece.id); update({ ...piece, ...moves[event.key] }); }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(piece); }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedId(piece.id); setAnnouncement(`${describe(piece)}. Selected.`); }
    else if (event.key === 'Escape' && selectedId) { event.preventDefault(); event.stopPropagation(); setSelectedId(null); }
  }

  function setPalette(part: keyof RoomPalette, colour: string) {
    onChange({ ...value, palette: { ...value.palette, [part]: colour.toLowerCase() } });
  }

  const pieces = [...value.furniture].sort((a, b) => Number(b.kind === 'rug') - Number(a.kind === 'rug'));

  return <section className="room-editor" aria-labelledby="room-editor-title">
    <div className="room-editor-heading">
      <h2 id="room-editor-title" ref={heading} tabIndex={-1}>Customise your room</h2>
      <button className="icon-button" aria-label="Close without saving" onClick={onDiscard}><X size={18} /></button>
    </div>
    <p className="room-editor-help" id="room-plan-help">Drag furniture on the floor plan, or select a piece and use the arrow keys to move it (Shift for bigger steps), Q and E to turn it, and Delete to take it out. The shelving units and doorway stay put. Changes show in the room straight away; nothing is saved until you choose Save.</p>
    <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>

    <div className="room-plan-frame">
      <svg ref={plan} className="room-plan" viewBox={`${VIEW.x} ${VIEW.z} ${VIEW.width} ${VIEW.height}`} role="group" aria-label="Floor plan, seen from above. The back wall is at the top." aria-describedby="room-plan-help">
        <rect className="plan-floor" x={ROOM.left} y={WALL_Z} width={ROOM.right - ROOM.left} height={PLACEABLE.front - WALL_Z} style={{ fill: value.palette.floor }} />
        <line className="plan-wall" x1={ROOM.left} y1={WALL_Z} x2={DOOR.left} y2={WALL_Z} style={{ stroke: value.palette.wall }} />
        <line className="plan-wall" x1={DOOR.right} y1={WALL_Z} x2={ROOM.right} y2={WALL_Z} style={{ stroke: value.palette.wall }} />
        <line className="plan-wall" x1={ROOM.left} y1={WALL_Z} x2={ROOM.left} y2={PLACEABLE.front} style={{ stroke: value.palette.wall }} />
        <line className="plan-window" x1={ROOM.left} y1={WINDOW.front} x2={ROOM.left} y2={WINDOW.back} />
        <text className="plan-label plan-fixed-label" x={ROOM.left + 0.7} y={(WINDOW.front + WINDOW.back) / 2} transform={`rotate(-90 ${ROOM.left + 0.7} ${(WINDOW.front + WINDOW.back) / 2})`}>Window</text>
        <text className="plan-label plan-fixed-label" x={(ROOM.left + ROOM.right) / 2} y={PLACEABLE.front + 0.85}>Front of the room</text>
        {BLOCKED.map(area => <g key={area.label} className="plan-fixed" aria-hidden="true">
          <rect x={area.x[0]} y={area.z[0]} width={area.x[1] - area.x[0]} height={area.z[1] - area.z[0]} />
          <text className="plan-label" x={(area.x[0] + area.x[1]) / 2} y={area.z[1] + 0.8}>{area.label.replace(' cabinet', '')}</text>
        </g>)}
        {pieces.map(piece => {
          const { footprint, label } = FURNITURE_CATALOGUE[piece.kind];
          const active = piece.id === selectedId;
          return <g key={piece.id} data-piece-id={piece.id} className={`plan-piece kind-${piece.kind} ${active ? 'selected' : ''}`} role="button" tabIndex={0}
            aria-pressed={active} aria-label={`${label}. ${describe(piece)}`}
            transform={`translate(${piece.x} ${piece.z}) rotate(${-piece.turn * 180 / Math.PI})`}
            onPointerDown={event => onPointerDown(event, piece)} onPointerMove={event => onPointerMove(event, piece)} onPointerUp={event => onPointerUp(event, piece)} onPointerCancel={event => onPointerUp(event, piece)}
            onKeyDown={event => onKeyDown(event, piece)} onFocus={() => setSelectedId(piece.id)}>
            <rect x={footprint.x[0]} y={footprint.z[0]} width={footprint.x[1] - footprint.x[0]} height={footprint.z[1] - footprint.z[0]} rx={piece.kind === 'rug' ? 0.2 : 0.5} style={{ fill: pieceColour(piece) }} />
            {/* A notch marks the front, so a turned piece's direction doesn't rely on colour. */}
            {piece.kind !== 'rug' && <circle className="plan-front" cx={0} cy={footprint.z[1] - 0.45} r={0.28} />}
            <text className="plan-label plan-piece-label" x={0} y={(footprint.z[0] + footprint.z[1]) / 2 + 0.35} transform={`rotate(${piece.turn * 180 / Math.PI} 0 ${(footprint.z[0] + footprint.z[1]) / 2})`}>{SHORT[piece.kind]}</text>
          </g>;
        })}
      </svg>
    </div>

    {selected && <fieldset className="room-editor-piece">
      <legend>{FURNITURE_CATALOGUE[selected.kind].label}</legend>
      <div className="room-editor-row">
        <button className="button secondary" onClick={() => update({ ...selected, turn: selected.turn + TURN })}><RotateCcw size={16} aria-hidden="true" />Turn left</button>
        <button className="button secondary" onClick={() => update({ ...selected, turn: selected.turn - TURN })}><RotateCw size={16} aria-hidden="true" />Turn right</button>
        <button className="button secondary" onClick={() => remove(selected)}><Trash2 size={16} aria-hidden="true" />Take out</button>
      </div>
      <Swatches label={`${FURNITURE_CATALOGUE[selected.kind].part} colour`} value={pieceColour(selected)}
        options={[{ name: 'Original', colour: FURNITURE_CATALOGUE[selected.kind].colour }, ...FURNITURE_SWATCHES.filter(swatch => swatch.colour !== FURNITURE_CATALOGUE[selected.kind].colour)]}
        named={selected.colour ? FURNITURE_SWATCHES.find(swatch => swatch.colour === selected.colour)?.name ?? 'Custom' : 'Original'}
        onChange={colour => update({ ...selected, colour: colour === FURNITURE_CATALOGUE[selected.kind].colour ? undefined : colour }, false)} />
    </fieldset>}

    <fieldset className="room-editor-add">
      <legend>Add furniture</legend>
      <div className="room-editor-row">{FURNITURE_KINDS.map(kind => <button key={kind} className="button secondary" disabled={value.furniture.length >= MAX_FURNITURE} onClick={() => add(kind)}><Plus size={15} aria-hidden="true" />{FURNITURE_CATALOGUE[kind].label}</button>)}</div>
      {value.furniture.length >= MAX_FURNITURE && <p className="form-limit">Your room holds up to {MAX_FURNITURE} pieces.</p>}
    </fieldset>

    <fieldset className="room-editor-colours">
      <legend>Colours</legend>
      {PALETTE_PARTS.map(({ key, label }) => <Swatches key={key} label={label} value={value.palette[key]} options={PALETTE_SWATCHES[key]} onChange={colour => setPalette(key, colour)} named={swatchName(key, value.palette[key])} />)}
    </fieldset>

    <div className="room-editor-actions">
      <button className="button primary" disabled={!dirty || saving} onClick={onSave}>{saving ? 'Saving…' : 'Save your room'}</button>
      <button className="button secondary" disabled={saving} onClick={onDiscard}>Discard changes</button>
      <button className="text-button" disabled={saving} onClick={() => { onChange(DEFAULT_ROOM_DESIGN); setSelectedId(null); setAnnouncement('The room is back to how it started. Save to keep it.'); }}>Reset to the original room</button>
    </div>
  </section>;
}

function Swatches({ label, value, options, onChange, named }: { label: string; value: string; options: { name: string; colour: string }[]; onChange: (colour: string) => void; named?: string }) {
  const id = `swatch-${label.toLowerCase().replace(/\W+/g, '-')}`;
  return <div className="swatches" role="group" aria-labelledby={id}>
    <span id={id} className="swatches-label">{label}{named && <span className="swatches-name"> · {named}</span>}</span>
    <div className="swatches-options">
      {options.map(option => <button key={option.colour} type="button" className="swatch" aria-pressed={value === option.colour} aria-label={option.name} title={option.name} style={{ background: option.colour }} onClick={() => onChange(option.colour)} />)}
      <label className="swatch-custom">Custom<input type="color" value={value} onChange={event => onChange(event.target.value)} /></label>
    </div>
  </div>;
}

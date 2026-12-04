'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FlipVertical2, Plus, RotateCw, RotateCwSquare, Trash2, X } from 'lucide-react';
import { DOOR, ROOM, WALL_Z, WINDOW } from '@/lib/room-layout';
import { MEDIA_TYPES, MEDIA_UNITS, mediaTypeOf, type MediaType } from '@/lib/media';
import type { Game } from '@/lib/club';
import {
  DECOR_CATALOGUE, DECOR_KINDS, EMPTY_ROOM_DESIGN, DOOR_CASING, DOOR_HALF_WIDTH, FURNITURE_CATALOGUE, FURNITURE_CATEGORIES, FURNITURE_SWATCHES, kindsIn, type FurnitureCategory,
  MAX_DECOR, MAX_FURNITURE, PALETTE_SWATCHES, PATTERN_LABELS, PLACEABLE, SHELF_DRESSING_TOP, SHELF_FRONT, SHELF_HALF_WIDTH, WALL_IDS, WALL_LABELS,
  WALL_PATTERNS, WALL_SPAN, WALL_SWATCHES, WINDOW_CURTAIN, WINDOW_HALF_WIDTH,
  addShelf, blockedAreas, decorBounds, doorBounds, placedShelves, removeShelf, decorColour, floorSnapTargets, freeSpot, furnitureCollision, freeWallSpot, moveOpening, moveShelf, pieceBounds, pieceColour,
  partColour, placeDecor, placePiece, snapBounds, snapToGrid, stepTurn, turnBy, turnDegrees, HALF_TURN, QUARTER_TURN, wallSnapTargets, withPartColour,
  hasPicture, type DecorKind, type DecorPiece, type PictureKind, type FurnitureKind, type FurniturePiece, type RoomDesign, type RoomPalette, type SnapGuide, type WallId, type WallPattern,
} from '@/lib/room-design';
import { useFurnitureThumbnails } from './furniture-thumbnails';

/** One scene unit is about 11.6 cm (a 17 cm game case is 1.47 units). */
const METRES_PER_UNIT = 0.116;
const STEP = 0.5, BIG_STEP = 2;
const metres = (value: number) => `${(value * METRES_PER_UNIT).toFixed(2)} m`;
const SHORT: Record<FurnitureKind, string> = {
  armchair: 'Chair', lamp: 'Lamp', table: 'Table', plant: 'Plant', guitar: 'Guitar', rug: 'Rug',
  sofa: 'Sofa', 'coffee-table': 'Coffee table', bookcase: 'Books', desk: 'Desk', pouffe: 'Pouffe', sideboard: 'Records',
  bed: 'Bed', fireplace: 'Fire', 'tv-stand': 'TV', beanbag: 'Beanbag',
  'rocking-chair': 'Rocker', 'gaming-chair': 'Chair', 'dining-table': 'Dining', 'console-table': 'Console', 'pc-desk': 'PC', arcade: 'Arcade',
  drawers: 'Drawers', 'cube-shelf': 'Cubes', 'arc-lamp': 'Lamp', lantern: 'Lantern', 'snake-plant': 'Plant', cactus: 'Cactus', monstera: 'Plant', piano: 'Piano',
};
const DECOR_SHORT: Record<DecorKind, string> = { print: 'Print', square: 'Frame', poster: 'Poster', shelf: 'Shelf', clock: 'Clock' };
const PALETTE_PARTS: { key: keyof RoomPalette; label: string }[] = [{ key: 'trim', label: 'Woodwork' }, { key: 'floor', label: 'Floor' }, { key: 'curtain', label: 'Curtains' }];

const describePiece = (piece: FurniturePiece) => `${FURNITURE_CATALOGUE[piece.kind].label}, ${metres(piece.x - ROOM.left)} from the window wall and ${metres(piece.z - WALL_Z)} out from the back wall, turned ${turnDegrees(piece.turn)}°`;
const describeShelf = (type: MediaType, x: number) => `${MEDIA_UNITS[type].label} shelves, ${metres(x - ROOM.left)} from the window wall`;
const describeDecor = (piece: DecorPiece) => `${DECOR_CATALOGUE[piece.kind].label} on the ${WALL_LABELS[piece.wall].toLowerCase()}, ${metres(piece.v)} up, ${metres(piece.u - WALL_SPAN[piece.wall].from)} along`;
const swatchName = (options: { name: string; colour: string }[], colour: string) => options.find(swatch => swatch.colour === colour)?.name ?? 'Custom';

type Props = {
  value: RoomDesign;
  onChange: (design: RoomDesign) => void;
  onSave: () => void;
  onDiscard: () => void;
  saving: boolean;
  dirty: boolean;
  /** Controls for the panel itself (expand, resize), shown in the heading. */
  frameControls?: ReactNode;
  /** Covers from the owner's own shelves, to choose pictures for frames and posters. */
  pictures?: Game[];
};

type Selection = { type: 'piece'; id: string } | { type: 'shelf'; media: MediaType } | { type: 'decor'; id: string } | { type: 'door' } | { type: 'window' } | null;
type Drag = { key: string; pointer: number; offset: [number, number] };

/** Converts a pointer position to the SVG's own units. */
function toSvg(svg: SVGSVGElement | null, event: React.PointerEvent): [number, number] | null {
  const matrix = svg?.getScreenCTM();
  if (!matrix) return null;
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  return [point.x, point.y];
}

/**
 * The room editor. The Floor tab is a top-down plan of furniture and the media shelves; the
 * Walls tab is a front-on view of one wall at a time, for the door or window, things hung on
 * it, and its paint and wallpaper. Everything is a focusable button that can be dragged or
 * moved with the arrow keys. Snapping lines pieces up as they are dragged. Changes show in the
 * 3D room straight away; nothing is saved until Save, or until the panel is closed with its X.
 */
export default function RoomEditor({ value, onChange, onSave, onDiscard, saving, dirty, frameControls, pictures = [] }: Props) {
  const [tab, setTab] = useState<'floor' | 'walls'>('floor');
  const [wall, setWall] = useState<WallId>('back');
  const [selection, setSelection] = useState<Selection>(null);
  const [snap, setSnap] = useState(true);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const overlap = furnitureCollision(value);

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { setSelection(null); setGuides([]); }, [tab, wall]);

  /** Applies a move or a reason it was refused; announces the result unless told not to. */
  function apply(result: RoomDesign | string, describe: (design: RoomDesign) => string, announce = true): boolean {
    if (typeof result === 'string') { setAnnouncement(`Can’t go there. ${result}`); return false; }
    onChange(result);
    if (announce) setAnnouncement(describe(result));
    return true;
  }

  /** Closing keeps your changes: it saves them first, and stays open if they can't be saved. */
  function close() {
    if (!dirty) { onDiscard(); return; }
    if (overlap) { setAnnouncement(`Can’t save yet. The ${FURNITURE_CATALOGUE[overlap[0].kind].label.toLowerCase()} and the ${FURNITURE_CATALOGUE[overlap[1].kind].label.toLowerCase()} overlap. Move one of them, or discard your changes.`); return; }
    onSave();
  }

  const tabs = <div className="room-editor-tabs" role="tablist" aria-label="What to customise">
    {(['floor', 'walls'] as const).map(id => <button key={id} role="tab" id={`room-tab-${id}`} aria-selected={tab === id} aria-controls={`room-panel-${id}`} tabIndex={tab === id ? 0 : -1}
      onClick={() => setTab(id)} onKeyDown={event => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); const next = id === 'floor' ? 'walls' : 'floor'; setTab(next); document.getElementById(`room-tab-${next}`)?.focus(); } }}>
      {id === 'floor' ? 'Floor and furniture' : 'Walls'}</button>)}
  </div>;

  return <section className="room-editor" aria-labelledby="room-editor-title">
    <div className="room-editor-heading">
      <h2 id="room-editor-title" ref={heading} tabIndex={-1}>Customise your room</h2>
      <div className="room-editor-heading-controls">{frameControls}<button className="icon-button" aria-label={dirty ? 'Save and close' : 'Close'} title={dirty ? 'Save and close' : 'Close'} disabled={saving} onClick={close}><X size={18} /></button></div>
    </div>
    {tabs}
    <div className="room-editor-options">
      <label className="snap-toggle"><input type="checkbox" checked={snap} onChange={event => setSnap(event.target.checked)} />Snap to line things up</label>
      <span className="room-editor-hint">Turns go in 15° steps.</span>
    </div>
    <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>

    {tab === 'floor'
      ? <FloorTab value={value} onChange={onChange} apply={apply} selection={selection} setSelection={setSelection} snap={snap} guides={guides} setGuides={setGuides} setAnnouncement={setAnnouncement} />
      : <WallsTab value={value} onChange={onChange} apply={apply} wall={wall} setWall={setWall} selection={selection} setSelection={setSelection} snap={snap} guides={guides} setGuides={setGuides} setAnnouncement={setAnnouncement} pictures={pictures} />}

    {overlap && <p className="room-editor-warning" role="alert">The {FURNITURE_CATALOGUE[overlap[0].kind].label.toLowerCase()} and the {FURNITURE_CATALOGUE[overlap[1].kind].label.toLowerCase()} overlap. Move one of them to save your room.</p>}
    <div className="room-editor-actions">
      <button className="button primary" disabled={!dirty || saving || !!overlap} onClick={onSave}>{saving ? 'Saving…' : 'Save your room'}</button>
      <button className="button secondary" disabled={saving} onClick={onDiscard}>Discard changes</button>
      <button className="text-button" disabled={saving} onClick={() => { onChange(EMPTY_ROOM_DESIGN); setSelection(null); setAnnouncement('The room is empty again. Save to keep it.'); }}>Empty the room</button>
    </div>
  </section>;
}

type TabProps = {
  value: RoomDesign; onChange: (design: RoomDesign) => void;
  apply: (result: RoomDesign | string, describe: (design: RoomDesign) => string, announce?: boolean) => boolean;
  selection: Selection; setSelection: (selection: Selection) => void;
  snap: boolean; guides: SnapGuide[]; setGuides: (guides: SnapGuide[]) => void; setAnnouncement: (message: string) => void;
};

// Floor ------------------------------------------------------------------------------------

const PLAN = { x: ROOM.left - 1, z: WALL_Z - 1.2, width: ROOM.right - ROOM.left + 2, height: PLACEABLE.front - WALL_Z + 2.2 };

function FloorTab({ value, onChange, apply, selection, setSelection, snap, guides, setGuides, setAnnouncement }: TabProps) {
  const thumbnails = useFurnitureThumbnails();
  const [category, setCategory] = useState<FurnitureCategory>(FURNITURE_CATEGORIES[0].id);
  const plan = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  /** The piece being dragged against something it can't overlap. */
  const [blocked, setBlocked] = useState<string | null>(null);
  const overlapping = new Set((furnitureCollision(value) ?? []).map(piece => piece.id));
  const selectedPiece = selection?.type === 'piece' ? value.furniture.find(piece => piece.id === selection.id) ?? null : null;
  const selectedShelf = selection?.type === 'shelf' ? selection.media : null;

  const movePiece = (piece: FurniturePiece, announce = true) => apply(placePiece(value, piece), design => describePiece(design.furniture.find(item => item.id === piece.id)!), announce);
  /** Turns the selected piece; a turn that doesn't fit says why next to the buttons. */
  const [turnProblem, setTurnProblem] = useState<string | null>(null);
  useEffect(() => { setTurnProblem(null); }, [selectedPiece?.id]);
  function turnPiece(piece: FurniturePiece, turn: number) {
    const result = placePiece(value, { ...piece, turn });
    setTurnProblem(typeof result === 'string' ? `Can’t turn it there. ${result}` : null);
    movePiece({ ...piece, turn });
  }
  const shiftShelf = (media: MediaType, x: number, announce = true) => apply(moveShelf(value, media, x), design => describeShelf(media, design.shelves[media]!), announce);
  /** Stands a media unit on the back wall: your shelves only show in your room once you add them. */
  function addUnit(media: MediaType) {
    const result = addShelf(value, media);
    if (apply(result, design => `${MEDIA_UNITS[media].label} shelves added. ${describeShelf(media, design.shelves[media]!)}. Use Left and Right to slide them.`)) {
      setSelection({ type: 'shelf', media }); focus(`shelf-${media}`);
    }
  }
  function removeUnit(media: MediaType) {
    onChange(removeShelf(value, media));
    setSelection(null);
    setAnnouncement(`${MEDIA_UNITS[media].label} shelves taken out of the room. What’s on them stays on your shelf.`);
  }

  function focus(key: string) {
    requestAnimationFrame(() => plan.current?.querySelector<SVGGElement>(`[data-key="${key}"]`)?.focus({ preventScroll: true }));
  }
  function remove(piece: FurniturePiece) {
    onChange({ ...value, furniture: value.furniture.filter(item => item.id !== piece.id) });
    setSelection(null);
    setAnnouncement(`${FURNITURE_CATALOGUE[piece.kind].label} taken out of the room.`);
  }
  function add(kind: FurnitureKind) {
    const spot = freeSpot(value, kind);
    if (!spot) { setAnnouncement('There’s no free floor left for that.'); return; }
    const piece: FurniturePiece = { id: `${kind}-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, kind, x: snapToGrid(spot.x), z: snapToGrid(spot.z), turn: 0 };
    if (movePiece(piece, false)) { setSelection({ type: 'piece', id: piece.id }); focus(`piece-${piece.id}`); setAnnouncement(`${FURNITURE_CATALOGUE[kind].label} added. ${describePiece(piece)}. Use the arrow keys to move it.`); }
  }

  /** Where a dragged item lands: on the grid, then lined up with nearby edges and centres. */
  function landing(key: string, x: number, z: number, bounds: (x: number, z: number) => { x: [number, number]; y: [number, number] }, exclude?: string): [number, number] {
    if (!snap) { setGuides([]); return [Math.round(x * 10) / 10, Math.round(z * 10) / 10]; }
    const [gx, gz] = [snapToGrid(x), snapToGrid(z)];
    const { dx, dy, guides } = snapBounds(bounds(gx, gz), floorSnapTargets(value, exclude));
    setGuides(guides);
    return [gx + dx, gz + dy];
  }

  function pointerDown(event: React.PointerEvent<SVGGElement>, key: string, at: [number, number], select: Selection) {
    const point = toSvg(plan.current, event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { key, pointer: event.pointerId, offset: [at[0] - point[0], at[1] - point[1]] };
    setSelection(select);
  }
  function pointerMove(event: React.PointerEvent<SVGGElement>, key: string, place: (x: number, z: number) => void) {
    if (drag.current?.key !== key || drag.current.pointer !== event.pointerId) return;
    const point = toSvg(plan.current, event);
    if (point) place(point[0] + drag.current.offset[0], point[1] + drag.current.offset[1]);
  }
  function pointerUp(event: React.PointerEvent<SVGGElement>, key: string, done: () => void) {
    if (drag.current?.key !== key) return;
    drag.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    setGuides([]);
    done();
  }

  function pieceKeys(event: React.KeyboardEvent, piece: FurniturePiece) {
    const step = event.shiftKey ? BIG_STEP : STEP;
    const grid = (value: number) => snap ? snapToGrid(value) : value;
    const moves: Record<string, Partial<FurniturePiece>> = {
      ArrowLeft: { x: grid(piece.x - step) }, ArrowRight: { x: grid(piece.x + step) }, ArrowUp: { z: grid(piece.z - step) }, ArrowDown: { z: grid(piece.z + step) },
      q: { turn: stepTurn(piece.turn, 1) }, Q: { turn: stepTurn(piece.turn, 1) }, e: { turn: stepTurn(piece.turn, -1) }, E: { turn: stepTurn(piece.turn, -1) },
    };
    if (moves[event.key]) { event.preventDefault(); setSelection({ type: 'piece', id: piece.id }); movePiece({ ...piece, ...moves[event.key] }); }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(piece); }
  }
  function shelfKeys(event: React.KeyboardEvent, media: MediaType) {
    const step = event.shiftKey ? BIG_STEP : STEP, x = value.shelves[media];
    if (x === undefined) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeUnit(media); return; }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault(); setSelection({ type: 'shelf', media });
      const next = x + (event.key === 'ArrowLeft' ? -step : step);
      shiftShelf(media, snap ? snapToGrid(next) : next);
    }
  }

  const door = blockedAreas(value).find(area => area.label === 'Doorway')!;
  const describeDoor = (at: number) => `Doorway, ${metres(at - ROOM.left)} from the window wall`;
  const shiftDoor = (at: number, announce = true) => apply(moveOpening(value, 'door', at), design => describeDoor(design.openings.door), announce);
  function doorKeys(event: React.KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault(); setSelection({ type: 'door' });
    const at = value.openings.door + (event.shiftKey ? BIG_STEP : STEP) * (event.key === 'ArrowLeft' ? -1 : 1);
    shiftDoor(snap ? snapToGrid(at) : at);
  }
  const pieces = [...value.furniture].sort((a, b) => Number(b.kind === 'rug') - Number(a.kind === 'rug'));

  return <div role="tabpanel" id="room-panel-floor" aria-labelledby="room-tab-floor" className="room-editor-panel">
    <p className="room-editor-help" id="room-plan-help">Drag furniture, the media shelves and the doorway on the plan, or select one and use the arrow keys (Shift for bigger steps). Turn furniture with Q and E, or the turn buttons once it’s selected, and take it out with Delete. The shelves and the doorway slide along the back wall.</p>
    <div className="room-plan-frame">
      <svg ref={plan} className="room-plan" viewBox={`${PLAN.x} ${PLAN.z} ${PLAN.width} ${PLAN.height}`} role="group" aria-label="Floor plan, seen from above. The back wall is at the top." aria-describedby="room-plan-help">
        <rect className="plan-floor" x={ROOM.left} y={WALL_Z} width={ROOM.right - ROOM.left} height={PLACEABLE.front - WALL_Z} style={{ fill: value.palette.floor }} />
        <line className="plan-wall" x1={ROOM.left} y1={WALL_Z} x2={door.x[0]} y2={WALL_Z} style={{ stroke: value.walls.back.paint }} />
        <line className="plan-wall" x1={door.x[1]} y1={WALL_Z} x2={ROOM.right} y2={WALL_Z} style={{ stroke: value.walls.back.paint }} />
        <line className="plan-wall" x1={ROOM.left} y1={WALL_Z} x2={ROOM.left} y2={PLACEABLE.front} style={{ stroke: value.walls.left.paint }} />
        <line className="plan-window" x1={ROOM.left} y1={value.openings.window - WINDOW_HALF_WIDTH} x2={ROOM.left} y2={value.openings.window + WINDOW_HALF_WIDTH} />
        <g data-key="door" className={`plan-door ${selection?.type === 'door' ? 'selected' : ''}`} role="button" tabIndex={0} aria-pressed={selection?.type === 'door'}
          aria-label={`${describeDoor(value.openings.door)}. Use Left and Right to slide it along the back wall.`}
          onPointerDown={event => pointerDown(event, 'door', [value.openings.door, 0], { type: 'door' })}
          onPointerMove={event => pointerMove(event, 'door', nextX => {
            const [lx] = landing('door', nextX, 0, x => { const bounds = doorBounds(x); return { x: bounds.x, y: bounds.z }; });
            const next = moveOpening(value, 'door', lx);
            if (typeof next !== 'string') onChange(next);
          })}
          onPointerUp={event => pointerUp(event, 'door', () => setAnnouncement(describeDoor(value.openings.door)))}
          onPointerCancel={event => pointerUp(event, 'door', () => {})}
          onKeyDown={doorKeys} onFocus={() => setSelection({ type: 'door' })}>
          <rect x={door.x[0]} y={door.z[0]} width={door.x[1] - door.x[0]} height={door.z[1] - door.z[0]} />
          <text className="plan-label" x={value.openings.door} y={door.z[1] + 0.85}>Doorway</text>
        </g>
        <text className="plan-label plan-fixed-label" x={(ROOM.left + ROOM.right) / 2} y={PLACEABLE.front + 0.85}>Front of the room</text>
        {pieces.map(piece => {
          const { footprint, label, radius } = FURNITURE_CATALOGUE[piece.kind];
          const key = `piece-${piece.id}`, active = selection?.type === 'piece' && selection.id === piece.id;
          const state = `${active ? 'selected' : ''} ${blocked === piece.id ? 'blocked' : ''} ${overlapping.has(piece.id) ? 'overlapping' : ''}`;
          return <g key={piece.id} data-key={key} className={`plan-piece kind-${piece.kind} ${state}`} role="button" tabIndex={0}
            aria-pressed={active} aria-label={`${label}. ${describePiece(piece)}`} transform={`translate(${piece.x} ${piece.z}) rotate(${-turnDegrees(piece.turn)})`}
            onPointerDown={event => pointerDown(event, key, [piece.x, piece.z], { type: 'piece', id: piece.id })}
            onPointerMove={event => pointerMove(event, key, (x, z) => {
              const [lx, lz] = landing(key, x, z, (x, z) => { const bounds = pieceBounds({ ...piece, x, z }); return { x: bounds.x, y: bounds.z }; }, piece.id);
              const next = placePiece(value, { ...piece, x: lx, z: lz });
              if (typeof next !== 'string') { onChange(next); setBlocked(null); } else setBlocked(piece.id);
            })}
            onPointerUp={event => pointerUp(event, key, () => {
              const placed = value.furniture.find(item => item.id === piece.id);
              if (placed) setAnnouncement(blocked === piece.id ? `${describePiece(placed)}. It stopped against something in the way.` : describePiece(placed));
              setBlocked(null);
            })}
            onPointerCancel={event => pointerUp(event, key, () => {})}
            onKeyDown={event => pieceKeys(event, piece)} onFocus={() => setSelection({ type: 'piece', id: piece.id })}>
            {/* Round pieces: the solid base is what collides; the dashed ring is the shade, top or leaves above it. */}
            {radius ? <>
              <circle className="plan-overhang" r={(footprint.x[1] - footprint.x[0]) / 2} />
              <circle className="plan-body" r={radius} style={{ fill: pieceColour(piece) }} />
            </> : <rect className="plan-body" x={footprint.x[0]} y={footprint.z[0]} width={footprint.x[1] - footprint.x[0]} height={footprint.z[1] - footprint.z[0]} rx={piece.kind === 'rug' ? 0.2 : 0.5} style={{ fill: pieceColour(piece) }} />}
            {piece.kind !== 'rug' && !radius && <circle className="plan-front" cx={0} cy={footprint.z[1] - 0.45} r={0.28} />}
            <text className="plan-label plan-piece-label" x={0} y={(footprint.z[0] + footprint.z[1]) / 2 + 0.35} transform={`rotate(${turnDegrees(piece.turn)} 0 ${(footprint.z[0] + footprint.z[1]) / 2})`}>{SHORT[piece.kind]}</text>
          </g>;
        })}
        {placedShelves(value).map(media => {
          const x = value.shelves[media]!, key = `shelf-${media}`, active = selectedShelf === media;
          return <g key={media} data-key={key} className={`plan-shelf ${active ? 'selected' : ''}`} role="button" tabIndex={0} aria-pressed={active}
            aria-label={`${describeShelf(media, x)}. Use Left and Right to slide it along the back wall, and Delete to take it out.`}
            onPointerDown={event => pointerDown(event, key, [x, 0], { type: 'shelf', media })}
            onPointerMove={event => pointerMove(event, key, nextX => {
              const [lx] = landing(key, nextX, 0, x => ({ x: [x - SHELF_HALF_WIDTH, x + SHELF_HALF_WIDTH], y: [WALL_Z, SHELF_FRONT] }));
              const next = moveShelf(value, media, lx);
              if (typeof next !== 'string') onChange(next);
            })}
            onPointerUp={event => pointerUp(event, key, () => setAnnouncement(describeShelf(media, value.shelves[media]!)))}
            onPointerCancel={event => pointerUp(event, key, () => {})}
            onKeyDown={event => shelfKeys(event, media)} onFocus={() => setSelection({ type: 'shelf', media })}>
            <rect x={x - SHELF_HALF_WIDTH} y={WALL_Z} width={SHELF_HALF_WIDTH * 2} height={SHELF_FRONT - WALL_Z} rx={0.2} />
            <text className="plan-label" x={x} y={SHELF_FRONT + 0.85}>{MEDIA_UNITS[media].label}</text>
          </g>;
        })}
        {guides.map((guide, index) => guide.axis === 'x'
          ? <line key={index} className="plan-guide" x1={guide.at} y1={PLAN.z} x2={guide.at} y2={PLAN.z + PLAN.height} />
          : <line key={index} className="plan-guide" x1={PLAN.x} y1={guide.at} x2={PLAN.x + PLAN.width} y2={guide.at} />)}
      </svg>
    </div>

    {selectedPiece && <fieldset className="room-editor-piece">
      <legend>{FURNITURE_CATALOGUE[selectedPiece.kind].label} <span className="legend-note">· turned {turnDegrees(selectedPiece.turn)}°</span></legend>
      <div className="room-editor-row piece-tools" role="group" aria-label={`Turn the ${FURNITURE_CATALOGUE[selectedPiece.kind].label.toLowerCase()}`}>
        <button className="piece-tool" aria-label="Turn right 15°" title="Turn 15° (E)" onClick={() => turnPiece(selectedPiece, stepTurn(selectedPiece.turn, -1))}>
          <RotateCw size={18} aria-hidden="true" /><span aria-hidden="true">15°</span></button>
        <button className="piece-tool" aria-label="Turn right 90°" title="Turn 90°" onClick={() => turnPiece(selectedPiece, turnBy(selectedPiece.turn, -QUARTER_TURN))}>
          <RotateCwSquare size={18} aria-hidden="true" /><span aria-hidden="true">90°</span></button>
        <button className="piece-tool" aria-label="Flip to face the other way" title="Flip around" onClick={() => turnPiece(selectedPiece, turnBy(selectedPiece.turn, HALF_TURN))}>
          <FlipVertical2 size={18} aria-hidden="true" /><span aria-hidden="true">Flip</span></button>
        <span className="piece-tools-divider" aria-hidden="true" />
        <button className="piece-tool danger" aria-label="Take out" title="Take out (Delete)" onClick={() => remove(selectedPiece)}><Trash2 size={18} aria-hidden="true" /></button>
      </div>
      {turnProblem && <p className="room-editor-hint piece-tools-problem" aria-hidden="true">{turnProblem}</p>}
      {selectedPiece.kind === 'fireplace' && <><label className="snap-toggle"><input type="checkbox" checked={selectedPiece.lit !== false}
        onChange={event => { const { lit: _lit, ...rest } = selectedPiece; if (movePiece(event.target.checked ? rest : { ...rest, lit: false }, false)) setAnnouncement(event.target.checked ? 'The fire is lit.' : 'The fire is out.'); }} />
        Fire lit when people visit</label>
        <p className="room-editor-hint">Anyone looking at your room can click the fire to light it or put it out.</p></>}
      <div className="part-colours">
        {FURNITURE_CATALOGUE[selectedPiece.kind].parts.map(part => {
          const chosen = selectedPiece.colours?.[part.id];
          return <Swatches key={part.id} label={part.label} value={partColour(selectedPiece, part.id)}
            options={[{ name: 'Original', colour: part.colour }, ...FURNITURE_SWATCHES.filter(swatch => swatch.colour !== part.colour)]}
            named={chosen ? swatchName(FURNITURE_SWATCHES, chosen) : 'Original'}
            onChange={colour => { if (movePiece(withPartColour(selectedPiece, part.id, colour), false)) setAnnouncement(`${FURNITURE_CATALOGUE[selectedPiece.kind].label} ${part.label.toLowerCase()}: ${colour === part.colour ? 'original colour' : swatchName(FURNITURE_SWATCHES, colour).toLowerCase()}.`); }} />;
        })}
        {selectedPiece.colours && <button className="text-button" onClick={() => { const { colours: _colours, ...original } = selectedPiece; movePiece(original, false); setAnnouncement(`${FURNITURE_CATALOGUE[selectedPiece.kind].label} is back to its original colours.`); }}>Back to its original colours</button>}
      </div>
    </fieldset>}
    {selectedShelf && value.shelves[selectedShelf] !== undefined && <fieldset className="room-editor-piece">
      <legend>{MEDIA_UNITS[selectedShelf].label} shelves</legend>
      <div className="room-editor-row">
        <button className="button secondary" onClick={() => shiftShelf(selectedShelf, snapToGrid(value.shelves[selectedShelf]! - BIG_STEP))}>Slide left</button>
        <button className="button secondary" onClick={() => shiftShelf(selectedShelf, snapToGrid(value.shelves[selectedShelf]! + BIG_STEP))}>Slide right</button>
        <button className="button secondary" onClick={() => removeUnit(selectedShelf)}><Trash2 size={16} aria-hidden="true" />Take out</button>
      </div>
      <p className="room-editor-hint">The shelves stay against the back wall, facing the room, so browsing them works the same wherever they are. Taking them out keeps what’s on them.</p>
    </fieldset>}

    {placedShelves(value).length < MEDIA_TYPES.length && <fieldset className="room-editor-add room-editor-shelves">
      <legend>Add shelves</legend>
      <p className="room-editor-hint">Your shelves show in your room once you add them here.</p>
      <div className="room-editor-row">{MEDIA_TYPES.filter(media => value.shelves[media] === undefined).map(media =>
        <button key={media} className="button secondary" onClick={() => addUnit(media)}><Plus size={16} aria-hidden="true" />{MEDIA_UNITS[media].label} shelves</button>)}</div>
    </fieldset>}

    <fieldset className="room-editor-add">
      <legend>Add furniture</legend>
      <div className="catalogue-categories" role="group" aria-label="Furniture categories">{FURNITURE_CATEGORIES.map(({ id, label }) =>
        <button key={id} type="button" className="catalogue-category" aria-pressed={category === id} onClick={() => setCategory(id)}>{label}</button>)}</div>
      <div className="catalogue-grid" aria-label={FURNITURE_CATEGORIES.find(({ id }) => id === category)!.label} role="group">{kindsIn(category).map(kind => <button key={kind} className="catalogue-card" aria-label={`Add ${FURNITURE_CATALOGUE[kind].label.toLowerCase()}`} disabled={value.furniture.length >= MAX_FURNITURE} onClick={() => add(kind)}>
        <span className="catalogue-picture">{thumbnails[kind] ? <img src={thumbnails[kind]} alt="" /> : <span className="catalogue-placeholder" aria-hidden="true" />}</span>
        <span className="catalogue-label"><Plus size={14} aria-hidden="true" />{FURNITURE_CATALOGUE[kind].label}</span>
      </button>)}</div>
      {value.furniture.length >= MAX_FURNITURE && <p className="form-limit">Your room holds up to {MAX_FURNITURE} pieces.</p>}
    </fieldset>

    <fieldset className="room-editor-colours">
      <legend>Colours</legend>
      {PALETTE_PARTS.map(({ key, label }) => <Swatches key={key} label={label} value={value.palette[key]} options={PALETTE_SWATCHES[key]}
        named={swatchName(PALETTE_SWATCHES[key], value.palette[key])} onChange={colour => onChange({ ...value, palette: { ...value.palette, [key]: colour.toLowerCase() } })} />)}
    </fieldset>
  </div>;
}

// Walls ------------------------------------------------------------------------------------

/** Small drawings of what can hang on a wall, for the cards that add them. */
function DecorDrawing({ kind }: { kind: DecorKind }) {
  const frame = DECOR_CATALOGUE[kind].colour;
  return <svg viewBox="0 0 120 90" aria-hidden="true">
    {kind === 'print' && <><rect x="44" y="12" width="32" height="44" rx="1" fill={frame} /><rect x="48" y="16" width="24" height="36" fill="#efe6d2" /><path d="M50 46 L57 36 L62 42 L66 38 L70 46 Z" fill="#7d8d6c" /><circle cx="65" cy="24" r="3" fill="#c99a62" /></>}
    {kind === 'square' && <><rect x="41" y="16" width="38" height="38" rx="1" fill={frame} /><rect x="46" y="21" width="28" height="28" fill="#efe6d2" /><rect x="51" y="26" width="18" height="18" fill="#b98b67" /></>}
    {kind === 'poster' && <><rect x="40" y="8" width="40" height="56" fill="#e3d4b8" /><rect x="45" y="14" width="30" height="30" fill="#6f7f8f" /><rect x="45" y="49" width="22" height="3" fill="#8a7a64" /><rect x="45" y="55" width="16" height="3" fill="#a89780" />{[44, 76].map(x => <rect key={x} x={x - 3} y="6" width="6" height="5" rx="1" fill={frame} />)}</>}
    {kind === 'shelf' && <><rect x="30" y="46" width="60" height="6" rx="1" fill={frame} /><rect x="36" y="26" width="6" height="20" fill="#8c6f52" /><rect x="43" y="22" width="5" height="24" fill="#6f7f6a" /><rect x="49" y="28" width="6" height="18" fill="#b3876a" /><path d="M66 46 q4 -14 10 -14 q6 0 6 14 z" fill="#7d8d6c" /><rect x="70" y="38" width="10" height="8" rx="2" fill="#b18566" /></>}
    {kind === 'clock' && <><circle cx="60" cy="38" r="22" fill={frame} /><circle cx="60" cy="38" r="18" fill="#efe6d2" />{[0, 90, 180, 270].map(angle => <rect key={angle} x="59" y="21.5" width="2" height="4" fill="#7a826d" transform={`rotate(${angle} 60 38)`} />)}<path d="M60 38 V27 M60 38 L67 42" stroke="#435a4e" strokeWidth="2.4" strokeLinecap="round" /></>}
    <line x1="14" y1="74" x2="106" y2="74" stroke="currentColor" strokeOpacity=".18" strokeWidth="2" />
  </svg>;
}

function WallsTab({ value, onChange, apply, wall, setWall, selection, setSelection, snap, guides, setGuides, setAnnouncement, pictures }: TabProps & { wall: WallId; setWall: (wall: WallId) => void; pictures: Game[] }) {
  const view = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const span = WALL_SPAN[wall];
  // Seen from inside the room, the window wall runs from the front (left) to the back wall (right).
  const flip = wall === 'left';
  const sx = (u: number) => flip ? -u : u;
  const sy = (v: number) => ROOM.height - v;
  const box = { x: (flip ? -span.to : span.from) - 1, width: span.to - span.from + 2 };
  const finish = value.walls[wall];
  const decor = value.decor.filter(piece => piece.wall === wall);
  const selectedDecor = selection?.type === 'decor' ? value.decor.find(piece => piece.id === selection.id) ?? null : null;

  const placeOn = (piece: DecorPiece, announce = true) => apply(placeDecor(value, piece), design => describeDecor(design.decor.find(item => item.id === piece.id)!), announce);
  const shiftOpening = (opening: 'door' | 'window', at: number, announce = true) => apply(moveOpening(value, opening, at),
    design => opening === 'door' ? `Doorway, ${metres(design.openings.door - ROOM.left)} from the window wall` : `Window, ${metres(design.openings.window - WALL_Z)} out from the back wall`, announce);

  function setFinish(change: Partial<{ paint: string; pattern: WallPattern }>) {
    onChange({ ...value, walls: { ...value.walls, [wall]: { ...finish, ...change } } });
  }
  function add(kind: DecorKind) {
    const spot = freeWallSpot(value, wall, kind);
    if (!spot) { setAnnouncement(`There’s no free space on the ${WALL_LABELS[wall].toLowerCase()} for that.`); return; }
    const piece: DecorPiece = { id: `${kind}-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, kind, wall, ...spot };
    if (placeOn(piece, false)) {
      setSelection({ type: 'decor', id: piece.id });
      requestAnimationFrame(() => view.current?.querySelector<SVGGElement>(`[data-key="decor-${piece.id}"]`)?.focus({ preventScroll: true }));
      setAnnouncement(`${DECOR_CATALOGUE[kind].label} hung. ${describeDecor(piece)}. Use the arrow keys to move it.`);
    }
  }
  function remove(piece: DecorPiece) {
    onChange({ ...value, decor: value.decor.filter(item => item.id !== piece.id) });
    setSelection(null);
    setAnnouncement(`${DECOR_CATALOGUE[piece.kind].label} taken down.`);
  }

  function pointerDown(event: React.PointerEvent<SVGGElement>, key: string, at: [number, number], select: Selection) {
    const point = toSvg(view.current, event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { key, pointer: event.pointerId, offset: [sx(at[0]) - point[0], sy(at[1]) - point[1]] };
    setSelection(select);
  }
  /** Pointer position as wall coordinates (u, v), keeping the grab offset. */
  function pointerAt(event: React.PointerEvent, key: string): [number, number] | null {
    if (drag.current?.key !== key || drag.current.pointer !== event.pointerId) return null;
    const point = toSvg(view.current, event);
    if (!point) return null;
    const x = point[0] + drag.current.offset[0], y = point[1] + drag.current.offset[1];
    return [flip ? -x : x, ROOM.height - y];
  }
  function pointerUp(event: React.PointerEvent<SVGGElement>, key: string, done: () => void) {
    if (drag.current?.key !== key) return;
    drag.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    setGuides([]);
    done();
  }
  function landing(u: number, v: number, piece: DecorPiece): [number, number] {
    if (!snap) { setGuides([]); return [Math.round(u * 10) / 10, Math.round(v * 10) / 10]; }
    const [gu, gv] = [snapToGrid(u), snapToGrid(v)];
    const bounds = decorBounds({ ...piece, u: gu, v: gv });
    const { dx, dy, guides } = snapBounds({ x: bounds.u, y: bounds.v }, wallSnapTargets(value, wall, piece.id));
    setGuides(guides);
    return [gu + dx, gv + dy];
  }
  function decorKeys(event: React.KeyboardEvent, piece: DecorPiece) {
    const step = event.shiftKey ? BIG_STEP : STEP;
    const grid = (value: number) => snap ? snapToGrid(value) : value;
    // Left and Right follow the screen, so on the window wall they run the other way along u.
    const along = flip ? -1 : 1;
    const moves: Record<string, Partial<DecorPiece>> = {
      ArrowLeft: { u: grid(piece.u - step * along) }, ArrowRight: { u: grid(piece.u + step * along) }, ArrowUp: { v: grid(piece.v + step) }, ArrowDown: { v: grid(piece.v - step) },
    };
    if (moves[event.key]) { event.preventDefault(); setSelection({ type: 'decor', id: piece.id }); placeOn({ ...piece, ...moves[event.key] }); }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(piece); }
  }
  function openingKeys(event: React.KeyboardEvent, opening: 'door' | 'window') {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault(); setSelection({ type: opening });
    const step = (event.shiftKey ? BIG_STEP : STEP) * (event.key === 'ArrowLeft' ? -1 : 1) * (flip ? -1 : 1);
    const at = value.openings[opening] + step;
    shiftOpening(opening, snap ? snapToGrid(at) : at);
  }

  const doorX: [number, number] = [value.openings.door - DOOR_HALF_WIDTH, value.openings.door + DOOR_HALF_WIDTH];
  const windowU: [number, number] = [value.openings.window - WINDOW_HALF_WIDTH, value.openings.window + WINDOW_HALF_WIDTH];
  const rect = (u: [number, number], v: [number, number]) => ({ x: Math.min(sx(u[0]), sx(u[1])), y: sy(v[1]), width: Math.abs(u[1] - u[0]), height: v[1] - v[0] });

  return <div role="tabpanel" id="room-panel-walls" aria-labelledby="room-tab-walls" className="room-editor-panel">
    <div className="wall-choices" role="radiogroup" aria-label="Which wall">
      {WALL_IDS.map(id => <button key={id} role="radio" aria-checked={wall === id} className={wall === id ? 'selected' : ''} onClick={() => setWall(id)}>{WALL_LABELS[id]}</button>)}
    </div>
    <p className="room-editor-help" id="room-wall-help">Seen from inside the room. Drag the {wall === 'back' ? 'doorway' : 'window'} along the wall, and drag things you hang to move them, or select one and use the arrow keys (Shift for bigger steps). Delete takes a picture down.{wall === 'back' ? ' The shelves move on the floor plan.' : ''}</p>
    <div className="room-plan-frame">
      <svg ref={view} className="room-wall" viewBox={`${box.x} -0.6 ${box.width} ${ROOM.height + 1.4}`} role="group" aria-label={`${WALL_LABELS[wall]}, seen from inside the room`} aria-describedby="room-wall-help">
        <defs>
          <pattern id="wall-stripes" width="1" height="4" patternUnits="userSpaceOnUse"><rect x="0.5" width="0.5" height="4" fill="rgb(60 45 30 / .1)" /></pattern>
          <pattern id="wall-check" width="2" height="2" patternUnits="userSpaceOnUse"><rect width="1" height="2" fill="rgb(60 45 30 / .07)" /><rect width="2" height="1" fill="rgb(60 45 30 / .07)" /></pattern>
          <pattern id="wall-floral" width="1" height="1" patternUnits="userSpaceOnUse"><circle cx="0.5" cy="0.5" r="0.14" fill="rgb(70 50 35 / .18)" /></pattern>
        </defs>
        <rect className="wall-surface" x={sx(flip ? span.to : span.from)} y={0} width={span.to - span.from} height={ROOM.height} style={{ fill: finish.paint }} />
        {finish.pattern !== 'plain' && finish.pattern !== 'panelling' && <rect x={sx(flip ? span.to : span.from)} y={0} width={span.to - span.from} height={ROOM.height} fill={`url(#wall-${finish.pattern})`} aria-hidden="true" />}
        {finish.pattern === 'panelling' && <rect className="wall-panelling" {...rect([span.from, span.to], [1.4, 6.95])} aria-hidden="true" />}
        <rect className="wall-skirting" {...rect([span.from, span.to], [0, 0.86])} style={{ fill: value.palette.trim }} aria-hidden="true" />

        {wall === 'back' && <>
          {placedShelves(value).map(media => {
            const x = value.shelves[media]!;
            return <g key={media} className="wall-fixed" aria-hidden="true">
              <rect className="wall-dressing" {...rect([x - SHELF_HALF_WIDTH, x + SHELF_HALF_WIDTH], [3.8, SHELF_DRESSING_TOP[media]])} />
              <rect {...rect([x - SHELF_HALF_WIDTH, x + SHELF_HALF_WIDTH], [0, 3.8])} />
              <text className="plan-label" x={sx(x)} y={sy(2)}>{MEDIA_UNITS[media].label}</text>
            </g>;
          })}
          <g data-key="door" className={`wall-opening ${selection?.type === 'door' ? 'selected' : ''}`} role="button" tabIndex={0} aria-pressed={selection?.type === 'door'}
            aria-label={`Doorway, ${metres(value.openings.door - ROOM.left)} from the window wall. Use Left and Right to move it.`}
            onPointerDown={event => pointerDown(event, 'door', [value.openings.door, 0], { type: 'door' })}
            onPointerMove={event => { const at = pointerAt(event, 'door'); if (!at) return; const next = moveOpening(value, 'door', snap ? snapToGrid(at[0]) : at[0]); if (typeof next !== 'string') onChange(next); }}
            onPointerUp={event => pointerUp(event, 'door', () => setAnnouncement(`Doorway, ${metres(value.openings.door - ROOM.left)} from the window wall`))}
            onPointerCancel={event => pointerUp(event, 'door', () => {})}
            onKeyDown={event => openingKeys(event, 'door')} onFocus={() => setSelection({ type: 'door' })}>
            <rect className="wall-casing" {...rect([doorX[0] - DOOR_CASING, doorX[1] + DOOR_CASING], [0, DOOR.height + DOOR_CASING])} style={{ fill: value.palette.trim }} />
            <rect className="wall-door" {...rect(doorX, [0, DOOR.height])} />
            <text className="plan-label" x={sx(value.openings.door)} y={sy(DOOR.height / 2)}>Doorway</text>
          </g>
        </>}
        {wall === 'left' && <g data-key="window" className={`wall-opening ${selection?.type === 'window' ? 'selected' : ''}`} role="button" tabIndex={0} aria-pressed={selection?.type === 'window'}
          aria-label={`Window, ${metres(value.openings.window - WALL_Z)} out from the back wall. Use Left and Right to move it.`}
          onPointerDown={event => pointerDown(event, 'window', [value.openings.window, 0], { type: 'window' })}
          onPointerMove={event => { const at = pointerAt(event, 'window'); if (!at) return; const next = moveOpening(value, 'window', snap ? snapToGrid(at[0]) : at[0]); if (typeof next !== 'string') onChange(next); }}
          onPointerUp={event => pointerUp(event, 'window', () => setAnnouncement(`Window, ${metres(value.openings.window - WALL_Z)} out from the back wall`))}
          onPointerCancel={event => pointerUp(event, 'window', () => {})}
          onKeyDown={event => openingKeys(event, 'window')} onFocus={() => setSelection({ type: 'window' })}>
          <rect className="wall-curtain" {...rect([windowU[0] - WINDOW_CURTAIN, windowU[0]], [2.6, WINDOW.head + 1.3])} style={{ fill: value.palette.curtain }} />
          <rect className="wall-curtain" {...rect([windowU[1], windowU[1] + WINDOW_CURTAIN], [2.6, WINDOW.head + 1.3])} style={{ fill: value.palette.curtain }} />
          <rect className="wall-casing" {...rect([windowU[0] - 0.45, windowU[1] + 0.45], [WINDOW.sill - 0.45, WINDOW.head + 0.45])} style={{ fill: value.palette.trim }} />
          <rect className="wall-glass" {...rect(windowU, [WINDOW.sill, WINDOW.head])} />
          <text className="plan-label" x={sx(value.openings.window)} y={sy((WINDOW.sill + WINDOW.head) / 2)}>Window</text>
        </g>}

        {decor.map(piece => {
          const key = `decor-${piece.id}`, bounds = decorBounds(piece), active = selection?.type === 'decor' && selection.id === piece.id;
          return <g key={piece.id} data-key={key} className={`wall-decor kind-${piece.kind} ${active ? 'selected' : ''}`} role="button" tabIndex={0} aria-pressed={active}
            aria-label={`${DECOR_CATALOGUE[piece.kind].label}. ${describeDecor(piece)}`}
            onPointerDown={event => pointerDown(event, key, [piece.u, piece.v], { type: 'decor', id: piece.id })}
            onPointerMove={event => { const at = pointerAt(event, key); if (!at) return; const [u, v] = landing(at[0], at[1], piece); const next = placeDecor(value, { ...piece, u, v }); if (typeof next !== 'string') onChange(next); }}
            onPointerUp={event => pointerUp(event, key, () => { const placed = value.decor.find(item => item.id === piece.id); if (placed) setAnnouncement(describeDecor(placed)); })}
            onPointerCancel={event => pointerUp(event, key, () => {})}
            onKeyDown={event => decorKeys(event, piece)} onFocus={() => setSelection({ type: 'decor', id: piece.id })}>
            <rect {...rect(bounds.u, bounds.v)} rx={piece.kind === 'shelf' ? 0.15 : piece.kind === 'clock' ? (bounds.u[1] - bounds.u[0]) / 2 : 0.08}
              style={{ fill: piece.kind === 'shelf' ? 'transparent' : decorColour(piece), stroke: decorColour(piece) }} />
            {piece.kind === 'shelf' ? <rect {...rect(bounds.u, [bounds.v[0], bounds.v[0] + 0.3])} style={{ fill: decorColour(piece) }} />
              : piece.kind === 'clock' ? <circle className="wall-art" cx={sx(piece.u)} cy={sy(piece.v)} r={(bounds.u[1] - bounds.u[0]) / 2 - 0.25} />
              : (() => {
                const inner = rect([bounds.u[0] + 0.5, bounds.u[1] - 0.5], [bounds.v[0] + 0.5, bounds.v[1] - 0.5]);
                const chosen = pictures.find(picture => picture.id === piece.art);
                return chosen ? <image href={chosen.cover} {...inner} preserveAspectRatio="xMidYMid slice" /> : <rect className="wall-art" {...inner} />;
              })()}
            <text className="plan-label plan-piece-label" x={sx(piece.u)} y={sy(piece.v) + 0.3}>{DECOR_SHORT[piece.kind]}</text>
          </g>;
        })}
        {guides.map((guide, index) => guide.axis === 'x'
          ? <line key={index} className="plan-guide" x1={sx(guide.at)} y1={0} x2={sx(guide.at)} y2={ROOM.height} />
          : <line key={index} className="plan-guide" x1={box.x} y1={sy(guide.at)} x2={box.x + box.width} y2={sy(guide.at)} />)}
        <text className="plan-label plan-fixed-label" x={box.x + box.width / 2} y={ROOM.height + 0.6}>Floor</text>
      </svg>
    </div>

    {selectedDecor && <fieldset className="room-editor-piece">
      <legend>{DECOR_CATALOGUE[selectedDecor.kind].label}</legend>
      <div className="room-editor-row"><button className="button secondary" onClick={() => remove(selectedDecor)}><Trash2 size={16} aria-hidden="true" />Take down</button></div>
      {hasPicture(selectedDecor.kind) && <PicturePicker key={selectedDecor.id} piece={selectedDecor} pictures={pictures} onChoose={art => {
        const { art: _previous, ...rest } = selectedDecor;
        const chosen = pictures.find(picture => picture.id === art);
        if (placeOn(art ? { ...rest, art } : rest, false)) setAnnouncement(chosen ? `${chosen.title} is in the ${DECOR_CATALOGUE[selectedDecor.kind].label.toLowerCase()}.` : 'A picture will be chosen for you.');
      }} />}
      <Swatches label={`${DECOR_CATALOGUE[selectedDecor.kind].part} colour`} value={decorColour(selectedDecor)}
        options={[{ name: 'Original', colour: DECOR_CATALOGUE[selectedDecor.kind].colour }, ...FURNITURE_SWATCHES]}
        named={selectedDecor.colour ? swatchName(FURNITURE_SWATCHES, selectedDecor.colour) : 'Original'}
        onChange={colour => placeOn({ ...selectedDecor, colour: colour === DECOR_CATALOGUE[selectedDecor.kind].colour ? undefined : colour }, false)} />
    </fieldset>}

    <fieldset className="room-editor-add">
      <legend>Hang on the {WALL_LABELS[wall].toLowerCase()}</legend>
      <div className="catalogue-grid">{DECOR_KINDS.map(kind => <button key={kind} className="catalogue-card" aria-label={`Hang a ${DECOR_CATALOGUE[kind].label.toLowerCase()}`} disabled={value.decor.length >= MAX_DECOR} onClick={() => add(kind)}>
        <span className="catalogue-picture"><DecorDrawing kind={kind} /></span>
        <span className="catalogue-label"><Plus size={14} aria-hidden="true" />{DECOR_CATALOGUE[kind].label}</span>
      </button>)}</div>
      {value.decor.length >= MAX_DECOR && <p className="form-limit">Your walls hold up to {MAX_DECOR} things.</p>}
    </fieldset>

    <fieldset className="room-editor-colours">
      <legend>{WALL_LABELS[wall]} finish</legend>
      <Swatches label="Paint" value={finish.paint} options={WALL_SWATCHES} named={swatchName(WALL_SWATCHES, finish.paint)} onChange={paint => setFinish({ paint: paint.toLowerCase() })} />
      <div className="pattern-choices" role="radiogroup" aria-label="Wallpaper">
        <span className="swatches-label">Wallpaper</span>
        <div className="room-editor-row">{WALL_PATTERNS.map(pattern => <button key={pattern} role="radio" aria-checked={finish.pattern === pattern} className={`pattern-choice pattern-${pattern}`} onClick={() => setFinish({ pattern })}>
          <span className="pattern-sample" aria-hidden="true" style={{ backgroundColor: finish.paint }} />{PATTERN_LABELS[pattern]}</button>)}</div>
      </div>
      <div className="room-editor-row"><button className="text-button" onClick={() => onChange({ ...value, walls: Object.fromEntries(WALL_IDS.map(id => [id, { ...finish }])) as RoomDesign['walls'] })}>Use this finish on both walls</button></div>
    </fieldset>
  </div>;
}

/** Which shelf a frame's picker opens on: album covers suit square frames, film posters suit posters. */
const PICTURE_TYPE: Record<PictureKind, MediaType> = { print: 'game', square: 'music', poster: 'film' };

/** Choose the cover a frame or poster shows, from the owner's own shelves. */
function PicturePicker({ piece, pictures, onChoose }: { piece: DecorPiece; pictures: Game[]; onChoose: (art: string | undefined) => void }) {
  const chosen = pictures.find(picture => picture.id === piece.art);
  const [type, setType] = useState<MediaType>(chosen ? mediaTypeOf(chosen) : PICTURE_TYPE[piece.kind as PictureKind]);
  const [query, setQuery] = useState('');
  const shown = pictures.filter(picture => mediaTypeOf(picture) === type && picture.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <fieldset className="picture-picker">
    <legend>Picture <span className="legend-note">· {chosen ? chosen.title : 'chosen for you'}</span></legend>
    {pictures.length ? <>
      <div className="picture-filters">
        <div className="picture-types" role="radiogroup" aria-label="Covers from">
          {MEDIA_TYPES.map(media => <button key={media} type="button" role="radio" aria-checked={type === media} onClick={() => setType(media)}>
            {MEDIA_UNITS[media].label} <span className="unit-count">{pictures.filter(picture => mediaTypeOf(picture) === media).length}</span></button>)}
        </div>
        <label className="picture-search">Find a picture<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search your shelves…" /></label>
      </div>
      <div className="picture-grid" role="group" aria-label={`${MEDIA_UNITS[type].label} covers`}>
        {shown.map(picture => <button key={picture.id} type="button" className="picture-choice" aria-pressed={piece.art === picture.id} aria-label={picture.title} title={picture.title} onClick={() => onChoose(picture.id)}>
          <img src={picture.cover} alt="" loading="lazy" /></button>)}
      </div>
      {!shown.length && <p className="room-editor-hint">{query ? 'No covers match. Try another title.' : `There are no ${MEDIA_UNITS[type].countLabel} with covers on your shelves.`}</p>}
      {piece.art && <button type="button" className="text-button" onClick={() => onChoose(undefined)}>Choose one for me instead</button>}
    </> : <p className="room-editor-hint">Put something with a cover on your shelves to choose a picture. Until then, one is chosen for you.</p>}
  </fieldset>;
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

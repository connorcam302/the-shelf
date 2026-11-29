import { ARMCHAIR, CORNER_PLANT, DOOR, FLOOR_LAMP, GUITAR, ROOM, SIDE_TABLE, WALL_Z } from './room-layout';
import { MEDIA_TYPES, MEDIA_UNITS } from './media';

/**
 * A member's room: its paint and floor, and which furniture stands where. Saved per member
 * (room_layouts, migration 008) and drawn by RoomArchitecture and RoomFurnishings. The three
 * media cabinets are fixed: the camera journeys between them depend on their positions.
 */
export type RoomPalette = { wall: string; trim: string; floor: string; curtain: string };
export type FurnitureKind = 'armchair' | 'lamp' | 'table' | 'plant' | 'guitar' | 'rug';
export type FurniturePiece = {
  id: string; kind: FurnitureKind;
  /** Floor position of the piece's origin, in scene units. */
  x: number; z: number;
  /** Turn about the vertical axis, in radians, in [-π, π). */
  turn: number;
  /** Tint for the piece's main colourable part; the catalogue default when absent. */
  colour?: string;
};
export type RoomDesign = { version: 1; palette: RoomPalette; furniture: FurniturePiece[] };

/** Floor footprint in the piece's own frame, before its turn: x and z extents. */
type Footprint = { x: [number, number]; z: [number, number] };
export type CatalogueEntry = {
  label: string; footprint: Footprint;
  /** What `colour` tints, for labels. */
  part: string; colour: string;
  /** Rugs lie flat: other furniture stands on them. */
  flat?: boolean;
};

// Measured from the models in src/components/room-furnishings.tsx (corners are built at 1/3.5 scale).
export const FURNITURE_CATALOGUE: Record<FurnitureKind, CatalogueEntry> = {
  armchair: { label: 'Armchair', part: 'Upholstery', colour: '#65765d', footprint: { x: [-3.26, 3.26], z: [0.1, 5.25] } },
  lamp: { label: 'Floor lamp', part: 'Shade', colour: '#e9d9b7', footprint: { x: [-1, 1], z: [-1, 1] } },
  table: { label: 'Side table', part: 'Tabletop', colour: '#907050', footprint: { x: [-2, 2], z: [-2, 2] } },
  plant: { label: 'Fiddle-leaf fig', part: 'Pot', colour: '#b18566', footprint: { x: [-1.6, 1.6], z: [-1.6, 1.6] } },
  guitar: { label: 'Guitar on a stand', part: 'Body', colour: '#8a5531', footprint: { x: [-1.7, 1.7], z: [-1.1, 0.8] } },
  rug: { label: 'Rug', part: 'Rug', colour: '#a76f57', flat: true, footprint: { x: [-5.2, 5.2], z: [-4.1, 4.1] } },
};
export const FURNITURE_KINDS = Object.keys(FURNITURE_CATALOGUE) as FurnitureKind[];
export const MAX_FURNITURE = 30;

/** Today's room, exactly as it was before rooms could be customised. */
export const DEFAULT_ROOM_DESIGN: RoomDesign = {
  version: 1,
  palette: { wall: '#daccb7', trim: '#e7ddcb', floor: '#c4ad8c', curtain: '#9aa58b' },
  furniture: [
    { id: 'rug', kind: 'rug', x: ARMCHAIR.x + 0.4, z: 6.4, turn: -0.06 },
    { id: 'armchair', kind: 'armchair', x: ARMCHAIR.x, z: ARMCHAIR.z, turn: ARMCHAIR.turn },
    { id: 'lamp', kind: 'lamp', x: FLOOR_LAMP.x, z: FLOOR_LAMP.z, turn: 0 },
    { id: 'table', kind: 'table', x: SIDE_TABLE.x, z: SIDE_TABLE.z, turn: 0 },
    { id: 'plant', kind: 'plant', x: CORNER_PLANT.x, z: CORNER_PLANT.z, turn: 0 },
    { id: 'guitar', kind: 'guitar', x: GUITAR.x, z: GUITAR.z, turn: -0.2 },
  ],
};

/** Curated, warm swatches; any colour can still be chosen. */
export const PALETTE_SWATCHES: Record<keyof RoomPalette, { name: string; colour: string }[]> = {
  wall: [
    { name: 'Linen', colour: '#daccb7' }, { name: 'Chalk', colour: '#e8e0d0' }, { name: 'Oat', colour: '#c9b8a0' },
    { name: 'Sage', colour: '#b8c2ae' }, { name: 'Mist', colour: '#c7cfd4' }, { name: 'Clay', colour: '#d9b9a3' },
  ],
  trim: [
    { name: 'Cream', colour: '#e7ddcb' }, { name: 'White', colour: '#f2ede3' }, { name: 'Oak', colour: '#b59a78' }, { name: 'Umber', colour: '#6f6457' },
  ],
  floor: [
    { name: 'Honey oak', colour: '#c4ad8c' }, { name: 'Pale ash', colour: '#dcc9aa' }, { name: 'Walnut', colour: '#9c7652' }, { name: 'Dark oak', colour: '#7d5d45' },
  ],
  curtain: [
    { name: 'Sage', colour: '#9aa58b' }, { name: 'Sand', colour: '#c9a27e' }, { name: 'Dusk', colour: '#8a9bb0' }, { name: 'Terracotta', colour: '#b27a6a' },
  ],
};
export const FURNITURE_SWATCHES: { name: string; colour: string }[] = [
  { name: 'Moss', colour: '#65765d' }, { name: 'Terracotta', colour: '#a76f57' }, { name: 'Slate blue', colour: '#5f7285' }, { name: 'Straw', colour: '#c6b58b' },
  { name: 'Chestnut', colour: '#8a5531' }, { name: 'Linen', colour: '#e9d9b7' }, { name: 'Heather', colour: '#7b6a86' }, { name: 'Forest', colour: '#4f5b4c' },
];

/** Furniture stands inside the walls and in front of the open edge. */
export const PLACEABLE = { left: ROOM.left, right: ROOM.right, back: WALL_Z, front: ROOM.front - 1 } as const;
/** Areas furniture can't cover: the fixed cabinets against the back wall and the doorway. */
export const BLOCKED: { label: string; x: [number, number]; z: [number, number] }[] = [
  ...MEDIA_TYPES.map(type => ({ label: `${MEDIA_UNITS[type].label} cabinet`, x: [MEDIA_UNITS[type].x - 3.5, MEDIA_UNITS[type].x + 3.5] as [number, number], z: [WALL_Z, 1.45] as [number, number] })),
  { label: 'Doorway', x: [DOOR.left - 0.6, DOOR.right + 0.6], z: [WALL_Z, 3] },
];

const HEX = /^#[0-9a-f]{6}$/i;
const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** Normalizes a turn to [-π, π). */
export function normalizeTurn(turn: number): number {
  if (turn >= -Math.PI && turn < Math.PI) return turn;
  const full = Math.PI * 2;
  return ((turn + Math.PI) % full + full) % full - Math.PI;
}

/** The floor area a piece covers, as an axis-aligned box around its turned footprint. */
export function pieceBounds(piece: Pick<FurniturePiece, 'kind' | 'x' | 'z' | 'turn'>): { x: [number, number]; z: [number, number] } {
  const { footprint } = FURNITURE_CATALOGUE[piece.kind];
  const cos = Math.cos(piece.turn), sin = Math.sin(piece.turn);
  const xs: number[] = [], zs: number[] = [];
  for (const x of footprint.x) for (const z of footprint.z) {
    // three.js turns about +y: x' = x cos + z sin, z' = −x sin + z cos.
    xs.push(piece.x + x * cos + z * sin); zs.push(piece.z - x * sin + z * cos);
  }
  return { x: [Math.min(...xs), Math.max(...xs)], z: [Math.min(...zs), Math.max(...zs)] };
}

const overlaps = (a: [number, number], b: [number, number]) => a[0] < b[1] && b[0] < a[1];

/** Why a piece can't stand where it is, or null if it can. */
export function placementProblem(piece: Pick<FurniturePiece, 'kind' | 'x' | 'z' | 'turn'>): string | null {
  const bounds = pieceBounds(piece);
  const slack = 0.01;
  if (bounds.x[0] < PLACEABLE.left - slack || bounds.x[1] > PLACEABLE.right + slack
    || bounds.z[0] < PLACEABLE.back - slack || bounds.z[1] > PLACEABLE.front + slack) return 'It needs to stay inside the room.';
  const blocked = BLOCKED.find(area => overlaps(bounds.x, area.x) && overlaps(bounds.z, area.z));
  return blocked ? `It would cover the ${blocked.label.toLowerCase()}.` : null;
}

/** Moves a piece as far as the walls allow, keeping it inside the room. */
export function clampPiece<T extends Pick<FurniturePiece, 'kind' | 'x' | 'z' | 'turn'>>(piece: T): T {
  const bounds = pieceBounds(piece);
  const dx = Math.max(0, PLACEABLE.left - bounds.x[0]) - Math.max(0, bounds.x[1] - PLACEABLE.right);
  const dz = Math.max(0, PLACEABLE.back - bounds.z[0]) - Math.max(0, bounds.z[1] - PLACEABLE.front);
  return { ...piece, x: round(piece.x + dx), z: round(piece.z + dz) };
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Places a piece (new, or an updated copy of an existing one by id): clamped inside the room,
 * and refused if it would cover a cabinet or the doorway. Returns the new design, or a reason.
 */
export function placePiece(design: RoomDesign, piece: FurniturePiece): RoomDesign | string {
  const placed = clampPiece({ ...piece, turn: normalizeTurn(piece.turn) });
  const problem = placementProblem(placed);
  if (problem) return problem;
  const exists = design.furniture.some(item => item.id === piece.id);
  if (!exists && design.furniture.length >= MAX_FURNITURE) return `A room can hold up to ${MAX_FURNITURE} pieces.`;
  return { ...design, furniture: exists ? design.furniture.map(item => item.id === piece.id ? placed : item) : [...design.furniture, placed] };
}

/**
 * Finds a free spot for a new piece: near the middle of the room, then further out, so
 * adding never fails while there's floor left. Returns null if nowhere fits.
 */
export function freeSpot(design: RoomDesign, kind: FurnitureKind): { x: number; z: number } | null {
  const centre = { x: (PLACEABLE.left + PLACEABLE.right) / 2, z: 9 };
  const taken = design.furniture.filter(item => !FURNITURE_CATALOGUE[item.kind].flat).map(pieceBounds);
  const flat = FURNITURE_CATALOGUE[kind].flat;
  let fallback: { x: number; z: number } | null = null;
  for (let ring = 0; ring < 40; ring++) {
    for (let step = 0; step < Math.max(1, ring * 6); step++) {
      const angle = (step / Math.max(1, ring * 6)) * Math.PI * 2;
      const spot = { x: round(centre.x + Math.cos(angle) * ring * 1.5), z: round(centre.z + Math.sin(angle) * ring * 0.9) };
      const candidate = { kind, ...spot, turn: 0 };
      if (placementProblem(candidate)) continue;
      fallback ??= spot;
      const bounds = pieceBounds(candidate);
      if (flat || !taken.some(other => overlaps(bounds.x, other.x) && overlaps(bounds.z, other.z))) return spot;
    }
  }
  return fallback;
}

/** Strictly validates a saved or submitted room design. */
export function parseRoomDesign(value: unknown): RoomDesign | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'That room design isn’t valid.';
  const { version, palette, furniture } = value as Record<string, unknown>;
  if (version !== 1) return 'That room design isn’t valid.';
  if (typeof palette !== 'object' || palette === null || Array.isArray(palette)) return 'Choose the room’s colours.';
  const colours = palette as Record<string, unknown>;
  for (const key of ['wall', 'trim', 'floor', 'curtain'] as const) {
    if (typeof colours[key] !== 'string' || !HEX.test(colours[key] as string)) return 'Choose a valid colour for each part of the room.';
  }
  if (!Array.isArray(furniture) || furniture.length > MAX_FURNITURE) return `A room can hold up to ${MAX_FURNITURE} pieces.`;
  const ids = new Set<string>();
  const pieces: FurniturePiece[] = [];
  for (const item of furniture) {
    if (typeof item !== 'object' || item === null) return 'That furniture isn’t valid.';
    const { id, kind, x, z, turn, colour } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !ID.test(id) || ids.has(id)) return 'Each piece of furniture needs its own ID.';
    if (typeof kind !== 'string' || !(kind in FURNITURE_CATALOGUE)) return 'That furniture isn’t available.';
    if (![x, z, turn].every(number => typeof number === 'number' && Number.isFinite(number))) return 'That furniture position isn’t valid.';
    if (colour !== undefined && (typeof colour !== 'string' || !HEX.test(colour))) return 'Choose a valid furniture colour.';
    const piece: FurniturePiece = { id, kind: kind as FurnitureKind, x: x as number, z: z as number, turn: normalizeTurn(turn as number),
      ...(colour ? { colour: (colour as string).toLowerCase() } : {}) };
    const problem = placementProblem(piece);
    if (problem) return `${FURNITURE_CATALOGUE[piece.kind].label}: ${problem}`;
    ids.add(id); pieces.push(piece);
  }
  return {
    version: 1,
    palette: { wall: (colours.wall as string).toLowerCase(), trim: (colours.trim as string).toLowerCase(),
      floor: (colours.floor as string).toLowerCase(), curtain: (colours.curtain as string).toLowerCase() },
    furniture: pieces,
  };
}

/** A saved design, or the default room when there is none or it no longer validates. */
export function roomDesignOrDefault(value: unknown): RoomDesign {
  if (value === undefined || value === null) return DEFAULT_ROOM_DESIGN;
  const parsed = parseRoomDesign(value);
  return typeof parsed === 'string' ? DEFAULT_ROOM_DESIGN : parsed;
}

export const pieceColour = (piece: Pick<FurniturePiece, 'kind' | 'colour'>) => piece.colour ?? FURNITURE_CATALOGUE[piece.kind].colour;

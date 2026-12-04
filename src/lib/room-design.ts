import { ARMCHAIR, CORNER_PLANT, DOOR, FLOOR_LAMP, GUITAR, ROOM, SIDE_TABLE, WALL_Z, WINDOW } from './room-layout';
import { MEDIA_TYPES, MEDIA_UNITS, type MediaType } from './media';

/**
 * A member's room: its walls, openings, media shelves, wall decor and furniture. Saved per
 * person (rooms, migration 015) and drawn by RoomArchitecture, RoomFurnishings and
 * ShelfScene. Version 1 designs (one wall colour, fixed shelves) upgrade on read.
 *
 * Coordinates are scene units (1 unit ≈ 11.6 cm). The floor plan uses x (window wall →
 * right) and z (back wall → front). Walls use u along the wall and v up from the floor:
 * on the back wall u is x; on the window (left) wall u is z.
 */
export type RoomPalette = { trim: string; floor: string; curtain: string };
export type WallId = 'back' | 'left';
export const WALL_IDS: WallId[] = ['back', 'left'];
export const WALL_LABELS: Record<WallId, string> = { back: 'Back wall', left: 'Window wall' };
export const WALL_PATTERNS = ['plain', 'stripes', 'panelling', 'floral', 'check'] as const;
export type WallPattern = typeof WALL_PATTERNS[number];
export const PATTERN_LABELS: Record<WallPattern, string> = { plain: 'Plain paint', stripes: 'Stripes', panelling: 'Panelling', floral: 'Floral', check: 'Check' };
export type WallFinish = { paint: string; pattern: WallPattern };

export type FurnitureKind = 'armchair' | 'lamp' | 'table' | 'plant' | 'guitar' | 'rug'
  | 'sofa' | 'coffee-table' | 'bookcase' | 'desk' | 'pouffe' | 'sideboard'
  | 'bed' | 'fireplace' | 'tv-stand' | 'beanbag'
  | 'rocking-chair' | 'gaming-chair' | 'dining-table' | 'console-table' | 'pc-desk' | 'arcade'
  | 'drawers' | 'cube-shelf' | 'arc-lamp' | 'lantern' | 'snake-plant' | 'cactus' | 'monstera' | 'piano';
export type FurniturePiece = {
  id: string; kind: FurnitureKind;
  /** Floor position of the piece's origin. */
  x: number; z: number;
  /** Turn about the vertical axis, in radians: a multiple of 15°, in [-π, π). */
  turn: number;
  /** A colour for each of its parts (by part ID, see FURNITURE_CATALOGUE); the catalogue default for any not set. */
  colours?: Partial<Record<string, string>>;
  /** Fireplaces only: false when the owner leaves the fire out. Absent means it's lit. */
  lit?: false;
};

export type DecorKind = 'print' | 'square' | 'poster' | 'shelf' | 'clock';
/** Decor that shows a cover from its owner's shelves. */
export type PictureKind = Exclude<DecorKind, 'shelf' | 'clock'>;
export const hasPicture = (kind: DecorKind): kind is PictureKind => kind !== 'shelf' && kind !== 'clock';
export type DecorPiece = {
  id: string; kind: DecorKind; wall: WallId;
  /** Centre along the wall (u) and height of the centre above the floor (v). */
  u: number; v: number;
  /** Frame, shelf or clock rim colour; the catalogue default when absent. */
  colour?: string;
  /**
   * The shelf item whose cover is shown, chosen by the room's owner. Absent, or no longer on
   * their shelves, and a cover is chosen automatically. Floating shelves and clocks have no picture.
   */
  art?: string;
};

export type RoomDesign = {
  version: 2;
  palette: RoomPalette;
  walls: Record<WallId, WallFinish>;
  /** Centre of the doorway along the back wall (x), and of the window along the window wall (z). */
  openings: { door: number; window: number };
  /**
   * Centre of each media shelving unit along the back wall (x). A personal room has only the
   * units its owner has added; a type that's missing isn't in the room.
   */
  shelves: Partial<Record<MediaType, number>>;
  decor: DecorPiece[];
  furniture: FurniturePiece[];
};

/** Floor footprint in the piece's own frame, before its turn: x and z extents. */
type Footprint = { x: [number, number]; z: [number, number] };
/** A part of a piece that can be recoloured; `colour` is its original (and the shade it's tinted relative to). */
export type ColourPart = { id: string; label: string; colour: string };
/** The groups the room editor sorts its furniture into, in the order it shows them. */
export const FURNITURE_CATEGORIES = [
  { id: 'seats', label: 'Seats' }, { id: 'tables', label: 'Tables' }, { id: 'computers', label: 'Computers and screens' },
  { id: 'storage', label: 'Storage' }, { id: 'lighting', label: 'Lighting' }, { id: 'plants', label: 'Plants' },
  { id: 'music', label: 'Music' }, { id: 'cosy', label: 'Bed, fire and rug' },
] as const;
export type FurnitureCategory = typeof FURNITURE_CATEGORIES[number]['id'];
export type CatalogueEntry = {
  label: string; category: FurnitureCategory; footprint: Footprint;
  /** Its colourable parts; the first is the main one, shown on the floor plan. */
  parts: ColourPart[];
  /** Rugs lie flat: other furniture stands on them. */
  flat?: boolean;
  /**
   * Round pieces collide as a circle this size at floor level (a lamp's base, a table's feet,
   * a pot), so a shade, tabletop or leaves can overhang a neighbour. Others collide as their
   * turned footprint.
   */
  radius?: number;
};

// Measured from the models in src/components/room-furnishings.tsx (corners are built at 1/3.5 scale).
export const FURNITURE_CATALOGUE: Record<FurnitureKind, CatalogueEntry> = {
  armchair: { label: 'Armchair', category: 'seats', footprint: { x: [-3.26, 3.26], z: [0.1, 5.25] }, parts: [
    { id: 'upholstery', label: 'Upholstery', colour: '#65765d' }, { id: 'cushion', label: 'Cushion', colour: '#b47f61' },
    { id: 'throw', label: 'Throw', colour: '#c6b58b' }, { id: 'frame', label: 'Wooden frame', colour: '#72573f' }] },
  lamp: { label: 'Floor lamp', category: 'lighting', radius: 1, footprint: { x: [-1, 1], z: [-1, 1] }, parts: [
    { id: 'shade', label: 'Shade', colour: '#e9d9b7' }, { id: 'stand', label: 'Stand', colour: '#9a8764' }] },
  table: { label: 'Side table', category: 'tables', radius: 1.5, footprint: { x: [-2, 2], z: [-2, 2] }, parts: [
    { id: 'wood', label: 'Wood', colour: '#907050' }, { id: 'books', label: 'Books', colour: '#b18765' }, { id: 'mug', label: 'Mug', colour: '#c6b995' }] },
  plant: { label: 'Fiddle-leaf fig', category: 'plants', radius: 1.15, footprint: { x: [-1.6, 1.6], z: [-1.6, 1.6] }, parts: [
    { id: 'pot', label: 'Pot', colour: '#b18566' }, { id: 'leaves', label: 'Leaves', colour: '#60794f' }] },
  guitar: { label: 'Guitar on a stand', category: 'music', footprint: { x: [-1.7, 1.7], z: [-1.1, 0.8] }, parts: [
    { id: 'body', label: 'Body', colour: '#8a5531' }, { id: 'top', label: 'Top', colour: '#d8b277' }, { id: 'stand', label: 'Stand', colour: '#2d2f2e' }] },
  rug: { label: 'Rug', category: 'cosy', flat: true, footprint: { x: [-5.2, 5.2], z: [-4.1, 4.1] }, parts: [
    { id: 'base', label: 'Background', colour: '#a76f57' }, { id: 'pattern', label: 'Pattern', colour: '#69765d' }, { id: 'border', label: 'Border', colour: '#d5bb91' }] },
  sofa: { label: 'Sofa', category: 'seats', footprint: { x: [-7.9, 7.9], z: [0.1, 7.15] }, parts: [
    { id: 'upholstery', label: 'Upholstery', colour: '#5f7285' }, { id: 'cushion', label: 'Cushion', colour: '#c39a3e' }, { id: 'legs', label: 'Legs', colour: '#72573f' }] },
  'coffee-table': { label: 'Coffee table', category: 'tables', footprint: { x: [-4.4, 4.4], z: [-2.4, 2.4] }, parts: [
    { id: 'wood', label: 'Tabletop', colour: '#9c7652' }, { id: 'legs', label: 'Legs', colour: '#3b3a37' },
    { id: 'books', label: 'Books', colour: '#5f7285' }, { id: 'bowl', label: 'Bowl', colour: '#c6b995' }] },
  bookcase: { label: 'Bookcase', category: 'storage', footprint: { x: [-3.5, 3.5], z: [0, 2.6] }, parts: [
    { id: 'wood', label: 'Wood', colour: '#8a6a4a' }, { id: 'books', label: 'Books', colour: '#a76f57' }] },
  desk: { label: 'Desk and chair', category: 'computers', footprint: { x: [-5.25, 5.25], z: [0, 7.9] }, parts: [
    { id: 'wood', label: 'Desktop', colour: '#b08a62' }, { id: 'frame', label: 'Legs and drawers', colour: '#3b3a37' },
    { id: 'chair', label: 'Chair', colour: '#4c7c78' }, { id: 'lamp', label: 'Desk lamp', colour: '#c39a3e' }] },
  pouffe: { label: 'Pouffe', category: 'seats', radius: 2.1, footprint: { x: [-2.2, 2.2], z: [-2.2, 2.2] }, parts: [
    { id: 'fabric', label: 'Fabric', colour: '#c48e88' }, { id: 'piping', label: 'Piping', colour: '#e9d9b7' }] },
  sideboard: { label: 'Sideboard and record player', category: 'music', footprint: { x: [-5.95, 5.95], z: [0, 4.0] }, parts: [
    { id: 'wood', label: 'Sideboard', colour: '#8a5f3f' }, { id: 'turntable', label: 'Record player', colour: '#d8c9ad' },
    { id: 'speakers', label: 'Speakers', colour: '#3b3a37' }, { id: 'records', label: 'Records', colour: '#b27a6a' }] },
  bed: { label: 'Double bed', category: 'cosy', footprint: { x: [-7.0, 7.0], z: [0, 20.2] }, parts: [
    { id: 'bedding', label: 'Duvet', colour: '#d9cdb6' }, { id: 'frame', label: 'Headboard and frame', colour: '#5f7285' },
    { id: 'pillows', label: 'Pillows', colour: '#efe8da' }, { id: 'throw', label: 'Throw', colour: '#a76f57' }] },
  fireplace: { label: 'Fireplace', category: 'cosy', footprint: { x: [-7.35, 7.35], z: [0, 5.6] }, parts: [
    { id: 'surround', label: 'Surround', colour: '#e3d9c6' }, { id: 'mantel', label: 'Mantel', colour: '#7d5d45' },
    { id: 'hearth', label: 'Hearth', colour: '#5b5b58' }, { id: 'candles', label: 'Candles', colour: '#efe3c4' }] },
  'tv-stand': { label: 'TV and console', category: 'computers', footprint: { x: [-7.0, 7.0], z: [0, 3.5] }, parts: [
    { id: 'wood', label: 'Cabinet', colour: '#9c7652' }, { id: 'tv', label: 'Television', colour: '#2b2d30' }, { id: 'console', label: 'Games console', colour: '#e8e4dc' }] },
  beanbag: { label: 'Beanbag', category: 'seats', radius: 3.9, footprint: { x: [-4.1, 4.1], z: [-4.1, 4.1] }, parts: [
    { id: 'fabric', label: 'Fabric', colour: '#c39a3e' }, { id: 'seam', label: 'Seams', colour: '#a5802f' }] },
  'rocking-chair': { label: 'Rocking chair', category: 'seats', footprint: { x: [-2.9, 2.9], z: [0, 7.4] }, parts: [
    { id: 'wood', label: 'Wood', colour: '#8a6a4a' }, { id: 'cushion', label: 'Cushion', colour: '#a76f57' }] },
  'gaming-chair': { label: 'Gaming chair', category: 'seats', radius: 2.6, footprint: { x: [-3.0, 3.0], z: [-3.0, 3.0] }, parts: [
    { id: 'upholstery', label: 'Upholstery', colour: '#2b2d30' }, { id: 'accent', label: 'Trim', colour: '#c0533f' }, { id: 'base', label: 'Base', colour: '#3b3a37' }] },
  'dining-table': { label: 'Dining table and chairs', category: 'tables', footprint: { x: [-7.6, 7.6], z: [-4.0, 4.0] }, parts: [
    { id: 'wood', label: 'Table', colour: '#a88360' }, { id: 'chairs', label: 'Chairs', colour: '#5f7285' }, { id: 'vase', label: 'Vase', colour: '#e3d9c6' }] },
  'console-table': { label: 'Console table', category: 'tables', footprint: { x: [-5.1, 5.1], z: [0, 3.0] }, parts: [
    { id: 'wood', label: 'Wood', colour: '#9c7652' }, { id: 'legs', label: 'Legs', colour: '#3b3a37' }, { id: 'vase', label: 'Vase', colour: '#4c7c78' }] },
  'pc-desk': { label: 'Computer desk', category: 'computers', footprint: { x: [-6.1, 6.1], z: [0, 5.8] }, parts: [
    { id: 'wood', label: 'Desktop', colour: '#3b3a37' }, { id: 'frame', label: 'Legs', colour: '#2b2d30' },
    { id: 'pc', label: 'Computer', colour: '#e8e4dc' }, { id: 'glow', label: 'Lights', colour: '#7fc4c0' }] },
  arcade: { label: 'Arcade machine', category: 'computers', footprint: { x: [-2.9, 2.9], z: [0, 6.6] }, parts: [
    { id: 'cabinet', label: 'Cabinet', colour: '#5d4a7a' }, { id: 'trim', label: 'Trim', colour: '#c39a3e' }, { id: 'buttons', label: 'Buttons', colour: '#c0533f' }] },
  drawers: { label: 'Chest of drawers', category: 'storage', footprint: { x: [-4.0, 4.0], z: [0, 4.2] }, parts: [
    { id: 'wood', label: 'Wood', colour: '#b08a62' }, { id: 'handles', label: 'Handles', colour: '#c9b27a' }, { id: 'vase', label: 'Vase', colour: '#c48e88' }] },
  'cube-shelf': { label: 'Cube storage', category: 'storage', footprint: { x: [-5.2, 5.2], z: [0, 3.4] }, parts: [
    { id: 'wood', label: 'Wood', colour: '#e3d9c6' }, { id: 'baskets', label: 'Baskets', colour: '#c6b58b' }, { id: 'books', label: 'Books', colour: '#5f7285' }] },
  'arc-lamp': { label: 'Arc lamp', category: 'lighting', radius: 1.2, footprint: { x: [-1.3, 1.3], z: [-1.3, 1.3] }, parts: [
    { id: 'shade', label: 'Shade', colour: '#c9c1ad' }, { id: 'stand', label: 'Stand', colour: '#3b3a37' }, { id: 'base', label: 'Base', colour: '#e8e4dc' }] },
  lantern: { label: 'Paper lantern', category: 'lighting', radius: 1.3, footprint: { x: [-1.4, 1.4], z: [-1.4, 1.4] }, parts: [
    { id: 'shade', label: 'Paper', colour: '#efe3c4' }, { id: 'frame', label: 'Frame', colour: '#8a6a4a' }] },
  'snake-plant': { label: 'Snake plant', category: 'plants', radius: 0.95, footprint: { x: [-1.3, 1.3], z: [-1.3, 1.3] }, parts: [
    { id: 'pot', label: 'Pot', colour: '#e3d9c6' }, { id: 'leaves', label: 'Leaves', colour: '#4f6b48' }] },
  cactus: { label: 'Cactus', category: 'plants', radius: 0.9, footprint: { x: [-1.4, 1.4], z: [-1.4, 1.4] }, parts: [
    { id: 'pot', label: 'Pot', colour: '#b27a6a' }, { id: 'cactus', label: 'Cactus', colour: '#6f8a5a' }] },
  monstera: { label: 'Monstera', category: 'plants', radius: 1.3, footprint: { x: [-3.0, 3.0], z: [-3.0, 3.0] }, parts: [
    { id: 'pot', label: 'Basket', colour: '#c6b58b' }, { id: 'leaves', label: 'Leaves', colour: '#4f6b48' }] },
  piano: { label: 'Upright piano', category: 'music', footprint: { x: [-6.45, 6.45], z: [0, 9.6] }, parts: [
    { id: 'wood', label: 'Case', colour: '#2b2a28' }, { id: 'stool', label: 'Stool', colour: '#7d5d45' }] },
};
/** Whether a fireplace has its fire going, unless someone in the room has turned it on or off. */
export const fireLit = (piece: Pick<FurniturePiece, 'kind' | 'lit'>) => piece.kind === 'fireplace' && piece.lit !== false;
export const FURNITURE_KINDS = Object.keys(FURNITURE_CATALOGUE) as FurnitureKind[];
/** The kinds in each category, in catalogue order. */
export const kindsIn = (category: FurnitureCategory) => FURNITURE_KINDS.filter(kind => FURNITURE_CATALOGUE[kind].category === category);
export const MAX_FURNITURE = 30;

/** Wall decor sizes (width × height of the whole piece, frame included). */
export const DECOR_CATALOGUE: Record<DecorKind, { label: string; size: [number, number]; part: string; colour: string }> = {
  print: { label: 'Framed print', size: [3.4, 4.6], part: 'Frame', colour: '#65584a' },
  square: { label: 'Square frame', size: [3.8, 3.8], part: 'Frame', colour: '#65584a' },
  poster: { label: 'Poster', size: [4.2, 6], part: 'Clips', colour: '#2f2a24' },
  shelf: { label: 'Floating shelf', size: [5.2, 2.4], part: 'Shelf', colour: '#8a6a4a' },
  clock: { label: 'Wall clock', size: [2.6, 2.6], part: 'Rim', colour: '#556656' },
};
export const DECOR_KINDS = Object.keys(DECOR_CATALOGUE) as DecorKind[];
export const MAX_DECOR = 20;

/** Size of each fixed-size opening and unit, for placement. */
export const DOOR_HALF_WIDTH = (DOOR.right - DOOR.left) / 2;
/** The architrave around the doorway. */
export const DOOR_CASING = 0.6;
export const WINDOW_HALF_WIDTH = (WINDOW.back - WINDOW.front) / 2;
/** Curtains hang 2.5 units beyond each side of the casing. */
export const WINDOW_CURTAIN = 2.95;
/** Half a shelving unit's width, and its depth from the back wall. */
export const SHELF_HALF_WIDTH = 3.5;
export const SHELF_FRONT = 1.45;
/** How high each unit and what stands on it reach up the wall. */
export const SHELF_DRESSING_TOP: Record<MediaType, number> = { game: 5.6, film: 5.6, music: 5.6 };
/** The hall behind the doorway extends this far either side of the door's centre. */
const HALL_REACH = 6.5;
/** How each unit is named in messages. */
export const SHELF_NAMES: Record<MediaType, string> = { game: 'Games shelves', film: 'Film shelves', music: 'Music shelves' };
/** The same names, for messages about adding a unit to a room. */
export const MEDIA_SHELF_NAMES: Record<MediaType, string> = { game: 'A games shelf', film: 'A film shelf', music: 'A music shelf' };

export const DEFAULT_DOOR = (DOOR.left + DOOR.right) / 2;
export const DEFAULT_WINDOW = (WINDOW.front + WINDOW.back) / 2;
const DEFAULT_WALL: WallFinish = { paint: '#daccb7', pattern: 'plain' };
const TURN_STEP = Math.PI / 12;

/**
 * The communal room: today's room exactly as it was before rooms could be customised, with turns
 * on the 15° grid and every shelving unit in place. Personal rooms start from EMPTY_ROOM_DESIGN.
 */
export const DEFAULT_ROOM_DESIGN: RoomDesign & { shelves: Record<MediaType, number> } = {
  version: 2,
  palette: { trim: '#e7ddcb', floor: '#c4ad8c', curtain: '#9aa58b' },
  // The window wall was always a shade darker: it faces away from the light.
  walls: { back: DEFAULT_WALL, left: { paint: '#d2c3ab', pattern: 'plain' } },
  openings: { door: DEFAULT_DOOR, window: DEFAULT_WINDOW },
  shelves: { game: MEDIA_UNITS.game.x, film: MEDIA_UNITS.film.x, music: MEDIA_UNITS.music.x },
  decor: [
    // A pair hung above the armchair, about 1.4 m up, and one above the corner plant.
    { id: 'print-1', kind: 'print', wall: 'back', u: 6.0, v: 11.4 },
    { id: 'print-2', kind: 'print', wall: 'back', u: 9.6, v: 11.9 },
    { id: 'square-1', kind: 'square', wall: 'back', u: -5.4, v: 11.2 },
    // The clock that used to come with the games unit, above its right end.
    { id: 'clock-1', kind: 'clock', wall: 'back', u: MEDIA_UNITS.game.x + 2.2, v: 7.6 },
  ],
  furniture: [
    { id: 'rug', kind: 'rug', x: ARMCHAIR.x + 0.4, z: 6.4, turn: 0 },
    { id: 'armchair', kind: 'armchair', x: ARMCHAIR.x, z: ARMCHAIR.z, turn: 0 },
    { id: 'lamp', kind: 'lamp', x: FLOOR_LAMP.x, z: FLOOR_LAMP.z, turn: 0 },
    { id: 'table', kind: 'table', x: SIDE_TABLE.x, z: SIDE_TABLE.z, turn: 0 },
    { id: 'plant', kind: 'plant', x: CORNER_PLANT.x, z: CORNER_PLANT.z, turn: 0 },
    { id: 'guitar', kind: 'guitar', x: GUITAR.x, z: GUITAR.z, turn: -TURN_STEP },
  ],
};

/** A new personal room: the same walls, floor and openings, with nothing in it. Its owner adds shelves and furniture. */
export const EMPTY_ROOM_DESIGN: RoomDesign = {
  version: 2, palette: DEFAULT_ROOM_DESIGN.palette, walls: DEFAULT_ROOM_DESIGN.walls, openings: DEFAULT_ROOM_DESIGN.openings,
  shelves: {}, decor: [], furniture: [],
};

/** The shelving units standing in a room, in MEDIA_TYPES order. */
export const placedShelves = (design: Pick<RoomDesign, 'shelves'>): MediaType[] => MEDIA_TYPES.filter(type => design.shelves[type] !== undefined);

/** Curated, warm swatches; any colour can still be chosen. */
export const WALL_SWATCHES = [
  { name: 'Linen', colour: '#daccb7' }, { name: 'Chalk', colour: '#e8e0d0' }, { name: 'Oat', colour: '#c9b8a0' },
  { name: 'Sage', colour: '#b8c2ae' }, { name: 'Mist', colour: '#c7cfd4' }, { name: 'Clay', colour: '#d9b9a3' }, { name: 'Shade', colour: '#d2c3ab' },
];
export const PALETTE_SWATCHES: Record<keyof RoomPalette, { name: string; colour: string }[]> = {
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
  { name: 'Mustard', colour: '#c39a3e' }, { name: 'Rose', colour: '#c48e88' }, { name: 'Teal', colour: '#4c7c78' }, { name: 'Charcoal', colour: '#3b3a37' },
];

/** Furniture stands inside the walls and in front of the open edge. */
export const PLACEABLE = { left: ROOM.left, right: ROOM.right, back: WALL_Z, front: ROOM.front - 1 } as const;
/** Usable wall: from just above the skirting to below the ceiling cut. */
export const WALL_SPAN: Record<WallId, { from: number; to: number; bottom: number; top: number }> = {
  back: { from: ROOM.left, to: ROOM.right, bottom: 1.2, top: ROOM.height - 0.6 },
  left: { from: WALL_Z, to: ROOM.front - 0.4, bottom: 1.2, top: ROOM.height - 0.6 },
};

type Range = [number, number];
type Box = { x: Range; z: Range };
type Area = { label: string } & Box;
const overlaps = (a: Range, b: Range) => a[0] < b[1] - 1e-6 && b[0] < a[1] - 1e-6;
const round = (value: number, step = 1000) => Math.round(value * step) / step;

/** Normalizes a turn to [-π, π). */
export function normalizeTurn(turn: number): number {
  if (turn >= -Math.PI && turn < Math.PI) return turn;
  const full = Math.PI * 2;
  return ((turn + Math.PI) % full + full) % full - Math.PI;
}
/** The nearest multiple of 15°, so pieces can line up with the walls. */
export const snapTurn = (turn: number) => normalizeTurn(Math.round(turn / TURN_STEP) * TURN_STEP);
/** One 15° step from `turn` (snapped first), in `direction` (+1 turns left, −1 right). */
export function stepTurn(turn: number, direction: 1 | -1): number {
  const snapped = Math.round(turn / TURN_STEP);
  const exact = Math.abs(turn / TURN_STEP - snapped) < 1e-6;
  const next = exact ? snapped + direction : direction > 0 ? Math.ceil(turn / TURN_STEP) : Math.floor(turn / TURN_STEP);
  return normalizeTurn(next * TURN_STEP);
}
/** `steps` 15° steps from `turn` (snapped first): 6 is a quarter turn, 12 turns it around. Positive turns left. */
export function turnBy(turn: number, steps: number): number {
  let next = turn;
  for (let index = 0; index < Math.abs(steps); index++) next = stepTurn(next, steps > 0 ? 1 : -1);
  return next;
}
export const QUARTER_TURN = 6, HALF_TURN = 12;
/** A turn in whole degrees, with turning right round reading 180° rather than −180°. */
export const turnDegrees = (turn: number) => { const degrees = Math.round(turn * 180 / Math.PI); return degrees === -180 ? 180 : degrees; };

/** The floor area a piece covers, as an axis-aligned box around its turned footprint. */
export function pieceBounds(piece: Pick<FurniturePiece, 'kind' | 'x' | 'z' | 'turn'>): Box {
  const { footprint } = FURNITURE_CATALOGUE[piece.kind];
  const cos = Math.cos(piece.turn), sin = Math.sin(piece.turn);
  const xs: number[] = [], zs: number[] = [];
  for (const x of footprint.x) for (const z of footprint.z) {
    // three.js turns about +y: x' = x cos + z sin, z' = −x sin + z cos.
    xs.push(piece.x + x * cos + z * sin); zs.push(piece.z - x * sin + z * cos);
  }
  return { x: [Math.min(...xs), Math.max(...xs)], z: [Math.min(...zs), Math.max(...zs)] };
}

export const shelfBounds = (x: number): Box => ({ x: [x - SHELF_HALF_WIDTH, x + SHELF_HALF_WIDTH], z: [WALL_Z, SHELF_FRONT] });
/** The doorway's floor area, kept clear so the door can open. */
export const doorBounds = (door: number): Box => ({ x: [door - DOOR_HALF_WIDTH - DOOR_CASING, door + DOOR_HALF_WIDTH + DOOR_CASING], z: [WALL_Z, 3] });

/** Floor areas furniture can't cover: the shelving units and the doorway. */
export function blockedAreas(design: Pick<RoomDesign, 'shelves' | 'openings'>): Area[] {
  return [
    ...placedShelves(design).map(type => ({ label: SHELF_NAMES[type], ...shelfBounds(design.shelves[type]!) })),
    { label: 'Doorway', ...doorBounds(design.openings.door) },
  ];
}

type Placed = Pick<FurniturePiece, 'kind' | 'x' | 'z' | 'turn'>;
/** Touching is fine; only a real overlap (beyond rounding) counts as a collision. */
const CONTACT = 1e-3;

/** A piece's footprint corners on the floor, after its turn. */
function corners(piece: Placed): [number, number][] {
  const { footprint } = FURNITURE_CATALOGUE[piece.kind];
  const cos = Math.cos(piece.turn), sin = Math.sin(piece.turn);
  return ([[footprint.x[0], footprint.z[0]], [footprint.x[1], footprint.z[0]], [footprint.x[1], footprint.z[1]], [footprint.x[0], footprint.z[1]]] as [number, number][])
    .map(([x, z]) => [piece.x + x * cos + z * sin, piece.z - x * sin + z * cos]);
}

/** Whether two turned rectangles overlap (separating-axis test). */
function rectanglesOverlap(a: [number, number][], b: [number, number][]): boolean {
  for (const shape of [a, b]) for (let index = 0; index < shape.length; index++) {
    const [x1, z1] = shape[index], [x2, z2] = shape[(index + 1) % shape.length];
    const axis: [number, number] = [z1 - z2, x2 - x1];
    const project = (points: [number, number][]) => points.map(([x, z]) => (x * axis[0] + z * axis[1]) / Math.hypot(...axis));
    const pa = project(a), pb = project(b);
    if (Math.max(...pa) <= Math.min(...pb) + CONTACT || Math.max(...pb) <= Math.min(...pa) + CONTACT) return false;
  }
  return true;
}

/** Whether a circle (centre x, z) overlaps a turned rectangular piece. */
function circleOverlapsPiece(x: number, z: number, radius: number, piece: Placed): boolean {
  const { footprint } = FURNITURE_CATALOGUE[piece.kind];
  const cos = Math.cos(piece.turn), sin = Math.sin(piece.turn), dx = x - piece.x, dz = z - piece.z;
  // Into the piece's own frame (the inverse of its turn), then the nearest point of its footprint.
  const lx = dx * cos - dz * sin, lz = dx * sin + dz * cos;
  const nx = Math.min(footprint.x[1], Math.max(footprint.x[0], lx)), nz = Math.min(footprint.z[1], Math.max(footprint.z[0], lz));
  return Math.hypot(lx - nx, lz - nz) < radius - CONTACT;
}

/** Whether two pieces of furniture would overlap. Rugs lie flat, so nothing collides with them. */
export function piecesCollide(a: Placed, b: Placed): boolean {
  const ca = FURNITURE_CATALOGUE[a.kind], cb = FURNITURE_CATALOGUE[b.kind];
  if (ca.flat || cb.flat) return false;
  if (ca.radius && cb.radius) return Math.hypot(a.x - b.x, a.z - b.z) < ca.radius + cb.radius - CONTACT;
  if (ca.radius) return circleOverlapsPiece(a.x, a.z, ca.radius, b);
  if (cb.radius) return circleOverlapsPiece(b.x, b.z, cb.radius, a);
  return rectanglesOverlap(corners(a), corners(b));
}

/** The first piece of furniture in `design` (other than `id`) that `piece` would overlap. */
export function collidingPiece(piece: Placed, design: Pick<RoomDesign, 'furniture'>, id?: string): FurniturePiece | undefined {
  return design.furniture.find(other => other.id !== id && piecesCollide(piece, other));
}

/** The first pair of overlapping pieces in a room, or null. Saving refuses a room with any. */
export function furnitureCollision(design: Pick<RoomDesign, 'furniture'>): [FurniturePiece, FurniturePiece] | null {
  for (let index = 0; index < design.furniture.length; index++) {
    for (const other of design.furniture.slice(index + 1)) if (piecesCollide(design.furniture[index], other)) return [design.furniture[index], other];
  }
  return null;
}

/**
 * Why a piece can't stand where it is in this room, or null if it can. With `id` (the piece's
 * own, or none for a new one) it also mustn't overlap other furniture; without the furniture
 * check it only keeps to the room, the shelving units and the doorway.
 */
export function placementProblem(piece: Placed, design: Pick<RoomDesign, 'shelves' | 'openings'> & Partial<Pick<RoomDesign, 'furniture'>> = DEFAULT_ROOM_DESIGN, collisions?: { id?: string }): string | null {
  const bounds = pieceBounds(piece);
  const slack = 0.01;
  if (bounds.x[0] < PLACEABLE.left - slack || bounds.x[1] > PLACEABLE.right + slack
    || bounds.z[0] < PLACEABLE.back - slack || bounds.z[1] > PLACEABLE.front + slack) return 'It needs to stay inside the room.';
  const blocked = blockedAreas(design).find(area => overlaps(bounds.x, area.x) && overlaps(bounds.z, area.z));
  if (blocked) return `It would cover the ${blocked.label.toLowerCase()}.`;
  if (collisions && design.furniture) {
    const other = collidingPiece(piece, { furniture: design.furniture }, collisions.id);
    if (other) return `It would bump into the ${FURNITURE_CATALOGUE[other.kind].label.toLowerCase()}.`;
  }
  return null;
}

/** Moves a piece as far as the walls allow, keeping it inside the room. */
export function clampPiece<T extends Pick<FurniturePiece, 'kind' | 'x' | 'z' | 'turn'>>(piece: T): T {
  const bounds = pieceBounds(piece);
  const dx = Math.max(0, PLACEABLE.left - bounds.x[0]) - Math.max(0, bounds.x[1] - PLACEABLE.right);
  const dz = Math.max(0, PLACEABLE.back - bounds.z[0]) - Math.max(0, bounds.z[1] - PLACEABLE.front);
  return { ...piece, x: round(piece.x + dx), z: round(piece.z + dz) };
}

/**
 * Places a piece (new, or an updated copy of an existing one by id): clamped inside the room,
 * turned to the 15° grid, and refused if it would cover a shelving unit or the doorway or
 * overlap other furniture.
 */
export function placePiece(design: RoomDesign, piece: FurniturePiece): RoomDesign | string {
  const placed = clampPiece({ ...piece, turn: snapTurn(piece.turn) });
  const problem = placementProblem(placed, design, { id: piece.id });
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
  for (let ring = 0; ring < 40; ring++) {
    for (let step = 0; step < Math.max(1, ring * 6); step++) {
      const angle = (step / Math.max(1, ring * 6)) * Math.PI * 2;
      // On the 0.5-unit grid, so new pieces line up with snapped ones.
      const spot = { x: snapToGrid(centre.x + Math.cos(angle) * ring * 1.5), z: snapToGrid(centre.z + Math.sin(angle) * ring * 0.9) };
      if (!placementProblem({ kind, ...spot, turn: 0 }, design, {})) return spot;
    }
  }
  return null;
}

// Shelves and openings ----------------------------------------------------------------------

/** Why the shelving unit for `type` can't stand at `x` on the back wall, or null. */
export function shelfProblem(design: RoomDesign, type: MediaType, x: number): string | null {
  if (x - SHELF_HALF_WIDTH < ROOM.left - 0.01 || x + SHELF_HALF_WIDTH > ROOM.right + 0.01) return 'It needs to stay against the back wall.';
  const other = placedShelves(design).find(other => other !== type && Math.abs(design.shelves[other]! - x) < SHELF_HALF_WIDTH * 2 - 0.01);
  if (other) return `It would run into the ${SHELF_NAMES[other].toLowerCase()}.`;
  if (overlaps(shelfBounds(x).x, doorBounds(design.openings.door).x)) return 'It would block the doorway.';
  const bounds = shelfBounds(x);
  const piece = design.furniture.find(item => !FURNITURE_CATALOGUE[item.kind].flat && overlaps(bounds.x, pieceBounds(item).x) && overlaps(bounds.z, pieceBounds(item).z));
  if (piece) return `The ${FURNITURE_CATALOGUE[piece.kind].label.toLowerCase()} is in the way.`;
  const decor = design.decor.find(item => item.wall === 'back' && overlaps(decorBounds(item).u, bounds.x) && decorBounds(item).v[0] < SHELF_DRESSING_TOP[type]);
  if (decor) return `The ${DECOR_CATALOGUE[decor.kind].label.toLowerCase()} on the wall is in the way.`;
  return null;
}

export function moveShelf(design: RoomDesign, type: MediaType, x: number): RoomDesign | string {
  const placed = round(x, 100);
  const problem = shelfProblem(design, type, placed);
  return problem ?? { ...design, shelves: { ...design.shelves, [type]: placed } };
}

/**
 * Stands the unit for `type` on the back wall: at its usual place if that's free, otherwise the
 * nearest free spot on the grid. A message when the wall has no room for it.
 */
export function addShelf(design: RoomDesign, type: MediaType): RoomDesign | string {
  if (design.shelves[type] !== undefined) return design;
  const usual = DEFAULT_ROOM_DESIGN.shelves[type];
  const candidates = [usual];
  for (let step = 0.5; step <= ROOM.right - ROOM.left; step += 0.5) candidates.push(usual - step, usual + step);
  for (const x of candidates) {
    const placed = moveShelf(design, type, x);
    if (typeof placed !== 'string') return placed;
  }
  return `There’s no room on the back wall for the ${SHELF_NAMES[type].toLowerCase()}. Move something to make space.`;
}

/** Takes the unit for `type` out of the room. What's on that shelf stays on it, ready for when it's back. */
export function removeShelf(design: RoomDesign, type: MediaType): RoomDesign {
  const { [type]: _removed, ...shelves } = design.shelves;
  return { ...design, shelves };
}

/** Why the doorway can't be centred at `x`, or null. The hall behind it must fit behind the room. */
export function doorProblem(design: RoomDesign, x: number): string | null {
  if (x - HALL_REACH < ROOM.left - 0.01 || x + HALL_REACH > ROOM.right + 0.01) return 'The doorway needs room for the hall behind it.';
  const door = doorBounds(x);
  const shelf = placedShelves(design).find(type => overlaps(door.x, shelfBounds(design.shelves[type]!).x));
  if (shelf) return `It would open onto the ${SHELF_NAMES[shelf].toLowerCase()}.`;
  const piece = design.furniture.find(item => !FURNITURE_CATALOGUE[item.kind].flat && overlaps(door.x, pieceBounds(item).x) && overlaps(door.z, pieceBounds(item).z));
  if (piece) return `The ${FURNITURE_CATALOGUE[piece.kind].label.toLowerCase()} is in the way.`;
  const decor = design.decor.find(item => item.wall === 'back' && overlaps(decorBounds(item).u, door.x) && decorBounds(item).v[0] < DOOR.height + DOOR_CASING);
  if (decor) return `The ${DECOR_CATALOGUE[decor.kind].label.toLowerCase()} is in the way.`;
  return null;
}

/** Why the window can't be centred at `z` on the window wall, or null. */
export function windowProblem(design: RoomDesign, z: number): string | null {
  const span = WALL_SPAN.left;
  if (z - WINDOW_HALF_WIDTH - WINDOW_CURTAIN < span.from - 0.01 || z + WINDOW_HALF_WIDTH + WINDOW_CURTAIN > span.to + 0.01) return 'The window and its curtains need to stay on the wall.';
  const decor = design.decor.find(item => item.wall === 'left' && overlaps(decorBounds(item).u, windowBounds(z).u));
  return decor ? `The ${DECOR_CATALOGUE[decor.kind].label.toLowerCase()} is in the way.` : null;
}

export function moveOpening(design: RoomDesign, opening: 'door' | 'window', at: number): RoomDesign | string {
  const placed = round(at, 100);
  const problem = opening === 'door' ? doorProblem(design, placed) : windowProblem(design, placed);
  return problem ?? { ...design, openings: { ...design.openings, [opening]: placed } };
}

export const windowBounds = (z: number) => ({ u: [z - WINDOW_HALF_WIDTH - WINDOW_CURTAIN, z + WINDOW_HALF_WIDTH + WINDOW_CURTAIN] as Range, v: [WINDOW.sill - 0.8, ROOM.height] as Range });

// Wall decor --------------------------------------------------------------------------------

export function decorBounds(piece: Pick<DecorPiece, 'kind' | 'u' | 'v'>): { u: Range; v: Range } {
  const [width, height] = DECOR_CATALOGUE[piece.kind].size;
  return { u: [piece.u - width / 2, piece.u + width / 2], v: [piece.v - height / 2, piece.v + height / 2] };
}

/** Wall areas decor can't cover on `wall`: openings and the shelving units with their dressing. */
export function wallBlockedAreas(design: RoomDesign, wall: WallId): { label: string; u: Range; v: Range }[] {
  if (wall === 'left') return [{ label: 'Window', ...windowBounds(design.openings.window) }];
  return [
    ...placedShelves(design).map(type => ({ label: SHELF_NAMES[type], u: shelfBounds(design.shelves[type]!).x, v: [0, SHELF_DRESSING_TOP[type]] as Range })),
    { label: 'Doorway', u: doorBounds(design.openings.door).x, v: [0, DOOR.height + DOOR_CASING] as Range },
  ];
}

export function decorProblem(design: RoomDesign, piece: DecorPiece): string | null {
  const bounds = decorBounds(piece), span = WALL_SPAN[piece.wall];
  if (bounds.u[0] < span.from - 0.01 || bounds.u[1] > span.to + 0.01 || bounds.v[0] < span.bottom - 0.01 || bounds.v[1] > span.top + 0.01) return 'It needs to stay on the wall.';
  const blocked = wallBlockedAreas(design, piece.wall).find(area => overlaps(bounds.u, area.u) && overlaps(bounds.v, area.v));
  if (blocked) return `It would cover the ${blocked.label.toLowerCase()}.`;
  const other = design.decor.find(item => item.id !== piece.id && item.wall === piece.wall && overlaps(bounds.u, decorBounds(item).u) && overlaps(bounds.v, decorBounds(item).v));
  return other ? `It would overlap the ${DECOR_CATALOGUE[other.kind].label.toLowerCase()}.` : null;
}

/** Clamps a decor piece onto its wall's usable span. */
export function clampDecor(piece: DecorPiece): DecorPiece {
  const [width, height] = DECOR_CATALOGUE[piece.kind].size, span = WALL_SPAN[piece.wall];
  return { ...piece, u: round(Math.min(span.to - width / 2, Math.max(span.from + width / 2, piece.u))), v: round(Math.min(span.top - height / 2, Math.max(span.bottom + height / 2, piece.v))) };
}

export function placeDecor(design: RoomDesign, piece: DecorPiece): RoomDesign | string {
  const placed = clampDecor(piece);
  const problem = decorProblem(design, placed);
  if (problem) return problem;
  const exists = design.decor.some(item => item.id === piece.id);
  if (!exists && design.decor.length >= MAX_DECOR) return `A room can hold up to ${MAX_DECOR} things on its walls.`;
  return { ...design, decor: exists ? design.decor.map(item => item.id === piece.id ? placed : item) : [...design.decor, placed] };
}

/** A free spot on `wall` for new decor, near eye level and the middle, or null. */
export function freeWallSpot(design: RoomDesign, wall: WallId, kind: DecorKind): { u: number; v: number } | null {
  const span = WALL_SPAN[wall];
  const middle = (span.from + span.to) / 2;
  // Nearest the middle first, at whichever comfortable height is free there.
  for (let step = 0; step < 120; step++) {
    for (const v of [12, 14, 10, 16, 8, 18, 6]) {
      const u = middle + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 0.5;
      const candidate: DecorPiece = { id: '__new__', kind, wall, u, v };
      if (clampDecor(candidate).u !== round(u) || clampDecor(candidate).v !== round(v)) continue;
      if (!decorProblem(design, candidate)) return { u: round(u), v };
    }
  }
  return null;
}

// Snapping -----------------------------------------------------------------------------------

/** A line the moving piece snapped to: vertical (at x/u) or horizontal (at z/v), in plan or wall units. */
export type SnapGuide = { axis: 'x' | 'y'; at: number };
/** Moves `bounds` (by its edges or centre) onto the nearest target line within `threshold`, per axis. */
export function snapBounds(bounds: { x: Range; y: Range }, targets: { x: number[]; y: number[] }, threshold = 0.6): { dx: number; dy: number; guides: SnapGuide[] } {
  const best = (range: Range, lines: number[]) => {
    let found: { delta: number; at: number } | null = null;
    for (const edge of [range[0], (range[0] + range[1]) / 2, range[1]]) for (const line of lines) {
      const delta = line - edge;
      if (Math.abs(delta) <= threshold && (!found || Math.abs(delta) < Math.abs(found.delta))) found = { delta, at: line };
    }
    return found;
  };
  const x = best(bounds.x, targets.x), y = best(bounds.y, targets.y);
  return { dx: x?.delta ?? 0, dy: y?.delta ?? 0, guides: [...(x ? [{ axis: 'x' as const, at: x.at }] : []), ...(y ? [{ axis: 'y' as const, at: y.at }] : [])] };
}
/** Snaps a value to the 0.5-unit (about 6 cm) grid. */
export const snapToGrid = (value: number, grid = 0.5) => Math.round(value / grid) * grid || 0;

/** Lines furniture lines up with: the walls, and the edges and centres of the shelves and other pieces. */
export function floorSnapTargets(design: RoomDesign, movingId?: string): { x: number[]; y: number[] } {
  const x: number[] = [PLACEABLE.left, PLACEABLE.right], y: number[] = [PLACEABLE.back, PLACEABLE.front];
  for (const type of placedShelves(design)) { const at = design.shelves[type]!, bounds = shelfBounds(at); x.push(bounds.x[0], at, bounds.x[1]); y.push(bounds.z[1]); }
  for (const piece of design.furniture) {
    if (piece.id === movingId) continue;
    const bounds = pieceBounds(piece);
    x.push(bounds.x[0], piece.x, bounds.x[1]); y.push(bounds.z[0], piece.z, bounds.z[1]);
  }
  return { x, y };
}

/** Lines wall decor lines up with on `wall`: the openings, shelves and other decor. */
export function wallSnapTargets(design: RoomDesign, wall: WallId, movingId?: string): { x: number[]; y: number[] } {
  const span = WALL_SPAN[wall];
  const x = [span.from, span.to, (span.from + span.to) / 2], y = [12];
  for (const area of wallBlockedAreas(design, wall)) { x.push(area.u[0], (area.u[0] + area.u[1]) / 2, area.u[1]); if (area.v[1] < ROOM.height) y.push(area.v[1]); }
  for (const piece of design.decor) {
    if (piece.wall !== wall || piece.id === movingId) continue;
    const bounds = decorBounds(piece);
    x.push(bounds.u[0], piece.u, bounds.u[1]); y.push(bounds.v[0], piece.v, bounds.v[1]);
  }
  return { x, y };
}

// Validation ---------------------------------------------------------------------------------

const HEX = /^#[0-9a-f]{6}$/i;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
/** Shelf item IDs: UUIDs in the club, short slugs in the preview. */
const ART_ID = /^[A-Za-z0-9_-]{1,64}$/;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (...values: unknown[]) => values.every(value => typeof value === 'number' && Number.isFinite(value));
const hex = (value: unknown) => typeof value === 'string' && HEX.test(value);

/** Strictly validates a saved or submitted room design. Version 1 designs are upgraded. */
export function parseRoomDesign(value: unknown): RoomDesign | string {
  if (!isRecord(value)) return 'That room design isn’t valid.';
  if (value.version === 1) return parseRoomDesign(upgradeV1(value));
  if (value.version !== 2) return 'That room design isn’t valid.';
  const { palette, walls, openings, shelves, decor, furniture } = value;
  if (!isRecord(palette) || !hex(palette.trim) || !hex(palette.floor) || !hex(palette.curtain)) return 'Choose a valid colour for each part of the room.';
  if (!isRecord(walls) || !WALL_IDS.every(wall => isRecord(walls[wall]) && hex((walls[wall] as Record<string, unknown>).paint)
    && (WALL_PATTERNS as readonly unknown[]).includes((walls[wall] as Record<string, unknown>).pattern))) return 'Choose a paint and pattern for each wall.';
  if (!isRecord(openings) || !finite(openings.door, openings.window)) return 'The door and window positions aren’t valid.';
  // A missing unit isn't in the room; any other key, or a position that isn't a number, is invalid.
  if (!isRecord(shelves) || !Object.keys(shelves).every(key => (MEDIA_TYPES as readonly string[]).includes(key) && finite(shelves[key]))) return 'The shelf positions aren’t valid.';
  if (!Array.isArray(furniture) || furniture.length > MAX_FURNITURE) return `A room can hold up to ${MAX_FURNITURE} pieces.`;
  if (!Array.isArray(decor) || decor.length > MAX_DECOR) return `A room can hold up to ${MAX_DECOR} things on its walls.`;
  const lower = (colour: unknown) => (colour as string).toLowerCase();
  let design: RoomDesign = {
    version: 2,
    palette: { trim: lower(palette.trim), floor: lower(palette.floor), curtain: lower(palette.curtain) },
    walls: Object.fromEntries(WALL_IDS.map(wall => { const finish = walls[wall] as Record<string, unknown>; return [wall, { paint: lower(finish.paint), pattern: finish.pattern as WallPattern }]; })) as Record<WallId, WallFinish>,
    openings: { door: openings.door as number, window: openings.window as number },
    shelves: Object.fromEntries(MEDIA_TYPES.filter(type => shelves[type] !== undefined).map(type => [type, shelves[type] as number])),
    decor: [], furniture: [],
  };
  // Shelves and openings are checked against each other before anything is placed around them.
  for (const type of placedShelves(design)) {
    const problem = shelfProblem(design, type, design.shelves[type]!);
    if (problem) return `${SHELF_NAMES[type]}: ${problem}`;
  }
  const doorIssue = doorProblem(design, design.openings.door), windowIssue = windowProblem(design, design.openings.window);
  if (doorIssue) return `Doorway: ${doorIssue}`;
  if (windowIssue) return `Window: ${windowIssue}`;
  const ids = new Set<string>();
  for (const item of decor) {
    if (!isRecord(item)) return 'That wall decor isn’t valid.';
    const { id, kind, wall, u, v, colour, art } = item;
    if (typeof id !== 'string' || !ID.test(id) || ids.has(id)) return 'Each thing on the walls needs its own ID.';
    if (typeof kind !== 'string' || !(kind in DECOR_CATALOGUE) || !(WALL_IDS as unknown[]).includes(wall) || !finite(u, v)) return 'That wall decor isn’t valid.';
    if (colour !== undefined && !hex(colour)) return 'Choose a valid frame colour.';
    if (art !== undefined && (typeof art !== 'string' || !ART_ID.test(art) || !hasPicture(kind as DecorKind))) return 'That picture isn’t available.';
    const piece: DecorPiece = { id, kind: kind as DecorKind, wall: wall as WallId, u: u as number, v: v as number,
      ...(colour ? { colour: lower(colour) } : {}), ...(art ? { art } : {}) };
    const problem = decorProblem(design, piece);
    if (problem) return `${DECOR_CATALOGUE[piece.kind].label}: ${problem}`;
    ids.add(id); design = { ...design, decor: [...design.decor, piece] };
  }
  for (const item of furniture) {
    if (!isRecord(item)) return 'That furniture isn’t valid.';
    const { id, kind, x, z, turn, colour, colours, lit } = item;
    if (typeof id !== 'string' || !ID.test(id) || ids.has(id)) return 'Each piece of furniture needs its own ID.';
    if (typeof kind !== 'string' || !(kind in FURNITURE_CATALOGUE)) return 'That furniture isn’t available.';
    if (!finite(x, z, turn)) return 'That furniture position isn’t valid.';
    if (lit !== undefined && (typeof lit !== 'boolean' || kind !== 'fireplace')) return 'That furniture isn’t valid.';
    const parts = FURNITURE_CATALOGUE[kind as FurnitureKind].parts;
    // Before parts, a piece had one colour, for what is now its main part.
    const given: Record<string, unknown> = { ...(colour !== undefined ? { [parts[0].id]: colour } : {}), ...(isRecord(colours) ? colours : {}) };
    if (colours !== undefined && !isRecord(colours)) return 'Choose valid furniture colours.';
    const chosen: Record<string, string> = {};
    for (const [part, value] of Object.entries(given)) {
      if (!parts.some(entry => entry.id === part) || !hex(value)) return 'Choose valid furniture colours.';
      const tone = lower(value), original = parts.find(entry => entry.id === part)!.colour;
      if (tone !== original) chosen[part] = tone;
    }
    const piece: FurniturePiece = { id, kind: kind as FurnitureKind, x: x as number, z: z as number, turn: snapTurn(turn as number),
      ...(Object.keys(chosen).length ? { colours: chosen } : {}), ...(lit === false ? { lit: false as const } : {}) };
    const problem = placementProblem(piece, design);
    if (problem) return `${FURNITURE_CATALOGUE[piece.kind].label}: ${problem}`;
    ids.add(id); design = { ...design, furniture: [...design.furniture, piece] };
  }
  return design;
}

/** A version 1 design: one wall colour, fixed shelves, openings and wall prints. */
function upgradeV1(value: Record<string, unknown>): Record<string, unknown> {
  const palette = isRecord(value.palette) ? value.palette : {};
  const wall = hex(palette.wall) ? (palette.wall as string).toLowerCase() : DEFAULT_WALL.paint;
  // The window wall used to be drawn a fixed shade darker than the chosen wall colour.
  const left = wall === DEFAULT_WALL.paint ? DEFAULT_ROOM_DESIGN.walls.left.paint : wall;
  return {
    version: 2, palette: { trim: palette.trim, floor: palette.floor, curtain: palette.curtain },
    walls: { back: { paint: wall, pattern: 'plain' }, left: { paint: left, pattern: 'plain' } },
    openings: DEFAULT_ROOM_DESIGN.openings, shelves: DEFAULT_ROOM_DESIGN.shelves, decor: DEFAULT_ROOM_DESIGN.decor,
    furniture: value.furniture,
  };
}

/** A submitted design ready to save: valid, with no furniture overlapping. Otherwise the reason it can't be saved. */
export function checkRoomDesign(value: unknown): RoomDesign | string {
  const design = parseRoomDesign(value);
  if (typeof design === 'string') return design;
  const overlap = furnitureCollision(design);
  return overlap ? `The ${FURNITURE_CATALOGUE[overlap[0].kind].label.toLowerCase()} and the ${FURNITURE_CATALOGUE[overlap[1].kind].label.toLowerCase()} overlap. Move one of them before saving.` : design;
}

/**
 * A saved personal room. When there is none, or it no longer validates, an empty room with a unit
 * standing for each media type in `filled`, so a member's shelves show before they've customised it.
 */
export function roomDesignOrDefault(value: unknown, filled: readonly MediaType[] = []): RoomDesign {
  const parsed = value === undefined || value === null ? null : parseRoomDesign(value);
  if (parsed && typeof parsed !== 'string') return parsed;
  return MEDIA_TYPES.filter(type => filled.includes(type)).reduce<RoomDesign>((design, type) => {
    const placed = addShelf(design, type);
    return typeof placed === 'string' ? design : placed;
  }, EMPTY_ROOM_DESIGN);
}

/** A part's colour on this piece: the owner's choice, or the original. */
export function partColour(piece: Pick<FurniturePiece, 'kind' | 'colours'>, part: string): string {
  return piece.colours?.[part] ?? FURNITURE_CATALOGUE[piece.kind].parts.find(entry => entry.id === part)?.colour ?? '#888888';
}
/** The main part's colour, used for the piece on the floor plan. */
export const pieceColour = (piece: Pick<FurniturePiece, 'kind' | 'colours'>) => partColour(piece, FURNITURE_CATALOGUE[piece.kind].parts[0].id);
/** Sets one part's colour, dropping it when it's back to the original so saved rooms stay small. */
export function withPartColour<T extends Pick<FurniturePiece, 'kind' | 'colours'>>(piece: T, part: string, colour: string | undefined): T {
  const original = FURNITURE_CATALOGUE[piece.kind].parts.find(entry => entry.id === part)?.colour;
  const { [part]: _previous, ...rest } = piece.colours ?? {};
  const colours = colour && colour.toLowerCase() !== original ? { ...rest, [part]: colour.toLowerCase() } : rest;
  const { colours: _old, ...base } = piece;
  return (Object.keys(colours).length ? { ...base, colours } : base) as T;
}
export const decorColour = (piece: Pick<DecorPiece, 'kind' | 'colour'>) => piece.colour ?? DECOR_CATALOGUE[piece.kind].colour;
/** Shelf positions in MEDIA_TYPES order, for the scene. */
export const shelfPositions = (design: Pick<RoomDesign, 'shelves'>) => design.shelves;

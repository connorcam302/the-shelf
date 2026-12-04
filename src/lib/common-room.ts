import { ARMCHAIR, CORNER_PLANT, FLOOR_LAMP, GUITAR, ROOM, SIDE_TABLE, WALL_Z } from './room-layout';
import { MEDIA_UNITS } from './media';
import {
  DEFAULT_ROOM_DESIGN, FURNITURE_CATALOGUE, MAX_DECOR, decorBounds, decorProblem, pieceBounds, placementProblem, withPartColour,
  type DecorPiece, type FurnitureKind, type FurniturePiece, type RoomDesign, type RoomPalette, type WallFinish, type WallPattern,
} from './room-design';

/**
 * The common room is dressed afresh on each visit: a colour scheme, and an arrangement for each
 * free stretch of floor and wall, picked at random. The shelving units, door and window never move,
 * so every shelf view stays where people expect it; only what's around them changes.
 */
export type Random = () => number;

/** A small seeded generator (mulberry32), so a given seed always dresses the room the same way. */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T,>(random: Random, list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(random() * list.length))];
const shuffled = <T,>(random: Random, list: readonly T[]): T[] => {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
};

/** A colour `amount` (0–1) of the way to black. */
function darken(hex: string, amount: number): string {
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => Math.round(((value >> shift) & 255) * (1 - amount)).toString(16).padStart(2, '0');
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}

type Theme = {
  name: string;
  back: string; left: string;
  /** Patterns the back wall may take; the window wall is usually left plain. */
  patterns: WallPattern[];
  palette: RoomPalette;
  /** Fabric colours the soft furnishings are drawn from. */
  fabrics: string[];
  /** Picture frame and wall-shelf colours. */
  frames: string[];
};

export const COMMON_ROOM_THEMES: Theme[] = [
  { name: 'Linen', back: '#daccb7', left: '#d2c3ab', patterns: ['plain'], palette: DEFAULT_ROOM_DESIGN.palette,
    fabrics: ['#65765d', '#b47f61', '#c6b58b', '#a76f57'], frames: ['#65584a'] },
  { name: 'Sage study', back: '#b8c2ae', left: '#aab59f', patterns: ['plain', 'panelling', 'stripes'],
    palette: { trim: '#f2ede3', floor: '#9c7652', curtain: '#c9a27e' },
    fabrics: ['#a76f57', '#c39a3e', '#e9d9b7', '#8a5531'], frames: ['#2f2a24', '#8a6a4a'] },
  { name: 'Clay', back: '#d9b9a3', left: '#ccab94', patterns: ['plain', 'stripes', 'check'],
    palette: { trim: '#e7ddcb', floor: '#dcc9aa', curtain: '#9aa58b' },
    fabrics: ['#5f7285', '#4f5b4c', '#c6b58b', '#4c7c78'], frames: ['#65584a', '#e7ddcb'] },
  { name: 'Mist', back: '#c7cfd4', left: '#b9c2c8', patterns: ['plain', 'panelling', 'check'],
    palette: { trim: '#f2ede3', floor: '#7d5d45', curtain: '#b27a6a' },
    fabrics: ['#c39a3e', '#c48e88', '#3b3a37', '#e9d9b7'], frames: ['#2f2a24', '#b59a78'] },
  { name: 'Chalk', back: '#e8e0d0', left: '#ddd3c1', patterns: ['plain', 'floral', 'stripes'],
    palette: { trim: '#b59a78', floor: '#c4ad8c', curtain: '#8a9bb0' },
    fabrics: ['#7b6a86', '#65765d', '#a76f57', '#c6b58b'], frames: ['#8a6a4a', '#65584a'] },
  { name: 'Oat', back: '#c9b8a0', left: '#bcab92', patterns: ['plain', 'panelling', 'floral'],
    palette: { trim: '#6f6457', floor: '#dcc9aa', curtain: '#9aa58b' },
    fabrics: ['#4f5b4c', '#c48e88', '#c39a3e', '#5f7285'], frames: ['#2f2a24', '#e7ddcb'] },
];

/** Parts of each piece that take the room's fabrics; wood, metal and the rest keep their own colour. */
const FABRIC_PARTS: Partial<Record<FurnitureKind, string[]>> = {
  armchair: ['upholstery', 'cushion', 'throw'], lamp: ['shade'], rug: ['base', 'pattern'], sofa: ['upholstery', 'cushion'],
  pouffe: ['fabric'], beanbag: ['fabric'], bookcase: ['books'], plant: ['pot'],
};

type Piece = Omit<FurniturePiece, 'id'>;
const QUARTER = Math.PI / 2;
const TURN_STEP = Math.PI / 12;
const GAMES = MEDIA_UNITS.game.x, FILMS = MEDIA_UNITS.film.x, MUSIC = MEDIA_UNITS.music.x;
/** The bay between the games and film units, and the one past the music unit. */
const BAY = (GAMES + FILMS) / 2, FAR_BAY = (MUSIC + 3.5 + 50) / 2;

/**
 * Each stretch of floor has a few arrangements to choose from. They keep tall pieces against the
 * walls, clear of the shelf cameras, so browsing a shelf is never blocked by a sofa.
 */
export const FLOOR_ARRANGEMENTS: Piece[][][] = [
  // The back corner by the window.
  [
    [{ kind: 'plant', x: CORNER_PLANT.x, z: CORNER_PLANT.z, turn: 0 }],
    [{ kind: 'lamp', x: CORNER_PLANT.x, z: CORNER_PLANT.z, turn: 0 }],
    [{ kind: 'guitar', x: CORNER_PLANT.x, z: CORNER_PLANT.z, turn: TURN_STEP }],
  ],
  // The bay between the games and film shelves.
  [
    [
      { kind: 'rug', x: ARMCHAIR.x + 0.4, z: 6.4, turn: 0 }, { kind: 'armchair', x: ARMCHAIR.x, z: ARMCHAIR.z, turn: 0 },
      { kind: 'lamp', x: FLOOR_LAMP.x, z: FLOOR_LAMP.z, turn: 0 }, { kind: 'table', x: SIDE_TABLE.x, z: SIDE_TABLE.z, turn: 0 },
    ],
    [{ kind: 'sideboard', x: BAY, z: WALL_Z, turn: 0 }, { kind: 'rug', x: BAY, z: 7.5, turn: 0 }],
    [{ kind: 'desk', x: BAY, z: WALL_Z, turn: 0 }],
    [
      { kind: 'bookcase', x: 8, z: WALL_Z, turn: 0 }, { kind: 'lamp', x: FLOOR_LAMP.x, z: FLOOR_LAMP.z, turn: 0 },
      { kind: 'table', x: SIDE_TABLE.x, z: SIDE_TABLE.z, turn: 0 },
    ],
    [
      { kind: 'rug', x: BAY, z: 5.5, turn: 0 }, { kind: 'beanbag', x: BAY, z: 4.5, turn: 0 },
      { kind: 'lamp', x: FLOOR_LAMP.x, z: FLOOR_LAMP.z, turn: 0 }, { kind: 'plant', x: 5.2, z: 1.2, turn: 0 },
    ],
  ],
  // The bay past the music shelves.
  [
    [{ kind: 'guitar', x: GUITAR.x, z: GUITAR.z, turn: -TURN_STEP }],
    [{ kind: 'bookcase', x: FAR_BAY, z: WALL_Z, turn: 0 }],
    [{ kind: 'armchair', x: FAR_BAY, z: 0.7, turn: 0 }],
    [{ kind: 'plant', x: 48.2, z: 1.4, turn: 0 }, { kind: 'guitar', x: 44.2, z: GUITAR.z, turn: 0 }],
  ],
  // The front of the room by the window wall: low pieces only, or nothing at all.
  [
    [],
    [],
    [{ kind: 'pouffe', x: -4.5, z: 19, turn: 0 }],
    [{ kind: 'beanbag', x: -3.6, z: 20.5, turn: 0 }],
    [{ kind: 'armchair', x: -8, z: 20, turn: QUARTER }],
  ],
];

/**
 * The club computer: a computer desk that is always in the common room, against the right-hand
 * wall past the music shelves and facing into the room. Its screen shows everyone's updates.
 * It's placed before the arrangements, so they fit around it.
 */
export const CLUB_COMPUTER: FurniturePiece = { id: 'club-computer', kind: 'pc-desk', x: ROOM.right, z: 12, turn: -QUARTER };

type Hung = Omit<DecorPiece, 'id' | 'colour'>;
/** The same for the walls: above each bay, beside the window, and over the games unit. */
export const WALL_ARRANGEMENTS: Hung[][][] = [
  [
    [{ kind: 'square', wall: 'back', u: -5.4, v: 11.2 }],
    [{ kind: 'print', wall: 'back', u: -5.6, v: 11.6 }],
    [{ kind: 'clock', wall: 'back', u: -5.6, v: 12.4 }],
    [],
  ],
  [
    [{ kind: 'print', wall: 'back', u: 6.0, v: 11.4 }, { kind: 'print', wall: 'back', u: 9.6, v: 11.9 }],
    [{ kind: 'poster', wall: 'back', u: BAY, v: 12.4 }],
    [{ kind: 'square', wall: 'back', u: 6.5, v: 12 }, { kind: 'square', wall: 'back', u: 11, v: 12 }],
    [{ kind: 'shelf', wall: 'back', u: BAY, v: 10.6 }, { kind: 'print', wall: 'back', u: BAY, v: 14.6 }],
  ],
  [
    [{ kind: 'clock', wall: 'back', u: GAMES + 2.2, v: 7.6 }],
    [],
  ],
  [
    [{ kind: 'poster', wall: 'back', u: FAR_BAY, v: 12.4 }],
    [{ kind: 'print', wall: 'back', u: FAR_BAY - 2, v: 11.4 }, { kind: 'square', wall: 'back', u: FAR_BAY + 2.2, v: 11.8 }],
    [{ kind: 'shelf', wall: 'back', u: FAR_BAY, v: 10.6 }],
    [],
  ],
  [
    [{ kind: 'print', wall: 'left', u: 21.5, v: 12 }],
    [{ kind: 'square', wall: 'left', u: 1.6, v: 12 }],
    [{ kind: 'clock', wall: 'left', u: 21.5, v: 13 }],
  ],
];

/** Bookcases stand about 1.8 m tall: pictures above them would be hidden behind the books. */
const TALL: Partial<Record<FurnitureKind, number>> = { bookcase: 16.4 };
function behindTallFurniture(design: RoomDesign, piece: DecorPiece): boolean {
  if (piece.wall !== 'back') return false;
  const bounds = decorBounds(piece);
  return design.furniture.some(item => {
    const top = TALL[item.kind];
    if (top === undefined || bounds.v[0] >= top) return false;
    const box = pieceBounds(item);
    return box.z[0] < WALL_Z + 1 && bounds.u[0] < box.x[1] && box.x[0] < bounds.u[1];
  });
}

/** Dresses the common room: a theme, then an arrangement for each stretch of floor and wall. */
export function randomCommonRoom(random: Random = Math.random): RoomDesign {
  const theme = pick(random, COMMON_ROOM_THEMES);
  const backPattern = pick(random, theme.patterns);
  // Panelling carries round the corner; other patterns are kept to one wall.
  const leftPattern: WallPattern = backPattern === 'panelling' ? 'panelling' : 'plain';
  const walls: Record<'back' | 'left', WallFinish> = { back: { paint: theme.back, pattern: backPattern }, left: { paint: theme.left, pattern: leftPattern } };
  let design: RoomDesign = { ...DEFAULT_ROOM_DESIGN, palette: theme.palette, walls, decor: [], furniture: [CLUB_COMPUTER] };

  const fabrics = shuffled(random, theme.fabrics);
  let fabric = 0;
  const nextFabric = () => fabrics[fabric++ % fabrics.length];
  // Each stretch takes the first arrangement (in a random order) that fits whole; the tests check they all do.
  FLOOR_ARRANGEMENTS.forEach((choices, area) => {
    for (const choice of shuffled(random, choices)) {
      let furnished = design;
      const fits = choice.every((piece, index) => {
        let placed: FurniturePiece = { ...piece, id: `floor-${area}-${index}` };
        for (const part of FABRIC_PARTS[piece.kind] ?? []) placed = withPartColour(placed, part, nextFabric());
        if (piece.kind === 'beanbag') placed = withPartColour(placed, 'seam', darken(placed.colours?.fabric ?? FURNITURE_CATALOGUE.beanbag.parts[0].colour, 0.18));
        if (placementProblem(placed, furnished, { id: placed.id })) return false;
        furnished = { ...furnished, furniture: [...furnished.furniture, placed] };
        return true;
      });
      if (fits) { design = furnished; break; }
    }
  });

  const frame = pick(random, theme.frames);
  WALL_ARRANGEMENTS.forEach((choices, area) => {
    for (const choice of shuffled(random, choices)) {
      let hungUp = design;
      const fits = choice.every((hung, index) => {
        const piece: DecorPiece = { ...hung, id: `wall-${area}-${index}`, ...frame !== '#65584a' && hung.kind !== 'clock' ? { colour: frame } : {} };
        if (hungUp.decor.length >= MAX_DECOR || decorProblem(hungUp, piece) || behindTallFurniture(hungUp, piece)) return false;
        hungUp = { ...hungUp, decor: [...hungUp.decor, piece] };
        return true;
      });
      if (fits) { design = hungUp; break; }
    }
  });
  return design;
}

let thisVisit: RoomDesign | undefined;
/**
 * The common room as it's dressed for this page load: picked once in the browser and kept while
 * moving around, so it only changes when someone comes back. The server always draws the original.
 */
export function commonRoomForThisVisit(): RoomDesign {
  if (typeof window === 'undefined') return DEFAULT_ROOM_DESIGN;
  return thisVisit ??= randomCommonRoom();
}

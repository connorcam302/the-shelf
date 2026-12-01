/**
 * The furnished room, in scene units. A 17 cm game case is 1.47 units tall,
 * so 1 unit ≈ 11.6 cm. The cabinets stand at MEDIA_UNITS x = 0, 19 and 38.
 */
export const FLOOR_Y = -0.055;
/** Face of the back wall; everything in the room is in front of it. */
export const WALL_Z = -0.635;
export const WALL_THICKNESS = 0.5;

/** Inner faces of the side walls, the open front edge, and the 2.5 m ceiling line. */
export const ROOM = { left: -8, right: 50, front: 26, height: 21.5 } as const;
/** An 85 cm doorway between Films and Music, opening onto a short hall. */
export const DOOR = { left: 24.8, right: 32.2, height: 17.6 } as const;
export const HALL = { left: 22, right: 35, back: -9.5, height: 19.6 } as const;
/** A window in the left wall, which is where the key light comes from. */
export const WINDOW = { front: 6.5, back: 15.5, sill: 7.8, head: 18 } as const;

/** Real-size furniture: the corner models were authored at about 1/3.5 scale. */
export const FURNITURE_SCALE = 3.5;
export const ARMCHAIR = { x: 7.5, z: 0.7, turn: 0.12 } as const;
export const SIDE_TABLE = { x: 13.4, z: 3.0 } as const;
export const FLOOR_LAMP = { x: 14.2, z: 0.6 } as const;
export const CORNER_PLANT = { x: -5.6, z: 1.2 } as const;
export const GUITAR = { x: 47.4, z: 2.2 } as const;
/** The lamp's pole is lengthened so the shade sits at about 1.5 m. */
export const LAMP_RISE = 0.8;

/** Points that bound the room box, used to frame the overview camera. */
export const ROOM_BOUNDS: [number, number, number][] = [
  [ROOM.left - WALL_THICKNESS, FLOOR_Y - 0.9, WALL_Z - WALL_THICKNESS],
  [ROOM.right + WALL_THICKNESS, ROOM.height, ROOM.front],
];

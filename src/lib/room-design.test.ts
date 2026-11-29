import assert from 'node:assert/strict';
import test from 'node:test';
import { BLOCKED, DEFAULT_ROOM_DESIGN, MAX_FURNITURE, PLACEABLE, clampPiece, freeSpot, normalizeTurn, parseRoomDesign, pieceBounds,
  placePiece, placementProblem, roomDesignOrDefault, type RoomDesign } from './room-design';

test('the default room is valid and round-trips through validation', () => {
  for (const piece of DEFAULT_ROOM_DESIGN.furniture) assert.equal(placementProblem(piece), null, piece.kind);
  assert.deepEqual(parseRoomDesign(JSON.parse(JSON.stringify(DEFAULT_ROOM_DESIGN))), DEFAULT_ROOM_DESIGN);
});

test('validation rejects bad shapes, colours, ids and kinds', () => {
  const with_ = (patch: Partial<RoomDesign> | Record<string, unknown>) => ({ ...DEFAULT_ROOM_DESIGN, ...patch });
  const piece = DEFAULT_ROOM_DESIGN.furniture[1];
  for (const value of [null, [], {}, with_({ version: 2 }), with_({ palette: { ...DEFAULT_ROOM_DESIGN.palette, wall: 'red' } }),
    with_({ palette: { wall: '#ffffff' } }), with_({ furniture: 'none' }),
    with_({ furniture: [piece, piece] }), with_({ furniture: [{ ...piece, id: 'has space' }] }),
    with_({ furniture: [{ ...piece, kind: 'sofa' }] }), with_({ furniture: [{ ...piece, x: Number.NaN }] }),
    with_({ furniture: [{ ...piece, colour: 'blue' }] }),
    with_({ furniture: Array.from({ length: MAX_FURNITURE + 1 }, (_, index) => ({ ...piece, id: `p${index}` })) })]) {
    assert.equal(typeof parseRoomDesign(value), 'string', JSON.stringify(value)?.slice(0, 80));
  }
  assert.equal(roomDesignOrDefault({ version: 9 }), DEFAULT_ROOM_DESIGN);
  assert.equal(roomDesignOrDefault(undefined), DEFAULT_ROOM_DESIGN);
});

test('pieces cannot cover the cabinets or the doorway, or leave the room', () => {
  for (const area of BLOCKED) {
    const x = (area.x[0] + area.x[1]) / 2;
    assert.match(placementProblem({ kind: 'table', x, z: 2, turn: 0 }) ?? '', /would cover/, area.label);
  }
  assert.match(placementProblem({ kind: 'table', x: PLACEABLE.right, z: 10, turn: 0 }) ?? '', /inside the room/);
  assert.match(String(parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, furniture: [{ id: 'a', kind: 'plant', x: 0, z: 1, turn: 0 }] })), /games cabinet/);
});

test('turned footprints are bounded and placement clamps to the walls', () => {
  const square = pieceBounds({ kind: 'table', x: 10, z: 10, turn: 0 });
  const turned = pieceBounds({ kind: 'table', x: 10, z: 10, turn: Math.PI / 4 });
  assert.ok(turned.x[1] - turned.x[0] > square.x[1] - square.x[0]);
  const clamped = clampPiece({ kind: 'table', x: 100, z: 100, turn: 0 });
  const bounds = pieceBounds(clamped);
  assert.ok(Math.abs(bounds.x[1] - PLACEABLE.right) < 0.01 && Math.abs(bounds.z[1] - PLACEABLE.front) < 0.01);
  assert.ok(Math.abs(normalizeTurn(Math.PI * 3) + Math.PI) < 1e-9);
});

test('placePiece moves, adds and refuses', () => {
  const moved = placePiece(DEFAULT_ROOM_DESIGN, { ...DEFAULT_ROOM_DESIGN.furniture[1], x: 20, z: 12 });
  assert.ok(typeof moved !== 'string');
  assert.deepEqual([moved.furniture[1].x, moved.furniture[1].z], [20, 12]);
  assert.equal(DEFAULT_ROOM_DESIGN.furniture[1].x, 7.5, 'the original design is not mutated');
  assert.equal(typeof placePiece(DEFAULT_ROOM_DESIGN, { ...DEFAULT_ROOM_DESIGN.furniture[1], x: 19, z: 0 }), 'string');
  const added = placePiece(DEFAULT_ROOM_DESIGN, { id: 'lamp-2', kind: 'lamp', x: 30, z: 12, turn: 0 });
  assert.ok(typeof added !== 'string' && added.furniture.length === DEFAULT_ROOM_DESIGN.furniture.length + 1);
});

test('freeSpot finds a valid, unoccupied place for new furniture', () => {
  let design = DEFAULT_ROOM_DESIGN;
  for (let index = 0; index < 8; index++) {
    const spot = freeSpot(design, 'armchair');
    assert.ok(spot);
    const placed = placePiece(design, { id: `chair-${index}`, kind: 'armchair', ...spot, turn: 0 });
    assert.ok(typeof placed !== 'string', String(placed));
    design = placed;
  }
});

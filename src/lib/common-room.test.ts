import assert from 'node:assert/strict';
import test from 'node:test';
import { CLUB_COMPUTER, COMMON_ROOM_THEMES, randomCommonRoom, seededRandom } from './common-room';
import { DEFAULT_ROOM_DESIGN, checkRoomDesign, decorProblem, placementProblem, type RoomDesign } from './room-design';

const rooms = Array.from({ length: 400 }, (_, seed) => randomCommonRoom(seededRandom(seed)));

test('every dressing of the common room is a valid, saveable room', () => {
  for (const room of rooms) {
    const checked = checkRoomDesign(JSON.parse(JSON.stringify(room)));
    assert.ok(typeof checked !== 'string', String(checked));
    for (const piece of room.furniture) assert.equal(placementProblem(piece, room, { id: piece.id }), null, piece.kind);
    for (const piece of room.decor) assert.equal(decorProblem(room, piece), null, piece.kind);
  }
});

test('the shelves, door and window never move, so shelf views stay put', () => {
  for (const room of rooms) {
    assert.deepEqual(room.shelves, DEFAULT_ROOM_DESIGN.shelves);
    assert.deepEqual(room.openings, DEFAULT_ROOM_DESIGN.openings);
  }
});

test('the club computer is in every dressing of the room, in the same place', () => {
  for (const room of rooms) assert.deepEqual(room.furniture.find(piece => piece.kind === 'pc-desk'), CLUB_COMPUTER);
});

test('the room is furnished on every visit, and visits differ', () => {
  assert.ok(rooms.every(room => room.furniture.length >= 3 && room.decor.length >= 1));
  const themes = new Set(rooms.map(room => room.walls.back.paint));
  assert.equal(themes.size, COMMON_ROOM_THEMES.length, 'every theme turns up');
  const layouts = new Set(rooms.map(room => room.furniture.map(piece => `${piece.kind}@${piece.x},${piece.z}`).join('|')));
  assert.ok(layouts.size > 40, `only ${layouts.size} layouts`);
  // The same seed dresses it the same way.
  assert.deepEqual(randomCommonRoom(seededRandom(7)), rooms[7]);
});

test('every arrangement fits its stretch of floor or wall', async () => {
  const { FLOOR_ARRANGEMENTS, WALL_ARRANGEMENTS } = await import('./common-room');
  const empty: RoomDesign = { ...DEFAULT_ROOM_DESIGN, furniture: [], decor: [] };
  FLOOR_ARRANGEMENTS.forEach((choices, area) => choices.forEach((choice, option) => choice.reduce((room, piece, index) => {
    const placed = { ...piece, id: `piece-${index}` };
    assert.equal(placementProblem(placed, room, { id: placed.id }), null, `floor ${area}, option ${option}: ${piece.kind}`);
    return { ...room, furniture: [...room.furniture, placed] };
  }, empty)));
  WALL_ARRANGEMENTS.forEach((choices, area) => choices.forEach((choice, option) => choice.reduce((room, hung, index) => {
    const piece = { ...hung, id: `decor-${index}` };
    assert.equal(decorProblem(room, piece), null, `wall ${area}, option ${option}: ${hung.kind}`);
    return { ...room, decor: [...room.decor, piece] };
  }, empty)));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { DEFAULT_ROOM_DESIGN, EMPTY_ROOM_DESIGN, FURNITURE_CATALOGUE, FURNITURE_CATEGORIES, FURNITURE_KINDS, kindsIn, addShelf, placedShelves, removeShelf, MAX_FURNITURE, PLACEABLE, blockedAreas, clampPiece, decorProblem, freeSpot, freeWallSpot, furnitureCollision, moveOpening, moveShelf,
  normalizeTurn, parseRoomDesign, pieceBounds, placeDecor, placePiece, placementProblem, roomDesignOrDefault, snapBounds, snapToGrid, snapTurn,
  stepTurn, turnDegrees, fireLit, partColour, pieceColour, withPartColour, type RoomDesign } from './room-design';

test('each part of a piece has its own colour; unset parts keep the original', () => {
  const chair = DEFAULT_ROOM_DESIGN.furniture.find(piece => piece.kind === 'armchair')!;
  const recovered = withPartColour(chair, 'cushion', '#C39A3E');
  assert.deepEqual(recovered.colours, { cushion: '#c39a3e' });
  assert.equal(partColour(recovered, 'cushion'), '#c39a3e');
  assert.equal(partColour(recovered, 'upholstery'), '#65765d', 'other parts keep their original');
  assert.equal(pieceColour(recovered), '#65765d', 'the plan shows the main part');
  // Choosing the original again drops the override, so saved rooms stay small.
  assert.equal(withPartColour(recovered, 'cushion', '#b47f61').colours, undefined);
  const saved = parseRoomDesign(JSON.parse(JSON.stringify({ ...DEFAULT_ROOM_DESIGN, furniture: [recovered] })));
  assert.ok(typeof saved !== 'string', String(saved));
  assert.deepEqual(saved.furniture[0].colours, { cushion: '#c39a3e' });
});

test('older saves with one colour per piece keep it on the main part; unknown parts are refused', () => {
  const chair = DEFAULT_ROOM_DESIGN.furniture.find(piece => piece.kind === 'armchair')!;
  const older = parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, furniture: [{ ...chair, colour: '#5F7285' }] });
  assert.ok(typeof older !== 'string', String(older));
  assert.deepEqual(older.furniture[0].colours, { upholstery: '#5f7285' });
  const rug = parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, furniture: [{ id: 'rug', kind: 'rug', x: 20, z: 10, turn: 0, colour: '#a76f57' }] });
  assert.ok(typeof rug !== 'string' && rug.furniture[0].colours === undefined, 'the original colour isn’t stored');
  for (const colours of [{ wheels: '#ffffff' }, { cushion: 'red' }, 'blue']) {
    assert.equal(typeof parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, furniture: [{ ...chair, colours }] }), 'string', JSON.stringify(colours));
  }
});

const design = (patch: Partial<RoomDesign>): RoomDesign => ({ ...DEFAULT_ROOM_DESIGN, ...patch });

test('the default room is valid, on the 15° grid, and round-trips through validation', () => {
  for (const piece of DEFAULT_ROOM_DESIGN.furniture) {
    assert.equal(placementProblem(piece), null, piece.kind);
    assert.equal(Math.abs(turnDegrees(piece.turn) % 15), 0, piece.kind);
  }
  assert.deepEqual(parseRoomDesign(JSON.parse(JSON.stringify(DEFAULT_ROOM_DESIGN))), DEFAULT_ROOM_DESIGN);
});

test('version 1 designs upgrade: one wall colour becomes both walls, and turns snap to 15°', () => {
  const v1 = { version: 1, palette: { wall: '#b8c2ae', trim: '#e7ddcb', floor: '#c4ad8c', curtain: '#9aa58b' },
    furniture: [{ id: 'chair', kind: 'armchair', x: 7.5, z: 0.7, turn: 0.12 }] };
  const upgraded = parseRoomDesign(v1);
  assert.ok(typeof upgraded !== 'string', String(upgraded));
  assert.deepEqual(upgraded.walls, { back: { paint: '#b8c2ae', pattern: 'plain' }, left: { paint: '#b8c2ae', pattern: 'plain' } });
  assert.equal(upgraded.furniture[0].turn, 0);
  assert.deepEqual(upgraded.shelves, DEFAULT_ROOM_DESIGN.shelves);
});

test('validation rejects bad shapes, colours, ids, kinds and patterns', () => {
  const piece = DEFAULT_ROOM_DESIGN.furniture[1];
  for (const value of [null, [], {}, { ...DEFAULT_ROOM_DESIGN, version: 3 }, { ...DEFAULT_ROOM_DESIGN, palette: { ...DEFAULT_ROOM_DESIGN.palette, trim: 'red' } },
    { ...DEFAULT_ROOM_DESIGN, walls: { ...DEFAULT_ROOM_DESIGN.walls, back: { paint: '#ffffff', pattern: 'tartan' } } },
    { ...DEFAULT_ROOM_DESIGN, furniture: [piece, piece] }, { ...DEFAULT_ROOM_DESIGN, furniture: [{ ...piece, id: 'has space' }] },
    { ...DEFAULT_ROOM_DESIGN, furniture: [{ ...piece, kind: 'jukebox' }] }, { ...DEFAULT_ROOM_DESIGN, furniture: [{ ...piece, x: Number.NaN }] },
    { ...DEFAULT_ROOM_DESIGN, decor: [{ id: 'd', kind: 'mirror', wall: 'back', u: 0, v: 14 }] },
    { ...DEFAULT_ROOM_DESIGN, shelves: { ...DEFAULT_ROOM_DESIGN.shelves, film: 1 } },
    { ...DEFAULT_ROOM_DESIGN, furniture: Array.from({ length: MAX_FURNITURE + 1 }, (_, index) => ({ ...piece, id: `p${index}` })) }]) {
    assert.equal(typeof parseRoomDesign(value), 'string', JSON.stringify(value)?.slice(0, 80));
  }
  assert.equal(roomDesignOrDefault({ version: 9 }), EMPTY_ROOM_DESIGN);
  assert.equal(typeof parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, shelves: { game: 0, records: 10 } }), 'string', 'only media shelves');
  assert.equal(typeof parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, shelves: { game: 'left' } }), 'string');
});

test('migration 017 saved the furnished room for members who had never saved one', () => {
  const sql = readFileSync(new URL('../../db/migrations/017_keep_existing_rooms.sql', import.meta.url), 'utf8');
  const design = JSON.parse(/'(\{.*\})'::jsonb/.exec(sql)![1]);
  // 017 predates the clock being decor; 021 hangs it where it was drawn.
  assert.deepEqual(parseRoomDesign(design), { ...DEFAULT_ROOM_DESIGN, decor: DEFAULT_ROOM_DESIGN.decor.filter(piece => piece.kind !== 'clock') });
});

test('migration 021 hangs the clock where the default room has it, beside the games unit', () => {
  const sql = readFileSync(new URL('../../db/migrations/021_wall_clock.sql', import.meta.url), 'utf8');
  const clock = DEFAULT_ROOM_DESIGN.decor.find(piece => piece.kind === 'clock')!;
  const [, right, up] = /'u', \(r\.design -> 'shelves' ->> 'game'\)::numeric \+ ([\d.]+),\s*'v', ([\d.]+)/.exec(sql)!;
  assert.deepEqual([clock.id, clock.wall, clock.u - DEFAULT_ROOM_DESIGN.shelves.game, clock.v], ['clock-1', 'back', Number(right), Number(up)]);
});

test('personal rooms start empty, and shelves stand only once they are added', () => {
  assert.equal(roomDesignOrDefault(undefined), EMPTY_ROOM_DESIGN);
  assert.deepEqual(placedShelves(EMPTY_ROOM_DESIGN), []);
  assert.deepEqual([EMPTY_ROOM_DESIGN.furniture.length, EMPTY_ROOM_DESIGN.decor.length], [0, 0]);
  assert.deepEqual(parseRoomDesign(JSON.parse(JSON.stringify(EMPTY_ROOM_DESIGN))), EMPTY_ROOM_DESIGN, 'an empty room saves and loads');
  assert.equal(blockedAreas(EMPTY_ROOM_DESIGN).length, 1, 'only the doorway blocks the floor');

  const films = addShelf(EMPTY_ROOM_DESIGN, 'film') as RoomDesign;
  assert.equal(films.shelves.film, DEFAULT_ROOM_DESIGN.shelves.film, 'a unit goes to its usual place when it is free');
  assert.deepEqual(placedShelves(films), ['film']);
  assert.equal(addShelf(films, 'film'), films, 'adding a unit that is already there changes nothing');
  assert.deepEqual(parseRoomDesign(JSON.parse(JSON.stringify(films))), films);

  // Its usual place taken, a unit finds the nearest free stretch of the back wall.
  const crowded = { ...EMPTY_ROOM_DESIGN, shelves: { film: DEFAULT_ROOM_DESIGN.shelves.game } };
  const games = addShelf(crowded, 'game') as RoomDesign;
  assert.equal(typeof games, 'object');
  assert.notEqual(games.shelves.game, DEFAULT_ROOM_DESIGN.shelves.game);
  assert.equal(typeof parseRoomDesign(games), 'object', 'the spot it found is valid');

  const without = removeShelf(games, 'film');
  assert.deepEqual(placedShelves(without), ['game']);
  assert.equal('film' in without.shelves, false);
});

test('turns step and snap in 15° increments', () => {
  const step = Math.PI / 12;
  assert.equal(turnDegrees(snapTurn(0.12)), 0);
  assert.equal(turnDegrees(snapTurn(0.2)), 15);
  assert.equal(turnDegrees(stepTurn(0, 1)), 15);
  assert.equal(turnDegrees(stepTurn(step, -1)), 0);
  // From between steps, the first press lands on the next step in that direction.
  assert.equal(turnDegrees(stepTurn(0.12, 1)), 15);
  assert.equal(turnDegrees(stepTurn(0.12, -1)), 0);
  assert.ok(Math.abs(normalizeTurn(Math.PI * 3) + Math.PI) < 1e-9);
  const placed = placePiece(DEFAULT_ROOM_DESIGN, { ...DEFAULT_ROOM_DESIGN.furniture[1], turn: 0.3 });
  assert.ok(typeof placed !== 'string');
  assert.equal(turnDegrees(placed.furniture[1].turn), 15);
});

test('furniture stays in the room and off the shelves and doorway, wherever they are', () => {
  for (const area of blockedAreas(DEFAULT_ROOM_DESIGN)) {
    assert.match(placementProblem({ kind: 'table', x: (area.x[0] + area.x[1]) / 2, z: 2, turn: 0 }) ?? '', /would cover/, area.label);
  }
  assert.match(placementProblem({ kind: 'table', x: PLACEABLE.right, z: 10, turn: 0 }) ?? '', /inside the room/);
  const withoutPlant = design({ furniture: DEFAULT_ROOM_DESIGN.furniture.filter(piece => piece.kind !== 'plant'), decor: DEFAULT_ROOM_DESIGN.decor.filter(piece => piece.kind !== 'square') });
  const moved = moveShelf(withoutPlant, 'game', -3);
  assert.ok(typeof moved !== 'string', String(moved));
  // The plant's old corner now has the games shelves in it; where they were is free.
  assert.match(placementProblem({ kind: 'plant', x: -5.6, z: 1, turn: 0 }, moved) ?? '', /games shelves/);
  assert.equal(placementProblem({ kind: 'plant', x: 2.5, z: 1, turn: 0 }, moved), null);
  const clamped = pieceBounds(clampPiece({ kind: 'table', x: 100, z: 100, turn: 0 }));
  assert.ok(Math.abs(clamped.x[1] - PLACEABLE.right) < 0.01 && Math.abs(clamped.z[1] - PLACEABLE.front) < 0.01);
});

test('shelves slide along the back wall but not into each other, the doorway, furniture or wall decor', () => {
  assert.match(String(moveShelf(DEFAULT_ROOM_DESIGN, 'film', 5)), /games shelves/);
  assert.match(String(moveShelf(DEFAULT_ROOM_DESIGN, 'film', 26)), /doorway/);
  assert.match(String(moveShelf(DEFAULT_ROOM_DESIGN, 'game', -20)), /back wall/);
  assert.match(String(moveShelf(DEFAULT_ROOM_DESIGN, 'film', 10)), /armchair|framed print|side table|floor lamp/);
});

test('the door and window move along their walls within limits', () => {
  const door = moveOpening(DEFAULT_ROOM_DESIGN, 'door', 29.5);
  assert.ok(typeof door !== 'string' && door.openings.door === 29.5);
  assert.match(String(moveOpening(DEFAULT_ROOM_DESIGN, 'door', 19)), /film shelves/);
  assert.match(String(moveOpening(DEFAULT_ROOM_DESIGN, 'door', 44)), /hall/);
  const window = moveOpening(DEFAULT_ROOM_DESIGN, 'window', 13);
  assert.ok(typeof window !== 'string' && window.openings.window === 13);
  assert.match(String(moveOpening(DEFAULT_ROOM_DESIGN, 'window', 2)), /stay on the wall/);
});

test('wall decor hangs on free wall, clear of openings, shelves and each other', () => {
  const spot = freeWallSpot(DEFAULT_ROOM_DESIGN, 'back', 'poster');
  assert.ok(spot);
  const hung = placeDecor(DEFAULT_ROOM_DESIGN, { id: 'poster', kind: 'poster', wall: 'back', ...spot });
  assert.ok(typeof hung !== 'string', String(hung));
  assert.match(decorProblem(DEFAULT_ROOM_DESIGN, { id: 'x', kind: 'print', wall: 'back', u: 0, v: 6 }) ?? '', /games shelves/);
  assert.match(decorProblem(DEFAULT_ROOM_DESIGN, { id: 'x', kind: 'print', wall: 'back', u: DEFAULT_ROOM_DESIGN.openings.door, v: 10 }) ?? '', /doorway/);
  assert.match(decorProblem(DEFAULT_ROOM_DESIGN, { id: 'x', kind: 'print', wall: 'left', u: DEFAULT_ROOM_DESIGN.openings.window, v: 12 }) ?? '', /window/);
  assert.match(decorProblem(DEFAULT_ROOM_DESIGN, { id: 'x', kind: 'print', wall: 'back', u: 6.5, v: 11.4 }) ?? '', /overlap/);
  const leftSpot = freeWallSpot(DEFAULT_ROOM_DESIGN, 'left', 'print');
  assert.ok(leftSpot, 'the window wall has room beside the window');
});

test('snapping lines edges and centres up within the threshold, and the grid is 0.5 units', () => {
  const lined = snapBounds({ x: [1.2, 3.2], y: [5, 6] }, { x: [3.5], y: [10] });
  assert.equal(lined.dx.toFixed(2), '0.30');
  assert.equal(lined.dy, 0);
  assert.deepEqual(lined.guides, [{ axis: 'x', at: 3.5 }]);
  const centre = snapBounds({ x: [0, 4], y: [0, 2] }, { x: [2.4], y: [1.1] });
  assert.equal(centre.dx.toFixed(2), '0.40');
  assert.equal(centre.dy.toFixed(2), '0.10');
  assert.equal(snapToGrid(1.26), 1.5);
  assert.equal(snapToGrid(-0.24), 0);
});

test('placePiece and freeSpot keep adding valid furniture', () => {
  let current = design({});
  for (let index = 0; index < 8; index++) {
    const spot = freeSpot(current, 'armchair');
    assert.ok(spot);
    const placed = placePiece(current, { id: `chair-${index}`, kind: 'armchair', ...spot, turn: 0 });
    assert.ok(typeof placed !== 'string', String(placed));
    current = placed;
  }
  assert.equal(DEFAULT_ROOM_DESIGN.furniture.length, 6, 'the default is never mutated');
});

test('furniture can touch but not overlap; rugs lie flat under everything', () => {
  assert.equal(furnitureCollision(DEFAULT_ROOM_DESIGN), null, 'the starting room has no overlaps');
  const chair = DEFAULT_ROOM_DESIGN.furniture.find(piece => piece.kind === 'armchair')!;
  // Onto the side table: refused, naming what's in the way.
  assert.match(String(placePiece(DEFAULT_ROOM_DESIGN, { ...chair, x: 11 })), /bump into the (side table|floor lamp)/);
  // Two armchairs side by side, edge to edge (6.52 wide), but not half a unit closer.
  const free = design({ furniture: [{ id: 'a', kind: 'armchair', x: 20, z: 10, turn: 0 }] });
  assert.ok(typeof placePiece(free, { id: 'b', kind: 'armchair', x: 26.52, z: 10, turn: 0 }) !== 'string', 'touching is fine');
  assert.match(String(placePiece(free, { id: 'b', kind: 'armchair', x: 26, z: 10, turn: 0 })), /bump into the armchair/);
  // Turned pieces collide by their real outline, not a box around it.
  const turned = design({ furniture: [{ id: 'a', kind: 'armchair', x: 20, z: 10, turn: Math.PI / 4 }] });
  assert.ok(typeof placePiece(turned, { id: 'lamp', kind: 'lamp', x: 24.6, z: 6.2, turn: 0 }) !== 'string', 'clear of the turned chair’s corner');
  assert.match(String(placePiece(turned, { id: 'lamp', kind: 'lamp', x: 21, z: 11, turn: 0 })), /bump into the armchair/);
  // Round pieces collide by their base: a lamp can stand right beside a table.
  const round = design({ furniture: [{ id: 't', kind: 'table', x: 20, z: 10, turn: 0 }] });
  assert.ok(typeof placePiece(round, { id: 'l', kind: 'lamp', x: 22.5, z: 10, turn: 0 }) !== 'string');
  assert.match(String(placePiece(round, { id: 'l', kind: 'lamp', x: 22, z: 10, turn: 0 })), /bump into the side table/);
  // Anything can stand on a rug, and turning in place can also be refused.
  assert.ok(typeof placePiece(design({ furniture: [{ id: 'r', kind: 'rug', x: 20, z: 10, turn: 0 }] }), { id: 'p', kind: 'plant', x: 20, z: 10, turn: 0 }) !== 'string');
  const tight = design({ furniture: [{ id: 'a', kind: 'armchair', x: 20, z: 10, turn: 0 }, { id: 'g', kind: 'guitar', x: 20, z: 16.5, turn: 0 }] });
  assert.match(String(placePiece(tight, { ...tight.furniture[0], turn: -Math.PI / 4 })), /bump into the guitar/);
});

test('new furniture lands clear of everything; saved overlaps are found', () => {
  let room = design({});
  for (let index = 0; index < 10; index++) {
    const spot = freeSpot(room, 'table');
    assert.ok(spot);
    const placed = placePiece(room, { id: `t${index}`, kind: 'table', ...spot, turn: 0 });
    assert.ok(typeof placed !== 'string', String(placed));
    room = placed;
  }
  assert.equal(furnitureCollision(room), null);
  const stacked = { ...DEFAULT_ROOM_DESIGN, furniture: [...DEFAULT_ROOM_DESIGN.furniture, { id: 'x', kind: 'table' as const, x: 13.4, z: 3, turn: 0 }] };
  assert.deepEqual(furnitureCollision(stacked)?.map(piece => piece.id).sort(), ['table', 'x']);
  // Reading a saved room stays lenient, so an older overlapping save still opens.
  assert.ok(typeof parseRoomDesign(JSON.parse(JSON.stringify(stacked))) !== 'string');
});

test('a frame keeps the picture its owner chose; shelves can’t have one', () => {
  const withArt = { ...DEFAULT_ROOM_DESIGN, decor: [{ ...DEFAULT_ROOM_DESIGN.decor[0], art: 'outer-wilds' }] };
  const parsed = parseRoomDesign(JSON.parse(JSON.stringify(withArt)));
  assert.ok(typeof parsed !== 'string', String(parsed));
  assert.equal(parsed.decor[0].art, 'outer-wilds');
  assert.equal(typeof parseRoomDesign({ ...withArt, decor: [{ ...withArt.decor[0], art: 'not allowed!' }] }), 'string');
  assert.equal(typeof parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, decor: [{ id: 'shelf', kind: 'shelf', wall: 'back', u: 19, v: 14, art: 'outer-wilds' }] }), 'string');
});

test('every media unit leaves the wall above it free at the same height', () => {
  const bare = { ...DEFAULT_ROOM_DESIGN, decor: [] };
  for (const type of ['game', 'film', 'music'] as const) {
    assert.equal(decorProblem(bare, { id: 'x', kind: 'square', wall: 'back', u: DEFAULT_ROOM_DESIGN.shelves[type], v: 8 }), null, type);
    assert.match(decorProblem(bare, { id: 'x', kind: 'square', wall: 'back', u: DEFAULT_ROOM_DESIGN.shelves[type], v: 6 }) ?? '', /shelves/, type);
  }
});

test('the clock is wall decor of its own: hung in the default room, movable, and with no picture', () => {
  const clock = DEFAULT_ROOM_DESIGN.decor.find(piece => piece.kind === 'clock');
  assert.ok(clock);
  assert.equal(decorProblem(DEFAULT_ROOM_DESIGN, clock!), null);
  const moved = placeDecor(DEFAULT_ROOM_DESIGN, { ...clock!, wall: 'left', u: 20, v: 12 });
  assert.ok(typeof moved !== 'string', String(moved));
  assert.ok(typeof parseRoomDesign(JSON.parse(JSON.stringify(moved))) !== 'string');
  assert.equal(typeof parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, decor: [{ ...clock!, art: 'outer-wilds' }] }), 'string');
  const spot = freeWallSpot(EMPTY_ROOM_DESIGN, 'back', 'clock');
  assert.ok(spot);
});

test('every piece in the catalogue can be added to the default room and saved', () => {
  for (const kind of FURNITURE_KINDS) {
    const spot = freeSpot(DEFAULT_ROOM_DESIGN, kind);
    assert.ok(spot, kind);
    const placed = placePiece(DEFAULT_ROOM_DESIGN, { id: `new-${kind}`, kind, ...spot!, turn: 0 });
    assert.ok(typeof placed !== 'string', `${kind}: ${placed}`);
    assert.ok(typeof parseRoomDesign(placed) !== 'string', kind);
  }
});

test('every piece belongs to one listed category, and every category has pieces', () => {
  const listed = FURNITURE_CATEGORIES.flatMap(({ id }) => kindsIn(id));
  assert.deepEqual([...listed].sort(), [...FURNITURE_KINDS].sort());
  for (const { id } of FURNITURE_CATEGORIES) assert.ok(kindsIn(id).length > 0, id);
  for (const kind of FURNITURE_KINDS) assert.ok(FURNITURE_CATALOGUE[kind].parts.length > 0, kind);
});

test('a fireplace can be left unlit; only fireplaces take the setting', () => {
  const fire = { id: 'fire', kind: 'fireplace', x: 20, z: 12, turn: 0 };
  const lit = parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, furniture: [{ ...fire, lit: true }] });
  assert.ok(typeof lit !== 'string', String(lit));
  assert.equal(lit.furniture[0].lit, undefined, 'lit is the default, so it isn’t stored');
  assert.equal(fireLit(lit.furniture[0]), true);
  const out = parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, furniture: [{ ...fire, lit: false }] });
  assert.ok(typeof out !== 'string', String(out));
  assert.equal(out.furniture[0].lit, false);
  assert.equal(fireLit(out.furniture[0]), false);
  assert.equal(typeof parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, furniture: [{ ...fire, lit: 'yes' }] }), 'string');
  assert.equal(typeof parseRoomDesign({ ...DEFAULT_ROOM_DESIGN, furniture: [{ id: 'bed', kind: 'bed', x: 20, z: 2, turn: 0, lit: false }] }), 'string');
});

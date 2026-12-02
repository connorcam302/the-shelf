import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { Daylight } from '@/lib/daylight';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DOOR, FLOOR_Y, HALL, ROOM, WALL_THICKNESS, WALL_Z, WINDOW } from '@/lib/room-layout';
import { plasterTexture } from './scene-atmosphere';
import { DEFAULT_DOOR, DEFAULT_ROOM_DESIGN, DEFAULT_WINDOW, type RoomDesign, type WallFinish, type WallId, type WallPattern } from '@/lib/room-design';

type Facing = '+x' | '-x' | '+z';
type Batch = 'back' | 'left' | 'hall' | 'catcher' | 'body' | 'trim' | 'glass' | 'floor';
type Shape = Pick<RoomDesign, 'palette' | 'walls' | 'openings'>;
const noRaycast = () => {};
/** World size of one plaster tile and one floor tile (16 boards of 1.3 units). */
const PLASTER_TILE = 4;
const FLOOR_TILE: [number, number] = [24, 20.8];

const BASE = {
  wall: '#daccb7', sideWall: '#d2c3ab', hall: '#c8b79c', hallSide: '#bfad91',
  cut: '#efe7da', slab: '#b19877', trim: '#e7ddcb', skirting: '#e0d4bf', door: '#e2d7c4', brass: '#b59a69',
  curtain: '#9aa58b', frame: '#ece4d4',
};
type Palette = typeof BASE;

/** `original` scaled by how `colour` differs from `base`, channel by channel; equal to `original` for the base colour. */
function relative(colour: string, base: string, original: string) {
  const c = new THREE.Color(colour), b = new THREE.Color(base), o = new THREE.Color(original);
  const channel = (value: number, from: number, to: number) => THREE.MathUtils.clamp(from ? value * to / from : to, 0, 1);
  return `#${new THREE.Color(channel(c.r, b.r, o.r), channel(c.g, b.g, o.g), channel(c.b, b.b, o.b)).getHexString()}`;
}

/** The chosen wall, trim and curtain colours, with the hall, skirting, door and casings shaded to match. */
function paletteFor({ palette, walls }: Pick<RoomDesign, 'palette' | 'walls'>): Palette {
  const back = walls.back.paint;
  return {
    ...BASE, wall: back, sideWall: walls.left.paint, trim: palette.trim, curtain: palette.curtain,
    hall: relative(back, BASE.wall, BASE.hall), hallSide: relative(back, BASE.wall, BASE.hallSide),
    skirting: relative(palette.trim, BASE.trim, BASE.skirting), door: relative(palette.trim, BASE.trim, BASE.door), frame: relative(palette.trim, BASE.trim, BASE.frame),
  };
}

/** The door, hall and window, moved to where this room has them. */
export function openingsFor({ door, window }: RoomDesign['openings']) {
  const dx = door - DEFAULT_DOOR, dz = window - DEFAULT_WINDOW;
  return {
    DOOR: { ...DOOR, left: DOOR.left + dx, right: DOOR.right + dx },
    HALL: { ...HALL, left: HALL.left + dx, right: HALL.right + dx },
    WINDOW: { ...WINDOW, front: WINDOW.front + dz, back: WINDOW.back + dz },
  };
}

/**
 * A wallpaper tile (4 × 4 units, like the plaster) in greys that multiply with the paint, so
 * each pattern reads as a deeper shade of the wall's own colour. Plain walls keep the plaster.
 */
function patternTexture(pattern: WallPattern) {
  if (pattern === 'plain' || pattern === 'panelling') { const plaster = plasterTexture(); plaster.repeat.set(1, 1); return plaster; }
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#ffffff'; context.fillRect(0, 0, 256, 256);
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let index = 0; index < 500; index++) {
    context.fillStyle = `rgba(150,130,105,${0.004 + random() * 0.006})`;
    context.beginPath(); context.arc(random() * 256, random() * 256, 3 + random() * 10, 0, Math.PI * 2); context.fill();
  }
  if (pattern === 'stripes') {
    // 12 cm stripes with a fine edge line, like a regency paper.
    for (let x = 0; x < 256; x += 64) {
      context.fillStyle = 'rgba(60,45,30,.08)'; context.fillRect(x + 32, 0, 32, 256);
      context.fillStyle = 'rgba(60,45,30,.10)'; context.fillRect(x + 30, 0, 2, 256); context.fillRect(x + 62, 0, 2, 256);
    }
  } else if (pattern === 'check') {
    for (let x = 0; x < 256; x += 128) for (let y = 0; y < 256; y += 128) {
      context.fillStyle = 'rgba(60,45,30,.06)'; context.fillRect(x, y, 64, 128); context.fillRect(x, y, 128, 64);
    }
    context.fillStyle = 'rgba(60,45,30,.05)';
    for (let line = 0; line < 256; line += 64) { context.fillRect(line, 0, 1.5, 256); context.fillRect(0, line, 256, 1.5); }
  } else if (pattern === 'floral') {
    // Small four-petal sprigs on a half-drop repeat.
    const sprig = (x: number, y: number) => {
      context.fillStyle = 'rgba(70,50,35,.13)';
      for (let petal = 0; petal < 4; petal++) {
        const angle = petal * Math.PI / 2 + Math.PI / 4;
        context.beginPath(); context.ellipse(x + Math.cos(angle) * 6, y + Math.sin(angle) * 6, 6, 3.2, angle, 0, Math.PI * 2); context.fill();
      }
      context.fillStyle = 'rgba(70,50,35,.2)'; context.beginPath(); context.arc(x, y, 2.4, 0, Math.PI * 2); context.fill();
      context.strokeStyle = 'rgba(70,60,35,.12)'; context.lineWidth = 1.4;
      context.beginPath(); context.moveTo(x + 4, y + 8); context.quadraticCurveTo(x + 14, y + 16, x + 10, y + 26); context.stroke();
    };
    for (let x = 0; x <= 256; x += 64) for (let y = 0; y <= 256; y += 64) { sprig(x, y); sprig(x + 32, y + 32); }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.anisotropy = 4;
  return texture;
}

function tinted(geometry: THREE.BufferGeometry, color: string) {
  const tint = new THREE.Color(color);
  const colors = new Float32Array(geometry.getAttribute('position').count * 3);
  for (let index = 0; index < colors.length; index += 3) tint.toArray(colors, index);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** A wall face with UVs in world space, so neighbouring pieces tile seamlessly. */
function face(facing: Facing, along: [number, number], y: [number, number], at: number, tile = PLASTER_TILE) {
  const geometry = new THREE.PlaneGeometry(along[1] - along[0], y[1] - y[0]);
  if (facing === '+x') geometry.rotateY(Math.PI / 2);
  if (facing === '-x') geometry.rotateY(-Math.PI / 2);
  const middle = (along[0] + along[1]) / 2, height = (y[0] + y[1]) / 2;
  if (facing === '+z') geometry.translate(middle, height, at);
  else geometry.translate(at, height, middle);
  const position = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
  for (let index = 0; index < position.count; index++) {
    uv.setXY(index, (facing === '+z' ? position.getX(index) : position.getZ(index)) / tile, position.getY(index) / tile);
  }
  return geometry;
}

function block(x: [number, number], y: [number, number], z: [number, number]) {
  return new THREE.BoxGeometry(x[1] - x[0], y[1] - y[0], z[1] - z[0])
    .translate((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2).deleteAttribute('uv');
}

function floorPlane(x: [number, number], z: [number, number]) {
  const geometry = new THREE.PlaneGeometry(x[1] - x[0], z[1] - z[0]).rotateX(-Math.PI / 2)
    .translate((x[0] + x[1]) / 2, FLOOR_Y, (z[0] + z[1]) / 2);
  const position = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
  for (let index = 0; index < position.count; index++) uv.setXY(index, position.getX(index) / FLOOR_TILE[0], -position.getZ(index) / FLOOR_TILE[1]);
  return geometry;
}

/** A curtain panel: a pleated band extruded down from the rod, hung off the left wall. */
function curtain(z: [number, number], top: number, bottom: number, pleat = 0.9) {
  const width = z[1] - z[0], samples = 80;
  const wave = (t: number) => 0.32 + 0.16 * Math.sin(t * width / pleat * Math.PI * 2);
  const shape = new THREE.Shape();
  shape.moveTo(0, wave(0));
  for (let index = 1; index <= samples; index++) shape.lineTo(index / samples * width, wave(index / samples));
  for (let index = samples; index >= 0; index--) shape.lineTo(index / samples * width, wave(index / samples) - 0.06);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: top - bottom, bevelEnabled: false, curveSegments: 1 });
  // Shape x runs along the wall, shape y away from it, extrusion goes up.
  geometry.rotateX(-Math.PI / 2).rotateY(-Math.PI / 2).translate(ROOM.left, bottom, z[0]);
  return geometry.deleteAttribute('uv');
}

/** A door leaf, opened about 100° into the hall from its left jamb. */
function doorLeaf(PALETTE: Palette, DOOR: ReturnType<typeof openingsFor>['DOOR']) {
  const width = DOOR.right - DOOR.left - 0.1, height = DOOR.height - 0.1;
  const parts = [tinted(block([0, width], [0, height], [-0.16, 0.16]), PALETTE.door)];
  for (const side of [-1, 1]) for (const [y0, y1] of [[1.4, 8.0], [9.4, 16.0]]) {
    parts.push(tinted(block([0.9, width - 0.9], [y0, y1], side > 0 ? [0.16, 0.22] : [-0.22, -0.16]), PALETTE.trim));
  }
  for (const side of [-1, 1]) parts.push(tinted(new THREE.SphereGeometry(0.2, 12, 8).translate(width - 0.6, 8.6, side * 0.32).deleteAttribute('uv'), PALETTE.brass));
  const leaf = mergeGeometries(parts)!;
  parts.forEach(part => part.dispose());
  return leaf.rotateY(1.75).translate(DOOR.left + 0.05, FLOOR_Y, WALL_Z - WALL_THICKNESS - 0.2);
}

/** The view through the window, redrawn in place when the time of day moves on. */
function drawSky(canvas: HTMLCanvasElement, sky: Daylight['sky'], stars: number) {
  const context = canvas.getContext('2d')!;
  const gradient = context.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, sky[0]); gradient.addColorStop(0.55, sky[1]); gradient.addColorStop(1, sky[2]);
  context.fillStyle = gradient; context.fillRect(0, 0, canvas.width, canvas.height);
  if (stars <= 0.01) return;
  let seed = 3;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let index = 0; index < 60; index++) {
    const x = random() * canvas.width, y = random() * canvas.height * 0.7, size = random() > 0.85 ? 1.6 : 1;
    context.fillStyle = `rgba(255, 248, 230, ${stars * (0.35 + random() * 0.6) * (1 - y / canvas.height)})`;
    context.fillRect(x, y, size, size);
  }
}

function makeArchitecture(PALETTE: Palette, openings: RoomDesign['openings'], walls: Record<WallId, WallFinish>) {
  const { DOOR, HALL, WINDOW } = openingsFor(openings);
  const batches: Record<Batch, THREE.BufferGeometry[]> = { back: [], left: [], hall: [], catcher: [], body: [], trim: [], glass: [], floor: [] };
  const top = ROOM.height, base = FLOOR_Y - 0.9, back = WALL_Z - WALL_THICKNESS;
  const wall = (facing: Facing, along: [number, number], y: [number, number], at: number, color: string, shadows = true, batch: 'back' | 'left' | 'hall' = 'back') => {
    batches[batch].push(tinted(face(facing, along, y, at), color));
    // Basic plaster keeps the wall's exact paper tone; this catches cast shadows.
    if (shadows) batches.catcher.push(face(facing, along, y, at + (facing === '-x' ? -0.004 : 0.004)).deleteAttribute('uv'));
  };
  const solid = (x: [number, number], y: [number, number], z: [number, number], color = PALETTE.cut) => batches.body.push(tinted(block(x, y, z), color));
  const trim = (x: [number, number], y: [number, number], z: [number, number], color = PALETTE.trim) => batches.trim.push(tinted(block(x, y, z), color));

  // Back wall in three pieces around the doorway, and the left wall with its window.
  wall('+z', [ROOM.left, DOOR.left], [FLOOR_Y, top], WALL_Z, PALETTE.wall);
  wall('+z', [DOOR.right, ROOM.right], [FLOOR_Y, top], WALL_Z, PALETTE.wall);
  wall('+z', [DOOR.left, DOOR.right], [DOOR.height, top], WALL_Z, PALETTE.wall);
  wall('+x', [WALL_Z, ROOM.front], [FLOOR_Y, top], ROOM.left, PALETTE.sideWall, true, 'left');
  // The hall beyond the door: darker, as it gets less light.
  wall('+z', [HALL.left, HALL.right], [FLOOR_Y, HALL.height], HALL.back, PALETTE.hall, false, 'hall');
  wall('+x', [HALL.back, back], [FLOOR_Y, HALL.height], HALL.left, PALETTE.hallSide, false, 'hall');
  wall('-x', [HALL.back, back], [FLOOR_Y, HALL.height], HALL.right, PALETTE.hallSide, false, 'hall');

  // Solid wall bodies: their cut tops and ends are what make this read as a cutaway.
  const behind = -0.004;
  solid([ROOM.left - WALL_THICKNESS, DOOR.left], [base, top], [back, WALL_Z + behind]);
  solid([DOOR.right, ROOM.right + WALL_THICKNESS], [base, top], [back, WALL_Z + behind]);
  solid([DOOR.left, DOOR.right], [DOOR.height, top], [back, WALL_Z + behind]);
  solid([ROOM.left - WALL_THICKNESS, ROOM.left + behind], [base, top], [back, ROOM.front]);
  solid([ROOM.right, ROOM.right + WALL_THICKNESS], [base, top], [WALL_Z, WALL_Z + 1.6]);
  solid([ROOM.left - WALL_THICKNESS, ROOM.right + WALL_THICKNESS], [base, FLOOR_Y - 0.01], [back, ROOM.front], PALETTE.slab);
  solid([HALL.left - WALL_THICKNESS, HALL.right + WALL_THICKNESS], [base, FLOOR_Y - 0.01], [HALL.back - WALL_THICKNESS, back], PALETTE.slab);
  // The hall is a lower, closed box behind the doorway, roofed below the room's cut line.
  solid([HALL.left - WALL_THICKNESS, HALL.left + behind], [base, HALL.height], [HALL.back - WALL_THICKNESS, back]);
  solid([HALL.right - behind, HALL.right + WALL_THICKNESS], [base, HALL.height], [HALL.back - WALL_THICKNESS, back]);
  solid([HALL.left - WALL_THICKNESS, HALL.right + WALL_THICKNESS], [base, HALL.height], [HALL.back - WALL_THICKNESS, HALL.back + behind]);
  solid([HALL.left - WALL_THICKNESS, HALL.right + WALL_THICKNESS], [HALL.height, HALL.height + 0.4], [HALL.back - WALL_THICKNESS, back], PALETTE.wall);

  batches.floor.push(floorPlane([ROOM.left, ROOM.right], [WALL_Z, ROOM.front]));
  batches.floor.push(floorPlane([HALL.left, HALL.right], [HALL.back, WALL_Z]));

  // 10 cm skirting along every wall, broken by the door's architrave.
  const skirt = 0.86, depth = 0.12;
  trim([ROOM.left, DOOR.left - 0.6], [FLOOR_Y, FLOOR_Y + skirt], [WALL_Z, WALL_Z + depth], PALETTE.skirting);
  trim([DOOR.right + 0.6, ROOM.right], [FLOOR_Y, FLOOR_Y + skirt], [WALL_Z, WALL_Z + depth], PALETTE.skirting);
  trim([ROOM.left, ROOM.left + depth], [FLOOR_Y, FLOOR_Y + skirt], [WALL_Z, ROOM.front], PALETTE.skirting);
  trim([HALL.left, HALL.right], [FLOOR_Y, FLOOR_Y + skirt], [HALL.back, HALL.back + depth], PALETTE.skirting);
  // Architrave round the doorway.
  for (const [x0, x1] of [[DOOR.left - 0.6, DOOR.left], [DOOR.right, DOOR.right + 0.6]] as const) trim([x0, x1], [FLOOR_Y, DOOR.height + 0.6], [WALL_Z, WALL_Z + 0.14]);
  trim([DOOR.left - 0.6, DOOR.right + 0.6], [DOOR.height, DOOR.height + 0.6], [WALL_Z, WALL_Z + 0.14]);
  batches.trim.push(doorLeaf(PALETTE, DOOR));

  // Panelled walls: raised panels below a dado rail, in a deeper shade of the wall's paint.
  const rail: [number, number] = [6.6, 6.95], panel: [number, number] = [FLOOR_Y + 1.5, 6.1];
  const panelling = (spans: [number, number][], at: number, facing: '+z' | '+x', paint: string) => {
    const moulding = relative(paint, '#ffffff', '#e6e0d6');
    for (const [from, to] of spans) {
      if (to - from < 1) continue;
      if (facing === '+z') trim([from, to], rail, [at, at + 0.16]);
      else trim([at, at + 0.16], rail, [from, to]);
      const count = Math.max(1, Math.round((to - from) / 4.2)), width = (to - from) / count;
      for (let index = 0; index < count; index++) {
        const a = from + index * width + 0.45, b = from + (index + 1) * width - 0.45;
        const strips: [[number, number], [number, number]][] = [[[a, b], [panel[0], panel[0] + 0.14]], [[a, b], [panel[1] - 0.14, panel[1]]], [[a, a + 0.14], panel], [[b - 0.14, b], panel]];
        for (const [along, y] of strips) {
          if (facing === '+z') trim(along, y, [at, at + 0.07], moulding);
          else trim([at, at + 0.07], y, along, moulding);
        }
      }
    }
  };
  if (walls.back.pattern === 'panelling') panelling([[ROOM.left, DOOR.left - 0.6], [DOOR.right + 0.6, ROOM.right]], WALL_Z, '+z', walls.back.paint);
  if (walls.left.pattern === 'panelling') panelling([[WALL_Z + 0.12, ROOM.front]], ROOM.left, '+x', walls.left.paint);

  // Window: casing, mullion and transom, a deep sill and a rod; the curtains are drawn by <Curtains>.
  const glass: [number, number] = [WINDOW.front, WINDOW.back];
  // Default plane UVs, so the sky gradient spans the whole pane once.
  batches.glass.push(new THREE.PlaneGeometry(glass[1] - glass[0], WINDOW.head - WINDOW.sill).rotateY(Math.PI / 2)
    .translate(ROOM.left + 0.02, (WINDOW.sill + WINDOW.head) / 2, (glass[0] + glass[1]) / 2));
  const x0 = ROOM.left, casing = 0.45;
  trim([x0, x0 + 0.22], [WINDOW.sill - casing, WINDOW.head + casing], [WINDOW.front - casing, WINDOW.front], PALETTE.frame);
  trim([x0, x0 + 0.22], [WINDOW.sill - casing, WINDOW.head + casing], [WINDOW.back, WINDOW.back + casing], PALETTE.frame);
  trim([x0, x0 + 0.22], [WINDOW.head, WINDOW.head + casing], [WINDOW.front, WINDOW.back], PALETTE.frame);
  trim([x0, x0 + 0.1], [WINDOW.sill, WINDOW.head], [(WINDOW.front + WINDOW.back) / 2 - 0.09, (WINDOW.front + WINDOW.back) / 2 + 0.09], PALETTE.frame);
  trim([x0, x0 + 0.1], [14.6, 14.78], [WINDOW.front, WINDOW.back], PALETTE.frame);
  trim([x0, x0 + 0.75], [WINDOW.sill - 0.28, WINDOW.sill], [WINDOW.front - 0.7, WINDOW.back + 0.7], PALETTE.frame);
  batches.trim.push(tinted(new THREE.CylinderGeometry(0.07, 0.07, WINDOW.back - WINDOW.front + 5.2, 10).rotateX(Math.PI / 2)
    .translate(x0 + 0.55, WINDOW.head + 1.3, (WINDOW.front + WINDOW.back) / 2).deleteAttribute('uv'), PALETTE.brass));

  return Object.fromEntries((Object.keys(batches) as Batch[]).map(name => {
    const geometry = batches[name].length ? mergeGeometries(batches[name])! : new THREE.BufferGeometry();
    batches[name].forEach(part => part.dispose());
    return [name, geometry];
  })) as Record<Batch, THREE.BufferGeometry>;
}

/** Oak boards whose tones vary around `tone`. The default floor keeps its exact original tones. */
export function floorTexture(tone = DEFAULT_ROOM_DESIGN.palette.floor) {
  const hslTone = new THREE.Color(tone).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  const base = tone === DEFAULT_ROOM_DESIGN.palette.floor ? { h: 35, s: 32.5, l: 66 } : { h: hslTone.h * 360, s: hslTone.s * 100, l: hslTone.l * 100 };
  const width = 2048, height = 1024, rows = 16, rowHeight = height / rows;
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d')!;
  let seed = 41;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let row = 0; row < rows; row++) {
    const top = row * rowHeight;
    // One or two joints per 2.8 m row: boards run 1.4–2.8 m, as laid oak does.
    const joints = Array.from({ length: 1 + Math.floor(random() * 2) }, () => random() * width).sort((a, b) => a - b);
    for (let index = 0; index < joints.length; index++) {
      const start = joints[index];
      // The last length wraps round the tile edge, keeping the repeat seamless.
      const end = index + 1 < joints.length ? joints[index + 1] : joints[0] + width;
      const tone = `hsl(${base.h - 3 + random() * 6}, ${base.s - 4.5 + random() * 9}%, ${base.l - 4 + random() * 8}%)`;
      const phase = random() * 10, sway = 1.5 + random() * 3;
      for (const shift of [0, -width]) {
        const left = start + shift, right = end + shift;
        if (right < 0 || left > width) continue;
        context.save();
        context.beginPath(); context.rect(left, top, right - left, rowHeight); context.clip();
        context.fillStyle = tone; context.fillRect(left, top, right - left, rowHeight);
        for (let line = 0; line < 22; line++) {
          const y = top + 3 + line * 2.75;
          context.strokeStyle = (line + Math.floor(phase)) % 3 ? 'rgba(113, 86, 54, .05)' : 'rgba(248, 229, 189, .11)';
          context.lineWidth = random() > 0.8 ? 1.4 : 0.8;
          context.beginPath(); context.moveTo(left, y);
          context.bezierCurveTo(left + (right - left) * 0.3, y + Math.sin(line * 0.7 + phase) * sway, left + (right - left) * 0.65, y - Math.cos(line * 0.5 + phase) * sway, right, y + Math.sin(phase + line) * 1.2);
          context.stroke();
        }
        context.restore();
        context.fillStyle = 'rgba(110, 84, 56, .75)'; context.fillRect(left, top, 1.5, rowHeight);
        context.fillStyle = 'rgba(255, 240, 214, .18)'; context.fillRect(left + 1.5, top, 1, rowHeight);
      }
    }
    context.fillStyle = 'rgba(122, 96, 66, .85)'; context.fillRect(0, top, width, 1.5);
    context.fillStyle = 'rgba(255, 242, 220, .16)'; context.fillRect(0, top + 1.5, width, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** Walls, window, doorway, hall and floor of the cutaway room. */
export default function RoomArchitecture({ daylight, design = DEFAULT_ROOM_DESIGN }: { daylight: Daylight; design?: Shape }) {
  const { palette, walls, openings } = design;
  const shapeKey = JSON.stringify([palette.trim, walls, openings]);
  // shapeKey covers every value the geometry reads, so it rebuilds only when one changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const geometry = useMemo(() => makeArchitecture(paletteFor(design), openings, walls), [shapeKey]);
  const patterns = useMemo(() => ({ back: patternTexture(walls.back.pattern), left: patternTexture(walls.left.pattern) }), [walls.back.pattern, walls.left.pattern]);
  useEffect(() => () => { patterns.back.dispose(); patterns.left.dispose(); }, [patterns]);
  const invalidate = useThree(state => state.invalidate);
  const textures = useMemo(() => {
    const plaster = plasterTexture();
    plaster.repeat.set(1, 1);
    const canvas = document.createElement('canvas');
    canvas.width = 96; canvas.height = 256;
    const sky = new THREE.CanvasTexture(canvas);
    sky.colorSpace = THREE.SRGBColorSpace;
    return { plaster, sky };
  }, []);
  const floor = useMemo(() => floorTexture(palette.floor), [palette.floor]);
  useEffect(() => () => floor.dispose(), [floor]);
  const skyKey = `${daylight.sky.join()}|${daylight.stars.toFixed(2)}`;
  useEffect(() => {
    drawSky(textures.sky.image as HTMLCanvasElement, daylight.sky, daylight.stars);
    textures.sky.needsUpdate = true;
    invalidate();
    // skyKey captures every value drawSky reads, so the canvas redraws only on change.
  }, [textures, skyKey, invalidate]);
  // A palette change rebuilds only the tinted geometry; the textures live as long as the room.
  useEffect(() => () => Object.values(geometry).forEach(part => part.dispose()), [geometry]);
  useEffect(() => () => Object.values(textures).forEach(texture => texture.dispose()), [textures]);
  return <group name="room-architecture">
    {/* Painted walls keep their exact paper tone by day and fall into warm shade at night. */}
    <mesh geometry={geometry.back} raycast={noRaycast} name="back-wall"><meshBasicMaterial map={patterns.back} color={daylight.wall} vertexColors toneMapped={false} /></mesh>
    <mesh geometry={geometry.left} raycast={noRaycast} name="window-wall"><meshBasicMaterial map={patterns.left} color={daylight.wall} vertexColors toneMapped={false} /></mesh>
    <mesh geometry={geometry.hall} raycast={noRaycast}><meshBasicMaterial map={textures.plaster} color={daylight.wall} vertexColors toneMapped={false} /></mesh>
    <mesh geometry={geometry.catcher} receiveShadow raycast={noRaycast}><shadowMaterial transparent opacity={0.12} /></mesh>
    <mesh geometry={geometry.body} receiveShadow raycast={noRaycast}><meshStandardMaterial vertexColors roughness={0.95} /></mesh>
    <mesh geometry={geometry.trim} castShadow receiveShadow raycast={noRaycast}><meshStandardMaterial vertexColors roughness={0.62} /></mesh>
    <mesh geometry={geometry.glass} raycast={noRaycast}><meshBasicMaterial map={textures.sky} toneMapped={false} /></mesh>
    {/* A satin finish: the environment adds a faint sheen without mirroring. */}
    <mesh geometry={geometry.floor} receiveShadow raycast={noRaycast}><meshStandardMaterial map={floor} roughness={0.86} /></mesh>
  </group>;
}

const CURTAINS_KEY = 'shelf-curtains-closed';

/** Whether this viewer keeps the curtains drawn, remembered on this device. */
export function useCurtains() {
  const [closed, setClosed] = useState(() => {
    try { return typeof window !== 'undefined' && localStorage.getItem(CURTAINS_KEY) === '1'; } catch { return false; }
  });
  const toggle = () => setClosed(previous => {
    const next = !previous;
    try { localStorage.setItem(CURTAINS_KEY, next ? '1' : '0'); } catch { /* Session only. */ }
    return next;
  });
  return { closed, toggle };
}

/** How far the panels sit out from the wall at the rod, and how far they reach. */
const CURTAIN_TOP = WINDOW.head + 1.25, CURTAIN_BOTTOM = 2.6, CURTAIN_OUTER = 2.5, CURTAIN_OVERLAP = 0.15;
/** Drawn, the panels step forward off the wall so they hang clear of the deep sill. */
const CURTAIN_CLEARANCE = 0.72;

/**
 * Two curtain panels either side of the window. Each is built at its drawn width and gathered
 * towards its outer edge by scaling; clicking either one opens or closes them both.
 * `drawn` follows the animation from 0 (open) to 1 (closed), for the light on the floor.
 */
export function Curtains({ colour, windowAt, closed, onToggle, drawn }: {
  colour: string; windowAt: number; closed: boolean; onToggle: () => void; drawn: RefObject<number>;
}) {
  const { invalidate, gl } = useThree();
  const { WINDOW: at } = openingsFor({ door: DEFAULT_DOOR, window: windowAt });
  const middle = (at.front + at.back) / 2;
  const span = middle + CURTAIN_OVERLAP - (at.front - CURTAIN_OUTER);
  const open = CURTAIN_OUTER + 0.2;
  const geometry = useMemo(() => ({
    front: curtain([0, span], CURTAIN_TOP, CURTAIN_BOTTOM, 1.4).translate(-ROOM.left, 0, 0),
    back: curtain([-span, 0], CURTAIN_TOP, CURTAIN_BOTTOM, 1.4).translate(-ROOM.left, 0, 0),
  }), [span]);
  useEffect(() => () => { geometry.front.dispose(); geometry.back.dispose(); }, [geometry]);
  const front = useMemo(() => new THREE.Group(), []);
  const back = useMemo(() => new THREE.Group(), []);
  const [hovered, setHovered] = useState(false);
  useEffect(() => { invalidate(); }, [closed, invalidate]);
  useEffect(() => () => { document.body.style.cursor = ''; }, []);

  useFrame((_, delta) => {
    const target = closed ? 1 : 0;
    const current = drawn.current ?? 0;
    const next = Math.abs(target - current) < 0.002 ? target : THREE.MathUtils.lerp(current, target, 1 - Math.exp(-Math.min(delta, 0.05) * 5));
    drawn.current = next;
    // Ease the width so the fabric slows as it meets in the middle.
    const width = THREE.MathUtils.lerp(open, span, next) / span;
    // Gathered fabric bunches deeper; drawn fabric steps off the wall before it crosses the sill.
    const depth = THREE.MathUtils.lerp(1.2, 1, next);
    const clearance = CURTAIN_CLEARANCE * Math.min(1, next * 5);
    front.position.set(ROOM.left + clearance, 0, at.front - CURTAIN_OUTER);
    back.position.set(ROOM.left + clearance + 0.06, 0, at.back + CURTAIN_OUTER);
    front.scale.set(depth, 1, width); back.scale.set(depth, 1, width);
    gl.shadowMap.needsUpdate = true;
    if (next !== target) invalidate();
  });

  const tone = hovered ? new THREE.Color(colour).multiplyScalar(1.06) : colour;
  const handlers = {
    onClick: (event: { stopPropagation: () => void; delta: number }) => { event.stopPropagation(); if (event.delta < 10) onToggle(); },
    onPointerOver: (event: { stopPropagation: () => void }) => { event.stopPropagation(); setHovered(true); document.body.style.cursor = 'pointer'; },
    onPointerOut: () => { setHovered(false); document.body.style.cursor = ''; },
  };
  return <group name="curtains" userData={{ closed }}>
    <primitive object={front}><mesh geometry={geometry.front} castShadow receiveShadow {...handlers}><meshStandardMaterial color={tone} roughness={0.95} side={THREE.DoubleSide} /></mesh></primitive>
    <primitive object={back}><mesh geometry={geometry.back} castShadow receiveShadow {...handlers}><meshStandardMaterial color={tone} roughness={0.95} side={THREE.DoubleSide} /></mesh></primitive>
  </group>;
}

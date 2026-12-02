import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomAtmosphere, useDaylight } from './scene-atmosphere';
import { DropIn, introSettled, useRoomIntro } from './room-intro';
import RoomArchitecture, { Curtains, openingsFor, useCurtains } from './room-architecture';
import { MEDIA_TYPES, type MediaType } from '@/lib/media';
import { FLOOR_Y, FURNITURE_SCALE, LAMP_RISE, ROOM } from '@/lib/room-layout';
import { DEFAULT_ROOM_DESIGN, FURNITURE_CATALOGUE, fireLit, partColour, type FurnitureKind, type FurniturePiece, type RoomDesign } from '@/lib/room-design';

type Vector = [number, number, number];
type Finish = 'fabric' | 'wood' | 'metal' | 'ceramic' | 'leaf' | 'shade';
type Kind = Exclude<FurnitureKind, 'rug'>;

/** Corner-local x/z to room coordinates, for a corner at (x, z) turned by `turn`. */
function roomPoint(origin: { x: number; z: number; turn?: number }, x: number, z: number, scale = FURNITURE_SCALE): [number, number] {
  const turn = origin.turn ?? 0;
  return [origin.x + (x * Math.cos(turn) + z * Math.sin(turn)) * scale, origin.z + (-x * Math.sin(turn) + z * Math.cos(turn)) * scale];
}

// The blade starts at its petiole, rather than at the centre of an ellipsoid.
// Its folded surface and midrib share the same curve all the way from the base.
function leafSurface(length: number, width: number) {
  const rows = 10, columns = 6;
  const positions: number[] = [], indices: number[] = [];
  const ridge = (t: number) => 0.055 * Math.sin(Math.PI * t) - 0.035 * t * t;
  for (let row = 0; row <= rows; row++) {
    const t = row / rows;
    const profile = Math.pow(Math.sin(Math.PI * t), 0.85);
    for (let column = 0; column <= columns; column++) {
      const across = column / columns * 2 - 1;
      positions.push(across * width * profile * (1 - 0.15 * t), t * length,
        ridge(t) - 0.028 * Math.pow(Math.abs(across), 1.3) * profile);
      if (row < rows && column < columns) {
        const a = row * (columns + 1) + column, b = a + columns + 1;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  const midrib = Array.from({ length: 7 }, (_, index) => {
    const t = index / 6 * 0.9;
    return new THREE.Vector3(0, t * length, ridge(t) + 0.002);
  });
  return { geometry, midrib };
}

/**
 * A throw laid across the armchair's left arm. Its cross-section follows both
 * rounded corners of the arm (0.34 wide, top at y 1.285, corner radius 0.14),
 * is extruded along the arm, then rippled into folds where it hangs.
 */
function drapedThrow() {
  const gap = 0.006, thickness = 0.03;
  const outer = { x: -0.79, y: 1.145 }, inner = { x: -0.73, y: 1.145 };
  const hem = 0.80, innerHem = 1.04, length = 0.66, z0 = 0.82 - length / 2;
  const near = 0.14 + gap, far = near + thickness;
  const shape = new THREE.Shape();
  shape.moveTo(inner.x + near, innerHem);
  shape.lineTo(inner.x + near, inner.y);
  shape.absarc(inner.x, inner.y, near, 0, Math.PI / 2, false);
  shape.lineTo(outer.x, outer.y + near);
  shape.absarc(outer.x, outer.y, near, Math.PI / 2, Math.PI, false);
  shape.lineTo(outer.x - near, hem);
  shape.lineTo(outer.x - far, hem);
  shape.lineTo(outer.x - far, outer.y);
  shape.absarc(outer.x, outer.y, far, Math.PI, Math.PI / 2, true);
  shape.lineTo(inner.x, inner.y + far);
  shape.absarc(inner.x, inner.y, far, Math.PI / 2, 0, true);
  shape.lineTo(inner.x + far, innerHem);
  shape.closePath();
  let geometry: THREE.BufferGeometry = new THREE.ExtrudeGeometry(shape, { depth: length, steps: 24, curveSegments: 6, bevelEnabled: false });
  geometry.deleteAttribute('uv'); geometry.deleteAttribute('normal');
  geometry = mergeVertices(geometry);
  const position = geometry.getAttribute('position');
  for (let index = 0; index < position.count; index++) {
    const x = position.getX(index), y = position.getY(index), z = position.getZ(index);
    const t = z / length;
    // Folds grow towards the hem on the hanging side; the top stays on the arm.
    const hang = x < outer.x ? THREE.MathUtils.clamp((outer.y - y) / (outer.y - hem), 0, 1) : 0;
    const innerHang = x > inner.x ? THREE.MathUtils.clamp((inner.y - y) / (inner.y - innerHem), 0, 1) : 0;
    const fold = Math.sin(t * Math.PI * 5 + 0.4) * 0.5 + Math.sin(t * Math.PI * 9 + 1.3) * 0.2;
    position.setX(index, x - hang * (0.018 + fold * 0.016) + innerHang * fold * 0.006);
    position.setY(index, y + hang * hang * Math.sin(t * Math.PI * 3 + 0.8) * 0.035);
    position.setZ(index, z0 + z + hang * hang * 0.025 * (t - 0.5));
  }
  geometry.computeVertexNormals();
  return geometry;
}

type Add = (geometry: THREE.BufferGeometry, color: string, position: Vector, finish?: Finish, rotation?: Vector, scale?: Vector) => void;

/**
 * A full-size acoustic guitar (about 1 m) leaning back in a floor stand, in
 * room units. Built facing +z with its base at the origin.
 */
function addGuitar(add: Add, tint: Tint = (_part, colour) => colour) {
  const outline = new THREE.Shape();
  outline.moveTo(0, 0);
  outline.bezierCurveTo(0.95, 0, 1.68, 0.45, 1.66, 1.25);
  outline.bezierCurveTo(1.64, 1.95, 1.0, 2.15, 1.02, 2.6);
  outline.bezierCurveTo(1.04, 2.95, 1.3, 3.2, 1.25, 3.6);
  outline.bezierCurveTo(1.2, 4.05, 0.7, 4.3, 0, 4.3);
  outline.bezierCurveTo(-0.7, 4.3, -1.2, 4.05, -1.25, 3.6);
  outline.bezierCurveTo(-1.3, 3.2, -1.04, 2.95, -1.02, 2.6);
  outline.bezierCurveTo(-1.0, 2.15, -1.64, 1.95, -1.66, 1.25);
  outline.bezierCurveTo(-1.68, 0.45, -0.95, 0, 0, 0);
  const lean: Vector = [-0.17, 0, 0];
  const lift = 0.75;
  // Everything on the instrument shares one lean about its base.
  const part = (geometry: THREE.BufferGeometry, color: string, position: Vector, finish: Finish = 'wood') => {
    geometry.translate(...position).rotateX(lean[0]).translate(0, lift, 0);
    add(geometry, color, [0, 0, 0], finish);
  };
  part(new THREE.ExtrudeGeometry(outline, { depth: 0.8, curveSegments: 16, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2 }), tint('body', '#8a5531'), [0, 0, -0.85]);
  part(new THREE.ShapeGeometry(outline, 24), tint('top', '#d8b277'), [0, 0, 0.004]);
  part(new THREE.RingGeometry(0.43, 0.55, 32), '#6b4528', [0, 2.75, 0.01]);
  part(new THREE.CircleGeometry(0.42, 28), '#24180f', [0, 2.75, 0.008]);
  part(new THREE.BoxGeometry(1.0, 0.18, 0.07), '#3a2617', [0, 1.05, 0.04]);
  part(new THREE.BoxGeometry(0.45, 4.0, 0.32), tint('body', '#7a4a2a'), [0, 6.25, -0.14]);
  part(new THREE.BoxGeometry(0.44, 4.95, 0.06), '#2e2118', [0, 5.72, 0.05]);
  part(new THREE.BoxGeometry(0.62, 1.5, 0.14), tint('body', '#7a4a2a'), [0, 9.0, -0.06]);
  for (let string = 0; string < 6; string++) {
    part(new THREE.BoxGeometry(0.014, 7.2, 0.014), '#ddd6c6', [-0.14 + string * 0.056, 4.67, 0.09], 'metal');
    part(new THREE.CylinderGeometry(0.035, 0.035, 0.22, 8).rotateZ(Math.PI / 2), '#c9c1ad', [string < 3 ? -0.4 : 0.4, 8.55 + (string % 3) * 0.42, -0.06], 'metal');
  }
  // A low A-frame stand: a padded cradle under the body and a yoke at the neck.
  const stand = tint('stand', '#2d2f2e');
  add(new THREE.BoxGeometry(2.2, 0.16, 0.5), stand, [0, lift - 0.05, 0.05], 'metal');
  for (const side of [-1, 1]) add(new THREE.CylinderGeometry(0.06, 0.06, 1.25, 8), stand, [side * 0.85, 0.36, 0.35], 'metal', [0.35, 0, side * 0.35]);
  add(new THREE.CylinderGeometry(0.06, 0.06, 6.6, 8), stand, [0, 3.3, -0.95], 'metal', [0.15, 0, 0]);
  add(new THREE.BoxGeometry(0.7, 0.16, 0.3), stand, [0, 6.55, -0.75], 'metal');
}

const hsl = (colour: string) => new THREE.Color(colour).getHSL({ h: 0, s: 0, l: 0 });
/** `original` moved by however `colour` differs from `reference`, so a piece's shading survives a new colour. */
function retone(colour: string, reference: string, original: string) {
  const c = hsl(colour), r = hsl(reference), o = hsl(original);
  return `#${new THREE.Color().setHSL(((c.h + o.h - r.h) % 1 + 1) % 1, THREE.MathUtils.clamp(r.s ? c.s * o.s / r.s : c.s, 0, 1), THREE.MathUtils.clamp(c.l + o.l - r.l, 0, 1)).getHexString()}`;
}

/** Keep each corner in small material batches, with its own culling bounds. */
type Tint = (part: string, original: string) => string;
/** Retones a part's original colours by how the owner's colour for that part differs from the part's own. */
function partTint(kind: Kind | 'rug', colours?: Partial<Record<string, string>>): Tint {
  return (part, original) => {
    const reference = FURNITURE_CATALOGUE[kind].parts.find(entry => entry.id === part)?.colour, colour = colours?.[part];
    return colour && reference && colour !== reference ? retone(colour, reference, original) : original;
  };
}

/** A piece's model, built at the origin in corner units, merged into one geometry per finish. */
export function furnitureModel(corner: Kind, colours?: Partial<Record<string, string>>) {
  const tint = partTint(corner, colours);
  const batches = new Map<Finish, THREE.BufferGeometry[]>();
  const transform = new THREE.Object3D();
  function add(geometry: THREE.BufferGeometry, color: string, position: Vector, finish: Finish = 'wood', rotation: Vector = [0, 0, 0], scale: Vector = [1, 1, 1]) {
    transform.position.set(...position); transform.rotation.set(...rotation); transform.scale.set(...scale); transform.updateMatrix();
    const baked = geometry.index ? geometry.toNonIndexed() : geometry;
    if (baked !== geometry) geometry.dispose();
    baked.applyMatrix4(transform.matrix); baked.deleteAttribute('uv');
    const colors = new Float32Array(baked.getAttribute('position').count * 3);
    const tint = new THREE.Color(color);
    for (let index = 0; index < colors.length; index += 3) tint.toArray(colors, index);
    baked.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (!batches.has(finish)) batches.set(finish, []);
    batches.get(finish)!.push(baked);
  }
  const box = (size: Vector, color: string, position: Vector, finish: Finish = 'wood', radius = 0.02, rotation: Vector = [0, 0, 0]) => add(new RoundedBoxGeometry(...size, radius > 0.05 ? 2 : 1, radius), color, position, finish, rotation);
  const cylinder = (top: number, bottom: number, height: number, color: string, position: Vector, finish: Finish = 'wood', rotation: Vector = [0, 0, 0]) => add(new THREE.CylinderGeometry(top, bottom, height, 28), color, position, finish, rotation);
  const tube = (points: Vector[], radius: number, color: string, finish: Finish = 'wood') => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point))), 8, radius, 6, false), color, [0, 0, 0], finish);

  if (corner === 'armchair') {
    // A low upholstered armchair with a timber frame, separate cushions and pillow.
    for (const x of [-0.59, 0.59]) for (const z of [0.29, 1.28]) cylinder(0.065, 0.043, 0.44, tint('frame', '#68513d'), [x, 0.165, z], 'wood', [z > 1 ? 0.07 : -0.07, 0, x > 0 ? -0.09 : 0.09]);
    box([1.51, 0.15, 1.44], tint('frame', '#72573f'), [0, 0.43, 0.79], 'wood', 0.045);
    box([1.47, 0.36, 1.43], tint('upholstery', '#65765d'), [0, 0.64, 0.78], 'fabric', 0.13);
    box([1.31, 1.37, 0.37], tint('upholstery', '#718268'), [0, 1.30, 0.22], 'fabric', 0.15, [-0.10, 0, 0]);
    box([1.17, 0.23, 1.19], tint('upholstery', '#7b8b70'), [0, 0.86, 0.90], 'fabric', 0.09);
    for (const x of [-0.76, 0.76]) box([0.34, 0.61, 1.46], tint('upholstery', '#6b7c62'), [x, 0.98, 0.77], 'fabric', 0.14);
    box([0.52, 0.47, 0.17], tint('cushion', '#b47f61'), [0.30, 1.17, 0.57], 'fabric', 0.095, [0.20, -0.04, -0.22]);
    // Woven throw draped over one arm, with folds and an uneven hem.
    add(drapedThrow(), tint('throw', '#c6b58b'), [0, 0, 0], 'fabric');
  } else if (corner === 'lamp') {
    // A lit linen shade on a slender brass floor lamp; the pole is lengthened
    // so the shade sits at about 1.5 m, above a seated reader's head.
    cylinder(0.26, 0.29, 0.07, tint('stand', '#706551'), [0, FLOOR_Y + 0.035, 0], 'metal');
    cylinder(0.022, 0.025, 2.48 + LAMP_RISE, tint('stand', '#9a8764'), [0, 1.22 + LAMP_RISE / 2, 0], 'metal');
    cylinder(0.06, 0.06, 0.17, tint('stand', '#877553'), [0, 2.46 + LAMP_RISE, 0], 'metal');
    add(new THREE.CylinderGeometry(0.27, 0.48, 0.62, 40, 1, true), tint('shade', '#e9d9b7'), [0, 2.76 + LAMP_RISE, 0], 'shade');
    for (const [y, radius] of [[2.45, 0.48], [3.07, 0.27]]) add(new THREE.TorusGeometry(radius, 0.012, 6, 40), tint('shade', '#c8b592'), [0, y + LAMP_RISE, 0], 'fabric', [Math.PI / 2, 0, 0]);
    add(new THREE.SphereGeometry(0.075, 12, 8), '#ffedc2', [0, 2.52 + LAMP_RISE, 0], 'shade');
  } else if (corner === 'table') {
    // A round walnut side table at sofa-arm height, with a book stack and a mug.
    const rise = 0.36;
    for (let index = 0; index < 3; index++) {
      const angle = index * Math.PI * 2 / 3;
      cylinder(0.045, 0.031, 0.91 + rise, tint('wood', '#725a42'), [Math.cos(angle) * 0.35, 0.39 + rise / 2, Math.sin(angle) * 0.35], 'wood', [Math.sin(angle) * 0.13, 0, -Math.cos(angle) * 0.13]);
    }
    cylinder(0.56, 0.54, 0.11, tint('wood', '#907050'), [0, 0.88 + rise, 0]);
    for (const [index, y] of [0.972, 1.045].entries()) {
      const rotation: Vector = [0, index ? -0.12 : 0.08, 0];
      box([0.46, 0.066, 0.37], tint('books', index ? '#65766b' : '#b18765'), [-0.17, y + rise, -0.04], 'wood', 0.005, rotation);
      box([0.425, 0.041, 0.34], '#ded2b5', [-0.17, y + rise + 0.004, -0.03], 'fabric', 0.004, rotation);
    }
    cylinder(0.125, 0.1, 0.24, tint('mug', '#c6b995'), [0.26, 1.055 + rise, 0.06], 'ceramic');
    cylinder(0.106, 0.106, 0.007, '#5b4433', [0.26, 1.172 + rise, 0.06], 'fabric');
    add(new THREE.TorusGeometry(0.088, 0.023, 8, 20), tint('mug', '#c6b995'), [0.4, 1.055 + rise, 0.06], 'ceramic');
  } else if (corner === 'plant') {
    // A tall fiddle-leaf fig fills the corner beside the window.
    cylinder(0.30, 0.23, 0.51, tint('pot', '#b18566'), [0, 0.20, 0], 'ceramic');
    cylinder(0.313, 0.305, 0.065, tint('pot', '#bd9272'), [0, 0.48, 0], 'ceramic');
    cylinder(0.281, 0.281, 0.008, '#4b4232', [0, 0.515, 0]);
    const stem = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.508, 0),
      new THREE.Vector3(0.055, 1.08, -0.01),
      new THREE.Vector3(-0.025, 1.56, 0.02),
      new THREE.Vector3(0.025, 1.91, 0),
    ]);
    add(new THREE.TubeGeometry(stem, 24, 0.019, 8, false), tint('leaves', '#667151'), [0, 0, 0], 'leaf');
    function blade(base: THREE.Vector3, direction: THREE.Vector3, length: number, width: number, index: number) {
      const orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
      const { geometry, midrib } = leafSurface(length, width);
      geometry.applyQuaternion(orientation).translate(base.x, base.y, base.z);
      add(geometry, tint('leaves', ['#60794f', '#7a8e60', '#536e4c'][index % 3]), [0, 0, 0], 'leaf');
      const vein = midrib.map(point => point.applyQuaternion(orientation).add(base).toArray() as Vector);
      tube(vein, 0.0045, tint('leaves', '#91a174'), 'leaf');
    }
    for (let index = 0; index < 10; index++) {
      const angle = index * 2.4;
      const node = stem.getPoint(0.20 + index * 0.077);
      const outward = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
      const base = node.clone().addScaledVector(outward, 0.11 + index % 3 * 0.015).add(new THREE.Vector3(0, 0.08, 0));
      const bend = node.clone().lerp(base, 0.5).add(new THREE.Vector3(0, 0.018, 0));
      // The petiole starts on the sampled trunk centre and ends at the blade's
      // pointed base. Overlapping tube radii keep both joints visibly continuous.
      tube([node.toArray() as Vector, bend.toArray() as Vector, base.toArray() as Vector], 0.009, tint('leaves', '#6f7956'), 'leaf');
      blade(base, outward.clone().multiplyScalar(0.48).add(new THREE.Vector3(0, 0.88, 0)),
        0.52 - index * 0.012, 0.125 - index * 0.002, index);
    }
    blade(stem.getPoint(1), new THREE.Vector3(0.15, 0.96, -0.2), 0.32, 0.083, 10);
  } else if (corner === 'guitar') {
    addGuitar(add, tint);
  } else if (corner === 'sofa') {
    // A three-seat sofa on tapered legs, with loose seat and back cushions and a scatter cushion.
    const F = FLOOR_Y;
    for (const x of [-2.05, 2.05]) for (const z of [0.25, 1.8]) cylinder(0.06, 0.04, 0.3, tint('legs', '#72573f'), [x, F + 0.15, z], 'wood');
    box([4.5, 0.4, 2.0], tint('upholstery', '#5a6c7f'), [0, F + 0.5, 1.02], 'fabric', 0.12);
    box([4.2, 1.3, 0.4], tint('upholstery', '#5f7285'), [0, F + 1.3, 0.26], 'fabric', 0.15, [-0.08, 0, 0]);
    for (const x of [-2.07, 2.07]) box([0.36, 0.62, 2.02], tint('upholstery', '#5c6f82'), [x, F + 0.95, 1.02], 'fabric', 0.15);
    for (const x of [-1.25, 0, 1.25]) {
      box([1.23, 0.24, 1.55], tint('upholstery', '#687b8e'), [x, F + 0.82, 1.2], 'fabric', 0.09);
      box([1.21, 0.85, 0.3], tint('upholstery', '#64778a'), [x, F + 1.36, 0.6], 'fabric', 0.12, [-0.18, 0, 0]);
    }
    box([0.52, 0.47, 0.17], tint('cushion', '#c39a3e'), [-1.45, F + 1.2, 0.88], 'fabric', 0.095, [0.22, 0.12, 0.2]);
  } else if (corner === 'coffee-table') {
    // A low rectangular coffee table (42 cm) with a slatted lower shelf, two books and a fruit bowl.
    const F = FLOOR_Y, legs = tint('legs', '#3b3a37');
    for (const x of [-1.12, 1.12]) for (const z of [-0.55, 0.55]) box([0.08, 0.96, 0.08], legs, [x, F + 0.48, z], 'metal', 0.01);
    box([2.5, 0.09, 1.35], tint('wood', '#9c7652'), [0, F + 1.0, 0], 'wood', 0.03);
    for (let slat = 0; slat < 7; slat++) box([2.26, 0.04, 0.13], tint('wood', '#8f6c4b'), [0, F + 0.3, -0.5 + slat * 0.167], 'wood', 0.01);
    for (const [index, tone] of ['#5f7285', '#a76f57'].entries()) {
      box([0.62, 0.07, 0.46], tint('books', tone), [-0.55, F + 1.08 + index * 0.07, 0.05], 'wood', 0.006, [0, index ? 0.2 : -0.05, 0]);
      box([0.58, 0.05, 0.43], '#ded2b5', [-0.545, F + 1.08 + index * 0.07, 0.055], 'fabric', 0.004, [0, index ? 0.2 : -0.05, 0]);
    }
    cylinder(0.28, 0.17, 0.14, tint('bowl', '#c6b995'), [0.6, F + 1.115, -0.1], 'ceramic');
    for (const [x, z] of [[0.52, -0.16], [0.7, -0.05], [0.58, 0.02]]) add(new THREE.SphereGeometry(0.09, 14, 10), '#d88a3a', [x, F + 1.2, z], 'ceramic');
  } else if (corner === 'bookcase') {
    // A tall open bookcase (1.8 m) against the wall, its shelves filled with books.
    const F = FLOOR_Y, wood = tint('wood', '#8a6a4a'), height = 4.5, depth = 0.72;
    for (const x of [-0.96, 0.96]) box([0.08, height, depth], wood, [x, F + height / 2, depth / 2], 'wood', 0.015);
    box([2.0, 0.08, depth], wood, [0, F + height - 0.04, depth / 2], 'wood', 0.015);
    box([1.86, height - 0.1, 0.04], tint('wood', '#6f5439'), [0, F + height / 2, 0.03], 'wood', 0.005);
    box([1.84, 0.16, 0.05], wood, [0, F + 0.08, depth - 0.04], 'wood', 0.01);
    const shelves = [0.16, 1.2, 2.24, 3.28];
    for (const y of shelves) box([1.84, 0.06, depth - 0.06], wood, [0, F + y, depth / 2 + 0.01], 'wood', 0.01);
    const tones = ['#a76f57', '#5f7285', '#c6b58b', '#65765d', '#7b6a86', '#c39a3e', '#3b3a37', '#b18765'];
    // A fixed sequence, so every bookcase is filled the same way.
    let seed = 7;
    const random = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    for (const [shelf, y] of shelves.entries()) {
      // The second shelf keeps room for a stack of books lying flat.
      const end = shelf === 1 ? 0.28 : 0.86;
      for (let x = -0.86; ;) {
        const width = 0.06 + random() * 0.07, tall = 0.58 + random() * 0.3, deep = 0.5 + random() * 0.08;
        if (x + width > end) break;
        box([width, tall, deep], tint('books', tones[Math.floor(random() * tones.length)]), [x + width / 2, F + y + 0.03 + tall / 2, 0.36], 'fabric', 0.008);
        x += width + 0.006 + (random() < 0.08 ? 0.14 : 0);
      }
    }
    for (let index = 0; index < 3; index++) box([0.5 - index * 0.04, 0.07, 0.4], tint('books', tones[index + 3]), [0.58, F + 1.265 + index * 0.07, 0.38], 'fabric', 0.006, [0, index * 0.15 - 0.1, 0]);
  } else if (corner === 'desk') {
    // A writing desk with a drawer pedestal, a laptop and a task lamp, and a chair tucked in.
    const F = FLOOR_Y, frame = tint('frame', '#3b3a37'), chair = tint('chair', '#4c7c78'), lamp = tint('lamp', '#c39a3e');
    box([3.0, 0.08, 1.45], tint('wood', '#b08a62'), [0, F + 1.81, 0.75], 'wood', 0.02);
    for (const z of [0.1, 1.4]) box([0.07, 1.77, 0.07], frame, [-1.42, F + 0.885, z], 'metal', 0.01);
    box([2.3, 0.45, 0.03], frame, [-0.25, F + 1.5, 0.08], 'wood', 0.01);
    box([0.85, 1.77, 1.3], frame, [1.0, F + 0.885, 0.75], 'wood', 0.02);
    for (const y of [1.48, 0.98, 0.45]) {
      box([0.78, 0.44, 0.03], tint('frame', '#47453f'), [1.0, F + y, 1.4], 'wood', 0.01);
      box([0.26, 0.035, 0.04], '#c9c1ad', [1.0, F + y + 0.13, 1.43], 'metal', 0.01);
    }
    box([0.85, 0.03, 0.6], '#8a8d91', [-0.35, F + 1.865, 0.75], 'metal', 0.01);
    box([0.85, 0.56, 0.02], '#2b2d30', [-0.35, F + 2.15, 0.38], 'metal', 0.01, [-0.25, 0, 0]);
    box([0.4, 0.03, 0.55], '#e8e0d0', [-1.1, F + 1.865, 0.85], 'fabric', 0.005, [0, 0.2, 0]);
    cylinder(0.14, 0.16, 0.04, lamp, [1.15, F + 1.87, 0.3], 'metal');
    tube([[1.15, F + 1.88, 0.3], [1.12, F + 2.55, 0.2], [0.95, F + 2.85, 0.4], [0.82, F + 2.8, 0.55]], 0.018, lamp, 'metal');
    cylinder(0.06, 0.2, 0.24, lamp, [0.8, F + 2.68, 0.6], 'metal', [0.45, 0, 0.25]);
    add(new THREE.SphereGeometry(0.05, 10, 8), '#ffedc2', [0.78, F + 2.6, 0.62], 'shade');
    box([0.9, 0.09, 0.85], chair, [-0.2, F + 1.1, 1.75], 'fabric', 0.04);
    for (const x of [-0.58, 0.18]) for (const z of [1.4, 2.1]) cylinder(0.03, 0.024, 1.06, frame, [x, F + 0.53, z], 'metal');
    for (const x of [-0.58, 0.18]) cylinder(0.025, 0.025, 0.5, frame, [x, F + 1.38, 2.14], 'metal', [0.12, 0, 0]);
    box([0.88, 0.5, 0.07], chair, [-0.2, F + 1.66, 2.17], 'fabric', 0.03, [0.12, 0, 0]);
  } else if (corner === 'pouffe') {
    // A round, plump pouffe (50 cm across) with piped edges and stitched panels.
    const F = FLOOR_Y, fabric = tint('fabric', '#c48e88'), piping = tint('piping', '#e9d9b7');
    const profile: [number, number][] = [[0.0001, 0], [0.5, 0], [0.6, 0.15], [0.625, 0.5], [0.6, 0.85], [0.5, 0.98], [0.0001, 1.0]];
    add(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, F + y)), 36), fabric, [0, 0, 0], 'fabric');
    for (const y of [0.15, 0.85]) add(new THREE.TorusGeometry(0.6, 0.022, 6, 40), piping, [0, F + y, 0], 'fabric', [Math.PI / 2, 0, 0]);
    for (let seam = 0; seam < 8; seam++) {
      const angle = seam * Math.PI / 4;
      tube(profile.slice(2, 5).map(([r, y]) => [Math.cos(angle) * (r + 0.006), F + y, Math.sin(angle) * (r + 0.006)] as Vector), 0.008, tint('fabric', '#ad7973'), 'fabric');
    }
    cylinder(0.06, 0.06, 0.03, piping, [0, F + 1.0, 0], 'fabric');
  } else if (corner === 'bed') {
    // A double bed (1.4 × 2 m) with an upholstered headboard against the wall, a turned-down duvet,
    // two pillows and a throw across the foot.
    const F = FLOOR_Y, frame = tint('frame', '#5f7285'), bedding = tint('bedding', '#d9cdb6'), pillows = tint('pillows', '#efe8da'), throwColour = tint('throw', '#a76f57');
    box([4.0, 2.25, 0.18], frame, [0, F + 1.6, 0.09], 'fabric', 0.08);
    for (const x of [-1.0, 0, 1.0]) box([0.04, 1.5, 0.02], tint('frame', '#52647a'), [x * 1.3, F + 1.75, 0.185], 'fabric', 0.01);
    for (const x of [-1.85, 1.85]) for (const z of [0.4, 5.55]) cylinder(0.07, 0.05, 0.22, tint('frame', '#3b3a37'), [x, F + 0.11, z], 'wood');
    box([3.9, 0.48, 5.6], frame, [0, F + 0.46, 2.96], 'fabric', 0.06);
    box([3.72, 0.5, 5.42], '#ece4d4', [0, F + 0.94, 2.98], 'fabric', 0.1);
    // The duvet covers the lower part of the mattress and hangs a little over its sides.
    box([3.92, 0.16, 3.95], bedding, [0, F + 1.24, 3.78], 'fabric', 0.07);
    for (const side of [-1, 1]) box([0.07, 0.5, 3.95], tint('bedding', '#cfc2aa'), [side * 1.93, F + 1.0, 3.78], 'fabric', 0.03);
    box([3.94, 0.2, 0.42], tint('bedding', '#e6dcc7'), [0, F + 1.29, 1.92], 'fabric', 0.09);
    for (const x of [-0.9, 0.9]) box([1.55, 0.32, 0.9], pillows, [x, F + 1.36, 0.82], 'fabric', 0.15, [-0.32, 0, 0]);
    box([3.96, 0.08, 1.2], throwColour, [0, F + 1.35, 4.95], 'fabric', 0.035);
    box([3.96, 0.55, 0.06], tint('throw', '#94614c'), [0, F + 1.06, 5.57], 'fabric', 0.025);
    for (const side of [-1, 1]) box([0.06, 0.55, 1.2], tint('throw', '#94614c'), [side * 1.99, F + 1.06, 4.95], 'fabric', 0.025);
  } else if (corner === 'fireplace') {
    // A painted chimney-piece with a slate hearth, a wooden mantel, logs in the grate and candles on top.
    // The flames are drawn separately (FireplaceFlames), so they can flicker and be put out.
    const F = FLOOR_Y, surround = tint('surround', '#e3d9c6'), mantel = tint('mantel', '#7d5d45'), soot = '#1f1b18';
    box([4.2, 0.15, 1.6], tint('hearth', '#5b5b58'), [0, F + 0.075, 0.8], 'ceramic', 0.02);
    for (const side of [-1, 1]) {
      box([0.85, 2.0, 0.8], surround, [side * 1.375, F + 1.15, 0.4], 'ceramic', 0.02);
      box([0.6, 1.9, 0.06], tint('surround', '#d8ccb5'), [side * 1.375, F + 1.15, 0.82], 'ceramic', 0.015);
    }
    box([3.6, 0.95, 0.8], surround, [0, F + 2.625, 0.4], 'ceramic', 0.02);
    box([3.3, 0.6, 0.06], tint('surround', '#d8ccb5'), [0, F + 2.6, 0.82], 'ceramic', 0.015);
    box([4.0, 0.14, 1.0], mantel, [0, F + 3.17, 0.5], 'wood', 0.03);
    // The firebox: a sooty back, cheeks and roof.
    box([1.9, 2.0, 0.1], soot, [0, F + 1.15, 0.05], 'ceramic', 0.005);
    for (const side of [-1, 1]) box([0.05, 2.0, 0.72], '#2a2420', [side * 0.93, F + 1.15, 0.42], 'ceramic', 0.005, [0, side * -0.18, 0]);
    box([1.9, 0.05, 0.75], soot, [0, F + 2.13, 0.42], 'ceramic', 0.005);
    box([1.75, 0.04, 0.7], '#141210', [0, F + 0.17, 0.45], 'ceramic', 0.005);
    // A cast-iron basket grate holding the logs.
    for (const x of [-0.6, 0.6]) box([0.06, 0.22, 0.6], '#2d2f2e', [x, F + 0.28, 0.45], 'metal', 0.01);
    for (const z of [0.2, 0.45, 0.7]) box([1.3, 0.04, 0.04], '#2d2f2e', [0, F + 0.3, z], 'metal', 0.01);
    box([1.3, 0.25, 0.04], '#2d2f2e', [0, F + 0.4, 0.74], 'metal', 0.01);
    for (const [x, y, z, yaw, length] of [[-0.12, 0.42, 0.5, 0.25, 1.15], [0.18, 0.42, 0.38, -0.2, 1.05], [0.02, 0.56, 0.44, 0.05, 1.0]] as [number, number, number, number, number][]) {
      cylinder(0.1, 0.11, length, '#5a3c26', [x, F + y, z], 'wood', [0, yaw, Math.PI / 2]);
      for (const end of [-1, 1]) add(new THREE.CircleGeometry(0.1, 14), '#b08860', [x + end * Math.cos(yaw) * length / 2, F + y, z - end * Math.sin(yaw) * length / 2], 'wood', [0, yaw + end * Math.PI / 2, 0]);
    }
    // On the mantel: a pair of candlesticks and a small vase.
    for (const x of [-1.55, -1.3]) {
      cylinder(0.07, 0.09, 0.05, '#c9b27a', [x, F + 3.265, 0.55], 'metal');
      cylinder(0.035, 0.035, 0.26, '#c9b27a', [x, F + 3.4, 0.55], 'metal');
      cylinder(0.045, 0.045, x < -1.4 ? 0.55 : 0.4, tint('candles', '#efe3c4'), [x, F + 3.53 + (x < -1.4 ? 0.275 : 0.2), 0.55], 'ceramic');
    }
    add(new THREE.LatheGeometry([[0.0001, 0], [0.12, 0], [0.17, 0.12], [0.12, 0.32], [0.07, 0.42], [0.09, 0.48]].map(([r, y]) => new THREE.Vector2(r, y)), 20), '#4c7c78', [1.35, F + 3.24, 0.5], 'ceramic');
    for (const [dx, dz, lean] of [[0, 0, 0], [0.04, 0.03, 0.25], [-0.04, -0.02, -0.3]]) cylinder(0.008, 0.008, 0.55, '#6f7956', [1.35 + dx + lean * 0.25, F + 3.95, 0.5 + dz], 'leaf', [0, 0, lean]);
  } else if (corner === 'tv-stand') {
    // A low media unit with a flat-screen television, a games console in the open middle and a controller.
    const F = FLOOR_Y, wood = tint('wood', '#9c7652'), face = tint('wood', '#a8825d'), tv = tint('tv', '#2b2d30'), console = tint('console', '#e8e4dc');
    for (const x of [-1.85, 1.85]) for (const z of [0.15, 0.85]) cylinder(0.04, 0.03, 0.25, '#3b3a37', [x, F + 0.125, z], 'metal');
    for (const y of [0.29, 1.31]) box([4.0, 0.08, 1.0], wood, [0, F + y, 0.5], 'wood', 0.02);
    for (const x of [-1.96, 1.96]) box([0.08, 1.0, 1.0], wood, [x, F + 0.8, 0.5], 'wood', 0.015);
    box([3.9, 1.0, 0.04], tint('wood', '#7f5f42'), [0, F + 0.8, 0.03], 'wood', 0.005);
    for (const x of [-0.65, 0.65]) box([0.06, 1.0, 0.96], wood, [x, F + 0.8, 0.5], 'wood', 0.01);
    for (const side of [-1, 1]) {
      // Slatted doors either side.
      box([1.24, 0.96, 0.03], face, [side * 1.3, F + 0.8, 0.985], 'wood', 0.01);
      for (let slat = 0; slat < 9; slat++) box([0.025, 0.9, 0.02], tint('wood', '#8b6a4b'), [side * 1.3 - 0.52 + slat * 0.13, F + 0.8, 1.005], 'wood', 0.005);
    }
    box([0.9, 0.17, 0.62], console, [0, F + 0.415, 0.52], 'ceramic', 0.04);
    box([0.5, 0.012, 0.012], '#5ab0d8', [0, F + 0.44, 0.835], 'shade', 0.004);
    for (let index = 0; index < 4; index++) box([0.04, 0.55, 0.4], ['#a76f57', '#5f7285', '#c39a3e', '#65765d'][index], [-0.55 + 0.03 + index * 0.05, F + 0.61, 0.5], 'fabric', 0.006);
    box([0.42, 0.06, 0.24], console, [1.15, F + 1.38, 0.72], 'ceramic', 0.03, [0, 0.3, 0]);
    // The television on its foot.
    box([0.95, 0.04, 0.36], tv, [0, F + 1.37, 0.45], 'metal', 0.015);
    box([0.14, 0.32, 0.06], tv, [0, F + 1.53, 0.4], 'metal', 0.01);
    box([3.0, 1.72, 0.08], tv, [0, F + 2.5, 0.42], 'metal', 0.02);
    box([2.9, 1.62, 0.01], '#141922', [0, F + 2.5, 0.466], 'ceramic', 0.003);
  } else if (corner === 'beanbag') {
    // A slouched beanbag (90 cm across) with a dent where someone has been sitting.
    const F = FLOOR_Y, fabric = tint('fabric', '#c39a3e');
    const profile: [number, number][] = [[0.0001, 0], [0.95, 0], [1.1, 0.12], [1.17, 0.42], [1.08, 0.78], [0.82, 1.02], [0.45, 1.06], [0.15, 0.92], [0.0001, 0.9]];
    const lathe = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 40, 0, Math.PI * 2);
    // The back rises, the front slumps and the seat is pressed in, so it reads as a seat.
    const slouch = (x: number, y: number, z: number): Vector => {
      const back = THREE.MathUtils.clamp(-z / 1.1, -1, 1);
      const dent = Math.exp(-(x * x + (z - 0.25) ** 2) / 0.3) * THREE.MathUtils.smoothstep(y, 0.45, 1.0) * 0.42;
      return [x * 1.04, Math.max(0, y * (1 + back * 0.5) - dent), z * (1 + Math.max(0, -back) * 0.08)];
    };
    const position = lathe.getAttribute('position');
    for (let index = 0; index < position.count; index++) position.setXYZ(index, ...slouch(position.getX(index), position.getY(index), position.getZ(index)));
    lathe.computeVertexNormals();
    add(lathe, fabric, [0, F, 0], 'fabric');
    for (let seam = 0; seam < 6; seam++) {
      const angle = seam * Math.PI / 3;
      const points = profile.slice(1, 7).map(([r, y]) => {
        const [x, height, z] = slouch(Math.sin(angle) * (r + 0.008), y, Math.cos(angle) * (r + 0.008));
        return [x, F + height, z] as Vector;
      });
      tube(points, 0.012, tint('seam', '#a5802f'), 'fabric');
    }
  } else {
    // A mid-century sideboard with a record player, a pair of speakers and records leaning on the wall.
    const F = FLOOR_Y, wood = tint('wood', '#8a5f3f'), face = tint('wood', '#93684a'), speakers = tint('speakers', '#3b3a37');
    for (const x of [-1.55, 1.55]) for (const z of [0.15, 0.95]) cylinder(0.05, 0.035, 0.3, tint('wood', '#6f4b31'), [x, F + 0.15, z], 'wood', [z > 0.5 ? 0.1 : -0.1, 0, x > 0 ? -0.1 : 0.1]);
    box([3.4, 1.45, 1.1], wood, [0, F + 1.025, 0.55], 'wood', 0.03);
    for (const side of [-1, 1]) {
      box([1.08, 1.33, 0.025], face, [side * 1.07, F + 1.025, 1.105], 'wood', 0.01);
      box([0.03, 0.25, 0.03], '#c9b27a', [side * 0.6, F + 1.2, 1.13], 'metal', 0.01);
    }
    for (const y of [0.565, 1.005, 1.445]) {
      box([1.0, 0.41, 0.025], face, [0, F + y, 1.105], 'wood', 0.01);
      box([0.25, 0.03, 0.03], '#c9b27a', [0, F + y + 0.12, 1.13], 'metal', 0.01);
    }
    const top = F + 1.75;
    box([1.15, 0.16, 0.9], tint('turntable', '#d8c9ad'), [-0.35, top + 0.08, 0.55], 'wood', 0.03);
    cylinder(0.38, 0.38, 0.035, '#2a2a2a', [-0.45, top + 0.178, 0.55], 'metal');
    cylinder(0.36, 0.36, 0.012, '#141414', [-0.45, top + 0.2, 0.55], 'ceramic');
    cylinder(0.12, 0.12, 0.014, tint('records', '#b27a6a'), [-0.45, top + 0.202, 0.55], 'ceramic');
    cylinder(0.05, 0.05, 0.08, '#9a9a9a', [0.08, top + 0.2, 0.25], 'metal');
    tube([[0.08, top + 0.25, 0.25], [0.0, top + 0.25, 0.6], [-0.22, top + 0.23, 0.76]], 0.012, '#c9c1ad', 'metal');
    for (const x of [-1.4, 1.4]) {
      box([0.5, 0.75, 0.48], speakers, [x, top + 0.375, 0.5], 'wood', 0.02);
      cylinder(0.15, 0.15, 0.02, '#1d1d1d', [x, top + 0.28, 0.745], 'metal', [Math.PI / 2, 0, 0]);
      cylinder(0.055, 0.055, 0.02, '#1d1d1d', [x, top + 0.58, 0.745], 'metal', [Math.PI / 2, 0, 0]);
    }
    for (const [index, tone] of ['#65765d', '#c39a3e', '#5f7285', '#b27a6a'].entries()) {
      box([0.74, 0.74, 0.02], tint('records', tone), [0.72, top + 0.37, 0.12 + index * 0.035], 'fabric', 0.005, [-0.12, 0, 0]);
    }
  }

  return [...batches.entries()].map(([finish, geometries]) => {
    const geometry = mergeGeometries(geometries)!;
    geometries.forEach(part => part.dispose());
    return { finish, geometry };
  });
}

/** Where a media cabinet stands, relative to its unit's x, so furniture in front of it can step aside. */
const CABINET_BOX = { halfWidth: 3.34, bottom: 0.1, top: 3.8, back: -0.44, front: 0.8 } as const;
/** How see-through a piece gets while it stands between the camera and the shelf being viewed. */
const FADED_OPACITY = 0.16;
const FADE_RATE = 10;

const boxCorners = (box: THREE.Box3) => [0, 1, 2, 3, 4, 5, 6, 7].map(index => new THREE.Vector3(
  index & 1 ? box.max.x : box.min.x, index & 2 ? box.max.y : box.min.y, index & 4 ? box.max.z : box.min.z));

/** The box's outline on screen, in normalised device coordinates. */
function screenRect(corners: THREE.Vector3[], camera: THREE.Camera, scratch: THREE.Vector3) {
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const corner of corners) {
    scratch.copy(corner).project(camera);
    left = Math.min(left, scratch.x); right = Math.max(right, scratch.x);
    bottom = Math.min(bottom, scratch.y); top = Math.max(top, scratch.y);
  }
  return { left, right, bottom, top };
}

/** How far along the view a point lies; smaller is nearer the camera. */
function viewDepth(point: THREE.Vector3, camera: THREE.Camera, scratch: THREE.Vector3) {
  return -scratch.copy(point).applyMatrix4(camera.matrixWorldInverse).z;
}

/**
 * Fades the meshes of `group` while the piece hides part of the cabinet at `focus` (its unit's x),
 * so a member can put furniture anywhere in front of a shelf and still see the shelf.
 */
function useStepAside(group: RefObject<THREE.Group | null>, focus: number | null | undefined, rebuild: unknown) {
  const { camera, invalidate } = useThree();
  const opacity = useRef(1);
  const bounds = useRef<{ key: unknown; corners: THREE.Vector3[]; centre: THREE.Vector3 } | null>(null);
  const scratch = useMemo(() => new THREE.Vector3(), []);
  const intro = useRoomIntro();
  useEffect(() => { invalidate(); }, [focus, invalidate]);
  useFrame((_, delta) => {
    const root = group.current;
    // Measured only once the piece has landed: its bounds are cached, and mid-fall they'd be wrong.
    if (!root || !introSettled(intro)) return;
    let hiding = false;
    if (focus !== null && focus !== undefined) {
      let measured = bounds.current;
      if (!measured || measured.key !== rebuild) {
        root.updateWorldMatrix(true, true);
        const box = new THREE.Box3().setFromObject(root);
        measured = bounds.current = { key: rebuild, corners: boxCorners(box), centre: box.getCenter(new THREE.Vector3()) };
      }
      const { corners, centre } = measured;
      const cabinet = new THREE.Box3(new THREE.Vector3(focus - CABINET_BOX.halfWidth, CABINET_BOX.bottom, CABINET_BOX.back),
        new THREE.Vector3(focus + CABINET_BOX.halfWidth, CABINET_BOX.top, CABINET_BOX.front));
      const piece = screenRect(corners, camera, scratch);
      const shelf = screenRect(boxCorners(cabinet), camera, scratch);
      const overlaps = piece.left < shelf.right && piece.right > shelf.left && piece.bottom < shelf.top && piece.top > shelf.bottom;
      const front = new THREE.Vector3(focus, (CABINET_BOX.bottom + CABINET_BOX.top) / 2, CABINET_BOX.front);
      hiding = overlaps && viewDepth(centre, camera, scratch) < viewDepth(front, camera, scratch);
    }
    const goal = hiding ? FADED_OPACITY : 1;
    if (opacity.current === goal) return;
    opacity.current = THREE.MathUtils.lerp(opacity.current, goal, 1 - Math.exp(-Math.min(delta, 0.05) * FADE_RATE));
    if (Math.abs(opacity.current - goal) < 0.01) opacity.current = goal;
    const seeThrough = opacity.current < 1;
    root.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      const material = object.material as THREE.Material;
      // Scaled from each material's own opacity, so the fire's see-through flames keep theirs.
      const base = (material.userData.stepAside ??= { opacity: material.opacity, transparent: material.transparent }) as { opacity: number; transparent: boolean };
      const transparent = base.transparent || seeThrough;
      if (material.transparent !== transparent) { material.transparent = transparent; material.needsUpdate = true; }
      material.opacity = base.opacity * opacity.current;
    });
    // Keep drawing until the fade settles; this frame's change also needs drawing once it has.
    invalidate();
  });
}

function Corner({ kind, x, z = 0, turn = 0, scale = FURNITURE_SCALE, glow = 0.42, colours, focus, lit, onToggle }: { kind: Kind; x: number; z?: number; turn?: number; scale?: number; glow?: number; colours?: Partial<Record<string, string>>; focus?: number | null; lit?: boolean; onToggle?: () => void }) {
  const colourKey = JSON.stringify(colours ?? {});
  // colourKey stands for `colours`, so a new object with the same colours doesn't rebuild the model.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const parts = useMemo(() => furnitureModel(kind, colours), [kind, colourKey]);
  useEffect(() => () => parts.forEach(part => part.geometry.dispose()), [parts]);
  const group = useRef<THREE.Group>(null);
  const placement = useMemo(() => ({ parts, x, z, turn, scale }), [parts, x, z, turn, scale]);
  useStepAside(group, focus, placement);
  return <group ref={group} position={[x, FLOOR_Y * (1 - scale), z]} rotation={[0, turn, 0]} scale={scale} name={`${kind}-corner`}>{parts.map(({ finish, geometry }) => <mesh key={finish} geometry={geometry} castShadow receiveShadow raycast={() => {}}>
    <meshStandardMaterial vertexColors roughness={finish === 'metal' ? 0.48 : finish === 'ceramic' ? 0.38 : 0.93} metalness={finish === 'metal' ? 0.48 : 0}
      side={finish === 'shade' || finish === 'leaf' ? THREE.DoubleSide : THREE.FrontSide} emissive={finish === 'shade' ? '#e0a052' : '#000000'} emissiveIntensity={finish === 'shade' ? glow : 0} />
  </mesh>)}
    {lit && <FireplaceFlames />}
    {onToggle && <FireSwitch lit={!!lit} onToggle={onToggle} />}
  </group>;
}

/** Clicking the firebox lights the fire or puts it out, for whoever is looking at the room. */
function FireSwitch({ lit, onToggle }: { lit: boolean; onToggle: () => void }) {
  const [hovered, setHovered] = useState(false);
  useEffect(() => () => { if (hovered) document.body.style.cursor = ''; }, [hovered]);
  return <mesh position={[0, FLOOR_Y + 1.15, 0.6]} name={lit ? 'put out the fire' : 'light the fire'}
    onClick={(event: ThreeEvent<MouseEvent>) => { event.stopPropagation(); if (event.delta < 10) onToggle(); }}
    onPointerOver={event => { event.stopPropagation(); setHovered(true); document.body.style.cursor = 'pointer'; }}
    onPointerOut={() => { setHovered(false); document.body.style.cursor = ''; }}>
    <boxGeometry args={[1.9, 2.0, 0.8]} /><meshBasicMaterial visible={false} />
  </mesh>;
}

/** The fire's tongues, in the fireplace's own (corner) units: x, height, z, radius, and a phase so they don't move together. */
const FLAMES: [number, number, number, number, number][] = [
  [-0.32, 0.62, 0.48, 0.17, 0], [0.02, 0.9, 0.42, 0.22, 1.7], [0.3, 0.7, 0.5, 0.17, 3.1], [-0.12, 0.5, 0.58, 0.14, 4.4], [0.18, 0.45, 0.6, 0.13, 5.6],
];
const FLAME_BASE = FLOOR_Y + 0.5;
/** A soft-tipped flame: a cone narrowed towards its top and rounded at the base. */
export function flameGeometry() {
  const profile = Array.from({ length: 9 }, (_, index) => {
    const t = index / 8;
    return new THREE.Vector2(Math.max(0.0001, Math.sin(Math.PI * Math.min(1, t * 1.6 + 0.08) ** 0.6) * (1 - t) ** 0.9), t);
  });
  return new THREE.LatheGeometry(profile, 14);
}
/** Flames for the thumbnail and the room: an outer orange and a brighter yellow core in each tongue. */
export function flameMeshes(geometry: THREE.BufferGeometry) {
  return FLAMES.flatMap(([x, height, z, radius], index) => [
    { key: `outer-${index}`, geometry, colour: '#ff7a1f', position: [x, FLAME_BASE, z] as Vector, scale: [radius, height, radius] as Vector, opacity: 0.85 },
    { key: `core-${index}`, geometry, colour: '#ffd36b', position: [x, FLAME_BASE, z + 0.03] as Vector, scale: [radius * 0.55, height * 0.6, radius * 0.55] as Vector, opacity: 0.95 },
  ]);
}

/** The flames and embers of a lit fire, flickering unless the viewer prefers less motion. */
function FireplaceFlames() {
  const geometry = useMemo(() => flameGeometry(), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const meshes = useMemo(() => flameMeshes(geometry), [geometry]);
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  const invalidate = useThree(state => state.invalidate);
  const still = useMemo(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, []);
  useEffect(() => { invalidate(); }, [invalidate]);
  useFrame(({ clock }) => {
    if (still) return;
    const time = clock.elapsedTime;
    meshes.forEach((mesh, index) => {
      const flame = refs.current[index];
      if (!flame) return;
      const phase = FLAMES[Math.floor(index / 2)][4];
      const flicker = 1 + Math.sin(time * 7.3 + phase) * 0.12 + Math.sin(time * 13.1 + phase * 2.3) * 0.07;
      flame.scale.set(mesh.scale[0] * (1 - (flicker - 1) * 0.5), mesh.scale[1] * flicker, mesh.scale[2]);
      flame.rotation.z = Math.sin(time * 3.1 + phase) * 0.08;
    });
    invalidate();
  });
  return <group name="fire">
    <mesh position={[0, FLOOR_Y + 0.2, 0.45]} raycast={() => {}}><boxGeometry args={[1.2, 0.05, 0.5]} /><meshBasicMaterial color="#ff5a1a" toneMapped={false} /></mesh>
    {meshes.map((mesh, index) => <mesh key={mesh.key} ref={flame => { refs.current[index] = flame; }} geometry={mesh.geometry} position={mesh.position} scale={mesh.scale} raycast={() => {}}>
      <meshBasicMaterial color={mesh.colour} transparent opacity={mesh.opacity} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </mesh>)}
  </group>;
}

/** The fire's warm light, flickering with the flames, in room coordinates. */
function Firelight({ position, lit }: { position: Vector; lit: boolean }) {
  const light = useRef<THREE.PointLight>(null);
  const still = useMemo(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, []);
  useFrame(({ clock }) => {
    if (!light.current) return;
    if (!lit || still) { light.current.intensity = lit ? FIRE_LIGHT : 0; return; }
    const time = clock.elapsedTime;
    light.current.intensity = FIRE_LIGHT * (1 + Math.sin(time * 9.7) * 0.08 + Math.sin(time * 15.3 + 1.1) * 0.06);
  });
  // Always mounted, so lighting or putting out the fire doesn't change the scene's light count (and recompile every material).
  return <pointLight ref={light} position={position} color="#ff9a4a" intensity={lit ? FIRE_LIGHT : 0} distance={16} decay={2} />;
}
const FIRE_LIGHT = 14;

export function rugTexture(colours: Record<'base' | 'pattern' | 'border', string>) {
  const tint = partTint('rug', colours);
  const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 384;
  const context = canvas.getContext('2d')!;
  context.fillStyle = colours.base; context.fillRect(0, 0, 512, 384);
  context.strokeStyle = colours.border; context.lineWidth = 13; context.strokeRect(25, 25, 462, 334);
  context.lineWidth = 3; context.strokeRect(43, 43, 426, 298);
  for (const x of [132, 256, 380]) {
    context.beginPath(); context.moveTo(x, 96); context.lineTo(x + 47, 192); context.lineTo(x, 288); context.lineTo(x - 47, 192); context.closePath();
    context.fillStyle = colours.pattern; context.fill(); context.strokeStyle = tint('border', '#ceb18a'); context.lineWidth = 6; context.stroke();
  }
  // Fine crossed yarns belong to the woven fabric, with quiet variation.
  context.lineWidth = 1;
  for (let y = 0; y < 384; y += 3) { context.strokeStyle = 'rgba(237,218,178,.08)'; context.beginPath(); context.moveTo(0, y); context.lineTo(512, y); context.stroke(); }
  for (let x = 0; x < 512; x += 3) { context.strokeStyle = 'rgba(46,41,28,.05)'; context.beginPath(); context.moveTo(x, 0); context.lineTo(x, 384); context.stroke(); }
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
  return texture;
}

/** A 120 × 95 cm woven rug; other furniture stands on it. */
function Rug({ piece }: { piece: FurniturePiece }) {
  const [base, pattern, border] = (['base', 'pattern', 'border'] as const).map(part => partColour(piece, part));
  const texture = useMemo(() => rugTexture({ base, pattern, border }), [base, pattern, border]);
  useEffect(() => () => texture.dispose(), [texture]);
  return <mesh position={[piece.x, FLOOR_Y + 0.018, piece.z]} rotation={[-Math.PI / 2, 0, piece.turn]} receiveShadow raycast={() => {}} name="rug">
    <planeGeometry args={[10.4, 8.2]} /><meshStandardMaterial map={texture} roughness={1} />
  </mesh>;
}

/** Where each piece shades the floor, in its own frame (corner units unless `scale` says otherwise). */
const CONTACTS: Partial<Record<Kind, { offset: [number, number]; scale?: number; size: [number, number]; opacity: number; lift?: number }>> = {
  // The armchair usually stands on the rug, so its shade sits just above it.
  armchair: { offset: [0, 0.8], size: [7.0, 5.8], opacity: 0.38, lift: 0.022 },
  lamp: { offset: [0, 0], size: [2.6, 2.6], opacity: 0.4 },
  table: { offset: [0, 0], size: [4.6, 4.4], opacity: 0.3 },
  plant: { offset: [0, 0], size: [2.8, 2.8], opacity: 0.5 },
  guitar: { offset: [0, -0.6], scale: 1, size: [3.4, 2.4], opacity: 0.35 },
  sofa: { offset: [0, 1.0], size: [16.6, 7.6], opacity: 0.36, lift: 0.022 },
  'coffee-table': { offset: [0, 0], size: [9.4, 5.4], opacity: 0.25, lift: 0.022 },
  bookcase: { offset: [0, 0.36], size: [7.4, 3.2], opacity: 0.4 },
  desk: { offset: [0, 1.0], size: [11.0, 8.2], opacity: 0.3, lift: 0.022 },
  pouffe: { offset: [0, 0], size: [5.0, 5.0], opacity: 0.45, lift: 0.022 },
  sideboard: { offset: [0, 0.55], size: [12.6, 4.6], opacity: 0.35 },
  bed: { offset: [0, 2.9], size: [15.2, 21.4], opacity: 0.32 },
  fireplace: { offset: [0, 0.5], size: [14.0, 4.2], opacity: 0.3 },
  'tv-stand': { offset: [0, 0.5], size: [14.6, 4.4], opacity: 0.3 },
  beanbag: { offset: [0, 0], size: [8.6, 8.6], opacity: 0.45, lift: 0.022 },
};
/** Each lit fire adds a real light too; past this, fires only glow. */
const FIRELIT = 2;
/** Each lamp adds a real light; more than two would cost every frame, so the rest only glow. */
const LIT_LAMPS = 2;

/**
 * `shelves` are the media shelves standing in the room; only they leave a shadow on the floor.
 * `focus` is the x of the cabinet being viewed, if any: furniture standing in front of it turns see-through.
 */
export default function RoomFurnishings({ design = DEFAULT_ROOM_DESIGN, shelves = MEDIA_TYPES, focus = null }: { design?: RoomDesign; shelves?: readonly MediaType[]; focus?: number | null }) {
  const daylight = useDaylight();
  const curtains = useCurtains();
  const drawn = useRef(curtains.closed ? 1 : 0);
  const door = openingsFor(design.openings).DOOR;
  const lampY = FLOOR_Y + (2.76 + LAMP_RISE) * FURNITURE_SCALE;
  const standing = design.furniture.filter(piece => piece.kind !== 'rug');
  const lamps = standing.filter(piece => piece.kind === 'lamp');
  // Anyone looking at the room can light a fire or put it out; that lasts until the owner changes the saved setting.
  const [fires, setFires] = useState<Record<string, boolean>>({});
  const fireKey = (piece: FurniturePiece) => `${piece.id}:${fireLit(piece)}`;
  const isLit = (piece: FurniturePiece) => fires[fireKey(piece)] ?? fireLit(piece);
  const fireplaces = standing.filter(piece => piece.kind === 'fireplace');
  const contacts = standing.flatMap(piece => {
    const contact = CONTACTS[piece.kind as Kind];
    return contact ? [{ position: roomPoint(piece, contact.offset[0], contact.offset[1], contact.scale ?? FURNITURE_SCALE), size: contact.size, opacity: contact.opacity, lift: contact.lift, turn: piece.turn }] : [];
  });
  return <group name="furnished-room">
    <RoomArchitecture daylight={daylight} design={design} />
    <Curtains colour={design.palette.curtain} windowAt={design.openings.window} closed={curtains.closed} onToggle={curtains.toggle} drawn={drawn} />
    {design.furniture.filter(piece => piece.kind === 'rug').map(piece => <DropIn key={piece.id} x={piece.x}><Rug piece={piece} /></DropIn>)}
    {standing.map(piece => <DropIn key={piece.id} x={piece.x}><Corner kind={piece.kind as Kind} x={piece.x} z={piece.z} turn={piece.turn} colours={piece.colours} focus={focus}
      scale={piece.kind === 'guitar' ? 1 : FURNITURE_SCALE} {...(piece.kind === 'lamp' ? { glow: daylight.lamp.emissive } : {})}
      {...(piece.kind === 'fireplace' ? { lit: isLit(piece), onToggle: () => setFires(current => ({ ...current, [fireKey(piece)]: !isLit(piece) })) } : {})} /></DropIn>)}
    {fireplaces.slice(0, FIRELIT).map(piece => {
      const [x, z] = roomPoint(piece, 0, 1.1);
      return <Firelight key={piece.id} position={[x, FLOOR_Y + 0.6 * FURNITURE_SCALE, z]} lit={isLit(piece)} />;
    })}
    <RoomAtmosphere floorY={FLOOR_Y} cabinets={shelves.flatMap(type => design.shelves[type] ?? [])} lamps={lamps.map(lamp => [lamp.x, lampY, lamp.z])} daylight={daylight}
      wallSpans={[[ROOM.left, door.left], [door.right, ROOM.right]]}
      sun={{ position: [ROOM.left + 4.2, design.openings.window + 1.5], size: [8.5, 10], shade: drawn }}
      contacts={contacts} />
    {lamps.slice(0, LIT_LAMPS).map(lamp => <pointLight key={lamp.id} position={[lamp.x, FLOOR_Y + (2.52 + LAMP_RISE) * FURNITURE_SCALE, lamp.z + 0.3]} color="#ffcf8d" intensity={daylight.lamp.light} distance={9} decay={2} />)}
  </group>;
}

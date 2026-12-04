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
  } else if (corner === 'rocking-chair') {
    // A spindle-back rocking chair on curved runners, with a seat cushion.
    const F = FLOOR_Y, wood = tint('wood', '#8a6a4a'), dark = tint('wood', '#7a5c3f');
    for (const x of [-0.66, 0.66]) {
      tube([[x, F + 0.3, 0.06], [x, F + 0.1, 0.5], [x, F + 0.05, 1.05], [x, F + 0.1, 1.6], [x, F + 0.3, 2.04]], 0.05, dark);
      for (const z of [0.55, 1.55]) cylinder(0.04, 0.045, 1.0, wood, [x, F + 0.6, z]);
      tube([[x, F + 1.05, 0.55], [x, F + 2.0, 0.38], [x, F + 2.95, 0.22]], 0.05, wood);
      tube([[x, F + 1.72, 0.45], [x * 1.04, F + 1.76, 1.0], [x * 1.06, F + 1.7, 1.62]], 0.045, wood);
      cylinder(0.035, 0.035, 0.62, wood, [x * 1.05, F + 1.4, 1.58]);
    }
    box([1.42, 0.08, 1.15], wood, [0, F + 1.1, 1.05], 'wood', 0.02);
    box([1.6, 0.16, 0.09], wood, [0, F + 2.92, 0.23], 'wood', 0.03, [-0.17, 0, 0]);
    for (let spindle = 0; spindle < 5; spindle++) {
      const x = -0.44 + spindle * 0.22;
      tube([[x, F + 1.12, 0.52], [x, F + 2.0, 0.37], [x, F + 2.86, 0.24]], 0.022, wood);
    }
    box([1.26, 0.13, 1.02], tint('cushion', '#a76f57'), [0, F + 1.21, 1.08], 'fabric', 0.05);
    box([0.5, 0.42, 0.14], tint('cushion', '#b47f61'), [0.22, F + 1.5, 0.62], 'fabric', 0.06, [-0.25, -0.1, 0.12]);
  } else if (corner === 'gaming-chair') {
    // A swivel gaming chair: a five-star base on castors, a bucket seat, a tall winged back and pillows.
    const F = FLOOR_Y, shell = tint('upholstery', '#2b2d30'), accent = tint('accent', '#c0533f'), base = tint('base', '#3b3a37');
    for (let leg = 0; leg < 5; leg++) {
      const angle = leg * Math.PI * 2 / 5 + Math.PI / 2, [c, s] = [Math.cos(angle), Math.sin(angle)];
      box([0.72, 0.08, 0.12], base, [c * 0.38, F + 0.2, s * 0.38], 'metal', 0.03, [0, -angle, 0]);
      add(new THREE.SphereGeometry(0.08, 10, 8), '#1d1d1d', [c * 0.74, F + 0.08, s * 0.74], 'metal');
    }
    cylinder(0.12, 0.12, 0.2, base, [0, F + 0.3, 0], 'metal');
    cylinder(0.07, 0.07, 0.6, '#8a8d91', [0, F + 0.6, 0], 'metal');
    box([1.25, 0.24, 1.2], shell, [0, F + 1.0, 0.1], 'fabric', 0.08);
    for (const x of [-0.56, 0.56]) box([0.18, 0.22, 1.12], accent, [x, F + 1.14, 0.12], 'fabric', 0.07);
    box([1.2, 2.2, 0.26], shell, [0, F + 2.1, -0.52], 'fabric', 0.1, [-0.12, 0, 0]);
    for (const x of [-0.56, 0.56]) box([0.2, 1.9, 0.36], accent, [x, F + 2.0, -0.46], 'fabric', 0.08, [-0.12, 0, 0]);
    box([0.62, 0.3, 0.16], accent, [0, F + 2.92, -0.48], 'fabric', 0.07, [-0.12, 0, 0]);
    box([0.68, 0.32, 0.18], shell, [0, F + 1.5, -0.3], 'fabric', 0.08);
    for (const x of [-0.76, 0.76]) {
      cylinder(0.04, 0.04, 0.5, base, [x, F + 1.3, 0.0], 'metal');
      box([0.17, 0.07, 0.62], shell, [x, F + 1.58, 0.06], 'fabric', 0.03);
    }
  } else if (corner === 'dining-table') {
    // A round pedestal dining table set for two, with a chair either side and a jug of flowers.
    const F = FLOOR_Y, wood = tint('wood', '#a88360'), stem = tint('wood', '#94704f'), chairs = tint('chairs', '#5f7285');
    cylinder(1.12, 1.12, 0.08, wood, [0, F + 1.83, 0]);
    cylinder(0.12, 0.16, 1.7, stem, [0, F + 0.95, 0]);
    for (let foot = 0; foot < 4; foot++) {
      const angle = foot * Math.PI / 2 + Math.PI / 4;
      box([0.9, 0.1, 0.12], stem, [Math.cos(angle) * 0.4, F + 0.06, Math.sin(angle) * 0.4], 'wood', 0.03, [0, -angle, 0]);
    }
    for (const x of [-0.68, 0.68]) cylinder(0.24, 0.2, 0.03, '#efe8da', [x, F + 1.885, 0], 'ceramic');
    const vase = tint('vase', '#e3d9c6');
    add(new THREE.LatheGeometry([[0.0001, 0], [0.11, 0], [0.15, 0.14], [0.1, 0.36], [0.08, 0.44], [0.1, 0.48]].map(([r, y]) => new THREE.Vector2(r, y)), 20), vase, [0, F + 1.87, -0.2], 'ceramic');
    for (const [dx, dz, colour] of [[0, 0, '#d88a3a'], [0.16, 0.05, '#c48e88'], [-0.14, -0.06, '#efe3c4'], [0.04, -0.15, '#c39a3e']] as [number, number, string][]) {
      tube([[0, F + 2.3, -0.2], [dx * 0.6, F + 2.5, -0.2 + dz * 0.6], [dx, F + 2.66 - Math.abs(dx) * 0.4, -0.2 + dz]], 0.008, '#6f7956', 'leaf');
      add(new THREE.SphereGeometry(0.065, 10, 8), colour, [dx, F + 2.68 - Math.abs(dx) * 0.4, -0.2 + dz], 'fabric');
    }
    for (const side of [-1, 1]) {
      const cx = side * 1.62;
      for (const dx of [-0.4, 0.4]) for (const dz of [-0.4, 0.4]) cylinder(0.035, 0.03, 1.06, chairs, [cx + dx, F + 0.53, dz]);
      box([0.98, 0.08, 0.98], chairs, [cx, F + 1.1, 0], 'wood', 0.03);
      for (const dz of [-0.4, 0.4]) cylinder(0.035, 0.035, 1.1, chairs, [cx + side * 0.42, F + 1.65, dz]);
      for (const y of [1.7, 2.12]) box([0.06, 0.16, 0.9], chairs, [cx + side * 0.42, F + y, 0], 'wood', 0.02);
      box([0.82, 0.08, 0.82], tint('chairs', '#e9d9b7'), [cx, F + 1.17, 0], 'fabric', 0.03);
    }
  } else if (corner === 'console-table') {
    // A slim hall table against the wall, with two drawers, a basket on the shelf below and a vase of branches.
    const F = FLOOR_Y, wood = tint('wood', '#9c7652'), face = tint('wood', '#a8825d'), legs = tint('legs', '#3b3a37'), vase = tint('vase', '#4c7c78');
    for (const x of [-1.34, 1.34]) for (const z of [0.1, 0.74]) box([0.06, 1.95, 0.06], legs, [x, F + 0.975, z], 'metal', 0.01);
    box([2.86, 0.08, 0.84], wood, [0, F + 1.98, 0.42], 'wood', 0.02);
    box([2.7, 0.3, 0.74], tint('wood', '#8f6c4b'), [0, F + 1.79, 0.42], 'wood', 0.02);
    for (const x of [-0.68, 0.68]) {
      box([1.25, 0.24, 0.02], face, [x, F + 1.79, 0.8], 'wood', 0.005);
      box([0.2, 0.03, 0.03], '#c9b27a', [x, F + 1.79, 0.82], 'metal', 0.01);
    }
    box([2.7, 0.05, 0.68], wood, [0, F + 0.4, 0.42], 'wood', 0.01);
    box([0.8, 0.42, 0.5], '#c6b58b', [-0.7, F + 0.64, 0.42], 'fabric', 0.06);
    for (const [index, tone] of ['#a76f57', '#5f7285', '#c39a3e'].entries()) box([0.56 - index * 0.04, 0.08, 0.4], tone, [0.65, F + 0.47 + index * 0.08, 0.42], 'fabric', 0.008, [0, index * 0.12 - 0.08, 0]);
    add(new THREE.LatheGeometry([[0.0001, 0], [0.12, 0], [0.17, 0.2], [0.14, 0.5], [0.07, 0.68], [0.09, 0.74]].map(([r, y]) => new THREE.Vector2(r, y)), 20), vase, [0.9, F + 2.02, 0.38], 'ceramic');
    for (const [dx, dz, lean] of [[0, 0, 0], [0.05, 0.03, 0.35], [-0.05, -0.02, -0.4], [0.02, -0.04, 0.15]]) {
      tube([[0.9 + dx, F + 2.7, 0.38 + dz], [0.9 + dx + lean * 0.3, F + 3.3, 0.38 + dz], [0.9 + dx + lean * 0.75, F + 3.75, 0.38 + dz * 2]], 0.012, '#5a3c26');
    }
    cylinder(0.24, 0.13, 0.1, '#c6b995', [-0.2, F + 2.07, 0.45], 'ceramic');
    for (const [index, tone] of ['#65765d', '#e8e0d0'].entries()) box([0.5, 0.07, 0.36], tone, [-0.95, F + 2.06 + index * 0.07, 0.42], 'fabric', 0.006, [0, index * 0.2, 0]);
  } else if (corner === 'pc-desk') {
    // A wide computer desk: a tower with lit glass, two monitors on an arm, a backlit keyboard and a mouse mat.
    const F = FLOOR_Y, top = tint('wood', '#3b3a37'), frame = tint('frame', '#2b2d30'), pc = tint('pc', '#e8e4dc'), glow = tint('glow', '#7fc4c0');
    box([3.4, 0.08, 1.55], top, [0, F + 1.84, 0.8], 'wood', 0.02);
    for (const x of [-1.55, 1.55]) {
      box([0.1, 1.76, 0.1], frame, [x, F + 0.88, 0.8], 'metal', 0.02);
      box([0.12, 0.06, 1.4], frame, [x, F + 0.03, 0.8], 'metal', 0.02);
    }
    box([3.0, 0.08, 0.06], frame, [0, F + 1.7, 0.15], 'metal', 0.01);
    box([1.7, 0.012, 0.62], '#1d1d1d', [-0.25, F + 1.886, 1.15], 'fabric', 0.004);
    box([0.95, 0.04, 0.32], '#2b2d30', [-0.45, F + 1.91, 1.15], 'metal', 0.01);
    box([0.9, 0.006, 0.28], glow, [-0.45, F + 1.932, 1.15], 'shade', 0.002);
    box([0.12, 0.045, 0.2], '#2b2d30', [0.3, F + 1.91, 1.18], 'metal', 0.02);
    // The monitor arm: a clamp, a post and a bar holding both screens.
    box([0.25, 0.08, 0.25], frame, [-0.35, F + 1.92, 0.18], 'metal', 0.02);
    cylinder(0.04, 0.04, 0.7, frame, [-0.35, F + 2.25, 0.18], 'metal');
    box([1.4, 0.06, 0.06], frame, [-0.35, F + 2.55, 0.24], 'metal', 0.02);
    for (const [x, yaw] of [[-0.95, 0.2], [0.25, -0.2]]) {
      box([1.2, 0.72, 0.05], '#1d1e20', [x, F + 2.6, 0.36], 'metal', 0.015, [0, yaw, 0]);
      box([1.12, 0.64, 0.01], '#18222e', [x + Math.sin(yaw) * 0.03, F + 2.6, 0.36 + Math.cos(yaw) * 0.03], 'ceramic', 0.002, [0, yaw, 0]);
    }
    // The tower, with a glass side and a lit strip down its front.
    box([0.46, 1.0, 0.95], pc, [1.25, F + 2.38, 0.62], 'metal', 0.03);
    box([0.01, 0.82, 0.78], glow, [1.015, F + 2.4, 0.62], 'shade', 0.002);
    box([0.02, 0.86, 0.01], glow, [1.25, F + 2.38, 1.1], 'shade', 0.002);
    for (const y of [2.15, 2.6]) add(new THREE.TorusGeometry(0.14, 0.02, 6, 20), '#1d1d1d', [1.01, F + y, 0.62], 'metal', [0, Math.PI / 2, 0]);
    // Headphones on a hook under the desktop.
    add(new THREE.TorusGeometry(0.2, 0.03, 6, 20, Math.PI), '#1d1d1d', [-1.48, F + 1.55, 1.2], 'metal', [0, Math.PI / 2, Math.PI]);
    for (const dz of [-0.2, 0.2]) box([0.12, 0.2, 0.08], '#2b2d30', [-1.48, F + 1.38, 1.2 + dz], 'fabric', 0.03);
  } else if (corner === 'arcade') {
    // An upright arcade cabinet: shaped side panels, a lit marquee, a sloping screen and a joystick panel.
    const F = FLOOR_Y, cabinet = tint('cabinet', '#5d4a7a'), trim = tint('trim', '#c39a3e'), buttons = tint('buttons', '#c0533f');
    const profile: [number, number][] = [[0, 0], [1.5, 0], [1.5, 1.95], [1.85, 1.95], [1.85, 2.3], [1.3, 2.5], [1.05, 3.75], [1.35, 3.85], [1.35, 4.45], [0, 4.45]];
    const side = new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(z, y)));
    for (const x of [-0.71, 0.79]) {
      const panel = new THREE.ExtrudeGeometry(side, { depth: 0.08, bevelEnabled: false }).rotateY(-Math.PI / 2);
      add(panel, cabinet, [x, F, 0], 'wood');
      box([0.01, 0.14, 1.3], trim, [x > 0 ? 0.795 : -0.795, F + 1.25, 0.8], 'wood', 0.004);
      box([0.01, 0.06, 1.3], trim, [x > 0 ? 0.795 : -0.795, F + 1.05, 0.8], 'wood', 0.002);
    }
    box([1.42, 4.4, 0.06], tint('cabinet', '#4f3f68'), [0, F + 2.2, 0.03], 'wood', 0.01);
    box([1.42, 1.95, 0.04], cabinet, [0, F + 0.975, 1.48], 'wood', 0.01);
    box([0.5, 0.6, 0.02], '#2b2d30', [0, F + 1.15, 1.505], 'metal', 0.01);
    for (const x of [-0.1, 0.1]) box([0.06, 0.1, 0.01], '#e8a040', [x, F + 1.25, 1.52], 'shade', 0.003);
    box([1.42, 0.04, 0.35], cabinet, [0, F + 1.95, 1.675], 'wood', 0.01);
    box([1.42, 0.35, 0.04], trim, [0, F + 2.125, 1.83], 'wood', 0.01);
    const tilt = 0.35, panelAt = (x: number, along: number, up: number): Vector => [x, F + 2.4 + up * Math.cos(tilt) - along * Math.sin(tilt), 1.575 + up * Math.sin(tilt) + along * Math.cos(tilt)];
    box([1.42, 0.06, 0.6], '#2b2d30', [0, F + 2.4, 1.575], 'wood', 0.01, [tilt, 0, 0]);
    cylinder(0.05, 0.05, 0.2, '#1d1d1d', panelAt(-0.35, 0, 0.12), 'metal', [tilt, 0, 0]);
    add(new THREE.SphereGeometry(0.075, 12, 8), buttons, panelAt(-0.35, 0, 0.25), 'ceramic');
    for (const [x, along] of [[0.05, -0.08], [0.22, -0.1], [0.39, -0.08], [0.05, 0.1], [0.22, 0.08], [0.39, 0.1]]) cylinder(0.055, 0.055, 0.05, buttons, panelAt(x, along, 0.04), 'ceramic', [tilt, 0, 0]);
    const lean = -0.197;
    box([1.42, 1.28, 0.04], '#1d1d1d', [0, F + 3.125, 1.175], 'metal', 0.01, [lean, 0, 0]);
    box([1.1, 0.9, 0.01], '#35607f', [0, F + 3.13 + Math.sin(-lean) * 0.025, 1.175 + Math.cos(lean) * 0.025], 'shade', 0.002, [lean, 0, 0]);
    for (const [x, y] of [[-0.3, 3.35], [0, 3.38], [0.3, 3.35], [-0.15, 3.18], [0.15, 3.18]]) box([0.1, 0.07, 0.01], '#d6e8b0', [x, F + y + Math.sin(-lean) * 0.03, 1.175 + (3.125 - y) * Math.sin(-lean) + 0.032], 'shade', 0.002, [lean, 0, 0]);
    box([1.42, 0.55, 0.04], '#f2d48a', [0, F + 4.12, 1.33], 'shade', 0.01);
    box([1.58, 0.06, 1.4], cabinet, [0, F + 4.48, 0.68], 'wood', 0.02);
  } else if (corner === 'drawers') {
    // A four-drawer chest on splayed legs, with a jug of tulips, a framed photo and two books on top.
    const F = FLOOR_Y, wood = tint('wood', '#b08a62'), face = tint('wood', '#bc9670'), handles = tint('handles', '#c9b27a');
    for (const x of [-0.98, 0.98]) for (const z of [0.12, 1.0]) cylinder(0.05, 0.035, 0.3, tint('wood', '#8f6c4b'), [x, F + 0.15, z], 'wood', [z > 0.5 ? 0.1 : -0.1, 0, x > 0 ? -0.1 : 0.1]);
    box([2.2, 2.0, 1.12], wood, [0, F + 1.3, 0.56], 'wood', 0.03);
    box([2.28, 0.07, 1.18], wood, [0, F + 2.335, 0.58], 'wood', 0.02);
    for (let row = 0; row < 4; row++) {
      const y = F + 0.55 + row * 0.5;
      box([2.04, 0.44, 0.03], face, [0, y, 1.125], 'wood', 0.01);
      for (const x of [-0.55, 0.55]) box([0.22, 0.04, 0.05], handles, [x, y + 0.06, 1.15], 'metal', 0.015);
    }
    const top = F + 2.37;
    add(new THREE.LatheGeometry([[0.0001, 0], [0.13, 0], [0.16, 0.18], [0.1, 0.38], [0.11, 0.44]].map(([r, y]) => new THREE.Vector2(r, y)), 20), tint('vase', '#c48e88'), [0.65, top, 0.55], 'ceramic');
    for (const [dx, dz, colour] of [[0, 0, '#c0533f'], [0.12, 0.06, '#e8a040'], [-0.1, -0.05, '#c0533f'], [0.05, -0.12, '#efe3c4']] as [number, number, string][]) {
      tube([[0.65, top + 0.4, 0.55], [0.65 + dx * 0.5, top + 0.6, 0.55 + dz * 0.5], [0.65 + dx, top + 0.78, 0.55 + dz]], 0.01, '#6f7956', 'leaf');
      add(new THREE.CapsuleGeometry(0.05, 0.06, 4, 8), colour, [0.65 + dx, top + 0.82, 0.55 + dz], 'fabric');
    }
    box([0.5, 0.62, 0.05], '#3b3a37', [-0.45, top + 0.32, 0.3], 'wood', 0.01, [-0.15, 0.15, 0]);
    box([0.38, 0.5, 0.01], '#a9b9c4', [-0.445, top + 0.32, 0.33], 'ceramic', 0.002, [-0.15, 0.15, 0]);
    for (const [index, tone] of ['#5f7285', '#a76f57'].entries()) box([0.48, 0.07, 0.34], tone, [0.05, top + 0.035 + index * 0.07, 0.6], 'fabric', 0.006, [0, index * 0.25 - 0.1, 0]);
  } else if (corner === 'cube-shelf') {
    // A low six-cube unit: fabric baskets, a row of books, records and a little succulent.
    const F = FLOOR_Y, wood = tint('wood', '#e3d9c6'), cell = 0.9, t = 0.06, depth = 0.95;
    const width = 3 * cell + 4 * t, height = 2 * cell + 3 * t;
    for (let column = 0; column < 4; column++) box([t, height, depth], wood, [-width / 2 + t / 2 + column * (cell + t), F + height / 2, depth / 2], 'wood', 0.01);
    for (let row = 0; row < 3; row++) box([width, t, depth], wood, [0, F + t / 2 + row * (cell + t), depth / 2], 'wood', 0.01);
    box([width - 0.04, height - 0.04, 0.02], tint('wood', '#d4c9b4'), [0, F + height / 2, 0.02], 'wood', 0.005);
    const centre = (column: number, row: number): [number, number] => [-width / 2 + t + cell / 2 + column * (cell + t), F + t + cell / 2 + row * (cell + t)];
    for (const [column, row] of [[0, 0], [2, 0], [1, 1]]) {
      const [x, y] = centre(column, row);
      box([cell - 0.08, cell - 0.12, depth - 0.1], tint('baskets', '#c6b58b'), [x, y - 0.05, depth / 2 + 0.02], 'fabric', 0.06);
      box([0.26, 0.07, 0.02], tint('baskets', '#a8966c'), [x, y + 0.2, depth - 0.02], 'fabric', 0.01);
    }
    const tones = ['#5f7285', '#a76f57', '#c6b58b', '#65765d', '#7b6a86', '#c39a3e', '#3b3a37'];
    {
      const [cx, y] = centre(1, 0);
      let x = cx - cell / 2 + 0.04;
      for (let index = 0; x < cx + cell / 2 - 0.12; index++) {
        const thick = 0.07 + (index * 37 % 5) * 0.012, tall = 0.6 + (index * 53 % 7) * 0.03;
        box([thick, tall, 0.62], tint('books', tones[index % tones.length]), [x + thick / 2, y - cell / 2 + tall / 2, depth / 2], 'fabric', 0.008);
        x += thick + 0.006;
      }
    }
    {
      const [cx, y] = centre(0, 1);
      for (let index = 0; index < 6; index++) box([0.025, 0.8, 0.8], tones[(index + 2) % tones.length], [cx - 0.34 + index * 0.035, y + 0.0, depth / 2], 'fabric', 0.004, [0, 0, -0.22]);
    }
    {
      const [cx, y] = centre(2, 1);
      cylinder(0.18, 0.14, 0.26, '#efe8da', [cx, y - cell / 2 + 0.13, depth / 2], 'ceramic');
      for (let leaf = 0; leaf < 7; leaf++) {
        const angle = leaf * 2.4;
        add(new THREE.SphereGeometry(0.07, 8, 6), '#7a9a78', [cx + Math.cos(angle) * 0.09, y - cell / 2 + 0.3 + (leaf % 2) * 0.05, depth / 2 + Math.sin(angle) * 0.09], 'leaf', [0, 0, 0], [0.7, 1.3, 0.7]);
      }
    }
  } else if (corner === 'arc-lamp') {
    // An arc floor lamp: a marble block, a steel arc reaching out over a seat and a domed shade.
    const F = FLOOR_Y, stand = tint('stand', '#3b3a37');
    box([0.62, 0.32, 0.62], tint('base', '#e8e4dc'), [0, F + 0.16, 0], 'ceramic', 0.04);
    const arc = new THREE.CatmullRomCurve3([[0, F + 0.3, 0], [0, F + 2.4, -0.08], [0, F + 4.3, 0.35], [0, F + 4.85, 1.3], [0, F + 4.5, 2.15], [0, F + 4.15, 2.4]].map(point => new THREE.Vector3(...(point as Vector))));
    add(new THREE.TubeGeometry(arc, 48, 0.035, 8, false), stand, [0, 0, 0], 'metal');
    add(new THREE.SphereGeometry(0.46, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), tint('shade', '#c9c1ad'), [0, F + 3.85, 2.42], 'metal');
    add(new THREE.SphereGeometry(0.44, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), '#fff1d0', [0, F + 3.849, 2.42], 'shade');
    add(new THREE.SphereGeometry(0.1, 12, 8), '#ffedc2', [0, F + 3.9, 2.42], 'shade');
  } else if (corner === 'lantern') {
    // A tall rice-paper column lantern on a little wooden tripod.
    const F = FLOOR_Y, frame = tint('frame', '#8a6a4a'), paper = tint('shade', '#efe3c4');
    for (let leg = 0; leg < 3; leg++) {
      const angle = leg * Math.PI * 2 / 3;
      tube([[Math.cos(angle) * 0.34, F, Math.sin(angle) * 0.34], [Math.cos(angle) * 0.22, F + 0.6, Math.sin(angle) * 0.22], [Math.cos(angle) * 0.12, F + 1.15, Math.sin(angle) * 0.12]], 0.03, frame);
    }
    cylinder(0.14, 0.14, 0.1, frame, [0, F + 1.2, 0]);
    add(new THREE.CylinderGeometry(0.38, 0.38, 2.7, 32, 1, true), paper, [0, F + 2.6, 0], 'shade');
    for (let ring = 0; ring <= 10; ring++) add(new THREE.TorusGeometry(0.385, 0.007, 6, 36), tint('shade', '#d8c9ad'), [0, F + 1.25 + ring * 0.27, 0], 'fabric', [Math.PI / 2, 0, 0]);
    for (const y of [1.25, 3.95]) cylinder(0.39, 0.39, 0.04, frame, [0, F + y, 0]);
    add(new THREE.SphereGeometry(0.12, 12, 8), '#ffedc2', [0, F + 2.6, 0], 'shade');
  } else if (corner === 'snake-plant') {
    // A snake plant: stiff upright blades in a pale ceramic pot.
    const F = FLOOR_Y;
    cylinder(0.26, 0.21, 0.62, tint('pot', '#e3d9c6'), [0, F + 0.31, 0], 'ceramic');
    cylinder(0.24, 0.24, 0.01, '#4b4232', [0, F + 0.6, 0]);
    for (let index = 0; index < 11; index++) {
      const angle = index * 2.4, out = 0.04 + (index % 3) * 0.05, splay = 0.1 + (index % 3) * 0.1;
      const base = new THREE.Vector3(Math.cos(angle) * out, F + 0.56, Math.sin(angle) * out);
      const orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.cos(angle) * splay, 1, Math.sin(angle) * splay).normalize());
      const { geometry } = leafSurface(1.0 + (index * 7 % 5) * 0.22, 0.085);
      geometry.applyQuaternion(orientation).translate(base.x, base.y, base.z);
      add(geometry, tint('leaves', ['#4f6b48', '#5d7a4f', '#455f40'][index % 3]), [0, 0, 0], 'leaf', [0, 0, 0], [1, 1, 1]);
    }
  } else if (corner === 'cactus') {
    // A tall columnar cactus with two arms, in a terracotta pot topped with grit.
    const F = FLOOR_Y, green = tint('cactus', '#6f8a5a'), arm = tint('cactus', '#66825a');
    cylinder(0.3, 0.24, 0.5, tint('pot', '#b27a6a'), [0, F + 0.25, 0], 'ceramic');
    cylinder(0.315, 0.305, 0.07, tint('pot', '#bd8676'), [0, F + 0.48, 0], 'ceramic');
    cylinder(0.28, 0.28, 0.01, '#c9b9a0', [0, F + 0.505, 0]);
    add(new THREE.CapsuleGeometry(0.16, 1.6, 6, 14), green, [0, F + 1.4, 0], 'leaf', [0, 0, 0], [1, 1, 0.95]);
    for (const [side, y, height] of [[-1, 1.15, 0.5], [1, 1.5, 0.38]] as [number, number, number][]) {
      add(new THREE.CapsuleGeometry(0.09, 0.22, 4, 12), arm, [side * 0.2, F + y, 0], 'leaf', [0, 0, Math.PI / 2]);
      add(new THREE.CapsuleGeometry(0.095, height, 4, 12), arm, [side * 0.33, F + y + height / 2 + 0.02, 0], 'leaf');
    }
    add(new THREE.SphereGeometry(0.05, 8, 6), '#e08aa0', [0.02, F + 2.36, 0.03], 'fabric');
  } else if (corner === 'monstera') {
    // A monstera: big leaves on long arching stalks, in a woven basket.
    const F = FLOOR_Y, basket = tint('pot', '#c6b58b');
    cylinder(0.36, 0.3, 0.6, basket, [0, F + 0.3, 0], 'fabric');
    for (const y of [0.12, 0.3, 0.48]) add(new THREE.TorusGeometry(0.335 + y * 0.09, 0.015, 6, 32), tint('pot', '#a8966c'), [0, F + y, 0], 'fabric', [Math.PI / 2, 0, 0]);
    cylinder(0.34, 0.34, 0.01, '#4b4232', [0, F + 0.59, 0]);
    for (let index = 0; index < 9; index++) {
      const angle = index * 2.4, reach = 0.28 + (index % 3) * 0.14, rise = 0.75 + (index * 5 % 4) * 0.22;
      const outward = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
      const tip = outward.clone().multiplyScalar(reach).add(new THREE.Vector3(0, F + 0.58 + rise, 0));
      const middle = outward.clone().multiplyScalar(reach * 0.35).add(new THREE.Vector3(0, F + 0.58 + rise * 0.75, 0));
      tube([[outward.x * 0.05, F + 0.58, outward.z * 0.05], middle.toArray() as Vector, tip.toArray() as Vector], 0.014, tint('leaves', '#5d7a4f'), 'leaf');
      const orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), outward.clone().multiplyScalar(0.85).add(new THREE.Vector3(0, 0.3 - (index % 2) * 0.25, 0)).normalize());
      const { geometry } = leafSurface(0.62 - (index % 3) * 0.06, 0.3 - (index % 3) * 0.03);
      geometry.applyQuaternion(orientation).translate(tip.x, tip.y, tip.z);
      add(geometry, tint('leaves', ['#4f6b48', '#45603f', '#5a7650'][index % 3]), [0, 0, 0], 'leaf');
    }
  } else if (corner === 'piano') {
    // An upright piano against the wall, with its lid closed, music on the stand and a stool in front.
    const F = FLOOR_Y, wood = tint('wood', '#2b2a28'), sheen = tint('wood', '#3a3936'), stool = tint('stool', '#7d5d45');
    box([3.6, 3.0, 0.72], wood, [0, F + 1.5, 0.36], 'ceramic', 0.03);
    box([3.66, 0.06, 0.78], sheen, [0, F + 3.03, 0.38], 'ceramic', 0.02);
    box([3.4, 0.18, 0.76], wood, [0, F + 1.72, 1.08], 'ceramic', 0.02);
    for (const x of [-1.74, 1.74]) {
      box([0.12, 0.5, 0.8], wood, [x, F + 1.86, 1.1], 'ceramic', 0.02);
      cylinder(0.06, 0.05, 1.63, wood, [x * 0.95, F + 0.815, 1.32], 'ceramic');
    }
    box([3.3, 0.06, 0.5], '#f3efe6', [0, F + 1.84, 1.2], 'ceramic', 0.005);
    const key = 3.3 / 52;
    for (let index = 0; index < 51; index++) {
      const x = -1.65 + (index + 1) * key;
      box([0.004, 0.062, 0.5], '#b9b2a4', [x, F + 1.841, 1.2], 'ceramic', 0.001);
      if ([0, 1, 3, 4, 5].includes((index + 5) % 7)) box([0.035, 0.05, 0.3], '#141414', [x, F + 1.89, 1.08], 'ceramic', 0.005);
    }
    box([3.3, 0.36, 0.05], sheen, [0, F + 2.12, 0.76], 'ceramic', 0.01);
    box([1.6, 0.5, 0.04], sheen, [0, F + 2.5, 0.8], 'ceramic', 0.01, [-0.15, 0, 0]);
    box([0.9, 0.56, 0.01], '#efe8da', [0, F + 2.55, 0.83], 'fabric', 0.002, [-0.15, 0, 0]);
    for (const x of [-0.2, 0, 0.2]) box([0.08, 0.04, 0.25], '#c9b27a', [x, F + 0.12, 0.82], 'metal', 0.01);
    add(new THREE.ConeGeometry(0.16, 0.42, 4), '#7d5d45', [1.15, F + 3.27, 0.4], 'wood', [0, Math.PI / 4, 0]);
    box([1.5, 0.14, 0.66], stool, [0, F + 1.15, 2.35], 'fabric', 0.05);
    for (const x of [-0.65, 0.65]) for (const z of [2.08, 2.62]) cylinder(0.045, 0.035, 1.08, tint('stool', '#5d4533'), [x, F + 0.54, z]);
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

/** What the camera is looking at, for furniture in front of it to step aside: its outline's corners and its front. */
type StepAsideTarget = { corners: THREE.Vector3[]; front: THREE.Vector3 };

/** The media cabinet standing at `x`, as something furniture steps aside for. */
function cabinetTarget(x: number): StepAsideTarget {
  const cabinet = new THREE.Box3(new THREE.Vector3(x - CABINET_BOX.halfWidth, CABINET_BOX.bottom, CABINET_BOX.back),
    new THREE.Vector3(x + CABINET_BOX.halfWidth, CABINET_BOX.top, CABINET_BOX.front));
  return { corners: boxCorners(cabinet), front: new THREE.Vector3(x, (CABINET_BOX.bottom + CABINET_BOX.top) / 2, CABINET_BOX.front) };
}

/** A computer screen (from `laptopScreen`), as something furniture steps aside for. */
function screenTarget(screen: ReturnType<typeof laptopScreen>): StepAsideTarget {
  const centre = new THREE.Vector3(...screen.centre);
  const normal = new THREE.Vector3(...screen.normal).normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(normal).normalize().multiplyScalar(screen.width / 2);
  const up = normal.clone().cross(right).normalize().multiplyScalar(screen.height / 2);
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([u, v]) => centre.clone().addScaledVector(right, u).addScaledVector(up, v));
  return { corners, front: centre };
}

/**
 * Fades the meshes of `group` while the piece hides part of `target` (the cabinet or computer screen
 * being viewed), so a member can put furniture anywhere in front of a shelf or desk and still see it.
 */
function useStepAside(group: RefObject<THREE.Group | null>, target: StepAsideTarget | null, rebuild: unknown) {
  const { camera, invalidate } = useThree();
  const opacity = useRef(1);
  const bounds = useRef<{ key: unknown; corners: THREE.Vector3[]; centre: THREE.Vector3 } | null>(null);
  const scratch = useMemo(() => new THREE.Vector3(), []);
  const intro = useRoomIntro();
  useEffect(() => { invalidate(); }, [target, invalidate]);
  useFrame((_, delta) => {
    const root = group.current;
    // Measured only once the piece has landed: its bounds are cached, and mid-fall they'd be wrong.
    if (!root || !introSettled(intro)) return;
    let hiding = false;
    if (target) {
      let measured = bounds.current;
      if (!measured || measured.key !== rebuild) {
        root.updateWorldMatrix(true, true);
        const box = new THREE.Box3().setFromObject(root);
        measured = bounds.current = { key: rebuild, corners: boxCorners(box), centre: box.getCenter(new THREE.Vector3()) };
      }
      const { corners, centre } = measured;
      const piece = screenRect(corners, camera, scratch);
      const view = screenRect(target.corners, camera, scratch);
      const overlaps = piece.left < view.right && piece.right > view.left && piece.bottom < view.top && piece.top > view.bottom;
      hiding = overlaps && viewDepth(centre, camera, scratch) < viewDepth(target.front, camera, scratch);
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

function Corner({ kind, x, z = 0, turn = 0, scale = FURNITURE_SCALE, glow = 0.42, colours, focus, lit, onToggle, onComputer }: { kind: Kind; x: number; z?: number; turn?: number; scale?: number; glow?: number; colours?: Partial<Record<string, string>>; focus?: StepAsideTarget | null; lit?: boolean; onToggle?: () => void; onComputer?: () => void }) {
  const colourKey = JSON.stringify(colours ?? {});
  // colourKey stands for `colours`, so a new object with the same colours doesn't rebuild the model.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const parts = useMemo(() => furnitureModel(kind, colours), [kind, colourKey]);
  useEffect(() => () => parts.forEach(part => part.geometry.dispose()), [parts]);
  const group = useRef<THREE.Group>(null);
  const placement = useMemo(() => ({ parts, x, z, turn, scale }), [parts, x, z, turn, scale]);
  useStepAside(group, focus ?? null, placement);
  return <group ref={group} position={[x, FLOOR_Y * (1 - scale), z]} rotation={[0, turn, 0]} scale={scale} name={`${kind}-corner`}>{parts.map(({ finish, geometry }) => <mesh key={finish} geometry={geometry} castShadow receiveShadow raycast={() => {}}>
    <meshStandardMaterial vertexColors roughness={finish === 'metal' ? 0.48 : finish === 'ceramic' ? 0.38 : 0.93} metalness={finish === 'metal' ? 0.48 : 0}
      side={finish === 'shade' || finish === 'leaf' ? THREE.DoubleSide : THREE.FrontSide} emissive={finish === 'shade' ? '#e0a052' : '#000000'} emissiveIntensity={finish === 'shade' ? glow : 0} />
  </mesh>)}
    {lit && <FireplaceFlames />}
    {onToggle && <FireSwitch lit={!!lit} onToggle={onToggle} />}
    {onComputer && hasComputer(kind) && <ComputerSwitch kind={kind} onOpen={onComputer} />}
  </group>;
}

/**
 * The screen each piece of furniture with a computer shows the room owner's draws on, in the
 * piece's own units: its centre (x, height above the floor, z), the size of its lit display (inside
 * the bezel: the laptop's lid, the monitor's frame), how far it leans back
 * and how far it turns to one side, and the box that takes a click. The desk has its laptop;
 * the computer desk uses its left-hand monitor, and a click on either monitor goes up to it.
 */
const COMPUTER_SCREENS = {
  desk: { x: -0.35, y: 2.15, z: 0.392, width: 0.81, height: 0.51, lean: 0.25, yaw: 0, hit: { at: [-0.35, 2.05, 0.642], size: [1.05, 0.85, 0.85] } },
  'pc-desk': { x: -0.95 + Math.sin(0.2) * 0.036, y: 2.6, z: 0.36 + Math.cos(0.2) * 0.036, width: 1.12, height: 0.64, lean: 0, yaw: 0.2, hit: { at: [-0.35, 2.6, 0.42], size: [2.6, 0.8, 0.35] } },
} satisfies Partial<Record<Kind, { x: number; y: number; z: number; width: number; height: number; lean: number; yaw: number; hit: { at: Vector; size: Vector } }>>;
type ComputerKind = keyof typeof COMPUTER_SCREENS;
/** The kinds of furniture with a computer on them that shows what the room's owner was drawn. */
export const COMPUTER_KINDS = Object.keys(COMPUTER_SCREENS) as ComputerKind[];
export const hasComputer = (kind: string): kind is ComputerKind => kind in COMPUTER_SCREENS;

/** Where a piece's computer screen is in the room, which way it faces and how big it is: for the camera to go up to it. */
export function laptopScreen(piece: Pick<FurniturePiece, 'kind' | 'x' | 'z' | 'turn'>, scale = FURNITURE_SCALE) {
  const spot = COMPUTER_SCREENS[hasComputer(piece.kind) ? piece.kind : 'desk'];
  const [x, z] = roomPoint(piece, spot.x, spot.z, scale);
  const facing = Math.cos(spot.lean), heading = piece.turn + spot.yaw;
  return { centre: [x, FLOOR_Y + spot.y * scale, z] as Vector,
    normal: [Math.sin(heading) * facing, Math.sin(spot.lean), Math.cos(heading) * facing] as Vector,
    width: spot.width * scale, height: spot.height * scale };
}

/**
 * In a member's room, the computer is switched on, and clicking it goes up to its screen to
 * read what they've been drawn and what they made of it.
 */
function ComputerSwitch({ kind, onOpen }: { kind: ComputerKind; onOpen: () => void }) {
  const [hovered, setHovered] = useState(false);
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => { invalidate(); }, [hovered, invalidate]);
  useEffect(() => () => { if (hovered) document.body.style.cursor = ''; }, [hovered]);
  const { x, y, z, width, height, lean, yaw, hit } = COMPUTER_SCREENS[kind];
  return <group name="computer">
    <mesh position={[x, FLOOR_Y + y, z + 0.004 * Math.cos(yaw)]} rotation={[-lean, yaw, 0, 'YXZ']} raycast={() => {}}>
      <planeGeometry args={[width, height]} /><meshBasicMaterial color={hovered ? '#eaf4ee' : '#cfe0d6'} toneMapped={false} />
    </mesh>
    <mesh position={[hit.at[0], FLOOR_Y + hit.at[1], hit.at[2]]} name="use the computer"
      onClick={(event: ThreeEvent<MouseEvent>) => { event.stopPropagation(); if (event.delta < 10) onOpen(); }}
      onPointerOver={event => { if (event.pointerType === 'touch') return; event.stopPropagation(); setHovered(true); document.body.style.cursor = 'pointer'; }}
      onPointerOut={() => { setHovered(false); document.body.style.cursor = ''; }}>
      <boxGeometry args={hit.size} /><meshBasicMaterial visible={false} />
    </mesh>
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
  'rocking-chair': { offset: [0, 1.05], size: [6.4, 7.6], opacity: 0.36, lift: 0.022 },
  'gaming-chair': { offset: [0, 0], size: [6.2, 6.2], opacity: 0.36, lift: 0.022 },
  'dining-table': { offset: [0, 0], size: [16.4, 8.6], opacity: 0.3, lift: 0.022 },
  'console-table': { offset: [0, 0.42], size: [10.8, 3.6], opacity: 0.3 },
  'pc-desk': { offset: [0, 0.8], size: [12.8, 6.4], opacity: 0.3, lift: 0.022 },
  arcade: { offset: [0, 0.8], size: [6.2, 6.8], opacity: 0.4 },
  drawers: { offset: [0, 0.56], size: [8.4, 4.6], opacity: 0.35 },
  'cube-shelf': { offset: [0, 0.48], size: [11.0, 4.0], opacity: 0.4 },
  'arc-lamp': { offset: [0, 0], size: [3.0, 3.0], opacity: 0.45 },
  lantern: { offset: [0, 0], size: [3.0, 3.0], opacity: 0.35 },
  'snake-plant': { offset: [0, 0], size: [2.4, 2.4], opacity: 0.5 },
  cactus: { offset: [0, 0], size: [2.6, 2.6], opacity: 0.5 },
  monstera: { offset: [0, 0], size: [3.2, 3.2], opacity: 0.5 },
  piano: { offset: [0, 0.9], size: [13.4, 6.4], opacity: 0.38 },
};
/** Each lit fire adds a real light too; past this, fires only glow. */
const FIRELIT = 2;
/** Each lamp adds a real light; more than two would cost every frame, so the rest only glow. */
const LIT_LAMPS = 2;

/**
 * `shelves` are the media shelves standing in the room; only they leave a shadow on the floor.
 * `focus` is the x of the cabinet being viewed, if any, and `computer` the id of the desk whose screen
 * is being viewed: furniture standing in front of either turns see-through.
 */
export default function RoomFurnishings({ design = DEFAULT_ROOM_DESIGN, shelves = MEDIA_TYPES, focus = null, computer = null, onComputer }: { design?: RoomDesign; shelves?: readonly MediaType[]; focus?: number | null;
  computer?: string | null;
  /** In a member's room: go up to a computer (a desk's laptop or a computer desk's monitor) to read their draws. */
  onComputer?: (deskId: string) => void }) {
  const daylight = useDaylight();
  const curtains = useCurtains();
  const drawn = useRef(curtains.closed ? 1 : 0);
  const door = openingsFor(design.openings).DOOR;
  const lampY = FLOOR_Y + (2.76 + LAMP_RISE) * FURNITURE_SCALE;
  const standing = design.furniture.filter(piece => piece.kind !== 'rug');
  const desk = computer ? standing.find(piece => piece.id === computer && hasComputer(piece.kind)) : undefined;
  const deskKey = desk ? `${desk.kind},${desk.x},${desk.z},${desk.turn}` : '';
  // deskKey stands for `desk`, so the target only changes when the desk moves.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const target = useMemo(() => desk ? screenTarget(laptopScreen(desk)) : focus !== null ? cabinetTarget(focus) : null, [deskKey, focus]);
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
    {standing.map(piece => <DropIn key={piece.id} x={piece.x}><Corner kind={piece.kind as Kind} x={piece.x} z={piece.z} turn={piece.turn} colours={piece.colours} focus={piece.id === desk?.id ? null : target}
      scale={piece.kind === 'guitar' ? 1 : FURNITURE_SCALE} {...(piece.kind === 'lamp' ? { glow: daylight.lamp.emissive } : {})}
      {...(piece.kind === 'fireplace' ? { lit: isLit(piece), onToggle: () => setFires(current => ({ ...current, [fireKey(piece)]: !isLit(piece) })) } : {})}
      {...(hasComputer(piece.kind) && onComputer ? { onComputer: () => onComputer(piece.id) } : {})} /></DropIn>)}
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

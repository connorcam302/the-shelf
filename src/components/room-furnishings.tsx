import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomAtmosphere, useDaylight } from './scene-atmosphere';
import RoomArchitecture, { openingsFor } from './room-architecture';
import { MEDIA_TYPES } from '@/lib/media';
import { FLOOR_Y, FURNITURE_SCALE, LAMP_RISE, ROOM } from '@/lib/room-layout';
import { DEFAULT_ROOM_DESIGN, FURNITURE_CATALOGUE, partColour, type FurniturePiece, type RoomDesign } from '@/lib/room-design';

type Vector = [number, number, number];
type Finish = 'fabric' | 'wood' | 'metal' | 'ceramic' | 'leaf' | 'shade';
type Kind = 'armchair' | 'lamp' | 'table' | 'plant' | 'guitar';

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
  } else {
    addGuitar(add, tint);
  }

  return [...batches.entries()].map(([finish, geometries]) => {
    const geometry = mergeGeometries(geometries)!;
    geometries.forEach(part => part.dispose());
    return { finish, geometry };
  });
}

function Corner({ kind, x, z = 0, turn = 0, scale = FURNITURE_SCALE, glow = 0.42, colours }: { kind: Kind; x: number; z?: number; turn?: number; scale?: number; glow?: number; colours?: Partial<Record<string, string>> }) {
  const colourKey = JSON.stringify(colours ?? {});
  // colourKey stands for `colours`, so a new object with the same colours doesn't rebuild the model.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const parts = useMemo(() => furnitureModel(kind, colours), [kind, colourKey]);
  useEffect(() => () => parts.forEach(part => part.geometry.dispose()), [parts]);
  return <group position={[x, FLOOR_Y * (1 - scale), z]} rotation={[0, turn, 0]} scale={scale} name={`${kind}-corner`}>{parts.map(({ finish, geometry }) => <mesh key={finish} geometry={geometry} castShadow receiveShadow raycast={() => {}}>
    <meshStandardMaterial vertexColors roughness={finish === 'metal' ? 0.48 : finish === 'ceramic' ? 0.38 : 0.93} metalness={finish === 'metal' ? 0.48 : 0}
      side={finish === 'shade' || finish === 'leaf' ? THREE.DoubleSide : THREE.FrontSide} emissive={finish === 'shade' ? '#e0a052' : '#000000'} emissiveIntensity={finish === 'shade' ? glow : 0} />
  </mesh>)}</group>;
}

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
};
/** Each lamp adds a real light; more than two would cost every frame, so the rest only glow. */
const LIT_LAMPS = 2;

export default function RoomFurnishings({ design = DEFAULT_ROOM_DESIGN }: { design?: RoomDesign }) {
  const daylight = useDaylight();
  const door = openingsFor(design.openings).DOOR;
  const lampY = FLOOR_Y + (2.76 + LAMP_RISE) * FURNITURE_SCALE;
  const standing = design.furniture.filter(piece => piece.kind !== 'rug');
  const lamps = standing.filter(piece => piece.kind === 'lamp');
  const contacts = standing.flatMap(piece => {
    const contact = CONTACTS[piece.kind as Kind];
    return contact ? [{ position: roomPoint(piece, contact.offset[0], contact.offset[1], contact.scale ?? FURNITURE_SCALE), size: contact.size, opacity: contact.opacity, lift: contact.lift, turn: piece.turn }] : [];
  });
  return <group name="furnished-room">
    <RoomArchitecture daylight={daylight} design={design} />
    {design.furniture.filter(piece => piece.kind === 'rug').map(piece => <Rug key={piece.id} piece={piece} />)}
    {standing.map(piece => <Corner key={piece.id} kind={piece.kind as Kind} x={piece.x} z={piece.z} turn={piece.turn} colours={piece.colours}
      scale={piece.kind === 'guitar' ? 1 : FURNITURE_SCALE} {...(piece.kind === 'lamp' ? { glow: daylight.lamp.emissive } : {})} />)}
    <RoomAtmosphere floorY={FLOOR_Y} cabinets={MEDIA_TYPES.map(type => design.shelves[type])} lamps={lamps.map(lamp => [lamp.x, lampY, lamp.z])} daylight={daylight}
      wallSpans={[[ROOM.left, door.left], [door.right, ROOM.right]]}
      sun={{ position: [ROOM.left + 4.2, design.openings.window + 1.5], size: [8.5, 10] }}
      contacts={contacts} />
    {lamps.slice(0, LIT_LAMPS).map(lamp => <pointLight key={lamp.id} position={[lamp.x, FLOOR_Y + (2.52 + LAMP_RISE) * FURNITURE_SCALE, lamp.z + 0.3]} color="#ffcf8d" intensity={daylight.lamp.light} distance={9} decay={2} />)}
  </group>;
}

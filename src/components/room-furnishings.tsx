import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { plasterTexture, RoomAtmosphere } from './scene-atmosphere';

type Vector = [number, number, number];
type Finish = 'fabric' | 'wood' | 'metal' | 'ceramic' | 'leaf' | 'shade';
const FLOOR_Y = -0.055;
const CORNER_SCALE = 2.1;
const SEATING_X = 5.80;
const TABLE_X = 17.6;
/** Corner-local x/z to room coordinates. */
const roomPoint = (cornerX: number, x: number, z: number): [number, number] => [cornerX + x * CORNER_SCALE, z * CORNER_SCALE];
const LAMP = roomPoint(SEATING_X, 0.99, 0.13);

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

/** Keep each corner in small material batches, with its own culling bounds. */
function makeCorner(corner: 'seating' | 'table') {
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

  if (corner === 'seating') {
    // A low upholstered armchair with a timber frame, separate cushions and pillow.
    for (const x of [-0.59, 0.59]) for (const z of [0.29, 1.28]) cylinder(0.065, 0.043, 0.44, '#68513d', [x, 0.165, z], 'wood', [z > 1 ? 0.07 : -0.07, 0, x > 0 ? -0.09 : 0.09]);
    box([1.51, 0.15, 1.44], '#72573f', [0, 0.43, 0.79], 'wood', 0.045);
    box([1.47, 0.36, 1.43], '#65765d', [0, 0.64, 0.78], 'fabric', 0.13);
    box([1.31, 1.37, 0.37], '#718268', [0, 1.30, 0.22], 'fabric', 0.15, [-0.10, 0, 0]);
    box([1.17, 0.23, 1.19], '#7b8b70', [0, 0.86, 0.90], 'fabric', 0.09);
    for (const x of [-0.76, 0.76]) box([0.34, 0.61, 1.46], '#6b7c62', [x, 0.98, 0.77], 'fabric', 0.14);
    box([0.52, 0.47, 0.17], '#b47f61', [0.30, 1.17, 0.57], 'fabric', 0.095, [0.20, -0.04, -0.22]);
    // Woven throw draped over one arm, with folds and an uneven hem.
    add(drapedThrow(), '#c6b58b', [0, 0, 0], 'fabric');

    // A lit linen shade on a slender brass floor lamp beside the chair.
    cylinder(0.26, 0.29, 0.07, '#706551', [0.99, FLOOR_Y + 0.035, 0.13], 'metal');
    cylinder(0.022, 0.025, 2.48, '#9a8764', [0.99, 1.22, 0.13], 'metal');
    cylinder(0.06, 0.06, 0.17, '#877553', [0.99, 2.46, 0.13], 'metal');
    add(new THREE.CylinderGeometry(0.27, 0.48, 0.62, 40, 1, true), '#e9d9b7', [0.99, 2.76, 0.13], 'shade');
    for (const [y, radius] of [[2.45, 0.48], [3.07, 0.27]]) add(new THREE.TorusGeometry(radius, 0.012, 6, 40), '#c8b592', [0.99, y, 0.13], 'fabric', [Math.PI / 2, 0, 0]);
    add(new THREE.SphereGeometry(0.075, 12, 8), '#ffedc2', [0.99, 2.52, 0.13], 'shade');
  } else {
    // A round walnut side table with splayed legs, a book stack and a ceramic mug.
    for (let index = 0; index < 3; index++) {
      const angle = index * Math.PI * 2 / 3;
      const x = 0.80 + Math.cos(angle) * 0.35;
      const z = 0.72 + Math.sin(angle) * 0.35;
      cylinder(0.045, 0.031, 0.91, '#725a42', [x, 0.39, z], 'wood', [Math.sin(angle) * 0.13, 0, -Math.cos(angle) * 0.13]);
    }
    cylinder(0.56, 0.54, 0.11, '#907050', [0.80, 0.88, 0.72]);
    for (const [index, y] of [0.972, 1.045].entries()) {
      const rotation: Vector = [0, index ? -0.12 : 0.08, 0];
      box([0.46, 0.066, 0.37], index ? '#65766b' : '#b18765', [0.63, y, 0.68], 'wood', 0.005, rotation);
      box([0.425, 0.041, 0.34], '#ded2b5', [0.63, y + 0.004, 0.69], 'fabric', 0.004, rotation);
    }
    cylinder(0.105, 0.083, 0.19, '#c6b995', [1.06, 1.03, 0.78], 'ceramic');
    cylinder(0.088, 0.088, 0.007, '#5b4433', [1.06, 1.129, 0.78], 'fabric');
    add(new THREE.TorusGeometry(0.074, 0.020, 8, 20), '#c6b995', [1.177, 1.03, 0.78], 'ceramic');

    // An upright plant gives the second gap a different, organic silhouette.
    const plantX = -0.55;
    cylinder(0.30, 0.23, 0.51, '#b18566', [plantX, 0.20, 0.35], 'ceramic');
    cylinder(0.313, 0.305, 0.065, '#bd9272', [plantX, 0.48, 0.35], 'ceramic');
    cylinder(0.281, 0.281, 0.008, '#4b4232', [plantX, 0.515, 0.35]);
    const stem = new THREE.CatmullRomCurve3([
      new THREE.Vector3(plantX, 0.508, 0.35),
      new THREE.Vector3(plantX + 0.055, 1.08, 0.34),
      new THREE.Vector3(plantX - 0.025, 1.56, 0.37),
      new THREE.Vector3(plantX + 0.025, 1.91, 0.35),
    ]);
    add(new THREE.TubeGeometry(stem, 24, 0.019, 8, false), '#667151', [0, 0, 0], 'leaf');
    function blade(base: THREE.Vector3, direction: THREE.Vector3, length: number, width: number, index: number) {
      const orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
      const { geometry, midrib } = leafSurface(length, width);
      geometry.applyQuaternion(orientation).translate(base.x, base.y, base.z);
      add(geometry, ['#60794f', '#7a8e60', '#536e4c'][index % 3], [0, 0, 0], 'leaf');
      const vein = midrib.map(point => point.applyQuaternion(orientation).add(base).toArray() as Vector);
      tube(vein, 0.0045, '#91a174', 'leaf');
    }
    for (let index = 0; index < 10; index++) {
      const angle = index * 2.4;
      const node = stem.getPoint(0.20 + index * 0.077);
      const outward = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
      const base = node.clone().addScaledVector(outward, 0.11 + index % 3 * 0.015).add(new THREE.Vector3(0, 0.08, 0));
      const bend = node.clone().lerp(base, 0.5).add(new THREE.Vector3(0, 0.018, 0));
      // The petiole starts on the sampled trunk centre and ends at the blade's
      // pointed base. Overlapping tube radii keep both joints visibly continuous.
      tube([node.toArray() as Vector, bend.toArray() as Vector, base.toArray() as Vector], 0.009, '#6f7956', 'leaf');
      blade(base, outward.clone().multiplyScalar(0.48).add(new THREE.Vector3(0, 0.88, 0)),
        0.52 - index * 0.012, 0.125 - index * 0.002, index);
    }
    blade(stem.getPoint(1), new THREE.Vector3(0.15, 0.96, -0.2), 0.32, 0.083, 10);
  }

  return [...batches.entries()].map(([finish, geometries]) => {
    const geometry = mergeGeometries(geometries)!;
    geometries.forEach(part => part.dispose());
    return { finish, geometry };
  });
}

function Corner({ kind, x, scale }: { kind: 'seating' | 'table'; x: number; scale: number }) {
  const parts = useMemo(() => makeCorner(kind), [kind]);
  useEffect(() => () => parts.forEach(part => part.geometry.dispose()), [parts]);
  return <group position={[x, FLOOR_Y * (1 - scale), 0]} scale={scale} name={`${kind}-corner`}>{parts.map(({ finish, geometry }) => <mesh key={finish} geometry={geometry} castShadow receiveShadow raycast={() => {}}>
    <meshStandardMaterial vertexColors roughness={finish === 'metal' ? 0.48 : finish === 'ceramic' ? 0.38 : 0.93} metalness={finish === 'metal' ? 0.48 : 0}
      side={finish === 'shade' || finish === 'leaf' ? THREE.DoubleSide : THREE.FrontSide} emissive={finish === 'shade' ? '#e0a052' : '#000000'} emissiveIntensity={finish === 'shade' ? 0.42 : 0} />
  </mesh>)}</group>;
}

/**
 * Sixteen boards per tile, each cut into lengths at seeded joints with its own
 * tone and grain, so the floor reads as laid planks rather than repeating stripes.
 */
function floorTexture() {
  const size = 1024, rows = 16, rowHeight = size / rows;
  const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size;
  const context = canvas.getContext('2d')!;
  let seed = 41;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let row = 0; row < rows; row++) {
    const top = row * rowHeight;
    const joints = Array.from({ length: 2 + Math.floor(random() * 2) }, () => random() * size).sort((a, b) => a - b);
    for (let index = 0; index < joints.length; index++) {
      const start = joints[index];
      // The last length wraps round the tile edge, keeping the repeat seamless.
      const end = index + 1 < joints.length ? joints[index + 1] : joints[0] + size;
      const tone = `hsl(${32 + random() * 6}, ${28 + random() * 9}%, ${62 + random() * 8}%)`;
      const phase = random() * 10, sway = 1.5 + random() * 3;
      for (const shift of [0, -size]) {
        const x0 = start + shift, x1 = end + shift;
        if (x1 < 0 || x0 > size) continue;
        context.save();
        context.beginPath(); context.rect(x0, top, x1 - x0, rowHeight); context.clip();
        context.fillStyle = tone; context.fillRect(x0, top, x1 - x0, rowHeight);
        for (let line = 0; line < 22; line++) {
          const y = top + 3 + line * 2.75;
          context.strokeStyle = (line + Math.floor(phase)) % 3 ? 'rgba(113, 86, 54, .05)' : 'rgba(248, 229, 189, .11)';
          context.lineWidth = random() > 0.8 ? 1.4 : 0.8;
          context.beginPath(); context.moveTo(x0, y);
          context.bezierCurveTo(x0 + (x1 - x0) * 0.3, y + Math.sin(line * 0.7 + phase) * sway, x0 + (x1 - x0) * 0.65, y - Math.cos(line * 0.5 + phase) * sway, x1, y + Math.sin(phase + line) * 1.2);
          context.stroke();
        }
        context.restore();
        // A darker end-grain joint with a sliver of highlight beside it.
        context.fillStyle = 'rgba(110, 84, 56, .75)'; context.fillRect(x0, top, 1.5, rowHeight);
        context.fillStyle = 'rgba(255, 240, 214, .18)'; context.fillRect(x0 + 1.5, top, 1, rowHeight);
      }
    }
    // Eased board edges: a dark seam and a faint lit bevel under it.
    context.fillStyle = 'rgba(122, 96, 66, .85)'; context.fillRect(0, top, size, 1.5);
    context.fillStyle = 'rgba(255, 242, 220, .16)'; context.fillRect(0, top + 1.5, size, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  // Boards stay 0.89 units wide, as before; lengths now vary from tile to tile.
  texture.repeat.set(24, 28); texture.anisotropy = 8;
  return texture;
}

function rugTexture() {
  const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 384;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#a76f57'; context.fillRect(0, 0, 512, 384);
  context.strokeStyle = '#d5bb91'; context.lineWidth = 13; context.strokeRect(25, 25, 462, 334);
  context.lineWidth = 3; context.strokeRect(43, 43, 426, 298);
  for (const x of [132, 256, 380]) {
    context.beginPath(); context.moveTo(x, 96); context.lineTo(x + 47, 192); context.lineTo(x, 288); context.lineTo(x - 47, 192); context.closePath();
    context.fillStyle = '#69765d'; context.fill(); context.strokeStyle = '#ceb18a'; context.lineWidth = 6; context.stroke();
  }
  // Fine crossed yarns belong to the woven fabric, with quiet variation.
  context.lineWidth = 1;
  for (let y = 0; y < 384; y += 3) { context.strokeStyle = 'rgba(237,218,178,.08)'; context.beginPath(); context.moveTo(0, y); context.lineTo(512, y); context.stroke(); }
  for (let x = 0; x < 512; x += 3) { context.strokeStyle = 'rgba(46,41,28,.05)'; context.beginPath(); context.moveTo(x, 0); context.lineTo(x, 384); context.stroke(); }
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
  return texture;
}

export default function RoomFurnishings() {
  const floor = useMemo(floorTexture, []);
  const rug = useMemo(rugTexture, []);
  const plaster = useMemo(plasterTexture, []);
  useEffect(() => () => { floor.dispose(); rug.dispose(); plaster.dispose(); }, [floor, rug, plaster]);
  return <group name="furnished-room">
    <mesh position={[12, 31.95, -0.635]} raycast={() => {}}><planeGeometry args={[64, 64]} /><meshBasicMaterial map={plaster} color="#daccb7" toneMapped={false} /></mesh>
    {/* A satin finish: the environment adds a faint sheen without mirroring. */}
    <mesh position={[12, FLOOR_Y, 199.7]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow raycast={() => {}}><planeGeometry args={[256, 400.6]} /><meshStandardMaterial map={floor} roughness={0.86} /></mesh>
    <mesh position={[12, 0.055, -0.535]} castShadow receiveShadow raycast={() => {}}><boxGeometry args={[64, 0.22, 0.085]} /><meshStandardMaterial color="#e0d4bf" roughness={0.83} /></mesh>
    <mesh position={[12, -0.025, -0.485]} receiveShadow raycast={() => {}}><boxGeometry args={[64, 0.06, 0.13]} /><meshStandardMaterial color="#cabba2" roughness={0.83} /></mesh>
    <mesh position={[5.80, FLOOR_Y + 0.018, 1.95]} rotation={[-Math.PI / 2, 0, -0.045]} receiveShadow raycast={() => {}}><planeGeometry args={[5.25, 4.6]} /><meshStandardMaterial map={rug} roughness={1} /></mesh>
    <Corner kind="seating" x={SEATING_X} scale={CORNER_SCALE} />
    <Corner kind="table" x={TABLE_X} scale={CORNER_SCALE} />
    <RoomAtmosphere floorY={FLOOR_Y} cabinets={[0, 12, 24]}
      lamp={[LAMP[0], FLOOR_Y + 2.76 * CORNER_SCALE, LAMP[1]]}
      contacts={[
        // Armchair and lamp stand on the rug, so lift their shade above it.
        { position: roomPoint(SEATING_X, 0, 0.8), size: [4.0, 3.2], opacity: 0.38, lift: 0.022 },
        { position: LAMP, size: [1.5, 1.5], opacity: 0.4, lift: 0.022 },
        { position: roomPoint(TABLE_X, 0.80, 0.72), size: [2.6, 2.4], opacity: 0.3 },
        { position: roomPoint(TABLE_X, -0.55, 0.35), size: [1.55, 1.55], opacity: 0.5 },
      ]} />
    <pointLight position={[7.879, 5.1635, 0.273]} color="#ffcf8d" intensity={2.2} distance={5} decay={2} />
  </group>;
}

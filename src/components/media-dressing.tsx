import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Vector = [number, number, number];
type Finish = 'matte' | 'metal' | 'plastic';
/** The cabinet's top surface (top plank at 3.69, 0.15 thick). */
const TOP_Y = 3.765;

/** Bake stationary hardware by finish, retaining rounded edges and open reels. */
function makeProps(type: 'film' | 'music') {
  const batches: Record<Finish, THREE.BufferGeometry[]> = { matte: [], metal: [], plastic: [] };
  const object = new THREE.Object3D();
  function add(geometry: THREE.BufferGeometry, color: string, position: Vector, rotation: Vector = [0, 0, 0], finish: Finish = 'matte') {
    object.position.set(...position); object.rotation.set(...rotation); object.updateMatrix();
    const baked = geometry.index ? geometry.toNonIndexed() : geometry;
    if (baked !== geometry) geometry.dispose();
    baked.applyMatrix4(object.matrix); baked.deleteAttribute('uv');
    const colors = new Float32Array(baked.getAttribute('position').count * 3);
    const tint = new THREE.Color(color);
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i);
    baked.setAttribute('color', new THREE.BufferAttribute(colors, 3)); batches[finish].push(baked);
  }
  const box = (size: Vector, color: string, position: Vector, rotation: Vector = [0, 0, 0], finish: Finish = 'matte', radius = 0) => add(radius ? new RoundedBoxGeometry(...size, 2, radius) : new THREE.BoxGeometry(...size), color, position, rotation, finish);
  const cylinder = (radius: number, height: number, color: string, position: Vector, rotation: Vector = [0, 0, 0], finish: Finish = 'metal') => add(new THREE.CylinderGeometry(radius, radius, height, 40), color, position, rotation, finish);
  const ring = (radius: number, tube: number, color: string, position: Vector, finish: Finish = 'metal') => add(new THREE.TorusGeometry(radius, tube, 8, 48), color, position, [0, 0, 0], finish);
  const front: Vector = [Math.PI / 2, 0, 0];

  if (type === 'film') {
    for (const y of [0.18, 1.94, 3.69]) box([6.35, 0.018, 0.018], '#bca471', [0, y + 0.04, 0.814], [0, 0, 0], 'metal');

    // A compact 8 mm projector: two open, spoked reels sit on the metal body.
    for (const x of [2.06, 2.57]) box([0.13, 0.085, 0.37], '#303735', [x, 2.058, 0.27], [0, 0, 0], 'plastic', 0.025);
    box([0.80, 0.47, 0.44], '#87938e', [2.31, 2.325, 0.24], [0, 0, 0], 'metal', 0.04);
    box([0.47, 0.34, 0.018], '#4c5b58', [2.20, 2.33, 0.47], [0, 0, 0], 'metal', 0.015);
    for (let i = 0; i < 6; i++) box([0.17, 0.014, 0.008], '#27322f', [2.14, 2.26 + i * 0.035, 0.483]);
    cylinder(0.105, 0.23, '#333c38', [2.53, 2.34, 0.53], front);
    cylinder(0.086, 0.018, '#b2b8ac', [2.53, 2.34, 0.65], front);
    cylinder(0.067, 0.020, '#192c32', [2.53, 2.34, 0.665], front, 'plastic');
    cylinder(0.023, 0.018, '#d1b783', [2.38, 2.18, 0.475], front);
    for (const x of [2.00, 2.58]) {
      box([0.055, 0.23, 0.06], '#5e6d66', [x, 2.60, 0.23], [0, 0, 0], 'metal');
      ring(0.245, 0.020, '#b6bcb0', [x, 2.825, 0.29]);
      ring(0.20, 0.010, '#859188', [x, 2.825, 0.26]);
      cylinder(0.047, 0.07, '#a9b1a5', [x, 2.825, 0.28], front);
      for (let i = 0; i < 6; i++) {
        const angle = i * Math.PI / 3;
        box([0.023, 0.205, 0.023], '#a1aca0', [x + Math.sin(angle) * 0.12, 2.825 + Math.cos(angle) * 0.12, 0.29], [0, 0, -angle], 'metal');
      }
    }

    // Low film tins and a supported slate, with a continuous hinged striped top.
    for (const [index, y] of [0.31, 0.42].entries()) {
      cylinder(0.31, 0.095, index ? '#858e86' : '#a8ada1', [1.63, y, 0.29]);
      cylinder(0.315, 0.014, '#bec0b2', [1.63, y + 0.052, 0.29]);
    }
    box([0.83, 0.53, 0.055], '#293532', [2.42, 0.53, 0.27], [0, -0.10, 0], 'matte', 0.01);
    box([0.83, 0.11, 0.062], '#e3ded0', [2.42, 0.85, 0.27], [0, -0.10, 0]);
    for (let i = 0; i < 4; i++) box([0.09, 0.105, 0.007], '#293532', [2.12 + i * 0.20, 0.85, 0.305 + (i - 1.5) * 0.02], [0, -0.10, -0.38]);
    for (const y of [0.46, 0.61]) box([0.64, 0.006, 0.005], '#b6b7a6', [2.42, y, 0.305], [0, -0.10, 0]);
    box([0.005, 0.31, 0.005], '#b6b7a6', [2.29, 0.535, 0.293], [0, -0.10, 0]);
    box([0.64, 0.025, 0.21], '#34413c', [2.42, 0.27, 0.22]);

    // On top: two rolled posters in tubes and a striped popcorn bucket.
    for (const [x, z, tilt, length, color] of [[-2.25, 0.28, 0.05, 1.25, '#c9b48a'], [-2.05, -0.02, -0.12, 1.05, '#8f9c93']] as const) {
      cylinder(0.075, length, color, [x, TOP_Y + 0.075, z], [0, tilt, Math.PI / 2], 'matte');
      for (const side of [-1, 1]) cylinder(0.081, 0.035, '#3c4442', [x + side * Math.cos(tilt) * length / 2, TOP_Y + 0.075, z - side * Math.sin(tilt) * length / 2], [0, tilt, Math.PI / 2], 'plastic');
    }
    for (let i = 0; i < 12; i++) add(new THREE.CylinderGeometry(0.2, 0.15, 0.42, 3, 1, false, i * Math.PI / 6, Math.PI / 6), i % 2 ? '#efe6d4' : '#b8443a', [2.45, TOP_Y + 0.21, 0.2]);
    for (let i = 0; i < 16; i++) {
      const angle = i * 2.4, reach = Math.sqrt(i / 16) * 0.16;
      add(new THREE.IcosahedronGeometry(0.042 + (i % 3) * 0.008, 0), i % 4 ? '#f1e3bd' : '#e3c98d', [2.45 + Math.cos(angle) * reach, TOP_Y + 0.44 + (0.16 - reach) * 0.35, 0.2 + Math.sin(angle) * reach], [i, i * 0.7, 0]);
    }
  } else {
    // Brushed-silver CD component with a disc tray, LCD and round transport keys.
    for (const x of [1.80, 2.42]) cylinder(0.052, 0.045, '#343c3b', [x, 2.037, 0.34], [0, 0, 0], 'plastic');
    box([1.00, 0.30, 0.61], '#899697', [2.11, 2.21, 0.27], [0, 0, 0], 'metal', 0.024);
    box([0.96, 0.26, 0.018], '#d0d7d1', [2.11, 2.21, 0.585], [0, 0, 0], 'metal', 0.008);
    box([0.40, 0.07, 0.013], '#41524e', [1.91, 2.265, 0.60], [0, 0, 0], 'plastic', 0.003);
    for (let i = 0; i < 4; i++) box([0.028, 0.015, 0.003], '#a3c6aa', [1.82 + i * 0.057, 2.27, 0.609]);
    box([0.51, 0.044, 0.008], '#798a87', [1.96, 2.14, 0.60], [0, 0, 0], 'metal', 0.003);
    box([0.16, 0.006, 0.003], '#d3dbd3', [1.96, 2.14, 0.606]);
    cylinder(0.052, 0.027, '#6a7b78', [2.43, 2.235, 0.61], front);
    for (const x of [2.30, 2.40, 2.50]) cylinder(0.015, 0.014, '#63756f', [x, 2.14, 0.607], front);
    for (const x of [1.49, 2.94]) {
      box([0.37, 0.70, 0.40], '#5d5141', [x, 2.365, 0.27], [0, 0, 0], 'matte', 0.015);
      box([0.32, 0.64, 0.012], '#343d36', [x, 2.365, 0.479], [0, 0, 0], 'matte', 0.01);
      for (const [y, radius] of [[2.23, 0.115], [2.56, 0.057]]) {
        cylinder(radius, 0.014, '#6f7a6e', [x, y, 0.495], front, 'plastic');
        cylinder(radius * 0.77, 0.020, '#28382f', [x, y, 0.503], front, 'plastic');
        cylinder(radius * 0.28, 0.028, '#46554b', [x, y, 0.51], front, 'plastic');
      }
    }

    // Headphones hang from a small stand beside a short stack of jewel cases.
    box([0.53, 0.045, 0.36], '#586660', [2.35, 0.28, 0.27], [0, 0, 0], 'metal', 0.018);
    cylinder(0.023, 0.76, '#98a8a0', [2.35, 0.67, 0.21]);
    box([0.19, 0.04, 0.16], '#697a72', [2.35, 1.07, 0.22], [0, 0, 0], 'plastic', 0.013);
    add(new THREE.TorusGeometry(0.31, 0.035, 10, 40, Math.PI), '#35443e', [2.35, 0.76, 0.31], [0, 0, 0], 'plastic');
    add(new THREE.TorusGeometry(0.28, 0.015, 8, 40, Math.PI), '#a7b0a3', [2.35, 0.76, 0.31], [0, 0, 0], 'metal');
    for (const x of [2.04, 2.66]) {
      box([0.13, 0.28, 0.21], '#34423c', [x, 0.66, 0.31], [0, 0, x < 2.35 ? 0.1 : -0.1], 'plastic', 0.052);
      box([0.045, 0.23, 0.17], '#1f2c26', [x < 2.35 ? x + 0.06 : x - 0.06, 0.66, 0.31], [0, 0, 0], 'matte', 0.018);
    }
    for (let i = 0; i < 3; i++) {
      box([0.65, 0.065, 0.58], '#aab6b8', [1.64, 0.288 + i * 0.068, 0.30], [0, i % 2 ? -0.055 : 0.035, 0], 'plastic', 0.004);
      box([0.59, 0.037, 0.006], ['#607d74', '#d1c6a5', '#525f69'][i], [1.64, 0.288 + i * 0.068, 0.595]);
    }

    // On top: a slatted crate of records and a vase of dried stems.
    const crate: Vector = [-2.3, TOP_Y, 0.18];
    box([0.56, 0.03, 0.56], '#94704a', [crate[0], crate[1] + 0.015, crate[2]], [0, 0, 0], 'matte', 0.006);
    for (const side of [-1, 1]) {
      box([0.03, 0.3, 0.56], '#a98656', [crate[0] + side * 0.265, crate[1] + 0.15, crate[2]], [0, 0, 0], 'matte', 0.006);
      for (const y of [0.07, 0.2]) box([0.56, 0.08, 0.03], '#a98656', [crate[0], crate[1] + y, crate[2] + side * 0.265], [0, 0, 0], 'matte', 0.006);
    }
    const sleeves = ['#c4573f', '#e3d6b4', '#2f4d5c', '#d9a441', '#6d7f5a', '#1f2326', '#b7c3c4', '#7d4b5f', '#e9e2d0'];
    sleeves.forEach((color, i) => box([0.47, 0.47, 0.014], color, [crate[0] + (i % 2 ? 0.006 : -0.006), crate[1] + 0.26, crate[2] - 0.2 + i * 0.05], [-0.16 + i * 0.012, 0, (i % 3 - 1) * 0.015]));
    add(new THREE.CylinderGeometry(0.07, 0.115, 0.32, 28), '#c8b79a', [2.5, TOP_Y + 0.16, 0.12], [0, 0, 0], 'plastic');
    add(new THREE.TorusGeometry(0.07, 0.012, 8, 28), '#c8b79a', [2.5, TOP_Y + 0.32, 0.12], [Math.PI / 2, 0, 0], 'plastic');
    for (let i = 0; i < 5; i++) {
      const angle = i * 1.3 - 2.6, lean = 0.12 + (i % 3) * 0.06;
      const tip = new THREE.Vector3(2.5 + Math.sin(angle) * lean * 2.2, TOP_Y + 0.85 + (i % 2) * 0.16, 0.12 + Math.cos(angle) * lean);
      const stem = new THREE.CatmullRomCurve3([new THREE.Vector3(2.5, TOP_Y + 0.2, 0.12), new THREE.Vector3(2.5 + Math.sin(angle) * lean * 0.6, TOP_Y + 0.55, 0.12 + Math.cos(angle) * lean * 0.4), tip]);
      add(new THREE.TubeGeometry(stem, 10, 0.006, 4, false), '#8d7a52', [0, 0, 0]);
      add(new THREE.SphereGeometry(1, 8, 6).scale(0.03, 0.065, 0.03), i % 2 ? '#c9ab72' : '#b49158', tip.toArray() as Vector, [0, 0, Math.sin(angle) * 0.3]);
    }
  }
  return (Object.keys(batches) as Finish[]).filter(finish => batches[finish].length).map(finish => {
    const geometry = mergeGeometries(batches[finish])!;
    batches[finish].forEach(part => part.dispose());
    return { finish, geometry };
  });
}

export default function MediaDressing({ type }: { type: 'film' | 'music' }) {
  const parts = useMemo(() => makeProps(type), [type]);
  useEffect(() => () => parts.forEach(part => part.geometry.dispose()), [parts]);
  return <group name={`${type}-decorations`}>{parts.map(({ finish, geometry }) => <mesh key={finish} geometry={geometry} castShadow receiveShadow raycast={() => {}}>
    <meshStandardMaterial vertexColors roughness={finish === 'metal' ? 0.45 : finish === 'plastic' ? 0.32 : 0.84} metalness={finish === 'metal' ? 0.45 : 0} />
  </mesh>)}</group>;
}

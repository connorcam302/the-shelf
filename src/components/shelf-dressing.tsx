import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { clockHandAngles } from '@/lib/shelf-details';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Vector = [number, number, number];
type Finish = 'matte' | 'plastic' | 'metal';
type Part = 'still' | 'topBook' | 'controller' | 'foliage';
type HoveredProp = 'books' | 'controller' | 'plant' | null;
// Hung above the armchair's arm, so the dial stays clear of the seating corner.
const CLOCK_X = 3.96;
const CLOCK_Y = 3.36;
const PIVOTS: Record<Part, Vector> = {
  still: [0, 0, 0], topBook: [2.64, 2.364, 0.2],
  controller: [2.63, 2.364, 0.22], foliage: [2.70, 0.627, 0.23],
};

/** Bake geometry by material and moving part. Shared finishes keep the bounded
 * hover interactions inexpensive; there is no callback per leaf or button. */
function makeDressing() {
  const batches: Record<Part, Record<Finish, THREE.BufferGeometry[]>> = {
    still: { matte: [], plastic: [], metal: [] },
    topBook: { matte: [], plastic: [], metal: [] },
    controller: { matte: [], plastic: [], metal: [] },
    foliage: { matte: [], plastic: [], metal: [] },
  };
  let part: Part = 'still';
  const transform = new THREE.Object3D();
  function add(geometry: THREE.BufferGeometry, color: string, position: Vector, rotation: Vector = [0, 0, 0], scale: Vector = [1, 1, 1], finish: Finish = 'matte') {
    transform.position.set(...position);
    transform.rotation.set(...rotation);
    transform.scale.set(...scale);
    transform.updateMatrix();
    const baked = geometry.index ? geometry.toNonIndexed() : geometry;
    if (baked !== geometry) geometry.dispose();
    baked.applyMatrix4(transform.matrix);
    // All primitives share the same attributes before merging.
    baked.deleteAttribute('uv');
    const tint = new THREE.Color(color);
    const colors = new Float32Array(baked.getAttribute('position').count * 3);
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i);
    baked.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    batches[part][finish].push(baked);
  }
  const box = (size: Vector, color: string, position: Vector, rotation: Vector = [0, 0, 0], radius = 0) =>
    add(radius ? new RoundedBoxGeometry(...size, 1, radius) : new THREE.BoxGeometry(...size), color, position, rotation);
  const cylinder = (top: number, bottom: number, height: number, color: string, position: Vector, finish: Finish = 'matte', rotation: Vector = [0, 0, 0]) =>
    add(new THREE.CylinderGeometry(top, bottom, height, 16), color, position, rotation, [1, 1, 1], finish);
  const tube = (points: Vector[], radius: number, color: string) =>
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), 16, radius, 5, false), color, [0, 0, 0]);

  // Fine cabinet lips, inset backing seams, and slotted brass screw heads.
  for (const y of [0.18, 1.94, 3.69]) {
    box([6.35, 0.019, 0.018], '#986a45', [0, y + 0.044, 0.813]);
    box([6.35, 0.014, 0.016], '#51321f', [0, y - 0.045, 0.807]);
    for (const x of [-3.255, 3.255]) {
      cylinder(0.021, 0.021, 0.009, '#b59a69', [x, y, 0.811], 'metal', [Math.PI / 2, 0, 0]);
      box([0.022, 0.004, 0.002], '#5c4b32', [x, y, 0.818], [0, 0, x < 0 ? 0.45 : -0.4]);
    }
  }
  for (const x of [-2.2, -1.1, 0, 1.1, 2.2]) {
    box([0.012, 3.42, 0.005], '#65432d', [x, 1.88, -0.315]);
    box([0.007, 3.42, 0.005], '#8e6342', [x + 0.013, 1.88, -0.313]);
  }
  for (const x of [-3.13, 3.13]) {
    for (const y of [0.11, 1.87]) box([0.07, 0.055, 0.52], '#63452e', [x, y, 0.07]);
  }

  // Slightly misaligned clothbound books: boards, page blocks, ridged page edges.
  const books = [
    { color: '#657465', y: 2.077, angle: -0.07, width: 0.84 },
    { color: '#ac7960', y: 2.196, angle: 0.04, width: 0.78 },
    { color: '#b7a079', y: 2.309, angle: -0.04, width: 0.81 },
  ];
  for (const [index, { color, y, angle, width }] of books.entries()) {
    part = index === books.length - 1 ? 'topBook' : 'still';
    box([width - 0.04, 0.077, 0.45], '#d8cdb5', [2.64, y, 0.2], [0, angle, 0]);
    for (const offset of [-0.047, 0.047]) box([width, 0.017, 0.49], color, [2.64, y + offset, 0.2], [0, angle, 0], 0.006);
    box([0.027, 0.11, 0.48], color, [2.64 - width / 2 + 0.012, y, 0.2], [0, angle, 0], 0.006);
    for (const offset of [-0.023, -0.008, 0.009, 0.025]) box([width - 0.09, 0.003, 0.006], '#b8aa90', [2.64, y + offset, 0.432], [0, angle, 0]);
  }
  box([0.065, 0.006, 0.27], '#a85741', [2.8, 2.273, 0.4], [0, -0.04, 0]);
  box([0.065, 0.14, 0.007], '#a85741', [2.798, 2.206, 0.534], [0.07, 0, 0]);

  part = 'controller';
  // DualSense silhouette, built in its face plane then rested on the books.
  // The curved, two-tone shell is a single extrusion rather than boxy grips.
  const controllerMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(2.63, 2.625, 0.22),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.6, -0.08, 0)),
    new THREE.Vector3(0.92, 0.92, 0.92),
  );
  function controllerPart(geometry: THREE.BufferGeometry, color: string, position: Vector, rotation: Vector = [0, 0, 0], finish: Finish = 'matte') {
    const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...position), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)), new THREE.Vector3(1, 1, 1));
    geometry.applyMatrix4(matrix).applyMatrix4(controllerMatrix);
    add(geometry, color, [0, 0, 0], [0, 0, 0], [1, 1, 1], finish);
  }
  function extrude(shape: THREE.Shape, depth: number, bevel: number) {
    return new THREE.ExtrudeGeometry(shape, { depth, steps: 1, curveSegments: 8,
      bevelEnabled: true, bevelSegments: 2, bevelSize: bevel, bevelThickness: bevel }).translate(0, 0, -depth / 2);
  }
  const shell = new THREE.Shape();
  shell.moveTo(-0.38, 0.15);
  shell.bezierCurveTo(-0.32, 0.235, -0.2, 0.235, -0.115, 0.218);
  shell.quadraticCurveTo(0, 0.242, 0.115, 0.218);
  shell.bezierCurveTo(0.2, 0.235, 0.32, 0.235, 0.38, 0.15);
  shell.bezierCurveTo(0.43, 0.025, 0.478, -0.21, 0.39, -0.26);
  shell.bezierCurveTo(0.323, -0.285, 0.285, -0.13, 0.207, -0.112);
  shell.quadraticCurveTo(0, -0.085, -0.207, -0.112);
  shell.bezierCurveTo(-0.285, -0.13, -0.323, -0.285, -0.39, -0.26);
  shell.bezierCurveTo(-0.478, -0.21, -0.43, 0.025, -0.38, 0.15);
  controllerPart(extrude(shell, 0.095, 0.024), '#e9eeee', [0, 0, 0]);
  const centre = new THREE.Shape();
  centre.moveTo(-0.166, 0.205);
  centre.lineTo(0.166, 0.205);
  centre.quadraticCurveTo(0.14, 0.055, 0.215, -0.04);
  centre.quadraticCurveTo(0.245, -0.10, 0.304, -0.21);
  centre.quadraticCurveTo(0.265, -0.215, 0.195, -0.107);
  centre.quadraticCurveTo(0, -0.087, -0.195, -0.107);
  centre.quadraticCurveTo(-0.265, -0.215, -0.304, -0.21);
  centre.quadraticCurveTo(-0.245, -0.1, -0.215, -0.04);
  centre.quadraticCurveTo(-0.14, 0.055, -0.166, 0.205);
  controllerPart(extrude(centre, 0.007, 0.003), '#232a30', [0, 0, 0.066]);
  controllerPart(new RoundedBoxGeometry(0.344, 0.153, 0.009, 2, 0.018), '#719cab', [0, 0.14, 0.074]);
  controllerPart(new RoundedBoxGeometry(0.328, 0.147, 0.012, 2, 0.017), '#e1e7e8', [0, 0.144, 0.081]);
  for (const side of [-1, 1]) {
    // Black triggers, symmetric stick wells, stems, and rubber caps.
    controllerPart(new RoundedBoxGeometry(0.155, 0.055, 0.09, 2, 0.017), '#252c30', [side * 0.277, 0.211, -0.026]);
    controllerPart(new THREE.CylinderGeometry(0.061, 0.061, 0.012, 16), '#171e24', [side * 0.112, -0.035, 0.081], [Math.PI / 2, 0, 0]);
    controllerPart(new THREE.CylinderGeometry(0.029, 0.034, 0.044, 12), '#363d41', [side * 0.112, -0.035, 0.107], [Math.PI / 2, 0, 0]);
    controllerPart(new THREE.CylinderGeometry(0.047, 0.047, 0.015, 16), '#31383d', [side * 0.112, -0.035, 0.137], [Math.PI / 2, 0, 0]);
    controllerPart(new THREE.TorusGeometry(0.038, 0.004, 5, 16), '#535b60', [side * 0.112, -0.035, 0.147]);
    controllerPart(new RoundedBoxGeometry(0.012, 0.027, 0.009, 1, 0.004), '#a2acae', [side * 0.19, 0.139, 0.073]);
  }
  // Four separated directional buttons, with the DualSense's monochrome face buttons.
  for (const [x, y, w, h] of [[-0.278, 0.134, 0.028, 0.035], [-0.278, 0.058, 0.028, 0.035], [-0.316, 0.096, 0.035, 0.028], [-0.24, 0.096, 0.035, 0.028]]) {
    controllerPart(new RoundedBoxGeometry(w, h, 0.012, 1, 0.005), '#a3afb4', [x, y, 0.077], [0, 0, 0], 'plastic');
  }
  const symbolLine = (points: Vector[], closed = false) => {
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)), closed, 'centripetal', 0);
    controllerPart(new THREE.TubeGeometry(curve, points.length * 2, 0.0018, 4, closed), '#75858c', [0, 0, 0]);
  };
  for (const [x, y] of [[0.278, 0.153], [0.329, 0.102], [0.227, 0.102], [0.278, 0.051]]) {
    controllerPart(new THREE.CylinderGeometry(0.022, 0.023, 0.012, 12), '#c4cfd3', [x, y, 0.077], [Math.PI / 2, 0, 0], 'plastic');
  }
  symbolLine([[0.278, 0.166, 0.085], [0.266, 0.146, 0.085], [0.29, 0.146, 0.085]], true);
  controllerPart(new THREE.TorusGeometry(0.011, 0.0018, 4, 12), '#75858c', [0.329, 0.102, 0.085]);
  symbolLine([[0.217, 0.112, 0.085], [0.237, 0.112, 0.085], [0.237, 0.092, 0.085], [0.217, 0.092, 0.085]], true);
  symbolLine([[0.27, 0.059, 0.085], [0.286, 0.043, 0.085]]);
  symbolLine([[0.27, 0.043, 0.085], [0.286, 0.059, 0.085]]);
  for (const x of [-0.027, -0.009, 0.009, 0.027]) {
    for (const y of [0.033, 0.049]) controllerPart(new THREE.CircleGeometry(0.0033, 6), '#0e151b', [x, y, 0.074]);
  }
  controllerPart(new RoundedBoxGeometry(0.022, 0.025, 0.006, 1, 0.004), '#7f8b91', [0, -0.017, 0.076]);
  controllerPart(new RoundedBoxGeometry(0.037, 0.008, 0.005, 1, 0.003), '#a3b0b5', [0, -0.063, 0.076]);

  part = 'still';
  // The whole plant fits the lower bay: shelf top .255, inner side x=3.18,
  // rear panel z=-.32, front edge z=.805. No vine crosses a plank or side.
  const plantX = 2.70;
  const plantZ = 0.23;
  const shelfTop = 0.255;
  cylinder(0.257, 0.239, 0.036, '#9b654b', [plantX, shelfTop + 0.019, plantZ]);
  cylinder(0.225, 0.163, 0.32, '#b57c60', [plantX, shelfTop + 0.198, plantZ]);
  cylinder(0.237, 0.232, 0.052, '#bd8568', [plantX, shelfTop + 0.348, plantZ]);
  cylinder(0.213, 0.213, 0.007, '#4b4030', [plantX, shelfTop + 0.374, plantZ]);
  part = 'foliage';
  for (let i = 0; i < 11; i++) {
    const angle = i * 2.4;
    const reach = 0.10 + (i % 3) * 0.03;
    const x = plantX + Math.cos(angle) * reach;
    const z = plantZ + Math.sin(angle) * reach;
    const y = 0.85 + (i % 4) * 0.077;
    tube([[plantX, 0.627, plantZ], [plantX + (x - plantX) * 0.4, y - 0.13, plantZ + (z - plantZ) * 0.4], [x, y, z]], 0.009, '#596448');
    add(new THREE.SphereGeometry(1, 10, 6), i % 3 === 0 ? '#798455' : i % 3 === 1 ? '#5e714c' : '#879061', [x, y + 0.055, z], [0.25, -angle, -0.36], [0.086, 0.18, 0.024]);
  }

  part = 'still';
  // On the cabinet top: two board games laid flat and a small fabric speaker.
  const top = 3.765;
  box([1.16, 0.14, 0.8], '#a8493b', [-2.25, top + 0.07, 0.14], [0, 0.05, 0], 0.012);
  box([1.165, 0.03, 0.805], '#e5d8bd', [-2.25, top + 0.115, 0.14], [0, 0.05, 0]);
  box([0.94, 0.11, 0.64], '#3f5d6e', [-2.18, top + 0.195, 0.12], [0, -0.09, 0], 0.01);
  box([0.945, 0.025, 0.645], '#d9a441', [-2.18, top + 0.232, 0.12], [0, -0.09, 0]);
  box([0.38, 0.48, 0.34], '#3b3f3c', [2.45, top + 0.24, 0.1], [0, -0.12, 0], 0.03);
  box([0.33, 0.43, 0.012], '#5d615a', [2.43, top + 0.24, 0.268], [0, -0.12, 0], 0.01);
  cylinder(0.105, 0.105, 0.012, '#2a2d2b', [2.429, top + 0.19, 0.276], 'matte', [Math.PI / 2, 0, 0.12]);
  cylinder(0.04, 0.04, 0.012, '#9b8f73', [2.429, top + 0.37, 0.276], 'metal', [Math.PI / 2, 0, 0.12]);

  // Wall-mounted frame and picture cord. The print itself shares the shelf's
  // randomly chosen box artwork; the mount is offset in front of the shadow plane.
  const frameRotation: Vector = [0, 0, -0.055];
  box([0.98, 1.43, 0.065], '#675340', [-4.20, 1.95, -0.52], frameRotation, 0.012);
  box([0.875, 1.325, 0.012], '#e0d6bf', [-4.20, 1.95, -0.481], frameRotation);
  tube([[-4.47, 2.62, -0.54], [-4.20, 2.86, -0.548], [-3.96, 2.65, -0.54]], 0.007, '#8e7b5e');
  cylinder(0.023, 0.023, 0.015, '#ab9366', [-4.20, 2.86, -0.532], 'metal', [Math.PI / 2, 0, 0]);

  // The dial remains static; only the two lightweight hands update each minute.
  add(new THREE.CylinderGeometry(0.39, 0.39, 0.07, 48), '#556656', [CLOCK_X, CLOCK_Y, -0.515], [Math.PI / 2, 0, 0]);
  add(new THREE.CircleGeometry(0.343, 48), '#e1dac5', [CLOCK_X, CLOCK_Y, -0.477]);
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6;
    box([0.012, i % 3 === 0 ? 0.05 : 0.032, 0.004], '#7a826d', [CLOCK_X + Math.sin(angle) * 0.295, CLOCK_Y + Math.cos(angle) * 0.295, -0.473], [0, 0, -angle]);
  }
  cylinder(0.022, 0.022, 0.012, '#b29a6b', [CLOCK_X, CLOCK_Y, -0.442], 'metal', [Math.PI / 2, 0, 0]);

  const materials: Record<Finish, THREE.MeshStandardMaterial> = {
    matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }),
    plastic: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36 }),
    metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.55 }),
  };
  const group = new THREE.Group();
  const parts = {} as Record<Part, THREE.Group>;
  for (const name of Object.keys(batches) as Part[]) {
    const partGroup = new THREE.Group();
    const pivot = PIVOTS[name];
    partGroup.name = `shelf-${name}`;
    partGroup.position.set(...pivot);
    for (const finish of Object.keys(materials) as Finish[]) {
      const pieces = batches[name][finish];
      if (!pieces.length) continue;
      const geometry = mergeGeometries(pieces);
      pieces.forEach(piece => piece.dispose());
      if (!geometry) continue;
      geometry.translate(-pivot[0], -pivot[1], -pivot[2]);
      const mesh = new THREE.Mesh(geometry, materials[finish]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Fixed proxy bounds handle hover, so moving geometry cannot retrigger it.
      mesh.raycast = () => {};
      partGroup.add(mesh);
    }
    parts[name] = partGroup;
    group.add(partGroup);
  }
  return { group, parts, dispose: () => {
    group.traverse(child => { if (child instanceof THREE.Mesh) child.geometry.dispose(); });
    Object.values(materials).forEach(material => material.dispose());
  } };
}

function ClockHands() {
  const hour = useRef<THREE.Group>(null);
  const minute = useRef<THREE.Group>(null);
  const { gl, invalidate } = useThree();
  const material = useMemo(() => new THREE.MeshStandardMaterial({ color: '#435a4e', roughness: 0.88 }), []);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let visible = true;
    const update = () => {
      clearTimeout(timer);
      if (document.hidden || !visible) return;
      const now = new Date();
      const angles = clockHandAngles(now);
      if (hour.current) hour.current.rotation.z = angles.hour;
      if (minute.current) minute.current.rotation.z = angles.minute;
      gl.domElement.dataset.clockTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      invalidate();
      // Re-read local time at the boundary: no accumulated interval drift,
      // background work, or perpetual frame loop for a two-handed clock.
      timer = setTimeout(update, 60_000 - (Date.now() % 60_000) + 5);
    };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); });
    observer.observe(gl.domElement);
    document.addEventListener('visibilitychange', update);
    update();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
      delete gl.domElement.dataset.clockTime;
    };
  }, [gl, invalidate]);
  return <>
    <group ref={hour} position={[CLOCK_X, CLOCK_Y, -0.465]}>
      <mesh position={[0, 0.092, 0]} material={material} raycast={() => {}}><boxGeometry args={[0.023, 0.20, 0.009]} /></mesh>
    </group>
    <group ref={minute} position={[CLOCK_X, CLOCK_Y, -0.452]}>
      <mesh position={[0, 0.126, 0]} material={material} raycast={() => {}}><boxGeometry args={[0.014, 0.27, 0.009]} /></mesh>
    </group>
  </>;
}

export default memo(function ShelfDressing({ interactive = true }: { interactive?: boolean }) {
  const dressing = useMemo(makeDressing, []);
  const { gl, invalidate } = useThree();
  const hovered = useRef<HoveredProp>(null);
  const reducedMotion = useRef(false);
  const amount = useRef({ books: 0, controller: 0, plant: 0 });
  useEffect(() => () => dressing.dispose(), [dressing]);

  const clearHover = () => {
    hovered.current = null;
    delete gl.domElement.dataset.hoveredProp;
    if (!document.hidden) invalidate();
  };
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const reset = () => {
      reducedMotion.current = media.matches;
      clearHover();
    };
    reset();
    media.addEventListener('change', reset);
    document.addEventListener('visibilitychange', reset);
    window.addEventListener('blur', reset);
    gl.domElement.addEventListener('pointerleave', reset);
    return () => {
      media.removeEventListener('change', reset);
      document.removeEventListener('visibilitychange', reset);
      window.removeEventListener('blur', reset);
      gl.domElement.removeEventListener('pointerleave', reset);
      delete gl.domElement.dataset.hoveredProp;
    };
  }, [gl, invalidate]);
  useEffect(() => { if (!interactive) clearHover(); }, [interactive]);

  useFrame((_, delta) => {
    if (document.hidden) return;
    const factor = reducedMotion.current ? 1 : 1 - Math.exp(-Math.min(delta, 0.05) * 14);
    let moving = false;
    for (const key of Object.keys(amount.current) as (keyof typeof amount.current)[]) {
      const target = interactive && !reducedMotion.current && hovered.current === key ? 1 : 0;
      const previous = amount.current[key];
      const next = THREE.MathUtils.lerp(previous, target, factor);
      amount.current[key] = Math.abs(next - target) < 0.001 ? target : next;
      moving ||= previous !== amount.current[key];
    }
    if (!moving) return;
    const { parts } = dressing;
    const { books, controller, plant } = amount.current;
    parts.topBook.position.z = PIVOTS.topBook[2] + books * 0.035;
    parts.controller.position.z = PIVOTS.controller[2] + books * 0.035;
    parts.controller.position.y = PIVOTS.controller[1] + controller * 0.022;
    parts.controller.rotation.x = -controller * 0.055;
    parts.foliage.rotation.z = plant * 0.035;
    gl.shadowMap.needsUpdate = true;
    invalidate();
  });

  const enter = (name: Exclude<HoveredProp, null>, event: ThreeEvent<PointerEvent>) => {
    if (!interactive || reducedMotion.current || event.pointerType === 'touch') return;
    event.stopPropagation();
    hovered.current = name;
    gl.domElement.dataset.hoveredProp = name;
    invalidate();
  };
  const proxy = (name: Exclude<HoveredProp, null>, position: Vector, size: Vector) =>
    <mesh name={`hover-${name}`} visible={false} position={position} onPointerOver={event => enter(name, event)} onPointerOut={clearHover}>
      <boxGeometry args={size} />
    </mesh>;

  return <>
    <primitive object={dressing.group} dispose={null} />
    <ClockHands />
    {proxy('controller', [2.63, 2.635, 0.23], [0.90, 0.54, 0.48])}
    {proxy('books', [2.64, 2.18, 0.26], [0.92, 0.34, 0.56])}
    {proxy('plant', [2.70, 0.79, 0.23], [0.55, 1.07, 0.53])}
  </>;
});

import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clockHandAngles } from '@/lib/shelf-details';

/** A 30 cm wall clock, about 2.6 units across; its face stands FACE_Z off the wall. */
const SCALE = 3.3;
const RIM_DEPTH = 0.23;
const FACE_Z = RIM_DEPTH + 0.003;

type Vector = [number, number, number];

/** The dial: everything that doesn't move, baked into one geometry per finish. */
function makeDial() {
  const k = SCALE;
  const transform = new THREE.Object3D();
  const bake = (geometry: THREE.BufferGeometry, colour: string, position: Vector, rotation: Vector = [0, 0, 0]) => {
    transform.position.set(...position);
    transform.rotation.set(...rotation);
    transform.updateMatrix();
    const baked = geometry.index ? geometry.toNonIndexed() : geometry;
    if (baked !== geometry) geometry.dispose();
    baked.applyMatrix4(transform.matrix);
    for (const name of Object.keys(baked.attributes)) if (name !== 'position' && name !== 'normal') baked.deleteAttribute(name);
    const tone = new THREE.Color(colour);
    const colours = new Float32Array(baked.attributes.position.count * 3);
    for (let i = 0; i < colours.length; i += 3) { colours[i] = tone.r; colours[i + 1] = tone.g; colours[i + 2] = tone.b; }
    baked.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    return baked;
  };
  const face = [bake(new THREE.CircleGeometry(0.343 * k, 48), '#e1dac5', [0, 0, FACE_Z])];
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6;
    face.push(bake(new THREE.BoxGeometry(0.012 * k, (i % 3 === 0 ? 0.05 : 0.032) * k, 0.004), '#7a826d',
      [Math.sin(angle) * 0.295 * k, Math.cos(angle) * 0.295 * k, FACE_Z + 0.004], [0, 0, -angle]));
  }
  const dial = mergeGeometries(face)!;
  face.forEach(piece => piece.dispose());
  const rim = new THREE.CylinderGeometry(0.39 * k, 0.39 * k, RIM_DEPTH, 48).rotateX(Math.PI / 2).translate(0, 0, RIM_DEPTH / 2);
  const pin = new THREE.CylinderGeometry(0.022 * k, 0.022 * k, 0.012, 16).rotateX(Math.PI / 2).translate(0, 0, FACE_Z + 0.035);
  return { dial, rim, pin };
}

/**
 * Keeps the hands on local time. Re-reads the time at each minute boundary, and when the tab or
 * canvas comes back into view: no drift, no background work, and no frame loop for two hands.
 */
function useClockHands(hour: RefObject<THREE.Group | null>, minute: RefObject<THREE.Group | null>) {
  const { gl, invalidate } = useThree();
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
  }, [gl, invalidate, hour, minute]);
}

/** A wall clock hung with its back against the wall at `position`, facing along `rotationY`. */
export default function WallClock({ position, rotationY, colour }: { position: Vector; rotationY: number; colour: string }) {
  const parts = useMemo(makeDial, []);
  useEffect(() => () => { parts.dial.dispose(); parts.rim.dispose(); parts.pin.dispose(); }, [parts]);
  const hour = useRef<THREE.Group>(null);
  const minute = useRef<THREE.Group>(null);
  useClockHands(hour, minute);
  return <group position={position} rotation={[0, rotationY, 0]} name="wall-clock">
    <mesh geometry={parts.rim} castShadow receiveShadow raycast={() => {}}><meshStandardMaterial color={colour} roughness={0.88} /></mesh>
    <mesh geometry={parts.dial} receiveShadow raycast={() => {}}><meshStandardMaterial vertexColors roughness={0.88} /></mesh>
    <mesh geometry={parts.pin} castShadow raycast={() => {}}><meshStandardMaterial color="#b29a6b" roughness={0.48} metalness={0.55} /></mesh>
    <group ref={hour} position={[0, 0, FACE_Z + 0.012]}>
      <mesh position={[0, 0.092 * SCALE, 0]} castShadow raycast={() => {}}><boxGeometry args={[0.023 * SCALE, 0.20 * SCALE, 0.009]} /><meshStandardMaterial color="#435a4e" roughness={0.88} /></mesh>
    </group>
    <group ref={minute} position={[0, 0, FACE_Z + 0.025]}>
      <mesh position={[0, 0.126 * SCALE, 0]} castShadow raycast={() => {}}><boxGeometry args={[0.014 * SCALE, 0.27 * SCALE, 0.009]} /><meshStandardMaterial color="#435a4e" roughness={0.88} /></mesh>
    </group>
  </group>;
}

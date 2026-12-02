import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { currentHours, daylightAt, type Daylight } from '@/lib/daylight';
import { Landing } from './room-intro';

type Vector = [number, number, number];
const noRaycast = () => {};

/**
 * The room's light for the viewer's local time, re-read on each minute
 * boundary like the wall clock: no frame loop, and nothing while hidden.
 */
export function useDaylight(): Daylight {
  const [hours, setHours] = useState(currentHours);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      setHours(currentHours());
      timer = setTimeout(update, 60_000 - (Date.now() % 60_000) + 5);
    };
    document.addEventListener('visibilitychange', update);
    update();
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  return useMemo(() => daylightAt(hours), [hours]);
}

/**
 * A procedural room probe gives metals, jewel-case plastic and the cover sleeve
 * something to reflect. It is prefiltered once; nothing here keeps the
 * on-demand frame loop running.
 */
export function SceneEnvironment({ intensity = 0.55 }: { intensity?: number }) {
  const { gl, scene, invalidate } = useThree();
  const environment = useMemo(() => {
    const generator = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = generator.fromScene(room, 0.04);
    room.traverse(child => { if (child instanceof THREE.Mesh) { child.geometry.dispose(); (child.material as THREE.Material).dispose(); } });
    generator.dispose();
    return target;
  }, [gl]);
  useEffect(() => {
    const previous = scene.environment;
    const previousIntensity = scene.environmentIntensity;
    scene.environment = environment.texture;
    scene.environmentIntensity = intensity;
    gl.shadowMap.needsUpdate = true;
    invalidate();
    return () => { scene.environment = previous; scene.environmentIntensity = previousIntensity; };
  }, [scene, environment, intensity, gl, invalidate]);
  useEffect(() => () => environment.dispose(), [environment]);
  return null;
}

function canvasTexture(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  draw(canvas.getContext('2d')!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** A soft rounded-rectangle falloff; per-pixel, so no reliance on canvas filters. */
function softRectTexture(feather = 0.42, light = false) {
  const size = 128;
  return canvasTexture(size, size, context => {
    const image = context.createImageData(size, size);
    for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
      const u = Math.abs(px / (size - 1) * 2 - 1) - (1 - feather);
      const v = Math.abs(py / (size - 1) * 2 - 1) - (1 - feather);
      const distance = Math.hypot(Math.max(u, 0), Math.max(v, 0)) + Math.min(Math.max(u, v), 0);
      const alpha = 1 - smoothstep(-feather, feather, distance);
      const index = (py * size + px) * 4;
      // Light patches need white texels to tint; shadows only use the alpha.
      if (light) image.data[index] = image.data[index + 1] = image.data[index + 2] = 255;
      image.data[index + 3] = Math.round(alpha * alpha * 255);
    }
    context.putImageData(image, 0, 0);
  });
}

function radialTexture(stops: [number, string][]) {
  return canvasTexture(256, 256, context => {
    const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128);
    for (const [offset, color] of stops) gradient.addColorStop(offset, color);
    context.fillStyle = gradient;
    context.fillRect(0, 0, 256, 256);
  });
}

/** Black, vertically fading strip; transparent at the top of the texture. */
function verticalFadeTexture() {
  return canvasTexture(4, 128, context => {
    const gradient = context.createLinearGradient(0, 0, 0, 128);
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(0.65, 'rgba(0,0,0,0.35)');
    gradient.addColorStop(1, 'rgba(0,0,0,1)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 4, 128);
  });
}

// Interior faces of every cabinet, in unit-local coordinates (see ShelfUnit).
const INNER_X = 3.18;
const BACK_Z = -0.32;
const FRONT_Z = 0.805;
const BAYS: [number, number][] = [[0.255, 1.865], [2.015, 3.615]];
const BAY_BOTTOM = BAYS[0][0];
const BAY_TOP = BAYS[1][1];

/**
 * Baked ambient occlusion for one cabinet: the underside of each plank darkens
 * the bay's back panel, corners collect shade, and planks darken where they
 * meet the backing. Directional shadows alone leave the bays evenly lit.
 */
export function CabinetOcclusion() {
  const textures = useMemo(() => {
    const height = BAY_TOP - BAY_BOTTOM;
    const width = INNER_X * 2;
    const back = canvasTexture(256, 512, context => {
      const toY = (y: number) => (BAY_TOP - y) / height * 512;
      const toX = (x: number) => (x + INNER_X) / width * 256;
      const band = (x0: number, y0: number, x1: number, y1: number, alpha: number, rect: [number, number, number, number]) => {
        const gradient = context.createLinearGradient(x0, y0, x1, y1);
        gradient.addColorStop(0, `rgba(0,0,0,${alpha})`);
        gradient.addColorStop(0.45, `rgba(0,0,0,${alpha * 0.35})`);
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        context.fillStyle = gradient;
        context.fillRect(...rect);
      };
      for (const [bottom, top] of BAYS) {
        const yTop = toY(top), yBottom = toY(bottom), bayHeight = yBottom - yTop;
        // Shade cast down the back panel by the plank above.
        band(0, yTop, 0, toY(top - 0.7), 0.5, [0, yTop, 256, bayHeight]);
        // Contact shade where the panel meets the plank below.
        band(0, yBottom, 0, toY(bottom + 0.28), 0.28, [0, yTop, 256, bayHeight]);
        // Both side panels.
        const edge = toX(-INNER_X + 0.42) - toX(-INNER_X);
        band(0, 0, edge, 0, 0.3, [0, yTop, edge, bayHeight]);
        band(256, 0, 256 - edge, 0, 0.3, [256 - edge, yTop, edge, bayHeight]);
      }
    });
    const side = canvasTexture(128, 4, context => {
      const gradient = context.createLinearGradient(0, 0, 128, 0);
      gradient.addColorStop(0, 'rgba(0,0,0,0.38)');
      gradient.addColorStop(0.5, 'rgba(0,0,0,0.1)');
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 128, 4);
    });
    return { back, side, plank: verticalFadeTexture() };
  }, []);
  useEffect(() => () => Object.values(textures).forEach(texture => texture.dispose()), [textures]);

  const material = (map: THREE.Texture, opacity = 1) =>
    <meshBasicMaterial map={map} color="#1d140c" transparent opacity={opacity} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />;
  const depth = FRONT_Z - BACK_Z;
  return <group name="cabinet-occlusion">
    <mesh position={[0, (BAY_TOP + BAY_BOTTOM) / 2, BACK_Z + 0.012]} raycast={noRaycast}>
      <planeGeometry args={[INNER_X * 2, BAY_TOP - BAY_BOTTOM]} />{material(textures.back)}
    </mesh>
    {[-1, 1].map(side => <mesh key={side} position={[side * (INNER_X - 0.003), (BAY_TOP + BAY_BOTTOM) / 2, BACK_Z + depth / 2]}
      rotation={[0, -side * Math.PI / 2, 0]} scale={[side, 1, 1]} raycast={noRaycast}>
      <planeGeometry args={[depth, BAY_TOP - BAY_BOTTOM]} />{material(textures.side)}
    </mesh>)}
    {/* Texture top is clear; turned so the opaque end meets the back panel. */}
    {BAYS.map(([bottom]) => <mesh key={bottom} position={[0, bottom + 0.003, BACK_Z + 0.3]} rotation={[-Math.PI / 2, 0, Math.PI]} raycast={noRaycast}>
      <planeGeometry args={[INNER_X * 2, 0.6]} />{material(textures.plank, 0.32)}
    </mesh>)}
  </group>;
}

/** Soft occlusion where furniture meets the floor, window light and the lamp's warm glow. */
export function RoomAtmosphere({ cabinets, floorY, lamps, contacts, wallSpans, sun, daylight }: {
  cabinets: number[];
  floorY: number;
  /** Centres of the lit lamp shades; a room may have none. */
  lamps: Vector[];
  /** Turned with their piece, about the vertical axis. */
  contacts: { position: [number, number]; size: [number, number]; opacity?: number; lift?: number; turn?: number }[];
  /** Stretches of back wall (x ranges) that meet the floor; the doorway is left out. */
  wallSpans: [number, number][];
  /** Where daylight from the window falls on the floor; `shade` (0–1) is how far the curtains are drawn. */
  sun?: { position: [number, number]; size: [number, number]; shade?: RefObject<number> };
  daylight: Daylight;
}) {
  const textures = useMemo(() => ({
    contact: softRectTexture(),
    patch: softRectTexture(0.5, true),
    glow: radialTexture([[0, 'rgba(255,214,150,1)'], [0.25, 'rgba(255,200,130,0.55)'], [0.6, 'rgba(255,190,120,0.14)'], [1, 'rgba(255,190,120,0)']]),
    base: verticalFadeTexture(),
  }), []);
  useEffect(() => () => Object.values(textures).forEach(texture => texture.dispose()), [textures]);
  const shadow = (opacity: number) => <meshBasicMaterial map={textures.contact} color="#1e140b" transparent opacity={opacity} depthWrite={false} toneMapped={false} />;
  const glow = (opacity: number) => <meshBasicMaterial map={textures.glow} transparent opacity={opacity} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />;
  // The lamp's pool is tuned at its daytime glow (0.25) and scales from there.
  const lampGlow = daylight.lamp.glow / 0.25;
  return <group name="room-atmosphere">
    {/* Shade collects where the wall meets the skirting and floor. */}
    {wallSpans.map(([left, right]) => <mesh key={left} position={[(left + right) / 2, floorY + 1.2, -0.628]} raycast={noRaycast}>
      <planeGeometry args={[right - left, 2.4]} />
      <meshBasicMaterial map={textures.base} color="#3a2a1a" transparent opacity={0.14} depthWrite={false} toneMapped={false} />
    </mesh>)}
    {/* Each shadow and glow below waits for its piece to land when the room first drops in. */}
    {cabinets.map(x => <Landing key={x} x={x}><mesh position={[x, floorY + 0.004, 0.15]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
      <planeGeometry args={[7.3, 1.7]} />{shadow(0.5)}
    </mesh></Landing>)}
    {contacts.map(({ position: [x, z], size, opacity = 0.42, lift = 0, turn = 0 }, index) => <Landing key={index} x={x}><mesh position={[x, floorY + 0.004 + lift, z]} rotation={[-Math.PI / 2, 0, turn]} raycast={noRaycast}>
      <planeGeometry args={size} />{shadow(opacity)}
    </mesh></Landing>)}
    {/* Daylight on the floor stretches further into the room as the sun gets low. */}
    {sun && daylight.sun.opacity > 0.005 && <SunPatch sun={sun} floorY={floorY} daylight={daylight} map={textures.patch} />}
    {/* The lit shade throws a warm pool up the wall and down onto the floor. */}
    {lamps.map((lamp, index) => <Landing key={index} x={lamp[0]}>
      {/* Only a lamp near the back wall lights it. */}
      {lamp[2] < 4 && <mesh position={[lamp[0], lamp[1], -0.626]} raycast={noRaycast}><planeGeometry args={[9.5, 11]} />{glow(Math.min(1, 0.4 * lampGlow))}</mesh>}
      <mesh position={[lamp[0], floorY + 0.03, lamp[2] + 1.8]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}><planeGeometry args={[8, 5.5]} />{glow(Math.min(1, 0.14 * lampGlow))}</mesh>
    </Landing>)}
  </group>;
}

/** The patch of window light on the floor, fading as the curtains are drawn. */
function SunPatch({ sun, floorY, daylight, map }: { sun: NonNullable<Parameters<typeof RoomAtmosphere>[0]['sun']>; floorY: number; daylight: Daylight; map: THREE.Texture }) {
  const material = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(() => {
    if (material.current) material.current.opacity = daylight.sun.opacity * (1 - (sun.shade?.current ?? 0));
  });
  return <mesh position={[sun.position[0] + sun.size[0] * (daylight.sun.reach - 1) / 2, floorY + 0.006, sun.position[1]]} rotation={[-Math.PI / 2, 0, -0.35]} raycast={noRaycast}>
    <planeGeometry args={[sun.size[0] * daylight.sun.reach, sun.size[1]]} />
    <meshBasicMaterial ref={material} map={map} color={daylight.sun.color} transparent opacity={daylight.sun.opacity * (1 - (sun.shade?.current ?? 0))} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
  </mesh>;
}

/** Near-white plaster tile; multiplied by the wall colour. */
export function plasterTexture() {
  const texture = canvasTexture(256, 256, context => {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 256, 256);
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let index = 0; index < 900; index++) {
      const shade = random() > 0.5 ? '255,252,246' : '150,130,105';
      context.fillStyle = `rgba(${shade},${0.004 + random() * 0.007})`;
      const radius = 3 + random() * 12;
      context.beginPath();
      // Draw wrapped copies so the tile repeats without seams.
      const x = random() * 256, y = random() * 256;
      for (const dx of [-256, 0, 256]) for (const dy of [-256, 0, 256]) {
        context.moveTo(x + dx + radius, y + dy);
        context.arc(x + dx, y + dy, radius, 0, Math.PI * 2);
      }
      context.fill();
    }
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(16, 16);
  return texture;
}

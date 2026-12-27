"use client";

import { memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html, Text } from "@react-three/drei";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import MediaDressing from "./media-dressing";
import RoomFurnishings, { hasComputer, laptopScreen } from "./room-furnishings";
import { DECOR_CATALOGUE, DEFAULT_ROOM_DESIGN, decorColour, hasPicture, type DecorPiece, type PictureKind, type RoomDesign } from "@/lib/room-design";
import { caseDepth, shelfLayout } from "@/lib/shelf-layout";
import { spineFontCovers } from "@/lib/spine-font";
import { MEDIA_TYPES, MEDIA_UNITS, cameraJourney, mediaTypeOf, mediaFacts, mediaDuration, type MediaType } from "@/lib/media";
import ShelfDressing from "./shelf-dressing";
import WallClock from "./wall-clock";
import { DropIn, RoomIntro } from "./room-intro";
import type { Game } from "@/lib/club";
import { demoMembers } from "@/lib/club";

/** Who is viewing and how contributors are named. Defaults to the local preview. */
/** `place` says where the shelf is (a member's room or this month's communal shelf), for the printed backs. */
export type ShelfLabels = { meId: string; names: Readonly<Record<string, string>>; place?: string };
const PREVIEW_LABELS: ShelfLabels = { meId: 'you', names: Object.fromEntries(demoMembers.map(member => [member.id, member.name])) };
import SceneLoading from './scene-loading';
import type { WallArtwork } from '@/lib/shelf-details';
import { CabinetOcclusion, SceneEnvironment, useDaylight } from './scene-atmosphere';
import { ROOM, ROOM_BOUNDS, WALL_Z } from '@/lib/room-layout';

type SceneAssetKind = 'cover' | 'spine';
type OnAssetReady = (id: string, kind: SceneAssetKind, source: string) => void;

const WALL_ART_ID = "__wall_art__";
const SPINE_FONT = "/fonts/dm-sans-latin-600-normal.woff";
const SPINE_FONT_SIZE = 0.12;
/** How long the loader waits with nothing new arriving before it shows the room without the stragglers. */
const ASSET_STALL_MS = 10_000;
/** Render order for a case lifted off the shelf, so it draws after the room. */
const CASE_ON_TOP = 10;
/** How far a case slides straight out of (and back into) its slot before it flies. */
const CASE_DRAW_OUT = 0.9;
/** Thickness of a case's front, back and spine walls, seen when it's opened. */
const CASE_WALL = 0.02;
const SHELF_CAMERA_POSITION: [number, number, number] = [1.6, 4.4, 12];
const SHELF_CAMERA_TARGET: [number, number, number] = [0, 1.83, 0];

type WallFrame = { id: string; artwork: Game; position: [number, number, number]; size: [number, number]; rotationY: number; framed: boolean; frameColour: string; tilt: number };

/** Artwork sizes inside each decor piece's frame (see DECOR_CATALOGUE for the whole piece). */
const DECOR_ART: Record<PictureKind, { size: [number, number]; type: MediaType; framed: boolean }> = {
  print: { size: [2.4, 3.6], type: 'game', framed: true },
  square: { size: [2.8, 2.8], type: 'music', framed: true },
  poster: { size: [4.0, 5.8], type: 'film', framed: false },
};
const hashId = (id: string) => [...id].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) >>> 0, 7);
/** Where a point on a wall (u along it, v up it) sits in the room, a little off the wall. */
export function wallPoint(wall: DecorPiece['wall'], u: number, v: number, off = 0.163): { position: [number, number, number]; rotationY: number } {
  return wall === 'back' ? { position: [u, v, WALL_Z + off], rotationY: 0 } : { position: [ROOM.left + off, v, u], rotationY: Math.PI / 2 };
}


/** Framed art on the room's walls: the design's prints and posters. Nothing hangs in the hall, so the doorway stays clear. */
function roomArtwork(games: Game[], design: RoomDesign): WallFrame[] {
  const pick = (type: MediaType, seed: number) => {
    const candidates = games.filter(game => mediaTypeOf(game) === type && game.cover);
    const fallback = games.filter(game => game.cover);
    const pool = candidates.length ? candidates : fallback;
    return pool.length ? pool[seed % pool.length] : null;
  };
  return design.decor.flatMap((piece, index) => {
    if (!hasPicture(piece.kind)) return [];
    const art = DECOR_ART[piece.kind], seed = hashId(piece.id);
    // The owner's chosen cover, while it's still on their shelves; otherwise one picked for them.
    const chosen = piece.art ? games.find(game => game.id === piece.art && game.cover) : undefined;
    const artwork = chosen ?? pick(piece.kind === 'print' && index % 2 ? 'film' : art.type, seed);
    if (!artwork) return [];
    const { position, rotationY } = wallPoint(piece.wall, piece.u, piece.v);
    return [{ id: `__room_art_${piece.id}`, artwork, position, rotationY, size: art.size, framed: art.framed, frameColour: decorColour(piece), tilt: (seed % 5 - 2) * 0.008 }];
  });
}

/** A floating wall shelf with a few books and a small plant. */
function FloatingShelf({ piece }: { piece: DecorPiece }) {
  const { position, rotationY } = wallPoint(piece.wall, piece.u, piece.v, 0);
  const [width] = DECOR_CATALOGUE.shelf.size, colour = decorColour(piece);
  const books: [number, number, string][] = [[-1.7, 1.25, '#8f5a44'], [-1.42, 1.1, '#5f7285'], [-1.17, 1.35, '#c6b58b'], [-0.9, 1.05, '#65765d']];
  return <group position={position} rotation={[0, rotationY, 0]} name="floating-shelf">
    <mesh position={[0, -0.9, 0.55]} castShadow receiveShadow raycast={() => {}}><boxGeometry args={[width - 0.4, 0.22, 1.1]} /><meshStandardMaterial color={colour} roughness={0.8} /></mesh>
    {books.map(([x, height, tone]) => <mesh key={x} position={[x, -0.79 + height / 2, 0.55]} castShadow raycast={() => {}}><boxGeometry args={[0.24, height, 0.8]} /><meshStandardMaterial color={tone} roughness={0.85} /></mesh>)}
    <mesh position={[1.3, -0.5, 0.55]} castShadow raycast={() => {}}><cylinderGeometry args={[0.32, 0.25, 0.6, 18]} /><meshStandardMaterial color="#b18566" roughness={0.5} /></mesh>
    <mesh position={[1.3, 0.05, 0.55]} castShadow raycast={() => {}}><sphereGeometry args={[0.5, 14, 10]} /><meshStandardMaterial color="#66784f" roughness={0.9} /></mesh>
  </group>;
}

/** Something the room's owner was drawn, standing face-out on top of its cabinet. */
export type DrawnCase = { id: string; mediaType: MediaType; title: string; cover: string; color: string;
  /** Your own current item, still to be unwrapped: it stands gift-wrapped. */
  wrapped: boolean };

/** The cabinet's top surface (top plank at 3.69, 0.15 thick), as in media-dressing. */
const CABINET_TOP = 3.765;
/** Up to this many of the latest draws stand on a cabinet, newest on the left; the Drawn panel lists the rest. */
export const DRAWN_ON_CABINET = 5;
/** Between the ornaments either end of every cabinet top. */
const DRAWN_SLOTS = [-1.3, -0.62, 0.06, 0.74, 1.42];
const DRAWN_SCALE = 0.55;
const NO_COVER = () => {};

function DrawnCaseModel({ entry, x, interactive, onOpen }: { entry: DrawnCase; x: number; interactive: boolean; onOpen?: (id: string) => void }) {
  const [hovered, setHovered] = useState(false);
  const invalidate = useThree(state => state.invalidate);
  const texture = useCover(entry.wrapped ? '' : entry.cover, NO_COVER);
  const width = 1.04 * DRAWN_SCALE, height = (entry.mediaType === 'music' ? 1.04 : 1.47) * DRAWN_SCALE, depth = caseDepth(entry.mediaType) * DRAWN_SCALE;
  const live = interactive && !!onOpen;
  useEffect(() => { invalidate(); }, [hovered, invalidate]);
  useEffect(() => () => { if (hovered) document.body.style.cursor = ''; }, [hovered]);
  // Each leans back a little against the wall, at a slightly different angle, like things put down by hand.
  const lean = -0.09 - (hashId(entry.id) % 3) * 0.025, turn = ((hashId(entry.id) >> 3) % 5 - 2) * 0.03;
  return <group position={[x, CABINET_TOP + (hovered ? 0.06 : 0), -0.05]} rotation={[lean, turn, 0]} name={`drawn ${entry.title}`}
    onClick={(event: ThreeEvent<MouseEvent>) => { if (!live) return; event.stopPropagation(); if (event.delta < 10) onOpen!(entry.id); }}
    onPointerOver={event => { if (!live || event.pointerType === 'touch') return; event.stopPropagation(); setHovered(true); document.body.style.cursor = 'pointer'; }}
    onPointerOut={() => { if (!hovered) return; setHovered(false); document.body.style.cursor = ''; }}>
    {entry.wrapped ? <>
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow><boxGeometry args={[width, height, depth * 1.6]} /><meshStandardMaterial color="#b8443a" roughness={0.6} /></mesh>
      <mesh position={[0, height / 2, 0]} castShadow><boxGeometry args={[0.07, height + 0.01, depth * 1.6 + 0.01]} /><meshStandardMaterial color="#e2b85a" roughness={0.4} metalness={0.2} /></mesh>
      <mesh position={[0, height * 0.58, 0]}><boxGeometry args={[width + 0.01, 0.07, depth * 1.6 + 0.01]} /><meshStandardMaterial color="#e2b85a" roughness={0.4} metalness={0.2} /></mesh>
      {[-1, 1].map(side => <mesh key={side} position={[side * 0.08, height + 0.05, 0]} rotation={[0, 0, side * 0.5]}><torusGeometry args={[0.07, 0.022, 8, 16]} /><meshStandardMaterial color="#e2b85a" roughness={0.4} metalness={0.2} /></mesh>)}
    </> : <>
      <mesh position={[0, height / 2, -depth / 2]} castShadow receiveShadow><boxGeometry args={[width, height, depth]} /><meshStandardMaterial color={entry.mediaType === 'music' ? '#a1adb1' : '#191d20'} roughness={0.34} /></mesh>
      <mesh position={[0, height / 2, 0.002]}><planeGeometry args={[width * 0.94, height * 0.96]} />
        <meshBasicMaterial key={texture?.uuid ?? 'drawn-placeholder'} map={texture} color={texture ? '#f2ebdc' : entry.color || '#899578'} toneMapped={false} /></mesh>
    </>}
  </group>;
}

/** The latest things the room's owner was drawn of one media type, along the top of that type's cabinet. */
function DrawnCases({ cases, interactive, onOpen }: { cases: DrawnCase[]; interactive: boolean; onOpen?: (id: string) => void }) {
  return <>{cases.slice(0, DRAWN_ON_CABINET).map((entry, index) => <DrawnCaseModel key={entry.id} entry={entry} x={DRAWN_SLOTS[index]} interactive={interactive} onOpen={onOpen} />)}</>;
}

export type ShelfProps = {
  /**
   * The overview fits the room into the screen left free by panels over it, in pixels from
   * each edge (top, right, bottom, left). Without it, the home page's framing is used.
   */
  overviewInsets?: readonly [number, number, number, number];
  /** In the overview, let people zoom (wheel, pinch, buttons) and pan (drag, buttons) around the room. */
  explore?: boolean;
  overview?: boolean;
  inspectionInsets?: readonly [number, number, number, number];
  games: Game[];
  activeMediaType?: MediaType;
  onTravelChange?: (travelling: boolean) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  inspectedId: string | null;
  face: "front" | "back";
  onDismiss: () => void;
  onRemove: (id: string) => void;
  canRemove: boolean;
  teasedId?: string | null;
  interactive?: boolean;
  onReady?: () => void;
  /** Told whenever the scene starts or finishes assembling a new set of cases behind its loader. */
  onLoadingChange?: (loading: boolean) => void;
  /** Leave out the cabinets with nothing on them, as in a member's own room. */
  onlyFilledShelves?: boolean;
  labels?: ShelfLabels;
  /** The room's paint and furniture; the default room when absent. */
  design?: RoomDesign;
  /** In a member's room: what they were drawn, newest first, standing on top of each type's cabinet. */
  drawn?: DrawnCase[];
  /** Whether the drawn cases can be clicked right now (not while customising or looking at a case). */
  drawnInteractive?: boolean;
  /** Opens the Drawn panel on the case clicked. */
  onOpenDrawn?: (id: string) => void;
  /** The desk whose laptop the camera has gone up to, in the whole-room view. */
  computer?: string | null;
  /** Goes up to a desk's laptop, in a member's room. */
  onOpenComputer?: (deskId: string) => void;
};

function useCover(url: string, onReady: () => void) {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    let active = true;
    let loaded: THREE.Texture | undefined;
    setTexture(null);
    if (!url) { onReady(); return; }
    const loader = new THREE.TextureLoader();
    const load = (source: string, retry: boolean) => loader.load(source, (result) => {
      loaded = result;
      if (!active) { result.dispose(); return; }
      result.colorSpace = THREE.SRGBColorSpace;
      result.anisotropy = 4;
      setTexture(result);
      onReady();
      invalidate();
    }, undefined, () => {
      if (!active) return;
      // TMDB only sends CORS headers when asked and doesn't vary its cache on Origin, so a copy an
      // <img> fetched without CORS can be cached and then refused to WebGL. A distinct URL skips it.
      if (retry) { load(`${source}${source.includes('?') ? '&' : '?'}cors=1`, false); return; }
      // A missing image leaves an intact case, without taking down the shelf.
      onReady(); invalidate();
    });
    load(url, /^https?:/.test(url));
    return () => { active = false; loaded?.dispose(); };
  }, [url, onReady, invalidate]);
  return texture;
}

/**
 * A title the spine font can't set (Ōkami, 東京, an emoji), drawn with the browser's own fonts.
 * The 3D text library would fetch a fallback font from a CDN, which the CSP blocks (see spine-font).
 */
function PrintedTitle({ text, width, height, fontSize, fontReady, onReady }: { text: string; width: number; height: number; fontSize: number; fontReady: boolean; onReady?: () => void }) {
  const invalidate = useThree(state => state.invalidate);
  const texture = useMemo(() => {
    const scale = 512 / Math.max(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * scale); canvas.height = Math.ceil(height * scale);
    const context = canvas.getContext('2d')!;
    context.font = `600 ${fontSize * scale}px "DM Sans", sans-serif`;
    context.textAlign = 'center'; context.textBaseline = 'middle';
    context.fillStyle = '#f5efe4';
    context.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width);
    const result = new THREE.CanvasTexture(canvas);
    result.colorSpace = THREE.SRGBColorSpace;
    result.anisotropy = 4;
    return result;
    // Redrawn once DM Sans arrives, for the characters it does have.
  }, [text, width, height, fontSize, fontReady]);
  useEffect(() => () => texture.dispose(), [texture]);
  useEffect(() => { onReady?.(); invalidate(); }, [texture, onReady, invalidate]);
  return <mesh raycast={() => {}}><planeGeometry args={[width, height]} /><meshBasicMaterial key={texture.uuid} map={texture} transparent depthWrite={false} toneMapped={false} /></mesh>;
}

function WallPrint({ artwork, onAssetReady, id = WALL_ART_ID, position = [-4.20, 1.97, -0.472], size = [0.71, 1.065], framed = false, tilt = -0.055, rotationY = 0, frameColour = '#65584a' }: { artwork: WallArtwork; onAssetReady: OnAssetReady; id?: string; position?: [number, number, number]; size?: [number, number]; framed?: boolean; tilt?: number; rotationY?: number; frameColour?: string }) {
  const ready = useCallback(() => onAssetReady(id, 'cover', artwork.cover), [id, artwork.cover, onAssetReady]);
  const texture = useCover(artwork.cover, ready);
  const invalidate = useThree((state) => state.invalidate);
  // Fill the frame like a print trimmed to size: crop the cover's long side rather than stretch it.
  useEffect(() => {
    const image = texture?.image as { width?: number; height?: number } | undefined;
    if (!texture || !image?.width || !image.height) return;
    const cover = image.width / image.height, frame = size[0] / size[1];
    texture.repeat.set(Math.min(1, frame / cover), Math.min(1, cover / frame));
    texture.offset.set((1 - texture.repeat.x) / 2, (1 - texture.repeat.y) / 2);
    invalidate();
  }, [texture, size[0], size[1], invalidate]);
  // A mount about a sixth of the print's width, inside a slim moulded frame.
  const mount = Math.max(0.065, size[0] * 0.16), moulding = Math.max(0.03, size[0] * 0.045);
  return <group position={position} rotation={[0, rotationY, tilt]}>
    {framed && <>
      {/* Deeper frames grow back towards the wall; the print stays at the front. */}
      <mesh position={[0, 0, -0.047 - Math.min(moulding, 0.06) / 2]} castShadow raycast={() => {}}><boxGeometry args={[size[0] + 2 * (mount + moulding), size[1] + 2 * (mount + moulding), 0.065 + Math.min(moulding, 0.06)]} /><meshStandardMaterial color={frameColour} roughness={0.78} /></mesh>
      <mesh position={[0, 0, -0.012]} raycast={() => {}}><planeGeometry args={[size[0] + 2 * mount, size[1] + 2 * mount]} /><meshStandardMaterial color="#eee7d8" roughness={0.96} /></mesh>
    </>}
    <mesh raycast={() => {}}><planeGeometry args={size} /><meshBasicMaterial key={texture?.uuid ?? 'wall-placeholder'} map={texture} color={texture ? '#f2ebdc' : '#899578'} toneMapped={false} /></mesh>
  </group>;
}

// Every case shares its molded plastic geometry and materials. RoundedBox's
// extrusion is unnecessarily dense when repeated across an entire collection.
function makeCaseResources(type: MediaType = 'game') {
  const ratio = type === 'music' ? 1.04 / 1.47 : 1;
  const depth = caseDepth(type);
  return {
    shell: new RoundedBoxGeometry(1.04, 1.47 * ratio, depth, 2, type === 'music' ? 0.006 : 0.016),
    hinge: new RoundedBoxGeometry(type === 'music' ? 0.07 : 0.048, 1.435 * ratio, depth + 0.009, 1, 0.006),
    insert: new THREE.PlaneGeometry(0.974, 1.408 * ratio),
    // Opened, the solid shell gives way to the case's three walls, hinged at their edges.
    plate: new RoundedBoxGeometry(1.04, 1.47 * ratio, CASE_WALL, 1, 0.006),
    spinePlate: new RoundedBoxGeometry(CASE_WALL, 1.47 * ratio, depth, 1, 0.006),
    spine: new THREE.PlaneGeometry(depth - 0.012, 1.402 * ratio),
    seam: new THREE.BoxGeometry(0.009, 1.39 * ratio, depth * 0.42),
    tab: new THREE.BoxGeometry(0.011, 0.105, 0.025),
    plastic: new THREE.MeshStandardMaterial({ color: type === 'music' ? '#a1adb1' : '#191d20', roughness: type === 'music' ? 0.22 : 0.34, metalness: type === 'music' ? 0.12 : 0 }),
    hingePlastic: new THREE.MeshStandardMaterial({ color: '#282e32', roughness: 0.35 }),
    seamPlastic: new THREE.MeshStandardMaterial({ color: '#3d4347', roughness: 0.32 }),
    tabPlastic: new THREE.MeshStandardMaterial({ color: '#15191c', roughness: 0.45 }),
    sleeve: new THREE.MeshPhysicalMaterial({ color: '#e4e9ec', transparent: true, opacity: 0.045, roughness: 0.22, clearcoat: 1, depthWrite: false }),
  };
}
type CaseResources = ReturnType<typeof makeCaseResources>;

function GameCase({ game, position, lean, gapLean, selected, onSelect, index, scale, inspected, face, onDismiss, onRemove, canRemove, portal, teased, interactive, onAssetReady, resources, inspectionInsets, labels = PREVIEW_LABELS }: {
  inspectionInsets?: readonly [number, number, number, number];
  labels?: ShelfLabels;
  game: Game; position: [number, number, number]; lean: number; gapLean: number; selected: boolean;
  onSelect: (id: string) => void; index: number; scale: number;
  inspected: boolean; face: "front" | "back"; onDismiss: () => void;
  onRemove: (id: string) => void; canRemove: boolean;
  portal: RefObject<HTMLDivElement>;
  teased: boolean;
  interactive: boolean;
  onAssetReady: OnAssetReady;
  resources: CaseResources;
}) {
  const type = mediaTypeOf(game);
  const ratio = type === 'music' ? 1.04 / 1.47 : 1;
  const depth = caseDepth(type);
  const spineFontSize = type === 'music' ? 0.075 : SPINE_FONT_SIZE;
  const group = useRef<THREE.Group>(null);
  const spin = useRef<THREE.Group>(null);
  // Opened for reading, the case opens like a real one: the spine wall swings round
  // on the front's left edge, the back wall swings round on the spine's far edge, and
  // the three lie flat as back | spine | front. `spread` re-centres them. The solid
  // shell only shows while closed; once it starts opening, the walls take over.
  const spread = useRef<THREE.Group>(null);
  const spineHinge = useRef<THREE.Group>(null);
  const flap = useRef<THREE.Group>(null);
  const walls = useRef<THREE.Group>(null);
  const spineWall = useRef<THREE.Mesh>(null);
  const backWall = useRef<THREE.Mesh>(null);
  const closures = useRef<THREE.Group>(null);
  const spineX = type === 'music' ? -0.531 : -0.522;
  const spreadLeft = -0.52 - depth - 1.04;
  const spreadWidth = 0.52 - spreadLeft;
  const shell = useRef<THREE.Mesh>(null!);
  const frontCover = useRef<THREE.Mesh>(null!);
  const fineDetails = useRef<THREE.Group>(null);
  const occluders = useMemo(() => [shell], []);
  const drawnOnTop = useRef(false);
  // Hover lives in refs, not state: re-rendering the case (its Html back and SDF
  // text) on every pointer crossing caused hitches mid-animation.
  const hovered = useRef(false);
  const hoverLift = useRef<THREE.Group>(null);
  const hoverAmount = useRef(0);
  const reducedMotion = useRef(false);
  const [fontReady, setFontReady] = useState(false);
  useEffect(() => {
    let active = true;
    document.fonts.load('600 112px "DM Sans"').then(() => { if (active) setFontReady(true); }, () => {});
    return () => { active = false; };
  }, []);
  const coverReady = useCallback(() => onAssetReady(game.id, 'cover', game.cover), [game.id, game.cover, onAssetReady]);
  const spineReady = useCallback(() => onAssetReady(game.id, 'spine', game.title), [game.id, game.title, onAssetReady]);
  const texture = useCover(game.cover, coverReady);
  const spineTexture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 512;
    const context = canvas.getContext('2d')!;
    context.fillStyle = game.color;
    context.fillRect(0, 0, 64, 512);
    // Wrap the cover's leading edge round the spine, as printed sleeves do, so
    // each spine keeps its own colour instead of a squeezed copy of the art.
    const image = texture?.image as CanvasImageSource & { width: number; height: number } | undefined;
    if (image?.width) {
      // Reduce the edge to a few colour samples first: the spine keeps the
      // cover's palette as a soft gradient, without letter fragments behind the title.
      const swatch = document.createElement('canvas');
      swatch.width = 1; swatch.height = 12;
      swatch.getContext('2d')!.drawImage(image, 0, 0, Math.max(1, image.width * 0.14), image.height, 0, 0, 1, 12);
      context.imageSmoothingEnabled = true;
      context.drawImage(swatch, 0, 0, 1, 12, 0, 0, 64, 512);
    }
    // Darken only as far as the white SDF title needs: a deep shade of the
    // spine's own colour, stronger for light artwork, lighter for dark.
    let [red, green, blue, alpha] = [18, 27, 31, 0.72];
    try {
      const pixels = context.getImageData(0, 0, 64, 512).data;
      let r = 0, g = 0, b = 0;
      for (let index = 0; index < pixels.length; index += 16) { r += pixels[index]; g += pixels[index + 1]; b += pixels[index + 2]; }
      const samples = pixels.length / 16;
      r /= samples; g /= samples; b /= samples;
      const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      [red, green, blue] = [r * 0.22, g * 0.22, b * 0.22].map(Math.round);
      const target = 0.24;
      alpha = THREE.MathUtils.clamp(luminance > target ? (luminance - target) / (luminance - luminance * 0.22) : 0, 0.3, 0.86);
    } catch { /* An unreadable canvas keeps the neutral overlay. */ }
    context.fillStyle = `rgba(${red}, ${green}, ${blue}, ${alpha})`;
    context.fillRect(0, 0, 64, 512);
    // The plank above shades the top of every spine; the shelf darkens its foot.
    const shade = context.createLinearGradient(0, 0, 0, 512);
    shade.addColorStop(0, 'rgba(10, 6, 3, 0.55)');
    shade.addColorStop(0.24, 'rgba(10, 6, 3, 0.12)');
    shade.addColorStop(0.4, 'rgba(10, 6, 3, 0)');
    shade.addColorStop(0.93, 'rgba(10, 6, 3, 0)');
    shade.addColorStop(1, 'rgba(10, 6, 3, 0.22)');
    context.fillStyle = shade;
    context.fillRect(0, 0, 64, 512);
    const result = new THREE.CanvasTexture(canvas);
    result.colorSpace = THREE.SRGBColorSpace;
    result.anisotropy = 4;
    return result;
  }, [texture, game.color]);
  useEffect(() => () => spineTexture.dispose(), [spineTexture]);
  const spineTitle = useMemo(() => {
    const context = document.createElement('canvas').getContext('2d')!;
    context.font = '600 1000px "DM Sans", sans-serif';
    const fits = (title: string) => context.measureText(title).width / 1000 * spineFontSize <= 1.18 * ratio;
    if (fits(game.title)) return game.title;
    const characters = Array.from(game.title);
    while (characters.length > 1 && !fits(`${characters.join('')}…`)) characters.pop();
    return `${characters.join('')}…`;
  }, [game.title, fontReady, ratio, spineFontSize]);
  const inSpineFont = useMemo(() => spineFontCovers(game.title), [game.title]);
  const { invalidate, camera, size, gl } = useThree();
  const focusPosition = useMemo(() => new THREE.Vector3(), []);
  const focusOffset = useMemo(() => new THREE.Vector3(), []);
  const neutralRotation = useMemo(() => new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, lean + gapLean)), [lean, gapLean]);
  const restingPosition = useMemo(() => {
    const angle = lean + gapLean;
    const halfHeight = 0.735 * ratio * scale;
    const halfWidth = (depth / 2 + 0.01) * scale;
    // Tip around the lower left corner, keeping the case's foot on the plank.
    return [
      position[0] + halfHeight * (Math.sin(lean) - Math.sin(angle)) + halfWidth * (Math.cos(angle) - Math.cos(lean)),
      position[1] + halfHeight * (Math.cos(angle) - Math.cos(lean)) + halfWidth * (Math.sin(angle) - Math.sin(lean)),
      position[2],
    ] as [number, number, number];
  }, [position, lean, gapLean, scale, ratio, depth]);
  const teaseStarted = useRef(0);
  const homeAngle = Math.PI / 2;
  useEffect(() => { if (teased) teaseStarted.current = performance.now(); invalidate(); }, [teased, invalidate]);
  useEffect(() => { gl.shadowMap.needsUpdate = true; invalidate(); }, [selected, inspected, face, texture, spineTexture, size, interactive, lean, gapLean, invalidate, gl]);
  useEffect(() => () => { document.body.style.cursor = ""; }, []);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => { reducedMotion.current = media.matches; invalidate(); };
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [invalidate]);
  const setHover = (next: boolean) => {
    if (hovered.current === next) return;
    hovered.current = next;
    document.body.style.cursor = next ? "pointer" : "";
    invalidate();
  };
  useEffect(() => { if (!interactive || inspected) setHover(false); });
  useFrame((_, delta) => {
    if (!group.current || !spin.current || !spread.current || !spineHinge.current || !flap.current) return;
    if (document.hidden) return;
    if (inspected) {
      camera.getWorldDirection(focusPosition).multiplyScalar(7).add(camera.position);
      if (inspectionInsets && camera instanceof THREE.OrthographicCamera) {
        const [top, right, bottom, left] = inspectionInsets;
        focusOffset.set((left - right) / (2 * camera.zoom), (bottom - top) / (2 * camera.zoom), 0).applyQuaternion(camera.quaternion);
        focusPosition.add(focusOffset);
      }
      group.current.parent?.worldToLocal(focusPosition);
    }
    const teaseProgress = teased ? Math.min(1, (performance.now() - teaseStarted.current) / 520) : 1;
    const pull = Math.sin(teaseProgress * Math.PI) * 0.48;
    // The hover lift is applied on an inner group, so the slot choreography below
    // never mistakes a hovered case for one that has left its slot.
    const homeX = restingPosition[0], homeY = restingPosition[1];
    const homeZ = restingPosition[2] + pull;
    let targetX = inspected ? focusPosition.x : homeX;
    let targetY = inspected ? focusPosition.y : homeY;
    let targetZ = inspected ? focusPosition.z : homeZ;
    const zoom = camera instanceof THREE.OrthographicCamera ? camera.zoom : 90;
    const readingHeight = size.height - (inspectionInsets ? inspectionInsets[0] + inspectionInsets[2] : 0);
    const readingWidth = size.width - (inspectionInsets ? inspectionInsets[1] + inspectionInsets[3] : 0);
    const fitHeight = readingHeight * 0.94 / (1.47 * ratio * zoom);
    const singleScale = Math.min(fitHeight, readingWidth * 0.94 / (1.04 * zoom));
    const spreadScale = Math.min(fitHeight, readingWidth * 0.94 / (spreadWidth * zoom));
    // Lay the case open where both sides fit near full size; a narrow (phone)
    // frame would shrink them past reading, so there it turns over instead.
    const opened = inspected && face === "back" && spreadScale >= singleScale * 0.8;
    let targetScale = inspected ? (opened ? spreadScale : singleScale) : scale;
    // On the shelf the spine faces out (a quarter turn); the cover is a quarter turn one
    // way and the back a quarter turn the other, so a case never spins through its back.
    let targetAngle = inspected ? (face === "back" && !opened ? Math.PI : 0) : homeAngle;
    let targetRotation = inspected ? camera.quaternion : neutralRotation;
    // Choreography, so a case never turns or opens among its neighbours:
    // out, it slides straight off the shelf, then flies up and turns to face you,
    // and only unfolds as it arrives; back, it folds shut where it is, flies to just
    // in front of its slot while turning back, then slides straight in.
    const { position: at } = group.current;
    const offSlot = Math.hypot(at.x - homeX, at.y - homeY);
    const folded = spineHinge.current.rotation.y;
    if (inspected && offSlot < 0.05 && at.z < restingPosition[2] + CASE_DRAW_OUT * 0.8) {
      // Still in its slot: draw it out first, keeping its lean.
      targetX = homeX; targetY = homeY; targetZ = restingPosition[2] + CASE_DRAW_OUT;
      targetScale = scale; targetAngle = homeAngle; targetRotation = neutralRotation;
    } else if (!inspected && folded > 0.06) {
      // Shut the case before it goes anywhere.
      targetX = at.x; targetY = at.y; targetZ = at.z;
      targetScale = group.current.scale.x; targetAngle = spin.current.rotation.y; targetRotation = group.current.quaternion;
    } else if (!inspected && (offSlot > 0.03 || group.current.quaternion.angleTo(neutralRotation) > 0.08 || Math.abs(spin.current.rotation.y - homeAngle) > 0.08)) {
      // Line up in front of the slot before sliding in.
      targetZ = Math.max(homeZ, restingPosition[2] + CASE_DRAW_OUT);
    }
    const arrived = inspected && Math.hypot(at.x - targetX, at.y - targetY, at.z - targetZ) < 0.35
      && Math.abs(spin.current.rotation.y - targetAngle) < 0.35;
    const targetFold = opened && (arrived || folded > 0.05) ? Math.PI / 2 : 0;
    const targetSpread = targetFold ? -(0.52 + spreadLeft) / 2 : 0;
    const factor = 1 - Math.exp(-Math.min(delta, 0.05) * (inspected ? 7.5 : 11));
    group.current.position.x = THREE.MathUtils.lerp(group.current.position.x, targetX, factor);
    group.current.position.y = THREE.MathUtils.lerp(group.current.position.y, targetY, factor);
    group.current.position.z = THREE.MathUtils.lerp(group.current.position.z, targetZ, factor);
    group.current.scale.setScalar(THREE.MathUtils.lerp(group.current.scale.x, targetScale, factor));
    group.current.quaternion.slerp(targetRotation, factor);
    spin.current.rotation.y = THREE.MathUtils.lerp(spin.current.rotation.y, targetAngle, factor);
    spineHinge.current.rotation.y = THREE.MathUtils.lerp(spineHinge.current.rotation.y, targetFold, factor);
    flap.current.rotation.y = THREE.MathUtils.lerp(flap.current.rotation.y, targetFold, factor);
    spread.current.position.x = THREE.MathUtils.lerp(spread.current.position.x, targetSpread, factor);
    const hoverGoal = hovered.current && interactive && !inspected ? 1 : 0;
    const hoverNext = reducedMotion.current ? hoverGoal : THREE.MathUtils.damp(hoverAmount.current, hoverGoal, 13, Math.min(delta, 0.05));
    hoverAmount.current = Math.abs(hoverNext - hoverGoal) < 0.001 ? hoverGoal : hoverNext;
    if (hoverLift.current) {
      // Ease out of the shelf: a small rise along the case's lean and a nudge forward.
      const eased = hoverAmount.current * hoverAmount.current * (3 - 2 * hoverAmount.current);
      hoverLift.current.position.set(0, eased * 0.055 / scale, eased * 0.1 / scale);
    }
    const remaining = Math.abs(hoverAmount.current - hoverGoal) + Math.abs(spineHinge.current.rotation.y - targetFold) + Math.abs(flap.current.rotation.y - targetFold) + Math.abs(spread.current.position.x - targetSpread) + Math.abs(group.current.position.x - targetX) + Math.abs(group.current.position.y - targetY) + Math.abs(group.current.position.z - targetZ) + Math.abs(spin.current.rotation.y - targetAngle) + Math.abs(group.current.scale.x - targetScale) + group.current.quaternion.angleTo(targetRotation);
    // Shelf-scale sleeve glare and closure tabs are sub-pixel. Keep them mounted
    // and reveal throughout the pull/return, without 320 invisible draw calls.
    const lifted = inspected || group.current.position.z > restingPosition[2] + 0.18;
    if (fineDetails.current) fineDetails.current.visible = lifted;
    const open = spineHinge.current.rotation.y > 0.005;
    shell.current.visible = !open;
    for (const wall of [walls.current, spineWall.current, backWall.current]) if (wall) wall.visible = open;
    if (closures.current) closures.current.visible = !open;
    // A case held up to read floats in front of the room, but it really sits a few
    // units inside it, where nearby furniture (an armchair, say) would cut into the
    // opened sleeve. Once clear of the shelf, it draws last over a cleared depth
    // buffer: it still hides its own far side, and nothing in the room can cover it.
    // While sliding in or out of its slot it keeps ordinary depth, so the shelf frames it.
    const onTop = group.current.position.z > restingPosition[2] + CASE_DRAW_OUT * 0.8;
    if (onTop !== drawnOnTop.current) {
      drawnOnTop.current = onTop;
      group.current.traverse(object => { if ((object as THREE.Mesh).isMesh) object.renderOrder = onTop ? CASE_ON_TOP : 0; });
      // The front cover is the one part always drawn, open or closed, so it clears the way.
      frontCover.current.renderOrder = onTop ? CASE_ON_TOP - 1 : 0;
      frontCover.current.onBeforeRender = onTop ? renderer => renderer.clearDepth() : () => {};
    }
    if (remaining > 0.002 || teaseProgress < 1) {
      gl.shadowMap.needsUpdate = true;
      invalidate();
    }
  });
  const select = (event: ThreeEvent<MouseEvent>) => { event.stopPropagation(); if (interactive && event.delta < 10) onSelect(game.id); };
  return (<>
    {/* Hover is read from a fixed box over the slot, not the case itself: a lifted
        case would otherwise slide out from under the pointer and drop back, over and over. */}
    <mesh visible={false} position={restingPosition} rotation={[0, 0, lean + gapLean]} scale={scale}
      onClick={select}
      onPointerOver={(event) => { if (!interactive || inspected || event.pointerType === 'touch') return; event.stopPropagation(); setHover(true); }}
      onPointerOut={() => setHover(false)}>
      <boxGeometry args={[depth, 1.47 * ratio, 1.04]} />
    </mesh>
    <group ref={group} position={position} rotation={[0, 0, lean]} scale={scale} onClick={select}>
      <group ref={hoverLift}>
      <group ref={spin} rotation={[0, homeAngle, 0]}>
      <group ref={spread}>
      <mesh ref={shell} geometry={resources.shell} material={resources.plastic} dispose={null} castShadow={!inspected} receiveShadow />
      <mesh ref={frontCover} position={[0.014, 0, depth / 2 + 0.004]} geometry={resources.insert}>
        <meshBasicMaterial key={texture?.uuid ?? "cover-placeholder"} map={texture} color={texture ? "#f6f1e9" : game.color} toneMapped={false} />
      </mesh>
      {!texture && !inSpineFont && <group position={[0, 0, depth / 2 + 0.01]}><PrintedTitle text={spineTitle} width={0.8} height={0.2} fontSize={0.12} fontReady={fontReady} /></group>}
      {!texture && inSpineFont && <Suspense fallback={null}><Text font={SPINE_FONT} position={[0, 0, depth / 2 + 0.01]} fontSize={0.12} maxWidth={0.8} textAlign="center" color="#f5efe4">{game.title}</Text></Suspense>}
      <mesh position={[-0.493, 0, 0]} geometry={resources.hinge} material={resources.hingePlastic} dispose={null} />
      <group ref={walls} visible={false}>
        <mesh position={[0, 0, depth / 2 - CASE_WALL / 2]} geometry={resources.plate} material={resources.plastic} dispose={null} />
      </group>
      <group ref={spineHinge} position={[-0.52, 0, depth / 2]}>
      <group position={[0.52, 0, -depth / 2]}>
      <mesh position={[-0.52 + CASE_WALL / 2, 0, 0]} geometry={resources.spinePlate} material={resources.plastic} dispose={null} visible={false} ref={spineWall} />
      <mesh position={[spineX, 0, 0]} rotation={[0, -Math.PI / 2, 0]} geometry={resources.spine}>
        <meshBasicMaterial map={spineTexture} toneMapped={false} />
      </mesh>
      <group position={[type === 'music' ? -0.535 : -0.525, 0, 0]} rotation={[0, -Math.PI / 2, 0]}>
        {!inSpineFont ? <group rotation={[0, 0, Math.PI / 2]}><PrintedTitle text={spineTitle} width={1.2 * ratio} height={depth - 0.03} fontSize={spineFontSize} fontReady={fontReady} onReady={spineReady} /></group> : <Suspense fallback={null}>
          <Text font={SPINE_FONT} fontSize={spineFontSize} sdfGlyphSize={128} onSync={spineReady}
            characters={`${game.title}…`} rotation={[0, 0, Math.PI / 2]}
            anchorX="center" anchorY="middle" whiteSpace="nowrap"
            clipRect={[-0.6 * ratio, -(depth / 2 - 0.015), 0.6 * ratio, depth / 2 - 0.015]}>
            {spineTitle}
            <meshBasicMaterial color="#f5efe4" toneMapped={false} side={THREE.FrontSide} />
          </Text>
        </Suspense>}
      </group>
      </group>
      <group ref={flap} position={[0, 0, -depth]}>
      <group position={[0.52, 0, depth / 2]}>
      <mesh position={[0, 0, -depth / 2 + CASE_WALL / 2]} geometry={resources.plate} material={resources.plastic} dispose={null} visible={false} ref={backWall} />
      <mesh position={[-0.014, 0, -depth / 2 - 0.004]} rotation={[0, Math.PI, 0]} geometry={resources.insert}>
        <meshBasicMaterial map={texture} color="#657076" toneMapped={false} />
      </mesh>
      <Html portal={portal} transform occlude={occluders} position={[-0.014, 0, -depth / 2 - 0.008]} rotation={[0, Math.PI, 0]} distanceFactor={1} style={{ width: 390, height: 564 * ratio, visibility: inspected ? 'visible' : 'hidden' }} pointerEvents={inspected && face === 'back' ? 'auto' : 'none'}>
        <article className={`box-back media-${type}`} data-game-id={game.id} aria-label={`${game.title} box details`} aria-hidden={!inspected || face !== 'back'} inert={!inspected || face !== 'back'} style={{ backgroundImage: `url("${game.cover}")`, height: 564 * ratio }} onPointerOver={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
          <img className="box-back-art" src={game.cover || undefined} alt="" loading="eager" decoding="async" />
          <div className="box-back-content" tabIndex={0} role="region" aria-label={`${game.title} recommendation`}>
          <h2>{game.title}</h2>
          <div className="box-back-meta"><span>{mediaFacts(game)}</span><span>{mediaDuration(game)}</span></div>
          <div className="box-back-recommendation"><p>From {game.contributorId === labels.meId ? 'your' : `${labels.names[game.contributorId] ?? 'a friend'}’s`} shelf</p><blockquote>“{game.note}”</blockquote></div>
          <div className="box-back-footer"><span>{labels.place ?? 'On the communal shelf'}</span>{game.contributorId === labels.meId && canRemove && <button onClick={() => onRemove(game.id)}>Take off shelf</button>}</div>
          </div>
          <button className="box-return" onClick={onDismiss}>Return to shelf</button>
        </article>
      </Html>
      </group>
      </group>
      </group>
      <group ref={fineDetails} visible={false} dispose={null}>
        <mesh position={[0.014, 0, depth / 2 + 0.006]} geometry={resources.insert} material={resources.sleeve} />
        <group ref={closures}>
        {[-depth * 0.245, depth * 0.245].map(z => <mesh key={z} position={[0.522, 0, z]} geometry={resources.seam} material={resources.seamPlastic} />)}
        {[-0.49 * ratio, 0.49 * ratio].map(y => <mesh key={y} position={[0.523, y, 0]} geometry={resources.tab} material={resources.tabPlastic} />)}
        </group>
      </group>
      </group>
      </group>
      </group>
    </group>
  </>);
}

const MemoGameCase = memo(GameCase);

function makeWood(type: MediaType = 'game') {
  const canvas = document.createElement("canvas");
  canvas.width = 512; canvas.height = 128;
  const context = canvas.getContext("2d")!;
  context.fillStyle = type === 'film' ? '#454b49' : type === 'music' ? '#c8ac7b' : '#78563f';
  context.fillRect(0, 0, 512, 128);
  // Seeded per finish, so each cabinet keeps its figure across remounts.
  let seed = type === 'film' ? 11 : type === 'music' ? 23 : 5;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Broad tonal streaks first: real boards vary in colour, not only in line.
  for (let band = 0; band < 18; band++) {
    const y = random() * 128;
    context.fillStyle = random() > 0.5 ? `rgba(48,24,10,${0.04 + random() * 0.06})` : `rgba(255,228,186,${0.03 + random() * 0.05})`;
    context.fillRect(0, y, 512, 2 + random() * 12);
  }
  // Open pores read as short dashes running with the grain.
  for (let pore = 0; pore < 700; pore++) {
    context.fillStyle = `rgba(38,18,6,${0.06 + random() * 0.1})`;
    context.fillRect(random() * 512, random() * 128, 3 + random() * 12, random() > 0.7 ? 1 : 0.6);
  }
  for (let line = 0; line < 95; line++) {
    const y = line * 1.39;
    context.strokeStyle = line % 3 === 0 ? "rgba(55,29,14,0.15)" : "rgba(230,188,132,0.12)";
    context.lineWidth = line % 4 === 0 ? 1.4 : 0.55;
    context.beginPath(); context.moveTo(0, y);
    context.bezierCurveTo(170, y + Math.sin(line * 0.4) * 6, 340, y - Math.sin(line * 0.7) * 5, 512, y + 1);
    context.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

function Wood({ position, size, texture, color = "#b99a77" }: { color?: string; position: [number, number, number]; size: [number, number, number]; texture: THREE.Texture }) {
  const geometry = useMemo(() => new RoundedBoxGeometry(...size, 1, 0.022), [size[0], size[1], size[2]]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} position={position} castShadow receiveShadow>
    <meshStandardMaterial map={texture} roughness={0.87} color={color} />
  </mesh>;
}

// The home overview looks into the cutaway room from the front right and above,
// so the left wall (with its window), the floor and the back wall all show.
const OVERVIEW_YAW = 0.55;
const OVERVIEW_PITCH = 0.42;
const OVERVIEW_BACK = new THREE.Vector3(Math.sin(OVERVIEW_YAW) * Math.cos(OVERVIEW_PITCH), Math.sin(OVERVIEW_PITCH), Math.cos(OVERVIEW_YAW) * Math.cos(OVERVIEW_PITCH));
const OVERVIEW_RIGHT = new THREE.Vector3(0, 1, 0).cross(OVERVIEW_BACK).normalize();
const OVERVIEW_UP = OVERVIEW_BACK.clone().cross(OVERVIEW_RIGHT);
// Links sit just in front of the floor's cut edge, below each cabinet.
const LABEL_FLOOR_Z = ROOM.front + 1.2;
/** Seconds to swing from the home overview into a shelf close-up. */
const ARRIVAL_SECONDS = 1.7;
/**
 * The zooms to and from home follow the clock, so a slow renderer finishes
 * on time with fewer frames. Only a stalled frame (a hidden tab) is clamped.
 */
const ZOOM_STEP_LIMIT = 0.25;
type CameraPose = { centre: THREE.Vector3; quaternion: THREE.Quaternion; zoom: number };

/** A laptop screen the camera can go up to: its centre, which way it faces, and its size, in room units. */
export type ScreenFocus = { centre: [number, number, number]; normal: [number, number, number]; width: number; height: number };
/** Seconds to glide up to a screen or back out to the room. */
const SCREEN_SECONDS = 1.1;
/**
 * How big a screen is shown when the camera has gone up to it, in pixels: most of the width, and
 * clear of the header and the button beneath it. The DOM screen over it uses the same rectangle.
 */
export function screenFrame(width: number, height: number, focus: Pick<ScreenFocus, 'width' | 'height'>) {
  // On a phone the screen then grows into a taller one (see .computer in globals.css): leave room for it to hide the monitor's bezel.
  const zoom = Math.min((width - (width < 700 ? 72 : 120)) / focus.width, (height - (width < 700 ? 220 : 240)) / focus.height);
  return { zoom, width: focus.width * zoom, height: focus.height * zoom };
}
const screenPosition = new THREE.Vector3();
const screenTarget = new THREE.Vector3();
// A camera, so lookAt faces it towards the screen (a plain Object3D would face away).
const screenLook = new THREE.OrthographicCamera();
/**
 * Going up to a screen that faces into the room from the front or the far side puts the camera
 * behind a wall. Once it has passed behind one, that wall and what's mounted on it (shelving
 * units, decor, curtains) are cut away: everything nearer the outside than these planes.
 */
const WALL_CUTS = { back: new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), left: new THREE.Plane(new THREE.Vector3(1, 0, 0), 0), right: new THREE.Plane(new THREE.Vector3(-1, 0, 0), ROOM.right) };
/** How far in from each wall the cut goes: past a shelving unit's front on the back wall, the curtains on the window wall. */
const WALL_CUT_DEPTH = { back: 1.6, left: 1.2 };
/** Never cut closer to the screen than this, so a desk pushed up to a wall keeps its screen. */
const WALL_CUT_CLEARANCE = 0.4;

function cutWalls(gl: THREE.WebGLRenderer, camera: THREE.Camera, screen: ScreenFocus | null) {
  const cuts: THREE.Plane[] = [];
  if (screen) {
    const [x, , z] = screen.centre;
    if (camera.position.z < WALL_Z) { WALL_CUTS.back.constant = -(WALL_Z + Math.min(WALL_CUT_DEPTH.back, z - WALL_Z - WALL_CUT_CLEARANCE)); cuts.push(WALL_CUTS.back); }
    if (camera.position.x < ROOM.left) { WALL_CUTS.left.constant = -(ROOM.left + Math.min(WALL_CUT_DEPTH.left, x - ROOM.left - WALL_CUT_CLEARANCE)); cuts.push(WALL_CUTS.left); }
    if (camera.position.x > ROOM.right) cuts.push(WALL_CUTS.right);
  }
  if (cuts.length || gl.clippingPlanes.length) gl.clippingPlanes = cuts;
}

/** In a member's room the shelf close-up also shows what stands on top of the cabinets: from the floor to above the drawn cases. */
const TOPS_SPAN = 7.3;
const TOPS_CENTRE_LIFT = 0.6;
const easeInOutQuad = (t: number) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

const arrivalTarget = new THREE.Vector3();
const arrivalCentre = new THREE.Vector3();
const arrivalBack = new THREE.Vector3();
const arrivalRotation = new THREE.Quaternion();
const ROOM_MIDDLE = new THREE.Vector3((ROOM.left + ROOM.right) / 2, 4, ROOM.front / 3);

/**
 * Put the camera part-way between two poses. Zoom moves in log space so it
 * changes at an even rate, and the view centre is scaled with it so whichever
 * pose is closer in (the shelf) slides steadily to or from the middle of the
 * screen instead of swinging out of frame.
 */
function blendPose(camera: THREE.OrthographicCamera, start: CameraPose, end: CameraPose, eased: number, distance: number) {
  const zoom = Math.exp(THREE.MathUtils.lerp(Math.log(start.zoom), Math.log(end.zoom), eased));
  if (end.zoom >= start.zoom) arrivalCentre.copy(start.centre).sub(end.centre).multiplyScalar((1 - eased) * start.zoom / zoom).add(end.centre);
  else arrivalCentre.copy(end.centre).sub(start.centre).multiplyScalar(eased * end.zoom / zoom).add(start.centre);
  arrivalRotation.slerpQuaternions(start.quaternion, end.quaternion, eased);
  camera.quaternion.copy(arrivalRotation);
  camera.position.copy(arrivalCentre).add(arrivalBack.set(0, 0, 1).applyQuaternion(arrivalRotation).multiplyScalar(distance));
  camera.zoom = zoom;
  camera.updateProjectionMatrix();
  return { centre: arrivalCentre.clone(), quaternion: arrivalRotation.clone(), zoom };
}

type OverviewFraming = { position: THREE.Vector3; target: THREE.Vector3; zoom: number; centre: [number, number]; size: [number, number] };

/** Fit the whole room box: its full width, with the floor's front edge near the bottom. */
function frameOverview(width: number, height: number, insets?: readonly [number, number, number, number]): OverviewFraming {
  const [low, high] = ROOM_BOUNDS;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const corner = new THREE.Vector3();
  for (const x of [low[0], high[0]]) for (const y of [low[1], high[1]]) for (const z of [low[2], high[2]]) {
    corner.set(x, y, z);
    const across = corner.dot(OVERVIEW_RIGHT), upward = corner.dot(OVERVIEW_UP);
    minX = Math.min(minX, across); maxX = Math.max(maxX, across);
    minY = Math.min(minY, upward); maxY = Math.max(maxY, upward);
  }
  if (insets) {
    // Centre the whole room in the free area beside (or above) the panels covering the rest.
    const [top, right, bottom, left] = insets;
    const freeWidth = Math.max(120, width - left - right - 24), freeHeight = Math.max(120, height - top - bottom - 24);
    const zoom = Math.min(freeWidth / (maxX - minX), freeHeight / (maxY - minY));
    const freeX = left + (width - left - right) / 2, freeY = top + (height - top - bottom) / 2;
    const centreX = (minX + maxX) / 2 - (freeX - width / 2) / zoom;
    const centreY = (minY + maxY) / 2 + (freeY - height / 2) / zoom;
    const position = OVERVIEW_RIGHT.clone().multiplyScalar(centreX).addScaledVector(OVERVIEW_UP, centreY).addScaledVector(OVERVIEW_BACK, 60);
    return { position, target: position.clone().sub(OVERVIEW_BACK), zoom, centre: [centreX, centreY], size: [width, height] };
  }
  // Leave the top third for the landing copy and a strip below for the shelf links.
  // Phones also keep the footer and room controls clear beneath the links.
  const below = width < 700 ? height * 0.27 : Math.max(84, height * 0.11);
  const zoom = Math.min((width - (width < 700 ? 24 : 80)) / (maxX - minX), height * 0.54 / (maxY - minY));
  const centreX = (minX + maxX) / 2;
  const centreY = minY + (height / 2 - below) / zoom;
  const position = OVERVIEW_RIGHT.clone().multiplyScalar(centreX).addScaledVector(OVERVIEW_UP, centreY).addScaledVector(OVERVIEW_BACK, 60);
  return { position, target: position.clone().sub(OVERVIEW_BACK), zoom, centre: [centreX, centreY], size: [width, height] };
}

/** Place the home page's shelf links on the floor in front of each cabinet. */
let anchoredLabels = '';
function anchorRoomLabels(canvas: HTMLCanvasElement, { zoom, centre, size }: OverviewFraming, units: Record<MediaType, number>) {
  const rect = canvas.getBoundingClientRect();
  const point = new THREE.Vector3();
  const values = MEDIA_TYPES.map(type => {
    point.set(units[type], 0, LABEL_FLOOR_Z);
    const x = rect.left + size[0] / 2 + (point.dot(OVERVIEW_RIGHT) - centre[0]) * zoom;
    const y = rect.top + size[1] / 2 - (point.dot(OVERVIEW_UP) - centre[1]) * zoom;
    return [type, Math.round(x), Math.round(y)] as const;
  });
  const key = values.flat().join();
  if (key === anchoredLabels) return;
  anchoredLabels = key;
  const root = document.documentElement;
  for (const [type, x, y] of values) {
    root.style.setProperty(`--room-label-${type}-x`, `${x}px`);
    root.style.setProperty(`--room-label-${type}-y`, `${y}px`);
  }
  root.dataset.roomLabels = 'anchored';
}
function clearRoomLabels() {
  anchoredLabels = '';
  delete document.documentElement.dataset.roomLabels;
  delete document.documentElement.dataset.roomCamera;
}
/** Lets the home copy wait while the camera pulls back out of a shelf. */
function markDeparture(departing: boolean) {
  const root = document.documentElement;
  if (departing) root.dataset.roomCamera = 'depart';
  else if (root.dataset.roomCamera) delete root.dataset.roomCamera;
}

// Phones frame part of one cabinet at a readable scale and pan across it by touch.
const NARROW_WIDTH = 700;
const NARROW_VISIBLE_WIDTH = 5.8;
const CABINET_HALF_WIDTH = 3.34;

/** Zoom limits and steps for exploring the overview. */
const EXPLORE_MAX_ZOOM = 5;
const EXPLORE_STEP = 1.35;
/** How quickly a button press glides the explored view (per second; about a third of a second to settle). */
const EXPLORE_GLIDE_RATE = 12;
/** How UI controls outside the canvas steer the explorable overview: in, out, reset, or a pan in pixels. */
export type RoomViewCommand = { type: 'in' | 'out' | 'reset' } | { type: 'pan'; x: number; y: number };
export function sendRoomView(command: RoomViewCommand) {
  window.dispatchEvent(new CustomEvent<RoomViewCommand>('room-view', { detail: command }));
}

function ShelfCamera({ paused, browse = false, overview = false, activeMediaType = 'game', onTravelChange, onCameraState, units = DEFAULT_ROOM_DESIGN.shelves, overviewInsets, explore = false, tops = false, screen = null }: { paused: boolean; browse?: boolean; overview?: boolean; activeMediaType?: MediaType; onTravelChange?: (travelling: boolean) => void; onCameraState: (phase: string, x: number, zoom: number) => void; units?: Record<MediaType, number>; overviewInsets?: readonly [number, number, number, number]; explore?: boolean; tops?: boolean; screen?: ScreenFocus | null }) {
  const { camera, size, invalidate, gl } = useThree();
  const pan = useRef(0);
  const drag = useRef<{ id: number; x: number; pan: number } | null>(null);
  const pointerX = useRef(0);
  const offset = useRef(0);
  const canMove = useRef(false);
  const unitX = useRef(units[activeMediaType]);
  const journey = useRef<{ elapsed: number; from: number; to: number } | null>(null);
  // The last overview pose, and the tween from it into the shelf after leaving home.
  const overviewPose = useRef<CameraPose | null>(null);
  const arrival = useRef<(CameraPose & { elapsed: number }) | null>(null);
  const wasOverview = useRef(overview);
  // The reverse: the last shelf pose, and the tween from it back out to the room.
  const shelfPose = useRef<CameraPose | null>(null);
  const departure = useRef<(CameraPose & { elapsed: number }) | null>(null);
  const wasShelf = useRef(false);
  // Include both wall frames at every width, not just the cabinet itself.
  const wideZoom = Math.min(size.width / 10.8, size.height / 5.05);
  const closeUp = browse && size.width < NARROW_WIDTH;
  // Keep the whole cabinet height (with its plank tops) in view when close, and in a member's
  // room, what stands on top of the cabinets too.
  const fitted = closeUp ? Math.max(wideZoom, Math.min(size.width / NARROW_VISIBLE_WIDTH, size.height / 5.6)) : wideZoom;
  const baseZoom = tops ? Math.min(fitted, size.height / TOPS_SPAN) : fitted;
  // Eases with the zoom, so the view rises as it widens.
  const topsLift = useRef(tops ? 1 : 0);
  // How far the camera has gone up to the laptop screen (0, the room, to 1, the screen), and the last screen.
  const screenMix = useRef(0);
  const lastScreen = useRef<ScreenFocus | null>(screen);
  if (screen) lastScreen.current = screen;
  useEffect(() => { invalidate(); }, [screen, invalidate]);
  const zoom = useRef(baseZoom);
  const maxPan = closeUp ? Math.max(0, CABINET_HALF_WIDTH + 0.2 - size.width / (2 * baseZoom)) : 0;

  useEffect(() => {
    if (overview) { journey.current = null; unitX.current = units[activeMediaType]; onTravelChange?.(false); invalidate(); return; }
    const to = units[activeMediaType];
    if (to === unitX.current) return;
    if (!canMove.current) { unitX.current = to; invalidate(); return; }
    journey.current = { elapsed: 0, from: unitX.current, to };
    pointerX.current = 0; offset.current = 0; pan.current = 0; drag.current = null;
    onTravelChange?.(true); invalidate();
  }, [activeMediaType, overview, invalidate, onTravelChange, units]);

  useEffect(() => () => onTravelChange?.(false), [onTravelChange]);
  useEffect(() => () => { delete document.documentElement.dataset.computer; gl.clippingPlanes = []; }, [gl]);

  useEffect(() => { if (overview) arrival.current = null; else departure.current = null; }, [overview]);
  useEffect(() => { if (!overview) clearRoomLabels(); return clearRoomLabels; }, [overview]);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const reset = () => { pointerX.current = 0; invalidate(); };
    const updatePreference = () => { canMove.current = !preference.matches; reset(); };
    const move = (event: PointerEvent) => {
      if (!canMove.current || paused || journey.current || event.pointerType !== 'mouse') return;
      pointerX.current = THREE.MathUtils.clamp(event.clientX / window.innerWidth * 2 - 1, -1, 1);
      invalidate();
    };
    const visibility = () => { if (document.hidden) reset(); else invalidate(); };
    updatePreference();
    // Capture page-wide input before shelf objects or HTML overlays handle it.
    window.addEventListener('pointermove', move, { capture: true, passive: true });
    document.documentElement.addEventListener('pointerleave', reset);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', visibility);
    preference.addEventListener('change', updatePreference);
    return () => {
      window.removeEventListener('pointermove', move, true);
      document.documentElement.removeEventListener('pointerleave', reset);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', visibility);
      preference.removeEventListener('change', updatePreference);
    };
  }, [paused, invalidate]);

  useEffect(() => {
    pan.current = THREE.MathUtils.clamp(pan.current, -maxPan, maxPan);
    invalidate();
  }, [maxPan, invalidate]);

  // Horizontal touch drags pan the close-up; vertical ones stay with the page.
  useEffect(() => {
    if (!closeUp) { pan.current = 0; drag.current = null; invalidate(); return; }
    const element = gl.domElement;
    const previousTouchAction = element.style.touchAction;
    element.style.touchAction = 'pan-y';
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' || paused || journey.current) return;
      drag.current = { id: event.pointerId, x: event.clientX, pan: pan.current };
    };
    const move = (event: PointerEvent) => {
      if (drag.current?.id !== event.pointerId) return;
      pan.current = THREE.MathUtils.clamp(drag.current.pan - (event.clientX - drag.current.x) / zoom.current, -maxPan, maxPan);
      invalidate();
    };
    const up = (event: PointerEvent) => { if (drag.current?.id === event.pointerId) drag.current = null; };
    element.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      element.style.touchAction = previousTouchAction;
      element.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [closeUp, paused, maxPan, gl, invalidate]);

  // Exploring the overview: a zoom factor on the fitted view, and a pan in world units along the view.
  const view = useRef({ zoom: 1, x: 0, y: 0 });
  /** Where the view is gliding to after a button press; dragging, pinching and the wheel move it directly. */
  const viewGoal = useRef<{ zoom: number; x: number; y: number } | null>(null);
  const insetsKey = overviewInsets?.join() ?? '';
  useEffect(() => { view.current = { zoom: 1, x: 0, y: 0 }; viewGoal.current = null; invalidate(); }, [explore, invalidate]);
  useEffect(() => {
    if (!explore || !overview) return;
    const element = gl.domElement;
    const fitted = () => frameOverview(size.width, size.height, overviewInsets).zoom;
    type View = typeof view.current;
    /** Keep part of the room on screen whatever the zoom. */
    const clamp = (state: View) => {
      const [low, high] = ROOM_BOUNDS, reach = Math.max(high[0] - low[0], high[1] - low[1]) * 0.6;
      state.x = THREE.MathUtils.clamp(state.x, -reach, reach);
      state.y = THREE.MathUtils.clamp(state.y, -reach, reach);
    };
    /** Zoom `state` by `factor` keeping the room point under (px, py) — canvas pixels from its centre — in place. */
    const zoomState = (state: View, factor: number, px = 0, py = 0) => {
      const base = fitted(), before = base * state.zoom;
      const zoom = THREE.MathUtils.clamp(state.zoom * factor, 1, EXPLORE_MAX_ZOOM), after = base * zoom;
      state.x += px * (1 / before - 1 / after);
      state.y -= py * (1 / before - 1 / after);
      state.zoom = zoom;
      if (zoom === 1) { state.x = 0; state.y = 0; }
      clamp(state);
    };
    const panState = (state: View, dx: number, dy: number) => {
      const scale = fitted() * state.zoom;
      state.x -= dx / scale; state.y += dy / scale;
      clamp(state);
    };
    // Direct input moves the view at once and drops any glide in progress.
    const zoomAt = (factor: number, px = 0, py = 0) => { viewGoal.current = null; zoomState(view.current, factor, px, py); invalidate(); };
    const panBy = (dx: number, dy: number) => { viewGoal.current = null; panState(view.current, dx, dy); invalidate(); };
    /** Button presses glide there, building on a glide already under way; reduced motion moves at once. */
    const glide = (change: (state: View) => void) => {
      const goal = { ...(viewGoal.current ?? view.current) };
      change(goal);
      if (canMove.current) viewGoal.current = goal;
      else { viewGoal.current = null; view.current = goal; }
      invalidate();
    };
    const local = (event: { clientX: number; clientY: number }) => {
      const rect = element.getBoundingClientRect();
      return [event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2] as const;
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const [px, py] = local(event);
      zoomAt(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0018)), px, py);
    };
    // One pointer pans; two (a pinch) zoom about their midpoint.
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      element.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
      element.dataset.exploring = 'dragging';
    };
    const move = (event: PointerEvent) => {
      const previous = pointers.get(event.pointerId);
      if (!previous) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) panBy(event.clientX - previous.x, event.clientY - previous.y);
      else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()], distance = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch) { const [px, py] = local({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 }); zoomAt(distance / pinch, px, py); }
        pinch = distance;
      }
    };
    const up = (event: PointerEvent) => {
      pointers.delete(event.pointerId); pinch = 0;
      if (!pointers.size) delete element.dataset.exploring;
    };
    const command = (event: Event) => {
      const detail = (event as CustomEvent<RoomViewCommand>).detail;
      if (detail.type === 'in') glide(state => zoomState(state, EXPLORE_STEP));
      else if (detail.type === 'out') glide(state => zoomState(state, 1 / EXPLORE_STEP));
      else if (detail.type === 'reset') glide(state => Object.assign(state, { zoom: 1, x: 0, y: 0 }));
      else if (detail.type === 'pan') glide(state => panState(state, detail.x, detail.y));
    };
    const previousTouchAction = element.style.touchAction, previousCursor = element.style.cursor;
    element.style.touchAction = 'none'; element.style.cursor = 'grab';
    element.dataset.explore = 'true';
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('pointerdown', down);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', up);
    window.addEventListener('room-view', command);
    return () => {
      element.style.touchAction = previousTouchAction; element.style.cursor = previousCursor;
      delete element.dataset.explore; delete element.dataset.exploring;
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', up);
      element.removeEventListener('pointercancel', up);
      window.removeEventListener('room-view', command);
    };
    // insetsKey stands for overviewInsets, whose identity changes every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [explore, overview, gl, size.width, size.height, insetsKey, invalidate]);

  // Run before the cases so their inspection transforms use this frame's camera.
  useFrame((_, delta) => {
    if (document.hidden) return;
    if (overview) {
      const framing = frameOverview(size.width, size.height, overviewInsets);
      if (explore) {
        const goal = viewGoal.current;
        if (goal) {
          // Ease towards the goal: zoom on a log scale so zooming in and out feel alike.
          const ease = 1 - Math.exp(-Math.min(delta, 1 / 30) * EXPLORE_GLIDE_RATE), current = view.current;
          current.x += (goal.x - current.x) * ease; current.y += (goal.y - current.y) * ease;
          current.zoom = Math.exp(THREE.MathUtils.lerp(Math.log(current.zoom), Math.log(goal.zoom), ease));
          const scale = framing.zoom * current.zoom;
          if (Math.hypot(goal.x - current.x, goal.y - current.y) * scale < 0.3 && Math.abs(goal.zoom / current.zoom - 1) < 0.002) {
            view.current = goal; viewGoal.current = null;
          } else invalidate();
        }
        // The explored view: the fitted framing, moved along the view and zoomed in.
        framing.position.addScaledVector(OVERVIEW_RIGHT, view.current.x).addScaledVector(OVERVIEW_UP, view.current.y);
        framing.target.addScaledVector(OVERVIEW_RIGHT, view.current.x).addScaledVector(OVERVIEW_UP, view.current.y);
        framing.zoom *= view.current.zoom;
        gl.domElement.dataset.viewZoom = view.current.zoom.toFixed(2);
      }
      camera.position.copy(framing.position);
      camera.lookAt(framing.target);
      if (camera instanceof THREE.OrthographicCamera) { camera.zoom = framing.zoom; camera.updateProjectionMatrix(); }
      // The view axis point nearest the room's middle, so turns pivot on the room.
      const back = arrivalBack.set(0, 0, 1).applyQuaternion(camera.quaternion);
      const centre = framing.position.clone().addScaledVector(back, ROOM_MIDDLE.clone().sub(framing.position).dot(back));
      let pose: CameraPose = { centre, quaternion: camera.quaternion.clone(), zoom: framing.zoom };
      let phase = 'overview';
      // Returning home zooms back out of the shelf rather than cutting to the room.
      if (wasShelf.current) {
        wasShelf.current = false;
        if (shelfPose.current && canMove.current) departure.current = { ...shelfPose.current, elapsed: 0 };
      }
      if (departure.current && camera instanceof THREE.OrthographicCamera) {
        departure.current.elapsed += Math.min(delta, ZOOM_STEP_LIMIT);
        const progress = Math.min(1, departure.current.elapsed / ARRIVAL_SECONDS);
        pose = blendPose(camera, departure.current, pose, easeInOutQuad(progress), 40);
        if (progress === 1) departure.current = null;
        else { phase = 'depart'; invalidate(); }
      }
      markDeparture(!!departure.current);
      // Going up to a laptop: glide from the room straight onto its screen, and back out again.
      const towards = screen ? 1 : 0;
      if (screenMix.current !== towards) {
        screenMix.current = canMove.current ? THREE.MathUtils.clamp(screenMix.current + Math.sign(towards - screenMix.current) * Math.min(delta, ZOOM_STEP_LIMIT) / SCREEN_SECONDS, 0, 1) : towards;
        invalidate();
      }
      const focus = lastScreen.current;
      if (screenMix.current > 0 && focus && camera instanceof THREE.OrthographicCamera) {
        screenTarget.set(...focus.centre);
        screenPosition.set(...focus.normal).multiplyScalar(60).add(screenTarget);
        screenLook.position.copy(screenPosition); screenLook.lookAt(screenTarget);
        const frame = screenFrame(size.width, size.height, focus);
        pose = blendPose(camera, pose, { centre: screenTarget.clone(), quaternion: screenLook.quaternion.clone(), zoom: frame.zoom }, easeInOutQuad(screenMix.current), 60);
        phase = screenMix.current === 1 ? 'screen' : 'to-screen';
      }
      cutWalls(gl, camera, screenMix.current > 0 ? focus : null);
      document.documentElement.dataset.computer = screenMix.current === 1 && screen ? 'arrived' : screenMix.current > 0 ? 'moving' : '';
      if (screenMix.current === 1 && screen) {
        const frame = screenFrame(size.width, size.height, screen);
        document.documentElement.style.setProperty('--computer-width', `${frame.width}px`);
        document.documentElement.style.setProperty('--computer-height', `${frame.height}px`);
      }
      camera.updateMatrixWorld();
      if (!overviewInsets) anchorRoomLabels(gl.domElement, framing, units);
      overviewPose.current = pose;
      wasOverview.current = true;
      onCameraState(phase, (ROOM.left + ROOM.right) / 2, framing.zoom / baseZoom);
      zoom.current = baseZoom;
      return;
    }
    // The laptop screen is only ever reached from the whole room.
    if (screenMix.current) { screenMix.current = 0; document.documentElement.dataset.computer = ''; cutWalls(gl, camera, null); }
    // Leaving the home overview zooms into the chosen shelf instead of cutting
    // to it. Start here, not in an effect, so no frame shows the shelf first.
    if (wasOverview.current) {
      wasOverview.current = false;
      if (overviewPose.current && canMove.current) {
        arrival.current = { ...overviewPose.current, elapsed: 0 };
        onTravelChange?.(true);
      }
    }
    let zoomFactor = 1;
    let phase = 'settled';
    if (journey.current) {
      // Bound frame-time advances so a slow renderer still shows every phase.
      journey.current.elapsed += Math.min(delta, 0.05);
      const progress = canMove.current ? Math.min(1, journey.current.elapsed / 2.2) : 1;
      const frame = cameraJourney(progress, journey.current.from, journey.current.to);
      unitX.current = frame.x; zoomFactor = frame.zoom; phase = frame.phase;
      if (progress === 1) { journey.current = null; onTravelChange?.(false); }
      else invalidate();
    }
    const target = canMove.current ? pointerX.current : 0;
    if (!paused && !journey.current) {
      offset.current = THREE.MathUtils.lerp(offset.current, target, 1 - Math.exp(-Math.min(delta, 0.05) * 7));
      if (Math.abs(offset.current - target) < 0.0005) offset.current = target;
    }
    // Ease between the wide and close framings when the route changes.
    const zoomStep = 1 - Math.exp(-Math.min(delta, 0.05) * 6);
    zoom.current = Math.abs(zoom.current - baseZoom) < 0.05 ? baseZoom : THREE.MathUtils.lerp(zoom.current, baseZoom, zoomStep);
    if (zoom.current !== baseZoom) invalidate();
    const travel = offset.current * (size.width < 650 ? 0.16 : 0.35) + pan.current;
    // Translate the camera and its target together to pan without changing its angle.
    // Lift the widened view to include the full-size lamp and higher gallery.
    const liftStep = 1 - Math.exp(-Math.min(delta, 0.05) * 6), liftGoal = tops ? 1 : 0;
    topsLift.current = Math.abs(topsLift.current - liftGoal) < 0.002 ? liftGoal : THREE.MathUtils.lerp(topsLift.current, liftGoal, liftStep);
    if (topsLift.current !== liftGoal) invalidate();
    const roomLift = (1 - zoomFactor) / (1 - 0.66) * 0.95 + topsLift.current * TOPS_CENTRE_LIFT;
    camera.position.set(SHELF_CAMERA_POSITION[0] + unitX.current + travel, SHELF_CAMERA_POSITION[1] + roomLift, SHELF_CAMERA_POSITION[2]);
    const lookTarget = arrivalTarget.set(SHELF_CAMERA_TARGET[0] + unitX.current + travel, SHELF_CAMERA_TARGET[1] + roomLift, SHELF_CAMERA_TARGET[2]);
    camera.lookAt(lookTarget);
    if (camera instanceof THREE.OrthographicCamera) {
      camera.zoom = zoom.current * zoomFactor; camera.updateProjectionMatrix();
    }
    let pose: CameraPose = { centre: lookTarget.clone(), quaternion: camera.quaternion.clone(), zoom: camera.zoom };
    if (arrival.current && camera instanceof THREE.OrthographicCamera) {
      // Blend from the overview pose into this frame's shelf pose.
      arrival.current.elapsed += Math.min(delta, ZOOM_STEP_LIMIT);
      const progress = Math.min(1, arrival.current.elapsed / ARRIVAL_SECONDS);
      pose = blendPose(camera, arrival.current, pose, easeInOutQuad(progress), camera.position.distanceTo(lookTarget));
      phase = 'arrive';
      if (progress === 1) { arrival.current = null; onTravelChange?.(false); }
      else invalidate();
    }
    shelfPose.current = pose;
    wasShelf.current = true;
    camera.updateMatrixWorld();
    onCameraState(phase, unitX.current, zoomFactor);
    if (!paused && offset.current !== target) invalidate();
  }, -1);

  return null;
}

function ShelfUnit({ games, selectedId, onSelect, inspectedId, face, onDismiss, onRemove, canRemove, portal, teasedId, interactive = true, onAssetReady, inspectionInsets, labels, type = 'game' }: ShelfProps & { portal: RefObject<HTMLDivElement>; onAssetReady: OnAssetReady; type?: MediaType }) {
  const wood = useMemo(() => makeWood(type), [type]);
  const caseResources = useMemo(() => makeCaseResources(type), [type]);
  useEffect(() => () => Object.values(caseResources).forEach(resource => resource.dispose()), [caseResources]);
  const { columns, scale: caseScale, spacing, placements } = useMemo(() => shelfLayout(games.length, type), [games.length, type]);
  const heightRatio = type === 'music' ? 1.04 / 1.47 : 1;
  const inspectedIndex = games.findIndex(game => game.id === inspectedId);
  const gapNeighborIndex = inspectedIndex >= 0 && (inspectedIndex + 1) % columns !== 0
    && inspectedIndex + 1 < games.length ? inspectedIndex + 1 : -1;
  const gapAngle = Math.min(0.16, Math.asin(Math.min(1, spacing / (1.47 * heightRatio * caseScale))) * 0.9);
  useEffect(() => () => wood.dispose(), [wood]);
  return <>
    <Wood position={[0, 1.85, -0.38]} size={[6.6, 3.62, 0.12]} texture={wood} color={type === 'game' ? '#b99a77' : '#eee3cd'} />
    <Wood position={[-3.26, 1.85, 0.18]} size={[0.16, 3.8, 1.25]} texture={wood} color={type === 'game' ? '#b99a77' : '#eee3cd'} />
    <Wood position={[3.26, 1.85, 0.18]} size={[0.16, 3.8, 1.25]} texture={wood} color={type === 'game' ? '#b99a77' : '#eee3cd'} />
    {[0.18, 1.94, 3.69].map((y) => <Wood key={y} position={[0, y, 0.18]} size={[6.67, 0.15, 1.25]} texture={wood} color={type === 'game' ? '#b99a77' : '#eee3cd'} />)}
    <CabinetOcclusion />
    {games.map((game, index) => <MemoGameCase key={game.id} game={game} index={index} scale={caseScale}
      position={placements[index].position} lean={placements[index].lean} gapLean={index === gapNeighborIndex ? gapAngle : 0}
      selected={game.id === selectedId} onSelect={onSelect} inspected={game.id === inspectedId} face={game.id === inspectedId ? face : 'front'} onDismiss={onDismiss} onRemove={onRemove} canRemove={canRemove} portal={portal} teased={game.id === teasedId} interactive={interactive} onAssetReady={onAssetReady} resources={caseResources} inspectionInsets={inspectionInsets} labels={labels} />)}
    {inspectedId && <mesh position={[0, 1.83, 2]} onClick={event => { event.stopPropagation(); if (interactive) onDismiss(); }}>
      <planeGeometry args={[20, 20]} />
      <meshBasicMaterial color="#302f27" transparent opacity={0.38} depthWrite={false} />
    </mesh>}
    {/* The wall above each unit is left for the member's own frames and posters. */}
    {type === 'game' ? <ShelfDressing interactive={interactive && !inspectedId} /> : <MediaDressing type={type} />}
  </>;
}

/** How far back along its own direction the key light sits, so the whole room is in front of it. */
const KEY_LIGHT_DISTANCE = 70;

/**
 * The key light's shadow volume, fitted around the whole room box as the light sees it, so a
 * piece of furniture casts its shadow wherever it is moved, including the front of the room.
 */
function fitShadowToRoom(position: THREE.Vector3, target: THREE.Vector3) {
  const camera = new THREE.OrthographicCamera();
  camera.position.copy(position); camera.lookAt(target); camera.updateMatrixWorld();
  const [low, high] = ROOM_BOUNDS;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const corner = new THREE.Vector3();
  for (const x of [low[0], high[0]]) for (const y of [low[1], high[1]]) for (const z of [low[2], high[2]]) {
    corner.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
    [corner.x, corner.y, -corner.z].forEach((value, axis) => { min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value); });
  }
  const pad = 1;
  return { left: min[0] - pad, right: max[0] + pad, bottom: min[1] - pad, top: max[1] + pad, near: Math.max(0.5, min[2] - pad), far: max[2] + pad };
}

function RoomLighting({ unitPositions, room }: { unitPositions: number[]; room: boolean }) {
  const left = Math.min(...unitPositions);
  const right = Math.max(...unitPositions);
  const center = (left + right) / 2;
  const target = useMemo(() => {
    const object = new THREE.Object3D();
    object.position.set(center, 1.8, 0);
    return object;
  }, [center]);
  const { gl, invalidate } = useThree();
  const daylight = useDaylight();
  // The key light is the window: it drops and swings further from the left as
  // the sun gets low, so shadows lengthen through the day.
  const elevation = Math.round(daylight.key.elevation * 20) / 20;
  const sill: [number, number, number] = [center - 3 - (8 - elevation) * 0.6, elevation, 6];
  // Cover every cabinet, wall print and their cast shadows, independently of the viewing
  // camera: a volume that moved with it would clip neighbouring units during the zoom-out and
  // make stationary shadows slide as the camera pans. The furnished room covers the whole room.
  const shadow = useMemo(() => {
    if (!room) {
      const width = (right - left) / 2 + (unitPositions.length > 1 ? 11 : 6), height = 5 + (right - left) / 4;
      return { position: sill, left: -width, right: width, bottom: -height, top: height, near: 0.5, far: 40, mapSize: [2048, 2048] as [number, number] };
    }
    const aim = target.position, position = new THREE.Vector3(...sill).sub(aim).normalize().multiplyScalar(KEY_LIGHT_DISTANCE).add(aim);
    const fit = fitShadowToRoom(position, aim);
    // About 60 texels a unit across the room, in the volume's own proportions.
    const ratio = (fit.top - fit.bottom) / (fit.right - fit.left);
    return { position: position.toArray() as [number, number, number], ...fit, mapSize: [4096, Math.min(4096, Math.ceil(4096 * ratio / 256) * 256)] as [number, number] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, left, right, unitPositions.length, elevation, target]);
  const key = useRef<THREE.DirectionalLight>(null);
  useEffect(() => {
    key.current?.shadow.camera.updateProjectionMatrix();
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    invalidate();
    return () => { gl.shadowMap.autoUpdate = true; };
  }, [gl, invalidate, shadow]);
  useEffect(() => {
    gl.domElement.dataset.daylight = daylight.phase;
    return () => { delete gl.domElement.dataset.daylight; };
  }, [gl, daylight.phase]);
  // The environment probe carries most of the soft fill, so the flat ambient
  // term stays low and a cool, shadowless fill from the right separates the
  // warm key side from the shaded side of each object.
  return <>
    <SceneEnvironment intensity={daylight.environment} />
    <ambientLight intensity={0.42 * daylight.fill} color="#fff4e6" />
    <hemisphereLight args={['#f5f1e6', '#a8957c']} intensity={0.5 * daylight.fill} />
    <primitive object={target} />
    <directionalLight target={target} position={[center + 8, 4, 5]} intensity={0.25 * daylight.fill} color="#dfe8f0" />
    <directionalLight ref={key} key={shadow.mapSize.join('x')} target={target} position={shadow.position} intensity={daylight.key.intensity} color={daylight.key.color} castShadow
      shadow-mapSize={shadow.mapSize} shadow-bias={-0.00015} shadow-normalBias={0.025} shadow-radius={8}
      shadow-camera-near={shadow.near} shadow-camera-far={shadow.far} shadow-camera-left={shadow.left} shadow-camera-right={shadow.right} shadow-camera-top={shadow.top} shadow-camera-bottom={shadow.bottom} />
  </>;
}

/**
 * Shadows are drawn on demand (see RoomLighting), so anything that moves in the room has to
 * ask for a fresh shadow map, or the old shadow stays where a piece used to stand.
 */
function ShadowRefresh({ design }: { design: RoomDesign }) {
  const { gl, invalidate } = useThree();
  const layout = JSON.stringify([design.furniture, design.shelves, design.openings, design.decor]);
  useEffect(() => { gl.shadowMap.needsUpdate = true; invalidate(); }, [layout, gl, invalidate]);
  return null;
}

type SceneTypeProps = Pick<ShelfProps, 'games' | 'activeMediaType' | 'design' | 'onlyFilledShelves'>;
const sceneTypes = (props: SceneTypeProps): readonly MediaType[] =>
  props.activeMediaType ? MEDIA_TYPES : [mediaTypeOf(props.games[0] ?? { mediaType: 'game' } as Game)];

/** The units actually drawn: in a furnished room, only the shelves its owner has placed. */
function standingTypes(props: SceneTypeProps): MediaType[] {
  const design = props.design ?? DEFAULT_ROOM_DESIGN;
  const placed = sceneTypes(props).filter(type => !props.activeMediaType || design.shelves[type] !== undefined);
  // In someone else's room, their units only show once something is on them.
  return props.onlyFilledShelves ? placed.filter(type => props.games.some(item => mediaTypeOf(item) === type)) : placed;
}

function Room(props: ShelfProps & { portal: RefObject<HTMLDivElement>; onAssetReady: OnAssetReady; onCameraState: (phase: string, x: number, zoom: number) => void }) {
  const [travelling, setTravelling] = useState(false);
  const travelChange = useCallback((moving: boolean) => { setTravelling(moving); props.onTravelChange?.(moving); }, [props.onTravelChange]);
  const types = sceneTypes(props);
  const active = props.activeMediaType ?? types[0];
  const design = props.design ?? DEFAULT_ROOM_DESIGN;
  // Every type has a place for the camera and light, so a unit added later doesn't move them;
  // a unit the owner hasn't added to their room uses its usual place but isn't drawn.
  const units = useMemo(() => ({ ...DEFAULT_ROOM_DESIGN.shelves, ...design.shelves }), [design.shelves]);
  const standing = standingTypes(props);
  // In a member's room the close-up rises to show what they were drawn on top of the cabinet.
  const tops = !!props.drawn?.some(entry => entry.mediaType === active);
  const desk = props.computer ? design.furniture.find(piece => piece.id === props.computer && hasComputer(piece.kind)) : undefined;
  const screenKey = desk ? `${desk.kind},${desk.x},${desk.z},${desk.turn}` : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const screen = useMemo(() => desk ? laptopScreen(desk) : null, [screenKey]);
  return <>
    <ShelfCamera overview={props.overview} browse={props.interactive !== false && !props.overview} paused={!!props.inspectedId || props.interactive === false} activeMediaType={props.activeMediaType} onTravelChange={travelChange} onCameraState={props.onCameraState} units={units}
      overviewInsets={props.overviewInsets} explore={props.explore} tops={tops} screen={props.overview ? screen : null} />
    {/* Lit for every cabinet's place, so a shelf arriving doesn't move the light or shadows. */}
    <RoomLighting unitPositions={types.map(type => props.activeMediaType ? units[type] : 0)} room={!!props.activeMediaType} />
    {props.activeMediaType && <>
      <RoomFurnishings design={design} shelves={standing} focus={props.overview ? null : units[active]} computer={props.overview ? desk?.id : null}
        onComputer={props.overview && props.drawnInteractive ? props.onOpenComputer : undefined} />
      <ShadowRefresh design={design} />
      {roomArtwork(props.games, design).map(frame => <DropIn key={frame.id} x={frame.position[0]}><WallPrint id={frame.id} artwork={frame.artwork} onAssetReady={props.onAssetReady} position={frame.position} rotationY={frame.rotationY} size={frame.size} framed={frame.framed} frameColour={frame.frameColour} tilt={frame.tilt} /></DropIn>)}
      {design.decor.filter(piece => piece.kind === 'shelf').map(piece => <DropIn key={piece.id} x={wallPoint(piece.wall, piece.u, piece.v, 0).position[0]}><FloatingShelf piece={piece} /></DropIn>)}
      {design.decor.filter(piece => piece.kind === 'clock').map(piece => { const { position, rotationY } = wallPoint(piece.wall, piece.u, piece.v, 0);
        return <DropIn key={piece.id} x={position[0]}><WallClock position={position} rotationY={rotationY} colour={decorColour(piece)} /></DropIn>; })}
    </>}
    {/* The furnished room has its own walls; a single unit needs a shadow catcher. */}
    {!props.activeMediaType && <mesh position={[0, 1.85, -0.58]} receiveShadow><planeGeometry args={[14, 12]} /><shadowMaterial transparent opacity={0.12} /></mesh>}
    {standing.map(type => <group key={type} position={[props.activeMediaType ? units[type] : 0, 0, 0]}><DropIn x={props.activeMediaType ? units[type] : 0}>
      <ShelfUnit {...props} games={props.activeMediaType ? props.games.filter(item => mediaTypeOf(item) === type) : props.games} type={type} interactive={props.interactive !== false && type === active && !travelling} inspectedId={type === active && !travelling ? props.inspectedId : null} />
      {props.activeMediaType && props.drawn && <DrawnCases cases={props.drawn.filter(entry => entry.mediaType === type)} interactive={!!props.drawnInteractive && !travelling} onOpen={props.onOpenDrawn} />}
    </DropIn></group>)}
  </>;
}

function SceneReady({ ready, onReady }: { ready: boolean; onReady: () => void }) {
  const scheduled = useRef<number | null>(null);
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => {
    if (ready) invalidate();
    return () => { if (scheduled.current !== null) cancelAnimationFrame(scheduled.current); scheduled.current = null; };
  }, [ready, onReady, invalidate]);
  useFrame(() => {
    if (ready && scheduled.current === null) {
      // Reveal only after a frame containing all the ready assets has rendered.
      scheduled.current = requestAnimationFrame(onReady);
    }
  });
  return null;
}

function ShelfScene(props: ShelfProps) {
  // A stable portal keeps all printed backs mounted independently of Canvas's event root.
  const portal = useRef<HTMLDivElement>(null!);
  const [assets, setAssets] = useState<Record<string, Partial<Record<SceneAssetKind, string>>>>({});
  const [renderedGames, setRenderedGames] = useState<string | null>(null);
  const onAssetReady = useCallback<OnAssetReady>((id, kind, source) => {
    setAssets(current => current[id]?.[kind] === source ? current : { ...current, [id]: { ...current[id], [kind]: source } });
  }, []);
  const additionalArtwork = props.activeMediaType ? [
    ...roomArtwork(props.games, props.design ?? DEFAULT_ROOM_DESIGN).map(frame => ({ id: frame.id, cover: frame.artwork.cover })),
  ] : [];
  // Only what's drawn can report ready: an album with no music shelf in the room (never placed,
  // or taken out with things still on it) is kept but not shown, and must not hold the loader.
  const standing = standingTypes(props);
  const shown = props.activeMediaType ? props.games.filter(game => standing.includes(mediaTypeOf(game))) : props.games;
  const loaded = shown.reduce((count, game) => count
    + Number(assets[game.id]?.cover === game.cover) + Number(assets[game.id]?.spine === game.title),
    0) + additionalArtwork.filter(item => assets[item.id]?.cover === item.cover).length;
  const assetCount = shown.length * 2 + additionalArtwork.length;
  // Compared by content, not identity: a re-render that hands over an equal list (moving
  // furniture, resizing a panel) must not bring the loading screen back.
  const gamesKey = props.games.map(game => `${game.id}\u0000${game.cover ?? ''}\u0000${game.title}`).join('\u0001');
  // One item that never reports (a cover that hangs, a title that can't be set) must not hide the
  // whole room: once nothing has arrived for a while, show it, and let any stragglers fill in.
  const [stalledGames, setStalledGames] = useState<string | null>(null);
  const assetsReady = loaded === assetCount || stalledGames === gamesKey;
  useEffect(() => {
    if (assetsReady) return;
    const timer = window.setTimeout(() => setStalledGames(gamesKey), ASSET_STALL_MS);
    return () => window.clearTimeout(timer);
  }, [assetsReady, loaded, gamesKey]);
  const loading = !assetsReady || renderedGames !== gamesKey;
  const onSceneReady = useCallback(() => { setRenderedGames(gamesKey); props.onReady?.(); }, [gamesKey, props.onReady]);
  const progress = (loaded + Number(renderedGames === gamesKey)) / (assetCount + 1) * 100;
  useEffect(() => { if (!loading) props.onReady?.(); }, [loading, props.onReady]);
  const { onLoadingChange } = props;
  useEffect(() => { onLoadingChange?.(loading); }, [loading, onLoadingChange]);
  const sceneElement = useRef<HTMLDivElement>(null);
  // Returning home from a shelf: hide the home copy before the route's first
  // paint. The camera clears this once it has pulled back to the room.
  const wasOverview = useRef(props.overview);
  useLayoutEffect(() => {
    const returning = props.overview && !wasOverview.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    wasOverview.current = props.overview;
    if (returning) markDeparture(true);
  }, [props.overview]);
  const cameraState = useCallback((phase: string, x: number, zoom: number) => {
    if (!sceneElement.current) return;
    sceneElement.current.dataset.cameraPhase = phase;
    sceneElement.current.dataset.cameraX = String(x);
    sceneElement.current.dataset.cameraZoom = String(zoom);
  }, []);
  return <div ref={sceneElement} data-active-unit={props.activeMediaType ?? 'game'} data-unit-count={props.activeMediaType ? 3 : 1} data-shelf-layout="spines" data-tease-id={props.teasedId ?? ''} aria-busy={loading} style={{ width: '100%', height: '100%', position: 'relative' }}>
    <div ref={portal} className={loading ? 'scene-loading-content' : undefined} aria-hidden={loading || undefined} inert={loading} style={{ width: '100%', height: '100%', visibility: loading ? 'hidden' : 'visible' }}><Canvas orthographic camera={{ position: SHELF_CAMERA_POSITION, zoom: 90, near: -1000, far: 150 }} shadows="percentage" frameloop="demand" dpr={[1, 1.5]}
    gl={{ antialias: true, alpha: true, powerPreference: "low-power" }} style={{ width: "100%", height: "100%" }}>
    {/* The first time the furnished room is uncovered, its furniture drops in, left to right. */}
    <RoomIntro enabled={!!props.activeMediaType} begin={!loading}>
      <Room {...props} onCameraState={cameraState} portal={portal} onAssetReady={onAssetReady} />
    </RoomIntro>
    <SceneReady ready={assetsReady && loading} onReady={onSceneReady} />
  </Canvas></div>
    {loading && <div className="scene-loading-overlay"><SceneLoading progress={progress} /></div>}
  </div>;
}

/** Memoised so club state the room doesn't show (a form draft, say) never re-renders the 3D tree. */
export default memo(ShelfScene);

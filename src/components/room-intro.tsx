"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import type * as THREE from "three";
import { ROOM } from "@/lib/room-layout";

/**
 * The first time the furnished room appears, its furniture drops into place one piece after
 * another, left to right. It plays once per scene: navigating never replays it, and a piece
 * added later (in the editor, say) simply appears where it was put.
 */

/** How high above its place each piece starts, in scene units (the ceiling line is 21.5). */
const DROP_HEIGHT = 26;
/** How long one piece takes to fall and settle, in seconds. */
const DROP_TIME = 0.8;
/** The gap between the leftmost piece starting to fall and the rightmost one. */
const STAGGER = 1.1;
/** A beat after the loader clears, so the empty room registers before the first piece lands. */
const LEAD_IN = 0.2;

/** `start` is when the drop began, in seconds; -1 until its first frame is drawn. */
type IntroState = { phase: "waiting" | "playing" | "off"; start: number };
const IntroContext = createContext<IntroState>({ phase: "off", start: -1 });

const now = () => performance.now() / 1000;
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** When a piece at `x` starts to fall, after the intro's start. */
function delayAt(x: number) {
  const across = Math.min(1, Math.max(0, (x - ROOM.left) / (ROOM.right - ROOM.left)));
  return LEAD_IN + across * STAGGER;
}

/** The share of the drop height still left to fall: an accelerating fall, then one small hop. */
/** The point in a piece's drop when it first touches down. */
const IMPACT = 0.7;

function remaining(t: number) {
  if (t <= 0) return 1;
  if (t >= 1) return 0;
  if (t < IMPACT) { const f = t / IMPACT; return 1 - f * f; }
  const hop = (t - IMPACT) / (1 - IMPACT);
  return 0.035 * 4 * hop * (1 - hop);
}

/** How far `x`'s piece is through its drop: 0 still waiting above the room, 1 landed. */
function progressAt(intro: IntroState, x: number, at = now()) {
  if (intro.phase === "off") return 1;
  if (intro.phase === "waiting" || intro.start < 0) return 0;
  return (at - intro.start - delayAt(x)) / DROP_TIME;
}

/** Whether the intro is over (or never ran), so pieces stand where they belong. */
export function introSettled(intro: IntroState, at = now()) {
  return intro.phase === "off" || (intro.phase === "playing" && intro.start >= 0 && at - intro.start > LEAD_IN + STAGGER + DROP_TIME);
}

export function useRoomIntro() {
  return useContext(IntroContext);
}

/**
 * Holds the furniture up out of sight until `begin` (the loader has cleared), then lets it fall.
 * `enabled` is false where there's no furnished room to drop into, such as a lone shelf.
 */
export function RoomIntro({ enabled, begin, children }: { enabled: boolean; begin: boolean; children: ReactNode }) {
  const [intro] = useState<IntroState>(() => ({ phase: enabled && !reducedMotion() ? "waiting" : "off", start: -1 }));
  const { gl, invalidate } = useThree();
  const finished = useRef(false);
  useEffect(() => {
    if (begin && intro.phase === "waiting") {
      // The first scene shown wasn't a furnished room: there's nothing to drop into later either.
      intro.phase = enabled ? "playing" : "off";
      // The clock starts on the first frame drawn (see below), not now: a tab opened in the
      // background draws nothing, and the drop would be over before anyone saw it.
      intro.start = -1;
      invalidate();
    } else if (!begin && intro.phase === "playing" && !introSettled(intro)) {
      // The loader came back before the drop finished (the saved room or collection arrived just
      // after a quick first load, say): put everything back up and start again once it clears.
      intro.phase = "waiting";
      intro.start = -1;
      finished.current = false;
      invalidate();
    }
  }, [begin, enabled, intro, invalidate]);
  // Shadows are drawn on demand; while pieces fall, each frame needs a fresh shadow map.
  // One frame more after the last piece lands, so everything waiting on the intro sees it settled.
  useFrame(() => {
    if (intro.phase !== "playing" || finished.current) return;
    if (intro.start < 0) intro.start = now();
    gl.shadowMap.needsUpdate = true;
    if (introSettled(intro)) finished.current = true;
    invalidate();
  });
  return <IntroContext.Provider value={intro}>{children}</IntroContext.Provider>;
}

/** One piece of the room that drops in during the intro; `x` is where it stands, left to right. */
export function DropIn({ x, children }: { x: number; children: ReactNode }) {
  const intro = useRoomIntro();
  const group = useRef<THREE.Group>(null);
  useFrame(() => {
    const root = group.current;
    // Once the whole intro has settled it never rewinds, so a landed piece is left alone.
    if (!root || (root.position.y === 0 && root.visible && introSettled(intro))) return;
    const t = progressAt(intro, x);
    root.position.y = remaining(t) * DROP_HEIGHT;
    // Hidden until it starts to fall, so nothing hangs above the room in the overview.
    root.visible = t > 0;
  });
  // Raised and hidden from the very first frame, so the loader never uncovers furniture already
  // in place. Fixed at mount: from then on the frame loop alone moves the group, and a re-render
  // mid-fall must not snap it back.
  const [initial] = useState(() => {
    const waiting = progressAt(intro, x) <= 0;
    return { position: [0, waiting ? DROP_HEIGHT : 0, 0] as [number, number, number], visible: !waiting };
  });
  return <group ref={group} position={initial.position} visible={initial.visible}>{children}</group>;
}

/**
 * Something that belongs to a piece but stays on the floor or wall, like its contact shadow or a
 * lamp's glow: hidden until the piece standing at `x` lands, then shown where it always was.
 */
export function Landing({ x, children }: { x: number; children: ReactNode }) {
  const intro = useRoomIntro();
  const group = useRef<THREE.Group>(null);
  useFrame(() => {
    const root = group.current;
    if (!root || (root.visible && introSettled(intro))) return;
    root.visible = progressAt(intro, x) >= IMPACT;
  });
  const [visible] = useState(() => progressAt(intro, x) >= IMPACT);
  return <group ref={group} visible={visible}>{children}</group>;
}

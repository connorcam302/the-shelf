/**
 * How the room is lit at a given local time: the sky in the window, the
 * daylight coming through it, how much the walls fall into shade, and how
 * strongly the reading lamp shows. Pure and deterministic, so it can be tested.
 */
export type DaylightPhase = 'night' | 'dawn' | 'day' | 'dusk';

export type Daylight = {
  phase: DaylightPhase;
  /** Window sky, top to horizon. */
  sky: [string, string, string];
  /** 0–1: how visible the stars are. */
  stars: number;
  /** The key light through the window: colour, strength and height above the floor. */
  key: { color: string; intensity: number; elevation: number };
  /** Multiplier for the ambient and hemisphere fill. */
  fill: number;
  environment: number;
  /** Multiplies the painted walls, so they fall into shade at night. */
  wall: string;
  /** The patch of daylight on the floor below the window; reach stretches it as the sun gets low. */
  sun: { color: string; opacity: number; reach: number };
  /** The reading lamp's glow on the wall, its point light and its shade. */
  lamp: { glow: number; light: number; emissive: number };
};

type Keyframe = Omit<Daylight, 'phase'>;

const night: Keyframe = {
  sky: ['#0f1730', '#1c2747', '#2d3a5c'], stars: 1,
  key: { color: '#a9b8d8', intensity: 0.3, elevation: 6 }, fill: 0.78, environment: 0.16, wall: '#c4b49c',
  sun: { color: '#9fb2d6', opacity: 0, reach: 1 }, lamp: { glow: 0.62, light: 5.5, emissive: 0.85 },
};

/** Keyframes by hour; the day wraps from 24 back to 0. */
const KEYFRAMES: [number, Keyframe][] = [
  [0, night],
  [5, { ...night, sky: ['#18213f', '#2b3656', '#46506e'], stars: 0.8 }],
  [6.5, {
    sky: ['#6f86b0', '#e7b9a3', '#f7d6a8'], stars: 0.1,
    key: { color: '#ffd3a6', intensity: 1.1, elevation: 3.5 }, fill: 0.88, environment: 0.24, wall: '#efe0d0',
    sun: { color: '#ffc89a', opacity: 0.12, reach: 1.5 }, lamp: { glow: 0.45, light: 3.5, emissive: 0.6 },
  }],
  [8.5, {
    sky: ['#a9c6dd', '#d9e4e2', '#f5ecd6'], stars: 0,
    key: { color: '#fff0dc', intensity: 1.75, elevation: 6 }, fill: 1, environment: 0.3, wall: '#ffffff',
    sun: { color: '#ffe6bd', opacity: 0.16, reach: 1.2 }, lamp: { glow: 0.3, light: 2.2, emissive: 0.42 },
  }],
  [13, {
    sky: ['#9fc0da', '#d6e3e6', '#f3efe0'], stars: 0,
    key: { color: '#fff3e2', intensity: 1.9, elevation: 8 }, fill: 1.02, environment: 0.32, wall: '#ffffff',
    sun: { color: '#fff0d0', opacity: 0.15, reach: 0.8 }, lamp: { glow: 0.25, light: 2, emissive: 0.38 },
  }],
  [16.5, {
    sky: ['#a7c2d8', '#e3e2d6', '#f6e6c8'], stars: 0,
    key: { color: '#ffe7c8', intensity: 1.8, elevation: 5.5 }, fill: 1, environment: 0.3, wall: '#fffaf2',
    sun: { color: '#ffdcae', opacity: 0.18, reach: 1.4 }, lamp: { glow: 0.3, light: 2.2, emissive: 0.42 },
  }],
  [18.5, {
    sky: ['#5e6f9e', '#e49a74', '#f6c27f'], stars: 0,
    key: { color: '#ffb779', intensity: 1.35, elevation: 3 }, fill: 0.9, environment: 0.24, wall: '#f2dcc2',
    sun: { color: '#ffad6b', opacity: 0.22, reach: 1.9 }, lamp: { glow: 0.5, light: 4, emissive: 0.7 },
  }],
  [20, {
    sky: ['#26325a', '#4b4f78', '#8a6f86'], stars: 0.4,
    key: { color: '#b7b9d6', intensity: 0.5, elevation: 4 }, fill: 0.82, environment: 0.18, wall: '#d1c0a8',
    sun: { color: '#c9b2c8', opacity: 0, reach: 1 }, lamp: { glow: 0.6, light: 5.2, emissive: 0.82 },
  }],
  [22, night],
  [24, night],
];

function phaseAt(hours: number): DaylightPhase {
  if (hours >= 5.5 && hours < 8) return 'dawn';
  if (hours >= 8 && hours < 17.5) return 'day';
  if (hours >= 17.5 && hours < 20.5) return 'dusk';
  return 'night';
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Blend two #rrggbb colours in sRGB, which is close enough for these gentle steps. */
export function mixColor(a: string, b: string, t: number) {
  const channel = (hex: string, index: number) => parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);
  return `#${[0, 1, 2].map(index => Math.round(mix(channel(a, index), channel(b, index), t)).toString(16).padStart(2, '0')).join('')}`;
}

export function daylightAt(hours: number): Daylight {
  const time = ((hours % 24) + 24) % 24;
  const next = KEYFRAMES.findIndex(([hour]) => hour > time);
  const [fromHour, from] = KEYFRAMES[next - 1];
  const [toHour, to] = KEYFRAMES[next];
  // Smoothstep between keyframes, so the light settles rather than kinking.
  const linear = (time - fromHour) / (toHour - fromHour);
  const t = linear * linear * (3 - 2 * linear);
  return {
    phase: phaseAt(time),
    sky: [0, 1, 2].map(index => mixColor(from.sky[index], to.sky[index], t)) as Daylight['sky'],
    stars: mix(from.stars, to.stars, t),
    key: { color: mixColor(from.key.color, to.key.color, t), intensity: mix(from.key.intensity, to.key.intensity, t), elevation: mix(from.key.elevation, to.key.elevation, t) },
    fill: mix(from.fill, to.fill, t),
    environment: mix(from.environment, to.environment, t),
    wall: mixColor(from.wall, to.wall, t),
    sun: { color: mixColor(from.sun.color, to.sun.color, t), opacity: mix(from.sun.opacity, to.sun.opacity, t), reach: mix(from.sun.reach, to.sun.reach, t) },
    lamp: { glow: mix(from.lamp.glow, to.lamp.glow, t), light: mix(from.lamp.light, to.lamp.light, t), emissive: mix(from.lamp.emissive, to.lamp.emissive, t) },
  };
}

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
  /** The page behind the room (`--room-wall`): warm by day, deep blue at night. */
  backdrop: string;
};

type Keyframe = Omit<Daylight, 'phase'>;

const night: Keyframe = {
  sky: ['#0f1730', '#1c2747', '#2d3a5c'], stars: 1,
  key: { color: '#a9b8d8', intensity: 0.3, elevation: 6 }, fill: 0.78, environment: 0.16, wall: '#c4b49c',
  sun: { color: '#9fb2d6', opacity: 0, reach: 1 }, lamp: { glow: 0.62, light: 5.5, emissive: 0.85 }, backdrop: '#1f2538',
};

/** Keyframes by hour; the day wraps from 24 back to 0. */
const KEYFRAMES: [number, Keyframe][] = [
  [0, night],
  [5, { ...night, sky: ['#18213f', '#2b3656', '#46506e'], stars: 0.8, backdrop: '#2a3047' }],
  [6.5, {
    sky: ['#6f86b0', '#e7b9a3', '#f7d6a8'], stars: 0.1,
    key: { color: '#ffd3a6', intensity: 1.1, elevation: 3.5 }, fill: 0.88, environment: 0.24, wall: '#efe0d0',
    sun: { color: '#ffc89a', opacity: 0.12, reach: 1.5 }, lamp: { glow: 0.45, light: 3.5, emissive: 0.6 }, backdrop: '#dcbca8',
  }],
  [8.5, {
    sky: ['#a9c6dd', '#d9e4e2', '#f5ecd6'], stars: 0,
    key: { color: '#fff0dc', intensity: 1.75, elevation: 6 }, fill: 1, environment: 0.3, wall: '#ffffff',
    sun: { color: '#ffe6bd', opacity: 0.16, reach: 1.2 }, lamp: { glow: 0.3, light: 2.2, emissive: 0.42 }, backdrop: '#ddcfb7',
  }],
  [13, {
    sky: ['#9fc0da', '#d6e3e6', '#f3efe0'], stars: 0,
    key: { color: '#fff3e2', intensity: 1.9, elevation: 8 }, fill: 1.02, environment: 0.32, wall: '#ffffff',
    sun: { color: '#fff0d0', opacity: 0.15, reach: 0.8 }, lamp: { glow: 0.25, light: 2, emissive: 0.38 }, backdrop: '#ded3be',
  }],
  [16.5, {
    sky: ['#a7c2d8', '#e3e2d6', '#f6e6c8'], stars: 0,
    key: { color: '#ffe7c8', intensity: 1.8, elevation: 5.5 }, fill: 1, environment: 0.3, wall: '#fffaf2',
    sun: { color: '#ffdcae', opacity: 0.18, reach: 1.4 }, lamp: { glow: 0.3, light: 2.2, emissive: 0.42 }, backdrop: '#ddcbb1',
  }],
  [18.5, {
    sky: ['#5e6f9e', '#e49a74', '#f6c27f'], stars: 0,
    key: { color: '#ffb779', intensity: 1.35, elevation: 3 }, fill: 0.9, environment: 0.24, wall: '#f2dcc2',
    sun: { color: '#ffad6b', opacity: 0.22, reach: 1.9 }, lamp: { glow: 0.5, light: 4, emissive: 0.7 }, backdrop: '#dcae8c',
  }],
  [20, {
    sky: ['#26325a', '#4b4f78', '#8a6f86'], stars: 0.4,
    key: { color: '#b7b9d6', intensity: 0.5, elevation: 4 }, fill: 0.82, environment: 0.18, wall: '#d1c0a8',
    sun: { color: '#c9b2c8', opacity: 0, reach: 1 }, lamp: { glow: 0.6, light: 5.2, emissive: 0.82 }, backdrop: '#433f5e',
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
    backdrop: mixColor(from.backdrop, to.backdrop, t),
  };
}

/** Local time in hours; `?hour=19.5` previews another time of day. Browser only. */
export function currentHours() {
  const preview = Number(new URLSearchParams(window.location.search).get('hour'));
  if (window.location.search.includes('hour=') && Number.isFinite(preview)) return preview;
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60;
}

export const BACKDROP_KEYS: [number, string][] = KEYFRAMES.map(([hour, frame]) => [hour, frame.backdrop]);

/**
 * Paints the page behind the room for a time of day: `--room-wall`, plus the
 * colours for text drawn straight on it (`--on-backdrop`, `--on-backdrop-muted`,
 * `--backdrop-line`), which turn light once the backdrop is dark enough.
 * BACKDROP_SCRIPT repeats this in plain JavaScript (the CSP allows no eval);
 * the tests keep the two identical.
 */
export function paintBackdrop(keys: [number, string][], hours: number, root: { style: { setProperty(name: string, value: string): void } }) {
  const time = ((hours % 24) + 24) % 24;
  let next = 1;
  while (keys[next][0] <= time) next++;
  const [fromHour, from] = keys[next - 1], [toHour, to] = keys[next];
  const linear = (time - fromHour) / (toHour - fromHour), t = linear * linear * (3 - 2 * linear);
  const rgb: number[] = [];
  let colour = '#';
  for (let index = 0; index < 3; index++) {
    const a = parseInt(from.substr(1 + index * 2, 2), 16), b = parseInt(to.substr(1 + index * 2, 2), 16);
    rgb.push(Math.round(a + (b - a) * t));
    colour += ('0' + rgb[index].toString(16)).slice(-2);
  }
  const luminance = (channels: number[]) => {
    const linearise = (value: number) => { const v = value / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * linearise(channels[0]) + 0.7152 * linearise(channels[1]) + 0.0722 * linearise(channels[2]);
  };
  const contrast = (x: number, y: number) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  // Ink is roughly #263128; the light text is the paper colour.
  const backdrop = luminance(rgb), light = contrast(backdrop, luminance([243, 237, 226])) > contrast(backdrop, luminance([38, 49, 40]));
  root.style.setProperty('--room-wall', colour);
  root.style.setProperty('--on-backdrop', light ? '#f3ede2' : 'var(--ink)');
  root.style.setProperty('--on-backdrop-muted', light ? 'rgb(243 237 226 / .74)' : 'var(--muted)');
  root.style.setProperty('--backdrop-line', light ? 'rgb(255 255 255 / .2)' : 'var(--line)');
  return light;
}

/**
 * An inline script for the document head that paints the backdrop before first
 * paint, so the page never flashes the daytime colour at night.
 */
export const BACKDROP_SCRIPT = `(function(k){try{var q=location.search,p=Number(new URLSearchParams(q).get('hour')),d=new Date(),h=q.indexOf('hour=')>-1&&isFinite(p)?p:d.getHours()+d.getMinutes()/60;h=(h%24+24)%24;var i=1;while(k[i][0]<=h)i++;var a=k[i-1],b=k[i],l=(h-a[0])/(b[0]-a[0]),t=l*l*(3-2*l),c='#',g=[];for(var j=0;j<3;j++){var x=parseInt(a[1].substr(1+j*2,2),16),y=parseInt(b[1].substr(1+j*2,2),16);g.push(Math.round(x+(y-x)*t));c+=('0'+g[j].toString(16)).slice(-2)}function L(v){var w=[.2126,.7152,.0722],s=0;for(var n=0;n<3;n++){var u=v[n]/255;s+=w[n]*(u<=.03928?u/12.92:Math.pow((u+.055)/1.055,2.4))}return s}function C(x,y){return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)}var B=L(g),o=C(B,L([243,237,226]))>C(B,L([38,49,40])),r=document.documentElement.style;r.setProperty('--room-wall',c);r.setProperty('--on-backdrop',o?'#f3ede2':'var(--ink)');r.setProperty('--on-backdrop-muted',o?'rgb(243 237 226 / .74)':'var(--muted)');r.setProperty('--backdrop-line',o?'rgb(255 255 255 / .2)':'var(--line)')}catch(e){}})(${JSON.stringify(BACKDROP_KEYS)})`;

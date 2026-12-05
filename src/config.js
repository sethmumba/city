import * as THREE from 'three';

// Seeded random (Lehmer PRNG). City is identical after every reload.
export function createRandom(seed) {
  let s = seed || 1;
  return function () {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export const SEED = 42;
export const rand = createRandom(SEED);

export const CITY = {
  blockSize: 80,
  roadWidth: 16,
  blocks: 6,
  halfRoad: 8,
  // Road centre lines: x and z = -288 + 96*i, i = 0..6
  roadCentre(i) { return -288 + 96 * i; },
  // Block centres: x and z = -240 + 96*i, i = 0..5
  blockCentre(i) { return -240 + 96 * i; },
  blockHalf: 40,
  halfCity: 296,      // road edge at -288-8 and +288+8
  plain: 1500,
  // Cross-section: sidewalk 3, lane 5, lane 5, sidewalk 3
  sidewalkWidth: 3,
  laneWidth: 5,
  sidewalkHeight: 0.15,
  // River row j3 spans z [8, 88]
  river: {
    x0: -1500, x1: 1500,
    z0: 8, z1: 88,
    waterY: -3,
    bedY: -6,
  },
  groundY: 0,
  roadY: 0.02,
  sidewalkY: 0.17,
  map: [
    'R R R R R R'.split(' '),
    'R P C C C R'.split(' '),
    'C C D D C C'.split(' '),
    'W W W W W W'.split(' '),
    'C C D C P C'.split(' '),
    'I I R R I I'.split(' '),
  ],
};

export const COLOUR = {
  ground: 0x6a8a48,
  groundSide: 0x7a9668,
  road: 0x5a5a5a,
  roadSide: 0x4a4a4a,
  sidewalk: 0x9aa0a0,
  sidewalkSide: 0x8a9090,
  water: 0x4a6a7a,
  riverBed: 0x6b7a70,
  embankment: 0x8f8b83,
  railing: 0x6e6e6e,
  centreLine: 0xffffff,
  zebra: 0xffffff,
  fog: 0xe5e8ea,
  sky: 0xcfe3f5,
  skyGround: 0x8a8170,
};

export const LIGHTS = {
  sunIntensity: 3.75,
  hemisphereIntensity: 1.875,
  skyColour: 0xcfe3f5,
  groundColour: 0x8a8170,
};

// ---- Time of day keyframes (step 1c) ----
// Each keyframe (hour 0-24) defines sky top colour, horizon colour,
// hemisphere intensity/colours, sun/moon intensity and the Sky addon
// visibility (1 = Sky addon, 0 = night gradient). Values blend smoothly
// between keyframes; hour 12 matches step 1b exactly.
export const TIME = {
  hour: 12,
};

const NIGHT_VALUES = {
  skyTop: 0x0b1630, horizon: 0x223258,
  hemi: 1.2, hemiSky: 0x6f86b8, hemiGround: 0x3a3f4a,
  sun: 0, sunColour: 0xffffff,
  moon: 0.9, moonColour: 0xa9bfe8,
  skyVisibility: 0,
};
const SUNRISE_VALUES = {
  skyTop: 0xf4d8a8, horizon: 0xd9996a,
  hemi: 1.4, hemiSky: 0x9fb3d8, hemiGround: 0x5a6a70,
  sun: 1.5, sunColour: 0xffb27a,
  moon: 0.3, moonColour: 0xffffff,
  skyVisibility: 1,
};
const MORNING_VALUES = {
  skyTop: 0xd8eefc, horizon: 0xcfe3f5,
  hemi: 1.6, hemiSky: 0xb8d4ee, hemiGround: 0x7a9668,
  sun: 2.5, sunColour: 0xffd8a8,
  moon: 0, moonColour: 0xffffff,
  skyVisibility: 1,
};
const NOON_VALUES = {
  skyTop: 0xcfe3f5, horizon: 0xe5e8ea,
  hemi: 1.875, hemiSky: 0xcfe3f5, hemiGround: 0x8a8170,
  sun: 3.75, sunColour: 0xffffff,
  moon: 0, moonColour: 0xffffff,
  skyVisibility: 1,
};

export const TIME_KEYFRAMES = [
  { hour: 0,  ...NIGHT_VALUES },
  { hour: 5,  ...NIGHT_VALUES },
  { hour: 6,  ...SUNRISE_VALUES },
  { hour: 7,  ...MORNING_VALUES },
  { hour: 12, ...NOON_VALUES },
  { hour: 17, ...MORNING_VALUES },
  { hour: 18, ...SUNRISE_VALUES },
  { hour: 19, ...NIGHT_VALUES },
  { hour: 24, ...NIGHT_VALUES },
];

// Smoothstep: zero slope at each end so blending between keyframes has no jumps.
export function smoothstep(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

// Interpolated lighting for a given hour (0-24).
export function lightingAt(hour = TIME.hour) {
  const h = ((hour % 24) + 24) % 24;
  const frames = TIME_KEYFRAMES;
  let k0 = frames[0], k1 = frames[frames.length - 1];
  for (let i = 0; i < frames.length - 1; i++) {
    if (h >= frames[i].hour && h <= frames[i + 1].hour) {
      k0 = frames[i]; k1 = frames[i + 1]; break;
    }
  }
  const span = k1.hour - k0.hour;
  const t = span > 0 ? smoothstep((h - k0.hour) / span) : 0;
  const inv = 1 - t;
  return {
    skyTop: lerpColor(k0.skyTop, k1.skyTop, t),
    horizon: lerpColor(k0.horizon, k1.horizon, t),
    hemiIntensity: k0.hemi * inv + k1.hemi * t,
    hemiSky: lerpColor(k0.hemiSky, k1.hemiSky, t),
    hemiGround: lerpColor(k0.hemiGround, k1.hemiGround, t),
    sunIntensity: k0.sun * inv + k1.sun * t,
    sunColour: lerpColor(k0.sunColour, k1.sunColour, t),
    moonIntensity: k0.moon * inv + k1.moon * t,
    moonColour: lerpColor(k0.moonColour, k1.moonColour, t),
    skyVisibility: k0.skyVisibility * inv + k1.skyVisibility * t,
  };
}

// Backwards-compatible helpers (derived from keyframes).
export function dayFactor(hour = TIME.hour) {
  return lightingAt(hour).skyVisibility;
}
export function nightFactor(hour = TIME.hour) {
  return 1 - dayFactor(hour);
}

// Sun polar angle (phi): PI/2 at sunrise/sunset (horizon), 0.35 at noon
// (overhead). At hour 12 this is 0.35, matching the Sky value from step 1b.
export function sunPhi(hour = TIME.hour) {
  const h = ((hour % 24) + 24) % 24;
  const sunrise = 6, sunset = 18;
  if (h >= sunrise && h <= sunset) {
    const df = dayFactor(h);
    return Math.PI / 2 - df * (Math.PI / 2 - 0.35);
  }
  const nh = h < sunset ? h + 24 : h;
  const t = (nh - sunset) / (sunrise + 24 - sunset);
  return Math.PI / 2 + Math.sin(Math.PI * t) * (Math.PI / 2);
}

// Night colours: hour-0 keyframe values, dark blue, never black.
export const NIGHT = {
  skyColour: 0x0b1630,
  groundColour: 0x3a3f4a,
  fog: 0x223258,
  hemiIntensity: 1.2,
  moonIntensity: 0.9,
  moonColour: 0xa9bfe8,
};

// Linear interpolate between two hex colours by factor t (0..1). Returns hex.
export function lerpColor(a, b, t) {
  const ra = (a >> 16) & 0xff, ga = (a >> 8) & 0xff, ba = a & 0xff;
  const rb = (b >> 16) & 0xff, gb = (b >> 8) & 0xff, bb = b & 0xff;
  const r = Math.round(ra + (rb - ra) * t);
  const g = Math.round(ga + (gb - ga) * t);
  const bb2 = Math.round(ba + (bb - ba) * t);
  return (r << 16) | (g << 8) | bb2;
}

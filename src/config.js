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

// ---- Time of day (step 1c) ----
export const TIME = {
  hour: 12,
  sunrise: 6,
  sunset: 18,
};

// Day factor: 1 at noon, 0 at sunrise/sunset and all through the night.
// Smooth sine ramp; continuous (no jumps) at 06 and 18.
export function dayFactor(hour = TIME.hour) {
  const h = ((hour % 24) + 24) % 24;
  if (h <= TIME.sunrise || h >= TIME.sunset) return 0;
  const t = (h - TIME.sunrise) / (TIME.sunset - TIME.sunrise);
  const s = Math.sin(Math.PI * t);
  return s * s; // raised cosine: 0 at 06/18, 1 at noon, zero slope at all bounds
}
export function nightFactor(hour = TIME.hour) {
  return 1 - dayFactor(hour);
}

// Sun polar angle (phi): PI/2 at sunrise/sunset (horizon), 0.35 at noon
// (overhead). At hour 12 this is 0.35, matching the Sky value from step 1b.
export function sunPhi(hour = TIME.hour) {
  const h = ((hour % 24) + 24) % 24;
  if (h >= TIME.sunrise && h <= TIME.sunset) {
    const df = dayFactor(h);
    return Math.PI / 2 - df * (Math.PI / 2 - 0.35);
  }
  // Night: sun below horizon, straight down at midnight.
  const nh = h < TIME.sunrise ? h + 24 : h; // 18 .. 30
  const t = (nh - TIME.sunset) / (TIME.sunrise + 24 - TIME.sunset);
  return Math.PI / 2 + Math.sin(Math.PI * t) * (Math.PI / 2);
}

// Night colours: dark blue, never black.
export const NIGHT = {
  skyColour: 0x0a0a1a,
  groundColour: 0x040408,
  fog: 0x0a0a1a,
  hemiIntensity: 0.5,
  moonIntensity: 0.5,
  moonColour: 0xffffff,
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

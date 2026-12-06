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

// Layout is unchanged so every file that depends on it keeps working.
export const CITY = {
  blockSize: 80,
  roadWidth: 16,
  blocks: 8,
  halfRoad: 8,
  blockHalf: 40,
  halfCity: 392,      // road edge at -384-8 and +384+8
  plain: 2500,
  // Cross-section: sidewalk 3, lane 5, lane 5, sidewalk 3
  sidewalkWidth: 3,
  laneWidth: 5,
  sidewalkHeight: 0.15,
  // Road centre lines: x and z = -384 + 96*i, i = 0..8  (9 roads each way)
  roadCentre(i) { return -384 + 96 * i; },
  // Block centres: x and z = -336 + 96*i, i = 0..7
  blockCentre(i) { return -336 + 96 * i; },
  riverX: -2500,
  waterY: -3,
  bedY: -6,
  pondWaterY: 0.02,     // park pond surface, flush with paths (ice added in step 6)
  groundY: 0,
  roadY: 0.02,
  sidewalkY: 0.17,
  map: [
    'R R R R R R R R'.split(' '),
    'R R P C C C R R'.split(' '),
    'C C C D D C C C'.split(' '),
    'C P C D D C P C'.split(' '),
    'W W W W W W W W'.split(' '),
    'C C D C C D C C'.split(' '),
    'I I C P C R I I'.split(' '),
    'I I R R R R I I'.split(' '),
  ],
};

// River row j4 spans z [blockCentre(4) +/- blockHalf] = [8, 88]; x runs to +/- plain.
CITY.riverZ0 = CITY.blockCentre(4) - CITY.blockHalf;
CITY.riverZ1 = CITY.blockCentre(4) + CITY.blockHalf;

// Real-world albedo values are lower and less saturated than "game" colours:
// fresh asphalt is very dark, grass is olive rather than bright green, water is
// dark teal. Hex values are sRGB, as before.
export const COLOUR = {
  ground: 0x5d7344,
  groundSide: 0x6b7c58,
  road: 0x3a3c3f,
  roadSide: 0x2f3134,
  sidewalk: 0x9a9a95,
  sidewalkSide: 0x84847f,
  water: 0x2f5160,
  riverBed: 0x5a6359,
  embankment: 0x8a857c,
  railing: 0x5c5f63,
  centreLine: 0xe8e2c8,   // slightly warm, worn paint
  zebra: 0xe6e6e0,
  fog: 0xe5e8ea,
  sky: 0xcfe3f5,
  // Park colours (step 3b part 3).
  grass: 0x7c8a4a,        // olive grass, stylised realism
  grassPath: 0x9aa06b,    // slightly lighter path colour
  pathEdge: 0x6a7348,
  pond: 0x2b4452,         // park pond surface (kept in config for step 6 ice)
  pondEdge: 0x1f3038,
  bench: 0x6b5a4a,
  benchSeat: 0x8a7a60,
  skyGround: 0x8a8170,
};

// PBR presets. Spread into a MeshStandardMaterial, e.g.
//   new THREE.MeshStandardMaterial({ color: COLOUR.road, ...MATERIALS.asphalt })
export const MATERIALS = {
  ground:   { roughness: 0.95, metalness: 0.0 },
  asphalt:  { roughness: 0.92, metalness: 0.0 },
  paint:    { roughness: 0.7,  metalness: 0.0 },
  concrete: { roughness: 0.88, metalness: 0.0 },
  brick:    { roughness: 0.85, metalness: 0.0 },
  plaster:  { roughness: 0.9,  metalness: 0.0 },
  glass:    { roughness: 0.05, metalness: 0.0, envMapIntensity: 1.5 },
  metal:    { roughness: 0.4,  metalness: 0.85 },
  water:    { roughness: 0.08, metalness: 0.0, envMapIntensity: 1.2 },
};

export const SHADOWS = {
  mapSize: 4096,
  bias: -0.0002,
  normalBias: 0.5,
  radius: 3,
  extent: 520,    // half-width of the shadow frustum; covers the city
};

export const LIGHTS = {
  sunIntensity: 3.75,
  hemisphereIntensity: 1.2,   // lowered a little: IBL now supplies ambient light
  environmentIntensity: 0.6,
  skyColour: 0xcfe3f5,
  groundColour: 0x8a8170,
};

// ---- Time of day keyframes ----
// Each keyframe (hour 0-24) defines sky top colour, horizon colour,
// hemisphere intensity/colours, sun/moon intensity and ambient (env) level.
// Values blend smoothly between keyframes; midday uses top #c5d6e2 and
// horizon #e5e8ea as before.
const NIGHT_VALUES = {
  skyTop: 0x050a1a, horizon: 0x16213f,
  hemi: 0.35, hemiSky: 0x4a5f94, hemiGround: 0x1e222b,
  sun: 0, sunColour: 0xffffff,
  moon: 0.5, moonColour: 0x9fb4e0,
  env: 0.08,
  skyVisibility: 0,
};
const TWILIGHT_VALUES = {
  skyTop: 0x1f2c52, horizon: 0x8a6a7a,
  hemi: 0.6, hemiSky: 0x6a78a8, hemiGround: 0x3a3a44,
  sun: 0.2, sunColour: 0xff8a50,
  moon: 0.3, moonColour: 0xaec0e8,
  env: 0.2,
  skyVisibility: 0.5,
};
const SUNRISE_VALUES = {
  skyTop: 0x7f9cc8, horizon: 0xe8a572,
  hemi: 1.0, hemiSky: 0x9fb3d8, hemiGround: 0x5a5a60,
  sun: 1.5, sunColour: 0xffa868,
  moon: 0.1, moonColour: 0xffffff,
  env: 0.4,
  skyVisibility: 1,
};
const SUNSET_VALUES = {
  skyTop: 0x6a7fb0, horizon: 0xf0905a,
  hemi: 1.0, hemiSky: 0xa9a8c8, hemiGround: 0x5a5058,
  sun: 1.5, sunColour: 0xff9650,
  moon: 0.1, moonColour: 0xffffff,
  env: 0.4,
  skyVisibility: 1,
};
const MORNING_VALUES = {
  skyTop: 0xa9cdef, horizon: 0xd8e6f2,
  hemi: 1.2, hemiSky: 0xb8d4ee, hemiGround: 0x6f8060,
  sun: 2.8, sunColour: 0xffe2b8,
  moon: 0, moonColour: 0xffffff,
  env: 0.5,
  skyVisibility: 1,
};
const NOON_VALUES = {
  skyTop: 0xc5d6e2, horizon: 0xe5e8ea,
  hemi: 1.2, hemiSky: 0xcfe3f5, hemiGround: 0x8a8170,
  sun: 3.75, sunColour: 0xfff6e8,
  moon: 0, moonColour: 0xffffff,
  env: 0.6,
  skyVisibility: 1,
};

// Must stay sorted by hour and cover 0..24.
export const TIME_KEYFRAMES = [
  { hour: 0,     ...NIGHT_VALUES },
  { hour: 5,     ...NIGHT_VALUES },
  { hour: 5.5,   ...TWILIGHT_VALUES },
  { hour: 6.25,  ...SUNRISE_VALUES },
  { hour: 7.5,   ...MORNING_VALUES },
  { hour: 9,     ...NOON_VALUES },
  { hour: 15,    ...NOON_VALUES },
  { hour: 16.5,  ...MORNING_VALUES },
  { hour: 17.75, ...SUNSET_VALUES },
  { hour: 18.5,  ...TWILIGHT_VALUES },
  { hour: 19.25, ...NIGHT_VALUES },
  { hour: 24,    ...NIGHT_VALUES },
];

// Smoothstep: zero slope at each end so blending between keyframes has no jumps.
export function smoothstep(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

// Interpolated lighting for a given hour (0-24).
export function lightingAt(hour = 12) {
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
    envIntensity: k0.env * inv + k1.env * t,   // new: feed to scene.environmentIntensity
    skyVisibility: k0.skyVisibility * inv + k1.skyVisibility * t,
  };
}

// Blend two hex (sRGB) colours by factor t (0..1) in linear space, which avoids
// the muddy, too-dark midpoints you get from blending raw sRGB values. Returns hex.
const _a = new THREE.Color();
const _b = new THREE.Color();
export function lerpColor(a, b, t) {
  _a.setHex(a);
  _b.setHex(b);
  return _a.lerp(_b, t).getHex();
}
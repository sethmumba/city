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

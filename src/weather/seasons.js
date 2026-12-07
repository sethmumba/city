// src/weather/seasons.js — seasonal look: trees, grass, daylight.
// Reads only STATE (season, seasonProgress, hour). No allocations in frame loop.
import * as THREE from 'three';
import { STATE } from '../state/index.js';
import { COLOUR, CITY } from '../config.js';

const _c = new THREE.Color();
const _base = new THREE.Color();

// Seasonal foliage colours (base, before per-instance jitter)
const SEASON_FOLIAGE = {
  spring: 0x7db84a,   // fresh light green
  summer: 0x4a6b2e,   // deep green
  autumn: 0xc46a2a,   // orange
  winter: 0x4a4238,   // bare: dark brown (trunks stay, foliage ~0.1 scale)
};

// Blossom pink accent for spring (applied to some tree instances)
const BLOSSOM_PINK = 0xf4c2c2;

// Grass colours per season (linear blend)
const GRASS_SEASON = {
  spring: 0x7c8a4a,   // lush
  summer: 0x9aa06b,   // golden
  autumn: 0x8a7a4a,   // brown
  winter: 0x6a6558,   // pale
};

// Seasonal sun intensity multiplier
function seasonSunMult(season) {
  switch (season) {
    case 'winter': return 0.85;
    case 'summer': return 1.0;
    default: return 0.925; // spring/autumn midway
  }
}

// Smooth blend between two seasons by progress (0..1)
function blendSeason(a, b, t) {
  _c.setHex(a);
  _base.setHex(b);
  return _c.lerp(_base, t).getHex();
}

// Apply season colour to street trees (trees.userData.setFoliageColor)
export function applySeasonToTrees(treesGroup, hour) {
  if (!treesGroup || !treesGroup.userData?.setFoliageColor) return;
  const season = STATE.season;
  const prog = STATE.seasonProgress || 0;
  const nextIdx = (['spring', 'summer', 'autumn', 'winter'].indexOf(season) + 1) % 4;
  const next = ['spring', 'summer', 'autumn', 'winter'][nextIdx];
  const col = blendSeason(SEASON_FOLIAGE[season], SEASON_FOLIAGE[next], prog);
  treesGroup.userData.setFoliageColor(col);

  // Winter: scale foliage down to ~0.1 (bare trees)
  if (treesGroup.userData.setFoliageScale) {
    const winterScale = season === 'winter' ? 0.1 : (season === 'autumn' && prog > 0.5 ? 0.5 : 1.0);
    // Smooth transition into/out of winter
    let scale = 1.0;
    if (season === 'winter') {
      scale = 0.1 + 0.9 * (1 - prog); // 0.1 at mid-winter, 1.0 at season boundaries
    } else if (season === 'autumn') {
      scale = 1.0 - 0.9 * prog; // fade from 1.0 to 0.1 through autumn
    } else if (season === 'spring') {
      scale = 0.1 + 0.9 * prog; // fade from 0.1 to 1.0 through spring
    }
    treesGroup.userData.setFoliageScale(scale);
  }
}

// Apply season colour to park grass (parks grass mesh)
let grassMeshRef = null;
let grassMatRef = null;

export function cacheParkGrass(parksGroup) {
  if (!parksGroup) return;
  parksGroup.traverse((o) => {
    if (o.isMesh && o.material && o.material.name === 'grass') {
      grassMeshRef = o;
      grassMatRef = o.material;
    }
  });
}

export function applySeasonToGrass() {
  if (!grassMatRef) return;
  const season = STATE.season;
  const prog = STATE.seasonProgress || 0;
  const nextIdx = (['spring', 'summer', 'autumn', 'winter'].indexOf(season) + 1) % 4;
  const next = ['spring', 'summer', 'autumn', 'winter'][nextIdx];
  const col = blendSeason(GRASS_SEASON[season], GRASS_SEASON[next], prog);
  grassMatRef.color.setHex(col);
}

// Seasonal sun intensity multiplier (winter 0.85, summer 1.0, spring/autumn ~0.925)
export function getSeasonSunMultiplier() {
  return seasonSunMult(STATE.season);
}

// Apply park trees foliage colour (parks uses separate foliage meshes with instanceColor)
export function applySeasonToParkTrees(parksGroup) {
  if (!parksGroup) return;
  const season = STATE.season;
  const prog = STATE.seasonProgress || 0;
  const nextIdx = (['spring', 'summer', 'autumn', 'winter'].indexOf(season) + 1) % 4;
  const next = ['spring', 'summer', 'autumn', 'winter'][nextIdx];
  const col = blendSeason(SEASON_FOLIAGE[season], SEASON_FOLIAGE[next], prog);

  // Winter scale for park trees
  let scale = 1.0;
  if (season === 'winter') {
    scale = 0.1 + 0.9 * (1 - prog);
  } else if (season === 'autumn') {
    scale = 1.0 - 0.9 * prog;
  } else if (season === 'spring') {
    scale = 0.1 + 0.9 * prog;
  }

  parksGroup.traverse((o) => {
    if (o.isInstancedMesh && o.material && (o.material.name === 'leaf' || o.material.name === 'needle')) {
      const base = new THREE.Color(col);
      const count = o.count;
      const instanceColor = o.instanceColor;
      if (!instanceColor) return;
      const tmp = new THREE.Color();
      for (let i = 0; i < count; i++) {
        tmp.fromBufferAttribute(instanceColor, i);
        // Preserve per-instance brightness/hueShift, apply seasonal hue
        const hsl = {};
        tmp.getHSL(hsl);
        const seasonal = new THREE.Color().setHSL(
          base.getHSL(hsl).h, // seasonal hue
          hsl.s, // keep saturation
          hsl.l  // keep lightness
        );
        instanceColor.setXYZ(i, seasonal.r, seasonal.g, seasonal.b);
      }
      instanceColor.needsUpdate = true;

      // Scale foliage for winter bare look
      for (let i = 0; i < count; i++) {
        const m = new THREE.Matrix4();
        o.getMatrixAt(i, m);
        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const scl = new THREE.Vector3();
        m.decompose(pos, quat, scl);
        scl.multiplyScalar(scale);
        m.compose(pos, quat, scl);
        o.setMatrixAt(i, m);
      }
      o.instanceMatrix.needsUpdate = true;
    }
  });
}
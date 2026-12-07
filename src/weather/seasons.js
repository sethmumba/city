// src/weather/seasons.js — seasonal look: trees, grass, daylight.
// Reads only STATE (season, seasonProgress, hour). No allocations in frame loop.
import * as THREE from 'three';
import { STATE } from '../state/index.js';

const _c = new THREE.Color();
const _base = new THREE.Color();

// Seasonal foliage colours (base, before per-instance jitter)
const SEASON_FOLIAGE = {
  spring: 0x7db84a,   // fresh light green
  summer: 0x4a6b2e,   // deep green
  autumn: 0xc46a2a,   // orange
  winter: 0x4a4238,   // bare: dark brown (trunks stay, foliage ~0.1 scale)
};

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
export function applySeasonToTrees(treesGroup) {
  if (!treesGroup || !treesGroup.userData?.setFoliageColor) return;
  const season = STATE.season;
  const prog = STATE.seasonProgress || 0;
  const nextIdx = (['spring', 'summer', 'autumn', 'winter'].indexOf(season) + 1) % 4;
  const next = ['spring', 'summer', 'autumn', 'winter'][nextIdx];
  const col = blendSeason(SEASON_FOLIAGE[season], SEASON_FOLIAGE[next], prog);
  treesGroup.userData.setFoliageColor(col, STATE.snowDepth || 0);

  // Winter: scale foliage down to ~0.1 (bare trees)
  if (treesGroup.userData.setFoliageScale) {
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
let grassMatRef = null;

export function cacheParkGrass(parksGroup) {
  if (!parksGroup) return;
  parksGroup.traverse((o) => {
    if (o.isMesh && o.material && o.material.name === 'grass') {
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

// Apply park trees foliage colour (parks uses separate foliage meshes with instanceColor).
// Base matrices and colours are captured once, then every call rebuilds from them:
// scaling the stored matrix in place would compound each frame and destroy the crowns.
const parkBase = new WeakMap();
const _m4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scl = new THREE.Vector3();
const _col = new THREE.Color();
const _hsl = { h: 0, s: 0, l: 0 };
const SNOW_WHITE = new THREE.Color(0xe8eef2);

const parkGeo = new WeakMap();
function parkGeoBottom(o) {
  let minY = parkGeo.get(o);
  if (minY !== undefined) return minY;
  if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
  minY = o.geometry.boundingBox.min.y;
  parkGeo.set(o, minY);
  return minY;
}

function parkBaseFor(o) {  let base = parkBase.get(o);
  if (base) return base;
  const count = o.count;
  const mats = new Array(count);
  const cols = new Array(count);
  for (let i = 0; i < count; i++) {
    mats[i] = new THREE.Matrix4();
    o.getMatrixAt(i, mats[i]);
    cols[i] = new THREE.Color();
    if (o.instanceColor) cols[i].fromBufferAttribute(o.instanceColor, i);
    else cols[i].setRGB(1, 1, 1);
  }
  base = { mats, cols };
  parkBase.set(o, base);
  return base;
}

export function applySeasonToParkTrees(parksGroup) {
  if (!parksGroup) return;
  const season = STATE.season;
  const prog = STATE.seasonProgress || 0;
  const nextIdx = (['spring', 'summer', 'autumn', 'winter'].indexOf(season) + 1) % 4;
  const next = ['spring', 'summer', 'autumn', 'winter'][nextIdx];
  const col = blendSeason(SEASON_FOLIAGE[season], SEASON_FOLIAGE[next], prog);
  _col.setHex(col);
  const seasonHue = _col.getHSL(_hsl).h;
  const snowK = Math.max(0, Math.min(1, STATE.snowDepth || 0)) * 0.8;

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
    if (!o.isInstancedMesh || !o.material) return;
    if (o.material.name !== 'leaf' && o.material.name !== 'needle') return;
    const base = parkBaseFor(o);
    // Local-space bottom of the crown geometry. Keeping the crown's world bottom
    // fixed while it shrinks keeps it on its trunk instead of floating in mid air.
    const geoMinY = parkGeoBottom(o);
    const count = base.mats.length;
    for (let i = 0; i < count; i++) {
      // Recolour: keep the instance's own saturation and lightness, take the seasonal hue.
      const c = base.cols[i];
      c.getHSL(_hsl);
      _col.setHSL(seasonHue, _hsl.s, _hsl.l);
      if (snowK > 0) _col.lerp(SNOW_WHITE, snowK);
      o.setColorAt(i, _col);

      // Rebuild the matrix from the base, never from the previous result.
      _m4.copy(base.mats[i]);
      _m4.decompose(_pos, _quat, _scl);
      const bottom = _pos.y + geoMinY * _scl.y;   // world y of the crown's lowest point
      _scl.multiplyScalar(scale);
      _pos.y = bottom - geoMinY * _scl.y;         // put that point back where it was
      _m4.compose(_pos, _quat, _scl);
      o.setMatrixAt(i, _m4);
    }
    if (o.instanceColor) o.instanceColor.needsUpdate = true;
    o.instanceMatrix.needsUpdate = true;
  });
}
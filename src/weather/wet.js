// src/weather/wet.js — weather on surfaces: roads, sidewalks, roofs and building facades.
// Wet: darker and glossier. Snow: roads, sidewalks and roofs turn white and matte.
// Ice: roads and sidewalks get a cold tint and go very glossy.
//
// The shared materials are found once (from the roads and buildings groups) and cached;
// setWetness() only mutates those material properties, with no per-frame loop over meshes.
// main.js passes the STATE values each frame. Reads nothing from STATE itself.
//
//   initWetness(roadsGroup, buildingsGroup);
//   setWetness(STATE.wetness, STATE.snowDepth, STATE.ice); // snowDepth and ice are optional//
// Changes from the previous version:
//   * Colours are blended as Color objects. The old getHex/setHex round trip quantised
//     to 8 bits every update and could leave surfaces stuck slightly wet.
//   * Exact 0 and 1 always apply. The 0.005 dead-band used to swallow the last step.
//   * initWetness resets its cache, so calling it again after a rebuild works.
//   * Dry values are remembered on the material, so re-initialising while wet does not
//     take the wet look as the new "dry".
//   * Roofs are included (needs group.userData.roofMaterial from the new buildings.js).
import * as THREE from 'three';
import { COLOUR } from '../config.js';

const SNOW_COLOUR = new THREE.Color(0xe9eff3);
const ICE_TINT = new THREE.Color(0xc4dcee);
const _c = new THREE.Color();

const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };

// Per-surface behaviour at full effect.
//   wetRough: roughness when fully wet      dark: colour multiplier when fully wet
//   snow:     how white it gets under deep snow (roads are ploughed, so not fully)
//   ice:      how much ice affects it
const LOOK = {
  road:     { wetRough: 0.22, dark: 0.78, snow: 0.65, ice: 1.0 },
  sidewalk: { wetRough: 0.30, dark: 0.85, snow: 0.95, ice: 0.8 },
  roof:     { wetRough: 0.35, dark: 0.80, snow: 0.95, ice: 0.0 },
  facade:   { wetRough: 0.45, dark: 0.85, snow: 0.0,  ice: 0.0 },
};
const SNOW_ROUGH = 0.9;
const ICE_ROUGH = 0.12;

let road = null, sidewalk = null, roof = null;
let facades = [];
let ready = false;
let lastW = -1, lastS = -1, lastI = -1;

// Remember the dry look on the material itself, so a second init never reads a wet one.
function track(mat, kind, fallbackHex, fallbackRough) {
  if (!mat) return null;
  if (!mat.userData) mat.userData = {};
  if (!mat.userData.dryLook) {
    const color = mat.color ? mat.color.clone() : new THREE.Color(fallbackHex);
    const rough = Number.isFinite(mat.roughness) ? mat.roughness : fallbackRough;
    mat.userData.dryLook = { color, rough };
  }
  const d = mat.userData.dryLook;
  return { mat, color: d.color, rough: d.rough, ...LOOK[kind] };
}

export function initWetness(roadsGroup, buildingsGroup) {
  const ru = roadsGroup && roadsGroup.userData ? roadsGroup.userData : {};
  const bu = buildingsGroup && buildingsGroup.userData ? buildingsGroup.userData : {};
  road = track(ru.roadMat, 'road', COLOUR && COLOUR.road, 0.92);
  sidewalk = track(ru.sidewalkMat, 'sidewalk', COLOUR && COLOUR.sidewalk, 0.9);
  roof = track(bu.roofMaterial, 'roof', 0xffffff, 0.95);
  facades = Array.isArray(bu.facadeMaterials)
    ? bu.facadeMaterials.map((m) => track(m, 'facade', 0xffffff, 1)).filter(Boolean)
    : [];
  lastW = lastS = lastI = -1; // force the next setWetness to apply
  ready = true;
}

function apply(s, wet, snow, ice) {
  const m = s.mat;
  const k = snow * s.snow;       // snow cover on this surface
  // Roads and sidewalks only turn icy above 0.3, then ramp in.
  const iceK = smoothstep(0.3, 1, ice) * s.ice;
  // Darkening comes on fast: a damp surface is already most of the way to dark.
  const dk = 1 - (1 - s.dark) * Math.pow(wet, 0.7);
  _c.copy(s.color).multiplyScalar(dk);
  if (iceK > 0) _c.lerp(ICE_TINT, 0.18 * iceK);
  if (k > 0) _c.lerp(SNOW_COLOUR, k);
  m.color.copy(_c);

  let rough = lerp(s.rough, s.wetRough, wet);
  if (iceK > 0) rough = lerp(rough, ICE_ROUGH, 0.85 * iceK);
  if (k > 0) rough = lerp(rough, SNOW_ROUGH, k);
  m.roughness = rough;
}

const moved = (a, b) => Math.abs(a - b) >= 0.005 || (a !== b && (a === 0 || a === 1));

export function setWetness(w, snowDepth = 0, ice = 0) {
  if (!ready) return;
  w = clamp01(w);
  const snow = smoothstep(0.03, 0.5, clamp01(snowDepth)); // a dusting already whitens
  ice = clamp01(ice);
  if (!moved(w, lastW) && !moved(snow, lastS) && !moved(ice, lastI)) return;
  lastW = w; lastS = snow; lastI = ice;

  if (road) apply(road, w, 0, ice);
  if (sidewalk) apply(sidewalk, w, 0, ice);
  if (roof) apply(roof, w, 0, ice);
  for (let i = 0; i < facades.length; i++) apply(facades[i], w, 0, 0);
}
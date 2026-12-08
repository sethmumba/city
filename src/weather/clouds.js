// src/weather/clouds.js — drifting cloud layer over the city.
// Instanced billboard puffs (1 draw call), shared canvas noise alpha map.
// Coverage follows STATE.cloudCover; drift follows wind on the MOTION clock and
// wraps around so the layer never runs out. Reads STATE only; no per-frame alloc.
import * as THREE from 'three';
import { CITY, lightingAt } from '../config.js';
import { STATE, DELTA } from '../state/index.js';

const COUNT = 144;          // puffs
const RADIUS = 1800;        // covers city and beyond
const LAYER_Y = 300;        // centre height; y in [260, 340]
const LAYER_SPREAD = 80;
const BASE_SIZE = 380;       // puff half-width
const WIND_SCALE = 0.3;     // m/s per unit of windSpeed

let mesh;
let material;
let noiseTex;
const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _tmpColour = new THREE.Color();
let driftX = 0, driftZ = 0;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mkCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// One shared soft-noise alpha texture: white puffs on transparent.
function makeNoiseTexture() {
  const S = 256;
  const c = mkCanvas(S, S);
  const ctx = c.getContext('2d');
  const rng = mulberry32(777);
  ctx.fillStyle = 'rgba(0,0,0,0)';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 44; i++) {
    const x = rng() * S, y = rng() * S, r = 28 + rng() * 76;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// Cloud colour for the current hour and cloud cover. Writes into `target` so
// the frame loop doesn't allocate.
const NIGHT = new THREE.Color(0x2a324a); // dark blue-grey, never black, never glowing
const _horizon = new THREE.Color();
function cloudColour(target) {
  const h = ((STATE.hour % 24) + 24) % 24;
  const cover = STATE.cloudCover;
  const l = lightingAt(h);
  _horizon.setHex(l.horizon);

  // Storm clouds are darker than the cover alone would suggest.
  const stormDim = STATE.weather === 'storm' ? 0.3 : 0;

  const a = (Math.PI * (h - 6)) / 12;
  const sunY = Math.sin(a) * 0.94;
  const nearHorizon = 1 - Math.min(1, Math.max(0, Math.abs(sunY) / 0.5));

  if (h >= 19 || h <= 5) {
    // Night: dark blue-grey, never black, never glowing.
    target.copy(NIGHT);
  } else {
    // Daylight: white-grey, darker as cloud cover rises.
    const bright = 0.92 - 0.47 * cover - stormDim; // 0.92 (wisp) -> 0.45 (overcast)
    target.setRGB(bright, bright, bright);
    // Dawn/dusk: tint toward the sky horizon colour.
    target.lerp(_horizon, nearHorizon * 0.55);
  }
  return target;
}

export function createClouds(scene) {
  const geometry = new THREE.PlaneGeometry(BASE_SIZE, BASE_SIZE);
  geometry.rotateX(-Math.PI / 2); // lie flat, facing up
  noiseTex = makeNoiseTexture();
  material = new THREE.MeshBasicMaterial({
    alphaMap: noiseTex,
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
  });
  mesh = new THREE.InstancedMesh(geometry, material, COUNT);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;
  scene.add(mesh);

  const rng = mulberry32(901);
  const half = RADIUS - BASE_SIZE;
  for (let i = 0; i < COUNT; i++) {
    const x = (rng() * 2 - 1) * half;
    const z = (rng() * 2 - 1) * half;
    const y = LAYER_Y + (rng() * 2 - 1) * LAYER_SPREAD;
    const s = 0.6 + rng() * 0.8;
    _m.makeTranslation(x, y, z);
    _m.scale(s, s, s);
    mesh.setMatrixAt(i, _m);
  }
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

// Scale of how solid the layer looks (0 = faint wisps, 1 = solid overcast).
function layerOpacity(cover) {
  return 0.18 + 0.62 * cover;
}

// Drift the puffs with the wind by moving the whole layer (one offset) and wrapping
// the drift variable, not every instance matrix. The layer is 3.6 km wide, so a
// group offset of a few hundred metres is invisible as a whole-layer slide and costs
// one object update per frame instead of 144 decompose/compose pairs.
export function updateClouds() {
  if (!mesh) return;
  const cover = STATE.cloudCover;
  material.opacity = layerOpacity(cover);
  material.color.copy(cloudColour(_tmpColour));

  const speed = STATE.windSpeed * WIND_SCALE;
  const half = RADIUS - BASE_SIZE;
  const wrap = 2 * half;
  driftX += Math.sin(STATE.windDirection) * speed * DELTA.motion;
  driftZ -= Math.cos(STATE.windDirection) * speed * DELTA.motion;
  if (driftX > half) driftX -= wrap; else if (driftX < -half) driftX += wrap;
  if (driftZ > half) driftZ -= wrap; else if (driftZ < -half) driftZ += wrap;
  mesh.position.set(driftX, 0, driftZ);

  mesh.count = Math.min(COUNT, Math.round(COUNT * Math.min(1, cover * 1.25)));
}

// Scale sun / hemisphere light and soften shadows as cloud cover rises.
// Clear (cover 0) leaves everything exactly as keyframes set it.
export function applyCloudCover(lights, hour, cover, rain = 0) {
  const l = lightingAt(hour);
  const { sun, hemi } = lights;
  sun.intensity = Math.max(l.sunIntensity, 0) * (1 - 0.6 * cover) * (1 - 0.15 * rain);
  hemi.intensity = Math.max(l.hemiIntensity, 1.2) * (1 - 0.25 * cover);
  sun.shadow.radius = 3 + 2 * cover; // 3 (clear) -> 5 (overcast, softer)
}

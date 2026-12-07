// src/weather/snow.js — falling snow and snow cover on surfaces.
// Falling snow like rain.js: one InstancedMesh up to 8000 flakes in a box around the camera.
// Snow cover from STATE.snowDepth: lightens/desaturates roofs, ground, sidewalks, tree foliage.
// Roads stay darker and wetter (blend only 40% as much). Never whiten windows.
import * as THREE from 'three';
import { STATE, MOTION } from '../state/index.js';
import { COLOUR, CITY, smoothstep } from '../config.js';

const _c = new THREE.Color();
const _base = new THREE.Color();
const _tmpColor = new THREE.Color();

// Snow cover target colour (slightly blue-tinted white)
const SNOW_COVER = new THREE.Color(0xe8eef2);

// Snow roughness when fully covered
const SNOW_ROUGH = 0.9;

// Tuning
const MAX_FLAKES = 8000;
const BOX_H = 300;     // m, from ground up
const NEAR_BOX = 60;   // m around camera (x, z)
const FAR_BOX = 280;   // m around camera target (x, z)
const FALL_SPEED = 1.5; // m/s base
const WIND_DRIFT = 5;  // sideways drift per m/s wind

let root = null;
let flakes = null;
let flakeGeo = null;
let flakeMat = null;
let lastTime = null;
let fallAccum = 0;   // accumulated fall distance (like rain.js)
let clock = 0;

const U = {
  uTime: { value: 0 },
  uFall: { value: 0 },
  uSlantX: { value: 0 },
  uSlantZ: { value: 0 },
  uNearBox: { value: NEAR_BOX },
  uFarBox: { value: FAR_BOX },
  uBoxH: { value: BOX_H },
  uCameraTarget: { value: new THREE.Vector3() },
};

// Deterministic PRNG for flake placement (local, never touches shared rand)
let snowSeed = 0x9e3779b9;
function srnd() {
  snowSeed |= 0;
  snowSeed = (snowSeed + 0x6d2b79f5) | 0;
  let t = Math.imul(snowSeed ^ (snowSeed >>> 15), 1 | snowSeed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t >>> 14) >>> 0) / 4294967296;
}

// Instanced quad geometry (local y 0..1)
function makeFlakeGeometry(count, rngSeed) {
  const base = new THREE.PlaneGeometry(1, 1);
  base.translate(0, 0.5, 0);
  const geo = new THREE.InstancedBufferGeometry().copy(base);
  base.dispose();
  const rng = mulberry32(rngSeed);
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    seed[i * 4] = rng();
    seed[i * 4 + 1] = rng();
    seed[i * 4 + 2] = rng();
    // w: [0, 0.5) = near layer, [0.5, 1) = far layer
    const far = i % 3 === 0 ? 0.5 : 0;
    seed[i * 4 + 3] = far + rng() * 0.4999;
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.instanceCount = 0;
  return geo;
}

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// GLSL hash for turbulence
const HASH = `
  float rnHash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
`;

export function createSnow(scene) {
  if (root) disposeSnow();
  root = new THREE.Group();
  root.name = 'snow';

  flakeGeo = makeFlakeGeometry(MAX_FLAKES, 8421);
  flakeMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    fog: true,
  });
  flakeMat.customProgramCacheKey = () => 'snow-flake-v1';
  flakeMat.onBeforeCompile = (shader) => {
    for (const k of ['uTime', 'uFall', 'uSlantX', 'uSlantZ', 'uNearBox', 'uFarBox', 'uBoxH', 'uCameraTarget']) {
      shader.uniforms[k] = U[k];
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aSeed;
        uniform float uTime, uFall, uSlantX, uSlantZ;
        uniform float uNearBox, uFarBox, uBoxH;
        uniform vec3 uCameraTarget;
        varying float vFade;`)
      .replace('#include <begin_vertex>', `
        float far = step(0.5, aSeed.w);
        float r = fract(aSeed.w * 2.0);
        float box = mix(uNearBox, uFarBox, far);
        vec3 centre = mix(cameraPosition, uCameraTarget, far);
        float yc = mix(max(cameraPosition.y, 0.5 * uBoxH), 0.5 * uBoxH, far);
        // World-fixed lattice
        vec2 xz = centre.xz + mod(aSeed.xz * box - centre.xz + 0.5 * box, box) - 0.5 * box;
        float speed = uFall * (0.85 + 0.3 * r);
        float y = yc + mod(aSeed.y * uBoxH - speed - yc + 0.5 * uBoxH, uBoxH) - 0.5 * uBoxH;
        // Sideways wobble
        xz += vec2(sin(y * 0.08 + r * 30.0 + uTime * 0.9), cos(y * 0.06 + r * 18.0 + uTime * 0.7)) * 0.15;
        // Wind slant
        xz += vec2(uSlantX, uSlantZ) * (y - yc);
        vec3 head = vec3(xz.x, y, xz.y);
        // Face camera (billboard)
        vec3 V = cameraPosition - head;
        float dist = length(V);
        vec3 side = cross(normalize(vec3(-uSlantX, 1.0, -uSlantZ)), V / max(dist, 0.001));
        float sl = length(side);
        side = sl > 0.001 ? side / sl : vec3(1.0, 0.0, 0.0);
        float w = max(0.08, dist * 0.001);
        float len = 0.3 * (0.7 + 0.6 * fract(r * 17.3));
        vec3 transformed = head + normalize(vec3(-uSlantX, 1.0, -uSlantZ)) * (position.y * len) + side * (position.x * w);
        vFade = smoothstep(200.0, 50.0, dist) * (0.6 + 0.4 * fract(r * 23.0));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vFade;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.a *= vFade;`);
  };
  flakes = new THREE.Mesh(flakeGeo, flakeMat);
  flakes.frustumCulled = false;
  flakes.visible = false;
  root.add(flakes);

  lastTime = null;
  fallAccum = 0;
  clock = 0;
  scene.add(root);
  return root;
}

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

export function updateSnow(cameraTarget, time) {
  if (!root) return;
  const snowfall = clamp(Number.isFinite(STATE.snowfall) ? STATE.snowfall : 0);

  let dt = 0;
  if (Number.isFinite(time)) {
    if (lastTime !== null) dt = time - lastTime;
    lastTime = time;
    if (!(dt > 0 && dt < 0.25)) dt = 0;
  }

  const nFlakes = snowfall > 0.01 ? Math.min(MAX_FLAKES, Math.round(MAX_FLAKES * Math.pow(snowfall, 0.8))) : 0;
  flakeGeo.instanceCount = nFlakes;
  flakes.visible = nFlakes > 0;

  if (nFlakes === 0) return;

  // Accumulate fall distance so speed changes never pop
  fallAccum = (fallAccum + FALL_SPEED * dt) % 100000;
  clock = (clock + dt) % 4096;
  U.uFall.value = fallAccum;
  U.uTime.value = clock;

  U.uCameraTarget.value.set(cameraTarget.x, 0, cameraTarget.z);

  // Wind slant
  const speed = Number.isFinite(STATE.windSpeed) ? Math.max(STATE.windSpeed, 0) : 0;
  const gust = Number.isFinite(STATE.windGust) ? Math.max(STATE.windGust, speed) : speed;
  const wind = Math.min(speed + (gust - speed) * 0.5 * (0.5 + 0.5 * Math.sin(clock * 0.9)), 1.5);
  const dir = Number.isFinite(STATE.windDirection) ? STATE.windDirection : 0;
  U.uSlantX.value = Math.sin(dir) * (wind * WIND_DRIFT) / FALL_SPEED;
  U.uSlantZ.value = -Math.cos(dir) * (wind * WIND_DRIFT) / FALL_SPEED;
}

// ---- Snow cover on surfaces ----
// Cached materials (set by initSnowCover)
let cached = {
  road: null,
  sidewalk: null,
  roof: null,
  facade: [],
  treeFoliage: null,      // street tree foliage material (for roughness)
  treeFoliageIM: null,    // street tree foliage InstancedMesh (for instanceColor)
  parkTreeLeafIM: null,   // park leaf tree InstancedMesh
  parkTreeNeedleIM: null, // park conifer InstancedMesh
  grass: null,
};
let snowReady = false;
let lastSnowDepth = -1;

// Per-surface snow blend factors (0 = no snow, 1 = fully white)
const SNOW_BLEND = {
  road: 0.4,       // roads are ploughed, stay darker
  sidewalk: 0.95,
  roof: 0.95,
  facade: 0.0,     // never whiten windows/facades
  treeFoliage: 0.8,
  grass: 0.9,
};

function applySnowCover(material, snowFactor, blend) {
  if (!material) return;
  const k = snowFactor * blend;
  if (k <= 0) return;

  // Blend color toward snow cover
  _base.copy(material.color);
  _c.copy(_base).lerp(SNOW_COVER, k);
  material.color.copy(_c);

  // Increase roughness
  const rough = Number.isFinite(material.roughness) ? material.roughness : 0.9;
  material.roughness = rough + (SNOW_ROUGH - rough) * k * 0.5;
}

function applySnowToInstancedFoliage(im, snowFactor, blend) {
  if (!im || !im.instanceColor) return;
  const k = snowFactor * blend;
  if (k <= 0) return;
  const count = im.count;
  for (let i = 0; i < count; i++) {
    _tmpColor.fromBufferAttribute(im.instanceColor, i);
    _tmpColor.lerp(SNOW_COVER, k);
    im.instanceColor.setXYZ(i, _tmpColor.r, _tmpColor.g, _tmpColor.b);
  }
  im.instanceColor.needsUpdate = true;
}

export function initSnowCover(roadsGroup, buildingsGroup, treesGroup, parksGroup) {
  const ru = roadsGroup?.userData || {};
  const bu = buildingsGroup?.userData || {};

  cached.road = ru.roadMat || null;
  cached.sidewalk = ru.sidewalkMat || null;
  cached.roof = bu.roofMaterial || null;
  cached.facade = Array.isArray(bu.facadeMaterials) ? bu.facadeMaterials.filter(Boolean) : [];

  // Street tree foliage InstancedMesh (for instanceColor snow blending)
  if (treesGroup?.userData?.foliageIM) {
    cached.treeFoliageIM = treesGroup.userData.foliageIM;
    cached.treeFoliage = treesGroup.userData.foliageIM.material; // for roughness
  }

  // Park tree foliage InstancedMeshes
  if (parksGroup) {
    parksGroup.traverse((o) => {
      if (o.isInstancedMesh && o.material && o.material.name === 'leaf') {
        cached.parkTreeLeafIM = o;
      }
      if (o.isInstancedMesh && o.material && o.material.name === 'needle') {
        cached.parkTreeNeedleIM = o;
      }
      if (o.isMesh && o.material && o.material.name === 'grass') {
        cached.grass = o.material;
      }
    });
  }

  lastSnowDepth = -1;
  snowReady = true;
}

export function setSnowCover(depth) {
  if (!snowReady) return;
  const d = clamp(depth);
  const snowFactor = smoothstep(0.03, 0.5, d); // same curve as wet.js
  if (Math.abs(snowFactor - lastSnowDepth) < 0.005 && !(snowFactor === 0 || snowFactor === 1)) return;
  lastSnowDepth = snowFactor;

  // Regular materials (roads, sidewalks, roofs, facades, grass)
  applySnowCover(cached.road, snowFactor, SNOW_BLEND.road);
  applySnowCover(cached.sidewalk, snowFactor, SNOW_BLEND.sidewalk);
  applySnowCover(cached.roof, snowFactor, SNOW_BLEND.roof);
  for (const m of cached.facade) applySnowCover(m, snowFactor, SNOW_BLEND.facade);
  applySnowCover(cached.grass, snowFactor, SNOW_BLEND.grass);

  // Instanced foliage with instanceColor (street trees + park trees)
  // Also apply roughness change to their materials
  if (cached.treeFoliageIM) {
    applySnowToInstancedFoliage(cached.treeFoliageIM, snowFactor, SNOW_BLEND.treeFoliage);
    applySnowCover(cached.treeFoliage, snowFactor, SNOW_BLEND.treeFoliage); // roughness
  }
  if (cached.parkTreeLeafIM) {
    applySnowToInstancedFoliage(cached.parkTreeLeafIM, snowFactor, SNOW_BLEND.treeFoliage);
    applySnowCover(cached.parkTreeLeafIM.material, snowFactor, SNOW_BLEND.treeFoliage);
  }
  if (cached.parkTreeNeedleIM) {
    applySnowToInstancedFoliage(cached.parkTreeNeedleIM, snowFactor, SNOW_BLEND.treeFoliage);
    applySnowCover(cached.parkTreeNeedleIM.material, snowFactor, SNOW_BLEND.treeFoliage);
  }
}

export function disposeSnow() {
  if (!root) return;
  if (root.parent) root.parent.remove(root);
  if (flakeGeo) flakeGeo.dispose();
  if (flakeMat) flakeMat.dispose();
  root = flakes = flakeGeo = flakeMat = null;
  lastTime = null;
  fallAccum = 0;
  clock = 0;
}
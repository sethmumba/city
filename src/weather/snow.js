// src/weather/snow.js — falling snow only. Snow cover lives in snow-cover.js.
//
// Soft round flakes: one InstancedBufferGeometry of camera-facing quads with a
// radial-alpha canvas texture (made once). Three depth layers (near/mid/far) with
// different size, speed and brightness. All motion is in the vertex shader; the
// lattice wraps around the camera's ground position so flakes never stick to it.
// No per-frame allocation. Reads STATE.snowfall / wind only.
import * as THREE from 'three';
import { STATE } from '../state/index.js';

const MAX_FLAKES = 10000;
const BOX = 260;      // m, horizontal wrap box around the camera ground position
const BOX_H = 300;    // m, vertical span (ground to 300 m)
const BASE_FALL = 1.2; // m/s, scaled per layer in the shader

let root = null;
let flakes = null;
let flakeGeo = null;
let flakeMat = null;
let flakeTex = null;
let lastTime = null;
let clock = 0;
let fall = 0;
const windOff = { x: 0, z: 0 };

const U = {
  uTime: { value: 0 },
  uFall: { value: 0 },
  uWindOff: { value: new THREE.Vector2() },
  uCamera: { value: new THREE.Vector3() },
  uBox: { value: BOX },
  uBoxH: { value: BOX_H },
};

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : 0));

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Soft round flake: white with a radial alpha falloff. Created once.
function makeFlakeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.9)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeGeometry(count) {
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry().copy(base);
  base.dispose();
  const rng = mulberry32(9182);
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    seed[i * 4] = rng();
    seed[i * 4 + 1] = rng();
    seed[i * 4 + 2] = rng();
    // w: layer + random fraction. Layers interleaved so a lower count keeps the mix.
    seed[i * 4 + 3] = (i % 3) + rng() * 0.999;
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.instanceCount = 0;
  return geo;
}

export function createSnow(scene) {
  if (root) disposeSnow();
  root = new THREE.Group();
  root.name = 'snow';

  flakeGeo = makeGeometry(MAX_FLAKES);
  flakeTex = makeFlakeTexture();
  flakeMat = new THREE.MeshBasicMaterial({
    map: flakeTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
    fog: true,
  });
  flakeMat.customProgramCacheKey = () => 'snow-flake-v3';
  flakeMat.onBeforeCompile = (shader) => {
    for (const k of ['uTime', 'uFall', 'uWindOff', 'uCamera', 'uBox', 'uBoxH']) {
      shader.uniforms[k] = U[k];
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aSeed;
        uniform float uTime, uFall, uBox, uBoxH;
        uniform vec2 uWindOff;
        uniform vec3 uCamera;
        varying float vFade;`)
      .replace('#include <begin_vertex>', `
        float layer = floor(aSeed.w);
        float r = fract(aSeed.w);
        float size = layer < 0.5 ? 0.16 : (layer < 1.5 ? 0.11 : 0.075);
        float speed = layer < 0.5 ? 1.42 : (layer < 1.5 ? 1.0 : 0.7);
        float bright = layer < 0.5 ? 1.0 : (layer < 1.5 ? 0.85 : 0.7);
        speed *= 0.9 + r * 0.35;
        // world-fixed lattice wrapping around the camera ground position
        vec2 centre = uCamera.xz;
        vec2 xz = centre + mod(aSeed.xz * uBox - centre + uWindOff - 0.5 * uBox, uBox) - 0.5 * uBox;
        float y = mod(aSeed.y * uBoxH - uFall * speed, uBoxH);
        // two sine drifts of different frequency + per-flake phase
        float ph = r * 6.2831;
        xz += vec2(sin(uTime * 1.1 + ph + aSeed.x * 6.0), cos(uTime * 0.8 + ph + aSeed.y * 5.0)) * 0.35;
        xz += vec2(sin(uTime * 2.6 + ph * 2.0), cos(uTime * 2.2 + ph * 1.7)) * 0.14;
        vec3 head = vec3(xz.x, y, xz.y);
        vec3 V = cameraPosition - head;
        float dist = length(V);
        // camera-facing billboard using the view matrix basis
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float s = max(size, dist * 0.0011);
        vec3 transformed = head + camRight * (position.x * s) + camUp * (position.y * s);
        // fade near the ground, near the top, and near the box edges
        float groundFade = smoothstep(0.0, 4.0, y);
        float topFade = 1.0 - smoothstep(uBoxH - 24.0, uBoxH, y);
        vec2 edge = abs(xz - centre) / (0.5 * uBox);
        float edgeFade = 1.0 - smoothstep(0.8, 1.0, max(edge.x, edge.y));
        vFade = groundFade * topFade * edgeFade * bright * smoothstep(0.5, 3.0, dist);`);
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
  clock = 0;
  fall = 0;
  windOff.x = 0;
  windOff.z = 0;
  scene.add(root);
  return root;
}

export function updateSnow(cameraPos, time) {
  if (!root) return;
  const snowfall = clamp(STATE.snowfall);

  let dt = 0;
  if (Number.isFinite(time)) {
    if (lastTime !== null) dt = time - lastTime;
    lastTime = time;
    if (!(dt > 0 && dt < 0.25)) dt = 0;
  }

  const n = snowfall > 0.01 ? Math.min(MAX_FLAKES, Math.round(MAX_FLAKES * Math.pow(snowfall, 0.8))) : 0;
  flakeGeo.instanceCount = n;
  flakes.visible = n > 0;
  if (n === 0) return;

  // Fall distance wraps at the box height, so the vertical lattice is seamless.
  fall = (fall + BASE_FALL * dt) % BOX_H;
  clock = (clock + dt) % 100000;

  // Wind push accumulates and wraps at the horizontal box size.
  const windSpeed = Number.isFinite(STATE.windSpeed) ? Math.max(STATE.windSpeed, 0) : 0;
  const dir = Number.isFinite(STATE.windDirection) ? STATE.windDirection : 0;
  const vx = Math.sin(dir) * windSpeed * 0.35;
  const vz = -Math.cos(dir) * windSpeed * 0.35;
  windOff.x = (windOff.x + vx * dt) % BOX;
  windOff.z = (windOff.z + vz * dt) % BOX;

  U.uFall.value = fall;
  U.uTime.value = clock;
  U.uWindOff.value.set(windOff.x, windOff.z);
  U.uCamera.value.set(cameraPos.x, 0, cameraPos.z);
}

export function disposeSnow() {
  if (!root) return;
  if (root.parent) root.parent.remove(root);
  if (flakeGeo) flakeGeo.dispose();
  if (flakeMat) flakeMat.dispose();
  if (flakeTex) flakeTex.dispose();
  root = flakes = flakeGeo = flakeMat = flakeTex = null;
  lastTime = null;
  clock = 0;
  fall = 0;
}

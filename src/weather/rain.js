// src/weather/rain.js — rain around the camera. Reads STATE only.
//
// Two draw calls, no per-frame allocation:
//   * streaks:  camera-facing tapered quads (one InstancedBufferGeometry, up to 9000).
//   * splashes: expanding rings on the ground near the camera target (up to 2500).
// All motion is in the vertex shader. Streaks live on a world-fixed lattice that wraps
// around the camera (a near layer around the camera, a far layer around the camera
// target), so rain no longer "sticks" to the camera when it moves.
//
// Fixes from the previous version:
//   * mesh.frustumCulled = false. The instances sit near the origin and the shader moves
//     them, so three culled the whole mesh whenever the camera target left the origin.
//   * Fall distance is accumulated on the CPU. Before, uTime * fallSpeed jumped every time
//     rain changed, so every streak popped to a new height.
//   * Fall speed no longer scales with rain amount (drizzle fell at 6 m/s).
//   * The dead ShaderMaterial and the swallowed `const FALL_SPEED` comment are gone, and
//     so is the random console.log.
//   * Box height was always 0 because uBoxY was set from a y that was forced to 0.
//
// API is unchanged: createRain(scene), updateRain(cameraTarget, time).
// createRain now returns a THREE.Group (streaks + splashes) instead of a single mesh.
import * as THREE from 'three';
import { STATE } from '../state/index.js';
import { lightingAt } from '../config.js';

// ---- tuning -----------------------------------------------------------------
const MAX_STREAKS = 9000;
const MAX_SPLASHES = 2500;
const NEAR_BOX = 70;     // m (x, z), wraps around the camera
const NEAR_H = 60;       // m, vertical span around the camera, clamped to the ground
const FAR_BOX = 300;     // m (x, z), wraps around the camera target
const FAR_H = 200;       // m, from the ground up
const SPLASH_BOX = 50;   // m, around the camera target
const GROUND_Y = 0.1;    // m, splash height (just above road level)

const FALL_BASE = 18;    // m/s at drizzle
const FALL_HEAVY = 8;    // extra m/s at rain 1
const LEN_BASE = 2.2;    // streak length (m) at rain 0
const LEN_HEAVY = 2.3;   // extra length at rain 1
const STREAK_W = 0.045;  // m
const PIXEL = 0.0012;    // minimum width: world units per metre of distance (~1.3 px)
const WIND_DRIFT = 9;    // m/s of sideways drift at windSpeed 1
const SUN_MAX = 3.75;    // sunIntensity at full day (same constant as before)

const DAY_COLOUR = new THREE.Color(0xc9d4de);
const _base = new THREE.Color();

let root = null;
let streaks = null;
let splashes = null;
let streakMat = null;
let splashMat = null;
let ringTex = null;
let streakGeo = null;
let splashGeo = null;
let lastTime = null;
let fall = 0;     // metres fallen at base speed (accumulated, so speed changes never pop)
let clock = 0;    // seconds, wrapped at 4096

const U = {
  uTime: { value: 0 },
  uFall: { value: 0 },
  uSlantX: { value: 0 },
  uSlantZ: { value: 0 },
  uLength: { value: LEN_BASE },
  uTurb: { value: 0.1 },
  uWidth: { value: STREAK_W },
  uPixel: { value: PIXEL },
  uNearBox: { value: NEAR_BOX },
  uNearH: { value: NEAR_H },
  uFarBox: { value: FAR_BOX },
  uFarH: { value: FAR_H },
  uSplashBox: { value: SPLASH_BOX },
  uGroundY: { value: GROUND_Y },
  uCameraTarget: { value: new THREE.Vector3() },
};

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

// Instanced quad whose local y runs 0..1 (x is -0.5..0.5). aSeed = random vec4 per instance.
function makeGeometry(count, rngSeed, nearFarSplit) {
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
    // w: [0, 0.5) = near layer, [0.5, 1) = far layer; fract(w * 2) = per-instance random.
    // Interleaved so that drawing the first N instances keeps the near/far ratio.
    const far = nearFarSplit ? (i % 5 < 3 ? 0 : 0.5) : 0;
    seed[i * 4 + 3] = far + rng() * 0.4999;
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.instanceCount = 0;
  return geo;
}

function makeRingTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 14, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.75, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Shared GLSL helpers, injected after <common>.
const HASH = `
  float rnHash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
`;

export function createRain(scene) {
  if (root) disposeRain();
  root = new THREE.Group();
  root.name = 'rain';

  // ---------------------------------------------------------------- streaks
  streakGeo = makeGeometry(MAX_STREAKS, 4242, true);
  streakMat = new THREE.MeshBasicMaterial({
    color: 0xc9d4de, transparent: true, opacity: 0.5, depthWrite: false,
  });
  streakMat.customProgramCacheKey = () => 'rain-streak-v2';
  streakMat.onBeforeCompile = (shader) => {
    for (const k of ['uTime', 'uFall', 'uSlantX', 'uSlantZ', 'uLength', 'uTurb', 'uWidth', 'uPixel',
      'uNearBox', 'uNearH', 'uFarBox', 'uFarH', 'uCameraTarget']) shader.uniforms[k] = U[k];
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aSeed;
        uniform float uTime, uFall, uSlantX, uSlantZ, uLength, uTurb, uWidth, uPixel;
        uniform float uNearBox, uNearH, uFarBox, uFarH;
        uniform vec3 uCameraTarget;
        varying vec3 vRain;`)
      .replace('#include <begin_vertex>', `
        float far = step(0.5, aSeed.w);
        float r = fract(aSeed.w * 2.0);
        float box = mix(uNearBox, uFarBox, far);
        float hgt = mix(uNearH, uFarH, far);
        vec3 centre = mix(cameraPosition, uCameraTarget, far);
        float yc = mix(max(cameraPosition.y, 0.5 * uNearH), 0.5 * uFarH, far);
        // Nearest periodic image of this streak to the centre: a world-fixed lattice.
        vec2 xz = centre.xz + mod(aSeed.xz * box - centre.xz + 0.5 * box, box) - 0.5 * box;
        float speed = uFall * (0.85 + 0.3 * r);
        float y = yc + mod(aSeed.y * hgt - speed - yc + 0.5 * hgt, hgt) - 0.5 * hgt;
        xz += uTurb * vec2(sin(y * 0.13 + r * 40.0 + uTime * 1.7), cos(y * 0.11 + r * 23.0 + uTime * 1.3));
        vec3 head = vec3(xz.x, y, xz.y);
        // The streak follows the fall velocity: tail is up and upwind.
        vec3 A = normalize(vec3(-uSlantX, 1.0, -uSlantZ));
        vec3 V = cameraPosition - head;
        float dist = length(V);
        vec3 side = cross(A, V / max(dist, 0.001));
        float sl = length(side);
        side = sl > 0.001 ? side / sl : vec3(1.0, 0.0, 0.0);
        float w = max(uWidth, dist * uPixel);
        float len = uLength * (0.8 + 0.4 * fract(r * 13.7));
        vec3 transformed = head + A * (position.y * len) + side * (position.x * w);
        // across (-1..1), along (0 head .. 1 tail), brightness
        vRain = vec3(position.x * 2.0, position.y,
          clamp(uWidth / w, 0.3, 1.0) * smoothstep(0.4, 3.0, dist));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vRain;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float across = 1.0 - vRain.x * vRain.x;
        float along = smoothstep(0.0, 0.12, vRain.y) * (1.0 - 0.75 * vRain.y);
        diffuseColor.a *= across * along * vRain.z;`);
  };
  streaks = new THREE.Mesh(streakGeo, streakMat);
  streaks.frustumCulled = false; // the shader places the instances; the CPU bounds are meaningless
  streaks.visible = false;
  root.add(streaks);

  // ---------------------------------------------------------------- splashes
  splashGeo = makeGeometry(MAX_SPLASHES, 777, false);
  ringTex = makeRingTexture();
  splashMat = new THREE.MeshBasicMaterial({
    color: 0xdfe8f0, map: ringTex, transparent: true, opacity: 0.5, depthWrite: false,
    side: THREE.DoubleSide,
  });
  splashMat.customProgramCacheKey = () => 'rain-splash-v2';
  splashMat.onBeforeCompile = (shader) => {
    for (const k of ['uTime', 'uSplashBox', 'uGroundY', 'uCameraTarget']) shader.uniforms[k] = U[k];
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aSeed;
        uniform float uTime, uSplashBox, uGroundY;
        uniform vec3 uCameraTarget;
        varying float vSplash;
        ${HASH}`)
      .replace('#include <begin_vertex>', `
        float r = fract(aSeed.w * 2.0);
        float rate = 2.0 + 0.5 * floor(r * 4.0);        // cycles per second
        float ph = uTime * rate + aSeed.z;
        float t = fract(ph);
        float k = floor(ph);                              // cycle index: new spot each cycle
        vec2 q = fract(aSeed.xy + vec2(rnHash(k + aSeed.x * 91.7), rnHash(k * 1.7 + aSeed.y * 53.1)));
        vec2 c = uCameraTarget.xz + mod(q * uSplashBox - uCameraTarget.xz + 0.5 * uSplashBox, uSplashBox) - 0.5 * uSplashBox;
        float size = 0.08 + 0.5 * t * (0.6 + 0.8 * r);
        vec3 transformed = vec3(c.x + position.x * size, uGroundY, c.y + (position.y - 0.5) * size);
        vSplash = (1.0 - t) * (1.0 - t);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vSplash;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.a *= vSplash;`);
  };
  splashes = new THREE.Mesh(splashGeo, splashMat);
  splashes.frustumCulled = false;
  splashes.visible = false;
  root.add(splashes);

  lastTime = null;
  scene.add(root);
  return root;
}

export function updateRain(cameraTarget, time) {
  if (!root) return;
  const rain = clamp(Number.isFinite(STATE.rain) ? STATE.rain : 0);

  // Frame time from the clock the caller passes. Pauses, the first frame and time
  // jumps all give dt = 0, so nothing teleports.
  let dt = 0;
  if (Number.isFinite(time)) {
    if (lastTime !== null) dt = time - lastTime;
    lastTime = time;
    if (!(dt > 0 && dt < 0.25)) dt = 0;
  }

  const nStreaks = rain > 0.01 ? Math.min(MAX_STREAKS, Math.round(MAX_STREAKS * Math.pow(rain, 0.8))) : 0;
  const nSplash = Math.round(MAX_SPLASHES * clamp((rain - 0.05) / 0.95));
  streakGeo.instanceCount = nStreaks;
  splashGeo.instanceCount = nSplash;
  streaks.visible = nStreaks > 0;
  splashes.visible = nSplash > 0;

  // Keep the clocks running while hidden so the next shower starts from a fresh phase.
  const fallSpeed = FALL_BASE + FALL_HEAVY * rain;
  fall = (fall + fallSpeed * dt) % 100000;
  clock = (clock + dt) % 4096;
  U.uFall.value = fall;
  U.uTime.value = clock;
  if (nStreaks === 0 && nSplash === 0) return;

  U.uCameraTarget.value.set(cameraTarget.x, 0, cameraTarget.z);
  U.uLength.value = LEN_BASE + LEN_HEAVY * rain;

  // Slant: sideways drift per metre of fall, with the gusts breathing in and out.
  const speed = Number.isFinite(STATE.windSpeed) ? Math.max(STATE.windSpeed, 0) : 0;
  const gust = Number.isFinite(STATE.windGust) ? Math.max(STATE.windGust, speed) : speed;
  const wind = Math.min(speed + (gust - speed) * 0.5 * (0.5 + 0.5 * Math.sin(clock * 0.9)), 1.5);
  const slant = (wind * WIND_DRIFT) / fallSpeed;
  const dir = Number.isFinite(STATE.windDirection) ? STATE.windDirection : 0;
  U.uSlantX.value = Math.sin(dir) * slant;
  U.uSlantZ.value = -Math.cos(dir) * slant;
  U.uTurb.value = 0.05 + 0.25 * Math.min(wind, 1.2);

  // Night dimming from the sun intensity keyframe (0 at night, SUN_MAX by day),
  // brightened by lightning flashes (STATE.lightning, 0..1, if the weather module sets it).
  const h = ((STATE.hour % 24) + 24) % 24;
  const si = lightingAt(h)?.sunIntensity;
  const sun = Math.max(0, Number.isFinite(si) ? si : SUN_MAX);
  const night = clamp(1 - sun / SUN_MAX);
  const flash = clamp(STATE.lightning || 0);
  const light = (1 - 0.55 * night) * (1 + 2.2 * flash);
  _base.copy(DAY_COLOUR).multiplyScalar(light);
  streakMat.color.copy(_base);
  splashMat.color.copy(_base);
  streakMat.opacity = clamp(0.35 + 0.35 * rain + 0.2 * flash);
  splashMat.opacity = clamp(0.3 + 0.3 * rain + 0.2 * flash);
}

export function disposeRain() {
  if (!root) return;
  if (root.parent) root.parent.remove(root);
  for (const d of [streakGeo, splashGeo, streakMat, splashMat, ringTex]) if (d) d.dispose();
  root = streaks = splashes = streakMat = splashMat = ringTex = streakGeo = splashGeo = null;
  lastTime = null;
}
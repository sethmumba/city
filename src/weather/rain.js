// src/weather/rain.js — rain streaks in a box around the camera target.
// One InstancedMesh (thin box per streak, max 6000 streaks). The vertex shader
// moves the streaks: they fall and wrap inside a box around the camera target,
// so the frame loop only updates uniforms. Reads STATE only; no per-frame
// allocation beyond the reused vector. Hidden at rain 0.
import * as THREE from 'three';
import { STATE } from '../state/index.js';
import { lightingAt } from '../config.js';

const MAX_COUNT = 6000;
const BOX_W = 300; // wide (x and z)
const BOX_H = 300; // tall (y), tops out at the cloud baseconst FALL_SPEED = 25; // m/s at rain 1
const BASE_LEN = 2.5; // metres at rain 1
const MAX_LEN = 5; // metres at rain 1
const STREAK_W = 0.12; // metres
const FALL_SPEED = 25; // m/s at rain 1


let mesh;
let material;
let uniforms;
const _target = new THREE.Vector3();

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRain(scene) {
  // One thin vertical box per streak, local y in [0, 1].
  const geometry = new THREE.BoxGeometry(STREAK_W, 1, STREAK_W);
  geometry.translate(0, 0.5, 0);

  uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uTime: { value: 0 },
    uRain: { value: 0 },
    uFallSpeed: { value: FALL_SPEED },
    uSlantX: { value: 0 },
    uSlantZ: { value: 0 },
    uBoxY: { value: 0 },
    uBoxHeight: { value: BOX_H },
    uLength: { value: BASE_LEN },
    uNight: { value: 0 },
    uColor: { value: new THREE.Color(0xb8c4d0) },
    uCameraTarget: { value: new THREE.Vector3() },
  }]);

  material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      uniform vec3 uCameraTarget;
      uniform float uTime;
      uniform float uFallSpeed;
      uniform float uSlantX;
      uniform float uSlantZ;
      uniform float uBoxY;
      uniform float uBoxHeight;
      uniform float uLength;
      varying float vFade;
      #include <fog_pars_vertex>
      void main() {
        vec3 base = (instanceMatrix * vec4(position, 1.0)).xyz + uCameraTarget;
        // base.y is this streak's top reference. It falls over time and wraps
        // inside [uBoxY, uBoxY + uBoxHeight].
        float topY = mod(base.y - uTime * uFallSpeed - uBoxY, uBoxHeight) + uBoxY;
        vec3 p = base;
        p.y = topY - position.y * uLength;
        p.x += uSlantX * position.y * uLength;
        p.z += uSlantZ * position.y * uLength;
        vFade = 1.0 - position.y * 0.3;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uRain;
      uniform float uNight;
      varying float vFade;
      #include <fog_pars_fragment>
      #include <tonemapping_pars_fragment>
      void main() {
        vec3 col = uColor * (1.0 - 0.5 * uNight); // darker at night, never glowing
        float a = clamp(0.35 + 0.6 * uRain, 0.0, 0.95) * vFade;
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <fog_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    fog: true,
    toneMapped: true,
  });

  material = new THREE.MeshBasicMaterial({
    color: 0xb8c4d0, transparent: true, opacity: 0.5, depthWrite: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uFallSpeed = uniforms.uFallSpeed;
    shader.uniforms.uSlantX = uniforms.uSlantX;
    shader.uniforms.uSlantZ = uniforms.uSlantZ;
    shader.uniforms.uBoxY = uniforms.uBoxY;
    shader.uniforms.uBoxHeight = uniforms.uBoxHeight;
    shader.uniforms.uLength = uniforms.uLength;
    shader.uniforms.uCameraTarget = uniforms.uCameraTarget;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime, uFallSpeed, uSlantX, uSlantZ, uBoxY, uBoxHeight, uLength;
        uniform vec3 uCameraTarget;`)
      .replace('#include <begin_vertex>', `
        vec3 inst = instanceMatrix[3].xyz;
        vec3 baseW = inst + uCameraTarget;
        float topY = mod(baseW.y - uTime * uFallSpeed - uBoxY, uBoxHeight) + uBoxY;
        vec3 pw = vec3(baseW.x + position.x, topY - position.y * uLength, baseW.z + position.z);
        pw.x += uSlantX * position.y * uLength;
        pw.z += uSlantZ * position.y * uLength;
        vec3 transformed = pw - inst;`);
  };
  mesh = new THREE.InstancedMesh(geometry, material, MAX_COUNT);  mesh.count = 0;
  scene.add(mesh);

  // Fixed random base positions within the box; the shader shifts them by the
  // camera target each frame so the box follows the camera.
  const rng = mulberry32(4242);
  const matrix = new THREE.Matrix4();
  const halfW = BOX_W / 2;
  const halfH = BOX_H / 2;
  for (let i = 0; i < MAX_COUNT; i++) {
    const x = (rng() * 2 - 1) * halfW;
    const y = (rng() * 2 - 1) * halfH;
    const z = (rng() * 2 - 1) * halfW;
    matrix.makeTranslation(x, y, z);
    mesh.setMatrixAt(i, matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

export function updateRain(cameraTarget, time) {
  if (!mesh) return;
    const rain = STATE.rain;
  mesh.count = rain > 0.01 ? Math.round(MAX_COUNT * rain) : 0;
  if (Math.random() < 0.01) console.log('[rain]', rain, mesh.count, cameraTarget.x, cameraTarget.y, cameraTarget.z);
  if (rain <= 0) return;

  _target.set(cameraTarget.x, 0, cameraTarget.z);
  uniforms.uCameraTarget.value.copy(_target);
  uniforms.uBoxY.value = _target.y;
  uniforms.uTime.value = time;
  uniforms.uRain.value = rain;
  material.opacity = 0.25 + 0.4 * rain;
  uniforms.uLength.value = BASE_LEN + rain * (MAX_LEN - BASE_LEN);
  uniforms.uFallSpeed.value = FALL_SPEED * rain;

  // Night dimming from the sun intensity keyframe (0 at night, >0 by day).
  const h = ((STATE.hour % 24) + 24) % 24;
  const sun = Math.max(0, lightingAt(h).sunIntensity);
  uniforms.uNight.value = Math.max(0, Math.min(1, 1 - sun / 3.75));

  // Slant follows the wind direction and speed (horizontal drift per metre of fall).
  const wind = Math.min(Math.max(STATE.windSpeed, 0), 3);
  const slant = wind / FALL_SPEED;
  uniforms.uSlantX.value = Math.sin(STATE.windDirection) * slant;
  uniforms.uSlantZ.value = -Math.cos(STATE.windDirection) * slant;
}

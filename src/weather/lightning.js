// src/weather/lightning.js — storm flashes, a visible bolt, and thunder timing.
// Reads only STATE (weather.js writes lightning, lightningDistance,
// thunderDelay, lightningStrikes). No PointLight. No allocations in the
// frame loop. No audio yet: thunder logs "[thunder]" to the console.
import * as THREE from 'three';
import { STATE, MOTION } from '../state/index.js';

const FLASH = new THREE.Color(0xcfe0ff); // bluish white, never blown out
const CLOUD_HEIGHT = 300; // matches clouds.js LAYER_Y
const BOLT_SEGS = 12;
const MAX_ADD_HEMI = 1.5; // cap added light so the scene stays readable

let line, geometry, verts, material;
let thunderCb = null;
const pending = []; // { due, distance, intensity }
const _color = new THREE.Color();
let lastStrikes = null; // set on first update so we don't phantom-bolt at load

// Local seeded PRNG: we never touch the shared rand() stream.
let seed = 0x243f6a88;
function rnd() {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t >>> 14) >>> 0) / 4294967296;
}

function buildBolt(cx, cz) {
  const angle = rnd() * Math.PI * 2;
  const radius = 300 + rnd() * 600; // 300-900 m from the camera target
  const bx = cx + Math.sin(angle) * radius;
  const bz = cz + Math.cos(angle) * radius;
  verts[0] = bx;
  verts[1] = CLOUD_HEIGHT;
  verts[2] = bz;
  let x = bx;
  let z = bz;
  for (let i = 1; i <= BOLT_SEGS; i++) {
    const t = i / BOLT_SEGS;
    const y = CLOUD_HEIGHT * (1 - t); // cloud height down to the ground
    x += (rnd() - 0.5) * 24; // jagged offsets
    z += (rnd() - 0.5) * 24;
    verts[i * 3] = x;
    verts[i * 3 + 1] = y;
    verts[i * 3 + 2] = z;
  }
  geometry.attributes.position.needsUpdate = true;
}

export function createLightning(scene, camera, deps) {
  const { lights, skyState, clouds } = deps;

  verts = new Float32Array((BOLT_SEGS + 1) * 3);
  geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  material = new THREE.LineBasicMaterial({
    color: 0xffffff,
    toneMapped: false,
    fog: false,
  });
  line = new THREE.LineSegments(geometry, material);
  line.frustumCulled = false;
  line.visible = false;
  scene.add(line);

  return { update, onThunder };

  function onThunder(callback) {
    thunderCb = callback;
  }

  function update() {
    const flash = Math.max(0, Math.min(1, STATE.lightning));
    const dist = Math.max(0.1, STATE.lightningDistance);
    const distFactor = 1 - Math.max(0, Math.min(1, (dist - 0.5) / 8));
    const f = flash * distFactor;

    // New strike: rebuild the bolt and schedule thunder.
    if (lastStrikes === null) lastStrikes = STATE.lightningStrikes;
    if (STATE.lightningStrikes !== lastStrikes) {
      buildBolt(camera.position.x, camera.position.z);
      lastStrikes = STATE.lightningStrikes;
      pending.push({
        due: MOTION.elapsed + STATE.thunderDelay,
        distance: dist,
        intensity: flash,
      });
    }

    // Flash the scene: hemi, sky horizon, cloud brightness. Cap so nothing
    // blows out to white. Each frame applyHour resets the base, so we only
    // add on top of the current (hour-driven) values — no accumulation.
    if (f > 0.01) {
      const hemi = lights.hemi;
      hemi.intensity = Math.min(hemi.intensity + f * MAX_ADD_HEMI, 3.5);
      hemi.color.lerpColors(hemi.color, FLASH, f * 0.3);

      const horizon = skyState.uniforms.uHorizon.value;
      _color.copy(horizon).lerp(FLASH, f * 0.6);
      horizon.copy(_color);

      if (clouds && clouds.material) {
        _color.copy(clouds.material.color).lerp(FLASH, f * 0.5);
        clouds.material.color.copy(_color);
      }
    }

    line.visible = f > 0.01;

    // Thunder timing on the MOTION clock (works with pause).
    if (thunderCb) {
      const now = MOTION.elapsed;
      for (let i = 0; i < pending.length; i++) {
        if (now >= pending[i].due) {
          thunderCb({ distance: pending[i].distance, intensity: pending[i].intensity });
          pending.splice(i, 1);
          i--;
        }
      }
    }
  }
}

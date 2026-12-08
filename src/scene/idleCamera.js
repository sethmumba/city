// src/scene/idleCamera.js — gentle idle orbit after 8 s without input.
//
// Eases in over 3 s: slow orbit (~0.25 deg/s) + breathing (distance +/-3%,
// polar +/-1.5 deg on 36/42 s sines) + a slow target drift (+/-20 m on 33/47 s
// sines). Any pointer, wheel or key input resets the timer and stops it at
// once. Paused at 0x (DELTA.motion is 0 then).
//
// The camera is rebuilt from controls.target each frame, so when it is not
// active it writes nothing and OrbitControls behaves exactly as before.
// main.js runs the camera guard (step 1) after this, so idle motion can never
// enter a wall. No allocations per frame.
import * as THREE from 'three';
import { MOTION, DELTA } from '../state/index.js';

const IDLE_DELAY = 8;      // s without input before easing in
const EASE_IN = 3;         // s to reach full amplitude
const ORBIT = 0.25 * Math.PI / 180;   // rad/s
const BREATH_DIST = 0.03;  // +/-3 %
const BREATH_POLAR = 1.5 * Math.PI / 180;
const DRIFT = 20;          // m
const TAU = Math.PI * 2;

const _sph = new THREE.Spherical();
const _off = new THREE.Vector3();
const _baseTarget = new THREE.Vector3();

export function createIdleCamera(camera, controls, dom, { enabled = () => true } = {}) {
  let idleFor = 0;
  let ease = 0;              // 0..1 eased-in amount
  let on = true;
  let started = false;       // base captured?
  let basePhi = Math.PI * 0.35;
  let baseRadius = 1;
  let baseTheta = 0;

  const reset = () => { idleFor = 0; ease = 0; started = false; };
  dom.addEventListener('pointerdown', reset);
  dom.addEventListener('pointermove', reset);
  dom.addEventListener('wheel', reset, { passive: true });
  window.addEventListener('keydown', reset);

  function update() {
    if (!on || !enabled() || DELTA.motion <= 0) return;
    idleFor += DELTA.motion;
    if (idleFor < IDLE_DELAY) return;

    if (!started) {
      _baseTarget.copy(controls.target);
      _off.copy(camera.position).sub(controls.target);
      baseRadius = _off.length();
      basePhi = Math.acos(Math.max(-1, Math.min(1, _off.y / baseRadius)));
      baseTheta = Math.atan2(_off.x, _off.z);
      started = true;
    }

    ease = Math.min(1, ease + DELTA.motion / EASE_IN);
    const k = ease * ease * (3 - 2 * ease);       // smoothstep
    const t = MOTION.elapsed;

    // Orbit + breathing, rebuilt from the captured base every frame (no drift).
    _sph.theta = baseTheta + t * ORBIT * k;
    _sph.radius = baseRadius * (1 + BREATH_DIST * Math.sin(t * TAU / 36) * k);
    _sph.phi = basePhi + BREATH_POLAR * Math.sin(t * TAU / 42) * k;
    _sph.phi = Math.min(Math.PI / 2 - 0.02, Math.max(0.05, _sph.phi));

    // Slow target drift around the base target (bounded, not accumulating).
    controls.target.x = _baseTarget.x + DRIFT * Math.sin(t * TAU / 33) * k;
    controls.target.z = _baseTarget.z + DRIFT * Math.cos(t * TAU / 47) * k;
    controls.target.y = _baseTarget.y;

    camera.position.copy(controls.target).add(_off.setFromSpherical(_sph));
  }

  return {
    update,
    setEnabled: (v) => { on = !!v; if (!on) reset(); },
    isEnabled: () => on,
    getIdle: () => idleFor,
    getEase: () => ease,
  };
}

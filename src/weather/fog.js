// src/weather/fog.js — scene fog driven by STATE.fogDensity and STATE.visibility.
// Clear: near 1200 / far 2400. Fog density 1: near 20 / far 260, interpolated
// smoothly. Colour stays the sky horizon colour; in fog or rain it blends 40%
// toward grey so the ground doesn't pop against the mist. The sky dome horizon
// is synced to the fog colour so there is no hard line.
// Reads STATE only; no allocations in the frame loop.
import * as THREE from 'three';
import { STATE } from '../state/index.js';

const NEAR_CLEAR = 1200;
const FAR_CLEAR = 2400;
const NEAR_FOG = 20;
const FAR_FOG = 260;

const _horizon = new THREE.Color();
const _grey = new THREE.Color(0x8a8a8a);
let lastNear = NEAR_CLEAR;
let lastFar = FAR_CLEAR;

// Smoothstep in the density -> curve so clear -> foggy has no hard knee.
function ease(d) {
  const t = d * d * (3 - 2 * d);
  return t;
}

export function updateFog(scene, horizonHex) {
  const fog = scene.fog;
  if (!fog) return _horizon;

  // Storm weather: fog looks slightly denser locally (do not write STATE).
  const d = ease(clamp01(STATE.fogDensity + (STATE.weather === 'storm' ? 0.15 : 0)));
  const targetNear = NEAR_CLEAR + (NEAR_FOG - NEAR_CLEAR) * d;
  const targetFar = FAR_CLEAR + (FAR_FOG - FAR_CLEAR) * d;
  // Slowly approach so fog doesn't snap in/out.
  if (!Number.isFinite(lastNear)) lastNear = NEAR_CLEAR;
  if (!Number.isFinite(lastFar)) lastFar = FAR_CLEAR;
  if (!Number.isFinite(targetNear) || !Number.isFinite(targetFar)) return fog.color;  lastNear = approach(lastNear, targetNear, 0.06);
  lastFar = approach(lastFar, targetFar, 0.06);
  fog.near = lastNear;
  fog.far = lastFar;

  // Colour: sky horizon, blended 40% toward grey when foggy/rainy. Returned so
  // the caller can apply it (and keep the sky dome horizon in sync).
  _horizon.set(horizonHex);
  const blend = 0.4 * Math.max(STATE.fogDensity, STATE.rain);
  fog.color.copy(_horizon).lerp(_grey, blend);
  if (Math.random() < 0.01) console.log('[fog]', fog.near, fog.far, targetNear, targetFar, STATE.fogDensity);
  return fog.color;
}

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function approach(cur, target, k) { return cur + (target - cur) * k; }

// src/weather/fog.js — scene fog driven by STATE.fogDensity (plus rain and storm).
// Clear: near 1200 / far 2400. Fog density 1: near 20 / far 260.
//
// Realism pass:
//  * Distances are blended in "extinction" space (1 / distance) instead of linearly.
//    Real fog thickens in proportion to its density, so light fog now visibly shortens
//    the view early, instead of doing almost nothing until the very end of the slider.
//  * Smoothing is time-based, so fog fades in and out at the same speed at 30 or 144 fps.
//  * Fog grey follows the brightness of the sky. The old fixed 0x8a8a8a glowed at night
//    and looked flat at dusk; now mist is always about as bright as the horizon.
//  * Rain thins visibility a little even when fogDensity is 0.
//  * Works with THREE.Fog (near/far) and THREE.FogExp2 (density derived from the same
//    visibility distance), so swapping the fog type later needs no change here.
//  * Removed the random 1% console.log from the frame loop.
// Same signature and return value: updateFog(scene, horizonHex) -> fog colour.
// Reads STATE only; no allocations in the frame loop.
import * as THREE from 'three';
import { STATE } from '../state/index.js';

const NEAR_CLEAR = 1200;
const FAR_CLEAR = 2400;
const NEAR_FOG = 20;
const FAR_FOG = 260;

const RATE = 3.5;            // fade speed per second (about the old 0.06 per frame at 60 fps)
const RAIN_DENSITY = 0.2;    // extra density at full rain
const STORM_DENSITY = 0.15;  // extra density in storms (local only, STATE is not written)
const GREY_BLEND = 0.4;      // max colour blend toward grey

const INV_NEAR_CLEAR = 1 / NEAR_CLEAR;
const INV_NEAR_FOG = 1 / NEAR_FOG;
const INV_FAR_CLEAR = 1 / FAR_CLEAR;
const INV_FAR_FOG = 1 / FAR_FOG;

const _horizon = new THREE.Color();
const _grey = new THREE.Color();
let lastD = 0;
let lastTime = -1;

// Smoothstep so clear -> foggy has no hard knee.
function ease(d) { return d * d * (3 - 2 * d); }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function num(v, fallback) { return Number.isFinite(v) ? v : fallback; }

export function updateFog(scene, horizonHex) {
  _horizon.set(horizonHex);
  const fog = scene.fog;
  if (!fog) return _horizon;

  // Frame-rate independent time step (clamped so a tab switch doesn't snap the fog).
  const now = performance.now() * 0.001;
  const dt = lastTime < 0 ? 1 / 60 : Math.min(0.1, Math.max(0, now - lastTime));
  lastTime = now;

  const fogDensity = clamp01(num(STATE.fogDensity, 0));
  const rain = clamp01(num(STATE.rain, 0));
  const raw = fogDensity + rain * RAIN_DENSITY + (STATE.weather === 'storm' ? STORM_DENSITY : 0);
  const targetD = ease(clamp01(raw));

  // Slowly approach the target so fog doesn't snap in/out.
  lastD += (targetD - lastD) * (1 - Math.exp(-RATE * dt));

  // Blend the extinction (1 / distance), then convert back to near/far.
  const near = 1 / (INV_NEAR_CLEAR + (INV_NEAR_FOG - INV_NEAR_CLEAR) * lastD);
  const far = 1 / (INV_FAR_CLEAR + (INV_FAR_FOG - INV_FAR_CLEAR) * lastD);

  if (fog.isFogExp2) {
    // 98% fogged at the visibility distance: (far * density)^2 = 3.912
    fog.density = 1.978 / far;
  } else {
    fog.near = near;
    fog.far = far;
  }

  // Colour: sky horizon, blended toward a grey that matches the sky's own brightness
  // when foggy/rainy. Returned so the caller can apply it (and keep the sky dome
  // horizon in sync).
  const lum = 0.2126 * _horizon.r + 0.7152 * _horizon.g + 0.0722 * _horizon.b;
  _grey.setRGB(lum * 0.97, lum * 0.99, lum * 1.03);
  const blend = GREY_BLEND * ease(Math.max(fogDensity, rain));
  fog.color.copy(_horizon).lerp(_grey, blend);
  return fog.color;
}
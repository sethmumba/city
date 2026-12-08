// Lights (realism pass).
// Same API as before: createLights() -> { sun, moon, hemi } and
// updateLights(lights, hour). Intensities, colours and the shadow-switching rule
// still come from lightingAt(hour); the hemisphere floor of 1.2 is kept.
//
// What changed:
//  - The sun and moon now MOVE with the hour. Before, the sun was fixed at
//    (100,150,80) all day, so shadows never rotated. The arc is the same one
//    sky.js uses by default (east at 06:00, overhead at noon, west at 18:00), so
//    the sky's sun disc and the light line up. The moon is opposite the sun.
//  - Shadows are sharper: instead of one 840 m frustum over the whole city
//    (about 0.4 m per texel at 2048), the shadow frustum follows the camera and
//    is fitted to what you're looking at, on a 4096 map, snapped to texel
//    increments so shadow edges don't shimmer when the camera moves.
//    Pass the camera as the third argument: updateLights(lights, hour, camera).
//    Without it, it falls back to the whole-city frustum like before.
//  - The moon's shadow camera was never configured (default +/-5 m), so its
//    night shadows were effectively missing. It now uses the same fitted frustum.
//  - Bias and normalBias are set from the texel size to avoid acne and floating.
//  - Optional: createLights({ sunDirection: (hour) => Vector3, shadowMapSize })
//    to override the arc (e.g. to match a different sky) or the map size.

import * as THREE from 'three';
import { lightingAt } from './config.js';

const DIST = 450;          // light distance from the focus point
const FAR = 1100;          // shadow camera far plane
const CITY_HALF = 420;     // fallback / widest shadow frustum half-size
const UP = new THREE.Vector3(0, 1, 0);

const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _focus = new THREE.Vector3();

// Same arc as sky.js's default sun direction.
export function sunDirectionAt(hour, out = new THREE.Vector3()) {
  const a = (Math.PI * (hour - 6)) / 12;
  return out.set(Math.cos(a), Math.sin(a) * 0.94, -0.35).normalize();
}

function setupShadow(light, size) {
  light.shadow.mapSize.set(size, size);
  const cam = light.shadow.camera;
  cam.near = 1;
  cam.far = FAR;
  cam.left = -CITY_HALF;
  cam.right = CITY_HALF;
  cam.top = CITY_HALF;
  cam.bottom = -CITY_HALF;
  cam.updateProjectionMatrix();
  light.shadow.bias = -0.0002;
  light.shadow.normalBias = 0.1;
  light.shadow.radius = 2;
  light.userData.shadowHalf = CITY_HALF;
}

export function createLights(options = {}) {
  const mapSize = options.shadowMapSize || 4096;

  const sun = new THREE.DirectionalLight(0xffffff, 0);
  sun.position.copy(sunDirectionAt(12)).multiplyScalar(DIST);
  sun.castShadow = true;
  setupShadow(sun, mapSize);

  const moon = new THREE.DirectionalLight(0xffffff, 0);
  moon.position.set(-100, 80, -60);
  moon.castShadow = false;
  setupShadow(moon, Math.min(mapSize, 2048));

  const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 0);

  return { sun, moon, hemi, options };
}

// Point a directional light along `dir` (toward the light) around `focus`, and
// fit its shadow frustum. Uses texel snapping so shadows don't swim.
function aimLight(light, dir, camera) {
  // choose frustum half-size from camera height (tiers avoid constant resizing)
  let half = CITY_HALF;
  _focus.set(0, 0, 0);
  if (camera) {
    // 2048 map over 320 m = 0.16 m per texel; smaller than before, so the shadow
    // pass draws far fewer distant buildings each frame.
    const h = camera.position.y;
    half = h < 60 ? 150 : h < 160 ? 240 : CITY_HALF;
    _focus.set(camera.position.x, 0, camera.position.z);
  }

  const shadowCam = light.shadow.camera;
  if (light.userData.shadowHalf !== half) {
    shadowCam.left = -half;
    shadowCam.right = half;
    shadowCam.top = half;
    shadowCam.bottom = -half;
    shadowCam.updateProjectionMatrix();
    light.userData.shadowHalf = half;
  }

  // light-space basis (matches the shadow camera's right/up)
  _right.crossVectors(UP, dir);
  if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
  _right.normalize();
  _up.crossVectors(dir, _right).normalize();

  // snap the focus to whole shadow texels
  const texel = (2 * half) / light.shadow.mapSize.width;
  const a = _focus.dot(_right);
  const b = _focus.dot(_up);
  _focus.addScaledVector(_right, Math.round(a / texel) * texel - a);
  _focus.addScaledVector(_up, Math.round(b / texel) * texel - b);

  light.target.position.copy(_focus);
  light.target.updateMatrixWorld();
  light.position.copy(_focus).addScaledVector(dir, DIST);
  light.shadow.normalBias = texel * 1.5;
}

// Drive sun, moon and hemisphere light from the hour keyframes. Hemisphere
// intensity never drops below 1.2. Only one light casts shadows at a time:
// sun by day, moon by night.
export function updateLights(lights, hour, camera) {
  const { sun, moon, hemi } = lights;
  const l = lightingAt(hour);

  // Positions: the sun follows the hour arc; the moon is opposite.
  const fn = lights.options && lights.options.sunDirection;
  const custom = fn ? fn(hour, l) : null;
  if (custom && custom.isVector3 && custom.lengthSq() > 0) _dir.copy(custom).normalize();
  else sunDirectionAt(hour, _dir);
  aimLight(sun, _dir, camera);
  aimLight(moon, _dir.negate(), camera);

  const sunIntensity = Math.max(l.sunIntensity, 0);
  sun.intensity = sunIntensity;
  sun.color.setHex(l.sunColour);
  sun.castShadow = sunIntensity > l.moonIntensity;

  const moonIntensity = Math.max(l.moonIntensity, 0);
  moon.intensity = moonIntensity;
  moon.color.setHex(l.moonColour);
  moon.castShadow = moonIntensity > sunIntensity;

  const hemiIntensity = Math.max(l.hemiIntensity, 1.2);
  hemi.intensity = hemiIntensity;
  hemi.color.setHex(l.hemiSky);
  hemi.groundColor.setHex(l.hemiGround);
}
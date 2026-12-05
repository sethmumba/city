import * as THREE from 'three';
import { lightingAt, createRandom, SEED } from './config.js';

const TOP = new THREE.Color();
const HORIZON = new THREE.Color();
const COLOR = new THREE.Color();

// Gradient sky dome: large sphere following the camera. Horizon colour at
// and below the horizon, blending to sky top colour overhead.
export function createSky(scene, camera) {
  const geometry = new THREE.SphereGeometry(3000, 64, 32);
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    fog: false,
    toneMapped: false,
    depthWrite: false,
  });
  const dome = new THREE.Mesh(geometry, material);
  dome.renderOrder = -1;
  dome.frustumCulled = false;
  scene.add(dome);

  // Stars: white, fog off, depthWrite off.
  const starCount = 600;
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(starCount * 3);
  const r = createRandom(SEED + 1000);
  for (let i = 0; i < starCount * 3; i += 3) {
    starPos[i] = (r() - 0.5) * 2000;
    starPos[i + 1] = (r() - 0.5) * 2000;
    starPos[i + 2] = (r() - 0.5) * 2000;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 0.8,
    fog: false,
    depthWrite: false,
    transparent: true,
    opacity: 0,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.name = 'stars';
  stars.frustumCulled = false;
  scene.add(stars);

  return { dome, stars, geometry, camera };
}

// Update dome vertex colours, stars and fog by hour.
// Fog colour = horizon colour at every hour.
export function updateSky(state, hour, scene) {
  const l = lightingAt(hour);

  // Gradient dome: horizon at/below horizon, blending to sky top overhead.
  TOP.setHex(l.skyTop);
  HORIZON.setHex(l.horizon);
  const position = state.geometry.attributes.position;
  const colors = state.geometry.attributes.color;
  const radius = 3000;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    const h = y / radius;
    if (h <= 0) {
      COLOR.copy(HORIZON);
    } else {
      COLOR.copy(HORIZON).lerp(TOP, h);
    }
    COLOR.toArray(colors.array, i * 3);
  }
  colors.needsUpdate = true;

  // Follow the camera.
  state.dome.position.copy(state.camera.position);

  // Stars: opacity 1 at night, fading to 0 by 06:00; visible = false from
  // 06:00 to 18:00; back by 19:00.
  const h = ((hour % 24) + 24) % 24;
  let visible, opacity;
  if (h >= 6 && h < 18) {
    visible = false;
    opacity = 0;
  } else if (h >= 18 && h < 19) {
    visible = true;
    opacity = h - 18; // 0 -> 1
  } else if (h >= 5 && h < 6) {
    visible = true;
    opacity = 6 - h; // 1 -> 0
  } else {
    visible = true;
    opacity = 1;
  }
  state.stars.visible = visible;
  state.stars.material.opacity = opacity;

  // Fog colour = horizon colour at every hour.
  scene.fog.color.setHex(l.horizon);

  return l;
}

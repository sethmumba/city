import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import {
  dayFactor,
  nightFactor,
  sunPhi,
  TIME,
  NIGHT,
  lerpColor,
  createRandom,
  SEED,
} from './config.js';

// Daytime sky using the Three.js Sky addon. The sun position is driven by
// the sim hour (step 1c). At hour 12 it matches the step 1b daytime sky
// (phi = 0.35, theta = 0), so noon looks exactly as before.
export function createSky(scene) {
  const sky = new Sky();
  sky.scale.setScalar(450000);
  scene.add(sky);

  const uniforms = sky.material.uniforms;
  uniforms['turbidity'].value = 2;
  uniforms['rayleigh'].value = 1;
  uniforms['mieCoefficient'].value = 0.005;
  uniforms['mieDirectionalG'].value = 0.8;

  const sunPosition = new THREE.Vector3();
  setSunPosition(sunPosition, TIME.hour, uniforms);

  // Starfield: fixed, seeded so it is identical after every reload.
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
  const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.8, transparent: true, opacity: 0 });
  const stars = new THREE.Points(starGeo, starMat);
  stars.name = 'stars';
  scene.add(stars);

  return { sky, uniforms, sunPosition, stars };
}

// Update sky sun position, star brightness and fog colour by hour.
// Returns the fog colour hex to apply (hour factor 0 = night, 1 = noon).
export function updateSky(state, hour, scene) {
  setSunPosition(state.sunPosition, hour, state.uniforms);

  const nf = nightFactor(hour);
  state.stars.material.opacity = nf;

  const dayFog = 0xe5e8ea;   // COLOUR.fog
  const fogHex = lerpColor(dayFog, NIGHT.fog, nf);
  scene.fog.color.setHex(fogHex);

  return fogHex;
}

function setSunPosition(vec, hour, uniforms) {
  const phi = sunPhi(hour);
  const theta = 0;
  vec.setFromSphericalCoords(450000, phi, theta);
  uniforms['sunPosition'].value.copy(vec);
}

export { dayFactor, nightFactor };

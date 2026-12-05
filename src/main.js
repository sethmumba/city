import * as THREE from 'three';

import { createScene, createCamera, createRenderer, createControls } from './scene.js';
import { createLights, updateLights } from './lights.js';
import { createSky, updateSky } from './sky.js';
import { createGround } from './city/ground.js';
import { createRoads } from './city/roads.js';
import { COLOUR, TIME } from './config.js';
import { createTimePanel } from './ui/time.js';

const scene = createScene();
const camera = createCamera();
const renderer = createRenderer();

// Step 1b: ACES tone mapping, correct colour space, exposure 0.5.
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5;

// Sky (sun position driven by the sim hour, step 1c).
const skyState = createSky(scene);

const controls = createControls(camera, renderer.domElement);

const lights = createLights();
scene.add(lights.sun, lights.moon, lights.hemi);

const ground = createGround();
scene.add(ground);

const roads = createRoads();
scene.add(roads);

// Fog colour matches the horizon colour at every hour; set initially for noon.
scene.fog = new THREE.Fog(COLOUR.fog, 900, 1800);

// ---- Time-of-day UI (step 1c) ----
const { panel, hourInput, update: updateTimeUI } = createTimePanel({
  onChange: (hour) => {
    console.log('time slider -> hour', hour);
    TIME.hour = hour;
    applyHour(hour);
  },
});
document.body.appendChild(panel);

// Apply lighting for the current hour immediately (hour 12 = step 1b look).
function applyHour(hour) {
  updateLights(lights, hour);
  updateSky(skyState, hour, scene);
}

applyHour(TIME.hour);

document.body.appendChild(renderer.domElement);

function resize() {
  const w = innerWidth;
  const h = innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}
window.addEventListener('resize', resize);

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}

animate();

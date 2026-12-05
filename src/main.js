import * as THREE from 'three';

import { createScene, createCamera, createRenderer, createControls } from './scene.js';
import { createLights, updateLights } from './lights.js';
import { createSky, updateSky } from './sky.js';
import { createGround } from './city/ground.js';
import { createRoads } from './city/roads.js';
import { COLOUR, TIME, dayFactor, NIGHT } from './config.js';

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
const panel = document.createElement('div');
panel.style.cssText =
  'position:absolute; top:10px; left:10px; font-family:sans-serif; ' +
  'font-size:12px; color:#111; background:rgba(255,255,255,0.85); ' +
  'padding:8px 10px; border-radius:6px; pointer-events:none;';
panel.innerHTML = `
  <div style="font-weight:bold; margin-bottom:6px; pointer-events:auto;">Time of day</div>
  <label style="display:block; margin:4px 0;">
    <input type="range" id="time-hour" min="0" max="24" step="1" value="${TIME.hour}"
      style="width:160px; vertical-align:middle;">
    <span id="time-value" style="margin-left:8px;">${TIME.hour}:00</span>
  </label>
`;
document.body.insertBefore(panel, renderer.domElement);

const hourInput = panel.querySelector('#time-hour');
const hourValue = panel.querySelector('#time-value');

function updateTimeUI(hour) {
  hourInput.value = hour;
  hourValue.textContent = `${Math.round(hour)}:00`;
}

hourInput.addEventListener('input', (e) => {
  TIME.hour = Number(e.target.value);
  updateTimeUI(TIME.hour);
});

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

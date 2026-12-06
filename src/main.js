import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import { createScene, createCamera, createRenderer, createControls } from './scene.js';
import { createLights, updateLights } from './lights.js';
import { createSky, updateSky } from './sky.js';
import { createGround } from './city/ground.js';
import { createRoads } from './city/roads.js';
import { createBuildings } from './city/buildings.js';
import { createStreetlights } from './city/streetlights.js';
import { COLOUR } from './config.js';
import { STATE, SIM, advance, setSpeed } from './state/index.js';
import { createPanel } from './ui/panel.js';
import { createDebug } from './ui/debug.js';

const scene = createScene();
const camera = createCamera();
const renderer = createRenderer();

// Step 1b: ACES tone mapping, correct colour space, exposure 0.5.
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5;

// Sky (gradient dome driven by the sim hour, step 1c).
const skyState = createSky(scene, camera);

const controls = createControls(camera, renderer.domElement);

const lights = createLights();
scene.add(lights.sun, lights.moon, lights.hemi);

const ground = createGround();
scene.add(ground);

const roads = createRoads();
scene.add(roads);

const buildings = createBuildings();
scene.add(buildings);

const streetlights = createStreetlights();
scene.add(streetlights);

// Fog colour matches the horizon colour at every hour; set initially for noon.
scene.fog = new THREE.Fog(COLOUR.fog, 1200, 2400);

// ---- UI panel (step 2) ----
const { panel, update: updatePanel } = createPanel({
  state: STATE,
  setSpeed,
});
document.body.appendChild(panel);

// ---- Debug panel (?debug in URL, step 2) ----
const debug = createDebug({ state: STATE, renderer });
if (debug) {
  document.body.appendChild(debug.panel);
}

document.body.appendChild(renderer.domElement);

// Apply lighting for the current hour. Sky and lighting read STATE only.
function applyHour() {
  updateLights(lights, STATE.hour);
  updateSky(skyState, STATE.hour, scene);
}

applyHour();

function resize() {
  const w = innerWidth;
  const h = innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}
window.addEventListener('resize', resize);

// Two clocks: sim clock (1 day = 6 real min at 1x) drives time/weather;
// motion clock (real seconds) drives animation. 0x pauses both.
// Clamp delta time to 0.1 s.
let last = performance.now();
function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  const dt = (now - last) / 1000;
  last = now;

  advance(dt);
  applyHour();
  updatePanel();
  if (debug) debug.tick();

  controls.update();
  renderer.render(scene, camera);
}

animate();

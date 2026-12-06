import * as THREE from 'three';

import {
  createScene,
  createCamera,
  createRenderer,
  createControls,
  setupEnvironment,
  handleResize,
} from './scene.js';
import { createLights, updateLights } from './lights.js';
import { createSky, updateSky } from './sky.js';
import { createGround } from './city/ground.js';
import { createRoads } from './city/roads.js';
import { createBuildings } from './city/buildings.js';
import { createStreetlights } from './city/streetlights.js';
import { createTrees } from './city/trees.js';
import { createParks } from './city/parks.js';
import { createShops } from './city/shops.js';
import { createMarketStalls } from './city/marketStalls.js';
import { createPeople } from './agents/people.js';
import { updateWeather } from './weather/weather.js';
import { nightFactors } from './lighting/night.js';
import { buildGraph } from './traffic/graph.js';
import { buildSignals } from './traffic/signals.js';
import { createTrafficDebug } from './traffic/debug.js';
import { createCars } from './traffic/cars.js';
import { CITY, COLOUR, lightingAt } from './config.js';
import { STATE, SIM, MOTION, DELTA, advance, setSpeed } from './state/index.js';
import { createPanel } from './ui/panel.js';
import { setupBackground } from './sim/background.js';
import { createDebug } from './ui/debug.js';
import { createClouds, updateClouds, applyCloudCover } from './weather/clouds.js';
import { updateFog } from './weather/fog.js';

const scene = createScene();
const camera = createCamera();
const renderer = createRenderer();

// scene.js already sets sRGB output, ACES tone mapping and soft shadow maps.
// Exposure is tuned here to match the light intensities in config.js.
renderer.toneMappingExposure = 0.5;

// Image-based lighting: realistic ambient light and reflections on PBR materials.
// Its strength follows the time of day (see applyHour).
setupEnvironment(scene, renderer, 0.6);

// Sky (gradient dome driven by the sim hour).
const skyState = createSky(scene, camera);

// Clouds (step 5a part 2): drifting layer driven by STATE.cloudCover / wind.
const clouds = createClouds(scene);

const controls = createControls(camera, renderer.domElement);

const lights = createLights();
scene.add(lights.sun, lights.moon, lights.hemi);

// Make sure the main lights cast real shadows (lights.js can also set this).
lights.sun.castShadow = true;
lights.sun.shadow.mapSize.set(2048, 2048);
lights.sun.shadow.bias = -0.0002;
lights.sun.shadow.normalBias = 0.5;
lights.sun.shadow.radius = 3;

// Helper: flag every mesh in a group for shadows.
function enableShadows(group, { cast, receive }) {
  group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = cast;
      o.receiveShadow = receive;
    }
  });
}

const ground = createGround();
enableShadows(ground, { cast: false, receive: true });
scene.add(ground);

const roads = createRoads();
enableShadows(roads, { cast: false, receive: true });
scene.add(roads);

const buildings = createBuildings();
enableShadows(buildings, { cast: true, receive: true });
scene.add(buildings);

const streetlights = createStreetlights();
enableShadows(streetlights, { cast: false, receive: true });
scene.add(streetlights);

// ---- Cars (step 4b part 1) ----
const cars = createCars();
scene.add(cars);

// ---- Lane graph + traffic signals (step 4a) ----
const centres = [];
for (let i = 0; i <= CITY.blocks; i++) centres.push(CITY.roadCentre(i));
const graph = buildGraph();
const intersections = graph.edges
  .filter((e) => e.type === 'turn')
  .map((e) => ({ cx: e.cx, cz: e.cz, i: centres.indexOf(e.cx), j: centres.indexOf(e.cz) }));
// unique intersections
const seen = new Set();
const uniq = intersections.filter((x) => {
  const k = `${x.cx},${x.cz}`;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
});
const signals = buildSignals(uniq);

// Give cars the signal controller so they obey lights at stop lines.
cars.userData.setSignals(signals);

// Debug view of the lane graph (?debug in URL).
let trafficDebug;
if (location.search.includes('debug')) {
  trafficDebug = createTrafficDebug(graph, signals, streetlights, scene);
}

const trees = createTrees();
scene.add(trees);

const parks = createParks();
scene.add(parks);

const shops = createShops();
scene.add(shops);

const stalls = createMarketStalls();
scene.add(stalls);

// ---- People (step 4c) ----
const people = createPeople();
scene.add(people);

// Fog colour matches the horizon colour at every hour; set initially for noon.
scene.fog = new THREE.Fog(COLOUR.fog, 1200, 2400);

// ---- UI panel ----
const { panel, update: updatePanel } = createPanel({
  state: STATE,
  setSpeed,
});
document.body.appendChild(panel);

// ---- Debug panel (?debug in URL) ----
const debug = createDebug({ state: STATE, renderer });
if (debug) {
  document.body.appendChild(debug.panel);
}

document.body.appendChild(renderer.domElement);

// Apply lighting for the current hour. Sky and lighting read STATE only.
const nightOut = { windowFactor: 0, lampFactor: 0 };
function applyHour() {
  updateLights(lights, STATE.hour);
  applyCloudCover(lights, STATE.hour, STATE.cloudCover);

  // Fog colour matches the horizon colour at every hour; set initially for noon.
  const horizonHex = lightingAt(STATE.hour).horizon;
  const fogHorizon = updateFog(scene, horizonHex);
  if (scene.fog) scene.fog.color.copy(fogHorizon);

  updateFog(scene, lightingAt(STATE.hour).horizon);
  updateSky(skyState, STATE.hour, scene, fogHorizon);
  scene.environmentIntensity = lightingAt(STATE.hour).envIntensity;
  nightFactors(STATE.hour, nightOut);
  buildings.userData.setNight(nightOut.windowFactor);
  streetlights.userData.setNight(nightOut.lampFactor);

   // Shops open 07:00-20:00. After dusk while open, the window glows warm.
  const h = STATE.hour;
  const open = (h >= 7 && h < 20) ? 1 : 0;
  shops.userData.setOpen(open, nightOut.windowFactor);
  people.userData.setDensity(STATE.peopleDensity);
}

applyHour();

// Keeps camera and renderer in sync with the window (also caps pixel ratio).
handleResize(camera, renderer);

// Two clocks: sim clock (1 day = 6 real min at 1x) drives time/weather;
// motion clock (real seconds) drives animation. 0x pauses both.
const signalGetter = (i, axis) => signals.getSignal(i, axis);
const MAX_DT = 0.1;
let last = performance.now();
setupBackground({
  step: (d) => {
    advance(d);
    applyHour();
    // If you add a weather update call in animate(), call it here too.
  },
  onVisible: () => { last = performance.now(); },
});
function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  // Clamp delta time so a background tab or a hitch doesn't make the sim jump.
  const dt = Math.min((now - last) / 1000, MAX_DT);
  last = now;

  advance(dt);
  updateWeather(DELTA.sim);
  applyHour();
  updatePanel();
  // Traffic light lenses follow the MOTION clock every frame (not just ?debug).
  streetlights.userData.setSignalStates(signalGetter);
  if (debug) debug.tick();
  if (trafficDebug) trafficDebug.update(signals);

  controls.update();
  if (ground.userData.update) ground.userData.update(MOTION.elapsed);
  if (ground.userData.setRiver) ground.userData.setRiver(STATE.riverLevel);
  updateClouds();
  if (cars.userData.update) cars.userData.update(DELTA.motion);
  if (people.userData.update) people.userData.update(DELTA.motion);
  renderer.render(scene, camera);
}

animate();

document.title = 'MAIN: loaded';

// TEMP measurement hook (remove before commit): measure per-group draw calls /
// triangles from renderer.info by hiding each group in turn, and inject the
// table into the DOM so headless CDP can read it back.
function measureGroups() {
  document.title = 'MEASURE: starting';
  let text = '';
  try {
    const groups = {
      ground, roads, buildings, streetlights, cars, trees, parks, shops, stalls, people, clouds,
    };
    const read = () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles });
    renderer.info.reset();
    renderer.render(scene, camera);
    const base = read();
    const rows = [{ name: 'TOTAL (all visible)', calls: base.calls, triangles: base.triangles }];
    for (const [name, group] of Object.entries(groups)) {
      if (!group) continue;
      group.visible = false;
      renderer.info.reset();
      renderer.render(scene, camera);
      const without = read();
      group.visible = true;
      rows.push({ name, calls: base.calls - without.calls, triangles: base.triangles - without.triangles });
    }
    const el = document.createElement('pre');
    el.id = 'city-measure';
    el.style.cssText = 'position:fixed; top:10px; left:10px; z-index:9999; background:#000; color:#0f0; padding:8px; font-family:monospace; font-size:10px; max-width:90vw; max-height:90vh; overflow:auto;';
    text = '=== Per-group draw calls / triangles ===\n';
    text += ('Group'.padEnd(24) + 'calls'.padEnd(8) + 'triangles\n');
    for (const row of rows) {
      text += (row.name.padEnd(24) + String(row.calls).padEnd(8) + row.triangles + '\n');
    }
    text += '\nTOTAL calls=' + base.calls + ' tri=' + base.triangles;
    el.textContent = text;
    document.body.appendChild(el);
  } catch (e) {
    text = 'MEASURE ERROR: ' + String(e);
    const el = document.createElement('div');
    el.id = 'city-measure-error';
    el.textContent = text;
    document.body.appendChild(el);
  }
  try { localStorage.setItem('city-measure', text || ''); } catch (e2) {}
  try { window.__MEASURE_RESULT = text || ''; } catch (e3) {}
  try { document.title = 'MEASURE: ' + text.replace(/\n/g, ' | ').slice(0, 200); } catch (e4) {}
  console.log('[measure] ' + text.replace(/\n/g, ' | '));
}
let measured = false;
// Wait for the first frame so the scene is fully populated, then measure.
if (!measured) { setTimeout(measureGroups, 1500); measured = true; }

// Capture any uncaught errors so CDP can surface them.
window.addEventListener('error', (ev) => {
  try { localStorage.setItem('city-js-error', String(ev.message)); } catch {}
});
window.addEventListener('unhandledrejection', (ev) => {
  try { localStorage.setItem('city-js-error', String(ev.reason)); } catch {}
});
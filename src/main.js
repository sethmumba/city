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
import { createCustomers } from './agents/customers.js';
import { updateWeather } from './weather/weather.js';
import { nightFactors } from './lighting/night.js';
import { createNightGlow } from './lighting/nightGlow.js';
import { buildGraph } from './traffic/graph.js';
import { buildSignals } from './traffic/signals.js';
import { createTrafficDebug } from './traffic/debug.js';
import { createCars } from './traffic/cars.js';
import { createParkedCars } from './traffic/parkedCars.js';
import { CITY, COLOUR, lightingAt, smoothstep } from './config.js';
import { STATE, SIM, MOTION, DELTA, advance, setSpeed } from './state/index.js';
import { createPanel } from './ui/panel.js';
import { setupBackground } from './sim/background.js';
import { createDebug } from './ui/debug.js';
import { createClouds, updateClouds, applyCloudCover } from './weather/clouds.js';
import { updateFog } from './weather/fog.js';
import { createRain, updateRain } from './weather/rain.js';
import { initWetness, setWetness } from './weather/wet.js';
import { createLightning } from './weather/lightning.js';
import { applySeasonToTrees, cacheParkGrass, applySeasonToGrass, getSeasonSunMultiplier, applySeasonToParkTrees } from './weather/seasons.js';
import { createSnow, updateSnow } from './weather/snow.js';
import { initSnowCover, setSnowCover } from './weather/snow-cover.js';
import { createCameraGuard } from './scene/cameraGuard.js';
import { createIdleCamera } from './scene/idleCamera.js';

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

// Rain (step 5b part 1): streaks in a box around the camera target.
const rain = createRain(scene);

const controls = createControls(camera, renderer.domElement);

const lights = createLights();
scene.add(lights.sun, lights.moon, lights.hemi);

// Lightning (step 5b part 2): flashes, a visible bolt and thunder timing.
const lightning = createLightning(scene, camera, { lights, skyState, clouds });
lightning.onThunder(({ distance, intensity }) => {
  console.log('[thunder]', 'distance', distance.toFixed(1), 'km', 'intensity', intensity.toFixed(2));
});

// Make sure the main lights cast real shadows (lights.js can also set this).
lights.sun.castShadow = true;
lights.sun.shadow.mapSize.set(2048, 2048);
lights.sun.shadow.bias = -0.0002;
lights.sun.shadow.normalBias = 0.5;
lights.sun.shadow.radius = 3;

// Shadow map refresh control: the map is re-rendered only when the sun/moon moved
// or the camera focus moved past half a texel. Static buildings reuse last frame.
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;   // draw the shadow map once at start
const shadowKey = { dir: new THREE.Vector3(1, 0, 0), fx: 0, fz: 0 };
function refreshShadows() {
  const sun = lights.sun;
  const dirMoved = shadowKey.dir.distanceToSquared(sun.position) > 4;
  const focusMoved = Math.abs(shadowKey.fx - sun.target.position.x) > 2 ||
    Math.abs(shadowKey.fz - sun.target.position.z) > 2;
  if (!dirMoved && !focusMoved) return;
  shadowKey.dir.copy(sun.position);
  shadowKey.fx = sun.target.position.x;
  shadowKey.fz = sun.target.position.z;
  renderer.shadowMap.needsUpdate = true;
}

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
ground.traverse((o) => { if (o.userData.noShadow) o.receiveShadow = false; });scene.add(ground);

const roads = createRoads();
enableShadows(roads, { cast: false, receive: true });
scene.add(roads);

const buildings = createBuildings();
enableShadows(buildings, { cast: true, receive: true });
scene.add(buildings);

// Wet surfaces: cache the shared road/sidewalk/facade materials once.
initWetness(roads, buildings);

const streetlights = createStreetlights();
enableShadows(streetlights, { cast: false, receive: true });
scene.add(streetlights);

// ---- Cars (step 4b part 1) ----
// Camera target drives the "pop out of sight" respawn distance.
const cars = createCars({ cameraTarget: controls.target });
scene.add(cars);

// Static parked cars along the kerb (2026 pass). Independent of the moving pool.
const parkedCars = createParkedCars();
scene.add(parkedCars);
// Let the moving fleet verify in its own stats loop that it never touches a parked car.
cars.userData.setParkedQuery(parkedCars.userData.nearestDistance);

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

// Cache park grass for seasonal colour
cacheParkGrass(parks);

// Falling snow
const snow = createSnow(scene);


const shops = createShops();
scene.add(shops);

const stalls = createMarketStalls();
scene.add(stalls);

// Fake night light (step 4): headlight wedges, streetlight pools, shop glow.
const nightGlow = createNightGlow({ cars, streetlights, shops });
scene.add(nightGlow);

// Camera collision guard (step 1): buildings + stalls block zooming into walls.
const cameraGuard = createCameraGuard([
  ...(buildings.userData.footprints || []),
  ...(stalls.userData.footprints || []),
]);

// Snow cover: ONE shared shader patch over every surface material.
initSnowCover({ ground, roads, buildings, trees, parks, streetlights, cars, parkedCars, shops, stalls });

// ---- People (step 4c) ----
const people = createPeople({ signals });
scene.add(people);

// ---- Customers and vendors (step 3): shop doors and market stalls ----
const customers = createCustomers({ shops, stalls });
scene.add(customers);

// Fog colour matches the horizon colour at every hour; set initially for noon.
scene.fog = new THREE.Fog(COLOUR.fog, 1200, 2400);

// ---- UI panel ----
const autoCamera = { enabled: true };
const { panel, update: updatePanel } = createPanel({
  state: STATE,
  setSpeed,
  autoCamera,
});
document.body.appendChild(panel);

// Idle camera (step 2): gated by the "Auto camera" checkbox.
const idleCamera = createIdleCamera(camera, controls, renderer.domElement, {
  enabled: () => autoCamera.enabled,
});

// ---- Debug panel (?debug in URL) ----
const debug = createDebug({ state: STATE, renderer });
if (debug) {
  document.body.appendChild(debug.panel);
  // ?debug also exposes the world handles for automated checks (tools/check.cjs).
  window.__city = { STATE, SIM, MOTION, DELTA, cars, parkedCars, people, customers, stalls, shops, signals, renderer, graph, scene, camera, controls, cameraGuard, idleCamera, autoCamera, buildings, updatePanel };
}

document.body.appendChild(renderer.domElement);

// Apply lighting for the current hour. Sky and lighting read STATE only.
const nightOut = { windowFactor: 0, lampFactor: 0 };
// The tree/grass seasonal calls walk every instance, so run them only when the
// season look actually changes (season or its progress, coarse enough to stay smooth).
let lastSeasonKey = '';
function applyHour() {
  // Seasonal sun multiplier (winter 0.85, summer 1.0)
  const seasonMult = getSeasonSunMultiplier();

  updateLights(lights, STATE.hour, camera);
  applyCloudCover(lights, STATE.hour, STATE.cloudCover, STATE.rain);
  // applyCloudCover assigns sun.intensity, so fold the seasonal multiplier in after it.
  lights.sun.intensity *= seasonMult;

  // Fog colour matches the horizon colour at every hour; set initially for noon.
  const look = lightingAt(STATE.hour); // one interpolated keyframe per frame
  const fogHorizon = updateFog(scene, look.horizon);
  if (scene.fog) scene.fog.color.copy(fogHorizon);

  updateSky(skyState, STATE.hour, scene, fogHorizon);
  scene.environmentIntensity = look.envIntensity;
  nightFactors(STATE.hour, nightOut);
  buildings.userData.setNight(nightOut.windowFactor);
  streetlights.userData.setNight(nightOut.lampFactor);

   // Shops open 07:00-20:00. After dusk while open, the window glows warm.
  const h = STATE.hour;
  const open = (h >= 7 && h < 20) ? 1 : 0;
  shops.userData.setOpen(open, nightOut.windowFactor);
  people.userData.setDensity(STATE.peopleDensity);

  // Seasonal look: trees and grass. This walks every tree instance, so only run it
  // when the season or its progress actually changes (about every 0.5 sim hour).
  const seasonKey = `${STATE.season}|${((STATE.seasonProgress || 0) * 200) | 0}|${((STATE.snowDepth || 0) * 100) | 0}`;
  if (seasonKey !== lastSeasonKey) {
    lastSeasonKey = seasonKey;
    applySeasonToTrees(trees);
    applySeasonToGrass();
    applySeasonToParkTrees(parks);
  }
}

applyHour();

// Keeps camera and renderer in sync with the window (also caps pixel ratio).
handleResize(camera, renderer);

// Two clocks: sim clock (1 day = 6 real min at 1x) drives time/weather;
// motion clock (real seconds) drives animation. 0x pauses both.
const signalGetter = (i, axis) => signals.getSignal(i, axis);
const MAX_DT = 0.1;
let last = performance.now();
// Ice only changes slowly; skip the material updates below a 0.005 step.
let lastIce = -1;
const iceChanged = () => Math.abs(STATE.ice - lastIce) >= 0.005 || lastIce < 0;
setupBackground({
  step: (d) => {
    advance(d);
    // Weather runs on the sim clock, so it must keep advancing while hidden too.
    updateWeather(DELTA.sim);
    applyHour();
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
  idleCamera.update();          // after controls.update so user input wins
  cameraGuard.update(camera, controls);   // and the guard runs last of all
  refreshShadows();                        // re-render the shadow map only when it moved
  if (ground.userData.update) ground.userData.update(MOTION.elapsed);
  if (ground.userData.setRiver) ground.userData.setRiver(STATE.riverLevel);
  if (iceChanged()) {
    lastIce = STATE.ice;
    if (ground.userData.setIce) ground.userData.setIce(STATE.ice);
    if (parks.userData.setIce) parks.userData.setIce(STATE.ice);
  }
  if (trees.userData.update) trees.userData.update(MOTION.elapsed);
  if (parks.userData.update) parks.userData.update(MOTION.elapsed);
  updateClouds();
  updateRain(controls.target, MOTION.elapsed);
  updateSnow(camera.position, MOTION.elapsed);
  setWetness(STATE.wetness, STATE.snowDepth, STATE.ice);
  setSnowCover(STATE.snowDepth);

  // Storm: pack up market stalls and raise umbrellas.
  const stormAmt = Math.max(STATE.rain, STATE.weather === 'storm' ? 1 : 0);
  const packed = smoothstep(stormAmt);
  if (stalls.userData.setPackedUp) stalls.userData.setPackedUp(packed);
  if (people.userData.setUmbrellas) people.userData.setUmbrellas(packed);

  lightning.update();
  if (cars.userData.update) cars.userData.update(DELTA.motion);
  if (parkedCars.userData.update) parkedCars.userData.update();
  if (people.userData.update) people.userData.update(DELTA.motion);
  if (customers.userData.update) customers.userData.update(DELTA.motion);
  // Fake night light follows the lamp factor and the cars' fresh headings.
  nightGlow.userData.update(nightOut.lampFactor, camera);
  renderer.render(scene, camera);
}

animate();

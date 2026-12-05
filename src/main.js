import * as THREE from 'three';
import { createScene, createCamera, createRenderer, createControls } from './scene.js';
import { createLights } from './lights.js';
import { createSky } from './sky.js';
import { createGround } from './city/ground.js';
import { createRoads } from './city/roads.js';
import { COLOUR } from './config.js';

const scene = createScene();
const camera = createCamera();
const renderer = createRenderer();

// Step 1b: ACES tone mapping, correct colour space, exposure 0.5.
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5;

// Sky (no temporary blue background).
const { sky, uniforms, sunPosition } = createSky(scene);

const controls = createControls(camera, renderer.domElement);

const { sun, hemi } = createLights();
scene.add(sun, hemi);

const ground = createGround();
scene.add(ground);

const roads = createRoads();
scene.add(roads);

// Fog colour matches the sky at the horizon (pale blue-grey), start 900 end 1800.
scene.fog = new THREE.Fog(COLOUR.fog, 900, 1800);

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

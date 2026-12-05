import * as THREE from 'three';
import { createScene, createCamera, createRenderer, createControls } from './scene.js';
import { createLights } from './lights.js';
import { createGround } from './city/ground.js';
import { createRoads } from './city/roads.js';

const scene = createScene();
// Temporary light blue background until sky is added in step 1b.
scene.background = new THREE.Color(0x87cceb);
const camera = createCamera();
const renderer = createRenderer();
const controls = createControls(camera, renderer.domElement);

const { ambient, sun } = createLights();
scene.add(ambient, sun);

const ground = createGround();
scene.add(ground);

const roads = createRoads();
scene.add(roads);

// Fog matching ground colour, far enough to hide the plain edge.
scene.fog = new THREE.Fog(0x8aa878, 900, 1800);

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

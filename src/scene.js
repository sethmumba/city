import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CITY } from './config.js';

const SKY_COLOR = 0xa9c4e0;

export function createScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY_COLOR);
  // Exponential fog adds depth and hides the far clipping edge
  scene.fog = new THREE.FogExp2(SKY_COLOR, 0.00035);
  return scene;
}

export function createCamera() {
  // near starts small and is adjusted automatically with zoom (see createControls),
  // so close-up geometry is never clipped and far depth precision stays good.
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.5, 6000);
  camera.position.set(0, 520, 380);
  return camera;
}

export function createRenderer() {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));

  // Correct color pipeline + filmic tone mapping (biggest single realism win)
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  // Soft shadows
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  return renderer;
}

/**
 * Camera controls.
 * Fixes for "blind spots I can't reach":
 *  - zoomToCursor: the wheel now zooms toward the point under the mouse, so you can
 *    dive straight into any street instead of panning the target there first.
 *  - minDistance 20 -> 6 and maxPolarAngle 1.45 -> just under 90 degrees, so you can
 *    get down to street level and look along the streets.
 *  - Pan target is clamped to the city (plus a margin), so you can't lose the city,
 *    and the target can't sink below the ground.
 *  - Arrow keys pan (hold Shift is not needed), for fine positioning.
 *  - Camera near plane follows the zoom distance so nothing is clipped up close.
 * NOTE: main.js must call controls.update() every frame (needed for damping and keys).
 */
export function createControls(camera, dom) {
  const controls = new OrbitControls(camera, dom);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;

  controls.minDistance = 6;
  controls.maxDistance = 1500;
  controls.minPolarAngle = 0;
  controls.maxPolarAngle = Math.PI / 2 - 0.02;   // never below the ground plane

  controls.screenSpacePanning = false;           // pan along the ground, not the screen
  controls.zoomToCursor = true;
  controls.zoomSpeed = 1.2;
  controls.panSpeed = 1.2;
  controls.rotateSpeed = 0.8;

  controls.keyPanSpeed = 30;
  controls.listenToKeyEvents(window);            // arrow keys pan

  controls.target.set(0, 0, 0);

  const bound = (CITY && CITY.halfCity ? CITY.halfCity : 450) + 60;
  const shift = new THREE.Vector3();
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  const applyLimits = () => {
    const t = controls.target;
    shift.set(clamp(t.x, -bound, bound) - t.x, clamp(t.y, 0, 120) - t.y, clamp(t.z, -bound, bound) - t.z);
    if (shift.lengthSq() > 0) {
      t.add(shift);
      camera.position.add(shift);                // keep the same view, just stop at the edge
    }
    // near plane follows distance: 0.3 close to the ground, up to 4 when far away
    const dist = camera.position.distanceTo(t);
    const near = clamp(dist * 0.02, 0.3, 4);
    if (Math.abs(near - camera.near) / camera.near > 0.05) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  };
  controls.addEventListener('change', applyLimits);

  controls.update();
  applyLimits();
  return controls;
}

/**
 * Image-based lighting: gives PBR materials realistic reflections and ambient light.
 * Call once after creating the renderer and scene:
 *   setupEnvironment(scene, renderer);
 */
export function setupEnvironment(scene, renderer, intensity = 0.6) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTexture;
  scene.environmentIntensity = intensity;
  pmrem.dispose();
  return envTexture;
}

/**
 * Sun + sky fill light with soft, high-resolution shadows.
 * `size` is half the width of the area that should receive shadows
 * (increase it if shadows get cut off at the edges of your scene).
 */
export function addSunlight(scene, { size = 800, mapSize = 4096 } = {}) {
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.0);
  sun.position.set(400, 700, 300);
  sun.castShadow = true;

  sun.shadow.mapSize.set(mapSize, mapSize);
  sun.shadow.camera.left = -size;
  sun.shadow.camera.right = size;
  sun.shadow.camera.top = size;
  sun.shadow.camera.bottom = -size;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 2500;
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.5; // removes shadow acne on curved surfaces
  sun.shadow.radius = 3;

  const sky = new THREE.HemisphereLight(0xbcd7ff, 0x4a4036, 0.6);

  scene.add(sun, sky);
  return { sun, sky };
}

/** Keeps camera and renderer in sync with the window. */
export function handleResize(camera, renderer) {
  const onResize = () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  };
  window.addEventListener('resize', onResize);
  return () => window.removeEventListener('resize', onResize);
}
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const SKY_COLOR = 0xa9c4e0;

export function createScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY_COLOR);
  // Exponential fog adds depth and hides the far clipping edge
  scene.fog = new THREE.FogExp2(SKY_COLOR, 0.00035);
  return scene;
}

export function createCamera() {
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 1, 6000);
  camera.position.set(0, 520, 380);
  return camera;
}

export function createRenderer() {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  // Correct color pipeline + filmic tone mapping (biggest single realism win)
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  // Soft shadows
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  return renderer;
}

export function createControls(camera, dom) {
  const controls = new OrbitControls(camera, dom);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 20;
  controls.maxDistance = 1500;
  controls.maxPolarAngle = 1.45;
  controls.screenSpacePanning = false;
  controls.target.set(0, 0, 0);
  controls.update();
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
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  };
  window.addEventListener('resize', onResize);
  return () => window.removeEventListener('resize', onResize);
}
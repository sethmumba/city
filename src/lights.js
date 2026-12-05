import * as THREE from 'three';
import { LIGHTS } from './config.js';

export function createLights() {
  const sun = new THREE.DirectionalLight(0xffffff, LIGHTS.sunIntensity); // 5
  sun.position.set(100, 150, 80);
  sun.castShadow = true;
  sun.shadow.mapSize.width = 2048;
  sun.shadow.mapSize.height = 2048;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 500;
  sun.shadow.camera.left = -250;
  sun.shadow.camera.right = 250;
  sun.shadow.camera.top = 250;
  sun.shadow.camera.bottom = -250;

  const hemi = new THREE.HemisphereLight(
    LIGHTS.skyColour,   // 0xcfe3f5 sky
    LIGHTS.groundColour, // 0x8a8170 ground
    LIGHTS.hemisphereIntensity // 2.5
  );

  return { sun, hemi };
}

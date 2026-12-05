import * as THREE from 'three';
import { lightingAt } from './config.js';

export function createLights() {
  const sun = new THREE.DirectionalLight(0xffffff, 0);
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

  const moon = new THREE.DirectionalLight(0xffffff, 0);
  moon.position.set(-100, 80, -60);
  moon.castShadow = false;
  moon.shadow.mapSize.width = 2048;
  moon.shadow.mapSize.height = 2048;

  const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 0);

  return { sun, moon, hemi };
}

// Drive sun, moon and hemisphere light from the hour keyframes. Hemisphere
// intensity never drops below 1.2. Only one light casts shadows at a time:
// sun by day, moon by night.
export function updateLights({ sun, moon, hemi }, hour) {
  const l = lightingAt(hour);

  const sunIntensity = Math.max(l.sunIntensity, 0);
  sun.intensity = sunIntensity;
  sun.color.setHex(l.sunColour);
  sun.castShadow = sunIntensity > l.moonIntensity;

  const moonIntensity = Math.max(l.moonIntensity, 0);
  moon.intensity = moonIntensity;
  moon.color.setHex(l.moonColour);
  moon.castShadow = moonIntensity > sunIntensity;

  const hemiIntensity = Math.max(l.hemiIntensity, 1.2);
  hemi.intensity = hemiIntensity;
  hemi.color.setHex(l.hemiSky);
  hemi.groundColor.setHex(l.hemiGround);
}

import * as THREE from 'three';
import { LIGHTS, dayFactor, nightFactor, NIGHT, lerpColor } from './config.js';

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

  const hemi = new THREE.HemisphereLight(
    LIGHTS.skyColour,
    LIGHTS.groundColour,
    0
  );

  return { sun, moon, hemi };
}

// Update light intensities/colours by hour. Only one light casts shadows at a
// time: the sun by day, the moon by night. At hour 12 the sun keeps its exact
// step-1b intensity (LIGHTS.sunIntensity) so noon is unchanged.
export function updateLights({ sun, moon, hemi }, hour) {
  const df = dayFactor(hour);
  const nf = nightFactor(hour);

  // Sun: bright at noon, off at night.
  const sunIntensity = LIGHTS.sunIntensity * df;
  sun.intensity = sunIntensity;
  sun.castShadow = df > nf;

  // Moon: brightest at midnight, off at noon.
  const moonIntensity = NIGHT.moonIntensity * nf;
  moon.intensity = moonIntensity;
  moon.castShadow = nf > df;

  // Hemisphere light blends sky/ground colour by hour.
  const skyHex = lerpColor(LIGHTS.skyColour, NIGHT.skyColour, nf);
  const groundHex = lerpColor(LIGHTS.groundColour, NIGHT.groundColour, nf);
  hemi.color.setHex(skyHex);
  hemi.groundColor.setHex(groundHex);
  hemi.intensity = LIGHTS.hemisphereIntensity * df + NIGHT.hemiIntensity * nf;
}

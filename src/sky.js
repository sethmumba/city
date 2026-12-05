import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';

// Daytime sky using the Three.js Sky addon. The sun position is driven by
// the sim hour in step 1c; here it is fixed high overhead for a clear day.
export function createSky(scene) {
  const sky = new Sky();
  sky.scale.setScalar(450000);
  scene.add(sky);

  const uniforms = sky.material.uniforms;
  uniforms['turbidity'].value = 2;
  uniforms['rayleigh'].value = 1;
  uniforms['mieCoefficient'].value = 0.005;
  uniforms['mieDirectionalG'].value = 0.8;

  const sunPosition = new THREE.Vector3();
  const phi = 0.35;   // near overhead
  const theta = 0.0;
  sunPosition.setFromSphericalCoords(450000, phi, theta);
  uniforms['sunPosition'].value.copy(sunPosition);

  return { sky, uniforms, sunPosition };
}

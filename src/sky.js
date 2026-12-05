import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { lightingAt, sunPhi, lerpColor, createRandom, SEED } from './config.js';

// Gradient vertex shader: sky top colour at zenith, horizon colour at the
// horizon plane, no brown or black band at night.
const gradientVertex = /* glsl */`
  varying vec3 vNormal;
  void main() {
    vNormal = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const gradientFragment = /* glsl */`
  uniform vec3 topColor;
  uniform vec3 horizonColor;
  varying vec3 vNormal;
  void main() {
    float t = clamp(vNormal.y * 1.5, 0.0, 1.0);
    gl_FragColor = vec4(mix(horizonColor, topColor, t), 1.0);
  }
`;

export function createSky(scene) {
  // ---- Sky addon (daytime) ----
  const sky = new Sky();
  sky.scale.setScalar(450000);
  scene.add(sky);
  sky.material.transparent = true;

  const uniforms = sky.material.uniforms;
  uniforms['turbidity'].value = 2;
  uniforms['rayleigh'].value = 1;
  uniforms['mieCoefficient'].value = 0.005;
  uniforms['mieDirectionalG'].value = 0.8;

  const sunPosition = new THREE.Vector3();

  // ---- Night gradient background ----
  const gradient = new THREE.Mesh(
    new THREE.BoxGeometry(2000, 2000, 2000),
    new THREE.ShaderMaterial({
      uniforms: {
        topColor: { value: new THREE.Color(0x0b1630) },
        horizonColor: { value: new THREE.Color(0x223258) },
      },
      vertexShader: gradientVertex,
      fragmentShader: gradientFragment,
      side: THREE.BackSide,
      depthWrite: false,
      transparent: true,
    })
  );
  gradient.scale.setScalar(450000);
  scene.add(gradient);

  // ---- Starfield (fixed, seeded) ----
  const starCount = 600;
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(starCount * 3);
  const r = createRandom(SEED + 1000);
  for (let i = 0; i < starCount * 3; i += 3) {
    starPos[i] = (r() - 0.5) * 2000;
    starPos[i + 1] = (r() - 0.5) * 2000;
    starPos[i + 2] = (r() - 0.5) * 2000;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.8, transparent: true, opacity: 0 });
  const stars = new THREE.Points(starGeo, starMat);
  stars.name = 'stars';
  scene.add(stars);

  return { sky, uniforms, sunPosition, gradient, stars };
}

// Update sky sun position, cross-fade Sky vs night gradient, stars and fog by
// hour. Fog colour = horizon colour at every hour.
export function updateSky(state, hour, scene) {
  const l = lightingAt(hour);

  // Sun position (Sky addon direction). At hour 12 this is phi=0.35 overhead.
  const phi = sunPhi(hour);
  state.sunPosition.setFromSphericalCoords(450000, phi, 0);
  uniformsSun(state.sunPosition, state.uniforms);

  // Cross-fade Sky addon vs night gradient without a jump.
  const vis = Math.max(0, Math.min(1, l.skyVisibility));
  state.sky.material.opacity = vis;
  state.gradient.material.opacity = 1 - vis;

  // Gradient colours follow the keyframes.
  state.gradient.material.uniforms['topColor'].value.setHex(l.skyTop);
  state.gradient.material.uniforms['horizonColor'].value.setHex(l.horizon);

  // Stars: bright at night, gone by day.
  state.stars.material.opacity = 1 - vis;

  // Fog colour = horizon colour at every hour.
  scene.fog.color.setHex(l.horizon);

  return l;
}

function uniformsSun(vec, uniforms) {
  uniforms['sunPosition'].value.copy(vec);
}

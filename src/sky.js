// Sky (realism pass).
// Same API as before: createSky(scene, camera) and updateSky(state, hour, scene),
// which still returns lightingAt(hour) and still sets fog colour = horizon colour.
//
// What changed:
//  - The dome is now a GPU shader instead of rewriting 2000+ vertex colours on
//    the CPU every update. Smoother gradient (no linear banding), horizon haze,
//    dithering, a sun disc with glow and a sunset band, a moon, a faint milky
//    way, and procedural drifting clouds that are lit by the sun.
//  - Stars were scattered in a cube and stayed fixed in world space, so some
//    were near the camera and they parallaxed as you moved. They now sit on a
//    sphere that follows the camera, with varied size, brightness and colour,
//    and a slight twinkle. Your fade schedule (18-19h in, 05-06h out) is kept.
//  - Sun direction: lightingAt() isn't visible to me, so by default the sun
//    rises at 06:00 and sets at 18:00 on an arc tilted toward -z. To keep the
//    sky sun aligned with your directional light, pass your own function:
//      createSky(scene, camera, { sunDirection: (hour, l) => myLight.position.clone().normalize() })
//  - The shader writes sRGB itself, so it assumes renderer.outputColorSpace is
//    THREE.SRGBColorSpace (the default).
//  - Optional: state.uniforms.uCover.value (0.3 = overcast .. 0.7 = clear).

import * as THREE from 'three';
import { lightingAt, createRandom, SEED } from './config.js';
import { STATE } from './state/index.js';

const TOP = new THREE.Color();
const HORIZON = new THREE.Color();
const SUN_WARM = new THREE.Color(1.0, 0.42, 0.12);
const SUN_WHITE = new THREE.Color(1.0, 0.95, 0.85);
const SUN_COL = new THREE.Color();

const DOME_RADIUS = 3000;
const STAR_RADIUS = 2800;

// Default sun arc: east (+x) at 06:00, overhead at 12:00, west at 18:00, below
// the horizon at night, tilted a little toward -z.
function defaultSunDirection(hour, out) {
  const a = (Math.PI * (hour - 6)) / 12;
  return out.set(Math.cos(a), Math.sin(a) * 0.94, -0.35).normalize();
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---- dome shader -----------------------------------------------------------

const DOME_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DOME_FRAG = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform vec3 uSunColor;
  uniform float uDay;
  uniform float uNight;
  uniform float uSunVis;
  uniform float uTime;
  uniform float uCover;
  varying vec3 vDir;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float a = 0.5, s = 0.0;
    for (int i = 0; i < 5; i++) {
      s += a * noise(p);
      p = p * 2.03 + vec2(17.1, 9.2);
      a *= 0.5;
    }
    return s;
  }
  vec3 toSRGB(vec3 c) {
    c = max(c, vec3(0.0));
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    float up = clamp(h, 0.0, 1.0);

    // base gradient: rises faster than linear, haze pulls it to the horizon colour
    vec3 col = mix(uHorizon, uTop, pow(up, 0.5));
    col = mix(col, uHorizon, exp(-up * 6.0) * 0.35);

    // sun glow, sunset band, disc
    float sd = max(dot(d, uSunDir), 0.0);
    float low = 1.0 - smoothstep(0.0, 0.35, uSunDir.y);
    col += uSunColor * (pow(sd, 6.0) * 0.18 + pow(sd, 64.0) * 0.5) * uSunVis;
    col += uSunColor * pow(sd, 3.0) * exp(-abs(h) * 7.0) * 0.35 * low * uSunVis;
    float disc = smoothstep(0.99975, 0.9999, sd) * smoothstep(-0.01, 0.02, h);
    col = mix(col, uSunColor * 4.0, disc * uSunVis);

    // faint milky way band
    vec3 nb = normalize(vec3(0.4, 0.8, 0.3));
    float b = dot(d, nb);
    float band = exp(-b * b * 40.0);
    float mw = band * smoothstep(0.35, 0.8, fbm(d.xz * 8.0 + d.y * 6.0));
    col += vec3(0.45, 0.5, 0.7) * mw * 0.12 * uNight * smoothstep(0.0, 0.15, h);

    // moon (opposite the sun) with a soft halo
    float md = max(dot(d, uMoonDir), 0.0);
    float moonDisc = smoothstep(0.99955, 0.9997, md) * smoothstep(-0.01, 0.03, h);
    float mn = noise((d - uMoonDir).xy * 900.0 + (d - uMoonDir).z * 700.0);
    vec3 moonCol = vec3(0.85, 0.88, 0.95) * (0.78 + 0.22 * mn);
    col += vec3(0.5, 0.6, 0.8) * pow(md, 40.0) * 0.12 * uNight;
    col = mix(col, moonCol, moonDisc * uNight);

    // clouds: projected onto a plane, drifting, soft self-shadowing toward the sun
    if (h > 0.0) {
      vec2 p = d.xz / (h + 0.12) * 1.4 + vec2(uTime * 0.01, uTime * 0.004);
      float f = fbm(p);
      float dens = smoothstep(uCover, uCover + 0.22, f);
      float f2 = fbm(p + uSunDir.xz * 0.1);
      float lit = clamp(0.5 + (f - f2) * 3.0, 0.0, 1.0);
      vec3 ambient = mix(uHorizon, uTop, 0.5) * 0.9;
      vec3 cloud = ambient * (0.7 + 0.3 * lit) + uSunColor * lit * 0.7 * uDay;
      cloud = mix(cloud, uHorizon, exp(-h * 5.0) * 0.5);
      col = mix(col, cloud, dens * smoothstep(0.02, 0.3, h) * 0.92);
    }

    col = toSRGB(col);
    col += (hash(gl_FragCoord.xy) - 0.5) / 255.0; // dither against banding
    gl_FragColor = vec4(col, 1.0);
  }
`;

// ---- star shader -----------------------------------------------------------

const STAR_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vTw;
  void main() {
    vColor = aColor;
    vTw = 0.85 + 0.15 * sin(uTime * (1.5 + aPhase) + aPhase * 40.0);
    gl_PointSize = aSize * uPixelRatio;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const STAR_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vTw;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d);
    a *= a;
    gl_FragColor = vec4(vColor * vTw, a * uOpacity * vTw);
  }
`;

// ---- create ----------------------------------------------------------------

// Gradient sky dome: large sphere following the camera.
export function createSky(scene, camera, options = {}) {
  const geometry = new THREE.SphereGeometry(DOME_RADIUS, 64, 32);

  const uniforms = {
    uTop: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uSunColor: { value: new THREE.Color(1, 0.95, 0.85) },
    uDay: { value: 1 },
    uNight: { value: 0 },
    uSunVis: { value: 1 },
    uTime: { value: 0 },
    uCover: { value: 0.5 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: DOME_VERT,
    fragmentShader: DOME_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const dome = new THREE.Mesh(geometry, material);
  dome.renderOrder = -1;
  dome.frustumCulled = false;
  scene.add(dome);

  // Stars: on a sphere around the camera, varied size/brightness/colour.
  const starCount = 2500;
  const r = createRandom(SEED + 1000);
  const pos = new Float32Array(starCount * 3);
  const size = new Float32Array(starCount);
  const phase = new Float32Array(starCount);
  const col = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const y = -0.02 + r() * 1.02;               // upper hemisphere (plus a sliver below)
    const phi = r() * Math.PI * 2;
    const rr = Math.sqrt(Math.max(0, 1 - y * y));
    pos[i * 3] = Math.cos(phi) * rr * STAR_RADIUS;
    pos[i * 3 + 1] = y * STAR_RADIUS;
    pos[i * 3 + 2] = Math.sin(phi) * rr * STAR_RADIUS;
    const m = Math.pow(r(), 6);                 // few bright, many dim
    size[i] = 1.2 + 2.2 * m;
    phase[i] = r();
    const warm = r();                           // blue-white .. warm
    const b = 0.35 + 0.65 * m;
    col[i * 3] = (0.75 + 0.25 * warm) * b;
    col[i * 3 + 1] = (0.85 - 0.0 * warm) * b;
    col[i * 3 + 2] = (1.0 - 0.3 * warm) * b;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  const starMat = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0 },
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, 2) },
    },
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.name = 'stars';
  stars.frustumCulled = false;
  scene.add(stars);

  return {
    dome,
    stars,
    geometry,
    camera,
    uniforms,
    sunDirection: new THREE.Vector3(0, 1, 0),
    sunDirectionFn: options.sunDirection || null,
  };
}

// ---- update ----------------------------------------------------------------

// Update dome uniforms, stars and fog by hour.
// Fog colour = horizon colour at every hour.
export function updateSky(state, hour, scene, horizonOverride) {
  const l = lightingAt(hour);
  const u = state.uniforms;

  TOP.setHex(l.skyTop);
  HORIZON.setHex(l.horizon);
   const gloom = 1 - 0.5 * Math.min(1, STATE.cloudCover) * (0.6 + 0.4 * Math.min(1, STATE.rain));
  TOP.multiplyScalar(gloom);
  HORIZON.multiplyScalar(gloom);
  u.uTop.value.copy(TOP);
  u.uHorizon.value.copy(HORIZON);

  // Sun / moon direction.
  const sd = state.sunDirection;
  let custom = null;
  if (state.sunDirectionFn) custom = state.sunDirectionFn(hour, l);
  if (custom && custom.isVector3 && custom.lengthSq() > 0) sd.copy(custom).normalize();
  else defaultSunDirection(hour, sd);
  u.uSunDir.value.copy(sd);
  u.uMoonDir.value.copy(sd).negate();

  // Sun colour: orange near the horizon, near-white high up.
  const e = sd.y;
  SUN_COL.copy(SUN_WARM).lerp(SUN_WHITE, smooth(0.0, 0.45, e));
  u.uSunColor.value.copy(SUN_COL);
  u.uDay.value = smooth(-0.05, 0.25, e);
  u.uNight.value = 1 - smooth(-0.2, 0.05, e);
  u.uSunVis.value = smooth(-0.3, -0.05, e);
  // Cover reduces the sky's own drifting clouds so they don't double up with
  // the dedicated cloud layer (src/weather/clouds.js).
  u.uCover.value = 0.8 - 0.55 * Math.max(0, Math.min(1, STATE.cloudCover));
  const now = typeof performance !== 'undefined' ? performance.now() * 0.001 : 0;
  u.uTime.value = now;

  // Follow the camera.
  state.dome.position.copy(state.camera.position);
  state.stars.position.copy(state.camera.position);
  state.stars.material.uniforms.uTime.value = now;

  // Stars: opacity 1 at night, fading to 0 by 06:00; visible = false from
  // 06:00 to 18:00; back by 19:00.
  const h = ((hour % 24) + 24) % 24;
  let visible, opacity;
  if (h >= 6 && h < 18) {
    visible = false;
    opacity = 0;
  } else if (h >= 18 && h < 19) {
    visible = true;
    opacity = h - 18; // 0 -> 1
  } else if (h >= 5 && h < 6) {
    visible = true;
    opacity = 6 - h; // 1 -> 0
  } else {
    visible = true;
    opacity = 1;
  }
  state.stars.visible = visible;
  state.stars.material.uniforms.uOpacity.value = opacity;

  // Fog colour = horizon colour at every hour.
  const fogHorizon = horizonOverride !== undefined ? horizonOverride : HORIZON;
  if (scene.fog) scene.fog.color.set(fogHorizon);

  return l;
}
// Step 3b part 1 (realism pass 2): streetlights and traffic light posts.
// Same placement as before: pole positions, orientations and the lane
// verification are untouched; all instanced, no instance scaling.
// Same exports and hooks: createStreetlights(), userData.setNight(t),
// userData.setSignals(state), userData.setSignalStates(getSignal).
//
// What changed in pass 2:
//  - Round geometry. The pole used 2 radial segments (a flat blade), the housing 3,
//    the glow disc 3 (a triangle!) and the lenses 4-6. They are now 8-32 segments.
//  - Poles are weathered: vertex colours darken toward the base (road grime).
//  - Cobra-head housing is a smooth oval; the arm is a smooth 16-step tube.
//  - Lamp bulb disc was sitting at the pole base (never translated); it is now a
//    bright core under the lens, so setNight actually lights the lamp.
//  - Ground glow is centred under the lamp (not the pole), is a real circle, and sits
//    slightly above the sidewalk so it no longer z-fights.
//  - Traffic lenses are round with a domed cap, and each lit lens now has a soft halo
//    (additive, directional, so you only see it from in front of the signal).
//  - setSignals() was dead code (it drove materials that no mesh used). It now drives
//    the same per-lens colours as setSignalStates(), split by axis.
//  - Poles and posts cast shadows (CAST_SHADOWS below).

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY } from '../config.js';

const SIDEWALK_Y = CITY.sidewalkY; // 0.17
const CAST_SHADOWS = true;

// Pole sits 0.2 m inside the sidewalk's inner edge (lane edge is cx +/- 5).
const poleX = CITY.halfRoad - 0.2; // 5.3

// Streetlight positions along the road: every 32 units, offset so none lands
// on an intersection centre (asphalt, not sidewalk). Start 16 past the first
// road centre, cover the whole city (up to halfCity - 24).
const start = CITY.roadCentre(0) + 16; // -368
const along = [];
for (let p = start; p <= CITY.halfCity - 24; p += 32) along.push(p); // -368 .. 368

const POLE_COLOUR = 0x6b7076;
const POLE_DARK = 0x5a5f65;
const HOUSING_COLOUR = 0x565b61;
const DOOR_COLOUR = 0x585d63;
const LAMP_COLOUR = 0xf2ead0;
const POST_COLOUR = 0x3f444a;
const HEAD_COLOUR = 0x2f3338;
const BACKPLATE_COLOUR = 0x1b1d20;
const DIM_RED = 0x3b0f0f;
const DIM_AMBER = 0x3b2600;
const DIM_GREEN = 0x0f3b0f;
const LIT_RED = 0xff2a1a;
const LIT_AMBER = 0xffa000;
const LIT_GREEN = 0x20ff60;
const LIT_LAMP = 0xffd9a0;
const HALO_OFF = 0x000000; // additive black = invisible
const HALO_GAIN = 0.8;

const trans = new THREE.Matrix4();
const rotY = new THREE.Matrix4();
const matrix = new THREE.Matrix4();

// Pitch between adjacent road centre lines = blockSize + roadWidth (96).
const pitch = CITY.blockSize + CITY.roadWidth;

let streetlightCount = 0;
let trafficLightCount = 0;
let laneViolations = 0;

const centres = [];
for (let i = 0; i <= CITY.blocks; i++) centres.push(CITY.roadCentre(i));
const isCentre = new Set(centres);

const clamp01 = (v) => Math.min(1, Math.max(0, v));

// Translate a geometry and colour every vertex `hex` (vertex colours distinguish parts).
// Low parts are darkened a little (road grime, splashing) so poles look weathered.
function part(geometry, hex, x = 0, y = 0, z = 0) {
  geometry = geometry.clone();
  geometry.translate(x, y, z);
  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color(hex);
  for (let i = 0; i < pos.count; i++) {
    const k = 0.7 + 0.3 * clamp01(pos.getY(i) / 1.6);
    colors[i * 3] = c.r * k;
    colors[i * 3 + 1] = c.g * k;
    colors[i * 3 + 2] = c.b * k;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

// Returns true if (x,z) is inside any carriageway lane.
function inLane(x, z) {
  for (const c of centres) {
    if (Math.abs(x - c) < 5 && Math.abs(z) <= CITY.halfCity) return true;
    if (Math.abs(z - c) < 5 && Math.abs(x) <= CITY.halfCity) return true;
  }
  return false;
}

// ---- Canonical streetlight geometry (pole base at origin, arm points +x) ----
const armCurve = new THREE.CatmullRomCurve3([
  new THREE.Vector3(0, 5.75, 0),
  new THREE.Vector3(0.15, 6.12, 0),
  new THREE.Vector3(0.5, 6.3, 0),
  new THREE.Vector3(1.0, 6.33, 0),
  new THREE.Vector3(1.22, 6.32, 0),
]);

const LAMP_X = 1.45;
const LAMP_Y = 6.3;

const housingGeo = new THREE.CylinderGeometry(0.14, 0.09, 0.55, 12)
  .rotateZ(Math.PI / 2)   // axis along x, wide end toward the arm
  .scale(1, 0.5, 1);      // flatten into a cobra-head oval

const streetlightGeo = mergeGeometries([
  part(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 12), POLE_DARK, 0, 0.025, 0),    // flange
  part(new THREE.CylinderGeometry(0.15, 0.17, 0.45, 12), POLE_DARK, 0, 0.275, 0),  // plinth
  part(new THREE.CylinderGeometry(0.065, 0.105, 5.5, 12), POLE_COLOUR, 0, 3.25, 0), // tapered pole
  part(new THREE.BoxGeometry(0.14, 0.5, 0.03), DOOR_COLOUR, 0, 1.3, 0.105),        // access door
  part(new THREE.CylinderGeometry(0.08, 0.08, 0.2, 12), POLE_COLOUR, 0, 5.85, 0),  // collar
  part(new THREE.TubeGeometry(armCurve, 16, 0.045, 8, false), POLE_COLOUR),        // curved arm
  part(housingGeo, HOUSING_COLOUR, LAMP_X, LAMP_Y, 0),                             // housing
]);
const streetlightMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  color: 0xffffff,
  roughness: 0.5,
  metalness: 0.35,
});

// Pale lens on the underside of the housing (separate mesh so it can glow).
const lampLensGeo = new THREE.CircleGeometry(0.12, 16)
  .rotateX(Math.PI / 2)   // face down
  .scale(2.2, 1, 1)
  .translate(LAMP_X, 6.238, 0);

// Bright core just under the lens, controlled by setNight.
const lampHeadGeo = new THREE.CircleGeometry(0.075, 12)
  .rotateX(Math.PI / 2)   // face down
  .scale(2.0, 1, 1)
  .translate(LAMP_X, 6.234, 0);
const lampHeadMat = new THREE.MeshStandardMaterial({
  color: 0xffffff, emissive: 0xfff1c9, emissiveIntensity: 0,
  roughness: 0.1, metalness: 0, toneMapped: false,
});

// Soft ground glow under every lamp (not under the pole): additive, no depth write,
// radial gradient falloff, a few cm above the sidewalk.
const glowDiscGeo = new THREE.CircleGeometry(5, 32)
  .rotateX(-Math.PI / 2)
  .translate(LAMP_X, 0.05, 0);
const glowCanvas = document.createElement('canvas');
glowCanvas.width = 64; glowCanvas.height = 64;
const gctx = glowCanvas.getContext('2d');
const grad = gctx.createRadialGradient(32, 32, 0, 32, 32, 32);
grad.addColorStop(0, 'rgba(255,245,220,1)');
grad.addColorStop(0.35, 'rgba(255,230,170,0.35)');
grad.addColorStop(1, 'rgba(255,230,170,0)');
gctx.fillStyle = grad; gctx.fillRect(0, 0, 64, 64);
const glowTex = new THREE.CanvasTexture(glowCanvas);
glowTex.colorSpace = THREE.SRGBColorSpace;
glowTex.needsUpdate = true;
const glowMat = new THREE.MeshBasicMaterial({
  map: glowTex, color: 0xfff1c9, transparent: true,
  blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0,
});

// ---- Canonical traffic light geometry (pole base at origin, disc face +z) ----
const DISC_Y = [0.33, 0, -0.33]; // red, amber, green relative to head centre (y = 4)
const HEAD_Y = 4;

const visorGeo = new THREE.CylinderGeometry(0.135, 0.135, 0.2, 14, 1, true, Math.PI / 2, Math.PI)
  .rotateX(Math.PI / 2); // axis along z, open side down

const trafficLightGeo = mergeGeometries([
  part(new THREE.CylinderGeometry(0.16, 0.16, 0.04, 12), POST_COLOUR, 0, 0.02, 0),   // flange
  part(new THREE.CylinderGeometry(0.11, 0.12, 0.35, 12), POST_COLOUR, 0, 0.215, 0),  // collar
  part(new THREE.CylinderGeometry(0.065, 0.085, 3.5, 12), POST_COLOUR, 0, 1.75, 0),  // tapered pole
  part(new THREE.BoxGeometry(0.35, 1.0, 0.3), HEAD_COLOUR, 0, HEAD_Y, 0),            // head
  part(new THREE.BoxGeometry(0.38, 0.04, 0.33), HEAD_COLOUR, 0, HEAD_Y + 0.52, 0),   // top lip
  part(new THREE.BoxGeometry(0.55, 1.25, 0.025), BACKPLATE_COLOUR, 0, HEAD_Y, -0.1625), // backplate
  ...DISC_Y.map((dy) => part(visorGeo, HEAD_COLOUR, 0, HEAD_Y + dy, 0.25)),            // visors
]);
const trafficLightMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  color: 0xffffff,
  roughness: 0.6,
  metalness: 0.3,
  side: THREE.DoubleSide, // visors are open half-tubes
});

// One lens geometry per signal colour: round disc plus a flattened dome (face at z = 0.15).
const lensGeo = (dy) => mergeGeometries([
  new THREE.CylinderGeometry(0.105, 0.105, 0.03, 20).rotateX(Math.PI / 2),
  new THREE.SphereGeometry(0.105, 20, 4, 0, Math.PI * 2, 0, Math.PI / 2)
    .rotateX(Math.PI / 2)
    .scale(1, 1, 0.35)
    .translate(0, 0, 0.015),
]).translate(0, HEAD_Y + dy, 0.15);
const lensGeos = { r: lensGeo(DISC_Y[0]), a: lensGeo(DISC_Y[1]), g: lensGeo(DISC_Y[2]) };

// Soft halo plane in front of each lens (faces +z only, so it is directional).
const haloGeo = (dy) => new THREE.PlaneGeometry(0.7, 0.7).translate(0, HEAD_Y + dy, 0.2);
const haloGeos = { r: haloGeo(DISC_Y[0]), a: haloGeo(DISC_Y[1]), g: haloGeo(DISC_Y[2]) };

function lensMaterial(dim, lit) {
  return new THREE.MeshStandardMaterial({
    color: dim, emissive: lit, emissiveIntensity: 0, roughness: 0.25, metalness: 0,
  });
}

// Instance matrix: base at (x, SIDEWALK_Y, z), rotated about Y only so the
// model's canonical forward axis points in direction (dx, dz). No scaling.
// forward 'x' => streetlight arm (canonical +x). forward 'z' => traffic light
// disc face (canonical +z).
function instanceMatrix(x, z, dx, dz, forward) {
  trans.makeTranslation(x, SIDEWALK_Y, z);
  const theta = forward === 'x' ? Math.atan2(-dz, dx) : Math.atan2(dx, dz);
  rotY.makeRotationY(theta);
  matrix.copy(trans).multiply(rotY); // translate * rotate (column vectors)
  return matrix.clone();
}

function instanced(geo, mat, matrices, castShadow = false) {
  const im = new THREE.InstancedMesh(geo, mat, matrices.length);
  for (let i = 0; i < matrices.length; i++) im.setMatrixAt(i, matrices[i]);
  im.count = matrices.length;
  im.instanceMatrix.needsUpdate = true;
  im.frustumCulled = false; // instances span the whole city
  im.receiveShadow = true;
  im.castShadow = castShadow && CAST_SHADOWS;
  return im;
}

export function createStreetlights() {
  const group = new THREE.Group();
  group.name = 'streetlights';

  const slMatrices = [];
  const slPoints = [];
  const tlNS = []; // traffic lights for north/south approaches (cars travel along z)
  const tlEW = []; // traffic lights for west/east approaches (cars travel along x)
  const tlPoints = [];

  // ---- Streetlights on N-S roads (both sidewalks) ----
  for (const cx of centres) {
    // West sidewalk: arm points +x (toward road centre).
    for (const z of along) {
      slPoints.push({ x: cx - poleX, z });
      slMatrices.push(instanceMatrix(cx - poleX, z, +1, 0, 'x'));
    }
    // East sidewalk: arm points -x.
    for (const z of along) {
      slPoints.push({ x: cx + poleX, z });
      slMatrices.push(instanceMatrix(cx + poleX, z, -1, 0, 'x'));
    }
  }

  // ---- Streetlights on E-W roads (both sidewalks) ----
  for (const cz of centres) {
    // North sidewalk: arm points +z.
    for (const x of along) {
      slPoints.push({ x, z: cz - poleX });
      slMatrices.push(instanceMatrix(x, cz - poleX, 0, +1, 'x'));
    }
    // South sidewalk: arm points -z.
    for (const x of along) {
      slPoints.push({ x, z: cz + poleX });
      slMatrices.push(instanceMatrix(x, cz + poleX, 0, -1, 'x'));
    }
  }

  // ---- Traffic lights: one per existing approach, left side of lane ----
  // Disc face points toward the cars approaching it (away from the junction
  // along the approach road).
  for (const cx of centres) {
    for (const cz of centres) {
      // North approach: heading south, left side = east -> NE corner, face north (-z).
      if (isCentre.has(cz - pitch)) {
        tlPoints.push({ x: cx + 6.5, z: cz - 6.5 });
        tlNS.push(instanceMatrix(cx + 6.5, cz - 6.5, 0, -1, 'z'));
      }
      // South approach: heading north, left side = west -> SW corner, face south (+z).
      if (isCentre.has(cz + pitch)) {
        tlPoints.push({ x: cx - 6.5, z: cz + 6.5 });
        tlNS.push(instanceMatrix(cx - 6.5, cz + 6.5, 0, +1, 'z'));
      }
      // West approach: heading east, left side = north -> NW corner, face west (-x).
      if (isCentre.has(cx - pitch)) {
        tlPoints.push({ x: cx - 6.5, z: cz - 6.5 });
        tlEW.push(instanceMatrix(cx - 6.5, cz - 6.5, -1, 0, 'z'));
      }
      // East approach: heading west, left side = south -> SE corner, face east (+x).
      if (isCentre.has(cx + pitch)) {
        tlPoints.push({ x: cx + 6.5, z: cz + 6.5 });
        tlEW.push(instanceMatrix(cx + 6.5, cz + 6.5, +1, 0, 'z'));
      }
    }
  }

  // ---- Instanced meshes ----
  const lampLensMat = lensMaterial(LAMP_COLOUR, LIT_LAMP);

  group.add(instanced(streetlightGeo, streetlightMat, slMatrices, true));
  group.add(instanced(lampLensGeo, lampLensMat, slMatrices));
  group.add(instanced(lampHeadGeo, lampHeadMat, slMatrices));
  group.add(instanced(glowDiscGeo, glowMat, slMatrices));
  const tlAll = [...tlNS, ...tlEW];
  group.add(instanced(trafficLightGeo, trafficLightMat, tlAll, true));

  // Per-lens colour: each traffic light knows its intersection and axis.
  const nearIdx = (v) => {
    let b = 0;
    for (let k = 1; k < centres.length; k++) {
      if (Math.abs(centres[k] - v) < Math.abs(centres[b] - v)) b = k;
    }
    return b;
  };
  const metaOf = (list, axis) => list.map((m) => ({
    ix: nearIdx(m.elements[14]) * centres.length + nearIdx(m.elements[12]),
    axis,
  }));
  const tlInfo = [...metaOf(tlNS, 'ns'), ...metaOf(tlEW, 'ew')];
  const LENS = {
    r: [DIM_RED, LIT_RED],
    a: [DIM_AMBER, LIT_AMBER],
    g: [DIM_GREEN, LIT_GREEN],
  };
  const lensMeshes = {};
  const haloMeshes = {};
  const tmpC = new THREE.Color();
  const haloMat = new THREE.MeshBasicMaterial({
    map: glowTex, color: 0xffffff, transparent: true, toneMapped: false,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  for (const k of ['r', 'a', 'g']) {
    const im = instanced(
      lensGeos[k],
      new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: true }),
      tlAll
    );
    for (let i = 0; i < tlAll.length; i++) im.setColorAt(i, tmpC.setHex(LENS[k][0]));
    im.instanceColor.needsUpdate = true;
    lensMeshes[k] = im;
    group.add(im);

    const halo = instanced(haloGeos[k], haloMat, tlAll);
    for (let i = 0; i < tlAll.length; i++) halo.setColorAt(i, tmpC.setHex(HALO_OFF));
    halo.instanceColor.needsUpdate = true;
    haloMeshes[k] = halo;
    group.add(halo);
  }
  const lastState = new Int8Array(tlAll.length).fill(-1);

  // code: 0 red, 1 amber, 2 green, 3 all off. Returns true if anything changed.
  const setCode = (i, code) => {
    if (code === lastState[i]) return false;
    lastState[i] = code;
    const on = [code === 0, code === 1, code === 2];
    ['r', 'a', 'g'].forEach((k, n) => {
      lensMeshes[k].setColorAt(i, tmpC.setHex(on[n] ? LENS[k][1] : LENS[k][0]));
      haloMeshes[k].setColorAt(i, on[n]
        ? tmpC.setHex(LENS[k][1]).multiplyScalar(HALO_GAIN)
        : tmpC.setHex(HALO_OFF));
    });
    return true;
  };
  const flushColours = () => {
    for (const k of ['r', 'a', 'g']) {
      lensMeshes[k].instanceColor.needsUpdate = true;
      haloMeshes[k].instanceColor.needsUpdate = true;
    }
  };

  streetlightCount = slMatrices.length;
  trafficLightCount = tlNS.length + tlEW.length;
  // Read-only positions for lighting/nightGlow.js (lamp heads and traffic lights).
  group.userData.lampMatrices = slMatrices;
  group.userData.trafficPoints = tlPoints;
  group.userData.lampHeadLocal = [LAMP_X, 6.238, 0];
  // Current lens code per traffic light (0 red, 1 amber, 2 green, 3 off), for nightGlow.js.
  group.userData.signalCodes = () => lastState;

  // ---- Optional hooks ----
  group.userData.setNight = (t) => {
    lampLensMat.emissiveIntensity = t * 3;
    lampHeadMat.emissiveIntensity = t * 12;
    glowMat.opacity = t;
  };

  // Per-intersection control: getSignal(intersectionIndex, 'ns' | 'ew') -> 'green' | 'amber' | 'red' | 'off'
  group.userData.setSignalStates = (getSignal) => {
    let changed = false;
    for (let i = 0; i < tlInfo.length; i++) {
      const s = getSignal(tlInfo[i].ix, tlInfo[i].axis);
      const code = s === 'green' ? 2 : s === 'amber' ? 1 : s === 'off' ? 3 : 0;
      if (setCode(i, code)) changed = true;
    }
    if (changed) flushColours();
  };

  // City-wide phases, split by axis (N-S and E-W get opposite phases).
  group.userData.setSignals = (state) => {
    let ns = 3, ew = 3;
    switch (state) {
      case 'ns-green': ns = 2; ew = 0; break;
      case 'ns-amber': ns = 1; ew = 0; break;
      case 'ew-green': ew = 2; ns = 0; break;
      case 'ew-amber': ew = 1; ns = 0; break;
      case 'all-red': ns = 0; ew = 0; break;
      default: break; // 'off'
    }
    let changed = false;
    for (let i = 0; i < tlInfo.length; i++) {
      if (setCode(i, tlInfo[i].axis === 'ns' ? ns : ew)) changed = true;
    }
    if (changed) flushColours();
  };

  // ---- Verification: no pole/post inside a lane ----
  for (const p of slPoints) {
    if (inLane(p.x, p.z)) laneViolations++;
  }
  for (const p of tlPoints) {
    if (inLane(p.x, p.z)) laneViolations++;
  }

  console.log('[streetlights]',
    'streetlights:', streetlightCount,
    '| traffic lights:', trafficLightCount,
    '| lane violations:', laneViolations);

  return group;
}
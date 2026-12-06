// Step 3b part 1 (realism pass): streetlights and traffic light posts.
// Same placement as before: pole positions, orientations and the lane
// verification are untouched; all instanced, no instance scaling.
//
// What changed:
//  - Streetlight: tapered 12-sided pole, base flange + plinth, access door,
//    collar, a curved (tube) arm, an oval cobra-head housing, and a separate
//    pale lens on the underside.
//  - Traffic light: tapered pole with base collar, head with top lip, black
//    backplate, three half-tube visors, and domed-ish lens discs.
//  - Lenses are separate instanced meshes with their own emissive materials, so
//    they can glow later. Everything is OFF by default (dim, like before).
//  - Hooks (optional):
//      group.userData.setNight(t)        // 0..1, streetlight lenses glow
//      group.userData.setSignals(state)  // 'ns-green' | 'ns-amber' | 'ew-green'
//                                        // | 'ew-amber' | 'all-red' | 'off'
//    Signals are split by axis, so N-S and E-W approaches get opposite phases.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY } from '../config.js';

const SIDEWALK_Y = CITY.sidewalkY; // 0.17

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

// Translate a geometry and colour every vertex `hex` (vertex colours distinguish parts).
function part(geometry, hex, x = 0, y = 0, z = 0) {
  geometry = geometry.clone();
  geometry.translate(x, y, z);
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color(hex);
  for (let i = 0; i < colors.length; i += 3) {
    colors[i] = c.r;
    colors[i + 1] = c.g;
    colors[i + 2] = c.b;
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

const housingGeo = new THREE.CylinderGeometry(0.14, 0.09, 0.55, 14)
  .rotateZ(Math.PI / 2)   // axis along x, wide end toward the arm
  .scale(1, 0.55, 1);     // flatten into a cobra-head oval

const streetlightGeo = mergeGeometries([
  part(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 12), POLE_DARK, 0, 0.025, 0),   // flange
  part(new THREE.CylinderGeometry(0.15, 0.17, 0.45, 12), POLE_DARK, 0, 0.275, 0), // plinth
  part(new THREE.CylinderGeometry(0.065, 0.105, 5.5, 12), POLE_COLOUR, 0, 3.25, 0), // tapered pole
  part(new THREE.BoxGeometry(0.14, 0.5, 0.03), DOOR_COLOUR, 0, 1.3, 0.105),        // access door
  part(new THREE.CylinderGeometry(0.08, 0.08, 0.2, 12), POLE_COLOUR, 0, 5.85, 0),  // collar
  part(new THREE.TubeGeometry(armCurve, 20, 0.045, 8, false), POLE_COLOUR),        // curved arm
  part(housingGeo, HOUSING_COLOUR, 1.45, 6.3, 0),                                 // housing
]);
const streetlightMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  color: 0xffffff,
  roughness: 0.5,
  metalness: 0.35,
});

// Pale lens on the underside of the housing (separate mesh so it can glow).
const lampLensGeo = new THREE.CircleGeometry(0.12, 20)
  .rotateX(Math.PI / 2)   // face down
  .scale(2.2, 1, 1)
  .translate(1.45, 6.215, 0);

// Lamp head emissive bulb (pale #fff1c9) at the housing, controlled by setNight.
const lampHeadGeo = new THREE.CircleGeometry(0.14, 16).rotateX(-Math.PI / 2);
const lampHeadMat = new THREE.MeshStandardMaterial({
  color: 0xffffff, emissive: 0xfff1c9, emissiveIntensity: 0,
  roughness: 0.1, metalness: 0,
});

// Soft ground glow disc under every streetlight: radius 4, y 0.2,
// additive blending, no depth write, radial gradient falloff.
const glowDiscGeo = new THREE.CircleGeometry(4, 32).rotateX(-Math.PI / 2);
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

const visorGeo = new THREE.CylinderGeometry(0.135, 0.135, 0.18, 16, 1, true, Math.PI / 2, Math.PI)
  .rotateX(Math.PI / 2); // axis along z, open side down

const trafficLightGeo = mergeGeometries([
  part(new THREE.CylinderGeometry(0.16, 0.16, 0.04, 12), POST_COLOUR, 0, 0.02, 0),   // flange
  part(new THREE.CylinderGeometry(0.11, 0.12, 0.35, 12), POST_COLOUR, 0, 0.215, 0),  // collar
  part(new THREE.CylinderGeometry(0.065, 0.085, 3.5, 12), POST_COLOUR, 0, 1.75, 0),  // tapered pole
  part(new THREE.BoxGeometry(0.35, 1.0, 0.3), HEAD_COLOUR, 0, HEAD_Y, 0),            // head
  part(new THREE.BoxGeometry(0.38, 0.04, 0.33), HEAD_COLOUR, 0, HEAD_Y + 0.52, 0),   // top lip
  part(new THREE.BoxGeometry(0.55, 1.25, 0.025), BACKPLATE_COLOUR, 0, HEAD_Y, -0.1625), // backplate
  ...DISC_Y.map((dy) => part(visorGeo, HEAD_COLOUR, 0, HEAD_Y + dy, 0.24)),            // visors
]);
const trafficLightMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  color: 0xffffff,
  roughness: 0.6,
  metalness: 0.3,
  side: THREE.DoubleSide, // visors are open half-tubes
});

// One lens geometry per signal colour (disc face at z = 0.15).
const lensGeo = (dy) =>
  new THREE.CylinderGeometry(0.105, 0.105, 0.04, 20)
    .rotateX(Math.PI / 2)
    .translate(0, HEAD_Y + dy, 0.15);
const lensGeos = { r: lensGeo(DISC_Y[0]), a: lensGeo(DISC_Y[1]), g: lensGeo(DISC_Y[2]) };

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

function instanced(geo, mat, matrices) {
  const im = new THREE.InstancedMesh(geo, mat, matrices.length);
  for (let i = 0; i < matrices.length; i++) im.setMatrixAt(i, matrices[i]);
  im.count = matrices.length;
  im.instanceMatrix.needsUpdate = true;
  im.frustumCulled = false; // instances span the whole city
  im.receiveShadow = true;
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
  const signalMats = {
    ns: { r: lensMaterial(DIM_RED, LIT_RED), a: lensMaterial(DIM_AMBER, LIT_AMBER), g: lensMaterial(DIM_GREEN, LIT_GREEN) },
    ew: { r: lensMaterial(DIM_RED, LIT_RED), a: lensMaterial(DIM_AMBER, LIT_AMBER), g: lensMaterial(DIM_GREEN, LIT_GREEN) },
  };

  group.add(instanced(streetlightGeo, streetlightMat, slMatrices));
  group.add(instanced(lampLensGeo, lampLensMat, slMatrices));
  group.add(instanced(lampHeadGeo, lampHeadMat, slMatrices));
  group.add(instanced(glowDiscGeo, glowMat, slMatrices));
  const tlAll = [...tlNS, ...tlEW];
  group.add(instanced(trafficLightGeo, trafficLightMat, tlAll));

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
  const tmpC = new THREE.Color();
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
  }
  const lastState = new Int8Array(tlAll.length).fill(-1);

  streetlightCount = slMatrices.length;
  trafficLightCount = tlNS.length + tlEW.length;

  // ---- Optional hooks ----
  group.userData.setNight = (t) => {
    lampLensMat.emissiveIntensity = t * 3;
    lampHeadMat.emissiveIntensity = t * 6;
    glowMat.opacity = t;
  };
    group.userData.setSignalStates = (getSignal) => {
    let changed = false;
    for (let i = 0; i < tlInfo.length; i++) {
      const s = getSignal(tlInfo[i].ix, tlInfo[i].axis);
      const code = s === 'green' ? 2 : s === 'amber' ? 1 : 0;
      if (code === lastState[i]) continue;
      lastState[i] = code;
      changed = true;
      lensMeshes.r.setColorAt(i, tmpC.setHex(code === 0 ? LIT_RED : DIM_RED));
      lensMeshes.a.setColorAt(i, tmpC.setHex(code === 1 ? LIT_AMBER : DIM_AMBER));
      lensMeshes.g.setColorAt(i, tmpC.setHex(code === 2 ? LIT_GREEN : DIM_GREEN));
    }
    if (changed) {
      for (const k of ['r', 'a', 'g']) lensMeshes[k].instanceColor.needsUpdate = true;
    }
  };
  group.userData.setSignals = (state) => {
    const ON = 2.5;
    const set = (axis, r, a, g) => {
      signalMats[axis].r.emissiveIntensity = r ? ON : 0;
      signalMats[axis].a.emissiveIntensity = a ? ON : 0;
      signalMats[axis].g.emissiveIntensity = g ? ON : 0;
    };
    switch (state) {
      case 'ns-green': set('ns', 0, 0, 1); set('ew', 1, 0, 0); break;
      case 'ns-amber': set('ns', 0, 1, 0); set('ew', 1, 0, 0); break;
      case 'ew-green': set('ew', 0, 0, 1); set('ns', 1, 0, 0); break;
      case 'ew-amber': set('ew', 0, 1, 0); set('ns', 1, 0, 0); break;
      case 'all-red': set('ns', 1, 0, 0); set('ew', 1, 0, 0); break;
      default: set('ns', 0, 0, 0); set('ew', 0, 0, 0);
    }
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
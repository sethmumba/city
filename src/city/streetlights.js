// Step 3b part 1 (revised models): streetlights and traffic light posts.
// All instanced, no instance scaling. Each model is merged into a single
// geometry (vertex colours distinguish the parts) and drawn with one
// InstancedMesh. Pole positions are unchanged from part 1.
//
// Streetlight: pole r0.09 h6 #6b7076; arm r0.05 len1.2 at the top pointing
// toward the road centre at right angles to the kerb; lamp head 0.5x0.15x0.25
// at the arm's end, pale #f2ead0 underside.
// Traffic light: pole r0.08 h3.5 #3f444a; head box 0.35x1.0x0.3 on top;
// three discs r0.11 on one face (red top, amber middle, green bottom) facing
// the approaching cars. All dim, no switching or glow.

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
const LAMP_COLOUR = 0xf2ead0;
const POST_COLOUR = 0x3f444a;
const DIM_RED = 0x3b0f0f;
const DIM_AMBER = 0x3b2600;
const DIM_GREEN = 0x0f3b0f;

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

// Build a sub-geometry transformed by `matrix`, all vertices coloured `hex`.
function part(geometry, mat, hex) {
  geometry = geometry.clone();
  geometry.applyMatrix4(mat);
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
const slPole = part(
  new THREE.CylinderGeometry(0.09, 0.09, 6, 8),
  new THREE.Matrix4().makeTranslation(0, 3, 0),
  POLE_COLOUR
);
const slArm = part(
  new THREE.CylinderGeometry(0.05, 0.05, 1.2, 8),
  new THREE.Matrix4()
    .makeTranslation(0.6, 6, 0)
    .multiply(new THREE.Matrix4().makeRotationZ(-Math.PI / 2)),
  POLE_COLOUR
);
const slLamp = part(
  new THREE.BoxGeometry(0.5, 0.15, 0.25),
  new THREE.Matrix4().makeTranslation(1.45, 6, 0),
  LAMP_COLOUR
);
const streetlightGeo = mergeGeometries([
  slPole, slArm, slLamp,
]);
const streetlightMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  color: 0xffffff,
});

// ---- Canonical traffic light geometry (pole base at origin, disc face +z) ----
const tlPole = part(
  new THREE.CylinderGeometry(0.08, 0.08, 3.5, 8),
  new THREE.Matrix4().makeTranslation(0, 1.75, 0),
  POST_COLOUR
);
const tlHead = part(
  new THREE.BoxGeometry(0.35, 1.0, 0.3),
  new THREE.Matrix4().makeTranslation(0, 4, 0),
  POST_COLOUR
);
const tlDiscR = part(
  new THREE.CircleGeometry(0.11, 32),
  new THREE.Matrix4().makeTranslation(0, 0.33, 0.15),
  DIM_RED
);
const tlDiscA = part(
  new THREE.CircleGeometry(0.11, 32),
  new THREE.Matrix4().makeTranslation(0, 0, 0.15),
  DIM_AMBER
);
const tlDiscG = part(
  new THREE.CircleGeometry(0.11, 32),
  new THREE.Matrix4().makeTranslation(0, -0.33, 0.15),
  DIM_GREEN
);
const trafficLightGeo = mergeGeometries([
  tlPole, tlHead, tlDiscR, tlDiscA, tlDiscG,
]);
const trafficLightMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  color: 0xffffff,
});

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

export function createStreetlights() {
  const group = new THREE.Group();
  group.name = 'streetlights';

  const slMatrices = [];
  const slPoints = [];
  const tlMatrices = [];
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
        tlMatrices.push(instanceMatrix(cx + 6.5, cz - 6.5, 0, -1, 'z'));
      }
      // South approach: heading north, left side = west -> SW corner, face south (+z).
      if (isCentre.has(cz + pitch)) {
        tlPoints.push({ x: cx - 6.5, z: cz + 6.5 });
        tlMatrices.push(instanceMatrix(cx - 6.5, cz + 6.5, 0, +1, 'z'));
      }
      // West approach: heading east, left side = north -> NW corner, face west (-x).
      if (isCentre.has(cx - pitch)) {
        tlPoints.push({ x: cx - 6.5, z: cz - 6.5 });
        tlMatrices.push(instanceMatrix(cx - 6.5, cz - 6.5, -1, 0, 'z'));
      }
      // East approach: heading west, left side = south -> SE corner, face east (+x).
      if (isCentre.has(cx + pitch)) {
        tlPoints.push({ x: cx + 6.5, z: cz + 6.5 });
        tlMatrices.push(instanceMatrix(cx + 6.5, cz + 6.5, +1, 0, 'z'));
      }
    }
  }

  // ---- Instanced meshes: one geometry per model ----
  const sl = new THREE.InstancedMesh(streetlightGeo, streetlightMat, slMatrices.length);
  const tl = new THREE.InstancedMesh(trafficLightGeo, trafficLightMat, tlMatrices.length);
  for (let i = 0; i < slMatrices.length; i++) sl.setMatrixAt(i, slMatrices[i]);
  for (let i = 0; i < tlMatrices.length; i++) tl.setMatrixAt(i, tlMatrices[i]);
  sl.count = slMatrices.length;
  tl.count = tlMatrices.length;
  sl.frustumCulled = false;
  tl.frustumCulled = false;
  streetlightCount = slMatrices.length;
  trafficLightCount = tlMatrices.length;

  // ---- Verification: no pole/post inside a lane ----
  for (const p of slPoints) {
    if (inLane(p.x, p.z)) laneViolations++;
  }
  for (const p of tlPoints) {
    if (inLane(p.x, p.z)) laneViolations++;
  }

  group.add(sl);
  group.add(tl);

  console.log('[streetlights]',
    'streetlights:', streetlightCount,
    '| traffic lights:', trafficLightCount,
    '| lane violations:', laneViolations);

  return group;
}

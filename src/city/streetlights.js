// Step 3b part 1: streetlights and traffic light posts.
// All instanced, no instance scaling. Pole height ~6 m, arm reaches at most
// 1.5 m over the road and sits at least 5 m above it. Poles stand on the
// sidewalk, never in a lane, crossing or building. No real lights/glow yet.
//
// Streetlights: every 32 units on both sidewalks of every N-S and E-W road,
// including the bridge sidewalks across the river.
// Traffic lights: one post per approach at each intersection, on the left side
// of the approaching lane (driving on the left). Only approaches whose
// connecting road exists get a light (no lights facing missing roads).
//
// Logs instance counts and any lane violations (expect 0).

import * as THREE from 'three';
import { CITY } from '../config.js';

const SIDEWALK_Y = CITY.sidewalkY; // 0.17
const POLE_R = 0.2;
const POLE_H = 6;
const ARM_REACH = 1.5;
const ARM_HEIGHT = SIDEWALK_Y + 5; // ~5.17, underside >= 5 m above road

// Road cross-section (see roads.js): halfRoad 8, sidewalk width 3 at
// cx +/- sideOff, inner edge at cx +/- 5. Pole sits 0.2 m inside that edge.
const halfRoad = 8;
const sideOff = halfRoad - 1.5; // 6.5
const poleInset = 0.2;
const poleX = halfRoad - poleInset; // 5.3, pole centre offset from road centre

// Streetlight positions along the road: every 32 units, offset so none lands
// on an intersection centre (which is asphalt, not sidewalk).
const along = [];
for (let k = 0; k < 18; k++) along.push(-272 + 32 * k); // -272 .. 272

const poleGeo = new THREE.CylinderGeometry(POLE_R, POLE_R, POLE_H, 8);
const armGeo = new THREE.BoxGeometry(ARM_REACH, 0.3, 0.4);
const postGeo = new THREE.CylinderGeometry(POLE_R, POLE_R, POLE_H, 8);
const signalGeo = new THREE.BoxGeometry(0.35, 0.35, 0.2);

const poleMat = new THREE.MeshStandardMaterial({ color: 0x4a4a4a });
const armMat = new THREE.MeshStandardMaterial({ color: 0x353535 });
const postMat = new THREE.MeshStandardMaterial({ color: 0x353535 });
const signalMat = new THREE.MeshStandardMaterial({ color: 0x1f1f1f });

const tmpPos = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpEuler = new THREE.Euler();
const matrix = new THREE.Matrix4();
const lookAt = new THREE.Vector3();
const forward = new THREE.Vector3();

let streetlightCount = 0;
let trafficLightCount = 0;
let laneViolations = 0;

// Centres of the road grid: x and z = -288 + 96*i, i = 0..6.
const centres = [];
for (let i = 0; i < 7; i++) centres.push(CITY.roadCentre(i));
const isCentre = new Set(centres);

function addPole(arr, x, z, reachDirX, reachDirZ) {
  // Pole: base on sidewalk (y = SIDEWALK_Y), centred at height POLE_H/2.
  tmpPos.set(x, SIDEWALK_Y + POLE_H / 2, z);
  matrix.compose(tmpPos, tmpQuat.set(0, 0, 0, 1), new THREE.Vector3(1, 1, 1));
  arr.push(matrix.clone());

  // Arm at ARM_HEIGHT, reaching reachDir units toward the road.
  tmpPos.set(x + reachDirX * ARM_REACH / 2, ARM_HEIGHT, z + reachDirZ * ARM_REACH / 2);
  tmpEuler.set(0, 0, 0);
  tmpQuat.setFromEuler(tmpEuler);
  matrix.compose(tmpPos, tmpQuat, new THREE.Vector3(1, 1, 1));
  arr.push(matrix.clone());
}

function addTrafficLight(arrPosts, arrSignals, x, z, cx, cz) {
  tmpPos.set(x, SIDEWALK_Y + POLE_H / 2, z);
  tmpQuat.set(0, 0, 0, 1);
  matrix.compose(tmpPos, tmpQuat, new THREE.Vector3(1, 1, 1));
  arrPosts.push(matrix.clone());

  // Signal head at top of pole, facing the intersection centre.
  tmpPos.set(x, SIDEWALK_Y + POLE_H + 0.2, z);
  lookAt.set(cx - x, 0, cz - z).normalize();
  tmpQuat.setFromUnitVectors(new THREE.Vector3(0, 0, 1), lookAt);
  matrix.compose(tmpPos, tmpQuat, new THREE.Vector3(1, 1, 1));
  arrSignals.push(matrix.clone());
}

// Returns true if point (x,z) lies inside any carriageway lane.
function inLane(x, z) {
  for (const c of centres) {
    // N-S road at c: lanes are x in (c-5, c+5) on road segments.
    if (Math.abs(x - c) < 5 && Math.abs(z) <= 296) return true;
    // E-W road at c: lanes are z in (c-5, c+5) on road segments.
    if (Math.abs(z - c) < 5 && Math.abs(x) <= 296) return true;
  }
  return false;
}

export function createStreetlights() {
  const group = new THREE.Group();
  group.name = 'streetlights';

  const slMats = [];      // pairs: [poleMatrix, armMatrix] per streetlight
  const tlPostMats = [];
  const tlSignalMats = [];

  // ---- Streetlights on N-S roads (both sidewalks) ----
  for (const cx of centres) {
    // West sidewalk: pole at cx - poleX, arm reaches east (+x).
    for (const z of along) {
      addPole(slMats, cx - poleX, z, +1, 0);
    }
    // East sidewalk: pole at cx + poleX, arm reaches west (-x).
    for (const z of along) {
      addPole(slMats, cx + poleX, z, -1, 0);
    }
  }

  // ---- Streetlights on E-W roads (both sidewalks) ----
  for (const cz of centres) {
    // North sidewalk: pole at cz - poleX, arm reaches south (+z).
    for (const x of along) {
      addPole(slMats, x, cz - poleX, 0, +1);
    }
    // South sidewalk: pole at cz + poleX, arm reaches north (-z).
    for (const x of along) {
      addPole(slMats, x, cz + poleX, 0, -1);
    }
  }

  // ---- Traffic lights: one per existing approach, left side of lane ----
  // Corners of the intersection, on the corner sidewalk squares, outside the
  // 16x16 intersection asphalt. Signal faces the intersection centre.
  for (const cx of centres) {
    for (const cz of centres) {
      // North approach: traffic from the north heading south, left side = east.
      // Light on the east side at the north end -> NE corner, facing south.
      if (isCentre.has(cz - 96)) {
        addTrafficLight(tlPostMats, tlSignalMats, cx + 6.5, cz - 6.5, cx, cz);
      }
      // South approach: heading north, left side = west -> SW corner, facing north.
      if (isCentre.has(cz + 96)) {
        addTrafficLight(tlPostMats, tlSignalMats, cx - 6.5, cz + 6.5, cx, cz);
      }
      // West approach: heading east, left side = north -> NW corner, facing east.
      if (isCentre.has(cx - 96)) {
        addTrafficLight(tlPostMats, tlSignalMats, cx - 6.5, cz - 6.5, cx, cz);
      }
      // East approach: heading west, left side = south -> SE corner, facing west.
      if (isCentre.has(cx + 96)) {
        addTrafficLight(tlPostMats, tlSignalMats, cx + 6.5, cz + 6.5, cx, cz);
      }
    }
  }

  // ---- Build InstancedMeshes ----
  const slPoles = new THREE.InstancedMesh(poleGeo, poleMat, slMats.length / 2);
  const slArms = new THREE.InstancedMesh(armGeo, armMat, slMats.length / 2);
  for (let i = 0; i < slMats.length; i += 2) {
    slPoles.setMatrixAt(i / 2, slMats[i]);
    slArms.setMatrixAt(i / 2, slMats[i + 1]);
  }
  slPoles.count = slMats.length / 2;
  slArms.count = slMats.length / 2;
  streetlightCount = slMats.length / 2;

  const tlPosts = new THREE.InstancedMesh(postGeo, postMat, tlPostMats.length);
  const tlSignals = new THREE.InstancedMesh(signalGeo, signalMat, tlSignalMats.length);
  for (let i = 0; i < tlPostMats.length; i++) {
    tlPosts.setMatrixAt(i, tlPostMats[i]);
    tlSignals.setMatrixAt(i, tlSignalMats[i]);
  }
  tlPosts.count = tlPostMats.length;
  tlSignals.count = tlSignalMats.length;
  trafficLightCount = tlPostMats.length;

  // ---- Verification: no pole/post inside a lane ----
  // Streetlight pole positions are the even entries of slMats.
  for (let i = 0; i < slMats.length; i += 2) {
    const m = slMats[i];
    if (inLane(m.elements[12], m.elements[14])) laneViolations++;
  }
  for (let i = 0; i < tlPostMats.length; i++) {
    const m = tlPostMats[i];
    if (inLane(m.elements[12], m.elements[14])) laneViolations++;
  }

  group.add(slPoles);
  group.add(slArms);
  group.add(tlPosts);
  group.add(tlSignals);

  console.log('[streetlights]',
    'streetlights:', streetlightCount,
    '| traffic lights:', trafficLightCount,
    '| lane violations:', laneViolations);

  return group;
}

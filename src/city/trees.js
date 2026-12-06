// Step 3b part 2: street trees on the sidewalks of R and C blocks.
// One InstancedMesh for trunks and one for foliage. Foliage colour is kept in
// instanceColor so it can be changed later (step 6 seasons). Each instance gets
// its own matrix (a fresh Matrix4, never a reused object).
// Nothing is placed in a lane, on a bridge, within 14 m of an intersection,
// along a river bank road, or within 3 m of a pole.

import * as THREE from 'three';
import { CITY } from '../config.js';

const SIDEWALK_Y = CITY.sidewalkY;   // 0.17
const SIDE_OFF = 6.5;                // middle of the 3 m sidewalk
const POLE_X = CITY.halfRoad - 0.2;  // 7.8, pole near the outer edge of the sidewalk
const EVERY = 16;                    // tree spacing along the road
const OFFSET = 8;                    // offset from streetlight positions
const INTERSECTION_MIN = 14;
const POLE_MIN = 3;

const centres = [];
for (let i = 0; i <= CITY.blocks; i++) centres.push(CITY.roadCentre(i));

// Streetlight positions along a road (same placement as streetlights.js).
const streetAlong = [];
for (let p = CITY.roadCentre(0) + 16; p <= CITY.halfCity - 24; p += 32) {
  streetAlong.push(p);
}

// Tree positions along a road: every 16, offset 8 from streetlights.
const treeAlong = [];
for (let p = streetAlong[0] - OFFSET; p <= streetAlong[streetAlong.length - 1] + OFFSET; p += EVERY) {
  treeAlong.push(p);
}

export function blockIndex(coord) { return Math.round((coord + 336) / 96); }

export function inLane(x, z) {
  for (const c of centres) {
    if (Math.abs(x - c) < 5 && Math.abs(z) <= CITY.halfCity) return true;
    if (Math.abs(z - c) < 5 && Math.abs(x) <= CITY.halfCity) return true;
  }
  return false;
}

export function nearIntersection(x, z) {
  for (const cx of centres) {
    for (const cz of centres) {
      if (Math.hypot(x - cx, z - cz) < INTERSECTION_MIN) return true;
    }
  }
  return false;
}

// Every pole position (streetlights + traffic light posts) for the 3 m check.
export const poles = [];
for (const cx of centres) {
  for (const z of streetAlong) {
    poles.push({ x: cx - POLE_X, z });
    poles.push({ x: cx + POLE_X, z });
  }
  for (const cz of centres) {
    for (const x of streetAlong) {
      poles.push({ x, z: cz - POLE_X });
      poles.push({ x, z: cz + POLE_X });
    }
  }
}
const pitch = CITY.blockSize + CITY.roadWidth;
for (const cx of centres) {
  for (const cz of centres) {
    poles.push({ x: cx + 6.5, z: cz - 6.5 });
    poles.push({ x: cx - 6.5, z: cz + 6.5 });
    poles.push({ x: cx - 6.5, z: cz - 6.5 });
    poles.push({ x: cx + 6.5, z: cz + 6.5 });
  }
}

export function nearPole(x, z) {
  for (const p of poles) {
    if (Math.hypot(x - p.x, z - p.z) < POLE_MIN) return true;
  }
  return false;
}

export function freshMatrix(x, y, z) {
  return new THREE.Matrix4().makeTranslation(x, y, z);
}

function okTree(x, z) {
  if (inLane(x, z)) return false;
  if (nearIntersection(x, z)) return false;
  if (nearPole(x, z)) return false;
  if (z >= CITY.riverZ0 && z <= CITY.riverZ1) return false; // on a bridge
  return true;
}

export function createTrees() {
  const group = new THREE.Group();
  group.name = 'trees';

  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.25, 4, 8);
  const foliageGeo = new THREE.ConeGeometry(1.6, 4.5, 8);

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4a3a, roughness: 0.9, metalness: 0 });
  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0x5c7a3d, roughness: 0.9, metalness: 0, vertexColors: true,
  });

  const trunkMatrices = [];
  const foliageMatrices = [];
  const foliageColors = [];

  let placed = 0;
  const skipped = { lane: 0, intersection: 0, pole: 0, bridge: 0, district: 0, bounds: 0 };
  const map = CITY.map;

  const consider = (x, z, district) => {
    if (district !== 'R' && district !== 'C') { skipped.district++; return; }
    if (inLane(x, z)) { skipped.lane++; return; }
    if (nearIntersection(x, z)) { skipped.intersection++; return; }
    if (nearPole(x, z)) { skipped.pole++; return; }
    if (z >= CITY.riverZ0 && z <= CITY.riverZ1) { skipped.bridge++; return; }
    trunkMatrices.push(freshMatrix(x, SIDEWALK_Y + 2, z));
    foliageMatrices.push(freshMatrix(x, SIDEWALK_Y + 4 + 2.25, z));
    foliageColors.push(0x5c7a3d);
    placed++;
  };

  // ---- N-S roads ----
  for (const cx of centres) {
    const i = (cx + 384) / 96;
    const sides = [
      { x: cx - SIDE_OFF, col: i - 1 }, // west sidewalk -> block to the west
      { x: cx + SIDE_OFF, col: i },     // east sidewalk -> block to the east
    ];
    for (const { x, col } of sides) {
      if (col < 0 || col >= CITY.blocks) continue;
      for (const z of treeAlong) {
        const j = blockIndex(z);
        if (j < 0 || j >= CITY.blocks) { skipped.bounds++; continue; }
        consider(x, z, map[j][col]);
      }
    }
  }

  // ---- E-W roads (skip the two river bank roads) ----
  for (const cz of centres) {
    if (cz === CITY.roadCentre(4) || cz === CITY.roadCentre(5)) continue; // z = 0 and z = 96
    const i = (cz + 384) / 96;
    const sides = [
      { z: cz - SIDE_OFF, row: i - 1 }, // north sidewalk -> block to the north
      { z: cz + SIDE_OFF, row: i },     // south sidewalk -> block to the south
    ];
    for (const { z, row } of sides) {
      if (row < 0 || row >= CITY.blocks) continue;
      for (const x of treeAlong) {
        const j = blockIndex(x);
        if (j < 0 || j >= CITY.blocks) { skipped.bounds++; continue; }
        consider(x, z, map[row][j]);
      }
    }
  }

  const trunkIM = new THREE.InstancedMesh(trunkGeo, trunkMat, trunkMatrices.length);
  const foliageIM = new THREE.InstancedMesh(foliageGeo, foliageMat, foliageMatrices.length);
  for (let i = 0; i < trunkMatrices.length; i++) {
    trunkIM.setMatrixAt(i, trunkMatrices[i]);
    foliageIM.setMatrixAt(i, foliageMatrices[i]);
    foliageIM.setColorAt(i, new THREE.Color(foliageColors[i]));
  }
  trunkIM.instanceMatrix.needsUpdate = true;
  foliageIM.instanceMatrix.needsUpdate = true;
  foliageIM.instanceColor.needsUpdate = true;
  trunkIM.castShadow = true;
  trunkIM.receiveShadow = true;
  foliageIM.castShadow = true;
  foliageIM.receiveShadow = true;

  group.add(trunkIM);
  group.add(foliageIM);

  group.userData.foliageIM = foliageIM;
  group.userData.foliageColor = 0x5c7a3d;

  const triPerTree = trunkGeo.attributes.position.count / 3 + foliageGeo.attributes.position.count / 3;
  console.log('[trees] placed:', placed,
    '| skipped lane:', skipped.lane,
    '| intersection:', skipped.intersection,
    '| pole:', skipped.pole,
    '| bridge:', skipped.bridge,
    '| district:', skipped.district,
    '| bounds:', skipped.bounds,
    '| draw calls:', 2,
    '| triangles:', Math.round(triPerTree * placed));

  return group;
}

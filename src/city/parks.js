// Step 3b part 3: park blocks (P in the map).
// Grass floor, a width-3 main crossing path plus a width-3 ring path inside
// the edge, one pond per park, 25-40 instanced trees per park (seeded random,
// never on paths or pond), instanced benches along paths. Everything inside
// the block with a 2-unit margin. Overlaps with paths/pond are checked and
// counts reported.
//
// Nothing here touches buildings, roads, street trees, lighting, sky or UI.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY, COLOUR, rand } from '../config.js';

const MARGIN = 2;                    // everything stays inside with a 2-unit margin
const INSIDE = CITY.blockHalf - MARGIN; // 38, inside edge of each block
const PATH_W = 3;
const PATH_HALF = PATH_W / 2;        // 1.5
const GRASS_Y = 0;
const PATH_Y = 0.02;                 // just above grass, flush with pond
const POND_Y = CITY.pondWaterY;      // 0.02, kept in config for step 6 ice
const POND_RADIUS = 5.5;
const POND_EDGE_W = 0.35;
const TREE_MIN = 25;
const TREE_MAX = 40;
const TREE_SEP = 4.5;                // min separation between trees
const BENCH_EVERY = 22;              // bench spacing along paths
const BENCH_Y = PATH_Y;

const trans = new THREE.Matrix4();
const rotY = new THREE.Matrix4();
const matrix = new THREE.Matrix4();

// Park block centres derived from the map (the four P blocks).
function parkCentres() {
  const out = [];
  for (let j = 0; j < CITY.blocks; j++) {
    for (let i = 0; i < CITY.blocks; i++) {
      if (CITY.map[j][i] === 'P') {
        out.push({ cx: CITY.blockCentre(i), cz: CITY.blockCentre(j) });
      }
    }
  }
  return out;
}

// True if (x,z) lies on the main crossing path or the ring path.
function inPath(x, z, cx, cz) {
  // main crossing path (east-west through the block centre), width 3
  if (Math.abs(z - cz) <= PATH_HALF && Math.abs(x - cx) <= INSIDE) return true;
  // ring path: outer 3 m of the inside area
  const rInner = INSIDE - PATH_W; // 35
  if (Math.abs(x - cx) <= INSIDE && Math.abs(z - cz) >= rInner && Math.abs(z - cz) <= INSIDE) return true;
  if (Math.abs(z - cz) <= INSIDE && Math.abs(x - cx) >= rInner && Math.abs(x - cx) <= INSIDE) return true;
  return false;
}

// True if (x,z) is inside the park pond.
function inPond(x, z, cx, cz, px, pz) {
  return Math.hypot(x - (cx + px), z - (cz + pz)) <= POND_RADIUS;
}

// Translate (and optionally rotate) a geometry, colour every vertex `hex`.
function part(geometry, hex, x = 0, y = 0, z = 0, rotX = 0) {
  geometry = geometry.clone();
  geometry.translate(x, y, z);
  if (rotX) geometry.applyMatrix4(new THREE.Matrix4().makeRotationX(rotX));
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

// InstancedMesh helper: fresh matrix per instance (position + y rotation).
function instanced(geo, mat, matrices) {
  const im = new THREE.InstancedMesh(geo, mat, matrices.length);
  for (let i = 0; i < matrices.length; i++) im.setMatrixAt(i, matrices[i]);
  im.count = matrices.length;
  im.instanceMatrix.needsUpdate = true;
  im.frustumCulled = false;
  im.castShadow = true;
  im.receiveShadow = true;
  return im;
}

// ---- bench geometry (canonical: seat length along +X, front faces +Z) ----
const benchGeo = mergeGeometries([
  part(new THREE.BoxGeometry(1.4, 0.45, 0.5), COLOUR.benchSeat, 0, 0.225, 0),      // seat
  part(new THREE.BoxGeometry(1.4, 0.8, 0.08), COLOUR.bench, 0, 0.625, -0.29),      // backrest
  part(new THREE.BoxGeometry(0.1, 0.45, 0.1), COLOUR.bench, -0.65, 0.225, 0.2),    // leg
  part(new THREE.BoxGeometry(0.1, 0.45, 0.1), COLOUR.bench, 0.65, 0.225, 0.2),     // leg
  part(new THREE.BoxGeometry(0.1, 0.45, 0.1), COLOUR.bench, -0.65, 0.225, -0.2),   // leg
  part(new THREE.BoxGeometry(0.1, 0.45, 0.1), COLOUR.bench, 0.65, 0.225, -0.2),    // leg
]);
const benchMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  color: 0xffffff,
  roughness: 0.8,
  metalness: 0.1,
});

// ---- build -----------------------------------------------------------------

export function createParks() {
  const group = new THREE.Group();
  group.name = 'parks';

  const centres = parkCentres();
  let treeCount = 0;
  let benchCount = 0;
  let skippedPath = 0;
  let skippedPond = 0;

  const grassParts = [];
  const pathParts = [];

  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.25, 3.5, 8);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4a3a, roughness: 0.9, metalness: 0 });
  const foliageGeo = new THREE.SphereGeometry(1, 16, 12);
  const foliageMat = new THREE.MeshStandardMaterial({ color: 0x5c7a3d, roughness: 0.9, metalness: 0 });

  const trunkMatrices = [];
  const trunkScales = [];
  const foliageMatrices = [];
  const foliageScales = [];
  const benchMatrices = [];

  const waterGeo = new THREE.CircleGeometry(POND_RADIUS, 32);
  const waterMat = new THREE.MeshStandardMaterial({
    color: COLOUR.pond, roughness: 0.15, metalness: 0.1,
  });
  const edgeGeo = new THREE.RingGeometry(POND_RADIUS, POND_RADIUS + POND_EDGE_W, 32);
  const edgeMat = new THREE.MeshStandardMaterial({
    color: COLOUR.pondEdge, roughness: 0.9, metalness: 0,
  });

  for (const { cx, cz } of centres) {
    // ---- grass floor: whole inside area ----
    grassParts.push(part(new THREE.PlaneGeometry(INSIDE * 2, INSIDE * 2),
      COLOUR.grass, cx, GRASS_Y, cz, -Math.PI / 2));

    // ---- paths ----
    // main crossing path (east-west through centre)
    pathParts.push(part(new THREE.PlaneGeometry(INSIDE * 2, PATH_W),
      COLOUR.grassPath, cx, PATH_Y, cz, -Math.PI / 2));
    // ring path: four strips at the inside edge
    const rInner = INSIDE - PATH_W; // 35
    const rMid = (INSIDE + rInner) / 2; // 36.5
    pathParts.push(part(new THREE.PlaneGeometry(INSIDE * 2, PATH_W),
      COLOUR.grassPath, cx, PATH_Y, cz + rMid, -Math.PI / 2));     // north
    pathParts.push(part(new THREE.PlaneGeometry(INSIDE * 2, PATH_W),
      COLOUR.grassPath, cx, PATH_Y, cz - rMid, -Math.PI / 2));     // south
    pathParts.push(part(new THREE.PlaneGeometry(PATH_W, INSIDE * 2),
      COLOUR.grassPath, cx + rMid, PATH_Y, cz, 0));                // east
    pathParts.push(part(new THREE.PlaneGeometry(PATH_W, INSIDE * 2),
      COLOUR.grassPath, cx - rMid, PATH_Y, cz, 0));                // west

    // ---- pond: randomised in a corner quadrant, never on the main path ----
    const signX = rand() < 0.5 ? -1 : 1;
    const signZ = rand() < 0.5 ? -1 : 1;
    const px = signX * (10 + rand() * 18); // 10..28
    const pz = signZ * (10 + rand() * 18); // 10..28
    const pondX = cx + px;
    const pondZ = cz + pz;

    const water = new THREE.Mesh(waterGeo, waterMat);
    water.rotation.x = -Math.PI / 2;
    water.position.set(pondX, POND_Y, pondZ);
    group.add(water);
    const edge = new THREE.Mesh(edgeGeo, edgeMat);
    edge.rotation.x = -Math.PI / 2;
    edge.position.set(pondX, POND_Y + 0.015, pondZ);
    group.add(edge);

    // ---- trees: 25-40 per park, never on paths or pond ----
    const target = TREE_MIN + Math.floor(rand() * (TREE_MAX - TREE_MIN + 1));
    const placed = [];
    let attempts = 0;
    while (placed.length < target && attempts < 600) {
      attempts++;
      const x = cx - INSIDE + rand() * (INSIDE * 2);
      const z = cz - INSIDE + rand() * (INSIDE * 2);
      if (inPath(x, z, cx, cz)) { skippedPath++; continue; }
      if (inPond(x, z, cx, cz, px, pz)) { skippedPond++; continue; }
      let tooClose = false;
      for (const p of placed) {
        if (Math.hypot(x - p.x, z - p.z) < TREE_SEP) { tooClose = true; break; }
      }
      if (tooClose) continue;
      placed.push({ x, z });

      const size = 0.7 + rand() * 1.1; // 0.7..1.8
      const trunkH = 3.0 + rand() * 1.5;
      trunkMatrices.push(new THREE.Matrix4().makeTranslation(x, PATH_Y + trunkH / 2, z));
      trunkScales.push(size);
      foliageMatrices.push(
        new THREE.Matrix4().makeTranslation(x, PATH_Y + trunkH + 1.2 * size, z)
      );
      foliageScales.push(1.2 * size);
      treeCount++;
    }

    // ---- benches along the paths ----
    const benchPoints = [];
    // main crossing path
    for (let x = cx - INSIDE + PATH_W; x <= cx + INSIDE - PATH_W; x += BENCH_EVERY) {
      benchPoints.push({ x, z: cz, dx: cx - x, dz: cz - cz });
    }
    // ring strips
    const ringSegments = [
      { x0: cx - INSIDE, x1: cx + INSIDE, z: cz + rMid, dir: 'x' },   // north
      { x0: cx - INSIDE, x1: cx + INSIDE, z: cz - rMid, dir: 'x' },   // south
      { z0: cz - INSIDE, z1: cz + INSIDE, x: cx + rMid, dir: 'z' },   // east
      { z0: cz - INSIDE, z1: cz + INSIDE, x: cx - rMid, dir: 'z' },   // west
    ];
    for (const seg of ringSegments) {
      if (seg.dir === 'x') {
        for (let x = seg.x0 + PATH_W; x <= seg.x1 - PATH_W; x += BENCH_EVERY) {
          benchPoints.push({ x, z: seg.z, dx: cx - x, dz: cz - seg.z });
        }
      } else {
        for (let z = seg.z0 + PATH_W; z <= seg.z1 - PATH_W; z += BENCH_EVERY) {
          benchPoints.push({ x: seg.x, z, dx: cx - seg.x, dz: cz - z });
        }
      }
    }
    // dedupe bench points that are too close
    const unique = [];
    for (const p of benchPoints) {
      let dup = false;
      for (const u of unique) {
        if (Math.hypot(p.x - u.x, p.z - u.z) < 2) { dup = true; break; }
      }
      if (!dup) unique.push(p);
    }
    for (const p of unique) {
      // face the bench toward the park centre
      const theta = Math.atan2(p.dx, p.dz);
      trans.makeTranslation(p.x, BENCH_Y, p.z);
      rotY.makeRotationY(theta);
      matrix.copy(trans).multiply(rotY);
      benchMatrices.push(matrix.clone());
      benchCount++;
    }
  }

  // ---- meshes ----
  const grassGeo = mergeGeometries(grassParts);
  const grassMat = new THREE.MeshStandardMaterial({
    vertexColors: true, color: 0xffffff, roughness: 0.95, metalness: 0,
  });
  const grassIM = new THREE.Mesh(grassGeo, grassMat);
  grassIM.receiveShadow = true;
  group.add(grassIM);

  const pathGeo = mergeGeometries(pathParts);
  const pathMat = new THREE.MeshStandardMaterial({
    vertexColors: true, color: 0xffffff, roughness: 0.85, metalness: 0,
  });
  const pathIM = new THREE.Mesh(pathGeo, pathMat);
  pathIM.receiveShadow = true;
  group.add(pathIM);

  // apply per-instance scale to trees
  for (let i = 0; i < trunkMatrices.length; i++) {
    trunkMatrices[i].scale(new THREE.Vector3(1, trunkScales[i], 1));
  }
  for (let i = 0; i < foliageMatrices.length; i++) {
    foliageMatrices[i].scale(new THREE.Vector3(foliageScales[i], foliageScales[i], foliageScales[i]));
  }
  const trunkIM = instanced(trunkGeo, trunkMat, trunkMatrices);
  const foliageIM = instanced(foliageGeo, foliageMat, foliageMatrices);
  group.add(trunkIM);
  group.add(foliageIM);

  const benchIM = instanced(benchGeo, benchMat, benchMatrices);
  group.add(benchIM);

  console.log('[parks]',
    'blocks:', centres.length,
    '| trees:', treeCount,
    '| benches:', benchCount,
    '| skipped path:', skippedPath,
    '| skipped pond:', skippedPond,
    '| draw calls:', group.children.length);

  return group;
}

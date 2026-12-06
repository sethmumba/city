// Step 3b part 3 (bug-fix pass): park blocks (P in the map).
// Grass floor, flat path boxes, one oval pond per park, 25-40 instanced trees
// per park (seeded random, never on paths or pond), instanced benches beside
// the paths facing them. Everything inside the block with a 2-unit margin.
//
// Cause of the tall-slab bug: the east/west ring strips used
// PlaneGeometry(PATH_W, INSIDE*2) with no X rotation, so each 76 m long plane
// stood vertical in the XY plane instead of lying flat on the ground. Fixed by
// building all paths as flat BoxGeometry boxes (0.05 high at y = 0.06).
//
// Nothing here touches buildings, roads, street trees, lighting, sky or UI.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY, COLOUR, rand } from '../config.js';

const MARGIN = 2;                    // everything inside a 2-unit margin
const INSIDE = CITY.blockHalf - MARGIN; // 38
const PATH_W = 3;
const PATH_HALF = PATH_W / 2;        // 1.5
const PATH_Y = 0.06;                 // path bottom sits on the grass
const PATH_H = 0.05;
const PATH_C = 0xc9b88f;             // path colour
const GRASS_Y = 0;
const RING = CITY.blockHalf - 6;     // ring path centreline, 6 inside edge
const RING_HALF = PATH_W / 2;
const POND_Y = CITY.pondWaterY;      // 0.02, kept in config for step 6 ice
const POND_W = 14, POND_D = 10;      // oval pond size
const POND_EDGE = 0.6;               // stone edge ring width around pond
const TARGET_MIN = 25, TARGET_MAX = 40;
const TREE_SEP = 4.5;
const BENCH_EVERY = 20;
const BENCH_OFF = 5;                 // bench offset beside a path

const trans = new THREE.Matrix4();
const rotY = new THREE.Matrix4();
const matrix = new THREE.Matrix4();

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

function inPath(x, z, cx, cz) {
  if (Math.abs(x - cx) <= PATH_HALF && Math.abs(z - cz) <= INSIDE) return true;
  if (Math.abs(z - cz) <= PATH_HALF && Math.abs(x - cx) <= INSIDE) return true;
  const r0 = RING - RING_HALF, r1 = RING + RING_HALF;
  if (Math.abs(z - cz) >= r0 && Math.abs(z - cz) <= r1 && Math.abs(x - cx) <= INSIDE) return true;
  if (Math.abs(x - cx) >= r0 && Math.abs(x - cx) <= r1 && Math.abs(z - cz) <= INSIDE) return true;
  return false;
}

function inPond(x, z, px, pz) {
  return ((x - px) / (POND_W / 2)) ** 2 + ((z - pz) / (POND_D / 2)) ** 2 <= 1;
}

function part(geometry, hex, x = 0, y = 0, z = 0, rotX = 0) {
  geometry = geometry.clone();
  geometry.translate(x, y, z);
  if (rotX) geometry.applyMatrix4(new THREE.Matrix4().makeRotationX(rotX));
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color(hex);
  for (let i = 0; i < colors.length; i += 3) {
    colors[i] = c.r; colors[i + 1] = c.g; colors[i + 2] = c.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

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

// bench: seat along +X, front faces +Z
const benchGeo = mergeGeometries([
  part(new THREE.BoxGeometry(1.4, 0.45, 0.5), 0x8a7a60, 0, 0.225, 0),
  part(new THREE.BoxGeometry(1.4, 0.8, 0.08), 0x6b5a4a, 0, 0.625, -0.29),
  part(new THREE.BoxGeometry(0.1, 0.45, 0.1), 0x6b5a4a, -0.65, 0.225, 0.2),
  part(new THREE.BoxGeometry(0.1, 0.45, 0.1), 0x6b5a4a, 0.65, 0.225, 0.2),
  part(new THREE.BoxGeometry(0.1, 0.45, 0.1), 0x6b5a4a, -0.65, 0.225, -0.2),
  part(new THREE.BoxGeometry(0.1, 0.45, 0.1), 0x6b5a4a, 0.65, 0.225, -0.2),
]);
const benchMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.8, metalness: 0.1 });

export function createParks() {
  const group = new THREE.Group();
  group.name = 'parks';

  const centres = parkCentres();
  let treeCount = 0, benchCount = 0;

  const grassParts = [], pathParts = [];
  const trunkMatrices = [], trunkScales = [], foliageMatrices = [], foliageScales = [], benchMatrices = [];

  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.25, 3.5, 8);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4a3a, roughness: 0.9, metalness: 0 });
  const foliageGeo = new THREE.SphereGeometry(1, 14, 10);
  const foliageMat = new THREE.MeshStandardMaterial({ color: 0x5c7a3d, roughness: 0.9, metalness: 0 });

  const pondEdgeGeo = new THREE.CircleGeometry(1, 32);
  const pondWaterGeo = new THREE.CircleGeometry(1, 32);
  const pondEdgeMat = new THREE.MeshStandardMaterial({ color: COLOUR.pondEdge, roughness: 0.9, metalness: 0 });
  const pondWaterMat = new THREE.MeshStandardMaterial({ color: COLOUR.pond, roughness: 0.15, metalness: 0.1 });

  const half = INSIDE;

  for (const { cx, cz } of centres) {
    // ---- grass floor ----
    grassParts.push(part(new THREE.PlaneGeometry(half * 2, half * 2), COLOUR.grass, cx, GRASS_Y, cz, -Math.PI / 2));

    // ---- flat path boxes (bottom at y = 0.06, height 0.05) ----
    const cy = PATH_Y + PATH_H / 2; // 0.085
    // two main crossing paths (N-S and E-W)
    pathParts.push(part(new THREE.BoxGeometry(PATH_W, PATH_H, half * 2), PATH_C, cx, cy, cz));
    pathParts.push(part(new THREE.BoxGeometry(half * 2, PATH_H, PATH_W), PATH_C, cx, cy, cz));
    // ring path: four sides, cut gaps where the N-S main path crosses
    const sides = [
      [cx, cz + RING, half * 2 - 2 * PATH_W, PATH_W, 0],   // north
      [cx, cz - RING, half * 2 - 2 * PATH_W, PATH_W, 0],   // south
      [cx + RING, cz, PATH_W, half * 2 - 2 * PATH_W, -Math.PI / 2], // east
      [cx - RING, cz, PATH_W, half * 2 - 2 * PATH_W, -Math.PI / 2], // west
    ];
    for (const [x, z, w, d, rx] of sides) {
      pathParts.push(part(new THREE.BoxGeometry(w, PATH_H, d), PATH_C, x, cy, z, rx));
    }

    // ---- oval pond, corner placement away from paths ----
    const signX = rand() < 0.5 ? -1 : 1, signZ = rand() < 0.5 ? -1 : 1;
    const px = signX * (16 + rand() * 10), pz = signZ * (16 + rand() * 10);

    const edge = new THREE.Mesh(pondEdgeGeo, pondEdgeMat);
    edge.rotation.x = -Math.PI / 2;
    edge.scale.set((POND_W / 2 + POND_EDGE), 1, (POND_D / 2 + POND_EDGE));
    edge.position.set(cx + px, POND_Y + 0.01, cz + pz);
    group.add(edge);
    const water = new THREE.Mesh(pondWaterGeo, pondWaterMat);
    water.rotation.x = -Math.PI / 2;
    water.scale.set(POND_W / 2, 1, POND_D / 2);
    water.position.set(cx + px, POND_Y + 0.02, cz + pz);
    group.add(water);

    // ---- trees: cluster near pond, line the paths, open lawn in the middle ----
    const target = TARGET_MIN + Math.floor(rand() * (TARGET_MAX - TARGET_MIN + 1));
    const placed = [];
    let attempts = 0;

    const tryPlace = (x, z) => {
      if (inPath(x, z, cx, cz)) return false;
      if (inPond(x, z, px, pz)) return false;
      for (const p of placed) if (Math.hypot(x - p.x, z - p.z) < TREE_SEP) return false;
      placed.push({ x, z });
      return true;
    };

    // cluster near pond (about a third)
    const pondN = Math.floor(target / 3);
    while (placed.length < pondN && attempts < 400) {
      attempts++;
      const a = rand() * Math.PI * 2, r = rand() * 8;
      tryPlace(cx + px + Math.cos(a) * r, cz + pz + Math.sin(a) * r);
    }
    // line the two main paths (about a quarter), just beside them
    const pathN = pondN + Math.floor(target / 4);
    const pathLines = [
      { fixed: cx - PATH_W / 2 - BENCH_OFF, axis: 'z' }, { fixed: cx + PATH_W / 2 + BENCH_OFF, axis: 'z' },
      { fixed: cz - PATH_W / 2 - BENCH_OFF, axis: 'x' }, { fixed: cz + PATH_W / 2 + BENCH_OFF, axis: 'x' },
    ];
    while (placed.length < pathN && attempts < 700) {
      attempts++;
      const ln = pathLines[Math.floor(rand() * pathLines.length)];
      const t = -half + PATH_W + rand() * (half * 2 - 2 * PATH_W);
      const x = ln.axis === 'x' ? ln.fixed : t;
      const z = ln.axis === 'z' ? ln.fixed : t;
      tryPlace(x, z);
    }
    // rest on open lawn
    while (placed.length < target && attempts < 900) {
      attempts++;
      tryPlace(cx - half + rand() * (half * 2), cz - half + rand() * (half * 2));
    }

    for (const p of placed) {
      const size = 0.7 + rand() * 1.1;
      const trunkH = 3.0 + rand() * 1.5;
      trunkMatrices.push(new THREE.Matrix4().makeTranslation(p.x, PATH_Y + trunkH / 2, p.z));
      trunkScales.push(size);
      foliageMatrices.push(new THREE.Matrix4().makeTranslation(p.x, PATH_Y + trunkH + 1.2 * size, p.z));
      foliageScales.push(1.2 * size);
      treeCount++;
    }

    // ---- benches beside the paths, facing them ----
    const benchPoints = [];
    const pathAxis = [
      { x: cx - PATH_W / 2 - BENCH_OFF, z0: -half + PATH_W, z1: half - PATH_W, dir: 'z', face: -1 },
      { x: cx + PATH_W / 2 + BENCH_OFF, z0: -half + PATH_W, z1: half - PATH_W, dir: 'z', face: 1 },
      { z: cz - PATH_W / 2 - BENCH_OFF, x0: -half + PATH_W, x1: half - PATH_W, dir: 'x', face: -1 },
      { z: cz + PATH_W / 2 + BENCH_OFF, x0: -half + PATH_W, x1: half - PATH_W, dir: 'x', face: 1 },
    ];
    for (const b of pathAxis) {
      const start = b.dir === 'z' ? b.z0 : b.x0;
      const end = b.dir === 'z' ? b.z1 : b.x1;
      for (let t = start + BENCH_EVERY / 2; t <= end; t += BENCH_EVERY) {
        const x = b.dir === 'z' ? b.x : t;
        const z = b.dir === 'z' ? t : b.z;
        benchPoints.push({ x, z, face: b.face });
      }
    }
    // dedupe
    const uniq = [];
    for (const p of benchPoints) {
      let dup = false;
      for (const u of uniq) if (Math.hypot(p.x - u.x, p.z - u.z) < 2) { dup = true; break; }
      if (!dup) uniq.push(p);
    }
    for (const p of uniq) {
      // bench front (+Z) should look toward the path centre; face = +/-1 along its offset axis
      let theta;
      if (Math.abs(p.x - cx) > Math.abs(p.z - cz)) { // beside N-S path, face along X
        theta = p.x < cx ? Math.PI / 2 : -Math.PI / 2;
      } else { // beside E-W path, face along Z
        theta = p.z < cz ? 0 : Math.PI;
      }
      trans.makeTranslation(p.x, PATH_Y, p.z);
      rotY.makeRotationY(theta);
      matrix.copy(trans).multiply(rotY);
      benchMatrices.push(matrix.clone());
      benchCount++;
    }
  }

  // ---- meshes ----
  const grassGeo = mergeGeometries(grassParts);
  const grassMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.95, metalness: 0 });
  const grassIM = new THREE.Mesh(grassGeo, grassMat);
  grassIM.receiveShadow = true;
  group.add(grassIM);

  const pathGeo = mergeGeometries(pathParts);
  const pathMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.85, metalness: 0 });
  const pathIM = new THREE.Mesh(pathGeo, pathMat);
  pathIM.receiveShadow = true;
  group.add(pathIM);

  for (let i = 0; i < trunkMatrices.length; i++) trunkMatrices[i].scale(new THREE.Vector3(1, trunkScales[i], 1));
  for (let i = 0; i < foliageMatrices.length; i++) foliageMatrices[i].scale(new THREE.Vector3(foliageScales[i], foliageScales[i], foliageScales[i]));
  group.add(instanced(trunkGeo, trunkMat, trunkMatrices));
  group.add(instanced(foliageGeo, foliageMat, foliageMatrices));
  group.add(instanced(benchGeo, benchMat, benchMatrices));

  console.log('[parks]',
    'blocks:', centres.length,
    '| trees:', treeCount,
    '| benches:', benchCount,
    '| draw calls:', group.children.length);

  return group;
}

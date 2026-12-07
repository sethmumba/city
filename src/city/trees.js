// Street trees on the sidewalks of R and C blocks - realism pass 2.
//
// Same placement rules, same exports and same userData as before, so nothing that
// imports this file needs to change. Still 3 draw calls for all street trees.
//
// New in pass 2:
//  * Trunks have vertex-colour bark (dark base, lighter up top, vertical streaks) and
//    three forking branches that run up into the crown, so the crown no longer floats
//    on a bare stick.
//  * Crown is 6 lumpier blobs at a higher subdivision, plus a ragged, leafy silhouette:
//    the foliage shader discards noise-based fragments, mostly near the edges, so the
//    outline looks like clustered leaves instead of smooth balls. The effect fades out
//    with distance to avoid shimmer.
//  * Fake light transmission: leaves glow slightly at grazing angles (rim light).
//  * Per-tree hue jitter on top of the brightness variation (still driven by
//    setFoliageColor, so seasons keep working).
//  * Tree pits now have a stone curb ring around a bevelled soil bed.
//  * Wind: slow sway plus a faster flutter, as before.
//
// Optional API (unchanged):
//   treesGroup.userData.update(elapsedSeconds)   // animate wind
//   treesGroup.userData.setFoliageColor(0xd98a2b) // recolour for seasons
//
// Set CAST_SHADOWS = true to let tree crowns shadow the ground. Note the shadow pass
// does not use the ragged-edge shader, so crowns cast solid blob shadows.

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY } from '../config.js';

const SIDEWALK_Y = CITY.sidewalkY;   // 0.17
const SIDE_OFF = 6.5;                // middle of the 3 m sidewalk
const POLE_X = CITY.halfRoad - 0.2;  // 7.8, pole near the outer edge of the sidewalk
const EVERY = 16;                    // tree spacing along the road
const OFFSET = 8;                    // offset from streetlight positions
const INTERSECTION_MIN = 14;
const POLE_MIN = 3;
const BASE_FOLIAGE = 0x5c7a3d;
const CAST_SHADOWS = false;
const TRUNK_REF = 4;                 // typical trunk height, used to shape branches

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

// ---------------------------------------------------------------- helpers
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.min(1, Math.max(0, v));

function h2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return lerp(lerp(h2(xi, yi), h2(xi + 1, yi), u), lerp(h2(xi, yi + 1), h2(xi + 1, yi + 1), u), v);
}
// Deterministic per-tree random numbers from its position (no dependency on config rand).
function treeRand(x, z, k) {
  const s = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

// Paint a whole geometry one flat colour (used for pit parts and branches).
function paint(g, hex, mul = 1) {
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r * mul; col[i * 3 + 1] = c.g * mul; col[i * 3 + 2] = c.b * mul;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// Lumpy sphere with smooth normals and a neutral light/dark gradient. The gradient is
// greyscale on purpose: instanceColor supplies the hue, so seasons keep working.
function blob({ r = 1, x = 0, y = 0, z = 0, sy = 1, seed = 0, detail = 1, amp = 0.22 }) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const n = vnoise(v.x * 2.2 + seed, v.y * 2.2 + v.z * 1.3) * 0.5 +
              vnoise(v.z * 4.5 - seed, v.x * 4.5 + v.y * 2.0) * 0.3 +
              vnoise(v.y * 8.0 + seed, v.z * 8.0 - v.x * 3.0) * 0.2;
    const k = 1 + (n - 0.5) * 2 * amp;
    pos.setXYZ(i, v.x * k, v.y * k, v.z * k);
    const t = clamp01((v.y * 0.5 + 0.5) * 0.75 + (n - 0.5) * 0.45);
    const l = lerp(0.55, 1.18, t);         // darker underneath, brighter on top
    col[i * 3] = l; col[i * 3 + 1] = l; col[i * 3 + 2] = l;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.scale(r, r * sy, r);
  g.translate(x, y, z);
  return g;
}

// A branch in "pre-stretch" space: the trunk mesh is later scaled in y by the tree's
// trunk height, so we squash the branch by TRUNK_REF here to cancel that out.
function branch(angle, tilt, len, r0, r1, baseY) {
  const g = new THREE.CylinderGeometry(r1, r0, len, 6, 1);
  g.translate(0, len / 2, 0);
  g.rotateZ(-tilt);
  g.rotateY(angle);
  g.translate(0, baseY, 0);
  g.scale(1, 1 / TRUNK_REF, 1);
  return paint(g, 0x5c4a3a, 0.9);
}

export function createTrees() {
  const group = new THREE.Group();
  group.name = 'trees';

  // ---- geometry
  // Trunk: unit height, flared at the base, tapering up, with bark colour.
  const stem = new THREE.CylinderGeometry(0.15, 0.27, 1, 10, 6);
  stem.translate(0, 0.5, 0);
  {
    const pos = stem.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const a = Math.atan2(z, x);
      const flare = y < 0.15 ? 1 + (0.15 - y) * 3.2 : 1;
      const ridge = h2(a * 3.0, y * 6.0);
      const bark = 1 + (ridge - 0.5) * 0.14;
      pos.setXYZ(i, x * flare * bark, y, z * flare * bark);
      // vertical bark streaks: stretched in y, tight in angle
      const streak = h2(Math.round(a * 4.0), Math.floor(y * 3.0) * 0.37);
      const l = lerp(0.62, 1.0, clamp01(y * 1.2)) * (0.85 + streak * 0.3);
      col[i * 3] = l; col[i * 3 + 1] = l; col[i * 3 + 2] = l;
    }
    stem.setAttribute('color', new THREE.BufferAttribute(col, 3));
    stem.computeVertexNormals();
  }
  const trunkGeo = mergeGeometries([
    stem,
    branch(0.4, 0.62, 1.5, 0.10, 0.04, 2.7),
    branch(2.5, 0.70, 1.6, 0.10, 0.04, 2.9),
    branch(4.4, 0.55, 1.4, 0.09, 0.04, 3.1),
  ]);

  // Crown: unit-ish radius, centred on the origin.
  const crownGeo = mergeGeometries([
    blob({ r: 1.0, seed: 1.0, sy: 0.9 }),
    blob({ r: 0.7, x: 0.75, y: -0.2, z: 0.2, seed: 2.3 }),
    blob({ r: 0.68, x: -0.65, y: -0.1, z: 0.4, seed: 3.1 }),
    blob({ r: 0.7, x: 0.05, y: 0.5, z: -0.6, seed: 4.7 }),
    blob({ r: 0.55, x: -0.3, y: 0.55, z: 0.45, seed: 5.9 }),
    blob({ r: 0.5, x: 0.4, y: -0.45, z: -0.5, seed: 7.3 }),
  ]);

  // Tree pit: bevelled soil bed inside a stone curb ring.
  const soil = new THREE.CylinderGeometry(0.7, 0.78, 0.07, 20);
  soil.translate(0, 0.035, 0);
  const curb = new THREE.TorusGeometry(0.8, 0.055, 6, 28);
  curb.rotateX(Math.PI / 2);
  curb.translate(0, 0.05, 0);
  const pitGeo = mergeGeometries([paint(soil, 0x3a3027), paint(curb, 0x8a8780)]);

  // ---- materials
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x5c4a3a, roughness: 0.95, metalness: 0, vertexColors: true,
  });
  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.85, metalness: 0, vertexColors: true,
  });
  const pitMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 1, metalness: 0, vertexColors: true,
  });

  // Foliage shader: wind sway, ragged leafy edges, fake light transmission.
  const timeUniform = { value: 0 };
  foliageMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        varying vec3 vLocal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLocal = position;
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.11;
        #else
          float ph = 0.0;
        #endif
        float tipW = clamp(position.y * 0.5 + 0.5, 0.0, 1.0);
        transformed.x += sin(uTime * 1.3 + ph) * 0.07 * tipW;
        transformed.z += cos(uTime * 1.1 + ph * 1.3) * 0.05 * tipW;
        transformed += sin(uTime * 3.1 + position.x * 4.0 + ph) * 0.012;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vLocal;
        float hash13(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.zyx + 31.32);
          return fract((p.x + p.y) * p.z);
        }`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        vec3 leafN = normalize(normal);
        float leafFacing = abs(dot(leafN, normalize(vViewPosition)));
        float leafEdge = 1.0 - leafFacing;
        float leafFar = smoothstep(70.0, 170.0, length(vViewPosition));
        float leafRag = hash13(floor(vLocal * 8.0)) * 0.6
                      + hash13(floor(vLocal * 17.0 + 7.0)) * 0.4;
        float leafCut = (leafEdge * leafEdge * 0.9 + 0.05) * (1.0 - leafFar);
        if (leafRag < leafCut) discard;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * 0.07 * leafEdge * leafEdge;`);
  };

  const trunkMatrices = [];
  const foliageMatrices = [];
  const pitMatrices = [];
  const brightness = [];
  const hueShift = [];

  let placed = 0;
  const skipped = { lane: 0, intersection: 0, pole: 0, bridge: 0, district: 0, bounds: 0 };
  const map = CITY.map;

  const consider = (x, z, district) => {
    if (district !== 'R' && district !== 'C') { skipped.district++; return; }
    if (inLane(x, z)) { skipped.lane++; return; }
    if (nearIntersection(x, z)) { skipped.intersection++; return; }
    if (nearPole(x, z)) { skipped.pole++; return; }
    if (z >= CITY.riverZ0 && z <= CITY.riverZ1) { skipped.bridge++; return; }

    // per-tree variation (deterministic)
    const trunkH = 3.4 + treeRand(x, z, 1) * 1.2;          // 3.4 - 4.6
    const R = 1.75 + treeRand(x, z, 2) * 0.6;              // crown radius
    const sy = 0.85 + treeRand(x, z, 3) * 0.3;
    const yaw = treeRand(x, z, 4) * Math.PI * 2;
    const lean = (treeRand(x, z, 5) - 0.5) * 0.07;
    const eul = new THREE.Euler(lean, yaw, lean * 0.6);
    const top = new THREE.Vector3(0, trunkH, 0).applyEuler(eul);

    const q = new THREE.Quaternion().setFromEuler(eul);
    trunkMatrices.push(new THREE.Matrix4().compose(
      new THREE.Vector3(x, SIDEWALK_Y, z), q, new THREE.Vector3(1, trunkH, 1)));
    foliageMatrices.push(new THREE.Matrix4().compose(
      new THREE.Vector3(x + top.x, SIDEWALK_Y + top.y + R * 0.5, z + top.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)),
      new THREE.Vector3(R, R * sy, R)));
    pitMatrices.push(freshMatrix(x, SIDEWALK_Y, z));
    brightness.push(0.85 + treeRand(x, z, 6) * 0.4);
    hueShift.push((treeRand(x, z, 7) - 0.5) * 0.035);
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

  // ---- meshes
  const trunkIM = new THREE.InstancedMesh(trunkGeo, trunkMat, trunkMatrices.length);
  const foliageIM = new THREE.InstancedMesh(crownGeo, foliageMat, foliageMatrices.length);
  const pitIM = new THREE.InstancedMesh(pitGeo, pitMat, pitMatrices.length);
  for (let i = 0; i < trunkMatrices.length; i++) {
    trunkIM.setMatrixAt(i, trunkMatrices[i]);
    foliageIM.setMatrixAt(i, foliageMatrices[i]);
    pitIM.setMatrixAt(i, pitMatrices[i]);
  }
  trunkIM.instanceMatrix.needsUpdate = true;
  foliageIM.instanceMatrix.needsUpdate = true;
  pitIM.instanceMatrix.needsUpdate = true;

  // Foliage colour lives in instanceColor (seasons). Each tree keeps its own
  // brightness and a small hue shift so no two trees match exactly.
  // snowFactor (0..1) whitens the crown for snow cover. It is applied here, on top of
  // the true seasonal colour, so it never fights the per-frame seasonal recolour.
  const SNOW_WHITE = new THREE.Color(0xe8eef2);
  const tmp = new THREE.Color();
  const setFoliageColor = (hex, snowFactor = 0) => {
    const base = new THREE.Color(hex);
    const snowK = Math.max(0, Math.min(1, snowFactor)) * 0.8;
    for (let i = 0; i < brightness.length; i++) {
      tmp.copy(base).offsetHSL(hueShift[i], 0, 0).multiplyScalar(brightness[i]);
      if (snowK > 0) tmp.lerp(SNOW_WHITE, snowK);
      foliageIM.setColorAt(i, tmp);
    }
    if (foliageIM.instanceColor) foliageIM.instanceColor.needsUpdate = true;
    group.userData.foliageColor = hex;
  };
  setFoliageColor(BASE_FOLIAGE);

  // Seasonal foliage scale: winter = 0.1 (bare), other seasons = 1.0.
  // Rebuild from an untouched base matrix every call: Matrix4.scale() multiplies,
  // so mutating the stored matrix each frame would compound and blow up the crowns.
  const foliageBaseMatrices = foliageMatrices.map((m) => m.clone());
  const _fs = new THREE.Vector3();
  const _fp = new THREE.Vector3();
  const _fq = new THREE.Quaternion();
  const _fbase = new THREE.Vector3();
  // Lowest point of the crown in its own space. Shrinking about this point keeps the
  // crown resting on the trunk instead of lifting off it.
  crownGeo.computeBoundingBox();
  const crownMinY = crownGeo.boundingBox.min.y;
  const setFoliageScale = (scale) => {
    for (let i = 0; i < foliageBaseMatrices.length; i++) {
      // Rebuild from the untouched base so repeated calls never compound.
      foliageBaseMatrices[i].decompose(_fbase, _fq, _fs);
      const bottom = _fbase.y + crownMinY * _fs.y; // world y of the low point, before scaling
      _fs.multiplyScalar(scale);
      _fp.set(_fbase.x, bottom - crownMinY * _fs.y, _fbase.z);
      foliageMatrices[i].compose(_fp, _fq, _fs);
      foliageIM.setMatrixAt(i, foliageMatrices[i]);
    }
    foliageIM.instanceMatrix.needsUpdate = true;
  };

  trunkIM.castShadow = CAST_SHADOWS;
  trunkIM.receiveShadow = true;
  foliageIM.castShadow = CAST_SHADOWS;
  foliageIM.receiveShadow = true;
  pitIM.receiveShadow = true;
  for (const im of [trunkIM, foliageIM, pitIM]) im.frustumCulled = false;

  group.add(trunkIM);
  group.add(foliageIM);
  group.add(pitIM);

  group.userData.foliageIM = foliageIM;
  group.userData.foliageColor = BASE_FOLIAGE;
  group.userData.setFoliageColor = setFoliageColor;
  group.userData.setFoliageScale = setFoliageScale;
  group.userData.update = (t) => { timeUniform.value = t; };

  const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
  const triPerTree = tris(trunkGeo) + tris(crownGeo) + tris(pitGeo);
  console.log('[trees] placed:', placed,
    '| skipped lane:', skipped.lane,
    '| intersection:', skipped.intersection,
    '| pole:', skipped.pole,
    '| bridge:', skipped.bridge,
    '| district:', skipped.district,
    '| bounds:', skipped.bounds,
    '| draw calls:', 3,
    '| triangles:', Math.round(triPerTree * placed));

  return group;
}
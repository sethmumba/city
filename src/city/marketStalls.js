// Market stalls - realism pass: posts, sloped striped canopy with scalloped valance,
// back cloth, counter with a chalkboard sign, and produce on the counter.
//
// Placed on park edges and sidewalks beside D blocks, never in a lane, on a bridge,
// within 3 units of a pole, or blocking the sidewalk (about 1.45 clear).
// group.userData.setPackedUp(amount) (0..1) now really works: the canopy folds up
// against the back of the stall and the produce disappears. Wire it to weather in step 5.
//
// Same exports and userData as before: createMarketStalls(), setPackedUp, packedUp.
//
// What changed:
//  * The old frame was a single post and the counter floated 3.5 units from the canopy.
//    Now there are four posts, and the canopy, counter and goods line up.
//  * Every stall now faces the road with its back to the block edge (they all faced
//    the same way before).
//  * Stall footprint reduced so it actually fits the 3 m sidewalk.
//  * Four canopy colour schemes and three goods types (fruit, vegetables, flowers).
//  * 8 draw calls for all stalls (1 body, 4 canopies, 3 goods types).

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY } from '../config.js';
import { nearPole } from './trees.js';

const W = 2.6;          // stall width (along the road)
const D = 1.4;          // stall depth (across the sidewalk)
const HB = 2.65;        // back post height
const HF = 2.2;         // front post height
const Y = CITY.sidewalkY; // 0.17
const COUNTER_TOP = 0.94;
const COUNTER_Z = D / 2 - 0.35;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const smooth = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- textures
const PALETTES = [
  ['#b34a2e', '#f4e4bc'],   // red / cream
  ['#2f6b4a', '#f1ecd6'],   // green / cream
  ['#2c4f8a', '#f2efe4'],   // blue / cream
  ['#d4a22a', '#f6efd9'],   // yellow / cream
];

function makeStripe([a, b]) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  for (let i = 0; i < 8; i++) { ctx.fillStyle = i % 2 ? b : a; ctx.fillRect(i * 32, 0, 32, 256); }
  // cloth weave and speckle
  ctx.fillStyle = 'rgba(0,0,0,0.05)';
  for (let y = 0; y < 256; y += 4) ctx.fillRect(0, y, 256, 1);
  const rnd = mulberry32(5150); // seeded cloth speckle
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(rnd() * 256, rnd() * 256, 2, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- geometry
const gRand = mulberry32(2024);

// Coloured part (rotation first, then translation).
function part(geometry, hex, x = 0, y = 0, z = 0, rotX = 0, jitter = 0) {
  geometry = geometry.clone();
  if (rotX) geometry.rotateX(rotX);
  geometry.translate(x, y, z);
  const n = geometry.attributes.position.count;
  const colors = new Float32Array(n * 3);
  const c = new THREE.Color(hex);
  if (jitter) c.multiplyScalar(1 + (gRand() - 0.5) * 2 * jitter);
  for (let i = 0; i < n; i++) { colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b; }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}
const box = (w, h, d, hex, x, y, z, jit = 0) => part(new THREE.BoxGeometry(w, h, d), hex, x, y, z, 0, jit);
const cyl = (r, h, hex, x, y, z, seg = 8) => part(new THREE.CylinderGeometry(r, r, h, seg), hex, x, y, z);
function sph(r, hex, x, y, z, sx = 1, sy = 1, sz = 1, jit = 0.08) {
  const g = new THREE.SphereGeometry(r, 6, 4);
  g.scale(sx, sy, sz);
  return part(g, hex, x, y, z, 0, jit);
}

// Body: posts, back cloth, counter, sign.
const bodyGeo = (() => {
  const wood = 0x6b5a4a;
  const p = [];
  const px = W / 2 - 0.05;
  for (const sx of [-px, px]) {
    p.push(cyl(0.035, HB, wood, sx, HB / 2, -D / 2 + 0.05));
    p.push(cyl(0.035, HF, wood, sx, HF / 2, D / 2 - 0.05));
  }
  // top rails joining the posts
  p.push(box(W - 0.05, 0.05, 0.05, wood, 0, HB - 0.05, -D / 2 + 0.05));
  p.push(box(W - 0.05, 0.05, 0.05, wood, 0, HF - 0.05, D / 2 - 0.05));
  // back cloth
  p.push(box(W - 0.1, 2.0, 0.02, 0xe8dcc0, 0, 1.65, -D / 2 + 0.03, 0.04));
  // counter: base + top slab + lower shelf
  p.push(box(W - 0.15, 0.84, 0.5, 0x7a6048, 0, 0.42, COUNTER_Z, 0.04));
  p.push(box(W + 0.0, 0.06, 0.6, 0xa5835a, 0, 0.91, COUNTER_Z, 0.04));
  // chalkboard sign on the counter front
  p.push(box(0.6, 0.38, 0.03, 0xe8dcc0, 0.7, 0.45, COUNTER_Z + 0.27));
  p.push(box(0.52, 0.3, 0.035, 0x2a2d2b, 0.7, 0.45, COUNTER_Z + 0.27));
  return mergeGeometries(p);
})();

// Canopy: sloped slab + scalloped valance on the front edge (UVs set so stripes run along X).
const canopyGeo = (() => {
  const w = W + 0.3;
  const slope = Math.atan((HB - HF) / D);
  const slab = new THREE.BoxGeometry(w, 0.04, D + 0.3);
  slab.rotateX(slope);
  slab.translate(0, (HB + HF) / 2 + 0.03, 0);

  const n = 8, sh = 0.2, dp = 0.14;
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, -sh);
  for (let i = 0; i < n; i++) {
    const x1 = w / 2 - (i * w) / n, x0 = x1 - w / n;
    s.quadraticCurveTo((x0 + x1) / 2, -sh - dp * 2, x0, -sh);
  }
  s.lineTo(-w / 2, 0);
  const val = new THREE.ShapeGeometry(s, 6);
  const pos = val.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) { uv[i * 2] = (pos.getX(i) + w / 2) / w; uv[i * 2 + 1] = pos.getY(i) + 0.5; }
  val.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  val.translate(0, (HB + HF) / 2 + 0.03 - 0.85 * Math.sin(slope), 0.85 * Math.cos(slope));
  return mergeGeometries([slab, val]);
})();

// Goods (sit on the counter top).
function crate(x, w = 0.6) {
  return [
    box(w, 0.14, 0.34, 0x9a7b4f, x, COUNTER_TOP + 0.07, COUNTER_Z, 0.06),
    box(w - 0.06, 0.02, 0.28, 0x3d2f22, x, COUNTER_TOP + 0.145, COUNTER_Z),
  ];
}
const FRUIT = [0xc0392b, 0xe67e22, 0x8fbf3a];
const goodsGeo = [
  // 0: fruit
  (() => {
    const p = [];
    [-0.85, 0, 0.85].forEach((x, k) => {
      p.push(...crate(x));
      for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
        p.push(sph(0.075, FRUIT[k], x - 0.22 + i * 0.15 + (gRand() - 0.5) * 0.03, COUNTER_TOP + 0.2 + gRand() * 0.02,
          COUNTER_Z - 0.08 + j * 0.16 + (gRand() - 0.5) * 0.03));
      }
    });
    return mergeGeometries(p);
  })(),
  // 1: vegetables
  (() => {
    const p = [];
    p.push(...crate(-0.85), ...crate(0), ...crate(0.85));
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++)               // cabbages
      p.push(sph(0.11, j ? 0x6f9a3a : 0x8fb04a, -0.85 - 0.14 + i * 0.28, COUNTER_TOP + 0.24, COUNTER_Z - 0.08 + j * 0.16, 1, 0.9, 1));
    for (let i = 0; i < 6; i++)                                            // carrots
      p.push(sph(0.035, 0xe8762c, -0.14 + (i % 3) * 0.14, COUNTER_TOP + 0.17 + Math.floor(i / 3) * 0.05, COUNTER_Z - 0.06 + Math.floor(i / 3) * 0.1, 3, 1, 1, 0.1));
    for (let i = 0; i < 8; i++)                                            // tomatoes
      p.push(sph(0.055, 0xc7372f, 0.63 + (i % 4) * 0.12, COUNTER_TOP + 0.19, COUNTER_Z - 0.07 + Math.floor(i / 4) * 0.14));
    return mergeGeometries(p);
  })(),
  // 2: flowers
  (() => {
    const p = [];
    const FL = [0xe05a7a, 0xf2d04a, 0xf2f2ee, 0xa070d0, 0xf0803c];
    [-0.9, -0.3, 0.3, 0.9].forEach((x, k) => {
      p.push(part(new THREE.CylinderGeometry(0.11, 0.09, 0.24, 8), 0x7b8083, x, COUNTER_TOP + 0.12, COUNTER_Z));
      for (let i = 0; i < 7; i++) {
        const a = gRand() * 6.28, r = gRand() * 0.07;
        const fx = x + Math.cos(a) * r, fz = COUNTER_Z + Math.sin(a) * r;
        const top = COUNTER_TOP + 0.45 + gRand() * 0.12;
        p.push(cyl(0.008, top - COUNTER_TOP - 0.2, 0x4f7a35, fx, (top + COUNTER_TOP + 0.2) / 2, fz, 4));
        p.push(sph(0.055, FL[(k + i) % FL.length], fx, top, fz, 1, 0.7, 1, 0.05));
      }
    });
    return mergeGeometries(p);
  })(),
];

// ---------------------------------------------------------------- materials
const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
const goodsMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.7, metalness: 0 });

// Sidewalk strip just outside each block edge: stall back sits against the block edge.
const SIDE_STALL_OFF = CITY.blockHalf + D / 2 + 0.15;

export function createMarketStalls() {
  const group = new THREE.Group();
  group.name = 'marketStalls';
  const map = CITY.map;
  const centres = [];
  for (let i = 0; i <= CITY.blocks; i++) centres.push(CITY.roadCentre(i));

  const canopyMats = PALETTES.map((pal) => new THREE.MeshStandardMaterial({
    map: makeStripe(pal), roughness: 0.9, metalness: 0, side: THREE.DoubleSide,
  }));

  // candidate spots; yaw makes the stall front face the road
  const candidates = [];
  const push = (x, z, yaw) => candidates.push({ x, z, yaw });
  const N = Math.PI, S = 0, WST = -Math.PI / 2, E = Math.PI / 2;

  for (let j = 0; j < CITY.blocks; j++) {
    for (let i = 0; i < CITY.blocks; i++) {
      const dist = map[j][i];
      const cx = CITY.blockCentre(i);
      const cz = CITY.blockCentre(j);
      const half = CITY.blockHalf;
      let start = null;
      if (dist === 'P') start = -half + 10;       // park edges: every 20 m
      else if (dist === 'D') start = -half + 8;   // sidewalks beside D blocks
      if (start === null) continue;
      for (let t = start; t <= half - (dist === 'P' ? 10 : 8); t += 20) {
        push(cx + t, cz - SIDE_STALL_OFF, N);     // north edge
        push(cx + t, cz + SIDE_STALL_OFF, S);     // south edge
        push(cx - SIDE_STALL_OFF, cz + t, WST);   // west edge
        push(cx + SIDE_STALL_OFF, cz + t, E);     // east edge
      }
    }
  }

  const ok = (x, z) => {
    for (const c of centres) {
      if (Math.abs(x - c) < 5 && Math.abs(z) <= CITY.halfCity) return false;
      if (Math.abs(z - c) < 5 && Math.abs(x) <= CITY.halfCity) return false;
    }
    if (z >= CITY.riverZ0 && z <= CITY.riverZ1) return false; // on a bridge
    if (nearPole(x, z)) return false;
    return true;
  };

  const stalls = [];     // { base: Matrix4, variant, goods }
  let rejected = 0;
  const seen = new Set();
  const rng = mulberry32(555);       // thinning, same sequence as before
  const rng2 = mulberry32(777);      // colour scheme and goods
  for (const c of candidates) {
    const key = `${Math.round(c.x)},${Math.round(c.z)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!ok(c.x, c.z)) { rejected++; continue; }
    if (rng() < 0.7) { rejected++; continue; } // thin them out
    const base = new THREE.Matrix4().compose(
      new THREE.Vector3(c.x, Y, c.z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), c.yaw),
      new THREE.Vector3(1, 1, 1));
    stalls.push({ base, variant: Math.floor(rng2() * PALETTES.length), goods: Math.floor(rng2() * goodsGeo.length) });
  }

  // ---- meshes
  const make = (geo, mat, idx, cast) => {
    if (!idx.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, idx.length);
    idx.forEach((s, k) => im.setMatrixAt(k, stalls[s].base));
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = cast; im.receiveShadow = true;
    im.frustumCulled = false;
    group.add(im);
    return im;
  };
  const all = stalls.map((_, i) => i);
  make(bodyGeo, bodyMat, all, true);
  const canopies = PALETTES.map((_, v) => {
    const idx = all.filter((i) => stalls[i].variant === v);
    return { idx, im: make(canopyGeo, canopyMats[v], idx, true) };
  });
  const goods = goodsGeo.map((g, k) => {
    const idx = all.filter((i) => stalls[i].goods === k);
    return { idx, im: make(g, goodsMat, idx, false) };
  });

  // ---- packing up: canopy folds up against the back, goods vanish
  const tF = new THREE.Matrix4(), tR = new THREE.Matrix4(), tP = new THREE.Matrix4();
  const tG = new THREE.Matrix4(), tS = new THREE.Matrix4(), tOut = new THREE.Matrix4();
  let lastApplied = -1;
  const applyPack = (a) => {
    if (Math.abs(a - lastApplied) < 0.002 && a !== 0 && a !== 1) return;
    lastApplied = a;
    // canopy fold about the back-top edge
    tF.makeTranslation(0, HB, -D / 2);
    tF.multiply(tR.makeRotationX(-a * 1.45));
    tF.multiply(tP.makeTranslation(0, -HB, D / 2));
    // goods shrink toward the counter centre
    const g = Math.max(0.0001, 1 - smooth((a - 0.15) / 0.5));
    tG.makeTranslation(0, COUNTER_TOP, COUNTER_Z);
    tG.multiply(tS.makeScale(g, g, g));
    tG.multiply(tP.makeTranslation(0, -COUNTER_TOP, -COUNTER_Z));
    for (const { idx, im } of canopies) {
      if (!im) continue;
      idx.forEach((s, k) => im.setMatrixAt(k, tOut.copy(stalls[s].base).multiply(tF)));
      im.instanceMatrix.needsUpdate = true;
    }
    for (const { idx, im } of goods) {
      if (!im) continue;
      idx.forEach((s, k) => im.setMatrixAt(k, tOut.copy(stalls[s].base).multiply(tG)));
      im.instanceMatrix.needsUpdate = true;
    }
  };

  group.userData.setPackedUp = (amount) => {
    group.userData.packedUp = Math.min(1, Math.max(0, amount));
    applyPack(group.userData.packedUp);
  };
  group.userData.packedUp = 0;
  group.userData.setPackedUp(0);

  console.log('[marketStalls] placed:', stalls.length, '| rejected:', rejected, '| draw calls:', group.children.length);
  // Camera-guard footprints: [centreX, centreZ, halfSize, topY]. Front faces a road.
  const _p = new THREE.Vector3();
  group.userData.footprints = stalls.map((s) => {
    _p.setFromMatrixPosition(s.base);
    return [_p.x, _p.z, Math.max(W, D) / 2, Y + HB];
  });
  // Stall positions for agents/customers.js (step 3): [x, z, facingX, facingZ].
  // Local +Z is the front (the counter side), so rotate +Z by the instance yaw.
  group.userData.stalls = stalls.map((s) => {
    const e = s.base.elements;
    return [e[12], e[14], e[8], e[10], W, D];
  });
  return group;
}
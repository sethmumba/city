// Park blocks (P in the map) - realism pass.
//
// What changed vs the previous version:
//  * Grass: subdivided floor with mottled vertex colour + tiling grass texture,
//    plus instanced grass tufts (cheap blades) along paths, lawn and trees.
//  * Paths: gravel texture, per-segment colour variation.
//  * Trees: two species (broadleaf with a multi-blob displaced crown, conifer with
//    stacked jagged cones), tapered leaning trunks, per-tree tint, some autumn tones.
//  * Bushes, flower beds, rocks, reeds, lily pads, lamp posts.
//  * Pond: depth-shaded water, animated normal map, stone rocks around the edge.
//  * Benches: slatted seat/back, metal frame, armrests.
//  * Bug fixes (see notes at the bottom of the file).
//
// Still draws with instancing / merged geometry, so draw calls stay low.
// Optional: call  parksGroup.userData.update(timeSeconds)  each frame to animate water.

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY, COLOUR, rand } from '../config.js';

const MARGIN = 2;
const INSIDE = CITY.blockHalf - MARGIN;   // 38
const PATH_W = 3;
const PATH_HALF = PATH_W / 2;
const PATH_Y = 0.06;
const PATH_H = 0.05;
const PATH_C = 0xc9b88f;
const GRASS_Y = 0;
const RING = CITY.blockHalf - 6;
const RING_HALF = PATH_W / 2;
const POND_Y = CITY.pondWaterY;           // 0.02, kept for step 6 ice
const POND_W = 14, POND_D = 10;
const POND_EDGE = 0.6;
const TARGET_MIN = 25, TARGET_MAX = 40;
const TREE_SEP = 4.5;
const BENCH_EVERY = 20;
const BENCH_SIDE = PATH_HALF + 1.3;       // bench centre offset from path centreline
const TREE_SIDE = PATH_HALF + 4;          // tree-line offset from path centreline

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

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();
function compose(x, y, z, rx, ry, rz, sx, sy, sz) {
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _s.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

// Flat-coloured part. Rotation is applied BEFORE translation (old version did it after).
function part(geometry, hex, x = 0, y = 0, z = 0, rotX = 0, jitter = 0) {
  geometry = geometry.clone();
  if (rotX) geometry.rotateX(rotX);
  geometry.translate(x, y, z);
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color(hex);
  if (jitter) c.multiplyScalar(1 + (rand() - 0.5) * 2 * jitter);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = c.r; colors[i + 1] = c.g; colors[i + 2] = c.b; }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

// Vertical colour gradient from low (bottom of bbox) to high (top).
function gradientColor(geo, low, high) {
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox;
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = clamp01((pos.getY(i) - min.y) / Math.max(1e-6, max.y - min.y));
    c.copy(low).lerp(high, t);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function planarUV(geo, scale) {
  const pos = geo.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i) / scale;
    uv[i * 2 + 1] = pos.getZ(i) / scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function instanced(geo, mat, matrices, colors = null, cast = true, receive = true) {
  if (!matrices.length) return null;
  const im = new THREE.InstancedMesh(geo, mat, matrices.length);
  for (let i = 0; i < matrices.length; i++) im.setMatrixAt(i, matrices[i]);
  if (colors) {
    for (let i = 0; i < colors.length; i++) im.setColorAt(i, colors[i]);
    im.instanceColor.needsUpdate = true;
  }
  im.count = matrices.length;
  im.instanceMatrix.needsUpdate = true;
  im.frustumCulled = false;
  im.castShadow = cast;
  im.receiveShadow = receive;
  return im;
}

// ---------------------------------------------------------------- procedural textures
function makeTileTexture(size, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function wrapDraw(size, fn) {
  for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) fn(dx, dy);
}

function makeGrassTexture() {
  return makeTileTexture(256, (ctx, size) => {
    ctx.fillStyle = 'rgb(205,205,205)';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 3500; i++) {
      const x = Math.random() * size, y = Math.random() * size;
      const len = 4 + Math.random() * 7;
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.3;
      const v = (140 + Math.random() * 115) | 0;
      ctx.strokeStyle = `rgba(${v},${v},${v},0.55)`;
      ctx.lineWidth = 1;
      wrapDraw(size, (dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(x + dx, y + dy);
        ctx.lineTo(x + dx + Math.cos(ang) * len, y + dy + Math.sin(ang) * len);
        ctx.stroke();
      });
    }
  });
}

function makeGravelTexture() {
  return makeTileTexture(256, (ctx, size) => {
    ctx.fillStyle = 'rgb(200,200,200)';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 2600; i++) {
      const x = Math.random() * size, y = Math.random() * size;
      const r = 0.7 + Math.random() * 1.8;
      const v = (120 + Math.random() * 135) | 0;
      ctx.fillStyle = `rgba(${v},${v},${v},0.85)`;
      wrapDraw(size, (dx, dy) => {
        ctx.beginPath();
        ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  });
}

function makeWaterNormal(size = 128, strength = 3.0) {
  const hgt = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2, v = (y / size) * Math.PI * 2;
      hgt[y * size + x] =
        Math.sin(u * 2 + v) * 0.5 + Math.sin(u * 3 - v * 2 + 1.3) * 0.35 +
        Math.sin(u * 5 + v * 4 + 2.1) * 0.2 + Math.sin(-u * 7 + v * 6) * 0.1;
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = hgt[y * size + (x + 1) % size] - hgt[y * size + (x - 1 + size) % size];
      const dy = hgt[((y + 1) % size) * size + x] - hgt[((y - 1 + size) % size) * size + x];
      let nx = -dx * strength, ny = -dy * strength, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const i = (y * size + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

// ---------------------------------------------------------------- organic geometry
// Lumpy sphere (foliage, bushes, rocks): smooth normals, noisy radius, vertical colour gradient.
function blob({ r = 1, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, seed = 0, detail = 0, amp = 0.22, low, high }) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const n = vnoise(v.x * 2.2 + seed, v.y * 2.2 + v.z * 1.3) * 0.6 +
              vnoise(v.z * 4.5 - seed, v.x * 4.5 + v.y * 2.0) * 0.4;
    const k = 1 + (n - 0.5) * 2 * amp;
    pos.setXYZ(i, v.x * k, v.y * k, v.z * k);
    const t = clamp01((v.y * 0.5 + 0.5) * 0.8 + (n - 0.5) * 0.5);
    c.copy(low).lerp(high, t);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.scale(r * sx, r * sy, r * sz);
  g.translate(x, y, z);
  return g;
}

function coneLayer(r, h, y0, low, high, seed) {
  const g = new THREE.ConeGeometry(r, h, 6, 3);
  g.deleteAttribute('uv');
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = 1 + (h2(x * 9 + seed, z * 9 + y * 5) - 0.5) * 0.22;
    pos.setXYZ(i, x * k, y, z * k);
    c.copy(low).lerp(high, clamp01((y + h / 2) / h));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.translate(0, y0 + h / 2, 0);
  return g;
}

function tuftGeometry() {
  const pos = [], col = [], nor = [];
  const dark = new THREE.Color(0x35541f), light = new THREE.Color(0xa6d160);
  for (let b = 0; b < 6; b++) {
    const ang = b * 1.9;
    const dx = Math.cos(ang), dz = Math.sin(ang);
    const h = 0.28 + (b % 3) * 0.09, lean = 0.1 + (b % 2) * 0.07, w = 0.035;
    const bx = dx * 0.05, bz = dz * 0.05;
    const px = -dz, pz = dx;
    pos.push(bx - px * w, 0, bz - pz * w, bx + px * w, 0, bz + pz * w, bx + dx * lean, h, bz + dz * lean);
    col.push(dark.r, dark.g, dark.b, dark.r, dark.g, dark.b, light.r, light.g, light.b);
    nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

// ---------------------------------------------------------------- shared geometry
const woodHex = 0x8a6a44, metalHex = 0x2b2e30;
const benchGeo = (() => {
  const parts = [];
  for (const z of [-0.15, 0, 0.15]) parts.push(part(new THREE.BoxGeometry(1.5, 0.04, 0.13), woodHex, 0, 0.46, z, 0, 0.06));
  for (const y of [0.7, 0.85, 1.0]) parts.push(part(new THREE.BoxGeometry(1.5, 0.11, 0.035), woodHex, 0, y, -0.27, 0, 0.06));
  for (const sx of [-0.68, 0.68]) {
    parts.push(part(new THREE.BoxGeometry(0.05, 0.46, 0.05), metalHex, sx, 0.23, 0.2));
    parts.push(part(new THREE.BoxGeometry(0.05, 1.02, 0.05), metalHex, sx, 0.51, -0.27));
    parts.push(part(new THREE.BoxGeometry(0.05, 0.05, 0.55), metalHex, sx, 0.46, -0.03));
    parts.push(part(new THREE.BoxGeometry(0.06, 0.04, 0.5), woodHex, sx, 0.68, 0.0, 0, 0.06));
    parts.push(part(new THREE.BoxGeometry(0.04, 0.22, 0.04), metalHex, sx, 0.57, 0.2));
  }
  return mergeGeometries(parts);
})();
const benchMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.75, metalness: 0.15 });

const lampPoleGeo = (() => {
  const parts = [
    part(new THREE.CylinderGeometry(0.06, 0.09, 3.6, 8), 0x23272a, 0, 1.8, 0),
    part(new THREE.CylinderGeometry(0.16, 0.2, 0.25, 8), 0x23272a, 0, 0.12, 0),
    part(new THREE.ConeGeometry(0.34, 0.2, 8), 0x23272a, 0, 4.05, 0),
  ];
  return mergeGeometries(parts);
})();
const lampPoleMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.5, metalness: 0.6 });
const lampHeadGeo = new THREE.SphereGeometry(0.26, 12, 8);
const lampHeadMat = new THREE.MeshStandardMaterial({ color: 0xfff1c9, emissive: 0xffe3a0, emissiveIntensity: 0.55, roughness: 0.3 });

export function createParks() {
  const group = new THREE.Group();
  group.name = 'parks';

  const centres = [];
  for (let j = 0; j < CITY.blocks; j++) {
    for (let i = 0; i < CITY.blocks; i++) {
      if (CITY.map[j][i] === 'P') centres.push({ cx: CITY.blockCentre(i), cz: CITY.blockCentre(j) });
    }
  }

  // ---- textures & materials
  const grassTex = makeGrassTexture();
  const gravelTex = makeGravelTexture();
  const waterNormal = makeWaterNormal();

  const grassMat = new THREE.MeshStandardMaterial({ map: grassTex, vertexColors: true, color: 0xffffff, roughness: 0.97, metalness: 0 });
  const pathMat = new THREE.MeshStandardMaterial({ map: gravelTex, vertexColors: true, color: 0xffffff, roughness: 0.92, metalness: 0 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6a5440, roughness: 0.95, metalness: 0 });
  const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.88, metalness: 0 });
  const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.95, metalness: 0 });
  const flowerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0 });
  const tuftMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 1, metalness: 0, side: THREE.DoubleSide });
  const reedMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
  const padMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.6, metalness: 0, side: THREE.DoubleSide });
  const pondEdgeMat = new THREE.MeshStandardMaterial({ color: COLOUR.pondEdge, roughness: 0.95, metalness: 0, map: gravelTex });
  const waterMat = new THREE.MeshStandardMaterial({
    vertexColors: true, color: 0xffffff, roughness: 0.05, metalness: 0.2,
    normalMap: waterNormal, normalScale: new THREE.Vector2(0.35, 0.35),
    transparent: true, opacity: 0.94, envMapIntensity: 1.4,
  });

  // ---- geometry
  const trunkGeo = new THREE.CylinderGeometry(0.1, 0.19, 1, 8, 4);
  trunkGeo.translate(0, 0.5, 0);

  const low = new THREE.Color(0x35502a), high = new THREE.Color(0x7fa04a);
  const crownGeo = mergeGeometries([
    blob({ r: 1.0, seed: 1.0, low, high, sy: 0.85 }),
    blob({ r: 0.72, x: 0.7, y: -0.25, z: 0.25, seed: 2.3, low, high }),
    blob({ r: 0.68, x: -0.6, y: -0.15, z: 0.45, seed: 3.1, low, high }),
    blob({ r: 0.7, x: 0.1, y: 0.5, z: -0.55, seed: 4.7, low, high }),
    blob({ r: 0.6, x: -0.25, y: 0.7, z: 0.3, seed: 5.9, low, high }),
    blob({ r: 0.55, x: 0.45, y: -0.3, z: -0.65, seed: 6.4, low, high }),
    blob({ r: 0.5, x: -0.75, y: 0.15, z: -0.3, seed: 7.7, low, high }),
  ]);

  const clow = new THREE.Color(0x1f3a26), chigh = new THREE.Color(0x4a7a45);
  const coniferGeo = mergeGeometries([
    coneLayer(0.5, 0.42, 0.0, clow, chigh, 1),
    coneLayer(0.4, 0.38, 0.22, clow, chigh, 2),
    coneLayer(0.3, 0.34, 0.45, clow, chigh, 3),
    coneLayer(0.19, 0.3, 0.68, clow, chigh, 4),
  ]);

  const bushGeo = blob({ r: 1, seed: 9.1, detail: 1, amp: 0.25, sy: 0.8, low: new THREE.Color(0x2f4a24), high: new THREE.Color(0x6f9444) });
  const rockGeo = blob({ r: 1, seed: 3.3, detail: 1, amp: 0.3, low: new THREE.Color(0x6e6b66), high: new THREE.Color(0xa8a49c) });
  const flowerGeo = new THREE.SphereGeometry(0.1, 5, 3);
  const tuftGeo = tuftGeometry();
  const reedGeo = gradientColor(
    new THREE.ConeGeometry(0.035, 1, 4).translate(0, 0.5, 0),
    new THREE.Color(0x4d6b2f), new THREE.Color(0x9a9a4a));
  const padGeo = part(new THREE.CircleGeometry(0.35, 12), 0x3f7a3a, 0, 0, 0, -Math.PI / 2);
  const waterGeo = (() => {
    const g = new THREE.CircleGeometry(1, 48);
    g.rotateX(-Math.PI / 2);
    const base = new THREE.Color(COLOUR.pond);
    const deep = base.clone().multiplyScalar(0.5), shallow = base.clone().multiplyScalar(1.15);
    const col = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < g.attributes.position.count; i++) {
      const c = i === 0 ? deep : shallow;
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  })();
  const edgeGeo = new THREE.CircleGeometry(1, 48);
  edgeGeo.rotateX(-Math.PI / 2);

  // ---- accumulators
  const grassParts = [], pathParts = [];
  const trunkM = [], trunkC = [], crownM = [], crownC = [], coneM = [], coneC = [];
  const bushM = [], bushC = [], flowerM = [], flowerC = [], tuftM = [], tuftC = [];
  const benchM = [], lampM = [], rockM = [], rockC = [], reedM = [], padM = [];
  let treeCount = 0, benchCount = 0;

  const half = INSIDE;
  const FLOWER_COLOURS = [0xe8c53a, 0xd94a6b, 0xf2f2ee, 0x9b6bd6, 0xf08a3c];

  const inPath = (x, z, cx, cz, pad = 0) => {
    const ph = PATH_HALF + pad;
    if (Math.abs(x - cx) <= ph && Math.abs(z - cz) <= INSIDE) return true;
    if (Math.abs(z - cz) <= ph && Math.abs(x - cx) <= INSIDE) return true;
    const r0 = RING - RING_HALF - pad, r1 = RING + RING_HALF + pad;
    if (Math.abs(z - cz) >= r0 && Math.abs(z - cz) <= r1 && Math.abs(x - cx) <= INSIDE) return true;
    if (Math.abs(x - cx) >= r0 && Math.abs(x - cx) <= r1 && Math.abs(z - cz) <= INSIDE) return true;
    return false;
  };
  const inPond = (x, z, pondX, pondZ, pad = 0) =>
    ((x - pondX) / (POND_W / 2 + POND_EDGE + pad)) ** 2 + ((z - pondZ) / (POND_D / 2 + POND_EDGE + pad)) ** 2 <= 1;

  for (const { cx, cz } of centres) {
    // ---- grass: subdivided, mottled
    const gg = new THREE.PlaneGeometry(half * 2, half * 2, 19, 19);
    gg.rotateX(-Math.PI / 2);
    gg.translate(cx, GRASS_Y, cz);
    {
      const pos = gg.attributes.position;
      const col = new Float32Array(pos.count * 3);
      const base = new THREE.Color(COLOUR.grass);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i);
        const n = vnoise(x * 0.09, z * 0.09) * 0.65 + vnoise(x * 0.31 + 7, z * 0.31) * 0.35;
        const k = 0.78 + n * 0.45;
        col[i * 3] = base.r * k; col[i * 3 + 1] = base.g * k; col[i * 3 + 2] = base.b * (k * 0.95);
      }
      gg.setAttribute('color', new THREE.BufferAttribute(col, 3));
      planarUV(gg, 5);
    }
    grassParts.push(gg);

    // ---- paths (flat boxes; ring sides are already sized, no rotation needed)
    const cy = PATH_Y + PATH_H / 2;
    const addPath = (w, d, x, z) => {
      const g = part(new THREE.BoxGeometry(w, PATH_H, d), PATH_C, x, cy, z, 0, 0.05);
      planarUV(g, 3);
      pathParts.push(g);
    };
    addPath(PATH_W, half * 2, cx, cz);
    addPath(half * 2, PATH_W, cx, cz);
    addPath(half * 2 - 2 * PATH_W, PATH_W, cx, cz + RING);
    addPath(half * 2 - 2 * PATH_W, PATH_W, cx, cz - RING);
    addPath(PATH_W, half * 2 - 2 * PATH_W, cx + RING, cz);
    addPath(PATH_W, half * 2 - 2 * PATH_W, cx - RING, cz);

    // ---- pond
    const signX = rand() < 0.5 ? -1 : 1, signZ = rand() < 0.5 ? -1 : 1;
    const pondX = cx + signX * (16 + rand() * 10), pondZ = cz + signZ * (16 + rand() * 10);

    const edge = new THREE.Mesh(edgeGeo, pondEdgeMat);
    edge.scale.set(POND_W / 2 + POND_EDGE, 1, POND_D / 2 + POND_EDGE);
    edge.position.set(pondX, POND_Y + 0.01, pondZ);
    edge.receiveShadow = true;
    group.add(edge);
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.scale.set(POND_W / 2, 1, POND_D / 2);
    water.position.set(pondX, POND_Y + 0.02, pondZ);
    water.receiveShadow = true;
    group.add(water);

    // rocks, reeds, lily pads around/in the pond
    const ra = POND_W / 2 + POND_EDGE * 0.5, rb = POND_D / 2 + POND_EDGE * 0.5;
    for (let i = 0; i < 18; i++) {
      const t = (i / 18) * Math.PI * 2 + rand() * 0.3;
      const s = 0.22 + rand() * 0.42;
      rockM.push(compose(pondX + Math.cos(t) * ra, POND_Y + 0.03, pondZ + Math.sin(t) * rb,
        rand() * 0.4, rand() * 6.28, rand() * 0.4, s * (1 + rand() * 0.6), s * 0.6, s));
      rockC.push(new THREE.Color().setScalar(0.8 + rand() * 0.3));
    }
    for (let i = 0; i < 22; i++) {
      const t = rand() * Math.PI * 2, o = 0.15 + rand() * 0.5;
      const x = pondX + Math.cos(t) * (ra + o), z = pondZ + Math.sin(t) * (rb + o);
      const hh = 0.9 + rand() * 1.0;
      reedM.push(compose(x, POND_Y, z, (rand() - 0.5) * 0.25, rand() * 6.28, (rand() - 0.5) * 0.25, 1, hh, 1));
    }
    for (let i = 0; i < 8; i++) {
      const t = rand() * Math.PI * 2, rr = Math.sqrt(rand()) * 0.75;
      const s = 0.7 + rand() * 0.7;
      padM.push(compose(pondX + Math.cos(t) * rr * POND_W / 2, POND_Y + 0.055, pondZ + Math.sin(t) * rr * POND_D / 2, 0, rand() * 6.28, 0, s, 1, s));
    }

    // ---- trees
    const target = TARGET_MIN + Math.floor(rand() * (TARGET_MAX - TARGET_MIN + 1));
    const placed = [];
    let attempts = 0;
    const lim = half - 1.5;
    const tryPlace = (x, z) => {
      if (Math.abs(x - cx) > lim || Math.abs(z - cz) > lim) return false;
      if (inPath(x, z, cx, cz, 1.2)) return false;
      if (inPond(x, z, pondX, pondZ, 1.5)) return false;
      for (const p of placed) if (Math.hypot(x - p.x, z - p.z) < TREE_SEP) return false;
      placed.push({ x, z });
      return true;
    };

    const pondN = Math.floor(target / 3);
    while (placed.length < pondN && attempts < 400) {
      attempts++;
      const a = rand() * Math.PI * 2;
      tryPlace(pondX + Math.cos(a) * (POND_W / 2 + 2 + rand() * 6), pondZ + Math.sin(a) * (POND_D / 2 + 2 + rand() * 6));
    }
    const pathN = pondN + Math.floor(target / 4);
    const pathLines = [
      { fixed: cx - TREE_SIDE, axis: 'z' }, { fixed: cx + TREE_SIDE, axis: 'z' },
      { fixed: cz - TREE_SIDE, axis: 'x' }, { fixed: cz + TREE_SIDE, axis: 'x' },
    ];
    while (placed.length < pathN && attempts < 700) {
      attempts++;
      const ln = pathLines[Math.floor(rand() * pathLines.length)];
      const t = -half + PATH_W + rand() * (half * 2 - 2 * PATH_W);
      const j = (rand() - 0.5) * 2.4;
      if (ln.axis === 'z') tryPlace(ln.fixed + j, cz + t);
      else tryPlace(cx + t, ln.fixed + j);
    }
    while (placed.length < target && attempts < 900) {
      attempts++;
      tryPlace(cx - half + rand() * (half * 2), cz - half + rand() * (half * 2));
    }

    for (const p of placed) {
      const conifer = rand() < 0.25;
      const yaw = rand() * Math.PI * 2;
      if (conifer) {
        const H = 5 + rand() * 4, W = 2.3 + rand() * 1.0;
        trunkM.push(compose(p.x, 0, p.z, 0, yaw, 0, 1.2, 1.2, 1.2));
        trunkC.push(new THREE.Color().setScalar(0.8 + rand() * 0.3));
        coneM.push(compose(p.x, 0.8, p.z, 0, yaw, 0, W, H, W));
        coneC.push(new THREE.Color(0.85 + rand() * 0.2, 0.95 + rand() * 0.15, 0.85 + rand() * 0.2));
      } else {
        const s = 0.8 + rand() * 0.7;
        const trunkH = 2.6 + rand() * 1.4;
        const lean = (rand() - 0.5) * 0.08;
        const eul = new THREE.Euler(lean, yaw, lean * 0.7);
        trunkM.push(compose(p.x, 0, p.z, eul.x, eul.y, eul.z, 1.5 * s, trunkH, 1.5 * s));
        trunkC.push(new THREE.Color().setScalar(0.8 + rand() * 0.3));
        const R = 1.8 * s * (0.9 + rand() * 0.25);
        const top = new THREE.Vector3(0, trunkH, 0).applyEuler(eul);
        crownM.push(compose(p.x + top.x, top.y + R * 0.45, p.z + top.z, 0, yaw, 0, R, R * (0.85 + rand() * 0.25), R));
        const k = 0.82 + rand() * 0.3;
        crownC.push(rand() < 0.1
          ? new THREE.Color(1.25, 1.0, 0.55).multiplyScalar(k)       // a few autumn trees
          : new THREE.Color(0.9 + rand() * 0.15, 1.0, 0.85 + rand() * 0.15).multiplyScalar(k));
      }
      // tufts around trunk base
      for (let i = 0; i < 3; i++) {
        const a = rand() * 6.28, d = 0.5 + rand() * 0.8;
        tuftM.push(compose(p.x + Math.cos(a) * d, 0, p.z + Math.sin(a) * d, 0, rand() * 6.28, 0, 1.2, 1.2, 1.2));
        tuftC.push(new THREE.Color().setScalar(0.8 + rand() * 0.35));
      }
      treeCount++;
    }

    // ---- bushes
    const nearTree = (x, z, d) => placed.some((p) => Math.hypot(x - p.x, z - p.z) < d);
    for (let i = 0, n = 0; i < 80 && n < 14; i++) {
      const x = cx - lim + rand() * lim * 2, z = cz - lim + rand() * lim * 2;
      if (inPath(x, z, cx, cz, 0.9) || inPond(x, z, pondX, pondZ, 1.2) || nearTree(x, z, 2.4)) continue;
      const s = 0.6 + rand() * 0.7;
      bushM.push(compose(x, 0, z, 0, rand() * 6.28, 0, s * 1.2, s, s * 1.2));
      bushC.push(new THREE.Color().setScalar(0.8 + rand() * 0.35));
      n++;
    }

    // ---- flower beds
    for (let b = 0, made = 0; b < 40 && made < 5; b++) {
      const x = cx - lim + rand() * lim * 2, z = cz - lim + rand() * lim * 2;
      if (inPath(x, z, cx, cz, 1.5) || inPond(x, z, pondX, pondZ, 2) || nearTree(x, z, 3.2)) continue;
      made++;
      bushM.push(compose(x, 0, z, 0, 0, 0, 1.8, 0.45, 1.8));
      bushC.push(new THREE.Color(0.9, 1.0, 0.8));
      const palette = [FLOWER_COLOURS[Math.floor(rand() * 5)], FLOWER_COLOURS[Math.floor(rand() * 5)]];
      const nf = 12 + Math.floor(rand() * 8);
      for (let f = 0; f < nf; f++) {
        const a = rand() * 6.28, rr = Math.sqrt(rand()) * 1.5;
        const s = 0.8 + rand() * 0.6;
        flowerM.push(compose(x + Math.cos(a) * rr, 0.28 + rand() * 0.1, z + Math.sin(a) * rr, 0, 0, 0, s, s, s));
        flowerC.push(new THREE.Color(palette[rand() < 0.7 ? 0 : 1]));
      }
    }

    // ---- grass tufts: open lawn + path edges
    for (let i = 0, n = 0; i < 500 && n < 200; i++) {
      const x = cx - lim + rand() * lim * 2, z = cz - lim + rand() * lim * 2;
      if (inPath(x, z, cx, cz, 0.1) || inPond(x, z, pondX, pondZ, 0.2)) continue;
      const s = 0.8 + rand() * 0.9;
      tuftM.push(compose(x, 0, z, 0, rand() * 6.28, 0, s, s, s));
      tuftC.push(new THREE.Color().setScalar(0.75 + rand() * 0.4));
      n++;
    }
    for (let i = 0; i < 120; i++) {
      const side = rand() < 0.5 ? -1 : 1, off = side * (PATH_HALF + 0.12 + rand() * 0.45);
      const t = (rand() * 2 - 1) * (half - 1);
      const alongZ = rand() < 0.5;
      const x = alongZ ? cx + off : cx + t, z = alongZ ? cz + t : cz + off;
      if (inPath(x, z, cx, cz, -0.05) && Math.abs(Math.abs(alongZ ? z - cz : x - cx) - RING) < RING_HALF + 0.1) continue;
      if (inPond(x, z, pondX, pondZ, 0.2)) continue;
      const s = 0.9 + rand() * 0.9;
      tuftM.push(compose(x, PATH_Y * 0.5, z, 0, rand() * 6.28, 0, s, s, s));
      tuftC.push(new THREE.Color().setScalar(0.8 + rand() * 0.35));
    }

    // ---- benches: beside the two main paths, facing them
    const benchSpots = [];
    for (let k = 0, t = -half + BENCH_EVERY / 2; t <= half - PATH_W; t += BENCH_EVERY, k++) {
      const sideA = k % 2 ? 1 : -1, sideB = k % 2 ? -1 : 1;
      // beside the N-S path: bench at x offset, front faces the path
      benchSpots.push({ x: cx + sideA * BENCH_SIDE, z: cz + t, theta: sideA < 0 ? Math.PI / 2 : -Math.PI / 2 });
      // beside the E-W path
      benchSpots.push({ x: cx + t, z: cz + sideB * BENCH_SIDE, theta: sideB < 0 ? 0 : Math.PI });
    }
    for (const b of benchSpots) {
      if (inPath(b.x, b.z, cx, cz, 0.7) && Math.abs(b.x - cx) > PATH_HALF + 0.7 && Math.abs(b.z - cz) > PATH_HALF + 0.7) continue;
      if (Math.abs(b.x - cx) < 4 && Math.abs(b.z - cz) < 4) continue;        // keep the crossing clear
      if (inPond(b.x, b.z, pondX, pondZ, 1)) continue;
      // skip benches that would sit on a ring path
      const dx = Math.abs(b.x - cx), dz = Math.abs(b.z - cz);
      if (Math.abs(dx - RING) < RING_HALF + 0.7 || Math.abs(dz - RING) < RING_HALF + 0.7) continue;
      benchM.push(compose(b.x, PATH_Y, b.z, 0, b.theta, 0, 1, 1, 1));
      benchCount++;
    }

    // ---- lamp posts along main paths
    const lampT = [-24, -8, 8, 24];
    lampT.forEach((t, idx) => {
      const sA = idx % 2 ? 1 : -1;
      const off = PATH_HALF + 0.9;
      lampM.push(compose(cx + sA * off, PATH_Y, cz + t, 0, 0, 0, 1, 1, 1));
      lampM.push(compose(cx + t, PATH_Y, cz - sA * off, 0, 0, 0, 1, 1, 1));
    });
  }

  // ---- merged ground
  const grassMesh = new THREE.Mesh(mergeGeometries(grassParts), grassMat);
  grassMesh.receiveShadow = true;
  group.add(grassMesh);
  const pathMesh = new THREE.Mesh(mergeGeometries(pathParts), pathMat);
  pathMesh.receiveShadow = true;
  group.add(pathMesh);

  // ---- instanced props
  const add = (m) => { if (m) group.add(m); };
  add(instanced(trunkGeo, trunkMat, trunkM, trunkC, false, true));
  add(instanced(crownGeo, leafMat, crownM, crownC, false, true));
  add(instanced(coniferGeo, leafMat, coneM, coneC, false, true));
  add(instanced(bushGeo, leafMat, bushM, bushC, false, true));
  add(instanced(flowerGeo, flowerMat, flowerM, flowerC, false, false));
  add(instanced(tuftGeo, tuftMat, tuftM, tuftC, false, true));
  add(instanced(benchGeo, benchMat, benchM, null, false, true));
  add(instanced(lampPoleGeo, lampPoleMat, lampM, null, false, true));
  add(instanced(lampHeadGeo, lampHeadMat, lampM.map((m) => {
    const head = m.clone();
    head.multiply(new THREE.Matrix4().makeTranslation(0, 3.72, 0));
    return head;
  }), null, false, false));
  add(instanced(rockGeo, rockMat, rockM, rockC));
  add(instanced(reedGeo, reedMat, reedM, null, false, false));
  add(instanced(padGeo, padMat, padM, null, false, true));

  // optional per-frame animation: parksGroup.userData.update(elapsedSeconds)
  group.userData.update = (t) => {
    waterNormal.offset.set(t * 0.012, t * 0.007);
  };

  console.log('[parks]',
    'blocks:', centres.length,
    '| trees:', treeCount,
    '| benches:', benchCount,
    '| draw calls:', group.children.length);

  return group;
}

// Bug-fix notes
//  1. part() rotated AFTER translating, which swung grass/ring paths around the world
//     origin. Rotation now happens first (and the ring boxes need none).
//  2. Tree/bench lines mixed park-relative offsets with world coordinates, so some
//     landed at the world origin. They are now offset from each park centre.
//  3. inPond() was given a park-relative pond position but world-space tree positions.
//  4. Bench orientation is stored per bench instead of guessed from distance.
//  5. Trunk height used trunkH for position but a different scale for the mesh.
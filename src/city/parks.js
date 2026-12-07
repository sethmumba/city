// Park blocks (P in the map) - realism pass 2.
//
//  * Leaves: broadleaf trees, conifers and bushes are built from hundreds of
//    alpha-cut leaf / needle cards instead of solid lumps.
//  * Trunks: bark texture, root flare and real branches.
//  * Shadows: trees, bushes, benches, lamps, rocks and reeds now cast them.
//  * Wind: leaves, grass, reeds and flowers sway (gusts roll across the park).
//  * Grass: curved blades, much denser, worn soil along the path edges.
//  * Pond: two ripple layers moving against each other, smooth depth gradient.
//  * Flowers with stems and petals on soil beds, faceted mossy rocks.
//  * Same tree / bench / pond layout logic as before (extra detail uses its own RNG).
//
// Call  parksGroup.userData.update(timeSeconds)  every frame for wind and water.
// Needs renderer.shadowMap.enabled = true for shadows, and scene.environment
// for the water to reflect the sky.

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
const GRASS_EXTRA = 1000;                 // extra tufts per park - lower this if it lags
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
    const rnd = makeRng(9111);   // seeded so the city is identical after every reload
    ctx.fillStyle = 'rgb(205,205,205)';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 3500; i++) {
      const x = rnd() * size, y = rnd() * size;
      const len = 4 + rnd() * 7;
      const ang = -Math.PI / 2 + (rnd() - 0.5) * 1.3;
      const v = (140 + rnd() * 115) | 0;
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
    const rnd = makeRng(9127);
    ctx.fillStyle = 'rgb(200,200,200)';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 2600; i++) {
      const x = rnd() * size, y = rnd() * size;
      const r = 0.7 + rnd() * 1.8;
      const v = (120 + rnd() * 135) | 0;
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

// ---------------------------------------------------------------- local RNG + wind
// Cosmetic detail uses its own generator so it never shifts the shared rand() sequence.
function makeRng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const windTime = { value: 0 };

// Adds vertex sway to an instanced material. `bend` = sway grows with height (grass, reeds).
function addWind(mat, strength, bend) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTime;
    shader.vertexShader = 'uniform float uWindTime;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec2 wp = instanceMatrix[3].xz;
      #else
        vec2 wp = vec2(0.0);
      #endif
      float gust = 0.6 + 0.4 * sin(uWindTime * 0.35 + wp.x * 0.05 + wp.y * 0.03);
      float amp = ${strength.toFixed(4)} * gust * ${bend ? 'max(position.y, 0.0)' : '1.0'};
      float ph = wp.x * 0.37 + wp.y * 0.29 + position.x * 2.1 + position.z * 1.7;
      transformed.x += amp * (sin(uWindTime * 1.6 + ph) + 0.3 * sin(uWindTime * 4.3 + ph * 3.0));
      transformed.z += amp * 0.6 * cos(uWindTime * 1.3 + ph);`
    );
  };
  mat.customProgramCacheKey = () => `park-wind-${strength}-${bend}`;
  return mat;
}

// ---------------------------------------------------------------- foliage textures
// Built as DataTextures so transparent texels keep a leaf colour (no dark fringes).
function cutoutTexture(size, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  draw(ctx, size, makeRng(size + 17));
  const data = new Uint8Array(ctx.getImageData(0, 0, size, size).data);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 8) { data[i] = data[i + 1] = data[i + 2] = 190; }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function makeLeafTexture() {
  return cutoutTexture(256, (ctx, size, r) => {
    for (let i = 0; i < 90; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * size * 0.38;
      const len = 18 + r() * 14, v = (175 + r() * 80) | 0;
      ctx.save();
      ctx.translate(size / 2 + Math.cos(a) * d, size / 2 + Math.sin(a) * d);
      ctx.rotate(r() * Math.PI * 2);
      ctx.fillStyle = `rgb(${(v * 0.95) | 0},${v},${(v * 0.85) | 0})`;
      ctx.beginPath();
      ctx.moveTo(-len / 2, 0);
      ctx.quadraticCurveTo(0, -len * 0.42, len / 2, 0);
      ctx.quadraticCurveTo(0, len * 0.42, -len / 2, 0);
      ctx.fill();
      ctx.strokeStyle = 'rgba(90,100,70,0.6)';       // midrib
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(-len / 2, 0); ctx.lineTo(len / 2, 0); ctx.stroke();
      ctx.restore();
    }
  });
}

function makeNeedleTexture() {
  return cutoutTexture(256, (ctx, size, r) => {
    const twig = (x0, y0, x1, y1) => {
      for (let i = 0; i < 46; i++) {
        const t = i / 46, x = lerp(x0, x1, t), y = lerp(y0, y1, t);
        const dir = Math.atan2(y1 - y0, x1 - x0), len = 26 * (1 - t * 0.55);
        for (const side of [-1, 1]) {
          const a = dir + side * (0.8 + r() * 0.4), v = (170 + r() * 85) | 0;
          ctx.strokeStyle = `rgb(${(v * 0.92) | 0},${v},${(v * 0.9) | 0})`;
          ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); ctx.stroke();
        }
      }
    };
    const m = size / 2;
    twig(4, m, size - 6, m);
    twig(size * 0.25, m, size * 0.65, m - size * 0.3);
    twig(size * 0.25, m, size * 0.65, m + size * 0.3);
  });
}

function makeBarkTexture() {
  const tex = makeTileTexture(256, (ctx, size) => {
    const r = makeRng(5);
    ctx.fillStyle = 'rgb(180,180,180)';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 700; i++) {
      const x = r() * size, y = r() * size, len = 12 + r() * 50, v = (60 + r() * 195) | 0;
      ctx.strokeStyle = `rgba(${v},${v},${v},0.7)`;
      ctx.lineWidth = 1 + r() * 3;
      wrapDraw(size, (dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(x + dx, y + dy);
        ctx.lineTo(x + dx + (r() - 0.5) * 6, y + dy + len);
        ctx.stroke();
      });
    }
  });
  tex.repeat.set(2, 2);
  return tex;
}

// ---------------------------------------------------------------- organic geometry
// Faceted lumpy sphere (rocks) with a mossy top.
function rockGeometry(seed) {
  let g = new THREE.IcosahedronGeometry(1, 3);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3(), c = new THREE.Color();
  const dark = new THREE.Color(0x55524d), light = new THREE.Color(0xa8a49c), moss = new THREE.Color(0x56652f);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const n = vnoise(v.x * 1.7 + seed, v.y * 1.7 + v.z * 1.3) * 0.65 +
              vnoise(v.z * 4.5 - seed, v.x * 4.5 + v.y * 2.0) * 0.35;
    const k = 1 + (n - 0.5) * 0.8;
    pos.setXYZ(i, v.x * k, v.y * k, v.z * k);
    c.copy(dark).lerp(light, clamp01(n * 1.4 - 0.2));
    c.lerp(moss, clamp01((v.y - 0.35) * 1.6) * clamp01(vnoise(v.x * 5, v.z * 5) * 1.8 - 0.4));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// Indexed geometry from raw arrays. Both windings are indexed, so a card is visible
// from both sides while keeping the normal we chose (no dark back faces).
function cardGeometry(pos, nor, col, uv, tris) {
  const index = [];
  for (let i = 0; i < tris.length; i += 3) {
    index.push(tris[i], tris[i + 1], tris[i + 2], tris[i], tris[i + 2], tris[i + 1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

// Cloud of leaf cards filling several overlapping spheres: [x, y, z, radius].
function leafCluster(lobes, cardsPerUnit, size, low, high, seed) {
  const r = makeRng(seed);
  const pos = [], nor = [], col = [], uv = [], tris = [];
  const centre = new THREE.Vector3(), n = new THREE.Vector3(), a = new THREE.Vector3(),
        b = new THREE.Vector3(), p = new THREE.Vector3(), dir = new THREE.Vector3();
  const c = new THREE.Color();
  for (const [lx, ly, lz, lr] of lobes) {
    const count = Math.round(cardsPerUnit * lr * lr);
    for (let i = 0; i < count; i++) {
      dir.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      const depth = 0.55 + Math.sqrt(r()) * 0.45;
      centre.set(lx, ly, lz).addScaledVector(dir, lr * depth);
      n.set(r() - 0.5, r() - 0.5, r() - 0.5).addScaledVector(dir, 0.9).normalize();
      a.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(n).normalize();
      b.crossVectors(n, a);
      const s = size * (0.75 + r() * 0.5) * 0.5;
      // fake ambient occlusion: darker inside and underneath
      const t = clamp01((depth - 0.55) * 1.2 + dir.y * 0.4 + 0.25 + (r() - 0.5) * 0.3);
      c.copy(low).lerp(high, t);
      const base = pos.length / 3;
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        p.copy(centre).addScaledVector(a, u * s).addScaledVector(b, v * s);
        pos.push(p.x, p.y, p.z);
        // normals follow the crown shape, giving soft volumetric shading
        nor.push(dir.x * 0.8, dir.y * 0.8 + 0.35, dir.z * 0.8);
        col.push(c.r, c.g, c.b);
        uv.push((u + 1) / 2, (v + 1) / 2);
      }
      tris.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return cardGeometry(pos, nor, col, uv, tris);
}

// Whorls of drooping needle boughs. Unit height, ~0.5 radius.
function coniferFoliage(low, high) {
  const r = makeRng(41);
  const pos = [], nor = [], col = [], uv = [], tris = [];
  const c = new THREE.Color();
  const tiers = 15;
  for (let k = 0; k < tiers; k++) {
    const t = k / (tiers - 1);
    const y = 0.06 + t * 0.86;
    const reach = 0.52 * (1 - t) + 0.08;
    const boughs = 9 - Math.floor(t * 4);
    for (let j = 0; j < boughs; j++) {
      const ang = (j / boughs) * Math.PI * 2 + k * 0.7 + (r() - 0.5) * 0.4;
      const dx = Math.cos(ang), dz = Math.sin(ang);
      const len = reach * (0.8 + r() * 0.35), w = len * 0.38;
      const droop = len * (0.25 + r() * 0.2);
      const base = pos.length / 3;
      for (const [u, v] of [[0, -1], [1, -1], [1, 1], [0, 1]]) {
        pos.push(dx * len * u - dz * w * v, y + 0.05 - droop * u - Math.abs(v) * 0.015, dz * len * u + dx * w * v);
        nor.push(dx * 0.5, 0.85, dz * 0.5);
        c.copy(low).lerp(high, clamp01(u * 0.7 + t * 0.35));
        col.push(c.r, c.g, c.b);
        uv.push(u, (v + 1) / 2);
      }
      tris.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  // leader shoot at the very top
  for (let j = 0; j < 3; j++) {
    const ang = j * 2.1, dx = Math.cos(ang) * 0.06, dz = Math.sin(ang) * 0.06;
    const base = pos.length / 3;
    for (const [px, py, pz, u, v] of [[-dx, 0.86, -dz, 0, 0], [0, 1.06, 0, 1, 0.5], [dx, 0.86, dz, 0, 1]]) {
      pos.push(px, py, pz); nor.push(0, 1, 0); col.push(high.r, high.g, high.b); uv.push(u, v);
    }
    tris.push(base, base + 1, base + 2);
  }
  return cardGeometry(pos, nor, col, uv, tris);
}

// Trunk of unit height: root flare, gentle wobble and (optionally) limbs into the crown.
function trunkGeometry(topRadius, withBranches) {
  const trunk = new THREE.CylinderGeometry(topRadius, 0.17, 1, 12, 10).translate(0, 0.5, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const flare = 1 + Math.pow(clamp01(1 - y / 0.16), 2) * (0.7 + 0.35 * Math.sin(ang * 5));
    pos.setXYZ(i, x * flare + Math.sin(y * 7) * 0.015, y, z * flare);
  }
  trunk.computeVertexNormals();
  if (!withBranches) return trunk;
  const parts = [trunk];
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion();
  const limb = (from, to, r0, r1) => {
    const d = new THREE.Vector3().subVectors(to, from);
    const g = new THREE.CylinderGeometry(r1, r0, d.length(), 6, 1).translate(0, d.length() / 2, 0);
    g.applyQuaternion(q.setFromUnitVectors(up, d.normalize()));
    g.translate(from.x, from.y, from.z);
    parts.push(g);
  };
  const r = makeRng(77);
  for (let i = 0; i < 6; i++) {
    const ang = i * 2.4 + r() * 0.5, y0 = 0.6 + i * 0.065;
    const from = new THREE.Vector3(0, y0, 0);
    const mid = new THREE.Vector3(Math.cos(ang) * 0.35, y0 + 0.2 + r() * 0.08, Math.sin(ang) * 0.35);
    const tip = new THREE.Vector3(Math.cos(ang + 0.3) * 0.65, mid.y + 0.16 + r() * 0.1, Math.sin(ang + 0.3) * 0.65);
    limb(from, mid, 0.07, 0.042);
    limb(mid, tip, 0.042, 0.012);
  }
  limb(new THREE.Vector3(0, 0.98, 0), new THREE.Vector3(0.05, 1.4, -0.03), topRadius, 0.015);
  return mergeGeometries(parts);
}

// Clump of curved, tapering blades (grass and reeds).
function bladeClump({ blades, height, spread, width, lean, dark, light, seed }) {
  const r = makeRng(seed);
  const pos = [], nor = [], col = [], uv = [], tris = [];
  const c = new THREE.Color();
  for (let b = 0; b < blades; b++) {
    const a = r() * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
    const h = height * (0.6 + r() * 0.55), l = lean * (0.4 + r());
    const d = r() * spread, ox = Math.cos(a + 1) * d, oz = Math.sin(a + 1) * d;
    const base = pos.length / 3;
    for (let k = 0; k <= 3; k++) {
      const t = k / 3, w = k === 3 ? 0 : width * (1 - t * 0.65);
      const cx = ox + dx * l * t * t, cz = oz + dz * l * t * t, y = h * (t - 0.12 * t * t);
      c.copy(dark).lerp(light, t);
      for (const s of [-1, 1]) {
        pos.push(cx - dz * w * s, y, cz + dx * w * s);
        nor.push(dx * 0.25, 0.95, dz * 0.25);
        col.push(c.r, c.g, c.b);
        uv.push((s + 1) / 2, t);
      }
    }
    for (let k = 0; k < 3; k++) {
      const i = base + k * 2;
      tris.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    }
  }
  return cardGeometry(pos, nor, col, uv, tris);
}

// Six cupped petals around a dark gold eye. Tinted per instance.
function flowerGeometry() {
  const pos = [], nor = [], col = [], uv = [], tris = [];
  const tri = (points, shade) => {
    const base = pos.length / 3;
    points.forEach((p, i) => {
      pos.push(...p); nor.push(0, 1, 0); col.push(...shade[i]); uv.push(0, 0);
    });
    tris.push(base, base + 1, base + 2);
  };
  const white = [1, 1, 1], inner = [0.65, 0.65, 0.6], eye = [0.75, 0.5, 0.08];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const at = (ang, rr, y) => [Math.cos(ang) * rr, y, Math.sin(ang) * rr];
    tri([[0, 0, 0], at(a - 0.45, 0.09, 0.035), at(a, 0.14, 0.04)], [inner, white, white]);
    tri([[0, 0, 0], at(a, 0.14, 0.04), at(a + 0.45, 0.09, 0.035)], [inner, white, white]);
    tri([[0, 0.045, 0], at(a, 0.04, 0.02), at(a + 1.05, 0.04, 0.02)], [eye, eye, eye]);
  }
  return cardGeometry(pos, nor, col, uv, tris);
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

  const leafTex = makeLeafTexture();
  const needleTex = makeNeedleTexture();
  const barkTex = makeBarkTexture();
  const asBump = (tex) => { const t = tex.clone(); t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; return t; };

  const std = (o) => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, ...o });
  const grassMat = std({ map: grassTex, bumpMap: asBump(grassTex), bumpScale: 0.6, vertexColors: true, roughness: 0.97 });
  grassMat.name = 'grass';
  const pathMat = std({ map: gravelTex, bumpMap: asBump(gravelTex), bumpScale: 0.8, vertexColors: true, roughness: 0.92 });
  const trunkMat = std({ color: 0x7a634d, map: barkTex, bumpMap: asBump(barkTex), bumpScale: 1.2, roughness: 0.95 });
  const foliage = (map, strength) => addWind(std({ map, vertexColors: true, alphaTest: 0.45, alphaToCoverage: true, roughness: 0.8 }), strength, false);
  const leafMat = foliage(leafTex, 0.025);
  leafMat.name = 'leaf';
  const bushMat = foliage(leafTex, 0.02);
  const needleMat = foliage(needleTex, 0.006);
  needleMat.name = 'needle';
  const rockMat = std({ vertexColors: true, roughness: 0.92, flatShading: true });
  const flowerMat = addWind(std({ vertexColors: true, roughness: 0.6 }), 0.012, false);
  const stemMat = std({ color: 0x4a6b2a });
  const soilMat = std({ color: 0x4a3727, map: gravelTex, roughness: 1 });
  const tuftMat = addWind(std({ vertexColors: true, roughness: 0.9 }), 0.16, true);
  const reedMat = addWind(std({ vertexColors: true, roughness: 0.85 }), 0.07, true);
  const padMat = std({ vertexColors: true, roughness: 0.45, side: THREE.DoubleSide });
  const pondEdgeMat = std({ color: COLOUR.pondEdge, roughness: 0.95, map: gravelTex });

  const waterNormal2 = waterNormal.clone();
  waterNormal2.repeat.set(5, 5);
  waterNormal2.needsUpdate = true;
  const waterMat = new THREE.MeshPhysicalMaterial({
    vertexColors: true, color: 0xffffff, roughness: 0.04, metalness: 0.1, ior: 1.33,
    normalMap: waterNormal, normalScale: new THREE.Vector2(0.22, 0.22),
    clearcoat: 1, clearcoatRoughness: 0.03,
    clearcoatNormalMap: waterNormal2, clearcoatNormalScale: new THREE.Vector2(0.15, 0.15),
    transparent: true, opacity: 0.92, envMapIntensity: 1.5,
  });
  let pondFlow = 1; // pond ripple speed, slows to 0 as it freezes
  // Translucent pond ice sheet (opacity driven by setIce).
  const iceMat = new THREE.MeshPhysicalMaterial({
    vertexColors: true, color: 0xdbe7ee, roughness: 0.55, metalness: 0,
    transparent: true, opacity: 0, depthWrite: false,
    clearcoat: 0.4, clearcoatRoughness: 0.4,
  });
  const pondIce = [];

  // ---- geometry
  const trunkGeo = trunkGeometry(0.09, true);
  const pineTrunkGeo = trunkGeometry(0.02, false);

  const low = new THREE.Color(0x2c4a1c), high = new THREE.Color(0x93b552);
  const crownGeo = leafCluster([
    [0, 0, 0, 0.95], [0.7, -0.2, 0.25, 0.65], [-0.62, -0.1, 0.42, 0.62], [0.1, 0.55, -0.45, 0.65],
    [-0.25, 0.68, 0.3, 0.55], [0.45, -0.25, -0.62, 0.52], [-0.72, 0.18, -0.3, 0.48],
  ], 190, 0.36, low, high, 11);

  const coniferGeo = coniferFoliage(new THREE.Color(0x1b3522), new THREE.Color(0x5c8a4c));
  const bushGeo = leafCluster(
    [[0, 0.35, 0, 0.7], [0.45, 0.2, 0.2, 0.45], [-0.42, 0.2, -0.15, 0.48], [0, 0.25, -0.45, 0.4]],
    170, 0.28, new THREE.Color(0x263f1a), new THREE.Color(0x7da048), 23);
  const rockGeo = rockGeometry(3.3);
  const flowerGeo = flowerGeometry();
  const stemGeo = new THREE.CylinderGeometry(0.008, 0.012, 1, 4).translate(0, 0.5, 0);
  const bedGeo = new THREE.SphereGeometry(1, 24, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  const tuftGeo = bladeClump({ blades: 8, height: 0.34, spread: 0.12, width: 0.017, lean: 0.16,
    dark: new THREE.Color(0x35541f), light: new THREE.Color(0xa6c95c), seed: 31 });
  // reed height is ~1 here and gets scaled per instance
  const reedGeo = bladeClump({ blades: 9, height: 1, spread: 0.14, width: 0.022, lean: 0.28,
    dark: new THREE.Color(0x41602a), light: new THREE.Color(0xb0a85a), seed: 53 });
  const cattailGeo = mergeGeometries([
    part(new THREE.CylinderGeometry(0.008, 0.012, 1.05, 4), 0x6f7a3a, 0, 0.52, 0),
    part(new THREE.CapsuleGeometry(0.035, 0.13, 3, 8), 0x5a3a22, 0, 0.98, 0),
  ]);
  const padGeo = part(new THREE.CircleGeometry(0.35, 20, 0.25, Math.PI * 2 - 0.5), 0x3f7a3a, 0, 0, 0, -Math.PI / 2);
  const waterGeo = (() => {
    const g = new THREE.RingGeometry(0.001, 1, 64, 10);
    g.rotateX(-Math.PI / 2);
    const base = new THREE.Color(COLOUR.pond);
    const deep = base.clone().multiplyScalar(0.35), shallow = base.clone().lerp(new THREE.Color(0x6b7a55), 0.35);
    const pos = g.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      c.copy(deep).lerp(shallow, Math.pow(clamp01(Math.hypot(pos.getX(i), pos.getZ(i))), 2.2));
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
  const pineTrunkM = [], pineTrunkC = [], stemM = [], bedM = [], cattailM = [];
  const detail = makeRng(2024);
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
    const gg = new THREE.PlaneGeometry(half * 2, half * 2, 96, 96);
    gg.rotateX(-Math.PI / 2);
    gg.translate(cx, GRASS_Y, cz);
    {
      const pos = gg.attributes.position;
      const col = new Float32Array(pos.count * 3);
      const base = new THREE.Color(COLOUR.grass);
      const soil = new THREE.Color(0x7a6444), c = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i);
        const n = vnoise(x * 0.09, z * 0.09) * 0.65 + vnoise(x * 0.31 + 7, z * 0.31) * 0.35;
        const k = 0.78 + n * 0.45;
        c.setRGB(base.r * k, base.g * k, base.b * k * 0.95);
        // worn, ragged soil beside the paths
        const ax = Math.abs(x - cx), az = Math.abs(z - cz);
        const edgeDist = Math.min(ax, az, Math.abs(ax - RING), Math.abs(az - RING)) - PATH_HALF;
        c.lerp(soil, clamp01(1 - edgeDist / 1.1) * (0.3 + vnoise(x * 0.9, z * 0.9) * 0.7));
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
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

    // Translucent ice sheet just above the pond (setIce drives its opacity).
    const ice = new THREE.Mesh(waterGeo, iceMat);
    ice.scale.set(POND_W / 2, 1, POND_D / 2);
    ice.position.set(pondX, POND_Y + 0.035, pondZ);
    ice.visible = false;
    group.add(ice);
    pondIce.push(ice);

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
      if (i % 3 === 0) cattailM.push(compose(x, POND_Y, z, (detail() - 0.5) * 0.12, 0, (detail() - 0.5) * 0.12, 1, hh * 1.1, 1));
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
        pineTrunkM.push(compose(p.x, 0, p.z, 0, yaw, 0, 1.4, 0.8 + H * 0.9, 1.4));
        pineTrunkC.push(new THREE.Color().setScalar(0.8 + rand() * 0.3));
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
      bedM.push(compose(x, 0, z, 0, 0, 0, 1.7, 0.14, 1.7));
      const palette = [FLOWER_COLOURS[Math.floor(rand() * 5)], FLOWER_COLOURS[Math.floor(rand() * 5)]];
      const nf = 12 + Math.floor(rand() * 8);
      for (let f = 0; f < nf; f++) {
        const a = rand() * 6.28, rr = Math.sqrt(rand()) * 1.5;
        const s = 0.8 + rand() * 0.6;
        const fx = x + Math.cos(a) * rr, fy = 0.28 + rand() * 0.1, fz = z + Math.sin(a) * rr;
        const colour = new THREE.Color(palette[rand() < 0.7 ? 0 : 1]);
        // each placement becomes a little cluster of blooms
        for (let k = 0; k < 4; k++) {
          const ox = k ? (detail() - 0.5) * 0.45 : 0, oz = k ? (detail() - 0.5) * 0.45 : 0;
          const y = fy + (detail() - 0.5) * 0.1;
          flowerM.push(compose(fx + ox, y, fz + oz, (detail() - 0.5) * 0.5, detail() * 6.28, (detail() - 0.5) * 0.5, s, s, s));
          flowerC.push(colour);
          stemM.push(compose(fx + ox, 0, fz + oz, 0, 0, 0, 1, y, 1));
        }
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

    // ---- dense lawn: patchy, with taller grass around the pond
    for (let i = 0, n = 0; i < GRASS_EXTRA * 2 && n < GRASS_EXTRA; i++) {
      const x = cx - lim + detail() * lim * 2, z = cz - lim + detail() * lim * 2;
      if (inPath(x, z, cx, cz, 0.35) || inPond(x, z, pondX, pondZ, 0.2)) continue;
      const patch = vnoise(x * 0.13 + 3, z * 0.13);
      const s = 0.45 + patch * 0.8 + (inPond(x, z, pondX, pondZ, 2) ? 0.5 : 0);
      tuftM.push(compose(x, 0, z, 0, detail() * 6.28, 0, s, s, s));
      tuftC.push(new THREE.Color(0.8 + patch * 0.35, 0.9 + detail() * 0.2, 0.8).multiplyScalar(0.85 + detail() * 0.25));
      n++;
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
  // swaying foliage needs a matching depth material so its shadow moves too
  const swayShadow = (mesh, strength, bend) => {
    if (!mesh) return null;
    const m = mesh.material;
    mesh.customDepthMaterial = addWind(new THREE.MeshDepthMaterial({
      ...(Number(THREE.REVISION) < 182 ? { depthPacking: THREE.RGBADepthPacking } : {}),
      map: m.map, alphaTest: m.alphaTest,
    }), strength, bend);
    return mesh;
  };
  add(instanced(trunkGeo, trunkMat, trunkM, trunkC));
  add(instanced(pineTrunkGeo, trunkMat, pineTrunkM, pineTrunkC));
  add(swayShadow(instanced(crownGeo, leafMat, crownM, crownC), 0.025, false));
  add(swayShadow(instanced(coniferGeo, needleMat, coneM, coneC), 0.006, false));
  add(swayShadow(instanced(bushGeo, bushMat, bushM, bushC), 0.02, false));
  add(instanced(bedGeo, soilMat, bedM, null, false, true));
  add(instanced(stemGeo, stemMat, stemM, null, false, true));
  add(instanced(flowerGeo, flowerMat, flowerM, flowerC, false, true));
  add(instanced(tuftGeo, tuftMat, tuftM, tuftC, false, true));
  add(instanced(benchGeo, benchMat, benchM));
  add(instanced(lampPoleGeo, lampPoleMat, lampM));
  add(instanced(lampHeadGeo, lampHeadMat, lampM.map((m) => {
    const head = m.clone();
    head.multiply(new THREE.Matrix4().makeTranslation(0, 3.72, 0));
    return head;
  }), null, false, false));
  add(instanced(rockGeo, rockMat, rockM, rockC));
  add(swayShadow(instanced(reedGeo, reedMat, reedM), 0.07, true));
  add(instanced(cattailGeo, benchMat, cattailM));
  add(instanced(padGeo, padMat, padM, null, false, true));

  // per-frame animation: parksGroup.userData.update(elapsedSeconds)
  group.userData.update = (t) => {
    windTime.value = t;
    waterNormal.offset.set(t * 0.012 * pondFlow, t * 0.007 * pondFlow);
    waterNormal2.offset.set(-t * 0.019 * pondFlow, t * 0.011 * pondFlow);
  };

  // Ice on the pond: whitens the water and raises its roughness. Rebuilt from the
  // base colour each call so it thaws back. The pond is a single shared waterMat.
  const POND_BASE = new THREE.Color(0x2b4452);
  const POND_ICE = new THREE.Color(0xcfdde8);
  const POND_ROUGH = 0.04;
  group.userData.setIce = (amount) => {
    const k = Math.max(0, Math.min(1, amount));
    waterMat.color.copy(POND_BASE).lerp(POND_ICE, k * 0.9);
    waterMat.roughness = POND_ROUGH + (0.35 - POND_ROUGH) * k;
    iceMat.opacity = k * 0.82;
    for (const m of pondIce) m.visible = k > 0.01;
    pondFlow = 1 - 0.95 * k;
  };
  group.userData.iceMat = iceMat;

  console.log('[parks]',
    'blocks:', centres.length,
    '| trees:', treeCount,
    '| benches:', benchCount,
    '| draw calls:', group.children.length);

  return group;
}
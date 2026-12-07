// Roads (realism pass).
// Same layout as before: 16 m roads, 3 m sidewalks at +/-6.5, intersection
// squares, dashed centre lines, stop lines, zebras, bridges with railings and piers.
//
// What changed:
//  - Geometry is merged per material (a few meshes instead of thousands) with
//    world-space UVs, so textures tile at a constant real-world scale.
//  - Asphalt: aggregate, patches, utility-cut repairs, cracks; bump. Wheel-track
//    wear strips down each lane. Manhole covers at intersections.
//  - Paint: worn/chipped (alpha-tested), thinner dashes (0.25 m, was 1 m).
//  - Sidewalks are real raised slabs: paving slabs with joints + stains, a stone
//    kerb strip on the road edge, vertical curb faces, and outer faces down to
//    the ground so nothing floats.
//  - Bridges: deck underside, concrete piers, and a proper railing (posts, rails,
//    balusters) moved to the outer edge instead of the middle of the sidewalk.
//  - Fixes: zebra stripes were mis-centred on two of the four approaches and
//    spilled onto the sidewalk; dashes started 1 m inside the 14 m limit.
//  - Local seeded PRNG only; the shared rand() stream is untouched.

import * as THREE from 'three';
import { CITY, COLOUR } from '../config.js';

// ---- constants -------------------------------------------------------------

const ROAD_Y = CITY.roadY;          // 0.02
const MARK_Y = 0.05;                // paint (was 0.08; closer = more painted-on)
const WEAR_Y = 0.035;               // tyre wear, between asphalt and paint
const SW_Y = CITY.sidewalkY;        // 0.17
const GROUND_TOP = -0.1;
const DECK_BOTTOM = -0.7;           // bridge deck underside
const HALF_ROAD = CITY.halfRoad;
const HALF_SIDE = 1.5;
const SIDE_OFF = HALF_ROAD - HALF_SIDE; // 6.5
const LANE_W = CITY.laneWidth;
const DASH_FROM = 14;
const STOP_FROM = 12.5;
const STOP_THICK = 0.4;
const ZEBRA_IN = 8.5;
const ZEBRA_OUT = 11.5;
const DASH_LEN = 2, DASH_GAP = 4, DASH_W = 0.25;
const CURB_W = 0.25;
const RAIL_OFF = HALF_ROAD - 0.15;  // railing sits on the outer edge
const EPS = 1e-3;

// ---- helpers ---------------------------------------------------------------

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const css = (c) => '#' + new THREE.Color(c).getHexString();
const shadeCss = (c, k) => '#' + new THREE.Color(c).multiplyScalar(k).getHexString();

function mkCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function makeTex(canvas, { srgb = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

function grain(ctx, W, H, amp, rng) {
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * amp;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

function wrapped(W, H, fn) {
  for (const dx of [-W, 0, W]) for (const dy of [-H, 0, H]) fn(dx, dy);
}

function blotches(ctx, S, rng, n, rMin, rMax, aMin, aMax) {
  for (let i = 0; i < n; i++) {
    const x = rng() * S, y = rng() * S, r = rMin + rng() * (rMax - rMin);
    const tint = rng() < 0.5 ? '0,0,0' : '255,255,255';
    const a = aMin + rng() * (aMax - aMin);
    wrapped(S, S, (dx, dy) => {
      const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      g.addColorStop(0, `rgba(${tint},${a})`);
      g.addColorStop(1, `rgba(${tint},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    });
  }
}

// ---- textures --------------------------------------------------------------

const T_ASPHALT = 6, T_SLAB = 6, T_CURB = 2, T_PIER = 4, T_PAINT = 4;

function makeAsphalt(base) {
  const S = 512;
  const c = mkCanvas(S, S);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const rng = mulberry32(11);
  ctx.fillStyle = css(base); ctx.fillRect(0, 0, S, S);
  blotches(ctx, S, rng, 40, 40, 140, 0.03, 0.08);

  // utility-cut repair patches (darker, straight edges)
  for (let i = 0; i < 3; i++) {
    const x = rng() * S, y = rng() * S, w = 80 + rng() * 120, h = 14 + rng() * 22;
    wrapped(S, S, (dx, dy) => {
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.fillRect(x + dx, y + dy, w, h);
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + dx + 0.5, y + dy + 0.5, w, h);
    });
  }

  // aggregate specks
  for (let i = 0; i < 9000; i++) {
    const v = rng();
    ctx.fillStyle = v < 0.5 ? `rgba(255,255,255,${0.05 + rng() * 0.12})` : `rgba(0,0,0,${0.08 + rng() * 0.15})`;
    ctx.fillRect(rng() * S, rng() * S, 1 + rng(), 1 + rng());
  }

  // cracks
  ctx.strokeStyle = 'rgba(10,10,10,0.55)';
  ctx.lineWidth = 0.8;
  for (let i = 0; i < 6; i++) {
    let x = rng() * S, y = rng() * S, a = rng() * 6.28;
    for (let k = 0; k < 36; k++) {
      const len = 5 + rng() * 9;
      const nx = x + Math.cos(a) * len, ny = y + Math.sin(a) * len;
      wrapped(S, S, (dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(x + dx, y + dy);
        ctx.lineTo(nx + dx, ny + dy);
        ctx.stroke();
      });
      x = nx; y = ny; a += (rng() - 0.5) * 0.9;
    }
  }
  grain(ctx, S, S, 16, rng);
  return c;
}

function makePaint() {
  const S = 256;
  const c = mkCanvas(S, S);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const rng = mulberry32(22);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 55; i++) {
    const x = rng() * S, y = rng() * S, r = 6 + rng() * 26;
    wrapped(S, S, (dx, dy) => {
      const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      g.addColorStop(0, `rgba(0,0,0,${0.5 + rng() * 0.5})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    });
  }
  ctx.globalCompositeOperation = 'source-over';
  const img = ctx.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const s = 232 + rng() * 23;
    d[i] = d[i + 1] = d[i + 2] = s;
    d[i + 3] = Math.max(0, d[i + 3] - rng() * 90);
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function makeWear() {
  const W = 64, H = 256;
  const c = mkCanvas(W, H);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const rng = mulberry32(33);
  const ph = [0, 1, 2].map(() => rng() * 6.28);
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let k = 0; k < 3; k++) n += Math.sin((2 * Math.PI * (k + 1) * 2 * y) / H + ph[k]);
    n = 0.65 + (n / 3) * 0.35;
    for (let x = 0; x < W; x++) {
      const u = (x - W / 2) / (W * 0.26);
      const a = 0.28 * Math.exp(-u * u) * n;
      const i = (y * W + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
      img.data[i + 3] = a * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function makeSlab(base) {
  const S = 512, N = 4, P = S / N; // 4 x 4 slabs of 1.5 m
  const col = mkCanvas(S, S), bmp = mkCanvas(S, S);
  const cx = col.getContext('2d', { willReadFrequently: true });
  const bx = bmp.getContext('2d', { willReadFrequently: true });
  const rng = mulberry32(44);
  bx.fillStyle = 'rgb(128,128,128)'; bx.fillRect(0, 0, S, S);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      cx.fillStyle = shadeCss(base, 0.93 + rng() * 0.12);
      cx.fillRect(i * P, j * P, P, P);
    }
  }
  blotches(cx, S, rng, 22, 30, 110, 0.03, 0.07);
  for (let i = 0; i < 60; i++) { // gum / stains
    cx.fillStyle = `rgba(30,28,26,${0.1 + rng() * 0.2})`;
    cx.beginPath(); cx.arc(rng() * S, rng() * S, 1 + rng() * 1.8, 0, 6.28); cx.fill();
  }
  grain(cx, S, S, 18, rng);
  grain(bx, S, S, 14, rng);
  for (let k = 0; k < N; k++) { // joints
    const p = k * P;
    cx.fillStyle = 'rgba(25,25,25,0.55)';
    cx.fillRect(p, 0, 2, S); cx.fillRect(0, p, S, 2);
    cx.fillStyle = 'rgba(255,255,255,0.12)';
    cx.fillRect(p + 2, 0, 1, S); cx.fillRect(0, p + 2, S, 1);
    bx.fillStyle = 'rgb(40,40,40)';
    bx.fillRect(p, 0, 3, S); bx.fillRect(0, p, S, 3);
  }
  return { col, bmp };
}

function makeConcrete(base, S, panels = 0) {
  const c = mkCanvas(S, S);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const rng = mulberry32(55 + S + panels);
  ctx.fillStyle = css(base); ctx.fillRect(0, 0, S, S);
  blotches(ctx, S, rng, 14, S * 0.1, S * 0.4, 0.03, 0.07);
  for (let i = 0; i < 14; i++) { // rain streaks
    const x = rng() * (S - 6), len = S * (0.2 + rng() * 0.6);
    const g = ctx.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0, 'rgba(20,20,15,0.16)');
    g.addColorStop(1, 'rgba(20,20,15,0)');
    ctx.fillStyle = g; ctx.fillRect(x, 0, 2 + rng() * 3, len);
  }
  grain(ctx, S, S, 22, rng);
  if (panels) {
    const step = S / panels;
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    for (let i = 0; i < panels; i++) {
      ctx.fillRect(i * step, 0, 2, S);
      ctx.fillRect(0, i * step, S, 2);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    for (let i = 0; i < panels; i++) {
      for (let j = 0; j < panels; j++) {
        for (const [fx, fy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
          ctx.beginPath();
          ctx.arc(i * step + step * fx, j * step + step * fy, 2.5, 0, 6.28);
          ctx.fill();
        }
      }
    }
  }
  return c;
}

// ---- merged geometry with world-space UVs ----------------------------------

class Bucket {
  constructor(tile) {
    this.t = tile;
    this.p = [];
    this.n = [];
    this.u = [];
  }

  quad(a, b, c, d, ua, ub, uc, ud) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1];
    let ny = e1[2] * e2[0] - e1[0] * e2[2];
    let nz = e1[0] * e2[1] - e1[1] * e2[0];
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (const [P, U] of [[a, ua], [b, ub], [c, uc], [a, ua], [c, uc], [d, ud]]) {
      this.p.push(P[0], P[1], P[2]);
      this.n.push(nx, ny, nz);
      this.u.push(U[0], U[1]);
    }
  }

  top(x0, z0, x1, z1, y, uvf) {
    if (x1 < x0) [x0, x1] = [x1, x0];
    if (z1 < z0) [z0, z1] = [z1, z0];
    if (x1 - x0 < 1e-6 || z1 - z0 < 1e-6) return;
    const t = this.t;
    const f = uvf || ((x, z) => [x / t, z / t]);
    this.quad([x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0],
      f(x0, z0), f(x0, z1), f(x1, z1), f(x1, z0));
  }

  bottom(x0, z0, x1, z1, y) {
    const t = this.t;
    this.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1],
      [x0 / t, z0 / t], [x1 / t, z0 / t], [x1 / t, z1 / t], [x0 / t, z1 / t]);
  }

  faceX(x, z0, z1, y0, y1, dir) {
    if (y1 - y0 < 1e-6 || Math.abs(z1 - z0) < 1e-6) return;
    const t = this.t;
    if (dir > 0) {
      this.quad([x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1],
        [z1 / t, y0 / t], [z0 / t, y0 / t], [z0 / t, y1 / t], [z1 / t, y1 / t]);
    } else {
      this.quad([x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0],
        [z0 / t, y0 / t], [z1 / t, y0 / t], [z1 / t, y1 / t], [z0 / t, y1 / t]);
    }
  }

  faceZ(z, x0, x1, y0, y1, dir) {
    if (y1 - y0 < 1e-6 || Math.abs(x1 - x0) < 1e-6) return;
    const t = this.t;
    if (dir > 0) {
      this.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z],
        [x0 / t, y0 / t], [x1 / t, y0 / t], [x1 / t, y1 / t], [x0 / t, y1 / t]);
    } else {
      this.quad([x1, y0, z], [x0, y0, z], [x0, y1, z], [x1, y1, z],
        [x1 / t, y0 / t], [x0 / t, y0 / t], [x0 / t, y1 / t], [x1 / t, y1 / t]);
    }
  }

  box(x0, y0, z0, x1, y1, z1) { // no bottom face
    this.top(x0, z0, x1, z1, y1);
    this.faceX(x1, z0, z1, y0, y1, 1);
    this.faceX(x0, z0, z1, y0, y1, -1);
    this.faceZ(z1, x0, x1, y0, y1, 1);
    this.faceZ(z0, x0, x1, y0, y1, -1);
  }

  get triangles() { return this.p.length / 9; }

  build(mat) {
    if (!this.p.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.u), 2));
    geo.computeBoundingSphere();
    return new THREE.Mesh(geo, mat);
  }
}

// ---- build -----------------------------------------------------------------

export function createRoads() {
  const g = new THREE.Group();

  // Road centre lines: one per road, i = 0..blocks (blocks+1 roads each way).
  const centres = [];
  for (let i = 0; i <= CITY.blocks; i++) centres.push(CITY.roadCentre(i));

  // Textures + materials
  const asphaltCanvas = makeAsphalt(COLOUR.road);
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: makeTex(asphaltCanvas),
    bumpMap: makeTex(asphaltCanvas, { srgb: false }),
    bumpScale: 0.5,
    roughness: 0.92, metalness: 0,
  });
  const slabTex = makeSlab(COLOUR.sidewalk);
  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: makeTex(slabTex.col),
    bumpMap: makeTex(slabTex.bmp, { srgb: false }),
    bumpScale: 0.8,
    roughness: 0.9, metalness: 0,
  });
  const curbMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: makeTex(makeConcrete(new THREE.Color(COLOUR.sidewalk).multiplyScalar(0.92), 128)),
    roughness: 0.88, metalness: 0,
  });
  const pierMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: makeTex(makeConcrete(COLOUR.embankment, 256, 2)),
    roughness: 0.9, metalness: 0,
  });
  const railingMat = new THREE.MeshStandardMaterial({
    color: COLOUR.railing, roughness: 0.45, metalness: 0.35,
  });
  const paintTex = makeTex(makePaint());
  const paintOpts = {
    map: paintTex, alphaTest: 0.5, roughness: 0.7, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  };
  const lineMat = new THREE.MeshStandardMaterial({ ...paintOpts, color: COLOUR.centreLine });
  const zebraMat = new THREE.MeshStandardMaterial({ ...paintOpts, color: COLOUR.zebra });
  const wearMat = new THREE.MeshStandardMaterial({
    map: makeTex(makeWear()), transparent: true, depthWrite: false,
    roughness: 1, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });

  // Buckets (one merged mesh per material)
  const asphalt = new Bucket(T_ASPHALT);
  const slab = new Bucket(T_SLAB);
  const curb = new Bucket(T_CURB);
  const pier = new Bucket(T_PIER);
  const rail = new Bucket(2);
  const line = new Bucket(T_PAINT);
  const zebraB = new Bucket(T_PAINT);
  const wear = new Bucket(1);

  const rect = (b, w, d, x, z, y) => b.top(x - w / 2, z - d / 2, x + w / 2, z + d / 2, y);

  // Raised sidewalk piece. inner/outer: arrays of 'xmin'|'xmax'|'zmin'|'zmax'.
  function edgeFace(s, x0, z0, x1, z1, y0, y1) {
    if (s === 'xmin') curb.faceX(x0, z0, z1, y0, y1, -1);
    else if (s === 'xmax') curb.faceX(x1, z0, z1, y0, y1, 1);
    else if (s === 'zmin') curb.faceZ(z0, x0, x1, y0, y1, -1);
    else curb.faceZ(z1, x0, x1, y0, y1, 1);
  }
  function sidewalk(x0, z0, x1, z1, inner, outer, outerBottom) {
    for (const s of inner) edgeFace(s, x0, z0, x1, z1, ROAD_Y, SW_Y);
    for (const s of outer) edgeFace(s, x0, z0, x1, z1, outerBottom, SW_Y);
    let a = x0, b = z0, c = x1, d = z1;
    for (const s of inner) {
      if (s === 'xmin') { curb.top(a, b, a + CURB_W, d, SW_Y); a += CURB_W; }
      else if (s === 'xmax') { curb.top(c - CURB_W, b, c, d, SW_Y); c -= CURB_W; }
      else if (s === 'zmin') { curb.top(a, b, c, b + CURB_W, SW_Y); b += CURB_W; }
      else { curb.top(a, d - CURB_W, c, d, SW_Y); d -= CURB_W; }
    }
    slab.top(a, b, c, d, SW_Y);
  }

  // Zebra: stripes parallel to traffic, 0.5 wide x 3 long, every 1 unit across the
  // 10-wide carriageway. laneAt is the road centreline (stripes span +/-5 around it).
  function zebra(bandStart, bandEnd, laneAt, alongX) {
    const stripeW = 0.5;
    let ac = -5 + stripeW / 2;
    while (ac < 5) {
      if (alongX) rect(zebraB, bandEnd - bandStart, stripeW, (bandStart + bandEnd) / 2, laneAt + ac, MARK_Y);
      else rect(zebraB, stripeW, bandEnd - bandStart, laneAt + ac, (bandStart + bandEnd) / 2, MARK_Y);
      ac += 1;
    }
  }

  // Stop line: covers only the approaching lane (width LANE_W).
  function stopLine(laneMin, laneMax, fromCentre, alongX) {
    if (alongX) rect(line, STOP_THICK, laneMax - laneMin, fromCentre, (laneMin + laneMax) / 2, MARK_Y);
    else rect(line, laneMax - laneMin, STOP_THICK, (laneMin + laneMax) / 2, fromCentre, MARK_Y);
  }

  function dashes(x0, z0, x1, z1, alongX) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    let d = 0;
    while (d < len) {
      const seg = Math.min(DASH_LEN, len - d);
      const t = (d + seg / 2) / len; // dash centre (starts exactly at the limit)
      const x = x0 + (x1 - x0) * t;
      const z = z0 + (z1 - z0) * t;
      if (alongX) rect(line, seg, DASH_W, x, z, MARK_Y);
      else rect(line, DASH_W, seg, x, z, MARK_Y);
      d += DASH_LEN + DASH_GAP;
    }
  }

  // Tyre-wear strips: 2 wheel tracks per lane, across a whole segment.
  function wearStrips(fixed, from, to, alongX) {
    for (const lane of [-1, 1]) {
      for (const tr of [-1, 1]) {
        const c = fixed + lane * (LANE_W / 2) + tr * 0.9;
        const w0 = c - 0.4, w1 = c + 0.4;
        if (alongX) {
          wear.top(from, w0, to, w1, WEAR_Y, (x, z) => [(z - w0) / 0.8, x / 8]);
        } else {
          wear.top(w0, from, w1, to, WEAR_Y, (x, z) => [(x - w0) / 0.8, z / 8]);
        }
      }
    }
  }

  // Railing along z on both sides of a bridge segment.
  function bridgeRailing(cx, z0, z1) {
    const len = z1 - z0;
    for (const sx of [-1, 1]) {
      const xc = cx + sx * RAIL_OFF;
      const nPosts = Math.max(1, Math.round(len / 2));
      for (let k = 0; k <= nPosts; k++) {
        const pz = z0 + 0.07 + (k * (len - 0.14)) / nPosts;
        rail.box(xc - 0.07, SW_Y, pz - 0.07, xc + 0.07, 1.27, pz + 0.07);
      }
      rail.box(xc - 0.08, 1.17, z0, xc + 0.08, 1.27, z1);   // top rail
      rail.box(xc - 0.03, 0.62, z0, xc + 0.03, 0.68, z1);   // mid rail
      rail.box(xc - 0.03, 0.27, z0, xc + 0.03, 0.33, z1);   // low rail
      const m = Math.max(1, Math.floor(len / 0.4));
      for (let j = 0; j < m; j++) {
        const bz = z0 + ((j + 0.5) * len) / m;
        rail.box(xc - 0.015, SW_Y, bz - 0.015, xc + 0.015, 1.17, bz + 0.015);
      }
    }
  }

  // ---- Intersections: 16x16 asphalt at ROAD_Y ----
  for (const cx of centres) {
    for (const cz of centres) {
      rect(asphalt, 16, 16, cx, cz, ROAD_Y);
    }
  }

  // ---- N-S road segments between intersections ----
  for (const cx of centres) {
    for (let i = 0; i < centres.length - 1; i++) {
      const A = centres[i];      // intersection to the north
      const B = centres[i + 1];  // intersection to the south (B > A)
      const z0 = A + HALF_ROAD;
      const z1 = B - HALF_ROAD;
      const river = z0 >= CITY.riverZ0 - EPS && z1 <= CITY.riverZ1 + EPS;

      asphalt.top(cx - 8, z0, cx + 8, z1, ROAD_Y);
      wearStrips(cx, z0, z1, false);
      const outerBottom = river ? DECK_BOTTOM : GROUND_TOP;
      sidewalk(cx - SIDE_OFF - HALF_SIDE, z0, cx - SIDE_OFF + HALF_SIDE, z1, ['xmax'], ['xmin'], outerBottom);
      sidewalk(cx + SIDE_OFF - HALF_SIDE, z0, cx + SIDE_OFF + HALF_SIDE, z1, ['xmin'], ['xmax'], outerBottom);
      dashes(cx, A + DASH_FROM, cx, B - DASH_FROM, false);

      if (river) {
        curb.bottom(cx - 8, z0, cx + 8, z1, DECK_BOTTOM); // deck underside
        bridgeRailing(cx, z0, z1);
        for (let pz = CITY.riverZ0 + 8; pz < CITY.riverZ1 - 8; pz += 16) {
          for (const sx of [-1, 1]) {
            pier.box(cx + sx * 2 - 1, -6, pz - 2, cx + sx * 2 + 1, 0, pz + 2);
          }
        }
      } else {
        // North approach to A: heading north (-z), left lane = west = cx-5..cx
        stopLine(cx - LANE_W, cx, A + STOP_FROM, false);
        zebra(A + ZEBRA_IN, A + ZEBRA_OUT, cx, false);
        // South approach to B: heading south (+z), left lane = east = cx..cx+5
        stopLine(cx, cx + LANE_W, B - STOP_FROM, false);
        zebra(B - ZEBRA_OUT, B - ZEBRA_IN, cx, false);
      }
    }
  }

  // ---- E-W road segments between intersections ----
  for (const cz of centres) {
    for (let i = 0; i < centres.length - 1; i++) {
      const A = centres[i];      // intersection to the west
      const B = centres[i + 1];  // intersection to the east (B > A)
      const x0 = A + HALF_ROAD;
      const x1 = B - HALF_ROAD;

      asphalt.top(x0, cz - 8, x1, cz + 8, ROAD_Y);
      wearStrips(cz, x0, x1, true);
      sidewalk(x0, cz - SIDE_OFF - HALF_SIDE, x1, cz - SIDE_OFF + HALF_SIDE, ['zmax'], ['zmin'], GROUND_TOP);
      sidewalk(x0, cz + SIDE_OFF - HALF_SIDE, x1, cz + SIDE_OFF + HALF_SIDE, ['zmin'], ['zmax'], GROUND_TOP);
      dashes(A + DASH_FROM, cz, B - DASH_FROM, cz, true);

      // West approach to A: heading west (-x), left lane = south = cz..cz+5
      stopLine(cz, cz + LANE_W, A + STOP_FROM, true);
      zebra(A + ZEBRA_IN, A + ZEBRA_OUT, cz, true);
      // East approach to B: heading east (+x), left lane = north = cz-5..cz
      stopLine(cz - LANE_W, cz, B - STOP_FROM, true);
      zebra(B - ZEBRA_OUT, B - ZEBRA_IN, cz, true);
    }
  }

  // ---- Sidewalk corner squares at every intersection ----
  for (const cx of centres) {
    for (const cz of centres) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const x = cx + sx * SIDE_OFF, z = cz + sz * SIDE_OFF;
          sidewalk(x - HALF_SIDE, z - HALF_SIDE, x + HALF_SIDE, z + HALF_SIDE,
            [sx > 0 ? 'xmin' : 'xmax', sz > 0 ? 'zmin' : 'zmax'], [], GROUND_TOP);
        }
      }
    }
  }

  // ---- Meshes ----
  const add = (bucket, mat, { cast = false, order = 0 } = {}) => {
    const m = bucket.build(mat);
    if (!m) return;
    m.castShadow = cast;
    m.receiveShadow = true;
    m.renderOrder = order;
    g.add(m);
  };
  add(asphalt, roadMat);
  add(wear, wearMat, { order: 1 });
  add(slab, sidewalkMat);
  add(curb, curbMat, { cast: true });
  add(pier, pierMat, { cast: true });
  add(rail, railingMat, { cast: true });
  add(line, lineMat, { order: 2 });
  add(zebraB, zebraMat, { order: 2 });

  // ---- Manhole covers at intersections ----
  const rng = mulberry32(77);
  const holeGeo = new THREE.CircleGeometry(0.45, 20).rotateX(-Math.PI / 2);
  const holeMat = new THREE.MeshStandardMaterial({
    color: 0x2a2a2c, roughness: 0.55, metalness: 0.3,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const holes = new THREE.InstancedMesh(holeGeo, holeMat, centres.length * centres.length);
  const hm = new THREE.Matrix4();
  let hi = 0;
  for (const cx of centres) {
    for (const cz of centres) {
      hm.makeTranslation(cx + 2 + rng() * 2, MARK_Y - 0.005, cz + 2 + rng() * 2);
      holes.setMatrixAt(hi++, hm);
    }
  }
  holes.receiveShadow = true;
  if (typeof holes.computeBoundingSphere === 'function') holes.computeBoundingSphere();
  else holes.frustumCulled = false;
  g.add(holes);

  const tris = [asphalt, wear, slab, curb, pier, rail, line, zebraB]
    .reduce((s, b) => s + b.triangles, 0) + hi * 20;
  console.log('[roads] meshes:', g.children.length, '| triangles:', Math.round(tris));

  // Expose shared materials so the wet-surfaces step can cache them once.
  g.userData.roadMat = roadMat;
  g.userData.sidewalkMat = sidewalkMat;

  return g;
}
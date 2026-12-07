// src/agents/personModels.js — a library of distinct, fixed-size people.
//
// v2 (realism pass). Same VARIANTS / palettes / exports as before, but every character is now
// built from smooth lofted anatomy (rounded limbs with thigh/calf/forearm shape, neck, jaw,
// ears, nose, eyes, brows, lips, hands with fingers, shaped shoes with soles and laces,
// collars, plackets, buttons, lapels, folded skirts, hair shells) instead of boxes and cones.
//
// makePersonParts(variant) returns merged geometries plus the rig numbers people.js animates:
//
//   body     pelvis, torso, shoulders, clothing, long hair, bag          (origin = hip joint)
//   head     neck + head + face + hair + hat                             (origin = middle of the neck)
//   leg      thigh,  hangs below its origin                              (origin = hip joint)
//   shin     knee + calf + shoe,  hangs below its origin                 (origin = knee joint)
//   arm      upper arm incl. sleeve                                      (origin = shoulder joint)
//   forearm  elbow + forearm + hand                                      (origin = elbow joint)
//   dims     { h, legH, torsoH, shoulderY, shX, hipX, lean, speed, thighL, upperL, neckY }
//
// Colours: every vertex has a fixed colour AND a "slot" number that says which per-instance
// colour (if any) multiplies it:
//   0 = fixed (hair, shoes, eyes, bags...)   1 = top / shirt colour
//   2 = trousers / skirt colour              3 = skin tone
// Per-vertex roughness (aRough) and baked shading (colour) are also stored, and the material
// adds a faint warm rim to skin so it does not look like plastic.
//
// Facing +Z, feet at y = 0 once the leg is placed at legH. No instance scaling anywhere.
import * as THREE from 'three';

// ---------------------------------------------------------------------------
// palettes
// ---------------------------------------------------------------------------
export const SKIN_TONES = [0xf1d0b0, 0xe8c090, 0xd4a880, 0xbf9060, 0x9a6b45, 0x7a5033, 0x5a3a26];
export const SKIN_SETS = {
  any: [0, 1, 2, 3, 4, 5, 6],
  fair: [0, 1, 2],
  mid: [1, 2, 3, 4],
  deep: [4, 5, 6],
};

export const TOP_PALETTES = {
  casual: [0x4a5a6a, 0x6b5b4a, 0x8a8a92, 0xb5473f, 0x3f7a5a, 0xc9a24a, 0x2f4f7f, 0xd8d4c8, 0x222222, 0x5f8fa8, 0xa8553a, 0x6f7f4a],
  bright: [0xb5473f, 0x3f7a5a, 0xc9a24a, 0x2f6fb0, 0xd8d4c8, 0x8a3f6a, 0x5fb0c8, 0xe08a3a, 0xd05a7a, 0x7a5fb0],
  dark: [0x1f2430, 0x2c2c34, 0x3a3f4a, 0x4a3a2a, 0x2a3a2a, 0x5a4a4a, 0x222222],
  muted: [0x6b5b4a, 0x8a8a92, 0x5a4a4a, 0x7a6a5a, 0x4a5a6a, 0x9a8f7a, 0x6f7f6a],
  suit: [0x1e2430, 0x2c2c34, 0x3a3f4a, 0x4a4a52],
};

export const BOTTOM_PALETTES = {
  denim: [0x2c3e5a, 0x3a4a6a, 0x1f2a40, 0x4a5a78, 0x5a6a88],
  dark: [0x1f1f24, 0x2a2a30, 0x33333a, 0x262a33],
  khaki: [0x7a6a50, 0x8a7a5a, 0x5a5a48, 0x9a8a68],
  mixed: [0x2c3e5a, 0x7a6a50, 0x1f1f24, 0x6a3a3a, 0x4a5a48, 0x58585e],
  suit: [0x1e2430, 0x2c2c34, 0x3a3f4a],
};

// ---------------------------------------------------------------------------
// garment styles. hem = metres (in "u" units, u = height / 1.75) below the hip joint.
// ---------------------------------------------------------------------------
const TOP_STYLES = {
  tee:      { sleeves: 'short', hem: -0.10, bulk: 1.00 },
  long:     { sleeves: 'long',  hem: -0.10, bulk: 1.00 },
  tank:     { sleeves: 'none',  hem: -0.10, bulk: 1.00 },
  hoodie:   { sleeves: 'long',  hem: -0.15, bulk: 1.10, hood: true },
  jacket:   { sleeves: 'long',  hem: -0.16, bulk: 1.10 },
  blazer:   { sleeves: 'long',  hem: -0.18, bulk: 1.04 },
  cardigan: { sleeves: 'long',  hem: -0.20, bulk: 1.05 },
  blouse:   { sleeves: 'short', hem: 0.0,   bulk: 1.00 },   // tucked in: trousers/skirt visible at the hips
  coat:     { sleeves: 'long',  hem: -0.05, bulk: 1.12, coat: true },
  dress:    { sleeves: 'short', hem: -0.05, bulk: 1.00, dress: true },
};

// ---------------------------------------------------------------------------
// THE MODELS. Add, remove or tweak freely. `weight` = how common the model is.
// Fields: h (height m), hf (head fraction of height), legF (hip height fraction),
//   w (thickness), sh (shoulder width), hp (hip width), belly,
//   top (garment), sleeves (override), legs {hem 1=long 0.75=capri 0.3=shorts 0=bare, tights},
//   skirt {len (fraction of leg), flare, slot 'top'|'bottom'}, hair {style,color},
//   hat {style:'cap'|'beanie',color}, pack {type:'backpack',color}, tie (colour),
//   shoes {color,sneaker}, skins, tops, bottoms (palette keys), lean, speed, weight
// Ids starting with "woman" or "girl" get a feminine silhouette (bust, narrower neck).
// ---------------------------------------------------------------------------
export const VARIANTS = [
  { id: 'man_tee', h: 1.78, top: 'tee', legs: { hem: 1 }, hair: { style: 'short', color: 0x2b2118 },
    shoes: { color: 0x2a2a30, sneaker: true }, skins: 'any', tops: 'casual', bottoms: 'denim', weight: 3 },
  { id: 'man_jacket', h: 1.82, w: 1.05, top: 'jacket', legs: { hem: 1 }, hair: { style: 'short', color: 0x4a3322 },
    shoes: { color: 0x1c1c20 }, skins: 'any', tops: 'dark', bottoms: 'dark', weight: 3 },
  { id: 'man_hoodie_cap', h: 1.74, top: 'hoodie', legs: { hem: 1 }, hair: { style: 'short', color: 0x2b2118 },
    hat: { style: 'cap', color: 0x222831 }, shoes: { color: 0xf0f0f0, sneaker: true }, skins: 'any', tops: 'casual', bottoms: 'denim', weight: 2 },
  { id: 'man_big', h: 1.80, w: 1.22, belly: 0.7, top: 'tee', legs: { hem: 1 }, hair: { style: 'bald', color: 0x000000 },
    shoes: { color: 0x1c1c20 }, skins: 'any', tops: 'casual', bottoms: 'khaki', weight: 1.5 },
  { id: 'man_shorts_pack', h: 1.76, top: 'tee', legs: { hem: 0.3 }, pack: { type: 'backpack', color: 0x34495e },
    hair: { style: 'short', color: 0x1a1a1a }, shoes: { color: 0xf0f0f0, sneaker: true }, skins: 'any', tops: 'bright', bottoms: 'khaki', weight: 2 },
  { id: 'man_longcoat', h: 1.88, w: 0.95, top: 'coat', legs: { hem: 1 }, hair: { style: 'short', color: 0x151515 },
    shoes: { color: 0x15151a }, skins: 'any', tops: 'dark', bottoms: 'dark', weight: 1.5 },
  { id: 'man_senior', h: 1.70, w: 0.95, top: 'cardigan', legs: { hem: 1 }, hair: { style: 'short', color: 0xc4c4c4 },
    shoes: { color: 0x2a2a2a }, skins: 'fair', tops: 'muted', bottoms: 'khaki', lean: 0.12, speed: 0.8, weight: 1.2 },
  { id: 'man_suit', h: 1.80, top: 'blazer', tie: 0x8a1f1f, legs: { hem: 1 }, hair: { style: 'short', color: 0x2a1f16 },
    shoes: { color: 0x121216 }, skins: 'any', tops: 'suit', bottoms: 'suit', weight: 2 },

  { id: 'woman_tee_pony', h: 1.66, w: 0.92, sh: 0.9, hp: 1.08, top: 'tee', legs: { hem: 1 }, hair: { style: 'pony', color: 0x5a3a22 },
    shoes: { color: 0xf0f0f0, sneaker: true }, skins: 'any', tops: 'bright', bottoms: 'denim', weight: 3 },
  { id: 'woman_dress', h: 1.68, w: 0.9, sh: 0.9, hp: 1.08, top: 'dress', skirt: { len: 0.42, flare: 1.45 }, legs: { hem: 0 },
    hair: { style: 'long', color: 0x1b1410 }, shoes: { color: 0x6b3a2a }, skins: 'any', tops: 'bright', bottoms: 'mixed', weight: 3 },
  { id: 'woman_coat', h: 1.63, w: 0.92, sh: 0.9, hp: 1.05, top: 'coat', legs: { hem: 0, tights: true },
    hair: { style: 'shoulder', color: 0x3a2a1c }, shoes: { color: 0x1c1c20 }, skins: 'any', tops: 'muted', bottoms: 'dark', weight: 2 },
  { id: 'woman_student', h: 1.60, w: 0.88, sh: 0.9, hp: 1.05, top: 'hoodie', legs: { hem: 1 }, pack: { type: 'backpack', color: 0xb04a5a },
    hair: { style: 'pony', color: 0x1a1410 }, shoes: { color: 0xf0f0f0, sneaker: true }, skins: 'any', tops: 'bright', bottoms: 'denim', weight: 2 },
  { id: 'woman_skirt', h: 1.70, w: 0.88, sh: 0.9, hp: 1.06, top: 'blouse', skirt: { len: 0.38, flare: 1.35, slot: 'bottom' }, legs: { hem: 0 },
    hair: { style: 'long', color: 0xd8b86a }, shoes: { color: 0xb89a7a }, skins: 'fair', tops: 'bright', bottoms: 'mixed', weight: 2 },
  { id: 'woman_senior', h: 1.55, w: 0.95, top: 'cardigan', legs: { hem: 1 }, hair: { style: 'bun', color: 0xcfcfcf },
    shoes: { color: 0x3a3a3a }, skins: 'fair', tops: 'muted', bottoms: 'dark', lean: 0.12, speed: 0.8, weight: 1 },
  { id: 'woman_curvy', h: 1.64, w: 1.25, hp: 1.15, top: 'tee', legs: { hem: 0.75 }, hair: { style: 'shoulder', color: 0x6a3b1e },
    shoes: { color: 0xe8e0d0, sneaker: true }, skins: 'any', tops: 'bright', bottoms: 'mixed', weight: 1.5 },
  { id: 'woman_office', h: 1.68, w: 0.9, sh: 0.92, hp: 1.06, top: 'blazer', skirt: { len: 0.42, flare: 0.9, slot: 'bottom' }, legs: { hem: 0, tights: true },
    hair: { style: 'bun', color: 0x2a1f16 }, shoes: { color: 0x15151a }, skins: 'any', tops: 'suit', bottoms: 'dark', weight: 1.5 },

  { id: 'boy', h: 1.28, hf: 0.165, legF: 0.47, w: 0.8, top: 'tee', legs: { hem: 0.3 }, pack: { type: 'backpack', color: 0xd0442b },
    hair: { style: 'short', color: 0x4a3322 }, shoes: { color: 0xf0f0f0, sneaker: true }, skins: 'any', tops: 'bright', bottoms: 'denim', weight: 1 },
  { id: 'girl', h: 1.20, hf: 0.17, legF: 0.47, w: 0.78, top: 'dress', skirt: { len: 0.4, flare: 1.5 }, legs: { hem: 0 },
    hair: { style: 'pony', color: 0x3a2515 }, shoes: { color: 0xc23a5a }, skins: 'any', tops: 'bright', bottoms: 'mixed', weight: 1 },
];

export const HEIGHTS = [...new Set(VARIANTS.map(v => v.h))].sort((a, b) => a - b);

// ---------------------------------------------------------------------------
// material: per-instance slot colours + per-vertex roughness + faint skin rim
// ---------------------------------------------------------------------------
export function createPersonMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aSlot;
attribute float aRough;
attribute vec3 iTop;
attribute vec3 iBottom;
attribute vec3 iSkin;
varying float vRough;
varying float vSkin;`)
      .replace('#include <color_vertex>', `#include <color_vertex>
{
  vec3 slotCol = aSlot < 0.5 ? vec3(1.0) : (aSlot < 1.5 ? iTop : (aSlot < 2.5 ? iBottom : iSkin));
  vColor.rgb *= slotCol;
  vRough = aRough;
  vSkin = aSlot > 2.5 ? 1.0 : 0.0;
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vRough;
varying float vSkin;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = vRough;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  // cheap sub-surface look: a faint warm glow on skin at grazing angles
  float fr = pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), 2.5);
  totalEmissiveRadiance += vSkin * fr * 0.05 * vec3(1.0, 0.32, 0.20) * diffuseColor.rgb;
}`);
  };
  mat.customProgramCacheKey = () => 'person-slots-v3';
  return mat;
}

// ---------------------------------------------------------------------------
// maths + geometry helpers
// ---------------------------------------------------------------------------
const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const sgn = (x) => (x < 0 ? -1 : 1);

// smooth (cubic Hermite) interpolation through a table [[x, value], ...] with ascending x
function interp(tab, x) {
  const n = tab.length;
  if (x <= tab[0][0]) return tab[0][1];
  if (x >= tab[n - 1][0]) return tab[n - 1][1];
  let i = 1;
  while (tab[i][0] < x) i++;
  const p0 = tab[i - 1], p1 = tab[i];
  const h = p1[0] - p0[0], t = (x - p0[0]) / h;
  const m0 = i > 1 ? (p1[1] - tab[i - 2][1]) / (p1[0] - tab[i - 2][0]) : (p1[1] - p0[1]) / h;
  const m1 = i < n - 1 ? (tab[i + 1][1] - p0[1]) / (tab[i + 1][0] - p0[0]) : (p1[1] - p0[1]) / h;
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p0[1] + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * p1[1] + (t3 - t2) * h * m1;
}

// Smooth lofted surface through elliptical rings stacked along Y.
//   rings: [{ y, rx, rz, cx?, cz?, n? }]   n = squareness (2 = ellipse, 4 = rounded box)
//   o: { segs, n, capB, capT (dome heights), arc:[a0,a1] (open strip), fold:{n,a}, shade:[bottom,top] }
// Faces +Z at angle 0. Normals are smooth.
function loft(rings, o = {}) {
  const segs = o.segs || 12;
  const closed = !o.arc;
  const per = closed ? segs : segs + 1;
  const rs = rings.slice().sort((a, b) => a.y - b.y);
  const n0 = o.n || 2;
  if (o.capB && closed) {
    const r = rs[0];
    for (let i = 1; i <= 2; i++) {
      const a = (i / 2) * Math.PI / 2;
      rs.unshift({ ...r, y: r.y - o.capB * Math.sin(a), rx: r.rx * Math.cos(a), rz: r.rz * Math.cos(a) });
    }
  }
  if (o.capT && closed) {
    const r = rs[rs.length - 1];
    for (let i = 1; i <= 2; i++) {
      const a = (i / 2) * Math.PI / 2;
      rs.push({ ...r, y: r.y + o.capT * Math.sin(a), rx: r.rx * Math.cos(a), rz: r.rz * Math.cos(a) });
    }
  }
  const K = rs.length;
  const pos = new Float32Array(K * per * 3);
  const shade = o.shade ? new Float32Array(K * per) : null;
  const y0 = rs[0].y, span = (rs[K - 1].y - y0) || 1;
  for (let k = 0; k < K; k++) {
    const r = rs[k];
    const e = 2 / (r.n || n0);
    for (let j = 0; j < per; j++) {
      const th = closed ? (j / segs) * TAU : o.arc[0] + (o.arc[1] - o.arc[0]) * (j / segs);
      const s = Math.sin(th), c = Math.cos(th);
      const m = o.fold ? 1 + o.fold.a * Math.sin(o.fold.n * th) : 1;
      const i3 = (k * per + j) * 3;
      pos[i3] = (r.cx || 0) + r.rx * m * sgn(s) * Math.pow(Math.abs(s), e);
      pos[i3 + 1] = r.y;
      pos[i3 + 2] = (r.cz || 0) + r.rz * m * sgn(c) * Math.pow(Math.abs(c), e);
      if (shade) shade[k * per + j] = lerp(o.shade[0], o.shade[1], (r.y - y0) / span);
    }
  }
  const idx = [];
  for (let k = 0; k < K - 1; k++) {
    for (let j = 0; j < segs; j++) {
      const j2 = closed ? (j + 1) % segs : j + 1;
      const a = k * per + j, b = k * per + j2, c = (k + 1) * per + j, d = (k + 1) * per + j2;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  if (shade) g.setAttribute('aShade', new THREE.BufferAttribute(shade, 1));
  g.computeVertexNormals();
  return g;
}

// limb tube along -Y: radius from a table of [fraction, radius], fraction measured along `len`
function tube(tab, czTab, len, f0, f1, sc, steps, o = {}) {
  const rings = [];
  for (let i = 0; i <= steps; i++) {
    const f = lerp(f0, f1, i / steps);
    let r = interp(tab, f) * sc;
    if (o.flare && i === steps) r *= o.flare;
    rings.push({ y: -f * len, rx: r, rz: r, cz: czTab ? interp(czTab, f) * (o.czs || 1) : 0 });
  }
  return loft(rings, o);
}

function ell(rx, ry, rz, cx, cy, cz, segs = 6, rings = 4, rot = 0) {
  const g = new THREE.SphereGeometry(1, segs, rings);
  g.scale(rx, ry, rz);
  if (rot) g.rotateX(rot);
  g.translate(cx, cy, cz);
  return g;
}

// partial sphere (hair cap / hat dome); tilt rotates the pole about X (negative = towards the back)
function dome(rx, ry, rz, cy, cz, theta, tilt, segs = 14, rings = 8) {
  const g = new THREE.SphereGeometry(1, segs, rings, 0, Math.PI * 2, 0, theta);
  g.scale(rx, ry, rz);
  g.rotateX(tilt);
  g.translate(0, cy, cz);
  return g;
}

function boxR(sx, sy, sz, cx, cy, cz, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(cx, cy, cz);
  return g;
}

// merge {geo, slot, color, r (roughness), k (brightness)} parts into one non-indexed geometry
function merge(parts) {
  let n = 0;
  const geos = parts.map(p => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo;
    n += g.attributes.position.count;
    return g;
  });
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const slot = new Float32Array(n), rough = new Float32Array(n);
  const c = new THREE.Color();
  let o = 0;
  geos.forEach((g, i) => {
    const p = parts[i];
    const cnt = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    c.set(p.color === undefined ? 0xffffff : p.color);
    const kk = p.k === undefined ? 1 : p.k;
    const rr = p.r !== undefined ? p.r : (p.slot === 3 ? 0.55 : (p.slot === 0 ? 0.7 : 0.92));
    const sa = g.attributes.aShade;
    for (let q = 0; q < cnt; q++) {
      const s = kk * (sa ? sa.getX(q) : 1);
      col[(o + q) * 3] = c.r * s; col[(o + q) * 3 + 1] = c.g * s; col[(o + q) * 3 + 2] = c.b * s;
      slot[o + q] = p.slot;
      rough[o + q] = rr;
    }
    o += cnt;
    p.geo.dispose();
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('aSlot', new THREE.BufferAttribute(slot, 1));
  out.setAttribute('aRough', new THREE.BufferAttribute(rough, 1));
  out.computeBoundingSphere();
  return out;
}

// ---------------------------------------------------------------------------
// proportions shared by the builders
// ---------------------------------------------------------------------------
function derive(v) {
  const u = v.h / 1.75;
  const female = /^(woman|girl)/.test(v.id || '');
  const W = v.w ?? 1, SH = v.sh ?? 1, HP = v.hp ?? 1, belly = v.belly ?? 0;
  const hf = v.hf ?? 0.125, legF = v.legF ?? 0.52;
  const ts = TOP_STYLES[v.top];
  const dress = !!ts.dress, coat = !!ts.coat;
  const covers = dress || coat || ts.hem <= -0.08;
  const bulk = ts.bulk;
  const thick = Math.sqrt(W);
  const headRy = hf * v.h / 2;
  const neckH = 0.09 * u;
  const legH = legF * v.h;
  const torsoH = v.h * (1 - legF) - neckH - 1.82 * headRy;

  const hipX = 0.092 * u * HP * thick;
  const hipHW = hipX + 0.09 * u * thick;
  const hipHD = 0.105 * u * W;
  const waistHW = 0.135 * u * W * (1 + belly * 0.25) * bulk;
  const waistHD = 0.092 * u * W * (1 + belly * 0.75) * bulk;
  const chestHW = 0.165 * u * SH * W * bulk;
  const chestHD = 0.10 * u * W * bulk;
  const shX = chestHW + 0.022 * u * thick;
  const shoulderY = torsoH - 0.04 * u;
  const neckTop = torsoH + neckH;

  return {
    u, W, SH, HP, thick, ts, dress, coat, covers, bulk, headRy, neckH, legH, torsoH, female,
    hipX, hipHW, hipHD, waistHW, waistHD, chestHW, chestHD, shX, shoulderY, neckTop,
    thighL: 0.47 * legH,
    upL: 0.186 * v.h,
    foL: 0.146 * v.h,
    neckY: torsoH + 0.5 * neckH,
    cy: neckTop + 0.82 * headRy,          // head centre
    rx0: headRy * 0.70,                   // head half-width
    rz0: headRy * 0.86,                   // head half-depth
    sleeves: v.sleeves || ts.sleeves,
    skirt: v.skirt || (dress ? { len: 0.4, flare: 1.4 } : null),
  };
}

// ---------------------------------------------------------------------------
// BODY: pelvis, torso, shoulders, clothing details, long hair, bag, skirt / coat skirt
// ---------------------------------------------------------------------------
function buildBody(v, d) {
  const P = [];
  const add = (geo, slot, color, r, k) => P.push({ geo, slot, color, r, k });
  const { u, torsoH: T, ts, bulk, thick, covers } = d;
  const waistY = T * 0.30;

  // ---- torso profile (also used to place buttons, zips, straps, hair...)
  const tr = [
    { y: waistY, rx: d.waistHW, rz: d.waistHD, cz: 0 },
    { y: T * 0.52, rx: lerp(d.waistHW, d.chestHW, 0.55), rz: lerp(d.waistHD, d.chestHD, 0.5), cz: 0.004 * u },
    { y: T * 0.74, rx: d.chestHW * 0.99, rz: d.chestHD, cz: 0.008 * u },
    { y: T * 0.90, rx: d.chestHW, rz: d.chestHD * 0.92, cz: 0 },
    { y: T - 0.035 * u, rx: d.chestHW * 0.96, rz: d.chestHD * 0.78, cz: -0.010 * u },
    { y: T - 0.005 * u, rx: d.chestHW * 0.50, rz: d.chestHD * 0.50, cz: -0.012 * u },
    { y: T + 0.012 * u, rx: 0.044 * u, rz: 0.044 * u, cz: -0.008 * u },
  ];
  const tTab = (f) => tr.map(r => [r.y, r[f]]);
  const tRz = tTab('rz'), tCz = tTab('cz'), tRx = tTab('rx');
  const front = (y) => interp(tCz, y) + interp(tRz, y);
  const back = (y) => interp(tRz, y) - interp(tCz, y);   // positive distance behind the axis

  add(loft(tr, { segs: 14, n: 2.3 }), 1, undefined, 0.92);

  // ---- pelvis (shows trousers colour if the top is tucked in)
  const pb = covers ? Math.max(bulk, 1.06) : 1;
  const pelvisBottom = (covers && !d.dress && !d.coat) ? Math.min(ts.hem * u, -0.06 * u) : -0.06 * u;
  const pel = [
    { y: pelvisBottom, rx: d.hipHW * 0.92 * pb, rz: d.hipHD * 0.92 * pb, cz: -0.008 * u },
    { y: -0.02 * u, rx: d.hipHW * pb, rz: d.hipHD * pb, cz: -0.012 * u },
    { y: waistY * 0.55, rx: lerp(d.hipHW * pb, d.waistHW, 0.6), rz: lerp(d.hipHD * pb, d.waistHD, 0.6), cz: -0.004 * u },
    { y: waistY, rx: d.waistHW, rz: d.waistHD, cz: 0 },
  ];
  if (covers && !d.dress && !d.coat) {
    // rolled-in hem so you never see the inside of the shirt
    pel.push({ y: pelvisBottom - 0.006 * u, rx: pel[0].rx * 0.90, rz: pel[0].rz * 0.90, cz: -0.008 * u });
  }
  add(loft(pel, { segs: 14 }), covers ? 1 : 2, undefined, 0.92);

  // belt on tucked-in blouses
  if (!covers && ts.sleeves !== 'none') {
    add(loft([
      { y: waistY * 0.55 - 0.012 * u, rx: lerp(d.hipHW, d.waistHW, 0.6) * 1.02, rz: lerp(d.hipHD, d.waistHD, 0.6) * 1.02, cz: -0.004 * u },
      { y: waistY * 0.55 + 0.014 * u, rx: lerp(d.hipHW, d.waistHW, 0.7) * 1.02, rz: lerp(d.hipHD, d.waistHD, 0.7) * 1.02, cz: -0.004 * u },
    ], { segs: 14 }), 0, 0x241a14, 0.5);
  }

  // ---- bust
  if (d.female && v.h > 1.4) {
    const by = T * 0.72;
    for (const s of [-1, 1]) add(ell(0.050 * u, 0.046 * u, 0.050 * u, s * 0.058 * u * d.SH, by, front(by) - 0.026 * u, 8, 6), 1, undefined, 0.92);
  }

  // ---- shoulder caps (deltoids)
  const capSlot = d.sleeves === 'none' ? 3 : 1;
  const capR = 0.058 * u * bulk * (d.sleeves === 'none' ? 0.86 : 1);
  for (const s of [-1, 1]) add(ell(capR, capR * 1.05, capR, s * d.shX, d.shoulderY, 0, 10, 8), capSlot);

  // ---- collar / neckline
  if (v.top !== 'tank' && !d.dress) {
    const white = v.top === 'blazer';
    add(loft([
      { y: T - 0.006 * u, rx: 0.060 * u * thick, rz: 0.058 * u * thick, cz: -0.006 * u },
      { y: T + 0.026 * u, rx: 0.053 * u * thick, rz: 0.052 * u * thick, cz: -0.004 * u },
    ], { segs: 12 }), white ? 0 : 1, white ? 0xe9e6df : undefined, 0.85);
  }

  // ---- garment details
  const dark = 0x14141a;
  const zip = (y0, y1, color, w) => add(boxR(w, y1 - y0, 0.008 * u, 0, (y0 + y1) / 2, front((y0 + y1) / 2) + 0.002 * u), 0, color, 0.45);
  const button = (y, x, color) => add(ell(0.0085 * u, 0.0085 * u, 0.005 * u, x, y, front(y) + 0.003 * u, 6, 4), 0, color, 0.35);

  if (v.top === 'jacket') {
    zip(waistY, T - 0.03 * u, dark, 0.010 * u);
    for (const s of [-1, 1]) add(boxR(0.05 * u, 0.012 * u, 0.012 * u, s * 0.08 * u, T * 0.28, front(T * 0.28) - 0.002 * u), 0, dark, 0.7);
  } else if (v.top === 'hoodie') {
    zip(waistY * 0.7, T - 0.03 * u, 0x20222a, 0.010 * u);
    for (const s of [-1, 1]) add(boxR(0.006 * u, 0.10 * u, 0.006 * u, s * 0.03 * u, T * 0.80, front(T * 0.80) + 0.004 * u), 0, 0xd8d4c8, 0.9);
    add(boxR(0.20 * u * d.SH, 0.075 * u, 0.012 * u, 0, T * 0.14, front(T * 0.14) + 0.002 * u), 1, undefined, 0.95, 0.93);
    // hood bunched behind the neck
    add(ell(0.105 * u, 0.065 * u, 0.065 * u, 0, T - 0.005 * u, -back(T - 0.02 * u) * 0.55, 10, 7), 1, undefined, 0.95);
  } else if (v.top === 'cardigan') {
    zip(waistY * 0.5, T - 0.03 * u, 0x000000, 0.05 * u);
    for (const y of [T * 0.28, T * 0.46, T * 0.64]) button(y, 0, 0x2a2018);
  } else if (v.top === 'coat') {
    zip(waistY * 0.2, T - 0.03 * u, 0x000000, 0.012 * u);
    for (const y of [T * 0.25, T * 0.45, T * 0.65]) { button(y, -0.03 * u, 0x1c1c1c); button(y, 0.03 * u, 0x1c1c1c); }
    for (const s of [-1, 1]) add(boxR(0.045 * u, 0.20 * u, 0.012 * u, s * 0.055 * u, T * 0.80, front(T * 0.80) + 0.004 * u, 0, 0, -s * 0.30), 1, undefined, 0.95, 0.9);
  } else if (v.top === 'blazer') {
    add(boxR(0.095 * u, 0.30 * u, 0.008 * u, 0, T * 0.68, front(T * 0.68) + 0.002 * u), 0, 0xe9e6df, 0.8);   // shirt front
    for (const s of [-1, 1]) add(boxR(0.04 * u, 0.22 * u, 0.012 * u, s * 0.07 * u, T * 0.70, front(T * 0.70) + 0.005 * u, 0, 0, -s * 0.30), 1, undefined, 0.9, 0.9);
    button(T * 0.40, 0, 0x101014);
    if (v.tie !== undefined) {
      add(boxR(0.036 * u, 0.25 * u, 0.010 * u, 0, T * 0.62, front(T * 0.62) + 0.008 * u), 0, v.tie, 0.55);
      add(ell(0.020 * u, 0.020 * u, 0.012 * u, 0, T * 0.84, front(T * 0.84) + 0.008 * u, 6, 4), 0, v.tie, 0.55);
    }
  }

  // ---- skirt / dress skirt / coat skirt
  const flareRings = (top, len, f, k0) => [0, 0.35, 0.7, 1].map((t, i) => {
    const kf = k0 + (f - k0) * [0, 0.45, 0.8, 1][i];
    return { y: top - t * len, rx: d.hipHW * kf, rz: d.hipHD * kf, cz: -0.008 * u };
  });
  if (d.coat) {
    const rings = flareRings(-0.02 * u, 0.42 * d.legH, 1.22, 1.08);
    const last = rings[rings.length - 1];
    rings.push({ ...last, y: last.y - 0.006 * u, rx: last.rx * 0.93, rz: last.rz * 0.93 });
    add(loft(rings, { segs: 16, fold: { n: 4, a: 0.012 } }), 1, undefined, 0.95);
  } else if (d.skirt) {
    const len = d.skirt.len * d.legH, f = d.skirt.flare;
    const slot = (d.dress || d.skirt.slot === 'top') ? 1 : 2;
    const rings = flareRings(0.02 * u, len, f, 1.0);
    const last = rings[rings.length - 1];
    rings.push({ ...last, y: last.y - 0.006 * u, rx: last.rx * 0.94, rz: last.rz * 0.94 });
    add(loft(rings, { segs: 18, fold: { n: 6, a: 0.03 } }), slot, undefined, 0.93);
  }

  // ---- long / shoulder hair that falls down the back (stays with the torso)
  const hair = v.hair || { style: 'bald', color: 0 };
  if (hair.style === 'long' || hair.style === 'shoulder') {
    const yEnd = hair.style === 'long' ? T - 0.14 * u : T - 0.01 * u;
    const rings = [
      { y: d.cy - 0.45 * d.headRy, rx: d.rx0 * 0.98, rz: d.rz0 * 0.80, cz: -d.rz0 * 0.12 },
      { y: d.neckTop, rx: 0.088 * u, rz: 0.05 * u, cz: -0.075 * u },
    ];
    if (yEnd < T - 0.05 * u) rings.push({ y: T - 0.04 * u, rx: 0.12 * u * d.SH, rz: 0.04 * u, cz: -(back(T - 0.04 * u) + 0.03 * u) + 0.04 * u });
    rings.push({ y: yEnd, rx: 0.115 * u * d.SH, rz: 0.035 * u, cz: -(back(yEnd) + 0.018 * u) + 0.035 * u });
    add(loft(rings, { segs: 10, arc: [Math.PI * 0.42, Math.PI * 1.58], shade: [0.85, 1.0] }), 0, hair.color, 0.55);
  }

  // ---- backpack: rounded box, lower pocket, shoulder straps
  if (v.pack) {
    const k = v.pack.scale || 1;
    const yc = T * 0.60, hh = 0.19 * u * k;
    const bz = -(back(yc) + 0.07 * u * k);
    const rw = 0.15 * u * d.SH * k, rd = 0.075 * u * k;
    add(loft([
      { y: yc - hh, rx: rw * 0.80, rz: rd * 0.80, cz: bz },
      { y: yc - hh + 0.035 * u, rx: rw, rz: rd, cz: bz },
      { y: yc + hh - 0.035 * u, rx: rw, rz: rd, cz: bz },
      { y: yc + hh, rx: rw * 0.80, rz: rd * 0.80, cz: bz },
    ], { segs: 14, n: 4, capB: 0.02 * u, capT: 0.02 * u }), 0, v.pack.color, 0.85);
    add(loft([
      { y: T * 0.34, rx: rw * 0.62, rz: 0.03 * u * k, cz: bz - rd - 0.012 * u },
      { y: T * 0.52, rx: rw * 0.62, rz: 0.03 * u * k, cz: bz - rd - 0.012 * u },
    ], { segs: 12, n: 4, capB: 0.012 * u, capT: 0.012 * u }), 0, v.pack.color, 0.85, 0.92);
    for (const s of [-1, 1]) {
      const sx = s * 0.085 * u * d.SH;
      add(boxR(0.04 * u, 0.30 * u, 0.012 * u, sx, T * 0.70, front(T * 0.70) + 0.006 * u), 0, 0x202228, 0.9);
      add(boxR(0.04 * u, 0.012 * u, back(T - 0.03 * u) + front(T - 0.03 * u) + 0.03 * u, sx, T - 0.02 * u, (front(T - 0.03 * u) - back(T - 0.03 * u)) / 2), 0, 0x202228, 0.9);
    }
  }

  return merge(P);
}

// ---------------------------------------------------------------------------
// HEAD: neck, skull / jaw, ears, nose, eyes, brows, lips, hair, hat  (origin = middle of the neck)
// ---------------------------------------------------------------------------
function buildHead(v, d) {
  const P = [];
  const add = (geo, slot, color, r, k) => P.push({ geo, slot, color, r, k });
  const { u, headRy: ry, cy, rx0, rz0, neckTop, torsoH: T, thick } = d;

  // head profile: [yRel, rx, rz, cz] in units of ry / rx0 / rz0 / rz0
  const HT = [
    [-1.00, 0.26, 0.30, 0.40], [-0.88, 0.46, 0.50, 0.30], [-0.68, 0.70, 0.70, 0.17], [-0.40, 0.90, 0.88, 0.07],
    [-0.05, 1.00, 0.98, 0.01], [0.35, 1.00, 1.00, -0.02], [0.68, 0.88, 0.90, -0.04], [0.90, 0.60, 0.64, -0.04],
  ];
  const col = (i) => HT.map(r => [r[0], r[i]]);
  const tx = col(1), tz = col(2), tc = col(3);
  const surf = (yr, x = 0) => {
    const rxv = interp(tx, yr) * rx0, rzv = interp(tz, yr) * rz0, czv = interp(tc, yr) * rz0;
    return czv + rzv * Math.sqrt(Math.max(0, 1 - (x / rxv) * (x / rxv)));
  };

  add(loft(HT.map(([yr, rx, rz, cz]) => ({ y: cy + yr * ry, rx: rx * rx0, rz: rz * rz0, cz: cz * rz0 })),
    { segs: 14, capB: 0.05 * ry, capT: 0.12 * ry }), 3, undefined, 0.5);

  // neck (thinner on women), shaded darker towards the jaw
  const nk = d.female ? 0.90 : 1;
  add(loft([
    { y: T - 0.03 * u, rx: 0.058 * u * thick * nk, rz: 0.056 * u * thick * nk, cz: -0.006 * u },
    { y: T + 0.04 * u, rx: 0.049 * u * thick * nk, rz: 0.048 * u * thick * nk, cz: 0 },
    { y: cy - 0.70 * ry, rx: 0.047 * u * thick * nk, rz: 0.048 * u * thick * nk, cz: 0.008 * u },
  ], { segs: 10, shade: [1.0, 0.72] }), 3, undefined, 0.55);

  // ears
  for (const s of [-1, 1]) add(ell(0.008 * u, 0.026 * u, 0.017 * u, s * (interp(tx, -0.05) * rx0 + 0.001 * u), cy - 0.04 * ry, -0.004 * u, 6, 5), 3, undefined, 0.55, 0.94);

  // nose
  add(ell(0.011 * u, 0.024 * u, 0.019 * u, 0, cy - 0.15 * ry, surf(-0.15) + 0.004 * u, 6, 5, -0.25), 3, undefined, 0.5);

  // eyes: socket shade, white, iris
  const hc = (v.hair && v.hair.style !== 'bald') ? v.hair.color : 0x3a2a20;
  for (const s of [-1, 1]) {
    const ex = s * 0.42 * rx0, ey = cy + 0.10 * ry, ez = surf(0.10, ex);
    add(ell(0.0135 * u, 0.0085 * u, 0.004 * u, ex, ey, ez - 0.0005 * u, 6, 4), 3, undefined, 0.5, 0.78);
    add(ell(0.0098 * u, 0.0060 * u, 0.0045 * u, ex, ey, ez, 6, 4), 0, 0xece8e0, 0.2);
    add(ell(0.0052 * u, 0.0052 * u, 0.003 * u, ex, ey, ez + 0.0030 * u, 6, 4), 0, 0x2a1c14, 0.15);
    // brow
    add(boxR(0.032 * u, 0.0055 * u, 0.007 * u, ex, ey + 0.024 * u, surf(0.10 + 0.17, ex * 0.95) - 0.001 * u, 0, 0, s * 0.10), 0, hc, 0.7, 0.9);
  }

  // lips (darker version of the skin tone)
  add(ell(0.021 * u, 0.0042 * u, 0.0065 * u, 0, cy - 0.50 * ry, surf(-0.50) + 0.0015 * u, 8, 4), 3, undefined, 0.35, 0.72);

  // hair cap
  const hair = v.hair || { style: 'bald', color: 0 };
  const hcol = hair.color;
  if (hair.style !== 'bald') {
    const th = (hair.style === 'short') ? 0.60 : 0.64;
    add(dome(rx0 * 1.07, ry * 1.05, rz0 * 1.06, cy + 0.02 * ry, 0, Math.PI * th, -0.9), 0, hcol, 0.55);
    if (hair.style === 'short') {
      for (const s of [-1, 1]) add(boxR(0.010 * u, 0.04 * u, 0.026 * u, s * (rx0 * 0.98), cy - 0.02 * ry, rz0 * 0.12), 0, hcol, 0.55);
    } else if (hair.style === 'pony') {
      add(loft([
        { y: cy + 0.15 * ry, rx: 0.026 * u, rz: 0.026 * u, cz: -rz0 * 1.00 },
        { y: cy - 0.20 * ry, rx: 0.034 * u, rz: 0.034 * u, cz: -rz0 * 1.15 },
        { y: cy - 0.70 * ry, rx: 0.032 * u, rz: 0.032 * u, cz: -rz0 * 1.12 },
        { y: cy - 1.35 * ry, rx: 0.018 * u, rz: 0.018 * u, cz: -rz0 * 1.00 },
      ], { segs: 8, capB: 0.02 * u }), 0, hcol, 0.55);
      add(ell(0.026 * u, 0.008 * u, 0.026 * u, 0, cy + 0.02 * ry, -rz0 * 1.07, 8, 4), 0, 0xb04a5a, 0.6);   // hair tie
    } else if (hair.style === 'bun') {
      add(ell(0.046 * u, 0.044 * u, 0.046 * u, 0, cy + 0.72 * ry, -rz0 * 0.74, 10, 7), 0, hcol, 0.55);
    }
  }

  // hat
  if (v.hat) {
    if (v.hat.style === 'cap') {
      add(dome(rx0 * 1.10, ry * 0.72, rz0 * 1.10, cy + 0.42 * ry, 0, Math.PI * 0.5, -0.1), 0, v.hat.color, 0.85);
      add(ell(rx0 * 0.95, 0.007 * u, 0.075 * u, 0, cy + 0.38 * ry, rz0 * 0.98 + 0.05 * u, 10, 4, 0.22), 0, v.hat.color, 0.8);
      add(ell(0.010 * u, 0.008 * u, 0.010 * u, 0, cy + 0.42 * ry + ry * 0.72 * 0.97, -0.02 * u, 6, 4), 0, v.hat.color, 0.8);
    } else {
      add(dome(rx0 * 1.10, ry * 1.05, rz0 * 1.10, cy + 0.5 * ry, 0, Math.PI * 0.56, -0.15), 0, v.hat.color, 0.95);
      add(loft([
        { y: cy + 0.10 * ry, rx: rx0 * 1.12, rz: rz0 * 1.12, cz: -0.01 * u },
        { y: cy + 0.34 * ry, rx: rx0 * 1.12, rz: rz0 * 1.12, cz: -0.01 * u },
      ], { segs: 14 }), 0, v.hat.color, 0.95, 0.92);
    }
  }

  const g = merge(P);
  g.translate(0, -d.neckY, 0);
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------------------
// LEGS: thigh (origin hip) and shin + knee + shoe (origin knee)
// ---------------------------------------------------------------------------
// radius (metres at u = 1) as a function of the fraction of leg height below the hip joint
const LEG_R = [[0, 0.082], [0.07, 0.089], [0.12, 0.088], [0.24, 0.077], [0.38, 0.061], [0.47, 0.053],
  [0.53, 0.056], [0.63, 0.056], [0.78, 0.040], [0.90, 0.032], [1.0, 0.032]];
const LEG_CZ = [[0, 0], [0.2, 0.006], [0.4, 0.004], [0.5, 0], [0.62, -0.009], [0.8, -0.004], [1, 0]];

function buildShoe(v, d, add, shift) {
  const { u, legH } = d;
  const sh = v.shoes || { color: 0x222222 };
  const sn = !!sh.sneaker;
  const soleH = (sn ? 0.024 : 0.016) * u;
  const soleTop = -legH + soleH;
  const zH = -0.060 * u, zT = 0.215 * u, Lz = zT - zH;
  // [t along the foot, half width, half height]
  const prof = [[0, 0.030, 0.034], [0.12, 0.036, 0.039], [0.30, 0.040, 0.042], [0.55, 0.043, 0.034], [0.80, 0.040, 0.026], [1.0, 0.030, 0.020]];
  const tHW = prof.map(p => [p[0], p[1] * u]), tHH = prof.map(p => [p[0], p[2] * u]);
  const upper = prof.map(([t, hw, hh]) => ({ y: zH + t * Lz, rx: hw * u, rz: hh * u, cz: -(soleTop + hh * u), n: 2.4 }));
  const gu = loft(upper, { segs: 10, capB: 0.025 * u, capT: 0.03 * u });
  gu.rotateX(Math.PI / 2);
  gu.translate(0, shift, 0);
  add(gu, 0, sh.color, sn ? 0.85 : 0.4);

  // sole
  const sole = prof.map(([t, hw]) => ({ y: zH + t * Lz, rx: hw * u + 0.003 * u, rz: soleH / 2, cz: legH - soleH / 2, n: 2.4 }));
  const gs = loft(sole, { segs: 10, capB: 0.02 * u, capT: 0.025 * u });
  gs.rotateX(Math.PI / 2);
  gs.translate(0, shift, 0);
  add(gs, 0, sn ? 0xeeeeee : 0x161616, 0.85);

  // ankle collar
  const cb = soleTop + 0.045 * u;
  const gc = loft([
    { y: cb, rx: 0.0405 * u, rz: 0.0405 * u, cz: -0.004 * u },
    { y: cb + 0.05 * u, rx: 0.0385 * u, rz: 0.0385 * u, cz: -0.004 * u },
  ], { segs: 10 });
  gc.translate(0, shift, 0);
  add(gc, 0, sh.color, sn ? 0.85 : 0.4);

  // laces on sneakers
  if (sn) {
    for (const t of [0.34, 0.46, 0.58]) {
      const hh = interp(tHH, t);
      add(boxR(0.05 * u, 0.006 * u, 0.012 * u, 0, soleTop + 2 * hh * 0.97 + shift, zH + t * Lz, -0.18), 0, 0xe4e4e4, 0.8);
    }
  } else {
    // small heel block on dress shoes
    add(boxR(0.05 * u, 0.012 * u, 0.04 * u, 0, -legH + soleH + 0.006 * u + shift, zH + 0.022 * u), 0, 0x101012, 0.7);
  }
}

function buildLegs(v, d) {
  const { u, legH, thick, thighL } = d;
  const sc = u * thick;
  const shoeH = 0.075 * u;
  const L = legH - shoeH * 0.85;
  const fEnd = L / legH;                    // fraction where the ankle ends
  const ft = thighL / legH;                 // knee
  const hemV = v.legs?.hem ?? 1;
  const tights = !!v.legs?.tights;
  const fh = hemV * fEnd;                   // hem position (fraction)
  const clothSlot = tights ? 0 : 2;
  const clothCol = tights ? 0x23232b : undefined;
  const kc = tights ? 0.99 : 1.05, ks = 0.97;
  const segs = 10;

  const pieces = (P, a, b, shift) => {
    const c0 = Math.max(a, 0), c1 = Math.min(b, fh);
    if (c1 - c0 > 1e-3) {
      const g = tube(LEG_R, LEG_CZ, legH, c0, c1, kc * sc, Math.max(1, Math.round((c1 - c0) / 0.13)),
        { segs, czs: u, flare: (c1 >= fEnd - 1e-3 && !tights) ? 1.07 : 1 });
      g.translate(0, shift, 0);
      P.push({ geo: g, slot: clothSlot, color: clothCol, r: tights ? 0.7 : 0.92 });
    }
    const s0 = Math.max(a, fh), s1 = Math.min(b, fEnd);
    if (s1 - s0 > 1e-3) {
      const g = tube(LEG_R, LEG_CZ, legH, s0, s1, ks * sc, Math.max(1, Math.round((s1 - s0) / 0.13)), { segs, czs: u });
      g.translate(0, shift, 0);
      P.push({ geo: g, slot: 3, r: 0.55 });
    }
    // turned-in hem where trousers / shorts stop above the ankle
    if (hemV < 1 && !tights && fh > a + 1e-3 && fh < b - 1e-3) {
      const rc = interp(LEG_R, fh) * sc * kc, rs = interp(LEG_R, fh) * sc * ks;
      const g = loft([{ y: -fh * legH, rx: rc, rz: rc }, { y: -fh * legH - 0.005 * u, rx: rs, rz: rs }], { segs });
      g.translate(0, shift, 0);
      P.push({ geo: g, slot: clothSlot, color: clothCol, r: 0.92 });
    }
  };

  const T = [], S = [];
  pieces(T, 0, ft, 0);
  pieces(S, ft, fEnd, thighL);

  // knee cap sphere hides the joint when the knee bends
  const kr = interp(LEG_R, ft) * sc * (fh > ft ? kc : ks);
  S.push({ geo: ell(kr, kr, kr, 0, 0, 0.002 * u, 8, 6), slot: fh > ft ? clothSlot : 3, color: fh > ft ? clothCol : undefined, r: fh > ft ? 0.92 : 0.55 });

  buildShoe(v, d, (geo, slot, color, r) => S.push({ geo, slot, color, r }), thighL);
  return { thigh: merge(T), shin: merge(S) };
}

// ---------------------------------------------------------------------------
// ARMS: upper arm incl. sleeve (origin shoulder), forearm + elbow + hand (origin elbow)
// ---------------------------------------------------------------------------
const UA_R = [[0, 0.052], [0.12, 0.052], [0.45, 0.045], [0.85, 0.038], [1.0, 0.036]];
const FA_R = [[0, 0.036], [0.2, 0.039], [0.65, 0.031], [1.0, 0.025]];

function buildArms(v, d) {
  const { u, thick, upL, foL, sleeves } = d;
  const sc = u * thick;
  const bulkA = d.bulk > 1 ? 1 + (d.bulk - 1) * 0.8 : 1;
  const kcl = 1.10 * bulkA, ksk = 0.96;
  const segs = 10;
  const U = [], F = [];

  // ---- upper arm
  const cut = sleeves === 'long' ? 1 : (sleeves === 'short' ? 0.5 : 0);
  if (cut > 0) {
    const g = tube(UA_R, null, upL, 0, cut, kcl * sc, 3, { segs, flare: cut < 1 ? 1.06 : 1 });
    U.push({ geo: g, slot: 1, r: 0.92 });
  }
  if (cut < 1) {
    U.push({ geo: tube(UA_R, null, upL, cut, 1, ksk * sc, 3, { segs }), slot: 3, r: 0.55 });
    if (cut > 0) {
      const rc = interp(UA_R, cut) * sc * kcl, rs = interp(UA_R, cut) * sc * ksk;
      U.push({ geo: loft([{ y: -cut * upL, rx: rc, rz: rc }, { y: -cut * upL - 0.005 * u, rx: rs, rz: rs }], { segs }), slot: 1, r: 0.92 });
    }
  }

  // ---- elbow, forearm, hand
  const longS = sleeves === 'long';
  const er = FA_R[0][1] * sc * (longS ? kcl : ksk);
  F.push({ geo: ell(er, er, er, 0, 0, 0, 8, 6), slot: longS ? 1 : 3, r: longS ? 0.92 : 0.55 });
  const fc = longS ? 0.90 : 0;
  if (fc > 0) F.push({ geo: tube(FA_R, null, foL, 0, fc, kcl * sc, 3, { segs, flare: 1.05 }), slot: 1, r: 0.92 });
  F.push({ geo: tube(FA_R, null, foL, fc, 1, ksk * sc, 3, { segs }), slot: 3, r: 0.55 });
  if (longS) {
    const rc = interp(FA_R, fc) * sc * kcl * 1.05, rs = interp(FA_R, fc) * sc * ksk;
    F.push({ geo: loft([{ y: -fc * foL, rx: rc, rz: rc }, { y: -fc * foL - 0.005 * u, rx: rs, rz: rs }], { segs }), slot: 1, r: 0.92 });
  }

  // hand: wrist -> palm -> relaxed, slightly curled fingers, plus a thumb at the front
  const hand = [
    { t: 0.00, rx: 0.026, rz: 0.021, cz: 0 },
    { t: 0.03, rx: 0.033, rz: 0.019, cz: 0 },
    { t: 0.075, rx: 0.038, rz: 0.016, cz: 0.002 },
    { t: 0.105, rx: 0.036, rz: 0.014, cz: 0.006 },
    { t: 0.165, rx: 0.027, rz: 0.011, cz: 0.016 },
  ].map(h => ({ y: -foL - h.t * u, rx: h.rx * u, rz: h.rz * u, cz: h.cz * u }));
  F.push({ geo: loft(hand, { segs: 8, capB: 0.02 * u }), slot: 3, r: 0.55, k: 0.98 });
  F.push({ geo: ell(0.0105 * u, 0.034 * u, 0.011 * u, 0, -foL - 0.062 * u, 0.026 * u, 6, 5, -0.15), slot: 3, r: 0.55, k: 0.98 });

  return { arm: merge(U), forearm: merge(F) };
}

// ---------------------------------------------------------------------------
// public: build one model
// ---------------------------------------------------------------------------
export function makePersonParts(v) {
  const d = derive(v);
  const legs = buildLegs(v, d);
  const arms = buildArms(v, d);
  return {
    body: buildBody(v, d),
    head: buildHead(v, d),
    leg: legs.thigh,
    shin: legs.shin,
    arm: arms.arm,
    forearm: arms.forearm,
    dims: {
      h: v.h, legH: d.legH, torsoH: d.torsoH, shoulderY: d.shoulderY,
      shX: d.shX, hipX: d.hipX, lean: v.lean ?? 0, speed: v.speed ?? 1,
      thighL: d.thighL, upperL: d.upL, neckY: d.neckY,
    },
  };
}
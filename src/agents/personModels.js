// src/agents/personModels.js — a library of distinct, fixed-size people.
//
// Each VARIANT is a complete character: height, build, outfit, hair, hat, bag, shoes.
// makePersonParts(variant) returns merged geometries for three pieces plus the rig numbers
// people.js needs to animate them:
//
//   body  – pelvis, torso, shoulders, neck, head, face, hair, hat, bag, skirt/coat  (origin = hip joint)
//   leg   – one leg with shoe, hangs below its origin                                (origin = hip joint)
//   arm   – one arm with a relaxed bent elbow and hand, hangs below its origin       (origin = shoulder joint)
//   dims  – { h, legH, torsoH, shoulderY, shX, hipX, lean, speed }
//
// Colours: every vertex has a fixed colour AND a "slot" number that says which per-instance
// colour (if any) multiplies it:
//   0 = fixed (hair, shoes, eyes, bags...)   1 = top / shirt colour
//   2 = trousers / skirt colour              3 = skin tone
// The slot colours live in per-instance attributes (iTop, iBottom, iSkin) that people.js fills,
// and createPersonMaterial() patches MeshStandardMaterial to read them. So one model can have
// a shirt, trousers, skin, hair and shoes all in different colours, with random clothing and
// skin tone per person and still only 3 draw calls per model.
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
// material: reads the per-instance slot colours
// ---------------------------------------------------------------------------
export function createPersonMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.88, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aSlot;
attribute vec3 iTop;
attribute vec3 iBottom;
attribute vec3 iSkin;`)
      .replace('#include <color_vertex>', `#include <color_vertex>
{
  vec3 slotCol = aSlot < 0.5 ? vec3(1.0) : (aSlot < 1.5 ? iTop : (aSlot < 2.5 ? iBottom : iSkin));
  vColor.rgb *= slotCol;
}`);
  };
  mat.customProgramCacheKey = () => 'person-slots-v2';
  return mat;
}

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------
// Elliptical frustum from yBot to yTop with its own x/z radius at each end. Open-ended.
function frustum(yBot, yTop, rxBot, rzBot, rxTop, rzTop, o = {}) {
  const g = new THREE.CylinderGeometry(1, 1, 1, o.segs || 8, 1, true);
  const pos = g.attributes.position, nor = g.attributes.normal;
  const H = yTop - yBot;
  const rxd = H !== 0 ? (rxTop - rxBot) / H : 0;
  const rzd = H !== 0 ? (rzTop - rzBot) / H : 0;
  const cx = o.cx || 0, cz = o.cz || 0;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i), uz = pos.getZ(i);
    const top = pos.getY(i) > 0;
    const rx = top ? rxTop : rxBot, rz = top ? rzTop : rzBot;
    pos.setXYZ(i, ux * rx + cx, top ? yTop : yBot, uz * rz + cz);
    let nx = ux / rx, nz = uz / rz;
    let ny = -(ux * ux * rxd / rx + uz * uz * rzd / rz);
    const l = Math.hypot(nx, ny, nz) || 1;
    nor.setXYZ(i, nx / l, ny / l, nz / l);
  }
  return g;
}

function ell(rx, ry, rz, cx, cy, cz, segs = 10, rings = 7) {
  const g = new THREE.SphereGeometry(1, segs, rings);
  g.scale(rx, ry, rz);
  g.translate(cx, cy, cz);
  return g;
}

// partial sphere (hair cap / hat dome); tilt rotates the pole about X (negative = towards the back)
function dome(rx, ry, rz, cy, cz, theta, tilt, segs = 10, rings = 7) {
  const g = new THREE.SphereGeometry(1, segs, rings, 0, Math.PI * 2, 0, theta);
  g.scale(rx, ry, rz);
  g.rotateX(tilt);
  g.translate(0, cy, cz);
  return g;
}

function box(sx, sy, sz, cx, cy, cz, rotX = 0) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  if (rotX) g.rotateX(rotX);
  g.translate(cx, cy, cz);
  return g;
}

// merge {geo, slot, color} parts into one non-indexed geometry with colour + slot attributes
function merge(parts) {
  let n = 0;
  const geos = parts.map(p => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo;
    n += g.attributes.position.count;
    return g;
  });
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), slot = new Float32Array(n);
  const c = new THREE.Color();
  let o = 0;
  geos.forEach((g, i) => {
    const cnt = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    c.set(parts[i].color === undefined ? 0xffffff : parts[i].color);
    for (let k = 0; k < cnt; k++) {
      col[(o + k) * 3] = c.r; col[(o + k) * 3 + 1] = c.g; col[(o + k) * 3 + 2] = c.b;
      slot[o + k] = parts[i].slot;
    }
    o += cnt;
    parts[i].geo.dispose();
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('aSlot', new THREE.BufferAttribute(slot, 1));
  out.computeBoundingSphere();
  return out;
}

// ---------------------------------------------------------------------------
// proportions shared by the builders
// ---------------------------------------------------------------------------
function derive(v) {
  const u = v.h / 1.75;
  const W = v.w ?? 1, SH = v.sh ?? 1, HP = v.hp ?? 1, belly = v.belly ?? 0;
  const hf = v.hf ?? 0.125, legF = v.legF ?? 0.52;
  const ts = TOP_STYLES[v.top];
  const dress = !!ts.dress, coat = !!ts.coat;
  const covers = dress || coat || ts.hem <= -0.08;
  const bulk = ts.bulk;
  const thick = Math.sqrt(W);
  const headRy = hf * v.h / 2;
  const neckH = 0.05 * u;
  const legH = legF * v.h;
  const torsoH = v.h * (1 - legF) - neckH - 1.82 * headRy;

  const hipX = 0.092 * u * HP * thick;
  const pb = covers ? bulk : 1;
  const hipHW = (hipX + 0.09 * u * thick) * pb;
  const hipHD = 0.105 * u * W * pb;
  const waistHW = 0.135 * u * W * (1 + belly * 0.25) * bulk;
  const waistHD = 0.092 * u * W * (1 + belly * 0.75) * bulk;
  const chestHW = 0.165 * u * SH * W * bulk;
  const chestHD = 0.10 * u * W * bulk;
  const shX = chestHW + 0.01 * u;
  const shoulderY = torsoH - 0.04 * u;

  return {
    u, W, SH, HP, thick, ts, dress, coat, covers, bulk, headRy, neckH, legH, torsoH,
    hipX, hipHW, hipHD, waistHW, waistHD, chestHW, chestHD, shX, shoulderY,
    sleeves: v.sleeves || ts.sleeves,
    skirt: v.skirt || (dress ? { len: 0.4, flare: 1.4 } : null),
  };
}

// ---------------------------------------------------------------------------
// BODY: pelvis, torso, shoulders, neck, head, face, hair, hat, bag, skirt / coat skirt
// ---------------------------------------------------------------------------
function buildBody(v, d) {
  const P = [];
  const add = (geo, slot, color) => P.push({ geo, slot, color });
  const { u, torsoH, shoulderY, shX, ts, bulk, headRy } = d;
  const waistY = torsoH * 0.30;

  // pelvis (shows trousers colour if the top is tucked in)
  const pelvisBottom = (d.covers && !d.dress && !d.coat) ? Math.min(ts.hem * u, -0.05 * u) : -0.05 * u;
  add(frustum(pelvisBottom, waistY, d.hipHW, d.hipHD, d.waistHW, d.waistHD, { segs: 10 }), d.covers ? 1 : 2);

  // chest + shoulder yoke (closes the top so it looks right from above)
  add(frustum(waistY, torsoH - 0.02 * u, d.waistHW, d.waistHD, d.chestHW, d.chestHD, { segs: 10 }), 1);
  add(ell(d.chestHW * 0.99, 0.045 * u, d.chestHD * 0.97, 0, torsoH - 0.02 * u, 0, 10, 5), 1);

  // shoulder caps
  const capSlot = d.sleeves === 'none' ? 3 : 1;
  for (const s of [-1, 1]) add(ell(0.058 * u * bulk, 0.058 * u * bulk, 0.058 * u * bulk, s * d.shX, shoulderY, 0, 8, 6), capSlot);

  // skirt / dress skirt / coat skirt
  if (d.coat) {
    add(frustum(-0.42 * d.legH, -0.02 * u, d.hipHW * 1.30, d.hipHD * 1.5, d.hipHW * 1.06, d.hipHD * 1.08, { segs: 10 }), 1);
  } else if (d.skirt) {
    const len = d.skirt.len * d.legH, f = d.skirt.flare;
    const slot = (d.dress || d.skirt.slot === 'top') ? 1 : 2;
    add(frustum(-len, 0.02 * u, d.hipHW * f, d.hipHD * f, d.hipHW * 1.0, d.hipHD * 1.0, { segs: 10 }), slot);
  }

  // hood bump
  if (ts.hood) add(ell(0.10 * u, 0.07 * u, 0.075 * u, 0, torsoH - 0.015 * u, -d.chestHD * 0.55, 8, 6), 1);

  // tie
  if (v.tie !== undefined) add(box(0.035 * u, 0.30 * u, 0.012 * u, 0, torsoH * 0.58, d.chestHD * 0.99 + 0.006 * u), 0, v.tie);

  // neck + head
  const neckTop = torsoH + d.neckH;
  add(frustum(torsoH - 0.03 * u, neckTop + 0.01 * u, 0.05 * u * d.thick, 0.05 * u * d.thick, 0.042 * u * d.thick, 0.042 * u * d.thick, { segs: 8 }), 3);
  const ry = headRy, rx = ry * 0.68, rz = ry * 0.84;
  const cy = neckTop + ry * 0.82;
  add(ell(rx, ry, rz, 0, cy, 0, 12, 9), 3);

  // face: eyes + nose
  for (const s of [-1, 1]) add(box(0.016 * u, 0.010 * u, 0.008 * u, s * rx * 0.42, cy + ry * 0.10, rz * 0.91), 0, 0x1e1612);
  add(box(0.018 * u, 0.036 * u, 0.03 * u, 0, cy - ry * 0.12, rz * 0.99 + 0.006 * u), 3);

  // hair
  const hair = v.hair || { style: 'bald', color: 0 };
  const hc = hair.color;
  if (hair.style !== 'bald') {
    add(dome(rx * 1.07, ry * 1.05, rz * 1.07, cy, 0, Math.PI * 0.62, -0.95), 0, hc);
    if (hair.style === 'long' || hair.style === 'shoulder') {
      const yEnd = hair.style === 'long' ? torsoH - 0.12 * u : torsoH + 0.01 * u;
      add(frustum(yEnd, cy + ry * 0.1, rx * 0.95, 0.05 * u, rx * 1.04, 0.06 * u, { segs: 8, cz: -rz * 0.78 }), 0, hc);
    } else if (hair.style === 'pony') {
      add(frustum(cy - ry * 1.1, cy + ry * 0.2, 0.022 * u, 0.022 * u, 0.04 * u, 0.04 * u, { segs: 6, cz: -(rz + 0.015 * u) }), 0, hc);
    } else if (hair.style === 'bun') {
      add(ell(0.045 * u, 0.045 * u, 0.045 * u, 0, cy + ry * 0.75, -rz * 0.75, 8, 6), 0, hc);
    }
  }

  // hat
  if (v.hat) {
    if (v.hat.style === 'cap') {
      add(dome(rx * 1.1, ry * 0.7, rz * 1.1, cy + ry * 0.45, 0, Math.PI * 0.5, -0.1), 0, v.hat.color);
      add(box(rx * 1.5, 0.010 * u, 0.09 * u, 0, cy + ry * 0.42, rz * 0.95 + 0.04 * u, 0.18), 0, v.hat.color);
    } else {
      add(dome(rx * 1.1, ry * 1.05, rz * 1.1, cy + ry * 0.5, 0, Math.PI * 0.56, -0.15), 0, v.hat.color);
    }
  }

  // backpack
  if (v.pack) {
    const k = v.pack.scale || 1;
    const bz = -(d.chestHD + 0.075 * u * k);
    add(box(0.30 * u * d.SH * k, 0.38 * u * k, 0.15 * u * k, 0, torsoH * 0.60, bz), 0, v.pack.color);
    add(box(0.20 * u * k, 0.12 * u * k, 0.05 * u * k, 0, torsoH * 0.42, bz - 0.095 * u * k), 0, v.pack.color);
    for (const s of [-1, 1]) add(box(0.045 * u, 0.28 * u, 0.012 * u, s * 0.085 * u * d.SH, torsoH * 0.66, d.chestHD * 0.99 + 0.008 * u), 0, 0x202228);
  }

  return merge(P);
}

// ---------------------------------------------------------------------------
// LEG (origin at hip joint, hangs down to the sole of the shoe)
// ---------------------------------------------------------------------------
function buildLeg(v, d) {
  const P = [];
  const add = (geo, slot, color) => P.push({ geo, slot, color });
  const { u, legH, thick } = d;
  const shoeH = 0.075 * u;
  const L = legH - shoeH * 0.85;
  const fs = [0, 0.3, 0.5, 0.75, 1];
  const rr = [0.088, 0.078, 0.058, 0.052, 0.036].map(r => r * u * thick);
  const hem = v.legs?.hem ?? 1;
  const tights = !!v.legs?.tights;

  for (let i = 0; i < 4; i++) {
    const pants = fs[i + 1] <= hem + 1e-6;
    const k = pants ? 1.04 : 0.95;
    const slot = pants ? 2 : (tights ? 0 : 3);
    add(frustum(-fs[i + 1] * L, -fs[i] * L, rr[i + 1] * k, rr[i + 1] * k, rr[i] * k, rr[i] * k, { segs: 8 }), slot, tights && !pants ? 0x23232b : 0xffffff);
  }

  // shoe + sole
  const sh = v.shoes || { color: 0x222222 };
  add(box(0.09 * u, shoeH, 0.27 * u, 0, -legH + shoeH / 2 + 0.012 * u, 0.07 * u), 0, sh.color);
  add(box(0.095 * u, 0.016 * u, 0.275 * u, 0, -legH + 0.008 * u, 0.07 * u), 0, sh.sneaker ? 0xeeeeee : 0x161616);
  return merge(P);
}

// ---------------------------------------------------------------------------
// ARM (origin at shoulder joint, relaxed bent elbow, hand)
// ---------------------------------------------------------------------------
function buildArm(v, d) {
  const P = [];
  const add = (geo, slot, color) => P.push({ geo, slot, color });
  const { u, thick, sleeves } = d;
  const bulkA = d.bulk > 1 ? 1 + (d.bulk - 1) * 0.8 : 1;
  const upL = 0.186 * v.h, foL = 0.146 * v.h;
  const r0 = 0.052 * u * thick, r1 = 0.043 * u * thick, r2 = 0.031 * u * thick;
  const skinK = 0.9;

  // upper arm
  if (sleeves === 'long') {
    add(frustum(-upL, 0, r1 * bulkA, r1 * bulkA, r0 * bulkA, r0 * bulkA, { segs: 8 }), 1);
  } else if (sleeves === 'short') {
    const cut = 0.55;
    const rc = r0 + (r1 - r0) * cut;
    add(frustum(-cut * upL, 0, rc * bulkA, rc * bulkA, r0 * bulkA, r0 * bulkA, { segs: 8 }), 1);
    add(frustum(-upL, -cut * upL, r1 * skinK, r1 * skinK, rc * skinK, rc * skinK, { segs: 8 }), 3);
  } else {
    add(frustum(-upL, 0, r1 * skinK, r1 * skinK, r0 * skinK, r0 * skinK, { segs: 8 }), 3);
  }

  // forearm + hand, bent forward at the elbow
  const bend = new THREE.Matrix4().makeTranslation(0, -upL, 0).multiply(new THREE.Matrix4().makeRotationX(-0.25));
  const fore = sleeves === 'long'
    ? frustum(-foL, 0, r2 * bulkA, r2 * bulkA, r1 * bulkA, r1 * bulkA, { segs: 8 })
    : frustum(-foL, 0, r2 * skinK, r2 * skinK, r1 * skinK, r1 * skinK, { segs: 8 });
  fore.applyMatrix4(bend);
  add(fore, sleeves === 'long' ? 1 : 3);

  const handL = 0.17 * u;
  const hand = box(0.034 * u, handL, 0.08 * u, 0, -foL - handL / 2 + 0.02 * u, 0);
  hand.applyMatrix4(bend);
  add(hand, 3);
  return merge(P);
}

// ---------------------------------------------------------------------------
// public: build one model
// ---------------------------------------------------------------------------
export function makePersonParts(v) {
  const d = derive(v);
  return {
    body: buildBody(v, d),
    leg: buildLeg(v, d),
    arm: buildArm(v, d),
    dims: {
      h: v.h, legH: d.legH, torsoH: d.torsoH, shoulderY: d.shoulderY,
      shX: d.shX, hipX: d.hipX, lean: v.lean ?? 0, speed: v.speed ?? 1,
    },
  };
}
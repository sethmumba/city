// src/traffic/carModels.js — vehicle library (realism pass 2).
//
// Vehicle types (all face +Z, wheels sit on y = 0, wheel axles at +/-0.3 l like before):
//   car (sedan) · hatch · suv · pickup · sport · taxi · police · van · ambulance · bus
//
// Existing exports are unchanged: carGeo, vanGeo, busGeo, headlightGeo(type), taillightGeo(type),
// sizeOf(type), createBodyMaterial(). New exports:
//   hatchGeo, suvGeo, pickupGeo, sportGeo, taxiGeo, policeGeo, ambulanceGeo
//   bodyGeo(type)            body geometry for any type
//   emergencyLightGeo(type)  light-bar / grille lights for 'police' and 'ambulance' (null for the others)
//   createEmergencyMaterial()  flashing material for that geometry. Each frame set
//                            material.userData.uTime.value = elapsedSeconds
//   isEmergency(type), VEHICLE_TYPES, VEHICLE_MIX (weights), pickVehicleType(rand)
//
// What is new compared with v1:
//  * Bodies are smooth lofts along the length (rounded shoulders, tumblehome cabin, rounded nose and
//    tail) instead of flat extruded slabs. Glass follows the cabin: sloped windshield and rear
//    window, side windows whose outline follows the roof line, A/B/C pillars.
//  * Wheels with tyre, silver rim, dark spoke face and hub, and black wheel arches behind them.
//  * Door shut lines, handles, sills, mirrors, grille, plates, exhaust, roof rails, spoiler, truck bed.
//  * Taxi (yellow, roof sign, checker band), police (white/blue livery, light bar, push bar),
//    ambulance (white/red livery, cross, light bar). These have fixed paint (aTint = 0).
//  * Material: per-vertex roughness / metalness, clear-coated paint, glossy glass, matte tyres,
//    and the aTint trick from before so the instance colour only tints the paint.
// Light-bar lights are NOT in the body geometry: use emergencyLightGeo + createEmergencyMaterial.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const BODY = 0xffffff;   // paint (white, tinted by instanceColor via aTint)
const TYRE = 0x141414;
const RIM = 0xb8bec4;
const RIM_DARK = 0x23262a;
const GLASS = 0x22303b;
const TRIM = 0x181a1d;
const CHROME = 0xc9ced3;
const PLATE = 0xe8e8e8;
const ARCH = 0x08080a;

// l = length, w = width, h = height, headY/tailY = lamp heights, lamp sizes are half extents
const SIZES = {
  car:       { w: 1.95, l: 4.80, h: 1.58, headY: 0.71, tailY: 0.84, head: [0.17, 0.045, 0.05], tail: [0.17, 0.045, 0.05] },
  hatch:     { w: 1.76, l: 3.95, h: 1.50, headY: 0.66, tailY: 0.86, head: [0.16, 0.045, 0.05], tail: [0.10, 0.10, 0.05] },
  suv:       { w: 1.90, l: 4.70, h: 1.78, headY: 0.86, tailY: 1.02, head: [0.17, 0.06, 0.05], tail: [0.08, 0.16, 0.05] },
  pickup:    { w: 1.95, l: 5.30, h: 1.80, headY: 0.92, tailY: 0.98, head: [0.18, 0.06, 0.05], tail: [0.08, 0.14, 0.05] },
  sport:     { w: 1.85, l: 4.30, h: 1.24, headY: 0.54, tailY: 0.72, head: [0.20, 0.035, 0.05], tail: [0.24, 0.035, 0.05] },
  taxi:      { w: 1.80, l: 4.50, h: 1.58, headY: 0.68, tailY: 0.80, head: [0.17, 0.045, 0.05], tail: [0.17, 0.045, 0.05] },
  police:    { w: 1.88, l: 4.90, h: 1.52, headY: 0.72, tailY: 0.86, head: [0.17, 0.05, 0.05], tail: [0.17, 0.05, 0.05] },
  van:       { w: 2.05, l: 5.60, h: 2.20, headY: 0.86, tailY: 1.15, head: [0.15, 0.08, 0.05], tail: [0.07, 0.20, 0.05] },
  ambulance: { w: 2.10, l: 5.90, h: 2.75, headY: 0.96, tailY: 1.25, head: [0.15, 0.09, 0.05], tail: [0.07, 0.24, 0.05] },
  bus:       { w: 1.92, l: 11.00, h: 3.06, headY: 0.90, tailY: 1.03, head: [0.16, 0.10, 0.05], tail: [0.08, 0.14, 0.05] },
};

// Bigger real-world footprints for the three traffic types (2026 traffic pass):
// car ~4.8 x 1.95 m, van 5.6 m long, bus 11 m long. SIZES keeps its proportions
// and the built GEOMETRY is scaled once (never instance scale), so wheels, glass,
// arches and lamps grow with the body. Wheels are cylinders lying on X, so a
// wheel's ground radius and its footprint follow SZ.
const GEO_SCALE = {
  car: { sx: 1.95 / 1.80, sy: 4.80 / 4.40, sz: 4.80 / 4.40 },
  van: { sx: 2.05 / 2.00, sy: 5.60 / 5.20, sz: 5.60 / 5.20 },
  bus: { sx: 1.0, sy: 11.00 / 11.50, sz: 11.00 / 11.50 },
};
const scaleOf = (type) => GEO_SCALE[type] || { sx: 1, sy: 1, sz: 1 };
function scaleGeo(g, type) {
  const s = scaleOf(type);
  g.scale(s.sx, s.sy, s.sz);
  g.computeBoundingSphere();
  return g;
}

export const VEHICLE_TYPES = Object.keys(SIZES);
// relative frequency in traffic (cars.js can use pickVehicleType)
export const VEHICLE_MIX = [
  { type: 'car', weight: 6 }, { type: 'hatch', weight: 4 }, { type: 'suv', weight: 3.5 },
  { type: 'pickup', weight: 1.6 }, { type: 'sport', weight: 0.8 }, { type: 'taxi', weight: 2.2 },
  { type: 'van', weight: 1.6 }, { type: 'bus', weight: 0.9 },
  { type: 'police', weight: 0.35 }, { type: 'ambulance', weight: 0.25 },
];
export function pickVehicleType(rand = Math.random) {
  const total = VEHICLE_MIX.reduce((s, v) => s + v.weight, 0);
  let r = rand() * total;
  for (const v of VEHICLE_MIX) { r -= v.weight; if (r <= 0) return v.type; }
  return 'car';
}
export const isEmergency = (type) => type === 'police' || type === 'ambulance';

// ---------------------------------------------------------------- maths helpers
const lerp = (a, b, t) => a + (b - a) * t;
const sgn = (x) => (x < 0 ? -1 : 1);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// smooth (cubic Hermite) interpolation through [[x, v], ...] with ascending x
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

// ---------------------------------------------------------------- lofting along Z
// A "section spec": { y0 (number | table), top (table), hw (table), taper, n }
// Section at z: from y0 to top(z), half width hw(z) at the bottom and hw*(1-taper) at the top.
function stationAt(s, z) {
  const y0 = typeof s.y0 === 'number' ? s.y0 : interp(s.y0, z);
  const y1 = Math.max(interp(s.top, z), y0 + 0.03);
  const hw = interp(s.hw, z);
  return { z, y0, y1, hw, hwT: hw * (1 - (s.taper || 0)) };
}
function stationsOf(s, za, zb, count) {
  const out = [];
  for (let i = 0; i <= count; i++) out.push(stationAt(s, lerp(za, zb, i / count)));
  return out;
}
// half width of a section at height y (superellipse of exponent n)
function secX(st, y, n) {
  const hh = (st.y1 - st.y0) / 2, ym = (st.y0 + st.y1) / 2;
  const v = clamp((y - ym) / hh, -0.999, 0.999);
  const hwv = lerp(st.hw, st.hwT, (v + 1) / 2);
  return hwv * Math.pow(1 - Math.pow(Math.abs(v), n), 1 / n);
}

// Smooth surface through superelliptical sections stacked along Z (rear -> front).
// o: { segs, n, capF, capR (dome lengths at the +Z / -Z ends), arc:[a0,a1] open strip about the top }
function loftZ(st, o = {}) {
  const segs = o.segs || 14;
  const closed = !o.arc;
  const per = closed ? segs : segs + 1;
  const n = o.n || 3, e = 2 / n;
  const rs = st.slice().sort((a, b) => a.z - b.z);
  const scaled = (r, s, dz) => {
    const ym = (r.y0 + r.y1) / 2, hh = (r.y1 - r.y0) / 2;
    return { z: r.z + dz, y0: ym - hh * s, y1: ym + hh * s, hw: r.hw * s, hwT: r.hwT * s };
  };
  if (closed && o.capR) {
    const base = rs[0];
    for (let i = 1; i <= 3; i++) { const a = (i / 3) * Math.PI / 2; rs.unshift(scaled(base, Math.cos(a), -o.capR * Math.sin(a))); }
  }
  if (closed && o.capF) {
    const base = rs[rs.length - 1];
    for (let i = 1; i <= 3; i++) { const a = (i / 3) * Math.PI / 2; rs.push(scaled(base, Math.cos(a), o.capF * Math.sin(a))); }
  }
  const K = rs.length;
  const pos = new Float32Array(K * per * 3);
  for (let k = 0; k < K; k++) {
    const r = rs[k];
    const ym = (r.y0 + r.y1) / 2, hh = (r.y1 - r.y0) / 2;
    for (let j = 0; j < per; j++) {
      const th = closed ? (j / segs) * Math.PI * 2 : o.arc[0] + (o.arc[1] - o.arc[0]) * (j / segs);
      const s = Math.sin(th), c = Math.cos(th);
      const sx = sgn(s) * Math.pow(Math.abs(s), e);
      const sy = sgn(c) * Math.pow(Math.abs(c), e);
      const hwv = lerp(r.hw, r.hwT, (sy + 1) / 2);
      const i3 = (k * per + j) * 3;
      pos[i3] = hwv * sx;
      pos[i3 + 1] = ym + hh * sy;
      pos[i3 + 2] = r.z;
    }
  }
  const idx = [];
  for (let k = 0; k < K - 1; k++) {
    for (let j = 0; j < segs; j++) {
      const j2 = closed ? (j + 1) % segs : j + 1;
      const a = k * per + j, b = k * per + j2, c = (k + 1) * per + j, d = (k + 1) * per + j2;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- part helpers + merge
// part: { geometry, color, tint (1 = takes the instance colour), x, y, z, r (roughness), m (metalness) }
const part = (geometry, color, tint = 0, x = 0, y = 0, z = 0, r, m) => ({ geometry, color, tint, x, y, z, r, m });
const box = (w, h, d, color, x, y, z, tint = 0, r, m) => part(new THREE.BoxGeometry(w, h, d), color, tint, x, y, z, r, m);
const ellip = (rx, ry, rz, color, x, y, z, tint = 0, r, m, segs = 8, rings = 6) => {
  const g = new THREE.SphereGeometry(1, segs, rings);
  g.scale(rx, ry, rz);
  return part(g, color, tint, x, y, z, r, m);
};
const glassPart = (g) => part(g, GLASS, 0, 0, 0, 0, 0.04, 0.85);
const chrome = (g, x, y, z) => part(g, CHROME, 0, x, y, z, 0.22, 0.9);

function merged(parts) {
  const geos = parts.map((p) => {
    const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    }
    g.translate(p.x || 0, p.y || 0, p.z || 0);
    const n = g.attributes.position.count;
    const colors = new Float32Array(n * 3);
    const c = new THREE.Color(p.color);
    const r = p.r !== undefined ? p.r : (p.tint ? 0.32 : 0.6);
    const m = p.m !== undefined ? p.m : (p.tint ? 0.35 : 0.1);
    for (let i = 0; i < n; i++) { colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.setAttribute('aTint', new THREE.BufferAttribute(new Float32Array(n).fill(p.tint ? 1 : 0), 1));
    g.setAttribute('aRough', new THREE.BufferAttribute(new Float32Array(n).fill(r), 1));
    g.setAttribute('aMetal', new THREE.BufferAttribute(new Float32Array(n).fill(m), 1));
    return g;
  });
  return mergeGeometries(geos);
}

// ---------------------------------------------------------------- materials
// Clear-coated paint. instanceColor only tints vertices with aTint = 1 (paint); glass, tyres, trim
// keep their own colour. Roughness / metalness come from the per-vertex attributes.
export function createBodyMaterial() {
  const m = new THREE.MeshPhysicalMaterial({
    vertexColors: true, color: 0xffffff, roughness: 0.35, metalness: 0.3,
    clearcoat: 0.9, clearcoatRoughness: 0.07,
  });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aTint;
attribute float aRough;
attribute float aMetal;
varying float vRough;
varying float vMetal;
varying float vClear;`)
      .replace('#include <color_vertex>',
        THREE.ShaderChunk.color_vertex.replace('instanceColor.xyz', 'mix(vec3(1.0), instanceColor.xyz, aTint)') + `
vRough = aRough;
vMetal = aMetal;
vClear = (aMetal > 0.2 && aRough < 0.4) ? 1.0 : 0.0;
vColor.xyz *= mix(0.62, 1.0, smoothstep(0.25, 0.85, position.y));   // cheap ambient occlusion near the ground
`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vRough;
varying float vMetal;
varying float vClear;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vMetal;')
      .replace('#include <lights_physical_fragment>',
        THREE.ShaderChunk.lights_physical_fragment.replace('material.clearcoat = clearcoat;', 'material.clearcoat = clearcoat * vClear;'));
  };
  m.customProgramCacheKey = () => 'vehicle-body-v2';
  return m;
}

// Flashing emergency lights. Set material.userData.uTime.value every frame (seconds).
// Vertices with aPhase = 0 flash on the first half of the cycle, aPhase = 1 on the second.
export function createEmergencyMaterial() {
  const uTime = { value: 0 };
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  m.userData.uTime = uTime;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPhase;\nvarying float vPh;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvPh = aPhase;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vPh;')
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float ph = fract(uTime * 2.2);
  float on = vPh < 0.5 ? step(ph, 0.5) : step(0.5, ph);
  float sub = step(0.5, fract(uTime * 9.0));
  diffuseColor.rgb *= mix(0.10, 1.8, on * (0.35 + 0.65 * sub));
}`);
  };
  m.customProgramCacheKey = () => 'vehicle-emergency-v1';
  return m;
}

// ---------------------------------------------------------------- shared detail builders
// Four wheels: tyre, silver rim, dark spoke face, spokes, hub, and a black arch half-disc behind.
function wheelParts(w, l, r, wd, xo) {
  const out = [];
  const tyre = new THREE.CylinderGeometry(r, r, wd, 14).rotateZ(Math.PI / 2);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (w / 2 - xo), z = sz * 0.3 * l;
      const xo2 = x + sx * wd / 2;                       // outer face
      const face = (rad, seg, dx) => new THREE.CircleGeometry(rad, seg).rotateY(sx * Math.PI / 2).translate(xo2 + sx * dx, r, z);
      out.push(part(tyre, TYRE, 0, x, r, z, 0.95, 0));
      out.push(part(face(r * 0.70, 12, 0.002), RIM, 0, 0, 0, 0, 0.25, 0.9));
      out.push(part(face(r * 0.60, 12, 0.004), RIM_DARK, 0, 0, 0, 0, 0.5, 0.3));
      for (let k = 0; k < 5; k++) {
        const sp = new THREE.PlaneGeometry(r * 0.11, r * 0.52);
        sp.translate(0, r * 0.32, 0);
        sp.rotateY(sx * Math.PI / 2);
        sp.rotateX((k / 5) * Math.PI * 2);
        sp.translate(xo2 + sx * 0.007, r, z);
        out.push(part(sp, RIM, 0, 0, 0, 0, 0.25, 0.9));
      }
      out.push(part(face(r * 0.17, 8, 0.009), RIM, 0, 0, 0, 0, 0.25, 0.9));
      const arch = new THREE.CircleGeometry(r * 1.20, 14, 0, Math.PI).rotateY(sx * Math.PI / 2);
      out.push(part(arch, ARCH, 0, sx * (w / 2 + 0.003), r, z, 0.9, 0));
    }
  }
  return out;
}

// vertical shut lines on both sides (thin planes that follow the body surface)
function sideLines(spec, zs, yA, yB, color = 0x0a0a0c) {
  const out = [];
  for (const z of zs) {
    const st = stationAt(spec, z);
    const nseg = Math.max(1, Math.ceil((yB - yA) / 0.14));
    const h = (yB - yA) / nseg;
    for (let i = 0; i < nseg; i++) {
      const y = yA + (i + 0.5) * h;
      const x = secX(st, y, spec.n) + 0.0015;
      for (const sx of [-1, 1]) {
        out.push(part(new THREE.PlaneGeometry(0.012, h * 1.03).rotateY(sx * Math.PI / 2), color, 0, sx * x, y, z, 0.8, 0.1));
      }
    }
  }
  return out;
}

// horizontal strip along both sides (sill, livery stripe, checker square...)
function sideStrip(spec, z0, z1, y, h, color, tint = 0, off = 0.002, r = 0.5, m = 0.2) {
  const out = [];
  const st = stationAt(spec, (z0 + z1) / 2);
  const x = secX(st, y, spec.n) + off;
  for (const sx of [-1, 1]) {
    out.push(part(new THREE.PlaneGeometry(Math.abs(z1 - z0), h).rotateY(sx * Math.PI / 2), color, tint, sx * x, y, (z0 + z1) / 2, r, m));
  }
  return out;
}

function handles(spec, zs, y, color = CHROME) {
  const out = [];
  for (const z of zs) {
    const st = stationAt(spec, z);
    const x = secX(st, y, spec.n) + 0.006;
    for (const sx of [-1, 1]) out.push(box(0.014, 0.025, 0.14, color, sx * x, y, z, 0, 0.3, 0.8));
  }
  return out;
}

// glass band on the sides of a section spec: follows the roof line, bottom at `low`
function sideGlass(cab, low, topInset, zMin, zMax, extra = 0.004) {
  const zs = [];
  const N = 36;
  for (let i = 0; i <= N; i++) {
    const z = lerp(zMin, zMax, i / N);
    const st = stationAt(cab, z);
    if (st.y1 - topInset - low >= 0.03) zs.push(z);
  }
  if (zs.length < 2) return null;
  const count = 14;
  const stations = [];
  for (let i = 0; i <= count; i++) {
    const z = lerp(zs[0], zs[zs.length - 1], i / count);
    const st = stationAt(cab, z);
    const hi = Math.max(st.y1 - topInset, low + 0.03);
    stations.push({ z, y0: low, y1: hi, hw: secX(st, low, cab.n) + extra, hwT: secX(st, hi, cab.n) + extra });
  }
  return glassPart(loftZ(stations, { segs: 12, n: 10 }));
}

// glass strip over the sloped front/rear of a cabin (windshield / rear window)
function arcGlass(cab, zA, zB, ang, extra = 0.004) {
  const stations = stationsOf(cab, zA, zB, 8).map((s) => ({ ...s, y1: s.y1 + 0.005, hw: s.hw + extra, hwT: s.hwT + extra }));
  return glassPart(loftZ(stations, { segs: 10, n: cab.n, arc: [-ang, ang] }));
}

// roof rails / cross bars
function roofRails(cab, zA, zB, hwRoof, color = TRIM) {
  const out = [];
  for (const sx of [-1, 1]) {
    out.push(box(0.035, 0.035, Math.abs(zB - zA), color, sx * hwRoof, interp(cab.top, (zA + zB) / 2) + 0.02, (zA + zB) / 2, 0, 0.5, 0.3));
  }
  for (const z of [zA + 0.25, (zA + zB) / 2, zB - 0.25]) {
    out.push(box(hwRoof * 2, 0.025, 0.04, color, 0, interp(cab.top, z) + 0.035, z, 0, 0.5, 0.3));
  }
  return out;
}

// ---------------------------------------------------------------- passenger cars
// p: l, w, belt (shoulder line), roof, cowl (z of windshield base), roofF/roofR (z of roof front/rear),
//    rearBase (z of rear window base), rearLow, noseTop, noseLow, wr (wheel radius), y0 (ground clearance),
//    deckHi, color (fixed paint), topOverride, doors, handles
function buildPassenger(p) {
  const hl = p.l / 2, w2 = p.w / 2;
  const capF = 0.14, capR = 0.10;
  const y0 = p.y0 ?? 0.27;
  const belt = p.belt, roof = p.roof, dk = p.deckHi || 0;
  const fixed = p.color !== undefined;
  const paint = fixed ? p.color : BODY;
  const tint = fixed ? 0 : 1;
  const pr = 0.32, pm = 0.35;

  const body = {
    y0: [[-hl, y0 + 0.14], [-hl + 0.5, y0], [hl - 0.55, y0], [hl, y0 + 0.16]],
    top: p.topOverride || [
      [-hl, p.rearLow], [-hl + 0.15, belt + dk - 0.07], [-hl + 0.55, belt + dk], [p.cowl, belt],
      [lerp(p.cowl, hl, 0.55), lerp(belt, p.noseTop, 0.45)], [hl - 0.28, p.noseTop], [hl, p.noseLow],
    ],
    hw: [[-hl, w2 * 0.80], [-hl + 0.25, w2 * 0.95], [-hl + 0.7, w2], [hl - 0.7, w2], [hl - 0.25, w2 * 0.95], [hl, w2 * 0.82]],
    taper: p.bodyTaper ?? 0.03, n: p.bodyN ?? 3.6,
  };

  const zF = p.cowl + 0.04, zR = p.rearBase, rf = p.roofF, rr = p.roofR;
  const cab = {
    y0: belt - 0.06,
    top: [
      [zR, belt + 0.012], [lerp(zR, rr, 0.5), lerp(belt, roof, p.rearCurve ?? 0.55)], [rr, roof - 0.03],
      [(rf + rr) / 2, roof], [rf, roof - 0.035], [lerp(zF, rf, 0.5), lerp(belt, roof, 0.60)], [zF, belt + 0.012],
    ],
    hw: [[zR, w2 * 0.76], [lerp(zR, rr, 0.5), w2 * 0.82], [rr, w2 * 0.86], [rf, w2 * 0.86], [lerp(zF, rf, 0.5), w2 * 0.83], [zF, w2 * 0.78]],
    taper: p.cabTaper ?? 0.16, n: 3.2,
  };

  const parts = [];
  parts.push(part(loftZ(stationsOf(body, -hl + capR, hl - capF, 20), { segs: 16, n: body.n, capF, capR }), paint, tint, 0, 0, 0, pr, pm));
  parts.push(part(loftZ(stationsOf(cab, zR, zF, 16), { segs: 14, n: cab.n, capF: 0.03, capR: 0.03 }), paint, tint, 0, 0, 0, pr, pm));

  // glass
  const low = belt + 0.035;
  const sg = sideGlass(cab, low, 0.075, zR + 0.04, zF - 0.02);
  if (sg) parts.push(sg);
  parts.push(arcGlass(cab, zF - 0.06, rf + 0.12, 0.95));
  parts.push(arcGlass(cab, rr - 0.10, zR + 0.05, 0.90));

  // B pillar
  const bz = p.bz ?? ((rf + rr) / 2 - 0.15);
  {
    const st = stationAt(cab, bz);
    const hi = st.y1 - 0.075;
    const ym = (low + hi) / 2;
    const x = secX(st, ym, cab.n) + 0.008;
    for (const sx of [-1, 1]) parts.push(box(0.014, hi - low, 0.09, paint, sx * x, ym, bz, tint, pr, pm));
  }

  // mirrors
  {
    const st = stationAt(cab, p.cowl - 0.12);
    const x = secX(st, belt + 0.08, cab.n) + 0.09;
    for (const sx of [-1, 1]) {
      parts.push(ellip(0.045, 0.05, 0.085, paint, sx * x, belt + 0.12, p.cowl - 0.12, tint, pr, pm));
      parts.push(box(0.09, 0.015, 0.03, TRIM, sx * (x - 0.05), belt + 0.08, p.cowl - 0.12, 0));
    }
  }

  // door shut lines, handles, sills
  const doors = p.doors || [0.62, -0.30, -1.12];
  parts.push(...sideLines(body, doors, y0 + 0.15, belt - 0.06));
  parts.push(...handles(body, p.handles || [doors[0] - 0.45, doors[1] - 0.40], belt - 0.10));
  parts.push(...sideStrip(body, -0.9, 0.9, y0 + 0.07, 0.10, TRIM, 0, 0.003, 0.7, 0.1));

  // front and rear fascia
  const stF = stationAt(body, hl - capF), stR = stationAt(body, -hl + capR);
  const fy = (stF.y0 + stF.y1) / 2, ry = (stR.y0 + stR.y1) / 2;
  parts.push(box(w2 * 1.0, 0.11, 0.05, TRIM, 0, fy + 0.03, hl - 0.015, 0, 0.5, 0.3));
  parts.push(box(w2 * 1.0, 0.012, 0.055, CHROME, 0, fy + 0.095, hl - 0.015, 0, 0.25, 0.9));
  parts.push(box(w2 * 1.25, 0.07, 0.05, TRIM, 0, stF.y0 + 0.07, hl - 0.04, 0, 0.6, 0.2));
  parts.push(box(0.46, 0.115, 0.02, PLATE, 0, ry - 0.02, -hl + 0.005, 0, 0.5, 0.1));
  parts.push(box(w2 * 1.3, 0.07, 0.05, TRIM, 0, stR.y0 + 0.06, -hl + 0.035, 0, 0.6, 0.2));
  parts.push(chrome(new THREE.CylinderGeometry(0.035, 0.035, 0.12, 8).rotateX(Math.PI / 2), w2 * 0.5, stR.y0 + 0.02, -hl - 0.02));

  parts.push(...wheelParts(p.w, p.l, p.wr ?? 0.32, p.wd ?? 0.24, 0.10));

  const ctx = {
    hl, w2, belt, roof, body, cab, paint, tint,
    roofAt: (z) => interp(cab.top, z),
    bodyTopAt: (z) => interp(body.top, z),
  };
  return { parts, ctx };
}

// ---------------------------------------------------------------- boxy vehicles (van, ambulance, bus)
// b: l, w, y0, top table, hw table, n, taper, capF, capR, wr, wd
function buildBoxy(b) {
  const hl = b.l / 2;
  const fixed = b.color !== undefined;
  const paint = fixed ? b.color : BODY;
  const tint = fixed ? 0 : 1;
  const spec = { y0: b.y0, top: b.top, hw: b.hw, taper: b.taper ?? 0.04, n: b.n ?? 4 };
  const capF = b.capF ?? 0.15, capR = b.capR ?? 0.12;
  const parts = [];
  parts.push(part(loftZ(stationsOf(spec, -hl + capR, hl - capF, b.stations ?? 22), { segs: 16, n: spec.n, capF, capR }), paint, tint, 0, 0, 0, 0.35, 0.3));
  parts.push(...wheelParts(b.w, b.l, b.wr, b.wd, b.xo ?? 0.10));
  return { parts, spec, hl, paint, tint };
}

// ---------------------------------------------------------------- vehicle definitions
const PASSENGER = {
  car: { l: 4.40, w: 1.80, belt: 0.96, roof: 1.46, cowl: 1.0, roofF: 0.25, roofR: -0.85, rearBase: -1.65, rearLow: 0.66, noseTop: 0.84, noseLow: 0.64, wr: 0.32 },
  hatch: { l: 3.95, w: 1.76, belt: 0.93, roof: 1.50, cowl: 0.88, roofF: 0.18, roofR: -1.30, rearBase: -1.80, rearLow: 0.72, noseTop: 0.82, noseLow: 0.62, wr: 0.30, deckHi: 0.02, doors: [0.50, -0.45, -1.2], rearCurve: 0.45 },
  suv: { l: 4.70, w: 1.90, belt: 1.12, roof: 1.78, cowl: 1.10, roofF: 0.50, roofR: -1.55, rearBase: -2.20, rearLow: 0.85, noseTop: 0.98, noseLow: 0.78, wr: 0.38, y0: 0.38, doors: [0.80, -0.30, -1.45], rearCurve: 0.5 },
  pickup: {
    l: 5.30, w: 1.95, belt: 1.08, roof: 1.80, cowl: 0.78, roofF: 0.10, roofR: -0.50, rearBase: -0.80, rearLow: 0.90, noseTop: 0.94, noseLow: 0.74, wr: 0.38, y0: 0.40,
    doors: [0.50, -0.50], handles: [0.10, -0.80], bz: -0.20, rearCurve: 0.5,
    topOverride: [[-2.65, 0.90], [-2.55, 1.0], [-0.95, 1.0], [-0.84, 1.07], [0.78, 1.07], [1.81, 1.0], [2.37, 0.94], [2.65, 0.74]],
  },
  sport: { l: 4.30, w: 1.85, belt: 0.84, roof: 1.22, cowl: 0.55, roofF: -0.15, roofR: -0.85, rearBase: -1.55, rearLow: 0.62, noseTop: 0.66, noseLow: 0.50, wr: 0.33, wd: 0.28, y0: 0.20, deckHi: 0.04, doors: [0.30, -0.65], handles: [-0.05], bz: -0.55, bodyN: 3.2 },
  taxi: { l: 4.50, w: 1.80, belt: 0.96, roof: 1.46, cowl: 1.02, roofF: 0.28, roofR: -0.88, rearBase: -1.68, rearLow: 0.68, noseTop: 0.84, noseLow: 0.64, wr: 0.32, color: 0xf2b705 },
  police: { l: 4.90, w: 1.88, belt: 1.00, roof: 1.50, cowl: 1.10, roofF: 0.30, roofR: -0.95, rearBase: -1.90, rearLow: 0.74, noseTop: 0.88, noseLow: 0.68, wr: 0.33, color: 0xf3f4f6, doors: [0.70, -0.30, -1.30] },
};

const BUILD_CACHE = {};
function build(type) {
  if (BUILD_CACHE[type]) return BUILD_CACHE[type];
  let res;
  switch (type) {
    case 'hatch': case 'car': case 'suv': res = passengerType(type); break;
    case 'pickup': res = pickupType(); break;
    case 'sport': res = sportType(); break;
    case 'taxi': res = taxiType(); break;
    case 'police': res = policeType(); break;
    case 'van': res = vanType(); break;
    case 'ambulance': res = ambulanceType(); break;
    case 'bus': res = busType(); break;
    default: throw new Error('unknown vehicle type ' + type);
  }
  BUILD_CACHE[type] = res;
  return res;
}

function passengerType(type) {
  const p = PASSENGER[type];
  const { parts, ctx } = buildPassenger(p);
  if (type === 'suv') parts.push(...roofRails(ctx.cab, ctx.cab.top[3][0] + 0.1, ctx.cab.top[2][0] - 0.2 + 0.5, ctx.w2 * 0.66));
  if (type === 'suv') parts.push(box(0.1, 0.1, 0.18, TRIM, 0, 0.35, -p.l / 2 - 0.01));
  return { body: merged(parts), emergency: null };
}

function pickupType() {
  const p = PASSENGER.pickup;
  const { parts, ctx } = buildPassenger(p);
  const hl = p.l / 2;
  // dark bed floor + rims
  const bed = new THREE.PlaneGeometry(ctx.w2 * 1.5, 1.55).rotateX(-Math.PI / 2);
  parts.push(part(bed, 0x0d0d0f, 0, 0, 1.004, -1.78, 0.9, 0.05));
  parts.push(box(ctx.w2 * 1.5, 0.05, 0.04, ctx.paint, 0, 1.015, -0.92, ctx.tint, 0.32, 0.35));
  parts.push(...sideLines(ctx.body, [-2.5], 0.55, 0.97));
  parts.push(box(0.5, 0.06, 0.05, CHROME, 0, 0.55, -hl, 0, 0.25, 0.9));
  return { body: merged(parts), emergency: null };
}

function sportType() {
  const p = PASSENGER.sport;
  const { parts, ctx } = buildPassenger(p);
  const hl = p.l / 2;
  // rear wing
  parts.push(box(1.45, 0.035, 0.30, ctx.paint, 0, 1.03, -hl + 0.28, ctx.tint, 0.32, 0.35));
  for (const sx of [-1, 1]) parts.push(box(0.04, 0.16, 0.12, TRIM, sx * 0.55, 0.93, -hl + 0.32, 0));
  // second exhaust and side vents
  parts.push(chrome(new THREE.CylinderGeometry(0.035, 0.035, 0.12, 8).rotateX(Math.PI / 2), -ctx.w2 * 0.5, 0.29, -hl - 0.02));
  parts.push(...sideStrip(ctx.body, 0.75, 1.15, 0.58, 0.07, TRIM, 0, 0.004, 0.7, 0.1));
  return { body: merged(parts), emergency: null };
}

function taxiType() {
  const p = PASSENGER.taxi;
  const { parts, ctx } = buildPassenger(p);
  const roof = ctx.roofAt(-0.3);
  parts.push(box(0.62, 0.14, 0.24, 0xf4f1e6, 0, roof + 0.085, -0.3, 0, 0.4, 0.1));
  parts.push(box(0.64, 0.025, 0.26, TRIM, 0, roof + 0.015, -0.3, 0));
  // black/white checker band along the doors
  const sq = 0.09;
  for (let i = 0, z = -1.35; z < 1.0; z += sq, i++) {
    parts.push(...sideStrip(ctx.body, z, z + sq, 0.80, sq, i % 2 ? 0xf2f2f2 : 0x111111, 0, 0.003, 0.5, 0.1));
  }
  return { body: merged(parts), emergency: null };
}

function policeType() {
  const p = PASSENGER.police;
  const { parts, ctx } = buildPassenger(p);
  const hl = p.l / 2;
  // livery: blue stripe, dark lower doors
  parts.push(...sideStrip(ctx.body, -1.55, 1.15, 0.64, 0.13, 0x1a3a8c, 0, 0.003, 0.4, 0.2));
  parts.push(...sideStrip(ctx.body, -1.55, 1.15, 0.80, 0.03, 0xc7c9cc, 0, 0.003, 0.4, 0.3));
  parts.push(...sideStrip(ctx.body, 0.6, 1.9, 0.50, 0.14, 0x1a3a8c, 0, 0.003, 0.4, 0.2));
  // roof light bar housing + base
  const rz = 0.0, ry = ctx.roofAt(rz);
  parts.push(box(1.25, 0.06, 0.34, TRIM, 0, ry + 0.03, rz, 0, 0.5, 0.3));
  parts.push(box(1.20, 0.05, 0.30, 0xcfd8e0, 0, ry + 0.085, rz, 0, 0.1, 0.5));   // clear cover
  // push bar
  parts.push(box(w(p) * 0.55, 0.05, 0.05, TRIM, 0, 0.52, hl + 0.01, 0, 0.5, 0.4));
  for (const sx of [-0.25, 0, 0.25]) parts.push(box(0.04, 0.26, 0.05, TRIM, sx * w(p), 0.48, hl + 0.01, 0, 0.5, 0.4));
  // antenna
  parts.push(box(0.01, 0.35, 0.01, TRIM, -0.45, ry + 0.17, -0.8, 0));

  // emergency lights
  const lights = [];
  const cells = 4;
  for (let i = 0; i < cells; i++) {
    const x = 0.08 + i * 0.145;
    lights.push(lamp(0.13, 0.05, 0.28, -x - 0.04, ry + 0.085, rz, 0xff2010, 0));
    lights.push(lamp(0.13, 0.05, 0.28, x + 0.04, ry + 0.085, rz, 0x1a50ff, 1));
  }
  // grille and rear-deck lights
  const fy = ctx.bodyTopAt(hl - 0.3);
  lights.push(lamp(0.12, 0.035, 0.02, -0.28, fy - 0.2, hl - 0.02, 0xff2010, 0));
  lights.push(lamp(0.12, 0.035, 0.02, 0.28, fy - 0.2, hl - 0.02, 0x1a50ff, 1));
  const dz = -1.78;
  lights.push(lamp(0.14, 0.03, 0.04, -0.35, ctx.bodyTopAt(dz) + 0.015, dz, 0xff2010, 0));
  lights.push(lamp(0.14, 0.03, 0.04, 0.35, ctx.bodyTopAt(dz) + 0.015, dz, 0x1a50ff, 1));
  return { body: merged(parts), emergency: mergeLamps(lights) };
}
function w(p) { return p.w; }

// ---------------------------------------------------------------- van / ambulance / bus
function vanType() {
  const b = buildBoxy({
    l: 5.2, w: 2.0, y0: [[-2.6, 0.52], [-2.1, 0.38], [2.1, 0.38], [2.6, 0.55]],
    top: [[-2.6, 1.62], [-2.48, 1.98], [0.9, 2.02], [1.35, 1.70], [1.78, 1.34], [2.15, 1.16], [2.45, 0.98], [2.6, 0.72]],
    hw: [[-2.6, 0.90], [-2.4, 0.99], [1.9, 1.0], [2.3, 0.95], [2.6, 0.80]],
    wr: 0.36, wd: 0.26,
  });
  const { parts, spec } = b;
  const g1 = sideGlass(spec, 1.28, 0.10, 0.75, 1.95);
  if (g1) parts.push(g1);
  parts.push(arcGlass(spec, 1.0, 1.95, 0.8));
  parts.push(...sideLines(spec, [0.78, -0.55], 0.55, 1.9));
  parts.push(...handles(spec, [0.35, -0.2], 1.15));
  parts.push(...sideStrip(spec, -1.6, 1.6, 0.47, 0.12, TRIM, 0, 0.003, 0.7, 0.1));
  parts.push(box(1.2, 0.20, 0.05, TRIM, 0, 0.88, 2.58, 0, 0.5, 0.3));
  parts.push(box(1.0, 0.08, 0.05, TRIM, 0, 0.57, 2.57, 0));
  parts.push(box(0.45, 0.12, 0.02, PLATE, 0, 0.55, 2.605, 0));
  parts.push(box(0.45, 0.12, 0.02, PLATE, 0, 0.60, -2.605, 0));
  parts.push(box(1.7, 0.10, 0.06, TRIM, 0, 0.50, -2.58, 0, 0.6, 0.2));
  for (const sx of [-1, 1]) parts.push(box(0.13, 0.24, 0.1, TRIM, sx * 1.12, 1.52, 1.35, 0));
  return { body: merged(parts), emergency: null };
}

function ambulanceType() {
  const b = buildBoxy({
    l: 5.9, w: 2.1, y0: [[-2.95, 0.55], [-2.4, 0.42], [2.3, 0.42], [2.95, 0.60]],
    top: [[-2.95, 2.20], [-2.8, 2.62], [1.1, 2.66], [1.55, 2.30], [1.95, 1.80], [2.4, 1.42], [2.8, 1.12], [2.95, 0.85]],
    hw: [[-2.95, 0.95], [-2.8, 1.04], [2.2, 1.05], [2.6, 1.0], [2.95, 0.85]],
    wr: 0.38, wd: 0.28, color: 0xf4f5f7,
  });
  const { parts, spec } = b;
  const hl = 2.95;
  const g1 = sideGlass(spec, 1.55, 0.12, 0.9, 2.25);
  if (g1) parts.push(g1);
  parts.push(arcGlass(spec, 1.15, 2.3, 0.8));
  parts.push(...sideLines(spec, [0.95, -0.2, -1.9], 0.6, 2.2));
  parts.push(...handles(spec, [0.5], 1.3));
  // red livery stripes and a red cross on a white panel
  parts.push(...sideStrip(spec, -2.85, 1.0, 1.28, 0.20, 0xd0261c, 0, 0.004, 0.4, 0.2));
  parts.push(...sideStrip(spec, -2.85, 1.0, 0.78, 0.07, 0xd0261c, 0, 0.004, 0.4, 0.2));
  parts.push(...sideStrip(spec, 1.1, 2.3, 0.78, 0.07, 0xd0261c, 0, 0.004, 0.4, 0.2));
  for (const sx of [-1, 1]) {
    const st = stationAt(spec, -1.2);
    const x = secX(st, 1.95, spec.n) + 0.006;
    const mk = (pw, ph, dy, col) => part(new THREE.PlaneGeometry(pw, ph).rotateY(sx * Math.PI / 2), col, 0, sx * x, 1.95 + dy, -1.2, 0.5, 0.1);
    parts.push(mk(0.62, 0.62, 0, 0xffffff));
    parts.push(mk(0.46, 0.14, 0, 0xd0261c));
    parts.push(mk(0.14, 0.46, 0, 0xd0261c));
    // small tinted side window
    parts.push(part(new THREE.PlaneGeometry(0.5, 0.35).rotateY(sx * Math.PI / 2), GLASS, 0, sx * (secX(stationAt(spec, -2.3), 2.0, spec.n) + 0.004), 2.0, -2.3, 0.05, 0.85));
  }
  // rear: doors line, step bumper, plates, window panes
  parts.push(box(1.9, 0.12, 0.08, TRIM, 0, 0.55, -hl + 0.02, 0, 0.6, 0.2));
  parts.push(box(0.5, 0.12, 0.02, PLATE, 0, 0.80, -hl + 0.01, 0));
  parts.push(box(1.1, 0.20, 0.05, TRIM, 0, 0.92, hl - 0.015, 0, 0.5, 0.3));
  parts.push(box(0.5, 0.12, 0.02, PLATE, 0, 0.66, hl + 0.005, 0));
  parts.push(box(1.0, 0.07, 0.05, TRIM, 0, 0.60, hl - 0.04, 0));
  for (const sx of [-1, 1]) parts.push(box(0.13, 0.26, 0.1, TRIM, sx * 1.17, 1.72, 1.55, 0));
  // light bar housing on the cab roof
  const rz = 0.95, ry = 2.66;
  parts.push(box(1.55, 0.07, 0.32, TRIM, 0, ry + 0.035, rz, 0, 0.5, 0.3));
  parts.push(box(1.50, 0.06, 0.28, 0xcfd8e0, 0, ry + 0.10, rz, 0, 0.1, 0.5));

  const lights = [];
  for (let i = 0; i < 5; i++) {
    const x = 0.10 + i * 0.145;
    lights.push(lamp(0.13, 0.05, 0.26, -x, ry + 0.10, rz, 0xff2010, 0));
    lights.push(lamp(0.13, 0.05, 0.26, x, ry + 0.10, rz, 0x1a50ff, 1));
  }
  lights.push(lamp(0.13, 0.04, 0.02, -0.45, 0.90, hl - 0.0, 0xff2010, 0));
  lights.push(lamp(0.13, 0.04, 0.02, 0.45, 0.90, hl - 0.0, 0x1a50ff, 1));
  lights.push(lamp(0.12, 0.05, 0.04, -0.85, 2.32, -hl + 0.12, 0xff2010, 0));
  lights.push(lamp(0.12, 0.05, 0.04, 0.85, 2.32, -hl + 0.12, 0x1a50ff, 1));
  return { body: merged(parts), emergency: mergeLamps(lights) };
}

function busType() {
  const b = buildBoxy({
    l: 11.5, w: 2.55, y0: [[-5.75, 0.55], [-5.2, 0.45], [5.2, 0.45], [5.75, 0.55]],
    top: [[-5.75, 2.90], [-5.6, 3.04], [5.0, 3.06], [5.5, 3.0], [5.75, 2.85]],
    hw: [[-5.75, 1.15], [-5.5, 1.26], [5.5, 1.27], [5.75, 1.18]],
    n: 6, taper: 0.02, capF: 0.10, capR: 0.10, wr: 0.50, wd: 0.32, xo: 0.15, stations: 20,
  });
  const { parts, spec } = b;
  const hl = 5.75;
  const win = sideGlass(spec, 1.38, 0.50, -4.9, 3.95);
  if (win) parts.push(win);
  const door = sideGlass(spec, 0.62, 0.50, 4.30, 5.25, 0.005);
  if (door) parts.push(door);
  // window pillars and door frame
  for (let i = 0; i < 11; i++) {
    const z = -4.5 + i * 0.87;
    const x = secX(stationAt(spec, z), 2.0, spec.n) + 0.008;
    for (const sx of [-1, 1]) parts.push(box(0.012, 1.1, 0.08, b.paint, sx * x, 1.95, z, b.tint, 0.35, 0.3));
  }
  for (const z of [4.30, 4.78, 5.25]) {
    const x = secX(stationAt(spec, z), 1.4, spec.n) + 0.008;
    for (const sx of [-1, 1]) parts.push(box(0.012, 1.85, 0.06, 0x2a2d30, sx * x, 1.48, z, 0, 0.5, 0.3));
  }
  parts.push(...sideStrip(spec, -5.4, 5.4, 0.66, 0.22, TRIM, 0, 0.003, 0.7, 0.1));
  parts.push(...sideStrip(spec, -5.4, 4.2, 0.98, 0.05, 0xf3f3f3, 0, 0.003, 0.4, 0.2));
  // windshield, destination board, rear window
  parts.push(box(2.30, 1.45, 0.04, GLASS, 0, 1.92, hl + 0.004, 0, 0.04, 0.85));
  parts.push(box(1.9, 0.30, 0.04, 0x1a1108, 0, 2.88, hl + 0.006, 0, 0.5, 0.2));
  parts.push(box(1.2, 0.12, 0.045, 0xff9a00, 0, 2.88, hl + 0.01, 0, 0.5, 0.1));
  parts.push(box(1.6, 0.75, 0.04, GLASS, 0, 2.30, -hl - 0.004, 0, 0.04, 0.85));
  // bumpers, plates, mirrors, roof pods
  parts.push(box(2.5, 0.28, 0.12, TRIM, 0, 0.62, hl - 0.03, 0, 0.6, 0.2));
  parts.push(box(2.5, 0.28, 0.12, TRIM, 0, 0.66, -hl + 0.03, 0, 0.6, 0.2));
  parts.push(box(0.55, 0.12, 0.02, PLATE, 0, 0.62, hl + 0.035, 0));
  parts.push(box(0.55, 0.12, 0.02, PLATE, 0, 0.70, -hl - 0.035, 0));
  for (const sx of [-1, 1]) {
    parts.push(box(0.10, 0.50, 0.20, TRIM, sx * 1.46, 2.25, hl - 0.35, 0));
    parts.push(box(0.04, 0.04, 0.30, TRIM, sx * 1.36, 2.35, hl - 0.35, 0));
  }
  parts.push(box(1.7, 0.28, 2.6, 0xcfd3d6, 0, 3.18, -1.8, 0, 0.5, 0.3));
  parts.push(box(1.5, 0.22, 1.6, 0xcfd3d6, 0, 3.15, 2.0, 0, 0.5, 0.3));
  return { body: merged(parts), emergency: null };
}

// ---------------------------------------------------------------- lamps (emergency)
function lamp(sx, sy, sz, x, y, z, color, phase) {
  const g = new THREE.BoxGeometry(sx, sy, sz).toNonIndexed();
  g.deleteAttribute('uv');
  g.translate(x, y, z);
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(n).fill(phase), 1));
  return g;
}
const mergeLamps = (geos) => mergeGeometries(geos);

// ---------------------------------------------------------------- exports
export const bodyGeo = (type) => scaleGeo(build(type).body.clone(), type);
export const carGeo = () => bodyGeo('car');
export const hatchGeo = () => bodyGeo('hatch');
export const suvGeo = () => bodyGeo('suv');
export const pickupGeo = () => bodyGeo('pickup');
export const sportGeo = () => bodyGeo('sport');
export const taxiGeo = () => bodyGeo('taxi');
export const policeGeo = () => bodyGeo('police');
export const vanGeo = () => bodyGeo('van');
export const ambulanceGeo = () => bodyGeo('ambulance');
export const busGeo = () => bodyGeo('bus');

export function emergencyLightGeo(type) {
  const e = build(type).emergency;
  return e ? scaleGeo(e.clone(), type) : null;
}

// ---------------------------------------------------------------- headlights / taillights
// Canonical: vehicle faces +Z. Lamps sit slightly inside the rounded nose / tail.
function lampPair(half, x, y, z) {
  const out = [];
  for (const sx of [-1, 1]) {
    const g = new THREE.SphereGeometry(1, 10, 6);
    g.scale(half[0], half[1], half[2]);
    g.translate(sx * x, y, z);
    out.push(g);
  }
  return mergeGeometries(out);
}

export function headlightGeo(type) {
  const { w, l, headY, head } = SIZES[type];
  const s = scaleOf(type);
  // Same GEO_SCALE as the body, so lamps stay on the grown nose/tail.
  return scaleGeo(lampPair(head, w / 2 - 0.30, headY, l / 2 - 0.05), type);
}

export function taillightGeo(type) {
  const { w, l, tailY, tail } = SIZES[type];
  return scaleGeo(lampPair(tail, w / 2 - 0.30, tailY, -l / 2 + 0.05), type);
}

export function sizeOf(type) { return SIZES[type]; }
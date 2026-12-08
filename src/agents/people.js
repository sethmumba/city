// src/agents/people.js — pedestrians (2026 pass).
//
// Up to 300 people on the MOTION clock, three states:
//   walk  — sidewalk loops around R/C/D/I blocks and park path loops; ~40% move
//           in side-by-side groups of 2-4 at 0.8 m spacing and a shared speed.
//   stand — idle sway in circles of 2-5 for 20-60 s at shop fronts / corners /
//           park paths.
//   sit   — static, park benches/grass via a separate un-animated seated
//           InstancedMesh (no per-frame work).
//
// Crossings: only at zebra crossings, only while the crossed road has a red
// light with >= 6 s of red left and no car within 12 m. A crossing is shared
// through crossings.js so cars stop for it even on green. Crossers move at
// 1.4 m/s and speed up if the light changes.
//
// Seeded random keeps the city identical after reload. No per-frame allocation.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY, rand } from '../config.js';
import { STATE } from '../state/index.js';
import {
  VARIANTS, makePersonParts, createPersonMaterial,
  SKIN_TONES, SKIN_SETS, TOP_PALETTES, BOTTOM_PALETTES,
} from './personModels.js';
import { intersectionIndex } from '../traffic/debug.js';
import { setCrossingBusy, nearestCarDistance } from '../traffic/crossings.js';

const MAX_PEOPLE = 300;
const SPEED_MIN = 1.1, SPEED_MAX = 1.6;
const LOOP_R = 41.5;               // sidewalk loop radius around a block
const PARK_R = 34.5;               // park path loop radius (ring path is at 34)
const LANE_MIN = 0.15, LANE_MAX = 0.45;
const CORNER_R = 1.6;
const FOLLOW_LOOK = 1.8, FOLLOW_GAP = 0.6, LANE_WIDTH = 0.45;
const ACCEL = 1.6;
const STEP_PER_HEIGHT = 0.415;
const MAX_SWING = 0.45;
const KNEE_MAX = 1.0, ELBOW_BASE = 0.12, ELBOW_SWING = 0.55, ARM_SWING = 0.85;
const GROUP_SPACING = 0.8;
const GROUP_CHANCE = 0.4;
const CROSS_SPEED = 1.4;
const PARK_PER_BLOCK = 30;
const SIDEWALK_PER_BLOCK = 2;

const blocks = [];   // walkable loops: R/C/D/I
const parks = [];    // P loops
for (let j = 0; j < CITY.blocks; j++) {
  for (let i = 0; i < CITY.blocks; i++) {
    const d = CITY.map[j][i];
    const b = { i, j, cx: CITY.blockCentre(i), cz: CITY.blockCentre(j) };
    if (d === 'R' || d === 'C' || d === 'D' || d === 'I') { b.kind = 'block'; blocks.push(b); }
    else if (d === 'P') { b.kind = 'park'; parks.push(b); }
  }
}
const blockAt = (i, j) => {
  if (i < 0 || i >= CITY.blocks || j < 0 || j >= CITY.blocks) return null;
  return ['R', 'C', 'D', 'I'].includes(CITY.map[j][i]) ? blocks.find((b) => b.i === i && b.j === j) : null;
};

const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const _c = new THREE.Color();
function tint(hex, sat = 0.12, lum = 0.10) {
  _c.setHex(hex);
  _c.offsetHSL(0, (rand() - 0.5) * sat, (rand() - 0.5) * lum);
  return _c.clone();
}

// ---- rounded-rectangle loop path -------------------------------------------
const ARC = (Math.PI / 2) * CORNER_R;
const SIDE_H0 = [Math.PI / 2, 0, -Math.PI / 2, Math.PI];
function makePath(cx, cz, r) {
  const straight = 2 * (r - CORNER_R);
  const side = straight + ARC;
  const c = r - CORNER_R;
  return {
    cx, cz, r, straight, side, len: 4 * side,
    start: [[-c, -r], [r, -c], [c, r], [-r, c]],
    cen: [[c, -c], [c, c], [-c, c], [-c, -c]],
  };
}
function samplePath(P, s, out) {
  const t = ((s % P.len) + P.len) % P.len;
  const k = Math.min(3, Math.floor(t / P.side));
  const u = t - k * P.side;
  const h0 = SIDE_H0[k];
  if (u < P.straight) {
    out.x = P.cx + P.start[k][0] + Math.sin(h0) * u;
    out.z = P.cz + P.start[k][1] + Math.cos(h0) * u;
    out.h = h0; out.c = 0;
  } else {
    const h = h0 - (u - P.straight) / CORNER_R;
    out.x = P.cx + P.cen[k][0] + CORNER_R * Math.cos(h);
    out.z = P.cz + P.cen[k][1] - CORNER_R * Math.sin(h);
    out.h = h; out.c = 1;
  }
  return out;
}
function nearestS(P, x, z) {
  let best = 0, bd = Infinity;
  const out = { x: 0, z: 0, h: 0, c: 0 };
  for (let k = 0; k < 64; k++) {
    const s = (k / 64) * P.len;
    samplePath(P, s, out);
    const d = (out.x - x) ** 2 + (out.z - z) ** 2;
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

// ---- crossing plan: zebra next to a block corner ---------------------------
// dir 0=N 1=S 2=E 3=W. The crossed road runs E-W for N/S crossings (axis 'ew').
// Fills `out` in place (a reusable plan from CROSS_POOL) — no per-frame allocation.
function fillCrossPlan(out, area, dir, sx) {
  const { i, j, cx, cz } = area;
  let target, fromX, fromZ, toX, toZ, ix, axis;
  if (dir === 0) {
    target = blockAt(i, j - 1); if (!target) return false;
    const x = cx + sx * 38;
    fromX = x; fromZ = cz - 41.5; toX = x; toZ = cz - 54.5;
    ix = intersectionIndex(cx + sx * 48, cz - 48); axis = 'ew';
  } else if (dir === 1) {
    target = blockAt(i, j + 1); if (!target) return false;
    const x = cx + sx * 38;
    fromX = x; fromZ = cz + 41.5; toX = x; toZ = cz + 54.5;
    ix = intersectionIndex(cx + sx * 48, cz + 48); axis = 'ew';
  } else if (dir === 2) {
    target = blockAt(i + 1, j); if (!target) return false;
    const z = cz + sx * 38;
    fromX = cx + 41.5; fromZ = z; toX = cx + 54.5; toZ = z;
    ix = intersectionIndex(cx + 48, cz + sx * 48); axis = 'ns';
  } else {
    target = blockAt(i - 1, j); if (!target) return false;
    const z = cz + sx * 38;
    fromX = cx - 41.5; fromZ = z; toX = cx - 54.5; toZ = z;
    ix = intersectionIndex(cx - 48, cz + sx * 48); axis = 'ns';
  }
  out.fromX = fromX; out.fromZ = fromZ; out.toX = toX; out.toZ = toZ;
  out.ix = ix; out.axis = axis; out.target = target;
  out.midX = (fromX + toX) / 2; out.midZ = (fromZ + toZ) / 2;
  out.dist = Math.hypot(toX - fromX, toZ - fromZ);
  return true;
}
const CROSS_POOL = Array.from({ length: 24 }, () => ({
  fromX: 0, fromZ: 0, toX: 0, toZ: 0, ix: -1, axis: 'ns', target: null, midX: 0, midZ: 0, dist: 0,
}));
let crossPoolIdx = 0;
const takeCrossPlan = () => CROSS_POOL[crossPoolIdx++ % CROSS_POOL.length];
const CIRCLE_POOL = Array.from({ length: 24 }, () => ({ cx: 0, cz: 0, r: 0.6, yaw: 0 }));
let circlePoolIdx = 0;

// ---- scratch (no per-frame allocation) -------------------------------------
const eul = new THREE.Euler();
const B = new THREE.Matrix4(), Mt = new THREE.Matrix4(), M = new THREE.Matrix4(), M2 = new THREE.Matrix4();
const T = new THREE.Matrix4(), R = new THREE.Matrix4(), RX = new THREE.Matrix4(), RZ = new THREE.Matrix4(), RK = new THREE.Matrix4();
const tmpS = { x: 0, z: 0, h: 0, c: 0 };
const frame = (parent, x, y, z, rot, out) => {
  T.makeTranslation(x, y, z);
  out.multiplyMatrices(parent, T);
  if (rot) out.multiply(rot);
  return out;
};
function rotXZ(out, ax, az) {
  out.makeRotationX(ax);
  RZ.makeRotationZ(az);
  out.premultiply(RZ);
  return out;
}
const kneeCurve = (ph) => { const x = -Math.cos(ph + 0.5); return x > 0 ? Math.pow(x, 1.4) : 0; };
function addInstanceColourAttrs(geo, cap) {
  for (const name of ['iTop', 'iBottom', 'iSkin']) geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3));
}
function paint(im, idx, top, bottom, skin) {
  if (!im) return;
  const a = im.geometry.attributes;
  a.iTop.setXYZ(idx, top.r, top.g, top.b);
  a.iBottom.setXYZ(idx, bottom.r, bottom.g, bottom.b);
  a.iSkin.setXYZ(idx, skin.r, skin.g, skin.b);
}

// Static seated pose merged into one geometry (hips 0.45 m, thighs forward,
// shins hanging, arms resting). Used for the un-animated seated InstancedMesh.
function seatedGeometry(parts, dims) {
  const out = [];
  const put = (geo, m) => { const c = geo.clone(); c.applyMatrix4(m); out.push(c); };
  const hipY = 0.45;
  put(parts.body, new THREE.Matrix4().makeTranslation(0, hipY, 0));
  const thighL = dims.thighL !== undefined ? dims.thighL : dims.legH * 0.5;
  const hipRot = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
  for (const sx of [-1, 1]) {
    put(parts.leg, new THREE.Matrix4().makeTranslation(sx * dims.hipX, hipY, 0).multiply(hipRot));
    if (parts.shin) put(parts.shin, new THREE.Matrix4().makeTranslation(sx * dims.hipX, hipY - 0.02, thighL));
    put(parts.arm, new THREE.Matrix4().makeTranslation(sx * dims.shX, hipY + dims.shoulderY, 0));
    if (parts.forearm) put(parts.forearm, new THREE.Matrix4().makeTranslation(sx * dims.shX, hipY + dims.shoulderY - (dims.upperL || 0.3), 0));
  }
  if (parts.head) put(parts.head, new THREE.Matrix4().makeTranslation(0, hipY + dims.neckY, 0));
  return mergeGeometries(out);
}

export function createPeople({ signals = null } = {}) {
  const group = new THREE.Group();
  group.name = 'people';
  const material = createPersonMaterial();

  const totalWeight = VARIANTS.reduce((s, v) => s + v.weight, 0);
  const pickVariant = () => {
    let r = rand() * totalWeight;
    for (let i = 0; i < VARIANTS.length; i++) { r -= VARIANTS[i].weight; if (r <= 0) return i; }
    return VARIANTS.length - 1;
  };

  // ---- decide everyone up front (roles + models) ---------------------------
  const sidewalk = [];   // block walkers (and eventual standers)
  const parkWalk = [];   // park path walkers
  const sitters = [];    // static park sitters
  const nSide = Math.min(MAX_PEOPLE, blocks.length * SIDEWALK_PER_BLOCK + 40);
  for (let p = 0; p < nSide; p++) sidewalk.push({ vi: pickVariant() });
  for (const park of parks) {
    for (let k = 0; k < PARK_PER_BLOCK; k++) {
      if (parkWalk.length + sitters.length >= 120) break;
      const entry = { vi: pickVariant(), park };
      if (k % 3 === 0) sitters.push(entry); else parkWalk.push(entry);
    }
  }

  // ---- rig capacities = animated people only ------------------------------
  const counts = new Array(VARIANTS.length).fill(0);
  for (const p of sidewalk) counts[p.vi]++;
  for (const p of parkWalk) counts[p.vi]++;
  const rig = VARIANTS.map((variant, vi) => {
    if (counts[vi] === 0) return null;
    const parts = makePersonParts(variant);
    const mk = (geo, cap) => {
      if (!geo) return null;
      addInstanceColourAttrs(geo, cap);
      const im = new THREE.InstancedMesh(geo, material, cap);
      im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true; im.count = 0;
      group.add(im);
      return im;
    };
    return {
      dims: parts.dims, parts,
      body: mk(parts.body, counts[vi]), leg: mk(parts.leg, counts[vi] * 2), arm: mk(parts.arm, counts[vi] * 2),
      shin: mk(parts.shin, counts[vi] * 2), fore: mk(parts.forearm, counts[vi] * 2), head: mk(parts.head, counts[vi]),
      cb: 0, vis: 0, ib: 0, il: 0, ia: 0,
    };
  });

  const UMB_COLOURS = [0x2a2f36, 0x3a2a2a, 0x243a30, 0x2c3350, 0x555049, 0x6a2a2a];
  function colours(variant) {
    return {
      top: tint(pick(TOP_PALETTES[variant.tops])),
      bottom: tint(pick(BOTTOM_PALETTES[variant.bottoms]), 0.08, 0.08),
      skin: tint(SKIN_TONES[pick(SKIN_SETS[variant.skins])], 0.04, 0.06),
    };
  }
  function seed(person, area, path, opts = {}) {
    const variant = VARIANTS[person.vi];
    const rg = rig[person.vi];
    const col = colours(variant);
    Object.assign(person, {
      area, path, kind: area.kind, mode: 'walk', state: 'walk',
      dir: opts.dir || (rand() < 0.5 ? 1 : -1),
      lane: LANE_MIN + rand() * (LANE_MAX - LANE_MIN),
      s: rand() * path.len, speed: (SPEED_MIN + rand() * (SPEED_MAX - SPEED_MIN)) * rg.dims.speed, v: 0,
      walk: rand() * Math.PI * 2, phase: rand() * Math.PI * 2,
      armSwing: 0.6 + rand() * 0.6, sway: 0.7 + rand() * 0.6, lean: rg.dims.lean + 0.04 + rand() * 0.06,
      bank: 0, look: 0, corner: 0, timer: 8 + rand() * 30,
      umb: rand(), umbCol: UMB_COLOURS[Math.floor(rand() * UMB_COLOURS.length)],
      umbY: (area.kind === 'park' ? 0.05 : CITY.sidewalkY) + (rg.dims.h || 1.8) + 0.32,
      cross: null, crossPhase: 0, crossT: 0, waitT: 0, giveUp: 0,
      groupId: -1, groupPos: 0, circle: null,
      x: area.cx, z: area.cz, h: 0, y: area.kind === 'park' ? 0.05 : CITY.sidewalkY,
      top: col.top, bottom: col.bottom, skin: col.skin,
    });
    const slot = rg.cb++;
    paint(rg.body, slot, col.top, col.bottom, col.skin);
    paint(rg.head, slot, col.top, col.bottom, col.skin);
    for (const e of [0, 1]) {
      paint(rg.leg, slot * 2 + e, col.top, col.bottom, col.skin);
      paint(rg.shin, slot * 2 + e, col.top, col.bottom, col.skin);
      paint(rg.arm, slot * 2 + e, col.top, col.bottom, col.skin);
      paint(rg.fore, slot * 2 + e, col.top, col.bottom, col.skin);
    }
    return person;
  }

  for (const person of sidewalk) {
    const b = pick(blocks);
    seed(person, b, makePath(b.cx, b.cz, LOOP_R));
  }
  for (const person of parkWalk) {
    seed(person, person.park, makePath(person.park.cx, person.park.cz, PARK_R));
  }
  for (const s of sitters) {
    const a = rand() * Math.PI * 2, rr = 8 + rand() * 22;
    const col = colours(VARIANTS[s.vi]);
    s.x = s.park.cx + Math.cos(a) * rr;
    s.z = s.park.cz + Math.sin(a) * rr;
    s.y = 0.05; s.yaw = rand() * Math.PI * 2;
    s.top = col.top; s.bottom = col.bottom; s.skin = col.skin;
  }

  // apply per-direction lane to each walker's path
  for (const p of sidewalk) { p.path = makePath(p.area.cx, p.area.cz, LOOP_R - p.dir * p.lane); p.s = rand() * p.path.len; }
  for (const p of parkWalk) { p.path = makePath(p.area.cx, p.area.cz, PARK_R - p.dir * p.lane); p.s = rand() * p.path.len; }

  for (const rg of rig) {
    if (!rg) continue;
    for (const im of [rg.body, rg.leg, rg.arm, rg.shin, rg.fore, rg.head]) {
      if (!im) continue;
      for (const name of ['iTop', 'iBottom', 'iSkin']) im.geometry.attributes[name].needsUpdate = true;
    }
  }

  // ---- side-by-side groups (~40% of sidewalk walkers) ----------------------
  const groups = [];
  const grouped = new Set();
  for (let i = 0; i < sidewalk.length; i++) {
    const p = sidewalk[i];
    if (grouped.has(p) || rand() > GROUP_CHANCE) continue;
    const size = 2 + Math.floor(rand() * 3);
    const members = [p];
    for (let j = 0; j < sidewalk.length && members.length < size; j++) {
      const q = sidewalk[j];
      if (q === p || grouped.has(q)) continue;
      if (q.area !== p.area || q.dir !== p.dir) continue;
      members.push(q);
    }
    if (members.length < 2) continue;
    const gid = groups.length;
    for (let k = 0; k < members.length; k++) {
      const m = members[k];
      grouped.add(m);
      m.groupId = gid; m.groupPos = k;
      m.s = p.s; m.speed = p.speed; m.lane = p.lane;
    }
    groups.push({ members, area: p.area, dir: p.dir, speed: p.speed, cross: null, crossN: 0, crossDone: 0 });
  }

  // ---- standing circles (2-5, 20-60 s) -------------------------------------
  const circles = [];
  const crossLog = { done: 0, started: 0, blockedByCar: 0, blockedBySignal: 0 };
  const freeWalkers = sidewalk.filter((p) => p.groupId < 0);
  function formCircle(cx, cz) {
    const n = 2 + Math.floor(rand() * 4);
    const members = [];
    for (let tries = 0; tries < 40 && members.length < n; tries++) {
      const p = freeWalkers[Math.floor(rand() * freeWalkers.length)];
      if (!p || p.state !== 'walk' || p.cross || members.includes(p)) continue;
      members.push(p);
    }
    if (members.length < 2) return;
    const r = members.length === 2 ? 0.4 : 0.4 / Math.sin(Math.PI / members.length);
    const cir = CIRCLE_POOL[circlePoolIdx++ % CIRCLE_POOL.length];
    cir.cx = cx; cir.cz = cz; cir.r = r; cir.yaw = rand() * Math.PI * 2;
    for (let k = 0; k < members.length; k++) {
      const m = members[k];
      m.state = 'stand';
      m.circle = cir; m.circleK = k; m.circleN = members.length;
      m.timer = 20 + rand() * 40;
      m.v = 0;
    }
    circles.push({ members, timer: 20 + rand() * 40 });
  }
  for (let k = 0; k < 10; k++) {
    const b = pick(blocks);
    const ang = rand() * Math.PI * 2;
    formCircle(b.cx + Math.cos(ang) * LOOP_R, b.cz + Math.sin(ang) * LOOP_R);
  }
  let circleClock = 0;

  // ---- seated InstancedMeshes (built once, never animated) -----------------
  const seatedByVariant = VARIANTS.map(() => []);
  for (const s of sitters) seatedByVariant[s.vi].push(s);
  const seatedMeshes = VARIANTS.map(() => null);
  for (let vi = 0; vi < VARIANTS.length; vi++) {
    const list = seatedByVariant[vi];
    if (!list.length) continue;
    const rg = rig[vi];
    let parts, dims;
    if (rg) { parts = rg.parts; dims = rg.dims; }
    else { const p = makePersonParts(VARIANTS[vi]); parts = p; dims = p.dims; }
    const geo = seatedGeometry(parts, dims);
    addInstanceColourAttrs(geo, list.length);
    const im = new THREE.InstancedMesh(geo, material, list.length);
    im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true;
    const mm = new THREE.Matrix4(), qq = new THREE.Quaternion(), pp = new THREE.Vector3(), ss = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    for (let k = 0; k < list.length; k++) {
      const s = list[k];
      pp.set(s.x, s.y, s.z); qq.setFromAxisAngle(up, s.yaw);
      mm.compose(pp, qq, ss);
      im.setMatrixAt(k, mm);
      paint(im, k, s.top, s.bottom, s.skin);
    }
    for (const name of ['iTop', 'iBottom', 'iSkin']) im.geometry.attributes[name].needsUpdate = true;
    im.count = list.length; im.visible = false;
    group.add(im);
    seatedMeshes[vi] = { im, n: list.length };
  }

  // ---- umbrellas ------------------------------------------------------------
  const umbGeo = new THREE.ConeGeometry(0.62, 0.26, 12, 1, true).translate(0, 0.1, 0);
  const umbMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0, side: THREE.DoubleSide });
  const umbrellaIM = new THREE.InstancedMesh(umbGeo, umbMat, MAX_PEOPLE);
  umbrellaIM.frustumCulled = false; umbrellaIM.count = 0;
  const _umbC = new THREE.Color().setHex(UMB_COLOURS[0]);
  for (let i = 0; i < MAX_PEOPLE; i++) umbrellaIM.setColorAt(i, _umbC);
  if (umbrellaIM.instanceColor) umbrellaIM.instanceColor.needsUpdate = true;
  group.add(umbrellaIM);
  let umbrellaLevel = 0;

  // ---- per-frame buffers (allocated once) ----------------------------------
  const allWalk = sidewalk.concat(parkWalk);
  const shown = new Array(allWalk.length).fill(null);
  const px = new Float32Array(allWalk.length), pz = new Float32Array(allWalk.length);
  const pv = new Float32Array(allWalk.length), hxv = new Float32Array(allWalk.length), hzv = new Float32Array(allWalk.length);
  let targetDensity = 1, clock = 0;

  group.userData.setDensity = (d) => { targetDensity = Math.min(1, Math.max(0, d)); };
  group.userData.setUmbrellas = (a) => { umbrellaLevel = Math.min(1, Math.max(0, Number.isFinite(a) ? a : 0)); };

  function canCross(plan) {
    if (!signals) return false;
    // The crossed road must be held at red with enough time left to walk over.
    if (signals.getSignal(plan.ix, plan.axis) !== 'red') { crossLog.blockedBySignal++; return false; }
    if (signals.timeToGreen(plan.ix, plan.axis) < 6) { crossLog.blockedBySignal++; return false; }
    // ...and no moving car on THAT road within 12 m of the zebra.
    if (nearestCarDistance(plan.midX, plan.midZ, plan.axis) <= 12) { crossLog.blockedByCar++; return false; }
    return true;
  }

  group.userData.update = (dt) => {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    clock += dt;

    const hour = ((STATE.hour % 24) + 24) % 24;
    const night = (hour >= 23 || hour < 5) ? 0.35 : (hour >= 20 || hour < 6 ? 0.6 : 1);
    const bad = Math.max(STATE.rain, STATE.snowfall, STATE.weather === 'storm' ? 1 : 0);
    const visible = Math.floor(targetDensity * MAX_PEOPLE * night * (1 - 0.45 * bad));

    // parks populated 08-19 in mild weather, fewer when cold, empty at night
    const parkFactor = (hour >= 8 && hour < 19 && bad <= 0.3)
      ? Math.max(0, Math.min(1, (STATE.temperature + 12) / 20)) : 0;

    // select visible people: sidewalk first, then park up to the park factor
    let n = 0;
    const maxSide = Math.min(sidewalk.length, visible);
    for (let i = 0; i < maxSide; i++) shown[n++] = sidewalk[i];
    const parkCap = Math.min(parkWalk.length, Math.round(parkWalk.length * parkFactor));
    for (let i = 0; i < parkCap && n < shown.length; i++) shown[n++] = parkWalk[i];
    for (let i = n; i < shown.length; i++) shown[i] = null;

    for (const rg of rig) if (rg) rg.vis = 0;
    for (let i = 0; i < n; i++) rig[shown[i].vi].vis++;

    // ---- pass 1: state + positions ----
    for (let i = 0; i < n; i++) {
      const p = shown[i];

      if (p.state === 'stand' && p.circle) {
        const cir = p.circle;
        const ang = cir.yaw + (p.circleK / p.circleN) * Math.PI * 2;
        px[i] = cir.cx + Math.cos(ang) * cir.r;
        pz[i] = cir.cz + Math.sin(ang) * cir.r;
        p.h = Math.atan2(cir.cx - px[i], cir.cz - pz[i]);
        p.x = px[i]; p.z = pz[i]; p.v = 0; pv[i] = 0; p.corner = 0;
        hxv[i] = Math.sin(p.h); hzv[i] = Math.cos(p.h);
        p.timer -= dt;
        if (p.timer <= 0) {
          // Rejoin the loop where the circle left them (no sideways snap back).
          p.s = nearestS(p.path, p.x, p.z);
          p.state = 'walk'; p.circle = null; p.timer = 8 + rand() * 30;
        }
        continue;
      }

      if (p.cross) {
        const plan = p.cross;
        if (p.crossPhase === 'wait') {
          // Walk along the sidewalk to the zebra mouth first (no sideways snap).
          const dx0 = plan.fromX - p.x, dz0 = plan.fromZ - p.z;
          const dist0 = Math.hypot(dx0, dz0);
          if (dist0 > 0.2) {
            const sp = 1.2;
            const t = Math.min(1, (sp * dt) / dist0);
            px[i] = p.x + dx0 * t; pz[i] = p.z + dz0 * t;
            p.h = Math.atan2(dx0, dz0);
            p.x = px[i]; p.z = pz[i]; p.v = sp; pv[i] = sp; p.corner = 0;
          } else {
            p.waitT -= dt;
            if (p.waitT <= 0) {
              if (canCross(plan)) {
                p.crossPhase = 'cross'; p.crossT = 0;
                crossLog.started++;
                setCrossingBusy(plan.ix, plan.axis, plan.dist / CROSS_SPEED + 2);
              } else {
                p.waitT = 0.4; p.giveUp += 0.4;
                if (p.giveUp > 14) {
                  p.cross = null; p.crossPhase = 0; p.giveUp = 0;
                  p.s = nearestS(p.path, p.x, p.z);
                }
              }
            }
            px[i] = plan.fromX; pz[i] = plan.fromZ;
            p.h = Math.atan2(plan.toX - plan.fromX, plan.toZ - plan.fromZ);
            p.x = px[i]; p.z = pz[i]; p.v = 0; pv[i] = 0; p.corner = 0;
          }
        } else {
          const dx = plan.toX - plan.fromX, dz = plan.toZ - plan.fromZ;
          const fast = signals && signals.getSignal(plan.ix, plan.axis) !== 'red';
          const sp = fast ? CROSS_SPEED * 2.2 : CROSS_SPEED;
          p.crossT += sp * dt;
          const t = Math.min(1, p.crossT / plan.dist);
          px[i] = plan.fromX + dx * t; pz[i] = plan.fromZ + dz * t;
          p.h = Math.atan2(dx, dz); p.x = px[i]; p.z = pz[i]; p.v = sp; pv[i] = sp; p.corner = 0;
          if (t >= 1) {
            crossLog.done++;
            const tgt = plan.target;
            p.area = tgt; p.kind = 'block';
            p.path = makePath(tgt.cx, tgt.cz, LOOP_R - p.dir * p.lane);
            p.s = nearestS(p.path, plan.toX, plan.toZ);
            p.cross = null; p.crossPhase = 0; p.crossT = 0; p.giveUp = 0;
            if (p.groupId >= 0) {
              const g = groups[p.groupId];
              if (g && g.cross === plan) {
                g.crossDone++;
                if (g.crossDone >= g.crossN) { g.cross = null; g.area = tgt; }
              }
            }
          }
        }
        hxv[i] = Math.sin(p.h); hzv[i] = Math.cos(p.h);
        continue;
      }

      // walk a loop
      const g = p.groupId >= 0 ? groups[p.groupId] : null;
      let target = (g ? g.speed : p.speed) * (1 + 0.08 * Math.sin(clock * 0.25 + p.phase));
      // group members hold the shared speed; they also stand still while a member crosses
      if (g && g.cross) target = 0;
      const dv = target - p.v;
      const step = ACCEL * dt;
      p.v += Math.abs(dv) < step ? dv : Math.sign(dv) * step;
      p.s += p.v * dt;

      // occasional solo crossing, only when already near the zebra mouth
      if (!g && p.kind === 'block' && rand() < 0.0012) {
        const plan = takeCrossPlan();
        if (fillCrossPlan(plan, p.area, Math.floor(rand() * 4), rand() < 0.5 ? -1 : 1)
          && Math.hypot(plan.fromX - p.x, plan.fromZ - p.z) < 6) {
          p.cross = plan; p.crossPhase = 'wait'; p.waitT = 0; p.crossT = 0; p.giveUp = 0; continue;
        }
      }


      const s = p.dir > 0 ? p.s : p.path.len - p.s;
      samplePath(p.path, s, tmpS);
      if (p.dir < 0) tmpS.h += Math.PI;
      const side = g ? (p.groupPos - (g.members.length - 1) / 2) * GROUP_SPACING : 0;
      // Perpendicular group spread, then clamped so nobody on a sidewalk loop steps
      // off the 3 m band onto the road (kerb at 40 from each block centre).
      const cy = p.kind === 'park' ? 0.05 : CITY.sidewalkY;
      px[i] = tmpS.x + Math.cos(tmpS.h) * side;
      pz[i] = tmpS.z - Math.sin(tmpS.h) * side;
      if (p.kind !== 'park') {
        const maxOff = 42.2;
        const dx = px[i] - p.area.cx, dz = pz[i] - p.area.cz;
        if (Math.abs(dx) > maxOff) px[i] = p.area.cx + Math.sign(dx) * maxOff;
        if (Math.abs(dz) > maxOff) pz[i] = p.area.cz + Math.sign(dz) * maxOff;
      }
      p.h = tmpS.h; p.corner = tmpS.c; p.y = cy;
      p.x = px[i]; p.z = pz[i];
      hxv[i] = Math.sin(tmpS.h); hzv[i] = Math.cos(tmpS.h); pv[i] = p.v;
    }

    // following: solo walkers slow for someone ahead in the same lane
    for (let i = 0; i < n; i++) {
      const a = shown[i];
      if (a.groupId >= 0 || a.state !== 'walk' || a.cross) continue;
      let lim = 1e3;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const b = shown[j];
        if (b.area !== a.area || b.dir !== a.dir || b.state !== 'walk' || b.cross) continue;
        const dx = px[j] - px[i], dz = pz[j] - pz[i];
        const ahead = dx * hxv[i] + dz * hzv[i];
        if (ahead <= 0 || ahead > FOLLOW_LOOK) continue;
        if (Math.abs(dx * hzv[i] - dz * hxv[i]) > LANE_WIDTH) continue;
        const allowed = pv[j] + Math.max(0, ahead - FOLLOW_GAP) * 1.2;
        if (allowed < lim) lim = allowed;
      }
      if (lim < a.v) a.v = Math.max(0, lim);
    }

    // groups cross together: one member finds a crossing, all follow it
    for (const g of groups) {
      if (g.cross) continue;
      if (rand() > 0.004) continue;
      const lead = g.members[0];
      if (!lead || lead.cross || lead.state !== 'walk') continue;
      const plan = takeCrossPlan();
      if (fillCrossPlan(plan, g.area, Math.floor(rand() * 4), rand() < 0.5 ? -1 : 1)
        && Math.hypot(plan.fromX - lead.x, plan.fromZ - lead.z) < 6) {
        g.cross = plan; g.crossN = g.members.length; g.crossDone = 0;
        for (const m of g.members) { m.cross = plan; m.crossPhase = 'wait'; m.waitT = 0; m.crossT = 0; m.giveUp = 0; }
      }
    }

    // ---- pass 2: gait + instance matrices ----
    for (const rg of rig) if (rg) { rg.ib = 0; rg.il = 0; rg.ia = 0; }
    for (let i = 0; i < n; i++) {
      const p = shown[i];
      const rg = rig[p.vi];
      const d = rg.dims;
      const v = p.state === 'walk' ? p.v : 0;

      const omega = Math.PI * v / (STEP_PER_HEIGHT * d.h);
      p.walk += omega * dt;
      if (p.walk > 1e4) p.walk -= 1e4;

      const amp = Math.min(MAX_SWING, v * 0.32);
      const k = amp / MAX_SWING, idle = 1 - k;
      const ph = p.walk, s = Math.sin(ph), c = Math.cos(ph);

      const swL = s * amp, swR = -swL;
      const thighL = d.thighL !== undefined ? d.thighL : d.legH * 0.5;
      const shinL = d.legH - thighL;
      const kneeL = KNEE_MAX * k * kneeCurve(ph) + 0.05 * k;
      const kneeR = KNEE_MAX * k * kneeCurve(ph + Math.PI) + 0.05 * k;

      let dy;
      if (rg.shin) {
        const rL = thighL * Math.cos(swL) + shinL * Math.cos(swL + kneeL);
        const rR = thighL * Math.cos(swR) + shinL * Math.cos(swR + kneeR);
        dy = Math.max(rL, rR) - d.legH;
      } else dy = d.legH * (Math.cos(swL) - 1) * 0.6;

      const pelvisYaw = -s * 0.07 * k;
      const lat = -c * 0.025 * k * p.sway
        + Math.sin(clock * 0.4 + p.phase) * 0.02 * idle
        + Math.sin(clock * 0.23 + p.phase * 1.7) * 0.05 * k;
      B.makeRotationY(p.h + pelvisYaw);
      B.setPosition(px[i] + Math.cos(p.h) * lat, p.y + dy, pz[i] - Math.sin(p.h) * lat);

      const bankTarget = p.corner ? p.dir * Math.min(0.14, (v * v) / (CORNER_R * 9.8) * 0.8) : 0;
      p.bank += (bankTarget - p.bank) * Math.min(1, dt * 6);
      const lean = p.lean * (0.4 + 0.6 * k);
      const twist = s * 0.20 * k + Math.sin(clock * 0.55 + p.phase) * 0.30 * idle;
      const roll = c * 0.03 * k * p.sway + Math.sin(clock * 0.7 + p.phase) * 0.018 * idle + p.bank;
      R.makeRotationFromEuler(eul.set(lean, twist, roll, 'YXZ'));
      frame(B, 0, d.legH, 0, R, Mt);
      const bi = rg.ib++;
      rg.body.setMatrixAt(bi, Mt);

      if (rg.head) {
        const lookTarget = -p.dir * 0.45 * p.corner;
        p.look += (lookTarget - p.look) * Math.min(1, dt * 3);
        const glance = Math.sin(clock * 0.37 + p.phase) * Math.sin(clock * 0.11 + p.phase * 2) * 0.45;
        R.makeRotationFromEuler(eul.set(-lean * 0.6, -twist * 0.8 + p.look + glance, -roll * 0.5, 'YXZ'));
        frame(Mt, 0, d.neckY !== undefined ? d.neckY : d.shoulderY + 0.02, 0, R, M);
        rg.head.setMatrixAt(bi, M);
      }

      const li = rg.il; rg.il += 2;
      RX.makeRotationX(swL);
      frame(B, -d.hipX, d.legH, 0, RX, M);
      rg.leg.setMatrixAt(li, M);
      if (rg.shin) { RK.makeRotationX(kneeL); frame(M, 0, -thighL, 0, RK, M2); rg.shin.setMatrixAt(li, M2); }
      RX.makeRotationX(swR);
      frame(B, +d.hipX, d.legH, 0, RX, M);
      rg.leg.setMatrixAt(li + 1, M);
      if (rg.shin) { RK.makeRotationX(kneeR); frame(M, 0, -thighL, 0, RK, M2); rg.shin.setMatrixAt(li + 1, M2); }

      const aSw = ARM_SWING * p.armSwing;
      const armRange = MAX_SWING * aSw + 1e-4;
      const aL = -swL * aSw, aR = -swR * aSw;
      const eL = ELBOW_BASE + k * (0.06 + ELBOW_SWING * Math.max(0, -aL / armRange));
      const eR = ELBOW_BASE + k * (0.06 + ELBOW_SWING * Math.max(0, -aR / armRange));
      const abd = 0.06 + 0.02 * idle;
      const upperL = d.upperL !== undefined ? d.upperL : d.h * 0.18;
      const ai = rg.ia; rg.ia += 2;
      rotXZ(RX, aL, -abd);
      frame(Mt, -d.shX, d.shoulderY, 0, RX, M);
      rg.arm.setMatrixAt(ai, M);
      if (rg.fore) { RK.makeRotationX(-eL); frame(M, 0, -upperL, 0, RK, M2); rg.fore.setMatrixAt(ai, M2); }
      rotXZ(RX, aR, +abd);
      frame(Mt, +d.shX, d.shoulderY, 0, RX, M);
      rg.arm.setMatrixAt(ai + 1, M);
      if (rg.fore) { RK.makeRotationX(-eR); frame(M, 0, -upperL, 0, RK, M2); rg.fore.setMatrixAt(ai + 1, M2); }
    }

    for (const rg of rig) {
      if (!rg) continue;
      rg.body.count = rg.vis; rg.leg.count = rg.vis * 2; rg.arm.count = rg.vis * 2;
      rg.body.instanceMatrix.needsUpdate = true;
      rg.leg.instanceMatrix.needsUpdate = true;
      rg.arm.instanceMatrix.needsUpdate = true;
      if (rg.shin) { rg.shin.count = rg.vis * 2; rg.shin.instanceMatrix.needsUpdate = true; }
      if (rg.fore) { rg.fore.count = rg.vis * 2; rg.fore.instanceMatrix.needsUpdate = true; }
      if (rg.head) { rg.head.count = rg.vis; rg.head.instanceMatrix.needsUpdate = true; }
    }

    // seated people: park sittings only in park weather/hours
    const sitOn = parkFactor > 0.05;
    for (const sm of seatedMeshes) {
      if (!sm) continue;
      sm.im.visible = sitOn;
      if (sitOn) sm.im.count = Math.max(1, Math.round(sm.n * parkFactor));
    }

    // re-form a circle now and then from walkers who have gone idle. A new circle
    // reuses a pool slot, so only retire the OLDEST one (a random old circle could
    // still be referenced by a `stand` person and get its position moved under it).
    circleClock += dt;
    if (circleClock > 45) {
      circleClock = 0;
      if (circles.length) {
        const old = circles.shift();
        for (const m of old.members) {
          if (m.circle && m.state === 'stand') { m.state = 'walk'; m.circle = null; m.timer = 8 + rand() * 30; }
        }
      }
      const b = pick(blocks);
      const ang = rand() * Math.PI * 2;
      formCircle(b.cx + Math.cos(ang) * LOOP_R, b.cz + Math.sin(ang) * LOOP_R);
    }

    // umbrellas over visible people in rain
    let umbN = 0;
    if (umbrellaLevel > 0.01) {
      for (let i = 0; i < n && umbN < MAX_PEOPLE; i++) {
        const p = shown[i];
        if (p.umb > umbrellaLevel) continue;
        _umbC.setHex(p.umbCol);
        umbrellaIM.setColorAt(umbN, _umbC);
        B.identity().setPosition(px[i], p.umbY, pz[i]);
        umbrellaIM.setMatrixAt(umbN++, B);
      }
    }
    umbrellaIM.count = umbN;
    if (umbN > 0) {
      umbrellaIM.instanceMatrix.needsUpdate = true;
      if (umbrellaIM.instanceColor) umbrellaIM.instanceColor.needsUpdate = true;
    }
  };

  console.log('[people] sidewalk:', sidewalk.length, '| park walkers:', parkWalk.length,
    '| sitters:', sitters.length, '| groups:', groups.length, '| circles:', circles.length);
  // Read-only counters for tools/check.cjs (no effect on behaviour).
  const roadCentres = [];
  for (let k = 0; k <= CITY.blocks; k++) roadCentres.push(CITY.roadCentre(k));
  const nearRoad = (v) => {
    for (let k = 0; k < roadCentres.length; k++) if (Math.abs(roadCentres[k] - v) < 5) return true;
    return false;
  };
  group.userData.getStats = () => {
    let crossing = 0, crossingGroup = 0, standing = 0, seatedVisible = 0, inLane = 0;
    for (const p of sidewalk) {
      if (p.cross) crossing++;
      if (p.cross && p.groupId >= 0) crossingGroup++;
      // On the carriageway (within 5 m of a centreline) without a crossing plan.
      if (!p.cross && (nearRoad(p.x) || nearRoad(p.z))) inLane++;
    }
    for (const p of parkWalk) {
      if (p.cross) crossing++;
      if (p.cross && p.groupId >= 0) crossingGroup++;
    }
    for (const c of circles) if (c.members[0] && c.members[0].state === 'stand') standing++;
    for (const sm of seatedMeshes) if (sm) seatedVisible += sm.im.count;
    return {
      total: sidewalk.length + parkWalk.length + sitters.length,
      sidewalk: sidewalk.length, parkWalkers: parkWalk.length, sitters: sitters.length,
      groups: groups.length, circles: circles.length, standingCircles: standing,
      seatedVisible, crossing, crossingGroup, inLane, crossLog: { ...crossLog },
    };
  };
  return group;
}

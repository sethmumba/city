// src/agents/people.js — people walking sidewalk loops around one block.
// Runs on the MOTION clock (real seconds). No road crossings: each loop stays on
// one block's sidewalks (R, C, D, I blocks only), never in a lane, never on a
// bridge or in the river.
//
// Exports: createPeople() -> group with userData.setDensity(d), userData.setUmbrellas(amount)
// (no-op hook for a later step) and userData.update(dt).
//
// v3: uses the 18-model library in personModels.js. Each model has its own InstancedMeshes
// (body, leg, arm = 3 draw calls per model). Shirt / trousers / skin colours are per-instance
// attributes read by the slot material, so every person gets their own outfit colours.
//
// Movement: keep-right two-lane foot traffic, rounded corners, physically based gait,
// smooth acceleration, occasional pauses, body bob / twist / sway / lean.
import * as THREE from 'three';
import { CITY, rand } from '../config.js';
import { STATE } from '../state/index.js';
import {
  VARIANTS, makePersonParts, createPersonMaterial,
  SKIN_TONES, SKIN_SETS, TOP_PALETTES, BOTTOM_PALETTES,
} from './personModels.js';

const MAX_PEOPLE = 200;
const SPEED_MIN = 1.1;
const SPEED_MAX = 1.6;
const LOOP_R = 41.5;           // sidewalk centre line (half-size) around a block
const LANE_MIN = 0.25;         // m from the centre line
const LANE_MAX = 0.80;         // m from the centre line (raise if your sidewalks are wide)
const CORNER_R = 1.6;          // m: rounded corner radius
const MIN_GAP = 0.9;           // m: slow down when someone ahead (same lane/direction) is closer
const ACCEL = 1.6;             // m/s^2
const STEP_PER_HEIGHT = 0.415; // step length = 0.415 * body height
const MAX_SWING = 0.45;        // rad: leg swing at full walking speed
const PAUSE_FRACTION = 0.12;   // share of people who occasionally stop for a moment

const map = CITY.map;
// Eligible blocks: R, C, D, I only (skip P parks, W river).
const blocks = [];
for (let j = 0; j < CITY.blocks; j++) {
  for (let i = 0; i < CITY.blocks; i++) {
    const d = map[j][i];
    if (d === 'R' || d === 'C' || d === 'D' || d === 'I') blocks.push({ i, j });
  }
}

const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const _c = new THREE.Color();
function tint(hex, sat = 0.12, lum = 0.10) {
  _c.setHex(hex);
  _c.offsetHSL(0, (rand() - 0.5) * sat, (rand() - 0.5) * lum);
  return _c.clone();
}

// ---- rounded-rectangle loop path --------------------------------------------
// Travel order: top edge (+x) -> right edge (+z) -> bottom edge (-x) -> left edge (-z).
// Heading h = atan2(dx, dz).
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
    out.h = h0;
  } else {
    const h = h0 - (u - P.straight) / CORNER_R;
    out.x = P.cx + P.cen[k][0] + CORNER_R * Math.cos(h);
    out.z = P.cz + P.cen[k][1] - CORNER_R * Math.sin(h);
    out.h = h;
  }
  return out;
}

// ---- scratch objects (no allocation in the update loop) ---------------------
const eul = new THREE.Euler();
const B = new THREE.Matrix4();
const Mt = new THREE.Matrix4();
const M = new THREE.Matrix4();
const T = new THREE.Matrix4();
const R = new THREE.Matrix4();
const RX = new THREE.Matrix4();
const tmpS = { x: 0, z: 0, h: 0 };

function frame(parent, x, y, z, rot, out) {
  T.makeTranslation(x, y, z);
  out.multiplyMatrices(parent, T);
  if (rot) out.multiply(rot);
  return out;
}

function addInstanceColourAttrs(geo, cap) {
  for (const name of ['iTop', 'iBottom', 'iSkin']) {
    geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3));
  }
}
function paint(im, idx, top, bottom, skin) {
  const a = im.geometry.attributes;
  a.iTop.setXYZ(idx, top.r, top.g, top.b);
  a.iBottom.setXYZ(idx, bottom.r, bottom.g, bottom.b);
  a.iSkin.setXYZ(idx, skin.r, skin.g, skin.b);
}

export function createPeople() {
  const group = new THREE.Group();
  group.name = 'people';
  const material = createPersonMaterial();

  // ---- choose a model for every person, then build only the models in use ----
  const nPeople = Math.min(MAX_PEOPLE, blocks.length * 4);
  const totalWeight = VARIANTS.reduce((s, v) => s + v.weight, 0);
  const pickVariant = () => {
    let r = rand() * totalWeight;
    for (let i = 0; i < VARIANTS.length; i++) { r -= VARIANTS[i].weight; if (r <= 0) return i; }
    return VARIANTS.length - 1;
  };

  const people = [];
  const counts = new Array(VARIANTS.length).fill(0);
  for (let p = 0; p < nPeople; p++) {
    const vi = pickVariant();
    counts[vi]++;
    people.push({ vi });
  }

  const rig = VARIANTS.map((variant, vi) => {
    const n = counts[vi];
    if (n === 0) return null;
    const parts = makePersonParts(variant);
    const mk = (geo, cap) => {
      addInstanceColourAttrs(geo, cap);
      const im = new THREE.InstancedMesh(geo, material, cap);
      im.frustumCulled = false;
      im.castShadow = true;
      im.receiveShadow = true;
      im.count = 0;
      group.add(im);
      return im;
    };
    return {
      dims: parts.dims,
      body: mk(parts.body, n),
      leg: mk(parts.leg, n * 2),
      arm: mk(parts.arm, n * 2),
      cb: 0, cl: 0, ca: 0,     // creation cursors
      ib: 0, il: 0, ia: 0,     // per-frame cursors
      vis: 0,
    };
  });

  // ---- spawn ----------------------------------------------------------------
  for (const person of people) {
    const variant = VARIANTS[person.vi];
    const rg = rig[person.vi];

    const bi = Math.floor(rand() * blocks.length);
    const b = blocks[bi];
    const cx = CITY.blockCentre(b.i), cz = CITY.blockCentre(b.j);
    const dir = rand() < 0.5 ? 1 : -1;               // keep-right: +1 inner lane, -1 outer lane
    const lane = LANE_MIN + rand() * (LANE_MAX - LANE_MIN);
    const path = makePath(cx, cz, LOOP_R - dir * lane);

    person.block = bi;
    person.dir = dir;
    person.path = path;
    person.s = rand() * path.len;
    person.speed = (SPEED_MIN + rand() * (SPEED_MAX - SPEED_MIN)) * rg.dims.speed;
    person.v = person.speed;
    person.walk = rand() * Math.PI * 2;
    person.phase = rand() * Math.PI * 2;
    person.canPause = rand() < PAUSE_FRACTION;
    person.paused = false;
    person.timer = 8 + rand() * 40;
    person.lean = rg.dims.lean + 0.04 + rand() * 0.06;

    const top = tint(pick(TOP_PALETTES[variant.tops]));
    const bottom = tint(pick(BOTTOM_PALETTES[variant.bottoms]), 0.08, 0.08);
    const skin = tint(SKIN_TONES[pick(SKIN_SETS[variant.skins])], 0.04, 0.06);

    paint(rg.body, rg.cb++, top, bottom, skin);
    paint(rg.leg, rg.cl++, top, bottom, skin);
    paint(rg.leg, rg.cl++, top, bottom, skin);
    paint(rg.arm, rg.ca++, top, bottom, skin);
    paint(rg.arm, rg.ca++, top, bottom, skin);
  }
  for (const rg of rig) {
    if (!rg) continue;
    for (const im of [rg.body, rg.leg, rg.arm]) {
      for (const name of ['iTop', 'iBottom', 'iSkin']) im.geometry.attributes[name].needsUpdate = true;
    }
  }

  // ---- per-frame buffers -----------------------------------------------------
  const px = new Float32Array(people.length);
  const pz = new Float32Array(people.length);
  const hxv = new Float32Array(people.length);
  const hzv = new Float32Array(people.length);
  const tooClose = new Uint8Array(people.length);

  let targetDensity = 1;
  let clock = 0;
  group.userData.setDensity = (d) => { targetDensity = Math.min(1, Math.max(0, d)); };
  group.userData.setUmbrellas = () => { }; // hook for a later step

  function samplePerson(person, out) {
    const s = person.dir > 0 ? person.s : person.path.len - person.s;
    samplePath(person.path, s, out);
    if (person.dir < 0) out.h += Math.PI;
    return out;
  }

  group.userData.update = (dt) => {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    clock += dt;

    const hour = ((STATE.hour % 24) + 24) % 24;
    const night = (hour >= 23 || hour < 5) ? 0.35 : 1;
    const visible = Math.floor(targetDensity * MAX_PEOPLE * night);
    const shown = Math.min(people.length, visible);

    for (const rg of rig) if (rg) { rg.vis = 0; rg.ib = 0; rg.il = 0; rg.ia = 0; }
    for (let i = 0; i < shown; i++) rig[people[i].vi].vis++;

    // pass 1: positions and headings
    for (let i = 0; i < shown; i++) {
      samplePerson(people[i], tmpS);
      px[i] = tmpS.x; pz[i] = tmpS.z;
      hxv[i] = Math.sin(tmpS.h); hzv[i] = Math.cos(tmpS.h);
      tooClose[i] = 0;
    }

    // separation: only slow down if someone is AHEAD in the same lane direction
    for (let i = 0; i < shown; i++) {
      const a = people[i];
      for (let j = 0; j < shown; j++) {
        if (i === j) continue;
        const b = people[j];
        if (b.block !== a.block || b.dir !== a.dir) continue;
        const dx = px[j] - px[i], dz = pz[j] - pz[i];
        if (dx * dx + dz * dz > MIN_GAP * MIN_GAP) continue;
        if (dx * hxv[i] + dz * hzv[i] > 0) { tooClose[i] = 1; break; }
      }
    }

    // pass 2: speed, gait, matrices
    for (let i = 0; i < shown; i++) {
      const person = people[i];
      const rg = rig[person.vi];
      const d = rg.dims;

      if (person.canPause) {
        person.timer -= dt;
        if (person.timer <= 0) {
          person.paused = !person.paused;
          person.timer = person.paused ? 1.5 + rand() * 3.5 : 12 + rand() * 40;
        }
      }

      let target = person.speed;
      if (tooClose[i]) target *= 0.4;
      if (person.paused) target = 0;
      const dv = target - person.v;
      const step = ACCEL * dt;
      person.v += Math.abs(dv) < step ? dv : Math.sign(dv) * step;
      const v = person.v;

      person.s += v * dt;

      const omega = Math.PI * v / (STEP_PER_HEIGHT * d.h);
      person.walk += omega * dt;
      if (person.walk > 1e4) person.walk -= 1e4;

      const amp = Math.min(MAX_SWING, v * 0.32);
      const k = amp / MAX_SWING;
      const idle = 1 - k;
      const sw = Math.sin(person.walk) * amp;

      samplePerson(person, tmpS);

      // hip drop keeps the planted foot near the ground at the swing extremes
      const dy = d.legH * (Math.cos(sw) - 1) * 0.6;
      B.makeRotationY(tmpS.h);
      B.setPosition(tmpS.x, CITY.sidewalkY + dy, tmpS.z);

      // torso (carries head, hair, hat, bag): lean, counter-twist, weight shift, idle glance/sway
      const lean = person.lean * (0.4 + 0.6 * k);
      const twist = -Math.sin(person.walk) * 0.22 * k
        + Math.sin(clock * 0.55 + person.phase) * 0.30 * idle;
      const roll = Math.sin(person.walk) * 0.035 * k
        + Math.sin(clock * 0.7 + person.phase) * 0.018 * idle;
      R.makeRotationFromEuler(eul.set(lean, twist, roll, 'YXZ'));
      frame(B, 0, d.legH, 0, R, Mt);
      rg.body.setMatrixAt(rg.ib++, Mt);

      // legs
      RX.makeRotationX(sw);
      frame(B, -d.hipX, d.legH, 0, RX, M);
      rg.leg.setMatrixAt(rg.il++, M);
      RX.makeRotationX(-sw);
      frame(B, +d.hipX, d.legH, 0, RX, M);
      rg.leg.setMatrixAt(rg.il++, M);

      // arms swing opposite to the leg on the same side
      RX.makeRotationX(-sw * 0.8);
      frame(Mt, -d.shX, d.shoulderY, 0, RX, M);
      rg.arm.setMatrixAt(rg.ia++, M);
      RX.makeRotationX(+sw * 0.8);
      frame(Mt, +d.shX, d.shoulderY, 0, RX, M);
      rg.arm.setMatrixAt(rg.ia++, M);
    }

    for (const rg of rig) {
      if (!rg) continue;
      rg.body.count = rg.vis;
      rg.leg.count = rg.vis * 2;
      rg.arm.count = rg.vis * 2;
      rg.body.instanceMatrix.needsUpdate = true;
      rg.leg.instanceMatrix.needsUpdate = true;
      rg.arm.instanceMatrix.needsUpdate = true;
    }
  };

  const used = counts.filter(c => c > 0).length;
  console.log('[people] eligible blocks:', blocks.length, '| people:', nPeople, '| models in use:', used);
  return group;
}
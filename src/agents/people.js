// src/agents/people.js — people walking sidewalk loops around one block.
// Runs on the MOTION clock (real seconds). No road crossings: each loop stays on
// one block's sidewalks (R, C, D, I blocks only), never in a lane, never on a
// bridge or in the river.
//
// Exports: createPeople() -> group with userData.setDensity(d), userData.setUmbrellas(amount)
// (no-op hook for a later step) and userData.update(dt).
//
// v4 (realism pass): articulated gait.
//   * Pelvis and shoulders counter-rotate (shoulders now opposite the hips; the old
//     version twisted them the wrong way), pelvis shifts sideways over the stance leg.
//   * Knee flexion peaking in early/mid swing, hip height solved from the lowest foot,
//     which gives the natural double-frequency vertical bob and keeps feet on the ground.
//   * Elbow flexion that increases as the arm swings forward, slight arm abduction.
//   * Head counter-rotates against the torso, leads into corners, wanders and glances.
//   * Bank into corners, slower in corners, slow speed drift, per-person style
//     (arm swing, sway), lane meander.
//   * Smooth car-following: people match the speed of whoever is ahead in their lane and
//     can overtake in the other lane, instead of the old hard 0.4x brake.
//
// OPTIONAL model parts (personModels.js makePersonParts may return any of these; if they are
// absent the code falls back to the old rigid limbs, so nothing breaks):
//   parts.shin     lower leg. Origin at the KNEE, hangs down -Y.  (parts.leg becomes the thigh,
//                  origin at the hip, hangs down -Y.)
//   parts.forearm  lower arm. Origin at the ELBOW, hangs down -Y. (parts.arm becomes the upper arm.)
//   parts.head     head + neck + hair + hat. Origin at the NECK BASE. (parts.body then has no head.)
//   dims.thighL    thigh length (default legH * 0.5; shin = legH - thighL)
//   dims.upperL    upper-arm length (default h * 0.18)
//   dims.neckY     neck height above the torso origin (default shoulderY + 0.02)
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
const FOLLOW_LOOK = 1.8;       // m: how far ahead a person watches for someone to follow
const FOLLOW_GAP = 0.6;        // m: comfortable minimum gap to the person ahead
const LANE_WIDTH = 0.45;       // m: sideways distance within which someone counts as "in my way"
const ACCEL = 1.6;             // m/s^2
const STEP_PER_HEIGHT = 0.415; // step length = 0.415 * body height
const MAX_SWING = 0.45;        // rad: leg swing at full walking speed
const PAUSE_FRACTION = 0.12;   // share of people who occasionally stop for a moment
const KNEE_MAX = 1.0;          // rad: peak knee flexion in swing at full walking speed
const ELBOW_BASE = 0.12;       // rad: relaxed elbow bend
const ELBOW_SWING = 0.55;      // rad: extra elbow bend as the arm swings forward
const ARM_SWING = 0.85;        // arm swing relative to leg swing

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
    out.c = 0;
  } else {
    const h = h0 - (u - P.straight) / CORNER_R;
    out.x = P.cx + P.cen[k][0] + CORNER_R * Math.cos(h);
    out.z = P.cz + P.cen[k][1] - CORNER_R * Math.sin(h);
    out.h = h;
    out.c = 1;
  }
  return out;
}

// ---- scratch objects (no allocation in the update loop) ---------------------
const eul = new THREE.Euler();
const B = new THREE.Matrix4();   // pelvis frame (carries the legs)
const Mt = new THREE.Matrix4();  // torso frame (carries arms and head)
const M = new THREE.Matrix4();
const M2 = new THREE.Matrix4();
const T = new THREE.Matrix4();
const R = new THREE.Matrix4();
const RX = new THREE.Matrix4();
const RZ = new THREE.Matrix4();
const RK = new THREE.Matrix4();
const tmpS = { x: 0, z: 0, h: 0, c: 0 };

function frame(parent, x, y, z, rot, out) {
  T.makeTranslation(x, y, z);
  out.multiplyMatrices(parent, T);
  if (rot) out.multiply(rot);
  return out;
}

// rotation of ax about X (swing), then az about Z (abduction)
function rotXZ(out, ax, az) {
  out.makeRotationX(ax);
  RZ.makeRotationZ(az);
  out.premultiply(RZ);
  return out;
}

// Knee flexion over the gait cycle: 0 at heel strike, peaks in early/mid swing.
function kneeCurve(ph) {
  const x = -Math.cos(ph + 0.5);
  return x > 0 ? Math.pow(x, 1.4) : 0;
}

function addInstanceColourAttrs(geo, cap) {
  for (const name of ['iTop', 'iBottom', 'iSkin']) {
    geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3));
  }
}
function paint(im, idx, top, bottom, skin) {
  if (!im) return;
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
      if (!geo) return null;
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
      shin: mk(parts.shin, n * 2),       // optional
      fore: mk(parts.forearm, n * 2),    // optional
      head: mk(parts.head, n),           // optional
      cb: 0,                             // creation cursor (person slot)
      ib: 0, il: 0, ia: 0,               // per-frame cursors (body/head, legs/shins, arms/forearms)
      vis: 0,
    };
  });

  // ---- umbrellas (one instanced canopy, shown for a share of people in rain) ----
  const UMB_COLOURS = [0x2a2f36, 0x3a2a2a, 0x243a30, 0x2c3350, 0x555049, 0x6a2a2a];
  const umbGeo = new THREE.ConeGeometry(0.62, 0.26, 12, 1, true);
  umbGeo.translate(0, 0.1, 0);
  const umbMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.7, metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const umbrellaIM = new THREE.InstancedMesh(umbGeo, umbMat, MAX_PEOPLE);
  umbrellaIM.frustumCulled = false;
  umbrellaIM.castShadow = false;
  umbrellaIM.receiveShadow = false;
  umbrellaIM.count = 0;
  // pre-seed the instance colours
  const _umbC = new THREE.Color();
  _umbC.setHex(UMB_COLOURS[0]);
  for (let i = 0; i < MAX_PEOPLE; i++) umbrellaIM.setColorAt(i, _umbC);
  if (umbrellaIM.instanceColor) umbrellaIM.instanceColor.needsUpdate = true;
  group.add(umbrellaIM);
  let umbrellaLevel = 0;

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
    // personal style
    person.armSwing = 0.6 + rand() * 0.6;
    person.sway = 0.7 + rand() * 0.6;
    person.bank = 0;
    person.look = 0;
    person.corner = 0;
    // Umbrella: a fixed random decides whose canopy appears as the rain level rises.
    person.umb = rand();
    person.umbCol = UMB_COLOURS[Math.floor(rand() * UMB_COLOURS.length)];
    person.umbY = CITY.sidewalkY + (rg.dims.h || 1.8) + 0.32;

    const top = tint(pick(TOP_PALETTES[variant.tops]));
    const bottom = tint(pick(BOTTOM_PALETTES[variant.bottoms]), 0.08, 0.08);
    const skin = tint(SKIN_TONES[pick(SKIN_SETS[variant.skins])], 0.04, 0.06);

    const slot = rg.cb++;
    paint(rg.body, slot, top, bottom, skin);
    paint(rg.head, slot, top, bottom, skin);
    for (const e of [0, 1]) {
      paint(rg.leg, slot * 2 + e, top, bottom, skin);
      paint(rg.shin, slot * 2 + e, top, bottom, skin);
      paint(rg.arm, slot * 2 + e, top, bottom, skin);
      paint(rg.fore, slot * 2 + e, top, bottom, skin);
    }
  }
  for (const rg of rig) {
    if (!rg) continue;
    for (const im of [rg.body, rg.leg, rg.arm, rg.shin, rg.fore, rg.head]) {
      if (!im) continue;
      for (const name of ['iTop', 'iBottom', 'iSkin']) im.geometry.attributes[name].needsUpdate = true;
    }
  }

  // ---- per-frame buffers -----------------------------------------------------
  const px = new Float32Array(people.length);
  const pz = new Float32Array(people.length);
  const pv = new Float32Array(people.length);
  const hxv = new Float32Array(people.length);
  const hzv = new Float32Array(people.length);
  const lim = new Float32Array(people.length);

  let targetDensity = 1;
  let clock = 0;
  group.userData.setDensity = (d) => { targetDensity = Math.min(1, Math.max(0, d)); };
  group.userData.setUmbrellas = (amount) => {
    umbrellaLevel = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : 0));
  };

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

    // pass 1: positions, headings, current speeds
    for (let i = 0; i < shown; i++) {
      samplePerson(people[i], tmpS);
      px[i] = tmpS.x; pz[i] = tmpS.z;
      pv[i] = people[i].v;
      hxv[i] = Math.sin(tmpS.h); hzv[i] = Math.cos(tmpS.h);
      lim[i] = 1e3;
    }

    // following: limit speed to what the person ahead (same block, direction and lane) allows.
    // People in the other lane do not block, so faster walkers overtake.
    for (let i = 0; i < shown; i++) {
      const a = people[i];
      for (let j = 0; j < shown; j++) {
        if (i === j) continue;
        const b = people[j];
        if (b.block !== a.block || b.dir !== a.dir) continue;
        const dx = px[j] - px[i], dz = pz[j] - pz[i];
        const ahead = dx * hxv[i] + dz * hzv[i];
        if (ahead <= 0 || ahead > FOLLOW_LOOK) continue;
        const side = Math.abs(dx * hzv[i] - dz * hxv[i]);
        if (side > LANE_WIDTH) continue;
        const allowed = pv[j] + Math.max(0, ahead - FOLLOW_GAP) * 1.2;
        if (allowed < lim[i]) lim[i] = allowed;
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

      // slow drift in preferred speed, slower through corners, limited by whoever is ahead
      let target = person.speed * (1 + 0.08 * Math.sin(clock * 0.25 + person.phase));
      target *= 1 - 0.15 * person.corner;
      if (lim[i] < target) target = lim[i];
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
      const k = amp / MAX_SWING;       // 0 = standing, 1 = full walk
      const idle = 1 - k;
      const ph = person.walk;
      const s = Math.sin(ph), c = Math.cos(ph);

      samplePerson(person, tmpS);
      person.corner = tmpS.c;

      // ---- leg angles (positive = leg swings BACK) and knees -----------------
      const swL = s * amp, swR = -swL;
      const thighL = d.thighL !== undefined ? d.thighL : d.legH * 0.5;
      const shinL = d.legH - thighL;
      const kneeL = KNEE_MAX * k * kneeCurve(ph) + 0.05 * k;
      const kneeR = KNEE_MAX * k * kneeCurve(ph + Math.PI) + 0.05 * k;

      // pelvis height: keep the lowest foot on the ground (gives the natural vertical bob)
      let dy;
      if (rg.shin) {
        const reachL = thighL * Math.cos(swL) + shinL * Math.cos(swL + kneeL);
        const reachR = thighL * Math.cos(swR) + shinL * Math.cos(swR + kneeR);
        dy = Math.max(reachL, reachR) - d.legH;
      } else {
        dy = d.legH * (Math.cos(swL) - 1) * 0.6;
      }

      // ---- pelvis: yaw against the shoulders, shifts sideways over the stance leg ----
      const pelvisYaw = -s * 0.07 * k;
      const lat = -c * 0.025 * k * person.sway
        + Math.sin(clock * 0.4 + person.phase) * 0.02 * idle          // weight shift when standing
        + Math.sin(clock * 0.23 + person.phase * 1.7) * 0.05 * k;     // meander within the lane
      B.makeRotationY(tmpS.h + pelvisYaw);
      B.setPosition(
        tmpS.x + Math.cos(tmpS.h) * lat,
        CITY.sidewalkY + dy,
        tmpS.z - Math.sin(tmpS.h) * lat
      );

      // ---- torso: lean, shoulder counter-twist, trunk roll, corner banking ------------
      const bankTarget = tmpS.c ? person.dir * Math.min(0.14, (v * v) / (CORNER_R * 9.8) * 0.8) : 0;
      person.bank += (bankTarget - person.bank) * Math.min(1, dt * 6);

      const lean = person.lean * (0.4 + 0.6 * k);
      // shoulders turn +s*0.13, pelvis turns -s*0.07, so relative to the pelvis it is +s*0.20
      const twist = s * 0.20 * k + Math.sin(clock * 0.55 + person.phase) * 0.30 * idle;
      const roll = c * 0.03 * k * person.sway
        + Math.sin(clock * 0.7 + person.phase) * 0.018 * idle
        + person.bank;
      R.makeRotationFromEuler(eul.set(lean, twist, roll, 'YXZ'));
      frame(B, 0, d.legH, 0, R, Mt);
      const bi = rg.ib++;
      rg.body.setMatrixAt(bi, Mt);

      // ---- head (optional part): stabilises against the torso, leads into corners, glances ----
      if (rg.head) {
        const lookTarget = -person.dir * 0.45 * person.corner;
        person.look += (lookTarget - person.look) * Math.min(1, dt * 3);
        const glance = Math.sin(clock * 0.37 + person.phase)
          * Math.sin(clock * 0.11 + person.phase * 2) * 0.45;
        const yaw = -twist * 0.8 + person.look + glance;
        const pitch = -lean * 0.6;
        R.makeRotationFromEuler(eul.set(pitch, yaw, -roll * 0.5, 'YXZ'));
        frame(Mt, 0, d.neckY !== undefined ? d.neckY : d.shoulderY + 0.02, 0, R, M);
        rg.head.setMatrixAt(bi, M);
      }

      // ---- legs ------------------------------------------------------------------
      const li = rg.il; rg.il += 2;
      RX.makeRotationX(swL);
      frame(B, -d.hipX, d.legH, 0, RX, M);
      rg.leg.setMatrixAt(li, M);
      if (rg.shin) {
        RK.makeRotationX(kneeL);
        frame(M, 0, -thighL, 0, RK, M2);
        rg.shin.setMatrixAt(li, M2);
      }
      RX.makeRotationX(swR);
      frame(B, +d.hipX, d.legH, 0, RX, M);
      rg.leg.setMatrixAt(li + 1, M);
      if (rg.shin) {
        RK.makeRotationX(kneeR);
        frame(M, 0, -thighL, 0, RK, M2);
        rg.shin.setMatrixAt(li + 1, M2);
      }

      // ---- arms: swing opposite to the leg on the same side, elbow bends going forward ----
      const aSw = ARM_SWING * person.armSwing;
      const armRange = MAX_SWING * aSw + 1e-4;
      const aL = -swL * aSw, aR = -swR * aSw;          // negative = arm forward
      const eL = ELBOW_BASE + k * (0.06 + ELBOW_SWING * Math.max(0, -aL / armRange));
      const eR = ELBOW_BASE + k * (0.06 + ELBOW_SWING * Math.max(0, -aR / armRange));
      const abd = 0.06 + 0.02 * idle;                  // arms hang slightly away from the body
      const upperL = d.upperL !== undefined ? d.upperL : d.h * 0.18;
      const ai = rg.ia; rg.ia += 2;

      rotXZ(RX, aL, -abd);
      frame(Mt, -d.shX, d.shoulderY, 0, RX, M);
      rg.arm.setMatrixAt(ai, M);
      if (rg.fore) {
        RK.makeRotationX(-eL);
        frame(M, 0, -upperL, 0, RK, M2);
        rg.fore.setMatrixAt(ai, M2);
      }
      rotXZ(RX, aR, +abd);
      frame(Mt, +d.shX, d.shoulderY, 0, RX, M);
      rg.arm.setMatrixAt(ai + 1, M);
      if (rg.fore) {
        RK.makeRotationX(-eR);
        frame(M, 0, -upperL, 0, RK, M2);
        rg.fore.setMatrixAt(ai + 1, M2);
      }
    }

    for (const rg of rig) {
      if (!rg) continue;
      rg.body.count = rg.vis;
      rg.leg.count = rg.vis * 2;
      rg.arm.count = rg.vis * 2;
      rg.body.instanceMatrix.needsUpdate = true;
      rg.leg.instanceMatrix.needsUpdate = true;
      rg.arm.instanceMatrix.needsUpdate = true;
      if (rg.shin) { rg.shin.count = rg.vis * 2; rg.shin.instanceMatrix.needsUpdate = true; }
      if (rg.fore) { rg.fore.count = rg.vis * 2; rg.fore.instanceMatrix.needsUpdate = true; }
      if (rg.head) { rg.head.count = rg.vis; rg.head.instanceMatrix.needsUpdate = true; }
    }

    // Umbrellas over the visible people whose fixed random falls under the rain level.
    let umbN = 0;
    if (umbrellaLevel > 0.01) {
      for (let i = 0; i < shown && umbN < MAX_PEOPLE; i++) {
        const person = people[i];
        if (person.umb > umbrellaLevel) continue;
        // Canopy sits above the head, following the walker's current position.
        _umbC.setHex(person.umbCol);
        umbrellaIM.setColorAt(umbN, _umbC);
        B.identity().setPosition(px[i], person.umbY, pz[i]);
        umbrellaIM.setMatrixAt(umbN++, B);
      }
    }
    umbrellaIM.count = umbN;
    if (umbN > 0) {
      umbrellaIM.instanceMatrix.needsUpdate = true;
      if (umbrellaIM.instanceColor) umbrellaIM.instanceColor.needsUpdate = true;
    }
  };

  const used = counts.filter(c => c > 0).length;
  console.log('[people] eligible blocks:', blocks.length, '| people:', nPeople, '| models in use:', used);
  return group;
}
// src/traffic/cars.js — cars driving the lane graph (realism pass).
// Cars follow edges via getNext(edge), pick the next edge ahead of time with the seeded
// rand, and run on the MOTION clock. Headlights and taillights are tied to the night factor.
//
// What changed:
//  * BUG: cars were never coloured. instanceColor is null until setColorAt is first called,
//    and the old code only called it when instanceColor already existed. Colours are now
//    set up front.
//  * Car-following uses the Intelligent Driver Model (IDM): realistic acceleration and
//    braking instead of an exponential speed blend, and cars now see the car ahead across
//    the edge boundary (the old code could rear-end cars through intersections).
//  * Cars slow for turns, and stop for red / amber lights if you pass the signals in:
//      createCars({ signals })   or   cars.userData.setSignals(signals)
//    Signal index = row * (blocks + 1) + column (same convention as debug.js).
//  * Cars steer like real cars: heading comes from the front and rear axle, so they swing
//    through corners instead of spinning on their centre. Body pitches under braking and
//    accelerating and rolls in turns.
//  * Brake lights come on when braking or stopped (separate bright instanced mesh).
//  * Smoother turns (denser curve samples), O(log n) point lookup, no per-frame allocation,
//    the "too close" check runs a few times a second instead of every frame, and big time
//    steps (high sim speed) are split into small sub-steps so cars never jump through each other.

import * as THREE from 'three';
import { buildGraph } from './graph.js';
import {
  carGeo, vanGeo, busGeo,
  headlightGeo, taillightGeo,
  sizeOf, createBodyMaterial,
} from './carModels.js';
import { CITY, rand } from '../config.js';
import { STATE } from '../state/index.js';
import { nightFactors } from '../lighting/night.js';

const MAX_CARS = 80;
const SPAWN_MIN_GAP = 20;  // m between spawn points
const MIN_SPEED = 8, MAX_SPEED = 12;

// IDM parameters
const A_MAX = 2.2;         // m/s^2 comfortable acceleration
const B_COMF = 3.0;        // m/s^2 comfortable braking
const S0 = 2.0;            // m standstill gap
const T_HEAD = 1.4;        // s time headway
const STOP_MARGIN = 0.8;   // m before the stop line that a stopped car's nose rests
const TURN_SPEED = { left: 6, right: 7 };
const MAX_STEP = 0.05;     // s per physics sub-step
const MAX_SUBSTEPS = 8;

const TYPES = ['car', 'van', 'bus'];
const TYPE_CHANCE = [0.7, 0.2, 0.1];

const up = new THREE.Vector3(0, 1, 0);
const right = new THREE.Vector3(1, 0, 0);
const forward = new THREE.Vector3(0, 0, 1);
const matrix = new THREE.Matrix4();
const qYaw = new THREE.Quaternion();
const qRoll = new THREE.Quaternion();
const qPitch = new THREE.Quaternion();
const quat = new THREE.Quaternion();
const pos = new THREE.Vector3();
const color = new THREE.Color();
const one = new THREE.Vector3(1, 1, 1);
const nightOut = { windowFactor: 0, lampFactor: 0 };
const pA = { x: 0, z: 0 }, pB = { x: 0, z: 0 };

function pickType() {
  const r = rand();
  let acc = 0;
  for (let i = 0; i < TYPES.length; i++) {
    acc += TYPE_CHANCE[i];
    if (r < acc) return TYPES[i];
  }
  return TYPES[TYPES.length - 1];
}

const PALETTE = [0x2a3b4c, 0x6b5b4a, 0x8a8a92, 0xc4c4c4, 0x4a5a6a, 0x7a4a4a, 0x1d1f22, 0xe8e8e8, 0x3d5a45, 0x9a7b3c];
function pickColor() { return PALETTE[Math.floor(rand() * PALETTE.length)]; }

// Intelligent Driver Model acceleration. gap = bumper-to-obstacle distance, vl = obstacle speed.
function idm(v, v0, gap, vl) {
  const free = 1 - Math.pow(Math.max(v, 0) / v0, 4);
  if (gap === Infinity) return A_MAX * free;
  const dv = v - vl;
  const sStar = S0 + Math.max(0, v * T_HEAD + (v * dv) / (2 * Math.sqrt(A_MAX * B_COMF)));
  const g = Math.max(gap, 0.05);
  return A_MAX * (free - (sStar / g) * (sStar / g));
}

export function createCars({ signals = null } = {}) {
  const graph = buildGraph();
  const { edges, nodes, getNext, centres } = graph;
  let signalsRef = signals;

  // ---- per-edge geometry: dense points + cumulative arc length ----
  const edgeData = new Map();
  for (const e of edges) {
    const raw = graph.edgePoints(e, e.type === 'straight' ? 2 : 32);
    const n = raw.length;
    const xs = new Float32Array(n), zs = new Float32Array(n), cum = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      xs[i] = raw[i].x; zs[i] = raw[i].z;
      if (i) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
    }
    // signal that controls the end of a straight edge (its stop line)
    let sigIx = -1, sigAxis = null;
    if (e.type === 'straight') {
      const node = nodes[e.to];
      const xi = centres.indexOf(node.c), zi = centres.indexOf(node.z);
      if (xi >= 0 && zi >= 0) { sigIx = zi * centres.length + xi; sigAxis = graph.approachAxis(node.d); }
    }
    edgeData.set(e, { xs, zs, cum, n, total: cum[n - 1], sigIx, sigAxis });
  }

  // Point on edge e at distance dist along it (extrapolated along the end segments).
  function sample(e, dist, out) {
    const d = edgeData.get(e);
    const { xs, zs, cum, n } = d;
    if (dist <= 0) {
      const L = cum[1] || 1;
      out.x = xs[0] + ((xs[1] - xs[0]) / L) * dist;
      out.z = zs[0] + ((zs[1] - zs[0]) / L) * dist;
      return out;
    }
    if (dist >= d.total) {
      const L = cum[n - 1] - cum[n - 2] || 1, extra = dist - d.total;
      out.x = xs[n - 1] + ((xs[n - 1] - xs[n - 2]) / L) * extra;
      out.z = zs[n - 1] + ((zs[n - 1] - zs[n - 2]) / L) * extra;
      return out;
    }
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= dist) lo = mid; else hi = mid;
    }
    const t = (dist - cum[lo]) / (cum[hi] - cum[lo] || 1);
    out.x = xs[lo] + (xs[hi] - xs[lo]) * t;
    out.z = zs[lo] + (zs[hi] - zs[lo]) * t;
    return out;
  }

  // Point `back` metres behind the car's front bumper, following the path onto the previous edge.
  function pathPoint(c, back, out) {
    const s = c.dist - back;
    if (s < 0 && c.prev) return sample(c.prev, edgeData.get(c.prev).total + s, out);
    return sample(c.edge, s, out);
  }

  // ---- per-type instanced meshes ----
  const geos = { car: carGeo(), van: vanGeo(), bus: busGeo() };
  const headGeos = { car: headlightGeo('car'), van: headlightGeo('van'), bus: headlightGeo('bus') };
  const tailGeos = { car: taillightGeo('car'), van: taillightGeo('van'), bus: taillightGeo('bus') };

  const bodyMats = {}, headMats = {}, tailMats = {}, brakeMats = {};
  const bodyIMs = {}, headIMs = {}, tailIMs = {}, brakeIMs = {};
  const typeCount = { car: 0, van: 0, bus: 0 };

  for (const t of TYPES) {
    bodyMats[t] = createBodyMaterial();   // instance colour tints only the paint
    headMats[t] = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6e8, emissiveIntensity: 0, roughness: 0.1, metalness: 0 });
    tailMats[t] = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xff2a1a, emissiveIntensity: 0, roughness: 0.1, metalness: 0 });
    brakeMats[t] = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xff2a1a, emissiveIntensity: 4, roughness: 0.1, metalness: 0 });
    bodyIMs[t] = new THREE.InstancedMesh(geos[t], bodyMats[t], MAX_CARS);
    headIMs[t] = new THREE.InstancedMesh(headGeos[t], headMats[t], MAX_CARS);
    tailIMs[t] = new THREE.InstancedMesh(tailGeos[t], tailMats[t], MAX_CARS);
    brakeIMs[t] = new THREE.InstancedMesh(tailGeos[t], brakeMats[t], MAX_CARS);
    for (const im of [bodyIMs[t], headIMs[t], tailIMs[t], brakeIMs[t]]) {
      im.instanceMatrix.needsUpdate = true;
      im.frustumCulled = false;
      im.castShadow = true;
      im.receiveShadow = true;
    }
    brakeIMs[t].castShadow = false;
    brakeIMs[t].count = 0;
  }

  const group = new THREE.Group();
  group.name = 'cars';
  for (const t of TYPES) { group.add(bodyIMs[t]); group.add(headIMs[t]); group.add(tailIMs[t]); group.add(brakeIMs[t]); }

  // ---- car state ----
  const cars = [];
  const spawnPts = [];
  const pickNext = (e) => {
    const nexts = getNext(e);
    return nexts.length ? nexts[Math.floor(rand() * nexts.length)] : null;
  };

  function trySpawn() {
    const type = pickType();
    const s = sizeOf(type);
    const e = edges[Math.floor(rand() * edges.length)];
    const d = edgeData.get(e);
    const dist = rand() * d.total;
    const p = sample(e, dist, { x: 0, z: 0 });
    for (const q of spawnPts) {
      if (Math.hypot(p.x - q.x, p.z - q.z) < SPAWN_MIN_GAP) return false;
    }
    const maxSpeed = MIN_SPEED + rand() * (MAX_SPEED - MIN_SPEED);
    cars.push({
      type, edge: e, prev: null, next: pickNext(e), dist,
      maxSpeed, speed: maxSpeed * 0.7, acc: 0, length: s.l, color: pickColor(),
      heading: null, yawRate: 0, roll: 0, pitch: 0, braking: false, x: p.x, z: p.z,
    });
    spawnPts.push(p);
    return true;
  }

  let spawned = 0;
  for (let attempt = 0; attempt < MAX_CARS * 6 && spawned < MAX_CARS; attempt++) {
    if (trySpawn()) spawned++;
  }

  // assign per-type instance indices and set body colours (instanceColor is created here)
  const cursor = { car: 0, van: 0, bus: 0 };
  for (const c of cars) {
    c.instIdx = cursor[c.type]++;
    typeCount[c.type]++;
    bodyIMs[c.type].setColorAt(c.instIdx, color.setHex(c.color));
  }
  for (const t of TYPES) {
    if (bodyIMs[t].instanceColor) bodyIMs[t].instanceColor.needsUpdate = true;
    bodyIMs[t].count = typeCount[t];
    headIMs[t].count = typeCount[t];
    tailIMs[t].count = typeCount[t];
  }

  console.log('[cars] spawned:', cars.length, '|', JSON.stringify(typeCount));

  // ---- longitudinal control: strongest braking demand wins ----
  function accelFor(c) {
    const d = edgeData.get(c.edge);
    const v = c.speed;
    let v0 = c.maxSpeed;
    if (c.edge.type === 'turn') v0 = Math.min(v0, TURN_SPEED[c.edge.turn] || v0);
    let a = idm(v, v0, Infinity, 0);

    // car ahead, on this edge or on the edge we are about to enter
    let gap = Infinity, vl = 0;
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i];
      if (o === c) continue;
      let g;
      if (o.edge === c.edge) {
        if (o.dist <= c.dist) continue;
        g = o.dist - o.length - c.dist;
      } else if (o.edge === c.next) {
        g = d.total - c.dist + o.dist - o.length;
      } else continue;
      if (g < gap) { gap = g; vl = o.speed; }
    }
    if (gap !== Infinity) a = Math.min(a, idm(v, v0, gap, vl));

    if (c.edge.type === 'straight') {
      const toLine = d.total - c.dist;
      // slow down before a turn
      if (c.next && c.next.type === 'turn') {
        const cap = TURN_SPEED[c.next.turn];
        if (cap && cap < c.maxSpeed) a = Math.min(a, idm(v, c.maxSpeed, toLine + S0, cap));
      }
      // traffic signal at the stop line
      if (signalsRef && d.sigIx >= 0 && toLine > -0.3) {
        const state = signalsRef.getSignal(d.sigIx, d.sigAxis);
        let stop = state === 'red';
        if (state === 'amber') stop = toLine > 0 && (v * v) / (2 * Math.max(toLine, 0.1)) <= B_COMF * 1.2;
        if (stop) a = Math.min(a, idm(v, v0, toLine + S0 - STOP_MARGIN, 0));
      }
    }
    return Math.max(-9, a);
  }

  let checkTimer = 0;

  // ---- per-frame update ----
  group.userData.update = (dt) => {
    nightFactors(STATE.hour, nightOut);
    const lamp = nightOut.lampFactor;
    for (const t of TYPES) {
      headMats[t].emissiveIntensity = lamp * 3;
      tailMats[t].emissiveIntensity = lamp * 1.2;
    }
    if (!(dt > 0)) return;

    // physics in small sub-steps so high sim speeds stay stable
    const steps = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(dt / MAX_STEP)));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      for (const c of cars) c.acc = accelFor(c);
      for (const c of cars) {
        c.speed = Math.max(0, c.speed + c.acc * h);
        c.dist += c.speed * h;
        let d = edgeData.get(c.edge);
        if (c.dist >= d.total) {
          if (!c.next) {
            console.warn('[cars] BUG: dead end reached', c.edge.id);
            c.dist = d.total; c.speed = 0;
            continue;
          }
          c.dist -= d.total;
          c.prev = c.edge;
          c.edge = c.next;
          c.next = pickNext(c.edge);
        }
      }
    }

    // render: pose from front and rear axle, plus body pitch and roll
    const cnt = { car: 0, van: 0, bus: 0 };
    const brakeN = { car: 0, van: 0, bus: 0 };
    for (const c of cars) {
      pathPoint(c, c.length * 0.2, pA);   // front axle
      pathPoint(c, c.length * 0.8, pB);   // rear axle
      const heading = Math.atan2(pA.x - pB.x, pA.z - pB.z);
      if (c.heading === null) c.heading = heading;
      let dh = heading - c.heading;
      if (dh > Math.PI) dh -= 2 * Math.PI; else if (dh < -Math.PI) dh += 2 * Math.PI;
      c.yawRate += (dh / dt - c.yawRate) * Math.min(1, dt * 8);
      c.heading = heading;
      const k = Math.min(1, dt * 6);
      const latAcc = c.yawRate * c.speed;
      c.roll += (Math.max(-0.06, Math.min(0.06, latAcc * 0.01)) - c.roll) * k;
      c.pitch += (Math.max(-0.05, Math.min(0.05, -c.acc * 0.008)) - c.pitch) * k;
      c.x = (pA.x + pB.x) / 2; c.z = (pA.z + pB.z) / 2;

      pos.set(c.x, CITY.roadY, c.z);
      qYaw.setFromAxisAngle(up, heading);
      qRoll.setFromAxisAngle(forward, c.roll);
      qPitch.setFromAxisAngle(right, c.pitch);
      quat.copy(qYaw).multiply(qRoll).multiply(qPitch);
      matrix.compose(pos, quat, one);

      bodyIMs[c.type].setMatrixAt(c.instIdx, matrix);
      headIMs[c.type].setMatrixAt(c.instIdx, matrix);
      tailIMs[c.type].setMatrixAt(c.instIdx, matrix);
      c.braking = c.acc < -0.6 || c.speed < 0.4;
      if (c.braking) brakeIMs[c.type].setMatrixAt(brakeN[c.type]++, matrix);
    }

    for (const t of TYPES) {
      bodyIMs[t].instanceMatrix.needsUpdate = true;
      headIMs[t].instanceMatrix.needsUpdate = true;
      tailIMs[t].instanceMatrix.needsUpdate = true;
      brakeIMs[t].instanceMatrix.needsUpdate = true;
      brakeIMs[t].count = brakeN[t];
    }

    // verification, a few times a second: no two cars within 3 m
    checkTimer += dt;
    if (checkTimer > 0.5) {
      checkTimer = 0;
      let close = 0;
      for (let i = 0; i < cars.length; i++) {
        for (let j = i + 1; j < cars.length; j++) {
          if (Math.hypot(cars[i].x - cars[j].x, cars[i].z - cars[j].z) < 3) close++;
        }
      }
      if (close > 0) console.warn('[cars] too close:', close);
    }
  };

  group.userData.setSignals = (s) => { signalsRef = s; };

  return group;
}
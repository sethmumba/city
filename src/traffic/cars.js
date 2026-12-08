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
import { STATE, MOTION } from '../state/index.js';
import { nightFactors } from '../lighting/night.js';
import { intersectionIndex } from './debug.js';
import { publishCars, isCrossingBusy } from './crossings.js';

const MAX_CARS = 150;
const SPAWN_MIN_GAP = 40;  // m between spawn points (also on respawn)
const MIN_SPEED = 8, MAX_SPEED = 12;

// IDM parameters
const A_MAX = 3.0;         // m/s^2 free acceleration
const B_COMF = 3.0;        // m/s^2 comfortable braking
const S0 = 2.0;            // m standstill gap
const T_HEAD = 1.4;        // s time headway
const FRONT_STOP_GAP = 1;  // m: stopped car's front rests this far before the stop line
const RED_BRAKE = 4;       // m/s^2 smooth decel on red / amber stop
const GREEN_REACTION = 0.7; // s: per-car delay before pulling away on green
const STOP_LINE_SAMPLE = 6; // m upstream of the line where the signal is remembered
const TURN_SPEED = { left: 6, right: 7 };
const MAX_STEP = 0.05;     // s per physics sub-step
const MAX_SUBSTEPS = 8;
const STUCK_SECONDS = 60;  // log cars standing still longer than this
const OVERLAP_GAP = 0;     // m: negative gap between two cars = overlap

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
const zeroScale = new THREE.Vector3(0, 0, 0);
const hiddenMatrix = new THREE.Matrix4();
hiddenMatrix.compose(new THREE.Vector3(0, 0, 0), new THREE.Quaternion(), zeroScale);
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

// Signal state at the end of straight edge e (its stop line). Returns null if no
// signal controls this edge, otherwise 'green' | 'amber' | 'red'. Uses the shared
// intersectionIndex helper (same one signals.js and debug.js use) so the map from
// stop line to intersection + axis is never duplicated.

export function createCars({ signals = null, cameraTarget = null } = {}) {
  const graph = buildGraph();
  const { edges, nodes, getNext, centres } = graph;
  let signalsRef = signals;
  let parkedQuery = null;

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
            const near = (v) => {
        let b = 0;
        for (let k = 1; k < centres.length; k++) {
          if (Math.abs(centres[k] - v) < Math.abs(centres[b] - v)) b = k;
        }
        return b;
      };
      sigIx = near(node.z) * centres.length + near(node.x ?? node.c);
      sigAxis = (node.d === 'N' || node.d === 'S') ? 'ns' : 'ew';
    }
    edgeData.set(e, { xs, zs, cum, n, total: cum[n - 1], sigIx, sigAxis });
  }

  function signalAtStopLine(e) {
    const d = edgeData.get(e);
    if (!signalsRef || d.sigIx < 0) return null;
    const node = nodes[e.to];
    return signalsRef.getSignal(d.sigIx, d.sigAxis);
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

  // ---- verification stats ----
  const stats = { redCrossings: 0, overlaps: 0, stuck: 0, maxQueue: 0, maxQueueT: 0, parkedOverlaps: 0 };
  const stuckLog = [];   // cars logged once when stuck
  const stillSince = new Map(); // car -> MOTION.elapsed when it first went still

  function getStats() { return { ...stats, stuckLog: stuckLog.slice() }; }

  // Free space (m) in the exit lane(s) of the intersection the car is about to enter.
  // c.next must be a turn edge. Looks at each straight edge leaving that intersection
  // and reports the largest clear distance from the intersection exit to the next car
  // ahead (so the car can pick a lane with room). Infinity if no exit straight exists.
  function exitLaneFree(c) {
    if (!c.next || c.next.type !== 'turn') return Infinity;
    const exits = getNext(c.next);
    let best = 0;
    for (const ex of exits) {
      if (ex.type !== 'straight') continue;
      const d = edgeData.get(ex);
      // nearest car ahead on this exit straight, measured from its start (intersection exit)
      let nearest = d.total;
      for (const o of cars) {
        if (!o.active || o.edge !== ex || o.dist <= 0) continue;
        if (o.dist < nearest) nearest = o.dist;
      }
      if (nearest > best) best = nearest;
    }
    return best;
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
    headMats[t] = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6e8, emissiveIntensity: 0, roughness: 0.1, metalness: 0, toneMapped: false });
    tailMats[t] = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xff2a1a, emissiveIntensity: 0, roughness: 0.1, metalness: 0, toneMapped: false });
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
      committed: false, active: true, hidden: false,
      react: rand() * GREEN_REACTION,   // per-car pull-away delay on green
      lineSignal: undefined, lineGreen: false, sawRed: false,
      inView: false,
    });
    spawnPts.push(p);
    return true;
  }

  let spawned = 0;
  for (let attempt = 0; attempt < MAX_CARS * 6 && spawned < MAX_CARS; attempt++) {
    if (trySpawn()) spawned++;
  }

  // ---- respawn: place an inactive car at a road-edge point far from all cars ----
  function respawn(c, cam) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const e = edges[Math.floor(rand() * edges.length)];
      if (e.type !== 'straight') continue;
      const d = edgeData.get(e);
      const dist = rand() * d.total;
      const p = sample(e, dist, { x: 0, z: 0 });
      // Edge point: at least 40 m from every other car, and out of the camera's eye.
      let clear = true;
      for (const o of cars) {
        if (o === c || !o.active) continue;
        if (Math.hypot(p.x - o.x, p.z - o.z) < SPAWN_MIN_GAP) { clear = false; break; }
      }
      if (!clear) continue;
      if (cam && Math.hypot(p.x - cam.x, p.z - cam.z) < 120) continue;
      c.edge = e; c.prev = null; c.next = pickNext(e); c.dist = dist;
      c.speed = c.maxSpeed * 0.7; c.acc = 0; c.heading = null;
      c.yawRate = 0; c.roll = 0; c.pitch = 0; c.committed = false;
      c.react = rand() * GREEN_REACTION; c.greenSince = undefined;
      c.lineSignal = undefined; c.lineGreen = false; c.sawRed = false;
      c.x = p.x; c.z = p.z;
      return true;
    }
    return false;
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
    // Weather slows the whole fleet (rain, snow, fog, ice) and deep traffic thins it.
    const weatherCap = c.maxSpeed * STATE.speedFactor;
    c.v0 = Math.max(MIN_SPEED * 0.5, weatherCap);
    let v0 = c.v0;
    if (c.edge.type === 'turn') v0 = Math.min(v0, TURN_SPEED[c.edge.turn] || v0);
    let a = idm(v, v0, Infinity, 0);

    // car ahead, on this edge or on the edge we are about to enter
    let gap = Infinity, vl = 0;
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i];
      if (o === c) continue;
      let g;
      if (o.edge === c.edge) {
        if (o.dist <= c.dist || !o.active) continue;
        g = o.dist - o.length - c.dist;
      } else if (o.edge === c.next) {
        if (!o.active) continue;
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
      const sig = signalsRef ? signalAtStopLine(c.edge) : null;
      // Remember the signal seen at the line for the red-run check. Green (or amber)
      // within the last few metres marks the car as having entered legally, so a car
      // that reaches the line exactly as it turns red is not counted as a violator.
      if (sig) {
        c.lineSignal = sig;
        if (toLine < 4 && sig !== 'red') c.lineGreen = true;
        if (toLine > 10) c.lineGreen = false;
        // Seen red while far enough back to stop: no proximity grace afterwards.
        if (sig === 'red' && toLine > (v * v) / (2 * RED_BRAKE) + 2) c.sawRed = true;
      }
      // Pedestrians on this crossing: stop before the line even on green.
      const crossingBusy = signalsRef && d.sigIx >= 0 && isCrossingBusy(d.sigIx, d.sigAxis);
      if (sig) {
        const state = sig;
        let stop = false;
        let stopTarget = FRONT_STOP_GAP;
        // Distance needed to stop at RED_BRAKE from current speed.
        const brakeDist = (v * v) / (2 * RED_BRAKE);
        if (state === 'red') {
          // Never cross on red, unless already committed (too close to stop when it
          // turned amber) - those cars finish crossing instead of slamming the brakes.
          // Same grace when the light flips straight to red inside the braking
          // distance (low frame rate can skip the amber sample).
          if (!c.committed) {
            if (toLine < brakeDist && !c.sawRed) c.committed = true;
            else { stop = true; stopTarget = FRONT_STOP_GAP; }
          }
        } else if (state === 'amber') {
          // Go if we can't stop comfortably (closer than v^2/8 to the line),
          // else stop smoothly at the line.
          if (toLine < brakeDist) c.committed = true; // go
          else { stop = true; stopTarget = FRONT_STOP_GAP; c.committed = false; }
        } else { // green
          c.committed = false;
          // fresh green start time, per car, for the pull-away reaction delay
          if (c.greenSince === undefined) c.greenSince = MOTION.elapsed;
          // Someone on the zebra: wait at the line like a red light.
          if (crossingBusy && toLine > -0.3) { stop = true; stopTarget = FRONT_STOP_GAP; }
          // 0.7 s per-car delay before a queued car moves off
          else if (v < 0.6 && toLine < 6 && MOTION.elapsed - c.greenSince < c.react) {
            stop = true; stopTarget = FRONT_STOP_GAP;
          }
        }
        if (state !== 'green') c.greenSince = undefined;
        if (stop && toLine > -0.3) {
          // smooth decel at RED_BRAKE so the front rests stopTarget m before the line
          const gapToTarget = toLine - stopTarget;
          a = Math.min(a, idm(v, v0, gapToTarget + S0, 0));
        }
      }

      // Anti-gridlock: only enter an intersection (turn edge) if the exit lane has
      // at least 8 m of free space. Otherwise wait at the stop line even on green.
      if (c.next && c.next.type === 'turn') {
        const free = exitLaneFree(c);
        const toTurn = d.total - c.dist; // distance to the turn entry (intersection)
        if (free < 8 && toTurn < 12) {
          a = Math.min(a, idm(v, v0, Math.max(0, toTurn - 1) + S0, 0));
        }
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
      headMats[t].emissiveIntensity = lamp * 12;
      tailMats[t].emissiveIntensity = lamp * 3;
    }
    if (!(dt > 0)) return;

    // Traffic density (0..1 from the weather/commute model) decides how many cars drive.
    // Cars that turn off are hidden instantly (no fade): first ones far from the
    // camera go, then any remainder so the pool follows density.
    const wantActive = Math.round(MAX_CARS * Math.min(1, STATE.trafficDensity));
    let activeCount = 0;
    for (const c of cars) if (c.active) activeCount++;
    if (activeCount > wantActive) {
      const cx = cameraTarget ? cameraTarget.x : 0, cz = cameraTarget ? cameraTarget.z : 0;
      // Prefer removing cars far from the camera (out of sight, no fade)...
      for (const c of cars) {
        if (activeCount <= wantActive) break;
        if (!c.active) continue;
        if (Math.hypot(c.x - cx, c.z - cz) > 140) { c.active = false; activeCount--; }
      }
      // ...then anything left over (still no fade; the pool must follow density).
      for (const c of cars) {
        if (activeCount <= wantActive) break;
        if (!c.active) continue;
        c.active = false; activeCount--;
      }
    }
    if (activeCount < wantActive) {
      for (const c of cars) {
        if (activeCount >= wantActive) break;
        if (c.active) continue;
        if (respawn(c, cameraTarget)) { c.active = true; activeCount++; }
      }
    }

    for (const c of cars) if (!c.active) {
      bodyIMs[c.type].setMatrixAt(c.instIdx, hiddenMatrix);
      headIMs[c.type].setMatrixAt(c.instIdx, hiddenMatrix);
      tailIMs[c.type].setMatrixAt(c.instIdx, hiddenMatrix);
    }

    // physics in small sub-steps so high sim speeds stay stable
    const steps = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(dt / MAX_STEP)));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      for (const c of cars) c.acc = c.active ? accelFor(c) : 0;
      for (const c of cars) {
        if (!c.active) continue;
        const prevEdge = c.edge;
        const prevDist = c.dist;
        c.speed = Math.max(0, c.speed + c.acc * h);
        c.dist += c.speed * h;
        let d = edgeData.get(c.edge);
        if (c.dist >= d.total) {
          if (!c.next) {
            console.warn('[cars] BUG: dead end reached', c.edge.id);
            c.dist = d.total; c.speed = 0;
            continue;
          }
          // Crossing a stop line at the end of a straight edge: check red-light running.
          // Use the signal state recorded while the car was still approaching the line
          // (see accelFor), not the state at the moment it crosses. A car that entered on
          // green and then queued inside the intersection is not a violator.
          if (prevEdge.type === 'straight') {
            if (c.lineSignal === 'red' && !c.committed && !c.lineGreen) stats.redCrossings++;
            c.lineSignal = undefined;
            c.lineGreen = false;
            c.sawRed = false;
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
      if (!c.active) { c.braking = false; continue; }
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

    // Share car positions with people (crossing checks), no per-frame allocation.
    publishCars(cars);

    // verification, a few times a second: overlaps (bumper gap < 0) and cars stuck > 60 s
    checkTimer += dt;
    if (checkTimer > 0.5) {
      checkTimer = 0;
      let close = 0, overlaps = 0;
      for (let i = 0; i < cars.length; i++) {
        if (!cars[i].active) continue;
        for (let j = i + 1; j < cars.length; j++) {
          if (!cars[j].active) continue;
          const dist = Math.hypot(cars[i].x - cars[j].x, cars[i].z - cars[j].z);
          if (dist < 3) close++;
          // Overlap: two cars on the same edge whose bumpers penetrate (negative gap).
          // Only meaningful when both cars are fully on this edge (dist >= length);
          // a car just entering (dist < length) still straddles the previous edge.
          if (cars[i].edge === cars[j].edge) {
            const a = cars[i].dist > cars[j].dist ? cars[i] : cars[j];
            const b = a === cars[i] ? cars[j] : cars[i];
            if (a.dist >= a.length && b.dist >= b.length) {
              const gap = a.dist - a.length - b.dist;
              if (gap < 0) overlaps++;
            }
          }
        }
      }
      stats.overlaps = Math.max(stats.overlaps, overlaps);
      if (close > 0) console.warn('[cars] too close:', close);
      if (overlaps > 0) console.warn('[cars] overlaps:', overlaps);

      // longest queue waiting at one stop line right now (stopped cars, same edge,
      // behind the line), tracked as a running max for the 3-minute report.
      const queueByEdge = new Map();
      for (const c of cars) {
        if (!c.active || c.speed > 0.5 || c.edge.type !== 'straight') continue;
        const d0 = edgeData.get(c.edge);
        if (!(d0.sigIx >= 0)) continue;
        if (d0.total - c.dist > 60) continue;          // not queued at this line
        queueByEdge.set(c.edge, (queueByEdge.get(c.edge) || 0) + 1);
      }
      let longest = 0;
      for (const v of queueByEdge.values()) if (v > longest) longest = v;
      if (longest > stats.maxQueue) { stats.maxQueue = longest; stats.maxQueueT = MOTION.elapsed; }
      if (typeof parkedQuery === 'function') {
        for (const c of cars) {
          if (!c.active) continue;
          if (parkedQuery(c.x, c.z) < 1.0) stats.parkedOverlaps++;
        }
      }

      // stuck detection: cars standing still for more than STUCK_SECONDS.
      // Inactive cars (parked in the hidden pool) are not stuck; clear them.
      const now = MOTION.elapsed;
      for (const c of cars) {
        if (!c.active) { stillSince.delete(c); continue; }
        if (c.speed < 0.2) {
          const started = stillSince.get(c);
          const stillFor = started === undefined ? 0 : now - started;
          if (started === undefined) stillSince.set(c, now);
          if (stillFor > STUCK_SECONDS && !stuckLog.includes(c)) {
            stuckLog.push(c);
            stats.stuck++;
            console.warn('[cars] stuck > 60s:', c.edge.id, 'dist', c.dist.toFixed(1),
              'pos', c.x.toFixed(1), c.z.toFixed(1));
          }
        } else {
          stillSince.delete(c);
        }
      }
    }
  };

  group.userData.setSignals = (s) => { signalsRef = s; };
  group.userData.setParkedQuery = (fn) => { parkedQuery = fn; };
  group.userData.getStats = () => getStats();
  // Read-only list for lighting/nightGlow.js (positions, heading, braking flag).
  group.userData.cars = cars;

  return group;
}
// src/traffic/cars.js — cars driving the lane graph (step 4b part 1).
// No signals yet. Cars follow edges via getNext(edge), pick a random next
// edge with the seeded rand, speed 8-12 m/s on the MOTION clock, spawn on
// random edges at least 20 m apart, keep 6+ m behind the car ahead. Headlights
// and taillights are emissive meshes tied to the night factor.

import * as THREE from 'three';
import { buildGraph } from './graph.js';
import {
  carGeo, vanGeo, busGeo,
  headlightGeo, taillightGeo,
  sizeOf,
} from './carModels.js';
import { CITY, rand } from '../config.js';
import { MOTION, DELTA, STATE } from '../state/index.js';
import { nightFactors } from '../lighting/night.js';

const MAX_CARS = 80;
const FOLLOW_GAP = 6;      // m surface-to-surface behind the car ahead
const SPAWN_MIN_GAP = 20;  // m between spawn points
const MIN_SPEED = 8, MAX_SPEED = 12;

const TYPES = ['car', 'van', 'bus'];
const TYPE_CHANCE = [0.7, 0.2, 0.1];

const up = new THREE.Vector3(0, 1, 0);
const matrix = new THREE.Matrix4();
const quat = new THREE.Quaternion();
const pos = new THREE.Vector3();
const color = new THREE.Color();
const one = new THREE.Vector3(1, 1, 1);
const nightOut = { windowFactor: 0, lampFactor: 0 };

function pickType() {
  const r = rand();
  let acc = 0;
  for (let i = 0; i < TYPES.length; i++) {
    acc += TYPE_CHANCE[i];
    if (r < acc) return TYPES[i];
  }
  return TYPES[TYPES.length - 1];
}

const PALETTE = [0x2a3b4c, 0x6b5b4a, 0x8a8a92, 0xc4c4c4, 0x4a5a6a, 0x7a4a4a];
function pickColor() { return PALETTE[Math.floor(rand() * PALETTE.length)]; }

export function createCars() {
  const graph = buildGraph();
  const { edges, getNext } = graph;

  // ---- per-edge geometry: points + arc lengths ----
  const edgeData = new Map();
  for (const e of edges) {
    const raw = graph.edgePoints(e, 10);
    const pts = raw.map((p) => ({ x: p.x, z: p.z }));
    const segs = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      segs.push(d);
      total += d;
    }
    edgeData.set(e, { pts, segs, total });
  }

  function pointAt(e, dist) {
    const d = edgeData.get(e);
    if (dist <= 0) return d.pts[0];
    if (dist >= d.total) return d.pts[d.pts.length - 1];
    let acc = 0;
    for (let i = 0; i < d.segs.length; i++) {
      if (acc + d.segs[i] >= dist) {
        const t = (dist - acc) / d.segs[i];
        const p0 = d.pts[i], p1 = d.pts[i + 1];
        return { x: p0.x + (p1.x - p0.x) * t, z: p0.z + (p1.z - p0.z) * t };
      }
      acc += d.segs[i];
    }
    return d.pts[d.pts.length - 1];
  }

  // ---- per-type instanced meshes ----
  const geos = { car: carGeo(), van: vanGeo(), bus: busGeo() };
  const headGeos = { car: headlightGeo('car'), van: headlightGeo('van'), bus: headlightGeo('bus') };
  const tailGeos = { car: taillightGeo('car'), van: taillightGeo('van'), bus: taillightGeo('bus') };

  const bodyMats = {}, headMats = {}, tailMats = {};
  const bodyIMs = {}, headIMs = {}, tailIMs = {};
  const typeCount = { car: 0, van: 0, bus: 0 };

  for (const t of TYPES) {
    bodyMats[t] = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.4, metalness: 0.1 });
    headMats[t] = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6e8, emissiveIntensity: 0, roughness: 0.1, metalness: 0 });
    tailMats[t] = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xff2a1a, emissiveIntensity: 0, roughness: 0.1, metalness: 0 });
    bodyIMs[t] = new THREE.InstancedMesh(geos[t], bodyMats[t], MAX_CARS);
    headIMs[t] = new THREE.InstancedMesh(headGeos[t], headMats[t], MAX_CARS);
    tailIMs[t] = new THREE.InstancedMesh(tailGeos[t], tailMats[t], MAX_CARS);
    for (const im of [bodyIMs[t], headIMs[t], tailIMs[t]]) {
      im.instanceMatrix.needsUpdate = true;
      im.frustumCulled = false;
      im.castShadow = true;
      im.receiveShadow = true;
    }
    if (bodyIMs[t].instanceColor) bodyIMs[t].instanceColor.needsUpdate = true;
  }

  const group = new THREE.Group();
  group.name = 'cars';
  for (const t of TYPES) { group.add(bodyIMs[t]); group.add(headIMs[t]); group.add(tailIMs[t]); }

  // ---- car state ----
  const cars = [];
  const spawnPts = [];

  function trySpawn() {
    const type = pickType();
    const s = sizeOf(type);
    const e = edges[Math.floor(rand() * edges.length)];
    const d = edgeData.get(e);
    const dist = rand() * d.total;
    const p = pointAt(e, dist);
    for (const q of spawnPts) {
      if (Math.hypot(p.x - q.x, p.z - q.z) < SPAWN_MIN_GAP) return false;
    }
    cars.push({
      type, edge: e, dist,
      maxSpeed: MIN_SPEED + rand() * (MAX_SPEED - MIN_SPEED),
      speed: 0, length: s.l, color: pickColor(),
    });
    spawnPts.push(p);
    return true;
  }

  let spawned = 0;
  for (let attempt = 0; attempt < MAX_CARS * 6 && spawned < MAX_CARS; attempt++) {
    if (trySpawn()) spawned++;
  }

  // assign per-type instance indices
  const cursor = { car: 0, van: 0, bus: 0 };
  for (const c of cars) {
    c.instIdx = cursor[c.type]++;
    typeCount[c.type]++;
  }

  console.log('[cars] spawned:', cars.length, '|', JSON.stringify(typeCount));

  // ---- per-frame update ----
  group.userData.update = (dt) => {
    nightFactors(STATE.hour, nightOut);
    const lamp = nightOut.lampFactor;
    for (const t of TYPES) {
      headMats[t].emissiveIntensity = lamp * 3;
      tailMats[t].emissiveIntensity = lamp * 2;
    }

    // car-following: target speed from the car ahead on the same edge
    for (const c of cars) {
      let target = c.maxSpeed;
      let minGap = Infinity;
      for (const o of cars) {
        if (o === c || o.edge !== c.edge || o.dist <= c.dist) continue;
        const gap = o.dist - o.length - c.dist;
        if (gap < minGap) minGap = gap;
      }
      if (minGap < FOLLOW_GAP) {
        target = minGap <= 1 ? 0 : c.maxSpeed * Math.min(1, minGap / FOLLOW_GAP);
      }
      c.speed += (target - c.speed) * Math.min(1, dt * 4);
      if (c.speed < 0) c.speed = 0;
    }

    // advance + render
    for (const c of cars) {
      const d = edgeData.get(c.edge);
      c.dist += c.speed * dt;
      if (c.dist >= d.total) {
        const nexts = getNext(c.edge);
        if (nexts.length === 0) {
          console.warn('[cars] BUG: dead end reached', c.edge.id);
          c.dist = d.total;
          continue;
        }
        c.edge = nexts[Math.floor(rand() * nexts.length)];
        c.dist = 0;
      }
      const frontDist = Math.min(d.total, c.dist);
      const centerDist = Math.max(0, c.dist - c.length / 2);
      const p = pointAt(c.edge, centerDist);
      const front = pointAt(c.edge, frontDist);
      const a = Math.atan2(front.x - p.x, front.z - p.z);
      pos.set(p.x, CITY.roadY, p.z);
      quat.setFromAxisAngle(up, a);
      matrix.compose(pos, quat, one);
      const im = bodyIMs[c.type];
      im.setMatrixAt(c.instIdx, matrix);
      color.setHex(c.color);
      if (im.instanceColor) im.setColorAt(c.instIdx, color);
      headIMs[c.type].setMatrixAt(c.instIdx, matrix);
      tailIMs[c.type].setMatrixAt(c.instIdx, matrix);
    }

    for (const t of TYPES) {
      bodyIMs[t].instanceMatrix.needsUpdate = true;
      if (bodyIMs[t].instanceColor) bodyIMs[t].instanceColor.needsUpdate = true;
      bodyIMs[t].count = typeCount[t];
      headIMs[t].instanceMatrix.needsUpdate = true;
      headIMs[t].count = typeCount[t];
      tailIMs[t].instanceMatrix.needsUpdate = true;
      tailIMs[t].count = typeCount[t];
    }

    // verification: no car off lane, no two cars within 3 m
    let close = 0;
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i], b = cars[j];
        const pa = pointAt(a.edge, Math.min(edgeData.get(a.edge).total, a.dist));
        const pb = pointAt(b.edge, Math.min(edgeData.get(b.edge).total, b.dist));
        if (Math.hypot(pa.x - pb.x, pa.z - pb.z) < 3) close++;
      }
    }
    if (close > 0) console.warn('[cars] too close:', close);
  };

  return group;
}

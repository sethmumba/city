// src/scene/cameraGuard.js — stops the camera inside walls.
//
// Input: a plain footprint array [centreX, centreZ, halfSize, topY] (buildings.js
// exports it; stalls append theirs). A 96 m grid maps cells to footprints so each
// test touches a handful of boxes. No allocation per frame.
//
// Call update(camera, controls) right AFTER controls.update(). It tests the camera
// position AND controls.target against the footprints grown by PAD. When either is
// inside, it finds the furthest safe point on the line from the last valid spot to
// the new one (8-step bisection) and moves there: a hard scroll into a wall simply
// stops at the wall, with no snap teleport because the stop point moves smoothly.
// The target is also kept inside the city area.
import * as THREE from 'three';
import { CITY } from '../config.js';

const CELL = 96;
const PAD = 1.5;
const MIN_TOP = 1.5;      // ground-level slabs never block
const STEPS = 8;          // bisection steps (1/256 of the gap)

const boxes = [];
const grid = new Map();
let origin = 0;
let built = false;

const cellIndex = (v) => Math.floor((v - origin) / CELL);

export function buildCameraGuard(footprints) {
  boxes.length = 0;
  grid.clear();
  origin = -CITY.plain / 2;
  for (const f of footprints) {
    const [x, z, half, top] = f;
    if (!(top > MIN_TOP)) continue;          // flat or below the camera-guard floor
    const i = boxes.length;
    boxes.push({ x, z, half, top });
    const k = cellIndex(x) + ',' + cellIndex(z);
    let list = grid.get(k);
    if (!list) { list = []; grid.set(k, list); }
    list.push(i);
  }
  built = true;
  return boxes.length;
}

/** True when (x, y, z) is inside a footprint grown by PAD. No allocations. */
export function pointInside(x, y, z) {
  if (!built) return false;
  const cx = cellIndex(x), cz = cellIndex(z);
  for (let ix = cx - 1; ix <= cx + 1; ix++) {
    for (let iz = cz - 1; iz <= cz + 1; iz++) {
      const list = grid.get(ix + ',' + iz);
      if (!list) continue;
      for (let k = 0; k < list.length; k++) {
        const b = boxes[list[k]];
        if (y > b.top + PAD) continue;
        if (x < b.x - b.half - PAD || x > b.x + b.half + PAD) continue;
        if (z < b.z - b.half - PAD || z > b.z + b.half + PAD) continue;
        return true;
      }
    }
  }
  return false;
}

const lastPos = new THREE.Vector3();
const lastTarget = new THREE.Vector3();
const bound = CITY.halfCity + 60;
let primed = false;

function clampTarget(t) {
  if (t.x < -bound) t.x = -bound; else if (t.x > bound) t.x = bound;
  if (t.z < -bound) t.z = -bound; else if (t.z > bound) t.z = bound;
  if (t.y < 0) t.y = 0;
}

/**
 * Furthest safe point on the segment safe -> bad, written into `out`.
 * safe is known good, bad is known bad, so the result is inside the wall-free space.
 */
function closestSafe(safe, bad, out) {
  let lo = 0, hi = 1;                        // f(lo) safe, f(hi) bad
  for (let i = 0; i < STEPS; i++) {
    const mid = (lo + hi) * 0.5;
    out.copy(safe).lerp(bad, mid);
    if (pointInside(out.x, out.y, out.z)) hi = mid; else lo = mid;
  }
  return out.copy(safe).lerp(bad, lo);
}

const _safe = new THREE.Vector3();

/** Create the guard from a footprint array; call update() each frame. */
export function createCameraGuard(footprints) {
  const count = buildCameraGuard(footprints);
  console.log('[cameraGuard] footprints:', count);

  function update(camera, controls) {
    const t = controls.target;
    clampTarget(t);

    if (!primed) {
      lastPos.copy(camera.position);
      lastTarget.copy(t);
      primed = true;
      return;
    }

    const posBad = pointInside(camera.position.x, camera.position.y, camera.position.z);
    const tgtBad = pointInside(t.x, t.y, t.z);

    if (posBad) {
      closestSafe(lastPos, camera.position, _safe);
      camera.position.copy(_safe);
      lastPos.copy(_safe);                 // anchor advances to the wall, never inside
    } else {
      lastPos.copy(camera.position);
    }

    if (tgtBad) {
      closestSafe(lastTarget, t, _safe);
      t.copy(_safe);
      lastTarget.copy(_safe);
    } else {
      lastTarget.copy(t);
    }

    clampTarget(t);
  }

  return { update, pointInside, reset: () => { primed = false; } };
}

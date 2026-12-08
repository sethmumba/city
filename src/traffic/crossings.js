// src/traffic/crossings.js — shared zebra-crossing state between people and cars.
// People register which crossing they occupy; cars stop before the stop line while
// any pedestrian is on that crossing (even on green). Also holds a reusable car
// position snapshot so people can check "no moving car within 12 m" with no
// per-frame allocation.
import { MOTION } from '../state/index.js';

const busy = new Map();      // `${ix}|${axis}` -> expiry MOTION.elapsed
const carX = [];             // reusable snapshot buffers
const carZ = [];
const carV = [];
const carAxis = [];
let carCount = 0;

export function setCrossingBusy(ix, axis, seconds = 3) {
  busy.set(`${ix}|${axis}`, MOTION.elapsed + seconds);
}

export function isCrossingBusy(ix, axis) {
  const key = `${ix}|${axis}`;
  const t = busy.get(key);
  if (t === undefined) return false;
  if (t < MOTION.elapsed) { busy.delete(key); return false; }
  return true;
}

// Cars publish their positions once per frame into these buffers.
// car.edge.dir is 'N'|'S' (axis 'ns') or 'E'|'W' (axis 'ew').
export function publishCars(cars) {
  let n = 0;
  for (const c of cars) {
    if (!c.active) continue;
    carX[n] = c.x; carZ[n] = c.z; carV[n] = c.speed;
    const d = c.edge && c.edge.dir;
    carAxis[n] = (d === 'N' || d === 'S') ? 'ns' : 'ew';
    n++;
  }
  carCount = n;
}

// Distance from (x,z) to the nearest MOVING car (speed > 0.5 m/s) travelling on
// `axis`. Cars on the other axis are ignored: they pass beside the zebra, not
// across it, so they cannot hit a crosser. Stopped queues cannot either.
// With no axis, every moving car counts.
export function nearestCarDistance(x, z, axis = null) {
  let best = Infinity;
  for (let i = 0; i < carCount; i++) {
    if (carV[i] <= 0.5) continue;
    if (axis && carAxis[i] !== axis) continue;
    const dx = carX[i] - x, dz = carZ[i] - z;
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return best === Infinity ? best : Math.sqrt(best);
}

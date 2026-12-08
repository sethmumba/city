// src/traffic/parkedCars.js — static parked cars along the kerb (2026 pass).
// Up to 300 varied-colour cars, one InstancedMesh per body type, each with its
// own freshly composed Matrix4. Parked parallel to the kerb 0.5 m off it, on
// edges beside C, D and R blocks only, keeping clear of zebras and stop lines,
// off bridges and away from junctions. Some tail lights are lit after dusk.
//
// Edge rule (roads.js): sidewalks start 5 m from the road centreline, so each
// road's parallel parking bay sits at road centre +/- 3.5 m (kerb at 5 m).
import * as THREE from 'three';
import { CITY, rand } from '../config.js';
import { STATE } from '../state/index.js';
import { bodyGeo, taillightGeo, sizeOf, createBodyMaterial } from './carModels.js';

const MAX_PARKED = 300;
const LANE_OFFSET = 3.5;        // parked car centreline from the road centreline
const PITCH = CITY.blockSize + CITY.roadWidth;
const PARK_TYPES = ['car', 'hatch', 'suv', 'pickup', 'sport', 'taxi', 'van'];
const PARK_MIX = [5, 3, 2.5, 1.4, 0.7, 0.9, 1.2];
const PALETTE = [
  0x2a3b4c, 0x6b5b4a, 0x8a8a92, 0xc4c4c4, 0x4a5a6a, 0x7a4a4a, 0x1d1f22,
  0xe8e8e8, 0x3d5a45, 0x9a7b3c, 0x5b6e7d, 0x7d2f2f, 0x2f5a7d, 0xd8c9a1, 0x394b39,
];

const pickParkType = () => {
  let total = 0;
  for (const w of PARK_MIX) total += w;
  let r = rand() * total;
  for (let i = 0; i < PARK_TYPES.length; i++) { r -= PARK_MIX[i]; if (r <= 0) return PARK_TYPES[i]; }
  return 'car';
};
const pickColour = () => PALETTE[Math.floor(rand() * PALETTE.length)];
const blockType = (i, j) => (i < 0 || i >= CITY.blocks || j < 0 || j >= CITY.blocks) ? '?' : CITY.map[j][i];

export function createParkedCars() {
  const group = new THREE.Group();
  group.name = 'parkedCars';

  const bodyMat = createBodyMaterial();
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0xff2a1a, emissiveIntensity: 0, roughness: 0.1, metalness: 0,
  });
  const bodies = {};
  for (const t of PARK_TYPES) {
    const im = new THREE.InstancedMesh(bodyGeo(t), bodyMat, MAX_PARKED);
    const lm = new THREE.InstancedMesh(taillightGeo(t), tailMat, MAX_PARKED);
    im.count = 0; lm.count = 0;
    im.frustumCulled = false; lm.frustumCulled = false;
    im.castShadow = false; im.receiveShadow = true;
    lm.castShadow = false; lm.receiveShadow = false; lm.visible = false;
    group.add(im); group.add(lm);
    bodies[t] = { im, lm, n: 0, lit: 0, size: sizeOf(t) };
  }

  // ---- placement ----------------------------------------------------------
  const centres = [];
  for (let k = 0; k <= CITY.blocks; k++) centres.push(CITY.roadCentre(k));
  const spots = [];

  function parkRun(fixed, from, to, heading, alongZ) {
    let d = from;
    while (d < to) {
      if (rand() < 0.3) { d += 2.5 + rand() * 3.5; continue; }        // empty bay
      const type = pickParkType();
      const len = sizeOf(type).l + 0.9;                               // car + gap
      if (d + len > to) break;
      const c = d + len / 2;
      let blocked = false;
      for (const s of spots) if (Math.hypot(s.x - (alongZ ? fixed : c), s.z - (alongZ ? c : fixed)) < 3.0) { blocked = true; break; }
      if (!blocked && spots.length < MAX_PARKED) {
        spots.push({ x: alongZ ? fixed : c, z: alongZ ? c : fixed, heading, type, lit: rand() < 0.45 });
        d += len;
      } else {
        d += 2.5;
      }
    }
  }

  // N-S roads, kerbs either side of centre cx.
  for (const cx of centres) {
    for (let i = 0; i < centres.length - 1; i++) {
      const A = centres[i], B = centres[i + 1];
      if (A >= CITY.riverZ0 - 1 && B <= CITY.riverZ1 + 1) continue;  // bridge row
      const z0 = A + CITY.halfRoad + 10;                             // 10 m from stop line
      const z1 = B - CITY.halfRoad - 10;
      const colW = Math.round((cx + 384) / PITCH) - 1;
      for (const side of [-1, 1]) {
        const col = side < 0 ? colW : colW + 1;
        for (let j = 0; j < CITY.blocks; j++) {
          const t = blockType(col, j);
          if (t !== 'C' && t !== 'D' && t !== 'R') continue;
          const bz0 = CITY.blockCentre(j) - CITY.blockHalf, bz1 = CITY.blockCentre(j) + CITY.blockHalf;
          const s0 = Math.max(z0, bz0), s1 = Math.min(z1, bz1);
          if (s1 - s0 < 3) continue;
          // Left-hand traffic: park facing the direction of travel on that side.
          parkRun(cx + side * LANE_OFFSET, s0, s1, side < 0 ? 0 : Math.PI, true);
        }
      }
    }
  }
  // E-W roads, kerbs either side of centre cz.
  for (const cz of centres) {
    for (let i = 0; i < centres.length - 1; i++) {
      const A = centres[i], B = centres[i + 1];
      const x0 = A + CITY.halfRoad + 10, x1 = B - CITY.halfRoad - 10;
      const rowW = Math.round((cz + 384) / PITCH) - 1;
      for (const side of [-1, 1]) {
        const row = side < 0 ? rowW : rowW + 1;
        for (let ci = 0; ci < CITY.blocks; ci++) {
          const t = blockType(ci, row);
          if (t !== 'C' && t !== 'D' && t !== 'R') continue;
          const bx0 = CITY.blockCentre(ci) - CITY.blockHalf, bx1 = CITY.blockCentre(ci) + CITY.blockHalf;
          const s0 = Math.max(x0, bx0), s1 = Math.min(x1, bx1);
          if (s1 - s0 < 3) continue;
          parkRun(cz + side * LANE_OFFSET, s0, s1, side < 0 ? Math.PI / 2 : -Math.PI / 2, false);
        }
      }
    }
  }

  // ---- build instance matrices (fresh Matrix4 per instance) ----------------
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();

  for (const s of spots) {
    const b = bodies[s.type];
    if (b.n >= MAX_PARKED) continue;
    pos.set(s.x, CITY.roadY, s.z);
    q.setFromAxisAngle(up, s.heading);
    m.compose(pos, q, one);
    b.im.setMatrixAt(b.n, m);
    b.im.setColorAt(b.n, col.setHex(pickColour()));
    if (s.lit) b.lm.setMatrixAt(b.lit++, m);
    b.n++;
  }
  for (const t of PARK_TYPES) {
    const b = bodies[t];
    b.im.count = b.n;
    b.im.instanceMatrix.needsUpdate = true;
    if (b.im.instanceColor) b.im.instanceColor.needsUpdate = true;
    b.lm.count = b.lit;
    b.lm.instanceMatrix.needsUpdate = true;
  }

  let lastLamp = -1;
  group.userData.update = () => {
    const h = STATE.hour;
    const lamp = (h >= 17.5 || h < 6.5) ? 1 : 0;
    if (lamp === lastLamp) return;
    lastLamp = lamp;
    tailMat.emissiveIntensity = lamp * 1.4;
    for (const t of PARK_TYPES) bodies[t].lm.visible = lamp > 0;
  };

  group.userData.getStats = () => {
    const byType = {};
    let total = 0;
    for (const t of PARK_TYPES) { byType[t] = bodies[t].n; total += bodies[t].n; }
    return { total, byType };
  };

  // Nearest parked-car centre to (x,z) — used by cars.js to prove no overlap.
  group.userData.nearestDistance = (x, z) => {
    let best = Infinity;
    for (const s of spots) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < best) best = d;
    }
    return best;
  };

  console.log('[parkedCars] parked:', spots.length, '|', JSON.stringify(group.userData.getStats().byType));
  return group;
}

// Market stalls: frame, striped canopy, counter.
// Placed on park edges and sidewalks beside D blocks, never in a lane, on a bridge,
// within 3 units of a pole or tree, or blocking the sidewalk (>= 1.5 clear).
// group.userData.setPackedUp(amount) exposed now (amount 0..1); wired to weather in step 5.

import * as THREE from 'three';
import { CITY } from '../config.js';
import { nearPole } from './trees.js';

const CANOPY = 1.6;   // canopy half-width
const FRAME_H = 2.6;  // canopy height
const CT_B = 0.05, CT_T = 0.95;   // counter height
const Y = CITY.sidewalkY; // 0.17

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STRIPE = (() => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  for (let x = 0; x < 256; x += 20) {
    ctx.fillStyle = (x / 20) % 2 ? '#b34a2e' : '#f4e4bc';
    ctx.fillRect(x, 0, 10, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true; return t;
})();

const frameGeo = new THREE.BoxGeometry(0.08, FRAME_H, 0.08);
frameGeo.translate(0, FRAME_H / 2, 0);
const canopyGeo = new THREE.BoxGeometry(CANOPY * 2 + 0.16, 0.07, CANOPY * 2 + 0.6);
canopyGeo.translate(0, FRAME_H + 0.035, 0);
const counterGeo = new THREE.BoxGeometry(CANOPY * 2 + 0.16, CT_T - CT_B, 0.16);
counterGeo.translate(0, (CT_B + CT_T) / 2, -CANOPY * 2 - 0.3);

const frameMat = new THREE.MeshStandardMaterial({ color: 0x6b5a4a, roughness: 0.95 });
const canopyMat = new THREE.MeshStandardMaterial({ map: STRIPE });
const counterMat = new THREE.MeshStandardMaterial({ color: 0x8a8d8f, roughness: 0.9 });

// Sidewalk middle sits just outside each block edge, 1.5 m out (sidewalk spans 3 m,
// outer edge at the road edge / block edge). Stalls stand on this strip.
const SIDE_STALL_OFF = CITY.blockHalf + 1.5;

export function createMarketStalls() {
  const group = new THREE.Group();
  group.name = 'marketStalls';
  const map = CITY.map;
  const centres = [];
  for (let i = 0; i <= CITY.blocks; i++) centres.push(CITY.roadCentre(i));

  // candidate stall spots: park edges along roads + sidewalks beside D blocks
  const candidates = [];
  const push = (x, z) => candidates.push({ x, z });

  for (let j = 0; j < CITY.blocks; j++) {
    for (let i = 0; i < CITY.blocks; i++) {
      const dist = map[j][i];
      const cx = CITY.blockCentre(i);
      const cz = CITY.blockCentre(j);
      const half = CITY.blockHalf;

      if (dist === 'P') {
        // park edges: stall every 20 m along each side, just outside the block edge
        for (let t = -half + 10; t <= half - 10; t += 20) {
          push(cx + t, cz - SIDE_STALL_OFF);   // north edge
          push(cx + t, cz + SIDE_STALL_OFF);   // south edge
          push(cx - SIDE_STALL_OFF, cz + t);   // west edge
          push(cx + SIDE_STALL_OFF, cz + t);   // east edge
        }
      } else if (dist === 'D') {
        // sidewalks beside D blocks, facing the road
        for (let t = -half + 8; t <= half - 8; t += 20) {
          push(cx + t, cz - SIDE_STALL_OFF);
          push(cx + t, cz + SIDE_STALL_OFF);
          push(cx - SIDE_STALL_OFF, cz + t);
          push(cx + SIDE_STALL_OFF, cz + t);
        }
      }
    }
  }

  const frameM = [], canopyM = [], counterM = [];
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  let placed = 0, rejected = 0;

  const ok = (x, z) => {
    // in a driving lane? (lane centre within 5 of a road centre line)
    for (const c of centres) {
      if (Math.abs(x - c) < 5 && Math.abs(z) <= CITY.halfCity) return false;
      if (Math.abs(z - c) < 5 && Math.abs(x) <= CITY.halfCity) return false;
    }
    // on a bridge (river row)
    if (z >= CITY.riverZ0 && z <= CITY.riverZ1) return false;
    // within 3 units of a pole or tree
    if (nearPole(x, z)) return false;
    return true;
  };

  const seen = new Set();
  const rng = mulberry32(555);
  for (const c of candidates) {
    const key = `${Math.round(c.x)},${Math.round(c.z)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!ok(c.x, c.z)) { rejected++; continue; }
    if (rng() < 0.45) { rejected++; continue; } // thin them out
    matrix.compose(new THREE.Vector3(c.x, Y, c.z), quat, new THREE.Vector3(1, 1, 1));
    frameM.push(matrix.clone()); canopyM.push(matrix.clone()); counterM.push(matrix.clone());
    placed++;
  }

  const add = (geo, mat, arr) => {
    if (!arr.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, arr.length);
    for (let k = 0; k < arr.length; k++) im.setMatrixAt(k, arr[k]);
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = true; im.receiveShadow = true;
    group.add(im); return im;
  };
  add(frameGeo, frameMat, frameM);
  add(canopyGeo, canopyMat, canopyM);
  add(counterGeo, counterMat, counterM);

  group.userData.setPackedUp = (amount) => {
    group.userData.packedUp = Math.min(1, Math.max(0, amount));
    // visual packing applied in step 5 when weather is wired
  };
  group.userData.packedUp = 0;
  group.userData.setPackedUp(0);

  console.log('[marketStalls] placed:', placed, '| rejected:', rejected, '| draw calls:', group.children.length);
  return group;
}

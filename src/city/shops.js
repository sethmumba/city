// Shops: ground floor of C and D buildings on street-facing faces.
// Each shop: display window, door, striped awning, CanvasTexture sign, grey shutter.
// Open 07:00-20:00; closed = shutter down; open after dusk = warm window glow.
// group.userData.setOpen(factor, nightFactor) drives shutter + glow. No PointLight.
// Instanced, no instance scaling, one fresh matrix per instance.

import * as THREE from 'three';
import { CITY } from '../config.js';

const BACK = 38;           // building face from block centre (2 m back from sidewalk)
const OFF = 0.12;          // shop sits just outside the wall (>= 0.1)
const AWN_DEPTH = 1.0;     // awning depth from wall (<= 1.2)
const AWN_B = 2.7, AWN_T = 3.0; // awning stays above 2.6 high
const W = 4.0;             // shop width along facade
const WIN_B = 0.8, WIN_T = 2.5;   // display window
const DOOR_T = 2.2;
const SIGN_B = 3.05, SIGN_T = 3.55;

const FACES = [
  { nx: -1, nz: 0, ax: 'z' }, // west face
  { nx: 1,  nz: 0, ax: 'z' }, // east face
  { nx: 0,  nz: -1, ax: 'x' }, // north face
  { nx: 0,  nz: 1,  ax: 'x' }, // south face
];

const NAMES = ['Bakery & Co', 'Market Fresh', 'Corner Books', 'City Hardware'];

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(name, strip) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = strip ? '#6b5a4a' : '#222';
  ctx.fillRect(0, 0, 512, 128);
  if (strip) {
    for (let x = 0; x < 512; x += 24) {
      ctx.fillStyle = (x / 24) % 2 ? '#c9a227' : '#f5e6c8';
      ctx.fillRect(x, 0, 12, 128);
    }
  } else {
    ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, 508, 124);
    ctx.fillStyle = '#f5e6c8'; ctx.font = 'bold 40px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(name, 256, 84);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
  return t;
}

const signTex = NAMES.map((n) => makeCanvas(n, false));
const awningTex = makeCanvas('', true);

// local geometries facing +Z, origin at wall centre, outward = +z.
// Parts are offset along local x so window, door, sign don't overlap.
const winGeo = new THREE.BoxGeometry(2.6, WIN_T - WIN_B, 0.18);
winGeo.translate(-0.7, (WIN_B + WIN_T) / 2, OFF + 0.09);
const shutGeo = new THREE.BoxGeometry(2.6, WIN_T - WIN_B, 0.18);
shutGeo.translate(-0.7, (WIN_B + WIN_T) / 2, OFF + 0.09);
const doorGeo = new THREE.BoxGeometry(0.9, DOOR_T, 0.14);
doorGeo.translate(1.45, DOOR_T / 2, OFF + 0.07);
const awnGeo = new THREE.BoxGeometry(W + 1.2, AWN_T - AWN_B, AWN_DEPTH);
awnGeo.translate(0, (AWN_B + AWN_T) / 2, OFF + AWN_DEPTH / 2);
const signGeo = new THREE.BoxGeometry(1.9, SIGN_T - SIGN_B, 0.12);
signGeo.translate(1.45, (SIGN_B + SIGN_T) / 2, OFF + 0.06);

const winMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffd8a0, emissiveIntensity: 0 });
const shutMat = new THREE.MeshStandardMaterial({ color: 0x8a8a8a, transparent: true, opacity: 1 });
const doorMat = new THREE.MeshStandardMaterial({ color: 0x5c4a3a, roughness: 0.9 });

export function createShops() {
  const group = new THREE.Group();
  group.name = 'shops';
  const map = CITY.map;
  const winM = [], shutM = [], doorM = [], awnM = [];
  const signM = signTex.map(() => []);
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  let placed = 0;
  let inLane = 0;

  for (let j = 0; j < CITY.blocks; j++) {
    for (let i = 0; i < CITY.blocks; i++) {
      const dist = map[j][i];
      if (dist !== 'C' && dist !== 'D') continue;
      const cx = CITY.blockCentre(i);
      const cz = CITY.blockCentre(j);
      for (const f of FACES) {
        const alongs = f.ax === 'z' ? [cz - 26, cz, cz + 26] : [cx - 26, cx, cx + 26];
        for (const al of alongs) {
          const px = f.ax === 'z' ? cx : al;
          const pz = f.ax === 'z' ? al : cz;
          const wx = px + f.nx * BACK;
          const wz = pz + f.nz * BACK;
          // lane check: shop must not be in a driving lane
          let lane = false;
          for (const c of [CITY.roadCentre(0), CITY.roadCentre(1), CITY.roadCentre(2), CITY.roadCentre(3), CITY.roadCentre(4), CITY.roadCentre(5), CITY.roadCentre(6), CITY.roadCentre(7), CITY.roadCentre(8)]) {
            if (Math.abs(wx - c) < 5 && Math.abs(wz) <= CITY.halfCity) lane = true;
            if (Math.abs(wz - c) < 5 && Math.abs(wx) <= CITY.halfCity) lane = true;
          }
          if (lane) { inLane++; continue; }

          const yaw = Math.atan2(f.nx, f.nz);
          quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
          matrix.compose(new THREE.Vector3(wx, 0, wz), quat, new THREE.Vector3(1, 1, 1));
          winM.push(matrix.clone()); shutM.push(matrix.clone()); doorM.push(matrix.clone()); awnM.push(matrix.clone());
          signM[placed % signTex.length].push(matrix.clone());
          placed++;
        }
      }
    }
  }

  const add = (geo, mat, arr) => {
    if (!arr.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, arr.length);
    for (let k = 0; k < arr.length; k++) im.setMatrixAt(k, arr[k]);
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = true; im.receiveShadow = true;
    group.add(im);
    return im;
  };
  const winIM = add(winGeo, winMat, winM);
  const shutIM = add(shutGeo, shutMat, shutM);
  const doorIM = add(doorGeo, doorMat, doorM);
  const awnIM = add(awnGeo, new THREE.MeshStandardMaterial({ map: awningTex }), awnM);
  const signIMs = signM.map((arr, k) => add(signGeo, new THREE.MeshStandardMaterial({ map: signTex[k] }), arr));

  // setOpen(factor, nightFactor): factor 1=open 07-20, 0=closed; nightFactor from night.js.
  group.userData.setOpen = (factor, nightFactor) => {
    const f = Math.min(1, Math.max(0, factor));
    const n = Math.min(1, Math.max(0, nightFactor));
    winMat.emissiveIntensity = f * n * 1.4;
    shutMat.opacity = 1 - f;
    shutMat.needsUpdate = true;
  };
  group.userData.setOpen(1, 0);

  console.log('[shops] placed:', placed, '| draw calls:', group.children.length, '| inLane (should be 0):', inLane);
  return group;
}

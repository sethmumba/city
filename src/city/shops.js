// Shops: ground floor of C and D buildings on street-facing faces - realism pass.
// Each shop: framed display window showing a lit interior, door with glass inset,
// sloped striped awning with scalloped valance, lettered sign, roller shutter.
// Open 07:00-20:00; closed = shutter down; open after dusk = warm window and sign glow.
// group.userData.setOpen(factor, nightFactor) drives shutter + glow. No PointLight.
//
// Same exports, placement rules and userData as before (createShops, setOpen).
//
// What changed:
//  * Display windows show a painted interior (shelves, goods, counter, ceiling lamps)
//    that also drives the night glow, so lit shops look occupied instead of flat yellow.
//  * The shutter is a corrugated roller shutter that rolls up and down with `factor`
//    (the old one just faded in and out with transparency).
//  * Window frames with mullions, sill, door frame, glass inset, handle and step, shutter
//    housing, pilasters, riser panel, sign frame.
//  * Awning is sloped with a scalloped valance and cloth-textured stripes; still above 2.6 m.
//  * Four shop types, each with its own interior, sign colours and awning colours.
//  * 14 draw calls for all shops (was 8): 1 body, 1 shutter, and window, sign and awning
//    for each of the 4 shop types.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY } from '../config.js';

const BACK = 38;           // building face from block centre (2 m back from sidewalk)
const OFF = 0.12;          // shop sits just outside the wall (>= 0.1)
const AWN_DEPTH = 1.0;     // awning depth from wall (<= 1.2)
const AWN_WALL_Y = 3.0;    // awning top edge at the wall
const AWN_FRONT_Y = 2.8;   // awning top edge at the front (valance hangs below, min ~2.64)
const W = 4.0;             // shop width along facade
const WIN_B = 0.8, WIN_T = 2.5;   // display window
const DOOR_T = 2.2;
const SIGN_Y = 3.3;
const WIN_X = -0.7, DOOR_X = 1.45;

const FACES = [
  { nx: -1, nz: 0, ax: 'z' }, // west face
  { nx: 1,  nz: 0, ax: 'z' }, // east face
  { nx: 0,  nz: -1, ax: 'x' }, // north face
  { nx: 0,  nz: 1,  ax: 'x' }, // south face
];

const NAMES = ['Bakery & Co', 'Market Fresh', 'Corner Books', 'City Hardware'];
const SIGN_BG = ['#4a2a1c', '#1f3a2a', '#1d2c4a', '#2f2f2f'];
const AWN_PAL = [['#b34a2e', '#f4e4bc'], ['#2f6b4a', '#f1ecd6'], ['#2c4f8a', '#f2efe4'], ['#7a2f3f', '#efe2cf']];
const WALL_COL = ['#7a5a3c', '#4f6b3c', '#5a3a2a', '#4a4f55'];

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- textures
function tex(canvas, srgb = true) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

function makeSign(name, bg) {
  const c = mk(1152, 256);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 1152, 256);
  ctx.strokeStyle = '#c9a227'; ctx.lineWidth = 8; ctx.strokeRect(10, 10, 1132, 236);
  ctx.strokeStyle = 'rgba(201,162,39,0.5)'; ctx.lineWidth = 3; ctx.strokeRect(26, 26, 1100, 204);
  let size = 120;
  ctx.font = `bold ${size}px Georgia, serif`;
  while (ctx.measureText(name).width > 980 && size > 40) { size -= 4; ctx.font = `bold ${size}px Georgia, serif`; }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillText(name, 580, 136);   // drop shadow
  ctx.fillStyle = '#f5e6c8'; ctx.fillText(name, 576, 132);
  return tex(c);
}

function makeAwning([a, b]) {
  const c = mk(512, 128);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(7712);       // seeded so the city is identical after every reload
  for (let i = 0; i < 16; i++) { ctx.fillStyle = i % 2 ? b : a; ctx.fillRect(i * 32, 0, 32, 128); }
  ctx.fillStyle = 'rgba(0,0,0,0.05)';
  for (let y = 0; y < 128; y += 4) ctx.fillRect(0, y, 512, 1);        // cloth weave
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(rnd() * 512, rnd() * 128, 2, 2);
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function makeShutter() {
  const c = mk(64, 256);
  const ctx = c.getContext('2d');
  for (let y = 0; y < 256; y += 16) {
    const g = ctx.createLinearGradient(0, y, 0, y + 16);
    g.addColorStop(0, '#b5b8ba'); g.addColorStop(0.55, '#8d9092'); g.addColorStop(1, '#5d6062');
    ctx.fillStyle = g; ctx.fillRect(0, y, 64, 16);
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Painted shop interior (320x200). Used as both map and emissiveMap.
function makeInterior(type) {
  const c = mk(320, 200);
  const ctx = c.getContext('2d');
  const r = mulberry32(3301); // seeded interior detail
  ctx.fillStyle = WALL_COL[type]; ctx.fillRect(0, 0, 320, 200);
  ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(0, 150, 320, 50);          // floor
  for (let s = 0; s < 3; s++) {
    const y = 55 + s * 40;
    ctx.fillStyle = '#2a2018'; ctx.fillRect(14, y, 292, 4);                    // shelf
    for (let x = 20; x < 296; x += 16 + Math.floor(r() * 10)) {
      const h = 14 + r() * 16;
      if (type === 0) {                                                       // bakery: loaves, cakes
        ctx.fillStyle = ['#c98b3a', '#a8672a', '#e0b060', '#f0d9b0'][Math.floor(r() * 4)];
        ctx.beginPath(); ctx.ellipse(x + 6, y - 7, 9, 7, 0, 0, Math.PI * 2); ctx.fill();
      } else if (type === 1) {                                                // market: fruit and veg
        ctx.fillStyle = ['#c0392b', '#e67e22', '#8fbf3a', '#f2d04a', '#6f9a3a'][Math.floor(r() * 5)];
        ctx.beginPath(); ctx.arc(x + 6, y - 7, 6 + r() * 2, 0, Math.PI * 2); ctx.fill();
      } else if (type === 2) {                                                // books
        ctx.fillStyle = ['#7a2f3f', '#2c4f8a', '#2f6b4a', '#c9a227', '#5a3a6a', '#d8d0c0'][Math.floor(r() * 6)];
        ctx.fillRect(x, y - h, 9 + r() * 4, h);
      } else {                                                                // hardware: boxes and tools
        ctx.fillStyle = ['#b03a2e', '#2c5f8a', '#d0a020', '#8a8d8f', '#3a3d3f'][Math.floor(r() * 5)];
        ctx.fillRect(x, y - h * 0.8, 12 + r() * 6, h * 0.8);
      }
    }
  }
  ctx.fillStyle = '#8a6a44'; ctx.fillRect(25, 150, 270, 26);                    // counter
  ctx.fillStyle = '#b08a5a'; ctx.fillRect(25, 150, 270, 4);
  for (const x of [60, 160, 260]) {                                              // ceiling lamps
    const g = ctx.createRadialGradient(x, 6, 2, x, 6, 55);
    g.addColorStop(0, 'rgba(255,244,205,1)'); g.addColorStop(1, 'rgba(255,244,205,0)');
    ctx.fillStyle = g; ctx.fillRect(x - 55, 0, 110, 70);
  }
  return tex(c);
}

const signTex = NAMES.map((n, i) => makeSign(n, SIGN_BG[i]));
const awnTex = AWN_PAL.map(makeAwning);
const interiorTex = NAMES.map((_, i) => makeInterior(i));
const shutterTex = makeShutter();

// ---------------------------------------------------------------- geometry
const gRand = mulberry32(31337);

function part(geometry, hex, x = 0, y = 0, z = 0, jitter = 0) {
  geometry = geometry.clone();
  geometry.translate(x, y, z);
  const n = geometry.attributes.position.count;
  const colors = new Float32Array(n * 3);
  const c = new THREE.Color(hex);
  if (jitter) c.multiplyScalar(1 + (gRand() - 0.5) * 2 * jitter);
  for (let i = 0; i < n; i++) { colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b; }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}
const box = (w, h, d, hex, x, y, z, jit = 0) => part(new THREE.BoxGeometry(w, h, d), hex, x, y, z, jit);

// Local frame: facing +Z, origin at wall centre, outward = +z.
const Z0 = OFF;
const bodyGeo = (() => {
  const dark = 0x3b2f26, wood = 0x5c4a3a, brass = 0xb8963a;
  const p = [];
  // riser panel under the window, pilasters either side, shutter housing above the window
  p.push(box(2.8, 0.8, 0.1, 0x4a3a2c, WIN_X, 0.4, Z0 + 0.05, 0.05));
  p.push(box(0.2, 3.6, 0.14, dark, -2.15, 1.8, Z0 + 0.07));
  p.push(box(0.2, 3.6, 0.14, dark, 2.5, 1.8, Z0 + 0.07));
  p.push(box(2.7, 0.2, 0.26, 0x6a6d70, WIN_X, WIN_T + 0.1, Z0 + 0.13));
  // window frame, mullion, transom, sill
  const wh = WIN_T - WIN_B, wc = (WIN_B + WIN_T) / 2;
  p.push(box(2.6, 0.1, 0.1, wood, WIN_X, WIN_T - 0.05, Z0 + 0.07));
  p.push(box(2.6, 0.1, 0.1, wood, WIN_X, WIN_B + 0.05, Z0 + 0.07));
  p.push(box(0.1, wh, 0.1, wood, WIN_X - 1.25, wc, Z0 + 0.07));
  p.push(box(0.1, wh, 0.1, wood, WIN_X + 1.25, wc, Z0 + 0.07));
  p.push(box(0.05, wh - 0.2, 0.06, wood, WIN_X, wc, Z0 + 0.07));
  p.push(box(2.4, 0.04, 0.06, wood, WIN_X, 2.1, Z0 + 0.07));
  p.push(box(2.8, 0.06, 0.2, 0x8d8a85, WIN_X, WIN_B - 0.03, Z0 + 0.1));
  // door: frame, panel, glass inset, pull handle, step
  p.push(box(0.08, DOOR_T, 0.12, wood, DOOR_X - 0.49, DOOR_T / 2, Z0 + 0.06));
  p.push(box(0.08, DOOR_T, 0.12, wood, DOOR_X + 0.49, DOOR_T / 2, Z0 + 0.06));
  p.push(box(1.06, 0.08, 0.12, wood, DOOR_X, DOOR_T - 0.04, Z0 + 0.06));
  p.push(box(0.85, DOOR_T - 0.1, 0.06, wood, DOOR_X, (DOOR_T - 0.1) / 2, Z0 + 0.05, 0.06));
  p.push(box(0.5, 1.0, 0.07, 0x2a3a44, DOOR_X, 1.5, Z0 + 0.052));
  p.push(part(new THREE.CylinderGeometry(0.02, 0.02, 0.35, 6), brass, DOOR_X + 0.3, 1.05, Z0 + 0.12));
  p.push(box(1.1, 0.05, 0.35, 0x8d8a85, DOOR_X, 0.025, Z0 + 0.17));
  // sign backing
  p.push(box(2.0, 0.56, 0.1, 0x2b2118, DOOR_X, SIGN_Y, Z0 + 0.05));
  return mergeGeometries(p);
})();

// Glass pane showing the interior texture.
const winGeo = new THREE.PlaneGeometry(2.4, 1.5);
winGeo.translate(WIN_X, (WIN_B + WIN_T) / 2, Z0 + 0.04);

// Roller shutter plate (rolls up by clipping its lower part, see shader below).
const shutGeo = new THREE.BoxGeometry(2.6, WIN_T - WIN_B, 0.04);
shutGeo.translate(WIN_X, (WIN_B + WIN_T) / 2, Z0 + 0.2);

// Sign: lettered plane on its backing.
const signGeo = new THREE.PlaneGeometry(1.8, 0.4);
signGeo.translate(DOOR_X, SIGN_Y, Z0 + 0.105);

// Awning: sloped slab + scalloped valance.
const awnGeo = (() => {
  const w = W + 1.2;
  const slope = Math.atan((AWN_WALL_Y - AWN_FRONT_Y) / AWN_DEPTH);
  const slab = new THREE.BoxGeometry(w, 0.03, AWN_DEPTH / Math.cos(slope));
  slab.rotateX(slope);
  slab.translate(0, (AWN_WALL_Y + AWN_FRONT_Y) / 2, Z0 + AWN_DEPTH / 2);

  const n = 10, sh = 0.1, dp = 0.06;
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, -sh);
  for (let i = 0; i < n; i++) {
    const x1 = w / 2 - (i * w) / n, x0 = x1 - w / n;
    s.quadraticCurveTo((x0 + x1) / 2, -sh - dp * 2, x0, -sh);
  }
  s.lineTo(-w / 2, 0);
  const val = new THREE.ShapeGeometry(s, 4);
  const pos = val.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) { uv[i * 2] = (pos.getX(i) + w / 2) / w; uv[i * 2 + 1] = pos.getY(i) + 0.5; }
  val.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  val.translate(0, AWN_FRONT_Y, Z0 + AWN_DEPTH);
  return mergeGeometries([slab, val]);
})();

// ---------------------------------------------------------------- materials
const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.85, metalness: 0.05 });

const winMats = interiorTex.map((t) => new THREE.MeshStandardMaterial({
  map: t, emissiveMap: t, emissive: 0xffd8a0, emissiveIntensity: 0, roughness: 0.12, metalness: 0.0,
}));
const signMats = signTex.map((t) => new THREE.MeshStandardMaterial({
  map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6,
}));
const awnMats = awnTex.map((t) => new THREE.MeshStandardMaterial({ map: t, roughness: 0.9, side: THREE.DoubleSide }));

// Roller shutter: fragments below uCut are discarded, so it rolls up from the bottom.
const shutCut = { value: WIN_B - 0.001 };
const shutMat = new THREE.MeshStandardMaterial({ map: shutterTex, color: 0xffffff, roughness: 0.55, metalness: 0.5 });
shutMat.onBeforeCompile = (shader) => {
  shader.uniforms.uCut = shutCut;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying float vLocalY;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocalY = position.y;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vLocalY;\nuniform float uCut;')
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (vLocalY < uCut) discard;');
};

export function createShops() {
  const group = new THREE.Group();
  group.name = 'shops';
  const map = CITY.map;
  const bodyM = [], bodyC = [], shutM = [];
  const winM = NAMES.map(() => []), signM = NAMES.map(() => []), awnM = NAMES.map(() => []);
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const rng = mulberry32(4242);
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
          const type = placed % NAMES.length;
          bodyM.push(matrix.clone()); shutM.push(matrix.clone());
          bodyC.push(new THREE.Color().setScalar(0.9 + rng() * 0.18));
          winM[type].push(matrix.clone());
          signM[type].push(matrix.clone());
          awnM[type].push(matrix.clone());
          placed++;
        }
      }
    }
  }

  const add = (geo, mat, arr, colors = null, cast = true) => {
    if (!arr.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, arr.length);
    for (let k = 0; k < arr.length; k++) im.setMatrixAt(k, arr[k]);
    if (colors) { colors.forEach((c, k) => im.setColorAt(k, c)); im.instanceColor.needsUpdate = true; }
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = cast; im.receiveShadow = true;
    im.frustumCulled = false;
    group.add(im);
    return im;
  };
  add(bodyGeo, bodyMat, bodyM, bodyC);
  add(shutGeo, shutMat, shutM, null, false);   // shutter is clipped in the shader, so no shadow
  NAMES.forEach((_, t) => {
    add(winGeo, winMats[t], winM[t], null, false);
    add(signGeo, signMats[t], signM[t], null, false);
    add(awnGeo, awnMats[t], awnM[t]);
  });

  // setOpen(factor, nightFactor): factor 1=open 07-20, 0=closed; nightFactor from night.js.
  // The shutter rolls up as factor rises; windows and signs glow when open at night.
  group.userData.setOpen = (factor, nightFactor) => {
    const f = Math.min(1, Math.max(0, factor));
    const n = Math.min(1, Math.max(0, nightFactor));
    shutCut.value = WIN_B - 0.001 + f * (WIN_T - WIN_B + 0.002);
    const glow = f * n;
    for (const m of winMats) m.emissiveIntensity = glow * 1.4;
    for (const m of signMats) m.emissiveIntensity = glow * 0.5;
  };
  group.userData.setOpen(1, 0);

  console.log('[shops] placed:', placed, '| draw calls:', group.children.length, '| inLane (should be 0):', inLane);
  // Door positions for agents/customers.js (step 3): world x/z, outward unit direction,
  // shop type, and the block centre (so customers stay on that block's pavement).
  group.userData.doors = bodyM.map((m) => {
    const e = m.elements;
    const wx = e[0] * DOOR_X + e[12];
    const wz = e[2] * DOOR_X + e[14];
    return [wx, wz, e[8], e[10]];
  });
  group.userData.doorTypes = bodyM.map((_, k) => k % NAMES.length);
  return group;
}
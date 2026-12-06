// Step 3a (polish): buildings by district with windows.
// Fixed-size archetypes, each its own InstancedMesh; no instance scaling.
// Layout varies per block using the seeded random (not every block 3x3);
// every building keeps the 2 m setback and no overlaps are allowed.
// Windows: dark blue-grey glass only in daytime; emissive mask exists but
// stays off until step 3c. Roofs: pitched for residential, parapets with
// water tanks / AC units for commercial and downtown, chimneys for industrial.
// All repeated parts instanced.

import * as THREE from 'three';
import { CITY, rand } from '../config.js';

const SETBACK = 38; // buildable edge: 2 m back from sidewalk at +/-40
const FLOOR_H = 3.5;
const OFFSCREEN = new THREE.Vector3(0, -1000, 0);

const COLOURS = {
  brick: 0x8c6b5e,
  cream: 0xd9d4c4,
  terracotta: 0xb46a53,
  sand: 0xd8c7a8,
  concrete: 0xaaaaaa,
  blueGrey: 0x6d7a8a,
  roof: 0x5a5a5a,
  metal: 0x4a4a4a,
  glass: 0x2a3a4a,
  frame: 0x4a4a4a,
};

// [district, key, footprint, height, wallColour, kind, detailKind]
// kind: 'pitched' (residential) or 'flat' (commercial / downtown / industrial).
// detailKind: 'none' | 'ac' | 'tank' | 'chimney'.
const ARCHETYPES = {
  R: [
    ['R', 'R-cottage', 14, 8, COLOURS.brick, 'pitched', 'none'],
    ['R', 'R-terrace', 18, 10, COLOURS.terracotta, 'pitched', 'none'],
    ['R', 'R-villa', 22, 14, COLOURS.sand, 'pitched', 'none'],
  ],
  C: [
    ['C', 'C-block', 20, 18, COLOURS.concrete, 'flat', 'ac'],
    ['C', 'C-tower', 24, 26, COLOURS.blueGrey, 'flat', 'ac'],
    ['C', 'C-plaza', 22, 14, COLOURS.cream, 'flat', 'ac'],
  ],
  D: [
    ['D', 'D-slab', 18, 50, COLOURS.blueGrey, 'flat', 'tank'],
    ['D', 'D-tower', 20, 80, COLOURS.concrete, 'flat', 'tank'],
    ['D', 'D-spire', 22, 110, COLOURS.blueGrey, 'flat', 'tank'],
  ],
  I: [
    ['I', 'I-shed', 30, 8, COLOURS.sand, 'flat', 'chimney'],
    ['I', 'I-factory', 22, 12, COLOURS.brick, 'flat', 'chimney'],
    ['I', 'I-wide', 26, 10, COLOURS.concrete, 'flat', 'chimney'],
  ],
};

// ---- CanvasTexture windows: dark glass colour map + emissive mask ----------
// Nearest filtering keeps thin frame lines crisp (fixes diagonal stripe
// moiré caused by mipmap filtering under oblique views).
function makeWindowCanvases(cols, rows) {
  const sizeX = Math.max(64, cols * 48);
  const sizeY = Math.max(64, rows * 48);
  const colour = document.createElement('canvas');
  const emissive = document.createElement('canvas');
  colour.width = emissive.width = sizeX;
  colour.height = emissive.height = sizeY;
  const cx = colour.getContext('2d');
  const ex = emissive.getContext('2d');

  cx.fillStyle = '#' + COLOURS.glass.toString(16).padStart(6, '0');
  cx.fillRect(0, 0, sizeX, sizeY);
  ex.fillStyle = '#000000';
  ex.fillRect(0, 0, sizeX, sizeY);

  cx.strokeStyle = '#' + COLOURS.frame.toString(16).padStart(6, '0');
  cx.lineWidth = 4;
  const px = sizeX / cols;
  const py = sizeY / rows;
  for (let i = 0; i <= cols; i++) {
    cx.beginPath();
    cx.moveTo(i * px, 0);
    cx.lineTo(i * px, sizeY);
    cx.stroke();
  }
  for (let i = 0; i <= rows; i++) {
    cx.beginPath();
    cx.moveTo(0, i * py);
    cx.lineTo(sizeX, i * py);
    cx.stroke();
  }

  const colourTex = new THREE.CanvasTexture(colour);
  const emissiveTex = new THREE.CanvasTexture(emissive);
  colourTex.magFilter = THREE.NearestFilter;
  colourTex.minFilter = THREE.NearestFilter;
  emissiveTex.magFilter = THREE.NearestFilter;
  emissiveTex.minFilter = THREE.NearestFilter;
  colourTex.needsUpdate = true;
  emissiveTex.needsUpdate = true;
  return { colourTex, emissiveTex };
}

function windowCounts(h) {
  return Math.max(1, Math.round(h / FLOOR_H));
}

// ---- verification: within setback + no overlaps -----------------------------

function rectsOverlap(a, b) {
  return Math.abs(a.bx - b.bx) < (a.s + b.s) / 2 &&
    Math.abs(a.bz - b.bz) < (a.s + b.s) / 2;
}

function verify(footprints) {
  let within = 0;
  let overlap = 0;
  footprints.forEach((f) => {
    if (Math.abs(f.bx) + f.s / 2 <= SETBACK + 0.001 &&
        Math.abs(f.bz) + f.s / 2 <= SETBACK + 0.001) within++;
  });
  for (let a = 0; a < footprints.length; a++) {
    for (let b = a + 1; b < footprints.length; b++) {
      if (rectsOverlap(footprints[a], footprints[b])) overlap++;
    }
  }
  return { total: footprints.length, within, overlap };
}

// ---- pitched roof (residential) geometry ------------------------------------

function makePitchedGeo(s, rise) {
  const h = rise;
  const vertices = [
    -s / 2, 0, -s / 2,  s / 2, 0, -s / 2,  0, h, -s / 2, // back gable
    -s / 2, 0,  s / 2,  s / 2, 0,  s / 2,  0, h,  s / 2, // front gable
  ];
  const indices = [0, 1, 2, 1, 5, 2, 3, 4, 5, 4, 2, 5, 0, 1, 2, 3, 4, 5];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// ---- shared geometries ------------------------------------------------------

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const planeGeo = new THREE.PlaneGeometry(1, 1);
const chimneyGeo = new THREE.BoxGeometry(1, 1.6, 1);
const acGeo = new THREE.BoxGeometry(1.2, 0.8, 1.2);
const tankGeo = new THREE.CylinderGeometry(1.1, 1.1, 1.8, 10);
tankGeo.rotateX(Math.PI / 2);
const parapetGeo = new THREE.BoxGeometry(1, 0.7, 1);

// ---- materials --------------------------------------------------------------

const wallMatPool = new Map();
function wallMat(colour) {
  if (!wallMatPool.has(colour)) {
    wallMatPool.set(colour, new THREE.MeshStandardMaterial({ color: colour }));
  }
  return wallMatPool.get(colour);
}

const roofMat = new THREE.MeshStandardMaterial({ color: COLOURS.roof });
const detailMat = new THREE.MeshStandardMaterial({ color: COLOURS.metal });

const tmpPos = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpEuler = new THREE.Euler();
const matrix = new THREE.Matrix4();

// ---- build ------------------------------------------------------------------

export function createBuildings() {
  const group = new THREE.Group();

  // Per-archetype instance collectors.
  const perArch = {}; // key -> {arch, buildings:[{bx,bz}], count}

  const footprints = [];

  // Pass 1: place buildings per block, randomly, seeded, no overlaps.
  for (let j = 0; j < 6; j++) {
    for (let i = 0; i < 6; i++) {
      const district = CITY.map[j][i];
      if (district === 'W' || district === 'P') continue;
      const cx = CITY.blockCentre(i);
      const cz = CITY.blockCentre(j);
      const list = ARCHETYPES[district];

      const n = 1 + Math.floor(rand() * 3); // 1-3 buildings per block, varies
      const placed = [];
      let tries = 0;
      while (placed.length < n && tries < 200) {
        tries++;
        const arch = list[Math.floor(rand() * list.length)];
        const s = arch[2];
        const r = SETBACK - s / 2;
        if (r < 0) continue;
        const bx = cx + (-r + rand() * (2 * r));
        const bz = cz + (-r + rand() * (2 * r));
        const cand = { bx, bz, s, arch };
        if (placed.some((p) => rectsOverlap(p, cand))) continue;
        placed.push(cand);
      }

      placed.forEach((p) => {
        const key = p.arch[1];
        if (!perArch[key]) {
          perArch[key] = { arch: p.arch, buildings: [] };
        }
        perArch[key].buildings.push({ bx: p.bx, bz: p.bz });
        footprints.push({ bx: p.bx, bz: p.bz, s: p.s });
      });
    }
  }

  let totalTriangles = 0;

  for (const key of Object.keys(perArch)) {
    const { arch, buildings } = perArch[key];
    const [district, keyName, s, h, wallColour, kind, detailKind] = arch;
    const count = buildings.length;
    const rows = windowCounts(h);
    const cols = Math.max(2, Math.round(s / 4));
    const { colourTex, emissiveTex } = makeWindowCanvases(cols, rows);

    // Window material per archetype (each has its own canvas texture).
    const winMat = new THREE.MeshStandardMaterial({
      map: colourTex,
      emissive: 0xffffff,
      emissiveIntensity: 0, // off until step 3c (mask ready)
      transparent: true,
      alphaTest: 0.5,
      depthWrite: false,
    });

    // Volume instanced mesh.
    const volGeo = new THREE.BoxGeometry(s, h, s);
    const volumeIM = new THREE.InstancedMesh(volGeo, wallMat(wallColour), count);

    // Window slabs: 4 faces per building.
    const winIM = new THREE.InstancedMesh(planeGeo, winMat, count * 4);

    // Roofs.
    let roofIM = null;
    if (kind === 'pitched') {
      const rise = s * 0.35;
      roofIM = new THREE.InstancedMesh(makePitchedGeo(s, rise), roofMat, count);
    } else {
      // flat roof: parapet is 4 thin boxes per building -> count*4
      roofIM = new THREE.InstancedMesh(parapetGeo, roofMat, count * 4);
    }

    // Roof details: AC units / tanks / chimneys.
    let detailIM = null;
    if (detailKind !== 'none') {
      const nDetail = detailKind === 'ac' ? 1 : 1;
      detailIM = new THREE.InstancedMesh(
        detailKind === 'tank' ? tankGeo :
        detailKind === 'chimney' ? chimneyGeo : acGeo,
        detailMat, count * nDetail);
    }

    let wi = 0;
    let ri = 0;
    let di = 0;

    buildings.forEach((b, idx) => {
      // Volume: centred on ground, no scale.
      tmpPos.set(b.bx, h / 2, b.bz);
      matrix.compose(tmpPos, tmpQuat.set(0, 0, 0, 1), new THREE.Vector3(1, 1, 1));
      volumeIM.setMatrixAt(idx, matrix);

      // Four window slabs, flush outside the wall faces.
      const faces = [
        { x: b.bx - s / 2 - 0.01, z: b.bz, ry: -Math.PI / 2 },
        { x: b.bx + s / 2 + 0.01, z: b.bz, ry: Math.PI / 2 },
        { x: b.bx, z: b.bz - s / 2 - 0.01, ry: Math.PI },
        { x: b.bx, z: b.bz + s / 2 + 0.01, ry: 0 },
      ];
      faces.forEach((f) => {
        tmpEuler.set(0, f.ry, 0);
        tmpQuat.setFromEuler(tmpEuler);
        tmpPos.set(f.x, h / 2, f.z);
        matrix.compose(tmpPos, tmpQuat, new THREE.Vector3(1, 1, 1));
        winIM.setMatrixAt(wi++, matrix);
      });

      // Roof.
      if (kind === 'pitched') {
        tmpPos.set(b.bx, h + 0.05, b.bz);
        matrix.compose(tmpPos, tmpQuat.set(0, 0, 0, 1), new THREE.Vector3(1, 1, 1));
        roofIM.setMatrixAt(ri++, matrix);
      } else {
        // Parapet ring: 4 boxes around the top edge.
        const topY = h + 0.35;
        const half = s / 2 + 0.35;
        const sides = [
          { x: b.bx, z: b.bz - half, sx: s, sz: 0.7, ry: 0 },
          { x: b.bx, z: b.bz + half, sx: s, sz: 0.7, ry: 0 },
          { x: b.bx - half, z: b.bz, sx: 0.7, sz: s, ry: Math.PI / 2 },
          { x: b.bx + half, z: b.bz, sx: 0.7, sz: s, ry: Math.PI / 2 },
        ];
        sides.forEach((side) => {
          tmpPos.set(side.x, topY, side.z);
          tmpQuat.set(0, side.ry, 0, 1);
          matrix.compose(tmpPos, tmpQuat,
            new THREE.Vector3(side.sx, 1, side.sz));
          roofIM.setMatrixAt(ri++, matrix);
        });
      }

      // Roof detail, one per building, randomly placed on the roof.
      if (detailIM) {
        const spread = s * 0.35;
        const dx = -spread + rand() * (2 * spread);
        const dz = -spread + rand() * (2 * spread);
        const detailY = kind === 'pitched' ? h + 0.05 : h + 0.75;
        tmpPos.set(b.bx + dx, detailY, b.bz + dz);
        tmpQuat.set(0, 0, 0, 1);
        matrix.compose(tmpPos, tmpQuat, new THREE.Vector3(1, 1, 1));
        detailIM.setMatrixAt(di++, matrix);
      }
    });

    volumeIM.count = count;
    winIM.count = wi;
    roofIM.count = kind === 'pitched' ? count : ri;
    if (detailIM) detailIM.count = di;

    group.add(volumeIM);
    group.add(winIM);
    group.add(roofIM);
    if (detailIM) group.add(detailIM);

    // Triangle estimate: box 12 + 4 window planes (2 tri each = 8) +
    // pitched 12 / parapet 4*2=8 + detail 12.
    const roofTri = kind === 'pitched' ? 12 : 8;
    const detailTri = detailIM ? 12 * count : 0;
    totalTriangles += (12 + 8 + roofTri) * count + detailTri;
  }

  const report = verify(footprints);
  console.log('[buildings]', report, '| draw calls:', group.children.length,
    '| triangles:', totalTriangles);

  if (report.overlap > 0) {
    console.warn('[buildings] OVERLAP DETECTED');
  } else {
    console.log('[buildings] no overlaps');
  }

  return group;
}

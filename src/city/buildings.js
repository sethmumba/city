// Step 3a: buildings by district with windows.
// Fixed-size archetypes, each its own InstancedMesh; no instance scaling.
// 3x3 grid per block at offsets [-26,0,26]; footprint <= 24 => 2 m min gap,
// no overlaps, edges exactly 2 m back from the sidewalk (block edge +/-40).
// Windows from CanvasTexture: one colour map + one emissive mask (emissive off
// until step 3c). Roofs flat, no windows. Park (P) and river (W) blocks empty.

import * as THREE from 'three';
import { CITY, rand } from '../config.js';

const GRID = [-26, 0, 26];
const WALL_OFFSET = 0.01; // window slab sits just outside the wall
const FLOOR_H = 3.5;
const BUILD_BACK = 38; // buildable edge: 2 m back from sidewalk at +/-40

// Lit-window probability per district (daytime offices / homes).
const LIT_PROB = { R: 0.15, C: 0.35, D: 0.5, I: 0.1 };

// archetypes per district: [footprint, height, wallColour, litProb key]
// All footprints square and <= 24 so every face is s x h and windows never stretch.
// Wall colours only: brick/cream for residential, muted variety elsewhere.
// Window glass stays dark (set in makeWindowCanvases).
const ARCHETYPES = {
  R: [[16, 10, 0xa65f48], [20, 14, 0xd9cba8]], // brick #a65f48, cream #d9cba8; heights 7-14
  C: [[22, 18, 0x9fb1b9], [24, 28, 0xc4c9ce]], // muted blue-grey concrete, muted light concrete; 14-30
  D: [[18, 50, 0x7a8895], [20, 80, 0x8a99a5], [20, 110, 0x98a7b3]], // muted blue-grey range; 40-110
  I: [[20, 10, 0x848484], [22, 16, 0x8f8f8f]], // muted grey range; 8-16
};

// ---- CanvasTexture windows: colour map + emissive mask ---------------------
// Each cell: wall colour background with one centred glass rect. coverage =
// glass area fraction of the cell (residential ~40%, downtown mostly glass).
// Glass rect stays dark blue-grey; emissive mask (lit windows) stays off
// until step 3c.

const GLASS_COVERAGE = { R: 0.4, C: 0.6, D: 0.85, I: 0.5 };

function makeWindowCanvases(s, h, rows, cols, wallColour, coverage, litProb) {
  const size = 256;
  const colour = document.createElement('canvas');
  const emissive = document.createElement('canvas');
  colour.width = emissive.width = size;
  colour.height = emissive.height = size;
  const cx = colour.getContext('2d');
  const ex = emissive.getContext('2d');

  const wall = '#' + wallColour.toString(16).padStart(6, '0');
  cx.fillStyle = wall;
  cx.fillRect(0, 0, size, size);
  ex.fillStyle = '#000';
  ex.fillRect(0, 0, size, size);

  const glass = '#2a3a4a';
  const px = size / cols;
  const py = size / rows;

  cx.strokeStyle = '#3a3a3a';
  cx.lineWidth = 4;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const lit = rand() < litProb;
      const x = c * px;
      const y = r * py;
      const gw = px * Math.sqrt(coverage);
      const gh = py * Math.sqrt(coverage);
      const gx = x + (px - gw) / 2;
      const gy = y + (py - gh) / 2;
      cx.fillStyle = glass;
      cx.fillRect(gx, gy, gw, gh);
      if (lit) {
        ex.fillStyle = '#ffffff';
        ex.fillRect(gx, gy, gw, gh);
      }
    }
  }

  // frame grid
  for (let i = 0; i <= cols; i++) {
    cx.beginPath();
    cx.moveTo(i * px, 0);
    cx.lineTo(i * px, size);
    cx.stroke();
  }
  for (let i = 0; i <= rows; i++) {
    cx.beginPath();
    cx.moveTo(0, i * py);
    cx.lineTo(size, i * py);
    cx.stroke();
  }

  const colourTex = new THREE.CanvasTexture(colour);
  const emissiveTex = new THREE.CanvasTexture(emissive);
  colourTex.colorSpace = THREE.SRGBColorSpace;
  emissiveTex.colorSpace = THREE.SRGBColorSpace;
  colourTex.needsUpdate = true;
  emissiveTex.needsUpdate = true;
  return { colourTex, emissiveTex };
}

function windowCounts(h) {
  const rows = Math.max(1, Math.round(h / FLOOR_H));
  return rows;
}

// ---- verification: within block + no overlaps ------------------------------

function verify(footprints) {
  let within = 0;
  let overlap = 0;
  let minGap = Infinity;

  footprints.forEach((f) => {
    if (
      Math.abs(f.bx - f.cx) + f.s / 2 <= BUILD_BACK + 0.001 &&
      Math.abs(f.bz - f.cz) + f.s / 2 <= BUILD_BACK + 0.001
    ) {
      within++;
    }
  });

  for (let a = 0; a < footprints.length; a++) {
    for (let b = a + 1; b < footprints.length; b++) {
      const fa = footprints[a];
      const fb = footprints[b];
      if (fa.cx !== fb.cx || fa.cz !== fb.cz) continue; // different block
      const ax0 = fa.bx - fa.s / 2, ax1 = fa.bx + fa.s / 2;
      const az0 = fa.bz - fa.s / 2, az1 = fa.bz + fa.s / 2;
      const bx0 = fb.bx - fb.s / 2, bx1 = fb.bx + fb.s / 2;
      const bz0 = fb.bz - fb.s / 2, bz1 = fb.bz + fb.s / 2;
      const gapX = Math.max(0, Math.max(ax0, bx0) - Math.min(ax1, bx1));
      const gapZ = Math.max(0, Math.max(az0, bz0) - Math.min(az1, bz1));
      if (gapX <= 0 && gapZ <= 0) overlap++;
      const gap = Math.min(gapX > 0 ? gapX : Infinity, gapZ > 0 ? gapZ : Infinity);
      if (gap < minGap) minGap = gap;
    }
  }

  return { total: footprints.length, within, overlap, minGap: minGap === Infinity ? 0 : minGap };
}

// ---- build -----------------------------------------------------------------

export function createBuildings() {
  const group = new THREE.Group();

  // Pass 1: collect buildings per archetype key.
  const perArch = {};
  const footprints = [];

  for (let j = 0; j < 6; j++) {
    for (let i = 0; i < 6; i++) {
      const district = CITY.map[j][i];
      if (district === 'W' || district === 'P') continue;
      const cx = CITY.blockCentre(i);
      const cz = CITY.blockCentre(j);
      const list = ARCHETYPES[district];
      for (const gz of GRID) {
        for (const gx of GRID) {
          const arch = list[Math.floor(rand() * list.length)];
          const [s, h, wallColour] = arch;
          const key = `${district}-${s}-${h}`;
          if (!perArch[key]) {
            perArch[key] = { district, s, h, wallColour, buildings: [] };
          }
          perArch[key].buildings.push({ bx: cx + gx, bz: cz + gz });
          footprints.push({ cx, cz, bx: cx + gx, bz: cz + gz, s });
        }
      }
    }
  }

  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const matrix = new THREE.Matrix4();
  let totalTriangles = 0;

  for (const key of Object.keys(perArch)) {
    const { district, s, h, wallColour, buildings } = perArch[key];
    const count = buildings.length;
    const rows = windowCounts(h);
    const cols = Math.max(2, Math.round(s / 3));
    const litProb = LIT_PROB[district];
    const coverage = GLASS_COVERAGE[district];
    const { colourTex, emissiveTex } = makeWindowCanvases(s, h, rows, cols, wallColour, coverage, litProb);

    const wallMat = new THREE.MeshStandardMaterial({ color: wallColour });
    const winMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, // do not darken the facade texture
      map: colourTex,
      emissiveMap: emissiveTex,
      emissive: 0xffffff,
      emissiveIntensity: 0, // off until step 3c (emissive mask ready)
      transparent: true,
      alphaTest: 0.5,
      depthWrite: false,
    });

    const boxGeo = new THREE.BoxGeometry(s, h, s);
    const planeGeo = new THREE.PlaneGeometry(s, h);

    const volumeIM = new THREE.InstancedMesh(boxGeo, wallMat, count);
    const winIM = new THREE.InstancedMesh(planeGeo, winMat, count * 4);

    let wi = 0;
    buildings.forEach((b, idx) => {
      // Volume: centred on the ground (y = h/2), no scale.
      tmpPos.set(b.bx, h / 2, b.bz);
      matrix.compose(tmpPos, tmpQuat.set(0, 0, 0, 1), new THREE.Vector3(1, 1, 1));
      volumeIM.setMatrixAt(idx, matrix);

      // Four window slabs, one per face, flush outside the wall.
      const faces = [
        { x: b.bx - s / 2 - WALL_OFFSET, z: b.bz, ry: -Math.PI / 2 },
        { x: b.bx + s / 2 + WALL_OFFSET, z: b.bz, ry: Math.PI / 2 },
        { x: b.bx, z: b.bz - s / 2 - WALL_OFFSET, rx: Math.PI },
        { x: b.bx, z: b.bz + s / 2 + WALL_OFFSET, rx: 0 },
      ];
      faces.forEach((f) => {
        tmpEuler.set(f.rx || 0, f.ry || 0, 0);
        tmpQuat.setFromEuler(tmpEuler);
        tmpPos.set(f.x, h / 2, f.z);
        matrix.compose(tmpPos, tmpQuat, new THREE.Vector3(1, 1, 1));
        winIM.setMatrixAt(wi++, matrix);
      });
    });

    volumeIM.count = count;
    winIM.count = count * 4;

    group.add(volumeIM);
    group.add(winIM);

    // BoxGeometry = 12 triangles; PlaneGeometry = 2 triangles x 4 faces.
    totalTriangles += (12 + 8) * count;
  }

  const report = verify(footprints);
  console.log('[buildings]', report, '| draw calls:', group.children.length,
    '| triangles:', totalTriangles);

  if (report.overlap > 0) {
    console.warn('[buildings] OVERLAP DETECTED');
  } else {
    console.log('[buildings] no overlaps; min gap', report.minGap.toFixed(2), 'm');
  }

  return group;
}

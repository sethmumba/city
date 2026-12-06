// Step 3a (realism pass): buildings by district.
// Same layout rules as before: fixed-size archetypes, 3x3 grid per block at
// offsets [-26,0,26], footprint <= 24, nothing leaves the buildable area,
// no instance scaling. Everything new stays inside the original footprint.
//
// What changed:
//  - Facades are ONE box with per-face materials (no offset window slabs, so no
//    z-fighting or floating planes). 4 maps per facade: colour, emissive mask,
//    roughness/metalness (packed G/B), and bump (not for glass towers).
//  - Brick coursing / concrete grain / ground dirt, window recesses, sills,
//    frames, muntins, blinds, sky-reflection gradient, per-window tint jitter.
//  - Ground floors differ: doors (R), storefronts (C/D), roller doors (I).
//  - Parapets + rooftop plant (HVAC, fans, bulkhead, antenna, water tank,
//    chimneys, stacks), two layout variants per archetype.
//  - Random 90-degree rotation and slight per-instance shading.
//  - Textures use a LOCAL seeded PRNG so they never disturb the shared rand()
//    stream. Only the archetype pick per building uses rand().
//  - Optional helpers: createSkyEnvironment(renderer) for glass reflections and
//    group.userData.setNight(t) to switch on the lit-window mask (step 3c).

import * as THREE from 'three';
import { CITY, rand } from '../config.js';

const GRID = [-26, 0, 26];
const FLOOR_H = 3.5;
const BUILD_BACK = 38; // buildable edge: 2 m back from sidewalk at +/-40
const PPM = 14; // facade texture pixels per metre
const WALL_ROUGH = 224; // 0.88 roughness
const BRICK = 0xa65f48;

const LIT_PROB = { R: 0.25, C: 0.35, D: 0.35, I: 0.1 };
const GLASS_COVERAGE = { R: 0.4, C: 0.6, D: 0.85, I: 0.5 };

const ARCHETYPES = {
  R: [[16, 10, 0xa65f48], [20, 14, 0xd9cba8]],
  C: [[24, 18, 0x9fb1b9], [24, 28, 0xc4c9ce]],
  D: [[24, 50, 0x7a8895], [24, 80, 0x8a99a5], [24, 110, 0x98a7b3]],
  I: [[20, 10, 0x848484], [22, 16, 0x8f8f8f]],
};

// ---- helpers ---------------------------------------------------------------

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const hex2rgb = (n) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
const rgbStr = (c, k = 1) =>
  `rgb(${Math.min(255, Math.round(c[0] * k))},${Math.min(255, Math.round(c[1] * k))},${Math.min(255, Math.round(c[2] * k))})`;

// Per-pixel grain + per-column streaks + optional darkening toward the ground.
function grain(ctx, W, H, amp, rng, dirt = 0) {
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const streak = new Float32Array(W);
  for (let x = 0; x < W; x++) streak[x] = (rng() - 0.5) * amp * 0.7;
  for (let y = 0; y < H; y++) {
    const k = 1 - dirt * Math.pow(y / H, 4);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const n = (rng() - 0.5) * amp + streak[x];
      d[i] = d[i] * k + n;
      d[i + 1] = d[i + 1] * k + n;
      d[i + 2] = d[i + 2] * k + n;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function dataTex(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
function colourTex(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// ---- facade textures -------------------------------------------------------
// Returns colour map, emissive mask, packed roughness(G)/metalness(B), bump.

function makeFacade(spec, seed) {
  const { district, s, h, wallColour, coverage, litProb } = spec;
  const rng = mulberry32(seed);
  const rows = Math.max(1, Math.round(h / FLOOR_H));
  const cols = Math.max(2, Math.round(s / 3));
  const W = Math.round(s * PPM);
  const H = Math.round(h * PPM);
  const px = W / cols;
  const py = H / rows;
  const hasBump = district !== 'D';

  const mk = () => {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    return c;
  };
  const cC = mk(), cE = mk(), cO = mk(), cB = mk();
  const col = cC.getContext('2d', { willReadFrequently: true });
  const em = cE.getContext('2d');
  const orm = cO.getContext('2d');
  const bmp = cB.getContext('2d', { willReadFrequently: true });

  const wall = hex2rgb(wallColour);
  col.fillStyle = rgbStr(wall); col.fillRect(0, 0, W, H);
  em.fillStyle = '#000'; em.fillRect(0, 0, W, H);
  orm.fillStyle = `rgb(255,${WALL_ROUGH},0)`; orm.fillRect(0, 0, W, H);
  bmp.fillStyle = 'rgb(128,128,128)'; bmp.fillRect(0, 0, W, H);

  // --- wall surface
  if (wallColour === BRICK) {
    const bh = 3, bw = 7;
    col.fillStyle = '#b9ae9c'; col.fillRect(0, 0, W, H);
    bmp.fillStyle = 'rgb(70,70,70)'; bmp.fillRect(0, 0, W, H);
    for (let y = 0, row = 0; y < H; y += bh, row++) {
      const off = (row % 2) * 3;
      for (let x = -off; x < W; x += bw) {
        col.fillStyle = rgbStr(wall, 0.86 + rng() * 0.28);
        col.fillRect(x, y, bw - 1, bh - 1);
        bmp.fillStyle = 'rgb(150,150,150)';
        bmp.fillRect(x, y, bw - 1, bh - 1);
      }
    }
    grain(col, W, H, 10, rng, 0.2);
  } else if (district !== 'D') {
    grain(col, W, H, 14, rng, 0.18);
  }
  if (hasBump) grain(bmp, W, H, 16, rng, 0);

  // floor lines (C, D)
  if (district === 'C' || district === 'D') {
    for (let r = 1; r < rows; r++) {
      const y = Math.round(r * py);
      col.fillStyle = 'rgba(0,0,0,0.12)'; col.fillRect(0, y, W, 1);
      bmp.fillStyle = 'rgb(105,105,105)'; bmp.fillRect(0, y, W, 1);
    }
  }

  const frameCol = district === 'R' ? '#ece7dc' : district === 'D' ? '#2b333b' : '#8a9096';
  const gBase = district === 'D' ? [111, 139, 163] : [61, 82, 102];
  const sq = Math.sqrt(coverage);

  function drawGlass(gx, gy, gw, gh, o) {
    gx = Math.round(gx); gy = Math.round(gy);
    gw = Math.round(gw); gh = Math.round(gh);
    const k = 0.85 + rng() * 0.3;
    col.fillStyle = rgbStr(o.base, k);
    col.fillRect(gx, gy, gw, gh);

    // sky-reflection gradient: brighter top, darker bottom
    const g = col.createLinearGradient(0, gy, 0, gy + gh);
    g.addColorStop(0, `rgba(255,255,255,${0.1 + rng() * 0.14})`);
    g.addColorStop(0.55, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.12)');
    col.fillStyle = g; col.fillRect(gx, gy, gw, gh);

    // blinds drawn partly down
    if (o.blinds && rng() < o.blinds) {
      const f = 0.15 + rng() * 0.8;
      const bh = Math.round(gh * f);
      col.fillStyle = 'rgba(205,196,176,0.88)';
      col.fillRect(gx, gy, gw, bh);
      col.fillStyle = 'rgba(0,0,0,0.12)';
      for (let yy = gy + 2; yy < gy + bh; yy += 3) col.fillRect(gx, yy, gw, 1);
    }

    // recess shadow (top + left inside edges)
    if (o.recess) {
      col.fillStyle = 'rgba(0,0,0,0.35)';
      col.fillRect(gx, gy, gw, 2);
      col.fillRect(gx, gy, 2, gh);
    }

    // frame + muntins
    col.strokeStyle = o.frame || frameCol;
    col.lineWidth = o.frameW || 1.5;
    col.strokeRect(gx + 0.5, gy + 0.5, gw - 1, gh - 1);
    col.beginPath();
    if (o.muntin) { col.moveTo(gx + gw / 2, gy); col.lineTo(gx + gw / 2, gy + gh); }
    if (o.cross) { col.moveTo(gx, gy + gh * 0.4); col.lineTo(gx + gw, gy + gh * 0.4); }
    col.stroke();

    // sill, shadow under sill, rain stain below
    if (o.sill) {
      col.fillStyle = '#d6d1c6'; col.fillRect(gx - 1, gy + gh, gw + 2, 2);
      col.fillStyle = 'rgba(0,0,0,0.22)'; col.fillRect(gx - 1, gy + gh + 2, gw + 2, 1);
      const len = Math.round(1.2 * PPM);
      const st = col.createLinearGradient(0, gy + gh + 3, 0, gy + gh + 3 + len);
      st.addColorStop(0, 'rgba(30,25,20,0.14)');
      st.addColorStop(1, 'rgba(30,25,20,0)');
      col.fillStyle = st;
      col.fillRect(gx + gw * 0.1, gy + gh + 3, gw * 0.8, len);
      bmp.fillStyle = 'rgb(200,200,200)'; bmp.fillRect(gx - 1, gy + gh, gw + 2, 2);
    }

    // bump: glass recessed (towers: flat), frame raised
    bmp.fillStyle = o.recess ? 'rgb(80,80,80)' : 'rgb(125,125,125)';
    bmp.fillRect(gx, gy, gw, gh);
    bmp.strokeStyle = 'rgb(155,155,155)'; bmp.lineWidth = 1.5;
    bmp.strokeRect(gx + 0.5, gy + 0.5, gw - 1, gh - 1);

    // roughness (G) / metalness (B): glossy, partly metallic glass
    orm.fillStyle = `rgb(255,${Math.round(28 + rng() * 20)},110)`;
    orm.fillRect(gx, gy, gw, gh);

    // lit-window mask (stays off until emissiveIntensity > 0)
    if (o.lit) {
      let c;
      if (rng() < 0.05) c = COOL_LIT;
      else c = WARM_LIT[Math.floor(rng() * WARM_LIT.length)];
      const a = 0.35 + rng() * 0.25; // 0.35..0.6, never clips
      em.fillStyle = `rgb(${(c[0] * a) | 0},${(c[1] * a) | 0},${(c[2] * a) | 0})`;
      em.fillRect(gx, gy, gw, gh);
    }
  }

  function drawDoor(x, y) {
    const dw = Math.round(1.3 * PPM), dh = Math.round(2.5 * PPM);
    const dx = Math.round(x + (px - dw) / 2), dy = Math.round(y + py - dh);
    col.fillStyle = '#ece7dc'; col.fillRect(dx - 2, dy - 2, dw + 4, dh + 2);
    col.fillStyle = ['#4a3426', '#2f4a3a', '#5a2a2a', '#2d3b52'][Math.floor(rng() * 4)];
    col.fillRect(dx, dy, dw, dh);
    col.fillStyle = '#8fa3b0'; col.fillRect(dx + 3, dy + 3, dw - 6, Math.round(dh * 0.35));
    bmp.fillStyle = 'rgb(95,95,95)'; bmp.fillRect(dx, dy, dw, dh);
    orm.fillStyle = 'rgb(255,130,0)'; orm.fillRect(dx, dy, dw, dh);
  }

  function drawRoller(x, y) {
    const gx = Math.round(x + px * 0.1), gw = Math.round(px * 0.8);
    const gy = Math.round(y + py * 0.12), gh = Math.round(py * 0.88);
    col.fillStyle = '#8d949a'; col.fillRect(gx, gy, gw, gh);
    for (let yy = gy; yy < gy + gh; yy += 3) {
      col.fillStyle = 'rgba(0,0,0,0.25)'; col.fillRect(gx, yy, gw, 1);
      bmp.fillStyle = 'rgb(110,110,110)'; bmp.fillRect(gx, yy, gw, 1);
    }
    col.strokeStyle = '#4b5156'; col.lineWidth = 2; col.strokeRect(gx, gy, gw, gh);
    orm.fillStyle = 'rgb(255,115,180)'; orm.fillRect(gx, gy, gw, gh);
  }

  // --- windows
  const WARM_LIT = [[255, 217, 160], [255, 207, 138], [255, 226, 184], [245, 194, 122]];
  const COOL_LIT = [207, 224, 255];
  const doorCol = Math.floor(cols / 2);
  for (let r = 0; r < rows; r++) {
    const y = r * py;
    const ground = r === rows - 1;
    // Cluster lit-ness per floor so whole floors or rooms switch together,
    // not random per-pixel noise.
    const floorLit = rng() < litProb;
    for (let c = 0; c < cols; c++) {
      const x = c * px;
      const lit = floorLit;

      if (ground && district === 'I') {
        if (c % 2 === 0) drawRoller(x, y);
        continue;
      }
      if (ground && (district === 'C' || district === 'D')) {
        // storefront + fascia band
        const gy = y + py * 0.16;
        col.fillStyle = rgbStr(wall, 0.65);
        col.fillRect(Math.round(x), Math.round(y), Math.ceil(px), Math.round(gy - y));
        drawGlass(x + px * 0.04, gy, px * 0.92, py * 0.8, {
          base: [40, 56, 70], lit: floorLit && rng() < 0.6, muntin: true,
          frame: '#1f262c', frameW: 2.5, recess: false,
        });
        continue;
      }
      if (ground && district === 'R' && c === doorCol) {
        drawDoor(x, y);
        continue;
      }

      const gw = px * sq, gh = py * sq;
      drawGlass(x + (px - gw) / 2, y + (py - gh) / 2, gw, gh, {
        base: gBase,
        lit,
        blinds: district === 'R' ? 0.45 : district === 'D' ? 0.1 : 0.25,
        recess: district !== 'D',
        sill: district !== 'D',
        muntin: district === 'R' || district === 'C',
        cross: district === 'R',
      });
    }
  }

  // curtain-wall mullions and spandrel lines for towers
  if (district === 'D') {
    col.fillStyle = '#2b333b';
    orm.fillStyle = 'rgb(255,100,200)';
    for (let i = 0; i <= cols; i++) {
      const x = Math.round(i * px - 0.75);
      col.fillRect(x, 0, 2, H); orm.fillRect(x, 0, 2, H);
    }
    for (let r = 0; r <= rows; r++) {
      const y = Math.round(r * py - 1);
      col.fillRect(0, y, W, 2); orm.fillRect(0, y, W, 2);
    }
  }

  // cornice highlight and darker plinth
  col.fillStyle = 'rgba(255,255,255,0.12)'; col.fillRect(0, 0, W, Math.round(0.35 * PPM));
  bmp.fillStyle = 'rgb(175,175,175)'; bmp.fillRect(0, 0, W, Math.round(0.35 * PPM));
  const pl = Math.round(0.5 * PPM);
  col.fillStyle = 'rgba(0,0,0,0.28)'; col.fillRect(0, H - pl, W, pl);
  bmp.fillStyle = 'rgb(115,115,115)'; bmp.fillRect(0, H - pl, W, pl);

  return {
    map: colourTex(cC),
    emissiveMap: colourTex(cE),
    ormMap: dataTex(cO),
    bumpMap: hasBump ? dataTex(cB) : null,
  };
}

function makeRoofTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const rng = mulberry32(7);
  ctx.fillStyle = '#5d6063'; ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(${rng() < 0.5 ? '255,255,255' : '0,0,0'},0.06)`;
    ctx.fillRect(rng() * size, rng() * size, 20 + rng() * 50, 20 + rng() * 50);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  for (let i = 64; i < size; i += 64) ctx.fillRect(i, 0, 1, size);
  grain(ctx, size, size, 26, rng, 0);
  return colourTex(c);
}

// ---- roof geometry (merged, fixed per archetype+variant) --------------------

function mergeGeometries(geos) {
  let n = 0;
  const parts = geos.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    n += ng.attributes.position.count;
    return ng;
  });
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    uv.set(g.attributes.uv.array, o * 2);
    o += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

const box = (w, hh, d, x, y, z) => new THREE.BoxGeometry(w, hh, d).translate(x, y, z);
const cyl = (r, hh, x, y, z) => new THREE.CylinderGeometry(r, r, hh, 8).translate(x, y, z);

// Local origin = roof surface centre, y up. All parts stay inside +/- s/2.
function buildRoofGeometry(district, s, h, rng) {
  const parts = [];
  const ph = district === 'D' ? 1.2 : 0.7;
  const t = 0.4;
  // parapet, flush with the wall so the footprint is unchanged
  parts.push(box(s, ph, t, 0, ph / 2, -(s / 2 - t / 2)));
  parts.push(box(s, ph, t, 0, ph / 2, s / 2 - t / 2));
  parts.push(box(t, ph, s - 2 * t, -(s / 2 - t / 2), ph / 2, 0));
  parts.push(box(t, ph, s - 2 * t, s / 2 - t / 2, ph / 2, 0));

  // candidate plant positions on a 3x3 grid
  const step = s / 3.2;
  const cells = [];
  for (let iz = -1; iz <= 1; iz++) {
    for (let ix = -1; ix <= 1; ix++) {
      if (district === 'D' && ix === 0 && iz === 0) continue; // core goes here
      cells.push([ix * step, iz * step]);
    }
  }
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  const nUnits = district === 'R' ? 1 + Math.floor(rng() * 2)
    : district === 'C' ? 2 + Math.floor(rng() * 2)
    : 2 + Math.floor(rng() * 3);
  for (let i = 0; i < nUnits; i++) {
    const [x, z] = cells[i];
    const w = 1.8 + rng() * 1.4, hh = 1.0 + rng() * 0.8, d = 1.5 + rng() * 0.9;
    parts.push(box(w, hh, d, x, hh / 2, z));
    if (rng() < 0.6) parts.push(cyl(0.5, 0.15, x, hh + 0.075, z));
  }

  if (district === 'D') {
    parts.push(box(5, 3.2, 5, 0, 1.6, 0)); // elevator bulkhead
    const mh = 8 + rng() * 8;
    parts.push(cyl(0.12, mh, s * 0.1, 3.2 + mh / 2, s * 0.1)); // antenna
    if (h <= 80 && rng() < 0.6) {
      const [tx, tz] = cells[cells.length - 1];
      parts.push(cyl(1.6, 2.4, tx, 2.2, tz)); // water tank
      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        parts.push(box(0.2, 1.0, 0.2, tx + lx, 0.5, tz + lz));
      }
    }
  } else if (district === 'R') {
    parts.push(box(0.8, 2, 0.8, s * 0.22, 1, -s * 0.22)); // chimney
  } else if (district === 'I') {
    parts.push(cyl(0.4, 3, -s * 0.3, 1.5, -s * 0.1));
    parts.push(cyl(0.6, 5, -s * 0.3, 2.5, s * 0.15));
  }
  return mergeGeometries(parts);
}

// ---- optional: sky environment for glass reflections ------------------------
// Usage: scene.environment = createSkyEnvironment(renderer);
//        scene.environmentIntensity = 0.6; // if your three.js version has it

export function createSkyEnvironment(renderer) {
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(50, 32, 16);
  const pos = geo.attributes.position;
  const colours = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 50; // -1..1
    if (y > 0) c.setRGB(0.85 - 0.5 * y, 0.9 - 0.35 * y, 0.95 - 0.05 * y); // horizon -> blue
    else c.setRGB(0.3, 0.3, 0.3 + 0.0 * y); // ground bounce
    colours.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  envScene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(5, 16, 8),
    new THREE.MeshBasicMaterial({ color: 0xfff2d0 })
  );
  sun.position.set(-20, 30, 12);
  envScene.add(sun);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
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
  const lrng = mulberry32(1337); // local stream: variants, rotation, shading

  // Pass 1: same archetype pick as before (uses shared rand()).
  const perArch = {};
  const footprints = [];

  for (let j = 0; j < CITY.blocks; j++) {
    for (let i = 0; i < CITY.blocks; i++) {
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
            perArch[key] = { district, s, h, wallColour, variants: [[], []] };
          }
          perArch[key].variants[lrng() < 0.5 ? 0 : 1].push({
            bx: cx + gx,
            bz: cz + gz,
            rot: Math.floor(lrng() * 4),
            shade: 0.9 + lrng() * 0.14,
          });
          footprints.push({ cx, cz, bx: cx + gx, bz: cz + gz, s });
        }
      }
    }
  }

  // Shared materials
  const roofMat = new THREE.MeshStandardMaterial({ map: makeRoofTexture(), roughness: 0.95, metalness: 0 });
  const propMat = new THREE.MeshStandardMaterial({ color: 0x8a8d8f, roughness: 0.7, metalness: 0.3 });
  const facadeMats = [];

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const shadeCol = new THREE.Color();
  let totalTriangles = 0;

  const finish = (im) => {
    im.castShadow = true;
    im.receiveShadow = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.instanceMatrix.needsUpdate = true;
    if (typeof im.computeBoundingSphere === 'function') im.computeBoundingSphere();
    else im.frustumCulled = false;
  };

  for (const key of Object.keys(perArch)) {
    const { district, s, h, wallColour, variants } = perArch[key];
    const spec = {
      district, s, h, wallColour,
      coverage: GLASS_COVERAGE[district],
      litProb: LIT_PROB[district],
    };

    // Two facade sets (A, B): +/-x faces get A, +/-z faces get B. Random
    // 90-degree rotation per building mixes them up.
    const makeMat = (f) => {
      const m = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: f.map,
        emissiveMap: f.emissiveMap,
        emissive: 0xffffff,
        emissiveIntensity: 0, // off until step 3c; see userData.setNight
        roughness: 1,
        metalness: 1,
        roughnessMap: f.ormMap,
        metalnessMap: f.ormMap,
      });
      if (f.bumpMap) { m.bumpMap = f.bumpMap; m.bumpScale = 1; }
      facadeMats.push(m);
      return m;
    };
    const matA = makeMat(makeFacade(spec, hashStr(key + 'A')));
    const matB = makeMat(makeFacade(spec, hashStr(key + 'B')));
    // BoxGeometry face order: +x, -x, +y, -y, +z, -z
    const materials = [matA, matA, roofMat, roofMat, matB, matB];

    const boxGeo = new THREE.BoxGeometry(s, h, s);
    boxGeo.groups = boxGeo.groups.filter((g) => g.materialIndex !== 3); // never see the base

    variants.forEach((list, v) => {
      if (!list.length) return;
      const count = list.length;

      const volumeIM = new THREE.InstancedMesh(boxGeo, materials, count);
      const roofGeo = buildRoofGeometry(district, s, h, mulberry32(hashStr(key + 'roof' + v)));
      const roofIM = new THREE.InstancedMesh(roofGeo, propMat, count);

      list.forEach((b, idx) => {
        quat.setFromAxisAngle(up, (b.rot * Math.PI) / 2);
        shadeCol.setScalar(b.shade);

        pos.set(b.bx, h / 2, b.bz);
        matrix.compose(pos, quat, one);
        volumeIM.setMatrixAt(idx, matrix);
        volumeIM.setColorAt(idx, shadeCol);

        pos.set(b.bx, h, b.bz);
        matrix.compose(pos, quat, one);
        roofIM.setMatrixAt(idx, matrix);
        roofIM.setColorAt(idx, shadeCol);
      });

      finish(volumeIM);
      finish(roofIM);
      group.add(volumeIM);
      group.add(roofIM);

      totalTriangles += (10 + roofGeo.attributes.position.count / 3) * count;
    });
  }

  // Step 3c hook: group.userData.setNight(0..1) turns the lit windows on.
  group.userData.facadeMaterials = facadeMats;
  group.userData.setNight = (t) => {
    for (const m of facadeMats) m.emissiveIntensity = t * 1.2;
  };

  const report = verify(footprints);
  console.log('[buildings]', report, '| draw calls (meshes):', group.children.length,
    '| triangles:', Math.round(totalTriangles));

  if (report.overlap > 0) {
    console.warn('[buildings] OVERLAP DETECTED');
  } else {
    console.log('[buildings] no overlaps; min gap', report.minGap.toFixed(2), 'm');
  }

  return group;
}
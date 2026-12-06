// Step 3a (realism pass + modern-city upgrade): buildings by district.
// Same layout rules as before: fixed-size archetypes, 3x3 grid per block at
// offsets [-26,0,26], footprint <= 24, nothing leaves the buildable area,
// no instance scaling. Everything new stays inside the original footprint.
// The shared rand() stream is used exactly as before (one archetype pick per building).
//
// Modern-city additions:
//  - Downtown towers: curtain wall with spandrels, fin mullions, louvred mechanical
//    floors, glass tint per tower, LED crown strip + corner LED lines (lit by setNight),
//    stepped crown + spire, helipad, aircraft beacons.
//  - Commercial: ribbon glazing or sun-shaded punched windows, lit shop signs, awnings.
//  - Residential: balcony stacks with glass railings, entrance canopy.
//  - Industrial: corrugated cladding, clerestory strip windows, dock doors, bollards, solar.
//  - Roofs have vertex colours: solar panels, green roofs with shrubs, roof lights, plant.
//  - Large-scale sky reflection streaks across glass, rain streaks, corner occlusion.
//  - Textures use LOCAL seeded PRNGs so they never disturb the shared rand() stream.
//  - Optional helpers: createSkyEnvironment(renderer) for glass reflections and
//    group.userData.setNight(t) to switch on lit windows, signs, LEDs and beacons.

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

// Archetype list lengths MUST NOT change (they drive the shared rand() picks).
const ARCHETYPES = {
  R: [[16, 10, 0xa65f48], [20, 14, 0xd9cba8]],
  C: [[24, 18, 0x9fb1b9], [24, 28, 0xc4c9ce]],
  D: [[24, 50, 0x7a8895], [24, 80, 0x8a99a5], [24, 110, 0x98a7b3]],
  I: [[20, 10, 0x848484], [22, 16, 0x8f8f8f]],
};

// Per-archetype look, indexed like ARCHETYPES. glass = base glass tint,
// accent = LED colour (D, C) or paint stripe (I).
const STYLES = {
  R: [{ glass: [61, 82, 102], accent: [255, 214, 150] }, { glass: [58, 80, 98], accent: [255, 214, 150] }],
  C: [{ glass: [58, 84, 104], accent: [120, 220, 255] }, { glass: [70, 98, 108], accent: [255, 255, 255] }],
  D: [
    { glass: [92, 128, 158], accent: [180, 120, 255], corners: true },
    { glass: [80, 136, 134], accent: [90, 235, 235], corners: false },
    { glass: [112, 140, 170], accent: [255, 232, 196], corners: true },
  ],
  I: [{ glass: [70, 90, 100], accent: [30, 100, 170] }, { glass: [70, 90, 100], accent: [210, 100, 30] }],
};

const WARM_LIT = [[255, 217, 160], [255, 207, 138], [255, 226, 184], [245, 194, 122]];
const COOL_LIT = [[207, 224, 255], [225, 236, 255], [240, 246, 255]];
const COOL_SHARE = { R: 0.05, C: 0.5, D: 0.65, I: 0.7 }; // offices use cooler light
const SIGN_COLOURS = [[255, 80, 60], [60, 200, 255], [255, 200, 40], [120, 255, 140], [255, 90, 200], [255, 255, 255]];
const AWNING_COLOURS = ['#b8372f', '#2f5d8a', '#2f7a4f', '#d49a2a'];

const ROOF = {
  parapet: 0xb4b8ba, unit: 0x9aa0a4, fan: 0x2f3336, bulkhead: 0xa9aeb1, steel: 0x6f767a,
  solar: 0x1b2a45, green: 0x4f7d3a, shrub: 0x3f6b30, glass: 0x8fb4c8, white: 0xf2f2f2,
  dark: 0x33383c, yellow: 0xe8c040, brick: 0x8a4a3a, crown1: 0x9aa7b2, crown2: 0x7f8c97, fin: 0xb8c2ca,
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
  const { district, s, h, wallColour, coverage, litProb, style } = spec;
  const variant = style.variant;
  const rng = mulberry32(seed);
  const rows = Math.max(1, Math.round(h / FLOOR_H));
  const cols = Math.max(2, Math.round(s / 3));
  const W = Math.round(s * PPM);
  const H = Math.round(h * PPM);
  const px = W / cols;
  const py = H / rows;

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
  } else if (district === 'I') {
    // corrugated painted steel: vertical ribs
    for (let x = 0; x < W; x += 4) {
      col.fillStyle = 'rgba(255,255,255,0.07)'; col.fillRect(x, 0, 2, H);
      col.fillStyle = 'rgba(0,0,0,0.12)'; col.fillRect(x + 2, 0, 2, H);
      bmp.fillStyle = 'rgb(150,150,150)'; bmp.fillRect(x, 0, 2, H);
      bmp.fillStyle = 'rgb(100,100,100)'; bmp.fillRect(x + 2, 0, 2, H);
    }
    orm.fillStyle = 'rgb(255,150,170)'; orm.fillRect(0, 0, W, H);
    grain(col, W, H, 10, rng, 0.22);
  } else if (district !== 'D') {
    grain(col, W, H, 14, rng, 0.18);
  }
  if (district !== 'D') grain(bmp, W, H, 16, rng, 0); // glass towers stay smooth

  // floor lines (C, D)
  if (district === 'C' || district === 'D') {
    for (let r = 1; r < rows; r++) {
      const y = Math.round(r * py);
      col.fillStyle = 'rgba(0,0,0,0.12)'; col.fillRect(0, y, W, 1);
      bmp.fillStyle = 'rgb(105,105,105)'; bmp.fillRect(0, y, W, 1);
    }
  }
  // concrete panel joints between windows (C, punched variant)
  if (district === 'C' && variant === 0) {
    for (let c = 0; c <= cols; c++) {
      const x = Math.round(c * px);
      col.fillStyle = 'rgba(0,0,0,0.09)'; col.fillRect(x, 0, 1, H);
      bmp.fillStyle = 'rgb(108,108,108)'; bmp.fillRect(x, 0, 1, H);
    }
  }
  // industrial: paint stripe under the clerestory
  if (district === 'I') {
    const sy = Math.round(py) - 4;
    col.fillStyle = rgbStr(style.accent); col.fillRect(0, sy, W, 9);
    bmp.fillStyle = 'rgb(140,140,140)'; bmp.fillRect(0, sy, W, 9);
  }

  const frameCol = district === 'R' ? '#ece7dc' : district === 'D' ? '#2b333b' : '#8a9096';
  const sq = Math.sqrt(coverage);
  const glassRects = [];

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
      const pool = rng() < COOL_SHARE[district] ? COOL_LIT : WARM_LIT;
      const c = pool[Math.floor(rng() * pool.length)];
      const a = 0.35 + rng() * 0.25; // 0.35..0.6, never clips
      em.fillStyle = `rgb(${(c[0] * a) | 0},${(c[1] * a) | 0},${(c[2] * a) | 0})`;
      em.fillRect(gx, gy, gw, gh);
    }
    if (o.reflect) glassRects.push([gx, gy, gw, gh]);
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
    // entrance canopy + lamp
    col.fillStyle = '#d6d1c6'; col.fillRect(dx - 6, dy - 6, dw + 12, 3);
    col.fillStyle = 'rgba(0,0,0,0.3)'; col.fillRect(dx - 6, dy - 3, dw + 12, 2);
    em.fillStyle = 'rgb(200,170,110)'; em.fillRect(dx + Math.round(dw / 2) - 2, dy - 1, 4, 2);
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
    // yellow bollards either side
    col.fillStyle = '#e0b020';
    col.fillRect(gx - 6, gy + gh - 12, 3, 12);
    col.fillRect(gx + gw + 3, gy + gh - 12, 3, 12);
  }

  function drawSteelDoor(x, y) {
    const dw = Math.round(1.2 * PPM), dh = Math.round(2.4 * PPM);
    const dx = Math.round(x + (px - dw) / 2), dy = Math.round(y + py - dh);
    col.fillStyle = '#3d4a56'; col.fillRect(dx, dy, dw, dh);
    col.strokeStyle = '#22282d'; col.lineWidth = 2; col.strokeRect(dx, dy, dw, dh);
    bmp.fillStyle = 'rgb(95,95,95)'; bmp.fillRect(dx, dy, dw, dh);
    orm.fillStyle = 'rgb(255,110,190)'; orm.fillRect(dx, dy, dw, dh);
    em.fillStyle = 'rgb(210,190,130)'; em.fillRect(dx + Math.round(dw / 2) - 2, dy - 6, 4, 3);
  }

  // Horizontal louvres (mechanical floors, crown screen, industrial vents).
  function drawLouvers(x, y, w, hh) {
    const gx = Math.round(x), gy = Math.round(y), gw = Math.ceil(w) + 1, gh = Math.round(hh);
    col.fillStyle = '#3a424a'; col.fillRect(gx, gy, gw, gh);
    for (let yy = gy + 1; yy < gy + gh; yy += 4) {
      col.fillStyle = 'rgba(255,255,255,0.12)'; col.fillRect(gx, yy, gw, 1);
      col.fillStyle = 'rgba(0,0,0,0.35)'; col.fillRect(gx, yy + 2, gw, 1);
      bmp.fillStyle = 'rgb(165,165,165)'; bmp.fillRect(gx, yy, gw, 2);
    }
    orm.fillStyle = 'rgb(255,120,190)'; orm.fillRect(gx, gy, gw, gh);
  }

  // Lit shop sign on a fascia band.
  function drawSign(x, y) {
    const sx = Math.round(x + px * 0.1), sy = Math.round(y + py * 0.05);
    const sw = Math.round(px * 0.8), sh = Math.round(py * 0.14);
    const sc = SIGN_COLOURS[Math.floor(rng() * SIGN_COLOURS.length)];
    col.fillStyle = rgbStr(sc, 0.55); col.fillRect(sx, sy, sw, sh);
    em.fillStyle = rgbStr(sc, 0.62); em.fillRect(sx, sy, sw, sh);
    let lx = sx + 3;
    while (lx < sx + sw - 6) {
      const lw = 2 + Math.floor(rng() * 4);
      col.fillStyle = 'rgba(255,255,255,0.85)'; col.fillRect(lx, sy + 2, lw, sh - 4);
      em.fillStyle = rgbStr([255, 255, 255], 0.8); em.fillRect(lx, sy + 2, lw, sh - 4);
      lx += lw + 2;
    }
  }

  function drawAwning(x, gy) {
    const ax = Math.round(x + px * 0.02), aw = Math.round(px * 0.96), ah = Math.round(py * 0.13);
    const base = AWNING_COLOURS[Math.floor(rng() * AWNING_COLOURS.length)];
    col.fillStyle = base; col.fillRect(ax, Math.round(gy), aw, ah);
    for (let sx2 = ax; sx2 < ax + aw; sx2 += 8) {
      col.fillStyle = 'rgba(255,255,255,0.22)'; col.fillRect(sx2, Math.round(gy), 4, ah);
    }
    col.fillStyle = 'rgba(0,0,0,0.3)'; col.fillRect(ax, Math.round(gy) + ah, aw, 3);
    bmp.fillStyle = 'rgb(160,160,160)'; bmp.fillRect(ax, Math.round(gy), aw, ah);
  }

  function drawBalcony(x, y) {
    const bx = Math.round(x + px * 0.06), bw = Math.round(px * 0.88), by = Math.round(y + py - 5);
    const rh = Math.round(1.0 * PPM);
    col.fillStyle = '#d2cdc2'; col.fillRect(bx, by, bw, 4);
    col.fillStyle = 'rgba(0,0,0,0.3)'; col.fillRect(bx, by + 4, bw, 2);
    col.fillStyle = 'rgba(190,210,220,0.22)'; col.fillRect(bx, by - rh, bw, rh);
    col.fillStyle = '#2b3036'; col.fillRect(bx, by - rh, bw, 2);
    for (let i = 0; i <= 4; i++) col.fillRect(bx + Math.round((i * (bw - 1)) / 4), by - rh, 1, rh);
    bmp.fillStyle = 'rgb(190,190,190)'; bmp.fillRect(bx, by, bw, 4);
  }

  // --- windows and ground floors
  const doorCol = Math.floor(cols / 2);
  const balcony = [];
  for (let c = 0; c < cols; c++) balcony.push(rng() < 0.55); // whole stacks share a balcony
  const mechRow = district === 'D' && h >= 80 ? Math.round(rows * 0.5) : -1;

  for (let r = 0; r < rows; r++) {
    const y = r * py;
    const ground = r === rows - 1;
    const top = r === 0;
    // Cluster lit-ness per floor, with a few exceptions either way.
    const floorLit = rng() < litProb;
    const lit = () => (floorLit ? rng() < 0.9 : rng() < 0.03);

    for (let c = 0; c < cols; c++) {
      const x = c * px;

      if (district === 'I') {
        if (ground) {
          if (c % 2 === 0) drawRoller(x, y);
          else if (c === 1) drawSteelDoor(x, y);
          continue;
        }
        if (top) {
          drawGlass(x + px * 0.05, y + py * 0.2, px * 0.9, py * 0.42, {
            base: style.glass, lit: lit(), recess: true, frame: '#6a7278', reflect: true,
          });
          continue;
        }
        if (r === 1 && rows >= 5 && c % 2 === 1) drawLouvers(x + px * 0.3, y + py * 0.3, px * 0.4, py * 0.3);
        continue;
      }

      if (district === 'D' && (top || r === mechRow)) {
        drawLouvers(x, y + py * 0.08, px, py * 0.84);
        continue;
      }

      if (ground && district === 'D') {
        // tall glazed lobby
        drawGlass(x + px * 0.03, y + py * 0.16, px * 0.94, py * 0.8, {
          base: [40, 56, 70], lit: floorLit || rng() < 0.5, frame: '#1f262c', frameW: 3, recess: false, reflect: true,
        });
        continue;
      }
      if (ground && district === 'C') {
        // storefront: fascia + lit sign + glass (+ awning)
        const gy = y + py * 0.24;
        col.fillStyle = rgbStr(wall, 0.55);
        col.fillRect(Math.round(x), Math.round(y), Math.ceil(px), Math.round(gy - y));
        if (rng() < 0.7) drawSign(x, y);
        drawGlass(x + px * 0.04, gy, px * 0.92, py * 0.72, {
          base: [40, 56, 70], lit: rng() < (floorLit ? 0.8 : 0.15), muntin: true,
          frame: '#1f262c', frameW: 2.5, recess: false, reflect: true,
        });
        if (rng() < 0.3) drawAwning(x, gy);
        continue;
      }
      if (ground && district === 'R' && c === doorCol) {
        drawDoor(x, y);
        continue;
      }

      if (district === 'R') {
        if (!ground && balcony[c]) {
          drawGlass(x + px * 0.14, y + py * 0.1, px * 0.72, py * 0.72, {
            base: style.glass, lit: lit(), blinds: 0.35, recess: true, muntin: true, reflect: true,
          });
          drawBalcony(x, y);
        } else {
          const gw = px * sq, gh = py * sq;
          drawGlass(x + (px - gw) / 2, y + (py - gh) / 2, gw, gh, {
            base: style.glass, lit: lit(), blinds: 0.45, recess: true, sill: true,
            muntin: true, cross: true, reflect: true,
          });
        }
        continue;
      }

      if (district === 'C') {
        if (variant === 1) {
          // ribbon glazing between spandrel panels
          const gy = y + py * 0.2, gh = py * 0.56;
          const sy = Math.round(gy + gh), sh = Math.round(y + py - (gy + gh));
          col.fillStyle = '#5d6870'; col.fillRect(Math.round(x), sy, Math.ceil(px) + 1, sh);
          bmp.fillStyle = 'rgb(145,145,145)'; bmp.fillRect(Math.round(x), sy, Math.ceil(px) + 1, sh);
          orm.fillStyle = 'rgb(255,110,170)'; orm.fillRect(Math.round(x), sy, Math.ceil(px) + 1, sh);
          drawGlass(x, gy, px + 1, gh, {
            base: style.glass, lit: lit(), blinds: 0.3, recess: true, frame: '#6f777d', frameW: 1.5, reflect: true,
          });
        } else {
          // punched window with a sun-shade fin above
          const gw = px * sq, gh = py * sq;
          const gx = x + (px - gw) / 2, gy = y + (py - gh) / 2;
          drawGlass(gx, gy, gw, gh, {
            base: style.glass, lit: lit(), blinds: 0.25, recess: true, muntin: true, reflect: true,
          });
          const sy = Math.round(gy) - 3;
          col.fillStyle = '#b7bdc1'; col.fillRect(Math.round(gx) - 3, sy, Math.round(gw) + 6, 3);
          col.fillStyle = 'rgba(0,0,0,0.28)'; col.fillRect(Math.round(gx) - 2, sy + 3, Math.round(gw) + 4, 3);
          bmp.fillStyle = 'rgb(190,190,190)'; bmp.fillRect(Math.round(gx) - 3, sy, Math.round(gw) + 6, 3);
        }
        continue;
      }

      // D: curtain-wall cell = vision glass over a dark spandrel panel
      const gy = y + py * 0.03, gh = py * 0.69;
      const sy = Math.round(gy + gh), sh = Math.round(y + py - (gy + gh));
      col.fillStyle = rgbStr(style.glass, 0.38); col.fillRect(Math.round(x), sy, Math.ceil(px) + 1, sh);
      orm.fillStyle = 'rgb(255,70,200)'; orm.fillRect(Math.round(x), sy, Math.ceil(px) + 1, sh);
      drawGlass(x + 1, gy, px - 2, gh, {
        base: style.glass, lit: lit(), blinds: 0.1, recess: false, sill: false, frameW: 1, reflect: true,
      });
    }
  }

  // Large-scale sky/cloud reflection bands, only on glass.
  if (glassRects.length) {
    const amp = district === 'D' ? 1 : district === 'C' ? 0.8 : 0.45;
    const g = col.createLinearGradient(rng() * W * 0.3, 0, W * (0.7 + rng() * 0.3), H * 0.55);
    let o = 0;
    while (o < 1) {
      const band = 0.05 + rng() * 0.08;
      const a = (0.05 + rng() * 0.11) * amp;
      g.addColorStop(Math.min(1, o), 'rgba(255,255,255,0)');
      g.addColorStop(Math.min(1, o + band * 0.5), `rgba(255,255,255,${a.toFixed(3)})`);
      g.addColorStop(Math.min(1, o + band), 'rgba(255,255,255,0)');
      o += band + 0.04 + rng() * 0.12;
    }
    col.fillStyle = g;
    for (const [gx, gy, gw, gh] of glassRects) col.fillRect(gx, gy, gw, gh);
  }

  // curtain-wall mullions (fins every 4th) and spandrel lines for towers
  if (district === 'D') {
    for (let i = 0; i <= cols; i++) {
      const fin = i % 4 === 0;
      const w = fin ? 4 : 2;
      const x = Math.round(i * px - 0.75) - (fin ? 1 : 0);
      col.fillStyle = fin ? '#3c464f' : '#2b333b'; col.fillRect(x, 0, w, H);
      orm.fillStyle = 'rgb(255,100,200)'; orm.fillRect(x, 0, w, H);
      bmp.fillStyle = fin ? 'rgb(185,185,185)' : 'rgb(160,160,160)'; bmp.fillRect(x, 0, w, H);
    }
    col.fillStyle = '#2b333b'; orm.fillStyle = 'rgb(255,100,200)';
    for (let r = 0; r <= rows; r++) {
      const y = Math.round(r * py - 1);
      col.fillRect(0, y, W, 2); orm.fillRect(0, y, W, 2);
    }
    // LED crown strip + corner lines (glow when setNight > 0)
    const ac = style.accent;
    const ly = Math.round(py) - 5;
    col.fillStyle = rgbStr(ac, 0.85); col.fillRect(0, ly, W, 3);
    em.fillStyle = rgbStr(ac, 0.75); em.fillRect(0, ly, W, 3);
    if (style.corners) {
      col.fillStyle = rgbStr(ac, 0.85); em.fillStyle = rgbStr(ac, 0.75);
      col.fillRect(0, 0, 4, H); col.fillRect(W - 4, 0, 4, H);
      em.fillRect(0, 0, 4, H); em.fillRect(W - 4, 0, 4, H);
    }
  }

  // rain streaks from the cornice (not on glass towers)
  if (district !== 'D') {
    const n = Math.round(W / 22);
    for (let i = 0; i < n; i++) {
      const sx = Math.round(rng() * W), sw = 2 + Math.floor(rng() * 6);
      const sy = Math.round(rng() * H * 0.7), len = Math.round((2 + rng() * 8) * PPM);
      const g = col.createLinearGradient(0, sy, 0, sy + len);
      g.addColorStop(0, `rgba(30,25,20,${(0.05 + rng() * 0.07).toFixed(3)})`);
      g.addColorStop(1, 'rgba(30,25,20,0)');
      col.fillStyle = g; col.fillRect(sx, sy, sw, len);
    }
  }

  // corner ambient occlusion
  const eo = district === 'D' ? 0.1 : 0.18;
  const ew = Math.max(2, Math.round(W * 0.03));
  let eg = col.createLinearGradient(0, 0, ew, 0);
  eg.addColorStop(0, `rgba(0,0,0,${eo})`); eg.addColorStop(1, 'rgba(0,0,0,0)');
  col.fillStyle = eg; col.fillRect(0, 0, ew, H);
  eg = col.createLinearGradient(W, 0, W - ew, 0);
  eg.addColorStop(0, `rgba(0,0,0,${eo})`); eg.addColorStop(1, 'rgba(0,0,0,0)');
  col.fillStyle = eg; col.fillRect(W - ew, 0, ew, H);

  // cornice highlight, shadow under it, and darker plinth
  col.fillStyle = 'rgba(255,255,255,0.12)'; col.fillRect(0, 0, W, Math.round(0.35 * PPM));
  bmp.fillStyle = 'rgb(175,175,175)'; bmp.fillRect(0, 0, W, Math.round(0.35 * PPM));
  if (district !== 'D') {
    const cg = col.createLinearGradient(0, Math.round(0.35 * PPM), 0, Math.round(1.6 * PPM));
    cg.addColorStop(0, 'rgba(0,0,0,0.14)'); cg.addColorStop(1, 'rgba(0,0,0,0)');
    col.fillStyle = cg; col.fillRect(0, Math.round(0.35 * PPM), W, Math.round(1.25 * PPM));
  }
  const pl = Math.round(0.5 * PPM);
  col.fillStyle = 'rgba(0,0,0,0.28)'; col.fillRect(0, H - pl, W, pl);
  bmp.fillStyle = 'rgb(115,115,115)'; bmp.fillRect(0, H - pl, W, pl);

  return {
    map: colourTex(cC),
    emissiveMap: colourTex(cE),
    ormMap: dataTex(cO),
    bumpMap: dataTex(cB), // flat base on towers, so only fins/frames catch light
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
  // membrane seams both ways
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  for (let i = 64; i < size; i += 64) ctx.fillRect(i, 0, 1, size);
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  for (let i = 64; i < size; i += 64) ctx.fillRect(0, i, size, 1);
  // drains
  for (let i = 0; i < 2; i++) {
    const dx = 40 + rng() * 176, dy = 40 + rng() * 176;
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.arc(dx, dy, 5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 1; ctx.stroke();
  }
  grain(ctx, size, size, 26, rng, 0);
  // darker edges under the parapet
  const e = 18;
  for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [
    [0, 0, e, 0, 0, 0, e, size], [size, 0, size - e, 0, size - e, 0, e, size],
    [0, 0, 0, e, 0, 0, size, e], [0, size, 0, size - e, 0, size - e, size, e],
  ]) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(0,0,0,0.3)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(rx, ry, rw, rh);
  }
  return colourTex(c);
}

// ---- roof geometry (merged, vertex-coloured, fixed per archetype+variant) ---
// parts = [{ geo, hex }]. Colours go into a 'color' attribute (use vertexColors).

function mergeGeometries(parts) {
  let n = 0;
  const prepared = parts.map(({ geo, hex }) => {
    const ng = geo.index ? geo.toNonIndexed() : geo;
    n += ng.attributes.position.count;
    if (ng !== geo) geo.dispose();
    return { g: ng, c: new THREE.Color(hex) };
  });
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const clr = new Float32Array(n * 3);
  let o = 0;
  for (const { g, c } of prepared) {
    const cnt = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    uv.set(g.attributes.uv.array, o * 2);
    for (let i = 0; i < cnt; i++) {
      clr[(o + i) * 3] = c.r; clr[(o + i) * 3 + 1] = c.g; clr[(o + i) * 3 + 2] = c.b;
    }
    o += cnt;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(clr, 3));
  return out;
}

const box = (w, hh, d, x, y, z) => new THREE.BoxGeometry(w, hh, d).translate(x, y, z);
const cyl = (r, hh, x, y, z, seg = 8) => new THREE.CylinderGeometry(r, r, hh, seg).translate(x, y, z);
const P = (geo, hex) => ({ geo, hex });

// Local origin = roof surface centre, y up. All parts stay inside +/- s/2.
// Returns { geo, beacons: [[x,y,z], ...] } (beacons are glowing red aircraft lights).
function buildRoofGeometry(district, s, h, rng, style) {
  const parts = [];
  const beacons = [];
  const v = style.variant;
  const ph = district === 'D' ? 1.2 : 0.7;
  const t = 0.4;
  // parapet, flush with the wall so the footprint is unchanged
  parts.push(P(box(s, ph, t, 0, ph / 2, -(s / 2 - t / 2)), ROOF.parapet));
  parts.push(P(box(s, ph, t, 0, ph / 2, s / 2 - t / 2), ROOF.parapet));
  parts.push(P(box(t, ph, s - 2 * t, -(s / 2 - t / 2), ph / 2, 0), ROOF.parapet));
  parts.push(P(box(t, ph, s - 2 * t, s / 2 - t / 2, ph / 2, 0), ROOF.parapet));

  // candidate plant positions on a 3x3 grid
  const step = s / 3.2;
  const cells = [];
  for (let iz = -1; iz <= 1; iz++) {
    for (let ix = -1; ix <= 1; ix++) {
      if (district === 'D' && ix === 0 && iz === 0) continue; // centre is reserved
      cells.push([ix * step, iz * step]);
    }
  }
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  const core = district === 'D' && v === 1 ? cells.shift() : null; // corner core, helipad in the middle

  const solarArray = (x, z) => {
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        const gx = x + (i - 0.5) * 2.4, gz = z + (j - 0.5) * 1.5;
        parts.push(P(new THREE.BoxGeometry(2.2, 0.08, 1.2).rotateX(-0.45).translate(gx, 0.42, gz), ROOF.solar));
      }
    }
  };
  const greenRoof = (x, z) => {
    parts.push(P(box(4, 0.12, 3, x, 0.06, z), ROOF.green));
    for (let i = 0; i < 3; i++) {
      const r = 0.5 + rng() * 0.3;
      parts.push(P(new THREE.IcosahedronGeometry(r, 0).translate(x + (rng() - 0.5) * 2.4, 0.12 + r * 0.8, z + (rng() - 0.5) * 1.6), ROOF.shrub));
    }
  };
  const antenna = (x, base, z) => {
    const mh = 8 + rng() * 8;
    parts.push(P(cyl(0.12, mh, x, base + mh / 2, z), ROOF.steel));
    beacons.push([x, base + mh + 0.3, z]);
  };

  const nUnits = district === 'R' ? 1 + Math.floor(rng() * 2)
    : district === 'C' ? 2 + Math.floor(rng() * 2)
    : district === 'I' ? 1 + Math.floor(rng() * 2)
    : v === 2 ? 2 + Math.floor(rng() * 2) : 2 + Math.floor(rng() * 3);
  for (let i = 0; i < nUnits; i++) {
    const [x, z] = cells[i];
    const w = 1.8 + rng() * 1.4, hh = 1.0 + rng() * 0.8, d = 1.5 + rng() * 0.9;
    parts.push(P(box(w, hh, d, x, hh / 2, z), ROOF.unit));
    if (rng() < 0.6) parts.push(P(cyl(0.5, 0.15, x, hh + 0.075, z), ROOF.fan));
  }

  if (district === 'D') {
    if (v === 0) {
      parts.push(P(box(5, 3.2, 5, 0, 1.6, 0), ROOF.bulkhead)); // elevator bulkhead
      antenna(s * 0.1, 3.2, s * 0.1);
      if (rng() < 0.6) {
        const [tx, tz] = cells[cells.length - 1];
        parts.push(P(cyl(1.6, 2.4, tx, 2.2, tz), ROOF.steel)); // water tank
        for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          parts.push(P(box(0.2, 1.0, 0.2, tx + lx, 0.5, tz + lz), ROOF.steel));
        }
      }
    } else if (v === 1) {
      // helipad in the middle, core in a corner
      parts.push(P(cyl(4.4, 0.15, 0, 0.075, 0, 24), ROOF.dark));
      parts.push(P(new THREE.TorusGeometry(4.0, 0.08, 4, 24).rotateX(Math.PI / 2).translate(0, 0.19, 0), ROOF.yellow));
      parts.push(P(box(0.35, 0.05, 2.4, -0.9, 0.175, 0), ROOF.white));
      parts.push(P(box(0.35, 0.05, 2.4, 0.9, 0.175, 0), ROOF.white));
      parts.push(P(box(1.45, 0.05, 0.35, 0, 0.175, 0), ROOF.white));
      parts.push(P(box(4, 3, 4, core[0], 1.5, core[1]), ROOF.bulkhead));
      antenna(core[0], 3, core[1]);
    } else {
      // stepped crown, spire and corner fins
      parts.push(P(box(9, 2.2, 9, 0, 1.1, 0), ROOF.crown1));
      parts.push(P(box(5.4, 2.2, 5.4, 0, 3.3, 0), ROOF.crown2));
      parts.push(P(box(2.2, 1.6, 2.2, 0, 5.2, 0), ROOF.bulkhead));
      antenna(0, 6, 0);
      for (const [fx, fz] of [[-4, -4], [4, -4], [-4, 4], [4, 4]]) {
        parts.push(P(box(0.5, 4.6, 0.5, fx, 2.3, fz), ROOF.fin));
        beacons.push([fx, 4.9, fz]);
      }
    }
  } else if (district === 'R') {
    parts.push(P(box(0.8, 2, 0.8, s * 0.22, 1, -s * 0.22), ROOF.brick)); // chimney
    if (rng() < 0.5) { const [x, z] = cells[nUnits]; solarArray(x, z); }
    if (rng() < 0.4) { const [x, z] = cells[nUnits + 1]; greenRoof(x, z); }
  } else if (district === 'C') {
    { const [x, z] = cells[nUnits]; parts.push(P(box(3.6, 2.6, 3.0, x, 1.3, z), ROOF.bulkhead)); } // lift overrun
    if (rng() < 0.5) { const [x, z] = cells[nUnits + 1]; solarArray(x, z); }
    if (rng() < 0.4) { const [x, z] = cells[nUnits + 2]; greenRoof(x, z); }
  } else if (district === 'I') {
    parts.push(P(cyl(0.4, 3, -s * 0.3, 1.5, -s * 0.1), ROOF.steel));
    parts.push(P(cyl(0.6, 5, -s * 0.3, 2.5, s * 0.15), ROOF.steel));
    for (const zz of [-0.28, 0.28]) parts.push(P(box(s * 0.4, 0.5, 1.6, s * 0.12, 0.25, zz * s), ROOF.glass)); // roof lights
    if (rng() < 0.7) { const [x, z] = cells[nUnits]; solarArray(x, z); }
    if (rng() < 0.7) { const [x, z] = cells[nUnits + 1]; solarArray(x, z); }
  }
  return { geo: mergeGeometries(parts), beacons };
}

// ---- optional: sky environment for glass reflections ------------------------
// Usage: scene.environment = createSkyEnvironment(renderer);
//        scene.environmentIntensity = 0.6; // if your three.js version has it

export function createSkyEnvironment(renderer, opts = {}) {
  const sunPos = opts.sun || [-20, 30, 12];
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(50, 32, 16);
  const pos = geo.attributes.position;
  const colours = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 50; // -1..1
    if (y > 0) {
      const k = Math.pow(y, 0.6); // hazy horizon rising to deeper blue
      c.setRGB(0.92 - 0.55 * k, 0.94 - 0.38 * k, 0.97 - 0.1 * k);
    } else c.setRGB(0.3 + 0.1 * y, 0.3 + 0.1 * y, 0.32 + 0.1 * y); // ground bounce
    colours.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  const skyMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(geo, skyMat));

  // a few soft cloud puffs so tall glass catches varied reflections
  const crng = mulberry32(55);
  const cloudGeo = new THREE.SphereGeometry(8, 12, 8);
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (let i = 0; i < 7; i++) {
    const a = crng() * Math.PI * 2, el = 0.25 + crng() * 0.5;
    const cloud = new THREE.Mesh(cloudGeo, cloudMat);
    cloud.position.set(Math.cos(a) * 36 * Math.cos(el), 36 * Math.sin(el), Math.sin(a) * 36 * Math.cos(el));
    cloud.scale.set(2.2, 0.45, 1);
    cloud.lookAt(0, 0, 0);
    envScene.add(cloud);
  }

  const sunGeo = new THREE.SphereGeometry(5, 16, 8);
  const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff2d0 });
  const sun = new THREE.Mesh(sunGeo, sunMat);
  sun.position.set(sunPos[0], sunPos[1], sunPos[2]);
  envScene.add(sun);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  for (const d of [geo, cloudGeo, sunGeo, skyMat, cloudMat, sunMat]) d.dispose();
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
  const lrng = mulberry32(1337); // local stream: variants, rotation, shading (unchanged order)
  const trng = mulberry32(9001); // local stream: colour tint only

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
            perArch[key] = { district, s, h, wallColour, styleIdx: list.indexOf(arch), variants: [[], []] };
          }
          perArch[key].variants[lrng() < 0.5 ? 0 : 1].push({
            bx: cx + gx,
            bz: cz + gz,
            rot: Math.floor(lrng() * 4),
            shade: 0.9 + lrng() * 0.14,
            warm: trng() - 0.5,
          });
          footprints.push({ cx, cz, bx: cx + gx, bz: cz + gz, s });
        }
      }
    }
  }

  // Shared materials
  const roofMat = new THREE.MeshStandardMaterial({ map: makeRoofTexture(), roughness: 0.95, metalness: 0 });
  const propMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.7, metalness: 0.3 });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0x4a0808 }); // brightens at night
  const facadeMats = [];

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const shadeCol = new THREE.Color();
  let totalTriangles = 0;

  const finish = (im, shadows = true) => {
    im.castShadow = shadows;
    im.receiveShadow = shadows;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.instanceMatrix.needsUpdate = true;
    if (typeof im.computeBoundingSphere === 'function') im.computeBoundingSphere();
    else im.frustumCulled = false;
  };

  for (const key of Object.keys(perArch)) {
    const { district, s, h, wallColour, styleIdx, variants } = perArch[key];
    const style = { ...STYLES[district][styleIdx], variant: styleIdx };
    const spec = {
      district, s, h, wallColour, style,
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

    // Merge both variants into one InstancedMesh per key (variants differ only in
    // per-instance rotation/color, not geometry), halving draw calls.
    const allBuildings = variants.flat();
    if (allBuildings.length === 0) return;

    const volumeIM = new THREE.InstancedMesh(boxGeo, materials, allBuildings.length);
    const roofGeo = buildRoofGeometry(district, s, h, mulberry32(hashStr(key + 'roof')), style);
    const roofIM = new THREE.InstancedMesh(roofGeo.geo, propMat, allBuildings.length);

    let beaconIM = null;
    let beaconTris = 0;
    if (roofGeo.beacons.length) {
      const bg = mergeGeometries(roofGeo.beacons.map(([bx, by, bz]) => (
        { geo: new THREE.SphereGeometry(0.35, 8, 6).translate(bx, by, bz), hex: 0xff3030 })));
      beaconIM = new THREE.InstancedMesh(bg, beaconMat, allBuildings.length);
      beaconTris = bg.attributes.position.count / 3;
    }

    allBuildings.forEach((b, idx) => {
      quat.setFromAxisAngle(up, (b.rot * Math.PI) / 2);
      // slight per-instance brightness plus a warm/cool tint
      shadeCol.setRGB(b.shade * (1 + b.warm * 0.06), b.shade, b.shade * (1 - b.warm * 0.06));

      pos.set(b.bx, h / 2, b.bz);
      matrix.compose(pos, quat, one);
      volumeIM.setMatrixAt(idx, matrix);
      volumeIM.setColorAt(idx, shadeCol);

      pos.set(b.bx, h, b.bz);
      matrix.compose(pos, quat, one);
      roofIM.setMatrixAt(idx, matrix);
      roofIM.setColorAt(idx, shadeCol);
      if (beaconIM) beaconIM.setMatrixAt(idx, matrix);
    });

    finish(volumeIM);
    finish(roofIM);
    group.add(volumeIM);
    group.add(roofIM);
    if (beaconIM) {
      finish(beaconIM, false);
      group.add(beaconIM);
    }

    totalTriangles += (10 + roofGeo.geo.attributes.position.count / 3 + beaconTris) * allBuildings.length;
  }

  // Step 3c hook: group.userData.setNight(0..1) turns on lit windows, shop signs,
  // LED crowns and the red aircraft beacons.
  group.userData.facadeMaterials = facadeMats;
  group.userData.beaconMaterial = beaconMat;
  group.userData.setNight = (t) => {
    for (const m of facadeMats) m.emissiveIntensity = t * 1.2;
    beaconMat.color.setRGB(0.28 + 0.72 * t, 0.02, 0.02);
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
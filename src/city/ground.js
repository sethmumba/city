// Ground + river (realism pass 2).
// Same layout and API as before: two ground boxes (top y = -0.1, bottom y = -6.5),
// river bed, water plane, two embankment walls from bed up to sidewalk top.
// Every dimension is unchanged. createGround() still returns a Group with
// userData.update(t) and userData.setRiver(level).
//
// What's new in this pass:
//  - Ground: world-space macro variation (two low-frequency noise octaves,
//    sampled in the shader) multiplies the tiling soil texture, so the 12 m
//    repeat is no longer visible. Added pebbles, dry grass and clover patches.
//  - Soil sides: layered strata texture instead of a flat colour.
//  - Embankment: per-stone bump (domed faces, chipped edges), per-stone warm/cool
//    tint, cracks, moss/lichen, and a roughness map so the wet lower band is
//    glossy while the dry stone above stays matte.
//  - River bed: baked caustic light web, darker silt in the middle.
//  - Water: second normal layer (clearcoat normal map) scrolling in another
//    direction and scale, which gives the criss-cross ripple and sun glitter.
//  - Foam strip now drifts slowly along the wall.
//  - Water reflections still need scene.environment.
//  - Local seeded PRNG only; the shared rand() stream is untouched.

import * as THREE from 'three';
import { CITY, COLOUR } from '../config.js';
import { createTerrain } from './terrain.js';

// ---- helpers ---------------------------------------------------------------

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const css = (c) => '#' + new THREE.Color(c).getHexString();
const shade = (c, k) => '#' + new THREE.Color(c).multiplyScalar(k).getHexString();

function mkCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function makeTex(canvas, { srgb = true, repeat = [1, 1] } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.repeat.set(repeat[0], repeat[1]);
  t.needsUpdate = true;
  return t;
}

function grain(ctx, W, H, amp, rng) {
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * amp;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

// run a draw function at all 9 wrapped offsets so the tile stays seamless
function wrapped(W, H, fn) {
  for (const dx of [-W, 0, W]) for (const dy of [-H, 0, H]) fn(dx, dy);
}

// ---- macro variation map (tileable, sampled in world space) -----------------
// R = broad patches, G = finer mottling. Integer frequencies keep it seamless.

function makeMacroCanvas() {
  const N = 256;
  const c = mkCanvas(N, N);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(N, N);
  const rng = mulberry32(909);
  const mk = (n) => Array.from({ length: n }, () => ({
    kx: 1 + Math.floor(rng() * 5) * (rng() < 0.5 ? -1 : 1) || 1,
    ky: 1 + Math.floor(rng() * 5) * (rng() < 0.5 ? -1 : 1) || 1,
    p: rng() * 6.283, a: 0.5 + rng(),
  }));
  const A = mk(7), B = mk(9);
  const TAU = Math.PI * 2;
  const field = (list, x, y, scale) => {
    let s = 0, w = 0;
    for (const o of list) {
      s += o.a * Math.sin(TAU * (o.kx * scale * x + o.ky * scale * y) / N + o.p);
      w += o.a;
    }
    return 0.5 + 0.5 * (s / w) * 1.6;
  };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      img.data[i] = Math.max(0, Math.min(1, field(A, x, y, 1))) * 255;
      img.data[i + 1] = Math.max(0, Math.min(1, field(B, x, y, 2))) * 255;
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---- ground tile (12 m) ----------------------------------------------------

const GROUND_TILE = 12;

function makeGroundCanvas(base) {
  const S = 512;
  const c = mkCanvas(S, S);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const rng = mulberry32(101);
  ctx.fillStyle = css(base);
  ctx.fillRect(0, 0, S, S);

  // large soft tonal patches (lighter / darker / warmer / cooler)
  for (let i = 0; i < 70; i++) {
    const x = rng() * S, y = rng() * S, r = 60 + rng() * 220;
    const tint = [
      [255, 255, 255], [0, 0, 0], [120, 90, 40], [40, 80, 40], [150, 130, 70],
    ][Math.floor(rng() * 5)];
    const a = 0.05 + rng() * 0.09;
    wrapped(S, S, (dx, dy) => {
      const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      g.addColorStop(0, `rgba(${tint[0]},${tint[1]},${tint[2]},${a})`);
      g.addColorStop(1, `rgba(${tint[0]},${tint[1]},${tint[2]},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    });
  }

  // clover / moss patches: clusters of small green dots
  for (let i = 0; i < 26; i++) {
    const cx = rng() * S, cy = rng() * S, r = 20 + rng() * 40;
    for (let k = 0; k < 90; k++) {
      const a = rng() * 6.283, d = Math.sqrt(rng()) * r;
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      const rr = 1 + rng() * 2.2;
      ctx.fillStyle = `rgba(${40 + rng() * 30},${70 + rng() * 40},${30 + rng() * 20},0.35)`;
      wrapped(S, S, (dx, dy) => {
        ctx.beginPath(); ctx.arc(x + dx, y + dy, rr, 0, 6.283); ctx.fill();
      });
    }
  }

  // dry grass blades and specks
  for (let i = 0; i < 9000; i++) {
    const x = rng() * S, y = rng() * S, len = 3 + rng() * 8;
    const ang = -Math.PI / 2 + (rng() - 0.5) * 1.4;
    const r = rng();
    ctx.strokeStyle = r < 0.4 ? 'rgba(0,0,0,0.13)'
      : r < 0.7 ? 'rgba(255,255,255,0.09)'
      : r < 0.85 ? 'rgba(170,150,80,0.16)' : 'rgba(60,90,40,0.16)';
    ctx.lineWidth = 1;
    wrapped(S, S, (dx, dy) => {
      ctx.beginPath();
      ctx.moveTo(x + dx, y + dy);
      ctx.lineTo(x + dx + Math.cos(ang) * len, y + dy + Math.sin(ang) * len);
      ctx.stroke();
    });
  }

  // small pebbles with a shadow
  for (let i = 0; i < 260; i++) {
    const x = rng() * S, y = rng() * S, rx = 1.2 + rng() * 2.6, ry = rx * (0.6 + rng() * 0.4);
    const v = 90 + rng() * 80;
    const rot = rng() * 3;
    wrapped(S, S, (dx, dy) => {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath(); ctx.ellipse(x + dx + 1, y + dy + 1.2, rx, ry, rot, 0, 6.283); ctx.fill();
      ctx.fillStyle = `rgba(${v},${v - 6},${v - 18},0.9)`;
      ctx.beginPath(); ctx.ellipse(x + dx, y + dy, rx, ry, rot, 0, 6.283); ctx.fill();
    });
  }
  grain(ctx, S, S, 24, rng);
  return c;
}

// strata for the exposed soil sides of the ground boxes
function makeSoilSideCanvas(base) {
  const W = 256, H = 256;
  const c = mkCanvas(W, H);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const rng = mulberry32(111);
  ctx.fillStyle = shade(base, 0.45);
  ctx.fillRect(0, 0, W, H);
  let y = 0;
  while (y < H) {
    const h = 6 + rng() * 26;
    const k = 0.75 + rng() * 0.55;
    ctx.fillStyle = `rgba(${(90 * k) | 0},${(70 * k) | 0},${(48 * k) | 0},0.45)`;
    ctx.fillRect(0, y, W, h);
    y += h;
  }
  for (let i = 0; i < 220; i++) {
    const x = rng() * W, yy = rng() * H, r = 1 + rng() * 3;
    ctx.fillStyle = rng() < 0.5 ? 'rgba(0,0,0,0.3)' : 'rgba(170,150,120,0.35)';
    wrapped(W, H, (dx, dy) => {
      ctx.beginPath(); ctx.ellipse(x + dx, yy + dy, r, r * 0.7, rng() * 3, 0, 6.283); ctx.fill();
    });
  }
  grain(ctx, W, H, 26, rng);
  return c;
}

// ---- river bed tile (8 m) --------------------------------------------------

const BED_TILE = 8;

function makeBedCanvas() {
  const S = 512;
  const c = mkCanvas(S, S);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const rng = mulberry32(202);
  ctx.fillStyle = '#4a4a3e';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 40; i++) {
    const x = rng() * S, y = rng() * S, r = 50 + rng() * 150;
    const a = 0.08 + rng() * 0.1;
    const tint = rng() < 0.5 ? '0,0,0' : '110,100,70';
    wrapped(S, S, (dx, dy) => {
      const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      g.addColorStop(0, `rgba(${tint},${a})`);
      g.addColorStop(1, `rgba(${tint},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    });
  }
  // pebbles, small to large
  for (let i = 0; i < 900; i++) {
    const big = rng() < 0.08;
    const x = rng() * S, y = rng() * S;
    const rx = (big ? 5 : 1.5) + rng() * (big ? 6 : 3.5), ry = rx * (0.6 + rng() * 0.4);
    const v = 60 + rng() * 90;
    const rot = rng() * 3;
    wrapped(S, S, (dx, dy) => {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath(); ctx.ellipse(x + dx + 1.5, y + dy + 2, rx, ry * 0.9, rot, 0, 6.283); ctx.fill();
      ctx.fillStyle = `rgba(${v},${v - 4},${v - 14},0.9)`;
      ctx.beginPath(); ctx.ellipse(x + dx, y + dy, rx, ry, rot, 0, 6.283); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath(); ctx.ellipse(x + dx - rx * 0.25, y + dy - ry * 0.3, rx * 0.5, ry * 0.4, rot, 0, 6.283); ctx.fill();
    });
  }
  grain(ctx, S, S, 18, rng);

  // baked caustic web: thin bright wobbly loops, additive
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 170; i++) {
    const cx = rng() * S, cy = rng() * S, r = 14 + rng() * 34;
    ctx.strokeStyle = `rgba(120,160,150,${0.05 + rng() * 0.06})`;
    ctx.lineWidth = 1 + rng() * 1.5;
    const ph = rng() * 6.283, wob = 0.25 + rng() * 0.25;
    wrapped(S, S, (dx, dy) => {
      ctx.beginPath();
      for (let a = 0; a <= 6.4; a += 0.2) {
        const rr = r * (1 + wob * Math.sin(a * 3 + ph));
        const px = cx + dx + Math.cos(a) * rr, py = cy + dy + Math.sin(a) * rr * 0.8;
        if (a === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    });
  }
  ctx.globalCompositeOperation = 'source-over';
  return c;
}

// ---- embankment masonry (12 m wide tile, full wall height) -----------------

const WALL_TILE = 12;
const WALL_PPM = 40;

function makeWallCanvases(base, wallH) {
  const W = WALL_TILE * WALL_PPM;
  const H = Math.round(wallH * WALL_PPM);
  const colC = mkCanvas(W, H), bmpC = mkCanvas(W, H), rouC = mkCanvas(W, H);
  const col = colC.getContext('2d', { willReadFrequently: true });
  const bmp = bmpC.getContext('2d');
  const rou = rouC.getContext('2d');
  const rng = mulberry32(303);
  const baseRGB = new THREE.Color(base).multiplyScalar(255);

  col.fillStyle = '#6f6a5f'; col.fillRect(0, 0, W, H);   // mortar
  bmp.fillStyle = 'rgb(60,60,60)'; bmp.fillRect(0, 0, W, H);
  rou.fillStyle = 'rgb(255,235,255)'; rou.fillRect(0, 0, W, H); // G channel = roughness

  const clampB = (v) => Math.max(0, Math.min(255, v | 0));
  const stones = [];
  const courseH = Math.round(0.4 * WALL_PPM);
  for (let y = 0; y < H; y += courseH) {
    const h = Math.min(courseH, H - y) - 2;
    let x = 0;
    while (x < W) {
      let w = Math.round((0.6 + rng() * 0.8) * WALL_PPM);
      if (W - x - w < 0.4 * WALL_PPM) w = W - x; // end exactly on the tile edge
      const k = 0.78 + rng() * 0.4;
      const warm = (rng() - 0.5) * 0.12;
      const r = clampB(baseRGB.r * k * (1 + warm));
      const g = clampB(baseRGB.g * k);
      const b = clampB(baseRGB.b * k * (1 - warm));
      col.fillStyle = `rgb(${r},${g},${b})`;
      col.fillRect(x + 1, y + 1, w - 2, h);
      stones.push({ x: x + 1, y: y + 1, w: w - 2, h, r, g, b });

      // domed bump: bright centre, darker toward the edges
      const cx = x + 1 + (w - 2) / 2, cy = y + 1 + h / 2;
      const grd = bmp.createRadialGradient(cx, cy, 1, cx, cy, Math.max(w, h) * 0.6);
      const lv = 150 + ((rng() * 40) | 0);
      grd.addColorStop(0, `rgb(${lv},${lv},${lv})`);
      grd.addColorStop(1, `rgb(${lv - 55},${lv - 55},${lv - 55})`);
      bmp.fillStyle = grd;
      bmp.fillRect(x + 1, y + 1, w - 2, h);
      x += w;
    }
  }
  grain(col, W, H, 22, rng);

  // per-stone surface pits and chipped corners
  for (const s of stones) {
    const n = 4 + ((rng() * 9) | 0);
    for (let i = 0; i < n; i++) {
      const px = s.x + rng() * s.w, py = s.y + rng() * s.h, r = 0.6 + rng() * 1.8;
      col.fillStyle = 'rgba(0,0,0,0.16)';
      col.beginPath(); col.arc(px, py, r, 0, 6.283); col.fill();
      bmp.fillStyle = 'rgba(0,0,0,0.5)';
      bmp.beginPath(); bmp.arc(px, py, r, 0, 6.283); bmp.fill();
    }
    if (rng() < 0.3) {
      const cs = 2 + rng() * 4, right = rng() < 0.5, top = rng() < 0.5;
      const px = right ? s.x + s.w : s.x, py = top ? s.y : s.y + s.h;
      bmp.fillStyle = 'rgb(60,60,60)';
      bmp.beginPath();
      bmp.moveTo(px, py);
      bmp.lineTo(px + (right ? -cs : cs), py);
      bmp.lineTo(px, py + (top ? cs : -cs));
      bmp.fill();
      col.fillStyle = '#6f6a5f';
      col.beginPath();
      col.moveTo(px, py);
      col.lineTo(px + (right ? -cs : cs), py);
      col.lineTo(px, py + (top ? cs : -cs));
      col.fill();
    }
    // occasional hairline crack
    if (rng() < 0.12) {
      let px = s.x + rng() * s.w, py = s.y + 1;
      col.strokeStyle = 'rgba(0,0,0,0.35)'; col.lineWidth = 1;
      bmp.strokeStyle = 'rgba(0,0,0,0.7)'; bmp.lineWidth = 1;
      col.beginPath(); bmp.beginPath();
      col.moveTo(px, py); bmp.moveTo(px, py);
      for (let t = 0; t < 6; t++) {
        px += (rng() - 0.5) * 4; py += s.h / 6;
        col.lineTo(px, py); bmp.lineTo(px, py);
      }
      col.stroke(); bmp.stroke();
    }
  }

  // drip streaks from the top
  for (let i = 0; i < 40; i++) {
    const x = 4 + rng() * (W - 8), len = 40 + rng() * 150;
    const g = col.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0, 'rgba(20,20,15,0.17)');
    g.addColorStop(1, 'rgba(20,20,15,0)');
    col.fillStyle = g;
    col.fillRect(x, 0, 2 + rng() * 3, len);
  }

  // lichen / moss clumps, denser lower down
  for (let i = 0; i < 260; i++) {
    const yy = Math.pow(rng(), 0.7) * H;
    const x = rng() * W, r = 2 + rng() * 6;
    const isMoss = rng() < 0.6;
    col.fillStyle = isMoss
      ? `rgba(${40 + rng() * 25},${70 + rng() * 40},${30 + rng() * 15},${0.12 + yy / H * 0.25})`
      : `rgba(${170 + rng() * 40},${170 + rng() * 40},${120 + rng() * 40},0.14)`;
    wrapped(W, H, (dx, dy) => {
      if (Math.abs(dy) > 0) return;
      for (let k = 0; k < 5; k++) {
        col.beginPath();
        col.arc(x + dx + (rng() - 0.5) * r * 2, yy + (rng() - 0.5) * r, r * (0.3 + rng() * 0.5), 0, 6.283);
        col.fill();
      }
    });
  }

  // waterline: wet/algae band below, tide mark just above
  const yWater = Math.round((CITY.sidewalkY - CITY.waterY) * WALL_PPM);
  const tide = Math.round(0.5 * WALL_PPM);
  let g = col.createLinearGradient(0, yWater - tide, 0, yWater);
  g.addColorStop(0, 'rgba(25,35,25,0)');
  g.addColorStop(1, 'rgba(25,35,25,0.38)');
  col.fillStyle = g; col.fillRect(0, yWater - tide, W, tide);
  g = col.createLinearGradient(0, yWater, 0, H);
  g.addColorStop(0, 'rgba(25,50,35,0.45)');
  g.addColorStop(1, 'rgba(20,35,30,0.6)');
  col.fillStyle = g; col.fillRect(0, yWater, W, H - yWater);

  // roughness: dry stone matte, damp band above the water, wet and glossy below
  g = rou.createLinearGradient(0, yWater - tide * 1.6, 0, yWater);
  g.addColorStop(0, 'rgba(255,235,255,0)');
  g.addColorStop(1, 'rgba(255,150,255,0.9)');
  rou.fillStyle = g; rou.fillRect(0, yWater - tide * 1.6, W, tide * 1.6);
  g = rou.createLinearGradient(0, yWater, 0, H);
  g.addColorStop(0, 'rgb(255,110,255)');
  g.addColorStop(1, 'rgb(255,85,255)');
  rou.fillStyle = g; rou.fillRect(0, yWater, W, H - yWater);
  // mortar is always rough: lighten roughness where bump is lowest (approximate with grain)
  const rimg = rou.getImageData(0, 0, W, H);
  for (let i = 0; i < rimg.data.length; i += 4) {
    const n = (rng() - 0.5) * 36;
    rimg.data[i + 1] = clampB(rimg.data[i + 1] + n);
  }
  rou.putImageData(rimg, 0, 0);

  // coping course along the top
  const cop = Math.round(0.3 * WALL_PPM);
  col.fillStyle = 'rgba(255,255,255,0.12)'; col.fillRect(0, 0, W, cop);
  col.fillStyle = 'rgba(0,0,0,0.3)'; col.fillRect(0, cop, W, 2);
  bmp.fillStyle = 'rgb(190,190,190)'; bmp.fillRect(0, 0, W, cop);
  bmp.fillStyle = 'rgb(50,50,50)'; bmp.fillRect(0, cop, W, 2);

  return { colC, bmpC, rouC, W, H };
}

function makeCopingCanvas(base) {
  const S = 256;
  const c = mkCanvas(S, S);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const rng = mulberry32(404);
  ctx.fillStyle = css(new THREE.Color(base).multiplyScalar(1.1));
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 14; i++) {
    const x = rng() * S, y = rng() * S, r = 20 + rng() * 60;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const tint = rng() < 0.5 ? '0,0,0' : '255,255,255';
    g.addColorStop(0, `rgba(${tint},0.08)`);
    g.addColorStop(1, `rgba(${tint},0)`);
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(0, 0, 3, S);
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = 'rgba(40,60,35,0.18)';
    ctx.beginPath(); ctx.arc(rng() * S, rng() * S, 1 + rng() * 3, 0, 6.283); ctx.fill();
  }
  grain(ctx, S, S, 26, rng);
  return c;
}

// ---- water normal maps (tileable, analytic) --------------------------------

const WATER_TILE = 16;

function makeWaterNormal(waves, strength = 3) {
  const N = 256;
  const c = mkCanvas(N, N);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(N, N);
  const TAU = Math.PI * 2;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let dx = 0, dy = 0;
      for (const [kx, ky, a, p] of waves) {
        const ph = TAU * (kx * x + ky * y) / N + p;
        const d = a * Math.cos(ph) * TAU / N;
        dx += d * kx; dy += d * ky;
      }
      let nx = -dx * strength, ny = -dy * strength, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const i = (y * N + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

const WAVES_A = [
  [3, 1, 1.0, 0.0], [1, 4, 0.7, 1.3], [5, 3, 0.5, 2.1],
  [7, -2, 0.35, 0.7], [2, 9, 0.25, 4.0], [11, 5, 0.15, 5.2],
];
const WAVES_B = [
  [6, -5, 0.8, 0.4], [-9, 4, 0.6, 2.2], [13, 7, 0.45, 3.3],
  [4, 12, 0.35, 1.1], [-15, 9, 0.25, 5.0], [18, -6, 0.18, 0.2],
];

// ---- foam strip (alpha gradient from wall outward, 8 m tile along x) --------

const FOAM_TILE = 8;

function makeFoamCanvas() {
  const W = 256, H = 64;
  const c = mkCanvas(W, H);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const rng = mulberry32(505);
  // tileable 1D noise from integer-frequency sines
  const ph = Array.from({ length: 6 }, () => rng() * 6.28);
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1); // 0 = wall edge (top of canvas), 1 = open water
    const fall = Math.pow(1 - v, 2);
    for (let x = 0; x < W; x++) {
      let n = 0;
      for (let k = 0; k < 6; k++) n += Math.sin(((k + 1) * 3 * 2 * Math.PI * x) / W + ph[k] + y * 0.05 * (k + 1));
      n = 0.5 + (n / 6) * 1.3;
      const lace = 0.75 + 0.25 * Math.sin(2 * Math.PI * 17 * x / W + y * 0.4 + ph[2]);
      const a = Math.max(0, Math.min(1, fall * n * lace)) * 0.55;
      const i = (y * W + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = a * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---- build -----------------------------------------------------------------

export function createGround() {
  console.log('plain', CITY.plain, 'halfCity', CITY.halfCity);
  const g = new THREE.Group();

  const PLAIN = Math.min(CITY.plain, 520); // flat ground half-size; hills start here
  const riverW = PLAIN * 2;
  const riverD = CITY.riverZ1 - CITY.riverZ0;    // z = blockCentre(4) +/- blockHalf

  // Exactly two ground boxes, top face y = -0.1, bottom y = -6.5.
  const groundTop = -0.1;
  const groundBottom = -6.5;
  const groundH = groundTop - groundBottom; // 6.4
  const groundY = (groundTop + groundBottom) / 2; // -3.3

  // ---- ground materials
  const groundCanvas = makeGroundCanvas(COLOUR.ground);
  const macroTex = makeTex(makeMacroCanvas(), { srgb: false });
  macroTex.anisotropy = 1;
  const soilSideCanvas = makeSoilSideCanvas(COLOUR.ground);
  const soilSide = new THREE.MeshStandardMaterial({
    map: makeTex(soilSideCanvas, { repeat: [4, 1] }),
    bumpMap: makeTex(soilSideCanvas, { srgb: false, repeat: [4, 1] }),
    bumpScale: 1.5, roughness: 1, metalness: 0,
  });

  const groundTopMat = (w, d) => {
    const repeat = [w / GROUND_TILE, d / GROUND_TILE];
    const map = makeTex(groundCanvas, { repeat });
    const bump = makeTex(groundCanvas, { repeat, srgb: false });
    const m = new THREE.MeshStandardMaterial({
      map, bumpMap: bump, bumpScale: 0.8, roughness: 0.96, metalness: 0,
    });
    // world-space macro variation hides the 12 m repeat
    m.onBeforeCompile = (sh) => {
      sh.uniforms.macroMap = { value: macroTex };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vMacroXZ;')
        .replace('#include <begin_vertex>',
          '#include <begin_vertex>\nvMacroXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vMacroXZ;\nuniform sampler2D macroMap;')
        .replace('#include <map_fragment>',
          `#include <map_fragment>
          float mA = texture2D(macroMap, vMacroXZ * 0.0113).r;
          float mB = texture2D(macroMap, vMacroXZ * 0.041 + 0.37).g;
          diffuseColor.rgb *= mix(0.78, 1.2, mA) * mix(0.9, 1.1, mB);`);
    };
    m.customProgramCacheKey = () => 'ground-macro-v2';
    return m;
  };
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z
  const groundMats = (w, d) => [soilSide, soilSide, groundTopMat(w, d), soilSide, soilSide, soilSide];

  const addGroundBox = (w, d, x, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, groundH, d), groundMats(w, d));
    m.position.set(x, groundY, z);
    m.receiveShadow = true;
    g.add(m);
  };

  // North: x -plain..plain, z -plain..riverZ0
  const northD = CITY.riverZ0 + PLAIN;
  const northZ = (-PLAIN + CITY.riverZ0) / 2;
  addGroundBox(riverW, northD, 0, northZ);
  // South: x -plain..plain, z riverZ1..plain
  const southD = PLAIN - CITY.riverZ1;
  const southZ = (CITY.riverZ1 + PLAIN) / 2;
  addGroundBox(riverW, southD, 0, southZ);



  // terrain ring around the plain (reuses the ground texture + macro variation)
  const terrainMat = groundTopMat(GROUND_TILE, GROUND_TILE);
  terrainMat.vertexColors = true;
  terrainMat.bumpMap = null;
  terrainMat.customProgramCacheKey = () => 'ground-macro-v2-terrain';
  g.add(createTerrain({
    plain: PLAIN,
    groundTop,
    riverZ0: CITY.riverZ0,
    riverZ1: CITY.riverZ1,
    bedY: CITY.bedY,
    material: terrainMat,
    damMaterial: soilSide,
    extent: 2200,
    amplitude: 60,
    rampDistance: 200,
    rings: 30,
  }));

   // ---- river
  const riverZ = (CITY.riverZ0 + CITY.riverZ1) / 2;

  // River bed at y = bedY.
  const bedMat = new THREE.MeshStandardMaterial({
    map: makeTex(makeBedCanvas(), { repeat: [riverW / BED_TILE, riverD / BED_TILE] }),
    roughness: 0.9, metalness: 0,
  });
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(riverW, riverD), bedMat);
  bed.rotation.x = -Math.PI / 2;
  bed.position.set(0, CITY.bedY, riverZ);
  bed.receiveShadow = true;
  g.add(bed);

  // Water at y = waterY: two normal layers at different scale and direction.
  const waterRep = [riverW / WATER_TILE, riverD / WATER_TILE];
  const waterNormal = makeTex(makeWaterNormal(WAVES_A, 3), { srgb: false, repeat: waterRep });
  const waterNormal2 = makeTex(makeWaterNormal(WAVES_B, 2.2), {
    srgb: false, repeat: [waterRep[0] * 1.7, waterRep[1] * 1.7],
  });
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: 0x1f3d4a,
    roughness: 0.1,
    metalness: 0,
    specularIntensity: 0.45,
    normalMap: waterNormal,
    normalScale: new THREE.Vector2(0.5, 0.5),
    clearcoat: 0.6,
    clearcoatRoughness: 0.04,
    clearcoatNormalMap: waterNormal2,
    clearcoatNormalScale: new THREE.Vector2(0.35, 0.35),
    transparent: true,
    opacity: 0.86,
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(riverW, riverD), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, CITY.waterY, riverZ);
  water.receiveShadow = true;
  water.renderOrder = 1;
  g.add(water);

  // Translucent pale ice sheet on top of the water (setIce drives its opacity).
  const iceMat = new THREE.MeshPhysicalMaterial({
    color: 0xdbe7ee, roughness: 0.55, metalness: 0,
    transparent: true, opacity: 0, depthWrite: false,
    clearcoat: 0.4, clearcoatRoughness: 0.4,
  });
  const ice = new THREE.Mesh(new THREE.PlaneGeometry(riverW, riverD), iceMat);
  ice.rotation.x = -Math.PI / 2;
  ice.position.set(0, CITY.waterY + 0.05, riverZ);
  ice.visible = false;
  ice.renderOrder = 2;
  g.add(ice);

  // Foam / ripple strip along each wall (wall inner faces at riverZ0+1, riverZ1-1).
  const foamTex = makeTex(makeFoamCanvas(), { repeat: [riverW / FOAM_TILE, 1] });
  const foamMat = new THREE.MeshStandardMaterial({
    map: foamTex, transparent: true, depthWrite: false,
    roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2,
  });
  const foamGeo = new THREE.PlaneGeometry(riverW, 1.2);
  const foamN = new THREE.Mesh(foamGeo, foamMat);
  foamN.rotation.set(-Math.PI / 2, 0, 0);
  foamN.position.set(0, CITY.waterY + 0.02, CITY.riverZ0 + 1 + 0.6);
  const foamS = new THREE.Mesh(foamGeo, foamMat);
  foamS.rotation.set(-Math.PI / 2, 0, Math.PI);
  foamS.position.set(0, CITY.waterY + 0.02, CITY.riverZ1 - 1 - 0.6);
  foamN.renderOrder = foamS.renderOrder = 2;
  g.add(foamN, foamS);

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const WATER_BASE = new THREE.Color(0x1f3d4a);
  const WATER_BROWN = new THREE.Color(0x3d3222);
  const ICE_COLOUR = new THREE.Color(0xcfdde8);
  const WATER_ROUGH = 0.1;
  const ICE_ROUGH = 0.35;
  let iceAmount = 0;
  let flowScale = 1; // water animation slows to 0 as the river freezes
  // ---- ice (setIce(amount)) ----
  // Ice whitens the water and raises its roughness. Rebuilt from the base colour
  // every call so it thaws cleanly. Snow-covered/less glossy as it thickens.
  const setIce = (amount) => {
    iceAmount = clamp01(amount);
    waterMat.color.copy(WATER_BASE)
      .lerp(WATER_BROWN, clamp01(riverLevel * 0.8))
      .lerp(ICE_COLOUR, iceAmount * 0.9);
    waterMat.roughness = WATER_ROUGH + (ICE_ROUGH - WATER_ROUGH) * iceAmount;
    waterMat.opacity = 0.86 + 0.12 * iceAmount;
    // Translucent ice sheet fades in with ice; snow settles on it too.
    ice.visible = iceAmount > 0.05;
    iceMat.opacity = iceAmount * 0.82;
    ice.position.y = riverSmoothed + 0.05;
    // Flow slows to a stop as the river freezes.
    flowScale = 1 - 0.95 * iceAmount;
  };
  // ---- river level (setRiver(level)) ----
  // Water surface y = waterY + riverLevel * 1.5, smoothed, clamped so it never
  // reaches the sidewalks (top 0.17). Colour browner and normals faster as it rises.
  let riverSmoothed = CITY.waterY;
  let riverLevel = 0;
  const maxRise = 1.5;
  const setRiver = (level) => {
    level = Math.max(-1, Math.min(1, level));
    riverLevel = level;
    const targetY = CITY.waterY + level * maxRise;
    riverSmoothed += (targetY - riverSmoothed) * 0.06;
    water.position.y = riverSmoothed;
    foamN.position.y = riverSmoothed + 0.02;
    foamS.position.y = riverSmoothed + 0.02;
    ice.position.y = riverSmoothed + 0.05;

    // browner as it rises
    waterMat.color.copy(WATER_BASE).lerp(WATER_BROWN, clamp01(level * 0.8)).lerp(ICE_COLOUR, iceAmount * 0.9);
    waterMat.roughness = WATER_ROUGH + (ICE_ROUGH - WATER_ROUGH) * iceAmount;
  };

  // Embankment walls along z = riverZ0 and z = riverZ1, bed up to sidewalk top.
  const wallY = (CITY.bedY + CITY.sidewalkY) / 2;
  const wallH = CITY.sidewalkY - CITY.bedY;
  const wall = makeWallCanvases(COLOUR.embankment, wallH);
  const wallRep = [riverW / WALL_TILE, 1];
  const wallMat = new THREE.MeshStandardMaterial({
    map: makeTex(wall.colC, { repeat: wallRep }),
    bumpMap: makeTex(wall.bmpC, { srgb: false, repeat: wallRep }),
    bumpScale: 1.6,
    roughnessMap: makeTex(wall.rouC, { srgb: false, repeat: wallRep }),
    roughness: 1, metalness: 0,
  });
  const copingMat = new THREE.MeshStandardMaterial({
    map: makeTex(makeCopingCanvas(COLOUR.embankment), { repeat: [riverW / 4, 1] }),
    roughness: 0.85, metalness: 0,
  });
  const endMat = new THREE.MeshStandardMaterial({ color: COLOUR.embankment, roughness: 0.9 });
  // order: +x, -x, +y(top), -y, +z, -z
  const wallMats = [endMat, endMat, copingMat, endMat, wallMat, wallMat];
  const wallBox = new THREE.BoxGeometry(riverW, wallH, 1);
  for (const z of [CITY.riverZ0 + 0.5, CITY.riverZ1 - 0.5]) {
    const w = new THREE.Mesh(wallBox, wallMats);
    w.position.set(0, wallY, z);
    w.castShadow = true;
    w.receiveShadow = true;
    g.add(w);
  }

  // Optional animation: call every frame with elapsed seconds.
  g.userData.update = (t) => {
    const speed = (0.012 + 0.03 * Math.max(0, riverLevel)) * flowScale;
    waterNormal.offset.set((t * speed) % 1, (t * speed * 0.33) % 1);
    // second layer runs across and against the first, so ripples cross
    waterNormal2.offset.set((-t * speed * 0.6) % 1, (t * speed * 0.9) % 1);
    foamTex.offset.x = (t * speed * 0.5) % 1;
  };

  g.userData.setRiver = setRiver;
  g.userData.setIce = setIce;
  g.userData.iceMat = iceMat;

  return g;
}
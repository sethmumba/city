// Ground + river (realism pass).
// Same layout as before: two ground boxes (top y = -0.1, bottom y = -6.5),
// river bed, water plane, two embankment walls from bed up to sidewalk top.
// Every dimension is unchanged; only materials, textures and small details are new.
//
// What changed:
//  - Ground: tiling procedural soil/turf texture (large tonal patches, specks,
//    grain) used as colour + bump. Box sides use a plain dark soil material.
//  - Embankment: ashlar masonry (varied block lengths, mortar, bump), coping
//    stones on top, wet/algae band below the waterline, tide mark, drip streaks.
//  - River bed: silt + pebbles, darker, seen through slightly transparent water.
//  - Water: tileable procedural normal map, glossy, slow flow; a soft foam strip
//    along each wall. Call group.userData.update(timeSeconds) each frame to
//    animate (optional; the water is static if you don't).
//  - Water reflections need scene.environment (see createSkyEnvironment in
//    buildings.js). Without it the water looks dark and flat.
//  - Local seeded PRNG only; the shared rand() stream is untouched.

import * as THREE from 'three';
import { CITY, COLOUR } from '../config.js';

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
  for (let i = 0; i < 38; i++) {
    const x = rng() * S, y = rng() * S, r = 40 + rng() * 120;
    const tint = [
      [255, 255, 255], [0, 0, 0], [120, 90, 40], [40, 80, 40],
    ][Math.floor(rng() * 4)];
    const a = 0.05 + rng() * 0.09;
    wrapped(S, S, (dx, dy) => {
      const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      g.addColorStop(0, `rgba(${tint[0]},${tint[1]},${tint[2]},${a})`);
      g.addColorStop(1, `rgba(${tint[0]},${tint[1]},${tint[2]},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    });
  }

  // short blade/speck strokes
  for (let i = 0; i < 2600; i++) {
    const x = rng() * S, y = rng() * S, len = 2 + rng() * 5;
    const ang = -Math.PI / 2 + (rng() - 0.5) * 1.2;
    ctx.strokeStyle = rng() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 1;
    wrapped(S, S, (dx, dy) => {
      ctx.beginPath();
      ctx.moveTo(x + dx, y + dy);
      ctx.lineTo(x + dx + Math.cos(ang) * len, y + dy + Math.sin(ang) * len);
      ctx.stroke();
    });
  }
  grain(ctx, S, S, 22, rng);
  return c;
}

// ---- river bed tile (8 m) --------------------------------------------------

const BED_TILE = 8;

function makeBedCanvas() {
  const S = 256;
  const c = mkCanvas(S, S);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const rng = mulberry32(202);
  ctx.fillStyle = '#4a4a3e';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 24; i++) {
    const x = rng() * S, y = rng() * S, r = 30 + rng() * 80;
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
  for (let i = 0; i < 380; i++) {
    const x = rng() * S, y = rng() * S, rx = 1.5 + rng() * 3.5, ry = rx * (0.6 + rng() * 0.4);
    const v = 70 + rng() * 80;
    wrapped(S, S, (dx, dy) => {
      ctx.fillStyle = `rgba(${v},${v - 4},${v - 14},0.85)`;
      ctx.beginPath();
      ctx.ellipse(x + dx, y + dy, rx, ry, rng() * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(x + dx + 1, y + dy + 1.5, rx, ry * 0.8, 0, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  grain(ctx, S, S, 18, rng);
  return c;
}

// ---- embankment masonry (12 m wide tile, full wall height) -----------------

const WALL_TILE = 12;
const WALL_PPM = 40;

function makeWallCanvases(base, wallH) {
  const W = WALL_TILE * WALL_PPM;
  const H = Math.round(wallH * WALL_PPM);
  const colC = mkCanvas(W, H), bmpC = mkCanvas(W, H);
  const col = colC.getContext('2d', { willReadFrequently: true });
  const bmp = bmpC.getContext('2d');
  const rng = mulberry32(303);
  const baseRGB = new THREE.Color(base).multiplyScalar(255);

  col.fillStyle = '#7d776b'; col.fillRect(0, 0, W, H);   // mortar
  bmp.fillStyle = 'rgb(70,70,70)'; bmp.fillRect(0, 0, W, H);

  const courseH = Math.round(0.4 * WALL_PPM);
  for (let y = 0; y < H; y += courseH) {
    const h = Math.min(courseH, H - y) - 2;
    let x = 0;
    while (x < W) {
      let w = Math.round((0.6 + rng() * 0.8) * WALL_PPM);
      if (W - x - w < 0.4 * WALL_PPM) w = W - x; // end exactly on the tile edge
      const k = 0.78 + rng() * 0.4;
      col.fillStyle = `rgb(${Math.min(255, baseRGB.r * k) | 0},${Math.min(255, baseRGB.g * k) | 0},${Math.min(255, baseRGB.b * k) | 0})`;
      col.fillRect(x + 1, y + 1, w - 2, h);
      bmp.fillStyle = `rgb(${150 + ((rng() * 30) | 0)},0,0)`;
      bmp.fillStyle = 'rgb(160,160,160)';
      bmp.fillRect(x + 1, y + 1, w - 2, h);
      x += w;
    }
  }
  grain(col, W, H, 20, rng);

  // drip streaks from the top
  for (let i = 0; i < 26; i++) {
    const x = 4 + rng() * (W - 8), len = 40 + rng() * 120;
    const g = col.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0, 'rgba(20,20,15,0.16)');
    g.addColorStop(1, 'rgba(20,20,15,0)');
    col.fillStyle = g;
    col.fillRect(x, 0, 2 + rng() * 3, len);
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

  // coping course along the top
  const cop = Math.round(0.3 * WALL_PPM);
  col.fillStyle = 'rgba(255,255,255,0.12)'; col.fillRect(0, 0, W, cop);
  col.fillStyle = 'rgba(0,0,0,0.3)'; col.fillRect(0, cop, W, 2);
  bmp.fillStyle = 'rgb(190,190,190)'; bmp.fillRect(0, 0, W, cop);
  bmp.fillStyle = 'rgb(50,50,50)'; bmp.fillRect(0, cop, W, 2);

  return { colC, bmpC, W, H };
}

function makeCopingCanvas(base) {
  const S = 128;
  const c = mkCanvas(S, S);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const rng = mulberry32(404);
  ctx.fillStyle = css(new THREE.Color(base).multiplyScalar(1.1));
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(0, 0, 2, S);
  grain(ctx, S, S, 24, rng);
  return c;
}

// ---- water normal map (tileable, analytic) ---------------------------------

const WATER_TILE = 16;

function makeWaterNormal() {
  const N = 256;
  const c = mkCanvas(N, N);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(N, N);
  const waves = [
    [3, 1, 1.0, 0.0], [1, 4, 0.7, 1.3], [5, 3, 0.5, 2.1],
    [7, -2, 0.35, 0.7], [2, 9, 0.25, 4.0], [11, 5, 0.15, 5.2],
  ];
  const TAU = Math.PI * 2;
  const strength = 3;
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
      const a = Math.max(0, Math.min(1, fall * n)) * 0.55;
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
  const g = new THREE.Group();

  const riverW = CITY.plain * 2;                // x = -plain .. +plain
  const riverD = CITY.riverZ1 - CITY.riverZ0;    // z = blockCentre(4) +/- blockHalf

  // Exactly two ground boxes, top face y = -0.1, bottom y = -6.5.
  const groundTop = -0.1;
  const groundBottom = -6.5;
  const groundH = groundTop - groundBottom; // 6.4
  const groundY = (groundTop + groundBottom) / 2; // -3.3

  // ---- ground materials
  const groundCanvas = makeGroundCanvas(COLOUR.ground);
  const soilSide = new THREE.MeshStandardMaterial({
    color: shade(COLOUR.ground, 0.45), roughness: 1, metalness: 0,
  });
  const groundTopMat = (w, d) => {
    const repeat = [w / GROUND_TILE, d / GROUND_TILE];
    const map = makeTex(groundCanvas, { repeat });
    const bump = makeTex(groundCanvas, { repeat, srgb: false });
    return new THREE.MeshStandardMaterial({
      map, bumpMap: bump, bumpScale: 0.6, roughness: 0.96, metalness: 0,
    });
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
  const northD = CITY.riverZ0 + CITY.plain;
  const northZ = (-CITY.plain + CITY.riverZ0) / 2;
  addGroundBox(riverW, northD, 0, northZ);
  // South: x -plain..plain, z riverZ1..plain
  const southD = CITY.plain - CITY.riverZ1;
  const southZ = (CITY.riverZ1 + CITY.plain) / 2;
  addGroundBox(riverW, southD, 0, southZ);

  // ---- river
  const riverZ = (CITY.riverZ0 + CITY.riverZ1) / 2;

  // River bed at y = bedY.
  const bedMat = new THREE.MeshStandardMaterial({
    map: makeTex(makeBedCanvas(), { repeat: [riverW / BED_TILE, riverD / BED_TILE] }),
    roughness: 0.95, metalness: 0,
  });
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(riverW, riverD), bedMat);
  bed.rotation.x = -Math.PI / 2;
  bed.position.set(0, CITY.bedY, riverZ);
  bed.receiveShadow = true;
  g.add(bed);

  // Water at y = waterY.
  const waterNormal = makeTex(makeWaterNormal(), {
    srgb: false, repeat: [riverW / WATER_TILE, riverD / WATER_TILE],
  });
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: 0x1f3d4a,
    roughness: 0.12,
    metalness: 0,
    specularIntensity: 0.35,
    normalMap: waterNormal,
    normalScale: new THREE.Vector2(0.5, 0.5),
    transparent: true,
    opacity: 0.88,
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(riverW, riverD), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, CITY.waterY, riverZ);
  water.receiveShadow = true;
  water.renderOrder = 1;
  g.add(water);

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

    // browner as it rises
    waterMat.color.copy(WATER_BASE).lerp(WATER_BROWN, clamp01(level * 0.8));
  };

  // Embankment walls along z = riverZ0 and z = riverZ1, bed up to sidewalk top.
  const wallY = (CITY.bedY + CITY.sidewalkY) / 2;
  const wallH = CITY.sidewalkY - CITY.bedY;
  const wall = makeWallCanvases(COLOUR.embankment, wallH);
  const wallMat = new THREE.MeshStandardMaterial({
    map: makeTex(wall.colC, { repeat: [riverW / WALL_TILE, 1] }),
    bumpMap: makeTex(wall.bmpC, { srgb: false, repeat: [riverW / WALL_TILE, 1] }),
    bumpScale: 1.2,
    roughness: 0.9, metalness: 0,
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
    const speed = 0.012 + 0.03 * Math.max(0, riverLevel);
    waterNormal.offset.set((t * speed) % 1, (t * speed * 0.33) % 1);
  };

  g.userData.setRiver = setRiver;

  return g;
}
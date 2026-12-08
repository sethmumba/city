// Terrain ring around the city plain.
//
// One mesh, one draw call, built once at load (no per-frame work).
//  - Concentric square rings with a constant vertex count per ring, so the
//    spacing grows with distance: dense next to the city, sparse far away.
//    Default: (26 + 1) rings x 4 x 36 = ~3,900 vertices, ~7,500 triangles.
//  - The inner ring sits exactly on the plain edge at groundTop, so it meets the
//    ground boxes flush. Height eases up from zero with distance (smoothstep),
//    so nothing near the city is ever sloped.
//  - The material is passed in (ground.js reuses its soil material, so the hills
//    use the same texture and the same world-space macro variation).
//  - Two small boxes cap the open ends of the river where it meets the plain edge.

import * as THREE from 'three';

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => { v = clamp01(v); return v * v * (3 - 2 * v); };

export function createTerrain({
    
  plain,            // CITY.plain: half-size of the flat city ground
  groundTop,        // y of the ground top face (-0.1)
  riverZ0, riverZ1, // river band, to cap its open ends
  bedY,             // river bed height
  material,         // terrain material (needs vertexColors: true)
  damMaterial,      // material for the river end caps
  extent = 700,     // how far the terrain reaches beyond the plain edge (m)
  amplitude = 30,   // max hill height (m)
  rampDistance = 160, // distance over which the land eases up from flat (m)
  rings = 26,
  perSide = 36,
  tile = 12,        // must match GROUND_TILE so the texture scale lines up
}) {
  console.log('terrain args', { plain, groundTop, riverZ0, riverZ1, bedY, extent, amplitude, rampDistance, rings, perSide });
  const group = new THREE.Group();

  // ---- height field: a few directional sine waves, evaluated once -------------
  const rng = mulberry32(777);
  const TAU = Math.PI * 2;
  const waves = Array.from({ length: 6 }, (_, i) => {
    const wl = 1400 / Math.pow(1.7, i);   // ~900 m down to ~63 m
    const ang = rng() * TAU;
    return {
      kx: Math.cos(ang) * TAU / wl,
      kz: Math.sin(ang) * TAU / wl,
      p: rng() * TAU,
      a: 1 / Math.pow(1.6, i),
    };
  });
  const wSum = waves.reduce((s, w) => s + w.a, 0);
  const noise01 = (x, z) => {
    let s = 0;
    for (const w of waves) s += w.a * Math.sin(w.kx * x + w.kz * z + w.p);
    return clamp01(0.5 + 0.75 * (s / wSum));
  };

  // ---- ring grid ---------------------------------------------------------------
  const M = perSide;
  const ringVerts = 4 * M;
  const count = (rings + 1) * ringVerts;
  const pos = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const ramp = new Float32Array(count); // 0 at the city edge -> 1 far out

  let v = 0;
  for (let k = 0; k <= rings; k++) {
    const h = plain + extent * Math.pow(k / rings, 1.8);
    const s = smooth((h - plain) / rampDistance);
    for (let j = 0; j < ringVerts; j++) {
      const side = Math.floor(j / M), t = (j % M) / M;
      let x, z;
      if (side === 0) { x = -h + 2 * h * t; z = -h; }
      else if (side === 1) { x = h; z = -h + 2 * h * t; }
      else if (side === 2) { x = h - 2 * h * t; z = h; }
      else { x = -h; z = h - 2 * h * t; }
      const n = noise01(x, z);
      const y = groundTop + amplitude * s * (0.15 + 0.85 * n * n);
      pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
      uv[v * 2] = x / tile; uv[v * 2 + 1] = z / tile;
      ramp[v] = s;
      v++;
    }
  }

  const idx = [];
  for (let k = 0; k < rings; k++) {
    const r0 = k * ringVerts, r1 = (k + 1) * ringVerts;
    for (let j = 0; j < ringVerts; j++) {
      const jn = (j + 1) % ringVerts;
      const a = r0 + j, b = r0 + jn, c = r1 + j, d = r1 + jn;
      idx.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  // vertex colours: white at the city edge (matches the ground exactly), then
  // darker and cooler with height, drier and warmer on steep slopes.
  const nrm = geo.attributes.normal;
  const col = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const hh = clamp01((pos[i * 3 + 1] - groundTop) / amplitude);
    const slope = clamp01((1 - nrm.getY(i)) * 3.5);
    let r = 1 - 0.28 * hh, g = 1 - 0.2 * hh, b = 1 - 0.12 * hh;
    r += 0.12 * slope; g -= 0.02 * slope; b -= 0.22 * slope;
    const s = ramp[i];
    col[i * 3] = 1 + (r - 1) * s;
    col[i * 3 + 1] = 1 + (g - 1) * s;
    col[i * 3 + 2] = 1 + (b - 1) * s;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = false;
    mesh.userData.noShadow = true;
  mesh.receiveShadow = false;   // saves per-pixel shadow lookups on a huge surface
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  group.add(mesh);

  // ---- river end caps ------------------------------------------------------------
  // The river bed and walls stop at x = +/-plain. Without a cap you could look
  // under the terrain from inside the channel, so close each end with a block
  // whose top sits 0.3 m below the terrain (only its inner face is ever seen).
  const damLen = 8;
  const damTop = groundTop - 0.3;
  const damH = damTop - bedY;
  const damGeo = new THREE.BoxGeometry(damLen, damH, riverZ1 - riverZ0);
  for (const sx of [-1, 1]) {
    const dam = new THREE.Mesh(damGeo, damMaterial);
    dam.position.set(sx * (plain + damLen / 2), bedY + damH / 2, (riverZ0 + riverZ1) / 2);
    dam.matrixAutoUpdate = false;
    dam.updateMatrix();
    group.add(dam);
  }

  return group;
}
// src/traffic/carModels.js — car, van, bus (realism pass).
// Three body geometries (body + glass + wheels + trim, no lights) plus separate
// headlight/taillight geometries per type. Same exports as before, plus
// createBodyMaterial() (see below).
//
// What changed:
//  * Real proportions: car 4.4 x 1.8 m, van 5.2 x 2.0 m, bus 11.5 x 2.55 m (they were toy
//    sized: a 2.8 m car). Because cars.js reads the length from sizeOf(), following gaps
//    and axle positions adapt automatically.
//  * Bodies are extruded side-profiles (sloped hood, windshield, roof, rear window) instead
//    of stacked boxes; glass is real sloped panels; bumpers, grille, plates, mirrors,
//    undercarriage, wheels with tyres and hubcaps. Bus: window band with pillars, front door,
//    destination board, roof AC unit.
//  * BUG: the old comment said instanceColor tints only the body, but instanceColor
//    multiplies EVERY vertex, so glass and trim took on the car colour (a dark blue car had
//    black windows). createBodyMaterial() fixes it: an extra per-vertex `aTint` attribute
//    (1 = paint, 0 = glass/tyres/trim) controls where the instance colour applies.
//    cars.js uses it for the body material.
// Canonical orientation: the vehicle faces +Z, wheels sit on y = 0.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const BODY = 0xffffff;   // paint (white, tinted by instanceColor via aTint)
const TYRE = 0x161616;
const HUB = 0x9aa0a6;
const GLASS = 0x3b4f5e;  // tinted glass
const TRIM = 0x1c1f22;   // bumpers, grille, undercarriage
const PLATE = 0xe8e8e8;

const SIZES = {
  car: { w: 1.8, l: 4.4, h: 1.45, headY: 0.68, tailY: 0.68 },
  van: { w: 2.0, l: 5.2, h: 2.1, headY: 0.8, tailY: 1.0 },
  bus: { w: 2.55, l: 11.5, h: 3.1, headY: 0.9, tailY: 1.0 },
};

// ---------------------------------------------------------------- helpers
// Merge parts {geometry, color, tint, x, y, z} into one non-indexed geometry with
// position, normal, uv, colour and aTint attributes.
function merged(parts) {
  const geos = parts.map((p) => {
    const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    }
    g.translate(p.x || 0, p.y || 0, p.z || 0);
    const n = g.attributes.position.count;
    const colors = new Float32Array(n * 3);
    const tint = new Float32Array(n).fill(p.tint ? 1 : 0);
    const c = new THREE.Color(p.color);
    for (let i = 0; i < n; i++) { colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.setAttribute('aTint', new THREE.BufferAttribute(tint, 1));
    return g;
  });
  return mergeGeometries(geos);
}

const box = (w, h, d, color, x, y, z, tint = 0) =>
  ({ geometry: new THREE.BoxGeometry(w, h, d), color, tint, x, y, z });

// Side profile [[z, y], ...] extruded across `width` (centred on x = 0).
function prism(points, width, color, tint = 0) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  g.translate(0, 0, -width / 2);
  g.rotateY(-Math.PI / 2);          // shape x -> world z, extrusion -> world x
  return { geometry: g, color, tint, x: 0, y: 0, z: 0 };
}

// Thin sloped panel (windshield / rear window) between two [z, y] points, sitting just outside the body.
function panel(p0, p1, width, color, thick = 0.02) {
  const dz = p1[0] - p0[0], dy = p1[1] - p0[1], L = Math.hypot(dz, dy);
  const g = new THREE.BoxGeometry(width, L, thick);
  g.rotateX(Math.atan2(dz, dy));
  let nz = dy / L, ny = -dz / L;
  if (ny < 0) { nz = -nz; ny = -ny; }
  const off = thick / 2 + 0.012;
  return {
    geometry: g, color, tint: 0, x: 0,
    y: (p0[1] + p1[1]) / 2 + ny * off,
    z: (p0[0] + p1[0]) / 2 + nz * off,
  };
}

// Four wheels (tyre + hubcap) at axles +/-0.3 l, matching cars.js (axles 0.2 l / 0.8 l from the front).
function wheels(w, l, r, wd, inset) {
  const out = [];
  const tyre = new THREE.CylinderGeometry(r, r, wd, 16).rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(r * 0.58, r * 0.58, wd + 0.03, 12).rotateZ(Math.PI / 2);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (w / 2 - inset), z = sz * 0.3 * l;
      out.push({ geometry: tyre, color: TYRE, tint: 0, x, y: r, z });
      out.push({ geometry: hub, color: HUB, tint: 0, x, y: r, z });
    }
  }
  return out;
}

// ---------------------------------------------------------------- body material
// Standard material whose instanceColor only applies where aTint = 1 (paint).
export function createBodyMaterial() {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true, color: 0xffffff, roughness: 0.32, metalness: 0.35,
  });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aTint;')
      .replace('#include <color_vertex>',
        THREE.ShaderChunk.color_vertex.replace('instanceColor.xyz', 'mix(vec3(1.0), instanceColor.xyz, aTint)'));
  };
  return m;
}

// ---------------------------------------------------------------- vehicles
// Car: 1.8 wide, 4.4 long, 1.45 high. Sloped hood, windshield and rear window.
export function carGeo() {
  const { w, l } = SIZES.car;
  const hl = l / 2, cw = w * 0.88;
  return merged([
    prism([[-hl, 0.35], [-hl, 0.82], [-hl + 0.15, 0.95], [-1.2, 0.98], [1.05, 0.98], [hl - 0.15, 0.84], [hl, 0.72], [hl, 0.35]], w, BODY, 1),
    prism([[-1.45, 0.95], [-1.0, 1.44], [0.4, 1.46], [0.98, 0.95]], cw, BODY, 1),                       // cabin
    prism([[-1.28, 0.99], [-0.97, 1.38], [0.33, 1.4], [0.8, 0.99]], cw + 0.03, GLASS),                   // side glass
    box(cw + 0.05, 0.42, 0.07, BODY, 0, 1.2, -0.28, 1),                                                  // B pillar
    panel([0.98, 0.95], [0.4, 1.46], cw * 0.92, GLASS),
    panel([-1.45, 0.95], [-1.0, 1.44], cw * 0.92, GLASS),
    box(w * 0.92, 0.14, l * 0.92, TRIM, 0, 0.3, 0),                                                      // undercarriage
    box(w * 0.98, 0.22, 0.16, BODY, 0, 0.5, hl - 0.04, 1),                                               // bumpers
    box(w * 0.98, 0.22, 0.16, BODY, 0, 0.5, -hl + 0.04, 1),
    box(w * 0.88, 0.12, 0.18, TRIM, 0, 0.38, hl - 0.04),
    box(w * 0.88, 0.12, 0.18, TRIM, 0, 0.38, -hl + 0.04),
    box(0.9, 0.14, 0.05, TRIM, 0, 0.66, hl),                                                             // grille
    box(0.42, 0.12, 0.02, PLATE, 0, 0.5, hl + 0.075),
    box(0.42, 0.12, 0.02, PLATE, 0, 0.55, -hl - 0.075),
    box(0.1, 0.1, 0.18, TRIM, -(cw / 2 + 0.08), 1.02, 0.65),                                             // mirrors
    box(0.1, 0.1, 0.18, TRIM, cw / 2 + 0.08, 1.02, 0.65),
    ...wheels(w, l, 0.32, 0.24, 0.12),
  ]);
}

// Van: 2.0 wide, 5.2 long, 2.1 high. Panel van with a sloped windshield.
export function vanGeo() {
  const { w, l } = SIZES.van;
  const hl = l / 2;
  return merged([
    prism([[-hl, 0.4], [-hl, 1.98], [1.1, 2.02], [1.8, 1.3], [hl, 1.08], [hl, 0.55], [hl - 0.15, 0.4]], w, BODY, 1),
    prism([[0.95, 1.85], [1.08, 1.9], [1.6, 1.32], [0.95, 1.32]], w + 0.03, GLASS),                      // cab side glass
    panel([1.8, 1.3], [1.1, 2.0], w * 0.9, GLASS),
    box(w + 0.015, 1.3, 0.025, TRIM, 0, 1.2, -0.3),                                                      // door seams
    box(w + 0.015, 1.3, 0.025, TRIM, 0, 1.2, 0.85),
    box(w * 0.92, 0.14, l * 0.92, TRIM, 0, 0.32, 0),
    box(w * 0.98, 0.24, 0.16, TRIM, 0, 0.5, hl - 0.04),
    box(w * 0.98, 0.24, 0.16, TRIM, 0, 0.5, -hl + 0.04),
    box(1.0, 0.16, 0.05, TRIM, 0, 0.85, hl),
    box(0.45, 0.12, 0.02, PLATE, 0, 0.5, hl + 0.075),
    box(0.45, 0.12, 0.02, PLATE, 0, 0.55, -hl - 0.075),
    box(0.12, 0.2, 0.2, TRIM, -(w / 2 + 0.1), 1.55, 1.25),
    box(0.12, 0.2, 0.2, TRIM, w / 2 + 0.1, 1.55, 1.25),
    ...wheels(w, l, 0.36, 0.26, 0.12),
  ]);
}

// Bus: 2.55 wide, 11.5 long, 3.1 high. Window band with pillars, front door, destination board.
export function busGeo() {
  const { w, l } = SIZES.bus;
  const hl = l / 2;
  const parts = [
    prism([[-hl, 0.45], [-hl, 3.0], [hl - 0.4, 3.05], [hl, 2.8], [hl, 0.55], [hl - 0.2, 0.45]], w, BODY, 1),
    box(w + 0.02, 0.95, 8.7, GLASS, 0, 2.0, -0.15),                                                      // window band
    box(w + 0.025, 1.9, 1.1, GLASS, 0, 1.45, 4.75),                                                      // front door
    box(w * 0.92, 1.3, 0.04, GLASS, 0, 2.1, hl + 0.01),                                                  // windshield
    box(w * 0.6, 0.7, 0.04, GLASS, 0, 2.35, -hl - 0.01),                                                 // rear window
    box(w * 0.7, 0.3, 0.04, 0x2a1a05, 0, 2.88, hl + 0.02),                                               // destination board
    box(w * 0.5, 0.12, 0.045, 0xff9a00, 0, 2.88, hl + 0.025),
    box(1.6, 0.3, 3.0, 0xcfd3d6, 0, 3.2, -1.0),                                                          // roof AC
    box(w * 1.0, 0.3, l * 0.98, TRIM, 0, 0.45, 0),                                                       // skirt / undercarriage
    box(w * 0.98, 0.3, 0.16, TRIM, 0, 0.6, hl - 0.04),
    box(w * 0.98, 0.3, 0.16, TRIM, 0, 0.6, -hl + 0.04),
    box(0.55, 0.12, 0.02, PLATE, 0, 0.7, hl + 0.075),
    box(0.55, 0.12, 0.02, PLATE, 0, 0.75, -hl - 0.075),
    box(0.1, 0.5, 0.2, TRIM, -(w / 2 + 0.15), 2.3, hl - 0.3),
    box(0.1, 0.5, 0.2, TRIM, w / 2 + 0.15, 2.3, hl - 0.3),
    ...wheels(w, l, 0.5, 0.32, 0.15),
  ];
  for (let i = 0; i < 11; i++) parts.push(box(w + 0.04, 0.97, 0.08, BODY, 0, 2.0, -4.5 + i * 0.87, 1)); // pillars
  return merged(parts);
}

// ---------------------------------------------------------------- lights
// Canonical: vehicle faces +Z. Headlights at front (+Z), taillights at rear (-Z).
const lightGeo = () => new THREE.BoxGeometry(0.32, 0.13, 0.06);

export function headlightGeo(type) {
  const { w, l, headY } = SIZES[type];
  const g1 = lightGeo(); g1.translate(-(w / 2 - 0.3), headY, l / 2 - 0.02);
  const g2 = lightGeo(); g2.translate(w / 2 - 0.3, headY, l / 2 - 0.02);
  return mergeGeometries([g1, g2]);
}

export function taillightGeo(type) {
  const { w, l, tailY } = SIZES[type];
  const g1 = lightGeo(); g1.translate(-(w / 2 - 0.3), tailY, -l / 2 + 0.02);
  const g2 = lightGeo(); g2.translate(w / 2 - 0.3, tailY, -l / 2 + 0.02);
  return mergeGeometries([g1, g2]);
}

export function sizeOf(type) { return SIZES[type]; }
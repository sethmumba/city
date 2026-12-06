// src/traffic/carModels.js — car, van, bus built from merged boxes.
// Three body geometries (body + wheels + windows, no lights) plus separate
// headlight/taillight geometries per type. Vertex colours mark parts so
// instanceColor tints only the body; wheels stay dark, windows bluish.
// Headlights/taillights are separate emissive InstancedMesh per type.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const BODY = 0xffffff;   // body (white, tinted by instanceColor)
const WHEEL = 0x1a1a1a;  // wheels (dark)
const GLASS = 0x9fb8c8;  // windows (light blue)

function wheelGeo() {
  return new THREE.CylinderGeometry(0.42, 0.42, 0.32, 14).rotateZ(Math.PI / 2);
}

function lightGeo() {
  return new THREE.BoxGeometry(0.18, 0.14, 0.06);
}

// Build one merged geometry from {geometry, color, x, y, z} parts.
function merged(parts) {
  const geos = [];
  for (const p of parts) {
    const g = p.geometry.clone();
    g.translate(p.x, p.y, p.z);
    const count = g.attributes.position.count;
    const colors = new Float32Array(count * 3);
    const c = new THREE.Color(p.color);
    for (let i = 0; i < colors.length; i += 3) {
      colors[i] = c.r; colors[i + 1] = c.g; colors[i + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geos.push(g);
  }
  return mergeGeometries(geos);
}

function wheels(w, l) {
  const r = 0.42;
  const g = wheelGeo();
  return [
    { geometry: g, color: WHEEL, x: -w / 2 - 0.02, y: r, z: -l / 2 + 0.5 },
    { geometry: g, color: WHEEL, x:  w / 2 + 0.02, y: r, z: -l / 2 + 0.5 },
    { geometry: g, color: WHEEL, x: -w / 2 - 0.02, y: r, z:  l / 2 - 0.5 },
    { geometry: g, color: WHEEL, x:  w / 2 + 0.02, y: r, z:  l / 2 - 0.5 },
  ];
}

// Car: 1.6 wide, 2.8 long, 1.4 high. Cabin set back, small boot. Faces +Z.
export function carGeo() {
  const w = 1.6, l = 2.8, h = 1.4;
  return merged([
    { geometry: new THREE.BoxGeometry(w, h * 0.55, l), color: BODY, x: 0, y: h * 0.4, z: 0 },          // lower body
    { geometry: new THREE.BoxGeometry(w * 0.72, h * 0.45, l * 0.62), color: BODY, x: 0, y: h * 0.92, z: -0.2 }, // cabin
    ...wheels(w, l),
    { geometry: new THREE.BoxGeometry(w * 0.66, h * 0.3, l * 0.5), color: GLASS, x: 0, y: h * 0.98, z: -0.2 }, // windows
  ]);
}

// Van: 2.0 wide, 3.6 long, 2.0 high. Boxy.
export function vanGeo() {
  const w = 2.0, l = 3.6, h = 2.0;
  return merged([
    { geometry: new THREE.BoxGeometry(w, h, l), color: BODY, x: 0, y: h / 2, z: 0 },
    { geometry: new THREE.BoxGeometry(w * 0.55, h * 0.5, l * 0.45), color: BODY, x: 0, y: h * 0.82, z: -l / 2 + 0.6 }, // cab
    ...wheels(w, l),
    { geometry: new THREE.BoxGeometry(w * 0.5, h * 0.4, l * 0.35), color: GLASS, x: 0, y: h * 0.88, z: -l / 2 + 0.7 }, // cab windows
  ]);
}

// Bus: 2.6 wide, 11 long, 3.0 high.
export function busGeo() {
  const w = 2.6, l = 11, h = 3.0;
  return merged([
    { geometry: new THREE.BoxGeometry(w, h * 0.7, l), color: BODY, x: 0, y: h * 0.45, z: 0 },
    { geometry: new THREE.BoxGeometry(w * 0.95, h * 0.5, l * 0.85), color: BODY, x: 0, y: h * 0.85, z: 0 },
    ...wheels(w, l),
    { geometry: new THREE.BoxGeometry(w * 0.9, h * 0.4, l * 0.7), color: GLASS, x: 0, y: h * 0.92, z: 0 },
  ]);
}

// Headlight mesh geometry (front + rear pair) as separate InstancedMesh-ready geo.
// Canonical: car faces +Z. Headlights at front (+Z), taillights at rear (-Z).
export function headlightGeo(type) {
  const { w, l, h } = SIZES[type];
  const g1 = lightGeo().clone();
  g1.translate(-w / 2 + 0.35, h * 0.52, l / 2 - 0.03);
  const g2 = lightGeo().clone();
  g2.translate(w / 2 - 0.35, h * 0.52, l / 2 - 0.03);
  return mergeGeometries([g1, g2]);
}

export function taillightGeo(type) {
  const { w, l, h } = SIZES[type];
  const g1 = lightGeo().clone();
  g1.translate(-w / 2 + 0.35, h * 0.52, -l / 2 + 0.03);
  const g2 = lightGeo().clone();
  g2.translate(w / 2 - 0.35, h * 0.52, -l / 2 + 0.03);
  return mergeGeometries([g1, g2]);
}

const SIZES = {
  car: { w: 1.6, l: 2.8, h: 1.4 },
  van: { w: 2.0, l: 3.6, h: 2.0 },
  bus: { w: 2.6, l: 11, h: 3.0 },
};

export function sizeOf(type) { return SIZES[type]; }

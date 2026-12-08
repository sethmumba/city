// src/agents/customerModels.js — instanced rigs for customers and vendors (step 3).
//
// Reuses the people model library: two fixed variants share the same instanced
// material, and per-instance colours (iTop/iBottom/iSkin) make everyone look
// different. Two variants x 6 parts = 12 draw calls for all customers + vendors.
// A separate InstancedMesh holds the shopping bags (colour varies).
import * as THREE from 'three';
import { VARIANTS, makePersonParts, createPersonMaterial } from './personModels.js';

export const CUSTOMER_VARIANT = 3;   // walker model
export const VENDOR_VARIANT = 9;     // vendor model

// Local seeded PRNG: never touches the shared rand() stream.
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const crng = mulberry32(9182);

const TOP = [0x4a5a6a, 0xb5473f, 0x3f7a5a, 0x2f4f7f, 0xc9a24a, 0x8a8a92, 0x5f8fa8];
const BOTTOM = [0x2c3e5a, 0x1f1f24, 0x7a6a50, 0x6a3a3a, 0x4a5a48];
const SKIN = [0xf1d0b0, 0xe8c090, 0xd4a880, 0xbf9060, 0x9a6b45, 0x7a5033, 0x5a3a26];
export const BAG_COLOURS = [0xc8c2b4, 0x8a6a4a, 0x2f4f7f, 0x7a2f3f, 0x4f6b3c, 0xd8d4c8];

function tint(hex, sat = 0.1, lum = 0.08) {
  const c = new THREE.Color(hex);
  c.offsetHSL(0, (crng() - 0.5) * sat, (crng() - 0.5) * lum);
  return c;
}

/** Random clothing colours for one person. */
export function customerColours() {
  return {
    top: tint(TOP[Math.floor(crng() * TOP.length)]),
    bottom: tint(BOTTOM[Math.floor(crng() * BOTTOM.length)]),
    skin: tint(SKIN[Math.floor(crng() * SKIN.length)], 0.03, 0.05),
  };
}

export function nextBagColour() {
  return new THREE.Color(BAG_COLOURS[Math.floor(crng() * BAG_COLOURS.length)]);
}

function addColourAttrs(geo, cap) {
  for (const name of ['iTop', 'iBottom', 'iSkin']) {
    geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3));
  }
}

/** Build one rig (6 InstancedMeshes) for a variant, capacity `cap` people. */
export function buildCustomerRig(variantIndex, cap, material) {
  const parts = makePersonParts(VARIANTS[variantIndex]);
  const mk = (geo, n) => {
    if (!geo) return null;
    addColourAttrs(geo, n);
    const im = new THREE.InstancedMesh(geo, material, n);
    im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true; im.count = 0;
    return im;
  };
  return {
    dims: parts.dims,
    body: mk(parts.body, cap),
    leg: mk(parts.leg, cap * 2),
    shin: mk(parts.shin, cap * 2),
    arm: mk(parts.arm, cap * 2),
    fore: mk(parts.forearm, cap * 2),
    head: mk(parts.head, cap),
  };
}

export function createCustomerMaterial() {
  return createPersonMaterial();
}

/** Write per-instance colours into every part at slot `i`. */
export function paintCustomer(rig, i, col) {
  const paint = (im, idx) => {
    if (!im) return;
    const a = im.geometry.attributes;
    a.iTop.setXYZ(idx, col.top.r, col.top.g, col.top.b);
    a.iBottom.setXYZ(idx, col.bottom.r, col.bottom.g, col.bottom.b);
    a.iSkin.setXYZ(idx, col.skin.r, col.skin.g, col.skin.b);
  };
  paint(rig.body, i); paint(rig.head, i);
  for (const e of [0, 1]) {
    const k = i * 2 + e;
    paint(rig.leg, k); paint(rig.shin, k); paint(rig.arm, k); paint(rig.fore, k);
  }
}

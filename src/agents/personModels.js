// src/agents/personModels.js — fixed-size person geometries (no instance scaling).
// Three fixed heights: 1.60, 1.72 and 1.85 m. Canonical pose: feet at y = 0,
// hip at 0.45 h, shoulders at 0.85 h, facing +Z. Torso + head is one static piece;
// each leg and arm is a separate piece that swings about the hip/shoulder on the
// local X axis. No instance scaling anywhere.
import * as THREE from 'three';

export const HEIGHTS = [1.60, 1.72, 1.85];

// Build one person's geometries at height h (feet at y = 0, facing +Z).
export function makePersonParts(h) {
  const legH = h * 0.45;
  const torsoH = h * 0.40;
  const headH = h * 0.15;
  const armH = h * 0.34;

  const torso = new THREE.BoxGeometry(0.45, torsoH, 0.25);
  torso.translate(0, torsoH / 2, 0); // local y 0 (hip) .. torsoH (shoulders)

  const head = new THREE.CylinderGeometry(headH * 0.42, headH * 0.42, headH, 10);
  head.translate(0, torsoH + headH / 2, 0);

  const leg = new THREE.BoxGeometry(0.17, legH, 0.17);
  leg.translate(0, -legH / 2, 0); // local y -legH (foot) .. 0 (hip)

  const arm = new THREE.BoxGeometry(0.13, armH, 0.13);
  arm.translate(0, -armH / 2, 0); // local y -armH (hand) .. 0 (shoulder, origin)

  return { torso, head, leg, arm };
}

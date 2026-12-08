// src/agents/customerRig.js — pose matrices for customers and vendors (step 3).
//
// Same rig layout as people.js (body at the hip, legs at the hip joints, shins at
// the knees, arms at the shoulders, forearms at the elbows, head at the neck), but
// with a compact gait so the new file stays small. All scratch objects are module
// level: no allocation in the frame loop.
import * as THREE from 'three';

const eul = new THREE.Euler();
const B = new THREE.Matrix4(), T = new THREE.Matrix4(), R = new THREE.Matrix4(), RK = new THREE.Matrix4();
const M = new THREE.Matrix4(), M2 = new THREE.Matrix4();

const tmp = { x: 0, y: 0, z: 0 };

function place(out, parent, x, y, z, rot) {
  T.makeTranslation(x, y, z);
  out.multiplyMatrices(parent, T);
  if (rot) out.multiply(rot);
  return out;
}

/**
 * Write the six part matrices for one person.
 * mode: 'walk' | 'stand' | 'buy' | 'vendor'
 * reach: 0..1 arm reaching forward (buying), lean: extra forward lean.
 */
export function posePerson(rig, slot, x, y, z, heading, phase, speed, mode, reach, lean, t) {
  const d = rig.dims;
  const legH = d.legH;
  const thighL = d.thighL !== undefined ? d.thighL : legH * 0.5;
  const shinL = legH - thighL;

  let swing = 0, bob = 0, sway = 0, swingArm = 0;
  if (mode === 'walk') {
    const om = Math.PI * speed / (0.415 * d.h);
    const ph = phase;
    const amp = Math.min(0.45, speed * 0.32);
    swing = Math.sin(ph) * amp;
    bob = Math.abs(Math.cos(ph)) * 0.02 * Math.min(1, speed);
    sway = Math.sin(ph * 2) * 0.012;
    swingArm = swing * 0.8;
  } else if (mode === 'vendor') {
    sway = Math.sin(t * 1.1 + phase) * 0.02;
    swingArm = Math.sin(t * 0.9 + phase) * 0.25;   // hand gestures
  } else {
    sway = Math.sin(t * 0.6 + phase) * 0.007;
  }

  const leanX = lean + (mode === 'buy' ? 0.22 * reach : 0);
  const B_y = y + legH + bob;

  // hip frame
  B.makeRotationY(heading);
  B.setPosition(x + Math.cos(heading) * sway, B_y, z - Math.sin(heading) * sway);

  // body: origin at the hip, so lift by legH inside the hip frame
  R.makeRotationFromEuler(eul.set(leanX, 0, sway * 0.6, 'YXZ'));
  place(M, B, 0, legH, 0, R);
  rig.body.setMatrixAt(slot, M);

  // head
  R.makeRotationFromEuler(eul.set(-leanX * 0.7, 0, 0, 'YXZ'));
  place(M2, M, 0, d.neckY !== undefined ? d.neckY : d.shoulderY + 0.02, 0, R);
  if (rig.head) rig.head.setMatrixAt(slot, M2);

  // legs
  const li = slot * 2;
  const kneeL = Math.max(0, -swing) * 0.9 + 0.05;
  const kneeR = Math.max(0, swing) * 0.9 + 0.05;
  R.makeRotationX(swing);
  place(M, B, -d.hipX, legH, 0, R);
  rig.leg.setMatrixAt(li, M);
  if (rig.shin) { RK.makeRotationX(kneeL); place(M2, M, 0, -thighL, 0, RK); rig.shin.setMatrixAt(li, M2); }
  R.makeRotationX(-swing);
  place(M, B, d.hipX, legH, 0, R);
  rig.leg.setMatrixAt(li + 1, M);
  if (rig.shin) { RK.makeRotationX(kneeR); place(M2, M, 0, -thighL, 0, RK); rig.shin.setMatrixAt(li + 1, M2); }

  // arms: left swings, right reaches when buying (or gestures for a vendor)
  const upper = d.upperL || 0.28;
  const reachRight = mode === 'buy' ? reach * 1.25 : (mode === 'vendor' ? swingArm : 0);
  const aL = -swingArm;
  R.makeRotationX(aL);
  place(M, B, -d.shX, legH + d.shoulderY, 0, R);
  rig.arm.setMatrixAt(li, M);
  if (rig.fore) { RK.makeRotationX(mode === 'walk' ? -0.15 : -0.35); place(M2, M, 0, -upper, 0, RK); rig.fore.setMatrixAt(li, M2); }

  R.makeRotationFromEuler(eul.set(mode === 'walk' ? swingArm : reachRight, 0, mode === 'vendor' ? 0.35 : 0, 'YXZ'));
  place(M, B, d.shX, legH + d.shoulderY, 0, R);
  rig.arm.setMatrixAt(li + 1, M);
  if (rig.fore) { RK.makeRotationX(mode === 'buy' ? -0.45 * reach : (mode === 'vendor' ? -0.6 : -0.15)); place(M2, M, 0, -upper, 0, RK); rig.fore.setMatrixAt(li + 1, M2); }

  return tmp;
}

/** World position of the right hand (for the shopping bag), written into out. */
export function handPosition(rig, out, x, y, z, heading, mode, reach) {
  const d = rig.dims;
  const upper = d.upperL || 0.28;
  const fo = d.foreL || 0.26;
  const lean = mode === 'buy' ? 0.22 * reach : 0;
  const shY = y + d.legH + d.shoulderY;
  const a = mode === 'buy' ? reach * 1.25 : 0.1;
  const ex = d.shX + Math.sin(a) * upper * 0.6;
  const ey = shY - Math.cos(a) * upper - Math.cos(a + 0.4) * fo;
  // rotate the local offset into the heading frame
  out.set(
    x + Math.cos(heading) * ex + Math.sin(heading) * 0.0,
    ey,
    z - Math.sin(heading) * ex,
  );
  return out;
}

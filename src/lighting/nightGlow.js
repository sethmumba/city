// src/lighting/nightGlow.js — fake light at night, step 4.
//
// No PointLights or SpotLights. Everything is additive geometry on the ground,
// multiplied by the lamp factor from night.js, so daytime is untouched and the
// glow appears in fog and heavy rain as well.
//
//  * Headlights: per car, a flat wedge on the road (about 22 m long, 4 m wide
//    near the car widening to 10 m) built from one instanced quad strip, plus a
//    soft glow billboard at each headlight and a red one behind braking cars.
//  * Streetlights: a warm ground disc (radius 10) under each lamp head plus a
//    faint halo billboard at the lamp head.
//  * Shop fronts: one warm additive quad on the pavement per shop, on while open.
//  * Traffic lights: a faint coloured pool under each head at night.
//  * Wet roads make every glow 30% stronger.
//
// Reads STATE and the lamp factor only. Textures are made once. Matrices are
// reused, so the update loop allocates nothing.
import * as THREE from 'three';
import { CITY } from '../config.js';
import { STATE } from '../state/index.js';

// ---- one radial gradient texture, shared by every soft glow -----------------
let radialTex = null;
function radial() {
  if (radialTex) return radialTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.5)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  radialTex = new THREE.CanvasTexture(c);
  radialTex.colorSpace = THREE.SRGBColorSpace;
  radialTex.needsUpdate = true;
  return radialTex;
}

// Headlight wedge: local origin at the car nose, +z forward, flat on the road.
function wedgeGeometry() {
  const g = new THREE.BufferGeometry();
  const near = 1.4, far = 22, wn = 2.0, wf = 5.0;   // half widths: 4 m -> 10 m
  const v = new Float32Array([
    -wn, 0, near, wn, 0, near, wf, 0, far,
    -wn, 0, near, wf, 0, far, -wf, 0, far,
  ]);
  g.setAttribute('position', new THREE.BufferAttribute(v, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0.5, 0, 0.5, 0, 0.5, 1, 0.5, 0, 0.5, 1, 0.5, 1]), 2));
  return g;
}

export function createNightGlow({ cars, streetlights, shops }) {
  const group = new THREE.Group();
  group.name = 'nightGlow';
  const tex = radial();
  const mat = (hex, op) => new THREE.MeshBasicMaterial({
    map: tex, color: hex, transparent: true, opacity: op, toneMapped: false,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });

  // ---- headlights (one instanced wedge for all cars) ----
  const carList = (cars && cars.userData.cars) || [];
  const coneIM = new THREE.InstancedMesh(wedgeGeometry(), mat(0xfff2d6, 0), Math.max(1, carList.length));
  coneIM.frustumCulled = false; coneIM.count = 0;
  group.add(coneIM);

  const glowGeo = new THREE.PlaneGeometry(2.2, 2.2).rotateX(-Math.PI / 2);
  const headIM = new THREE.InstancedMesh(glowGeo, mat(0xfff6e8, 0), Math.max(1, carList.length * 2));
  const brakeIM = new THREE.InstancedMesh(glowGeo, mat(0xff2a1a, 0), Math.max(1, carList.length));
  headIM.frustumCulled = false; headIM.count = 0; brakeIM.frustumCulled = false; brakeIM.count = 0;
  group.add(headIM); group.add(brakeIM);

  // ---- streetlight pools and halos ----
  const lamps = (streetlights && streetlights.userData.lampMatrices) || [];
  const poolGeo = new THREE.PlaneGeometry(20, 20).rotateX(-Math.PI / 2);   // radius 10
  const poolIM = new THREE.InstancedMesh(poolGeo, mat(0xffd9a0, 0), Math.max(1, lamps.length));
  poolIM.frustumCulled = false; poolIM.count = lamps.length;
  group.add(poolIM);

  const LAMP = (streetlights && streetlights.userData.lampHeadLocal) || [1.45, 6.238, 0];
  const haloGeo = new THREE.PlaneGeometry(3.2, 3.2);
  const haloIM = new THREE.InstancedMesh(haloGeo, mat(0xffe3b0, 0), Math.max(1, lamps.length));
  haloIM.frustumCulled = false; haloIM.count = lamps.length;
  group.add(haloIM);

  // halo faces the camera every frame (billboard)
  const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _one = new THREE.Vector3(1, 1, 1);
  const _e = new THREE.Euler();
  const lampWorld = [];
  for (const lm of lamps) {
    _m.copy(lm);
    _p.set(LAMP[0], LAMP[1], LAMP[2]).applyMatrix4(_m);
    _p.y = 0.06;
    _m.identity().makeTranslation(_p.x, _p.y, _p.z);
    poolIM.setMatrixAt(lampWorld.length, _m);
    lampWorld.push({ x: _p.x, y: 0, z: _p.z });
  }
  poolIM.instanceMatrix.needsUpdate = true;

  // ---- traffic light pools: coloured by the lens that is lit ----
  const tlPoints = (streetlights && streetlights.userData.trafficPoints) || [];
  const tlCodes = streetlights && streetlights.userData.signalCodes;
  const tlPoolIM = new THREE.InstancedMesh(poolGeo, mat(0xffffff, 0), Math.max(1, tlPoints.length));
  tlPoolIM.frustumCulled = false; tlPoolIM.count = tlPoints.length;
  const TL_COLOUR = [0xff2a1a, 0xffa000, 0x20ff60, 0x000000];   // red, amber, green, off
  const _c = new THREE.Color();
  for (let i = 0; i < tlPoints.length; i++) {
    _m.makeTranslation(tlPoints[i].x, 0.07, tlPoints[i].z);
    tlPoolIM.setMatrixAt(i, _m);
    tlPoolIM.setColorAt(i, _c.setHex(TL_COLOUR[0]));
  }
  tlPoolIM.instanceMatrix.needsUpdate = true;
  group.add(tlPoolIM);
  const lastTlCodes = new Int8Array(tlPoints.length).fill(-1);

  // ---- shop-front glow on the pavement ----
  const doors = (shops && shops.userData.doors) || [];
  const shopGeo = new THREE.PlaneGeometry(5, 3.2).rotateX(-Math.PI / 2);
  const shopIM = new THREE.InstancedMesh(shopGeo, mat(0xffc98a, 0), Math.max(1, doors.length));
  shopIM.frustumCulled = false; shopIM.count = doors.length;
  const _q2 = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < doors.length; i++) {
    const [x, z, nx, nz] = doors[i];
    const yaw = Math.atan2(nx, nz);
    _q2.setFromAxisAngle(_up, yaw);
    _p.set(x + nx * 1.7, CITY.sidewalkY + 0.02, z + nz * 1.7);
    _m.compose(_p, _q2, _one);
    shopIM.setMatrixAt(i, _m);
  }
  shopIM.instanceMatrix.needsUpdate = true;
  group.add(shopIM);

  // ---- update ----
  const coneM = new THREE.Matrix4();
  const _s = new THREE.Vector3();

  group.userData.update = (lampFactor, camera) => {
    const wet = STATE.wetness > 0.4 ? 1.3 : 1;
    const L = Math.min(1, Math.max(0, lampFactor));
    coneIM.material.opacity = L * 0.32 * wet;
    headIM.material.opacity = L * 0.85;
    brakeIM.material.opacity = L * 0.9;
    poolIM.material.opacity = L * 0.75 * wet;
    tlPoolIM.material.opacity = L * 0.22 * wet;
    // Shop fronts glow only while the shops are open (07:00-20:00).
    const open = STATE.hour >= 7 && STATE.hour < 20;
    shopIM.material.opacity = open ? L * 0.5 * wet : 0;
    shopIM.count = open ? doors.length : 0;
    haloIM.material.opacity = L * 0.35;

    // hide every glow in daylight so nothing changes by day
    group.visible = L > 0.01;
    if (!group.visible) return;

    // halo billboards face the camera
    if (camera) {
      for (let i = 0; i < lampWorld.length; i++) {
        _p.set(lampWorld[i].x, LAMP[1], lampWorld[i].z);
        _e.set(0, Math.atan2(camera.position.x - _p.x, camera.position.z - _p.z), 0);
        _q.setFromEuler(_e);
        _m.compose(_p, _q, _one);
        haloIM.setMatrixAt(i, _m);
      }
      haloIM.instanceMatrix.needsUpdate = true;
    }

    // traffic light pools take the colour of the lit lens (change only on switch)
    if (tlCodes && tlPoolIM.instanceColor) {
      const codes = tlCodes();
      let changed = false;
      for (let i = 0; i < tlPoolIM.count; i++) {
        const k = codes[i];
        if (k === lastTlCodes[i]) continue;
        lastTlCodes[i] = k;
        tlPoolIM.setColorAt(i, _c.setHex(TL_COLOUR[k === 3 ? 3 : k] ?? TL_COLOUR[3]));
        changed = true;
      }
      if (changed) tlPoolIM.instanceColor.needsUpdate = true;
    }

    // cars: wedges in front, head glow at each lamp, red behind braking ones
    let ci = 0, hi = 0, bi = 0;
    for (const c of carList) {
      if (!c.active) continue;
      const yaw = c.heading || 0;
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      const nose = c.length * 0.5;
      _p.set(c.x + fx * nose, 0.06, c.z + fz * nose);
      _q.setFromAxisAngle(_up, yaw);
      coneM.compose(_p, _q, _one);
      coneIM.setMatrixAt(ci++, coneM);

      for (const side of [-1, 1]) {          // one soft glow at each headlight
        _p.set(c.x + fx * nose - fz * side * 0.7, 0.8, c.z + fz * nose + fx * side * 0.7);
        coneM.compose(_p, _q, _s.set(0.6, 0.6, 0.6));
        headIM.setMatrixAt(hi++, coneM);
      }
      if (c.braking || c.speed < 0.5) {      // red glow behind a braking car
        _p.set(c.x - fx * nose, 0.75, c.z - fz * nose);
        coneM.compose(_p, _q, _one);
        brakeIM.setMatrixAt(bi++, coneM);
      }
    }
    coneIM.count = ci; headIM.count = hi; brakeIM.count = bi;
    coneIM.instanceMatrix.needsUpdate = true;
    headIM.instanceMatrix.needsUpdate = true;
    brakeIM.instanceMatrix.needsUpdate = true;
  };

  console.log('[nightGlow] cars:', carList.length, '| lamps:', lamps.length, '| doors:', doors.length, '| draw calls:', group.children.length);
  return group;
}

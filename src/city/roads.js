import * as THREE from 'three';
import { CITY, COLOUR } from '../config.js';

const roadWidth = CITY.roadWidth;        // 16
const sidewalkWidth = CITY.sidewalkWidth;// 3
const roadY = CITY.roadY;                // 0.02
const sidewalkY = CITY.sidewalkY;        // 0.17
const halfRoad = roadWidth / 2;          // 8
const halfSide = sidewalkWidth / 2;      // 1.5
const sideOff = halfRoad - halfSide;     // 6.5, sidewalk centre offset from road centre

const centres = [];
for (let i = 0; i < 7; i++) centres.push(CITY.roadCentre(i));

const roadMat = new THREE.MeshStandardMaterial({ color: COLOUR.road });
const sidewalkMat = new THREE.MeshStandardMaterial({ color: COLOUR.sidewalk });
const lineMat = new THREE.MeshStandardMaterial({ color: COLOUR.centreLine });
const zebraMat = new THREE.MeshStandardMaterial({ color: COLOUR.zebra });
const railingMat = new THREE.MeshStandardMaterial({ color: COLOUR.railing });
const pierMat = new THREE.MeshStandardMaterial({ color: COLOUR.embankment });

const plane = new THREE.PlaneGeometry(1, 1);
const box = new THREE.BoxGeometry(1, 1, 1);

function addPlane(group, mat, w, d, x, z, y) {
  const m = new THREE.Mesh(plane, mat);
  m.scale.set(w, d, 1);
  m.position.set(x, y, z);
  m.rotation.x = -Math.PI / 2;
  group.add(m);
}

function addBox(group, mat, w, h, d, x, y, z) {
  const m = new THREE.Mesh(box, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  group.add(m);
}

function dashes(group, x0, z0, x1, z1, alongX) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const dash = 2, gap = 4;
  let d = 0;
  while (d < len) {
    const seg = Math.min(dash, len - d);
    const t = d / len;
    const x = x0 + (x1 - x0) * t;
    const z = z0 + (z1 - z0) * t;
    if (alongX) addPlane(group, lineMat, seg, 0.4, x, z, roadY + 0.02);
    else addPlane(group, lineMat, 0.4, seg, x, z, roadY + 0.02);
    d += dash + gap;
  }
}

function zebra(group, x0, z0, x1, z1, acrossX) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const stripe = 1, gap = 2;
  let d = 0;
  while (d < len) {
    const seg = Math.min(stripe, len - d);
    const t = d / len;
    const x = x0 + (x1 - x0) * t;
    const z = z0 + (z1 - z0) * t;
    if (acrossX) addPlane(group, zebraMat, seg, 0.6, x, z, roadY + 0.04);
    else addPlane(group, zebraMat, 0.6, seg, x, z, roadY + 0.04);
    d += stripe + gap;
  }
}

export function createRoads() {
  const g = new THREE.Group();

  // Intersections: full 16x16 asphalt squares at every road crossing.
  for (const cx of centres) {
    for (const cz of centres) {
      addPlane(g, roadMat, roadWidth, roadWidth, cx, cz, roadY);
    }
  }

  // N-S road segments between consecutive E-W roads (lanes only, no sidewalk).
  for (const cx of centres) {
    for (let i = 0; i < centres.length - 1; i++) {
      const z0 = centres[i] + halfRoad;
      const z1 = centres[i + 1] - halfRoad;
      const zm = (z0 + z1) / 2;
      const zl = z1 - z0;
      const river = z0 >= 8 && z1 <= 88;
      if (river) {
        addPlane(g, roadMat, roadWidth, zl, cx, zm, roadY);
        for (const sx of [-1, 1]) {
          addBox(g, railingMat, 0.3, 1, zl, cx + sx * sideOff, roadY + 0.5, zm);
        }
        for (let pz = 16; pz < 80; pz += 16) {
          for (const sx of [-1, 1]) {
            addBox(g, pierMat, 2, 6.02, 4, cx + sx * 2, -2.99, pz);
          }
        }
      } else {
      } else {
        addPlane(g, roadMat, roadWidth, zl, cx, zm, roadY);
        dashes(g, cx, z0, cx, z1, false);
        // Zebra crossings at each end, just before the intersection.
        zebra(g, cx - halfSide, z0 - halfRoad, cx + halfSide, z0 - halfRoad, true);
        zebra(g, cx - halfSide, z1 + halfRoad, cx + halfSide, z1 + halfRoad, true);
      }
    }
  }

  // E-W road segments between consecutive N-S roads (lanes only, no sidewalk).
  for (const cz of centres) {
    for (let i = 0; i < centres.length - 1; i++) {
      const x0 = centres[i] + halfRoad;
      const x1 = centres[i + 1] - halfRoad;
      const xm = (x0 + x1) / 2;
      const xl = x1 - x0;
      addPlane(g, roadMat, xl, roadWidth, xm, cz, roadY);
      dashes(g, x0, cz, x1, cz, true);
      zebra(g, x0 - halfRoad, cz - halfSide, x0 - halfRoad, cz + halfSide, false);
      zebra(g, x1 + halfRoad, cz - halfSide, x1 + halfRoad, cz + halfSide, false);
    }
  }

  // Sidewalks: raised 0.15, run along both sides of every road segment but
  // stop at the intersection edges (corner squares fill the corners).
  for (const cx of centres) {
    for (let i = 0; i < centres.length - 1; i++) {
      const z0 = centres[i] + halfRoad;
      const z1 = centres[i + 1] - halfRoad;
      const zm = (z0 + z1) / 2;
      const zl = z1 - z0;
      const river = z0 >= 8 && z1 <= 88;
      if (!river) {
        addPlane(g, sidewalkMat, sidewalkWidth, zl, cx - sideOff, zm, sidewalkY);
        addPlane(g, sidewalkMat, sidewalkWidth, zl, cx + sideOff, zm, sidewalkY);
      }
    }
  }
  for (const cz of centres) {
    for (let i = 0; i < centres.length - 1; i++) {
      const x0 = centres[i] + halfRoad;
      const x1 = centres[i + 1] - halfRoad;
      const xm = (x0 + x1) / 2;
      const xl = x1 - x0;
      addPlane(g, sidewalkMat, xl, sidewalkWidth, xm, cz - sideOff, sidewalkY);
      addPlane(g, sidewalkMat, xl, sidewalkWidth, xm, cz + sideOff, sidewalkY);
    }
  }

  // Sidewalk corner squares at every intersection so sidewalks wrap corners.
  for (const cx of centres) {
    for (const cz of centres) {
      addPlane(g, sidewalkMat, sidewalkWidth, sidewalkWidth, cx - sideOff, cz - sideOff, sidewalkY);
      addPlane(g, sidewalkMat, sidewalkWidth, sidewalkWidth, cx + sideOff, cz - sideOff, sidewalkY);
      addPlane(g, sidewalkMat, sidewalkWidth, sidewalkWidth, cx - sideOff, cz + sideOff, sidewalkY);
      addPlane(g, sidewalkMat, sidewalkWidth, sidewalkWidth, cx + sideOff, cz + sideOff, sidewalkY);
    }
  }

  return g;
}

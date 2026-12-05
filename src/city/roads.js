import * as THREE from 'three';
import { CITY, COLOUR } from '../config.js';

const roadMat = new THREE.MeshStandardMaterial({ color: COLOUR.road });
const sidewalkMat = new THREE.MeshStandardMaterial({ color: COLOUR.sidewalk });
const lineMat = new THREE.MeshStandardMaterial({ color: COLOUR.centreLine });
const zebraMat = new THREE.MeshStandardMaterial({ color: COLOUR.zebra });
const railingMat = new THREE.MeshStandardMaterial({ color: COLOUR.railing });
const pierMat = new THREE.MeshStandardMaterial({ color: COLOUR.embankment });

const box = new THREE.BoxGeometry(1, 1, 1);
const plane = new THREE.PlaneGeometry(1, 1);

function addBox(group, mat, w, h, d, x, y, z) {
  const m = new THREE.Mesh(box, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  group.add(m);
}

function addPlane(group, mat, w, d, x, z, y) {
  const m = new THREE.Mesh(plane, mat);
  m.scale.set(w, d, 1);
  m.position.set(x, y, z);
  m.rotation.x = -Math.PI / 2;
  group.add(m);
}

const centres = [];
for (let i = 0; i < 7; i++) centres.push(CITY.roadCentre(i));

const roadY = CITY.roadY;       // 0.02
const markY = 0.08;             // road markings
const sidewalkY = CITY.sidewalkY; // 0.17
const halfRoad = 8;
const halfSide = 1.5;
const sideOff = halfRoad - halfSide; // 6.5
const stopDist = 3;             // stop line distance into the segment from the edge

// Dashes along the centre of a road segment, stopping before intersections.
function dashes(group, x0, z0, x1, z1, alongX, y) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const dash = 2, gap = 4;
  let d = 0;
  while (d < len) {
    const seg = Math.min(dash, len - d);
    const t = d / len;
    const x = x0 + (x1 - x0) * t;
    const z = z0 + (z1 - z0) * t;
    if (alongX) addPlane(group, lineMat, seg, 1, x, z, y);
    else addPlane(group, lineMat, 1, seg, x, z, y);
    d += dash + gap;
  }
}

// Solid stop line across the whole road, just inside a segment end.
function stopLine(group, x, z, alongX) {
  if (alongX) addPlane(group, lineMat, 1.4, 16, x, z, markY);
  else addPlane(group, lineMat, 16, 1.4, x, z, markY);
}

// Zebra crossing: stripes across the road in a narrow band at the edge.
function zebra(group, xEdge, zEdge, alongX) {
  const halfBand = 2;
  const stripe = 1, gap = 2;
  if (alongX) {
    // E-W road: stripes run along z (d), spaced along x
    let xx = xEdge - halfBand;
    while (xx < xEdge + halfBand) {
      const seg = Math.min(stripe, xEdge + halfBand - xx);
      addPlane(group, zebraMat, seg, 16, xx, zEdge, markY);
      xx += stripe + gap;
    }
  } else {
    // N-S road: stripes run along x (w), spaced along z
    let zz = zEdge - halfBand;
    while (zz < zEdge + halfBand) {
      const seg = Math.min(stripe, zEdge + halfBand - zz);
      addPlane(group, zebraMat, 16, seg, xEdge, zz, markY);
      zz += stripe + gap;
    }
  }
}

export function createRoads() {
  const g = new THREE.Group();

  // ---- Intersections: 16x16 asphalt at roadY ----
  for (const cx of centres) {
    for (const cz of centres) {
      addPlane(g, roadMat, 16, 16, cx, cz, roadY);
    }
  }

  // ---- N-S road segments between intersections ----
  for (const cx of centres) {
    for (let i = 0; i < centres.length - 1; i++) {
      const z0 = centres[i] + halfRoad;   // just after south intersection
      const z1 = centres[i + 1] - halfRoad; // just before north intersection
      const zm = (z0 + z1) / 2;
      const zl = z1 - z0;
      const river = z0 >= 8 && z1 <= 88;

      if (river) {
        // Bridge deck: road + sidewalks, each at its own height
        addPlane(g, roadMat, 16, zl, cx, zm, roadY);
        addPlane(g, sidewalkMat, 3, zl, cx - sideOff, zm, sidewalkY);
        addPlane(g, sidewalkMat, 3, zl, cx + sideOff, zm, sidewalkY);
        dashes(g, cx, z0, cx, z1, false, markY);
        for (const sx of [-1, 1]) {
          addBox(g, railingMat, 0.3, 1, zl, cx + sx * sideOff, roadY + 0.5, zm);
        }
        for (let pz = 16; pz < 80; pz += 16) {
          for (const sx of [-1, 1]) {
            addBox(g, pierMat, 2, 6.02, 4, cx + sx * 2, -2.99, pz);
          }
        }
      } else {
        addPlane(g, roadMat, 16, zl, cx, zm, roadY);
        dashes(g, cx, z0, cx, z1, false, markY);
        // Stop lines stopDist into the segment from each intersection edge
        stopLine(g, cx, z0 + stopDist, false);
        stopLine(g, cx, z1 - stopDist, false);
        // Zebra crossings at the intersection edges
        zebra(g, cx, z0, false);
        zebra(g, cx, z1, false);
        // Sidewalks along both sides
        addPlane(g, sidewalkMat, 3, zl, cx - sideOff, zm, sidewalkY);
        addPlane(g, sidewalkMat, 3, zl, cx + sideOff, zm, sidewalkY);
      }
    }
  }

  // ---- E-W road segments between intersections ----
  for (const cz of centres) {
    for (let i = 0; i < centres.length - 1; i++) {
      const x0 = centres[i] + halfRoad;
      const x1 = centres[i + 1] - halfRoad;
      const xm = (x0 + x1) / 2;
      const xl = x1 - x0;
      addPlane(g, roadMat, xl, 16, xm, cz, roadY);
      dashes(g, x0, cz, x1, cz, true, markY);
      stopLine(g, x0 + stopDist, cz, true);
      stopLine(g, x1 - stopDist, cz, true);
      zebra(g, x0, cz, true);
      zebra(g, x1, cz, true);
      addPlane(g, sidewalkMat, xl, 3, xm, cz - sideOff, sidewalkY);
      addPlane(g, sidewalkMat, xl, 3, xm, cz + sideOff, sidewalkY);
    }
  }

  // ---- Sidewalk corner squares at every intersection ----
  for (const cx of centres) {
    for (const cz of centres) {
      addPlane(g, sidewalkMat, 3, 3, cx - sideOff, cz - sideOff, sidewalkY);
      addPlane(g, sidewalkMat, 3, 3, cx + sideOff, cz - sideOff, sidewalkY);
      addPlane(g, sidewalkMat, 3, 3, cx - sideOff, cz + sideOff, sidewalkY);
      addPlane(g, sidewalkMat, 3, 3, cx + sideOff, cz + sideOff, sidewalkY);
    }
  }

  return g;
}

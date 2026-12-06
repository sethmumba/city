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

// Road centre lines: one per road, i = 0..blocks (blocks+1 roads each way).
const centres = [];
for (let i = 0; i <= CITY.blocks; i++) centres.push(CITY.roadCentre(i));

const roadY = CITY.roadY;       // 0.02
const markY = 0.08;             // road markings
const sidewalkY = CITY.sidewalkY; // 0.17
const halfRoad = CITY.halfRoad;
const halfSide = 1.5;
const sideOff = halfRoad - halfSide; // 6.5
const laneW = CITY.laneWidth;
const dashFrom = 14;            // dashes start at least 14 from intersection centre
const stopFrom = 12.5;          // stop line distance from intersection centre
const stopThick = 0.4;          // stop line thickness
const zebraInner = 8.5;         // zebra band start distance from centre
const zebraOuter = 11.5;        // zebra band end distance from centre

// Zebra crossing: stripes run parallel to traffic, 0.5 wide x 3 long,
// repeated every 1 unit across the 10-wide carriageway.
// bandStart/bandEnd: distances along traffic direction from the intersection centre.
// alongX: road runs along X (E-W). laneAt: fixed coordinate of the approaching lane.
function zebra(group, bandStart, bandEnd, laneAt, alongX) {
  const stripeW = 0.5;
  let ac = -5 + stripeW / 2; // -4.75 .. 4.75 across the carriageway
  while (ac < 5) {
    if (alongX) {
      // E-W road: stripe long along x (band), wide across z
      addPlane(group, zebraMat, bandEnd - bandStart, stripeW,
        (bandStart + bandEnd) / 2, laneAt + ac, markY);
    } else {
      // N-S road: stripe long along z (band), wide across x
      addPlane(group, zebraMat, stripeW, bandEnd - bandStart,
        laneAt + ac, (bandStart + bandEnd) / 2, markY);
    }
    ac += 1;
  }
}

// Stop line: stopThick thick, covering only the approaching lane (width 5).
function stopLine(group, laneMin, laneMax, fromCentre, alongX) {
  if (alongX) {
    // E-W road: line across the lane (z wide), thin in x
    addPlane(group, lineMat, stopThick, laneMax - laneMin,
      fromCentre, (laneMin + laneMax) / 2, markY);
  } else {
    // N-S road: line across the lane (x wide), thin in z
    addPlane(group, lineMat, laneMax - laneMin, stopThick,
      (laneMin + laneMax) / 2, fromCentre, markY);
  }
}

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
      const A = centres[i];      // intersection to the north
      const B = centres[i + 1];  // intersection to the south (B > A)
      const z0 = A + halfRoad;   // north end of segment
      const z1 = B - halfRoad;   // south end of segment
      const zm = (z0 + z1) / 2;
      const river = z0 >= CITY.riverZ0 && z1 <= CITY.riverZ1;

      addPlane(g, roadMat, 16, z1 - z0, cx, zm, roadY);
      addPlane(g, sidewalkMat, 3, z1 - z0, cx - sideOff, zm, sidewalkY);
      addPlane(g, sidewalkMat, 3, z1 - z0, cx + sideOff, zm, sidewalkY);
      dashes(g, cx, A + dashFrom, cx, B - dashFrom, false, markY);

      if (river) {
        for (const sx of [-1, 1]) {
          addBox(g, railingMat, 0.3, 1, z1 - z0, cx + sx * sideOff, roadY + 0.5, zm);
        }
        for (let pz = CITY.riverZ0 + 8; pz < CITY.riverZ1 - 8; pz += 16) {
          for (const sx of [-1, 1]) {
            addBox(g, pierMat, 2, 6, 4, cx + sx * 2, -3, pz);
          }
        }
      } else {
        // North approach to A: heading north (-z), left lane = west = cx-5..cx
        stopLine(g, cx - laneW, cx, A + stopFrom, false);
        zebra(g, A + zebraInner, A + zebraOuter, cx - laneW, false);
        // South approach to B: heading south (+z), left lane = east = cx..cx+5
        stopLine(g, cx, cx + laneW, B - stopFrom, false);
        zebra(g, B - zebraOuter, B - zebraInner, cx, false);
      }
    }
  }

  // ---- E-W road segments between intersections ----
  for (const cz of centres) {
    for (let i = 0; i < centres.length - 1; i++) {
      const A = centres[i];      // intersection to the west
      const B = centres[i + 1];  // intersection to the east (B > A)
      const x0 = A + halfRoad;   // west end of segment
      const x1 = B - halfRoad;   // east end of segment
      const xm = (x0 + x1) / 2;
      const river = false; // E-W roads at river row are not drivable segments

      addPlane(g, roadMat, x1 - x0, 16, xm, cz, roadY);
      addPlane(g, sidewalkMat, x1 - x0, 3, xm, cz - sideOff, sidewalkY);
      addPlane(g, sidewalkMat, x1 - x0, 3, xm, cz + sideOff, sidewalkY);
      dashes(g, A + dashFrom, cz, B - dashFrom, cz, true, markY);

      // West approach to A: heading west (-x), left lane = south = cz..cz+5
      stopLine(g, cz, cz + laneW, A + stopFrom, true);
      zebra(g, A + zebraInner, A + zebraOuter, cz, true);
      // East approach to B: heading east (+x), left lane = north = cz-5..cz
      stopLine(g, cz - laneW, cz, B - stopFrom, true);
      zebra(g, B - zebraOuter, B - zebraInner, cz - laneW, true);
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

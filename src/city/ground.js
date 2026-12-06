import * as THREE from 'three';
import { CITY, COLOUR } from '../config.js';

const groundMat = new THREE.MeshStandardMaterial({ color: COLOUR.ground });
const stone = new THREE.MeshStandardMaterial({ color: COLOUR.embankment });
const waterMat = new THREE.MeshStandardMaterial({
  color: COLOUR.water,
  roughness: 0.3,
  metalness: 0.1,
});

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

export function createGround() {
  const g = new THREE.Group();

  const riverW = CITY.riverX * 2;                // x = -plain .. +plain
  const riverD = CITY.riverZ1 - CITY.riverZ0;    // z = blockCentre(4) +/- blockHalf

  // Exactly two ground boxes, top face y = -0.1, bottom y = -6.5.
  const groundTop = -0.1;
  const groundBottom = -6.5;
  const groundH = groundTop - groundBottom; // 6.4
  const groundY = (groundTop + groundBottom) / 2; // -3.3

  // North: x -plain..plain, z -plain..riverZ0
  const northD = CITY.riverZ0 + CITY.plain;      // z from -plain to riverZ0
  const northZ = (-CITY.plain + CITY.riverZ0) / 2;
  addBox(g, groundMat, riverW, groundH, northD, 0, groundY, northZ);
  // South: x -plain..plain, z riverZ1..plain
  const southD = CITY.plain - CITY.riverZ1;      // z from riverZ1 to plain
  const southZ = (CITY.riverZ1 + CITY.plain) / 2;
  addBox(g, groundMat, riverW, groundH, southD, 0, groundY, southZ);

  // River: z = riverZ0..riverZ1, x = -plain..plain.
  const riverZ = (CITY.riverZ0 + CITY.riverZ1) / 2;

  // River bed at y = -6.
  addPlane(g, stone, riverW, riverD, 0, riverZ, CITY.river.bedY);

  // Water at y = -3.
  addPlane(g, waterMat, riverW, riverD, 0, riverZ, CITY.river.waterY);

  // Embankment walls along z = riverZ0 and z = riverZ1, bed (-6) up to sidewalk top (0.17).
  const wallY = (CITY.river.bedY + CITY.sidewalkY) / 2;
  const wallH = CITY.sidewalkY - CITY.river.bedY;
  const wallBox = new THREE.BoxGeometry(riverW, wallH, 1);
  for (const z of [CITY.riverZ0 + 0.5, CITY.riverZ1 - 0.5]) {
    const w = new THREE.Mesh(wallBox, stone);
    w.position.set(0, wallY, z);
    g.add(w);
  }

  return g;
}

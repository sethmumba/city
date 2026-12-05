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

  // Exactly two ground boxes, top face y = -0.1, bottom y = -6.5.
  const groundTop = -0.1;
  const groundBottom = -6.5;
  const groundH = groundTop - groundBottom; // 6.4
  const groundY = (groundTop + groundBottom) / 2; // -3.3

  // North: x -1500..1500, z -1500..8
  addBox(g, groundMat, 3000, groundH, 1508, 0, groundY, -746);
  // South: x -1500..1500, z 88..1500
  addBox(g, groundMat, 3000, groundH, 1412, 0, groundY, 794);

  // River: z = 8..88, x = -1500..1500.
  const riverW = CITY.river.x1 - CITY.river.x0;   // 3000
  const riverD = CITY.river.z1 - CITY.river.z0;   // 80
  const riverZ = (CITY.river.z0 + CITY.river.z1) / 2; // 48

  // River bed at y = -6.
  addPlane(g, stone, riverW, riverD, 0, riverZ, CITY.river.bedY);

  // Water at y = -3.
  addPlane(g, waterMat, riverW, riverD, 0, riverZ, CITY.river.waterY);

  // Embankment walls along z = 8 and z = 88, bed (-6) up to sidewalk top (0.17).
  const wallY = (CITY.river.bedY + CITY.sidewalkY) / 2;
  const wallH = CITY.sidewalkY - CITY.river.bedY;
  const wallBox = new THREE.BoxGeometry(riverW, wallH, 1);
  for (const z of [CITY.river.z0 + 0.5, CITY.river.z1 - 0.5]) {
    const w = new THREE.Mesh(wallBox, stone);
    w.position.set(0, wallY, z);
    g.add(w);
  }

  return g;
}

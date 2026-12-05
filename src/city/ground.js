import * as THREE from 'three';
import { CITY, COLOUR } from '../config.js';

const stone = new THREE.MeshStandardMaterial({ color: COLOUR.embankment });
const waterMat = new THREE.MeshStandardMaterial({
  color: COLOUR.water,
  roughness: 0.3,
  metalness: 0.1,
});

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

export function createGround() {
  const g = new THREE.Group();
  const groundMat = new THREE.MeshStandardMaterial({ color: COLOUR.ground });

  // Outside plain strips. The city footprint is -296..296 in x and z, but
  // the river gap runs full width (x -1500..1500, z 8..88). Leave a clean
  // gap there instead of drawing ground over it.
  addPlane(g, groundMat, 3000, 1204, 0, -898, 0);   // north: z -1500..-296
  addPlane(g, groundMat, 3000, 1204, 0, 898, 0);    // south: z 296..1500
  addPlane(g, groundMat, 296, 3000, -148, 0, 0);    // west:  x -1500..-296
  addPlane(g, groundMat, 296, 3000, 148, 0, 0);     // east:  x 296..1500

  // Block-interior ground for every non-river block (exactly between roads,
  // so no overlap with road/sidewalk planes → no z-fight).
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      if (CITY.map[j][i] === 'W') continue;
      const x = CITY.blockCentre(i);
      const z = CITY.blockCentre(j);
      addPlane(g, groundMat, 80, 80, x, z, 0);
    }
  }

  // River: a real gap in the ground, full width (-1500..1500).
  const riverW = CITY.river.x1 - CITY.river.x0;   // 3000
  const riverD = CITY.river.z1 - CITY.river.z0;   // 80
  const riverZ = (CITY.river.z0 + CITY.river.z1) / 2; // 48

  const bed = new THREE.Mesh(new THREE.PlaneGeometry(riverW, riverD), stone);
  bed.position.set(0, CITY.river.bedY, riverZ);
  bed.rotation.x = -Math.PI / 2;
  g.add(bed);

  const water = new THREE.Mesh(new THREE.PlaneGeometry(riverW, riverD), waterMat);
  water.position.set(0, CITY.river.waterY, riverZ);
  water.rotation.x = -Math.PI / 2;
  g.add(water);

  // Embankment walls at both banks, bed level up to sidewalk height.
  const wall = new THREE.BoxGeometry(riverW, CITY.sidewalkY - CITY.river.bedY, 0.6);
  for (const z of [CITY.river.z0 + 0.3, CITY.river.z1 - 0.3]) {
    const w = new THREE.Mesh(wall, stone);
    w.position.set(0, (CITY.river.bedY + CITY.sidewalkY) / 2, z);
    g.add(w);
  }

  return g;
}

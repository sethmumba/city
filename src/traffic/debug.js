// src/traffic/debug.js
// Debug view of the lane graph: green lines for straight edges, blue for turns,
// small discs at each stop line coloured by the signal state.
// Only visible when ?debug is in the URL.

import * as THREE from 'three';
import { CITY } from '../config.js';

const centres = [];
for (let i = 0; i <= CITY.blocks; i++) centres.push(CITY.roadCentre(i));
const BLOCKS = CITY.blocks;

// Axis of an approach heading: 'ns' = N/S, 'ew' = E/W.
function approachAxis(dir) {
  return dir === 'N' || dir === 'S' ? 'ns' : 'ew';
}

function intersectionIndex(cx, cz) {
  const i = centres.indexOf(cx);
  const j = centres.indexOf(cz);
  return j * BLOCKS + i;
}

export function createTrafficDebug(graph, signals, streetlights, scene) {
  const { nodes, edges, edgePoints } = graph;

  const straightVerts = [];
  const turnVerts = [];

  for (const e of edges) {
    const pts = edgePoints(e, 10);
    const verts = e.type === 'straight' ? straightVerts : turnVerts;
    for (let i = 0; i < pts.length - 1; i++) {
      verts.push(pts[i].x, 0.06, pts[i].z, pts[i + 1].x, 0.06, pts[i + 1].z);
    }
  }

  const makeLine = (verts, color) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const mat = new THREE.LineBasicMaterial({ color });
    const line = new THREE.LineSegments(geo, mat);
    line.frustumCulled = false;
    return line;
  };

  const straightLine = makeLine(straightVerts, 0x00aa00);
  const turnLine = makeLine(turnVerts, 0x0000aa);
  scene.add(straightLine);
  scene.add(turnLine);

  // Stop-line discs at every node, coloured by signal state.
  const discGeo = new THREE.CircleGeometry(0.7, 16).rotateX(-Math.PI / 2);
  const discMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
  });
  const discs = new THREE.InstancedMesh(discGeo, discMat, nodes.length);
  const discM = new THREE.Matrix4();
  const tmp = new THREE.Color();
  for (let n = 0; n < nodes.length; n++) {
    const node = nodes[n];
    discM.makeTranslation(node.x, 0.06, node.z);
    discs.setMatrixAt(n, discM);
    discs.setColorAt(n, tmp.setHex(0xaa0000));
  }
  discs.instanceMatrix.needsUpdate = true;
  discs.instanceColor.needsUpdate = true;
  discs.frustumCulled = false;
  scene.add(discs);

  const setDiscColor = (n, state) => {
    if (state === 'green') tmp.setHex(0x00aa00);
    else if (state === 'amber') tmp.setHex(0xaa8800);
    else tmp.setHex(0xaa0000);
    discs.setColorAt(n, tmp);
  };

  return {
    update() {
      // Drive the streetlight signal lenses. All lenses share one global hook,
      // so show the phase of the first intersection; per-node discs below use
      // each node's own intersection phase (with its stagger offset).
      signals.apply(streetlights, 0);
      for (let n = 0; n < nodes.length; n++) {
        const node = nodes[n];
        const ix = intersectionIndex(node.cx, node.cz);
        const axis = approachAxis(node.dir);
        setDiscColor(n, signals.getSignal(ix, axis));
      }
      if (discs.instanceColor) discs.instanceColor.needsUpdate = true;
    },
    setVisible(v) {
      straightLine.visible = v;
      turnLine.visible = v;
      discs.visible = v;
    },
  };
}

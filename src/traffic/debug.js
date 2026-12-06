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

function nearestIndex(v) {
  let best = 0;
  for (let k = 1; k < centres.length; k++) {
    if (Math.abs(centres[k] - v) < Math.abs(centres[best] - v)) best = k;
  }
  return best;
}

function intersectionIndex(x, z) {
  return nearestIndex(z) * centres.length + nearestIndex(x);
}

const SIGNAL_COLOUR = {
  red: 0xff2a1f,
  amber: 0xffb000,
  green: 0x22e06a,
};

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

  // Stop-line discs at every node, coloured per-instance by signal state.
  const discGeo = new THREE.CircleGeometry(1.2, 16).rotateX(-Math.PI / 2);
  const discMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    toneMapped: false,
    fog: false,
    depthTest: false,
    transparent: true,
  });
  const discs = new THREE.InstancedMesh(discGeo, discMat, nodes.length);
  const discM = new THREE.Matrix4();
  const tmp = new THREE.Color();
  for (let n = 0; n < nodes.length; n++) {
    const node = nodes[n];
    discM.makeTranslation(node.x, 0.5, node.z);
    discs.setMatrixAt(n, discM);
    discs.setColorAt(n, tmp.setHex(SIGNAL_COLOUR.red));
  }
  discs.instanceMatrix.needsUpdate = true;
  discs.instanceColor.needsUpdate = true;
  discs.frustumCulled = false;
  discs.renderOrder = 10;
  scene.add(discs);

  const setDiscColor = (n, state) => {
    discs.setColorAt(n, tmp.setHex(SIGNAL_COLOUR[state] || SIGNAL_COLOUR.red));
  };

  return {
    update(signals) {
      // Drive the streetlight signal lenses (all lenses share one global hook).
      signals.apply(streetlights, 0);
            for (let n = 0; n < nodes.length; n++) {
        const node = nodes[n];
        const ix = intersectionIndex(node.x ?? node.c, node.z);
        const axis = approachAxis(node.d);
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

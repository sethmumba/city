// src/traffic/graph.js — lane graph built from CITY.roadCentre(i) + CITY.blocks.
// Left-hand traffic. Nodes: entry/exit per valid approach at each intersection
// (stop line 12.5 m from centre). Edges: turns inside intersections (left /
// straight / right, only where the target road exists) + straight segments
// between adjacent intersections. Edge-of-city rule: outward nodes at the edge
// don't exist, so no dead ends, nothing leaves the road area.
// Export: nodes, edges, getNext(edge) -> possible next edges.

import { CITY } from '../config.js';

const centres = [];
for (let i = 0; i <= CITY.blocks; i++) centres.push(CITY.roadCentre(i));
const FIRST = centres[0], LAST = centres[centres.length - 1];
const PITCH = CITY.blockSize + CITY.roadWidth;
// Travel-lane centre offset from the road centreline (left-hand traffic). Cars are
// 1.95 m wide and park 0.5 m off the kerb (centre 3.5 m out), so the moving lane is
// pulled in to 1.4 m: moving cars span 0.4..2.4 m, parked cars 2.5..4.5 m — no overlap.
const LANE_C = 1.4;
const STOP = 12.5;

const T = { N: { x: 0, z: -1 }, S: { x: 0, z: 1 }, E: { x: 1, z: 0 }, W: { x: -1, z: 0 } };
const LEFT = { N: 'W', S: 'E', E: 'N', W: 'S' };
const RIGHT = { N: 'E', S: 'W', E: 'S', W: 'N' };
const LO = { N: { x: -LANE_C, z: 0 }, S: { x: LANE_C, z: 0 }, E: { x: 0, z: -LANE_C }, W: { x: 0, z: LANE_C } };

export function approachAxis(d) { return d === 'N' || d === 'S' ? 'ns' : 'ew'; }
function ahead(c, z, d) { return d === 'N' ? z > FIRST : d === 'S' ? z < LAST : d === 'E' ? c < LAST : c > FIRST; }
function behind(c, z, d) { return ahead(c, z, d === 'N' ? 'S' : d === 'S' ? 'N' : d === 'E' ? 'W' : 'E'); }
function pos(c, z, d, sign) { const t = T[d], o = LO[d]; return { x: c + sign * t.x * STOP + o.x, z: z + sign * t.z * STOP + o.z }; }
function turnTarget(d, t) { return t === 'straight' ? d : t === 'left' ? LEFT[d] : RIGHT[d]; }

export function buildGraph() {
  const nodes = [], edges = [], idx = {};
  const addNode = (c, z, d, type) => { const id = `${type}_${c}_${z}_${d}`; idx[id] = nodes.length; nodes.push({ id, c, z, d, type }); };
  const addEdge = (f, t, type, turn, d, td, c, z) => edges.push({ from: f, to: t, type, turn, dir: d, targetDir: td, cx: c, cz: z });

  for (const c of centres) for (const z of centres) for (const d of ['N', 'S', 'E', 'W']) {
    if (behind(c, z, d)) addNode(c, z, d, 'entry');
    if (ahead(c, z, d)) addNode(c, z, d, 'exit');
  }
  for (const n of nodes) { const p = pos(n.c, n.z, n.d, n.type === 'entry' ? -1 : 1); n.x = p.x; n.z = p.z; }

  for (const c of centres) for (const z of centres) for (const d of ['N', 'S', 'E', 'W']) {
    const fid = `entry_${c}_${z}_${d}`;
    if (!idx.hasOwnProperty(fid)) continue;
    for (const turn of ['left', 'straight', 'right']) {
      const tid = `exit_${c}_${z}_${turnTarget(d, turn)}`;
      if (idx.hasOwnProperty(tid)) addEdge(idx[fid], idx[tid], 'turn', turn, d, turnTarget(d, turn), c, z);
    }
  }
  for (const c of centres) for (const z of centres) for (const d of ['N', 'S', 'E', 'W']) {
    const fid = `exit_${c}_${z}_${d}`;
    if (!idx.hasOwnProperty(fid)) continue;
    const t = T[d], tid = `entry_${c + t.x * PITCH}_${z + t.z * PITCH}_${d}`;
    if (idx.hasOwnProperty(tid)) addEdge(idx[fid], idx[tid], 'straight', null, d, d, c, z);
  }

  const edgesFrom = new Map();
  for (const e of edges) { const l = edgesFrom.get(e.from) || []; l.push(e); edgesFrom.set(e.from, l); }
  let violations = 0;
  for (let n = 0; n < nodes.length; n++) if (!edgesFrom.has(n)) { violations++; console.warn('[graph] no outgoing:', nodes[n].id); }
  const onRoad = (p) => Math.abs(p.x) <= CITY.halfCity && Math.abs(p.z) <= CITY.halfCity &&
    centres.some((c) => Math.abs(p.x - c) < 6 || Math.abs(p.z - c) < 6);
  for (const e of edges) {
    if (e.from < 0 || e.from >= nodes.length || e.to < 0 || e.to >= nodes.length) { violations++; continue; }
    if (!onRoad(nodes[e.from]) || !onRoad(nodes[e.to])) { violations++; console.warn('[graph] off road:', e); }
  }
  console.log('[graph] nodes:', nodes.length, '| edges:', edges.length,
    '| turns:', edges.filter(e => e.type === 'turn').length,
    '| straight:', edges.filter(e => e.type === 'straight').length,
    '| violations:', violations);

  const getNext = (e) => edgesFrom.get(e.to) || [];
  const cp = (c, z, d, turn) => {
    const target = turnTarget(d, turn);
    const p0 = nodes[idx[`entry_${c}_${z}_${d}`]];
    const p2 = nodes[idx[`exit_${c}_${z}_${target}`]];
    if (turn === 'straight') return { x: (p0.x + p2.x) / 2, z: (p0.z + p2.z) / 2 };
    const ti = T[d], to = T[target], dx = p2.x - p0.x, dz = p2.z - p0.z;
    const det = ti.x * to.z - ti.z * to.x;
    const a = (dx * to.z - dz * to.x) / det;
    return { x: p0.x + ti.x * a, z: p0.z + ti.z * a };
  };
  const edgePoints = (e, s = 10) => {
    const n = nodes[e.from], m = nodes[e.to], p0 = { x: n.x, z: n.z }, p2 = { x: m.x, z: m.z }, pts = [];
    if (e.type === 'straight') for (let i = 0; i <= s; i++) { const t = i / s; pts.push({ x: p0.x + (p2.x - p0.x) * t, z: p0.z + (p2.z - p0.z) * t }); }
    else { const c = cp(e.cx, e.cz, e.dir, e.turn); for (let i = 0; i <= s; i++) { const t = i / s, o = 1 - t; pts.push({ x: o * o * p0.x + 2 * o * t * c.x + t * t * p2.x, z: o * o * p0.z + 2 * o * t * c.z + t * t * p2.z }); } }
    return pts;
  };
  return { nodes, edges, getNext, centres, pos, edgePoints, approachAxis };
}

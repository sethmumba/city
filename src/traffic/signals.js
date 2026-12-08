// src/traffic/signals.js
// Traffic signal controllers, one per intersection, driven by the MOTION clock
// (real seconds). Cycle per intersection:
//   ns green 12s, ns amber 3s, all red 2s,
//   ew green 12s, ew amber 3s, all red 2s   (cycle = 34s)
// Per-intersection stagger is a seeded random offset so neighbours don't flip
// together. Axis 'ns' covers N/S headings (cars travel along z); axis 'ew'
// covers E/W headings (cars travel along x).
//
// Exposes buildSignals(intersections) -> { getSignal(i, axis), phase(i),
//   signalFor(axis, phase), apply(streetlights, intersectionIndex), cycle }.
// getSignal / signalFor return 'green' | 'amber' | 'red'.

import { rand } from '../config.js';
import { MOTION } from '../state/index.js';
import { intersectionIndex } from './debug.js';

const CYCLE = 34;
const NS_GREEN = 12;
const NS_AMBER = 3;
const ALL_RED_A = 2;
const EW_GREEN = 12;
const EW_AMBER = 3;
const ALL_RED_B = 2;

// Phase label at time c (seconds into the 34s cycle).
function phaseAt(c) {
  if (c < NS_GREEN) return 'ns-green';
  if (c < NS_GREEN + NS_AMBER) return 'ns-amber';
  if (c < NS_GREEN + NS_AMBER + ALL_RED_A) return 'all-red';
  if (c < NS_GREEN + NS_AMBER + ALL_RED_A + EW_GREEN) return 'ew-green';
  if (c < NS_GREEN + NS_AMBER + ALL_RED_A + EW_GREEN + EW_AMBER) return 'ew-amber';
  return 'all-red';
}

export function signalFor(axis, phase) {
  if (phase === 'ns-green') return axis === 'ns' ? 'green' : 'red';
  if (phase === 'ns-amber') return axis === 'ns' ? 'amber' : 'red';
  if (phase === 'ew-green') return axis === 'ew' ? 'green' : 'red';
  if (phase === 'ew-amber') return axis === 'ew' ? 'amber' : 'red';
  return 'red'; // all-red
}

export function buildSignals(intersections) {
  // intersections: array of {cx, cz, i, j} in build order.
  // Offsets are keyed by intersectionIndex(cx, cz) (shared helper from debug.js,
  // same convention as the stop-line discs) so the map from intersection to phase
  // is stable regardless of array position.
  const offsets = {};
  for (const it of intersections) {
    offsets[intersectionIndex(it.cx, it.cz)] = rand() * CYCLE;
  }

  // Current cycle offset time (seconds) for intersection keyed by intersectionIndex.
  function cycleTime(key) {
    return (MOTION.elapsed + offsets[key]) % CYCLE;
  }

  // Signal state at a given motion-clock time.
  function signalAt(elapsed, key) {
    const c = (elapsed + offsets[key]) % CYCLE;
    return phaseAt(c);
  }

  function getSignal(i, axis) {
    if (i < 0 || offsets[i] === undefined) return 'red';
    return signalFor(axis, phaseAt(cycleTime(i)));
  }

  function phase(i) {
    return phaseAt(cycleTime(i));
  }

  // Seconds until this axis next turns green (0 if it is green now). People use
  // this to cross only when at least 6 s of red remain for the crossed road.
  function timeToGreen(i, axis) {
    if (i < 0 || offsets[i] === undefined) return CYCLE;
    const c = cycleTime(i);
    const start = axis === 'ns' ? 0 : NS_GREEN + NS_AMBER + ALL_RED_A;
    if (c >= start && c < start + NS_GREEN) return 0;
    return ((start - c) % CYCLE + CYCLE) % CYCLE;
  }

  // Drive the streetlight group's setSignals hook with the current combined
  // phase ('ns-green', 'ew-green', ...). The hook sets both axes at once.
  function apply(streetlights, intersectionIndexKey) {
    if (!streetlights || !streetlights.userData || !streetlights.userData.setSignals) return;
    if (offsets[intersectionIndexKey] === undefined) return;
    streetlights.userData.setSignals(phase(intersectionIndexKey));
  }

  return { offsets, getSignal, signalAt, phase, signalFor, timeToGreen, cycle: CYCLE, apply };
}

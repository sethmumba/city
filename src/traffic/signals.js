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
  const offsets = intersections.map(() => rand() * CYCLE);

  // Current cycle offset time (seconds) for intersection k.
  function cycleTime(k) {
    return (MOTION.elapsed + offsets[k]) % CYCLE;
  }

  // Signal state at a given motion-clock time.
  function signalAt(elapsed, k) {
    const c = (elapsed + offsets[k]) % CYCLE;
    return phaseAt(c);
  }

  function getSignal(i, axis) {
    if (i < 0 || i >= intersections.length) return 'red';
    return signalFor(axis, phaseAt(cycleTime(i)));
  }

  function phase(i) {
    return phaseAt(cycleTime(i));
  }

  // Drive the streetlight group's setSignals hook with the current combined
  // phase ('ns-green', 'ew-green', ...). The hook sets both axes at once.
  function apply(streetlights, intersectionIndex) {
    if (!streetlights || !streetlights.userData || !streetlights.userData.setSignals) return;
    streetlights.userData.setSignals(phase(intersectionIndex));
  }

  return { offsets, getSignal, signalAt, phase, signalFor, cycle: CYCLE, apply };
}

// src/agents/customerSites.js — where customers can go (step 3).
//
// Turns shops.userData.doors ([x, z, outwardX, outwardZ]) and
// stalls.userData.stalls ([x, z, facingX, facingZ, width, depth]) into site
// records with a queue line, plus the open/closed rule (shops 07-20, stalls
// only while they are out). No allocations in the frame loop: queueSpot and
// spawnAt write into caller-owned objects.
import { CITY } from '../config.js';

export const FRONT_OFF = 0.8;    // metres in front of a shop door
export const STALL_FRONT_OFF = 1.1;  // metres in front of a stall counter
export const QUEUE_GAP = 0.8;    // metres between queued customers

/** Build the site list once. */
export function buildSites(shops, stalls) {
  const sites = [];
  for (const [x, z, nx, nz] of (shops && shops.userData.doors) || []) {
    sites.push({ x, z, nx, nz, kind: 'shop', queue: [] });
  }
  for (const [x, z, fx, fz] of (stalls && stalls.userData.stalls) || []) {
    sites.push({ x, z, nx: fx, nz: fz, kind: 'stall', queue: [] });
  }
  return sites;
}

/** True when this site serves right now. Stalls pack up in rain. */
export function siteOpen(site, hour, stallsOut) {
  if (site.kind === 'shop') return hour >= 7 && hour < 20;
  return stallsOut;
}

/** Front spot for queue position k, written into out {x, z}. */
export function queueSpot(site, k, out) {
  // k = 0 is the front spot; the rest fan out side by side along the shop face
  // (people stand 0.8 m apart in a loose arc, not a long line off the pavement).
  const tx = -site.nz, tz = site.nx;
  const side = (k & 1) ? -1 : 1;
  const step = (k + 1) >> 1;
  const back = Math.min(step, 2) * 0.25;        // a little depth so 3 fit on 3 m
  const front = site.kind === 'stall' ? STALL_FRONT_OFF : FRONT_OFF;
  out.x = site.x + site.nx * (front + back) + tx * step * QUEUE_GAP * side;
  out.z = site.z + site.nz * (front + back) + tz * step * QUEUE_GAP * side;
  return out;
}

/** Put a customer on the pavement within ~10 m of the site, along its face. */
export function spawnAt(p, site, rng) {
  const tx = -site.nz, tz = site.nx;
  const off = (rng() < 0.5 ? -1 : 1) * (2 + rng() * 7);
  p.x = site.x + site.nx * 1.4 + tx * off;
  p.z = site.z + site.nz * 1.4 + tz * off;
  p.heading = Math.atan2(tx * off, tz * off);
  return p;
}

/** Ground height under a customer: pavement in the city, grass in a park site. */
export function groundAt(site) {
  return CITY.sidewalkY;
}

/** Oldest-first index of the next free slot in a fixed-capacity array. */
export function firstFree(list) {
  for (let i = 0; i < list.length; i++) if (!list[i].active) return list[i];
  return null;
}

// src/agents/customers.js — people who buy at shops and stalls (step 3).
//
// Customers walk the pavement to a spot 0.8 m in front of a shop door or stall,
// queue (0.8 m apart along the face), "buy" for 8-20 s (lean in, right arm
// reaching), then leave with a small bag and pick a new destination. Some arrive
// in pairs. Shops serve 07:00-20:00, stalls only while out; nobody at night or
// in a storm. Counts scale with STATE.peopleDensity (120 customers + 40 vendors).
//
// One rig (customerModels.js) + a bag mesh = 7 draw calls for the whole crowd.
// Poses come from customerRig.js, sites from customerSites.js. No per-frame
// allocation.
import * as THREE from 'three';
import { STATE } from '../state/index.js';
import { CUSTOMER_VARIANT, buildCustomerRig, customerColours, paintCustomer } from './customerModels.js';
import { posePerson, handPosition } from './customerRig.js';
import { buildSites, siteOpen, queueSpot, spawnAt, FRONT_OFF } from './customerSites.js';

const MAX_CUSTOMERS = 120;
const MAX_VENDORS = 40;
const SPEED = 1.15;
const BUY_MIN = 8, BUY_MAX = 20;
const BAG_COLOURS = [0xc8c2b4, 0x8a6a4a, 0x2f4f7f, 0x7a2f3f, 0x4f6b3c, 0xd8d4c8];
const MAX_QUEUE = 3;       // a busy stall: at most 3 queued, 0.8 m apart

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createCustomers({ shops, stalls } = {}) {
  const group = new THREE.Group();
  group.name = 'customers';
  const sites = buildSites(shops, stalls);
  const rng = mulberry32(20260);
  const Y = 0.17;

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness: 0.85, metalness: 0 });
  const rig = buildCustomerRig(CUSTOMER_VARIANT, MAX_CUSTOMERS + MAX_VENDORS, mat);
  for (const im of [rig.body, rig.leg, rig.shin, rig.arm, rig.fore, rig.head]) if (im) group.add(im);

  const bagIM = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.22, 0.3, 0.12),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 }), MAX_CUSTOMERS);
  bagIM.frustumCulled = false; bagIM.count = 0;
  const bagCol = new THREE.Color();
  for (let i = 0; i < MAX_CUSTOMERS; i++) bagIM.setColorAt(i, bagCol.setHex(BAG_COLOURS[i % BAG_COLOURS.length]));
  if (bagIM.instanceColor) bagIM.instanceColor.needsUpdate = true;
  group.add(bagIM);

  const people = [];
  for (let i = 0; i < MAX_CUSTOMERS; i++) {
    const c = customerColours();
    people.push({ slot: i, active: false, site: null, state: 'walk', x: 0, z: 0, heading: 0, phase: rng() * 6.28,
      speed: SPEED, tgtX: 0, tgtZ: 0, timer: 0, reach: 0, bag: false, arrive: 0, partner: -1, chat: 0 });
    paintCustomer(rig, i, c);
  }
  const vendors = [];
  for (let k = 0; k < MAX_VENDORS; k++) {
    vendors.push({ slot: MAX_CUSTOMERS + k, active: false, site: null, x: 0, z: 0, heading: 0, phase: rng() * 6.28 });
    paintCustomer(rig, MAX_CUSTOMERS + k, customerColours());
  }

  const spot = { x: 0, z: 0 };
  const hand = new THREE.Vector3();
  const bagM = new THREE.Matrix4();
  let clock = 0, arrivals = 0, visible = 0;

  function startRun(p, site) {
    p.active = true; p.site = site; p.state = 'walk'; p.bag = false; p.reach = 0; p.chat = 0;
    p.arrive = ++arrivals;
    spawnAt(p, site, rng);
    p.speed = SPEED * (0.85 + rng() * 0.3);
    p.tgtX = p.x; p.tgtZ = p.z;
  }

  group.userData.update = (dt) => {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    clock += dt;

    const h = STATE.hour;
    const closed = h >= 21 || h < 6 || STATE.rain > 0.5 || STATE.weather === 'storm';
    const density = Math.min(1, Math.max(0, STATE.peopleDensity));
    const want = closed ? 0 : Math.floor(MAX_CUSTOMERS * density * 0.75);
    const stallsOut = ((stalls && stalls.userData.packedUp) || 0) < 0.5;
    let open = sites.filter((s) => siteOpen(s, h, stallsOut));

    // rebuild the queue order (arrival order) for every open site
    for (const s of sites) s.queue.length = 0;
    let activeCount = 0;
    for (const p of people) {
      if (!p.active) continue;
      activeCount++;
      if (p.site && p.state !== 'leave') p.site.queue.push(p);
    }
    for (const s of sites) s.queue.sort((a, b) => a.arrive - b.arrive);

    if (activeCount < want && open.length) {
      for (let k = activeCount; k < want; k++) {
        const p = people.find((q) => !q.active);
        if (!p) break;
        const site = open[Math.floor(rng() * open.length)];
        startRun(p, site);
        if (rng() < 0.2) {                       // pairs
          const q = people.find((o) => !o.active);
          if (q) { startRun(q, site); q.partner = p.slot; p.partner = q.slot; }
        }
      }
    } else if (activeCount > want) {
      for (let k = people.length - 1; k >= 0 && activeCount > want; k--) {
        if (people[k].active) { people[k].active = false; people[k].site = null; activeCount--; }
      }
    }

    for (const p of people) {
      if (!p.active || !p.site) continue;
      const s = p.site;

      if (p.state === 'queue') {
        const idx = s.queue.indexOf(p);
        if (idx === 0 && p.timer <= 0) { p.state = 'buy'; p.timer = BUY_MIN + rng() * (BUY_MAX - BUY_MIN); }
        else if (idx > 0) { queueSpot(s, idx, spot); p.tgtX = spot.x; p.tgtZ = spot.z; }
      }

      if (p.state === 'buy') {
        p.timer -= dt;
        p.reach = Math.min(1, p.reach + dt * 1.5);
        const wantH = Math.atan2(-s.nx, -s.nz);
        p.heading += (((wantH - p.heading + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * Math.min(1, dt * 3);
        if (p.timer <= 0) {
          p.bag = true; p.state = 'leave'; p.reach = 0;
          const tx = -s.nz, tz = s.nx;
          const off = (rng() < 0.5 ? -1 : 1) * (8 + rng() * 14);
          p.tgtX = s.x + s.nx * 1.8 + tx * off;
          p.tgtZ = s.z + s.nz * 1.8 + tz * off;
          if (p.partner >= 0 && rng() < 0.5) p.chat = 6 + rng() * 10;
        }
        continue;
      }

      // walk / queue / leave: move towards the target
      if (p.state === 'walk') {
        const idx = s.queue.indexOf(p);
        if (idx > MAX_QUEUE) {
          // a busy stall: the line is full, so this one goes elsewhere
          const other = open[Math.floor(rng() * open.length)];
          if (other && other !== s) {
            p.site = other; p.arrive = ++arrivals;
            spawnAt(p, other, rng);
            continue;
          }
        }
        queueSpot(s, Math.max(0, idx), spot);
        p.tgtX = spot.x; p.tgtZ = spot.z;
        if (Math.hypot(p.tgtX - p.x, p.tgtZ - p.z) < 0.35) p.state = 'queue';
      }
      if (p.state === 'leave' && Math.hypot(p.tgtX - p.x, p.tgtZ - p.z) < 0.4 && p.chat <= 0) {
        p.bag = false;
        p.state = 'walk';
        // Pick the next site on the SAME pavement face within ~90 m, so the walk
        // stays on the sidewalk and never cuts through a block or across a road.
        let near = null, bestD = 90 * 90;
        for (const o of open) {
          if (o.nx * s.nx + o.nz * s.nz < 0.9) continue;      // same facing only
          const d2 = (o.x - p.x) ** 2 + (o.z - p.z) ** 2;
          if (d2 < bestD) { bestD = d2; near = o; }
        }
        if (!near) { p.active = false; p.site = null; continue; }
        p.site = near; p.arrive = ++arrivals;
        p.tgtX = near.x + near.nx * 1.5;
        p.tgtZ = near.z + near.nz * 1.5;
        continue;
      }
      if (p.chat > 0) p.chat = Math.max(0, p.chat - dt);

      const dx = p.tgtX - p.x, dz = p.tgtZ - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.03) {
        const step = Math.min(dist, p.speed * dt);
        p.x += (dx / dist) * step;
        p.z += (dz / dist) * step;
        const wantH = Math.atan2(dx, dz);
        p.heading += (((wantH - p.heading + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * Math.min(1, dt * 5);
        p.phase += step * 3.2;
      }
    }

    // vendors: one behind every stall counter while stalls are out
    let vN = 0;
    if (stallsOut && !closed) {
      const cap = Math.min(MAX_VENDORS, Math.round(MAX_VENDORS * density));
      for (const s of sites) {
        if (s.kind !== 'stall' || vN >= cap) continue;
        const v = vendors[vN++];
        v.active = true; v.site = s;
        v.x = s.x - s.nx * 0.45; v.z = s.z - s.nz * 0.45;
        v.heading = Math.atan2(-s.nx, -s.nz);
      }
    }
    for (let k = vN; k < vendors.length; k++) vendors[k].active = false;

    // ---- matrices ----
    let ci = 0, bi = 0;
    for (const p of people) {
      if (!p.active) continue;
      const moving = p.state !== 'buy' && Math.hypot(p.tgtX - p.x, p.tgtZ - p.z) > 0.15;
      posePerson(rig, ci, p.x, Y, p.z, p.heading, p.phase, moving ? p.speed : 0,
        p.state === 'buy' ? 'buy' : 'walk', p.reach, 0, clock);
      if (p.bag) {
        handPosition(rig, hand, p.x, Y, p.z, p.heading, 'walk', 0);
        bagM.makeTranslation(hand.x, hand.y - 0.06, hand.z);
        bagIM.setMatrixAt(bi++, bagM);
      }
      ci++;
    }
    bagIM.count = bi;
    bagIM.instanceMatrix.needsUpdate = true;
    for (const v of vendors) {
      if (!v.active) continue;
      posePerson(rig, v.slot, v.x, Y, v.z, v.heading, v.phase, 0, 'vendor', 0, 0, clock);
      ci++;
    }
    rig.body.count = ci; rig.head.count = ci;
    for (const im of [rig.leg, rig.shin, rig.arm, rig.fore]) if (im) im.count = ci * 2;
    for (const im of [rig.body, rig.head, rig.leg, rig.shin, rig.arm, rig.fore]) if (im) im.instanceMatrix.needsUpdate = true;
    visible = ci;
  };

  group.userData.getStats = () => {
    let customers = 0, buying = 0, queueing = 0, vendorsOut = 0, busy = 0, maxQueue = 0;
    for (const p of people) if (p.active) {
      customers++;
      if (p.state === 'buy') buying++;
      if (p.state === 'queue') queueing++;
    }
    for (const v of vendors) if (v.active) vendorsOut++;
    for (const s of sites) {
      maxQueue = Math.max(maxQueue, s.queue.length);
      if (s.queue.some((q) => q.state === 'buy')) busy++;
    }
    return { sites: sites.length, customers, buying, queueing, vendorsOut, shopsWithCustomer: busy, maxQueue, visible };
  };

  console.log('[customers] sites:', sites.length, '| draw calls:', group.children.length);
  // Read-only handles for tools/step3test.cjs.
  group.userData.people = people;
  group.userData.vendors = vendors;
  return group;
}

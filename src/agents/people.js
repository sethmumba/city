// src/agents/people.js — people walking sidewalk loops around one block.
// Runs on the MOTION clock (real seconds). No road crossings: each loop stays on
// one block's sidewalks (R, C, D, I blocks only), never in a lane, never on a
// bridge or in the river.
//
// Exports: createPeople() -> group with userData.setDensity(d) and
// userData.setUmbrellas(amount) (no-op hook for a later step).
//
// Body: one InstancedMesh per part (head, torso, legs, arms), one merged static
// torso+head and separate swinging legs/arms. Three fixed heights (no scaling).
// Colours via instanceColor, set at creation.
import * as THREE from 'three';
import { CITY, rand } from '../config.js';
import { STATE, MOTION } from '../state/index.js';
import { makePersonParts, HEIGHTS } from './personModels.js';

const MAX_PEOPLE = 200;
const SPEED_MIN = 1.2;
const SPEED_MAX = 1.6;
const LOOP_R = 41.5;          // sidewalk centre line around a block
const MIN_GAP = 0.6;          // m: slow down when closer than this
const SEG = 2 * LOOP_R;       // 83 m per side
const LOOP_LEN = 4 * SEG;     // 332 m full loop

const map = CITY.map;
// Eligible blocks: R, C, D, I only (skip P parks, W river).
const blocks = [];
for (let j = 0; j < CITY.blocks; j++) {
  for (let i = 0; i < CITY.blocks; i++) {
    const d = map[j][i];
    if (d === 'R' || d === 'C' || d === 'D' || d === 'I') blocks.push({ i, j });
  }
}

const CLOTHES = [0x4a5a6a, 0x6b5b4a, 0x8a8a92, 0x5a4a4a, 0x4a4a5a, 0x7a6a5a];
const SKIN = [0xe8c090, 0xd4a880, 0xbf9060];

const tmp = new THREE.Vector3();
const matrix = new THREE.Matrix4();
const rotY = new THREE.Matrix4();
const rotX = new THREE.Matrix4();
const trans = new THREE.Matrix4();
const trans2 = new THREE.Matrix4();

function waypoints(cx, cz) {
  const r = LOOP_R;
  return [
    { x: cx - r, z: cz - r }, // NW
    { x: cx + r, z: cz - r }, // NE
    { x: cx + r, z: cz + r }, // SE
    { x: cx - r, z: cz + r }, // SW
  ];
}

// Sample a block loop at distance s (metres). out = {x, z, h} heading in rad.
function sampleLoop(wp, s, out) {
  let t = ((s % LOOP_LEN) + LOOP_LEN) % LOOP_LEN;
  const seg = Math.min(3, Math.floor(t / SEG));
  const u = (t - seg * SEG) / SEG;
  const a = wp[seg], b = wp[(seg + 1) % 4];
  out.x = a.x + (b.x - a.x) * u;
  out.z = a.z + (b.z - a.z) * u;
  out.h = Math.atan2(b.x - a.x, b.z - a.z);
  return out;
}

export function createPeople() {
  const group = new THREE.Group();
  group.name = 'people';

  const perHeight = HEIGHTS.map(h => makePersonParts(h));
  const inst = { torso: [], head: [], leg: [], arm: [] }; // inst[part][height] = IM
  const cursor = { torso: [], head: [], leg: [], arm: [] };

  HEIGHTS.forEach((h, hi) => {
    const g = perHeight[hi];
    const legH = h * 0.45, torsoH = h * 0.40, headH = h * 0.15, armH = h * 0.34;
    g._d = { legH, torsoH, headH, armH };
    ['torso', 'head', 'leg', 'arm'].forEach((p) => {
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true, color: 0xffffff, roughness: 0.9, metalness: 0,
      });
      const cap = MAX_PEOPLE * (p === 'leg' || p === 'arm' ? 2 : 1);
      const im = new THREE.InstancedMesh(g[p], mat, cap);
      im.instanceMatrix.needsUpdate = true;
      im.frustumCulled = false;
      im.castShadow = true;
      im.receiveShadow = true;
      group.add(im);
      inst[p][hi] = im;
      cursor[p][hi] = 0;
    });
  });

  const nPeople = Math.min(MAX_PEOPLE, blocks.length * 4);
  const people = [];
  for (let p = 0; p < nPeople; p++) {
    const b = blocks[Math.floor(rand() * blocks.length)];
    const cx = CITY.blockCentre(b.i), cz = CITY.blockCentre(b.j);
    const wp = waypoints(cx, cz);
    const hi = Math.floor(rand() * HEIGHTS.length);
    const d = perHeight[hi]._d;
    const colour = CLOTHES[Math.floor(rand() * CLOTHES.length)];
    const skin = SKIN[Math.floor(rand() * SKIN.length)];
    const person = {
      hi, wp, s: rand() * LOOP_LEN,
      speed: SPEED_MIN + rand() * (SPEED_MAX - SPEED_MIN),
      phase: rand() * Math.PI * 2,
      walk: 0,
      slot: {},
    };
    const set = (part, colourHex, slots) => {
      const im = inst[part][hi];
      for (const k of slots) { im.setColorAt(k, new THREE.Color(colourHex)); }
      person.slot[part] = slots;
    };
    const t = cursor.torso[hi]++;
    const head = cursor.head[hi]++;
    set('torso', colour, [t]);
    set('head', skin, [head]);
    const l = cursor.leg[hi]; cursor.leg[hi] += 2;
    set('leg', colour, [l, l + 1]);
    const a = cursor.arm[hi]; cursor.arm[hi] += 2;
    set('arm', colour, [a, a + 1]);
    people.push(person);
  }

  // apply default colours
  for (const p of ['torso', 'head', 'leg', 'arm']) {
    for (let hi = 0; hi < HEIGHTS.length; hi++) {
      const im = inst[p][hi];
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }

  let targetDensity = 1;
  group.userData.setDensity = (d) => { targetDensity = Math.min(1, Math.max(0, d)); };
  group.userData.setUmbrellas = () => { }; // hook for a later step

  const swing = (speed, walk) => speed > 0.1 ? Math.sin(walk) * 0.5 : 0;

  group.userData.update = (dt) => {
    if (!(dt > 0)) return;
    const hour = ((STATE.hour % 24) + 24) % 24;
    const night = (hour >= 23 || hour < 5) ? 0.35 : 1;
    const visible = Math.floor(targetDensity * MAX_PEOPLE * night);

    // per-height visible counts
    const visHi = HEIGHTS.map(() => 0);
    let shown = 0;
    for (const person of people) {
      if (shown < visible) { visHi[person.hi]++; shown++; }
    }

    // separation: slow down anyone too close to another on the same block
    const tooClose = new Array(people.length).fill(false);
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    for (let i = 0; i < people.length; i++) {
      const pi = people[i];
      if (i >= shown) continue;
      sampleLoop(pi.wp, pi.s, tmp);
      for (let j = i + 1; j < people.length; j++) {
        const pj = people[j];
        if (j >= shown || pj.wp !== pi.wp) continue;
        sampleLoop(pj.wp, pj.s, pB);
        if (tmp.distanceTo(pB) < MIN_GAP) { tooClose[i] = true; tooClose[j] = true; }
      }
    }

    // per-height instance cursors for this frame
    const cur = { torso: [], head: [], leg: [], arm: [] };
    for (const p of ['torso', 'head', 'leg', 'arm']) cur[p] = HEIGHTS.map(() => 0);

    for (let i = 0; i < people.length; i++) {
      const person = people[i];
      const isShown = i < shown;
      const speed = isShown ? (tooClose[i] ? person.speed * 0.4 : person.speed) : 0;
      if (isShown) {
        person.s += speed * dt;
        person.walk += dt * speed * 3;
      }
      const hi = person.hi;
      const d = perHeight[hi]._d;
      const sw = swing(speed, person.walk);
      const L = sw, R = -sw;

      // matrices per part
      const pose = (x, z, h, oy, partSwing, partXOff) => {
        trans.makeTranslation(x, CITY.sidewalkY, z);
        rotY.makeRotationY(h);
        trans2.makeTranslation(partXOff, oy, 0);
        matrix.copy(trans).multiply(rotY).multiply(trans2);
        if (partSwing !== 0) {
          rotX.makeRotationX(partSwing);
          matrix.multiply(rotX);
        }
        return matrix;
      };

      if (isShown) {
        sampleLoop(person.wp, person.s, pA);
        const h = pA.h;
        const legH = d.legH, torsoH = d.torsoH, headH = d.headH, armH = d.armH;
        const hipY = legH;
        const shldY = legH + torsoH;
        // torso + head (static): hip at hipY, shoulders at shldY
        const mBody = pose(pA.x, pA.z, h, hipY, 0, 0);
        inst.torso[hi].setMatrixAt(cur.torso[hi]++, mBody);
        const mHead = pose(pA.x, pA.z, h, shldY, 0, 0);
        inst.head[hi].setMatrixAt(cur.head[hi]++, mHead);
        // legs: swing about hip (hip world y = legH so feet reach the sidewalk)
        const mLL = pose(pA.x, pA.z, h, legH, L, -0.14);
        inst.leg[hi].setMatrixAt(cur.leg[hi]++, mLL);
        const mLR = pose(pA.x, pA.z, h, legH, R, +0.14);
        inst.leg[hi].setMatrixAt(cur.leg[hi]++, mLR);
        // arms: opposite swing at shoulder
        const mAL = pose(pA.x, pA.z, h, shldY, -R, -0.22);
        inst.arm[hi].setMatrixAt(cur.arm[hi]++, mAL);
        const mAR = pose(pA.x, pA.z, h, shldY, -L, +0.22);
        inst.arm[hi].setMatrixAt(cur.arm[hi]++, mAR);
      }
    }

    // set counts + matrix updates per height
    for (let hi = 0; hi < HEIGHTS.length; hi++) {
      const v = visHi[hi];
      for (const p of ['torso', 'head']) {
        const im = inst[p][hi];
        im.count = v;
        im.instanceMatrix.needsUpdate = true;
      }
      for (const p of ['leg', 'arm']) {
        const im = inst[p][hi];
        im.count = v * 2;
        im.instanceMatrix.needsUpdate = true;
      }
    }
  };

  console.log('[people] eligible blocks:', blocks.length, '| people:', nPeople);
  return group;
}

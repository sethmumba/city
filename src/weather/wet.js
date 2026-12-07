// src/weather/wet.js — wet surfaces: roads, sidewalks and building facades get
// darker and less rough as wetness rises. The shared materials are found once
// (from the roads and buildings groups) and cached; setWetness(w) only mutates
// those material properties — no per-frame loop over meshes. main.js passes
// STATE.wetness each frame. Reads nothing from STATE itself.
import * as THREE from 'three';
import { COLOUR } from '../config.js';

let roadMat, sidewalkMat;
let roadBaseRough = 0.92, roadBaseColor = COLOUR.road;
let sidewalkBaseRough = 0.90, sidewalkBaseColor = COLOUR.sidewalk;
const facadeMats = [];
const facadeBase = []; // { mat, rough, color }
let ready = false;

// Fully-wet targets.
const ROAD_WET_ROUGH = 0.25;
const SIDEWALK_WET_ROUGH = 0.30;
const ROAD_DARK_TO = 0.80;   // roads up to ~20% darker when wet
const SIDEWALK_DARK_TO = 0.85; // sidewalks up to ~15% darker

function darkerHex(hex, to, w) {
  // interpolate between the dry colour and the fully-wet darkened colour
  const c = new THREE.Color(hex);
  const dry = new THREE.Color(hex).getHex();
  const wet = c.clone().multiplyScalar(to).getHex();
  return new THREE.Color(dry).lerp(new THREE.Color(wet), w).getHex();
}

export function initWetness(roadsGroup, buildingsGroup) {
  roadMat = roadsGroup && roadsGroup.userData ? roadsGroup.userData.roadMat : null;
  sidewalkMat = roadsGroup && roadsGroup.userData ? roadsGroup.userData.sidewalkMat : null;
  facadeMats.length = 0;
  facadeBase.length = 0;
  const fms = buildingsGroup && buildingsGroup.userData ? buildingsGroup.userData.facadeMaterials : null;
  if (Array.isArray(fms)) {
    for (const m of fms) {
      facadeMats.push(m);
      facadeBase.push({ mat: m, rough: m.roughness, color: m.color.getHex() });
    }
  }
  if (roadMat) {
    roadBaseRough = roadMat.roughness;
    roadBaseColor = roadMat.color.getHex();
  }
  if (sidewalkMat) {
    sidewalkBaseRough = sidewalkMat.roughness;
    sidewalkBaseColor = sidewalkMat.color.getHex();
  }
  ready = true;
}

export function setWetness(w) {
  if (!ready) return;
  w = Math.max(0, Math.min(1, w));

  // Roads: roughness toward 0.25, colour up to ~20% darker.
  if (roadMat) {
    roadMat.roughness = roadBaseRough * (1 - w) + ROAD_WET_ROUGH * w;
    roadMat.color.setHex(darkerHex(roadBaseColor, ROAD_DARK_TO, w));
  }
  // Sidewalks: roughness toward 0.30, colour up to ~15% darker.
  if (sidewalkMat) {
    sidewalkMat.roughness = sidewalkBaseRough * (1 - w) + SIDEWALK_WET_ROUGH * w;
    sidewalkMat.color.setHex(darkerHex(sidewalkBaseColor, SIDEWALK_DARK_TO, w));
  }
  // Building facades: roughness toward ~0.45, colour up to ~15% darker.
  for (let i = 0; i < facadeMats.length; i++) {
    const b = facadeBase[i];
    const m = facadeMats[i];
    m.roughness = b.rough * (1 - w) + 0.45 * w;
    m.color.setHex(darkerHex(b.color, 0.85, w));
  }
}

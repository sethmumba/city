// src/weather/snow-cover.js — snow settles on upward-facing surfaces.
//
// ONE shared uniform uSnow (STATE.snowDepth) is injected into every patched
// MeshStandard/MeshPhysical material with onBeforeCompile. The shader uses the
// world-space normal: only surfaces facing up gain snow. Existing shader tweaks
// (ground macro variation, tree wind, park wind, vehicle paint) are preserved by
// wrapping their onBeforeCompile instead of replacing it. No per-frame allocation.
import * as THREE from 'three';

const uSnow = { value: 0 };
const SNOW_LINEAR = 'vec3(0.80, 0.87, 0.90)';

const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

// Patch one material. opts.strength = snow strength at full depth (0..1).
// opts.wheel = road wheel-track modulation (darker tracks keep 25% strength).
export function patchSnow(material, opts = {}) {
  if (!material || material.userData.snowPatched) return;
  material.userData.snowPatched = true;
  const strength = opts.strength ?? 0.85;
  const wheel = !!opts.wheel;

  // The wrapper adds its own block, so it changes the program — keep the identity
  // of the previous patch in the cache key so distinct base shaders never share one.
  const prev = material.onBeforeCompile;
  const prevSource = typeof prev === 'function' ? prev.toString() : '';
  material.onBeforeCompile = function (shader, renderer) {
    if (typeof prev === 'function') prev.call(this, shader, renderer);
    shader.uniforms.uSnow = uSnow;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uSnow;
        varying vec3 vSnowN;
        varying vec3 vSnowP;`)
      .replace('#include <project_vertex>', `{
          vec3 sn = objectNormal;
          #ifdef USE_INSTANCING
            sn = mat3(instanceMatrix) * sn;
          #endif
          vSnowN = normalize(mat3(modelMatrix) * sn);
          vec4 swp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            swp = instanceMatrix * swp;
          #endif
          swp = modelMatrix * swp;
          vSnowP = swp.xyz;
        }
        #include <project_vertex>`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uSnow;
        varying vec3 vSnowN;
        varying vec3 vSnowP;
        float snowHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float snowBand(float a, float c, float w) {
          return smoothstep(c - w, c, a) * (1.0 - smoothstep(c, c + w, a));
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        {
          float up = smoothstep(0.55, 0.9, vSnowN.y);
          float amt = up * uSnow;
          float strength = ${strength.toFixed(3)};
          ${wheel ? `
          // Nearest road centre: roads run at x/z = -384 + 96*i, half width 8.
          float offX = mod(vSnowP.x + 392.0, 96.0) - 8.0;
          float offZ = mod(vSnowP.z + 392.0, 96.0) - 8.0;
          float ax = abs(offX), az = abs(offZ);
          float m = 0.0;
          if (ax <= 8.0) m = max(m, max(snowBand(ax, 1.6, 0.35), snowBand(ax, 3.4, 0.35)));
          if (az <= 8.0) m = max(m, max(snowBand(az, 1.6, 0.35), snowBand(az, 3.4, 0.35)));
          strength *= (1.0 - 0.375 * m);   // wheel tracks hold 25% (0.4 * 0.625)
          ` : ''}
          // patchy at low depth, solid at high depth
          float coverNoise = mix(0.55 + 0.45 * snowHash(floor(vSnowP.xz * 0.9)), 1.0, smoothstep(0.1, 0.6, uSnow));
          float k = clamp(amt * strength * coverNoise, 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW_LINEAR}, k);
          roughnessFactor = mix(roughnessFactor, 0.9, k);
        }`);
  };

  // Programs must differ per strength/wheel so they are not wrongly shared.
  const prevKey = material.customProgramCacheKey;
  material.customProgramCacheKey = function () {
    const base = typeof prevKey === 'function' ? prevKey.call(this) : '';
    return `${base}|snow:${strength}:${wheel ? 1 : 0}:${prevSource.length}`;
  };
  material.needsUpdate = true;
}

// Traverse a group and patch every opaque standard/physical material not yet done.
function patchAll(group, opts, filter) {
  if (!group || !group.traverse) return;
  group.traverse((o) => {
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      if (!m || m.userData?.snowPatched) continue;
      if (!(m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) continue;
      if (m.transparent) continue;
      if (filter && !filter(m, o)) continue;
      patchSnow(m, opts);
    }
  });
}

export function initSnowCover(groups = {}) {
  const { ground, roads, buildings, trees, parks, streetlights, cars, parkedCars, shops, stalls } = groups;

  // Ground: opaque soil/stone/coping tops.
  patchAll(ground, { strength: 0.9 });

  // Roads: ploughed (40%), darker in the wheel tracks; sidewalks nearly full.
  const roadMat = roads?.userData?.roadMat;
  const sidewalkMat = roads?.userData?.sidewalkMat;
  if (roadMat) patchSnow(roadMat, { strength: 0.4, wheel: true });
  if (sidewalkMat) patchSnow(sidewalkMat, { strength: 0.95 });
  patchAll(roads, { strength: 0.7 }, (m) => m !== roadMat && m !== sidewalkMat);

  // Buildings: roofs, parapets, rooftop units, facades (vertical walls stay clean).
  patchAll(buildings, { strength: 0.9 });

  // Street trees (foliage, trunks, pits) and park trees/bushes/benches/paths.
  patchAll(trees, { strength: 0.8 });
  patchAll(parks, { strength: 0.8 });

  // Streetlight poles, vehicles, shop awnings, market stalls.
  patchAll(streetlights, { strength: 0.6 });
  patchAll(cars, { strength: 0.85 });
  patchAll(parkedCars, { strength: 0.85 });
  patchAll(shops, { strength: 0.7 });
  patchAll(stalls, { strength: 0.8 });

  // Ice sheets are transparent (patchAll skips them); snow settles on them anyway.
  if (ground?.userData?.iceMat) patchSnow(ground.userData.iceMat, { strength: 0.85 });
  if (parks?.userData?.iceMat) patchSnow(parks.userData.iceMat, { strength: 0.85 });
}

// Called every frame: just writes the shared uniform, so no material rebuild.
export function setSnowCover(depth) {
  uSnow.value = clamp01(depth);
}

export { uSnow };

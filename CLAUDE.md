# City Simulation — CLAUDE.md

## Project map

`src/config.js` — the single config file. Exports:
- `createRandom(seed)` — seeded Lehmer PRNG.
- `SEED = 42`, `rand = createRandom(SEED)` — shared random stream used by archetype picks.
- `CITY` — layout constants: `blockSize 80`, `roadWidth 16`, `blocks 8`, `halfRoad 8`, `blockHalf 40`, `halfCity 392`, `plain 2500`, `sidewalkWidth 3`, `laneWidth 5`, `sidewalkHeight 0.15`, `roadCentre(i)`, `blockCentre(i)`, `riverZ0`, `riverZ1`, `waterY -3`, `bedY -6`, `roadY 0.02`, `sidewalkY 0.17`, `groundY 0`, `pondWaterY 0.02`. The `map` array (rows j0–j7) with districts R/C/D/P/W/I.
- `COLOUR` — albedo hex values (`ground`, `road`, `sidewalk`, `water`, `riverBed`, `embankment`, `railing`, `grass`, `pond`, `bench`, …).
- `MATERIALS` — PBR preset objects (`ground`, `asphalt`, `paint`, `concrete`, `brick`, `plaster`, `glass`, `metal`, `water`).
- `SHADOWS` — `mapSize 4096`, `bias`, `normalBias`, `radius`, `extent 520`.
- `LIGHTS` — `sunIntensity`, `hemisphereIntensity`, `environmentIntensity`, `skyColour`, `groundColour`.
- `TIME_KEYFRAMES` — sorted array of `{hour, skyTop, horizon, hemi, hemiSky, hemiGround, sun, sunColour, moon, moonColour, env, skyVisibility}` for hours 0–24.
- `lightingAt(hour = 12)` — smoothstep-interpolated lighting object from keyframes.
- `lerpColor(a, b, t)` — linear-space colour blend returning hex.

`src/state/index.js` — world state and clocks. Exports:
- `STATE` — `day`, `hour`, `season`, `seasonProgress`, `temperature`, `weather`, `cloudCover`, `rain`, `snowfall`, `windSpeed`, `windDirection`, `wetness`, `snowDepth`, `ice`, `riverLevel`, `trafficDensity`, `peopleDensity`.
- `SIM` — `paused`, `speed` (0/1/5/20), `speedLabels`, `allowedSpeeds`, `simSecondsPerRealSecond 240`, `daysPerSeason 3`.
- `MOTION` — `elapsed` real seconds.
- `DELTA` — `{sim, motion}` clamped frame delta.
- `SEASONS = ['spring','summer','autumn','winter']`, `SEASON_CLIMATE`.
- `baselineTemperature(season, hour)`, `clockString(hour)`.
- `advance(dt)` — advances both clocks by real seconds (clamped 0.1); 0x pauses both; seasons cycle every `daysPerSeason` sim days.
- `setSpeed(speed)`.

`src/scene.js` — scene/camera/renderer/controls/environment. Exports:
- `createScene()` — scene with `SKY_COLOR` fog background.
- `createCamera()` — PerspectiveCamera at `(0, 520, 380)`.
- `createRenderer()` — WebGLRenderer, sRGB output, ACESFilmic tone mapping, soft shadow maps.
- `createControls(camera, dom)` — OrbitControls with damping.
- `setupEnvironment(scene, renderer, intensity)` — RoomEnvironment PMREM.
- `addSunlight(scene, opts)` — sun + hemisphere light.
- `handleResize(camera, renderer)`.

`src/lights.js` — sun/moon/hemi. Exports:
- `sunDirectionAt(hour, out)` — arc (east at 06:00, overhead noon, west 18:00), same as sky.js default.
- `createLights(options)` — `{sun, moon, hemi, options}`; sun position set from arc at hour 12, shadows fitted to camera in `updateLights`.
- `updateLights(lights, hour, camera)` — drives sun (moves with hour), moon (opposite sun), hemi (floor 1.2); one light casts shadows at a time.

`src/sky.js` — sky dome. Exports:
- `createSky(scene, camera, options)` — `{dome, stars, geometry, camera, uniforms, sunDirection, sunDirectionFn}`; shader dome, sun disc, moon, stars on camera-following sphere, drifting clouds.
- `updateSky(state, hour, scene)` — updates dome/star/fog uniforms by hour; returns `lightingAt(hour)`. Optional `state.uniforms.uCover`.

`src/city/ground.js` — ground + river. Exports:
- `createGround()` — group with two ground boxes (top y -0.1, bottom -6.5), river bed (y bedY), water (y waterY) with animated normal map, foam strips, embankment walls with masonry/coping/waterline. `g.userData.update(t)` animates water normal offsets.

`src/city/roads.js` — roads. Exports:
- `createRoads()` — merged asphalt, wear strips, slabs, curbs, pier, rail, stop lines, zebras, centre dashes, manhole covers, bridges (deck underside, piers, railings on outer edge). Logs mesh/triangle counts.

`src/city/buildings.js` — buildings by district. Exports:
- `createBuildings()` — InstancedMesh buildings per archetype, facades with colour/emissive/ORM/bump canvas textures, parapets + rooftop plant, `group.userData.facadeMaterials`, `group.userData.setNight(t)`.
- `createSkyEnvironment(renderer)` — PMREM env texture from a gradient sphere scene (used for glass reflections).
- `verify(footprints)` — within-block / overlap check.

`src/city/streetlights.js` — streetlights + traffic lights. Exports:
- `createStreetlights()` — instanced tapered poles, arms, lenses; signal lenses with emissive materials. `group.userData.setNight(t)`, `group.userData.setSignals(state)` (`ns-green`, `ns-amber`, `ew-green`, `ew-amber`, `all-red`, `off`).

`src/city/trees.js` — street trees on R and C sidewalks. Exports:
- `createTrees()` — 3 InstancedMesh (trunks, foliage, soil pits) with wind sway shader; `group.userData.foliageIM`, `group.userData.foliageColor`, `group.userData.setFoliageColor(hex)`, `group.userData.update(t)`.
- `blockIndex(coord)`, `inLane(x, z)`, `nearIntersection(x, z)`, `nearPole(x, z)`, `freshMatrix(x, y, z)`, `poles` array.

`src/city/parks.js` — park blocks (P in map). Exports:
- `createParks()` — grass, gravel paths, two tree species, bushes, flower beds, rocks, reeds, lily pads, benches, lamp posts, pond; `group.userData.update(t)` animates water.

`src/ui/panel.js` — top-left info panel. Exports:
- `createPanel({state, setSpeed})` — `{panel, update}`; time/day/season/weather/temp/speed buttons.

`src/ui/debug.js` — debug panel (`?debug` URL). Exports:
- `createDebug({state, renderer})` — `{panel, tick}`; per-frame FPS/draw/tri stats, state sliders with Auto buttons.

`src/main.js` — wiring only. Creates scene/camera/renderer/controls, lights, sky, ground, roads, buildings, streetlights, trees, parks; adds UI panels; runs `animate()` each frame: `advance(dt)` → `applyHour()` (lights + sky + env intensity) → `updatePanel()` → controls → `ground.userData.update(MOTION.elapsed)` → `renderer.render`.

## Wiring (main.js order)

1. `createScene()`, `createCamera()`, `createRenderer()` (exposure 0.5), `setupEnvironment(scene, renderer, 0.6)`, `createSky(scene, camera)` → `skyState`.
2. `createControls(camera, renderer.domElement)`.
3. `createLights()` → `lights`; `scene.add(sun, moon, hemi)`; sun shadow settings re-applied here (4096 map, bias -0.0002, normalBias 0.5, radius 3).
4. `createGround()` → shadow receive only → `scene.add`.
5. `createRoads()` → shadow receive only → `scene.add`.
6. `createBuildings()` → cast + receive shadows → `scene.add`.
7. `createStreetlights()` → cast + receive → `scene.add`.
8. `createTrees()` → `scene.add`.
9. `createParks()` → `scene.add`.
10. Fog `new THREE.Fog(COLOUR.fog, 1200, 2400)`.
11. UI panel + debug panel appended; renderer canvas appended.
12. `applyHour()` then `handleResize(camera, renderer)`.
13. `animate()` loop each frame.

## Shared values and exact export names

- `CITY` (config.js) — layout + map + derived `riverZ0`/`riverZ1`.
- `COLOUR` (config.js) — albedo hexes.
- `STATE`, `SIM`, `MOTION`, `DELTA` (state/index.js) — single source of truth; only `advance`/`setSpeed` write it.
- `lightingAt`, `rand`, `SEED`, `createRandom` (config.js).

## Rules (from INSTRUCTIONS.md and WORLD.md)

- Read `WORLD.md` and `INSTRUCTIONS.md` first; do one step at a time.
- Clone matrices for instances (never instance scale — it distorts windows).
- Check config names before using them (e.g. `CITY.sidewalkY`, `COLOUR.road`, `STATE.hour`).
- Don't say something works unless seen in the browser.
- Vite + vanilla JS + Three.js 0.163.0. Small modules under 150 lines; `main.js` only connects them.
- Run `npm run build` before committing; never commit `node_modules` or `dist`.
- After editing main.js, check every name used is imported, then open the browser console and confirm no errors before reporting.
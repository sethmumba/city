# City Simulation — CLAUDE.md

## Project map

`src/config.js` — single config file. Exports: `createRandom(seed)` (seeded Lehmer PRNG), `SEED = 42`, `rand = createRandom(SEED)` (shared stream for archetype picks), `CITY` (layout constants: blockSize 80, roadWidth 16, blocks 8, halfRoad 8, blockHalf 40, halfCity 392, plain 2500, sidewalkWidth 3, laneWidth 5, sidewalkHeight 0.15, roadCentre(i), blockCentre(i), riverX, riverZ0, riverZ1, waterY -3, bedY -6, roadY 0.02, sidewalkY 0.17, groundY 0, pondWaterY 0.02; the `map` array rows j0–j7, districts R/C/D/P/W/I), `COLOUR` (albedo hexes), `MATERIALS` (PBR presets), `SHADOWS`, `LIGHTS`, `TIME_KEYFRAMES` (hours 0–24), `lightingAt(hour = 12)`, `lerpColor(a, b, t)`.

`src/state/index.js` — world state and clocks. Exports: `STATE`, `SIM` (paused, speed 0/1/5/20, simSecondsPerRealSecond 240, daysPerSeason 3), `MOTION` (elapsed real seconds), `DELTA` ({sim, motion}), `SEASONS`, `SEASON_CLIMATE`, `baselineTemperature(season, hour)`, `clockString(hour)`, `advance(dt)`, `setSpeed(speed)`.

STATE fields: day, hour, season, seasonProgress, temperature, weather, cloudCover, rain, snowfall, windSpeed, windDirection, wetness, snowDepth, ice, riverLevel, trafficDensity, peopleDensity, speedFactor, humidity, pressure, fogDensity, visibility, windGust, feelsLike, lightning, lightningDistance, thunderDelay, lightningStrikes. weather.js writes every field from humidity onward plus rain/snowfall/wetness/etc.

`src/scene.js` — createScene, createCamera, createRenderer, createControls, setupEnvironment, addSunlight, handleResize.

`src/lights.js` — sunDirectionAt(hour, out), createLights(options), updateLights(lights, hour, camera).

`src/sky.js` — createSky(scene, camera, options), updateSky(state, hour, scene).

`src/city/ground.js` — createGround(); `g.userData.update(t)` animates water; `g.userData.setRiver(level)` moves the water surface.

`src/city/roads.js` — createRoads(); `g.userData.roadMat`, `g.userData.sidewalkMat` (shared materials, cached by wet.js).

`src/city/buildings.js` — createBuildings(); `group.userData.facadeMaterials`, `group.userData.beaconMaterial`, `group.userData.setNight(t)`, createSkyEnvironment(renderer), verify(footprints).

`src/city/streetlights.js` — createStreetlights(); `group.userData.setNight(t)`, `group.userData.setSignalStates(getSignal)` (lens colours per axis), `group.userData.setSignals(state)` (ns-green, ns-amber, ew-green, ew-amber, all-red, off).

`src/city/trees.js` — createTrees(); blockIndex(coord), inLane(x, z), nearIntersection(x, z), nearPole(x, z), freshMatrix(x, y, z), poles array; `group.userData.foliageIM`, `foliageColor`, `setFoliageColor(hex)`, `update(t)`.

`src/city/parks.js` — createParks(); `group.userData.update(t)` animates pond water.

`src/city/shops.js` — createShops(); `group.userData.setOpen(factor, nightFactor)` (roller shutter + window/sign glow, open 07:00–20:00). Sign helper `makeSign` is inline here (no separate file).

`src/city/marketStalls.js` — createMarketStalls(); `group.userData.setPackedUp(amount)`, `packedUp`. Uses `nearPole` from trees.js.

`src/agents/people.js` — createPeople(); `group.userData.setDensity(d)`, `group.userData.setUmbrellas(amount)` (no-op hook), `group.userData.update(dt)`. People walk keep-right sidewalk loops around R/C/D/I blocks on the MOTION clock; no road crossings.

`src/agents/personModels.js` — 18-model people library. Exports: `VARIANTS`, `makePersonParts(v)` -> { body, leg, arm, dims }, `createPersonMaterial()`, `SKIN_TONES`, `SKIN_SETS`, `TOP_PALETTES`, `BOTTOM_PALETTES`. One model = 3 InstancedMeshes (body/leg/arm); per-instance iTop/iBottom/iSkin slot colours read by the slot material.

`src/lighting/night.js` — nightFactors(hour, out), windowLit(factor, rnd), lampLit(factor, rnd), lampFlicker(t, rnd). Also `weatherDim()`: extra dimness from fog/cloud/rain (0..1, smoothed ~2 s) that lifts window/lamp factors in bad weather.

`src/weather/weather.js` — updateWeather(dt) advances weather on the sim clock (called from main.js after advance()). Writes only STATE fields: cloudCover, rain, snowfall, windSpeed, windDirection, wetness, snowDepth, ice, riverLevel, weather, trafficDensity, peopleDensity, temperature, speedFactor, humidity, pressure, fogDensity, visibility, windGust, feelsLike, lightning, lightningDistance, thunderDelay, lightningStrikes. Weather target re-picked every 3-6 sim hours (seeded rand): clear/cloudy/rain/storm/fog/snow; snow only below 0 C; fog most likely 05:00-09:00 spring/autumn. All values blend toward targets over ~1 sim hour. Rain needs cloudCover > 0.6; below 0 C precipitation is snow. wetness rises in rain within 1 h, dries over 3-6 h. River level: 2 h rain delay buffer, dry heat lowers it, snowmelt raises it, clamped -1..+1. Ice forms after sustained cold, melts gradually. Traffic peaks 07-09 & 16-19, empty 00-05; speedFactor 0.6-1 slowed by rain/snow/fog/storm. People fewer at night/in bad weather. Lightning with distance and thunder delay in storms. ?debug logs weather once per sim hour.

`src/weather/clouds.js` — createClouds(scene), updateClouds(), applyCloudCover(lights, hour, cover, rain). Drifting InstancedMesh billboard puffs; coverage follows STATE.cloudCover; drift follows wind on the MOTION clock. applyCloudCover scales sun/hemi intensity and shadow radius.

`src/weather/fog.js` — updateFog(scene, horizonHex). Fog near/far interpolated from clear (1200/2400) to foggy (20/260) by STATE.fogDensity; colour is sky horizon blended toward grey. Returns fog.color so the sky dome horizon stays in sync.

`src/weather/rain.js` — createRain(scene), updateRain(cameraTarget, time). One InstancedMesh (max 6000 streaks) in a box around the camera target; vertex shader moves/wraps streaks. Hidden at rain 0.

`src/weather/wet.js` — initWetness(roadsGroup, buildingsGroup), setWetness(w). Caches road/sidewalk/facade materials once; mutates roughness and colour as wetness rises. No per-frame loop over meshes.

`src/sim/background.js` — setupBackground({ step, onVisible }). Worker timer keeps the sim clock running while the tab is hidden (setInterval is throttled there).

`src/traffic/graph.js` — buildGraph() -> { nodes, edges, getNext, centres, pos, edgePoints, approachAxis }.

`src/traffic/signals.js` — buildSignals(intersections) -> { getSignal(i, axis), phase(i), signalFor(axis, phase), apply(streetlights, intersectionIndex), cycle }. Cycle 34s (ns-green 12, ns-amber 3, all-red 2, ew-green 12, ew-amber 3, all-red 2) with per-intersection seeded stagger. signalFor(axis, phase) maps phases to green|amber|red per axis.

`src/traffic/debug.js` — createTrafficDebug(graph, signals, streetlights, scene) (?debug URL); intersectionIndex(x, z) helper.

`src/traffic/cars.js` — createCars({ signals }) -> group; `group.userData.update(dt)`, `group.userData.setSignals(s)`, `group.userData.getStats()`. IDM car-following, signal obedience, anti-gridlock, brake lights.

`src/traffic/carModels.js` — carGeo, vanGeo, busGeo, headlightGeo, taillightGeo, sizeOf(type), createBodyMaterial().

`src/ui/panel.js` — createPanel({state, setSpeed}).

`src/ui/debug.js` — createDebug({state, renderer}) (?debug URL).

## Wiring (main.js order)

1. createScene, createCamera, createRenderer (exposure 0.5), setupEnvironment(scene, renderer, 0.6), createSky(scene, camera) → skyState; createControls.
2. createLights() → lights; add sun/moon/hemi; sun shadow settings (2048 map, bias -0.0002, normalBias 0.5, radius 3).
3. createGround() (receive), createRoads() (receive), createBuildings() (cast+receive), createStreetlights() (cast+receive), createTrees(), createParks(), createShops(), createMarketStalls(), createPeople() — all scene.add. Fog Fog(COLOUR.fog, 1200, 2400).
4. initWetness(roads, buildings) caches shared road/sidewalk/facade materials.
5. Cars: createCars() → cars.
6. Lane graph + traffic signals: buildGraph() → graph; unique intersections from turn edges; buildSignals(uniq) → signals; cars.userData.setSignals(signals).
7. Debug view of the lane graph (?debug URL): createTrafficDebug(graph, signals, streetlights, scene).
8. UI panel + debug panel appended; canvas appended.
9. animate() each frame: advance(dt) → updateWeather(DELTA.sim) → applyHour() (updateLights, applyCloudCover, updateFog (fog colour + scene fog), updateSky, environmentIntensity, nightFactors, buildings.setNight, streetlights.setNight, shops.setOpen, people density) → updatePanel → streetlights.userData.setSignalStates(signalGetter) — lenses follow the MOTION clock every frame → debug.tick / trafficDebug.update(signals) → controls.update → ground.userData.update(MOTION.elapsed) → ground.userData.setRiver(STATE.riverLevel) → updateClouds() → updateRain(camera.position, MOTION.elapsed) → setWetness(STATE.wetness) → cars.userData.update(DELTA.motion) → people.userData.update(DELTA.motion) → renderer.render.
10. handleResize(camera, renderer); applyHour() once before the loop.

setupBackground wraps the step closure so the sim keeps running in hidden tabs.

## Node fields and intersection index

graph.js node: { id, c, d, type, x, z } — id `"${type}_${c}_${z}_${d}"`; c grid x road-centre value; d 'N'|'S'|'E'|'W'; type 'entry'|'exit'; x/z stop-line world position computed by pos() (z overwritten by the stop-line value after node creation).

Signal index = row * (blocks + 1) + column. One shared helper `intersectionIndex(x, z)` in src/traffic/debug.js = nearestIndex(z) * centres.length + nearestIndex(x) = row * (blocks + 1) + column (row-major, centres has blocks + 1 entries). debug.js uses it for stop-line discs; signals.js keys per-intersection phase offsets by intersectionIndex(cx, cz); cars.js mirrors the same row-major index inline via centres.indexOf.

Traffic light lenses: streetlights.userData.setSignalStates(getter) is called every frame (not just ?debug); getter = (i, axis) => signals.getSignal(i, axis).

## Done steps

Done: 1a signals + debug discs → 4b part 2 cars obey signals and don't gridlock → 4c people walking sidewalk loops around R/C/D/I blocks → 5a part 1 weather logic in world state → 5a part 2 clouds/fog/background/debug presets → 5b part 1 rain and wet surfaces. Next: 5b part 2 (storms, lightning).

## Rules

- Read WORLD.md and INSTRUCTIONS.md first; do one step at a time.
- Clone matrices for instances (never instance scale — it distorts windows).
- Check config names before using them (e.g. CITY.sidewalkY, COLOUR.road, STATE.hour).
- Don't say something works unless seen in the browser.
- Vite + vanilla JS + Three.js 0.163.0. Small modules under 150 lines; main.js only connects them.
- Run npm run build before committing; never commit node_modules or dist.
- After editing main.js, check every name used is imported; open the browser console and confirm no errors before reporting.
- Log verification numbers don't prove anything is visible.
- Never reuse one Matrix4 across instances; no allocations in frame loops.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.

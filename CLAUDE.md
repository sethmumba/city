# City Simulation — CLAUDE.md

## Project map

`src/config.js` — single config file. Exports: `createRandom(seed)` (seeded Lehmer PRNG), `SEED = 42`, `rand = createRandom(SEED)` (shared stream for archetype picks), `CITY` (layout constants: blockSize 80, roadWidth 16, blocks 8, halfRoad 8, blockHalf 40, halfCity 392, plain 2500, sidewalkWidth 3, laneWidth 5, sidewalkHeight 0.15, roadCentre(i), blockCentre(i), riverZ0, riverZ1, waterY -3, bedY -6, roadY 0.02, sidewalkY 0.17, groundY 0, pondWaterY 0.02; the `map` array rows j0–j7, districts R/C/D/P/W/I), `COLOUR` (albedo hexes), `MATERIALS` (PBR presets), `SHADOWS`, `LIGHTS`, `TIME_KEYFRAMES` (hours 0–24), `lightingAt(hour = 12)`, `lerpColor(a, b, t)`.

`src/state/index.js` — world state and clocks. Exports: `STATE`, `SIM` (paused, speed 0/1/5/20, simSecondsPerRealSecond 240, daysPerSeason 3), `MOTION` (elapsed real seconds), `DELTA` ({sim, motion}), `SEASONS`, `SEASON_CLIMATE`, `baselineTemperature(season, hour)`, `clockString(hour)`, `advance(dt)`, `setSpeed(speed)`.

`src/scene.js` — createScene, createCamera, createRenderer, createControls, setupEnvironment, addSunlight, handleResize.

`src/lights.js` — sunDirectionAt(hour, out), createLights(options), updateLights(lights, hour, camera).

`src/sky.js` — createSky(scene, camera, options), updateSky(state, hour, scene).

`src/city/ground.js` — createGround(); `g.userData.update(t)` animates water.

`src/city/roads.js` — createRoads().

`src/city/buildings.js` — createBuildings(); `group.userData.facadeMaterials`, `group.userData.setNight(t)`, createSkyEnvironment(renderer), verify(footprints).

`src/city/streetlights.js` — createStreetlights(); `group.userData.setNight(t)`, `group.userData.setSignals(state)` (ns-green, ns-amber, ew-green, ew-amber, all-red, off).

`src/city/trees.js` — createTrees(); blockIndex(coord), inLane(x, z), nearIntersection(x, z), nearPole(x, z), freshMatrix(x, y, z), poles array; `group.userData.foliageIM`, `foliageColor`, `setFoliageColor(hex)`, `update(t)`.

`src/city/parks.js` — createParks(); `group.userData.update(t)` animates pond water.

`src/city/shops.js` — createShops(); `group.userData.setOpen(factor, nightFactor)` (roller shutter + window/sign glow, open 07:00–20:00). Sign helper `makeSign` is inline here (no separate file).

`src/city/marketStalls.js` — createMarketStalls(); `group.userData.setPackedUp(amount)`, `packedUp`. Uses `nearPole` from trees.js.

`src/agents/people.js` — createPeople(); `group.userData.setDensity(d)`, `group.userData.setUmbrellas(amount)` (no-op hook for a later step), `group.userData.update(dt)`. People walk keep-right sidewalk loops around R/C/D/I blocks on the MOTION clock; no road crossings.

`src/agents/personModels.js` — 18-model people library. Exports: `VARIANTS`, `makePersonParts(v)` -> { body, leg, arm, dims }, `createPersonMaterial()`, `SKIN_TONES`, `SKIN_SETS`, `TOP_PALETTES`, `BOTTOM_PALETTES`. One model = 3 InstancedMeshes (body/leg/arm); per-instance iTop/iBottom/iSkin slot colours read by the slot material.

`src/lighting/night.js` — nightFactors(hour, out), windowLit(factor, rnd), lampLit(factor, rnd), lampFlicker(t, rnd).

`src/weather/weather.js` — updateWeather(dt) advances weather on the sim clock (called from main.js after advance()). Writes only STATE fields: cloudCover, rain, snowfall, windSpeed, windDirection, wetness, snowDepth, ice, riverLevel, weather, trafficDensity, peopleDensity, temperature, speedFactor. Weather target re-picked every 3-6 sim hours (seeded rand): clear/cloudy/rain/storm/fog/snow; snow only below 0 C; fog most likely 05:00-09:00 spring/autumn. All values blend toward targets over ~1 sim hour. Rain needs cloudCover > 0.6; below 0 C precipitation is snow. wetness rises in rain within 1 h, dries over 3-6 h. River level: 2 h rain delay buffer, dry heat lowers it, snowmelt raises it, clamped -1..+1. Ice forms after sustained cold, melts gradually. Traffic peaks 07-09 & 16-19, empty 00-05; speedFactor 0.6-1 slowed by rain/snow/fog/storm. People fewer at night/in bad weather. ?debug logs weather once per sim hour.

`src/traffic/graph.js` — buildGraph() -> { nodes, edges, getNext, centres, pos, edgePoints, approachAxis }.

`src/traffic/signals.js` — buildSignals(intersections) -> { getSignal(i, axis), phase(i), signalFor(axis, phase), apply(streetlights, intersectionIndex), cycle }.

`src/traffic/debug.js` — createTrafficDebug(graph, signals, streetlights, scene) (?debug URL); intersectionIndex(x, z) helper.

`src/traffic/cars.js` — createCars({ signals }) -> group; `group.userData.update(dt)`, `group.userData.setSignals(s)`.

`src/traffic/carModels.js` — carGeo, vanGeo, busGeo, headlightGeo, taillightGeo, sizeOf(type), createBodyMaterial().

`src/ui/panel.js` — createPanel({state, setSpeed}).

`src/ui/debug.js` — createDebug({state, renderer}) (?debug URL).

## Wiring (main.js order)

1. createScene, createCamera, createRenderer (exposure 0.5), setupEnvironment(0.6), createSky(scene, camera) → skyState; createControls.
2. createLights() → lights; add sun/moon/hemi; sun shadow settings (4096 map, bias -0.0002, normalBias 0.5, radius 3).
3. createGround() (receive), createRoads() (receive), createBuildings() (cast+receive), createStreetlights() (cast+receive), createTrees(), createParks(), createShops(), createMarketStalls(), createPeople() — all scene.add. Fog Fog(COLOUR.fog, 1200, 2400).
4. UI panel + debug panel appended; canvas appended.
5. Cars/signals: buildGraph() → graph; unique intersections from turn edges; buildSignals(uniq) → signals; createCars({ signals }) → cars.
6. animate() each frame: advance(dt) → updateWeather(DELTA.sim) (weather logic on the sim clock) → applyHour() (updateLights, updateSky, environmentIntensity, nightFactors, buildings.setNight, streetlights.setNight, shops.setOpen) → updatePanel → streetlights.userData.setSignalStates(signalGetter) — lenses follow the MOTION clock every frame, signalGetter = (i, axis) => signals.getSignal(i, axis) → debug.tick / trafficDebug.update(signals) → controls.update → ground.userData.update(MOTION.elapsed) → cars.userData.update(DELTA.motion) → people.userData.update(DELTA.motion) → renderer.render.
7. handleResize(camera, renderer); applyHour() once before the loop.

## Node fields and intersection index

graph.js node: { id, c, d, type, x, z } — id `"${type}_${c}_${z}_${d}"`; c grid x road-centre value; d 'N'|'S'|'E'|'W'; type 'entry'|'exit'; x/z stop-line world position computed by pos() (z overwritten by the stop-line value after node creation).

Entry nodes → intersection index: one shared helper `intersectionIndex(x, z)` in src/traffic/debug.js = nearestIndex(z) * centres.length + nearestIndex(x) = row * (blocks + 1) + column (row-major, centres has blocks + 1 entries). debug.js uses it for stop-line discs; cars.js mirrors the same row-major index inline via centres.indexOf; signals.js keys per-intersection phase offsets by intersectionIndex(cx, cz).

Traffic light lenses: streetlights.userData.setSignalStates(getSignal) is called every frame (not just ?debug); getSignal = (i, axis) => signals.getSignal(i, axis). signalFor(axis, phase) maps phases ns-green/ns-amber/ew-green/ew-amber/all-red to green|amber|red per axis.

## Done steps

Done: 1a signals + debug discs → 4b part 2 cars obey signals and don't gridlock → 4c people walking sidewalk loops around R/C/D/I blocks → 5a part 1 weather logic in world state. Next: 5a part 2.

## Rules

- Read WORLD.md and INSTRUCTIONS.md first; do one step at a time.
- Clone matrices for instances (never instance scale — it distorts windows).
- Check config names before using them (e.g. CITY.sidewalkY, COLOUR.road, STATE.hour).
- Don't say something works unless seen in the browser.
- Vite + vanilla JS + Three.js 0.163.0. Small modules under 150 lines; main.js only connects them.
- Run npm run build before committing; never commit node_modules or dist.
- After editing main.js, check every name used is imported; open the browser console and confirm no errors before reporting.
- Log verification numbers don't prove anything is visible.
Done: 1a to 5a part 1; add src/weather/weather.js and the extra STATE fields: humidity, pressure, fogDensity, visibility, windGust, feelsLike, lightning, lightningDistance, thunderDelay, lightningStrikes

Done: 1a to 5a part 2; add weather/clouds.js, fog.js, sim/background.js, and the debug presets
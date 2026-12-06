# City Simulation

## Goal
One 3D city with districts, roads, a river with bridges, a park, shops,
traffic, people, stray cats and dogs, and birds. Changing time, weather and
seasons, with sound. Stylised realism.
Vite + vanilla JS + Three.js 0.163.0.
Everything visual is built from code (procedural). No downloaded 3D models.

## Out of scope (do not build)
Building interiors, driving or walking controls, car physics, collision
engine, pathfinding libraries, intro screen, camera animation or auto-rotate.

## Units and axes
- 1 unit = 1 metre. Y is up. North is -Z, east is +X.
- Ground level y = 0. City is centred on (0,0,0).
- All random placement uses one seeded random function (seed in config),
  so the city is identical after every reload.

## City layout (fixed, do not invent another)
- 8 x 8 blocks. Each block is 80 x 80. Roads are 16 wide.
- Road centre lines: x and z = -384 + 96*i, i = 0..8.
- Block centres: x and z = -336 + 96*i, i = 0..7.
- halfCity = 392 (road edge at -384-8 and +384+8); plain = 2500.
- Map (row j = north to south, column i = west to east):

  j0: R R R R R R R R
  j1: R R P C C C R R
  j2: C C C D D C C C
  j3: C P C D D C P C
  j4: W W W W W W W W
  j5: C C D C C D C C
  j6: I I C P C R I I
  j7: I I R R R R I I

  R residential, C commercial, D downtown, P park, W river, I industrial

- Outside the city: flat plain to 2500 units, hidden by fog.

## Roads
- Cross-section 16: sidewalk 3, lane 5, lane 5, sidewalk 3.
- Traffic drives on the LEFT.
- Sidewalks raised 0.15 above road surface.
- Heights: road surface y = 0.02, road markings y = 0.08, sidewalk top
  y = 0.17. No two surfaces may overlap at the same height, including
  at intersections and bridge decks.
- Flat layers must not z-fight: separate heights by at least 0.02.
- Zebra crossings sit 8.5–11.5 from each intersection centre: stripes
  run parallel to traffic, 0.5 wide x 3 long, repeated every 1 unit.
- Stop lines are 0.4 thick at 12.5 from each intersection centre,
  covering only the approaching lane (traffic drives on the left).
- Centre dashes end at least 14 from every intersection centre.
- Row j4 is the river. East-west roads run along both banks.
  All 9 north-south roads cross it on bridges with railings and piers.
- The river runs the full width of the plain (-2500..+2500 in x), with a
  real gap in the ground (not water drawn over a solid plane). Water at
  y = -3, river bed at y = -6, stone embankment walls.

## Buildings
- Stay inside their block, 2 units back from the sidewalk. Never overlap.
- Heights: residential 7-14, commercial 14-30, downtown 40-110,
  industrial 8-16 with a few chimneys.
- 2-3 fixed-size archetypes per district, each its own InstancedMesh.
  Do NOT stretch one box with instance scale (it distorts windows).
- Windows come from CanvasTexture: one colour map, one emissive mask.
  Floor height 3.5. Roofs have no windows.
- Roof details: parapets, water tanks, AC units. Pitched roofs in residential.
- Muted colours: brick, concrete, cream, blue-grey glass.
- Park: grass, paths, pond, benches, 60+ trees.

## Street objects (all instanced)
Streetlights every 32 units on both sidewalks, traffic lights at every
intersection, street trees in residential and commercial, benches, bins.
Nothing stands in a lane or inside a building.

## Shops
- Ground floor of commercial and downtown buildings, street-facing sides.
- Display window, door, striped awning, sign. Invented names only, no real
  brands. Signs use shared CanvasTextures.
- A few market stalls and food kiosks on the park edge or in building
  setbacks. They must leave room for people to pass.
- Open 07:00-20:00: lit inside after dusk. Closed: shutters down.
- Market stalls pack up in rain and storms.

## Two separate clocks
- Sim clock: time of day, weather, seasons. Default 1 day = 6 real minutes.
  Has pause and speed controls (0x, 1x, 5x, 20x).
- Motion clock: cars, people, animals, birds, animation, in real seconds.
  The speed control must NOT make them faster. 0x pauses both clocks.
- Clamp delta time to 0.1 s.

## World state (single source of truth)
day (starts 1), hour (starts 7.0), season (starts spring), temperature (°C),
weather (clear|cloudy|rain|storm|fog|snow), cloudCover 0-1, rain 0-1,
snowfall 0-1, windSpeed 0-15, windDirection (radians), wetness 0-1,
snowDepth 0-1, ice 0-1, riverLevel (-1 to +1, added to water y),
trafficDensity 0-1, peopleDensity 0-1.
Every value has a default. Only the world update changes state.
Rendering and audio only read it.

## World logic
- Seasons last 3 sim days: spring, summer, autumn, winter, repeat.
- Temperature mean / daily swing (+/-): spring 14/5, summer 25/6,
  autumn 11/4, winter -2/4. Coldest at 05:00, warmest at 15:00.
- Weather is re-picked every 3-6 sim hours. All values blend toward their
  targets over about 1 sim hour. No sudden jumps.
- Rain needs cloudCover > 0.6. Below 0°C precipitation is snow, not rain.
- Storm = heavy rain, strong wind, lightning. Thunder follows lightning
  by 1-4 real seconds.
- Fog is most likely 05:00-09:00 in spring and autumn.
- wetness rises in rain within 1 sim hour, dries over 3-6 sim hours.
- Rain raises riverLevel after a 2 sim hour delay. Dry heat lowers it.
- Snow builds below 0°C, melts above it. Melt wets roads and raises river.
- Ice forms on river and pond after sustained cold, melts gradually.
- Traffic peaks 07-09 and 16-19, nearly empty 00-05.
- Rain, snow and fog slow cars. Rain, storm and night reduce people.

## Visual response to state
- Day/night: gradient sky dome (sphere following the camera), sunrise 06:00, sunset 18:00. Sun and moon use
  DirectionalLight and fade smoothly. Stars at night. Night is dark blue,
  never black.
- Only ONE light casts shadows at a time (sun by day, moon by night).
- Windows light up gradually from 17:30, most go off after 23:00.
- Streetlights switch on at dusk. NO PointLight per lamp: use emissive
  bulbs plus soft transparent light patches on the ground.
- Car headlights and tail lights are emissive meshes, not real lights.
- Wet roads: darker, lower roughness. No real-time reflections.
- Snow: whitens roofs, ground, trees and sidewalks by snowDepth. Roads stay
  darker. Never pure white.
- Trees change by season: blossom, green, orange, bare.
- Fog and horizon colour match the sky at every hour. Fog starts about
  1200 units out and ends about 2400, so the city itself is fog-free.
- Wind moves trees, rain, snow, clouds and smoke in the same direction.

## Traffic
- 80 cars max (instanced; car, van, bus shapes with wheels and windows).
- Cars follow a lane graph built from the road coordinates, on the left.
- Intersections: curved turns. At map edges and corners pick a valid turn.
  No U-turns, no teleporting, no leaving the road.
- Traffic lights run on the motion clock: one axis green 12 s, yellow 3 s,
  all red 2 s, then the other axis.
- Cars stop at the stop line on red and keep 3+ units behind the car ahead.
- A car enters an intersection only if its exit lane has room (no gridlock).
- When density drops, remove cars only when far from the camera target.

## People
- 200 max, instanced, simple body, head and moving legs.
- Each walks a loop on the sidewalk around one block. No road crossing.
- Some pause at open shops, then continue.
- Umbrellas in rain.

## Birds
- 3 flocks of pigeons and a few larger soaring birds.
- Body, tail, two hinged wings. Flap and glide, bank into turns.
- Roam the whole city, rest on roofs and the park, never fly through
  buildings (stay above them except when landing on a roof).
- Shelter in storms. Not flying at night.

## Stray animals
- 12 cats and 8 dogs, instanced low-poly with moving legs and tail.
- Stay on sidewalks, park and gaps between buildings. Never on roads,
  in water or through walls.
- States: walk, sit, sleep. Change every 10-40 real seconds.
- Cats are more active at dusk and night, dogs by day.
- Both shelter near walls or under awnings in rain and snow.

## Sound (CC0 only, files in public/audio)
- General: city hum, traffic, rain, wind, thunder, birds, night crickets.
- Local: car horns (occasional), crowd chatter near shops, cat meows,
  dog barks.
- Local sounds get louder as the camera gets closer to their source and
  are silent from far away. Limit: 6 local sounds at once.
- Starts only after the user clicks a "Sound on" button.
- Volumes follow state and fade smoothly. Mute button and master volume.
- A missing file logs one warning and must not break the app.

## Camera
- OrbitControls with damping. Start position (0, 520, 380), target (0,0,0).
- Distance 20-1500, maxPolarAngle 1.45, target kept within the city.
- Far plane 6000. Never moves on its own. Resize updates camera and renderer.

## Interface
Small corner panel: time, day, season, weather, temperature, speed, sound.
With ?debug in the URL: sliders for state, plus FPS, draw calls, triangles.
A slider value stays until "Auto" is pressed.

## Performance budget
- Target 60 fps. Under 250 draw calls and 800k triangles. pixelRatio max 1.5.
- Instance or merge all repeated objects. One 2048 shadow map.
- Never create geometries, materials or vectors inside the frame loop.
- Rain and snow exist only in a box around the camera target.

## File structure
src/main.js (wiring only), src/config.js (all numbers), src/state/,
src/scene/, src/city/, src/agents/, src/weather/, src/audio/, src/ui/.
Every file under 150 lines.

## Steps (do one at a time, each must pass its check)
1a. Scene, camera, lights, ground with river gap, roads, bridges.
    Check: roads line up, no flickering surfaces.
1b. Sky, ACES tone mapping, correct colour space, exposure 0.5.
    Check: nothing washed out or black.
1c. Sun and moon, day/night, time slider.
    Check: 00, 06, 12, 18 all readable.
2.  World state, two clocks, UI and debug panel.
    Check: pause and speed work.
3a. Buildings by district with windows. Check: no overlaps, no stretching.
3b. Street objects and park. Check: nothing in lanes.
3c. Night lighting. Check: windows and lamps follow the hour.
3d. Shops and market stalls. Check: signs readable, sidewalks not blocked.
4a. Traffic lights and lane graph, drawn as debug lines.
    Check: lines are on the left side and connected.
4b. Cars. Check: 5 minutes with no red running, overlap or gridlock.
4c. People. Check: all stay on sidewalks.
5a. River water and weather logic, clouds, fog.
    Check: weather changes gradually.
5b. Rain, storm, lightning, wet roads. Check: rain only with clouds.
6.  Seasons, snow, ice, melt, river level.
    Check: snow builds and melts with temperature.
7a. Birds. Check: none fly through buildings.
7b. Stray cats and dogs. Check: none on roads or inside walls.
8a. Sound. Check: nothing plays before the click, mute works.
8b. Performance and polish. No bloom unless I ask.
    Check: budget met on the debug panel.
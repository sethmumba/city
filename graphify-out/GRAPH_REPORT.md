# Graph Report - CITY  (2026-12-07)

## Corpus Check
- 39 files · ~56,381 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 1 file(s) not represented in the graph (top: (none) 1)

## Summary
- 575 nodes · 1061 edges · 26 communities (23 shown, 3 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 22 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Traffic cars & models
- People & person models
- Debug & dev tools
- Config, lights & sky
- Main wiring & scene
- City buildings
- Market stalls & trees
- City roads
- City shops
- Streetlights
- Project docs & instructions
- Parks & colours
- State, rand & weather
- Traffic signals & debug
- City ground
- Clouds
- Package & dependencies
- Traffic graph & city layout
- State & UI panel
- Night lighting
- Weather fog
- Sim loop & signal getter
- UI debug panel
- HTML entry page
- Sim background
- TODO step 8b

## God Nodes (most connected - your core abstractions)
1. `rand` - 25 edges
2. `three` - 22 edges
3. `createCars()` - 21 edges
4. `createRoads()` - 20 edges
5. `updateWeather()` - 19 edges
6. `makeFacade()` - 16 edges
7. `CITY` - 16 edges
8. `createParks()` - 15 edges
9. `createPeople()` - 12 edges
10. `lightingAt()` - 12 edges

## Surprising Connections (you probably didn't know these)
- `Stylised realism` --semantically_similar_to--> `City simulation (WORLD.md)`  [INFERRED] [semantically similar]
  INSTRUCTIONS.md → WORLD.md
- `City layout 8x8 blocks` --semantically_similar_to--> `Districts map R/C/D/P/W/I`  [INFERRED] [semantically similar]
  CLAUDE.md → WORLD.md
- `People system` --references--> `People sidewalk loops`  [EXTRACTED]
  CLAUDE.md → memory/step-4c-people.md
- `Instanced repeated objects` --semantically_similar_to--> `Buildings system`  [INFERRED] [semantically similar]
  INSTRUCTIONS.md → CLAUDE.md
- `Performance budget` --semantically_similar_to--> `Performance budget (WORLD.md)`  [INFERRED] [semantically similar]
  CLAUDE.md → WORLD.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Two separate clocks** — claude_md_sim_clock, claude_md_motion_clock, claude_md_world_state [EXTRACTED 1.00]
- **Traffic signal system** — claude_md_traffic_system, claude_md_traffic_light_system, claude_md_intersection_index [EXTRACTED 1.00]
- **People sidewalk loop system** — claude_md_people_system, memory_step_4c_people_sidewalk_loops, memory_step_4c_person_models [EXTRACTED 1.00]

## Communities (26 total, 3 thin omitted)

### Community 0 - "Traffic cars & models"
Cohesion: 0.08
Nodes (42): box(), busGeo(), carGeo(), createBodyMaterial(), headlightGeo(), lightGeo(), merged(), panel() (+34 more)

### Community 1 - "People & person models"
Cohesion: 0.09
Nodes (38): addInstanceColourAttrs(), B, blocks, _c, createPeople(), samplePerson(), eul, frame() (+30 more)

### Community 2 - "Debug & dev tools"
Cohesion: 0.07
Nodes (25): connectWS(), crypto, http, httpReq(), main(), net, cdp(), connectWS() (+17 more)

### Community 3 - "Config, lights & sky"
Cohesion: 0.07
Nodes (35): _a, _b, createRandom(), lerpColor(), lightingAt(), LIGHTS, MATERIALS, MORNING_VALUES (+27 more)

### Community 4 - "Main wiring & scene"
Cohesion: 0.06
Nodes (33): buildings, camera, cars, centres, clouds, controls, debug, graph (+25 more)

### Community 5 - "City buildings"
Cohesion: 0.09
Nodes (30): ARCHETYPES, AWNING_COLOURS, box(), buildRoofGeometry(), colourTex(), COOL_LIT, COOL_SHARE, createBuildings() (+22 more)

### Community 6 - "Market stalls & trees"
Cohesion: 0.10
Nodes (34): bodyGeo, bodyMat, box(), canopyGeo, crate(), createMarketStalls(), cyl(), FRUIT (+26 more)

### Community 7 - "City roads"
Cohesion: 0.15
Nodes (17): blotches(), Bucket, createRoads(), edgeFace(), sidewalk(), css(), grain(), makeAsphalt() (+9 more)

### Community 8 - "City shops"
Cohesion: 0.09
Nodes (31): AWN_PAL, awnGeo, awnMats, awnTex, bodyGeo, bodyMat, box(), createShops() (+23 more)

### Community 9 - "Streetlights"
Cohesion: 0.07
Nodes (30): along, armCurve, centres, createStreetlights(), DISC_Y, gctx, glowCanvas, glowDiscGeo (+22 more)

### Community 10 - "Project docs & instructions"
Cohesion: 0.09
Nodes (30): Buildings system, City layout 8x8 blocks, Intersection index helper, Motion clock, People system, Performance budget, City Simulation project instructions (CLAUDE.md), Simulation clock (+22 more)

### Community 11 - "Parks & colours"
Cohesion: 0.12
Nodes (29): benchGeo, benchMat, blob(), clamp01(), compose(), coneLayer(), createParks(), _e (+21 more)

### Community 12 - "State, rand & weather"
Cohesion: 0.17
Nodes (24): rand, baselineTemperature(), angleDiff(), approach(), between(), bump(), clamp(), ensureState() (+16 more)

### Community 13 - "Traffic signals & debug"
Cohesion: 0.22
Nodes (13): centres, createTrafficDebug(), intersectionIndex(), nearestIndex(), SIGNAL_COLOUR, buildSignals(), apply(), cycleTime() (+5 more)

### Community 14 - "City ground"
Cohesion: 0.39
Nodes (14): createGround(), css(), grain(), makeBedCanvas(), makeCopingCanvas(), makeFoamCanvas(), makeGroundCanvas(), makeTex() (+6 more)

### Community 15 - "Clouds"
Cohesion: 0.19
Nodes (14): cloudColour(), createClouds(), _horizon, layerOpacity(), _m, makeNoiseTexture(), mkCanvas(), mulberry32() (+6 more)

### Community 16 - "Package & dependencies"
Cohesion: 0.16
Nodes (13): devDependencies, three@0.163.0, vite@^5.4.0, name, private, scripts, build, dev (+5 more)

### Community 17 - "Traffic graph & city layout"
Cohesion: 0.23
Nodes (12): CITY, ahead(), approachAxis(), behind(), buildGraph(), centres, LEFT, LO (+4 more)

### Community 18 - "State & UI panel"
Cohesion: 0.19
Nodes (10): DELTA, MOTION, SEASON_CLIMATE, SEASONS, setSpeed(), SIM, STATE, createPanel() (+2 more)

### Community 19 - "Night lighting"
Cohesion: 0.42
Nodes (7): lampFactor(), lampLit(), nightFactors(), smoothstep(), weatherDim(), windowFactor(), windowLit()

### Community 20 - "Weather fog"
Cohesion: 0.43
Nodes (6): approach(), clamp01(), ease(), _grey, _horizon, updateFog()

### Community 21 - "Sim loop & signal getter"
Cohesion: 0.40
Nodes (5): animate(), applyHour(), signalGetter(), advance(), applyCloudCover()

### Community 23 - "HTML entry page"
Cohesion: 0.67
Nodes (3): Canvas element, Loading overlay, City Simulation HTML page

## Knowledge Gaps
- **13 isolated node(s):** `Weather system`, `ACES tone mapping`, `Plain controls interface`, `TODO step 8b polish`, `Road cross-section` (+8 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 238 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `three` connect `Package & dependencies` to `Traffic cars & models`, `People & person models`, `Config, lights & sky`, `Main wiring & scene`, `City buildings`, `Market stalls & trees`, `City roads`, `City shops`, `Streetlights`, `Parks & colours`, `Traffic signals & debug`, `City ground`, `Clouds`, `Weather fog`?**
  _High betweenness centrality (0.131) - this node is a cross-community bridge._
- **Are the 3 inferred relationships involving `createRoads()` (e.g. with `.bottom()` and `.box()`) actually correct?**
  _`createRoads()` has 3 INFERRED edges - model-reasoned connections that need verification._
- **What connects `Weather system`, `ACES tone mapping`, `Plain controls interface` to the rest of the system?**
  _13 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Traffic cars & models` be split into smaller, more focused modules?**
  _Cohesion score 0.07770582793709528 - nodes in this community are weakly interconnected._
- **Why does `CITY` connect `Traffic graph & city layout` to `Traffic cars & models`, `People & person models`, `Config, lights & sky`, `Main wiring & scene`, `City buildings`, `Market stalls & trees`, `City roads`, `City shops`, `Streetlights`, `Parks & colours`, `Traffic signals & debug`, `City ground`, `Clouds`?**
  _High betweenness centrality (0.044) - this node is a cross-community bridge._
- **Should `People & person models` be split into smaller, more focused modules?**
  _Cohesion score 0.08974358974358974 - nodes in this community are weakly interconnected._
- **Why does `createRoads()` connect `City roads` to `Main wiring & scene`?**
  _High betweenness centrality (0.042) - this node is a cross-community bridge._
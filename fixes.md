Read INSTRUCTIONS.md, WORLD.md and CLAUDE.md fully, then git status and
git log --oneline. Do the five steps below IN ORDER.
COMMIT RULE: after EACH step (0 to 5), once npm run build passes and the
browser console shows no errors, run:
  git add -A
  git commit -m "Step N: <short description>"
  git tag checkpoint-step-N
Do this before starting the next step. Never batch two steps into one
commit. If a step is reverted or fails, say which tag to return to.
Step 0 changes nothing, so it only needs a note in the final report.
One commit per step (see COMMIT RULE below).
 If a step still fails after 2 attempts, stop
and explain what you know. No allocations in frame loops. New code goes
in NEW files under 150 lines (do not grow files already over 150). Don't
change anything outside the step you are on.

STEP 0: baseline (report only, change nothing)
Report from ?debug: FPS, draw calls, triangles, and the renderer pixel
ratio. Then a table of triangles and draw calls per group (ground, roads,
buildings, streetlights, trees, parks, shops, stalls, cars, people, clouds,
rain, snow), measured by hiding each group in turn. Also list: shadow map
size, number of shadow-casting meshes, files over 150 lines. Use this table
to judge steps 1 to 5.

STEP 1: camera collision and zoom to cursor
Problems: zooming makes the camera pass through buildings and come out
the other side. I want to zoom toward the point under the mouse and never
pass through anything.
1. Set controls.zoomToCursor = true (three 0.163 supports it). Keep
   damping, minDistance 5, maxDistance 1500, maxPolarAngle 1.45.
2. Export building footprints (centre x, z, half size, height) from
   buildings.js as a plain array, no visual change. Include stalls and
   park structures. Ground is y >= 1.5.
3. New file src/scene/cameraGuard.js: build a grid lookup once (cell about
   96 m). After controls.update() each frame, test the camera position AND
   controls.target against the footprints expanded by 1.5 m (inside means
   x/z within the box and y below height + 1.5). If inside, restore the
   last valid camera position and target (lerp, don't snap), so zooming
   into a wall simply stops. Clamp the target to the city area
   (+/- halfCity + 60) and y >= 0.
4. Zooming toward a point behind a building must stop at the wall. Scroll
   hard toward a tower from every side. Report any case where the camera
   could still get inside.

STEP 2: gentle idle camera motion
1. New file src/scene/idleCamera.js. After 8 s without pointer, wheel or
   key input, ease into a slow orbit (about 0.25 deg/s) plus breathing:
   distance +/- 3% and polar angle +/- 1.5 degrees on slow sine waves
   (period 30 to 45 s), and a very slow target drift (+/- 20 m). Ease in
   over 3 s.
2. Any input stops it at once and it resumes 8 s after the last input.
3. It must go through the collision guard from step 1.
4. Add a small plain checkbox "Auto camera" (default on) to the top-left
   panel. Use the MOTION clock delta, and pause at 0x.

STEP 3: customers and vendors at shops and stalls
Problem: nobody is at the stalls and shops and nobody buys anything.
1. Export from shops.js and marketStalls.js the door positions (with
   outward direction) and the stall positions (with facing direction).
2. New file src/agents/customers.js (plus a model file if needed). Reuse
   the existing people models and instancing. Each customer picks a shop
   door or stall, walks the sidewalk to a spot 0.8 m in front, faces it,
   then "buys" for 8 to 20 s (slight forward lean, one arm reaching to the
   counter and back), then leaves carrying a small bag (tiny instanced
   box in the hand, colour varies) and picks a new destination. Shops
   only while open (07:00 to 20:00). Stalls only while not packed up (use
   STATE.rain and the setPackedUp amount). None at night or in storms.
3. One vendor per stall standing behind the counter (idle sway, hand
   gestures), visible only while the stall is out. Up to 3 customers queue
   in a line at a busy stall, 0.8 m apart.
4. Some customers come in pairs or small groups, and a few chat near the
   stall afterwards. Up to 120 customers and 40 vendors, scaled by
   STATE.peopleDensity. Never on a lane, through a stall or wall, 0.6 m
   spacing.
5. Report counts: customers, vendors, queues, shops with a customer at
   noon.

STEP 4: night lighting for cars and streets
Problems: at night the headlights light nothing and the streetlights are
dim. No PointLights or SpotLights: fake the light.
1. Headlights: for each moving car one instanced mesh of flat wedge
   quads in front of the car (length about 22 m, width 4 m near the car
   widening to 10 m), additive blending, depthWrite false, a warm white
   radial gradient texture created once, lying on the road at y 0.06,
   rotating with the car. Opacity follows the lamp factor from night.js
   (so it works in fog and heavy rain). Soft glow billboard at each
   headlight. Small red glow quads behind braking cars. Headlight
   emissive 12 or more, toneMapped false.
2. Streetlights: ground glow discs radius 10, warm #ffd9a0, centre alpha
   0.75, plus a faint halo billboard at each lamp head. Lamp head
   emissive much brighter (toneMapped false). Spacing stays.
3. Shop fronts cast a soft warm glow on the pavement (flat additive
   quad). Traffic light lenses glow a little on the ground at night.
4. Keep daytime exactly as it is: multiply all glow by the lamp factor.
5. Wet roads: glow 30% stronger when STATE.wetness is high.
6. Verify at hour 21 and hour 3 and report: night is readable, roads are
   lit, buildings and roads are not black.

STEP 5: performance pass (goal: 55+ FPS, under 250 draw calls, under
800k triangles; keep the look as close as possible)
Use the step 0 table. Fix the biggest costs first and report each change
and its saving.
1. Pixel ratio: cap at 1.5 everywhere (scene.js, handleResize, stars).
2. Shadows: one 2048 map, shadow camera fitted around the camera target
   (not the whole city), updated only when the sun moves noticeably
   (every few seconds, not every frame). Only buildings and cars cast.
   Trees, props, people, poles and parks do not cast. Turn shadows off
   at night when only the moon is up, or use a smaller map.
3. Triangle budget: lower the polygon detail of trees (street and park),
   poles, lamp heads, people, cars and building roof details, and merge
   static meshes where possible. Use distance-based LOD or hide small
   props (benches, bins, parked details) beyond 300 m from the camera.
4. Draw calls: merge static geometry with the same material, share
   materials, and make sure instancing is used for all repeated objects.
5. Per frame work: remove allocations in loops (new Color, new Vector3,
   clone), skip updates when values are unchanged (epsilon), update
   clouds, people, birds and signals at lower rates when far away or
   off screen, and make sure O(n^2) loops (cars, people) use a grid.
   Run the background tab step without rendering. Check
   updateClouds: it decomposes and composes every matrix every frame;
   replace with a shader drift or one group offset.
6. Materials: use cheaper materials where the look allows
   (MeshLambert for far props), avoid transparent overdraw (glow quads,
   clouds: keep counts modest and sort once), avoid large alpha quads
   filling the screen.
7. Remove temporary console.log calls from per-frame code ([fog], [rain],
   [weather tick], too-close warnings) or throttle them.
8. Fog: far plane and fog end must hide anything beyond about 2500 m so
   distant geometry isn't rendered. Set camera far to match.
9. Report FPS, draw calls, triangles and the table again, and list
   anything you could not improve and why.

At the end, report per step: files changed, counts, before and after
numbers, and what you could not check in a browser.
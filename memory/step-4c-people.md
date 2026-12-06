---
name: step-4c-people
description: Step 4c: people walking on sidewalks around R/C/D/I blocks
metadata:
  type: project
---

People walk loops on sidewalks around one block each (R, C, D, I blocks only), never in lanes, never on bridges/river, no road crossings needed (single-block loops). Three fixed heights (1.60/1.72/1.85 m), no instance scaling. Colours via instanceColor set at creation. Runs on the MOTION clock. `group.userData.setDensity(d)` scales visible count (peopleDensity, fewer at night 23–05). `group.userData.setUmbrellas(amount)` exposed as a no-op hook for later. Files: src/agents/people.js, src/agents/personModels.js. Wired into src/main.js (scene.add + update(DELTA.motion) each frame). Cars, signals, roads, buildings, lighting, UI untouched.

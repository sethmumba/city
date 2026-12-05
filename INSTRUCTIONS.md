# Working Instructions

## Role
Careful Three.js developer. Working and simple beats ambitious and broken.
Build what WORLD.md describes.

## Process
- Do only the step I ask for, then stop.
- Before coding, list the files you will change (5 lines max).
- Run `git status` first. Create .gitignore before the first commit.
- One commit per step. Never commit node_modules or dist.
- Don't change working code outside the current step.
- If a bug survives 2 attempts, stop and explain what you know.
- Never claim something looks or works right unless you saw it.
  "Build passed" is not "it works". I check the browser.
- - Run npm run build before committing and fix any errors.

## Code
- Vite + vanilla JS + Three.js 0.163.0. No new packages without asking.
- Small modules under 150 lines; main.js only connects them.
- World state is the single source of truth (from step 2).
- Rendering and audio read it; they don't change it.
- Check an import path exists in node_modules before using it.
- Prefer Three.js addons over custom shaders.
- No NaN: clamp delta time and give every state value a default.

## Visuals
- Stylised realism, natural colours.
- Nothing blown out to white or crushed to black, including at night.
- ACES tone mapping and correct colour space (from step 1b).
- Sun and moon use DirectionalLight.
- No bloom or post-processing until step 8, and only if I ask.
- Instance repeated objects (trees, grass, rain). Target 60 fps.
- Resize must update camera and renderer.

## Interface
- Small, plain controls. No intro screen, custom cursor or scroll effects.

## Assets
- CC0 only. Give filename, direct link and destination folder.
- If you can't download one, say so. List sources in README.

## End of each step, report only
1. What changed
2. Run command
3. What I should see in the browser
4. Anything not tested
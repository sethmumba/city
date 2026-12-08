// Debug panel: appears only when ?debug is in the URL.
// State sliders: a slider value stays until its "Auto" button is pressed.
// Also shows FPS, draw calls and triangles each frame.
import { STATE } from '../state/index.js';

export function createDebug({ state, renderer }) {  const debug = location.search.includes('debug');
  if (!debug) return null;

  const panel = document.createElement('div');
  panel.style.cssText =
    'position:fixed; top:10px; right:10px; z-index:10; ' +
    'font-family:monospace; font-size:11px; color:#111; ' +
    'background:rgba(255,255,255,0.92); padding:8px 10px; border-radius:6px; ' +
    'pointer-events:auto; max-width:260px;';
  panel.innerHTML =
    '<div style="font-weight:bold; margin-bottom:6px; pointer-events:auto;">Debug</div>' +
    '<div id="debug-stats" style="margin-bottom:8px; pointer-events:auto;">—</div>' +
    '<div id="debug-sliders" style="pointer-events:auto;"></div>';

  const statsEl = panel.querySelector('#debug-stats');
  const slidersEl = panel.querySelector('#debug-sliders');

  // Manual overrides: slider value stays until "Auto" is pressed.
  const manual = new Set();

  const fields = [
    { key: 'hour', label: 'Hour', min: 0, max: 24, step: 0.5 },
    { key: 'day', label: 'Day', min: 1, max: 99, step: 1 },
    { key: 'temperature', label: 'Temp (°C)', min: -10, max: 40, step: 1 },
    { key: 'cloudCover', label: 'Cloud cover', min: 0, max: 1, step: 0.1 },
    { key: 'rain', label: 'Rain', min: 0, max: 1, step: 0.1 },
    { key: 'snowfall', label: 'Snowfall', min: 0, max: 1, step: 0.1 },
    { key: 'windSpeed', label: 'Wind speed', min: 0, max: 1, step: 0.05 },
    { key: 'wetness', label: 'Wetness', min: 0, max: 1, step: 0.1 },
    { key: 'snowDepth', label: 'Snow depth', min: 0, max: 1, step: 0.1 },
    { key: 'ice', label: 'Ice', min: 0, max: 1, step: 0.1 },
        { key: 'riverLevel', label: 'River level', min: -1, max: 1, step: 0.1 },
    { key: 'fogDensity', label: 'Fog density', min: 0, max: 1, step: 0.05 },
    { key: 'visibility', label: 'Visibility', min: 0, max: 1, step: 0.05 },
    { key: 'trafficDensity', label: 'Traffic', min: 0, max: 1, step: 0.1 },
    { key: 'peopleDensity', label: 'People', min: 0, max: 1, step: 0.1 },
  ];

  const inputs = {};

  fields.forEach((f) => {
    const row = document.createElement('div');
    row.style.cssText = 'margin:4px 0; pointer-events:auto;';
    row.innerHTML =
      `<label style="display:block; font-size:10px; margin-bottom:2px; pointer-events:auto;">${f.label}</label>` +
      '<div style="display:flex; gap:6px; align-items:center; pointer-events:auto;">' +
      `<input type="range" id="db-${f.key}" min="${f.min}" max="${f.max}" step="${f.step}" value="${state[f.key]}" style="flex:1; pointer-events:auto;">` +
      `<span id="db-val-${f.key}" style="min-width:28px; font-size:10px; pointer-events:auto;">${state[f.key]}</span>` +
      `<button id="db-auto-${f.key}" style="padding:1px 6px; font-size:10px; cursor:pointer;">Auto</button>` +
      '</div>';

    const input = row.querySelector(`#db-${f.key}`);
    const valEl = row.querySelector(`#db-val-${f.key}`);
    const autoBtn = row.querySelector(`#db-auto-${f.key}`);

    input.addEventListener('input', () => {
      manual.add(f.key);
      state[f.key] = Number(input.value);
      valEl.textContent = state[f.key];
      autoBtn.textContent = 'Auto';
      autoBtn.style.background = '#fff';
    });

    autoBtn.addEventListener('click', () => {
      manual.delete(f.key);
      autoBtn.textContent = 'Auto';
      autoBtn.style.background = '#eee';
    });

    slidersEl.appendChild(row);
    inputs[f.key] = { input, valEl, autoBtn };
  });

  // Season / weather selectors (manual picks).
  const selectors = {};
  function selector(label, key, options) {
    const row = document.createElement('div');
    row.style.cssText = 'margin:4px 0; pointer-events:auto;';
    row.innerHTML =
      `<label style="display:block; font-size:10px; margin-bottom:2px; pointer-events:auto;">${label}</label>` +
      `<select id="db-sel-${key}" style="width:100%; font-size:10px; pointer-events:auto;"></select>` +
      `<button id="db-auto-sel-${key}" style="margin-top:2px; padding:1px 6px; font-size:10px; cursor:pointer;">Auto</button>`;
    const sel = row.querySelector(`#db-sel-${key}`);
    const autoBtn = row.querySelector(`#db-auto-sel-${key}`);
    options.forEach((o) => {
      const oEl = document.createElement('option');
      oEl.value = o;
      oEl.textContent = o;
      if (o === state[key]) oEl.selected = true;
      sel.appendChild(oEl);
    });
    sel.addEventListener('change', () => {
      manual.add(key);
      state[key] = sel.value;
      autoBtn.textContent = 'Auto';
      autoBtn.style.background = '#fff';
    });
    autoBtn.addEventListener('click', () => {
      manual.delete(key);
      autoBtn.textContent = 'Auto';
      autoBtn.style.background = '#eee';
    });
    slidersEl.appendChild(row);
    selectors[key] = { sel, autoBtn };
    return { sel, autoBtn };
  }

  selector('Season', 'season', ['spring', 'summer', 'autumn', 'winter']);
  selector('Weather', 'weather', [
    'clear', 'cloudy', 'rain', 'storm', 'fog', 'snow',
  ]);

  // Weather presets: clear / overcast / dense fog / light rain / heavy rain.
  function preset(label, cloud, fog, river, vis = 1, wind = null, rain = 0, wetness = null, snowfall = 0, snowDepth = 0, season = null, ice = 0, temp = null) {    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'margin:2px 4px 0 0; padding:1px 6px; font-size:10px; cursor:pointer;';
    b.addEventListener('click', () => {
            manual.add('cloudCover'); manual.add('fogDensity'); manual.add('riverLevel');
      manual.add('visibility'); manual.add('rain'); manual.add('wetness');
      manual.add('snowfall'); manual.add('snowDepth'); manual.add('ice');
      state.cloudCover = cloud; state.fogDensity = fog; state.riverLevel = river;
      state.visibility = vis; state.rain = rain;
      state.wetness = wetness === null ? rain : wetness;
      state.snowfall = snowfall; state.snowDepth = snowDepth;
      state.ice = ice;
      inputs.visibility.input.value = vis;
      inputs.visibility.valEl.textContent = vis;
      inputs.cloudCover.input.value = cloud;
      inputs.fogDensity.input.value = fog;
      inputs.riverLevel.input.value = river;
      inputs.cloudCover.valEl.textContent = cloud;
      inputs.fogDensity.valEl.textContent = fog;
      inputs.riverLevel.valEl.textContent = river;
      inputs.rain.input.value = rain;
      inputs.wetness.input.value = state.wetness;
      inputs.rain.valEl.textContent = rain;
      inputs.wetness.valEl.textContent = state.wetness;
      inputs.snowfall.input.value = snowfall;
      inputs.snowfall.valEl.textContent = snowfall;
      inputs.snowDepth.input.value = snowDepth;
      inputs.snowDepth.valEl.textContent = snowDepth;
      inputs.ice.input.value = ice;
      inputs.ice.valEl.textContent = ice;
      if (wind !== null) {
        manual.add('windSpeed');
        state.windSpeed = wind;
        inputs.windSpeed.input.value = wind;
        inputs.windSpeed.valEl.textContent = wind;
      }
      if (season !== null) {
        manual.add('season');
        state.season = season;
        const sel = document.getElementById('db-sel-season');
        if (sel) sel.value = season;
      }
      if (temp !== null) {
        manual.add('temperature');
        state.temperature = temp;
        inputs.temperature.input.value = temp;
        inputs.temperature.valEl.textContent = temp;
      }
      inputs.cloudCover.autoBtn.textContent = 'Auto';
      inputs.fogDensity.autoBtn.textContent = 'Auto';
      inputs.riverLevel.autoBtn.textContent = 'Auto';
      inputs.ice.autoBtn.textContent = 'Auto';
    });
    slidersEl.appendChild(b);
  }
  preset('Clear', 0, 0, 0);
  preset('Overcast', 1, 0, 0);
  preset('Dense fog', 0.6, 1, 0, 0.2, 0);
  preset('Light rain', 0.8, 0, 0, 1, 0.2, 0.4, 0.5);
  preset('Heavy rain', 1, 0, 0, 0.2, 0.5, 1, 1);
  preset('Storm', 1, 0.3, 0, 0.2, 0.8, 1, 1);
  preset('Winter snow', 1, 0.3, 0, 0.3, 0.3, 0, 0.8, 1, 0.9, 'winter', 1);
  preset('Hard freeze', 0.3, 0, 0, 0.8, 0.1, 0, 0, 0, 0.5, 'winter', 1, -8);
  preset('Thaw', 0.5, 0, 0, 1, null, 0, 0.8, 0, 0.4, null, 0.3, 4);
  preset('Autumn', 0.5, 0.2, 0, 0.8, 0.2, 0, 0, 0, 0, 'autumn');

  // Lightning button: fire one strike by forcing STATE.lightning and
  // incrementing lightningStrikes (weather.js edge-detects the change).
  const boltBtn = document.createElement('button');
  boltBtn.textContent = 'Lightning';
  boltBtn.style.cssText = 'margin:2px 4px 0 0; padding:1px 6px; font-size:10px; cursor:pointer;';
  boltBtn.addEventListener('click', () => {
    STATE.lightning = 1;
    STATE.lightningStrikes += 1;
  });
  slidersEl.appendChild(boltBtn);

  // Stats each frame.
  let frames = 0, lastTime = performance.now();
  function tick() {
    const now = performance.now();
    frames++;
    if (now - lastTime >= 1000) {
      const info = renderer.info.render;
      statsEl.textContent =
        `FPS ${frames} | draw ${info.calls} | tri ${info.triangles}`;
      frames = 0;
      lastTime = now;
    }
    // Apply manual overrides to state each frame so sliders stay in effect.
    fields.forEach((f) => {
      if (manual.has(f.key)) {
        state[f.key] = Number(inputs[f.key].input.value);
        inputs[f.key].valEl.textContent = state[f.key];
      }
    });
    // Sync manual season selector
    if (manual.has('season') && selectors.season?.sel) {
      state.season = selectors.season.sel.value;
    }
  }

  // Dragging the panel must not move the camera behind it.
  panel.addEventListener('pointerdown', (e) => e.stopPropagation());
  panel.addEventListener('wheel', (e) => e.stopPropagation());

  return { panel, tick };
}

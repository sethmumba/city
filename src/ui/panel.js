// Top-left info panel: time, day, season, weather, temperature, speed.
// Reads STATE only; never writes it. main.js creates it and appends it.
// Panels are draggable without moving the camera (pointerdown stopPropagation).
import { SIM } from '../state/index.js';
export function createPanel({ state, setSpeed, autoCamera }) {
  const panel = document.createElement('div');
  panel.style.cssText =
    'position:fixed; top:10px; left:10px; z-index:10; ' +
    'font-family:sans-serif; font-size:12px; color:#111; ' +
    'background:rgba(255,255,255,0.92); padding:8px 10px; border-radius:6px; ' +
    'pointer-events:auto; min-width:150px;';
  panel.innerHTML = `
    <div style="font-weight:bold; margin-bottom:6px; pointer-events:auto;">City</div>
    <div id="panel-time" style="margin:2px 0; pointer-events:auto;">Day 1 — 07:00</div>
    <div id="panel-season" style="margin:2px 0; pointer-events:auto;">Spring</div>
    <div id="panel-weather" style="margin:2px 0; pointer-events:auto;">Clear</div>
    <div id="panel-temp" style="margin:2px 0; pointer-events:auto;">14°C</div>
    <div style="margin-top:6px; font-size:11px; pointer-events:auto;">Speed</div>
    <div id="panel-speed" style="pointer-events:auto;"></div>
    <label style="display:block; margin-top:6px; font-size:11px; pointer-events:auto; cursor:pointer;">
      <input id="panel-auto-cam" type="checkbox" checked style="vertical-align:middle;"> Auto camera
    </label>
  `;

  const timeEl = panel.querySelector('#panel-time');
  const seasonEl = panel.querySelector('#panel-season');
  const weatherEl = panel.querySelector('#panel-weather');
  const tempEl = panel.querySelector('#panel-temp');
  const speedEl = panel.querySelector('#panel-speed');

  const speeds = [0, 1, 5, 20];
  const buttons = [];
  const getSpeed = () => SIM.speed;
  let activeSpeed = SIM.speed;

  speeds.forEach((s) => {
    const b = document.createElement('button');
    b.textContent = s + 'x';
    b.style.cssText =
      'margin:1px 3px; padding:2px 6px; font-size:11px; cursor:pointer; ' +
      'border:1px solid #999; background:#fff; border-radius:3px;';
    if (s === activeSpeed) {
      b.style.fontWeight = 'bold';
      b.style.background = '#dbeafe';
    }
    b.addEventListener('click', () => {
      activeSpeed = s;
      setSpeed(s);
      speeds.forEach((ss) => {
        // re-render handled by update()
      });
      update();
    });
    speedEl.appendChild(b);
    buttons.push(b);
  });

  function formatHour(hour) {
    const h = Math.floor(((hour % 24) + 24) % 24);
    return String(h).padStart(2, '0') + ':00';
  }

  function update() {
    // Only touch the DOM when a displayed value actually changes.
    const timeText = `Day ${state.day} — ${formatHour(state.hour)}`;
    if (timeEl.textContent !== timeText) timeEl.textContent = timeText;
    const seasonText = state.season.charAt(0).toUpperCase() + state.season.slice(1);
    if (seasonEl.textContent !== seasonText) seasonEl.textContent = seasonText;
    const lbl = state.snowfall > 0.2 ? 'Snow'
      : (state.rain > 0.7 && state.windSpeed > 0.6) ? 'Storm'
      : state.rain > 0.15 ? 'Rain'
      : state.fogDensity > 0.5 ? 'Fog'
      : state.cloudCover > 0.6 ? 'Cloudy' : 'Clear';
    if (weatherEl.textContent !== lbl) weatherEl.textContent = lbl;
    const tempText = Math.round(state.temperature) + '°C';
    if (tempEl.textContent !== tempText) tempEl.textContent = tempText;
        // Only restyle the existing buttons. Never recreate them.
    const current = getSpeed();
    buttons.forEach((b, idx) => {
      const on = speeds[idx] === current;
      const weight = on ? 'bold' : 'normal';
      if (b.style.fontWeight !== weight) b.style.fontWeight = weight;
      const bg = on ? '#dbeafe' : '#fff';
      if (b.style.background && b.style.background !== bg) b.style.background = bg;
    });
  }

  // Dragging the panel must not move the camera behind it.
  panel.addEventListener('pointerdown', (e) => e.stopPropagation());
  panel.addEventListener('wheel', (e) => e.stopPropagation());

  // "Auto camera" checkbox (idle camera, step 2). Default on.
  const autoEl = panel.querySelector('#panel-auto-cam');
  if (autoEl && autoCamera) {
    autoEl.checked = autoCamera.enabled !== false;
    autoEl.addEventListener('change', () => { autoCamera.enabled = autoEl.checked; });
  }

  return { panel, update };
}

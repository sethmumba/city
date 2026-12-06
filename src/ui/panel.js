// Top-left info panel: time, day, season, weather, temperature, speed.
// Reads STATE only; never writes it. main.js creates it and appends it.
// Panels are draggable without moving the camera (pointerdown stopPropagation).
export function createPanel({ state, setSpeed }) {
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
  `;

  const timeEl = panel.querySelector('#panel-time');
  const seasonEl = panel.querySelector('#panel-season');
  const weatherEl = panel.querySelector('#panel-weather');
  const tempEl = panel.querySelector('#panel-temp');
  const speedEl = panel.querySelector('#panel-speed');

  const speeds = [0, 1, 5, 20];
  let activeSpeed = state.speed;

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
  });

  function formatHour(hour) {
    const h = Math.floor(((hour % 24) + 24) % 24);
    return String(h).padStart(2, '0') + ':00';
  }

  function update() {
    timeEl.textContent = `Day ${state.day} — ${formatHour(state.hour)}`;
    seasonEl.textContent =
      state.season.charAt(0).toUpperCase() + state.season.slice(1);
    weatherEl.textContent =
      state.weather.charAt(0).toUpperCase() + state.weather.slice(1);
    tempEl.textContent = Math.round(state.temperature) + '°C';
    speeds.forEach((s) => {
      // button state handled on creation; refresh bold here
    });
    // Rebuild speed buttons to show active one.
    while (speedEl.firstChild) speedEl.removeChild(speedEl.firstChild);
    speeds.forEach((s) => {
      const b = document.createElement('button');
      b.textContent = s + 'x';
      b.style.cssText =
        'margin:1px 3px; padding:2px 6px; font-size:11px; cursor:pointer; ' +
        'border:1px solid #999; background:#fff; border-radius:3px;';
      if (s === state.speed) {
        b.style.fontWeight = 'bold';
        b.style.background = '#dbeafe';
      }
      b.addEventListener('click', () => {
        setSpeed(s);
        update();
      });
      speedEl.appendChild(b);
    });
  }

  // Dragging the panel must not move the camera behind it.
  panel.addEventListener('pointerdown', (e) => e.stopPropagation());
  panel.addEventListener('wheel', (e) => e.stopPropagation());

  return { panel, update };
}

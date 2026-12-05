import { TIME } from '../config.js';

// Time-of-day panel (step 1c). main.js only creates it and appends it.
export function createTimePanel({ onChange }) {
  const panel = document.createElement('div');
  panel.style.cssText =
    'position:absolute; top:10px; left:10px; font-family:sans-serif; ' +
    'font-size:12px; color:#111; background:rgba(255,255,255,0.85); ' +
    'padding:8px 10px; border-radius:6px; pointer-events:none;';
  panel.innerHTML = `
    <div style="font-weight:bold; margin-bottom:6px; pointer-events:auto;">Time of day</div>
    <label style="display:block; margin:4px 0;">
      <input type="range" id="time-hour" min="0" max="24" step="1" value="${TIME.hour}"
        style="width:160px; vertical-align:middle;">
      <span id="time-value" style="margin-left:8px;">${TIME.hour}:00</span>
    </label>
  `;

  const hourInput = panel.querySelector('#time-hour');
  const hourValue = panel.querySelector('#time-value');

  function update(hour) {
    hourInput.value = hour;
    hourValue.textContent = `${Math.round(hour)}:00`;
  }

  hourInput.addEventListener('input', (e) => {
    const hour = Number(e.target.value);
    update(hour);
    if (onChange) onChange(hour);
  });

  return { panel, hourInput, update };
}

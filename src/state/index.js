// World state — single source of truth for sim time, weather and seasons.
// Rendering, audio and agents only read it; only updateWorld changes it.
export const STATE = {
  day: 1,
  hour: 7,
  season: 'spring',
  temperature: 14,
  weather: 'clear',
  cloudCover: 0,
  rain: 0,
  snowfall: 0,
  windSpeed: 0,
  windDirection: 0,
  wetness: 0,
  snowDepth: 0,
  ice: 0,
  riverLevel: 0,
  trafficDensity: 0.5,
  peopleDensity: 0.5,
};

// Sim clock: 1 sim day = 6 real minutes at 1x. 0x, 1x, 5x, 20x speed.
export const SIM = {
  paused: false,
  speed: 1,        // 0, 1, 5 or 20
  speedLabels: ['0x', '1x', '5x', '20x'],
  // simSeconds advanced per real second at 1x: 86400 / 360 = 240 sim seconds.
  simSecondsPerRealSecond: 240,
};

// Motion clock: real seconds, independent of sim speed. 0x pauses both.
export const MOTION = {
  elapsed: 0,
};

// Clamped frame delta (seconds).
export const DELTA = { sim: 0, motion: 0 };

// Advance both clocks by dt (real seconds, clamped to 0.1).
export function advance(dt) {
  dt = Math.min(dt, 0.1);

  // 0x pauses both clocks; otherwise motion runs at real speed and the sim
  // clock runs at the selected speed.
  const running = !SIM.paused && SIM.speed > 0;

  if (running) {
    DELTA.motion = dt;
    MOTION.elapsed += dt;

    DELTA.sim = dt * SIM.speed;
    const simSeconds = DELTA.sim * SIM.simSecondsPerRealSecond;
    STATE.hour += simSeconds / 3600;
    // One season = 3 sim days; advance day at hour >= 24.
    while (STATE.hour >= 24) {
      STATE.hour -= 24;
      STATE.day += 1;
    }
    // Cycle seasons every 3 sim days.
    const seasons = ['spring', 'summer', 'autumn', 'winter'];
    const seasonIndex = Math.floor(((STATE.day - 1) / 3) % 4);
    STATE.season = seasons[seasonIndex];
    // Clamp hour.
    if (STATE.hour < 0) STATE.hour = 0;
  } else {
    DELTA.sim = 0;
    DELTA.motion = 0;
  }
}

export function setSpeed(speed) {
  SIM.speed = speed;
  SIM.paused = speed === 0;
}

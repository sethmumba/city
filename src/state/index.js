// World state — single source of truth for sim time, weather and seasons.
// Rendering, audio and agents only read it; only updateWorld changes it.
export const STATE = {
  day: 1,
  hour: 7,
  season: 'spring',
  seasonProgress: 0,   // new: 0..1 through the current season (for smooth blending)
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
  speedFactor: 1,
};

// Sim clock: 1 sim day = 6 real minutes at 1x. 0x, 1x, 5x, 20x speed.
export const SIM = {
  paused: false,
  speed: 1,        // 0, 1, 5 or 20
  speedLabels: ['0x', '1x', '5x', '20x'],
  allowedSpeeds: [0, 1, 5, 20],
  // simSeconds advanced per real second at 1x: 86400 / 360 = 240 sim seconds.
  simSecondsPerRealSecond: 240,
  daysPerSeason: 3,
};

// Motion clock: real seconds, independent of sim speed. 0x pauses both.
export const MOTION = {
  elapsed: 0,
};

// Clamped frame delta (seconds).
export const DELTA = { sim: 0, motion: 0 };

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'];

// Typical conditions per season. Not applied automatically (updateWorld owns
// weather) but available as a realistic baseline: mean daily temperature in °C,
// how far it swings between night and afternoon, and snow/rain tendencies.
export const SEASON_CLIMATE = {
  spring: { meanTemp: 12, swing: 6, rainChance: 0.35, snowChance: 0.0 },
  summer: { meanTemp: 24, swing: 8, rainChance: 0.2,  snowChance: 0.0 },
  autumn: { meanTemp: 11, swing: 5, rainChance: 0.4,  snowChance: 0.0 },
  winter: { meanTemp: -1, swing: 4, rainChance: 0.15, snowChance: 0.4 },
};

// Realistic daily temperature curve: coldest at 05:00, warmest at 15:00.
// A symmetric sine cannot have both a 05:00 trough and a 15:00 peak (that needs a
// 10 h rise and a 14 h fall), so add a small harmonic to the 20 h phase.
export function baselineTemperature(season = STATE.season, hour = STATE.hour) {
  const c = SEASON_CLIMATE[season] || SEASON_CLIMATE.spring;
  const phase = ((hour - 15) / 20) * Math.PI * 2; // peak 15:00, trough 05:00
  const curve = Math.sin(phase) * 0.92 + Math.sin(phase * 2 + Math.PI) * 0.08;
  return c.meanTemp + c.swing * curve;
}

// "07:30"-style string for the UI.
export function clockString(hour = STATE.hour) {
  const h = Math.floor(hour) % 24;
  const m = Math.floor((hour - Math.floor(hour)) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// Advance both clocks by dt (real seconds, clamped to 0.1).
export function advance(dt) {
  dt = Math.max(0, Math.min(dt, 0.1));

  // 0x pauses both clocks; otherwise motion runs at real speed and the sim
  // clock runs at the selected speed.
  const running = !SIM.paused && SIM.speed > 0;

  if (!running) {
    DELTA.sim = 0;
    DELTA.motion = 0;
    return;
  }

  DELTA.motion = dt;
  MOTION.elapsed += dt;

  DELTA.sim = dt * SIM.speed;
  const simSeconds = DELTA.sim * SIM.simSecondsPerRealSecond;
  STATE.hour += simSeconds / 3600;

  // Advance the day at hour >= 24.
  while (STATE.hour >= 24) {
    STATE.hour -= 24;
    STATE.day += 1;
  }
  if (STATE.hour < 0) STATE.hour = 0;

  // One season = SIM.daysPerSeason sim days; seasons cycle forever.
  const seasonLength = SIM.daysPerSeason * 24;
  const hoursIntoYear = ((STATE.day - 1) * 24 + STATE.hour) % (seasonLength * 4);
  const seasonIndex = Math.floor(hoursIntoYear / seasonLength);
  STATE.season = SEASONS[seasonIndex];
  STATE.seasonProgress = (hoursIntoYear % seasonLength) / seasonLength;
}

export function setSpeed(speed) {
  if (!SIM.allowedSpeeds.includes(speed)) return;
  SIM.speed = speed;
  SIM.paused = speed === 0;
}
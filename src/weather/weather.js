// src/weather/weather.js — weather on the sim clock. Writes only STATE fields. No visuals. Seeded rand.
//
// Model overview
//   * Synoptic layer: slow pressure and temperature-anomaly drift (OU processes) so days differ.
//   * Weather episodes: Markov chain between clear/cloudy/rain/storm/fog/snow, biased by
//     pressure, trend, humidity, temperature, season and hour. Each episode has its own
//     cloud level, precipitation intensity, wind and duration.
//   * Continuous fields (cloud, rain, snow, wind, humidity, fog, temperature) relax toward
//     targets with exponential smoothing, so they are frame-rate independent.
//   * Surface state: wetness (dries by sun/wind), snow depth (accumulates/melts by temperature),
//     ice, and a river driven by a lagged catchment reservoir.
//   * Events: lightning with distance and thunder delay.
//
// All existing STATE fields keep their meaning and range. New fields are created on first run:
//   humidity, pressure, fogDensity, visibility, windGust, feelsLike,
//   lightning, lightningDistance, thunderDelay, lightningStrikes.
import { STATE, baselineTemperature } from '../state/index.js';
import { rand } from '../config.js';

const SIM_HOUR = 15; // k = fraction of a sim hour this call (DELTA.sim is speed-scaled real seconds)
const TAU = Math.PI * 2;
const WEATHERS = ['clear', 'cloudy', 'rain', 'storm', 'fog', 'snow'];
const DEBUG = typeof location !== 'undefined' && location.search.includes('debug');

// ---------------------------------------------------------------- helpers
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const between = ([a, b]) => a + (b - a) * rand();
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
// Exponential relaxation: frame-rate independent. tau is in sim hours.
const approach = (cur, target, k, tau) => cur + (target - cur) * (1 - Math.exp(-k / tau));
const gauss = () => (rand() + rand() + rand() + rand() - 2) * 1.732; // ~N(0,1), seeded
const wrapAngle = (a) => ((a % TAU) + TAU) % TAU;
const angleDiff = (a, b) => ((((b - a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
const bump = (h, c, s) => Math.exp(-0.5 * ((h - c) / s) ** 2);
// Rough daylight curve (0 at night, 1 at noon). Not season aware.
const sunFactor = (h) => Math.pow(Math.max(0, Math.sin(Math.PI * (h - 6) / 12)), 0.8);

// Smooth deterministic noise in about [-1, 1], driven by the sim clock. `ch` picks a channel.
const NOISE = [[0.9, 0.5], [2.3, 0.3], [5.7, 0.15], [13.1, 0.05]]
  .map(([f, a]) => ({ f, a, ph: rand() * TAU }));
const noise = (t, ch = 0) => {
  let s = 0;
  for (let i = 0; i < NOISE.length; i++) {
    const n = NOISE[i];
    s += n.a * Math.sin(TAU * n.f * t + n.ph + ch * (i + 1) * 1.7);
  }
  return s;
};

// ---------------------------------------------------------------- weather episodes
// Ranges: cloud cover, precipitation intensity, mean wind, duration (sim hours), fog density.
const PROFILE = {
  clear:  { cloud: [0.05, 0.30], precip: [0, 0],       wind: [0.08, 0.30], dur: [4, 10] },
  cloudy: { cloud: [0.60, 0.85], precip: [0, 0],       wind: [0.20, 0.45], dur: [3, 8] },
  rain:   { cloud: [0.80, 1.00], precip: [0.25, 0.80], wind: [0.35, 0.60], dur: [2, 6] },
  storm:  { cloud: [0.95, 1.00], precip: [0.80, 1.00], wind: [0.70, 1.00], dur: [1, 2.5] },
  fog:    { cloud: [0.40, 0.80], precip: [0, 0],       wind: [0.02, 0.12], dur: [2, 5], fog: [0.55, 1.0] },
  snow:   { cloud: [0.85, 1.00], precip: [0.25, 0.90], wind: [0.25, 0.55], dur: [3, 8] },
};
// Where the weather tends to go next. Rows: from, columns: to.
const TRANSITIONS = {
  clear:  { clear: 5,   cloudy: 3,   rain: 0.6, storm: 0.1, fog: 0.6, snow: 0.2 },
  cloudy: { clear: 3,   cloudy: 4,   rain: 2.5, storm: 0.4, fog: 0.6, snow: 1.0 },
  rain:   { clear: 0.8, cloudy: 3,   rain: 3.5, storm: 1.0, fog: 0.5, snow: 1.0 },
  storm:  { clear: 0.3, cloudy: 2.5, rain: 4,   storm: 1.0, fog: 0,   snow: 0.1 },
  fog:    { clear: 3,   cloudy: 3,   rain: 0.6, storm: 0,   fog: 2,   snow: 0.3 },
  snow:   { clear: 1,   cloudy: 3,   rain: 0,   storm: 0,   fog: 0.4, snow: 3.5 },
};
const HUMIDITY = { clear: 0.45, cloudy: 0.68, rain: 0.9, storm: 0.88, fog: 0.98, snow: 0.85 };

// ---------------------------------------------------------------- module state (sim clock only)
let simClock = 0;          // sim hours since start; never wraps, so timers are midnight-safe
let pressureAnom = 0;      // hPa around 1013
let pressureLag = 0;       // slow copy of pressureAnom, to get a 3 h trend
let pressureTrend = 0;     // hPa per ~3 h (negative = falling = worse weather coming)
let tempAnom = 0;          // synoptic warm/cold spell, deg C
let dirCenter = null;      // mean wind direction (rad); veers when fronts arrive
let coldHours = 0;         // weighted sim hours below 0 C (ice formation)
let rainLag = 0;           // rain, low-passed (runoff lag)
let catchment = 0.25;      // soil/catchment water; 0.25 = normal
let pendingFlash = 0;      // sim hours until a lightning restrike flicker
let lastLoggedHour = null;
let episode = { type: 'clear', start: 0, end: 3 + rand() * 3, cloud: 0.15, precip: 0, wind: 0.2, fog: 0 };

function startEpisode(type) {
  const p = PROFILE[type];
  // Fronts veer the wind; calm spells just meander.
  const veer = type === 'storm' ? 0.6 + rand() * 0.6 : gauss() * 0.25;
  dirCenter = wrapAngle((dirCenter ?? 0) + veer);
  return {
    type,
    start: simClock,
    end: simClock + between(p.dur),
    cloud: between(p.cloud),
    precip: between(p.precip),
    wind: between(p.wind),
    fog: p.fog ? between(p.fog) : 0,
  };
}

function transitionWeights(from, hour, temp) {
  const w = { ...TRANSITIONS[from] };
  const season = STATE.season;
  // Low and falling pressure: unsettled. High and rising: settled.
  const unsettled = clamp(
    0.5 * clamp((1013 - STATE.pressure) / 15, -1, 1) + 0.5 * clamp(-pressureTrend / 3, -1, 1), -1, 1);
  const wet = Math.exp(0.8 * unsettled);
  w.rain *= wet;
  w.storm *= wet * wet;
  w.cloudy *= Math.exp(0.4 * unsettled);
  w.clear /= wet;
  w.fog /= wet;
  // Fog: dawn, humid, calm; burns off by midday.
  if (hour >= 5 && hour < 9) w.fog *= (season === 'spring' || season === 'autumn') ? 5 : 2.5;
  else if (hour >= 11 && hour < 17) w.fog *= 0.2;
  w.fog *= 0.5 + 1.5 * STATE.humidity;
  w.fog *= clamp(1.2 - STATE.windSpeed * 1.5, 0.1, 1.2);
  // Convective storms: warm afternoons. Cold air rarely thunders.
  if (temp > 16 && hour >= 12 && hour < 20) w.storm *= 2.5;
  if (temp < 8) w.storm *= 0.25;
  // Precipitation phase. Below 0 C it snows, above ~2.5 C snow is never picked.
  if (temp >= 2.5) w.snow = 0;
  else if (temp < 0.5) { w.snow = (w.rain + w.snow) * 1.6; w.rain = 0; w.storm *= 0.15; }
  else { w.snow *= 2; w.rain *= 0.7; }
  return w;
}

function pickWeighted(weights) {
  let total = 0;
  for (const w of WEATHERS) total += weights[w] || 0;
  if (!(total > 0)) return 'cloudy';
  let r = rand() * total;
  for (const w of WEATHERS) { r -= weights[w] || 0; if (r <= 0) return w; }
  return WEATHERS[WEATHERS.length - 1];
}

function ensureState(baseTemp) {
  const def = (key, v) => { if (!Number.isFinite(STATE[key])) STATE[key] = v; };
  for (const key of ['cloudCover', 'rain', 'snowfall', 'wetness', 'snowDepth', 'ice', 'windSpeed',
                     'riverLevel', 'trafficDensity', 'peopleDensity']) def(key, 0);
  def('temperature', baseTemp);
  def('windDirection', 0);
  def('speedFactor', 1);
  def('humidity', 0.55);
  def('pressure', 1013);
  def('fogDensity', 0);
  def('visibility', 1);
  def('windGust', STATE.windSpeed);
  def('feelsLike', STATE.temperature);
  def('lightning', 0);
  def('lightningDistance', 0);
  def('thunderDelay', 0);
  def('lightningStrikes', 0);
  if (dirCenter === null) dirCenter = wrapAngle(STATE.windDirection);
}

function strike(power, isNewBolt) {
  STATE.lightning = Math.max(STATE.lightning, power);
  if (isNewBolt) {
    STATE.lightningDistance = 0.4 + rand() * rand() * 10;      // km
    STATE.thunderDelay = STATE.lightningDistance * 2.9;         // real seconds for the sound to arrive
    STATE.lightningStrikes += 1;                                // audio can edge-detect new bolts
    if (rand() < 0.4) pendingFlash = 0.003 + rand() * 0.005;    // restrike flicker
  }
}

export function updateWeather(dt) {
  if (!(dt > 0)) return; // paused: weather freezes
  if (Math.random() < 0.01) console.log('[weather tick]', dt.toFixed(3), STATE.weather, simClock.toFixed(2));  const k = Math.min(dt / SIM_HOUR, 2);
  simClock += k;
  const hour = ((STATE.hour % 24) + 24) % 24;
  const sun = sunFactor(hour);
  const baseTemp = baselineTemperature(STATE.season, hour);
  ensureState(baseTemp);

  // ---- synoptic drift (Ornstein-Uhlenbeck)
  let a = Math.exp(-k / 20);
  pressureAnom = pressureAnom * a + 7 * Math.sqrt(1 - a * a) * gauss();
  pressureLag = approach(pressureLag, pressureAnom, k, 3);
  pressureTrend = pressureAnom - pressureLag;
  STATE.pressure = 1013 + pressureAnom;
  a = Math.exp(-k / 36);
  tempAnom = tempAnom * a + 3 * Math.sqrt(1 - a * a) * gauss();

  // ---- episode scheduling (absolute sim clock, so it survives midnight)
  if (simClock >= episode.end) {
    episode = startEpisode(pickWeighted(transitionWeights(episode.type, hour, STATE.temperature)));
  }
  const ep = episode;
  const isStorm = ep.type === 'storm';

  // ---- precipitation phase from temperature: snow <= 0 C, rain >= 2 C, sleet (both) in between
  const phase = clamp((2 - STATE.temperature) / 2, 0, 1);

  // ---- clouds (drift a little even within an episode)
  const cloudT = clamp(ep.cloud + 0.1 * noise(simClock, 1));
  STATE.cloudCover = approach(STATE.cloudCover, cloudT, k, 0.9);

  // ---- humidity (peaks near dawn, wet ground adds moisture)
  const humT = clamp(HUMIDITY[ep.type] + 0.12 * Math.cos(TAU * (hour - 5) / 24) + 0.1 * STATE.wetness, 0.2, 1);
  STATE.humidity = approach(STATE.humidity, humT, k, 1.5);

  // ---- wind: mean + gusts + wandering direction
  const falling = clamp(-pressureTrend / 4, 0, 1);
  const windT = clamp(ep.wind * (0.85 + 0.3 * (0.5 + 0.5 * noise(simClock, 3))) + 0.1 * falling, 0, 1.1);
  STATE.windSpeed = approach(STATE.windSpeed, windT, k, 0.8);
  const gustiness = 0.15 + 0.5 * STATE.windSpeed + (isStorm ? 0.2 : 0);
  const gustPulse = Math.pow(Math.max(0, noise(simClock * 3, 4)), 1.5);
  STATE.windGust = Math.max(STATE.windSpeed, STATE.windSpeed * (1 + 2 * gustiness * gustPulse));
  const dirTarget = dirCenter + 0.25 * noise(simClock, 6) * (0.5 + STATE.windSpeed);
  STATE.windDirection = wrapAngle(
    STATE.windDirection + angleDiff(STATE.windDirection, dirTarget) * (1 - Math.exp(-k / 1.0)));

  // ---- precipitation: showers pulse in bands; needs cloud cover > ~0.6
  let precipT = 0;
  if (ep.precip > 0) {
    const bands = 0.5 + 0.5 * noise(simClock, 2);
    precipT = clamp(ep.precip * (0.65 + 0.7 * bands));
  }
  const gate = smoothstep(0.5, 0.75, STATE.cloudCover);
  const rainTarget = precipT * (1 - phase) * gate;
  const snowTarget = precipT * phase * gate;
  STATE.rain = approach(STATE.rain, rainTarget, k, 0.35);
  STATE.snowfall = approach(STATE.snowfall, snowTarget, k, 0.35);

  // Label follows what is actually falling.
  let label = ep.type;
  if (ep.type === 'rain' && phase >= 0.5) label = 'snow';
  else if (ep.type === 'snow' && phase < 0.5) label = 'rain';
  STATE.weather = label;

  // ---- fog: weather episodes, plus radiative mist on calm humid nights
  const spread = (1 - STATE.humidity) * 20; // temp minus dew point, deg C
  const calm = 1 - smoothstep(0.15, 0.45, STATE.windSpeed);
  const mist = clamp((2.5 - spread) / 2) * calm * (1 - sun) * 0.5;
  let fogT = Math.max(ep.fog, mist);
  fogT *= 1 - 0.7 * sun * sun * (1 - 0.5 * STATE.cloudCover); // sun burns it off
  fogT *= 0.4 + 0.6 * calm;
  STATE.fogDensity = approach(STATE.fogDensity, fogT, k, fogT > STATE.fogDensity ? 0.7 : 1.2);

  // ---- temperature: baseline + weather offset, with thermal lag (no jumps)
  let offset = tempAnom;
  offset -= STATE.cloudCover * 1.5 * sun;           // clouds block daytime sun
  offset += STATE.cloudCover * 1.5 * (1 - sun);     // and trap night heat
  offset -= 2.0 * STATE.rain;                        // evaporative cooling; storms get the most
  offset -= 1.5 * STATE.snowDepth * (0.5 + 0.5 * sun); // snow cover reflects sunlight
  offset -= 0.6 * STATE.fogDensity * sun;
  const tempT = clamp(baseTemp + offset, -20, 50);
  STATE.temperature = approach(STATE.temperature, tempT, k, 0.75);
  const temp = STATE.temperature;
  const warm = Math.max(0, temp);

  // ---- snow cover: accumulates while snowing, melts by warmth, rain and sun
  let melt = 0;
  if (STATE.snowDepth > 0) {
    if (temp > 0) melt = 0.012 * warm + 0.05 * STATE.rain + 0.02 * sun * (1 - STATE.cloudCover);
    else melt = 0.003 * (1 - STATE.cloudCover); // slow sublimation on clear cold days
  }
  const accumulate = STATE.snowfall * 0.32 * (1 - 0.85 * smoothstep(0, 2.5, temp));
  STATE.snowDepth = clamp(STATE.snowDepth + (accumulate - melt) * k);

  // ---- surface wetness: soaks fast, dries by sun and wind (barely at all when frozen)
  const meltWet = clamp(melt * 8);
  const wetIn = Math.max(STATE.rain, temp > 0 ? STATE.snowfall * 0.3 : 0, meltWet);
  if (wetIn > STATE.wetness) {
    STATE.wetness = approach(STATE.wetness, wetIn, k, 0.25);
  } else {
    const dry = (0.10 + 0.30 * sun * (1 - STATE.cloudCover) + 0.25 * Math.min(STATE.windSpeed, 1) + 0.01 * warm)
      * (temp > 0 ? 1 : 0.05);
    STATE.wetness = Math.max(wetIn, STATE.wetness - dry * k);
  }

  // ---- ice: needs sustained cold, moisture to freeze, and thaws quickly above 0 C
  if (temp < 0) coldHours += k * clamp(-temp / 3, 0.3, 1.5);
  else coldHours = Math.max(0, coldHours - k * (1.5 + 0.5 * warm));
  const moist = 0.4 + 0.6 * clamp(Math.max(STATE.wetness, STATE.snowDepth));
  const iceTarget = temp > 0.5 ? 0 : clamp((coldHours - 1) / 6) * moist;
  STATE.ice = approach(STATE.ice, iceTarget, k, iceTarget > STATE.ice ? 3 : 1.5);

  // ---- river: lagged runoff + catchment reservoir + snowmelt, minus summer evaporation
  rainLag = approach(rainLag, STATE.rain, k, 2);
  const evap = clamp((temp - 22) / 20, 0, 0.3) * (1 - rainLag);
  catchment += (STATE.rain * 0.14 + melt * 0.6 - evap * 0.05) * k;
  catchment = clamp(approach(catchment, 0.25, k, 30), 0, 1.5); // drains back toward normal
  const riverTarget = (catchment - 0.25) * 1.1 + rainLag * 0.45 - evap;
  STATE.riverLevel = clamp(approach(STATE.riverLevel, riverTarget, k, 3), -1, 1);

  // ---- lightning: Poisson strikes in active storm cells
  STATE.lightning *= Math.exp(-k * 70); // flash fades in ~0.15 s real at 1x
  if (STATE.lightning < 0.01) STATE.lightning = 0;
  if (isStorm && STATE.cloudCover > 0.85 && STATE.rain + STATE.snowfall > 0.3) {
    const rate = 45 * Math.max(STATE.rain, STATE.snowfall); // strikes per sim hour
    if (rand() < 1 - Math.exp(-rate * k)) strike(0.7 + 0.3 * rand(), true);
  }
  if (pendingFlash > 0) {
    pendingFlash -= k;
    if (pendingFlash <= 0) strike(0.4 + 0.3 * rand(), false);
  }

  // ---- derived comfort and visibility
  STATE.visibility = clamp(1 - Math.max(0.9 * STATE.fogDensity, 0.4 * STATE.rain, 0.55 * STATE.snowfall), 0.05, 1);
  let feels = temp;
  feels -= 4 * STATE.windSpeed * clamp((12 - temp) / 12);                       // wind chill
  feels += 6 * Math.max(0, STATE.humidity - 0.5) * clamp((temp - 26) / 8);      // humid heat
  STATE.feelsLike = feels;

  // ---- traffic: smooth commute peaks (07-09, 16-19), near empty 00-05
  const day = smoothstep(5, 7, hour) * (1 - smoothstep(21, 23, hour));
  const t = 0.08 + 0.22 * day + 0.6 * bump(hour, 8, 1.0) + 0.6 * bump(hour, 17.5, 1.4);
  const weatherSlow = Math.max(STATE.rain, STATE.snowfall, STATE.fogDensity * 0.4, STATE.ice * 0.6);
  STATE.trafficDensity = clamp(t * (1 - 0.3 * weatherSlow), 0, 1);

  // ---- speed factor (0.6 to 1): rain, snow, fog, ice and deep snow slow cars
  const slow = 0.30 * STATE.rain + 0.33 * STATE.snowfall + 0.30 * STATE.fogDensity
    + 0.20 * STATE.ice + 0.08 * STATE.snowDepth + 0.05 * STATE.wetness
    + 0.08 * clamp(STATE.windGust - 0.6);
  STATE.speedFactor = clamp(1 - slow, 0.6, 1);

  // ---- people: fewer at night, midday dip, and in rain, snow, fog and extreme temperatures
  let p = 0.3 + 0.7 * day;
  p -= 0.2 * smoothstep(8.5, 10, hour) * (1 - smoothstep(15, 17, hour));
  p *= 1 - 0.5 * Math.max(STATE.rain, STATE.snowfall * 0.7, STATE.fogDensity * 0.2);
  p *= 1 - 0.3 * clamp((-temp - 5) / 15) - 0.3 * clamp((temp - 35) / 10);
  STATE.peopleDensity = clamp(p, 0, 1);

  // ---- clamp + NaN guard
  for (const key of ['cloudCover', 'rain', 'snowfall', 'wetness', 'snowDepth', 'ice', 'humidity',
                     'fogDensity', 'visibility', 'lightning', 'trafficDensity', 'peopleDensity']) {
    let v = STATE[key];
    if (!Number.isFinite(v)) v = 0;
    STATE[key] = clamp(v);
  }
  if (!Number.isFinite(STATE.windSpeed)) STATE.windSpeed = 0;
  if (!Number.isFinite(STATE.windGust)) STATE.windGust = STATE.windSpeed;
  STATE.windSpeed = clamp(STATE.windSpeed, 0, 15);
  STATE.windGust = clamp(STATE.windGust, 0, 15);
  if (!Number.isFinite(STATE.temperature)) STATE.temperature = baseTemp;
  STATE.temperature = clamp(STATE.temperature, -20, 50);

  // ---- debug log once per sim hour (?debug)
  if (DEBUG) {
    const h = Math.floor(hour);
    if (lastLoggedHour !== h) {
      lastLoggedHour = h;
      console.log('[weather]', STATE.weather,
        'cloud', STATE.cloudCover.toFixed(2),
        'rain', STATE.rain.toFixed(2),
        'snow', STATE.snowfall.toFixed(2),
        'wind', STATE.windSpeed.toFixed(2), '/', STATE.windGust.toFixed(2),
        'hum', STATE.humidity.toFixed(2),
        'fog', STATE.fogDensity.toFixed(2),
        'vis', STATE.visibility.toFixed(2),
        'hPa', STATE.pressure.toFixed(0),
        'wet', STATE.wetness.toFixed(2),
        'snowD', STATE.snowDepth.toFixed(2),
        'ice', STATE.ice.toFixed(2),
        'river', STATE.riverLevel.toFixed(2),
        'temp', STATE.temperature.toFixed(1),
        'feels', STATE.feelsLike.toFixed(1),
        'traffic', STATE.trafficDensity.toFixed(2),
        'people', STATE.peopleDensity.toFixed(2));
    }
  }
}
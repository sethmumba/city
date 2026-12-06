// src/weather/weather.js — weather on the sim clock. Writes only STATE fields. No visuals. Seeded rand.
import { STATE, baselineTemperature } from '../state/index.js';
import { rand } from '../config.js';

const SIM_HOUR = 15; // k = fraction of a sim hour this call (DELTA.sim is speed-scaled real seconds)
const WEATHERS = ['clear', 'cloudy', 'rain', 'storm', 'fog', 'snow'];

function clamp(v, lo = 0, hi = 1) { return Math.max(lo, Math.min(hi, v)); }

function pickWeighted(weights) {
  let total = 0;
  for (const w of WEATHERS) total += weights[w] || 0;
  let r = rand() * total;
  for (const w of WEATHERS) { r -= weights[w] || 0; if (r <= 0) return w; }
  return WEATHERS[WEATHERS.length - 1];
}

// Module state, sim clock only.
let targetWeather = 'clear';
let nextTargetHour = STATE.hour + 3 + rand() * 3;
let coldHours = 0;      // sim hours below 0 C (ice formation)
let rainHours = 0;      // sim hours of rain (2 h buffer for river)
let riverPulse = 0;     // decaying river bump
let lastLoggedHour = null;

// Target weights shaped by season, hour and temperature.
function weatherWeights(hour, temp) {
  const spring = STATE.season === 'spring';
  const autumn = STATE.season === 'autumn';
  const morningFog = (spring || autumn) && hour >= 5 && hour < 9;
  const freezing = temp < 0;
  const w = { clear: 4, cloudy: 3, rain: 2, storm: 1, fog: 1, snow: 0 };
  // Below 0 C it snows, not rains; above freezing snow is never picked.
  if (freezing) { w.snow = 6; w.rain = 0; }
  if (morningFog) w.fog *= 5; // fog most likely 05-09 spring and autumn
  return w;
}

export function updateWeather(dt) {
  if (!(dt > 0)) return; // paused: weather freezes
  const k = dt / SIM_HOUR;
  const hour = ((STATE.hour % 24) + 24) % 24;
  const temp = STATE.temperature;
  // Re-pick the weather target every 3-6 sim hours.
  if (hour >= nextTargetHour) {
    targetWeather = pickWeighted(weatherWeights(hour, temp));
    nextTargetHour = hour + 3 + rand() * 3;
    if (nextTargetHour >= 24) nextTargetHour -= 24;
  }
  const freezing = temp < 0;
  const isRain = targetWeather === 'rain' || targetWeather === 'storm';
  const isSnow = targetWeather === 'snow';
  const isStorm = targetWeather === 'storm';
  const isFog = targetWeather === 'fog';
  const cloudy = targetWeather === 'cloudy' || isRain || isStorm || isFog;
  const cloudTarget = cloudy ? 1 : 0;
  // Rain needs cloudCover > 0.6; below 0 C precipitation is snow, not rain.
  const rainTarget = (isRain && STATE.cloudCover > 0.6 && !freezing) ? 1 : 0;
  const snowTarget = (isSnow && freezing) ? 1 : 0;
  const windTarget = isStorm ? 0.9 : (isRain || isSnow ? 0.5 : 0.2);
  // Temperature: baseline plus weather offset (cloud/storm cool).
  const base = baselineTemperature(STATE.season, hour);
  let weatherOffset = 0;
  if (cloudy) weatherOffset -= 1.5;
  if (isStorm) weatherOffset -= 2;
  STATE.temperature = clamp(base + weatherOffset, -20, 50);
  STATE.weather = targetWeather;
  // All values blend toward targets over ~1 sim hour. No sudden jumps.
  STATE.cloudCover += (cloudTarget - STATE.cloudCover) * k;
  STATE.rain += (rainTarget - STATE.rain) * k;
  STATE.snowfall += (snowTarget - STATE.snowfall) * k;
  STATE.windSpeed += (windTarget - STATE.windSpeed) * k;
  const dirTarget = isStorm ? STATE.windDirection + (rand() - 0.5) * 0.5 : STATE.windDirection;
  STATE.windDirection += (dirTarget - STATE.windDirection) * k;
  const wetRate = STATE.wetness < rainTarget ? k : k / 4.5;
  STATE.wetness += (rainTarget - STATE.wetness) * wetRate;
  const snowDepthTarget = (freezing && snowTarget > 0) ? 1 : 0;
  const snowRate = STATE.snowDepth < snowDepthTarget ? k : k / 3;
  STATE.snowDepth += (snowDepthTarget - STATE.snowDepth) * snowRate;
  if (freezing) coldHours += k; else coldHours *= 0.95;
  const iceTarget = clamp(coldHours / 6, 0, 1);
  STATE.ice += (iceTarget - STATE.ice) * (k / 6);
  rainHours += STATE.rain * k;
  if (rainHours >= 2) { riverPulse += 0.25; rainHours -= 2; }
  riverPulse *= 1 - k / 4;
  let riverTarget = riverPulse;
  if (STATE.temperature > 0 && STATE.snowDepth > 0) riverTarget += 0.15 * STATE.snowDepth;
  if (STATE.temperature > 25 && STATE.rain < 0.1) riverTarget -= 0.1;
  STATE.riverLevel += (riverTarget - STATE.riverLevel) * (k / 3);
  STATE.riverLevel = clamp(STATE.riverLevel, -1, 1);
  // Traffic: peaks 07-09 & 16-19, near empty 00-05.
  let t = 0.3;
  if ((hour >= 7 && hour < 9) || (hour >= 16 && hour < 19)) t = 0.9;
  else if (hour >= 19 && hour < 22) t = 0.5;
  else if (hour >= 0 && hour < 5) t = 0.1;
  const weatherSlow = Math.max(STATE.rain, isStorm ? 0.8 : 0, isFog ? 0.3 : 0, STATE.snowfall);
  STATE.trafficDensity = clamp(t * (1 - 0.3 * weatherSlow), 0, 1);
  // Speed factor: rain/snow/fog slow cars (0.6 to 1).
  let speedFactor = 1;
  if (isStorm) speedFactor = 0.6;
  else if (isSnow || isFog) speedFactor = 0.65;
  else if (isRain) speedFactor = 0.75;
  else if (targetWeather === 'cloudy') speedFactor = 0.95;
  STATE.speedFactor = clamp(speedFactor, 0.6, 1);
  // People: fewer at night, in rain, storm and snow.
  let p = 1;
  if (hour >= 22 || hour < 5) p = 0.3;
  else if (hour >= 9 && hour < 16) p = 0.8;
  p *= 1 - 0.5 * Math.max(STATE.rain, isStorm ? 0.8 : 0, isSnow ? 0.7 : 0);
  STATE.peopleDensity = clamp(p, 0, 1);
  // ---- clamp + NaN guard
  for (const kk of ['cloudCover', 'rain', 'snowfall', 'wetness', 'snowDepth', 'ice',
                    'trafficDensity', 'peopleDensity']) {
    let v = STATE[kk];
    if (v !== v || v === Infinity || v === -Infinity) v = 0;
    STATE[kk] = clamp(v);
  }
  STATE.windSpeed = clamp(STATE.windSpeed, 0, 15);
  if (STATE.windSpeed !== STATE.windSpeed) STATE.windSpeed = 0;
  // ---- debug log once per sim hour (?debug)
  if (typeof location !== 'undefined' && location.search.includes('debug')) {
    const h = Math.floor(hour);
    if (lastLoggedHour !== h) {
      lastLoggedHour = h;
      console.log('[weather]', STATE.weather,
        'cloud', STATE.cloudCover.toFixed(2),
        'rain', STATE.rain.toFixed(2),
        'snow', STATE.snowfall.toFixed(2),
        'wind', STATE.windSpeed.toFixed(1),
        'wet', STATE.wetness.toFixed(2),
        'snowD', STATE.snowDepth.toFixed(2),
        'ice', STATE.ice.toFixed(2),
        'river', STATE.riverLevel.toFixed(2),
        'temp', STATE.temperature.toFixed(1),
        'traffic', STATE.trafficDensity.toFixed(2),
        'people', STATE.peopleDensity.toFixed(2));
    }
  }
}

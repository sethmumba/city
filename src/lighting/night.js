// Step 3c: night lighting factors driven by STATE.hour (0-24).
// No per-frame allocation: call nightFactors(hour, out) with a reused out object.
//
// Realism pass: the schedule below is unchanged (nightFactors behaves exactly as
// before). Real cities do not switch every window or lamp on at the same instant,
// so three small pure helpers are added. Give each window / lamp a fixed random
// number in [0, 1) once at build time and pass it in each frame:
//
//   const lit  = windowLit(out.windowFactor, windowRnd[i]);   // 0..1 per window
//   const lamp = lampLit(out.lampFactor, lampRnd[i]) * lampFlicker(t, lampRnd[i]);
//
// Early evening you then see windows light up one by one; late at night only a
// scattering stay on (about 25% of windows when windowFactor is 0.2).

function smoothstep(t) {
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

// Lit windows: 0 before 17:30, smooth rise to 1 by 19:00, 1 until 23:00,
// fade to 0.2 by 01:00, hold to 05:00, fade to 0 by 06:30.
function windowFactor(h) {
  let w;
  if (h >= 17.5 && h < 24) {
    if (h < 19) w = smoothstep((h - 17.5) / 1.5);
    else if (h < 23) w = 1;
    else { const t = (h - 23) / 2; w = 1 - 0.8 * t; } // 1 at 23:00, 0.6 at 24:00
  } else if (h < 1) {
    const t = (h + 1) / 2; // 0.5 at 0:00, 1 at 1:00 (continuation of 23-25 fade)
    w = 1 - 0.8 * t;       // 0.6 -> 0.2
  } else if (h < 5) {
    w = 0.2;
  } else if (h < 6.5) {
    w = 0.2 * (1 - smoothstep((h - 5) / 1.5));
  } else {
    w = 0;
  }
  return w;
}

// Street lamps: 0 until 17:45, smooth rise to 1 by 18:30, 1 until 05:30,
// smooth fall to 0 by 06:15.
function lampFactor(h) {
  let l;
  if (h >= 17.75 && h < 24) {
    if (h < 18.5) l = smoothstep((h - 17.75) / 0.75);
    else l = 1;
  } else if (h < 5.5) {
    l = 1; // covers post-midnight 0..1 and 1..5:30
  } else if (h < 6.25) {
    l = 1 - smoothstep((h - 5.5) / 0.75);
  } else {
    l = 0;
  }
  return l;
}

export function nightFactors(hour, out) {
  const h = ((hour % 24) + 24) % 24; // normalise to [0, 24)
  out.windowFactor = windowFactor(h);
  out.lampFactor = lampFactor(h);
  return out;
}

// Per-window brightness 0..1. rnd is the window's fixed random number in [0, 1).
// Each window has its own switch-on point, so the city fills with light gradually.
// factor 0 -> every window off, factor 1 -> every window on.
export function windowLit(factor, rnd) {
  return smoothstep((factor - rnd * 0.8) / 0.2);
}

// Per-lamp brightness 0..1. Lamps come on over a slightly staggered window, like
// photocell-controlled street lights, instead of all at the same instant.
export function lampLit(factor, rnd) {
  return smoothstep((factor - rnd * 0.5) / 0.5);
}

// Subtle sodium/LED lamp shimmer, multiplies lamp intensity (stays within 0.93-1).
// t is time in seconds, rnd the lamp's fixed random number in [0, 1).
export function lampFlicker(t, rnd) {
  const a = Math.sin(t * 23 + rnd * 100) * Math.sin(t * 7.3 + rnd * 40);
  return 1 - 0.07 * (a > 0 ? a : 0);
}
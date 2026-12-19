// terrain.js — the Skerra fjords at night: one deterministic heightfield.
//
// A winding water channel carves between snow ridges; value-noise fbm gives
// the mountains their shoulders; the home strip sits on a flattened spit
// where the channel bends past. The same function feeds the renderer mesh,
// the ground-collision check and the tests, so what you see is what you hit.

import { clamp, lerp } from './flight-physics.js';

export const SEA_LEVEL = 0;
export const RUNWAY = {
  x: 0, zMin: -430, zMax: 430, halfWidth: 19, heading: 0, elevation: 6,
  name: 'SKERRA STRIP',
};

/** Deterministic hash noise on an integer lattice — no Math.random anywhere. */
function latticeHash(ix, iz) {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = Math.imul(h ^ (h >> 13), 1274126177);
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = latticeHash(ix, iz), b = latticeHash(ix + 1, iz);
  const c = latticeHash(ix, iz + 1), d = latticeHash(ix + 1, iz + 1);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sz) * 2 - 1; // -1..1
}

export function fbm(x, z, octaves = 4) {
  let sum = 0, amp = 0.55, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += smoothNoise(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.52;
    freq *= 2.13;
  }
  return sum / norm; // roughly -1..1
}

const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Centreline of the fjord: a lazy S running north-south. */
export function fjordCentreX(z) {
  return 520 * Math.sin(z * 0.00048) + 180 * Math.sin(z * 0.00131 + 1.7);
}

function distanceToRunway(x, z) {
  const cz = clamp(z, RUNWAY.zMin, RUNWAY.zMax);
  return Math.hypot(x - RUNWAY.x, z - cz);
}

/** Terrain height in metres. Sea is 0, the strip is 6, ridges reach ~330. */
export function terrainHeight(x, z) {
  const channelDist = Math.abs(x - fjordCentreX(z));
  // Ridged mountains that grow away from the water.
  const ridgeNoise = 1 - Math.abs(fbm(x * 0.00085 + 7.3, z * 0.00085 - 2.1, 4));
  const shoulder = fbm(x * 0.0021 - 3.7, z * 0.0021 + 5.9, 3) * 0.5 + 0.5;
  const mountainMask = smoothstep(190, 980, channelDist);
  let h = -16
    + Math.pow(ridgeNoise, 2.2) * 380 * mountainMask
    + shoulder * 58 * smoothstep(120, 620, channelDist)
    + fbm(x * 0.006, z * 0.006, 2) * 5;

  // A second, smaller sound branching east keeps the drop run interesting.
  const soundDist = Math.abs(z - 1500 - 0.35 * (x - 400));
  if (x > 250) h = Math.min(h, lerp(-12, h, smoothstep(120, 620, soundDist)));

  // Village pads: Holmvik sits on a flattened shore terrace so the mail
  // drop has solid ground and the houses are not floating on the fjord.
  const holmvikDist = Math.hypot(x - 880, z - 1620);
  h = lerp(7, h, smoothstep(210, 560, holmvikDist));

  // Flatten the home spit around the strip so take-off and landing are fair.
  const flat = smoothstep(150, 780, distanceToRunway(x, z));
  h = lerp(RUNWAY.elevation, h, flat);
  return h;
}

export function isWater(x, z) {
  return terrainHeight(x, z) < SEA_LEVEL + 0.4;
}

/** Slope magnitude (rise over run), for colouring and tree placement. */
export function terrainSlope(x, z) {
  const e = 14;
  const dx = terrainHeight(x + e, z) - terrainHeight(x - e, z);
  const dz = terrainHeight(x, z + e) - terrainHeight(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}

/** Named places the night's work visits. Positions are world metres. */
export const PLACES = [
  { id: 'skerra', name: 'Skerra Strip', x: 0, z: 0, kind: 'airfield' },
  { id: 'holmvik', name: 'Holmvik', x: 880, z: 1620, kind: 'village' },
  { id: 'tarnby', name: 'Tarnby', x: -980, z: -760, kind: 'village' },
  { id: 'fyrtarn', name: 'Fyrtarn Light', x: -760, z: 2380, kind: 'lighthouse' },
  { id: 'osten', name: 'Osten Anchorage', x: 1240, z: -1180, kind: 'village' },
];

/**
 * Deterministic scatter helper: given a grid cell, returns a stable
 * pseudo-random placement or null. The renderer uses it for pines and
 * shore rocks so the forest never shimmers between frames.
 */
export function scatterInCell(cellX, cellZ, salt = 0) {
  const r1 = latticeHash(cellX * 3 + salt * 101, cellZ * 5 - salt * 57);
  const r2 = latticeHash(cellX * 7 - salt * 31, cellZ * 11 + salt * 77);
  const r3 = latticeHash(cellX * 13 + salt * 17, cellZ * 3 + salt * 41);
  return { u: r1, v: r2, w: r3 };
}

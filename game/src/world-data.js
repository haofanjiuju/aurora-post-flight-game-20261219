// world-data.js — the Shattered Isles: island shapes, terrain height, the home
// runway, villages, lighthouses and the fixed geography every mission flies over.
// Pure data and maths, no DOM, so the node tests can import it directly.
//
// Coordinates: x east, y up, z south (so north is -z). Units are metres.
// Heading 0 is north, increasing clockwise seen from above, like a compass.

export const SEA_LEVEL = 0;
export const WORLD_RADIUS = 5200;

// Each island is a smooth gaussian hill; overlapping hills make ridges and
// saddles. `rough` adds craggy detail on the bigger islands.
export const ISLANDS = [
  { name: 'Emberholm', x: 0, z: 820, r: 1350, h: 122, rough: 0.35 },
  { name: 'Gullrock', x: -1750, z: -950, r: 850, h: 285, rough: 0.8 },
  { name: 'Lantern Isle', x: 1580, z: -1480, r: 1000, h: 335, rough: 0.9 },
  { name: 'East Sister', x: 2450, z: 620, r: 720, h: 215, rough: 0.7 },
  { name: 'West Sister', x: -2380, z: 340, r: 820, h: 195, rough: 0.65 },
  { name: 'Cinderpeak', x: 240, z: -3120, r: 1150, h: 405, rough: 1.0 },
  { name: 'Moth Islet', x: -820, z: -2050, r: 430, h: 95, rough: 0.4 },
  { name: 'Pale Islet', x: 980, z: -420, r: 380, h: 70, rough: 0.3 },
  { name: 'South Cay', x: -1250, z: 1750, r: 560, h: 85, rough: 0.35 },
  { name: 'Far Cay', x: 2950, z: -1150, r: 600, h: 130, rough: 0.5 },
];

// The home strip on Emberholm, pointing north out over the bay. Taking off
// northbound the ground falls away to the sea; landing southbound is the
// classic Emberpost approach over the water.
export const RUNWAY = {
  name: 'Emberholm Strip',
  centerX: 0,
  centerZ: 880,
  length: 760,
  width: 48,
  elevation: 26,
  heading: 0, // north
};

export const LIGHTHOUSES = [
  { name: 'Emberholm Light', x: 420, z: 260 },
  { name: 'Gullrock Light', x: -1280, z: -1420 },
  { name: 'Lantern Light', x: 2050, z: -1900 },
  { name: 'Cinderpeak Light', x: -520, z: -3300 },
  { name: 'West Sister Light', x: -2750, z: 60 },
];

// Villages that receive the medicine drops. `houses` is a seed count only;
// the renderer scatters the actual cottages deterministically.
export const VILLAGES = [
  { name: 'Gullrock Village', x: -1500, z: -560, houses: 26, seed: 11 },
  { name: 'Lantern Village', x: 1280, z: -950, houses: 32, seed: 23 },
  { name: 'East Sister Village', x: 2250, z: 920, houses: 20, seed: 37 },
  { name: 'Emberholm Town', x: -360, z: 1180, houses: 30, seed: 41 },
];

// Deterministic value noise from a hashed lattice, so the terrain the tests
// measure is the terrain the player sees, on every machine.
function latticeHash(ix, iz) {
  let n = (ix * 374761393 + iz * 668265263) | 0;
  n = (n ^ (n >> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = latticeHash(ix, iz);
  const b = latticeHash(ix + 1, iz);
  const c = latticeHash(ix, iz + 1);
  const d = latticeHash(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

export function fbmNoise(x, z) {
  return (
    smoothNoise(x, z) * 0.55 +
    smoothNoise(x * 2.13 + 7.3, z * 2.13 - 3.1) * 0.28 +
    smoothNoise(x * 4.41 - 11.7, z * 4.41 + 5.9) * 0.17
  );
}

// Raw hill height before the runway flattening. The seabed shelves gently so
// the shallows read as turquoise rings around each island.
function hillHeight(x, z) {
  let h = -14;
  for (const isle of ISLANDS) {
    const dx = x - isle.x;
    const dz = z - isle.z;
    const d2 = (dx * dx + dz * dz) / (isle.r * isle.r);
    if (d2 > 9) continue;
    const bell = Math.exp(-d2 * 2.6);
    const crags = (fbmNoise(x / 340 + isle.x * 0.001, z / 340 + isle.z * 0.001) - 0.5) * 2;
    h += isle.h * bell * (1 + crags * 0.34 * isle.rough * bell);
  }
  return h;
}

// Distance from a point to the runway rectangle (0 when inside it), used to
// blend the strip flat into the hillside.
export function runwayDistance(x, z) {
  const dx = Math.max(Math.abs(x - RUNWAY.centerX) - RUNWAY.width / 2, 0);
  const dz = Math.max(Math.abs(z - RUNWAY.centerZ) - RUNWAY.length / 2, 0);
  return Math.hypot(dx, dz);
}

export function isOnRunway(x, z, margin = 0) {
  return (
    Math.abs(x - RUNWAY.centerX) <= RUNWAY.width / 2 + margin &&
    Math.abs(z - RUNWAY.centerZ) <= RUNWAY.length / 2 + margin
  );
}

export function terrainHeight(x, z) {
  const hills = hillHeight(x, z);
  const d = runwayDistance(x, z);
  if (d < 680) {
    // Smoothstep the airfield plateau around the strip down to field
    // elevation so the approach is honest: flat strip, grass shoulder, a
    // clear glidepath over the bay, then the hill resumes.
    const t = Math.min(1, d / 680);
    const blend = t * t * (3 - 2 * t);
    return RUNWAY.elevation * (1 - blend) + hills * blend;
  }
  return hills;
}

export function terrainNormal(x, z, eps = 6) {
  const hl = terrainHeight(x - eps, z);
  const hr = terrainHeight(x + eps, z);
  const hd = terrainHeight(x, z - eps);
  const hu = terrainHeight(x, z + eps);
  const nx = hl - hr;
  const nz = hd - hu;
  const ny = 2 * eps;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

export function heightAboveGround(x, y, z) {
  return y - Math.max(terrainHeight(x, z), SEA_LEVEL);
}

// Small seeded RNG for scenery scatter (trees, houses, clouds): same isles
// every flight, no Math.random anywhere near the landscape.
export function seededRandom(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function compassName(headingRad) {
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const deg = ((headingRad * 180) / Math.PI % 360 + 360) % 360;
  return names[Math.round(deg / 45) % 8];
}

export function headingDegrees(headingRad) {
  return Math.round(((headingRad * 180) / Math.PI % 360 + 360) % 360) % 360;
}

export function bearingTo(fromX, fromZ, toX, toZ) {
  return Math.atan2(toX - fromX, -(toZ - fromZ));
}

export function angleDifference(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

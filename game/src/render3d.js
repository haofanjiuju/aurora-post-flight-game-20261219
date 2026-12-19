// render3d.js — a small hand-written WebGL renderer for the Shattered Isles
// at dusk: heightfield islands with baked sunset shading, a glittering sea,
// the courier plane built from low-poly parts, glowing objective rings,
// lighthouse beams, billboard clouds and soft particles. No library, no
// textures: every colour is computed, every mesh is built in code.

import {
  ISLANDS, LIGHTHOUSES, RUNWAY, VILLAGES, fbmNoise, seededRandom,
  terrainHeight, terrainNormal,
} from './world-data.js';
import { aircraftAxes } from './flight-physics.js';

export const SUN_DIRECTION = normalize3({ x: -0.72, y: 0.21, z: -0.55 });
const FOG_COLOR = [0.93, 0.55, 0.38];
const FOG_NEAR = 900;
const FOG_FAR = 6800;

function normalize3(v) {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function cross3(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function hexColor(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function mixColor(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function shadeColor(color, scale) {
  return [color[0] * scale, color[1] * scale, color[2] * scale];
}

// ---------------------------------------------------------------- matrices
function mat4Identity() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

function mat4Perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

function mat4LookAt(eye, target, upHint) {
  const forward = normalize3({
    x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z,
  });
  const right = normalize3(cross3(forward, upHint));
  const up = cross3(right, forward);
  const out = mat4Identity();
  out[0] = right.x; out[4] = right.y; out[8] = right.z;
  out[1] = up.x; out[5] = up.y; out[9] = up.z;
  out[2] = -forward.x; out[6] = -forward.y; out[10] = -forward.z;
  out[12] = -(right.x * eye.x + right.y * eye.y + right.z * eye.z);
  out[13] = -(up.x * eye.x + up.y * eye.y + up.z * eye.z);
  out[14] = forward.x * eye.x + forward.y * eye.y + forward.z * eye.z;
  return { matrix: out, forward, right, up };
}

// Model matrix from basis vectors and a uniform scale: local +x along
// `right`, +y along `up`, +z along `back` (so a nose modelled at -z faces
// away from `back`, i.e. along the flight direction).
function mat4FromBasis(origin, right, up, back, scale = 1) {
  const out = mat4Identity();
  out[0] = right.x * scale; out[1] = right.y * scale; out[2] = right.z * scale;
  out[4] = up.x * scale; out[5] = up.y * scale; out[6] = up.z * scale;
  out[8] = back.x * scale; out[9] = back.y * scale; out[10] = back.z * scale;
  out[12] = origin.x; out[13] = origin.y; out[14] = origin.z;
  return out;
}

function mat4TranslationScale(x, y, z, sx, sy, sz) {
  const out = mat4Identity();
  out[0] = sx; out[5] = sy; out[10] = sz;
  out[12] = x; out[13] = y; out[14] = z;
  return out;
}

// ------------------------------------------------------------ mesh builder
class MeshBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.colors = [];
    this.glows = [];
  }

  get vertexCount() {
    return this.positions.length / 3;
  }

  vertex(p, normal, color, glow = 0) {
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(normal.x, normal.y, normal.z);
    this.colors.push(color[0], color[1], color[2]);
    this.glows.push(glow);
  }

  triangle(a, b, c, color, glow = 0) {
    const normal = normalize3(cross3(
      { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z },
      { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z },
    ));
    this.vertex(a, normal, color, glow);
    this.vertex(b, normal, color, glow);
    this.vertex(c, normal, color, glow);
  }

  quad(a, b, c, d, color, glow = 0) {
    this.triangle(a, b, c, color, glow);
    this.triangle(a, c, d, color, glow);
  }

  // Axis-aligned box, optionally yawed around Y.
  box(cx, cy, cz, sx, sy, sz, color, yaw = 0, glow = 0) {
    const hx = sx / 2; const hy = sy / 2; const hz = sz / 2;
    const cos = Math.cos(yaw); const sin = Math.sin(yaw);
    const corner = (x, y, z) => ({
      x: cx + x * cos + z * sin,
      y: cy + y,
      z: cz - x * sin + z * cos,
    });
    const p = [
      corner(-hx, -hy, -hz), corner(hx, -hy, -hz), corner(hx, hy, -hz), corner(-hx, hy, -hz),
      corner(-hx, -hy, hz), corner(hx, -hy, hz), corner(hx, hy, hz), corner(-hx, hy, hz),
    ];
    const top = shadeColor(color, 1.12);
    const side = shadeColor(color, 0.92);
    const dark = shadeColor(color, 0.74);
    this.quad(p[3], p[2], p[6], p[7], top, glow); // top
    this.quad(p[0], p[4], p[5], p[1], dark, glow); // bottom
    this.quad(p[0], p[1], p[2], p[3], side, glow); // north
    this.quad(p[5], p[4], p[7], p[6], dark, glow); // south
    this.quad(p[4], p[0], p[3], p[7], side, glow); // west
    this.quad(p[1], p[5], p[6], p[2], color, glow); // east
  }

  // Tapered tube along an axis through ring profiles [{at, radius, y}].
  tubeAlongZ(profiles, segments, colorFor) {
    for (let i = 0; i < profiles.length - 1; i++) {
      const a = profiles[i];
      const b = profiles[i + 1];
      for (let s = 0; s < segments; s++) {
        const t0 = (s / segments) * Math.PI * 2;
        const t1 = ((s + 1) / segments) * Math.PI * 2;
        const point = (profile, t) => ({
          x: Math.cos(t) * profile.radius,
          y: (profile.y ?? 0) + Math.sin(t) * profile.radius * (profile.squash ?? 1),
          z: profile.at,
        });
        const color = colorFor((t0 + t1) / 2, i);
        this.quad(point(a, t0), point(b, t0), point(b, t1), point(a, t1), color);
      }
    }
  }

  cone(cx, baseY, cz, radius, height, segments, color, glow = 0) {
    const apex = { x: cx, y: baseY + height, z: cz };
    for (let s = 0; s < segments; s++) {
      const t0 = (s / segments) * Math.PI * 2;
      const t1 = ((s + 1) / segments) * Math.PI * 2;
      const a = { x: cx + Math.cos(t0) * radius, y: baseY, z: cz + Math.sin(t0) * radius };
      const b = { x: cx + Math.cos(t1) * radius, y: baseY, z: cz + Math.sin(t1) * radius };
      this.triangle(a, b, apex, shadeColor(color, 0.85 + 0.3 * ((s % 3) / 2)), glow);
    }
  }

  cylinder(cx, baseY, cz, radiusBottom, radiusTop, height, segments, colorFor, glow = 0) {
    for (let s = 0; s < segments; s++) {
      const t0 = (s / segments) * Math.PI * 2;
      const t1 = ((s + 1) / segments) * Math.PI * 2;
      const a = { x: cx + Math.cos(t0) * radiusBottom, y: baseY, z: cz + Math.sin(t0) * radiusBottom };
      const b = { x: cx + Math.cos(t1) * radiusBottom, y: baseY, z: cz + Math.sin(t1) * radiusBottom };
      const c = { x: cx + Math.cos(t1) * radiusTop, y: baseY + height, z: cz + Math.sin(t1) * radiusTop };
      const d = { x: cx + Math.cos(t0) * radiusTop, y: baseY + height, z: cz + Math.sin(t0) * radiusTop };
      this.quad(a, b, c, d, colorFor(s), glow);
    }
  }
}

// ------------------------------------------------------------- world build
const PALETTE = {
  deepSea: hexColor('#1d4e5e'),
  shallowSea: hexColor('#2e7d86'),
  wetSand: hexColor('#c9a06b'),
  beach: hexColor('#e3c188'),
  meadow: hexColor('#7d9a48'),
  grass: hexColor('#5d8138'),
  forest: hexColor('#33512e'),
  scrub: hexColor('#8a7a45'),
  rock: hexColor('#7d6a5c'),
  crag: hexColor('#9a8878'),
  peak: hexColor('#d8c3a5'),
};

function terrainColor(x, z, height, normalY) {
  const patch = fbmNoise(x / 620 + 31, z / 620 - 17);
  let color;
  if (height < -6) color = mixColor(PALETTE.deepSea, PALETTE.shallowSea, Math.max(0, 1 + height / 22));
  else if (height < 1.5) color = PALETTE.wetSand;
  else if (height < 6) color = mixColor(PALETTE.beach, PALETTE.meadow, (height - 1.5) / 4.5);
  else if (height < 70) color = mixColor(PALETTE.meadow, PALETTE.grass, height / 70);
  else if (height < 190) color = mixColor(PALETTE.grass, PALETTE.scrub, (height - 70) / 120);
  else if (height < 300) color = mixColor(PALETTE.scrub, PALETTE.crag, (height - 190) / 110);
  else color = mixColor(PALETTE.crag, PALETTE.peak, Math.min(1, (height - 300) / 130));
  if (height > 10 && height < 175 && patch > 0.52) {
    color = mixColor(color, PALETTE.forest, Math.min(0.85, (patch - 0.52) * 2.4));
  }
  if (height > 4 && height < 85) {
    // Patchwork fields on the low ground: wheat, pasture and ploughed earth
    // in noise-sized parcels, so the valleys read as farmed island, not lawn.
    const parcel = fbmNoise(x / 210 + 53, z / 210 - 29);
    const field = parcel < 0.38 ? hexColor('#c2a15c') : parcel < 0.58 ? hexColor('#8a9a4c') : hexColor('#6d7f3e');
    color = mixColor(color, field, 0.5);
  }
  if (normalY < 0.72 && height > 4) {
    color = mixColor(color, PALETTE.rock, Math.min(0.9, (0.72 - normalY) * 2.6));
  }
  const jitter = 0.90 + fbmNoise(x / 90, z / 90) * 0.2;
  return shadeColor(color, jitter);
}

function buildTerrainMesh() {
  const mesh = new MeshBuilder();
  const extent = 5600;
  const cells = 168;
  const step = (extent * 2) / cells;
  const heights = [];
  for (let j = 0; j <= cells; j++) {
    heights.push([]);
    for (let i = 0; i <= cells; i++) {
      heights[j].push(terrainHeight(-extent + i * step, -extent + j * step));
    }
  }
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const x0 = -extent + i * step;
      const z0 = -extent + j * step;
      const corners = [
        { x: x0, y: heights[j][i], z: z0 },
        { x: x0 + step, y: heights[j][i + 1], z: z0 },
        { x: x0 + step, y: heights[j + 1][i + 1], z: z0 + step },
        { x: x0, y: heights[j + 1][i], z: z0 + step },
      ];
      // Skip deep seabed quads far from land; the sea plane covers them.
      if (corners.every((c) => c.y < -16)) continue;
      const midX = x0 + step / 2;
      const midZ = z0 + step / 2;
      const midH = (corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4;
      const normal = terrainNormal(midX, midZ, step * 0.6);
      const color = terrainColor(midX, midZ, midH, normal.y);
      // Two triangles with per-vertex normals so hills shade smoothly.
      const order = [0, 2, 1, 0, 3, 2];
      for (const index of order) {
        const c = corners[index];
        const n = terrainNormal(c.x, c.z, step * 0.55);
        mesh.vertex(c, n, color);
      }
    }
  }
  return mesh;
}

function buildSeaMesh() {
  const mesh = new MeshBuilder();
  const extent = 9000;
  // One big sheet; the fragment shader paints the sun glitter. glow = -1
  // marks sea vertices for that treatment.
  const up = { x: 0, y: 1, z: 0 };
  const color = hexColor('#25616f');
  const a = { x: -extent, y: 0, z: -extent };
  const b = { x: extent, y: 0, z: -extent };
  const c = { x: extent, y: 0, z: extent };
  const d = { x: -extent, y: 0, z: extent };
  mesh.vertex(a, up, color, -1);
  mesh.vertex(c, up, color, -1);
  mesh.vertex(b, up, color, -1);
  mesh.vertex(a, up, color, -1);
  mesh.vertex(d, up, color, -1);
  mesh.vertex(c, up, color, -1);
  return mesh;
}

function buildSceneryMesh() {
  const mesh = new MeshBuilder();
  const rng = seededRandom(20261219);

  // --- the home strip: asphalt, markings, edge lights, PAPI, hangar ------
  const { centerX, centerZ, length, width, elevation } = RUNWAY;
  const y = elevation + 0.18;
  const asphalt = hexColor('#3c3f45');
  mesh.quad(
    { x: centerX - width / 2, y, z: centerZ - length / 2 },
    { x: centerX + width / 2, y, z: centerZ - length / 2 },
    { x: centerX + width / 2, y, z: centerZ + length / 2 },
    { x: centerX - width / 2, y, z: centerZ + length / 2 },
    asphalt,
  );
  const paint = hexColor('#f2ead8');
  for (let i = 0; i < 11; i++) {
    const z = centerZ - length / 2 + 46 + i * 66;
    mesh.box(centerX, y + 0.06, z, 1.6, 0.12, 30, paint);
  }
  for (const endSign of [-1, 1]) {
    for (let i = -2; i <= 2; i++) {
      mesh.box(centerX + i * 7.5, y + 0.06, centerZ + endSign * (length / 2 - 22), 3.4, 0.12, 34, paint);
    }
  }
  const edgeLight = hexColor('#ffd98a');
  for (let i = 0; i <= 14; i++) {
    const z = centerZ - length / 2 + (i / 14) * length;
    mesh.box(centerX - width / 2 - 2.5, y + 0.7, z, 0.9, 1.4, 0.9, edgeLight, 0, 1);
    mesh.box(centerX + width / 2 + 2.5, y + 0.7, z, 0.9, 1.4, 0.9, edgeLight, 0, 1);
  }
  // PAPI lights beside the north threshold: two white, two red, on glide.
  const papiColors = ['#ffffff', '#ffffff', '#ff4438', '#ff4438'];
  papiColors.forEach((hex, i) => {
    mesh.box(centerX - width / 2 - 9 - i * 4.2, y + 0.8, centerZ - length / 2 + 130, 2.6, 1.6, 1.2, hexColor(hex), 0, 1);
  });
  // Apron, hangar and the little tower with lit windows.
  mesh.box(centerX + 86, elevation + 0.12, centerZ + 190, 120, 0.24, 150, hexColor('#565a60'));
  mesh.box(centerX + 92, elevation + 9, centerZ + 150, 54, 18, 64, hexColor('#8a4a38'));
  mesh.cone(centerX + 92, elevation + 18, centerZ + 150, 42, 13, 4, hexColor('#5e3a30'));
  mesh.box(centerX + 70, elevation + 13, centerZ + 268, 13, 26, 13, hexColor('#e8dcc4'));
  mesh.box(centerX + 70, elevation + 28.5, centerZ + 268, 16, 5, 16, hexColor('#2e4a52'), 0, 0.65);
  mesh.cone(centerX + 70, elevation + 31, centerZ + 268, 12, 7, 4, hexColor('#8a4a38'));
  // Windsock.
  mesh.cylinder(centerX - 44, elevation, centerZ + 60, 0.35, 0.35, 11, 6, () => hexColor('#dddddd'));
  mesh.cone(centerX - 38.5, elevation + 9.6, centerZ + 60, 1.5, 1.5, 8, hexColor('#ff7a30'), 0.25);

  // --- villages: cream cottages, terracotta roofs, windows already lit ---
  const wallColors = ['#f0e2c8', '#e6d3ae', '#f4ead6', '#dfc9a0'].map(hexColor);
  const roofColors = ['#a34a32', '#8f3f2c', '#b45a38'].map(hexColor);
  for (const village of VILLAGES) {
    const vrng = seededRandom(village.seed * 7919);
    for (let i = 0; i < village.houses; i++) {
      const angle = vrng() * Math.PI * 2;
      const dist = 26 + vrng() * 150;
      const hx = village.x + Math.cos(angle) * dist;
      const hz = village.z + Math.sin(angle) * dist * 0.8;
      const ground = terrainHeight(hx, hz);
      if (ground < 3 || ground > 190) continue;
      const w = 9 + vrng() * 8;
      const d = 8 + vrng() * 7;
      const h = 5.5 + vrng() * 4;
      const yaw = vrng() * Math.PI;
      mesh.box(hx, ground + h / 2 - 0.4, hz, w, h, d, wallColors[i % wallColors.length], yaw);
      mesh.cone(hx, ground + h - 0.4, hz, Math.max(w, d) * 0.72, 3.6 + vrng() * 2, 4, roofColors[i % roofColors.length]);
      mesh.box(hx, ground + h * 0.52, hz, w * 0.5, 1.7, d * 0.5, hexColor('#ffca7a'), yaw, 1);
    }
    // A jetty with a lamp at each village shore.
    mesh.box(village.x, Math.max(terrainHeight(village.x, village.z), 2) + 1, village.z, 4, 2, 46, hexColor('#6b4a33'));
  }

  // --- lighthouses: striped towers, lamp rooms (beams drawn separately) --
  for (const light of LIGHTHOUSES) {
    const ground = Math.max(terrainHeight(light.x, light.z), 2);
    const bands = 5;
    for (let i = 0; i < bands; i++) {
      const rBottom = 6.4 - i * 0.55;
      const rTop = 6.4 - (i + 1) * 0.55;
      const color = i % 2 === 0 ? hexColor('#f2ead8') : hexColor('#c23b2e');
      mesh.cylinder(light.x, ground + i * 8.4, light.z, rBottom, rTop, 8.4, 12, () => color);
    }
    const topY = ground + bands * 8.4;
    mesh.cylinder(light.x, topY, light.z, 4.6, 4.6, 1.6, 12, () => hexColor('#333a40'));
    mesh.cylinder(light.x, topY + 1.6, light.z, 3.1, 3.1, 4.6, 10, () => hexColor('#ffe2a0'), 1);
    mesh.cone(light.x, topY + 6.2, light.z, 4.4, 4.6, 10, hexColor('#333a40'));
    light.lampY = topY + 3.9;
  }

  // --- pine forest scattered where the slope and height allow ------------
  const pineColors = ['#2e4f2c', '#38592f', '#27452a', '#41632f'].map(hexColor);
  let planted = 0;
  for (let attempt = 0; attempt < 9800 && planted < 1700; attempt++) {
    const x = (rng() - 0.5) * 8600;
    const z = (rng() - 0.5) * 8600;
    const h = terrainHeight(x, z);
    if (h < 9 || h > 185) continue;
    if (Math.abs(x - centerX) < 95 && Math.abs(z - centerZ) < 470) continue;
    if (h > 62 && fbmNoise(x / 620 + 31, z / 620 - 17) < 0.46) continue;
    const normal = terrainNormal(x, z);
    if (normal.y < 0.78) continue;
    const treeH = 11 + rng() * 13;
    const color = pineColors[planted % pineColors.length];
    mesh.cylinder(x, h - 1, z, 0.55, 0.4, 3.4, 5, () => hexColor('#5a4030'));
    mesh.cone(x, h + 1.6, z, treeH * 0.30, treeH * 0.62, 7, color);
    mesh.cone(x, h + treeH * 0.42, z, treeH * 0.21, treeH * 0.58, 7, shadeColor(color, 1.12));
    planted++;
  }

  // --- rocks and little fishing boats with white sails --------------------
  for (let i = 0; i < 26; i++) {
    const isle = ISLANDS[i % ISLANDS.length];
    const angle = rng() * Math.PI * 2;
    const dist = isle.r * (0.95 + rng() * 0.55);
    const x = isle.x + Math.cos(angle) * dist;
    const z = isle.z + Math.sin(angle) * dist;
    if (terrainHeight(x, z) > 2) continue;
    mesh.cone(x, -3, z, 9 + rng() * 20, 10 + rng() * 17, 6, hexColor('#6e625a'));
  }
  for (let i = 0; i < 7; i++) {
    const x = (rng() - 0.5) * 5200;
    const z = (rng() - 0.5) * 5200 - 500;
    if (terrainHeight(x, z) > -4) continue;
    const yaw = rng() * Math.PI * 2;
    mesh.box(x, 1.1, z, 4.4, 2.2, 15, hexColor('#7a4a34'), yaw);
    const mastTop = { x, y: 17, z };
    const bow = { x: x + Math.sin(yaw) * 6.4, y: 2.4, z: z + Math.cos(yaw) * 6.4 };
    const stern = { x: x - Math.sin(yaw) * 5.6, y: 2.4, z: z - Math.cos(yaw) * 5.6 };
    mesh.triangle(mastTop, bow, { x, y: 2.4, z }, hexColor('#f6efdd'));
    mesh.triangle(mastTop, { x, y: 2.4, z }, stern, hexColor('#e8dcc2'));
  }
  return mesh;
}

// ------------------------------------------------------------- the courier
// A cream-and-ember high-wing monoplane, modelled nose at -z, span 11.4 m.
// Built once; the propeller is a separate mesh so it can spin.
function buildPlaneMesh() {
  const mesh = new MeshBuilder();
  const cream = hexColor('#f3e7cf');
  const ember = hexColor('#c8452c');
  const emberDark = hexColor('#9e3524');
  const teal = hexColor('#274b54');
  const darkMetal = hexColor('#3a3f45');

  // Fuselage: tapered rings from spinner to tail, ember belly, cream spine.
  mesh.tubeAlongZ([
    { at: -3.55, radius: 0.16, y: 0.12 },
    { at: -3.25, radius: 0.62, y: 0.10 },
    { at: -2.5, radius: 0.86, y: 0.08, squash: 1.08 },
    { at: -1.2, radius: 0.95, y: 0.10, squash: 1.12 },
    { at: 0.4, radius: 0.92, y: 0.14, squash: 1.10 },
    { at: 1.8, radius: 0.70, y: 0.26 },
    { at: 3.1, radius: 0.44, y: 0.42 },
    { at: 4.15, radius: 0.20, y: 0.58 },
    { at: 4.5, radius: 0.05, y: 0.64 },
  ], 14, (angle) => (Math.sin(angle) < -0.18 ? ember : cream));

  // Engine cowling ring and exhaust stubs.
  mesh.tubeAlongZ([
    { at: -3.3, radius: 0.66, y: 0.10 },
    { at: -2.95, radius: 0.80, y: 0.09 },
  ], 14, () => emberDark);
  mesh.box(-0.78, -0.42, -2.7, 0.18, 0.18, 0.9, darkMetal);
  mesh.box(0.78, -0.42, -2.7, 0.18, 0.18, 0.9, darkMetal);

  // Canopy: a teal bubble the sunset catches.
  mesh.tubeAlongZ([
    { at: -1.55, radius: 0.30, y: 0.78, squash: 0.8 },
    { at: -0.95, radius: 0.62, y: 0.92, squash: 0.95 },
    { at: -0.05, radius: 0.66, y: 0.96, squash: 0.98 },
    { at: 0.75, radius: 0.48, y: 0.92, squash: 0.9 },
    { at: 1.25, radius: 0.18, y: 0.82, squash: 0.7 },
  ], 12, (angle) => (Math.sin(angle) > 0.1 ? teal : cream));

  // Main wing with ember tips and aileron shading, slight dihedral faked by
  // two half-wings angled up from the roots.
  for (const side of [-1, 1]) {
    const rootX = side * 0.55;
    const tipX = side * 5.7;
    const rootY = 0.98;
    const tipY = 1.42;
    const chordRoot = 1.85;
    const chordTip = 1.25;
    const zc = -0.55;
    const top = cream;
    const under = shadeColor(cream, 0.82);
    const tipColor = ember;
    const a = { x: rootX, y: rootY, z: zc - chordRoot / 2 };
    const b = { x: tipX, y: tipY, z: zc - chordTip / 2 + 0.18 };
    const c = { x: tipX, y: tipY, z: zc + chordTip / 2 + 0.18 };
    const d = { x: rootX, y: rootY, z: zc + chordRoot / 2 };
    const thickness = 0.17;
    const a2 = { ...a, y: a.y - thickness };
    const b2 = { ...b, y: b.y - thickness };
    const c2 = { ...c, y: c.y - thickness };
    const d2 = { ...d, y: d.y - thickness };
    if (side > 0) {
      mesh.quad(a, b, c, d, top);
      mesh.quad(b2, a2, d2, c2, under);
      mesh.quad(b, b2, c2, c, tipColor);
      mesh.quad(a2, b2, b, a, emberDark);
      mesh.quad(d, c, c2, d2, shadeColor(cream, 0.9));
    } else {
      mesh.quad(b, a, d, c, top);
      mesh.quad(a2, b2, c2, d2, under);
      mesh.quad(b2, b, c, c2, tipColor);
      mesh.quad(b2, a2, a, b, emberDark);
      mesh.quad(c, d, d2, c2, shadeColor(cream, 0.9));
    }
    // Wing strut down to the fuselage.
    mesh.box(side * 1.85, 0.28, -0.45, 0.12, 1.5, 0.3, darkMetal);
  }

  // Tailplane and the tall ember fin with a cream flash.
  mesh.box(0, 0.72, 3.95, 3.9, 0.14, 1.15, cream);
  mesh.box(-1.78, 0.72, 3.95, 0.5, 0.16, 1.15, ember);
  mesh.box(1.78, 0.72, 3.95, 0.5, 0.16, 1.15, ember);
  const finBase = 0.62;
  const finShape = [
    { z: 2.9, y: finBase }, { z: 3.55, y: 2.25 }, { z: 4.35, y: 2.3 }, { z: 4.5, y: finBase },
  ];
  for (const sideX of [-0.09, 0.09]) {
    const pts = finShape.map((p) => ({ x: sideX, y: p.y, z: p.z }));
    if (sideX > 0) {
      mesh.triangle(pts[0], pts[1], pts[2], ember);
      mesh.triangle(pts[0], pts[2], pts[3], ember);
    } else {
      mesh.triangle(pts[1], pts[0], pts[2], emberDark);
      mesh.triangle(pts[2], pts[0], pts[3], emberDark);
    }
  }
  mesh.box(0, 1.95, 4.02, 0.2, 0.34, 0.85, cream);

  // Fixed gear: legs, spats and wheels; tailwheel.
  for (const side of [-1, 1]) {
    mesh.box(side * 1.05, -1.05, -0.85, 0.16, 1.5, 0.34, darkMetal);
    mesh.box(side * 1.12, -1.62, -0.85, 0.52, 0.95, 1.25, ember);
    mesh.cylinder(side * 1.12, -2.02, -0.85, 0.42, 0.42, 0.34, 10, () => hexColor('#22252a'));
  }
  mesh.box(0, -0.1, 4.05, 0.12, 0.85, 0.2, darkMetal);
  mesh.box(0, -0.58, 4.08, 0.3, 0.42, 0.42, hexColor('#22252a'));

  // Mail sacks strapped behind the canopy: this is a working courier.
  mesh.box(-0.42, 0.95, 1.55, 0.62, 0.5, 0.9, hexColor('#b08954'));
  mesh.box(0.42, 0.95, 1.55, 0.62, 0.5, 0.9, hexColor('#9a7648'));
  return mesh;
}

function buildPropellerMesh() {
  const mesh = new MeshBuilder();
  const blade = hexColor('#4a3423');
  const tip = hexColor('#f0c040');
  for (const sign of [-1, 1]) {
    mesh.box(0, sign * 1.02, 0, 0.30, 1.9, 0.09, blade);
    mesh.box(0, sign * 1.86, 0, 0.31, 0.34, 0.1, tip);
  }
  mesh.tubeAlongZ([
    { at: -0.62, radius: 0.05 },
    { at: -0.28, radius: 0.30 },
    { at: 0.12, radius: 0.34 },
  ], 10, () => hexColor('#c8452c'));
  return mesh;
}

function buildRingMesh(tubeRadius = 0.062) {
  // Unit torus in the XY plane, normal +z; scaled to each objective.
  const mesh = new MeshBuilder();
  const around = 42;
  const tube = 10;
  const point = (i, j) => {
    const a = (i / around) * Math.PI * 2;
    const b = (j / tube) * Math.PI * 2;
    const ringR = 1 + Math.cos(b) * tubeRadius;
    return {
      x: Math.cos(a) * ringR,
      y: Math.sin(a) * ringR,
      z: Math.sin(b) * tubeRadius,
    };
  };
  const white = [1, 1, 1];
  for (let i = 0; i < around; i++) {
    for (let j = 0; j < tube; j++) {
      mesh.quad(point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1), white, 1);
    }
  }
  return mesh;
}

function buildBeamMesh() {
  // Open cone, apex at origin opening downward: lighthouse beams and the
  // objective pillar (scaled long and thin).
  const mesh = new MeshBuilder();
  const segments = 18;
  for (let s = 0; s < segments; s++) {
    const t0 = (s / segments) * Math.PI * 2;
    const t1 = ((s + 1) / segments) * Math.PI * 2;
    const a = { x: Math.cos(t0), y: -1, z: Math.sin(t0) };
    const b = { x: Math.cos(t1), y: -1, z: Math.sin(t1) };
    mesh.triangle({ x: 0, y: 0, z: 0 }, b, a, [1, 1, 1], 1);
  }
  return mesh;
}

function buildCrateMesh() {
  const mesh = new MeshBuilder();
  mesh.box(0, 0, 0, 1.15, 1.15, 1.15, hexColor('#a97c50'));
  mesh.box(0, 0, 0, 1.22, 0.3, 1.22, hexColor('#c8452c'));
  mesh.box(0, 0, 0, 0.3, 1.22, 1.22, hexColor('#8a6238'));
  // Parachute canopy above.
  mesh.cone(0, 1.7, 0, 2.3, 1.1, 10, hexColor('#f0e2c8'));
  mesh.cone(0, 1.72, 0, 1.5, 0.95, 10, hexColor('#c8452c'));
  return mesh;
}

// ----------------------------------------------------------------- shaders
const MESH_VERTEX = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aColor;
attribute float aGlow;
uniform mat4 uMVP;
uniform mat4 uModel;
varying vec3 vColor;
varying vec3 vNormal;
varying vec3 vWorld;
varying float vGlow;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(mat3(uModel) * aNormal);
  vColor = aColor;
  vGlow = aGlow;
  gl_Position = uMVP * vec4(aPos, 1.0);
}`;

const MESH_FRAGMENT = `
precision highp float;
varying vec3 vColor;
varying vec3 vNormal;
varying vec3 vWorld;
varying float vGlow;
uniform vec3 uSunDir;
uniform vec3 uCamPos;
uniform vec3 uFogColor;
uniform vec2 uFogRange;
uniform vec3 uTint;
uniform float uEmissive;
uniform float uAlpha;
uniform float uTime;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec3 base = vColor * uTint;
  vec3 n = normalize(vNormal);
  float diffuse = max(dot(n, uSunDir), 0.0);
  vec3 sunColor = vec3(1.25, 0.72, 0.46);
  vec3 skyAmbient = vec3(0.43, 0.45, 0.59);
  vec3 groundAmbient = vec3(0.42, 0.30, 0.24);
  vec3 ambient = mix(groundAmbient, skyAmbient, n.y * 0.5 + 0.5);
  vec3 lit = base * (ambient + sunColor * diffuse * 1.18);
  if (vGlow < -0.5) {
    // The sea: dusk gradient plus a glitter path under the sun.
    vec3 viewDir = normalize(vWorld - uCamPos);
    float fresnel = pow(1.0 - max(dot(-viewDir, vec3(0.0, 1.0, 0.0)), 0.0), 2.0);
    vec3 deep = vec3(0.04, 0.17, 0.24);
    vec3 skyReflect = vec3(0.85, 0.42, 0.30);
    lit = mix(deep, skyReflect, 0.12 + fresnel * 0.5);
    vec2 cell = floor(vWorld.xz / 7.0);
    float sparkle = step(0.985, hash(cell + floor(uTime * 2.0)));
    vec3 flatView = normalize(vec3(viewDir.x, 0.0, viewDir.z));
    vec3 flatSun = normalize(vec3(uSunDir.x, 0.0, uSunDir.z));
    float sunPath = pow(max(dot(flatView, flatSun), 0.0), 11.0);
    lit += vec3(1.0, 0.62, 0.34) * sparkle * sunPath * 0.5;
    float ripple = hash(floor(vWorld.xz / 46.0) + floor(uTime * 0.7));
    lit *= 0.94 + ripple * 0.12;
  }
  float glow = max(vGlow, uEmissive);
  vec3 color = mix(lit, base * 1.55, clamp(glow, 0.0, 1.0));
  float dist = length(vWorld - uCamPos);
  float fog = smoothstep(uFogRange.x, uFogRange.y, dist);
  color = mix(color, uFogColor, fog * 0.88);
  gl_FragColor = vec4(pow(color, vec3(0.92)), uAlpha);
}`;

const SKY_VERTEX = `
attribute vec2 aCorner;
varying vec2 vCorner;
void main() {
  vCorner = aCorner;
  gl_Position = vec4(aCorner, 0.9999, 1.0);
}`;

const SKY_FRAGMENT = `
precision highp float;
varying vec2 vCorner;
uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uSunDir;
uniform float uTanFov;
uniform float uAspect;
uniform float uTime;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  vec3 dir = normalize(uCamForward + uCamRight * vCorner.x * uTanFov * uAspect
                       + uCamUp * vCorner.y * uTanFov);
  float h = clamp(dir.y, -0.12, 1.0);
  vec3 horizon = vec3(0.98, 0.52, 0.30);
  vec3 mid = vec3(0.62, 0.34, 0.42);
  vec3 zenith = vec3(0.13, 0.17, 0.38);
  vec3 color = mix(horizon, mid, smoothstep(0.0, 0.22, h));
  color = mix(color, zenith, smoothstep(0.16, 0.65, h));
  float sunAmount = max(dot(dir, uSunDir), 0.0);
  color += vec3(1.0, 0.55, 0.26) * pow(sunAmount, 7.0) * 0.55;
  color += vec3(1.0, 0.72, 0.42) * pow(sunAmount, 90.0) * 0.9;
  float disc = smoothstep(0.9993, 0.9997, sunAmount);
  color += vec3(1.0, 0.82, 0.58) * disc * 1.6;
  // Streaky dusk cloud bands, lit from underneath near the sun.
  float azimuth = atan(dir.x, -dir.z);
  float bands = noise(vec2(azimuth * 5.0 + uTime * 0.004, dir.y * 26.0));
  float bandMask = smoothstep(0.62, 0.92, bands) * smoothstep(0.42, 0.10, h) * step(0.015, h);
  vec3 bandColor = mix(vec3(0.52, 0.34, 0.46), vec3(1.08, 0.62, 0.40), pow(sunAmount, 3.0));
  color = mix(color, bandColor, bandMask * 0.38);
  // Early stars overhead.
  vec2 starCell = floor(dir.xz / max(0.02, dir.y) * 24.0);
  float star = step(0.997, hash(starCell)) * smoothstep(0.3, 0.75, h);
  color += vec3(0.9, 0.92, 1.0) * star * 0.7;
  gl_FragColor = vec4(pow(color, vec3(0.94)), 1.0);
}`;

const SPRITE_VERTEX = `
attribute vec3 aCenter;
attribute vec2 aCorner;
attribute float aSize;
attribute vec4 aColor;
attribute float aSeed;
uniform mat4 uViewProj;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
varying vec2 vCorner;
varying vec4 vColor;
varying float vSeed;
varying float vDist;
uniform vec3 uCamPos;
void main() {
  vec3 world = aCenter + (uCamRight * aCorner.x + uCamUp * aCorner.y) * aSize;
  vCorner = aCorner;
  vColor = aColor;
  vSeed = aSeed;
  vDist = length(aCenter - uCamPos);
  gl_Position = uViewProj * vec4(world, 1.0);
}`;

const SPRITE_FRAGMENT = `
precision highp float;
varying vec2 vCorner;
varying vec4 vColor;
varying float vSeed;
varying float vDist;
uniform vec3 uFogColor;
uniform vec2 uFogRange;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  float r = length(vCorner);
  float puff = hash(vec2(vSeed, floor(vCorner.x * 3.0) + floor(vCorner.y * 3.0) * 7.0));
  float alpha = smoothstep(1.0, 0.12, r) * (0.72 + puff * 0.28) * vColor.a;
  if (alpha < 0.004) discard;
  float fog = smoothstep(uFogRange.x, uFogRange.y, vDist);
  vec3 color = mix(vColor.rgb, uFogColor, fog * 0.75);
  gl_FragColor = vec4(color, alpha);
}`;

function compileProgram(gl, vertexSource, fragmentSource) {
  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader));
    }
    return shader;
  };
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, vertexSource));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  const locations = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    locations[info.name] = gl.getUniformLocation(program, info.name);
  }
  return { program, locations };
}

// ------------------------------------------------------------ the renderer
export class FlightRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false });
    if (!gl) throw new Error('WebGL is not available in this browser.');
    this.gl = gl;
    this.meshProgram = compileProgram(gl, MESH_VERTEX, MESH_FRAGMENT);
    this.skyProgram = compileProgram(gl, SKY_VERTEX, SKY_FRAGMENT);
    this.spriteProgram = compileProgram(gl, SPRITE_VERTEX, SPRITE_FRAGMENT);

    this.terrain = this.uploadMesh(buildTerrainMesh());
    this.sea = this.uploadMesh(buildSeaMesh());
    this.scenery = this.uploadMesh(buildSceneryMesh());
    this.plane = this.uploadMesh(buildPlaneMesh());
    this.propeller = this.uploadMesh(buildPropellerMesh());
    this.ring = this.uploadMesh(buildRingMesh(0.062));
    this.groundRing = this.uploadMesh(buildRingMesh(0.013));
    this.beam = this.uploadMesh(buildBeamMesh());
    this.crate = this.uploadMesh(buildCrateMesh());

    const skyCorners = new Float32Array([-1, -1, 3, -1, -1, 3]);
    this.skyBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, skyCorners, gl.STATIC_DRAW);
    this.spriteBuffer = gl.createBuffer();

    this.width = 1280;
    this.height = 720;
    this.camera = {
      position: { x: 0, y: 120, z: 1300 },
      heading: 0,
      pitch: 0,
      fov: 1.08,
    };
    this.viewProj = mat4Identity();
    this.cameraBasis = null;
    this.clouds = this.makeClouds();
    this.propAngle = 0;
  }

  makeClouds() {
    const rng = seededRandom(97531);
    const clouds = [];
    for (let i = 0; i < 46; i++) {
      const cx = (rng() - 0.5) * 9500;
      const cz = (rng() - 0.5) * 9500;
      const cy = 430 + rng() * 380;
      const puffs = 5 + Math.floor(rng() * 6);
      for (let p = 0; p < puffs; p++) {
        clouds.push({
          x: cx + (rng() - 0.5) * 520,
          y: cy + (rng() - 0.5) * 55,
          z: cz + (rng() - 0.5) * 300,
          size: 130 + rng() * 230,
          seed: rng() * 100,
          warmth: rng(),
        });
      }
    }
    // Low fog banks hugging the water between the islands.
    for (let i = 0; i < 30; i++) {
      clouds.push({
        x: (rng() - 0.5) * 7000,
        y: 26 + rng() * 40,
        z: (rng() - 0.5) * 7000,
        size: 220 + rng() * 320,
        seed: rng() * 100,
        warmth: 0.15,
        fogBank: true,
      });
    }
    return clouds;
  }

  uploadMesh(mesh) {
    const gl = this.gl;
    const interleaved = new Float32Array(mesh.vertexCount * 10);
    for (let i = 0; i < mesh.vertexCount; i++) {
      interleaved.set(mesh.positions.slice(i * 3, i * 3 + 3), i * 10);
      interleaved.set(mesh.normals.slice(i * 3, i * 3 + 3), i * 10 + 3);
      interleaved.set(mesh.colors.slice(i * 3, i * 3 + 3), i * 10 + 6);
      interleaved[i * 10 + 9] = mesh.glows[i];
    }
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, interleaved, gl.STATIC_DRAW);
    return { buffer, count: mesh.vertexCount };
  }

  resize(cssWidth, cssHeight, pixelRatio) {
    this.width = cssWidth;
    this.height = cssHeight;
    this.canvas.width = Math.round(cssWidth * pixelRatio);
    this.canvas.height = Math.round(cssHeight * pixelRatio);
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  snapCameraBehind(plane) {
    this.camera.heading = plane.heading;
    this.camera.pitch = plane.pitch;
  }

  updateCamera(plane, mode, dt, time) {
    const cam = this.camera;
    if (mode === 'cockpit') {
      const axes = aircraftAxes(plane.heading, plane.pitch, plane.roll);
      cam.position = {
        x: plane.x + axes.forward.x * 0.4 + axes.up.x * 1.25,
        y: plane.y + axes.forward.y * 0.4 + axes.up.y * 1.25,
        z: plane.z + axes.forward.z * 0.4 + axes.up.z * 1.25,
      };
      cam.target = {
        x: cam.position.x + axes.forward.x * 100,
        y: cam.position.y + axes.forward.y * 100,
        z: cam.position.z + axes.forward.z * 100,
      };
      cam.upHint = axes.up;
      cam.fov = 1.12;
      return;
    }
    if (mode === 'orbit') {
      const angle = time * 0.11 + 2.4;
      const radius = 40;
      cam.position = {
        x: plane.x + Math.sin(angle) * radius,
        y: plane.y + 12.5 + Math.sin(time * 0.23) * 2.5,
        z: plane.z + Math.cos(angle) * radius,
      };
      // Debrief screens sit on the right; shift the aim point so the courier
      // holds the left of frame beside the panel instead of behind it.
      const shift = this.orbitShift ?? 0;
      const rightX = Math.cos(angle);
      const rightZ = -Math.sin(angle);
      cam.target = {
        x: plane.x + rightX * shift,
        y: plane.y + 1.2,
        z: plane.z + rightZ * shift,
      };
      cam.upHint = { x: 0, y: 1, z: 0 };
      cam.fov = 1.0;
      return;
    }
    // Chase camera: heading lags the plane so turns sweep, pitch follows at
    // half rate so climbs do not throw the horizon out of frame.
    let headingDelta = plane.heading - cam.heading;
    while (headingDelta > Math.PI) headingDelta -= Math.PI * 2;
    while (headingDelta < -Math.PI) headingDelta += Math.PI * 2;
    const lag = mode === 'snap' ? 1 : Math.min(1, dt * 2.6);
    cam.heading += headingDelta * lag;
    cam.pitch += (plane.pitch * 0.55 - cam.pitch) * Math.min(1, dt * 3.2 + (mode === 'snap' ? 1 : 0));
    const distance = 21.5 + plane.speed * 0.042;
    const axes = aircraftAxes(cam.heading, cam.pitch, 0);
    const desired = {
      x: plane.x - axes.forward.x * distance,
      y: plane.y - axes.forward.y * distance + 6.8,
      z: plane.z - axes.forward.z * distance,
    };
    const groundFloor = Math.max(terrainHeight(desired.x, desired.z), 0) + 3.2;
    desired.y = Math.max(desired.y, groundFloor);
    if (mode === 'snap' || dt === 0) {
      cam.position = desired;
    } else {
      const blend = Math.min(1, dt * 5.5);
      cam.position.x += (desired.x - cam.position.x) * blend;
      cam.position.y += (desired.y - cam.position.y) * blend;
      cam.position.z += (desired.z - cam.position.z) * blend;
    }
    cam.target = {
      x: plane.x + axes.forward.x * 30,
      y: plane.y + 2.2 + axes.forward.y * 30,
      z: plane.z + axes.forward.z * 30,
    };
    cam.upHint = { x: 0, y: 1, z: 0 };
    cam.fov = 1.06 + Math.min(0.16, plane.speed / 620);
  }

  drawMesh(mesh, model, viewProj, options = {}) {
    const gl = this.gl;
    const { program, locations } = this.meshProgram;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
    const stride = 10 * 4;
    const bind = (name, size, offset) => {
      const location = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
    };
    bind('aPos', 3, 0);
    bind('aNormal', 3, 12);
    bind('aColor', 3, 24);
    bind('aGlow', 1, 36);
    gl.uniformMatrix4fv(locations.uMVP, false, mat4Multiply(viewProj, model));
    gl.uniformMatrix4fv(locations.uModel, false, model);
    gl.uniform3f(locations.uSunDir, SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z);
    gl.uniform3f(locations.uCamPos, this.camera.position.x, this.camera.position.y, this.camera.position.z);
    gl.uniform3f(locations.uFogColor, FOG_COLOR[0], FOG_COLOR[1], FOG_COLOR[2]);
    gl.uniform2f(locations.uFogRange, FOG_NEAR, FOG_FAR);
    const tint = options.tint ?? [1, 1, 1];
    gl.uniform3f(locations.uTint, tint[0], tint[1], tint[2]);
    gl.uniform1f(locations.uEmissive, options.emissive ?? 0);
    gl.uniform1f(locations.uAlpha, options.alpha ?? 1);
    gl.uniform1f(locations.uTime, options.time ?? 0);
    if ((options.alpha ?? 1) < 1) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, options.additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
    }
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    if ((options.alpha ?? 1) < 1) {
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
  }

  drawSky(view, time) {
    const gl = this.gl;
    const { program, locations } = this.skyProgram;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuffer);
    const location = gl.getAttribLocation(program, 'aCorner');
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    gl.uniform3f(locations.uCamForward, view.forward.x, view.forward.y, view.forward.z);
    gl.uniform3f(locations.uCamRight, view.right.x, view.right.y, view.right.z);
    gl.uniform3f(locations.uCamUp, view.up.x, view.up.y, view.up.z);
    gl.uniform3f(locations.uSunDir, SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z);
    gl.uniform1f(locations.uTanFov, Math.tan(this.camera.fov / 2));
    gl.uniform1f(locations.uAspect, this.width / this.height);
    gl.uniform1f(locations.uTime, time);
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
  }

  drawSprites(sprites, viewProj, view) {
    if (sprites.length === 0) return;
    const gl = this.gl;
    const data = new Float32Array(sprites.length * 6 * 11);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
    let offset = 0;
    for (const sprite of sprites) {
      for (const [cx, cy] of corners) {
        data[offset++] = sprite.x;
        data[offset++] = sprite.y;
        data[offset++] = sprite.z;
        data[offset++] = cx;
        data[offset++] = cy;
        data[offset++] = sprite.size;
        data[offset++] = sprite.color[0];
        data[offset++] = sprite.color[1];
        data[offset++] = sprite.color[2];
        data[offset++] = sprite.color[3];
        data[offset++] = sprite.seed ?? 1;
      }
    }
    const { program, locations } = this.spriteProgram;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    const stride = 11 * 4;
    const bind = (name, size, at) => {
      const location = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, at);
    };
    bind('aCenter', 3, 0);
    bind('aCorner', 2, 12);
    bind('aSize', 1, 20);
    bind('aColor', 4, 24);
    bind('aSeed', 1, 40);
    gl.uniformMatrix4fv(locations.uViewProj, false, viewProj);
    gl.uniform3f(locations.uCamRight, view.right.x, view.right.y, view.right.z);
    gl.uniform3f(locations.uCamUp, view.up.x, view.up.y, view.up.z);
    gl.uniform3f(locations.uCamPos, this.camera.position.x, this.camera.position.y, this.camera.position.z);
    gl.uniform3f(locations.uFogColor, FOG_COLOR[0], FOG_COLOR[1], FOG_COLOR[2]);
    gl.uniform2f(locations.uFogRange, FOG_NEAR, FOG_FAR);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, sprites.length * 6);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  // scene: { plane, objectives, objectiveIndex, crates, particles, time,
  //          cameraMode, windX, windZ }
  render(scene, dt) {
    const gl = this.gl;
    const { plane, time } = scene;
    this.orbitShift = scene.orbitShift ?? 0;
    this.updateCamera(plane, scene.cameraMode, dt, time);
    const view = mat4LookAt(this.camera.position, this.camera.target, this.camera.upHint);
    const projection = mat4Perspective(this.camera.fov, this.width / this.height, 0.6, 16000);
    const viewProj = mat4Multiply(projection, view.matrix);
    this.viewProj = viewProj;
    this.cameraBasis = view;

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clearColor(FOG_COLOR[0], FOG_COLOR[1], FOG_COLOR[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.drawSky(view, time);

    const identity = mat4Identity();
    this.drawMesh(this.sea, identity, viewProj, { time });
    this.drawMesh(this.terrain, identity, viewProj, { time });
    this.drawMesh(this.scenery, identity, viewProj, { time });

    this.drawObjectives(scene, viewProj);
    this.drawLighthouseBeams(scene, viewProj);

    for (const crate of scene.crates ?? []) {
      const model = mat4TranslationScale(crate.x, crate.y, crate.z, 1, 1, 1);
      this.drawMesh(this.crate, model, viewProj, { time });
    }

    if (scene.cameraMode !== 'cockpit') {
      const axes = aircraftAxes(plane.heading, plane.pitch, plane.roll);
      const back = { x: -axes.forward.x, y: -axes.forward.y, z: -axes.forward.z };
      const model = mat4FromBasis(plane, axes.right, axes.up, back, 1);
      this.drawMesh(this.plane, model, viewProj, { time });
      // Propeller: spin rate follows throttle and airspeed; at speed it is
      // mostly a translucent disc, which the sprite pass adds as a glow.
      this.propAngle += dt * (4 + plane.throttle * 55 + plane.speed * 0.35);
      const propOrigin = {
        x: plane.x + axes.forward.x * 3.62,
        y: plane.y + axes.forward.y * 3.62 + axes.up.y * 0.12,
        z: plane.z + axes.forward.z * 3.62,
      };
      const spin = this.propAngle;
      const propRight = {
        x: axes.right.x * Math.cos(spin) + axes.up.x * Math.sin(spin),
        y: axes.right.y * Math.cos(spin) + axes.up.y * Math.sin(spin),
        z: axes.right.z * Math.cos(spin) + axes.up.z * Math.sin(spin),
      };
      const propUp = {
        x: -axes.right.x * Math.sin(spin) + axes.up.x * Math.cos(spin),
        y: -axes.right.y * Math.sin(spin) + axes.up.y * Math.cos(spin),
        z: -axes.right.z * Math.sin(spin) + axes.up.z * Math.cos(spin),
      };
      const propModel = mat4FromBasis(propOrigin, propRight, propUp, back, 1);
      this.drawMesh(this.propeller, propModel, viewProj, { time });
    }

    // Clouds first (far, soft), then particles and nav-light glows.
    const cloudSprites = [];
    for (const cloud of this.clouds) {
      const driftX = ((cloud.x + time * (scene.windX ?? 0) * 0.6 + 5200) % 10400) - 5200;
      const warm = cloud.warmth;
      const color = cloud.fogBank
        ? [0.92, 0.66, 0.58, 0.16]
        : [0.74 + warm * 0.36, 0.50 + warm * 0.28, 0.52 + warm * 0.16, 0.34];
      cloudSprites.push({
        x: driftX, y: cloud.y, z: cloud.z, size: cloud.size, color, seed: cloud.seed,
      });
    }
    cloudSprites.sort((a, b) => {
      const da = (a.x - this.camera.position.x) ** 2 + (a.z - this.camera.position.z) ** 2;
      const db = (b.x - this.camera.position.x) ** 2 + (b.z - this.camera.position.z) ** 2;
      return db - da;
    });
    this.drawSprites(cloudSprites, viewProj, view);
    this.drawSprites(scene.particles ?? [], viewProj, view);
    if (scene.cameraMode !== 'cockpit') {
      this.drawSprites(this.navLightSprites(plane, time), viewProj, view);
    }
  }

  navLightSprites(plane, time) {
    const axes = aircraftAxes(plane.heading, plane.pitch, plane.roll);
    const at = (right, up, back) => ({
      x: plane.x + axes.right.x * right + axes.up.x * up - axes.forward.x * back,
      y: plane.y + axes.right.y * right + axes.up.y * up - axes.forward.y * back,
      z: plane.z + axes.right.z * right + axes.up.z * up - axes.forward.z * back,
    });
    const strobe = (time % 1.1) < 0.07 ? 0.95 : 0.12;
    return [
      { ...at(-5.7, 1.42, -0.4), size: 0.72, color: [1, 0.16, 0.12, 0.8], seed: 3 },
      { ...at(5.7, 1.42, -0.4), size: 0.72, color: [0.2, 1, 0.45, 0.8], seed: 5 },
      { ...at(0, 0.7, 4.5), size: 0.65, color: [1, 1, 1, strobe], seed: 7 },
      { ...at(0, 0.12, -3.7), size: 1.5, color: [1, 0.85, 0.6, 0.2 + plane.throttle * 0.14], seed: 9 },
    ];
  }

  drawObjectives(scene, viewProj) {
    const objectives = scene.objectives ?? [];
    objectives.forEach((objective, index) => {
      const isNext = index === scene.objectiveIndex;
      const isDone = objective.done;
      if (objective.type === 'ring') {
        const previous = index === 0
          ? { x: RUNWAY.centerX, y: 260, z: RUNWAY.centerZ }
          : objectives[index - 1];
        const normal = normalize3({
          x: objective.x - previous.x,
          y: (objective.y - previous.y) * 0.4,
          z: objective.z - previous.z,
        });
        const right = normalize3(cross3({ x: 0, y: 1, z: 0 }, normal));
        const up = cross3(normal, right);
        const pulse = isNext ? 1 + Math.sin(scene.time * 4.2) * 0.045 : 1;
        const model = mat4FromBasis(objective, right, up, normal, objective.radius * pulse);
        const tint = isDone
          ? [0.25, 0.75, 0.4]
          : isNext
            ? [1.3, 0.64, 0.15]
            : [0.2, 0.75, 0.85];
        this.drawMesh(this.ring, model, viewProj, {
          tint, emissive: 1, alpha: isDone ? 0.35 : 0.98, time: scene.time,
        });
        if (isNext) this.drawObjectivePillar(objective, viewProj, scene.time, [1.25, 0.62, 0.16]);
      } else if (objective.type === 'drop' || objective.type === 'gate') {
        if (isDone) return;
        const groundY = objective.type === 'drop' ? objective.y + 2 : Math.max(terrainHeight(objective.x, objective.z), 0) + 3;
        const flat = mat4FromBasis(
          { x: objective.x, y: groundY, z: objective.z },
          { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 },
          objective.radius,
        );
        const tint = isNext ? [1.25, 0.62, 0.16] : [0.22, 0.72, 0.78];
        this.drawMesh(this.groundRing, flat, viewProj, {
          tint, emissive: 1, alpha: isNext ? 0.92 : 0.5, time: scene.time,
        });
        if (isNext) {
          this.drawObjectivePillar(
            { x: objective.x, y: groundY + 330, z: objective.z },
            viewProj, scene.time, [1.25, 0.62, 0.16],
          );
        }
      } else if (objective.type === 'land' && isNext) {
        this.drawObjectivePillar(
          { x: RUNWAY.centerX, y: RUNWAY.elevation + 330, z: RUNWAY.centerZ - RUNWAY.length / 2 },
          viewProj, scene.time, [0.3, 1.1, 0.55],
        );
      }
    });
  }

  drawObjectivePillar(top, viewProj, time, tint) {
    const height = Math.max(60, top.y);
    const model = mat4TranslationScale(top.x, top.y, top.z, 5.2, height, 5.2);
    const shimmer = 0.052 + Math.sin(time * 3.1) * 0.016;
    this.drawMesh(this.beam, model, viewProj, {
      tint, emissive: 1, alpha: shimmer, additive: true, time,
    });
  }

  drawLighthouseBeams(scene, viewProj) {
    LIGHTHOUSES.forEach((light, index) => {
      const lampY = light.lampY ?? Math.max(terrainHeight(light.x, light.z), 2) + 46;
      const angle = scene.time * 0.42 + index * 1.7;
      for (const flip of [0, Math.PI]) {
        const dir = {
          x: Math.sin(angle + flip),
          y: -0.055,
          z: Math.cos(angle + flip),
        };
        const right = normalize3(cross3({ x: 0, y: 1, z: 0 }, dir));
        const up = cross3(dir, right);
        // Beam mesh opens toward -y; aim -y along dir by passing up = -dir
        // scaled by beam length, with the cone radius in right/back.
        const length = 620;
        const model = mat4Identity();
        model[0] = right.x * 21; model[1] = right.y * 21; model[2] = right.z * 21;
        model[4] = -dir.x * length; model[5] = -dir.y * length; model[6] = -dir.z * length;
        model[8] = up.x * 21; model[9] = up.y * 21; model[10] = up.z * 21;
        model[12] = light.x; model[13] = lampY; model[14] = light.z;
        this.drawMesh(this.beam, model, viewProj, {
          tint: [1.25, 0.98, 0.55], emissive: 1, alpha: 0.10, additive: true, time: scene.time,
        });
      }
    });
  }

  // World point to CSS pixels, for the HUD objective marker.
  project(x, y, z) {
    const m = this.viewProj;
    const clipX = m[0] * x + m[4] * y + m[8] * z + m[12];
    const clipY = m[1] * x + m[5] * y + m[9] * z + m[13];
    const clipW = m[3] * x + m[7] * y + m[11] * z + m[15];
    const dx = x - this.camera.position.x;
    const dy = y - this.camera.position.y;
    const dz = z - this.camera.position.z;
    const distance = Math.hypot(dx, dy, dz);
    if (clipW <= 0.1) return { x: this.width / 2, y: this.height / 2, behind: true, distance };
    return {
      x: (clipX / clipW * 0.5 + 0.5) * this.width,
      y: (0.5 - clipY / clipW * 0.5) * this.height,
      behind: false,
      distance,
    };
  }
}

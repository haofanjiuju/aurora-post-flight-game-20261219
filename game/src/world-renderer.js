// world-renderer.js — painting the Skerra fjords on a 2D canvas.
//
// A small software-3D pipeline: a perspective camera (chase / cockpit /
// orbit), the deterministic heightfield from terrain.js drawn as a
// painter-sorted mesh with moonlight shading and distance fog, then the
// lit things a night pilot actually steers by — runway edge lights, gate
// rings, village windows, flares. Aurora ribbons and stars live on the
// celestial sphere so they swing correctly when you bank.

import { clamp, lerp } from './flight-physics.js';
import { RUNWAY, PLACES, terrainHeight, scatterInCell, fbm } from './terrain.js';

const TAU = Math.PI * 2;
const FOG = [22, 52, 74]; // rgb the world melts into at distance

function mixColor(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}
function css(c, alpha = 1) {
  return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${alpha})`;
}
function shade(c, f) {
  return [clamp(c[0] * f, 0, 255), clamp(c[1] * f, 0, 255), clamp(c[2] * f, 0, 255)];
}

export class WorldRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = canvas.width;
    this.height = canvas.height;
    this.heightCache = new Map();
    this.camera = null;
    this.stars = [];
    for (let i = 0; i < 260; i++) {
      const s = scatterInCell(i * 17, i * 29, 9);
      this.stars.push({ azimuth: s.u * TAU, elevation: 0.06 + s.v * 1.25, size: 0.6 + s.w * 1.7, tw: s.w * TAU });
    }
    this.clouds = [];
    for (let i = 0; i < 26; i++) {
      const s = scatterInCell(i * 41, i * 13, 4);
      this.clouds.push({
        x: (s.u - 0.5) * 9000, z: (s.v - 0.5) * 9000, y: 430 + s.w * 260,
        r: 260 + s.u * 420, drift: 2 + s.v * 3,
      });
    }
  }

  cachedHeight(x, z) {
    const key = `${Math.round(x)},${Math.round(z)}`;
    let h = this.heightCache.get(key);
    if (h === undefined) {
      if (this.heightCache.size > 60000) this.heightCache.clear();
      h = terrainHeight(x, z);
      this.heightCache.set(key, h);
    }
    return h;
  }

  /** Build a camera. view: 'chase' | 'cockpit' | 'orbit'. */
  makeCamera(plane, view, time = 0) {
    let pos, heading, pitch, roll;
    if (view === 'cockpit') {
      heading = plane.heading; pitch = plane.pitch; roll = plane.roll;
      pos = {
        x: plane.x + Math.sin(heading) * 1.5,
        y: plane.y + 2.4,
        z: plane.z + Math.cos(heading) * 1.5,
      };
    } else if (view === 'orbit') {
      const a = time * 0.05 + 2.4;
      pos = { x: plane.x + Math.sin(a) * 150, y: plane.y + 34, z: plane.z + Math.cos(a) * 150 };
      heading = Math.atan2(plane.x - pos.x, plane.z - pos.z);
      pitch = -0.10; roll = 0;
    } else { // chase: behind and above, horizon kept honest but calm
      heading = plane.heading;
      pitch = plane.pitch * 0.52 - 0.075;
      roll = plane.roll * 0.52;
      const back = 52, up = 15;
      pos = {
        x: plane.x - Math.sin(heading) * back,
        y: plane.y + up - Math.sin(plane.pitch) * back * 0.55,
        z: plane.z - Math.cos(heading) * back,
      };
    }
    const fwd = {
      x: Math.sin(heading) * Math.cos(pitch),
      y: Math.sin(pitch),
      z: Math.cos(heading) * Math.cos(pitch),
    };
    let right = { x: Math.cos(heading), y: 0, z: -Math.sin(heading) };
    let up = {
      x: fwd.y * right.z - fwd.z * right.y,
      y: fwd.z * right.x - fwd.x * right.z,
      z: fwd.x * right.y - fwd.y * right.x,
    };
    // up = cross(fwd, right) points skyward for a level camera; roll both.
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const rolledRight = {
      x: right.x * cr - up.x * sr, y: right.y * cr - up.y * sr, z: right.z * cr - up.z * sr,
    };
    const rolledUp = {
      x: right.x * sr + up.x * cr, y: right.y * sr + up.y * cr, z: right.z * sr + up.z * cr,
    };
    right = rolledRight; up = rolledUp;
    this.camera = {
      pos, heading, pitch, roll, fwd, right, up,
      focal: this.height * 0.92, cx: this.width / 2, cy: this.height * 0.52,
    };
    return this.camera;
  }

  /** Project a world point. Returns {x, y, depth} or null when behind. */
  project(p) {
    const c = this.camera;
    const dx = p.x - c.pos.x, dy = p.y - c.pos.y, dz = p.z - c.pos.z;
    const cz = dx * c.fwd.x + dy * c.fwd.y + dz * c.fwd.z;
    if (cz < 2.5) return null;
    const cx = dx * c.right.x + dy * c.right.y + dz * c.right.z;
    const cy = dx * c.up.x + dy * c.up.y + dz * c.up.z;
    return { x: c.cx + (c.focal * cx) / cz, y: c.cy - (c.focal * cy) / cz, depth: cz };
  }

  /** Project a direction on the celestial sphere (stars, moon). */
  projectDirection(azimuth, elevation) {
    const c = this.camera;
    const dir = {
      x: Math.sin(azimuth) * Math.cos(elevation),
      y: Math.sin(elevation),
      z: Math.cos(azimuth) * Math.cos(elevation),
    };
    const cz = dir.x * c.fwd.x + dir.y * c.fwd.y + dir.z * c.fwd.z;
    if (cz < 0.08) return null;
    const cx = dir.x * c.right.x + dir.y * c.right.y + dir.z * c.right.z;
    const cy = dir.x * c.up.x + dir.y * c.up.y + dir.z * c.up.z;
    return { x: c.cx + (c.focal * cx) / cz, y: c.cy - (c.focal * cy) / cz };
  }

  fogged(color, depth) {
    const t = clamp((depth - 700) / 3400, 0, 0.88);
    return mixColor(color, FOG, t);
  }

  // ------------------------------------------------------------------ sky
  drawSky(time) {
    const { ctx, width: W, height: H } = this;
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#040b1e');
    grad.addColorStop(0.38, '#0a2140');
    grad.addColorStop(0.62, '#123a56');
    grad.addColorStop(0.78, '#1d5a6b');
    grad.addColorStop(1, '#275f6e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Stars.
    for (const star of this.stars) {
      const p = this.projectDirection(star.azimuth, star.elevation);
      if (!p || p.x < -4 || p.x > W + 4 || p.y < -4 || p.y > H * 0.8) continue;
      const tw = 0.55 + 0.45 * Math.sin(time * 1.7 + star.tw);
      ctx.fillStyle = `rgba(220,236,255,${0.75 * tw})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, star.size, 0, TAU);
      ctx.fill();
    }

    this.drawAurora(time, 0.55, 1.0);
    this.drawAurora(time * 0.7 + 40, 1.15, 0.55);

    // Moon with a halo, fixed over the north-east shoulder.
    const moon = this.projectDirection(0.72, 0.62);
    if (moon) {
      const halo = ctx.createRadialGradient(moon.x, moon.y, 4, moon.x, moon.y, 130);
      halo.addColorStop(0, 'rgba(226,240,255,0.5)');
      halo.addColorStop(0.25, 'rgba(180,214,255,0.16)');
      halo.addColorStop(1, 'rgba(180,214,255,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(moon.x - 130, moon.y - 130, 260, 260);
      ctx.fillStyle = '#eef5ff';
      ctx.beginPath(); ctx.arc(moon.x, moon.y, 21, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(190,208,232,0.55)';
      ctx.beginPath(); ctx.arc(moon.x - 7, moon.y + 4, 4.5, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(moon.x + 6, moon.y - 7, 3.2, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(moon.x + 9, moon.y + 8, 2.4, 0, TAU); ctx.fill();
    }
  }

  drawAurora(time, phase, strength) {
    const { ctx, width: W, height: H } = this;
    const cam = this.camera;
    const steps = 46;
    const top = [], bottom = [];
    for (let i = 0; i <= steps; i++) {
      const sx = (i / steps) * (W + 240) - 120;
      const azimuth = cam.heading + (sx - cam.cx) / cam.focal;
      // The curtain hangs over the northern sky; fade it when looking south.
      const northness = clamp(Math.cos(azimuth) * 0.5 + 0.72, 0, 1);
      const wave = Math.sin(azimuth * 2.6 + time * 0.16 + phase * 5) * 0.5
        + Math.sin(azimuth * 5.3 - time * 0.11 + phase) * 0.3;
      const baseY = H * (0.30 + phase * 0.05) + wave * H * 0.085 - cam.pitch * H * 0.8;
      const heightPx = H * (0.34 + 0.10 * Math.sin(azimuth * 3.1 + time * 0.07 + phase)) * strength;
      top.push({ x: sx, y: baseY - heightPx, a: northness });
      bottom.push({ x: sx, y: baseY, a: northness });
    }
    const grad = ctx.createLinearGradient(0, H * 0.02, 0, H * 0.42);
    grad.addColorStop(0, 'rgba(150,90,255,0)');
    grad.addColorStop(0.35, `rgba(90,230,190,${0.20 * strength})`);
    grad.addColorStop(0.78, `rgba(70,255,170,${0.34 * strength})`);
    grad.addColorStop(1, 'rgba(120,255,200,0)');
    ctx.beginPath();
    ctx.moveTo(top[0].x, top[0].y);
    for (const p of top) ctx.lineTo(p.x, p.y);
    for (let i = steps; i >= 0; i--) ctx.lineTo(bottom[i].x, bottom[i].y);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    // Vertical rays shimmering inside the curtain.
    ctx.save();
    ctx.clip();
    for (let i = 0; i <= steps; i++) {
      const ray = 0.5 + 0.5 * Math.sin(i * 2.7 + time * 0.9 + phase * 9);
      ctx.strokeStyle = `rgba(170,255,215,${0.055 * ray * strength * bottom[i].a})`;
      ctx.lineWidth = 13;
      ctx.beginPath();
      ctx.moveTo(bottom[i].x, bottom[i].y);
      ctx.lineTo(top[i].x + 16, top[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Far ridge silhouettes beyond the mesh, two depths of blue. */
  drawFarRidges() {
    const { ctx, width: W, height: H } = this;
    const cam = this.camera;
    const layers = [
      { base: 0.555, amp: 0.21, color: 'rgba(44,84,118,0.85)', seed: 3.1, freq: 3.1 },
      { base: 0.595, amp: 0.15, color: 'rgba(28,60,92,0.95)', seed: 8.7, freq: 4.6 },
    ];
    for (const layer of layers) {
      ctx.beginPath();
      ctx.moveTo(-20, H);
      for (let sx = -20; sx <= W + 20; sx += 26) {
        const azimuth = cam.heading + (sx - cam.cx) / cam.focal;
        const n = fbm(Math.cos(azimuth) * layer.freq + layer.seed, Math.sin(azimuth) * layer.freq - layer.seed, 3);
        const ridge = Math.pow(clamp(0.55 + n * 0.75, 0, 1), 1.6);
        const y = H * layer.base - ridge * H * layer.amp - cam.pitch * H * 0.86
          + Math.sin(cam.roll) * (sx - cam.cx) * 0.9;
        ctx.lineTo(sx, y);
      }
      ctx.lineTo(W + 20, H);
      ctx.closePath();
      ctx.fillStyle = layer.color;
      ctx.fill();
    }
  }

  // -------------------------------------------------------------- terrain
  terrainColor(h, slope, shadeF, cellHash) {
    let base;
    if (h < 0.4) base = [16, 66, 96]; // fjord water
    else if (h < 5) base = [86, 108, 124]; // shingle shore
    else if (h < 34) base = slope > 0.55 ? [66, 82, 100] : [34, 82, 66]; // pine forest
    else if (h < 105) base = slope > 0.7 ? [74, 90, 114] : [56, 98, 88];
    else if (h < 185) base = slope > 0.85 ? [88, 106, 134] : [134, 162, 194]; // snowfields
    else base = [178, 204, 232]; // high snow
    const jitter = h < 0.4 ? 0.88 + cellHash * 0.3 : 0.97 + cellHash * 0.06;
    return shade(base, shadeF * jitter);
  }

  drawTerrain() {
    const { ctx } = this;
    const cam = this.camera;
    const CELL = 56, N = 72;
    const originX = Math.round(cam.pos.x / CELL) * CELL - (N / 2) * CELL;
    const originZ = Math.round(cam.pos.z / CELL) * CELL - (N / 2) * CELL;

    // Project the vertex grid once.
    const verts = new Array((N + 1) * (N + 1));
    const heights = new Float32Array((N + 1) * (N + 1));
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const x = originX + i * CELL, z = originZ + j * CELL;
        const h = this.cachedHeight(x, z);
        heights[j * (N + 1) + i] = h;
        verts[j * (N + 1) + i] = this.project({ x, y: Math.max(h, 0), z });
      }
    }

    const quads = [];
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = verts[j * (N + 1) + i], b = verts[j * (N + 1) + i + 1];
        const c = verts[(j + 1) * (N + 1) + i + 1], d = verts[(j + 1) * (N + 1) + i];
        if (!a || !b || !c || !d) continue;
        const depth = (a.depth + b.depth + c.depth + d.depth) / 4;
        if (depth > 4600) continue;
        const hA = heights[j * (N + 1) + i], hB = heights[j * (N + 1) + i + 1];
        const hC = heights[(j + 1) * (N + 1) + i + 1], hD = heights[(j + 1) * (N + 1) + i];
        const h = (hA + hB + hC + hD) / 4;
        const slope = Math.hypot(hB - hA, hD - hA) / CELL;
        // Moonlight from the north-east: east and north faces catch it.
        const gradX = (hB + hC - hA - hD) / (2 * CELL);
        const gradZ = (hD + hC - hA - hB) / (2 * CELL);
        const shadeF = clamp(1.02 + gradX * 0.85 + gradZ * 0.5, 0.5, 1.55);
        const cellHash = scatterInCell(
          Math.round((originX + i * CELL) / CELL), Math.round((originZ + j * CELL) / CELL), 2,
        ).w;
        quads.push({ a, b, c, d, depth, h, slope, shadeF, cellHash });
      }
    }
    quads.sort((p, q) => q.depth - p.depth);
    for (const q of quads) {
      const color = this.fogged(this.terrainColor(q.h, q.slope, q.shadeF, q.cellHash), q.depth);
      ctx.fillStyle = css(color);
      ctx.beginPath();
      ctx.moveTo(q.a.x, q.a.y);
      ctx.lineTo(q.b.x, q.b.y);
      ctx.lineTo(q.c.x, q.c.y);
      ctx.lineTo(q.d.x, q.d.y);
      ctx.closePath();
      ctx.fill();
      // Aurora sheen: sparse glitter strokes on the water.
      if (q.h < 0.4 && q.cellHash > 0.55 && q.depth < 3000) {
        ctx.strokeStyle = `rgba(130,255,205,${0.26 * (1 - q.depth / 3000)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(lerp(q.a.x, q.d.x, 0.3), lerp(q.a.y, q.d.y, 0.3));
        ctx.lineTo(lerp(q.b.x, q.c.x, 0.7), lerp(q.b.y, q.c.y, 0.7));
        ctx.stroke();
      }
    }
  }

  // ------------------------------------------------------- ground details
  drawPinesAndRocks(time) {
    const { ctx } = this;
    const cam = this.camera;
    const CELL = 96, RADIUS = 1750;
    const minI = Math.floor((cam.pos.x - RADIUS) / CELL), maxI = Math.ceil((cam.pos.x + RADIUS) / CELL);
    const minJ = Math.floor((cam.pos.z - RADIUS) / CELL), maxJ = Math.ceil((cam.pos.z + RADIUS) / CELL);
    const items = [];
    for (let j = minJ; j <= maxJ; j++) {
      for (let i = minI; i <= maxI; i++) {
        const s = scatterInCell(i, j, 6);
        if (s.u > 0.62) continue;
        const x = i * CELL + s.v * CELL, z = j * CELL + s.w * CELL;
        if (Math.hypot(x - cam.pos.x, z - cam.pos.z) > RADIUS) continue;
        const h = this.cachedHeight(x, z);
        if (h < 4 || h > 120) continue;
        if (Math.abs(x) < 90 && z > RUNWAY.zMin - 160 && z < RUNWAY.zMax + 160) continue; // keep the strip clear
        const base = this.project({ x, y: h, z });
        if (!base) continue;
        items.push({ base, h, size: 11 + s.u * 15, sway: Math.sin(time * 0.8 + s.w * 9) * 0.6 });
      }
    }
    items.sort((p, q) => q.base.depth - p.base.depth);
    for (const tree of items) {
      const px = (this.camera.focal * tree.size) / tree.base.depth;
      if (px < 2.2) continue;
      const { x, y } = tree.base;
      const fogT = clamp((tree.base.depth - 600) / 2400, 0, 0.8);
      const green = css(mixColor([16, 46, 38], FOG, fogT));
      ctx.fillStyle = green;
      for (let tier = 0; tier < 3; tier++) {
        const w = px * (0.62 - tier * 0.16);
        const ty = y - px * (0.28 + tier * 0.30);
        ctx.beginPath();
        ctx.moveTo(x - w, ty);
        ctx.lineTo(x + tree.sway + px * 0.05, ty - px * 0.46);
        ctx.lineTo(x + w, ty);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = `rgba(210,230,250,${0.5 * (1 - fogT)})`;
      ctx.beginPath();
      ctx.arc(x + tree.sway, y - px * 1.16, Math.max(1, px * 0.07), 0, TAU);
      ctx.fill();
    }
  }

  drawBox(cx, cz, baseY, w, d, h, rotY, wallColor, roofColor) {
    const { ctx } = this;
    const cos = Math.cos(rotY), sin = Math.sin(rotY);
    const corner = (lx, lz, ly) => ({
      x: cx + lx * cos - lz * sin, y: baseY + ly, z: cz + lx * sin + lz * cos,
    });
    const b = [corner(-w, -d, 0), corner(w, -d, 0), corner(w, d, 0), corner(-w, d, 0)];
    const t = [corner(-w, -d, h), corner(w, -d, h), corner(w, d, h), corner(-w, d, h)];
    const pb = b.map((p) => this.project(p));
    const pt = t.map((p) => this.project(p));
    if (pb.some((p) => !p) || pt.some((p) => !p)) return null;
    const depth = pb.reduce((s, p) => s + p.depth, 0) / 4;
    const faces = [
      { pts: [pb[0], pb[1], pt[1], pt[0]], shadeF: 0.8 },
      { pts: [pb[1], pb[2], pt[2], pt[1]], shadeF: 1.0 },
      { pts: [pb[2], pb[3], pt[3], pt[2]], shadeF: 0.62 },
      { pts: [pb[3], pb[0], pt[0], pt[3]], shadeF: 0.9 },
    ];
    // Only faces whose outward side we can see: screen-space winding.
    for (const face of faces) {
      const [p0, p1, p2] = face.pts;
      const winding = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
      if (winding > 0) continue;
      ctx.fillStyle = css(this.fogged(shade(wallColor, face.shadeF), depth));
      ctx.beginPath();
      ctx.moveTo(face.pts[0].x, face.pts[0].y);
      for (let k = 1; k < 4; k++) ctx.lineTo(face.pts[k].x, face.pts[k].y);
      ctx.closePath();
      ctx.fill();
    }
    // Roof slab.
    ctx.fillStyle = css(this.fogged(roofColor, depth));
    ctx.beginPath();
    ctx.moveTo(pt[0].x, pt[0].y);
    for (let k = 1; k < 4; k++) ctx.lineTo(pt[k].x, pt[k].y);
    ctx.closePath();
    ctx.fill();
    return { depth, top: pt, base: pb };
  }

  drawVillages(time) {
    const { ctx } = this;
    for (const place of PLACES) {
      if (place.kind !== 'village' && place.kind !== 'airfield') continue;
      const centreDist = Math.hypot(place.x - this.camera.pos.x, place.z - this.camera.pos.z);
      if (centreDist > 4200) continue;
      const houses = place.kind === 'airfield' ? 5 : 15;
      const drawn = [];
      for (let i = 0; i < houses; i++) {
        const s = scatterInCell(i * 7 + place.x, i * 11 + place.z, 12);
        const angle = s.u * TAU;
        const radius = place.kind === 'airfield' ? 90 + s.v * 90 : 30 + s.v * 190;
        const x = place.x + Math.cos(angle) * radius + (place.kind === 'airfield' ? 70 : 0);
        const z = place.z + Math.sin(angle) * radius * 0.8;
        const groundY = Math.max(this.cachedHeight(x, z), 2);
        const wall = i % 3 === 0 ? [176, 82, 62] : i % 3 === 1 ? [222, 202, 170] : [118, 146, 172];
        const box = this.drawBox(
          x, z, groundY, 9 + s.w * 6, 8 + s.u * 5, 7 + s.v * 4.5,
          s.w * TAU, wall, i % 2 ? [122, 52, 40] : [58, 66, 84],
        );
        if (box) drawn.push({ box, seed: s });
      }
      // Warm windows: the reason the village reads at a glance.
      for (const { box, seed } of drawn) {
        if (box.depth > 2600) continue;
        const cx = (box.base[0].x + box.base[2].x) / 2;
        const cy = (box.base[0].y + box.top[0].y) / 2;
        const size = clamp((this.camera.focal * 5.2) / box.depth, 2.2, 11);
        const flicker = 0.82 + 0.18 * Math.sin(time * 2.3 + seed.u * 40);
        ctx.fillStyle = `rgba(255,196,96,${0.92 * flicker})`;
        ctx.fillRect(cx - size * 1.7, cy - size * 0.5, size, size * 1.15);
        ctx.fillRect(cx + size * 0.8, cy - size * 0.5, size, size * 1.15);
        const glow = ctx.createRadialGradient(cx, cy, 1, cx, cy, size * 6);
        glow.addColorStop(0, 'rgba(255,190,90,0.20)');
        glow.addColorStop(1, 'rgba(255,190,90,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(cx - size * 6, cy - size * 6, size * 12, size * 12);
      }
    }
  }

  drawLighthouse(time) {
    const { ctx } = this;
    const place = PLACES.find((p) => p.kind === 'lighthouse');
    const groundY = Math.max(this.cachedHeight(place.x, place.z), 3);
    const base = this.project({ x: place.x, y: groundY, z: place.z });
    const top = this.project({ x: place.x, y: groundY + 34, z: place.z });
    if (!base || !top || base.depth > 5200) return;
    const w = clamp((this.camera.focal * 5) / base.depth, 1.5, 26);
    // Striped tower as stacked bands.
    for (let i = 0; i < 5; i++) {
      const y0 = lerp(base.y, top.y, i / 5), y1 = lerp(base.y, top.y, (i + 1) / 5);
      const w0 = w * (1 - i * 0.09), w1 = w * (1 - (i + 1) * 0.09);
      ctx.fillStyle = i % 2 ? '#c8452c' : '#e8eef4';
      ctx.beginPath();
      ctx.moveTo(base.x - w0, y0); ctx.lineTo(base.x + w0, y0);
      ctx.lineTo(base.x + w1, y1); ctx.lineTo(base.x - w1, y1);
      ctx.closePath(); ctx.fill();
    }
    // Rotating beam.
    const sweep = Math.sin(time * 0.55);
    const beamLen = clamp(this.camera.focal * 0.55, 60, 520);
    const grad = ctx.createLinearGradient(top.x, top.y, top.x + sweep * beamLen, top.y + beamLen * 0.10);
    grad.addColorStop(0, 'rgba(255,240,190,0.34)');
    grad.addColorStop(1, 'rgba(255,240,190,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(top.x + sweep * beamLen, top.y + beamLen * 0.02);
    ctx.lineTo(top.x + sweep * beamLen, top.y + beamLen * 0.20);
    ctx.closePath(); ctx.fill();
    const lampGlow = ctx.createRadialGradient(top.x, top.y, 1, top.x, top.y, w * 4);
    lampGlow.addColorStop(0, 'rgba(255,244,200,0.95)');
    lampGlow.addColorStop(1, 'rgba(255,244,200,0)');
    ctx.fillStyle = lampGlow;
    ctx.fillRect(top.x - w * 4, top.y - w * 4, w * 8, w * 8);
  }

  // --------------------------------------------------------------- runway
  drawRunway(time, plane) {
    const { ctx } = this;
    const y = RUNWAY.elevation + 0.35;
    const segments = 14;
    for (let i = 0; i < segments; i++) {
      const z0 = lerp(RUNWAY.zMin, RUNWAY.zMax, i / segments);
      const z1 = lerp(RUNWAY.zMin, RUNWAY.zMax, (i + 1) / segments);
      const corners = [
        { x: -RUNWAY.halfWidth, y, z: z0 }, { x: RUNWAY.halfWidth, y, z: z0 },
        { x: RUNWAY.halfWidth, y, z: z1 }, { x: -RUNWAY.halfWidth, y, z: z1 },
      ].map((p) => this.project(p));
      if (corners.some((p) => !p)) continue;
      const depth = corners[0].depth;
      ctx.fillStyle = css(this.fogged([26, 32, 44], depth));
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      for (let k = 1; k < 4; k++) ctx.lineTo(corners[k].x, corners[k].y);
      ctx.closePath(); ctx.fill();
    }
    // Centreline dashes, threshold bars, edge lights.
    const dash = (x0, z0, x1, z1, color, widthM = 0.9) => {
      const a = this.project({ x: x0, y: y + 0.1, z: z0 });
      const b = this.project({ x: x1, y: y + 0.1, z: z1 });
      if (!a || !b) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = clamp((this.camera.focal * widthM) / a.depth, 0.7, 9);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    };
    for (let z = RUNWAY.zMin + 40; z < RUNWAY.zMax - 30; z += 62) {
      dash(0, z, 0, z + 30, 'rgba(235,242,250,0.9)', 1.1);
    }
    for (const zEnd of [RUNWAY.zMin + 14, RUNWAY.zMax - 14]) {
      for (let i = -3; i <= 3; i++) {
        if (i === 0) continue;
        dash(i * 4.6, zEnd - 9, i * 4.6, zEnd + 9, 'rgba(235,242,250,0.95)', 2.2);
      }
    }
    const lightDot = (x, z, color, rM = 0.85) => {
      const p = this.project({ x, y: y + 0.8, z });
      if (!p || p.depth > 4200) return;
      const r = clamp((this.camera.focal * rM) / p.depth, 1.1, 6.5);
      const glow = ctx.createRadialGradient(p.x, p.y, 0.4, p.x, p.y, r * 4.2);
      glow.addColorStop(0, color);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(p.x - r * 4.2, p.y - r * 4.2, r * 8.4, r * 8.4);
      ctx.fillStyle = '#fff8e6';
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.55, 0, TAU); ctx.fill();
    };
    for (let z = RUNWAY.zMin; z <= RUNWAY.zMax; z += 58) {
      lightDot(-RUNWAY.halfWidth - 2.5, z, 'rgba(255,205,110,0.75)');
      lightDot(RUNWAY.halfWidth + 2.5, z, 'rgba(255,205,110,0.75)');
    }
    for (let x = -RUNWAY.halfWidth; x <= RUNWAY.halfWidth; x += 6.3) {
      lightDot(x, RUNWAY.zMin - 3, 'rgba(80,255,150,0.85)', 1.0); // green threshold
      lightDot(x, RUNWAY.zMax + 3, 'rgba(255,80,70,0.85)', 1.0); // red far end
    }
    // Approach light ladders reaching out over the water at both ends.
    for (const dir of [-1, 1]) {
      for (let i = 1; i <= 6; i++) {
        const z = (dir < 0 ? RUNWAY.zMin : RUNWAY.zMax) + dir * i * 52;
        const flash = Math.sin(time * 4 - i * 0.9) > 0.55;
        lightDot(0, z, flash ? 'rgba(255,255,255,0.95)' : 'rgba(200,225,255,0.55)', 1.15);
      }
    }
    // PAPI: two white, two red when you are on the glide.
    if (plane && !plane.onGround) {
      const distToThreshold = Math.max(1, RUNWAY.zMin - plane.z);
      const glide = Math.atan2(plane.y - RUNWAY.elevation, distToThreshold);
      const whites = glide > 0.085 ? 4 : glide > 0.062 ? 3 : glide > 0.045 ? 2 : glide > 0.03 ? 1 : 0;
      for (let i = 0; i < 4; i++) {
        lightDot(-RUNWAY.halfWidth - 9 - i * 3.4, RUNWAY.zMin + 130,
          i < whites ? 'rgba(255,255,255,0.9)' : 'rgba(255,70,60,0.9)', 1.0);
      }
    }
    // Hangar + beacon by the apron.
    this.drawBox(92, -150, RUNWAY.elevation, 16, 12, 9, 0.12, [104, 72, 58], [40, 46, 60]);
    this.drawBox(98, 30, RUNWAY.elevation, 11, 9, 7, -0.2, [150, 158, 166], [46, 54, 68]);
    const beaconBase = this.project({ x: 56, y: RUNWAY.elevation, z: 150 });
    const beaconTop = this.project({ x: 56, y: RUNWAY.elevation + 17, z: 150 });
    if (beaconBase && beaconTop) {
      ctx.strokeStyle = 'rgba(200,214,228,0.8)';
      ctx.lineWidth = clamp((this.camera.focal * 0.5) / beaconBase.depth, 0.8, 4);
      ctx.beginPath(); ctx.moveTo(beaconBase.x, beaconBase.y); ctx.lineTo(beaconTop.x, beaconTop.y); ctx.stroke();
      const green = Math.sin(time * 2.2) > 0;
      const r = clamp((this.camera.focal * 1.6) / beaconBase.depth, 1.6, 9);
      const glow = ctx.createRadialGradient(beaconTop.x, beaconTop.y, 0.5, beaconTop.x, beaconTop.y, r * 5);
      glow.addColorStop(0, green ? 'rgba(90,255,170,0.9)' : 'rgba(255,255,255,0.9)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(beaconTop.x - r * 5, beaconTop.y - r * 5, r * 10, r * 10);
    }
  }

  // ------------------------------------------------------------ objectives
  drawRing(ring, state, time) {
    // state: 'current' | 'future' | 'done'
    const { ctx } = this;
    const right = { x: Math.cos(ring.heading), z: -Math.sin(ring.heading) };
    const points = [];
    const SEGMENTS = 44;
    for (let i = 0; i <= SEGMENTS; i++) {
      const a = (i / SEGMENTS) * TAU;
      const p = this.project({
        x: ring.x + right.x * Math.cos(a) * ring.radius,
        y: ring.y + Math.sin(a) * ring.radius,
        z: ring.z + right.z * Math.cos(a) * ring.radius,
      });
      points.push(p);
    }
    const centre = this.project(ring);
    if (!centre) return null;
    const pulse = state === 'current' ? 0.82 + 0.18 * Math.sin(time * 3.4) : 1;
    const colors = {
      current: `rgba(255,196,64,${0.98 * pulse})`,
      future: 'rgba(110,220,225,0.38)',
      done: 'rgba(110,255,170,0.4)',
    };
    const width = clamp((this.camera.focal * 2.6) / centre.depth, 1.6, 15);
    // Soft disc so the gate reads as a target, not just a hoop.
    ctx.beginPath();
    let started = false;
    for (const p of points) {
      if (!p) continue;
      if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fillStyle = state === 'current' ? 'rgba(255,190,70,0.10)' : 'rgba(120,220,230,0.05)';
    ctx.fill();
    ctx.strokeStyle = colors[state];
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    if (state === 'current') {
      ctx.shadowColor = 'rgba(255,180,60,0.9)';
      ctx.shadowBlur = 22;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    // Chevrons at the cardinal points, pointing through the gate.
    if (state === 'current' && centre.depth < 2200) {
      ctx.fillStyle = 'rgba(255,226,150,0.95)';
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * TAU + time * 0.35;
        const p = this.project({
          x: ring.x + right.x * Math.cos(a) * ring.radius * 0.8,
          y: ring.y + Math.sin(a) * ring.radius * 0.8,
          z: ring.z + right.z * Math.cos(a) * ring.radius * 0.8,
        });
        if (!p) continue;
        const s = clamp((this.camera.focal * 5) / centre.depth, 3, 20);
        const dx = centre.x - p.x, dy = centre.y - p.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len, uy = dy / len;
        ctx.beginPath();
        ctx.moveTo(p.x + ux * s, p.y + uy * s);
        ctx.lineTo(p.x - uy * s * 0.55 - ux * s * 0.4, p.y + ux * s * 0.55 - uy * s * 0.4);
        ctx.lineTo(p.x + uy * s * 0.55 - ux * s * 0.4, p.y - ux * s * 0.55 - uy * s * 0.4);
        ctx.closePath(); ctx.fill();
      }
    }
    return centre;
  }

  drawGroundCircle(zone, time, color = '255,170,80') {
    const { ctx } = this;
    const groundY = Math.max(this.cachedHeight(zone.x, zone.z), 1) + 1.2;
    const points = [];
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * TAU;
      points.push(this.project({
        x: zone.x + Math.cos(a) * zone.radius, y: groundY, z: zone.z + Math.sin(a) * zone.radius,
      }));
    }
    const centre = this.project({ x: zone.x, y: groundY, z: zone.z });
    if (!centre) return null;
    ctx.beginPath();
    let started = false;
    for (const p of points) {
      if (!p) continue;
      if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fillStyle = `rgba(${color},0.13)`;
    ctx.fill();
    ctx.strokeStyle = `rgba(${color},0.95)`;
    ctx.lineWidth = clamp((this.camera.focal * 1.8) / centre.depth, 1.4, 8);
    ctx.shadowColor = `rgba(${color},0.8)`;
    ctx.shadowBlur = 14;
    ctx.stroke();
    ctx.shadowBlur = 0;
    // Flare pots around the circle.
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU + time * 0.05;
      const p = this.project({
        x: zone.x + Math.cos(a) * zone.radius, y: groundY + 1.5, z: zone.z + Math.sin(a) * zone.radius,
      });
      if (!p) continue;
      const r = clamp((this.camera.focal * 1.5) / p.depth, 1.4, 7);
      const glow = ctx.createRadialGradient(p.x, p.y, 0.4, p.x, p.y, r * 4.5);
      glow.addColorStop(0, `rgba(${color},0.9)`);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(p.x - r * 4.5, p.y - r * 4.5, r * 9, r * 9);
    }
    // Light pillar so the zone can be found from altitude.
    const top = this.project({ x: zone.x, y: groundY + 190, z: zone.z });
    if (top) {
      const grad = ctx.createLinearGradient(centre.x, centre.y, top.x, top.y);
      grad.addColorStop(0, `rgba(${color},0.30)`);
      grad.addColorStop(1, `rgba(${color},0)`);
      ctx.strokeStyle = grad;
      ctx.lineWidth = clamp((this.camera.focal * 7) / centre.depth, 2, 30);
      ctx.beginPath(); ctx.moveTo(centre.x, centre.y); ctx.lineTo(top.x, top.y); ctx.stroke();
    }
    return centre;
  }

  drawRescueFlare(objective, time) {
    const { ctx } = this;
    const boat = this.project({ x: objective.x, y: 2, z: objective.z });
    if (!boat) return null;
    const scale = clamp(this.camera.focal / boat.depth, 0.15, 6);
    // Hull + cabin silhouette on the black water.
    ctx.fillStyle = '#101c28';
    ctx.beginPath();
    ctx.moveTo(boat.x - 9 * scale, boat.y);
    ctx.lineTo(boat.x + 10 * scale, boat.y);
    ctx.lineTo(boat.x + 7 * scale, boat.y + 2.6 * scale);
    ctx.lineTo(boat.x - 6 * scale, boat.y + 2.6 * scale);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#1b2c3e';
    ctx.fillRect(boat.x - 3 * scale, boat.y - 3.4 * scale, 6 * scale, 3.4 * scale);
    ctx.fillStyle = 'rgba(255,205,120,0.95)';
    ctx.fillRect(boat.x - 1.6 * scale, boat.y - 2.6 * scale, 1.6 * scale, 1.6 * scale);
    // The flare itself: a red star with a smoke trail, re-fired on a cycle.
    const cycle = (time % 5) / 5;
    const flareY = boat.y - (18 + cycle * 90) * scale * 0.55;
    const flareX = boat.x + Math.sin(cycle * 5) * 6 * scale;
    const flicker = 0.8 + 0.2 * Math.sin(time * 31);
    const glow = ctx.createRadialGradient(flareX, flareY, 1, flareX, flareY, 46 * scale);
    glow.addColorStop(0, `rgba(255,110,80,${0.85 * flicker})`);
    glow.addColorStop(0.35, 'rgba(255,70,50,0.30)');
    glow.addColorStop(1, 'rgba(255,70,50,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(flareX - 46 * scale, flareY - 46 * scale, 92 * scale, 92 * scale);
    ctx.fillStyle = '#ffe9d8';
    ctx.beginPath(); ctx.arc(flareX, flareY, Math.max(1.6, 1.7 * scale), 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,150,120,0.4)';
    ctx.lineWidth = Math.max(1, scale);
    ctx.beginPath();
    ctx.moveTo(boat.x, boat.y - 4 * scale);
    ctx.quadraticCurveTo(boat.x + 8 * scale, (boat.y + flareY) / 2, flareX, flareY);
    ctx.stroke();
    // Expanding ring on the water marks the circle to stay inside.
    return this.drawGroundCircle(
      { x: objective.x, z: objective.z, radius: objective.radius }, time, '255,110,85',
    );
  }

  drawCargo(crate) {
    const { ctx } = this;
    const p = this.project(crate);
    if (!p) return;
    const s = clamp((this.camera.focal * 2.7) / p.depth, 2.2, 24);
    // Parachute canopy + lines + crate.
    ctx.fillStyle = '#e8643c';
    ctx.beginPath();
    ctx.arc(p.x, p.y - s * 2.1, s * 1.9, Math.PI, 0);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f4f0e6';
    ctx.beginPath();
    ctx.arc(p.x, p.y - s * 2.1, s * 0.95, Math.PI, 0);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(240,244,248,0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p.x - s * 1.8, p.y - s * 2.1); ctx.lineTo(p.x - s * 0.5, p.y);
    ctx.moveTo(p.x + s * 1.8, p.y - s * 2.1); ctx.lineTo(p.x + s * 0.5, p.y);
    ctx.stroke();
    ctx.fillStyle = '#8a6238';
    ctx.fillRect(p.x - s * 0.62, p.y, s * 1.24, s * 1.05);
    ctx.strokeStyle = '#5d3f20';
    ctx.strokeRect(p.x - s * 0.62, p.y, s * 1.24, s * 1.05);
  }

  drawClouds(time) {
    const { ctx } = this;
    for (const cloud of this.clouds) {
      const x = cloud.x + ((time * cloud.drift) % 9000);
      const wrappedX = ((x + 4500) % 9000) - 4500 + this.camera.pos.x * 0.12;
      const p = this.project({ x: wrappedX, y: cloud.y, z: cloud.z + this.camera.pos.z * 0.12 });
      if (!p || p.depth > 6500) continue;
      const r = (this.camera.focal * cloud.r) / p.depth;
      if (r < 12) continue;
      const grad = ctx.createRadialGradient(p.x, p.y, r * 0.1, p.x, p.y, r);
      grad.addColorStop(0, 'rgba(196,220,242,0.13)');
      grad.addColorStop(0.7, 'rgba(160,196,228,0.07)');
      grad.addColorStop(1, 'rgba(160,196,228,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, r, r * 0.30, 0, 0, TAU);
      ctx.fill();
    }
  }

  /**
   * Draw the whole world for a scene:
   * { plane, view, time, objectives, currentIndex, cargo }
   */
  drawWorld(scene) {
    const { plane, view, time, objectives = [], currentIndex = -1, cargo = null } = scene;
    this.makeCamera(plane, view, time);
    this.drawSky(time);
    this.drawFarRidges();
    this.drawTerrain();
    this.drawRunway(time, plane);
    this.drawVillages(time);
    this.drawLighthouse(time);
    this.drawPinesAndRocks(time);
    objectives.forEach((objective, i) => {
      const state = objective.done ? 'done' : i === currentIndex ? 'current' : 'future';
      if (objective.type === 'ring' && state !== 'done') this.drawRing(objective, state, time);
      else if (objective.type === 'drop' && state === 'current') this.drawGroundCircle(objective, time);
      else if (objective.type === 'rescue' && state === 'current') this.drawRescueFlare(objective, time);
    });
    if (cargo) this.drawCargo(cargo);
    this.drawClouds(time);
    return this.camera;
  }
}

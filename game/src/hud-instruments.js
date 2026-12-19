// hud-instruments.js — everything the pilot reads at a glance.
//
// Chase view gets glass-cockpit tapes: airspeed left, altitude right,
// compass across the top, a flight-path marker in the middle and the
// objective diamond steering you to the next job. Cockpit view swaps the
// tapes for a proper six-pack of round gauges with needles, a throttle
// quadrant and a yoke that follows your hands. Big numerals throughout —
// a HUD you have to squint at is decoration, not instrumentation.

import { clamp, knots, feet, headingDegrees, stallSpeed } from './flight-physics.js';

const TAU = Math.PI * 2;
export const HUD_GREEN = '#7dffb0';
export const HUD_AMBER = '#ffc44d';
export const HUD_CYAN = '#8fe3ff';
export const HUD_RED = '#ff6a5e';
const PANEL = 'rgba(8,18,30,0.62)';
const PANEL_EDGE = 'rgba(143,227,255,0.35)';

export function roundedPanel(ctx, x, y, w, h, r = 12, fill = PANEL, edge = PANEL_EDGE) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
}

function tape(ctx, x, y, w, h, value, step, format, label, accent) {
  roundedPanel(ctx, x, y, w, h, 10);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.clip();
  const pxPerUnit = h / (step * 6);
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.textAlign = 'center';
  const firstTick = Math.floor((value - step * 3.4) / step) * step;
  for (let v = firstTick; v < value + step * 3.6; v += step) {
    if (v < 0) continue;
    const ty = y + h / 2 - (v - value) * pxPerUnit;
    ctx.strokeStyle = 'rgba(200,230,255,0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x + w - 16, ty);
    ctx.lineTo(x + w - 5, ty);
    ctx.stroke();
    ctx.fillStyle = 'rgba(205,232,255,0.85)';
    ctx.fillText(format(v), x + w / 2 - 6, ty + 5);
  }
  ctx.restore();
  // Current value bug in the middle.
  ctx.fillStyle = '#0a1a2c';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x + 3, y + h / 2 - 19, w - 6, 38, 7);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = accent;
  ctx.font = '800 25px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(format(Math.round(value)), x + w / 2, y + h / 2 + 9);
  ctx.fillStyle = 'rgba(190,220,245,0.9)';
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillText(label, x + w / 2, y - 8);
}

function compassTape(ctx, W, headingRad) {
  const w = Math.min(520, W * 0.44), h = 44;
  const x = W / 2 - w / 2, y = 16;
  roundedPanel(ctx, x, y, w, h, 10);
  const heading = headingDegrees(headingRad);
  const pxPerDeg = w / 110;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.clip();
  ctx.textAlign = 'center';
  for (let d = -70; d <= 70; d += 5) {
    const deg = ((Math.round(heading / 5) * 5 + d) % 360 + 360) % 360;
    const offset = ((deg - heading + 540) % 360) - 180;
    const tx = W / 2 + offset * pxPerDeg;
    if (tx < x + 4 || tx > x + w - 4) continue;
    const major = deg % 30 === 0;
    ctx.strokeStyle = major ? 'rgba(230,245,255,0.95)' : 'rgba(190,220,245,0.5)';
    ctx.lineWidth = major ? 2.4 : 1.4;
    ctx.beginPath();
    ctx.moveTo(tx, y + h - (major ? 17 : 10));
    ctx.lineTo(tx, y + h - 4);
    ctx.stroke();
    if (major) {
      const label = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[deg] ?? String(deg / 10).padStart(2, '0');
      ctx.fillStyle = deg === 0 ? HUD_AMBER : '#e6f3ff';
      ctx.font = `800 ${deg % 90 === 0 ? 19 : 15}px system-ui, sans-serif`;
      ctx.fillText(label, tx, y + 21);
    }
  }
  ctx.restore();
  // Lubber line + digital heading.
  ctx.fillStyle = HUD_AMBER;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 8, y + h + 2);
  ctx.lineTo(W / 2 + 8, y + h + 2);
  ctx.lineTo(W / 2, y + h + 13);
  ctx.closePath(); ctx.fill();
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${String(Math.round(heading)).padStart(3, '0')}°`, W / 2, y + h + 34);
}

function flightPathMarker(ctx, W, H, plane) {
  const cx = W / 2, cy = H * 0.52 - plane.pitch * H * 0.55;
  ctx.strokeStyle = HUD_GREEN;
  ctx.lineWidth = 2.6;
  ctx.shadowColor = 'rgba(60,255,150,0.7)';
  ctx.shadowBlur = 7;
  ctx.beginPath(); ctx.arc(cx, cy, 13, 0, TAU); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - 34, cy); ctx.lineTo(cx - 15, cy);
  ctx.moveTo(cx + 15, cy); ctx.lineTo(cx + 34, cy);
  ctx.moveTo(cx, cy - 24); ctx.lineTo(cx, cy - 15);
  ctx.stroke();
  ctx.shadowBlur = 0;
  // Pitch ladder rungs.
  ctx.strokeStyle = 'rgba(125,255,176,0.4)';
  ctx.lineWidth = 1.8;
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(125,255,176,0.75)';
  ctx.textAlign = 'left';
  for (const deg of [-20, -10, 10, 20]) {
    const ly = cy - (deg * Math.PI / 180) * H * 0.55;
    const half = deg > 0 ? 58 : 46;
    ctx.beginPath();
    ctx.moveTo(cx - half, ly); ctx.lineTo(cx - 22, ly);
    if (deg < 0) { ctx.moveTo(cx - half, ly); ctx.lineTo(cx - half, ly + 8); }
    ctx.moveTo(cx + 22, ly); ctx.lineTo(cx + half, ly);
    if (deg < 0) { ctx.moveTo(cx + half, ly); ctx.lineTo(cx + half, ly + 8); }
    ctx.stroke();
    ctx.fillText(String(Math.abs(deg)), cx + half + 6, ly + 4);
  }
}

function bar(ctx, x, y, w, label, fraction, color, valueText) {
  ctx.fillStyle = 'rgba(190,220,245,0.92)';
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(label, x, y - 5);
  ctx.fillStyle = 'rgba(10,26,44,0.75)';
  ctx.beginPath(); ctx.roundRect(x, y, w, 13, 6); ctx.fill();
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  const fillW = clamp(fraction, 0, 1) * (w - 4);
  if (fillW > 2) {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.roundRect(x + 2, y + 2, fillW, 9, 4); ctx.fill();
  }
  ctx.fillStyle = '#eaf6ff';
  ctx.font = '800 14px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(valueText, x + w, y - 5);
}

/** The steering diamond for the current objective (already projected). */
export function drawObjectiveMarker(ctx, marker, objective, distanceM) {
  if (!marker) return;
  const { x, y, offscreen } = marker;
  const pulse = 1 + 0.10 * Math.sin(performance.now() / 240);
  const s = 17 * pulse;
  ctx.save();
  ctx.translate(x, y);
  if (offscreen) ctx.rotate(marker.angle);
  ctx.strokeStyle = HUD_AMBER;
  ctx.lineWidth = 3;
  ctx.shadowColor = 'rgba(255,180,60,0.85)';
  ctx.shadowBlur = 12;
  ctx.beginPath();
  if (offscreen) {
    ctx.moveTo(s + 6, 0); ctx.lineTo(-s * 0.5, -s * 0.72); ctx.lineTo(-s * 0.5, s * 0.72);
  } else {
    ctx.moveTo(0, -s); ctx.lineTo(s * 0.72, 0); ctx.lineTo(0, s); ctx.lineTo(-s * 0.72, 0);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,196,77,0.22)';
  ctx.fill();
  ctx.restore();
  if (!offscreen) {
    ctx.fillStyle = '#ffe9bd';
    ctx.font = '800 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 5;
    const distText = distanceM >= 1000 ? `${(distanceM / 1000).toFixed(1)} km` : `${Math.round(distanceM)} m`;
    ctx.fillText(distText, x, y + s + 22);
    ctx.shadowBlur = 0;
  }
  void objective;
}

function missionCard(ctx, scene) {
  const { objective, objectiveIndex, objectivesTotal, score, elapsed } = scene;
  if (!objective) return;
  const x = 22, y = 22, w = 348;
  roundedPanel(ctx, x, y, w, 104, 14);
  ctx.fillStyle = HUD_AMBER;
  ctx.font = '800 13px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`JOB ${objectiveIndex + 1} OF ${objectivesTotal}`, x + 18, y + 27);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 23px system-ui, sans-serif';
  ctx.fillText(objective.title, x + 18, y + 56);
  ctx.fillStyle = 'rgba(205,232,255,0.92)';
  ctx.font = '500 14.5px system-ui, sans-serif';
  wrapText(ctx, objective.brief, x + 18, y + 79, w - 36, 19, 2);
  // Score + clock, top right.
  const rx = scene.width - 22;
  roundedPanel(ctx, rx - 196, 22, 196, 74, 14);
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(190,220,245,0.9)';
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillText('SCORE', rx - 178, 46);
  ctx.fillText('NIGHT CLOCK', rx - 178, 82);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 24px system-ui, sans-serif';
  ctx.fillText(String(score), rx - 18, 50);
  ctx.font = '800 19px system-ui, sans-serif';
  const mm = Math.floor(elapsed / 60), ss = Math.floor(elapsed % 60);
  ctx.fillText(`${mm}:${String(ss).padStart(2, '0')}`, rx - 18, 84);
}

export function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 4) {
  const words = text.split(' ');
  let line = '', lines = 0;
  for (const word of words) {
    const trial = line ? `${line} ${word}` : word;
    if (ctx.measureText(trial).width > maxWidth && line) {
      ctx.fillText(line, x, y + lines * lineHeight);
      lines++;
      if (lines >= maxLines) return lines;
      line = word;
    } else line = trial;
  }
  if (line && lines < maxLines) ctx.fillText(line, x, y + lines * lineHeight);
  return lines + 1;
}

/** Small route map, bottom right: you, the strip, the jobs. */
function routeMap(ctx, W, H, scene) {
  const size = 168;
  const x = W - size - 22, y = H - size - 22;
  roundedPanel(ctx, x, y, size, size, 16, 'rgba(6,16,28,0.66)');
  const scale = size / 6200; // world metres -> px, north up
  const toMap = (wx, wz) => ({
    x: x + size / 2 + (wx - scene.plane.x) * scale,
    y: y + size / 2 - (wz - scene.plane.z) * scale,
  });
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, size, size, 16); ctx.clip();
  // Fjord hint: a soft teal band through the middle of the world.
  ctx.strokeStyle = 'rgba(70,160,190,0.35)';
  ctx.lineWidth = 15;
  ctx.beginPath();
  for (let wz = scene.plane.z - 3200; wz <= scene.plane.z + 3200; wz += 220) {
    const wx = 520 * Math.sin(wz * 0.00048) + 180 * Math.sin(wz * 0.00131 + 1.7);
    const p = toMap(wx, wz);
    if (wz === scene.plane.z - 3200) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  // Runway.
  const r0 = toMap(0, -430), r1 = toMap(0, 430);
  ctx.strokeStyle = '#e8f2fa';
  ctx.lineWidth = 3.4;
  ctx.beginPath(); ctx.moveTo(r0.x, r0.y); ctx.lineTo(r1.x, r1.y); ctx.stroke();
  // Objectives.
  scene.objectives.forEach((objective, i) => {
    const p = toMap(objective.x, objective.z);
    if (p.x < x + 4 || p.x > x + size - 4 || p.y < y + 4 || p.y > y + size - 4) return;
    const current = i === scene.objectiveIndex;
    ctx.fillStyle = objective.done ? '#69e79a' : current ? HUD_AMBER : 'rgba(143,227,255,0.8)';
    ctx.beginPath(); ctx.arc(p.x, p.y, current ? 6 : 4, 0, TAU); ctx.fill();
    if (current) {
      ctx.strokeStyle = 'rgba(255,196,77,0.7)';
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(p.x, p.y, 10 + 2.4 * Math.sin(performance.now() / 260), 0, TAU); ctx.stroke();
    }
  });
  // The plane, as a heading wedge.
  const px = x + size / 2, py = y + size / 2;
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(scene.plane.heading);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -10); ctx.lineTo(6.5, 7); ctx.lineTo(0, 3.4); ctx.lineTo(-6.5, 7);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.restore();
  ctx.fillStyle = 'rgba(190,220,245,0.95)';
  ctx.font = '800 12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('N ↑  SKERRA', x + 13, y + 21);
}

/**
 * Full chase-view HUD. scene: { width, height, plane, objective,
 * objectiveIndex, objectivesTotal, objectives, score, elapsed, view,
 * windText, message, messageKind }
 */
export function drawHud(ctx, scene) {
  const { width: W, height: H, plane } = scene;
  compassTape(ctx, W, plane.heading);
  if (scene.view !== 'cockpit') {
    tape(ctx, 26, H * 0.30, 104, H * 0.40, knots(plane.speed), 20, (v) => String(v), 'AIRSPEED · KT', HUD_CYAN);
    tape(ctx, W - 130, H * 0.30, 104, H * 0.40, feet(Math.max(0, plane.y)), 500, (v) => String(v), 'ALTITUDE · FT', HUD_GREEN);
    flightPathMarker(ctx, W, H, plane);
  }
  missionCard(ctx, scene);
  if (scene.view !== 'cockpit') routeMap(ctx, W, H, scene);

  // Bottom-left systems bars (the cockpit panel carries its own).
  if (scene.view === 'cockpit') {
    if (scene.message) { /* fall through to message below via warnings block */ }
  }
  const bx = 26, bw = 228;
  let by = H - 148;
  if (scene.view !== 'cockpit') {
  roundedPanel(ctx, bx - 8, by - 34, bw + 16, 158, 14);
  bar(ctx, bx, by, bw, 'THROTTLE', plane.throttle, HUD_AMBER, `${Math.round(plane.throttle * 100)}%`);
  by += 42;
  bar(ctx, bx, by, bw, 'FUEL', plane.fuel / 100, plane.fuel < 18 ? HUD_RED : '#69e79a', `${Math.round(plane.fuel)}%`);
  by += 42;
  bar(ctx, bx, by, bw, 'HULL', plane.hull / 100, plane.hull < 40 ? HUD_RED : HUD_CYAN, `${Math.round(plane.hull)}%`);
  by += 34;
  ctx.fillStyle = 'rgba(205,232,255,0.95)';
  ctx.font = '700 14px system-ui, sans-serif';
  ctx.textAlign = 'left';
  const flapText = plane.flaps ? 'FLAPS DOWN' : 'FLAPS UP';
  ctx.fillStyle = plane.flaps ? HUD_AMBER : 'rgba(205,232,255,0.8)';
  ctx.fillText(flapText, bx, by);
  ctx.fillStyle = 'rgba(205,232,255,0.9)';
  ctx.textAlign = 'right';
  ctx.fillText(scene.windText ?? '', bx + bw, by);
  }

  // Vertical speed readout beside the altitude tape.
  if (scene.view !== 'cockpit') {
    const fpm = Math.round(plane.vspeed * 196.85 / 50) * 50;
    ctx.fillStyle = fpm < -650 ? HUD_RED : 'rgba(205,232,255,0.95)';
    ctx.font = '800 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${fpm > 0 ? '+' : ''}${fpm} fpm`, W - 78, H * 0.30 + H * 0.40 + 30);
  }

  // Warnings stack, centre-low where eyes already are.
  const warnings = [];
  if (plane.stalled) warnings.push({ text: '⚠ STALL — NOSE DOWN, POWER ON', color: HUD_RED });
  else if (!plane.onGround && plane.speed < stallSpeed(plane) * 1.18) {
    warnings.push({ text: 'SLOW — NEAR THE STALL', color: HUD_AMBER });
  }
  if (plane.fuel <= 0) warnings.push({ text: 'FUEL EXHAUSTED — GLIDE HER HOME', color: HUD_RED });
  else if (plane.fuel < 15) warnings.push({ text: 'LOW FUEL', color: HUD_AMBER });
  if (!plane.onGround && plane.y < 55 && plane.vspeed < -6) {
    warnings.push({ text: 'SINK RATE — PULL UP', color: HUD_RED });
  }
  warnings.forEach((warning, i) => {
    const blink = Math.sin(performance.now() / 160) > -0.35;
    if (!blink && warning.color === HUD_RED) return;
    ctx.font = '800 21px system-ui, sans-serif';
    const w = ctx.measureText(warning.text).width + 44;
    roundedPanel(ctx, W / 2 - w / 2, H * 0.70 + i * 42, w, 36, 9, 'rgba(40,8,8,0.66)', warning.color);
    ctx.fillStyle = warning.color;
    ctx.textAlign = 'center';
    ctx.fillText(warning.text, W / 2, H * 0.70 + i * 42 + 25);
  });

  // Transient centre message (gate cleared, crate away...).
  if (scene.message) {
    ctx.font = '800 30px system-ui, sans-serif';
    const w = ctx.measureText(scene.message).width + 56;
    roundedPanel(ctx, W / 2 - w / 2, H * 0.185, w, 52, 13, 'rgba(6,26,20,0.72)', 'rgba(105,231,154,0.6)');
    ctx.fillStyle = '#c9ffe0';
    ctx.textAlign = 'center';
    ctx.fillText(scene.message, W / 2, H * 0.185 + 36);
  }
}

// ------------------------------------------------------- cockpit six-pack
function gaugeFace(ctx, cx, cy, r, label) {
  const grad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.15, cx, cy, r);
  grad.addColorStop(0, '#22364c');
  grad.addColorStop(1, '#0a1624');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(170,205,235,0.65)';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(cx, cy, r + 2.5, 0, TAU); ctx.stroke();
  ctx.fillStyle = 'rgba(205,232,255,0.92)';
  ctx.font = `700 ${Math.max(10, r * 0.17)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(label, cx, cy + r * 0.62);
}

function needle(ctx, cx, cy, r, angle, color = '#ffb84d') {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-r * 0.09, r * 0.16);
  ctx.lineTo(0, -r * 0.82);
  ctx.lineTo(r * 0.09, r * 0.16);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#dfeaf4';
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.11, 0, TAU); ctx.fill();
  ctx.fillStyle = '#22364c';
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.05, 0, TAU); ctx.fill();
}

function tickRing(ctx, cx, cy, r, count, startAngle, sweep, labels = null) {
  ctx.textAlign = 'center';
  for (let i = 0; i <= count; i++) {
    const a = startAngle + (i / count) * sweep;
    const major = i % 2 === 0;
    const r0 = r * (major ? 0.78 : 0.85), r1 = r * 0.94;
    ctx.strokeStyle = 'rgba(230,245,255,0.9)';
    ctx.lineWidth = major ? 2.6 : 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0);
    ctx.lineTo(cx + Math.sin(a) * r1, cy - Math.cos(a) * r1);
    ctx.stroke();
    if (labels && labels[i] !== undefined) {
      ctx.fillStyle = '#eaf6ff';
      ctx.font = `800 ${r * 0.24}px system-ui, sans-serif`;
      ctx.fillText(labels[i], cx + Math.sin(a) * r * 0.62, cy - Math.cos(a) * r * 0.62 + r * 0.09);
    }
  }
}

function attitudeGauge(ctx, cx, cy, r, plane) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.96, 0, TAU); ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-plane.roll);
  const pitchPx = clamp(plane.pitch, -0.7, 0.7) * r * 1.15;
  ctx.fillStyle = '#2e7fb8';
  ctx.fillRect(-r * 1.4, -r * 1.4 + pitchPx, r * 2.8, r * 1.4);
  ctx.fillStyle = '#7a5230';
  ctx.fillRect(-r * 1.4, pitchPx, r * 2.8, r * 1.4);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.moveTo(-r * 1.4, pitchPx); ctx.lineTo(r * 1.4, pitchPx); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 1.8;
  for (const deg of [-20, -10, 10, 20]) {
    const ly = pitchPx - deg * r * 0.02;
    const half = Math.abs(deg) === 20 ? r * 0.42 : r * 0.28;
    ctx.beginPath(); ctx.moveTo(-half, ly); ctx.lineTo(half, ly); ctx.stroke();
  }
  ctx.restore();
  gaugeFaceRingOnly(ctx, cx, cy, r, 'ATTITUDE');
  // Fixed aircraft symbol.
  ctx.strokeStyle = HUD_AMBER;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.62, cy); ctx.lineTo(cx - r * 0.18, cy); ctx.lineTo(cx - r * 0.18, cy + r * 0.14);
  ctx.moveTo(cx + r * 0.62, cy); ctx.lineTo(cx + r * 0.18, cy); ctx.lineTo(cx + r * 0.18, cy + r * 0.14);
  ctx.stroke();
  ctx.fillStyle = HUD_AMBER;
  ctx.beginPath(); ctx.arc(cx, cy, 4, 0, TAU); ctx.fill();
  // Bank pointer at the top.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-plane.roll);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.96); ctx.lineTo(-7, -r * 0.80); ctx.lineTo(7, -r * 0.80);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

function gaugeFaceRingOnly(ctx, cx, cy, r, label) {
  ctx.strokeStyle = 'rgba(170,205,235,0.65)';
  ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(cx, cy, r + 2.5, 0, TAU); ctx.stroke();
  ctx.fillStyle = 'rgba(205,232,255,0.92)';
  ctx.font = `700 ${Math.max(10, r * 0.17)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(label, cx, cy + r * 0.62);
}

/** The full instrument panel + yoke + throttle quadrant for cockpit view. */
export function drawCockpitPanel(ctx, W, H, plane, stick) {
  const panelY = H * 0.735;
  const grad = ctx.createLinearGradient(0, panelY, 0, H);
  grad.addColorStop(0, '#1a2839');
  grad.addColorStop(0.12, '#121e2e');
  grad.addColorStop(1, '#070f1a');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, panelY + 26);
  ctx.quadraticCurveTo(W * 0.5, panelY - 30, W, panelY + 26);
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(150,190,225,0.4)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Glareshield lip catching the aurora.
  ctx.fillStyle = 'rgba(90,255,190,0.10)';
  ctx.beginPath();
  ctx.moveTo(0, panelY + 26);
  ctx.quadraticCurveTo(W * 0.5, panelY - 30, W, panelY + 26);
  ctx.lineTo(W, panelY + 40);
  ctx.quadraticCurveTo(W * 0.5, panelY - 14, 0, panelY + 40);
  ctx.closePath(); ctx.fill();

  const r = Math.min(64, H * 0.089);
  const rowY = panelY + (H - panelY) * 0.52;
  const cxAtt = W * 0.5;
  const spacing = r * 2.28;

  // Airspeed.
  let cx = cxAtt - spacing * 1.5;
  gaugeFace(ctx, cx, rowY, r, 'KNOTS');
  tickRing(ctx, cx, rowY, r, 10, -2.35, 4.7, ['0', '', '40', '', '80', '', '120', '', '160', '', '200']);
  // Green arc + stall red arc.
  ctx.strokeStyle = '#69e79a'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(cx, rowY, r * 0.88, -Math.PI / 2 + (-2.35 + (55 / 200) * 4.7), -Math.PI / 2 + (-2.35 + (165 / 200) * 4.7)); ctx.stroke();
  ctx.strokeStyle = HUD_RED;
  ctx.beginPath(); ctx.arc(cx, rowY, r * 0.88, -Math.PI / 2 - 2.35, -Math.PI / 2 + (-2.35 + (48 / 200) * 4.7)); ctx.stroke();
  needle(ctx, cx, rowY, r, -2.35 + clamp(knots(plane.speed) / 200, 0, 1) * 4.7);

  // Attitude, centre stage.
  attitudeGauge(ctx, cxAtt - spacing * 0.5, rowY, r * 1.12, plane);

  // Altimeter.
  cx = cxAtt + spacing * 0.5;
  gaugeFace(ctx, cx, rowY, r, 'ALT · FT');
  tickRing(ctx, cx, rowY, r, 10, 0, TAU * 0.999, ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '']);
  const altFt = Math.max(0, feet(plane.y));
  needle(ctx, cx, rowY, r, (altFt % 1000) / 1000 * TAU);
  needle(ctx, cx, rowY, r * 0.62, (altFt % 10000) / 10000 * TAU, '#eaf6ff');
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${r * 0.26}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(String(Math.round(altFt)), cx, rowY + r * 0.42);

  // Heading.
  cx = cxAtt + spacing * 1.5;
  gaugeFace(ctx, cx, rowY, r, 'HEADING');
  const heading = headingDegrees(plane.heading);
  tickRing(ctx, cx, rowY, r, 12, -heading * Math.PI / 180, TAU * 0.999,
    ['N', '', '', 'E', '', '', 'S', '', '', 'W', '', '', '']);
  ctx.fillStyle = HUD_AMBER;
  ctx.beginPath();
  ctx.moveTo(cx, rowY - r * 0.98); ctx.lineTo(cx - 8, rowY - r * 0.80); ctx.lineTo(cx + 8, rowY - r * 0.80);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${r * 0.30}px system-ui, sans-serif`;
  ctx.fillText(`${String(Math.round(heading)).padStart(3, '0')}°`, cx, rowY + r * 0.16);

  // Fuel + VSI small gauges on the wings of the panel.
  const smallR = r * 0.62;
  cx = W * 0.135;
  gaugeFace(ctx, cx, rowY, smallR, 'FUEL');
  tickRing(ctx, cx, rowY, smallR, 4, -2.1, 4.2, ['E', '', '½', '', 'F']);
  needle(ctx, cx, rowY, smallR, -2.1 + clamp(plane.fuel / 100, 0, 1) * 4.2, plane.fuel < 18 ? HUD_RED : '#ffb84d');
  cx = W * 0.865;
  gaugeFace(ctx, cx, rowY, smallR, 'VSI · FPM');
  tickRing(ctx, cx, rowY, smallR, 6, -2.4, 4.8, ['-15', '', '-5', '0', '5', '', '15']);
  needle(ctx, cx, rowY, smallR, clamp(plane.vspeed * 196.85 / 1500, -1, 1) * 2.4);

  // Annunciators.
  const lamps = [
    { text: 'STALL', on: plane.stalled, color: HUD_RED },
    { text: 'FLAPS', on: plane.flaps, color: HUD_AMBER },
    { text: 'FUEL', on: plane.fuel < 15, color: HUD_AMBER },
    { text: 'GEAR', on: true, color: '#69e79a' },
  ];
  lamps.forEach((lamp, i) => {
    const lx = W * 0.5 - 168 + i * 86, ly = panelY + 16;
    ctx.fillStyle = lamp.on ? lamp.color : 'rgba(40,58,78,0.9)';
    ctx.beginPath(); ctx.roundRect(lx, ly, 76, 24, 5); ctx.fill();
    ctx.fillStyle = lamp.on ? '#101c28' : 'rgba(160,190,215,0.6)';
    ctx.font = '800 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(lamp.text, lx + 38, ly + 17);
  });

  // Throttle quadrant, right hand.
  const qx = W * 0.955, qTop = panelY + 34, qH = H - panelY - 66;
  ctx.fillStyle = '#0a1624';
  ctx.beginPath(); ctx.roundRect(qx - 17, qTop, 34, qH, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(150,190,225,0.45)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  const leverY = qTop + qH - clamp(plane.throttle, 0, 1) * (qH - 26) - 13;
  ctx.strokeStyle = '#c8d8e8';
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(qx, qTop + qH - 8); ctx.lineTo(qx, leverY); ctx.stroke();
  ctx.fillStyle = '#e8643c';
  ctx.beginPath(); ctx.roundRect(qx - 19, leverY - 11, 38, 22, 8); ctx.fill();
  ctx.fillStyle = '#fff2e6';
  ctx.font = '800 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('THR', qx, leverY + 4);

  // Yoke, following the stick, low centre-left of the panel.
  const yokeX = W * 0.208 + clamp(stick.roll, -1, 1) * 30;
  const yokeY = H - 58 - clamp(stick.pitch, -1, 1) * 20;
  ctx.strokeStyle = '#2c3e52';
  ctx.lineWidth = 13;
  ctx.beginPath(); ctx.moveTo(W * 0.208, H + 6); ctx.lineTo(yokeX, yokeY + 16); ctx.stroke();
  ctx.save();
  ctx.translate(yokeX, yokeY);
  ctx.rotate(clamp(stick.roll, -1, 1) * 0.55);
  ctx.strokeStyle = '#16222f';
  ctx.lineWidth = 15;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-72, -16);
  ctx.quadraticCurveTo(-40, 14, 0, 12);
  ctx.quadraticCurveTo(40, 14, 72, -16);
  ctx.stroke();
  ctx.fillStyle = '#22364c';
  ctx.beginPath(); ctx.roundRect(-27, -9, 54, 30, 9); ctx.fill();
  ctx.fillStyle = '#e8643c';
  ctx.font = '800 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('AP-7', 0, 11);
  ctx.restore();
}

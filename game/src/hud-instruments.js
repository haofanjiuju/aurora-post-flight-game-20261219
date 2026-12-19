// hud-instruments.js — the lit instrument layer drawn over the 3D view:
// compass tape, airspeed and altitude tapes with big digital readouts, an
// artificial horizon, throttle/fuel/hull bars, the isles minimap, the
// objective marker and the cockpit dashboard. Everything is canvas-drawn so
// it stays crisp at any window size and reads at a glance in a thumbnail.

import { ISLANDS, RUNWAY, compassName, headingDegrees } from './world-data.js';
import { feet, knots } from './flight-physics.js';
import { formatClock } from './missions.js';

const INK = '#ffe9c4';
const DIM = 'rgba(255,233,196,0.62)';
const AMBER = '#ffb347';
const TEAL = '#5fe3d0';
const RED = '#ff5a47';
const PANEL = 'rgba(16,20,34,0.55)';
const PANEL_EDGE = 'rgba(255,190,110,0.35)';

function panel(ctx, x, y, w, h, radius = 10) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function label(ctx, text, x, y, size = 11, color = DIM, align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function bigNumber(ctx, text, x, y, size = 34, color = INK, align = 'center') {
  ctx.font = `800 ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 6;
  ctx.fillText(text, x, y);
  ctx.shadowBlur = 0;
}

export function drawCompassTape(ctx, width, heading) {
  const tapeW = Math.min(520, width * 0.46);
  const x0 = width / 2 - tapeW / 2;
  panel(ctx, x0, 14, tapeW, 46, 12);
  const deg = headingDegrees(heading);
  const pxPerDeg = tapeW / 120;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x0 + 4, 16, tapeW - 8, 42, 10);
  ctx.clip();
  for (let d = deg - 62; d <= deg + 62; d++) {
    const shown = ((d % 360) + 360) % 360;
    const x = width / 2 + (d - deg) * pxPerDeg;
    if (shown % 30 === 0) {
      const name = shown % 90 === 0
        ? compassName(shown * Math.PI / 180)
        : String(shown / 10).padStart(2, '0');
      label(ctx, name, x, 32, shown % 90 === 0 ? 17 : 13, shown % 90 === 0 ? AMBER : INK, 'center', 800);
      ctx.fillStyle = DIM;
      ctx.fillRect(x - 0.75, 44, 1.5, 9);
    } else if (shown % 10 === 0) {
      ctx.fillStyle = DIM;
      ctx.fillRect(x - 0.75, 47, 1.5, 6);
    }
  }
  ctx.restore();
  // Centre lubber line and digital heading.
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(width / 2 - 7, 14);
  ctx.lineTo(width / 2 + 7, 14);
  ctx.lineTo(width / 2, 24);
  ctx.closePath();
  ctx.fill();
  bigNumber(ctx, `${String(deg).padStart(3, '0')}°`, width / 2, 82, 26, INK);
  label(ctx, 'HEADING', width / 2, 102, 10, DIM, 'center');
}

export function drawSpeedTape(ctx, x, y, height, speedMs, stalled) {
  const kt = knots(speedMs);
  panel(ctx, x, y, 104, height, 12);
  label(ctx, 'AIRSPEED', x + 52, y + 16, 10, DIM, 'center');
  const midY = y + height / 2 + 8;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 4, y + 26, 96, height - 86, 8);
  ctx.clip();
  const pxPerKt = 2.1;
  const first = Math.floor((kt - 55) / 10) * 10;
  for (let v = first; v <= kt + 55; v += 10) {
    if (v < 0) continue;
    const ty = midY - (v - kt) * pxPerKt;
    ctx.fillStyle = v < 55 ? RED : DIM;
    ctx.fillRect(x + 12, ty - 0.75, v % 20 === 0 ? 16 : 9, 1.5);
    if (v % 20 === 0) label(ctx, String(v), x + 56, ty, 14, v < 55 ? RED : INK, 'center', 700);
  }
  ctx.restore();
  ctx.fillStyle = stalled ? RED : AMBER;
  ctx.beginPath();
  ctx.moveTo(x + 96, midY - 8);
  ctx.lineTo(x + 84, midY);
  ctx.lineTo(x + 96, midY + 8);
  ctx.closePath();
  ctx.fill();
  bigNumber(ctx, String(Math.round(kt)), x + 52, y + height - 38, 36, stalled ? RED : INK);
  label(ctx, 'KNOTS', x + 52, y + height - 14, 10, DIM, 'center');
}

export function drawAltitudeTape(ctx, x, y, height, altitudeM, verticalMs, groundM) {
  const altFt = feet(altitudeM);
  panel(ctx, x, y, 116, height, 12);
  label(ctx, 'ALTITUDE', x + 58, y + 16, 10, DIM, 'center');
  const midY = y + height / 2 + 8;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 4, y + 26, 108, height - 86, 8);
  ctx.clip();
  const pxPerFt = 0.16;
  const first = Math.floor((altFt - 330) / 100) * 100;
  for (let v = first; v <= altFt + 330; v += 100) {
    if (v < 0) continue;
    const ty = midY - (v - altFt) * pxPerFt;
    ctx.fillStyle = DIM;
    ctx.fillRect(x + 88, ty - 0.75, v % 500 === 0 ? 16 : 9, 1.5);
    if (v % 200 === 0) label(ctx, v.toLocaleString('en-US'), x + 44, ty, 13, INK, 'center', 700);
  }
  // Ground ribbon creeping up the tape as the isles rise to meet you.
  const groundY = midY - (feet(groundM) - altFt) * pxPerFt;
  if (groundY < y + height - 60) {
    ctx.fillStyle = 'rgba(200,110,60,0.5)';
    ctx.fillRect(x + 4, Math.max(groundY, y + 26), 108, y + height - 60 - Math.max(groundY, y + 26));
  }
  ctx.restore();
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(x + 8, midY - 8);
  ctx.lineTo(x + 20, midY);
  ctx.lineTo(x + 8, midY + 8);
  ctx.closePath();
  ctx.fill();
  bigNumber(ctx, Math.round(altFt).toLocaleString('en-US'), x + 58, y + height - 38, 32);
  const vsFpm = Math.round(verticalMs * 196.85 / 50) * 50;
  label(ctx, `FEET   ${vsFpm >= 0 ? '+' : ''}${vsFpm} FPM`, x + 58, y + height - 14, 10, DIM, 'center');
}

export function drawArtificialHorizon(ctx, cx, cy, radius, pitch, roll) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-roll);
  const pitchPx = pitch * radius * 1.5;
  ctx.fillStyle = '#3d5a8a';
  ctx.fillRect(-radius * 1.6, -radius * 1.6 + pitchPx, radius * 3.2, radius * 1.6);
  ctx.fillStyle = '#8a5a38';
  ctx.fillRect(-radius * 1.6, pitchPx, radius * 3.2, radius * 1.6);
  ctx.fillStyle = INK;
  ctx.fillRect(-radius * 1.6, pitchPx - 1.2, radius * 3.2, 2.4);
  ctx.strokeStyle = 'rgba(255,233,196,0.75)';
  ctx.lineWidth = 2;
  for (const rung of [-2, -1, 1, 2]) {
    const w = radius * (Math.abs(rung) === 1 ? 0.42 : 0.26);
    const yy = pitchPx - rung * radius * 0.26;
    ctx.beginPath();
    ctx.moveTo(-w, yy);
    ctx.lineTo(w, yy);
    ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  // Fixed aircraft symbol.
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(cx - radius * 0.62, cy);
  ctx.lineTo(cx - radius * 0.2, cy);
  ctx.lineTo(cx - radius * 0.2, cy + radius * 0.14);
  ctx.moveTo(cx + radius * 0.62, cy);
  ctx.lineTo(cx + radius * 0.2, cy);
  ctx.lineTo(cx + radius * 0.2, cy + radius * 0.14);
  ctx.stroke();
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
  ctx.fill();
}

function drawBar(ctx, x, y, w, fraction, color, text, valueText) {
  label(ctx, text, x, y, 10.5, DIM, 'left');
  label(ctx, valueText, x + w, y, 11, INK, 'right', 700);
  ctx.beginPath();
  ctx.roundRect(x, y + 8, w, 9, 4.5);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fill();
  const fill = Math.max(0, Math.min(1, fraction));
  if (fill > 0.01) {
    ctx.beginPath();
    ctx.roundRect(x, y + 8, w * fill, 9, 4.5);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

export function drawEngineCluster(ctx, x, y, plane) {
  panel(ctx, x, y, 216, 118, 12);
  drawBar(ctx, x + 14, y + 18, 188, plane.throttle, AMBER, 'THROTTLE', `${Math.round(plane.throttle * 100)}%`);
  const fuelFrac = plane.fuel / 60;
  drawBar(ctx, x + 14, y + 56, 188, fuelFrac, fuelFrac < 0.22 ? RED : TEAL, 'FUEL', `${plane.fuel.toFixed(0)} gal`);
  const hullFrac = plane.hull / 100;
  drawBar(ctx, x + 14, y + 94, 188, hullFrac, hullFrac < 0.4 ? RED : '#9fe870', 'HULL', `${Math.round(plane.hull)}%`);
}

export function drawMinimap(ctx, x, y, size, plane, objective) {
  panel(ctx, x, y, size, size, 14);
  const scale = size / 9200;
  const toMap = (wx, wz) => [x + size / 2 + wx * scale, y + size / 2 + wz * scale];
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 3, y + 3, size - 6, size - 6, 12);
  ctx.clip();
  ctx.fillStyle = 'rgba(24,58,74,0.85)';
  ctx.fillRect(x, y, size, size);
  for (const isle of ISLANDS) {
    const [ix, iy] = toMap(isle.x, isle.z);
    const r = isle.r * scale * 1.12;
    const grad = ctx.createRadialGradient(ix, iy, r * 0.1, ix, iy, r);
    grad.addColorStop(0, 'rgba(214,178,110,0.95)');
    grad.addColorStop(0.55, 'rgba(122,146,74,0.9)');
    grad.addColorStop(1, 'rgba(70,110,80,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(ix, iy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Home strip.
  const [rx, ry] = toMap(RUNWAY.centerX, RUNWAY.centerZ);
  ctx.fillStyle = '#f2ead8';
  ctx.fillRect(rx - 1.6, ry - 9, 3.2, 18);
  label(ctx, 'EMBERHOLM', rx + 6, ry, 8.5, INK, 'left', 700);
  if (objective) {
    const [ox, oy] = toMap(objective.x, objective.z);
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ox, oy, 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    ctx.arc(ox, oy, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  // The plane as a little arrow.
  const [px, py] = toMap(plane.x, plane.z);
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(plane.heading);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.lineTo(5.5, 6);
  ctx.lineTo(0, 3);
  ctx.lineTo(-5.5, 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.restore();
  label(ctx, 'N', x + size / 2, y + 12, 11, AMBER, 'center', 800);
}

export function drawObjectiveMarker(ctx, marker, text) {
  const x = Math.max(46, Math.min(ctx.canvas.clientWidth - 46, marker.x));
  const y = Math.max(120, Math.min(ctx.canvas.clientHeight - 130, marker.y));
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.PI / 4);
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 2.6;
  ctx.strokeRect(-11, -11, 22, 22);
  ctx.restore();
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.arc(x, y, 3, 0, Math.PI * 2);
  ctx.fill();
  label(ctx, text, x, y + 30, 13, INK, 'center', 800);
}

export function drawMissionStrip(ctx, width, mission, objectiveText) {
  const w = Math.min(560, width * 0.5);
  const x = width / 2 - w / 2;
  panel(ctx, x, 118, w, 52, 12);
  label(ctx, mission.title.toUpperCase(), width / 2, 133, 11, AMBER, 'center', 800);
  label(ctx, objectiveText, width / 2, 154, 15.5, INK, 'center', 700);
}

export function drawScoreCluster(ctx, x, y, mission, windText) {
  panel(ctx, x, y, 216, 74, 12);
  label(ctx, 'SCORE', x + 14, y + 18, 10, DIM, 'left');
  bigNumber(ctx, mission.score.toLocaleString('en-US'), x + 14, y + 44, 28, INK, 'left');
  label(ctx, 'TIME', x + 202, y + 18, 10, DIM, 'right');
  bigNumber(ctx, formatClock(mission.elapsed), x + 202, y + 44, 24, INK, 'right');
  label(ctx, windText, x + 108, y + 64, 10.5, TEAL, 'center', 700);
}

export function drawWarnings(ctx, width, height, plane, message) {
  if (plane.stalled && !plane.onGround) {
    const blink = Math.floor(performance.now() / 280) % 2 === 0;
    if (blink) {
      panel(ctx, width / 2 - 110, height * 0.30, 220, 44, 10);
      bigNumber(ctx, '⚠ STALL', width / 2, height * 0.30 + 23, 26, RED);
    }
  }
  if (plane.fuel < 9 && plane.fuel > 0) {
    label(ctx, 'LOW FUEL — HEAD FOR EMBERHOLM', width / 2, height * 0.30 + 66, 15, RED, 'center', 800);
  }
  if (!plane.engineOn && !plane.onGround) {
    label(ctx, 'ENGINE OUT — GLIDE HER HOME', width / 2, height * 0.30 + 66, 15, RED, 'center', 800);
  }
  if (message) {
    label(ctx, message, width / 2, height * 0.68, 19, INK, 'center', 800);
  }
}

// The cockpit: glareshield, panel with round gauges, yoke and window posts.
// Drawn over the 3D view when the camera sits in the pilot's seat.
export function drawCockpitDashboard(ctx, width, height, plane, time) {
  const dashTop = height * 0.70;
  ctx.save();
  // Window posts and glareshield.
  ctx.fillStyle = '#241d18';
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(0, height * 0.34);
  ctx.lineTo(width * 0.085, height * 0.62);
  ctx.lineTo(width * 0.10, height);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(width, height);
  ctx.lineTo(width, height * 0.34);
  ctx.lineTo(width * 0.915, height * 0.62);
  ctx.lineTo(width * 0.90, height);
  ctx.closePath();
  ctx.fill();
  const shield = ctx.createLinearGradient(0, dashTop, 0, height);
  shield.addColorStop(0, '#3a2f26');
  shield.addColorStop(0.18, '#2c231c');
  shield.addColorStop(1, '#17120e');
  ctx.fillStyle = shield;
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(0, dashTop + 26);
  ctx.quadraticCurveTo(width / 2, dashTop - 34, width, dashTop + 26);
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,180,100,0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, dashTop + 26);
  ctx.quadraticCurveTo(width / 2, dashTop - 34, width, dashTop + 26);
  ctx.stroke();

  const gauge = (cx, cy, r, title, valueText, fraction, redFrom = 1.1) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#10141f';
    ctx.fill();
    ctx.strokeStyle = '#8a6f4d';
    ctx.lineWidth = 3;
    ctx.stroke();
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
      const inner = r * 0.78;
      ctx.strokeStyle = i / 10 >= redFrom ? RED : DIM;
      ctx.lineWidth = i % 5 === 0 ? 2.6 : 1.4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * r * 0.92, cy + Math.sin(a) * r * 0.92);
      ctx.stroke();
    }
    const needle = Math.PI * 0.75 + Math.max(0, Math.min(1, fraction)) * Math.PI * 1.5;
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(needle) * r * 0.8, cy + Math.sin(needle) * r * 0.8);
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
    label(ctx, title, cx, cy + r * 0.52, 10, DIM, 'center', 700);
    label(ctx, valueText, cx, cy + r * 0.78, 13, INK, 'center', 800);
  };

  const cy = height * 0.865;
  const r = Math.min(74, height * 0.105);
  const kt = knots(plane.speed);
  gauge(width * 0.30, cy, r, 'KNOTS', String(Math.round(kt)), kt / 200, 0.88);
  gauge(width * 0.425, cy, r, 'FEET', Math.round(feet(plane.y)).toLocaleString('en-US'), feet(plane.y) / 6000);
  drawArtificialHorizon(ctx, width * 0.55, cy, r * 0.96, plane.pitch, plane.roll);
  gauge(width * 0.675, cy, r, 'HEADING', `${String(headingDegrees(plane.heading)).padStart(3, '0')}°`, headingDegrees(plane.heading) / 360);
  gauge(width * 0.79, cy, r * 0.82, 'FUEL', plane.fuel.toFixed(0), plane.fuel / 60);

  // Yoke, moving with roll and pitch.
  const yokeX = width * 0.5 + plane.roll * 46;
  const yokeY = height * 0.985 - plane.pitch * 26;
  ctx.strokeStyle = '#0d0b09';
  ctx.lineWidth = 13;
  ctx.beginPath();
  ctx.arc(yokeX, yokeY, 52, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(yokeX, yokeY - 6);
  ctx.lineTo(width * 0.5, height + 8);
  ctx.stroke();
  // Compass card on the glareshield.
  label(ctx, `${compassName(plane.heading)}  ${String(headingDegrees(plane.heading)).padStart(3, '0')}°`,
    width / 2, dashTop + 8, 15, AMBER, 'center', 800);
  if (plane.stalled && Math.floor(time * 3.4) % 2 === 0) {
    bigNumber(ctx, 'STALL', width / 2, height * 0.60, 30, RED);
  }
  ctx.restore();
}

export function drawVignette(ctx, width, height, speedMs) {
  const grad = ctx.createRadialGradient(
    width / 2, height / 2, Math.min(width, height) * 0.42,
    width / 2, height / 2, Math.max(width, height) * 0.78,
  );
  grad.addColorStop(0, 'rgba(10,6,18,0)');
  grad.addColorStop(1, 'rgba(10,6,18,0.42)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  if (speedMs > 62) {
    // Speed streaks at the edges when she is really moving.
    ctx.strokeStyle = `rgba(255,240,220,${Math.min(0.35, (speedMs - 62) / 90)})`;
    ctx.lineWidth = 2;
    const rngSeed = Math.floor(performance.now() / 50);
    for (let i = 0; i < 14; i++) {
      const angle = ((i * 137.5 + rngSeed * 61) % 360) * Math.PI / 180;
      const r0 = Math.min(width, height) * (0.52 + ((i * 29) % 20) / 100);
      const r1 = r0 + 46 + speedMs;
      ctx.beginPath();
      ctx.moveTo(width / 2 + Math.cos(angle) * r0, height / 2 + Math.sin(angle) * r0 * 0.62);
      ctx.lineTo(width / 2 + Math.cos(angle) * r1, height / 2 + Math.sin(angle) * r1 * 0.62);
      ctx.stroke();
    }
  }
}

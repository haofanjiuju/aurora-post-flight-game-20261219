// aircraft-art.js — the post plane herself, drawn with canvas paths.
//
// Chase view: a high-wing single with a cargo pod, seen from behind and
// above — cream fuselage, ember-orange cheatline, big tail, spinning prop
// disc, blinking nav lights and wingtip vortices when she is working hard.
// Cockpit view: windshield pillars, the nose and prop arc, and a yoke that
// moves with your hands. All vector, all original, no image files.

import { clamp } from './flight-physics.js';

const TAU = Math.PI * 2;
const CREAM = '#f2ead8';
const CREAM_SHADE = '#cfc3a8';
const EMBER = '#e8643c';
const EMBER_DARK = '#b8451f';
const INK = '#1c2733';
const GLASS = '#9fd4e8';

/**
 * Draw the aeroplane in chase view centred at (cx, cy), wingspan `span` px.
 * plane supplies roll/pitch/throttle/speed/flaps; time drives the lights.
 */
export function drawChasePlane(ctx, cx, cy, span, plane, time) {
  const s = span / 460; // design units -> px
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(clamp(plane.roll, -1.1, 1.1) * 0.78);
  ctx.scale(s, s);
  const pitchSquash = 1 - clamp(plane.pitch, -0.6, 0.6) * 0.16;
  ctx.scale(1, pitchSquash);

  // Wingtip vortices when banked or slow: two curling ribbons.
  const vortex = clamp(Math.abs(plane.roll) * 0.9 + (plane.speed < 34 ? 0.35 : 0), 0, 1);
  if (vortex > 0.18 && !plane.onGround) {
    for (const side of [-1, 1]) {
      ctx.strokeStyle = `rgba(225,242,255,${0.34 * vortex})`;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(side * 224, 6);
      ctx.bezierCurveTo(side * 238, 44, side * 214, 84, side * 232, 128);
      ctx.stroke();
      ctx.strokeStyle = `rgba(225,242,255,${0.16 * vortex})`;
      ctx.lineWidth = 6.5;
      ctx.beginPath();
      ctx.moveTo(side * 224, 10);
      ctx.bezierCurveTo(side * 244, 52, side * 220, 96, side * 240, 142);
      ctx.stroke();
    }
  }

  // Exhaust shimmer behind the cowling.
  if (plane.throttle > 0.25) {
    const puff = (time * 2.4) % 1;
    ctx.fillStyle = `rgba(200,220,238,${0.16 * (1 - puff) * plane.throttle})`;
    ctx.beginPath();
    ctx.ellipse(16, 58 + puff * 46, 9 + puff * 15, 6 + puff * 9, 0, 0, TAU);
    ctx.fill();
  }

  // Main wing (high wing, slight dihedral, tapered tips).
  const wingGrad = ctx.createLinearGradient(0, -34, 0, 26);
  wingGrad.addColorStop(0, '#faf3e2');
  wingGrad.addColorStop(0.55, CREAM);
  wingGrad.addColorStop(1, CREAM_SHADE);
  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(-228, 2); // left tip leading
  ctx.lineTo(-52, -30);
  ctx.lineTo(52, -30);
  ctx.lineTo(228, 2);
  ctx.lineTo(224, 22);
  ctx.lineTo(54, 8);
  ctx.lineTo(-54, 8);
  ctx.lineTo(-224, 22);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(60,50,36,0.35)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // Ember wingtips + aileron hinge lines.
  for (const side of [-1, 1]) {
    ctx.fillStyle = EMBER;
    ctx.beginPath();
    ctx.moveTo(side * 228, 2);
    ctx.lineTo(side * 186, -6);
    ctx.lineTo(side * 188, 16);
    ctx.lineTo(side * 224, 22);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,50,36,0.4)';
    ctx.beginPath();
    ctx.moveTo(side * 120, 12);
    ctx.lineTo(side * 196, 17);
    ctx.stroke();
    // Wing strut down to the fuselage.
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(side * 118, 10);
    ctx.lineTo(side * 30, 56);
    ctx.stroke();
  }
  // Flaps, visibly drooped when selected.
  if (plane.flaps) {
    ctx.fillStyle = EMBER_DARK;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 58, 9);
      ctx.lineTo(side * 116, 13);
      ctx.lineTo(side * 114, 27);
      ctx.lineTo(side * 60, 22);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Fuselage: a tapered body from prop (top) to tail (bottom).
  const bodyGrad = ctx.createLinearGradient(-34, 0, 34, 0);
  bodyGrad.addColorStop(0, CREAM_SHADE);
  bodyGrad.addColorStop(0.32, CREAM);
  bodyGrad.addColorStop(0.5, '#fffaf0');
  bodyGrad.addColorStop(0.72, CREAM);
  bodyGrad.addColorStop(1, '#b7a888');
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(0, -118); // spinner backplate
  ctx.bezierCurveTo(30, -112, 36, -84, 35, -46);
  ctx.bezierCurveTo(34, 6, 30, 62, 17, 104);
  ctx.bezierCurveTo(10, 128, 4, 140, 0, 142);
  ctx.bezierCurveTo(-4, 140, -10, 128, -17, 104);
  ctx.bezierCurveTo(-30, 62, -34, 6, -35, -46);
  ctx.bezierCurveTo(-36, -84, -30, -112, 0, -118);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(60,50,36,0.4)';
  ctx.stroke();

  // Ember cheatline sweeping along both flanks.
  for (const side of [-1, 1]) {
    ctx.fillStyle = EMBER;
    ctx.beginPath();
    ctx.moveTo(side * 33, -38);
    ctx.bezierCurveTo(side * 32, 18, side * 26, 66, side * 14, 104);
    ctx.lineTo(side * 8, 100);
    ctx.bezierCurveTo(side * 19, 60, side * 24, 12, side * 25, -36);
    ctx.closePath();
    ctx.fill();
  }

  // Cabin glazing: windshield band + side windows, warmly lit.
  ctx.fillStyle = GLASS;
  ctx.beginPath();
  ctx.moveTo(-27, -78);
  ctx.quadraticCurveTo(0, -92, 27, -78);
  ctx.lineTo(29, -52);
  ctx.quadraticCurveTo(0, -62, -29, -52);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,214,140,0.55)';
  ctx.beginPath();
  ctx.moveTo(-27, -66);
  ctx.quadraticCurveTo(0, -78, 27, -66);
  ctx.lineTo(28, -54);
  ctx.quadraticCurveTo(0, -63, -28, -54);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(0, -86); ctx.lineTo(0, -58);
  ctx.moveTo(-28, -64); ctx.quadraticCurveTo(0, -75, 28, -64);
  ctx.stroke();
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#bfe2f2';
    for (let i = 0; i < 3; i++) {
      const wy = -34 + i * 24;
      ctx.beginPath();
      ctx.roundRect(side * 24 - 6, wy, 12, 15, 4);
      ctx.fill();
    }
  }

  // Cargo pod slung under the belly, stencilled with the post mark.
  ctx.fillStyle = '#e8dfca';
  ctx.beginPath();
  ctx.roundRect(-19, 30, 38, 58, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(60,50,36,0.45)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = EMBER;
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('POST', 0, 58);
  ctx.font = 'bold 10px system-ui, sans-serif';
  ctx.fillStyle = INK;
  ctx.fillText('AP-7', 0, 73);

  // Tail: fin rising toward the viewer, stabiliser across.
  ctx.fillStyle = EMBER;
  ctx.beginPath();
  ctx.moveTo(-7, 96);
  ctx.lineTo(0, 152);
  ctx.lineTo(7, 96);
  ctx.lineTo(5, 78);
  ctx.lineTo(-5, 78);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#fff4e0';
  ctx.beginPath();
  ctx.arc(0, 122, 6.5, 0, TAU);
  ctx.fill();
  ctx.fillStyle = EMBER_DARK;
  ctx.font = 'bold 10px system-ui, sans-serif';
  ctx.fillText('A', 0, 126);
  const stabGrad = ctx.createLinearGradient(0, 96, 0, 126);
  stabGrad.addColorStop(0, CREAM);
  stabGrad.addColorStop(1, CREAM_SHADE);
  ctx.fillStyle = stabGrad;
  ctx.beginPath();
  ctx.moveTo(-88, 108);
  ctx.lineTo(-14, 94);
  ctx.lineTo(14, 94);
  ctx.lineTo(88, 108);
  ctx.lineTo(84, 122);
  ctx.lineTo(12, 112);
  ctx.lineTo(-12, 112);
  ctx.lineTo(-84, 122);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(60,50,36,0.35)';
  ctx.stroke();
  for (const side of [-1, 1]) {
    ctx.fillStyle = EMBER;
    ctx.beginPath();
    ctx.moveTo(side * 88, 108);
    ctx.lineTo(side * 64, 102);
    ctx.lineTo(side * 65, 116);
    ctx.lineTo(side * 84, 122);
    ctx.closePath();
    ctx.fill();
  }

  // Fixed gear with wheel spats.
  for (const side of [-1, 1]) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(side * 22, 44);
    ctx.lineTo(side * 40, 84);
    ctx.stroke();
    ctx.fillStyle = EMBER;
    ctx.beginPath();
    ctx.ellipse(side * 42, 92, 9, 16, side * 0.12, 0, TAU);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.ellipse(side * 42, 100, 6.5, 9, 0, 0, TAU);
    ctx.fill();
  }

  // Propeller: blurred disc + two blade ghosts, spinner at the nose.
  const propAlpha = 0.10 + plane.throttle * 0.16;
  ctx.fillStyle = `rgba(220,235,248,${propAlpha})`;
  ctx.beginPath();
  ctx.ellipse(0, -122, 86, 15, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = `rgba(240,248,255,${propAlpha + 0.14})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(0, -122, 86, 15, 0, 0, TAU);
  ctx.stroke();
  const bladeAngle = time * (6 + plane.throttle * 46);
  for (let i = 0; i < 2; i++) {
    const a = bladeAngle + i * Math.PI;
    ctx.strokeStyle = 'rgba(28,36,46,0.55)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(0, -122);
    ctx.lineTo(Math.cos(a) * 82, -122 + Math.sin(a) * 13);
    ctx.stroke();
  }
  ctx.fillStyle = EMBER;
  ctx.beginPath();
  ctx.ellipse(0, -122, 11, 8, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffd9c4';
  ctx.beginPath();
  ctx.ellipse(-3, -125, 4, 2.6, -0.4, 0, TAU);
  ctx.fill();

  // Navigation lights: red port, green starboard, white tail strobe.
  const nav = (x, y, color, r = 5) => {
    const glow = ctx.createRadialGradient(x, y, 0.5, x, y, r * 4.4);
    glow.addColorStop(0, color);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - r * 4.4, y - r * 4.4, r * 8.8, r * 8.8);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(x, y, r * 0.42, 0, TAU); ctx.fill();
  };
  nav(-226, 12, 'rgba(255,60,50,0.9)');
  nav(226, 12, 'rgba(60,255,140,0.9)');
  if (Math.sin(time * 4.6) > 0.86) nav(0, 148, 'rgba(255,255,255,0.95)', 6);
  // Red anti-collision beacon on the fin, breathing.
  const beaconPulse = 0.45 + 0.55 * Math.max(0, Math.sin(time * 3.1));
  nav(0, 96, `rgba(255,70,60,${0.85 * beaconPulse})`, 4.5);

  ctx.restore();
}

/**
 * Cockpit foreground: pillars, glareshield, nose and prop arc.
 * The instrument panel itself lives in hud-instruments.js.
 */
export function drawCockpitFrame(ctx, W, H, plane, time) {
  // Nose cowling sweeping in from the bottom centre.
  const noseGrad = ctx.createLinearGradient(0, H * 0.62, 0, H * 0.86);
  noseGrad.addColorStop(0, '#f6efdd');
  noseGrad.addColorStop(1, '#c9bb9c');
  ctx.fillStyle = noseGrad;
  ctx.beginPath();
  ctx.moveTo(W * 0.335, H * 0.86);
  ctx.bezierCurveTo(W * 0.38, H * 0.70, W * 0.45, H * 0.645, W * 0.5, H * 0.64);
  ctx.bezierCurveTo(W * 0.55, H * 0.645, W * 0.62, H * 0.70, W * 0.665, H * 0.86);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = EMBER;
  ctx.beginPath();
  ctx.moveTo(W * 0.472, H * 0.648);
  ctx.lineTo(W * 0.528, H * 0.648);
  ctx.lineTo(W * 0.545, H * 0.86);
  ctx.lineTo(W * 0.455, H * 0.86);
  ctx.closePath();
  ctx.fill();

  // Prop arc over the nose.
  const propAlpha = 0.07 + plane.throttle * 0.13;
  ctx.strokeStyle = `rgba(235,246,255,${propAlpha + 0.12})`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.635, W * 0.185, H * 0.17, 0, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();
  ctx.fillStyle = `rgba(220,235,248,${propAlpha})`;
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.635, W * 0.185, H * 0.17, 0, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
  const bladeAngle = time * (6 + plane.throttle * 46);
  ctx.strokeStyle = 'rgba(28,36,46,0.4)';
  ctx.lineWidth = 9;
  for (let i = 0; i < 2; i++) {
    const a = bladeAngle + i * Math.PI;
    ctx.beginPath();
    ctx.moveTo(W * 0.5, H * 0.635);
    ctx.lineTo(W * 0.5 + Math.cos(a) * W * 0.18, H * 0.635 + Math.sin(a) * H * 0.165);
    ctx.stroke();
  }
  ctx.fillStyle = EMBER;
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.635, 15, 11, 0, 0, TAU);
  ctx.fill();

  // Windshield pillars and header.
  ctx.fillStyle = '#141e29';
  const pillar = (mirror) => {
    ctx.beginPath();
    if (!mirror) {
      ctx.moveTo(0, 0); ctx.lineTo(W * 0.085, 0);
      ctx.lineTo(W * 0.205, H * 0.78); ctx.lineTo(W * 0.085, H * 0.86);
      ctx.lineTo(0, H * 0.86);
    } else {
      ctx.moveTo(W, 0); ctx.lineTo(W * 0.915, 0);
      ctx.lineTo(W * 0.795, H * 0.78); ctx.lineTo(W * 0.915, H * 0.86);
      ctx.lineTo(W, H * 0.86);
    }
    ctx.closePath(); ctx.fill();
  };
  pillar(false); pillar(true);
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(W, 0); ctx.lineTo(W, H * 0.045);
  ctx.quadraticCurveTo(W * 0.5, H * 0.085, 0, H * 0.045);
  ctx.closePath(); ctx.fill();
  // Centre post.
  ctx.fillRect(W * 0.494, 0, W * 0.012, H * 0.30);
  // Rivet glints on the pillars.
  ctx.fillStyle = 'rgba(190,210,228,0.5)';
  for (let i = 0; i < 5; i++) {
    ctx.beginPath(); ctx.arc(W * (0.045 + i * 0.028), H * (0.10 + i * 0.15), 2.2, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(W * (0.955 - i * 0.028), H * (0.10 + i * 0.15), 2.2, 0, TAU); ctx.fill();
  }
}

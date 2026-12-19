// main.js — AURORA POST: night freight over the Skerra fjords.
//
// You fly the mail plane AP-7 out of Skerra Strip under the aurora:
// thread three lit gates along the fjord, drop the mail crate into the
// flare circle at Holmvik, circle low over a stranded boat's flare off
// Fyrtarn Light so the coast guard can find her, then bring the aeroplane
// home and grease the landing. Wind, fuel, hull and the stall all have
// opinions about how you do it.
//
// Screens: title -> briefing -> flying <-> paused -> debrief / crash.
// Views: chase (C) and a full instrument cockpit. Keyboard and mouse both
// fly her; every sound is synthesised; nothing leaves the machine.

import {
  createFlightState, stepFlight, evaluateLanding, scoreNight,
  clamp, knots, wrapAngle,
} from './flight-physics.js';
import { RUNWAY, terrainHeight } from './terrain.js';
import {
  DIFFICULTIES, createRoute, checkRingCrossing, createCargo, stepCargo,
  gradeDrop, stepRescue, horizontalDistance, distance3d, bearingTo,
} from './missions.js';
import { WorldRenderer } from './world-renderer.js';
import { drawChasePlane, drawCockpitFrame } from './aircraft-art.js';
import { drawHud, drawCockpitPanel, drawObjectiveMarker, roundedPanel, wrapText, HUD_AMBER, HUD_CYAN } from './hud-instruments.js';
import { AudioEngine } from './audio-engine.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;
const renderer = new WorldRenderer(canvas);
const audio = new AudioEngine();

const params = new URLSearchParams(location.search);
const shot = params.get('shot');

const game = {
  screen: 'title', // title | briefing | flying | paused | debrief | crashed
  difficultyId: 'standard',
  plane: createFlightState(),
  objectives: createRoute('standard'),
  objectiveIndex: 0,
  cargo: null,
  crateReloadAt: 0,
  spareCrates: 3,
  bonusPoints: 0,
  elapsed: 0,
  time: 0,
  view: 'chase',
  message: '',
  messageUntil: 0,
  landing: null,
  finishAt: 0,
  crashReason: '',
  invertPitch: false,
  showHelp: false,
  startedFlying: false,
  results: null,
  gateMisses: 0,
  dropsUsed: 0,
};

const keys = new Set();
const mouse = { down: false, startX: 0, startY: 0, dx: 0, dy: 0 };
let buttons = [];

function difficulty() {
  return DIFFICULTIES[game.difficultyId];
}

function currentObjective() {
  return game.objectives[game.objectiveIndex] ?? null;
}

function say(message, seconds = 3.2) {
  game.message = message;
  game.messageUntil = game.time + seconds;
}

function resetNight() {
  game.plane = createFlightState();
  game.objectives = createRoute(game.difficultyId);
  game.objectiveIndex = 0;
  game.cargo = null;
  game.spareCrates = 3;
  game.bonusPoints = 0;
  game.elapsed = 0;
  game.landing = null;
  game.results = null;
  game.crashReason = '';
  game.startedFlying = false;
  game.gateMisses = 0;
  game.dropsUsed = 0;
  game.view = 'chase';
  say('FULL POWER, THEN EASE HER OFF AT 55 KNOTS', 5);
}

function windAt(time) {
  const d = difficulty();
  const gust = Math.sin(time * 0.37) * 0.6 + Math.sin(time * 1.13 + 2.1) * 0.4;
  const strength = Math.max(0, d.wind + gust * d.gust);
  // A working breeze off the north-west, veering a little with the gusts.
  const fromAngle = -0.72 + Math.sin(time * 0.05) * 0.18;
  return {
    x: -Math.sin(fromAngle) * strength * -1,
    z: -Math.cos(fromAngle) * strength,
    strength,
    fromDegrees: Math.round(((fromAngle * 180 / Math.PI) + 360) % 360),
  };
}

function windText() {
  const wind = windAt(game.time);
  return `WIND ${String(wind.fromDegrees).padStart(3, '0')}°/${Math.round(knots(wind.strength))}KT`;
}

// ------------------------------------------------------------------ input
function readStick() {
  let pitch = 0, roll = 0;
  if (keys.has('arrowup') || keys.has('w')) pitch += 1;
  if (keys.has('arrowdown') || keys.has('s')) pitch -= 1;
  if (keys.has('arrowleft') || keys.has('a')) roll -= 1;
  if (keys.has('arrowright') || keys.has('d')) roll += 1;
  if (mouse.down) {
    roll += clamp(mouse.dx / 190, -1, 1);
    pitch += clamp(-mouse.dy / 190, -1, 1);
  }
  if (game.invertPitch) pitch = -pitch;
  return { pitch: clamp(pitch, -1, 1), roll: clamp(roll, -1, 1) };
}

function completeObjective(points, message) {
  const objective = currentObjective();
  if (objective) objective.done = true;
  game.bonusPoints += points;
  game.objectiveIndex += 1;
  say(message, 3.6);
  audio.success();
}

function dropCrate() {
  const objective = currentObjective();
  if (game.screen !== 'flying' || game.plane.onGround) return;
  if (!objective || objective.type !== 'drop') {
    say('THE CRATE STAYS PUT UNTIL HOLMVIK', 2.4);
    return;
  }
  if (game.cargo && !game.cargo.landed) return;
  if (game.time < game.crateReloadAt) {
    say('SPARE CRATE BEING RIGGED…', 1.8);
    return;
  }
  game.cargo = createCargo(game.plane);
  game.dropsUsed += 1;
  audio.dropWhistle();
  say('CRATE AWAY!', 2.2);
}

function finishNight(landing) {
  game.landing = landing;
  const done = game.objectives.filter((o) => o.done).length;
  const scored = scoreNight({
    objectivesDone: done,
    objectivesTotal: game.objectives.length,
    seconds: game.elapsed,
    fuelLeft: game.plane.fuel,
    hullLeft: game.plane.hull,
    landingGrade: landing.grade,
    difficultyMult: difficulty().scoreMult,
  });
  game.results = { ...scored, bonusPoints: game.bonusPoints, total: scored.total + game.bonusPoints };
  game.results.grade = game.results.total >= 9800 ? 'S'
    : game.results.total >= 8300 ? 'A'
      : game.results.total >= 6500 ? 'B'
        : game.results.total >= 4500 ? 'C' : 'D';
  game.screen = 'debrief';
  audio.success();
}

function crash(reason) {
  game.crashReason = reason;
  game.screen = 'crashed';
  audio.crash();
}

function handleTouchdown(events) {
  const plane = game.plane;
  const ground = terrainHeight(plane.x, plane.z);
  const landing = evaluateLanding(plane, RUNWAY, events.touchdownVspeed);
  audio.thump(clamp(Math.abs(events.touchdownVspeed) / 7, 0.15, 1));

  if (ground < 1.5 && events.touchdownSpeed > 16) {
    crash('You ditched in the fjord. The mail is wet, the boat crews are kind, and AP-7 will not fly again tonight.');
    return;
  }
  if (landing.crashed || ground > 60) {
    crash(ground > 60
      ? 'The ridge arrived before the runway did. The aurora keeps the pieces.'
      : `That arrival bent her beyond flying (${landing.reasons.join(', ')}). The strip crew will tow what is left.`);
    return;
  }
  plane.hull = clamp(plane.hull - landing.damage, 0, 100);
  if (plane.hull <= 0) {
    crash('One arrival too many — the airframe gave up on the strip.');
    return;
  }
  const objective = currentObjective();
  if (landing.onRunway && objective && objective.type === 'land') {
    objective.done = true;
    game.finishAt = game.time + 2.4; // roll out, then the debrief
    game.landing = landing;
    say(landing.grade === 'greased' ? 'GREASED IT. WELCOME HOME.' : 'DOWN AND ROLLING. WELCOME HOME.', 3.4);
  } else if (landing.onRunway) {
    say('DOWN AT SKERRA — CREW WILL FUEL AND PATCH HER. JOBS REMAIN.', 4);
  } else {
    say(`OFF-FIELD ARRIVAL (${landing.reasons.join(', ')}). TAXI CLEAR AND TRY AGAIN.`, 4.2);
    audio.warning();
  }
}

// ------------------------------------------------------------------- step
function stepGame(dt) {
  const plane = game.plane;
  const stick = readStick();
  let throttleDelta = 0;
  if (keys.has('shift') || keys.has('r') || keys.has('pageup')) throttleDelta += 0.55;
  if (keys.has('control') || keys.has('f') || keys.has('pagedown')) throttleDelta -= 0.55;

  const wind = windAt(game.time);
  const prev = { x: plane.x, y: plane.y, z: plane.z };
  const ground = terrainHeight(plane.x, plane.z);
  const events = stepFlight(plane, {
    pitchCmd: stick.pitch,
    rollCmd: stick.roll,
    throttleDelta,
    brake: keys.has(' '),
  }, dt, {
    windX: plane.onGround ? 0 : wind.x,
    windZ: plane.onGround ? 0 : wind.z,
    groundHeight: ground,
    fuelBurn: difficulty().fuelBurn,
  });

  if (events.liftedOff) {
    game.startedFlying = true;
    say('AIRBORNE — FOLLOW THE AMBER DIAMOND', 3.4);
  }
  if (game.startedFlying && game.screen === 'flying') game.elapsed += dt;
  if (events.touchedDown) handleTouchdown(events);
  if (game.screen !== 'flying') return;

  // Ground crew: stopped on the strip, she drinks and mends.
  const objective = currentObjective();
  if (plane.onGround && plane.speed < 2 && Math.abs(plane.x) <= RUNWAY.halfWidth
    && plane.z > RUNWAY.zMin && plane.z < RUNWAY.zMax && !(objective && objective.type === 'land' && game.finishAt)) {
    plane.fuel = clamp(plane.fuel + dt * 7, 0, 100);
    plane.hull = clamp(plane.hull + dt * 5, 0, 100);
  }
  if (game.finishAt && game.time >= game.finishAt) {
    game.finishAt = 0;
    finishNight(game.landing);
    return;
  }
  if (plane.fuel <= 0 && plane.onGround && plane.speed < 1 && Math.abs(plane.x) > RUNWAY.halfWidth + 30) {
    crash('Out of fuel and out of runway, somewhere in the dark. The post walks home.');
    return;
  }
  if (Math.abs(plane.x) > 5400 || Math.abs(plane.z) > 5400) {
    say('EDGE OF THE CHART — TURN BACK TO THE FJORD', 2.2);
  }

  if (!objective) return;
  if (objective.type === 'ring' && !plane.onGround) {
    const crossing = checkRingCrossing(prev, plane, objective);
    if (crossing.hit) {
      const points = 250 + Math.round(crossing.centrality * 350);
      completeObjective(points, crossing.centrality > 0.72
        ? `DEAD CENTRE! +${points}` : `GATE CLEARED +${points}`);
      audio.gateChime(crossing.centrality);
    } else if (crossing.offCentre !== undefined && crossing.offCentre <= objective.radius * 2.1) {
      game.gateMisses += 1;
      say('GATE MISSED — CIRCLE BACK THROUGH THE GLOW', 3);
      audio.warning();
    }
  } else if (objective.type === 'rescue') {
    const wasDone = objective.done;
    stepRescue(objective, plane, dt);
    if (objective.done && !wasDone) {
      completeObjective(450, 'FIX MARKED — THE COAST GUARD HAS HER. +450');
    }
  }

  if (game.cargo && !game.cargo.landed) {
    stepCargo(game.cargo, dt, terrainHeight(game.cargo.x, game.cargo.z));
    if (game.cargo.landed) {
      const dropObjective = game.objectives.find((o) => o.type === 'drop');
      const graded = gradeDrop(game.cargo, dropObjective);
      if (graded.hit && currentObjective() === dropObjective) {
        completeObjective(graded.points, `${graded.label} — MAIL DELIVERED +${graded.points}`);
      } else if (currentObjective() === dropObjective) {
        game.bonusPoints += graded.points;
        game.crateReloadAt = game.time + 5;
        say(`${graded.label} (${Math.round(graded.dist)} m). SPARE CRATE IN 5s.`, 3.6);
        audio.warning();
      }
    }
  }
}

// ------------------------------------------------------------------ draw
function objectiveMarker() {
  const objective = currentObjective();
  if (!objective) return null;
  const target = objective.type === 'land'
    ? { x: RUNWAY.x, y: RUNWAY.elevation + 26, z: 0 }
    : { x: objective.x, y: objective.type === 'ring' ? objective.y : 46, z: objective.z };
  const projected = renderer.project(target);
  const margin = 74;
  if (projected && projected.x > margin && projected.x < W - margin
    && projected.y > margin && projected.y < H - margin) {
    return { x: projected.x, y: projected.y, offscreen: false, target };
  }
  // Off-screen or behind: pin the diamond to the edge, pointing the way.
  const relative = wrapAngle(bearingTo(game.plane, target) - game.plane.heading);
  const angle = relative - Math.PI / 2; // screen angle, 0 = right
  const rx = W / 2 - margin, ry = H / 2 - margin;
  const scale = Math.min(
    Math.abs(rx / Math.max(0.001, Math.cos(angle))),
    Math.abs(ry / Math.max(0.001, Math.sin(angle))),
  );
  return {
    x: W / 2 + Math.cos(angle) * scale,
    y: H / 2 + Math.sin(angle) * scale,
    offscreen: true,
    angle,
    target,
  };
}

function drawFlightScene() {
  const plane = game.plane;
  renderer.drawWorld({
    plane,
    view: game.view,
    time: game.time,
    objectives: game.objectives,
    currentIndex: game.objectiveIndex,
    cargo: game.cargo,
  });
  if (game.view === 'chase') {
    const projected = renderer.project(plane);
    const cx = projected ? projected.x : W / 2;
    const cy = projected ? projected.y + H * 0.055 : H * 0.60;
    drawChasePlane(ctx, cx, cy, 512, plane, game.time);
  } else {
    drawCockpitFrame(ctx, W, H, plane, game.time);
  }

  const objective = currentObjective();
  const marker = objectiveMarker();
  const distance = objective
    ? (objective.type === 'ring' ? distance3d(plane, objective) : horizontalDistance(plane, objective))
    : 0;
  drawObjectiveMarker(ctx, marker, objective, distance);

  drawHud(ctx, {
    width: W, height: H, plane,
    objective, objectiveIndex: game.objectiveIndex,
    objectivesTotal: game.objectives.length, objectives: game.objectives,
    score: game.bonusPoints + game.objectives.filter((o) => o.done).length * 1000,
    elapsed: game.elapsed,
    view: game.view,
    windText: windText(),
    message: game.time < game.messageUntil ? game.message : '',
  });

  if (game.view === 'cockpit') {
    drawCockpitPanel(ctx, W, H, plane, readStick());
  }

  // Rescue progress ring under the mission card.
  if (objective && objective.type === 'rescue' && objective.progress > 0) {
    const x = 22, y = 140, w = 348;
    roundedPanel(ctx, x, y, w, 40, 10);
    ctx.fillStyle = 'rgba(205,232,255,0.95)';
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('RESCUE FIX', x + 16, y + 25);
    ctx.fillStyle = 'rgba(10,26,44,0.8)';
    ctx.beginPath(); ctx.roundRect(x + 112, y + 11, w - 132, 17, 8); ctx.fill();
    ctx.fillStyle = '#ff8a70';
    const frac = clamp(objective.progress / objective.holdSeconds, 0, 1);
    ctx.beginPath(); ctx.roundRect(x + 114, y + 13, (w - 136) * frac, 13, 6); ctx.fill();
  }

  if (game.showHelp) drawHelpOverlay();
}

function button(x, y, w, h, label, action, options = {}) {
  const hover = mouse.hoverX >= x && mouse.hoverX <= x + w && mouse.hoverY >= y && mouse.hoverY <= y + h;
  buttons.push({ x, y, w, h, action });
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 12);
  ctx.fillStyle = options.selected ? 'rgba(255,178,64,0.92)' : hover ? 'rgba(38,84,120,0.92)' : 'rgba(10,28,48,0.82)';
  ctx.fill();
  ctx.strokeStyle = options.selected ? '#ffe2ae' : 'rgba(143,227,255,0.55)';
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.fillStyle = options.selected ? '#241503' : '#eaf6ff';
  ctx.font = `800 ${options.fontSize ?? 19}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(label, x + w / 2, y + h / 2 + (options.fontSize ?? 19) * 0.36);
  if (options.sub) {
    ctx.font = '500 13px system-ui, sans-serif';
    ctx.fillStyle = options.selected ? 'rgba(36,21,3,0.8)' : 'rgba(190,220,245,0.85)';
    ctx.fillText(options.sub, x + w / 2, y + h / 2 + 24);
  }
}

function drawTitle() {
  // The plane waits on the strip under the aurora; camera orbits slowly.
  const displayPlane = { ...game.plane, x: 0, y: RUNWAY.elevation + 2.2, z: -120, heading: 0.5, roll: 0, pitch: 0 };
  renderer.drawWorld({
    plane: displayPlane, view: 'orbit', time: game.time,
    objectives: game.objectives, currentIndex: 0, cargo: null,
  });
  const projected = renderer.project(displayPlane);
  if (projected) drawChasePlane(ctx, projected.x, projected.y, 430, { ...displayPlane, throttle: 0.12, speed: 0 }, game.time);

  // Title block, upper left where the sky is.
  ctx.textAlign = 'left';
  ctx.shadowColor = 'rgba(0,0,0,0.75)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = HUD_AMBER;
  ctx.font = '800 21px system-ui, sans-serif';
  ctx.fillText('S K E R R A   A I R   M A I L   ·   N I G H T   R U N', 56, 84);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 96px system-ui, sans-serif';
  ctx.fillText('AURORA POST', 50, 176);
  ctx.font = '600 25px system-ui, sans-serif';
  ctx.fillStyle = '#cfe9ff';
  ctx.fillText('Thread the gates. Drop the mail. Mark the rescue. Come home.', 56, 220);
  ctx.shadowBlur = 0;

  // Difficulty cards.
  const ids = Object.keys(DIFFICULTIES);
  ids.forEach((id, i) => {
    const d = DIFFICULTIES[id];
    const x = 56 + i * 252, y = H - 238;
    button(x, y, 236, 96, d.label, () => { game.difficultyId = id; audio.click(); }, {
      selected: game.difficultyId === id, fontSize: 20,
    });
    ctx.font = '500 13.5px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(220,240,255,0.92)';
    ctx.textAlign = 'left';
    wrapText(ctx, d.blurb, x + 4, y + 122, 230, 18, 2);
  });
  button(56, H - 96, 330, 62, 'READ THE NIGHT BRIEF  →', () => {
    audio.ensure(); audio.click();
    resetNight();
    game.screen = 'briefing';
  }, { fontSize: 20 });
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(205,232,255,0.9)';
  ctx.textAlign = 'left';
  ctx.fillText('WASD / arrows fly · Shift/Ctrl throttle · Space brake · G flaps · B drop · C cockpit · drag mouse to steer', 414, H - 58);
}

function drawBriefing() {
  renderer.drawWorld({
    plane: game.plane, view: 'chase', time: game.time,
    objectives: game.objectives, currentIndex: 0, cargo: null,
  });
  drawChasePlane(ctx, W / 2, H * 0.66, 470, game.plane, game.time);
  const x = W * 0.5 - 430, y = 54, w = 860, h = 520;
  roundedPanel(ctx, x, y, w, h, 20, 'rgba(5,16,30,0.88)', 'rgba(143,227,255,0.45)');
  ctx.textAlign = 'left';
  ctx.fillStyle = HUD_AMBER;
  ctx.font = '800 16px system-ui, sans-serif';
  ctx.fillText(`TONIGHT'S RUN · ${difficulty().label} · ${windText()}`, x + 42, y + 48);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 42px system-ui, sans-serif';
  ctx.fillText('The night brief', x + 42, y + 96);
  ctx.font = '500 18px system-ui, sans-serif';
  ctx.fillStyle = '#d7ecff';
  wrapText(ctx,
    'AP-7 is fuelled on Skerra Strip, nose north. Six jobs stand between you and breakfast. '
    + 'The amber diamond always points at the next one; the map (bottom right) keeps the fjord honest.',
    x + 42, y + 132, w - 84, 25, 3);
  game.objectives.forEach((objective, i) => {
    const oy = y + 212 + i * 43;
    ctx.fillStyle = HUD_AMBER;
    ctx.font = '900 19px system-ui, sans-serif';
    ctx.fillText(String(i + 1), x + 42, oy);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 18px system-ui, sans-serif';
    ctx.fillText(objective.title, x + 74, oy);
    ctx.fillStyle = 'rgba(205,232,255,0.88)';
    ctx.font = '500 15.5px system-ui, sans-serif';
    ctx.fillText(objective.brief, x + 330, oy);
  });
  ctx.font = '600 15.5px system-ui, sans-serif';
  ctx.fillStyle = '#ffe2ae';
  wrapText(ctx,
    'Watch the stall: slow + steep = the nose drops. Flaps (G) for landing, 75 kt over the fence, '
    + 'gentle sink. Stopped on the strip, the crew refuels and patches you.',
    x + 42, y + 482, w - 84, 22, 2);
  button(W / 2 - 190, y + h + 26, 380, 62, 'TAKE OFF  →', () => {
    audio.ensure(); audio.click();
    game.screen = 'flying';
  }, { fontSize: 22 });
}

function drawPause() {
  drawFlightScene();
  ctx.fillStyle = 'rgba(3,10,20,0.62)';
  ctx.fillRect(0, 0, W, H);
  const x = W / 2 - 260, y = H / 2 - 230;
  roundedPanel(ctx, x, y, 520, 460, 20, 'rgba(5,16,30,0.92)', 'rgba(143,227,255,0.45)');
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 44px system-ui, sans-serif';
  ctx.fillText('Holding pattern', W / 2, y + 72);
  ctx.font = '500 17px system-ui, sans-serif';
  ctx.fillStyle = '#d7ecff';
  ctx.fillText('The aurora waits. So does the mail.', W / 2, y + 106);
  button(W / 2 - 170, y + 140, 340, 56, 'RESUME  (P)', () => { game.screen = 'flying'; }, { fontSize: 20 });
  button(W / 2 - 170, y + 212, 340, 56, game.view === 'chase' ? 'COCKPIT VIEW  (C)' : 'CHASE VIEW  (C)', () => {
    game.view = game.view === 'chase' ? 'cockpit' : 'chase';
  }, { fontSize: 20 });
  button(W / 2 - 170, y + 284, 340, 56, audio.muted ? 'SOUND ON  (M)' : 'SOUND OFF  (M)', () => {
    audio.ensure(); audio.setMuted(!audio.muted);
  }, { fontSize: 20 });
  button(W / 2 - 170, y + 356, 340, 56, 'ABANDON THE NIGHT', () => {
    resetNight(); game.screen = 'title';
  }, { fontSize: 20 });
}

function drawHelpOverlay() {
  const x = W / 2 - 360, y = 92, w = 720, h = 500;
  roundedPanel(ctx, x, y, w, h, 18, 'rgba(5,16,30,0.92)', 'rgba(143,227,255,0.45)');
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 34px system-ui, sans-serif';
  ctx.fillText('Flying AP-7', x + 40, y + 56);
  const rows = [
    ['W / ↑  ·  S / ↓', 'Climb / descend (I inverts the stick)'],
    ['A D / ← →', 'Bank left / right — bank is how she turns'],
    ['Shift / Ctrl  (R / F)', 'Throttle up / down. Mouse wheel works too'],
    ['Mouse drag', 'Steer with the stick; release to centre'],
    ['Space', 'Wheel brakes on the ground'],
    ['G', 'Flaps — slower stall, more drag. Landing friend'],
    ['B', 'Drop the mail crate (over Holmvik)'],
    ['C', 'Chase view ⇄ instrument cockpit'],
    ['P / Esc', 'Pause'], ['M', 'Mute'], ['H', 'This card'],
  ];
  rows.forEach(([key, what], i) => {
    const ry = y + 102 + i * 36;
    ctx.fillStyle = HUD_AMBER;
    ctx.font = '800 17px system-ui, sans-serif';
    ctx.fillText(key, x + 40, ry);
    ctx.fillStyle = '#d7ecff';
    ctx.font = '500 17px system-ui, sans-serif';
    ctx.fillText(what, x + 300, ry);
  });
}

function drawDebrief() {
  const plane = game.plane;
  renderer.drawWorld({
    plane, view: 'chase', time: game.time,
    objectives: game.objectives, currentIndex: -1, cargo: null,
  });
  const projected = renderer.project(plane);
  drawChasePlane(ctx, projected ? projected.x - 205 : W * 0.24, H * 0.64, 470, plane, game.time);

  const r = game.results;
  const x = W * 0.505, y = 42, w = W * 0.455, h = 596;
  roundedPanel(ctx, x, y, w, h, 20, 'rgba(5,16,30,0.90)', 'rgba(255,196,77,0.5)');
  ctx.textAlign = 'left';
  ctx.fillStyle = HUD_AMBER;
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.fillText(`NIGHT DEBRIEF · ${difficulty().label}`, x + 38, y + 44);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 40px system-ui, sans-serif';
  const headline = game.landing?.grade === 'greased' ? 'Greased it. Mail\'s home.'
    : game.landing?.grade === 'firm' ? 'Firm, honest, home.'
      : game.landing?.grade === 'hard' ? 'Home, with paperwork.'
        : 'Home, more or less.';
  ctx.fillText(headline, x + 38, y + 92);

  const done = game.objectives.filter((o) => o.done).length;
  const mm = Math.floor(game.elapsed / 60), ss = Math.floor(game.elapsed % 60);
  const lines = [
    [`Jobs done  ${done} / ${game.objectives.length}`, r.objectivePoints + r.completionBonus],
    ['Gate centres & drop bonuses', r.bonusPoints],
    [`Night clock  ${mm}:${String(ss).padStart(2, '0')}`, r.timeBonus],
    [`Fuel remaining  ${Math.round(plane.fuel)}%`, r.fuelBonus],
    [`Hull remaining  ${Math.round(plane.hull)}%`, r.hullBonus],
    [`Landing — ${game.landing?.grade ?? '—'}`, r.landingPoints],
  ];
  lines.forEach(([label, points], i) => {
    const ly = y + 148 + i * 41;
    ctx.fillStyle = 'rgba(215,236,255,0.95)';
    ctx.font = '600 19px system-ui, sans-serif';
    ctx.fillText(label, x + 38, ly);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 20px system-ui, sans-serif';
    ctx.fillText(`+${points}`, x + w - 38, ly);
    ctx.textAlign = 'left';
    ctx.strokeStyle = 'rgba(143,227,255,0.16)';
    ctx.beginPath(); ctx.moveTo(x + 38, ly + 14); ctx.lineTo(x + w - 38, ly + 14); ctx.stroke();
  });

  const totalY = y + 148 + lines.length * 41 + 24;
  ctx.fillStyle = HUD_AMBER;
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.fillText('TOTAL', x + 38, totalY);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 52px system-ui, sans-serif';
  ctx.fillText(String(r.total), x + 38, totalY + 56);
  // Grade stamp.
  ctx.save();
  ctx.translate(x + w - 92, totalY + 22);
  ctx.rotate(-0.14);
  ctx.strokeStyle = HUD_AMBER;
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(0, 0, 46, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = HUD_AMBER;
  ctx.font = '900 54px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(r.grade, 0, 20);
  ctx.restore();

  button(x + 38, y + h - 84, 240, 56, 'FLY AGAIN', () => {
    resetNight(); game.screen = 'briefing';
  }, { fontSize: 20 });
  button(x + 296, y + h - 84, 240, 56, 'TITLE', () => {
    resetNight(); game.screen = 'title';
  }, { fontSize: 20 });
}

function drawCrashed() {
  renderer.drawWorld({
    plane: game.plane, view: 'chase', time: game.time,
    objectives: game.objectives, currentIndex: game.objectiveIndex, cargo: null,
  });
  ctx.fillStyle = 'rgba(20,4,4,0.45)';
  ctx.fillRect(0, 0, W, H);
  const x = W / 2 - 400, y = H / 2 - 210, w = 800, h = 380;
  roundedPanel(ctx, x, y, w, h, 20, 'rgba(16,8,10,0.92)', 'rgba(255,106,94,0.55)');
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ff8a7a';
  ctx.font = '800 16px system-ui, sans-serif';
  ctx.fillText('A P - 7   I S   D O W N', W / 2, y + 54);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 46px system-ui, sans-serif';
  ctx.fillText('The night wins this one', W / 2, y + 108);
  ctx.font = '500 19px system-ui, sans-serif';
  ctx.fillStyle = '#f3d9d4';
  ctx.textAlign = 'left';
  wrapText(ctx, game.crashReason, x + 60, y + 158, w - 120, 28, 3);
  const done = game.objectives.filter((o) => o.done).length;
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,220,210,0.9)';
  ctx.font = '700 18px system-ui, sans-serif';
  ctx.fillText(`Jobs completed before the end: ${done} / ${game.objectives.length}`, W / 2, y + 262);
  button(W / 2 - 260, y + 292, 240, 56, 'TRY AGAIN', () => {
    resetNight(); game.screen = 'briefing';
  }, { fontSize: 20 });
  button(W / 2 + 20, y + 292, 240, 56, 'TITLE', () => {
    resetNight(); game.screen = 'title';
  }, { fontSize: 20 });
}

// ------------------------------------------------------------- shot poses
function setupShot(name) {
  resetNight();
  game.time = 14.2;
  if (name === 'cover') {
    game.screen = 'flying';
    game.plane = createFlightState({
      x: -122, y: 202, z: 560, heading: -0.18, pitch: 0.045, roll: 0.38,
      speed: 57, throttle: 0.78, fuel: 76, hull: 100, onGround: false, vspeed: 3.1,
    });
    game.elapsed = 74;
    game.bonusPoints = 0;
    say('', 0);
  } else if (name === 'cockpit') {
    game.screen = 'flying';
    game.view = 'cockpit';
    game.objectives.forEach((o, i) => { o.done = i < 5; });
    game.objectiveIndex = 5;
    game.plane = createFlightState({
      x: 20, y: 94, z: -780, heading: 0.02, pitch: -0.04, roll: -0.05,
      speed: 38.5, throttle: 0.34, fuel: 41, hull: 92, onGround: false,
      flaps: true, vspeed: -2.4,
    });
    game.elapsed = 312;
    game.bonusPoints = 1680;
  } else if (name === 'mission') {
    game.screen = 'flying';
    game.objectives[0].done = true;
    game.objectives[1].done = true;
    game.objectiveIndex = 2;
    game.plane = createFlightState({
      x: 430, y: 152, z: 1170, heading: 0.52, pitch: 0.01, roll: 0.34,
      speed: 45, throttle: 0.55, fuel: 63, hull: 100, onGround: false, vspeed: -0.6,
    });
    game.cargo = {
      x: 648, y: 92, z: 1408, vx: 18, vy: -7, vz: 12, landed: false,
    };
    game.elapsed = 188;
    game.bonusPoints = 980;
    say('CRATE AWAY!', 99);
  } else if (name === 'debrief') {
    game.objectives.forEach((o) => { o.done = true; });
    game.objectiveIndex = 6;
    game.plane = createFlightState({
      x: 0, y: RUNWAY.elevation + 2.2, z: 40, heading: 0.04, pitch: 0, roll: 0,
      speed: 0, throttle: 0, fuel: 38, hull: 94, onGround: true,
    });
    game.elapsed = 341;
    game.bonusPoints = 1730;
    finishNight({ grade: 'greased', onRunway: true, damage: 0, crashed: false, reasons: [] });
  } else if (name === 'title') {
    game.screen = 'title';
  }
  game.messageUntil = name === 'mission' ? game.time + 99 : 0;
  if (name === 'mission') game.message = 'CRATE AWAY!';
}

// ---------------------------------------------------------------- events
function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (W / rect.width),
    y: (event.clientY - rect.top) * (H / rect.height),
  };
}

canvas.addEventListener('pointermove', (event) => {
  const p = canvasPoint(event);
  mouse.hoverX = p.x; mouse.hoverY = p.y;
  if (mouse.down) {
    mouse.dx = p.x - mouse.startX;
    mouse.dy = p.y - mouse.startY;
  }
});
canvas.addEventListener('pointerdown', (event) => {
  audio.ensure();
  const p = canvasPoint(event);
  const hit = [...buttons].reverse().find((b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
  if (hit) { hit.action(); return; }
  mouse.down = true;
  mouse.startX = p.x; mouse.startY = p.y;
  mouse.dx = 0; mouse.dy = 0;
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointerup', () => {
  mouse.down = false;
  mouse.dx = 0; mouse.dy = 0;
});
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  audio.ensure();
  if (game.screen === 'flying') {
    game.plane.throttle = clamp(game.plane.throttle - Math.sign(event.deltaY) * 0.06, 0, 1);
  }
}, { passive: false });

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) event.preventDefault();
  audio.ensure();
  if (event.repeat) { keys.add(key); return; }
  keys.add(key);
  if (key === '1' || key === '2' || key === '3') {
    if (game.screen === 'title') game.difficultyId = ['calm', 'standard', 'storm'][Number(key) - 1];
  } else if (key === 'enter') {
    if (game.screen === 'title') { resetNight(); game.screen = 'briefing'; }
    else if (game.screen === 'briefing') game.screen = 'flying';
    else if (game.screen === 'debrief' || game.screen === 'crashed') { resetNight(); game.screen = 'briefing'; }
  } else if (key === 'c' && (game.screen === 'flying' || game.screen === 'paused')) {
    game.view = game.view === 'chase' ? 'cockpit' : 'chase';
    audio.click();
  } else if (key === 'g' && game.screen === 'flying') {
    game.plane.flaps = !game.plane.flaps;
    say(game.plane.flaps ? 'FLAPS DOWN' : 'FLAPS UP', 1.6);
    audio.click();
  } else if (key === 'b') {
    dropCrate();
  } else if ((key === 'p' || key === 'escape')) {
    if (game.screen === 'flying') game.screen = 'paused';
    else if (game.screen === 'paused') game.screen = 'flying';
  } else if (key === 'm') {
    audio.setMuted(!audio.muted);
    say(audio.muted ? 'SOUND OFF' : 'SOUND ON', 1.6);
  } else if (key === 'h') {
    game.showHelp = !game.showHelp;
  } else if (key === 'i') {
    game.invertPitch = !game.invertPitch;
    say(game.invertPitch ? 'STICK INVERTED (PULL = CLIMB)' : 'STICK NORMAL (W = CLIMB)', 2.2);
  }
});
window.addEventListener('keyup', (event) => keys.delete(event.key.toLowerCase()));
window.addEventListener('blur', () => { keys.clear(); mouse.down = false; });

// ------------------------------------------------------------------- loop
let lastTimestamp = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - lastTimestamp) / 1000, 0, 0.05);
  lastTimestamp = now;
  buttons = [];
  if (!shot) game.time += dt;

  if (game.screen === 'flying' && !shot) {
    const substeps = 2;
    for (let i = 0; i < substeps; i++) stepGame(dt / substeps);
  }

  switch (game.screen) {
    case 'title': drawTitle(); break;
    case 'briefing': drawBriefing(); break;
    case 'flying': drawFlightScene(); break;
    case 'paused': drawPause(); break;
    case 'debrief': drawDebrief(); break;
    case 'crashed': drawCrashed(); break;
    default: drawTitle();
  }

  audio.update({
    throttle: game.plane.throttle,
    speed: game.plane.speed,
    stalled: game.plane.stalled && game.screen === 'flying',
    running: game.screen === 'flying' || game.screen === 'briefing',
  });
}

if (shot) setupShot(shot);
window.__auroraPost = { game, setupShot, resetNight };
requestAnimationFrame(frame);

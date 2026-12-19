// main.js — Emberpost game flow: title and briefing screens, the sortie
// loop (physics, missions, cargo, particles, sound), pause, the debrief
// after landing, and the deterministic ?shot= scenes the screenshots are
// taken from. The renderer and HUD only ever draw what this file decides.

import { FlightRenderer } from './render3d.js';
import { FlightAudio } from './audio-engine.js';
import { FlightControls, CONTROL_HELP } from './input-controls.js';
import {
  RUNWAY, bearingTo, compassName, heightAboveGround, terrainHeight,
} from './world-data.js';
import {
  aircraftAxes, createAircraft, feet, knots, landingScore, stepFlight,
} from './flight-physics.js';
import {
  DIFFICULTIES, MISSION_DEFS, createMission, currentObjective, finishMission,
  formatClock, resolveDrop, updateMission,
} from './missions.js';
import {
  drawAltitudeTape, drawArtificialHorizon, drawCockpitDashboard,
  drawCompassTape, drawEngineCluster, drawMinimap, drawMissionStrip,
  drawObjectiveMarker, drawScoreCluster, drawSpeedTape, drawVignette,
  drawWarnings,
} from './hud-instruments.js';

const glCanvas = document.getElementById('gl-canvas');
const hudCanvas = document.getElementById('hud-canvas');
const hud = hudCanvas.getContext('2d');
const renderer = new FlightRenderer(glCanvas);
const audio = new FlightAudio();

const params = new URLSearchParams(location.search);
const shotName = params.get('shot');

const SHORT_BLURBS = {
  'lantern-circuit': 'Thread eight glowing lantern rings around the isles against the clock, then grease the landing home.',
  'medicine-run': 'Drop fever medicine by parachute over three island villages. Low and slow is accurate; the hills object.',
  'fogline-survey': 'Survey five lighthouse gates down in the fog, below 150 m, where the water hides the rocks.',
  'free-flight': 'No cargo, no clock. Tour the isles at dusk and practise your landings until the light goes.',
};

const game = {
  state: 'title',
  plane: createAircraft(),
  mission: createMission('lantern-circuit', 'calm'),
  selectedMission: 'lantern-circuit',
  selectedDifficulty: 'calm',
  cameraMode: 'orbit',
  crates: [],
  particles: [],
  time: 0,
  wind: { x: 1.6, z: 1.5 },
  message: '',
  messageUntil: 0,
  crashTimer: 0,
  crashReason: '',
  landedAt: null,
  bestScores: loadBestScores(),
};

function loadBestScores() {
  try {
    return JSON.parse(localStorage.getItem('emberpost-best') ?? '{}');
  } catch {
    return {};
  }
}

function saveBestScore(missionId, total) {
  if ((game.bestScores[missionId] ?? 0) >= total) return false;
  game.bestScores[missionId] = total;
  try {
    localStorage.setItem('emberpost-best', JSON.stringify(game.bestScores));
  } catch { /* private mode: the score still counts for this flight */ }
  return true;
}

// ------------------------------------------------------------------- menus
const screens = {
  title: document.getElementById('title-screen'),
  briefing: document.getElementById('briefing-screen'),
  pause: document.getElementById('pause-screen'),
  complete: document.getElementById('complete-screen'),
  crashed: document.getElementById('crashed-screen'),
};

function showScreen(name) {
  for (const [key, element] of Object.entries(screens)) {
    element.classList.toggle('hidden', key !== name);
  }
}

function buildMissionCards() {
  const holder = document.getElementById('mission-cards');
  holder.innerHTML = '';
  MISSION_DEFS.forEach((def, index) => {
    const card = document.createElement('button');
    card.className = 'mission-card' + (def.id === game.selectedMission ? ' selected' : '');
    const best = game.bestScores[def.id];
    card.innerHTML = `
      <div class="kind">${def.kind}</div>
      <h3>${def.title}</h3>
      <p>${SHORT_BLURBS[def.id]}</p>
      <div class="key-hint">${index + 1} · ${best ? `BEST ${best.toLocaleString('en-US')}` : 'NOT FLOWN YET'}</div>`;
    card.addEventListener('click', () => {
      audio.ensureStarted();
      audio.uiClick();
      game.selectedMission = def.id;
      buildMissionCards();
    });
    card.addEventListener('dblclick', () => openBriefing());
    holder.appendChild(card);
  });
}

function buildDifficultyPicker() {
  const holder = document.getElementById('difficulty-picker');
  holder.innerHTML = '';
  for (const [id, difficulty] of Object.entries(DIFFICULTIES)) {
    const button = document.createElement('button');
    button.textContent = difficulty.label;
    button.className = id === game.selectedDifficulty ? 'selected' : '';
    button.addEventListener('click', () => {
      audio.ensureStarted();
      audio.uiClick();
      game.selectedDifficulty = id;
      buildDifficultyPicker();
    });
    holder.appendChild(button);
  }
}

function buildPauseControls() {
  const holder = document.getElementById('pause-controls');
  holder.innerHTML = CONTROL_HELP
    .map(([key, what]) => `<div><b>${key}</b>${what}</div>`)
    .join('');
}

function openBriefing() {
  game.mission = createMission(game.selectedMission, game.selectedDifficulty);
  const mission = game.mission;
  document.getElementById('briefing-kind').textContent =
    `${mission.kind} · ${mission.difficulty.label}`.toUpperCase();
  document.getElementById('briefing-title').textContent = mission.title;
  document.getElementById('briefing-text').textContent = mission.briefing;
  const list = document.getElementById('briefing-objectives');
  list.innerHTML = mission.objectives.length
    ? mission.objectives.map((o) => `<li>${o.label}</li>`).join('')
    : '<li>Fly where the light looks best. Land when you are done.</li>';
  const wind = mission.difficulty.wind;
  document.getElementById('briefing-conditions').textContent =
    `Fuel ${mission.difficulty.fuel} gal · hull ${mission.difficulty.hull}% · ` +
    `wind ${Math.round(knots(wind))} kt from the north-west · score ×${mission.difficulty.scoreScale}`;
  game.state = 'briefing';
  showScreen('briefing');
}

function startSortie() {
  audio.ensureStarted();
  game.mission = createMission(game.selectedMission, game.selectedDifficulty);
  game.plane = createAircraft();
  game.plane.fuel = game.mission.difficulty.fuel;
  game.plane.hull = game.mission.difficulty.hull;
  game.crates = [];
  game.particles = [];
  game.landedAt = null;
  game.cameraMode = 'chase';
  renderer.snapCameraBehind(game.plane);
  const windSpeed = game.mission.difficulty.wind;
  game.wind = { x: windSpeed * 0.72, z: windSpeed * 0.69 };
  game.state = 'flying';
  showScreen(null);
  toast('Throttle up with Shift — rotate at 60 knots');
}

function backToTitle() {
  game.state = 'title';
  game.plane = createAircraft();
  game.cameraMode = 'orbit';
  game.crates = [];
  buildMissionCards();
  showScreen('title');
}

const toastElement = document.getElementById('toast');
let toastTimer = 0;
function toast(text, seconds = 3.2) {
  toastElement.textContent = text;
  toastElement.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastElement.classList.add('hidden'), seconds * 1000);
}

// ---------------------------------------------------------------- particles
function spawnParticle(particle) {
  if (game.particles.length > 900) game.particles.shift();
  game.particles.push({
    vx: 0, vy: 0, vz: 0, life: 1, maxLife: 1, size: 2, grow: 0, seed: Math.random() * 100,
    ...particle,
  });
}

function burst(x, y, z, count, color, speed, size, life) {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const lift = (Math.random() - 0.35) * speed;
    spawnParticle({
      x, y, z,
      vx: Math.cos(angle) * speed * Math.random(),
      vy: lift,
      vz: Math.sin(angle) * speed * Math.random(),
      life, maxLife: life,
      size: size * (0.6 + Math.random() * 0.8),
      grow: size * 0.8,
      color,
    });
  }
}

function updateParticles(dt) {
  for (const p of game.particles) {
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    p.vy += (p.buoyancy ?? 0) * dt;
    p.size += p.grow * dt;
  }
  game.particles = game.particles.filter((p) => p.life > 0);
}

function particleSprites() {
  return game.particles.map((p) => ({
    x: p.x, y: p.y, z: p.z,
    size: p.size,
    seed: p.seed,
    color: [p.color[0], p.color[1], p.color[2], p.color[3] * Math.max(0, p.life / p.maxLife)],
  }));
}

function emitFlightParticles(dt) {
  const plane = game.plane;
  if (plane.onGround || plane.speed < 20) return;
  const axes = aircraftAxes(plane.heading, plane.pitch, plane.roll);
  // Wingtip vapour when she is working: fast, banked or pulling.
  if (plane.speed > 46 || Math.abs(plane.roll) > 0.45) {
    for (const side of [-1, 1]) {
      spawnParticle({
        x: plane.x + axes.right.x * side * 5.6,
        y: plane.y + axes.right.y * side * 5.6 + 1.3,
        z: plane.z + axes.right.z * side * 5.6,
        vx: -axes.forward.x * 6, vy: -0.6, vz: -axes.forward.z * 6,
        life: 0.85, maxLife: 0.85, size: 1.1, grow: 1.9,
        color: [1, 0.92, 0.85, 0.2],
      });
    }
  }
  // Exhaust puffs at high throttle.
  if (plane.throttle > 0.72 && Math.random() < dt * 22) {
    spawnParticle({
      x: plane.x - axes.forward.x * 3.4,
      y: plane.y - 0.5,
      z: plane.z - axes.forward.z * 3.4,
      vx: -axes.forward.x * 11, vy: -1.2, vz: -axes.forward.z * 11,
      life: 0.7, maxLife: 0.7, size: 1.1, grow: 3.2,
      color: [0.45, 0.4, 0.42, 0.3],
    });
  }
}

// ------------------------------------------------------------------- cargo
function dropCargo() {
  const objective = currentObjective(game.mission);
  const plane = game.plane;
  if (game.state !== 'flying' || !objective || objective.type !== 'drop' || plane.onGround) {
    if (game.state === 'flying') toast('No crate to drop right now');
    return;
  }
  const axes = aircraftAxes(plane.heading, plane.pitch, plane.roll);
  game.crates.push({
    x: plane.x, y: plane.y - 1.6, z: plane.z,
    vx: axes.forward.x * plane.speed * 0.92,
    vy: axes.forward.y * plane.speed * 0.5,
    vz: axes.forward.z * plane.speed * 0.92,
    age: 0,
    settled: false,
  });
  audio.crateReleased();
  toast('Crate away — watch the drift');
}

function updateCrates(dt) {
  for (const crate of game.crates) {
    if (crate.settled) continue;
    crate.age += dt;
    const parachute = crate.age > 0.75;
    crate.vy += (parachute ? -9.81 * 0.16 : -9.81) * dt;
    if (parachute) {
      crate.vy = Math.max(crate.vy, -7.2);
      crate.vx += (game.wind.x - crate.vx) * dt * 0.55;
      crate.vz += (game.wind.z - crate.vz) * dt * 0.55;
    }
    crate.x += crate.vx * dt;
    crate.y += crate.vy * dt;
    crate.z += crate.vz * dt;
    const ground = Math.max(terrainHeight(crate.x, crate.z), 0);
    if (crate.y <= ground + 0.7) {
      crate.y = ground + 0.7;
      crate.settled = true;
      const result = resolveDrop(game.mission, crate.x, crate.z);
      if (result) {
        const good = result.distance <= 130;
        audio.crateLanded(good);
        burst(crate.x, crate.y + 2, crate.z, 26,
          good ? [0.55, 1, 0.6, 0.8] : [0.9, 0.75, 0.55, 0.7], 7, 2.4, 1.1);
        toast(good
          ? `Medicine delivered, ${Math.round(result.distance)} m from the square · +${result.points}`
          : `Crate down ${Math.round(result.distance)} m out · +${result.points}`, 4);
      }
    }
  }
}

// ------------------------------------------------------------- sortie logic
function handleFlightEvents(events) {
  const plane = game.plane;
  for (const event of events) {
    if (event === 'liftoff') {
      toast('Airborne — follow the amber marker');
      burst(plane.x, plane.y - 1, plane.z, 18, [0.95, 0.85, 0.7, 0.5], 5, 2.6, 0.9);
    } else if (event === 'touchdown' || event === 'hard-landing') {
      const hard = event === 'hard-landing';
      audio.touchdownRumble(hard);
      burst(plane.x, plane.y - 1.4, plane.z, hard ? 42 : 20,
        [0.92, 0.82, 0.68, 0.55], hard ? 10 : 6, 3, 1.1);
      game.landedAt = {
        sink: -plane.verticalSpeed,
        speed: plane.speed,
        score: landingScore(plane),
        time: game.time,
      };
      if (hard) toast('Hard arrival — the gear took that one');
      const objective = currentObjective(game.mission);
      if (objective?.type === 'land') {
        toast('Down on the strip — brake to a stop');
      } else if (game.mission.objectives.length > 0) {
        toast('Down early — the post still needs you airborne');
      }
    } else if (event === 'scrape') {
      if (Math.random() < 0.3) {
        burst(plane.x, plane.y - 1.5, plane.z, 4, [1, 0.75, 0.4, 0.8], 6, 1.4, 0.5);
      }
    } else if (event === 'crash' || event === 'splash') {
      beginCrash(event);
    }
  }
}

function beginCrash(kind) {
  if (game.state !== 'flying') return;
  const plane = game.plane;
  game.state = 'crashed-anim';
  game.crashTimer = 1.7;
  game.crashReason = kind;
  if (kind === 'splash') {
    audio.splash();
    burst(plane.x, 2, plane.z, 90, [0.85, 0.95, 1, 0.75], 13, 4.5, 1.6);
    burst(plane.x, 3, plane.z, 40, [1, 0.6, 0.3, 0.7], 8, 3.4, 1.2);
  } else {
    audio.crash();
    burst(plane.x, plane.y + 1, plane.z, 80, [1, 0.55, 0.22, 0.9], 14, 4.2, 1.5);
    burst(plane.x, plane.y + 2, plane.z, 50, [0.25, 0.22, 0.24, 0.75], 7, 5, 2.6);
  }
}

function showCrashedScreen() {
  const reasons = {
    splash: ['She ditched in the bay',
      'The sea took the mail, but the fishing boats were already turning toward you. ' +
      'Next time, keep the strip in sight and the speed above the stall.'],
    crash: ['She went down',
      'The isles are beautiful and entirely without mercy at low altitude. ' +
      'Watch the sink rate, keep her wings level, and let the speed do the work.'],
  };
  const [title, text] = reasons[game.crashReason] ?? reasons.crash;
  document.getElementById('crashed-title').textContent = title;
  document.getElementById('crashed-text').textContent = text;
  const mission = game.mission;
  document.getElementById('crashed-table').innerHTML = `
    <tr><td>Objectives flown</td><td>${mission.index} / ${mission.objectives.length}</td></tr>
    <tr><td>Score before the end</td><td>${mission.score.toLocaleString('en-US')}</td></tr>
    <tr><td>Time airborne</td><td>${formatClock(mission.elapsed)}</td></tr>`;
  game.state = 'crashed';
  showScreen('crashed');
}

function completeSortie() {
  const mission = game.mission;
  const plane = game.plane;
  const landingPoints = game.landedAt?.score ?? landingScore(plane);
  const tally = finishMission(mission, plane, landingPoints);
  const isBest = saveBestScore(mission.id, tally.total);
  audio.missionComplete();
  document.getElementById('complete-title').textContent = `${mission.title} — delivered`;
  document.getElementById('complete-summary').textContent =
    `Home before dark in ${formatClock(mission.elapsed)} on the ${mission.difficulty.label} evening. ` +
    (mission.ringsCentred ? `${mission.ringsCentred} rings dead centre. ` : '') +
    (mission.dropsLanded ? `${mission.dropsLanded} medicine crates delivered. ` : '') +
    (isBest ? 'A new best for this sortie.' : `Best so far: ${(game.bestScores[mission.id] ?? tally.total).toLocaleString('en-US')}.`);
  document.getElementById('complete-table').innerHTML = `
    <tr><td>Objectives</td><td>${mission.score.toLocaleString('en-US')}</td></tr>
    <tr><td>Landing (${landingPoints}/100)</td><td>${tally.landingBonus.toLocaleString('en-US')}</td></tr>
    <tr><td>Time bonus (par ${formatClock(tally.parSeconds)})</td><td>${tally.timeBonus.toLocaleString('en-US')}</td></tr>
    <tr><td>Fuel remaining (${plane.fuel.toFixed(0)} gal)</td><td>${tally.fuelBonus.toLocaleString('en-US')}</td></tr>
    <tr><td>Hull intact (${Math.round(plane.hull)}%)</td><td>${tally.hullBonus.toLocaleString('en-US')}</td></tr>
    <tr class="total"><td>Total</td><td>${tally.total.toLocaleString('en-US')}</td></tr>`;
  game.state = 'complete';
  game.cameraMode = 'orbit';
  showScreen('complete');
  burst(plane.x, plane.y + 6, plane.z, 60, [1, 0.8, 0.45, 0.9], 11, 2.6, 1.6);
}

function updateFlying(dt) {
  const plane = game.plane;
  const input = controls.readInput();
  const gust = 1 + Math.sin(game.time * 0.7) * 0.22 + Math.sin(game.time * 1.93) * 0.1;
  const env = { windX: game.wind.x * gust, windZ: game.wind.z * gust };

  const subSteps = 3;
  for (let i = 0; i < subSteps; i++) {
    const events = stepFlight(plane, input, dt / subSteps, env);
    handleFlightEvents(events);
    if (game.state !== 'flying') break;
  }
  if (game.state !== 'flying') return;

  const agl = heightAboveGround(plane.x, plane.y, plane.z);
  const missionEvents = updateMission(game.mission, plane, agl, dt);
  for (const event of missionEvents) {
    if (event.kind === 'ring') {
      const objective = game.mission.objectives[game.mission.index - 1];
      audio.ringChime(event.points > 800);
      burst(objective.x, objective.y, objective.z, 44, [1, 0.72, 0.3, 0.9], 13, 2.8, 1.2);
      toast(`${event.label} · +${event.points}`, 2.6);
    } else if (event.kind === 'gate') {
      audio.gateShutter();
      burst(plane.x, plane.y, plane.z, 24, [0.45, 0.95, 0.9, 0.8], 8, 2.4, 0.9);
      toast(`${event.label} surveyed · +${event.points}`, 2.6);
    } else if (event.kind === 'too-high') {
      toast(`Too high to survey — get below 150 m (${Math.round(agl)} m)`, 2.8);
    }
  }
  updateCrates(dt);
  emitFlightParticles(dt);
  if (plane.stalled && !plane.onGround) audio.stallAlarm();

  // Sortie ends when she stops on the strip with the work done.
  const objective = currentObjective(game.mission);
  if (plane.onGround && plane.speed < 2.5 && game.landedAt) {
    if (objective?.type === 'land') {
      completeSortie();
    } else if (game.mission.objectives.length === 0 && game.time - game.landedAt.time > 2) {
      toast('Lovely evening for it. Esc when you want a sortie.', 4);
      game.landedAt = null;
    }
  }
  if (plane.hull <= 0 && game.state === 'flying') beginCrash('crash');
}

// --------------------------------------------------------------------- HUD
function objectiveBannerText() {
  const mission = game.mission;
  const objective = currentObjective(mission);
  if (!objective) return 'Free flight — the dusk is yours';
  const total = mission.objectives.length;
  return `${objective.label}  ·  ${Math.min(mission.index + 1, total)}/${total}`;
}

function drawHud(width, height) {
  const plane = game.plane;
  hud.clearRect(0, 0, width, height);
  if (['title', 'briefing', 'complete', 'crashed'].includes(game.state)) {
    drawVignette(hud, width, height, 0);
    return;
  }
  const objective = currentObjective(game.mission);
  drawCompassTape(hud, width, plane.heading);
  drawMissionStrip(hud, width, game.mission, objectiveBannerText());
  const windKt = Math.round(knots(Math.hypot(game.wind.x, game.wind.z)));
  drawScoreCluster(hud, 18, 18, game.mission, `WIND ${windKt} KT NW`);

  if (game.cameraMode === 'cockpit') {
    drawCockpitDashboard(hud, width, height, plane, game.time);
  } else {
    const tapeH = Math.min(296, height * 0.42);
    const tapeY = height / 2 - tapeH / 2;
    drawSpeedTape(hud, 18, tapeY, tapeH, plane.speed, plane.stalled);
    drawAltitudeTape(hud, width - 134, tapeY, tapeH, plane.y, plane.verticalSpeed,
      Math.max(terrainHeight(plane.x, plane.z), 0));
    drawEngineCluster(hud, 18, height - 136, plane);
    const mapSize = Math.min(176, height * 0.245);
    drawMinimap(hud, width - mapSize - 18, height - mapSize - 18, mapSize, plane, objective);
    drawArtificialHorizon(hud, width / 2, height - 86, 62, plane.pitch, plane.roll);
  }

  if (objective && game.state === 'flying') {
    const target = objective.type === 'land'
      ? { x: RUNWAY.centerX, y: RUNWAY.elevation + 12, z: RUNWAY.centerZ - RUNWAY.length / 2 }
      : objective;
    const marker = renderer.project(target.x, target.y, target.z);
    const distText = marker.distance >= 1000
      ? `${(marker.distance / 1000).toFixed(1)} km`
      : `${Math.round(marker.distance)} m`;
    const bearing = compassName(bearingTo(plane.x, plane.z, target.x, target.z));
    drawObjectiveMarker(hud, marker, `${distText} ${bearing}`);
  }
  drawWarnings(hud, width, height, plane, '');
  drawVignette(hud, width, height, plane.onGround ? 0 : plane.speed);
}

// -------------------------------------------------------------------- input
const controls = new FlightControls(glCanvas, {
  onFirstGesture: () => audio.ensureStarted(),
  onThrottleWheel: (delta) => {
    if (game.state === 'flying') {
      game.plane.throttle = Math.max(0, Math.min(1, game.plane.throttle + delta));
    }
  },
  onAction: (action) => {
    audio.ensureStarted();
    if (action === 'dropCargo') dropCargo();
    else if (action === 'toggleCamera' && game.state === 'flying') {
      game.cameraMode = game.cameraMode === 'cockpit' ? 'chase' : 'cockpit';
      if (game.cameraMode === 'chase') renderer.snapCameraBehind(game.plane);
      toast(game.cameraMode === 'cockpit' ? 'Cockpit view' : 'Chase view', 1.6);
    } else if (action === 'toggleMute') {
      audio.setMuted(!audio.muted);
      toast(audio.muted ? 'Sound off' : 'Sound on', 1.6);
    } else if (action === 'togglePause') {
      if (game.state === 'flying') {
        game.state = 'paused';
        showScreen('pause');
      } else if (game.state === 'paused') {
        game.state = 'flying';
        showScreen(null);
      }
    } else if (action === 'restart' && ['flying', 'paused', 'crashed', 'complete'].includes(game.state)) {
      startSortie();
    } else if (action === 'confirm') {
      if (game.state === 'title') openBriefing();
      else if (game.state === 'briefing') startSortie();
      else if (game.state === 'complete' || game.state === 'crashed') startSortie();
    } else if (action.startsWith('choose') && game.state === 'title') {
      const index = Number(action.slice(-1)) - 1;
      if (MISSION_DEFS[index]) {
        game.selectedMission = MISSION_DEFS[index].id;
        buildMissionCards();
      }
    }
  },
});

document.getElementById('start-button').addEventListener('click', openBriefing);
document.getElementById('briefing-back').addEventListener('click', backToTitle);
document.getElementById('briefing-start').addEventListener('click', startSortie);
document.getElementById('pause-resume').addEventListener('click', () => {
  game.state = 'flying';
  showScreen(null);
});
document.getElementById('pause-restart').addEventListener('click', startSortie);
document.getElementById('pause-quit').addEventListener('click', backToTitle);
document.getElementById('complete-again').addEventListener('click', startSortie);
document.getElementById('complete-menu').addEventListener('click', backToTitle);
document.getElementById('crashed-retry').addEventListener('click', startSortie);
document.getElementById('crashed-menu').addEventListener('click', backToTitle);

// ------------------------------------------------------- screenshot scenes
// ?shot=cover|cockpit|cargo|complete poses the real game in a deterministic
// frame: same physics state, same renderer, same HUD the player sees.
function setupShotScene(name) {
  const plane = game.plane;
  game.state = 'flying';
  showScreen(null);
  if (name === 'cover') {
    game.mission = createMission('lantern-circuit', 'breezy');
    game.mission.index = 2;
    game.mission.objectives.forEach((o, i) => { o.done = i < 2; });
    game.mission.score = 2840;
    game.mission.elapsed = 97;
    Object.assign(plane, {
      x: -1718, y: 458, z: -1176, heading: -1.50, pitch: 0.04, roll: -0.26,
      speed: 66, throttle: 0.8, fuel: 41, hull: 96, onGround: false, verticalSpeed: 2.6,
    });
    game.time = 42;
    game.cameraMode = 'snap';
    // Wingtip vapour already streaming behind her.
    const axes = aircraftAxes(plane.heading, plane.pitch, plane.roll);
    for (let i = 0; i < 46; i++) {
      const back = i * 2.6;
      for (const side of [-1, 1]) {
        spawnParticle({
          x: plane.x + axes.right.x * side * 5.6 - axes.forward.x * back,
          y: plane.y + axes.right.y * side * 5.6 + 1.3 - back * 0.012,
          z: plane.z + axes.right.z * side * 5.6 - axes.forward.z * back,
          life: 1, maxLife: 1, size: 1.0 + i * 0.1,
          color: [1, 0.92, 0.85, 0.22 * (1 - i / 52)],
        });
      }
    }
    const ring = game.mission.objectives[2];
    burst(ring.x, ring.y, ring.z, 26, [1, 0.75, 0.35, 0.85], 16, 2.6, 1);
  } else if (name === 'cockpit') {
    game.mission = createMission('lantern-circuit', 'calm');
    game.mission.index = game.mission.objectives.length - 1;
    game.mission.objectives.forEach((o, i) => { o.done = i < game.mission.index; });
    game.mission.score = 6120;
    game.mission.elapsed = 284;
    Object.assign(plane, {
      x: 7, y: 84, z: 168, heading: Math.PI - 0.02, pitch: -0.065, roll: 0.05,
      speed: 37, throttle: 0.34, fuel: 23, hull: 92, onGround: false,
      verticalSpeed: -3.1, flaps: true,
    });
    game.time = 128;
    game.cameraMode = 'cockpit';
  } else if (name === 'cargo') {
    game.mission = createMission('medicine-run', 'breezy');
    game.mission.index = 1;
    game.mission.objectives[0].done = true;
    game.mission.score = 1180;
    game.mission.elapsed = 163;
    Object.assign(plane, {
      x: 1005, y: 218, z: -705, heading: 0.84, pitch: 0.03, roll: 0.24,
      speed: 45, throttle: 0.58, fuel: 34, hull: 100, onGround: false, verticalSpeed: 1.2,
    });
    game.crates = [{
      x: 1018, y: 150, z: -862, vx: 6, vy: -7, vz: -5, age: 3, settled: false,
    }];
    game.time = 86;
    game.cameraMode = 'snap';
    const axes = aircraftAxes(plane.heading, plane.pitch, plane.roll);
    for (let i = 0; i < 30; i++) {
      const back = i * 2.4;
      for (const side of [-1, 1]) {
        spawnParticle({
          x: plane.x + axes.right.x * side * 5.6 - axes.forward.x * back,
          y: plane.y + axes.right.y * side * 5.6 + 1.3,
          z: plane.z + axes.right.z * side * 5.6 - axes.forward.z * back,
          life: 1, maxLife: 1, size: 0.95 + i * 0.09,
          color: [1, 0.92, 0.85, 0.2 * (1 - i / 36)],
        });
      }
    }
  } else if (name === 'complete') {
    game.mission = createMission('lantern-circuit', 'breezy');
    game.mission.index = game.mission.objectives.length - 1;
    game.mission.objectives.forEach((o) => { o.done = true; });
    game.mission.score = 6480;
    game.mission.elapsed = 296;
    game.mission.ringsCentred = 5;
    Object.assign(plane, {
      x: 0, y: RUNWAY.elevation + 1.7, z: 735, heading: 0, pitch: 0, roll: 0,
      speed: 0, throttle: 0, fuel: 19, hull: 94, onGround: true, verticalSpeed: 0,
    });
    game.landedAt = { sink: 1.4, speed: 36, score: 91, time: 0 };
    game.time = 18.2;
    completeSortie();
    game.time = 18.2;
    game.particles = [];
  }
  renderer.snapCameraBehind(plane);
}

// ---------------------------------------------------------------- main loop
let viewWidth = 1280;
let viewHeight = 720;
function resize() {
  viewWidth = window.innerWidth;
  viewHeight = window.innerHeight;
  const ratio = shotName ? 1 : Math.min(window.devicePixelRatio || 1, 1.75);
  renderer.resize(viewWidth, viewHeight, ratio);
  hudCanvas.width = Math.round(viewWidth * ratio);
  hudCanvas.height = Math.round(viewHeight * ratio);
  hud.setTransform(ratio, 0, 0, ratio, 0, 0);
}
window.addEventListener('resize', resize);
resize();

buildMissionCards();
buildDifficultyPicker();
buildPauseControls();
if (shotName) {
  setupShotScene(shotName);
} else {
  showScreen('title');
}

let lastTimestamp = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastTimestamp) / 1000);
  lastTimestamp = now;
  if (shotName) {
    renderer.render({
      plane: game.plane,
      objectives: game.mission.objectives,
      objectiveIndex: game.mission.index,
      crates: game.crates,
      particles: particleSprites(),
      time: game.time,
      cameraMode: game.cameraMode,
      orbitShift: game.state === 'complete' || game.state === 'crashed' ? 13 : 0,
      windX: game.wind.x,
      windZ: game.wind.z,
    }, 0);
    drawHud(viewWidth, viewHeight);
    return;
  }
  if (game.state !== 'paused') {
    game.time += dt;
    if (game.state === 'flying') updateFlying(dt);
    else if (game.state === 'crashed-anim') {
      game.crashTimer -= dt;
      if (Math.random() < dt * 18) {
        burst(game.plane.x, game.plane.y + 2, game.plane.z, 3,
          [0.3, 0.27, 0.28, 0.7], 3, 4.5, 2.2);
      }
      if (game.crashTimer <= 0) showCrashedScreen();
    }
    updateParticles(dt);
  }
  audio.update(game.plane, game.state === 'flying');
  renderer.render({
    plane: game.plane,
    objectives: game.state === 'title' || game.state === 'briefing' ? [] : game.mission.objectives,
    objectiveIndex: game.mission.index,
    crates: game.crates,
    particles: particleSprites(),
    time: game.time,
    cameraMode: game.cameraMode,
    orbitShift: game.state === 'complete' || game.state === 'crashed' ? 13 : 0,
    windX: game.wind.x,
    windZ: game.wind.z,
  }, dt);
  drawHud(viewWidth, viewHeight);
}
requestAnimationFrame(frame);

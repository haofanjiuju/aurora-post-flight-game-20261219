// missions.js — the three Emberpost sorties and the scoring that makes
// throttle, fuel and hull into decisions: a ring circuit against the clock,
// medicine drops over the villages, and a low fogline survey between the
// lighthouses. Every sortie ends the same way: bring her home and land.

import { RUNWAY, VILLAGES, terrainHeight } from './world-data.js';

export const DIFFICULTIES = {
  calm: { label: 'Calm Dusk', fuel: 60, wind: 2.2, hull: 100, scoreScale: 1 },
  breezy: { label: 'Breezy', fuel: 48, wind: 5.5, hull: 100, scoreScale: 1.35 },
  storm: { label: 'Storm Front', fuel: 40, wind: 9.5, hull: 80, scoreScale: 1.8 },
};

function ring(x, y, z, radius, label) {
  return { type: 'ring', x, y, z, radius, label, done: false };
}

function dropTarget(village) {
  return {
    type: 'drop',
    x: village.x,
    y: Math.max(terrainHeight(village.x, village.z), 4),
    z: village.z,
    radius: 130,
    label: `Drop medicine over ${village.name}`,
    done: false,
  };
}

function surveyGate(x, z, label) {
  return {
    type: 'gate',
    x,
    y: Math.max(terrainHeight(x, z), 0) + 95,
    z,
    radius: 230,
    maxHeightAboveGround: 150,
    label,
    done: false,
  };
}

const landHome = () => ({
  type: 'land',
  x: RUNWAY.centerX,
  y: RUNWAY.elevation,
  z: RUNWAY.centerZ,
  radius: 0,
  label: 'Land on Emberholm Strip',
  done: false,
});

export const MISSION_DEFS = [
  {
    id: 'lantern-circuit',
    title: 'The Lantern Circuit',
    kind: 'Ring race',
    briefing:
      'Thread the eight lantern rings around the isles in order, then land ' +
      'back at Emberholm. Centred rings and a greased landing pay best; ' +
      'the clock is always running and so is the fuel gauge.',
    buildObjectives() {
      return [
        ring(120, 300, -420, 46, 'Ring 1 — out over the bay'),
        ring(-760, 360, -1180, 44, 'Ring 2 — Gullrock shoulder'),
        ring(-1980, 470, -1180, 42, 'Ring 3 — behind Gullrock'),
        ring(-420, 430, -2380, 42, 'Ring 4 — Moth Islet crossing'),
        ring(880, 520, -2620, 40, 'Ring 5 — Cinderpeak face'),
        ring(1780, 500, -1980, 40, 'Ring 6 — Lantern Light'),
        ring(2050, 380, -620, 42, 'Ring 7 — down the east shore'),
        ring(760, 300, 240, 44, 'Ring 8 — home over Pale Islet'),
        landHome(),
      ];
    },
  },
  {
    id: 'medicine-run',
    title: 'The Medicine Run',
    kind: 'Cargo drops',
    briefing:
      'Three villages are waiting on fever medicine before dark. Fly to each ' +
      'glowing drop zone, press B to release a crate, and mind the wind: a ' +
      'crate dropped high and fast drifts. Low and slow is accurate, but ' +
      'the hills are not forgiving. Land home when the hold is empty.',
    buildObjectives() {
      return [
        dropTarget(VILLAGES[0]),
        dropTarget(VILLAGES[1]),
        dropTarget(VILLAGES[2]),
        landHome(),
      ];
    },
  },
  {
    id: 'fogline-survey',
    title: 'Fogline Survey',
    kind: 'Low patrol',
    briefing:
      'The fog is eating the shipping lanes. Survey five lighthouse gates ' +
      'staying below 150 m above the ground so the camera can see the ' +
      'water, then climb home and land. High passes do not count: the ' +
      'survey only reads when you are down in the murk with it.',
    buildObjectives() {
      return [
        surveyGate(420, 260, 'Gate 1 — Emberholm Light'),
        surveyGate(-2750, 60, 'Gate 2 — West Sister Light'),
        surveyGate(-1280, -1420, 'Gate 3 — Gullrock Light'),
        surveyGate(-520, -3300, 'Gate 4 — Cinderpeak Light'),
        surveyGate(2050, -1900, 'Gate 5 — Lantern Light'),
        landHome(),
      ];
    },
  },
  {
    id: 'free-flight',
    title: 'Free Flight',
    kind: 'No orders',
    briefing:
      'No cargo, no clock, no orders. The whole dusk is yours: tour the ' +
      'isles, buzz the lighthouses, practise your landings. Press Esc and ' +
      'choose a sortie whenever the post calls again.',
    buildObjectives() {
      return [];
    },
  },
];

export function createMission(missionId, difficultyId = 'calm') {
  const def = MISSION_DEFS.find((m) => m.id === missionId) ?? MISSION_DEFS[0];
  const difficulty = DIFFICULTIES[difficultyId] ?? DIFFICULTIES.calm;
  return {
    id: def.id,
    title: def.title,
    kind: def.kind,
    briefing: def.briefing,
    difficultyId,
    difficulty,
    objectives: def.buildObjectives(),
    index: 0,
    score: 0,
    elapsed: 0,
    ringsCentred: 0,
    dropsLanded: 0,
    finished: false,
    log: [],
  };
}

export function currentObjective(mission) {
  return mission.objectives[mission.index] ?? null;
}

// Points for threading a ring, by how close to dead centre the plane passed.
export function ringScore(offsetMetres, radius) {
  const t = Math.max(0, 1 - offsetMetres / radius);
  return Math.round(250 + 750 * t * t);
}

// Points for a medicine crate, by where it came to rest.
export function dropScore(distanceMetres, radius) {
  if (distanceMetres > radius) return Math.max(0, Math.round(120 - distanceMetres * 0.4));
  const t = 1 - distanceMetres / radius;
  return Math.round(300 + 900 * t * t);
}

export function gateScore(heightAboveGround) {
  const t = Math.max(0, 1 - heightAboveGround / 150);
  return Math.round(300 + 500 * t);
}

// Advances the mission against the plane's position. `heightAboveGround` is
// passed in so this module stays free of renderer concerns. Returns event
// objects for the game layer: { kind: 'ring'|'gate'|'too-high', points }.
export function updateMission(mission, plane, heightAboveGround, dt) {
  const events = [];
  if (mission.finished) return events;
  mission.elapsed += dt;
  const objective = currentObjective(mission);
  if (!objective || objective.type === 'land' || objective.type === 'drop') return events;

  const dx = plane.x - objective.x;
  const dy = plane.y - objective.y;
  const dz = plane.z - objective.z;
  const distance = Math.hypot(dx, dy, dz);

  if (objective.type === 'ring' && distance <= objective.radius) {
    const points = Math.round(ringScore(distance, objective.radius) * mission.difficulty.scoreScale);
    mission.score += points;
    if (distance < objective.radius * 0.35) mission.ringsCentred += 1;
    objective.done = true;
    mission.index += 1;
    mission.log.push(`${objective.label}: +${points}`);
    events.push({ kind: 'ring', points, label: objective.label });
  }

  if (objective.type === 'gate') {
    const flat = Math.hypot(dx, dz);
    if (flat <= objective.radius) {
      if (heightAboveGround <= objective.maxHeightAboveGround) {
        const points = Math.round(gateScore(heightAboveGround) * mission.difficulty.scoreScale);
        mission.score += points;
        objective.done = true;
        mission.index += 1;
        mission.log.push(`${objective.label}: +${points}`);
        events.push({ kind: 'gate', points, label: objective.label });
      } else if (!objective.warnedAt || mission.elapsed - objective.warnedAt > 6) {
        objective.warnedAt = mission.elapsed;
        events.push({ kind: 'too-high', points: 0, label: objective.label });
      }
    }
  }
  return events;
}

// A crate has landed: score it against the current drop objective.
export function resolveDrop(mission, crateX, crateZ) {
  const objective = currentObjective(mission);
  if (!objective || objective.type !== 'drop') return null;
  const distance = Math.hypot(crateX - objective.x, crateZ - objective.z);
  const points = Math.round(dropScore(distance, objective.radius) * mission.difficulty.scoreScale);
  mission.score += points;
  mission.dropsLanded += 1;
  objective.done = true;
  mission.index += 1;
  mission.log.push(`${objective.label}: +${points} (${Math.round(distance)} m out)`);
  return { kind: 'drop', points, distance, label: objective.label };
}

// Final tally when the wheels stop on the strip: landing style, fuel left,
// hull intact, and a par-time bonus that rewards a brisk sortie.
export function finishMission(mission, plane, landingPoints) {
  const parSeconds = 120 + mission.objectives.length * 30;
  const timeBonus = Math.max(0, Math.round((parSeconds - mission.elapsed) * 4));
  const fuelBonus = Math.round(plane.fuel * 9);
  const hullBonus = Math.round(plane.hull * 4);
  const landingBonus = landingPoints * 8;
  const total = mission.score + timeBonus + fuelBonus + hullBonus + landingBonus;
  mission.finished = true;
  return { timeBonus, fuelBonus, hullBonus, landingBonus, total, parSeconds };
}

export function formatClock(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

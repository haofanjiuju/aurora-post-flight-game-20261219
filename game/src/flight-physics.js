// flight-physics.js — the Emberpost courier plane: throttle, lift, stall,
// banked turns, wind drift, fuel burn and touchdown judgement.
// Pure simulation with no DOM: stepFlight advances one fixed slice and the
// renderer simply draws wherever the state ended up. Units are metres,
// metres per second and radians; the HUD converts to knots and feet.

import { SEA_LEVEL, RUNWAY, isOnRunway, terrainHeight } from './world-data.js';

export const PLANE = {
  maxThrustAccel: 13.5, // m/s^2 at full throttle, before drag
  dragCoefficient: 0.00155, // quadratic drag; terminal speed ~93 m/s
  brakeDrag: 0.0042, // extra drag with the airbrake / flaps out
  gravity: 9.81,
  stallSpeed: 27, // m/s clean
  stallSpeedFlaps: 20, // m/s with flaps (Space) out
  rotateSpeed: 31, // m/s needed to lift off the strip
  maxPitch: 0.58,
  maxRoll: 1.02,
  gearHeight: 1.7, // fuselage datum above the ground when rolling
  fuelCapacity: 60,
};

export function createAircraft() {
  return {
    x: RUNWAY.centerX,
    y: RUNWAY.elevation + PLANE.gearHeight,
    z: RUNWAY.centerZ + RUNWAY.length / 2 - 60, // lined up, facing north
    heading: 0,
    pitch: 0,
    roll: 0,
    speed: 0,
    verticalSpeed: 0,
    throttle: 0,
    fuel: PLANE.fuelCapacity,
    hull: 100,
    onGround: true,
    stalled: false,
    flaps: false,
    engineOn: true,
    distanceFlown: 0,
    airTime: 0,
  };
}

// Unit vectors of the airframe. Local axes: right +x, up +y, nose -z.
export function aircraftAxes(heading, pitch, roll) {
  const cp = Math.cos(pitch);
  const forward = {
    x: Math.sin(heading) * cp,
    y: Math.sin(pitch),
    z: -Math.cos(heading) * cp,
  };
  const rightFlat = { x: Math.cos(heading), y: 0, z: Math.sin(heading) };
  const upFlat = {
    x: rightFlat.y * forward.z - rightFlat.z * forward.y,
    y: rightFlat.z * forward.x - rightFlat.x * forward.z,
    z: rightFlat.x * forward.y - rightFlat.y * forward.x,
  };
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const right = {
    x: rightFlat.x * cr - upFlat.x * sr,
    y: rightFlat.y * cr - upFlat.y * sr,
    z: rightFlat.z * cr - upFlat.z * sr,
  };
  const up = {
    x: rightFlat.x * sr + upFlat.x * cr,
    y: rightFlat.y * sr + upFlat.y * cr,
    z: rightFlat.z * sr + upFlat.z * cr,
  };
  return { forward, right, up };
}

export function stallSpeedFor(state) {
  return state.flaps ? PLANE.stallSpeedFlaps : PLANE.stallSpeed;
}

// How well the wing is flying: 1 above the stall, fading to 0 as speed dies.
// Drives sink, control authority and the buffet warning together.
export function liftFactor(state) {
  const v = state.speed / stallSpeedFor(state);
  return Math.max(0, Math.min(1, (v - 0.55) / 0.45));
}

function approach(current, target, rate, dt) {
  const step = rate * dt;
  if (current < target) return Math.min(target, current + step);
  return Math.max(target, current - step);
}

// input: { pitchInput -1..1 (positive climbs), rollInput -1..1 (positive
// banks right), throttleRate -1..1 per second, brake boolean }
// env: { windX, windZ } in m/s.
// Returns a list of event strings the game layer turns into sound and score:
// 'liftoff', 'touchdown', 'hard-landing', 'crash', 'splash', 'scrape'.
export function stepFlight(state, input, dt, env = { windX: 0, windZ: 0 }) {
  const events = [];
  if (dt <= 0) return events;
  state.flaps = !!input.brake;

  // --- throttle and fuel -------------------------------------------------
  if (state.engineOn && state.fuel > 0) {
    state.throttle = Math.max(0, Math.min(1, state.throttle + input.throttleRate * dt));
  } else {
    state.throttle = Math.max(0, state.throttle - dt * 0.8);
    if (state.fuel <= 0) state.engineOn = false;
  }
  const burn = (0.16 + state.throttle * 0.85) * 0.052 * dt;
  state.fuel = Math.max(0, state.fuel - (state.engineOn ? burn : 0));

  // --- stall: the nose drops and the wing stops holding you up -----------
  state.stalled = !state.onGround && state.speed < stallSpeedFor(state);

  // --- attitude ----------------------------------------------------------
  const authority = state.onGround ? 0.25 : 0.35 + 0.65 * liftFactor(state);
  const pitchTarget = state.stalled ? -0.38 : input.pitchInput * PLANE.maxPitch;
  state.pitch = approach(state.pitch, pitchTarget,
    state.stalled ? 1.5 : 1.15 * authority + 0.25, dt);
  const rollTarget = input.rollInput * PLANE.maxRoll;
  state.roll = approach(state.roll, rollTarget, 1.9 * authority + 0.3, dt);
  if (!state.onGround && Math.abs(input.rollInput) < 0.05) {
    state.roll = approach(state.roll, 0, 0.55, dt); // gentle self-levelling
  }

  // --- speed: thrust against drag, climbing trades speed for height ------
  const thrust = state.engineOn ? state.throttle * PLANE.maxThrustAccel : 0;
  const dragK = PLANE.dragCoefficient + (state.flaps ? PLANE.brakeDrag : 0);
  const drag = dragK * state.speed * state.speed;
  const gravityAlongPath = state.onGround ? 0 : PLANE.gravity * Math.sin(state.pitch) * 0.88;
  let accel = thrust - drag - gravityAlongPath;
  if (state.onGround) {
    accel -= state.speed * (state.flaps ? 0.16 : 0.035); // rolling friction / brakes
    if (state.throttle < 0.05 && state.speed < 2) accel = Math.min(accel, 0);
  }
  state.speed = Math.max(0, state.speed + accel * dt);

  // --- heading: banked turns, tighter when slow, capped for sanity -------
  if (!state.onGround) {
    const turnRate = Math.max(-0.6, Math.min(0.6,
      (Math.tan(state.roll) * PLANE.gravity) / Math.max(state.speed, 26)));
    state.heading += turnRate * dt;
  } else if (state.speed > 3) {
    state.heading += input.rollInput * 0.22 * dt * Math.min(1, state.speed / 18);
  }

  // --- integrate position -------------------------------------------------
  const { forward } = aircraftAxes(state.heading, state.pitch, 0);
  const sink = state.onGround ? 0 : (1 - liftFactor(state)) * 17;
  const vx = forward.x * state.speed + (state.onGround ? 0 : env.windX);
  const vz = forward.z * state.speed + (state.onGround ? 0 : env.windZ);
  const vy = state.onGround ? 0 : forward.y * state.speed - sink;
  state.verticalSpeed = vy;
  state.x += vx * dt;
  state.z += vz * dt;
  state.y += vy * dt;
  if (!state.onGround) {
    state.airTime += dt;
    state.distanceFlown += state.speed * dt;
  }

  // --- ground contact ------------------------------------------------------
  const groundY = Math.max(terrainHeight(state.x, state.z), SEA_LEVEL);
  const floorY = groundY + PLANE.gearHeight;
  if (state.onGround) {
    state.y = floorY;
    if (state.speed >= PLANE.rotateSpeed && input.pitchInput > 0.25 && isOnRunway(state.x, state.z, 30)) {
      state.onGround = false;
      state.y = floorY + 0.4;
      events.push('liftoff');
    } else if (!isOnRunway(state.x, state.z, 6) && state.speed > 16) {
      // Rolling off the strip into the grass at speed tears the gear up.
      state.hull = Math.max(0, state.hull - 22 * dt);
      events.push('scrape');
      if (state.hull <= 0) events.push('crash');
    }
  } else if (state.y <= floorY) {
    const verdict = classifyTouchdown(state, groundY);
    state.y = floorY;
    events.push(verdict.kind);
    if (verdict.damage > 0) state.hull = Math.max(0, state.hull - verdict.damage);
    if (verdict.kind === 'touchdown' || verdict.kind === 'hard-landing') {
      state.onGround = true;
      state.pitch = approach(state.pitch, 0, 10, dt);
      state.roll = approach(state.roll, 0, 10, dt);
      state.verticalSpeed = 0;
    }
  }
  return events;
}

// Judges a ground contact the way a check pilot would: where, how fast down,
// how banked, how fast along. Returns kind + hull damage.
export function classifyTouchdown(state, groundY) {
  const onStrip = isOnRunway(state.x, state.z, 4);
  const inSea = groundY <= SEA_LEVEL + 0.5 && terrainHeight(state.x, state.z) < SEA_LEVEL;
  const sink = -state.verticalSpeed;
  if (inSea) return { kind: 'splash', damage: 100 };
  if (Math.abs(state.roll) > 0.5) return { kind: 'crash', damage: 100 };
  if (sink > 11) return { kind: 'crash', damage: 100 };
  if (!onStrip) {
    // A forced landing on a beach or meadow: survivable if flown gently.
    if (sink <= 3.2 && state.speed <= 42 && Math.abs(state.roll) <= 0.22) {
      return { kind: 'hard-landing', damage: 26 };
    }
    return { kind: 'crash', damage: 100 };
  }
  if (sink > 6.5 || state.speed > 62) return { kind: 'hard-landing', damage: 34 };
  if (sink > 4.2) return { kind: 'hard-landing', damage: 12 };
  return { kind: 'touchdown', damage: 0 };
}

// 0..100 style points for a landing on the strip: gentle sink, on the
// centreline, at a sane speed, wings level.
export function landingScore(state) {
  if (!isOnRunway(state.x, state.z, 4)) return 0;
  const sink = Math.max(0, -state.verticalSpeed);
  const centre = Math.abs(state.x - RUNWAY.centerX) / (RUNWAY.width / 2);
  let score = 100;
  score -= sink * 9;
  score -= centre * 26;
  score -= Math.max(0, state.speed - 44) * 1.4;
  score -= Math.abs(state.roll) * 40;
  return Math.max(0, Math.round(score));
}

export function knots(metresPerSecond) {
  return metresPerSecond * 1.94384;
}

export function feet(metres) {
  return metres * 3.28084;
}

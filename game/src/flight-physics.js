// flight-physics.js — the aeroplane model for AURORA POST.
//
// A small, honest flight model rather than an arcade velocity hack:
//   * thrust fights quadratic drag, so the throttle sets a cruise speed;
//   * climbing trades speed for height (gravity along the flight path) and
//     diving buys it back;
//   * lift fades below the stall speed — the nose drops, the sink builds,
//     and only speed (nose down, power on) recovers it;
//   * turns come from bank: heading rate = g * tan(roll) / airspeed, so a
//     steep bank at low speed turns tight but bleeds energy;
//   * flaps lower the stall speed and add drag; brakes only bite on wheels;
//   * wind pushes the ground track sideways, which matters on final.
// Everything here is pure and deterministic so the test suite can fly it.

export const GRAVITY = 9.81;
export const STALL_SPEED_CLEAN = 25; // m/s, flaps up
export const STALL_SPEED_FLAPS = 19.5; // m/s, flaps down
export const MAX_SPEED = 96; // m/s structural / drag limit
export const GEAR_HEIGHT = 2.2; // fuselage datum above the wheels, metres

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const knots = (metresPerSecond) => metresPerSecond * 1.94384;
export const feet = (metres) => metres * 3.28084;
export const headingDegrees = (headingRad) => ((headingRad * 180) / Math.PI % 360 + 360) % 360;

export function stallSpeed(state) {
  return state.flaps ? STALL_SPEED_FLAPS : STALL_SPEED_CLEAN;
}

/** A fresh aeroplane parked on the runway threshold, engine idling. */
export function createFlightState(overrides = {}) {
  return {
    x: 0, y: 8.2, z: -330, // metres: east, up, north
    heading: 0, // radians, 0 = north, clockwise seen from above
    pitch: 0, // radians, positive = nose up
    roll: 0, // radians, positive = right wing down
    speed: 0, // m/s true airspeed along the flight path
    vspeed: 0, // m/s vertical, derived each step
    throttle: 0, // 0..1
    flaps: false,
    brake: false,
    onGround: true,
    stalled: false,
    fuel: 100, // percent of the night's tank
    hull: 100, // percent; hard arrivals and terrain strikes spend it
    airborneTime: 0,
    ...overrides,
  };
}

/**
 * Advance the aeroplane one step.
 * input: { pitchCmd, rollCmd } in -1..1, optional throttleSet (0..1) or
 *        throttleDelta (per second), flaps / brake booleans.
 * env:   { windX, windZ, groundHeight, fuelBurn } — wind in m/s,
 *        groundHeight sampled under the aeroplane, fuelBurn a multiplier.
 * Returns an events object: { liftedOff, touchedDown, stallWarning }.
 */
export function stepFlight(state, input, dt, env = {}) {
  const events = { liftedOff: false, touchedDown: false, stallWarning: false };
  if (dt <= 0) return events;
  dt = Math.min(dt, 0.05); // a hitching frame must not teleport the plane
  const windX = env.windX ?? 0;
  const windZ = env.windZ ?? 0;
  const ground = env.groundHeight ?? 0;
  const fuelBurn = env.fuelBurn ?? 1;

  // --- controls -----------------------------------------------------------
  if (input.throttleSet !== undefined) state.throttle = clamp(input.throttleSet, 0, 1);
  if (input.throttleDelta) state.throttle = clamp(state.throttle + input.throttleDelta * dt, 0, 1);
  if (state.fuel <= 0) state.throttle = 0; // a dry tank makes no thrust
  if (input.flaps !== undefined) state.flaps = !!input.flaps;
  state.brake = !!input.brake;

  const pitchCmd = clamp(input.pitchCmd ?? 0, -1, 1);
  const rollCmd = clamp(input.rollCmd ?? 0, -1, 1);

  // Attitude chases the stick with first-order lag — weight you can feel,
  // but never a fight. Control authority fades at very low speed.
  const authority = clamp(state.speed / 30, 0.25, 1);
  const targetRoll = state.onGround ? 0 : rollCmd * 1.02;
  state.roll += (targetRoll - state.roll) * Math.min(1, dt * 3.4 * authority);

  const vStall = stallSpeed(state);
  state.stalled = !state.onGround && state.speed < vStall;
  events.stallWarning = state.stalled;

  let targetPitch = pitchCmd * 0.40;
  if (state.onGround) targetPitch = Math.max(0, pitchCmd) * 0.16; // rotate, don't dig in
  if (state.stalled) targetPitch = Math.min(targetPitch, -0.34); // the nose drops by itself
  state.pitch += (targetPitch - state.pitch) * Math.min(1, dt * 2.6 * authority);
  state.pitch = clamp(state.pitch, -0.85, 0.62);

  // --- energy: thrust, drag, gravity along the path -----------------------
  const thrust = state.throttle * 8.6; // m/s^2 at full power, sea level
  let drag = 0.00155 * state.speed * state.speed;
  if (state.flaps) drag += 0.55 + 0.00045 * state.speed * state.speed;
  if (state.onGround) drag += 0.35; // rolling resistance
  if (state.brake && state.onGround) drag += 3.4;
  const gravityAlongPath = state.onGround ? 0 : GRAVITY * Math.sin(state.pitch);
  state.speed = clamp(state.speed + (thrust - drag - gravityAlongPath) * dt, 0, MAX_SPEED);

  // --- lift and the vertical ----------------------------------------------
  // Above the stall the flight path follows the nose. Below it, lift fades
  // with (v/vStall)^2 and the aeroplane mushes downward.
  const liftRatio = clamp(state.speed / vStall, 0, 1);
  const liftFactor = liftRatio * liftRatio;
  let vspeed = state.speed * Math.sin(state.pitch) * (0.25 + 0.75 * liftFactor);
  if (!state.onGround && liftFactor < 1) vspeed -= (1 - liftFactor) * 13;
  state.vspeed = state.onGround ? 0 : vspeed;

  // --- banked turn ----------------------------------------------------------
  if (!state.onGround) {
    const turnRate = (GRAVITY * Math.tan(clamp(state.roll, -1.15, 1.15))) / Math.max(state.speed, 17);
    state.heading = wrapAngle(state.heading + turnRate * dt);
  }

  // --- move -----------------------------------------------------------------
  const horizontal = state.speed * Math.cos(state.pitch);
  state.x += (Math.sin(state.heading) * horizontal + windX) * dt;
  state.z += (Math.cos(state.heading) * horizontal + windZ) * dt;
  state.y += state.vspeed * dt;

  // --- fuel -----------------------------------------------------------------
  const burn = (0.16 + state.throttle * state.throttle * 1.05) * fuelBurn; // %/s
  state.fuel = clamp(state.fuel - burn * dt, 0, 100);

  // --- ground contact ---------------------------------------------------------
  const floorY = ground + GEAR_HEIGHT;
  if (state.onGround) {
    state.y = floorY;
    state.pitch = Math.max(0, state.pitch * 0.9);
    const canFly = state.speed > vStall * 1.04 && pitchCmd > 0.12;
    if (canFly) {
      state.onGround = false;
      state.y = floorY + 0.4;
      state.vspeed = 1.2;
      events.liftedOff = true;
    }
  } else {
    state.airborneTime += dt;
    if (state.y <= floorY) {
      state.y = floorY;
      state.onGround = true;
      events.touchedDown = true;
      events.touchdownVspeed = state.vspeed;
      events.touchdownSpeed = state.speed;
      state.vspeed = 0;
      state.roll *= 0.3;
    }
  }
  return events;
}

/**
 * Grade an arrival. runway: { x, zMin, zMax, halfWidth, heading }.
 * Returns { onRunway, grade, damage, crashed, reasons[] } where grade is
 * 'greased' | 'firm' | 'hard' | 'crash' | 'off-field'.
 */
export function evaluateLanding(state, runway, touchdownVspeed) {
  const reasons = [];
  const along = state.z - (runway.zMin + runway.zMax) / 2;
  const halfLength = (runway.zMax - runway.zMin) / 2;
  const lateral = Math.abs(state.x - runway.x);
  const alignErr = Math.abs(wrapAngle(state.heading - runway.heading));
  const alignErrReciprocal = Math.abs(wrapAngle(state.heading - runway.heading - Math.PI));
  const aligned = Math.min(alignErr, alignErrReciprocal) < 0.22;
  const onRunway = lateral <= runway.halfWidth && Math.abs(along) <= halfLength && aligned;

  const sink = Math.abs(touchdownVspeed ?? state.vspeed);
  let damage = 0;
  if (sink > 2.2) { damage += (sink - 2.2) * 7; reasons.push(`sink ${sink.toFixed(1)} m/s`); }
  if (state.speed > 46) { damage += (state.speed - 46) * 0.9; reasons.push('fast over the fence'); }
  if (Math.abs(state.roll) > 0.32) { damage += 14; reasons.push('wing low at touchdown'); }
  if (!onRunway) { damage += 26; reasons.push(aligned ? 'off the strip' : 'not lined up with the strip'); }

  const crashed = sink > 7.5 || damage >= 70;
  let grade;
  if (crashed) grade = 'crash';
  else if (!onRunway) grade = 'off-field';
  else if (damage <= 1 && sink <= 1.1) grade = 'greased';
  else if (damage <= 10) grade = 'firm';
  else grade = 'hard';
  return { onRunway, grade, damage: Math.round(damage), crashed, sink, lateral, reasons };
}

/** Score a finished night's work. All inputs are plain numbers. */
export function scoreNight({ objectivesDone, objectivesTotal, seconds, fuelLeft, hullLeft, landingGrade, difficultyMult = 1 }) {
  const objectivePoints = objectivesDone * 1000;
  const completionBonus = objectivesDone === objectivesTotal ? 1500 : 0;
  const timeBonus = Math.max(0, Math.round(2400 - seconds * 4));
  const fuelBonus = Math.round(fuelLeft * 9);
  const hullBonus = Math.round(hullLeft * 7);
  const landingPoints = { greased: 900, firm: 550, hard: 220, 'off-field': 60, crash: 0 }[landingGrade] ?? 0;
  const total = Math.round(
    (objectivePoints + completionBonus + timeBonus + fuelBonus + hullBonus + landingPoints) * difficultyMult,
  );
  const grade = total >= 9500 ? 'S' : total >= 8000 ? 'A' : total >= 6200 ? 'B' : total >= 4200 ? 'C' : 'D';
  return { objectivePoints, completionBonus, timeBonus, fuelBonus, hullBonus, landingPoints, total, grade };
}

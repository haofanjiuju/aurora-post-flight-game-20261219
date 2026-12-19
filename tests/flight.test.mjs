// Logic tests for AURORA POST: the flight model, the fjord heightfield
// and the night's route, flown headlessly. Run with `node --test tests/`.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createFlightState, stepFlight, evaluateLanding, scoreNight,
  stallSpeed, knots, headingDegrees, STALL_SPEED_CLEAN,
} from '../game/src/flight-physics.js';
import { RUNWAY, terrainHeight, fjordCentreX, isWater } from '../game/src/terrain.js';
import {
  DIFFICULTIES, createRoute, checkRingCrossing, createCargo, stepCargo,
  gradeDrop, stepRescue, bearingTo,
} from '../game/src/missions.js';

const DT = 1 / 60;
function fly(state, input, seconds, env = {}) {
  let events = {};
  for (let t = 0; t < seconds; t += DT) {
    events = stepFlight(state, input, DT, {
      groundHeight: terrainHeight(state.x, state.z), ...env,
    });
  }
  return events;
}

test('full throttle accelerates down the strip and she lifts off', () => {
  const plane = createFlightState();
  let lifted = false;
  for (let t = 0; t < 30 && !lifted; t += DT) {
    const events = stepFlight(plane, {
      pitchCmd: plane.speed > 30 ? 0.7 : 0, rollCmd: 0, throttleSet: 1,
    }, DT, { groundHeight: RUNWAY.elevation });
    lifted = events.liftedOff;
  }
  assert.equal(lifted, true, 'aeroplane should rotate and lift off');
  assert.ok(knots(plane.speed) > 55, `liftoff speed ${knots(plane.speed)} kt`);
});

test('climbing trades speed for height; diving buys it back', () => {
  const climber = createFlightState({ y: 300, speed: 55, throttle: 0.55, onGround: false });
  fly(climber, { pitchCmd: 1, rollCmd: 0 }, 6, { groundHeight: 0 });
  assert.ok(climber.y > 330, `climbed to ${climber.y} m`);
  assert.ok(climber.speed < 50, `climb cost speed, now ${climber.speed} m/s`);

  const diver = createFlightState({ y: 420, speed: 38, throttle: 0.3, onGround: false });
  fly(diver, { pitchCmd: -1, rollCmd: 0 }, 5, { groundHeight: 0 });
  assert.ok(diver.speed > 52, `dive gained speed, now ${diver.speed} m/s`);
  assert.ok(diver.y < 420, 'dive lost height');
});

test('below the stall the nose drops and she mushes; speed recovers her', () => {
  const plane = createFlightState({ y: 400, speed: 20, throttle: 0.2, onGround: false, pitch: 0.3 });
  fly(plane, { pitchCmd: 1, rollCmd: 0 }, 1.5, { groundHeight: 0 });
  assert.equal(plane.stalled, true);
  assert.ok(plane.pitch < 0.05, `nose dropped to ${plane.pitch} rad despite full pull`);
  assert.ok(plane.vspeed < -3, `sinking at ${plane.vspeed} m/s`);
  // Recovery: nose down, full power.
  fly(plane, { pitchCmd: -0.8, rollCmd: 0, throttleSet: 1 }, 6, { groundHeight: 0 });
  assert.ok(plane.speed > STALL_SPEED_CLEAN, `recovered to ${plane.speed} m/s`);
  assert.equal(plane.stalled, false);
});

test('flaps lower the stall speed', () => {
  const clean = createFlightState({ flaps: false });
  const flapped = createFlightState({ flaps: true });
  assert.ok(stallSpeed(flapped) < stallSpeed(clean) - 4);
});

test('bank turns her; steeper bank turns faster', () => {
  const gentle = createFlightState({ y: 300, speed: 55, throttle: 0.7, onGround: false });
  fly(gentle, { pitchCmd: 0.15, rollCmd: 0.35 }, 4, { groundHeight: 0 });
  const steep = createFlightState({ y: 300, speed: 55, throttle: 0.7, onGround: false });
  fly(steep, { pitchCmd: 0.15, rollCmd: 1 }, 4, { groundHeight: 0 });
  assert.ok(headingDegrees(gentle.heading) > 12, `gentle bank turned to ${headingDegrees(gentle.heading)}°`);
  assert.ok(headingDegrees(steep.heading) > headingDegrees(gentle.heading) + 25,
    `steep bank turned to ${headingDegrees(steep.heading)}°`);
});

test('wind drifts the ground track', () => {
  const calm = createFlightState({ y: 300, speed: 50, throttle: 0.7, onGround: false });
  fly(calm, { pitchCmd: 0, rollCmd: 0 }, 10, { groundHeight: 0, windX: 0, windZ: 0 });
  const blown = createFlightState({ y: 300, speed: 50, throttle: 0.7, onGround: false });
  fly(blown, { pitchCmd: 0, rollCmd: 0 }, 10, { groundHeight: 0, windX: 8, windZ: 0 });
  assert.ok(blown.x > calm.x + 55, `crosswind drifted her ${blown.x - calm.x} m east`);
});

test('fuel burns with throttle and a dry tank makes no thrust', () => {
  const plane = createFlightState({ y: 300, speed: 50, throttle: 1, fuel: 0.4, onGround: false });
  fly(plane, { pitchCmd: 0, rollCmd: 0 }, 3, { groundHeight: 0 });
  assert.equal(plane.fuel, 0);
  assert.equal(plane.throttle, 0);
});

test('landing grades: greased, hard, off-field, crash', () => {
  const base = { x: 0, z: 0, heading: 0, roll: 0, speed: 34, vspeed: -0.8 };
  assert.equal(evaluateLanding(base, RUNWAY, -0.8).grade, 'greased');
  assert.equal(evaluateLanding({ ...base, speed: 48 }, RUNWAY, -4.2).grade, 'hard');
  assert.equal(evaluateLanding({ ...base, x: 220 }, RUNWAY, -1.2).grade, 'off-field');
  assert.equal(evaluateLanding(base, RUNWAY, -9).grade, 'crash');
  // Reciprocal direction (landing southbound) is still on the strip.
  assert.equal(evaluateLanding({ ...base, heading: Math.PI }, RUNWAY, -0.9).onRunway, true);
});

test('the strip is flat and the fjord is wet', () => {
  for (const z of [-430, -200, 0, 200, 430]) {
    assert.ok(Math.abs(terrainHeight(0, z) - RUNWAY.elevation) < 1.5, `strip height at z=${z}`);
  }
  assert.equal(isWater(fjordCentreX(1500), 1500), true);
  // Mountains exist away from the channel.
  assert.ok(terrainHeight(fjordCentreX(1500) - 2600, 1500) > 60, 'ridge west of the fjord');
  // Deterministic: same point, same height, forever.
  assert.equal(terrainHeight(123, 456), terrainHeight(123, 456));
});

test('the route has three kinds of work, then home', () => {
  const route = createRoute('standard');
  assert.deepEqual(route.map((o) => o.type), ['ring', 'ring', 'drop', 'ring', 'rescue', 'land']);
  assert.ok(DIFFICULTIES.storm.ringRadius < DIFFICULTIES.calm.ringRadius);
  assert.ok(DIFFICULTIES.storm.wind > DIFFICULTIES.calm.wind);
});

test('ring crossing: centre hit, edge hit, clean miss', () => {
  const ring = createRoute('standard')[0];
  const through = (offsetX, offsetY) => checkRingCrossing(
    { x: ring.x + offsetX, y: ring.y + offsetY, z: ring.z - 40 },
    { x: ring.x + offsetX, y: ring.y + offsetY, z: ring.z + 40 },
    ring,
  );
  assert.equal(through(0, 0).hit, true);
  assert.ok(through(0, 0).centrality > 0.9);
  assert.equal(through(ring.radius * 0.8, 0).hit, true);
  assert.equal(through(ring.radius * 1.6, 0).hit, false);
  // Flying parallel, never crossing the disc plane near the gate.
  const parallel = checkRingCrossing(
    { x: ring.x + 300, y: ring.y, z: ring.z - 40 },
    { x: ring.x + 300, y: ring.y, z: ring.z + 40 },
    ring,
  );
  assert.equal(parallel.hit, false);
});

test('a dropped crate falls, drifts and can be graded', () => {
  const plane = createFlightState({ x: 800, y: 170, z: 1500, heading: 0.6, speed: 42, onGround: false });
  const crate = createCargo(plane);
  for (let t = 0; t < 30 && !crate.landed; t += DT) {
    stepCargo(crate, DT, terrainHeight(crate.x, crate.z));
  }
  assert.equal(crate.landed, true);
  assert.ok(crate.z > 1500, 'crate kept some of the throw');
  const zone = createRoute('standard').find((o) => o.type === 'drop');
  assert.equal(gradeDrop({ x: zone.x, z: zone.z }, zone).label, 'DEAD CENTRE');
  assert.equal(gradeDrop({ x: zone.x + zone.radius * 3, z: zone.z }, zone).hit, false);
});

test('rescue fix needs low, near, and time', () => {
  const objective = createRoute('standard').find((o) => o.type === 'rescue');
  const plane = createFlightState({ x: objective.x + 120, y: 150, z: objective.z, onGround: false });
  for (let t = 0; t < 7; t += DT) stepRescue(objective, plane, DT);
  assert.equal(objective.done, true);
  const high = createRoute('standard').find((o) => o.type === 'rescue');
  const highPlane = createFlightState({ x: high.x, y: 600, z: high.z, onGround: false });
  for (let t = 0; t < 7; t += DT) stepRescue(high, highPlane, DT);
  assert.equal(high.done, false, 'too high to mark the boat');
});

test('bearing and scoring behave', () => {
  assert.ok(Math.abs(bearingTo({ x: 0, z: 0 }, { x: 100, z: 0 }) - Math.PI / 2) < 1e-9, 'east is 90°');
  const perfect = scoreNight({
    objectivesDone: 6, objectivesTotal: 6, seconds: 300,
    fuelLeft: 40, hullLeft: 100, landingGrade: 'greased',
  });
  const scruffy = scoreNight({
    objectivesDone: 3, objectivesTotal: 6, seconds: 700,
    fuelLeft: 5, hullLeft: 35, landingGrade: 'hard',
  });
  assert.ok(perfect.total > scruffy.total + 3000);
  assert.ok(['S', 'A'].includes(perfect.grade));
});

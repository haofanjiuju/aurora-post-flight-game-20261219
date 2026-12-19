// Logic tests for Emberpost: terrain, flight physics, missions and scoring.
// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RUNWAY, bearingTo, headingDegrees, isOnRunway, terrainHeight,
} from '../game/src/world-data.js';
import {
  PLANE, classifyTouchdown, createAircraft, landingScore, liftFactor,
  stepFlight,
} from '../game/src/flight-physics.js';
import {
  createMission, currentObjective, dropScore, finishMission, resolveDrop,
  ringScore, updateMission,
} from '../game/src/missions.js';

const NO_WIND = { windX: 0, windZ: 0 };
const IDLE = { pitchInput: 0, rollInput: 0, throttleRate: 0, brake: false };

function airbornePlane(overrides = {}) {
  const plane = createAircraft();
  Object.assign(plane, {
    x: 0, y: 420, z: -600, heading: 0, pitch: 0, roll: 0,
    speed: 62, throttle: 0.65, onGround: false, verticalSpeed: 0,
  }, overrides);
  return plane;
}

function fly(plane, input, seconds, env = NO_WIND) {
  const events = [];
  const steps = Math.round(seconds * 120);
  for (let i = 0; i < steps; i++) events.push(...stepFlight(plane, input, 1 / 120, env));
  return events;
}

test('runway is flat at field elevation and the sea is below it', () => {
  assert.equal(Math.round(terrainHeight(RUNWAY.centerX, RUNWAY.centerZ)), RUNWAY.elevation);
  assert.ok(isOnRunway(0, RUNWAY.centerZ));
  assert.ok(!isOnRunway(400, RUNWAY.centerZ));
  assert.ok(terrainHeight(0, -1600) < 4, 'bay north of the strip is water');
  assert.ok(terrainHeight(-1750, -950) > 120, 'Gullrock rises well above the sea');
  assert.ok(terrainHeight(240, -2950) > 250, 'Cinderpeak is the tall island');
});

test('compass helpers agree with the world axes', () => {
  assert.equal(headingDegrees(0), 0);
  assert.equal(headingDegrees(Math.PI / 2), 90);
  assert.equal(headingDegrees(Math.PI), 180);
  assert.ok(Math.abs(bearingTo(0, 0, 0, -100)) < 1e-9, 'north is -z');
  assert.ok(Math.abs(bearingTo(0, 0, 100, 0) - Math.PI / 2) < 1e-9, 'east is +x');
});

test('full throttle on the strip accelerates and lifts off', () => {
  const plane = createAircraft();
  const events = fly(plane, { ...IDLE, throttleRate: 1, pitchInput: 1 }, 26);
  assert.ok(events.includes('liftoff'), `expected liftoff, got ${events}`);
  assert.equal(plane.onGround, false);
  assert.ok(plane.y > RUNWAY.elevation + 10);
  assert.ok(plane.speed > PLANE.rotateSpeed);
});

test('climbing trades speed for height; diving buys it back', () => {
  const climber = airbornePlane();
  fly(climber, { ...IDLE, pitchInput: 1 }, 6);
  assert.ok(climber.y > 470, `climbed to ${climber.y}`);
  assert.ok(climber.speed < 62, `speed bled to ${climber.speed}`);

  const diver = airbornePlane();
  fly(diver, { ...IDLE, pitchInput: -1 }, 6);
  assert.ok(diver.y < 370, `descended to ${diver.y}`);
  assert.ok(diver.speed > 62, `speed built to ${diver.speed}`);
});

test('banked turns change heading, tighter when slow', () => {
  const fast = airbornePlane({ speed: 85 });
  fly(fast, { ...IDLE, rollInput: 1 }, 4);
  const slow = airbornePlane({ speed: 38, throttle: 0.4 });
  fly(slow, { ...IDLE, rollInput: 1 }, 4);
  assert.ok(fast.heading > 0.35, 'right bank turns right');
  assert.ok(slow.heading > fast.heading, 'slow turn is tighter');
});

test('the wing stalls slow and flaps lower the stall speed', () => {
  const plane = airbornePlane({ speed: 24, throttle: 0 });
  fly(plane, IDLE, 1.2);
  assert.equal(plane.stalled, true);
  assert.ok(plane.pitch < -0.1, 'nose drops in the stall');
  assert.ok(plane.verticalSpeed < -2, `sinking at ${plane.verticalSpeed} m/s`);
  assert.ok(liftFactor({ speed: 16, flaps: false }) < 0.2, 'deep stall, no lift');

  const flapped = airbornePlane({ speed: 24, throttle: 0.3 });
  fly(flapped, { ...IDLE, brake: true }, 0.4);
  assert.equal(flapped.stalled, false, 'flaps keep her flying at 24 m/s');
});

test('fuel burns with throttle and an empty tank stops the engine', () => {
  const plane = airbornePlane({ fuel: 1.2, throttle: 1 });
  fly(plane, IDLE, 40);
  assert.equal(plane.fuel, 0);
  assert.equal(plane.engineOn, false);
  assert.ok(plane.throttle < 0.2, 'throttle spools down with no fuel');
});

test('wind drifts the plane sideways', () => {
  const calm = airbornePlane();
  fly(calm, IDLE, 5);
  const windy = airbornePlane();
  fly(windy, IDLE, 5, { windX: 8, windZ: 0 });
  assert.ok(windy.x > calm.x + 25, `drifted to ${windy.x} vs ${calm.x}`);
});

test('touchdown judging: greased, hard, crashed, ditched', () => {
  const gentle = airbornePlane({
    x: 2, z: RUNWAY.centerZ, speed: 38, verticalSpeed: -1.6, roll: 0.03,
  });
  assert.equal(classifyTouchdown(gentle, RUNWAY.elevation).kind, 'touchdown');
  assert.ok(landingScore(gentle) > 75);

  const hard = airbornePlane({
    x: 14, z: RUNWAY.centerZ, speed: 52, verticalSpeed: -5.4, roll: 0.1,
  });
  assert.equal(classifyTouchdown(hard, RUNWAY.elevation).kind, 'hard-landing');
  assert.ok(landingScore(hard) < landingScore(gentle));

  const steep = airbornePlane({
    x: 0, z: RUNWAY.centerZ, speed: 40, verticalSpeed: -14, roll: 0,
  });
  assert.equal(classifyTouchdown(steep, RUNWAY.elevation).kind, 'crash');

  const banked = airbornePlane({
    x: 0, z: RUNWAY.centerZ, speed: 38, verticalSpeed: -1.5, roll: 0.8,
  });
  assert.equal(classifyTouchdown(banked, RUNWAY.elevation).kind, 'crash');

  const ditched = airbornePlane({ x: 0, z: -1600, speed: 36, verticalSpeed: -1.5 });
  assert.equal(classifyTouchdown(ditched, 0).kind, 'splash');
});

test('a full approach: descend to the strip, touch down, roll to a stop', () => {
  const plane = airbornePlane({
    x: 0, y: RUNWAY.elevation + 46, z: RUNWAY.centerZ - 620,
    heading: Math.PI, speed: 40, throttle: 0.3,
  });
  let touched = false;
  for (let i = 0; i < 120 * 60 && !touched; i++) {
    const events = stepFlight(plane,
      { pitchInput: -0.16, rollInput: 0, throttleRate: 0, brake: true }, 1 / 120, NO_WIND);
    if (events.includes('touchdown') || events.includes('hard-landing')) touched = true;
    assert.ok(!events.includes('crash'), 'approach must not crash');
  }
  assert.ok(touched, 'she reached the strip');
  assert.equal(plane.onGround, true);
  fly(plane, { ...IDLE, brake: true, throttleRate: -1 }, 14);
  assert.ok(plane.speed < 2.5, `rolled to a stop at ${plane.speed} m/s`);
  assert.ok(isOnRunway(plane.x, plane.z, 60), 'stopped on or near the strip');
});

test('ring circuit objectives advance in order and score by centring', () => {
  const mission = createMission('lantern-circuit', 'calm');
  const first = currentObjective(mission);
  assert.equal(first.type, 'ring');
  const plane = airbornePlane({ x: first.x, y: first.y, z: first.z });
  const events = updateMission(mission, plane, 300, 0.016);
  assert.equal(events[0].kind, 'ring');
  assert.equal(mission.index, 1);
  assert.ok(mission.score >= 950, 'dead-centre ring pays near maximum');
  assert.ok(ringScore(0, 44) > ringScore(40, 44));
  assert.equal(mission.objectives.at(-1).type, 'land');
});

test('medicine drops score by distance and advance the sortie', () => {
  const mission = createMission('medicine-run', 'breezy');
  const objective = currentObjective(mission);
  assert.equal(objective.type, 'drop');
  const result = resolveDrop(mission, objective.x + 18, objective.z - 10);
  assert.ok(result.points > 900, `close drop scored ${result.points}`);
  assert.equal(mission.index, 1);
  assert.ok(dropScore(10, 130) > dropScore(120, 130));
  assert.ok(dropScore(400, 130) < 120, 'a wild miss earns almost nothing');
});

test('fogline gates only count down low', () => {
  const mission = createMission('fogline-survey', 'calm');
  const gate = currentObjective(mission);
  const plane = airbornePlane({ x: gate.x, y: gate.y + 260, z: gate.z });
  const highEvents = updateMission(mission, plane, 340, 0.016);
  assert.equal(highEvents[0].kind, 'too-high');
  assert.equal(mission.index, 0, 'high pass does not count');
  plane.y = gate.y;
  const lowEvents = updateMission(mission, plane, 92, 0.016);
  assert.equal(lowEvents[0].kind, 'gate');
  assert.equal(mission.index, 1);
});

test('finish tally rewards fuel, hull, time and landing', () => {
  const mission = createMission('lantern-circuit', 'calm');
  mission.score = 5000;
  mission.elapsed = 300;
  const plane = airbornePlane({ fuel: 20, hull: 90 });
  const tally = finishMission(mission, plane, 90);
  assert.equal(tally.fuelBonus, 180);
  assert.equal(tally.hullBonus, 360);
  assert.equal(tally.landingBonus, 720);
  assert.ok(tally.timeBonus > 0);
  assert.equal(tally.total,
    5000 + tally.timeBonus + tally.fuelBonus + tally.hullBonus + tally.landingBonus);
  assert.equal(mission.finished, true);
});

test('difficulty trades fuel and wind for score', () => {
  const calm = createMission('medicine-run', 'calm');
  const storm = createMission('medicine-run', 'storm');
  assert.ok(storm.difficulty.fuel < calm.difficulty.fuel);
  assert.ok(storm.difficulty.wind > calm.difficulty.wind);
  assert.ok(storm.difficulty.scoreScale > calm.difficulty.scoreScale);
});

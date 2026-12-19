// missions.js — one night's route for the aurora post plane.
//
// Three kinds of work, then home:
//   ring   — thread the lit gates strung along the fjord (timed, scored);
//   drop   — put the mail crate into the flare circle at Holmvik (key B);
//   rescue — find the stranded boat's flare off Fyrtarn and circle low
//            over it until the coast guard has your fix;
//   land   — bring her back to Skerra Strip in one piece.
// The checks here are pure geometry so tests can fly the whole route.

import { RUNWAY } from './terrain.js';

export const DIFFICULTIES = {
  calm: {
    id: 'calm', label: 'CALM NIGHT', wind: 1.5, gust: 0.6, fuelBurn: 0.8,
    ringRadius: 62, scoreMult: 0.85,
    blurb: 'Light air, generous rings, a full tank. Learn the fjord.',
  },
  standard: {
    id: 'standard', label: 'POST RUN', wind: 4.5, gust: 1.8, fuelBurn: 1.0,
    ringRadius: 52, scoreMult: 1.0,
    blurb: 'The regular night mail: a working breeze off the water.',
  },
  storm: {
    id: 'storm', label: 'AURORA STORM', wind: 9.5, gust: 4.5, fuelBurn: 1.18,
    ringRadius: 44, scoreMult: 1.35,
    blurb: 'Crosswind, gusts and tight gates. For pilots who grease it.',
  },
};

/** Build the night's objective list for a difficulty id. */
export function createRoute(difficultyId = 'standard') {
  const d = DIFFICULTIES[difficultyId] ?? DIFFICULTIES.standard;
  const r = d.ringRadius;
  return [
    {
      type: 'ring', id: 'ring-1', title: 'GATE 1 · THE BEND',
      brief: 'Thread the amber gate where the fjord bends north.',
      x: -215, y: 185, z: 1080, radius: r, heading: -0.18, done: false,
    },
    {
      type: 'ring', id: 'ring-2', title: 'GATE 2 · HOLMVIK TURN',
      brief: 'Bank east through the second gate, toward the village lights.',
      x: 330, y: 225, z: 1780, radius: r, heading: 0.85, done: false,
    },
    {
      type: 'drop', id: 'drop-holmvik', title: 'MAIL DROP · HOLMVIK',
      brief: 'Line up on the flare circle and press B to drop the crate. Low and slow drops truest.',
      x: 880, y: 0, z: 1620, radius: 95, done: false,
    },
    {
      type: 'ring', id: 'ring-3', title: 'GATE 3 · THE LONG REACH',
      brief: 'West again, through the tall gate over the black water.',
      x: -420, y: 240, z: 2260, radius: r, heading: -1.15, done: false,
    },
    {
      type: 'rescue', id: 'rescue-fyrtarn', title: 'RESCUE FIX · FYRTARN',
      brief: 'A boat is firing flares off the light. Circle low over the flare for 6 seconds to mark her.',
      x: -760, y: 0, z: 2480, radius: 330, maxAltitude: 210, holdSeconds: 6, progress: 0, done: false,
    },
    {
      type: 'land', id: 'land-skerra', title: 'HOME · SKERRA STRIP',
      brief: 'Bring her home. Flaps down, 75 knots over the fence, gentle sink.',
      x: RUNWAY.x, y: RUNWAY.elevation, z: 0, radius: 430, done: false,
    },
  ];
}

export function distance3d(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function horizontalDistance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Bearing from the plane to a point, radians clockwise from north. */
export function bearingTo(from, to) {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

/**
 * Did the plane just thread this ring? True when the segment flown this
 * frame crosses the ring's disc: inside the radius at the plane of the
 * gate. Generous by design — a wingtip through the glow still counts,
 * but the score notes how central it was.
 */
export function checkRingCrossing(prev, now, ring) {
  const nx = Math.sin(ring.heading), nz = Math.cos(ring.heading); // gate normal
  const sidePrev = (prev.x - ring.x) * nx + (prev.z - ring.z) * nz;
  const sideNow = (now.x - ring.x) * nx + (now.z - ring.z) * nz;
  if (sidePrev === 0 || Math.sign(sidePrev) === Math.sign(sideNow)) {
    // No crossing this frame; still accept a dead-centre pass at low frame
    // rates so a fast plane cannot tunnel through unnoticed.
    return distance3d(now, ring) < ring.radius * 0.55
      ? { hit: true, centrality: 1 - distance3d(now, ring) / ring.radius }
      : { hit: false, centrality: 0 };
  }
  const t = sidePrev / (sidePrev - sideNow);
  const cx = prev.x + (now.x - prev.x) * t;
  const cy = prev.y + (now.y - prev.y) * t;
  const cz = prev.z + (now.z - prev.z) * t;
  const offCentre = Math.hypot(cx - ring.x, cy - ring.y, cz - ring.z);
  return {
    hit: offCentre <= ring.radius,
    centrality: Math.max(0, 1 - offCentre / ring.radius),
    offCentre,
  };
}

/** Where a dropped crate lands: it keeps the plane's velocity, then falls. */
export function stepCargo(crate, dt, groundHeight) {
  crate.vy -= 9.81 * dt;
  crate.vx *= Math.exp(-0.55 * dt); // parachute drag bleeds the throw
  crate.vz *= Math.exp(-0.55 * dt);
  crate.x += crate.vx * dt;
  crate.y += crate.vy * dt;
  crate.z += crate.vz * dt;
  if (crate.y <= groundHeight + 0.6) {
    crate.y = groundHeight + 0.6;
    crate.landed = true;
  }
  return crate;
}

export function createCargo(plane) {
  return {
    x: plane.x, y: plane.y - 2.5, z: plane.z,
    vx: Math.sin(plane.heading) * plane.speed * 0.92,
    vy: Math.min(plane.vspeed, 0) - 1,
    vz: Math.cos(plane.heading) * plane.speed * 0.92,
    landed: false,
  };
}

/** Grade a crate landing against the flare circle. */
export function gradeDrop(crate, zone) {
  const dist = horizontalDistance(crate, zone);
  if (dist <= zone.radius * 0.45) return { hit: true, label: 'DEAD CENTRE', dist, points: 500 };
  if (dist <= zone.radius) return { hit: true, label: 'IN THE CIRCLE', dist, points: 320 };
  if (dist <= zone.radius * 1.8) return { hit: false, label: 'LONG WALK FOR THE POSTIE', dist, points: 90 };
  return { hit: false, label: 'LOST TO THE FJORD', dist, points: 0 };
}

/**
 * Rescue fix: accumulate seconds spent low and near the flare. Returns
 * the new progress; the objective completes at holdSeconds.
 */
export function stepRescue(objective, plane, dt) {
  const near = horizontalDistance(plane, objective) <= objective.radius;
  const low = plane.y <= objective.maxAltitude;
  if (near && low && !plane.onGround) objective.progress += dt;
  else objective.progress = Math.max(0, objective.progress - dt * 0.35);
  objective.done = objective.progress >= objective.holdSeconds;
  return objective;
}

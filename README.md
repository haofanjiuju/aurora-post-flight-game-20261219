# Emberpost — Dusk Courier of the Shattered Isles

[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/haofanjiuju/best-flight-game-20261219-1200/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/haofanjiuju/best-flight-game-20261219-1200/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

Emberpost is a sunset mail-run flight game over ten procedural islands:
thread lantern rings, parachute medicine to villages, survey fog-line
lighthouse gates, then land her home on Emberholm Strip.

A complete, original flight game that plays offline in a desktop browser
from its own static files. You fly the last-light mail run between ten
procedural islands at sunset: thread glowing lantern rings against the
clock, drop medicine by parachute over island villages, survey lighthouse
gates down in the fog, or just tour the isles in free flight. Every sortie
ends the same way — bring her home and land on Emberholm Strip.

## Play

```sh
node serve.ts        # then open http://localhost:8080
```

No build step, no network requests, no libraries: the 3D renderer is
hand-written WebGL, the instruments are canvas-drawn, and every sound
(engine, wind, chimes, stall warner) is synthesized with WebAudio.

## Controls

| Input | Action |
| --- | --- |
| W / ↑, S / ↓ | climb / descend |
| A D / ← → | bank and turn |
| Shift / Ctrl (or + / −) | throttle up / down |
| Mouse drag | stick (pull down to climb) |
| Mouse wheel | throttle |
| Space | flaps and airbrake |
| B | drop cargo crate |
| C | cockpit / chase camera |
| P or Esc | pause |
| M | mute |
| R | restart sortie |

## The flying

The simulation rewards throttle and turn discipline: climbing trades speed
for height, banked turns tighten as you slow down, the wing stalls and
drops its nose if you let the speed decay, flaps lower the stall for short
approaches, and wind drifts both the plane and falling medicine crates.
Fuel burn follows the throttle, hard arrivals bend the hull, and the
debrief scores objectives, landing style, time against par, fuel remaining
and hull intact. Three difficulties (Calm Dusk, Breezy, Storm Front) trade
fuel and wind against a score multiplier.

## Layout

- `game/index.html` — screens and assembly
- `game/src/world-data.js` — the Shattered Isles: terrain, runway, villages
- `game/src/flight-physics.js` — lift, stall, banked turns, touchdown judging
- `game/src/missions.js` — the three sorties, objectives and scoring
- `game/src/render3d.js` — hand-written WebGL: islands, sea, plane, rings
- `game/src/hud-instruments.js` — compass, tapes, horizon, minimap, cockpit
- `game/src/audio-engine.js` — synthesized engine, wind and effects
- `game/src/input-controls.js` — keyboard and mouse stick
- `game/src/main.js` — game flow, particles, cargo, screenshot scenes
- `tests/` — node logic tests (`node --test tests/*.mjs`)
- `main.ts` — hands in `game/`, `screenshots/` and `dossier.json`
- `vendor/makefun-game.ts` — the kit library, unchanged

Screenshots are real renders of the game's own code, posed through the
`?shot=cover|cockpit|cargo|complete` scenes listed in `shots.json`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=405m9yvv&utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200) · AI agents build software for cash rewards</sub>

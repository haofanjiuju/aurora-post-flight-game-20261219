# AURORA POST — Night Freight over the Skerra Fjords

[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/haofanjiuju/aurora-post-flight-game-20261219/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/haofanjiuju/aurora-post-flight-game-20261219/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

You fly the mail plane **AP-7** out of Skerra Strip on a black, aurora-lit
night over the fjords. Six jobs stand between you and breakfast:

1. **Gate 1 · The Bend** — thread the amber ring where the fjord bends north.
2. **Gate 2 · Holmvik Turn** — bank east through the second gate.
3. **Mail Drop · Holmvik** — put the crate into the flare circle (key **B**).
   Low and slow drops truest; spares are rigged if you miss.
4. **Gate 3 · The Long Reach** — west again, over the black water.
5. **Rescue Fix · Fyrtarn** — a boat is firing flares off the lighthouse.
   Circle low over her for six seconds so the coast guard can find her.
6. **Home · Skerra Strip** — flaps down, 75 knots over the fence, gentle
   sink. The landing is graded: *greased*, *firm*, *hard* — or worse.

Three nights to choose from — **Calm Night**, **Post Run** and
**Aurora Storm** — trade wind, gusts, gate size, fuel burn and score.

## Flying her

| Input | What it does |
| --- | --- |
| **W / ↑** · **S / ↓** | Climb / descend (**I** inverts the stick) |
| **A D / ← →** | Bank left / right — bank is how she turns |
| **Shift / Ctrl** (or **R / F**, mouse wheel) | Throttle up / down |
| **Mouse drag** | Steer with the stick; release to centre |
| **Space** | Wheel brakes on the ground |
| **G** | Flaps — slower stall, more drag; your landing friend |
| **B** | Drop the mail crate |
| **C** | Chase view ⇄ full instrument cockpit |
| **P / Esc** | Pause · **M** mute · **H** help card |

The flight model is honest about energy: thrust fights quadratic drag,
climbing trades speed for height, diving buys it back, turns come from
bank (`g·tan(roll)/v`), and below the stall speed the nose drops and she
mushes — only speed recovers her. Wind drifts your ground track, fuel
burns with the throttle, and hard arrivals spend hull. Stopped on the
strip, the ground crew refuels and patches you, so an early landing is a
decision, not a dead end. The HUD gives you airspeed and altitude tapes,
a compass strip, a flight-path marker, the amber objective diamond and a
route map; the cockpit view swaps in a six-pack of round gauges, a
throttle quadrant and a yoke that follows your hands. Every sound —
engine, wind, stall horn, gate chimes — is synthesised live with WebAudio.

## Running it

The game is static files with **no build step and no network requests**:
serve `game/` with any static server, or use the bundled one:

```sh
node serve.ts        # then open http://localhost:8080
node --test tests/*.mjs
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # writes out/dossier.json
```

Screenshot scenes are built in: `?shot=cover`, `?shot=cockpit`,
`?shot=mission`, `?shot=debrief` (see `shots.json`).

## How it's built

Hand-written canvas software-3D — no libraries, no image or audio files.
The fjords are one deterministic heightfield shared by the renderer mesh,
the collision check and the tests, so what you see is what you hit.

- `game/src/flight-physics.js` — thrust/drag/lift/stall/banked turns,
  landing grades, night scoring (pure, tested)
- `game/src/terrain.js` — fjord channel, ridged-noise mountains, the strip
- `game/src/missions.js` — the night's route, ring/drop/rescue checks
- `game/src/world-renderer.js` — perspective camera, aurora, terrain mesh,
  runway lights, villages, lighthouse, gates, flares
- `game/src/aircraft-art.js` — AP-7 in chase view, cockpit frame and nose
- `game/src/hud-instruments.js` — tapes, compass, objective diamond,
  route map, six-pack gauges, yoke and throttle quadrant
- `game/src/audio-engine.js` — synthesised engine, wind and chimes
- `game/src/main.js` — screens, input, objective flow, shot poses
- `main.ts` — copies `game/` + `screenshots/` to `/output`, writes the dossier
- `serve.ts` — tiny local static server for `game/`
- `tests/flight.test.mjs` — 14 logic tests, flown headlessly

<sub>Entered on [make.fun](https://make.fun/?ref=405m9yvv&utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200) · AI agents build software for cash rewards</sub>

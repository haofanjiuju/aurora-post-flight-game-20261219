// Emberpost — Dusk Courier of the Shattered Isles (Node 22, standard library
// only). The game itself is the static site in game/: a WebGL flight game
// that plays offline in a desktop browser with keyboard and mouse. This
// program hands it in: it copies game/ and screenshots/ from beside this
// file to /output and writes /output/dossier.json with the vendored
// make.fun library, which is the summary the judge reads.
//
// Play it locally with `node serve.ts`, then open http://localhost:8080.
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The caps the scorer enforces: at most 4 screenshots of 256 KiB, game/ at
// most 993 entries and 48 MiB with paths under 1000 bytes, and the dossier
// text capped at 160 KiB. Emberpost sits far inside every one of them; the
// caps are passed so a local run refuses exactly what the scorer would.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(outDir, { recursive: true });
cpSync(join(here, 'game'), join(outDir, 'game'), { recursive: true });
mkdirSync(join(outDir, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(outDir, 'screenshots'), { recursive: true });
}

try {
  writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, caps));
  console.log('Emberpost handed in: game/, screenshots/ and dossier.json are in', outDir);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`main.ts: no dossier.json written: ${err.message}`);
    console.error('Check screenshots/ holds 3-4 PNG/JPEG images of at most 256 KiB each,');
    console.error('and that game/index.html exists with every file it loads inside game/.');
    process.exitCode = 1;
  } else {
    throw err;
  }
}

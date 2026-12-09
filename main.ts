// token-radar-01: the entrypoint.
//
// What a run does, in order:
//
//   1. Finds the sealed snapshot. --input names it, as a file or as the
//      directory holding snapshot.json; without the flag the grader's /input
//      mount is assumed.
//   2. Parses the snapshot and scores it with the model in lib/model.ts.
//   3. Asks the model to vouch for its own board. A board the gate would
//      refuse is stopped here, with the reason, rather than submitted.
//   4. Writes board.json and data.js (the dashboard's dataset) into the
//      output directory: --output, else $MAKEFUN_OUTPUT_DIR, else /output.
//   5. Mirrors this repository's dashboard/ and screenshots/ alongside them,
//      enforcing the screenshot count and naming the gate demands.
//   6. Writes dossier.json last of all. The scorer rebuilds the dossier from
//      the finished output directory and compares bytes, so nothing in the
//      output may change after this step.
//
// Node's standard library is all it uses, and the dashboard it ships is a
// static page: three files, no framework, no network.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

// The limits the dossier is built under. The text cap decides how much of the
// dashboard the dossier quotes; the screenshot and dashboard caps only refuse.
const DOSSIER_TEXT_MAX_BYTES = 65_536;
const DOSSIER_SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DOSSIER_DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };

// A screenshot's name: 1 to 128 characters, a letter, digit or underscore
// first, then also dots and hyphens.
const SCREENSHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

// This repository's own directory: dashboard/ and screenshots/ live here,
// wherever the caller's working directory happens to be.
const repoDir = fileURLToPath(new URL('.', import.meta.url));

/** Print `message` to stderr and stop the run with `code`. */
function fail(message: string, code: number): never {
  process.stderr.write(message);
  process.exit(code);
}

/**
 * The value of a `--name value` or `--name=value` flag, else `fallback`.
 * The spaced form wins when both are present; a trailing flag with nothing
 * after it counts as absent.
 */
function flagValue(name: string, fallback: string): string {
  const argv = process.argv;
  const at = argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < argv.length) return argv[at + 1]!;
  const prefix = `--${name}=`;
  const joined = argv.find((a) => a.startsWith(prefix));
  return joined === undefined ? fallback : joined.slice(prefix.length);
}

/**
 * Copy every regular file directly inside `source` into `target`, dotfiles
 * excluded, and return the names copied. A missing source copies nothing.
 */
function mirrorFiles(source: string, target: string): string[] {
  if (!existsSync(source)) return [];
  mkdirSync(target, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(source)) {
    if (name.startsWith('.')) continue;
    if (!statSync(join(source, name)).isFile()) continue;
    copyFileSync(join(source, name), join(target, name));
    names.push(name);
  }
  return names;
}

function main(): void {
  // The snapshot: a .json path is the file itself, anything else is the
  // directory the sealed snapshot.json sits in.
  const inputArg = flagValue('input', '/input');
  const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(snapshotPath)) {
    fail(
      `token radar: no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input\n`,
      2,
    );
  }
  const outputDir = flagValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  // Score the snapshot, and let the model reject its own board before a
  // single byte is written anywhere.
  const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const problem = boardIssue(board, snapshot);
  if (problem !== null) {
    fail(`token radar: the model wrote a board the gate refuses: ${problem}\n`, 1);
  }

  // The ranked board and the dashboard's data first.
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(outputDir, 'data.js'), dataScript(radar));

  // Then the page and its pictures. The gate wants three screenshots — the
  // board, a detail view and a filtered view — under plain names.
  mirrorFiles(join(repoDir, 'dashboard'), join(outputDir, 'dashboard'));
  const shots = mirrorFiles(join(repoDir, 'screenshots'), join(outputDir, 'screenshots'));
  if (shots.length < 3) {
    fail(
      `token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`,
      1,
    );
  }
  for (const name of shots) {
    if (!SCREENSHOT_NAME.test(name)) {
      fail(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`, 1);
    }
  }

  // The dossier closes the run: it is a digest of everything written above.
  writeFileSync(
    join(outputDir, 'dossier.json'),
    buildDossier(outputDir, {
      text_max_bytes: DOSSIER_TEXT_MAX_BYTES,
      screenshots: DOSSIER_SCREENSHOT_CAPS,
      dashboard: DOSSIER_DASHBOARD_CAPS,
    }),
  );

  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
      `token radar: wrote ${join(outputDir, 'board.json')}, ${join(outputDir, 'data.js')}, ${join(outputDir, 'dashboard')} (3 files), ${join(outputDir, 'screenshots')} (${shots.length} images) and ${join(outputDir, 'dossier.json')}\n`,
  );
}

main();

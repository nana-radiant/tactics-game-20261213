// Entry packager for Emberfall Tactics (Node 22, standard library only).
// Copies ./game and ./screenshots into MAKEFUN_OUTPUT_DIR (or /output)
// and generates dossier.json via the vendored makefun-game library.

import { closeSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, readGameTree, type DossierCaps } from './vendor/makefun-game.ts';

const BOUNTY_CAPS: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const VALID_SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

interface ScreenshotReport {
  name: string;
  bytes: number;
  format: 'PNG' | 'JPEG' | 'UNKNOWN';
  status: 'OK' | 'OVER-CAP' | 'BAD-FORMAT' | 'BAD-NAME';
}

function detectImageFormat(filePath: string): 'PNG' | 'JPEG' | 'UNKNOWN' {
  const header = Buffer.alloc(8);
  const fd = openSync(filePath, 'r');
  try {
    readSync(fd, header, 0, 8, 0);
  } finally {
    closeSync(fd);
  }
  if (header.equals(PNG_MAGIC)) return 'PNG';
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return 'JPEG';
  return 'UNKNOWN';
}

function inspectScreenshots(shotsDir: string, maxBytes: number): ScreenshotReport[] {
  if (!existsSync(shotsDir)) return [];
  const names = readdirSync(shotsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  return names.map((name) => {
    const fullPath = join(shotsDir, name);
    const bytes = lstatSync(fullPath).size;
    const format = detectImageFormat(fullPath);
    let status: ScreenshotReport['status'] = 'OK';
    if (!VALID_SHOT_NAME.test(name)) status = 'BAD-NAME';
    else if (format === 'UNKNOWN') status = 'BAD-FORMAT';
    else if (bytes > maxBytes) status = 'OVER-CAP';
    return { name, bytes, format, status };
  });
}

function printSummary(outputDir: string, dossierBytes: number): void {
  const maxShotBytes = BOUNTY_CAPS.screenshots?.max_bytes ?? 262144;
  const maxShots = BOUNTY_CAPS.screenshots?.max ?? 4;
  const tree = readGameTree(join(outputDir, 'game'), BOUNTY_CAPS);
  const reports = inspectScreenshots(join(outputDir, 'screenshots'), maxShotBytes);

  console.log(`Emberfall Tactics package summary (${outputDir}):`);
  console.log(`  game/: ${tree.files.length} file(s), ${tree.totalBytes.toLocaleString('en-US')} bytes (cap ${BOUNTY_CAPS.game_max_bytes?.toLocaleString('en-US')})`);
  console.log(`  screenshots/: ${reports.length}/${maxShots} image(s) (cap ${maxShotBytes.toLocaleString('en-US')} bytes each)`);
  for (const item of reports) {
    const kib = (item.bytes / 1024).toFixed(1);
    console.log(`    - ${item.name}: ${item.bytes.toLocaleString('en-US')} bytes (${kib} KiB, ${item.format}) [${item.status}]`);
  }
  console.log(`  dossier.json: ${dossierBytes.toLocaleString('en-US')} bytes (${(dossierBytes / 1024).toFixed(1)} KiB)`);
}

function copyEntryAssets(repoRoot: string, outputDir: string): void {
  mkdirSync(outputDir, { recursive: true });

  const gameSrc = join(repoRoot, 'game');
  const gameDst = join(outputDir, 'game');
  cpSync(gameSrc, gameDst, { recursive: true });

  const shotsSrc = join(repoRoot, 'screenshots');
  const shotsDst = join(outputDir, 'screenshots');
  mkdirSync(shotsDst, { recursive: true });
  if (existsSync(shotsSrc)) {
    cpSync(shotsSrc, shotsDst, { recursive: true });
  }
}

function run(): void {
  const repoRoot = dirname(fileURLToPath(import.meta.url));
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

  copyEntryAssets(repoRoot, outputDir);

  try {
    const dossierBytes = buildDossier(outputDir, BOUNTY_CAPS);
    writeFileSync(join(outputDir, 'dossier.json'), dossierBytes);
    printSummary(outputDir, dossierBytes.byteLength);
  } catch (err) {
    if (err instanceof DossierError) {
      const maxShotBytes = BOUNTY_CAPS.screenshots?.max_bytes ?? 262144;
      const reports = inspectScreenshots(join(outputDir, 'screenshots'), maxShotBytes);
      console.error(`Dossier refused (${err.limit ?? 'rule'}): ${err.message}`);
      for (const item of reports) {
        console.error(`  screenshot ${item.name}: ${item.bytes} bytes (${item.format}) [${item.status}]`);
      }
      process.exitCode = 1;
      return;
    }
    throw err;
  }
}

run();

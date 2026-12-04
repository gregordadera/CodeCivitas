/**
 * One temp folder per test run. Tests and the processes they start write below `os.tmpdir()`; pointing it at a folder
 * of this run and removing that folder at the end keeps nothing behind, whether a test cleans up or not.
 */
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PREFIX = "codecivitas-run-";
/** A run that was killed leaves its folder; a later run removes it once nothing can still be using it. */
const STALE_MS = 24 * 60 * 60 * 1000;
const VARIABLES = ["TMPDIR", "TEMP", "TMP"] as const;

function remove(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (error) {
    // A process still holds a file: the next run removes it. Never fail a green run for that.
    console.warn(`temp folder not removed: ${folder} (${(error as Error).message})`);
  }
}

export default function setup(): () => void {
  const base = tmpdir();
  for (const name of readdirSync(base)) {
    if (!name.startsWith(PREFIX)) continue;
    const folder = join(base, name);
    try {
      if (Date.now() - statSync(folder).mtimeMs > STALE_MS) remove(folder);
    } catch {
      // Gone meanwhile: another run removed it.
    }
  }
  const before = VARIABLES.map((key) => [key, process.env[key]] as const);
  const folder = mkdtempSync(join(base, PREFIX));
  // The workers start after this and inherit the variables.
  for (const key of VARIABLES) process.env[key] = folder;
  return () => {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    remove(folder);
  };
}

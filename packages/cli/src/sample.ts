/**
 * The sample city (`codecivitas --sample`): a generated solution of some 2,000 types with placeholder sources,
 * written once into the CodeCivitas home and opened like a model an analysis wrote. Needs no AICB and no .NET.
 *
 * The generator is deterministic, so the folder is written again only when this version of CodeCivitas would write
 * something else (a stamp file says which version wrote it). Writing it takes about a second; opening it again is
 * instant, and the city plan, bookmarks and zoning the user made in it stay.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Model } from "@codecivitas/core";
import { generateModel, PRESETS, sampleSolution, sampleSources } from "@codecivitas/sample";

export const SAMPLE_NAME = "Sample";
const STAMP = ".codecivitas-sample";

export interface SampleWorkspace {
  /** The model file to open. */
  model: string;
  /** Whether it was written now (else it was there from an earlier start). */
  written: boolean;
}

/** Where the model of the sample city is under `home`, written or not. */
export function sampleModelPath(home: string): string {
  return join(home, "sample", `${SAMPLE_NAME}.model.json`);
}

/** The sample workspace under `home`, written when missing or from another version. */
export function ensureSample(home: string, version: string): SampleWorkspace {
  const root = join(home, "sample");
  const model = sampleModelPath(home);
  const stamp = join(root, STAMP);
  // "special": with the four small projects that carry a market, a sports field, a circus and a university. The
  // number counts what these projects are, so a sample written with fewer of them is written anew. "dated": its
  // sources carry the time of the analysis, so a sample written before that is written anew. "fingerprints": its
  // types carry a fingerprint, as an analysis writes them.
  const wanted = `${version} S special 2 dated fingerprints`;
  if (existsSync(model) && readText(stamp) === wanted) return { model, written: false };

  // A sample of another version may name other files; start from an empty folder. Only this folder is removed,
  // and only when it is the sample's (stamp present) or does not exist.
  if (existsSync(root) && readText(stamp) !== null) rmSync(root, { recursive: true, force: true });
  const generated = generateModel({ ...PRESETS.S, name: SAMPLE_NAME, special: true });
  generated.source.solution = join(root, `${SAMPLE_NAME}.slnx`);
  addFingerprints(generated);
  mkdirSync(root, { recursive: true });
  // The files are as old as the analysis that "wrote" the model: written now, they would all read as changed since
  // ("2,051 files newer than the analysis") on the first start. A file the user edits later still counts.
  const analyzed = new Date(generated.source.analyzedAt ?? NaN);
  const write = (file: string, text: string) => {
    writeFileSync(file, text);
    if (!Number.isNaN(analyzed.getTime())) utimesSync(file, analyzed, analyzed);
  };
  write(generated.source.solution, sampleSolution(generated));
  for (const [path, text] of sampleSources(generated)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    write(file, text);
  }
  writeFileSync(model, JSON.stringify(generated));
  writeFileSync(stamp, wanted);
  return { model, written: true };
}

/**
 * A fingerprint for every type, as an analysis writes them (`types[].hash`, `analyses.fingerprints`). Without them
 * every building card of the sample city would open with the remark that a mark "understood" cannot be checked later,
 * which is the first thing a new user would read there. The sample's code never changes, so any stable value is true.
 */
function addFingerprints(model: Model): void {
  const members = new Map<string, unknown[]>();
  for (const m of model.members ?? []) {
    const list = members.get(m.type);
    if (list) list.push(m);
    else members.set(m.type, [m]);
  }
  for (const t of model.types) t.hash = createHash("sha256").update(JSON.stringify([t, members.get(t.id) ?? []])).digest("hex").slice(0, 16);
  model.analyses = {
    ...model.analyses,
    fingerprints: {
      version: 1,
      format: "The first 16 lowercase hex digits of a SHA-256.",
      types: "The sample city: a hash of what its generator says of the type and its members.",
    },
  };
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return null;
  }
}

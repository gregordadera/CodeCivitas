/**
 * City plans on disk: where every city, district and building stands. The layout continues the
 * plan of an earlier run, so the city looks the same tomorrow as today. Kept under the CodeCivitas home
 * (`plans/<name>-<hash>.plan.json`), one per model file, never in the solution.
 *
 * The hash names the model file. For a model in the home's own `models/` folder (way 1 and way 2 write it there,
 * named after the solution) it is the hash of the file's place inside the home, so a home that is moved or copied keeps
 * its plans; for a model elsewhere it is the hash of its absolute path, as before. Plans of the
 * earlier naming (the absolute path of a model inside the home) are found and taken over once (`adoptLegacyPlan`).
 *
 * A city that folds its pure data types into the building of their file (`konzept/19`) has buildings of its own, so it
 * keeps a plan of its own beside the other: `<name>-<hash>.folded.plan.json`. Both stay stable, whichever is shown;
 * the server asks for it with the key `planKey(modelPath, true)`. A land with nothing to fold has only the first.
 *
 * A plan file made under other layout rules (another `metric` or schema: an older or newer CodeCivitas) is never
 * replaced without a copy: `writePlan` and `writePlanText` copy it first, byte for byte, to
 * `<name>-<hash>.before-new-rules.<time>.plan.json` beside it (`keepOldRulesPlan`); the last `OLD_RULES_PLANS_MAX` stay.
 */

import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { LAYOUT_METRIC, PLAN_SCHEMA, type CityPlan } from "@codecivitas/core";
import { renameWithRetries } from "./home-file.js";

const hashOf = (text: string) => createHash("sha256").update(process.platform === "win32" ? text.toLowerCase() : text).digest("hex").slice(0, 10);
const stemOf = (full: string) => basename(full).replace(/(\.model)?\.json$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");

/** The model file's place inside the home's `models/` folder ("models/Shop-1a2b3c4d5e.model.json"), or null. */
function placeInHome(home: string, full: string): string | null {
  const rel = relative(resolve(home, "models"), full);
  if (rel === "" || rel.startsWith("..") || rel.includes(sep) || rel.includes("/")) return null;
  return `models/${rel}`;
}

/** What a plan key adds to the model path for the plan of the folded city (`planKey`); no path holds it. */
const FOLDED_PLAN = "\u0000folded";

/**
 * The key of the plan of a model file: its path, for the folded city (`LayoutOptions.fold`) with a mark of its own.
 * Every part that keeps plans by model path takes it in place of the path.
 */
export function planKey(modelPath: string, folded: boolean): string {
  return folded ? modelPath + FOLDED_PLAN : modelPath;
}

/** The model path of a plan key and whether it is that of the folded city. */
export function ofPlanKey(key: string): { modelPath: string; folded: boolean } {
  return key.endsWith(FOLDED_PLAN) ? { modelPath: key.slice(0, -FOLDED_PLAN.length), folded: true } : { modelPath: key, folded: false };
}

/** Where the plan for a model file is kept; for the key of a folded city (`planKey`) its own file beside it. */
export function planPathFor(home: string, modelPath: string): string {
  const { modelPath: path, folded } = ofPlanKey(modelPath);
  const full = resolve(path);
  const place = placeInHome(home, full);
  return join(home, "plans", `${stemOf(full)}-${hashOf(place ?? full)}${folded ? ".folded" : ""}.plan.json`);
}

/** Where the plan of a model file was kept by older versions: named after the absolute path of the model. */
export function legacyPlanPathFor(home: string, modelPath: string): string {
  // The plan of a folded city came after the earlier naming: it has no other name.
  if (ofPlanKey(modelPath).folded) return planPathFor(home, modelPath);
  const full = resolve(modelPath);
  return join(home, "plans", `${stemOf(full)}-${hashOf(full)}.plan.json`);
}

/**
 * A plan of the earlier naming for a model in the home's `models/` folder, when the plan of today's name is missing:
 * the one of this home's place, else (a home moved or copied, its plans named after where it stood then) the newest
 * plan named after the same model file. That model file is named after the solution and the hash of its path
 * (`modelPathFor`), so a plan of that stem belongs to the same solution. Null when there is none or the model lies
 * elsewhere (its plan never depended on the home).
 */
export function findLegacyPlan(home: string, modelPath: string): string | null {
  if (ofPlanKey(modelPath).folded) return null;
  const full = resolve(modelPath);
  if (placeInHome(home, full) === null) return null;
  const today = planPathFor(home, full);
  const here = legacyPlanPathFor(home, full);
  if (here !== today && readPlan(here)) return here;
  const stem = stemOf(full);
  // Only a stem that carries the hash of the solution says whose plan it is; a bare name might be another model's.
  if (!/-[0-9a-f]{10}$/.test(stem)) return null;
  const dir = join(home, "plans");
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  const pattern = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-[0-9a-f]{10}\\.plan\\.json$`, process.platform === "win32" ? "i" : "");
  let best: { path: string; at: number } | null = null;
  for (const name of names) {
    if (!pattern.test(name)) continue;
    const path = join(dir, name);
    if (path === today || !readPlan(path)) continue;
    let at = 0;
    try {
      at = statSync(path).mtimeMs;
    } catch {
      continue;
    }
    if (!best || at > best.at || (at === best.at && path < best.path)) best = { path, at };
  }
  return best?.path ?? null;
}

/**
 * Takes a plan of the earlier naming over (`findLegacyPlan`): copied byte for byte to today's name, with the backup
 * of a resurvey beside it (its meta holds the SHA-256 of the plan file, which stays true). The old files stay: an
 * older CodeCivitas on the same home still finds them. Returns the file taken over, or null.
 */
export function adoptLegacyPlan(home: string, modelPath: string, log?: (line: string) => void): string | null {
  const today = planPathFor(home, modelPath);
  if (existsSync(today)) return null;
  const legacy = findLegacyPlan(home, modelPath);
  if (!legacy) return null;
  try {
    const base = (p: string) => p.replace(/\.plan\.json$/i, "");
    // The backup first, the plan last: a plan of today's name is what says the move is done.
    for (const suffix of [".before-resurvey.plan.json", ".before-resurvey.json"]) {
      if (existsSync(base(legacy) + suffix)) copyAtomically(base(legacy) + suffix, base(today) + suffix);
    }
    copyAtomically(legacy, today);
    log?.(`city plan taken over from ${basename(legacy)} as ${basename(today)}`);
    return legacy;
  } catch (e) {
    log?.(`could not take the city plan over from ${basename(legacy)}: ${(e as Error).message}`);
    return null;
  }
}

/**
 * A temp file beside `path` of this process alone (pid and a random part): two CodeCivitas on one home never write
 * into the same temp file.
 */
export function tempOf(path: string): string {
  return `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
}

function copyAtomically(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  const temp = tempOf(to);
  copyFileSync(from, temp);
  renameSync(temp, to);
}

/**
 * The plan in a file, or null if there is none or it is not a plan. A plan made with other layout rules is
 * returned as it is; the layout itself decides whether it can use it (`indexPlan`).
 */
export function readPlan(path: string): CityPlan | null {
  if (!existsSync(path)) return null;
  try {
    const plan = JSON.parse(readFileSync(path, "utf8")) as Partial<CityPlan>;
    return isPlan(plan) ? plan : null;
  } catch {
    return null;
  }
}

/**
 * Writes the plan next to its place first, then renames: a crash never leaves half a plan. A plan file of other rules
 * there is copied first (`keepOldRulesPlan`); when that copy fails, nothing is written and the error is thrown. Returns
 * the copy made, or null.
 */
export function writePlan(path: string, plan: CityPlan): OldRulesPlan | null {
  mkdirSync(dirname(path), { recursive: true });
  const kept = keepOldRulesPlan(path);
  const temp = tempOf(path);
  writeFileSync(temp, JSON.stringify(plan), "utf8");
  try {
    renameWithRetries(temp, path);
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
  return kept;
}

/**
 * `writePlan` of a plan's JSON text (UTF-8, `JSON.stringify(plan)`), without blocking the event loop: the model worker
 * wrote the text. The caller writes one plan of a file at a time, so the last one stays. A plan file of other rules
 * there is copied first, as by `writePlan`. Returns the copy made, or null.
 */
export async function writePlanText(path: string, text: Uint8Array): Promise<OldRulesPlan | null> {
  await mkdir(dirname(path), { recursive: true });
  const kept = keepOldRulesPlan(path);
  const temp = tempOf(path);
  await writeFile(temp, text);
  // Tried again while Windows refuses the rename for a moment (the other CodeCivitas reads the plan); never a temp left.
  for (let i = 0; ; i++) {
    try {
      await rename(temp, path);
      return kept;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 13 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) {
        await rm(temp, { force: true });
        throw e;
      }
      await new Promise((r) => setTimeout(r, Math.min(20 * (i + 1), 200)));
    }
  }
}

// --- plans of other rules ------------------------------------------------------------------------------------

/** How many copies of plan files of other rules stay per plan file (`keepOldRulesPlan`); the oldest go. */
export const OLD_RULES_PLANS_MAX = 3;

/** A copy of a plan file of other rules (`keepOldRulesPlan`). */
export interface OldRulesPlan {
  /** Where the copy lies. */
  path: string;
  /** When it was made (ISO). */
  at: string;
  /** Schema and metric of the plan copied; absent when the file was no plan this CodeCivitas can read. */
  schema?: string;
  metric?: string;
}

/** What a plan file holds: none, a plan of the rules of now, or something else (`other`, with what it names). */
export type PlanFileRules = { kind: "none" } | { kind: "current" } | { kind: "other"; schema?: string; metric?: string };

/**
 * The rules of the plan in a file, from its head: every plan this server writes begins with its schema and metric
 * (`JSON.stringify` of a plan). A file whose head names neither is read whole once to tell.
 */
export function planFileRules(path: string): PlanFileRules {
  let head: string;
  try {
    const fd = openSync(path, "r");
    try {
      const bytes = Buffer.alloc(512);
      head = bytes.subarray(0, readSync(fd, bytes, 0, bytes.length, 0)).toString("utf8");
    } finally {
      closeSync(fd);
    }
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? { kind: "none" } : { kind: "other" };
  }
  const named = /^\uFEFF?\s*\{\s*"schema"\s*:\s*"([^"\\]*)"\s*,\s*"metric"\s*:\s*"([^"\\]*)"/.exec(head);
  let schema: unknown = named?.[1];
  let metric: unknown = named?.[2];
  if (!named) {
    try {
      const value = JSON.parse(readFileSync(path, "utf8")) as Partial<CityPlan> | null;
      schema = value?.schema;
      metric = value?.metric;
    } catch {
      return { kind: "other" };
    }
  }
  if (schema === PLAN_SCHEMA && metric === LAYOUT_METRIC) return { kind: "current" };
  return { kind: "other", ...(typeof schema === "string" ? { schema } : {}), ...(typeof metric === "string" ? { metric } : {}) };
}

/** Where copies of a plan file of other rules lie: `<name>-<hash>.before-new-rules.<time>.plan.json`. */
export function oldRulesPlanPathFor(planPath: string, at: Date): string {
  const time = at.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-");
  return `${planPath.replace(/\.plan\.json$/i, "")}.before-new-rules.${time}.plan.json`;
}

/** The copies of a plan file of other rules, oldest first (their names sort by time). */
export function oldRulesPlansOf(planPath: string): string[] {
  const dir = dirname(planPath);
  const stem = basename(planPath).replace(/\.plan\.json$/i, "");
  const pattern = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.before-new-rules\\.[0-9TZ-]+(?:-\\d+)?\\.plan\\.json$`, process.platform === "win32" ? "i" : "");
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((n) => pattern.test(n)).sort().map((n) => join(dir, n));
}

/**
 * Before a plan file is replaced: when it holds a plan of other rules (another `metric` or schema, `planFileRules`) or
 * anything that is no plan of now, it is copied byte for byte beside it (`oldRulesPlanPathFor`), and of these copies
 * only the last `OLD_RULES_PLANS_MAX` stay. Returns the copy, or null when the file is missing or a plan of now. Throws
 * when the copy cannot be made: the plan file must not be replaced then.
 */
export function keepOldRulesPlan(planPath: string, now: Date = new Date()): OldRulesPlan | null {
  const rules = planFileRules(planPath);
  if (rules.kind !== "other") return null;
  let target = oldRulesPlanPathFor(planPath, now);
  for (let k = 2; existsSync(target); k++) target = oldRulesPlanPathFor(planPath, now).replace(/\.plan\.json$/i, `-${k}.plan.json`);
  copyAtomically(planPath, target);
  const all = oldRulesPlansOf(planPath);
  for (const old of all.slice(0, Math.max(0, all.length - OLD_RULES_PLANS_MAX))) rmSync(old, { force: true });
  const { kind: _kind, ...named } = rules;
  return { path: target, at: now.toISOString(), ...named };
}

/**
 * Do two plans serialize to the same JSON (`JSON.stringify(a) === JSON.stringify(b)`), apart from the order of keys?
 * Compared value by value without serializing: at 100,000 types a plan is some megabytes of JSON, and each layout asks
 * whether its plan changed. Fields that are undefined count as missing, as in JSON.
 */
export function samePlan(a: CityPlan, b: CityPlan): boolean {
  return sameJson(a, b);
}

function sameJson(a: unknown, b: unknown): boolean {
  a = leaf(a);
  b = leaf(b);
  // Strings, booleans, null and finite numbers (0 and -0 both write 0).
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const y = b as unknown[];
    if (a.length !== y.length) return false;
    for (let i = 0; i < a.length; i++) {
      // The plan is flat arrays of numbers and strings: equal ones need no call (NaN never is, and goes below).
      if (a[i] === y[i]) continue;
      if (!sameJson(asArrayItem(a[i]), asArrayItem(y[i]))) return false;
    }
    return true;
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => jsonValue(o[k]));
  const kx = keys(x);
  if (kx.length !== keys(y).length) return false;
  for (const k of kx) if (!jsonValue(y[k]) || !sameJson(x[k], y[k])) return false;
  return true;
}

/** NaN and the infinities are null in JSON. */
const leaf = (v: unknown) => (typeof v === "number" && !Number.isFinite(v) ? null : v);
/** A property JSON writes: not undefined, a function or a symbol. */
const jsonValue = (v: unknown) => v !== undefined && typeof v !== "function" && typeof v !== "symbol";
/** In an array JSON writes those as null. */
const asArrayItem = (v: unknown) => (jsonValue(v) ? v : null);

/** True when the value has the form of a city plan (`readPlan`, the backup of a resurvey). */
export function isPlan(p: Partial<CityPlan>): p is CityPlan {
  if (p.schema !== PLAN_SCHEMA || typeof p.metric !== "string") return false;
  const { ids, parents, rects, fields } = p;
  if (!Array.isArray(ids) || !Array.isArray(parents) || !Array.isArray(rects) || !Array.isArray(fields)) return false;
  const n = ids.length;
  if (parents.length !== n || rects.length !== n * 4 || fields.length % 5 !== 0) return false;
  if (!ids.every((id) => typeof id === "string")) return false;
  const numbers = (a: unknown[]) => a.every((x) => typeof x === "number" && Number.isFinite(x));
  if (!numbers(rects) || !numbers(fields)) return false;
  for (let k = 0; k < fields.length; k += 5) if (!Number.isInteger(fields[k]) || fields[k]! < 0 || fields[k]! >= n) return false;
  return parents.every((x, i) => Number.isInteger(x) && x >= -1 && x < n && x !== i);
}

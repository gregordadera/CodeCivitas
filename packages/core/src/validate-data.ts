/**
 * Checking a file of one of the public formats, as pure logic: which format a file is, what its JSON Schema found
 * (in one shape for every format), and what the format's own checks add beyond the schema. No file system and no
 * schema validator here; `codecivitas validate` and the repository's `pnpm validate` bring both and print the result.
 *
 * A finding names the place in the file as a JSON pointer, a stable code, a sentence, and where it helps what was
 * expected and what stands there.
 *
 * Levels: an `error` breaks the format (the file is not what its schema field says, or a reader may refuse it), a
 * `warning` is valid but likely not meant, an `info` is no fault. A check that needs more than the file (the model a
 * scene, tour or proposal speaks about) runs only when that model is given, and says so as an `info` when it is not.
 */

import { ISSUE_LEVELS, ISSUES_PER_CODE, type IssueLevel } from "./check.js";
import { checkConformance } from "./conformance.js";
import { MODEL_SCHEMA, type Model } from "./model.js";
import { checkProposal, checkProposalShape, PROPOSAL_SCHEMA, symbolIndexOf } from "./proposal.js";
import type { ExportModelResult } from "./provider.js";
import { lensMetricOf, metricsOfLens, SCENE_SCHEMA, sceneRefs, type Scene } from "./scene.js";
import { checkTourFile, modelRefExists } from "./tour-check.js";
import { readTour, TOUR_SCHEMA } from "./tour.js";

/** The formats a file can be checked as. `export-result` is the answer of `export_model`, saved as a file. */
export const DATA_FORMATS = ["model", "scene", "tour", "proposal", "zoning", "bookmarks", "export-result"] as const;
export type DataFormat = (typeof DATA_FORMATS)[number];

/** The value of the `schema` field of each format's files; the answer of `export_model` names the model's. */
export const FORMAT_SCHEMA: Record<Exclude<DataFormat, "export-result">, string> = {
  model: MODEL_SCHEMA,
  scene: SCENE_SCHEMA,
  tour: TOUR_SCHEMA,
  proposal: PROPOSAL_SCHEMA,
  zoning: "codecivitas.zoning/0.1",
  bookmarks: "codecivitas.bookmarks/0.1",
};

/** The file of `schema/` that describes each format. */
export const FORMAT_SCHEMA_FILE: Record<DataFormat, string> = {
  model: "model-0.1.schema.json",
  scene: "scene-0.1.schema.json",
  tour: "tour-0.1.schema.json",
  proposal: "proposal-0.1.schema.json",
  zoning: "zoning-0.1.schema.json",
  bookmarks: "bookmarks-0.1.schema.json",
  "export-result": "export-model-0.1.schema.json",
};

/** One thing a check found in a file. */
export interface Finding {
  level: IssueLevel;
  /** Stable code: `schema-<keyword>` for a finding of the JSON Schema, else the code of the check. */
  code: string;
  /** JSON pointer into the file ("/steps/0/target"); "" for the file as a whole. */
  path: string;
  message: string;
  /** What the format expects there, in words or as a value. */
  expected?: string;
  /** What stands there, as short JSON. */
  actual?: string;
}

/** The format a file name says: its ending before `.json`, or the two files of a repository by their names. */
export function formatOfFileName(name: string): DataFormat | null {
  const base = name.replaceAll("\\", "/").split("/").pop()!.toLowerCase();
  if (base === "zoning.json") return "zoning";
  if (base === "bookmarks.json") return "bookmarks";
  const m = /\.(model|scene|tour|proposal|zoning|bookmarks)\.json$/.exec(base);
  return m ? (m[1] as DataFormat) : null;
}

/** The format a `schema` field names, with its version; null for a text that is no schema name of CodeCivitas. */
export function formatOfSchemaField(schema: unknown): { format: DataFormat | null; name: string; version: string } | null {
  if (typeof schema !== "string") return null;
  const m = /^codecivitas\.([a-z]+)\/([0-9][0-9.]{0,10})$/.exec(schema);
  if (!m) return null;
  const name = m[1]!;
  return { format: Object.hasOwn(FORMAT_SCHEMA, name) ? (name as DataFormat) : null, name, version: m[2]! };
}

export interface DetectedFormat {
  /** The format the file is checked as; null when neither its content nor its name says one. */
  format: DataFormat | null;
  findings: Finding[];
}

/**
 * Which format a file is. The `schema` field decides: it is part of the data and travels with it, the name of the file
 * does not. A file without one (a scene may leave it out) is taken by its name. A name that says another format than
 * the field is an error, and the file is still checked as what its field says; a version this code does not know is
 * an error too, since nothing can be said about such a file.
 */
export function detectFormat(data: unknown, fileName: string): DetectedFormat {
  const findings: Finding[] = [];
  const byName = formatOfFileName(fileName);
  const object = typeof data === "object" && data !== null && !Array.isArray(data);
  const field = object ? (data as Record<string, unknown>).schema : undefined;
  const named = formatOfSchemaField(field);
  if (field !== undefined && named?.format) {
    const expected = FORMAT_SCHEMA[named.format as keyof typeof FORMAT_SCHEMA];
    if (field !== expected) {
      findings.push({ level: "error", code: "unsupported-version", path: "/schema", message: `This check knows ${expected}; the file says ${String(field)}`, expected, actual: JSON.stringify(field) });
      return { format: null, findings };
    }
    // The answer of export_model carries the model's schema name: told apart by what else it holds.
    const format = named.format === "model" && isExportResult(data) ? "export-result" : named.format;
    if (byName && byName !== named.format) {
      findings.push({ level: "error", code: "format-mismatch", path: "/schema", message: `The file name says ${byName}, the schema field says ${named.format}; the file is checked as ${named.format}`, expected: FORMAT_SCHEMA[byName as keyof typeof FORMAT_SCHEMA], actual: JSON.stringify(field) });
    }
    return { format, findings };
  }
  if (field !== undefined) {
    findings.push({ level: "error", code: "unknown-schema", path: "/schema", message: `The schema field names no format this check knows`, expected: Object.values(FORMAT_SCHEMA).join(", "), actual: short(field) });
    return { format: null, findings };
  }
  if (byName) return { format: byName, findings };
  findings.push({ level: "error", code: "unknown-format", path: "", message: `Neither a schema field nor the file name says what this file is`, expected: `a schema field (${Object.values(FORMAT_SCHEMA).join(", ")}) or a name ending in .model.json, .scene.json, .tour.json or .proposal.json (zoning.json and bookmarks.json are known by their names)` });
  return { format: null, findings };
}

/** The answer of `export_model` rather than a model: it names the file it wrote and none of the model's lists. */
function isExportResult(data: unknown): boolean {
  const d = data as Record<string, unknown>;
  return typeof d.outputPath === "string" && d.types === undefined && d.projects === undefined;
}

/** A value as short JSON, for `actual`. */
export function short(value: unknown, max = 80): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

/** An error of a JSON Schema validator, as Ajv reports it (the fields this code reads). */
export interface SchemaError {
  instancePath: string;
  keyword: string;
  message?: string;
  params?: Record<string, unknown>;
}

/** The value at a JSON pointer; undefined when the pointer leads nowhere. */
export function valueAt(data: unknown, pointer: string): unknown {
  let node = data;
  for (const part of pointer.split("/").slice(1)) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[unescapePart(part)];
  }
  return node;
}

/** A field name as a part of a JSON pointer, and back. */
const escapePart = (name: string): string => name.replaceAll("~", "~0").replaceAll("/", "~1");
const unescapePart = (part: string): string => part.replaceAll("~1", "/").replaceAll("~0", "~");

/**
 * Findings with each sort of them (`sortOf`, by default the code) named at most `ISSUES_PER_CODE` times, and one line
 * more for the rest: a file with one systematic fault would otherwise answer with one finding per row. A line that
 * already sums up others (`IssueList`) is kept as it is.
 */
function limited(findings: readonly Finding[], sortOf: (f: Finding) => string = (f) => f.code): Finding[] {
  const isSum = (f: Finding) => f.path === "" && f.message.includes(` more of "${f.code}"`);
  const counts = new Map<string, number>();
  const out: Finding[] = [];
  const sums = new Map<string, Finding>();
  for (const f of findings) {
    if (isSum(f)) {
      out.push(f);
      continue;
    }
    const sort = sortOf(f);
    const n = (counts.get(sort) ?? 0) + 1;
    counts.set(sort, n);
    if (n <= ISSUES_PER_CODE) out.push(f);
    else if (n === ISSUES_PER_CODE + 1) sums.set(sort, f);
  }
  for (const [sort, f] of sums) {
    const n = counts.get(sort)!;
    out.push({ level: f.level, code: f.code, path: "", message: `${n - ISSUES_PER_CODE} more of "${f.code}" like the one at ${f.path} (${n} in all); the first ${ISSUES_PER_CODE} are listed` });
  }
  return out;
}

/** Keywords that only say "one of the branches below failed": the branches say why. */
const WRAPPERS = new Set(["anyOf", "oneOf", "allOf", "if", "then", "else", "not"]);

/**
 * The errors of a schema validation as findings: one per place and keyword, with what was expected and what stands
 * there. An error that only wraps others (`oneOf` of "an object or null") is left out where a branch says more at the
 * same place or below it. Of one sort of error (the same keyword at the same kind of place, every type being one kind)
 * the first `ISSUES_PER_CODE` are named and the rest counted.
 */
export function schemaFindings(errors: readonly SchemaError[], data: unknown): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  /** The sort of each finding, for `limited`: keyword, kind of place, and the field that is missing. */
  const sorts = new Map<Finding, string>();
  // The places with an error that says something itself, and every place above one: looked up, since a large file with
  // one systematic fault has an error per row.
  const at = new Set<string>();
  const above = new Set<string>();
  const branching = new Set<string>();
  for (const e of errors) {
    if (WRAPPERS.has(e.keyword)) {
      if (e.keyword === "anyOf" || e.keyword === "oneOf") branching.add(e.instancePath);
      continue;
    }
    at.add(e.instancePath);
    for (let cut = e.instancePath.lastIndexOf("/"); cut >= 0; cut = e.instancePath.lastIndexOf("/", cut - 1)) {
      const parent = e.instancePath.slice(0, cut);
      if (above.has(parent)) break;
      above.add(parent);
      if (cut === 0) break;
    }
  }
  for (const e of errors) {
    if (WRAPPERS.has(e.keyword) && (at.has(e.instancePath) || above.has(e.instancePath))) continue;
    // A list that may have one of several lengths, with a fault in an entry: the other length is not what is wrong.
    if ((e.keyword === "minItems" || e.keyword === "maxItems") && branching.has(e.instancePath) && above.has(e.instancePath)) continue;
    const p = e.params ?? {};
    let path = e.instancePath;
    let expected: string | undefined;
    let actual: string | undefined;
    let message = e.message ?? `fails ${e.keyword}`;
    switch (e.keyword) {
      case "required":
        expected = `the field "${String(p.missingProperty)}"`;
        actual = "absent";
        message = `The field "${String(p.missingProperty)}" is missing`;
        break;
      case "additionalProperties":
      case "unevaluatedProperties": {
        const name = String(p.additionalProperty ?? p.unevaluatedProperty);
        path = `${e.instancePath}/${escapePart(name)}`;
        expected = "no field of this name (the format lists the fields it takes here)";
        actual = short(valueAt(data, path));
        message = `The field "${name}" is not part of the format here`;
        break;
      }
      case "enum":
        expected = `one of ${short(p.allowedValues, 200)}`;
        break;
      case "const":
        expected = short(p.allowedValue);
        break;
      case "type":
        expected = `a value of type ${Array.isArray(p.type) ? p.type.join(" or ") : String(p.type)}`;
        break;
      case "minimum":
      case "maximum":
      case "exclusiveMinimum":
      case "exclusiveMaximum":
        expected = `a number ${String(p.comparison)} ${String(p.limit)}`;
        break;
      case "minLength":
      case "maxLength":
        expected = `${e.keyword === "minLength" ? "at least" : "at most"} ${String(p.limit)} characters`;
        actual = `${typeof valueAt(data, e.instancePath) === "string" ? (valueAt(data, e.instancePath) as string).length : "?"} characters`;
        break;
      case "minItems":
      case "maxItems":
        expected = `${e.keyword === "minItems" ? "at least" : "at most"} ${String(p.limit)} entries`;
        actual = `${Array.isArray(valueAt(data, e.instancePath)) ? (valueAt(data, e.instancePath) as unknown[]).length : "?"} entries`;
        break;
      case "pattern":
        expected = `text matching ${String(p.pattern)}`;
        break;
      case "format":
        expected = `text in the format ${String(p.format)}`;
        break;
      case "uniqueItems":
        expected = "every entry once";
        actual = `entries ${String(p.j)} and ${String(p.i)} are the same`;
        break;
      case "dependentRequired":
        expected = `the field "${String(p.missingProperty)}" beside "${String(p.property)}"`;
        actual = "absent";
        message = `"${String(p.property)}" needs "${String(p.missingProperty)}" beside it`;
        break;
      case "false schema":
        expected = "no value here";
        break;
    }
    // Written out only where no keyword above said it better: at the top of a file it would be the whole file.
    actual ??= short(valueAt(data, e.instancePath));
    const finding: Finding = { level: "error", code: `schema-${e.keyword.replaceAll(" ", "-")}`, path, message: message.charAt(0).toUpperCase() + message.slice(1) };
    if (expected !== undefined) finding.expected = expected;
    finding.actual = actual;
    const key = `${finding.code}|${finding.path}|${finding.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(finding);
    const about = String(p.missingProperty ?? "");
    sorts.set(finding, `${finding.code}|${e.instancePath.replace(/\/\d+(?=\/|$)/g, "/*")}|${about}`);
  }
  return limited(out, (f) => sorts.get(f)!);
}

type Json = Record<string, unknown>;

/**
 * The fields of a file its schema does not name, where the schema lists fields without closing the object: the model's
 * schema is open, so a reader ignores such a field, and a provider may mean it (a field of its own) or not (a field
 * misspelt). Fields whose name starts with `x-` are a provider's own by convention and are not reported. `max`: how
 * many are named; the rest is counted.
 */
export function fieldsOutsideSchema(schema: Json, data: unknown, max = 50): { path: string; count: number }[] {
  const found: { path: string; count: number }[] = [];
  const deref = (node: Json): Json => {
    let n = node;
    for (let guard = 0; typeof n.$ref === "string" && n.$ref.startsWith("#/") && guard < 20; guard++) {
      const target = n.$ref.slice(2).split("/").reduce<unknown>((x, k) => (x as Json | undefined)?.[k], schema) as Json | undefined;
      if (!target) break;
      const { $ref: _ref, ...rest } = n;
      n = { ...target, ...rest };
    }
    return n;
  };
  /** A node with what `allOf`, `oneOf` and `anyOf` add: the fields any of them names, and whether one takes further fields. */
  type View = { properties: Map<string, Json>; items: Json | undefined; more: unknown; closed: boolean };
  // One view per place of the schema: a model asks for the same few places some hundred thousand times.
  const views = new Map<Json, View>();
  const view = (raw: Json, depth = 0): View => {
    const known = depth === 0 ? views.get(raw) : undefined;
    if (known) return known;
    const made = viewOf(raw, depth);
    if (depth === 0) views.set(raw, made);
    return made;
  };
  const viewOf = (raw: Json, depth: number): View => {
    const node = deref(raw);
    const out = { properties: new Map<string, Json>(Object.entries((node.properties as Record<string, Json> | undefined) ?? {})), items: node.items as Json | undefined, more: node.additionalProperties, closed: node.properties !== undefined };
    if (depth > 8) return out;
    for (const branch of [...((node.allOf as Json[] | undefined) ?? []), ...((node.oneOf as Json[] | undefined) ?? []), ...((node.anyOf as Json[] | undefined) ?? [])]) {
      const b = view(branch, depth + 1);
      for (const [key, value] of b.properties) if (!out.properties.has(key)) out.properties.set(key, value);
      out.items ??= b.items;
      if (out.more === undefined) out.more = b.more;
      out.closed ||= b.closed;
    }
    return out;
  };
  // The place is kept as a stack and written out only for a field that is reported: a large model has some million
  // values, and nearly none of them is reported.
  const stack: (string | number)[] = [];
  const perView = new Map<View, Map<string, { path: string; count: number }>>();
  const walk = (raw: Json | undefined, value: unknown): void => {
    if (!raw || typeof raw !== "object" || typeof value !== "object" || value === null) return;
    const node = view(raw);
    if (Array.isArray(value)) {
      // The rows of the compact relations are numbers: nothing to find below them.
      const items = node.items;
      if (items && typeof items === "object" && typeof value[0] === "object" && value[0] !== null && !Array.isArray(value[0])) {
        for (let i = 0; i < value.length; i++) {
          stack.push(i);
          walk(items, value[i]);
          stack.pop();
        }
      }
      return;
    }
    const more = typeof node.more === "object" && node.more !== null ? (node.more as Json) : null;
    for (const key in value as Record<string, unknown>) {
      const v = (value as Record<string, unknown>)[key];
      const known = node.properties.get(key);
      if (known || more) {
        if (typeof v !== "object" || v === null) continue;
        stack.push(key);
        walk(known ?? more!, v);
        stack.pop();
      } else if (node.closed && node.more === undefined && !key.startsWith("x-")) {
        // One entry per kind of place (the same field of every type is one), with the first path that has it.
        let here = perView.get(node);
        if (!here) perView.set(node, (here = new Map()));
        const seen = here.get(key);
        if (seen) seen.count++;
        else {
          const entry = { path: [...stack, key].map((part) => `/${typeof part === "number" ? part : escapePart(part)}`).join(""), count: 1 };
          here.set(key, entry);
          found.push(entry);
        }
      }
    }
  };
  walk(schema, data);
  return found.slice(0, max);
}

export interface DataCheckOptions {
  /** The model a scene, tour or proposal speaks about: with it their symbols are looked up. */
  model?: Model;
  /** With a model file: the answer of the `export_model` call that wrote it. */
  result?: ExportModelResult;
  /** The schema of the format, for `fieldsOutsideSchema` (models only). */
  schema?: Record<string, unknown>;
  /** Report what a careful author wants gone as a warning instead of an information (fields outside the schema). */
  strict?: boolean;
}

/**
 * What the checks of a format find beyond its schema. Call it for a file that passed the schema: the checks rely on its
 * shape.
 */
export function checkData(format: DataFormat, data: unknown, options: DataCheckOptions = {}): Finding[] {
  switch (format) {
    case "model":
      return modelFindings(data as Model, options);
    case "scene":
      return sceneFindings(data as Scene, options.model, "");
    case "tour":
      return tourFindings(data, options.model);
    case "proposal":
      return proposalFindings(data, options.model);
    default:
      return [];
  }
}

function modelFindings(model: Model, options: DataCheckOptions): Finding[] {
  const out = limited(checkConformance(model, options.result ? { result: options.result } : {}).map((i): Finding => ({ level: i.level, code: i.code, path: i.at, message: i.message })));
  if (options.schema) {
    for (const f of fieldsOutsideSchema(options.schema, model)) {
      out.push({
        level: options.strict ? "warning" : "info",
        code: "field-outside-schema",
        path: f.path,
        message: `The format does not name the field "${unescapePart(f.path.split("/").pop()!)}" here${f.count > 1 ? ` (${f.count} places)` : ""}: readers ignore it. A field of your own is clearer with a name that starts with "x-"`,
      });
    }
  }
  return out;
}

/** A scene's own checks: parts that have no effect together, and with a model the symbols it names. */
function sceneFindings(scene: Scene, model: Model | undefined, at: string): Finding[] {
  const out: Finding[] = [];
  const info = (code: string, path: string, message: string) => out.push({ level: "info", code, path: `${at}${path}`, message });
  if (scene.lens !== undefined) {
    const own = metricsOfLens(scene.lens);
    if (typeof scene.metric === "string" && lensMetricOf(scene.lens, scene.metric) !== scene.metric) {
      info("metric-without-effect", "/metric", own.length > 0 ? `The lens ${scene.lens} does not take the metric ${scene.metric} (it takes ${own.join(", ")}); the metric is kept and has no effect there` : `The lens ${scene.lens} takes no metric; ${scene.metric} is kept and has no effect there`);
    }
    if (typeof scene.path === "string" && scene.lens !== "path") info("path-without-effect", "/path", `path belongs to the lens path; under the lens ${scene.lens} it is kept and has no effect`);
    if (scene.healthView !== undefined && scene.lens !== "health") info("health-view-without-effect", "/healthView", `healthView belongs to the lens health; under the lens ${scene.lens} it is kept and has no effect`);
  }
  if (scene.focus && Array.isArray(scene.select) && scene.select.length === 0) info("focus-without-selection", "/focus", "A focus follows the relations of the selection; with an empty selection it has nothing to follow");
  if (model) {
    const exists = modelRefExists(model);
    const index = symbolIndexOf(model);
    const refs: [string, string][] = [
      ...(scene.select ?? []).map((r, i): [string, string] => [`/select/${i}`, r]),
      ...(scene.camera?.frame ?? []).map((r, i): [string, string] => [`/camera/frame/${i}`, r]),
      ...(scene.open ? [["/open/symbol", scene.open.symbol] as [string, string]] : []),
      ...(scene.marks ?? []).map((m, i): [string, string] => [`/marks/${i}/at`, m.at]),
    ];
    for (const [path, ref] of refs) {
      const found = exists(ref);
      if (found === true) continue;
      const resolved = index.resolve(ref);
      if (!resolved.ok && resolved.reason === "ambiguous") {
        out.push({ level: "warning", code: "ambiguous-symbol", path: `${at}${path}`, message: `"${ref}" names several symbols of the model; a reader does not guess`, expected: "a name or ID that names one symbol", actual: short(resolved.candidates, 200) });
      } else if (found === "unchecked") info("symbol-not-checked", path, `"${ref}" names a member, and the model lists no members: not checked`);
      else out.push({ level: "warning", code: "unknown-symbol", path: `${at}${path}`, message: `"${ref}" names nothing in the model`, expected: "an ID, a qualified name, a project, a namespace or an unambiguous simple name of the model" });
    }
  } else if (sceneRefs(scene).length > 0 && at === "") {
    info("symbols-not-checked", "", "The symbols the scene names are not looked up: give the model they belong to (--model)");
  }
  return out;
}

function tourFindings(data: unknown, model: Model | undefined): Finding[] {
  const out: Finding[] = [];
  const read = readTour(data);
  if (!read.tour) {
    out.push({ level: "error", code: "tour-cannot-play", path: "", message: `The tour cannot play: ${read.problems.join(" ")}` });
    return out;
  }
  // What the reader changed or left out: the file is not what it says.
  for (const problem of read.problems) out.push({ level: "warning", code: "tour-read-differently", path: "", message: problem });
  const check = checkTourFile("", read, model ? modelRefExists(model) : null);
  for (const o of check.outdated) out.push({ level: "warning", code: "outdated-station", path: `/stations/${o.station - 1}`, message: `Station ${o.station} names what the model does not have: ${o.missing.join(", ")}` });
  for (const u of check.unchecked ?? []) out.push({ level: "info", code: "symbol-not-checked", path: `/stations/${u.station - 1}`, message: `Station ${u.station} names members, and the model lists no members: not checked (${u.members.join(", ")})` });
  for (const s of check.staleTexts ?? []) out.push({ level: "info", code: "stale-translation", path: `/stations/${s.station - 1}/texts`, message: `The ${s.lang} text of station ${s.station} is marked as possibly outdated: the station's own text changed after it` });
  const stations = (data as { stations?: { scene?: Scene }[] }).stations ?? [];
  stations.forEach((s, i) => {
    // The symbols of the stations are judged above, station by station; here only what a scene says in itself.
    if (s?.scene && typeof s.scene === "object") out.push(...sceneFindings(s.scene, undefined, `/stations/${i}/scene`));
  });
  if (!model) out.push({ level: "info", code: "symbols-not-checked", path: "", message: "The symbols the stations name are not looked up: give the model they belong to (--model)" });
  return out;
}

function proposalFindings(data: unknown, model: Model | undefined): Finding[] {
  const out: Finding[] = [];
  const at = (step: number | undefined, field: string | undefined) => `${step === undefined ? "" : `/steps/${step}`}${field === undefined ? "" : `/${field}`}`;
  if (!model) {
    for (const p of checkProposalShape(data)) out.push({ level: "error", code: "proposal-shape", path: at(p.step, p.field), message: p.message });
    out.push({ level: "info", code: "targets-not-checked", path: "", message: "The targets are not looked up and the steps not checked against each other: give the model the proposal is for (--model)" });
    return out;
  }
  for (const p of checkProposal(data, model).problems) {
    const code = p.code === "notice" ? `proposal-notice-${p.note?.key ?? "note"}` : `proposal-${p.code.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    // A notice is worth knowing before the order goes out; it is no fault of the proposal.
    out.push({ level: p.severity === "error" ? "error" : "info", code, path: at(p.step, p.field), message: p.message });
  }
  return out;
}

/** The findings of a file counted by level. */
export function countFindings(findings: readonly Finding[]): Record<IssueLevel, number> {
  const counts = Object.fromEntries(ISSUE_LEVELS.map((l) => [l, 0])) as Record<IssueLevel, number>;
  for (const f of findings) counts[f.level]++;
  return counts;
}

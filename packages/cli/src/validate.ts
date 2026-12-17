/**
 * `codecivitas validate <file>... [--strict] [--json] [--model <file>] [--result <file>]`: checks files of the public
 * formats (model, scene, tour, proposal; the zoning and bookmarks a repository brings; a saved answer of
 * `export_model`) against their JSON Schemas and the checks the schemas cannot express.
 *
 * The logic is core's (`validate-data.ts`: which format a file is, the findings of schema and checks in one shape);
 * this file brings what core must not have: the file system and the schema validator. The repository's own
 * `pnpm validate` runs the same code (`packages/core/scripts/validate.mjs`).
 *
 * The validator (Ajv) and the schema files are loaded only when this command runs, so no other command pays for them.
 * The schema files lie beside the bundled command (`dist/schema/`), the same files as `schema/` of the repository.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkData,
  countFindings,
  detectFormat,
  FORMAT_SCHEMA_FILE,
  parseExportResult,
  schemaFindings,
  withMemberEdges,
  type DataFormat,
  type ExportModelResult,
  type Finding,
  type Model,
  type SchemaError,
} from "@codecivitas/core";

/** What the command checks and how. */
export interface ValidateOptions {
  /** Warnings fail the run too, and fields the model's schema does not name are warnings. */
  strict?: boolean;
  /** The model a scene, tour or proposal speaks about. */
  model?: string;
  /** With one model file: the JSON `export_model` answered when it wrote that file. */
  result?: string;
  /** Where the schema files lie; default: beside the command, else `schema/` of the repository. */
  schemaDir?: string;
  /** Paths are shown relative to this folder where they lie inside it (default: the current one). */
  cwd?: string;
}

/** The check of one file. */
export interface FileReport {
  /** The file as it was named, with forward slashes. */
  file: string;
  /** The format it was checked as; null when it could not be told or the file could not be read. */
  format: DataFormat | null;
  /** No error (and, under `strict`, no warning). */
  ok: boolean;
  errors: number;
  warnings: number;
  infos: number;
  findings: Finding[];
  /** What the file holds, in a few words ("5 projects, 25 types, ..."). */
  summary?: string;
  bytes?: number;
  ms: number;
}

/** The check of all files of one run: what `--json` prints. */
export interface ValidationRun {
  ok: boolean;
  strict: boolean;
  files: FileReport[];
  errors: number;
  warnings: number;
  infos: number;
}

/** Exit codes: 0 every file passed, 1 a file has findings that fail it, 2 the command was not given what it needs. */
export const VALIDATE_EXIT = { ok: 0, failed: 1, usage: 2 } as const;

/** A problem of the call itself (a missing file of `--model`, no schema files): exit code 2. */
export class ValidateUsageError extends Error {}

type Validate = ((data: unknown) => boolean) & { errors?: SchemaError[] | null };

/** The folder with the schema files: beside the bundled command, or the repository's while developing. */
export function schemaDirOf(from: string = import.meta.url): string | null {
  for (const at of ["./schema/", "../../../schema/"]) {
    const dir = fileURLToPath(new URL(at, from));
    if (existsSync(join(dir, FORMAT_SCHEMA_FILE.model))) return dir;
  }
  return null;
}

/** The schema validators, compiled on first use of a format. */
class Schemas {
  private readonly compiled = new Map<string, Validate>();
  private readonly raw = new Map<string, Record<string, unknown>>();
  private ajv: { compile(schema: object): Validate; getSchema(id: string): Validate | undefined } | null = null;

  constructor(private readonly dir: string) {}

  /** The schema file of a format as JSON; null when this installation does not have it. */
  json(format: DataFormat): Record<string, unknown> | null {
    const name = FORMAT_SCHEMA_FILE[format];
    const known = this.raw.get(name);
    if (known) return known;
    const path = join(this.dir, name);
    if (!existsSync(path)) return null;
    const schema = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    this.raw.set(name, schema);
    return schema;
  }

  async of(format: DataFormat): Promise<Validate | null> {
    const schema = this.json(format);
    if (!schema) return null;
    const name = FORMAT_SCHEMA_FILE[format];
    const known = this.compiled.get(name);
    if (known) return known;
    if (!this.ajv) {
      const [{ Ajv2020 }, formats] = await Promise.all([import("ajv/dist/2020.js"), import("ajv-formats")]);
      const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
      (formats.default as unknown as (a: unknown) => void)(ajv);
      this.ajv = ajv as unknown as NonNullable<Schemas["ajv"]>;
    }
    // A tour refers to the scene schema by its $id: compile that one first.
    if (format === "tour") await this.of("scene");
    const validate = this.ajv.compile(schema);
    this.compiled.set(name, validate);
    return validate;
  }
}

const BOM = /^\uFEFF/;

function readJsonFile(path: string): { data?: unknown; bytes?: number; finding?: Finding } {
  let text: string;
  let bytes: number;
  try {
    bytes = statSync(path).size;
    text = readFileSync(path, "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    // Node holds a file as one text of about 500 MB at most; a larger model cannot be checked this way.
    const message = code === "ENOENT" ? "No such file" : code === "ERR_STRING_TOO_LONG" || code === "ERR_FS_FILE_TOO_LARGE" ? "The file is larger than this check can read in one piece (about 500 MB)" : `The file cannot be read${code ? ` (${code})` : ""}`;
    return { finding: { level: "error", code: "file-not-read", path: "", message } };
  }
  try {
    return { data: JSON.parse(text.replace(BOM, "")), bytes };
  } catch (e) {
    return { bytes, finding: { level: "error", code: "not-json", path: "", message: `The file is not valid JSON: ${(e as Error).message}` } };
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function summaryOf(format: DataFormat, data: unknown): string | undefined {
  const d = data as Record<string, unknown>;
  const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  switch (format) {
    case "model": {
      const compact = (d.memberEdgesCompact as { rows?: unknown } | undefined)?.rows;
      const relations = d.memberEdges !== undefined || compact !== undefined ? `, ${plural(count(d.memberEdges ?? compact), "member relation")}` : "";
      return `${plural(count(d.projects), "project")}, ${plural(count(d.types), "type")}, ${plural(count(d.members), "member")}, ${plural(count(d.edges), "relation")}${relations}`;
    }
    case "tour":
      return plural(count(d.stations), "station");
    case "proposal":
      return plural(count(d.steps), "step");
    case "zoning":
      return plural(count(d.entries), "entry", "entries");
    case "bookmarks":
      return plural(count(d.bookmarks), "bookmark");
    default:
      return undefined;
  }
}

/** Checks the files, one report each. Throws `ValidateUsageError` when the call itself lacks something. */
export async function validateFiles(files: readonly string[], options: ValidateOptions = {}): Promise<ValidationRun> {
  const cwd = options.cwd ?? process.cwd();
  const dir = options.schemaDir ?? schemaDirOf();
  if (!dir) throw new ValidateUsageError("The schema files of this CodeCivitas are missing (schema/ beside the command); reinstall it.");
  const schemas = new Schemas(dir);
  const shown = (path: string) => {
    const rel = relative(cwd, path);
    return (rel !== "" && !rel.startsWith("..") && !/^[A-Za-z]:/.test(rel) ? rel : path).replaceAll("\\", "/");
  };

  // The model the other formats speak about: read once, and itself a model under the schema.
  let model: Model | undefined;
  if (options.model !== undefined) {
    const path = resolve(cwd, options.model);
    const read = readJsonFile(path);
    if (read.finding) throw new ValidateUsageError(`--model ${shown(path)}: ${read.finding.message}.`);
    const validate = await schemas.of("model");
    if (validate && !validate(read.data)) {
      const first = schemaFindings(validate.errors ?? [], read.data)[0];
      throw new ValidateUsageError(`--model ${shown(path)} is no valid model${first ? ` (${first.path || "/"}: ${first.message})` : ""}; check it on its own first: codecivitas validate ${shown(path)}`);
    }
    model = withMemberEdges(read.data as Model);
  }
  let result: ExportModelResult | undefined;
  let resultFindings: Finding[] = [];
  if (options.result !== undefined) {
    const path = resolve(cwd, options.result);
    const read = readJsonFile(path);
    if (read.finding) throw new ValidateUsageError(`--result ${shown(path)}: ${read.finding.message}.`);
    const validate = await schemas.of("export-result");
    if (validate && !validate(read.data)) resultFindings = schemaFindings(validate.errors ?? [], read.data).map((f) => ({ ...f, code: `result-${f.code}`, message: `The answer of export_model (${shown(path)}): ${f.message}` }));
    try {
      result = parseExportResult(JSON.stringify(read.data));
    } catch (e) {
      if (resultFindings.length === 0) throw new ValidateUsageError(`--result ${shown(path)}: ${(e as Error).message}.`);
    }
  }

  const reports: FileReport[] = [];
  for (const named of files) {
    const started = performance.now();
    const path = resolve(cwd, named);
    const report: FileReport = { file: shown(path), format: null, ok: false, errors: 0, warnings: 0, infos: 0, findings: [], ms: 0 };
    const read = readJsonFile(path);
    if (read.bytes !== undefined) report.bytes = read.bytes;
    if (read.finding) report.findings.push(read.finding);
    else {
      const detected = detectFormat(read.data, basename(path));
      report.format = detected.format;
      report.findings.push(...detected.findings);
      if (detected.format) {
        const format = detected.format;
        const validate = await schemas.of(format);
        if (!validate) {
          report.findings.push({ level: "warning", code: "no-schema", path: "", message: `This CodeCivitas has no schema file for ${format} (${FORMAT_SCHEMA_FILE[format]}): the file was not checked against its schema, only the format's own checks ran` });
        }
        const valid = validate ? validate(read.data) : true;
        if (!valid) report.findings.push(...schemaFindings(validate!.errors ?? [], read.data));
        // The checks beyond the schema rely on the shape the schema describes.
        else {
          const schema = format === "model" ? schemas.json("model") : null;
          const isModel = format === "model";
          report.findings.push(...checkData(format, read.data, { ...(model && !isModel ? { model } : {}), ...(result && isModel ? { result } : {}), ...(schema ? { schema } : {}), ...(options.strict ? { strict: true } : {}) }));
          if (isModel) report.findings.push(...resultFindings);
        }
        const summary = summaryOf(format, read.data);
        if (summary) report.summary = summary;
      }
    }
    const counts = countFindings(report.findings);
    report.errors = counts.error;
    report.warnings = counts.warning;
    report.infos = counts.info;
    report.ok = counts.error === 0 && (!options.strict || counts.warning === 0);
    // Errors first, so a long list of warnings cannot hide them.
    const rank = { error: 0, warning: 1, info: 2 } as const;
    report.findings.sort((a, b) => rank[a.level] - rank[b.level]);
    report.ms = Math.round(performance.now() - started);
    reports.push(report);
  }
  return {
    ok: reports.every((r) => r.ok),
    strict: options.strict === true,
    files: reports,
    errors: reports.reduce((n, r) => n + r.errors, 0),
    warnings: reports.reduce((n, r) => n + r.warnings, 0),
    infos: reports.reduce((n, r) => n + r.infos, 0),
  };
}

/** How many findings of a file the text names; `--json` holds them all. */
export const VALIDATE_LINES = 30;

/** The run as lines for a person: one line per file, its findings below, a last line with the sums. */
export function validationText(run: ValidationRun): string {
  const lines: string[] = [];
  for (const r of run.files) {
    const size = r.bytes !== undefined ? `${(r.bytes / 1e6).toFixed(1)} MB, ` : "";
    const what = [r.format ?? "unknown format", r.summary].filter(Boolean).join(": ");
    lines.push(`${r.ok ? "ok  " : "FAIL"} ${r.file} (${what}; ${size}${r.ms} ms)`);
    for (const f of r.findings.slice(0, VALIDATE_LINES)) {
      const details = [f.expected !== undefined ? `expected: ${f.expected}` : "", f.actual !== undefined ? `found: ${f.actual}` : ""].filter(Boolean).join("; ");
      lines.push(`  ${f.level.padEnd(7)} ${f.code} at ${f.path || "/"}: ${f.message}${details ? ` (${details})` : ""}`);
    }
    if (r.findings.length > VALIDATE_LINES) lines.push(`  ... ${r.findings.length - VALIDATE_LINES} more (all of them with --json)`);
  }
  if (run.files.length > 1 || !run.ok) {
    const failed = run.files.filter((r) => !r.ok).length;
    lines.push(`${plural(run.files.length, "file")}: ${failed === 0 ? "all passed" : `${failed} failed`}; ${plural(run.errors, "error")}, ${plural(run.warnings, "warning")}${run.strict ? " (strict: warnings fail)" : ""}`);
  }
  return lines.join("\n");
}

/** The run as one JSON object (`--json`): stable field names, every finding. */
export function validationJson(run: ValidationRun): string {
  return JSON.stringify(run, null, 2);
}

/** Model, scene, tour and proposal files below a folder, sorted; [] when it does not exist. */
export function dataFilesBelow(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory() && e.name !== "node_modules") out.push(...dataFilesBelow(full));
    else if (e.isFile() && /\.(model|scene|tour|proposal)\.json$/.test(e.name)) out.push(full);
  }
  return out.sort();
}

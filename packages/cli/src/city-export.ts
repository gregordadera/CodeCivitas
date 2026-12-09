/**
 * `codecivitas city export`: a city as one HTML file, for readers without CodeCivitas, as pure logic. `city-data.ts`
 * asks a CodeCivitas server for the city as a window would see it; this module takes the comments out of the model
 * beforehand, checks the result for traces of this machine, puts it into the page template (built from the window in
 * `packages/view`, `vite.city.config.ts`) and says what was written.
 *
 * The file holds no source text: no file content, and no comments (documentation summaries, the reasons of code notes,
 * the values of `<ai>` tags, attribute arguments as written). An `<ai>` tag's text also stands outside `aiTags`: AICB
 * states its responsibility and context again as the semantics of the type (source `explicit`) and counts the values in
 * `analyses.semantics`, so both axes go too. What the analysis classifies by a tag (role, layer, domain: short names
 * the lenses group by) stays, as the verdicts of the analysis do. Names from the code are in it, and the command and the
 * page say so. Exit code 1 when there is nothing to export or the export would name this machine, 2 when the command
 * cannot run.
 */

import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { gunzipSync, gzipSync } from "node:zlib";

/** The data block's content in the page template; the export replaces it, its only occurrence, by the city. */
export const CITY_DATA_SLOT = "@@CODECIVITAS_CITY_DATA@@";

/** What the page template says it is (`<meta name="generator">`); only a file that says so is written over. */
export const CITY_PAGE_MARK = '<meta name="generator" content="CodeCivitas city export" />';

/** Raised when the block of the page changes (`CITY_FILE_FORMAT` of the page). */
export const CITY_EXPORT_FORMAT = 1;

/** The ending of the file the command writes when no `--output` names one. */
export const CITY_FILE_SUFFIX = ".city.html";

/** What `withoutComments` took out of a model. */
export interface CommentsLeftOut {
  summaries: number;
  notes: number;
  tags: number;
  attributeArguments: number;
  /** Stated responsibilities and contexts (the semantics axes written as a sentence, mostly an `<ai>` tag's text). */
  responsibilities: number;
  contexts: number;
}

/** The axes of the semantics that are prose: left out of the export with their tally, whatever their source. */
const PROSE_AXES = ["responsibility", "context"] as const;

/**
 * The model without what was written as prose or literal in the code: documentation summaries, the reasons of code
 * notes (their kind and place stay), the values of `<ai>` tags and the arguments of attributes (their names stay),
 * and the responsibility and context of types with their values in `analyses.semantics` (an `<axis>ExplicitlyNone`
 * stays: it carries no text). The model is a parsed model file; it is changed in place and returned with the counts.
 */
export function withoutComments<T>(model: T): { model: T; left: CommentsLeftOut } {
  const left: CommentsLeftOut = { summaries: 0, notes: 0, tags: 0, attributeArguments: 0, responsibilities: 0, contexts: 0 };
  const strip = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    if ("summary" in n) {
      delete n.summary;
      left.summaries++;
    }
    if ("aiTags" in n) {
      delete n.aiTags;
      left.tags++;
    }
    for (const axis of PROSE_AXES) {
      if (axis in n) {
        delete n[axis];
        left[axis === "responsibility" ? "responsibilities" : "contexts"]++;
      }
    }
    if (Array.isArray(n.notes)) {
      for (const note of n.notes) {
        if (note && typeof note === "object" && "text" in note) {
          delete (note as Record<string, unknown>).text;
          left.notes++;
        }
      }
    }
    if (Array.isArray(n.attributes)) {
      for (const a of n.attributes) {
        if (a && typeof a === "object" && "args" in a) {
          delete (a as Record<string, unknown>).args;
          left.attributeArguments++;
        }
      }
    }
  };
  const m = model as { types?: unknown; members?: unknown; analyses?: { semantics?: { values?: unknown } } };
  for (const list of [m.types, m.members]) if (Array.isArray(list)) list.forEach(strip);
  // The tally per axis names each value once more.
  const values = m.analyses?.semantics?.values;
  if (values && typeof values === "object") for (const axis of PROSE_AXES) delete (values as Record<string, unknown>)[axis];
  return { model, left };
}

/**
 * What a file of the export may not contain: the paths of this machine (the home, the solution's folder, the temporary
 * folder, the CodeCivitas home and what else is named), and the user and the computer where they stand in a path.
 * Lower case; spelled with `\`, `/` and `\\`. A user or computer name alone is no trace: it may be a word of the code.
 */
export function machineNames(paths: readonly string[] = []): string[] {
  const full = [homedir(), tmpdir(), ...paths].map((p) => p.replace(/[\\/]+$/, "")).filter((p) => p.length >= 4);
  const names = full.flatMap((p) => [p, p.replaceAll("\\", "/"), p.replaceAll("\\", "\\\\"), p.replaceAll("/", "\\")]);
  const user = safeUser();
  if (user) names.push(`users\\${user}\\`, `users/${user}/`, `users\\\\${user}\\\\`, `/home/${user}/`);
  const host = hostname();
  if (host) names.push(`\\\\${host}\\`, `//${host}/`, `\\\\\\\\${host}\\\\`);
  return [...new Set(names.filter((n) => n.length >= 6).map((n) => n.toLowerCase()))];
}

function safeUser(): string {
  try {
    return userInfo().username;
  } catch {
    return "";
  }
}

/** Where in `value` a string names one of `names`: "details.t:Shop|Order.files.0.path: c:/users/ann", at most `most`. */
export function findTraces(value: unknown, names: readonly string[], most = 10): string[] {
  const found: string[] = [];
  const walk = (v: unknown, at: string) => {
    if (found.length >= most) return;
    if (typeof v === "string") {
      const text = v.toLowerCase();
      for (const n of names) if (text.includes(n)) found.push(`${at || "(top)"}: ${n}`);
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}.${i}`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) {
      // A key may be a name too (the cards are keyed by type ID).
      walk(k, `${at}.${k}(key)`);
      walk(x, at ? `${at}.${k}` : k);
    }
  };
  walk(value, "");
  return found.slice(0, most);
}

/**
 * The page: the template with the city in its data block, as JSON in gzip in base64 (a sixth of the JSON, and nothing
 * in base64 can end the element). Throws when the template is not one.
 */
export function cityPage(template: string, city: unknown): string {
  const parts = template.split(CITY_DATA_SLOT);
  if (parts.length !== 2 || !template.includes(CITY_PAGE_MARK)) throw new Error("The page template of this CodeCivitas is damaged: reinstall it.");
  return parts[0] + gzipSync(Buffer.from(JSON.stringify(city), "utf8"), { level: 9 }).toString("base64") + parts[1];
}

/** The city a page holds, as the command wrote it, or null for a page without one: to see what a page carries. */
export function cityOfPage(page: string): unknown {
  const block = /<script type="application\/gzip" id="codecivitas-city" data-encoding="base64">([A-Za-z0-9+/=]*)<\/script>/.exec(page)?.[1];
  if (!block) return null;
  return JSON.parse(gunzipSync(Buffer.from(block, "base64")).toString("utf8"));
}

/** "Shop.sln" → "Shop.city.html". */
export function defaultCityFile(solution: string): string {
  const stem = solution.replace(/\.(sln[xf]?|model\.json|json)$/i, "").replace(/[^A-Za-z0-9._-]/g, "_") || "city";
  return `${stem}${CITY_FILE_SUFFIX}`;
}

/** Whether a file of that name may be written by the export: `.html` or `.htm`. */
export function isPageName(name: string): boolean {
  return /\.html?$/i.test(name);
}

/** Whether a file is a page the export wrote (and may be written over): its head says so. */
export function isCityPage(head: string): boolean {
  return head.includes(CITY_PAGE_MARK);
}

const count = (n: number, word: string, plural = `${word}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? word : plural}`;

export function sizeText(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`;
}

export interface CityExportResult {
  /** The file as the user named it, or as made from the solution. */
  file: string;
  bytes: number;
  /** "Shop.sln", or "the sample city". */
  solution: string;
  types: number;
  projects: number;
  /** The solution's own tours in the page, by title. */
  tours: string[];
  /** The tour made from the city (always there). */
  example: boolean;
  left: CommentsLeftOut;
  /** Whether the user's city plan was found, so the city stands as in the window. */
  plan: boolean;
}

/** The lines after the page was written, on stdout. The second and third say what is inside: names, no code. */
export function cityExportText(r: CityExportResult): string[] {
  const tours = r.tours.length === 0 ? "a tour made from the city" : `a tour made from the city and ${count(r.tours.length, "tour")} of the solution (${r.tours.map((t) => `"${t}"`).join(", ")})`;
  const lines = [
    `Wrote ${r.file} (${sizeText(r.bytes)}): ${r.example ? "the sample city" : `the city of ${r.solution}`}, ${count(r.types, "type")} in ${count(r.projects, "project")}, with ${tours}.`,
    "  It contains names from the code: projects, namespaces, types, members and files, with the numbers, relations",
    "  and verdicts of the analysis. Share it only with whoever may read these names.",
  ];
  const comments = r.left.summaries + r.left.notes + r.left.tags + r.left.attributeArguments + r.left.responsibilities + r.left.contexts;
  lines.push(`  It contains no source code${comments > 0 ? ` and no comments (left out: ${commentsText(r.left)})` : " and no comments"}.`);
  if (!r.example && !r.plan) lines.push("  Your city plan was not found in the CodeCivitas home: the city was laid out anew and may stand differently than in your window.");
  lines.push("Open it in any browser, also straight from disk: it needs no CodeCivitas, no server and no network.");
  return lines;
}

function commentsText(left: CommentsLeftOut): string {
  return [
    left.summaries > 0 ? count(left.summaries, "documentation summary", "documentation summaries") : "",
    left.notes > 0 ? count(left.notes, "reason of a code note", "reasons of code notes") : "",
    left.tags > 0 ? count(left.tags, "set of <ai> tags", "sets of <ai> tags") : "",
    left.attributeArguments > 0 ? count(left.attributeArguments, "attribute argument list", "attribute argument lists") : "",
    left.responsibilities > 0 ? count(left.responsibilities, "stated responsibility", "stated responsibilities") : "",
    left.contexts > 0 ? count(left.contexts, "stated context", "stated contexts") : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** There is no analysis of the solution to export. */
export function noAnalysisText(solution: string, shown: string): string {
  return [
    `There is no analysis of ${solution} in the CodeCivitas home yet: nothing to export.`,
    `  Open it once (codecivitas ${shown}), wait until the city is ready, then export.`,
    "  An analysis your agent wrote elsewhere: codecivitas city export path/to/x.model.json",
  ].join("\n");
}

/** The export would name this machine: nothing was written. */
export function tracesText(traces: readonly string[]): string {
  return [
    "The export would name this computer (a path, or the user or the computer in a path); nothing was written. Found at:",
    ...traces.map((t) => `  ${t}`),
    "  If such a path is not written in your code, please report it: then CodeCivitas let it through.",
  ].join("\n");
}

/** A file is in the way that the export did not write. */
export function notACityPageText(shown: string): string {
  return `${shown} exists and is no city page of CodeCivitas; it is left as it is. Name another file with --output, or delete it first.`;
}

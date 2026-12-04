/**
 * Conformance check for a provider's output: IDs unique, references resolvable, counts
 * consistent. `checkModel` covers the first two; this adds the counts, within the model and against the `counts` an
 * `export_model` call returned. Run it after schema validation, as `checkModel`.
 *
 * Errors break the contract. Warnings mark a model that is valid but likely not what the provider meant: a reader
 * copes with it.
 */

import { checkModel, type Issue } from "./check.js";
import type { Model } from "./model.js";
import type { ExportModelResult } from "./provider.js";

export interface ConformanceOptions {
  /**
   * The `counts` of the `export_model` call that wrote the file. They must match the file: `projects`, `types` and
   * `edges` (type relations) count the rows of those arrays, `members` the rows of `members` (0 without them).
   */
  counts?: ExportModelResult["counts"];
}

/** `checkModel` plus the counts. */
export function checkConformance(model: Model, options: ConformanceOptions = {}): Issue[] {
  const issues = checkModel(model);
  const err = (code: string, at: string, message: string) => issues.push({ level: "error", code, at, message });
  const warn = (code: string, at: string, message: string) => issues.push({ level: "warning", code, at, message });

  // --- against the result of export_model ---
  const c = options.counts;
  if (c) {
    const rows: [keyof ExportModelResult["counts"], number][] = [
      ["projects", model.projects.length],
      ["types", model.types.length],
      ["members", model.members?.length ?? 0],
      ["edges", model.edges.length],
    ];
    for (const [name, inFile] of rows) {
      const said = c[name];
      if (typeof said !== "number") err("count-missing", `/counts/${name}`, `export_model gave no count of ${name}`);
      else if (said !== inFile) err("count-mismatch", `/counts/${name}`, `export_model counted ${said} ${name}, the file has ${inFile}`);
    }
  }

  // --- within the model ---
  const types = new Map(model.types.map((t, i) => [t.id, { t, i }]));
  if (model.members) {
    const listed = new Map<string, number>();
    model.members.forEach((m, i) => {
      const at = `/members/${i}`;
      // A constructor the compiler supplies (`implicit`) and a primary constructor (`primary`) are listed but not counted
      // in the metrics of their type (AICB 0.5.530.208).
      if (m.implicit !== true && m.primary !== true) listed.set(m.type, (listed.get(m.type) ?? 0) + 1);
      const owner = types.get(m.type)?.t;
      if (m.loc > m.end - m.start + 1) warn("member-loc-over-span", `${at}/loc`, `Member "${m.id}" has ${m.loc} ${m.loc === 1 ? "line" : "lines"} of code in a span of ${m.end - m.start + 1} ${m.end - m.start + 1 === 1 ? "line" : "lines"}`);
      const file = owner && m.file !== null ? owner.files[m.file] : undefined;
      if (file && (m.start < file.start || m.end > file.end)) {
        warn("member-outside-span", at, `Member "${m.id}" (lines ${m.start}–${m.end}) lies outside its type's span ${file.start}–${file.end} in ${file.path}`);
      }
    });
    // A provider may count members it does not list (compiler-generated ones, say), never fewer than it lists.
    for (const [id, n] of listed) {
      const found = types.get(id);
      if (found && n > found.t.metrics.members) {
        warn("members-over-count", `/types/${found.i}/metrics/members`, `Type "${id}" lists ${n} ${n === 1 ? "member" : "members"} but counts ${found.t.metrics.members}`);
      }
    }
  }

  model.types.forEach((t, i) => {
    for (const [name, value] of Object.entries(t.metrics)) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) err("bad-metric", `/types/${i}/metrics/${name}`, `Metric ${name} of "${t.id}" must be a number of at least 0`);
    }
  });

  // Roots of the usage analysis: `roots` counts per kind; `entryPoint` also counts files without a node, so the
  // nodes marked as a root of a kind are never more than the count.
  const usage = model.analyses?.usage;
  if (usage) {
    const marked = new Map<string, number>();
    for (const n of [...model.types, ...(model.members ?? [])]) {
      if (n.usage?.state === "root" && n.usage.root) marked.set(n.usage.root, (marked.get(n.usage.root) ?? 0) + 1);
    }
    for (const [kind, n] of marked) {
      const counted = usage.roots?.[kind];
      if (counted === undefined || n > counted) warn("usage-roots-count", `/analyses/usage/roots/${kind}`, `${n} ${n === 1 ? "node is a root" : "nodes are roots"} of kind ${kind}, the analysis counts ${counted ?? "none"}`);
    }
    const projects = new Set(model.projects.map((p) => p.id));
    usage.notJudged?.forEach((id, j) => {
      if (!projects.has(id)) warn("unknown-not-judged-project", `/analyses/usage/notJudged/${j}`, `"${id}" is not a known project`);
    });
  }
  return issues;
}

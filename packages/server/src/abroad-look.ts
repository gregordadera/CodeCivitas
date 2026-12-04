/**
 * What `look` says about the land beyond the solution: packages, projects outside the solution and
 * references that do not resolve, with where the knowledge comes from. Every `look` carries one short line with the
 * numbers; the full form (at most four lines, the largest first) only when the agent asks for it (`abroad: true`).
 * Paths are those of the model, relative to the solution directory; no absolute path of the user appears.
 */

import type { Model } from "@codecivitas/core";
import { PROJECT_FILES, type NotReadReason, type ProjectFilesReport } from "./project-files.js";
import { TOOL_LOOK } from "./tools.js";

const SHOWN = 5;
const SHOWN_PROJECTS = 3;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const more = (n: number) => (n > SHOWN ? ` and ${n - SHOWN} more` : "");

const NOT_READ_TEXT: Record<NotReadReason, string> = {
  missing: "file missing",
  broken: "broken XML",
  outside: "outside the solution folder",
};

const REASON_TEXT: Record<string, string> = {
  fileMissing: "file missing",
  notFound: "not found",
  loadFailed: "failed to load",
};

export interface AbroadLookOptions {
  /** The full lines (packages most used, projects outside, unresolved references, gaps) instead of the short one. */
  full?: boolean;
}

interface OutsideEntry {
  name: string;
  path: string;
  found: boolean | undefined;
  by: string[];
}

/** Distinct packages (by the number of projects that use them) and outside projects (by path) over all projects. */
function gather(model: Model) {
  // `sure`: projects that use it without a condition. A package only under a condition (e.g. a test package set for
  // every project, but meant for test projects) ranks behind one that is surely used.
  const users = new Map<string, { name: string; projects: number; sure: number }>();
  let withPackages = 0;
  const outside = new Map<string, OutsideEntry>();
  for (const p of model.projects) {
    if (p.packages?.length) withPackages++;
    for (const k of p.packages ?? []) {
      const key = k.name.toLowerCase();
      const u = users.get(key) ?? { name: k.name, projects: 0, sure: 0 };
      u.projects++;
      if (!k.conditional) u.sure++;
      users.set(key, u);
    }
    for (const o of p.outsideProjects ?? []) {
      const key = o.path.toLowerCase();
      const e = outside.get(key) ?? { name: o.name, path: o.path, found: o.found, by: [] };
      e.by.push(p.name);
      outside.set(key, e);
    }
  }
  const unresolved = model.projects.flatMap((p) => (p.unresolved ?? []).map((u) => ({ project: p.name, u })));
  return { users, withPackages, outside, unresolved };
}

export function abroadLook(model: Model, report: ProjectFilesReport | null, options: AbroadLookOptions = {}): string[] {
  const analysis = model.analyses?.references;
  if (!analysis) return [];
  const approximate = analysis.source === "rule" || analysis.source === "inferred";
  const ownReading = analysis.by === PROJECT_FILES;
  const from = ownReading ? "from the project files" : `from ${analysis.by}`;
  const { users, withPackages, outside, unresolved } = gather(model);

  if (!options.full) {
    // One line in every look, only when there is something; the list on request.
    if (users.size === 0 && outside.size === 0 && unresolved.length === 0) return [];
    const missing = [...outside.values()].filter((e) => e.found === false).length;
    const parts = [
      count(users.size, "package"),
      `${count(outside.size, "outside project")}${missing > 0 ? ` (${missing} missing)` : ""}`,
      `${unresolved.length.toLocaleString("en-US")} unresolved`,
    ];
    return [`Abroad: ${parts.join(", ")} (${from}${approximate ? ", approximate" : ""}); call ${TOOL_LOOK} with abroad: true for the list.`];
  }

  const lines: string[] = [];
  const upTo = ownReading && report && report.root !== "" ? ` up to the repository root ${report.root}` : "";
  const head = `Abroad (${from}${upTo}${approximate ? ", approximate" : ""}): `;
  const ranked = [...users.values()].sort((a, b) => b.sure - a.sure || b.projects - a.projects || a.name.localeCompare(b.name));
  if (ranked.length === 0) lines.push(`${head}no packages.`);
  else {
    const top = ranked.slice(0, SHOWN).map((u, i) => (i === 0 ? `${u.name} (${count(u.projects, "project")})` : `${u.name} (${u.projects})`));
    lines.push(`${head}${count(ranked.length, "package")} in ${withPackages} of ${count(model.projects.length, "project")}; most used ${top.join(", ")}${more(ranked.length)}.`);
  }

  // Projects outside the solution: missing ones first (they break the build), then by the number of projects that refer to them.
  if (outside.size > 0) {
    const rank = (f: boolean | undefined) => (f === false ? 0 : f === true ? 1 : 2);
    const list = [...outside.values()].sort((a, b) => rank(a.found) - rank(b.found) || b.by.length - a.by.length || a.name.localeCompare(b.name));
    const found = list.filter((e) => e.found === true).length;
    const missing = list.filter((e) => e.found === false).length;
    const unchecked = list.length - found - missing;
    const states = [found > 0 ? `${found} found` : "", missing > 0 ? `${missing} missing` : "", unchecked > 0 ? `${unchecked} not checked` : ""];
    const usedBy = (e: { by: string[] }) => (e.by.length === 1 ? `used by ${e.by[0]}` : `used by ${e.by.length} projects`);
    const state = (f: boolean | undefined) => (f === true ? "found, " : f === false ? "missing, " : "");
    // Paths are long; three are enough to go on with.
    const shown = list.slice(0, SHOWN_PROJECTS).map((e) => `${e.name} = ${e.path} (${state(e.found)}${usedBy(e)})`);
    const rest = list.length > SHOWN_PROJECTS ? ` and ${list.length - SHOWN_PROJECTS} more` : "";
    lines.push(`${count(list.length, "project")} outside the solution (${states.filter((s) => s !== "").join(", ")}): ${shown.join("; ")}${rest}.`);
  }

  // Unresolved references, as project -> what it names.
  if (unresolved.length > 0) {
    const shown = unresolved
      .slice(0, SHOWN)
      .map(({ project, u }) => `${project} -> ${u.path ?? u.name} (${REASON_TEXT[u.reason] ?? u.reason}${u.message ? `: ${u.message}` : ""})`);
    lines.push(`${count(unresolved.length, "unresolved reference")}: ${shown.join("; ")}${more(unresolved.length)}.`);
  }

  // What the reading could not see.
  const gaps: string[] = [];
  const names = new Map(model.projects.map((p) => [p.id, p.name]));
  if (report && report.notRead.length > 0) {
    gaps.push(`${count(report.notRead.length, "project file")} not read (${report.notRead.slice(0, SHOWN).map((n) => `${n.name}: ${NOT_READ_TEXT[n.reason]}`).join(", ")}${more(report.notRead.length)})`);
  } else if (analysis.notRead?.length) {
    gaps.push(`references of ${count(analysis.notRead.length, "project")} unknown (${analysis.notRead.slice(0, SHOWN).map((id) => names.get(id) ?? id).join(", ")}${more(analysis.notRead.length)})`);
  }
  if (report && report.brokenImports.length > 0) gaps.push(`${count(report.brokenImports.length, "shared file")} with broken XML left out (${report.brokenImports.slice(0, 3).join(", ")})`);
  const noVersion = model.projects.reduce((n, p) => n + (p.packages?.filter((k) => k.version === undefined).length ?? 0), 0);
  if (noVersion > 0) {
    const why = !ownReading
      ? ""
      : !report
        ? " (none found in the files read)"
        : report.root === ""
          ? " (no repository root above the solution folder, so central versions above it are not read)"
          : ` (none found up to the repository root ${report.root})`;
    gaps.push(`${count(noVersion, "package reference")} without a version${why}`);
  }
  if (analysis.conditional) gaps.push(`${count(analysis.conditional, "entry", "entries")} under a condition not evaluated`);
  if (analysis.notChecked) gaps.push(`${count(analysis.notChecked, "reference")} behind a property or not accessible, not checked`);
  if (gaps.length > 0) {
    const text = gaps.join("; ");
    lines.push(text.charAt(0).toUpperCase() + text.slice(1) + ".");
  }
  return lines;
}

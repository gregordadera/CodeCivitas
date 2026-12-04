/**
 * What `look` says about the buildings under construction: one line for the count, one for the first types, one
 * for districts shown as one site. Nothing when nothing is under construction.
 */

import { constructionLinesText, gitRefusalText, type ConstructionInfo, type ConstructionType } from "@codecivitas/core";
import { shown } from "./inside.js";

/** Types named by name and ID; the rest are counted. */
export const CONSTRUCTION_LOOK_TYPES = 6;
/** Districts named; the rest are counted. */
export const CONSTRUCTION_LOOK_DISTRICTS = 3;
/** New files named; the rest are counted. */
export const CONSTRUCTION_LOOK_FILES = 3;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "12 s ago", "4 min ago", "2 h ago". */
function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 90) return `${s} s ago`;
  if (s < 90 * 60) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

function typeText(t: ConstructionType, label: (id: string) => string, now: number): string {
  const what = t.change === "added" ? "new" : t.change === "deleted" ? "file deleted" : "modified";
  // "lines 12–14, 9 lines inserted after line 42": insertions name their place in the lines of the model.
  const lines = constructionLinesText(t.parts, 3);
  const where = lines ? `, ${lines}` : "";
  const partial = t.parts.length > 1 ? `, ${t.parts.length} files` : "";
  return `${label(t.id)} = ${t.id} (${what}${partial}${where}, ${ago(t.at, now)}${t.analysed ? ", in the analysis" : ""})`;
}

export function constructionLook(info: ConstructionInfo | null, label: (id: string) => string, now: number = Date.now()): string[] {
  if (!info) return [];
  const types = info.types.length + (info.more ?? 0);
  const newFiles = info.newFiles.length + (info.moreNewFiles ?? 0);
  if (types === 0 && newFiles === 0) return [];
  const since =
    info.since === "commit"
      ? "since the last commit"
      : info.refused
        ? `since the model was loaded (by file time; ${gitRefusalText(info.refused)})`
        : "since the model was loaded (no Git repository, by file time)";
  const added = info.types.filter((t) => t.change === "added").length;
  const deleted = info.types.filter((t) => t.change === "deleted").length;
  const analysed = info.types.filter((t) => t.analysed).length;
  const kinds = [added > 0 ? `${added} new` : "", deleted > 0 ? `${deleted} with deleted files` : "", analysed > 0 ? `${analysed} already in the analysis` : ""].filter(Boolean);
  const head =
    `Under construction ${since}: ${plural(types, "type")} in ${plural(info.files, "file")}` +
    `${kinds.length > 0 ? ` (${kinds.join(", ")})` : ""}` +
    `${newFiles > 0 ? `; ${plural(newFiles, "new file")} not analysed yet` : ""}.`;
  const out = [head];
  if (info.types.length > 0) {
    const shown = info.types.slice(0, CONSTRUCTION_LOOK_TYPES).map((t) => typeText(t, label, now));
    out.push(`Most recent: ${shown.join("; ")}${types > shown.length ? `; and ${types - shown.length} more` : ""}.`);
  }
  if (newFiles > 0) {
    // A file name comes from the disk: a line break in it must not make a line of its own in `look`.
    const names = info.newFiles.slice(0, CONSTRUCTION_LOOK_FILES).map((f) => `${shown(f.path)}${f.district ? ` (in ${label(f.district)})` : ""}`);
    out.push(`New files, no type in the model yet: ${names.join(", ")}${newFiles > names.length ? ` and ${newFiles - names.length} more` : ""}.`);
  }
  const sites = info.districts.filter((d) => d.summary);
  if (sites.length > 0) {
    const shown = sites.slice(0, CONSTRUCTION_LOOK_DISTRICTS).map((d) => `${label(d.id)} (${d.types} of ${d.buildings} buildings${d.newFiles > 0 ? `, ${d.newFiles} new files` : ""})`);
    out.push(
      `Shown as one site per district (from ${info.summaryFrom} on): ${shown.join(", ")}${sites.length > shown.length ? ` and ${sites.length - shown.length} more districts` : ""}.`,
    );
  }
  return out;
}

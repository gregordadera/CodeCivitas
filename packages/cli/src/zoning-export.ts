/**
 * `codecivitas zoning export`: the words of the export of the zoning, as pure logic. `main.ts` reads the user's zoning
 * from the home (`ZoningStore`), makes the repository's file of it (`zoningFileText` of the server), writes it
 * (`writeZoningFile`) and prints what this module makes of the result.
 */

import { ZONING_FILE } from "@codecivitas/server";

export interface ZoningExportResult {
  /** How the folder of the solution is named to the user (as typed, or "."). */
  shown: string;
  /** The file written, relative to the folder ("/"-separated); `ZONING_FILE` when absent. */
  file?: string;
  districts: number;
  types: number;
  /** Entries of types the comparison of two analyses saw go: not exported. */
  lost: number;
  /** Texts left out because they named an absolute path. */
  pathsLeftOut: number;
  /** Entries a clone would not read (a target too long or with control characters). */
  unreadable?: number;
  /** False when the file held these bytes already. */
  changed: boolean;
}

/** "1 district" / "2 districts". */
const count = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

/**
 * The file as the user finds it: relative to the folder named, "/"-separated. `file`: the land's own file when the
 * folder's is another land's (`zoningFileToWrite`).
 */
export function zoningFileShown(shown: string, file: string = ZONING_FILE): string {
  return `${shown === "." ? "" : `${shown.replace(/[\\/]+$/, "").replace(/\\/g, "/")}/`}${file}`;
}

export function zoningExportText(r: ZoningExportResult): string[] {
  const file = zoningFileShown(r.shown, r.file);
  const what = [r.districts > 0 ? count(r.districts, "district") : "", r.types > 0 ? count(r.types, "type") : ""].filter(Boolean).join(" and ");
  const lines = [r.changed ? `Wrote ${file}: ${what}.` : `${file} is up to date: ${what}.`];
  if (r.lost > 0) lines.push(`  Left out: ${r.lost.toLocaleString("en-US")} ${r.lost === 1 ? "entry" : "entries"} of types that are gone from the code.`);
  if (r.unreadable) lines.push(`  Left out: ${r.unreadable.toLocaleString("en-US")} ${r.unreadable === 1 ? "entry" : "entries"} a clone would not read (a name too long or with control characters).`);
  if (r.pathsLeftOut > 0) lines.push(`  Left out: ${count(r.pathsLeftOut, "text")} that named an absolute path of this machine.`);
  lines.push("Commit it: a clone of the repository then opens with the city planned.");
  lines.push("What you change later stays in your CodeCivitas home and wins over the file; export again to share it.");
  return lines;
}

/** Nothing to export: the home holds no zoning of this solution. `inRepository`: the solution brings a file already. */
export function zoningExportNothingText(solution: string, shown: string, inRepository: boolean): string {
  const lines = [
    `There is no zoning of yours for ${solution} in the CodeCivitas home yet.`,
    "  Have the city planned first (the window offers it, or set forms in the build mode, key B), then export.",
    "  Planned under another solution of this folder (a .slnx beside the .sln, or a filter .slnf)? Name that one.",
  ];
  if (inRepository) lines.push(`  ${zoningFileShown(shown)} stays as it is.`);
  return lines.join("\n");
}

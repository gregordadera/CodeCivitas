/**
 * `codecivitas tours markdown`: the curated tours of a solution as one Markdown document, as pure logic. `main.ts`
 * reads the tour files with the reader of the window (`checkTourFolder`, `readTourFile` of the server) and the model,
 * and writes what this module makes of them: the document (`tourMarkdown` of core per tour) and the words around it.
 *
 * The document goes to stdout, or into the file named with `--output`; only then are the source files linked, relative
 * from the folder of that file to the folder of the solution, and only when the file lies in the solution's Git
 * repository (or its folder, without one). Never an absolute path, never a way up out of the repository: a document
 * elsewhere names its files without links. Exit code 1 when a tour cannot be read (the others are still written) or there is
 * no tour, 2 when the command cannot run.
 */

import { dirname, isAbsolute, relative, sep } from "node:path";
import { relativeLinkBase, TOUR_FILE_SUFFIX, tourMarkdown, type Tour, type TourMarkdownOptions } from "@codecivitas/core";

/** A tour read for the document: its file name (without `.tour.json`) and the tour. */
export interface NamedTour {
  name: string;
  tour: Tour;
}

/** Between two tours in one document. */
const BETWEEN = "\n---\n\n";

/**
 * The document of the tours, one after the other, each from its own title; ends with a line break. `pictures`: per
 * tour, the address of each station's picture relative to the document (`TourMarkdownOptions.pictures`).
 */
export function toursMarkdownDocument(tours: readonly NamedTour[], options: TourMarkdownOptions, pictures?: readonly (readonly (string | null)[])[]): string {
  return tours.map((t, i) => tourMarkdown(t.tour, pictures?.[i] ? { ...options, pictures: pictures[i] } : options)).join(BETWEEN);
}

/**
 * The tour asked for with `--tour`, among the names the window lists (case does not matter, the ending may be given),
 * or null.
 */
export function pickTour(names: readonly string[], wanted: string): string | null {
  const want = wanted.trim().toLowerCase().replace(/\.tour\.json$/, "");
  return names.find((n) => n.toLowerCase() === want) ?? null;
}

/**
 * The folder of the solution seen from the folder of the document (`linkBase` of `tourMarkdown`), or undefined when the
 * files are to be named without links: the document lies outside `boundary` (`linkBoundary`), or the way cannot be said
 * relatively (another drive). A link that climbs out of the repository would spell the folders above it, the user's
 * own path, into a document that is meant to be shared.
 */
export function markdownLinkBase(documentDir: string, solutionDir: string, boundary: string): string | undefined {
  const inside = relative(boundary, documentDir);
  if (isAbsolute(inside) || inside === ".." || inside.startsWith(`..${sep}`)) return undefined;
  const rel = relative(documentDir, solutionDir);
  if (isAbsolute(rel)) return undefined;
  return relativeLinkBase(rel.split(sep).join("/")) ?? undefined;
}

/**
 * Where a document may lie to link the files of the solution: the Git repository around the solution folder (the
 * nearest folder above it, itself included, that holds `.git`), or the solution folder itself when there is none.
 * `hasGit` asks whether a folder holds `.git` (a folder, or the file of a worktree).
 */
export function linkBoundary(solutionDir: string, hasGit: (dir: string) => boolean): string {
  for (let dir = solutionDir; ; ) {
    if (hasGit(dir)) return dir;
    const up = dirname(dir);
    if (up === dir) return solutionDir;
    dir = up;
  }
}

/** "1 tour" / "2 tours". */
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The line after the document was written into a file. */
export function toursMarkdownWrittenText(input: { file: string; tours: readonly NamedTour[]; model: boolean; linked: boolean }): string {
  const stations = input.tours.reduce((n, t) => n + t.tour.stations.length, 0);
  const what = input.tours.length === 1 ? `"${input.tours[0]!.tour.title}" (${count(stations, "station")})` : `${count(input.tours.length, "tour")}, ${count(stations, "station")}`;
  const lookup = input.model ? (input.linked ? "with files and lines of the analysis, linked" : "with files and lines of the analysis") : "without an analysis: symbols as the tours name them";
  return `Wrote ${input.file}: ${what}, ${lookup}.`;
}

/** Why there is nothing to write. */
export function noToursText(folder: string): string {
  return `No curated tours in ${folder}: nothing to write. A tour is saved there from the window (panel Tours) or by your agent.`;
}

/** The tour named with `--tour` is not there. */
export function tourNotFoundText(wanted: string, names: readonly string[]): string {
  const list = names.length > 0 ? ` There ${names.length === 1 ? "is" : "are"}: ${names.join(", ")}.` : "";
  return `There is no tour "${wanted}" in .codecivitas/tours.${list}`;
}

/** A tour left out of the document because it cannot play. */
export function tourLeftOutText(name: string, reason: string): string {
  return `Left out ${name}${TOUR_FILE_SUFFIX}: it cannot be read (${reason.replace(/\.$/, "")}). codecivitas tours check says more.`;
}

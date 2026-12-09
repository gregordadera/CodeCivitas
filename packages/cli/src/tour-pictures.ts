/**
 * Pictures of the stations of tours (`codecivitas tours markdown --pictures`) and tours as a PDF (`codecivitas tours
 * pdf`), as pure logic: the names of the pictures and of their folder, the files of an earlier run that a new one
 * replaces, and the words around them. `tour-shots.ts` takes the pictures in a browser without a window.
 *
 * - **Stable names.** The same tours give the same names, so the same document bytes: `<tour>-01.png` in the folder
 *   `<document>-pictures` beside the document, made of letters, digits, ".", "_" and "-" only, lower case, unique in
 *   the folder also where two tour names differ only in what was replaced or in case.
 * - **Nothing of this machine.** A name is made from the tour's file name and the document's own name, never from a
 *   path; the document links the pictures relative to itself.
 */

/** The size of a picture in pixels: 16:9, as a window 1600 pixels wide shows the city. */
export const PICTURE_WIDTH = 1600;
export const PICTURE_HEIGHT = 900;

/** JPEG quality of the pictures in a PDF (they are PNG files beside a Markdown document). */
export const PDF_PICTURE_QUALITY = 0.9;

/** A name for a file or folder: letters, digits, ".", "_" and "-", lower case; "" when nothing of the name is left. */
export function fileStem(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, 60)
    .replace(/[-._]+$/, "")
    .toLowerCase();
}

/**
 * "docs/Onboarding.md" → "onboarding-pictures": the folder beside the document that holds its pictures. The last part
 * of the path after "/" or "\", on every platform alike (`node:path` knows only the separators of the machine it runs on).
 */
export function picturesFolderName(documentFile: string): string {
  const name = documentFile.split(/[\\/]/).pop() ?? documentFile;
  const stem = fileStem(name.replace(/\.(md|markdown)$/i, ""));
  return `${stem || "tour"}-pictures`;
}

/**
 * The file names of the pictures of tours in one folder, per tour one per station: `<tour>-01.png`. The number has at
 * least two digits, more for a tour of 100 stations or more. A tour whose name would give the same stem as one before
 * it gets "-2", "-3".
 */
export function pictureNames(tours: readonly { name: string; stations: number }[], extension: "png" | "jpg" = "png"): string[][] {
  const used = new Set<string>();
  return tours.map((t) => {
    const base = fileStem(t.name) || "tour";
    let stem = base;
    for (let n = 2; used.has(stem); n++) stem = `${base}-${n}`;
    used.add(stem);
    const digits = Math.max(2, String(t.stations).length);
    return Array.from({ length: t.stations }, (_, i) => `${stem}-${String(i + 1).padStart(digits, "0")}.${extension}`);
  });
}

/** The stem of a picture name ("shop-01.png" → "shop"), or null for a name this command does not write. */
function stemOf(file: string): string | null {
  return /^([a-z0-9._-]+)-\d{2,3}\.png$/.exec(file)?.[1] ?? null;
}

/**
 * The pictures of an earlier run that this one does not write again: files in the folder (`existing`) with the stem of
 * a tour written now and a station number, but not among the names written now (the tour has fewer stations now). Other
 * files in the folder are never named.
 */
export function stalePictures(existing: readonly string[], written: readonly (readonly string[])[]): string[] {
  const names = new Set(written.flat());
  const stems = new Set(written.flatMap((list) => list.map(stemOf)).filter((s): s is string => s !== null));
  return existing.filter((f) => !names.has(f) && stems.has(stemOf(f) ?? "\0")).sort();
}

/** "1 picture" / "2 pictures". */
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The view the pictures were drawn in, in words. */
export function viewWords(view: "3d" | "2d"): string {
  return view === "3d" ? "the 3D city" : "the 2D map";
}

/** The line after the pictures were written beside the document. */
export function picturesWrittenText(input: { folder: string; pictures: number; view: "3d" | "2d"; missing: number; removed: number }): string {
  const missing = input.missing > 0 ? `; ${count(input.missing, "station")} without a picture (the city did not arrive there in time)` : "";
  const removed = input.removed > 0 ? `; removed ${count(input.removed, "older picture")} of these tours` : "";
  return `  ${count(input.pictures, "picture")} of ${viewWords(input.view)} in ${input.folder}/ (${PICTURE_WIDTH} × ${PICTURE_HEIGHT})${missing}${removed}.`;
}

/** The line after the PDF was written. */
export function pdfWrittenText(input: {
  file: string;
  bytes: number;
  tours: readonly { tour: { title: string; stations: readonly unknown[] } }[];
  model: boolean;
  pictures: number;
  view: "3d" | "2d" | null;
}): string {
  const stations = input.tours.reduce((n, t) => n + t.tour.stations.length, 0);
  const what = input.tours.length === 1 ? `"${input.tours[0]!.tour.title}" (${count(stations, "station")})` : `${count(input.tours.length, "tour")}, ${count(stations, "station")}`;
  const size = input.bytes >= 1024 * 1024 ? `${(input.bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(input.bytes / 1024))} kB`;
  const lookup = input.model ? "with files and lines of the analysis" : "without an analysis: symbols as the tours name them";
  const pictures = input.view !== null && input.pictures > 0 ? `, ${count(input.pictures, "picture")} of ${viewWords(input.view)}` : ", no pictures";
  return `Wrote ${input.file} (${size}): ${what}, ${lookup}${pictures}.`;
}

/** No browser to take the pictures with or to print the PDF. */
export function noBrowserText(what: "pictures" | "pdf", typed: string | null): string {
  const need = what === "pdf" ? "A PDF is printed by a browser" : "The pictures are drawn by a browser";
  if (typed !== null) return `${need}; ${typed} was named for it and is no program here. Name Chrome, Edge or Chromium with --browser <path>.`;
  return [
    `${need} without a window: Chrome, Edge or Chromium. None was found on this computer.`,
    "  Name one with --browser <path> (or CODECIVITAS_BROWSER). Without --pictures, the Markdown needs no browser.",
  ].join("\n");
}

/** Pictures need an analysis: the city is drawn from it. */
export function picturesNeedModelText(reason: string | undefined): string {
  return `${reason ?? "There is no analysis."} The pictures show the city of the analysis: open the solution once in CodeCivitas, or name an analysis with --model <file>.`;
}

/** The default file of `tours pdf`: the tour's name for one tour, else the solution's (or "tours"). */
export function defaultPdfFile(tours: readonly { name: string }[], solution: string | undefined): string {
  const stem = tours.length === 1 ? fileStem(tours[0]!.name) : solution ? `${fileStem(solution)}-tours` : "";
  return `${stem || "tours"}.pdf`;
}

/** Whether a file of that name may be written as the PDF: `.pdf`. */
export function isPdfName(name: string): boolean {
  return /\.pdf$/i.test(name);
}

/** Whether a file is a PDF (and may be written over): it starts as one. */
export function isPdf(head: Buffer): boolean {
  return head.subarray(0, 5).toString("latin1") === "%PDF-";
}

/**
 * The postcard: a picture of one's own city to show and to
 * share. What it says and where everything goes, without DOM: the panel (`postcard-panel.ts`) draws what this
 * module lays out, with the picture the renderer draws at the size of the card (`CityRenderer.capture`).
 *
 * - **Like a postcard**: the city fills the card up to a narrow margin; below it a strip of paper carries the words, so
 *   no word stands on the city and the picture stays whole. Paper and ink follow light and dark mode.
 * - **The words**, each one can be left out: the name of the solution (it can be changed before saving), the date with
 *   the number of types and projects, the lens with its legend in a few entries; and always a small CodeCivitas mark.
 *   No path, no figure from the server and no name of a type: only what the picture already shows and what the user
 *   sees in the preview before saving.
 * - **Sizes**: wide 1920 × 1080, square 1080 × 1080 and portrait 1080 × 1350, each also twice as large. The picture is
 *   drawn anew at that size, not copied from the screen.
 * - Every text is measured: a name that is too long ends in "…", a legend that does not fit leaves out its last
 *   entries whole. Nothing is cut or runs over the edge (`test/postcard.test.ts`).
 */

import { capital, formatDate, formatNumberIn, messages } from "../i18n/i18n.js";

const m = messages("postcard", {
  title: { en: "Postcard", de: "Postkarte" },
  facts: { en: "{date} · {types} · {projects}", de: "{date} · {types} · {projects}" },
  factsNoProjects: { en: "{date} · {types}", de: "{date} · {types}" },
  types: { en: { one: "{count} type", other: "{count} types" }, de: { one: "{count} Typ", other: "{count} Typen" } },
  projects: { en: { one: "{count} project", other: "{count} projects" }, de: { one: "{count} Projekt", other: "{count} Projekte" } },
  lens: { en: "Lens {name}", de: "Linse {name}" },
  wide: { en: "Wide", de: "Breit" },
  square: { en: "Square", de: "Quadrat" },
  portrait: { en: "Portrait", de: "Hochformat" },
  wideHint: { en: "16:9, for a slide or a screen", de: "16:9, für eine Folie oder einen Bildschirm" },
  squareHint: { en: "1:1, for most social networks", de: "1:1, für die meisten sozialen Netze" },
  portraitHint: { en: "4:5, for a feed on the phone", de: "4:5, für einen Feed auf dem Handy" },
  mark: { en: "CodeCivitas", de: "CodeCivitas" },
});

export type PostcardFormat = "wide" | "square" | "portrait";
export const POSTCARD_FORMATS: readonly PostcardFormat[] = ["wide", "square", "portrait"];
const SIZES: Record<PostcardFormat, { width: number; height: number }> = {
  wide: { width: 1920, height: 1080 },
  square: { width: 1080, height: 1080 },
  portrait: { width: 1080, height: 1350 },
};

export interface PostcardOptions {
  format: PostcardFormat;
  /** Twice the size of the format (3840 × 2160 for wide). */
  large: boolean;
  view: "current" | "city";
  showName: boolean;
  /** The name to print; the solution's by default, the user may change it. */
  name: string;
  showFacts: boolean;
  showLens: boolean;
}

export const DEFAULT_POSTCARD: Omit<PostcardOptions, "name"> = { format: "wide", large: false, view: "city", showName: true, showFacts: true, showLens: true };

/** Size of the card in pixels. */
export function postcardSize(o: Pick<PostcardOptions, "format" | "large">): { width: number; height: number } {
  const s = SIZES[o.format];
  return o.large ? { width: s.width * 2, height: s.height * 2 } : { ...s };
}

/** "Wide", with what it is for and its size in pixels, for the choice in the panel. */
export function formatChoice(format: PostcardFormat, large: boolean): { label: string; title: string; size: string } {
  const s = postcardSize({ format, large });
  return { label: m(format), title: m(`${format}Hint`), size: `${formatNumberIn(s.width)} × ${formatNumberIn(s.height)}` };
}

export function postcardTitle(): string {
  return m("title");
}

/** An entry of the legend on the card: a colour and its word. */
export interface PostcardLegendItem {
  color: string | null;
  text: string;
}

export interface PostcardInput {
  /** The solution's name. */
  solution: string;
  date: number | Date;
  types: number;
  projects: number;
  /** The lens on screen; null for the overview, which needs no legend to read the city. */
  lens: { name: string; items: readonly PostcardLegendItem[] } | null;
}

/** What the card says, after the options left out what the user does not want to show. */
export interface PostcardWords {
  name: string | null;
  facts: string | null;
  lens: string | null;
  legend: PostcardLegendItem[];
  mark: string;
}

export function postcardWords(input: PostcardInput, o: PostcardOptions): PostcardWords {
  const name = o.showName ? o.name.replace(/\s+/g, " ").trim() : "";
  const types = m("types", { count: input.types });
  const facts = o.showFacts
    ? input.projects > 0
      ? m("facts", { date: formatDate(input.date), types, projects: m("projects", { count: input.projects }) })
      : m("factsNoProjects", { date: formatDate(input.date), types })
    : null;
  const lens = o.showLens && input.lens ? m("lens", { name: input.lens.name }) : null;
  // A legend entry without a colour is a sentence of the line, not a key to a colour: it stays off the card.
  const legend = lens && input.lens ? input.lens.items.filter((i) => i.color !== null && i.text.trim() !== "").map((i) => ({ color: i.color, text: shortLegend(i.text) })) : [];
  return { name: name === "" ? null : name, facts, lens, legend, mark: m("mark") };
}

/** A legend word in short: what stands before a colon ("tier 1: few lines" → "tier 1"). */
function shortLegend(text: string): string {
  const at = text.indexOf(": ");
  return capital((at > 0 ? text.slice(0, at) : text).trim());
}

/**
 * The name of a solution for the card, never its path: the status names the solution file ("C:\src\Shop.slnx"),
 * the card says "Shop". Null for nothing.
 */
export function solutionName(solution: string | null | undefined): string | null {
  const file = (solution ?? "").trim().split(/[\\/]/).filter((part) => part !== "").pop() ?? "";
  const name = file.replace(/\.(slnx|sln|csproj|fsproj|vbproj)$/i, "").trim();
  return name === "" ? null : name;
}

/** "codecivitas-shop-core-2026-11-27.png"; without a name "codecivitas-2026-11-27.png". */
export function postcardFileName(name: string | null, date: Date): string {
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const slug = (name ?? "")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug ? `codecivitas-${slug}-${day}.png` : `codecivitas-${day}.png`;
}

// --- layout ----------------------------------------------------------------------------------------------------

/** Paper and ink of the card, by day and at night. */
export interface PostcardColors {
  paper: string;
  ink: string;
  muted: string;
  line: string;
  accent: string;
}

export const POSTCARD_COLORS: Readonly<Record<"light" | "dark", PostcardColors>> = {
  light: { paper: "#f7f5f0", ink: "#1b2530", muted: "#5d6b78", line: "#d8d4ca", accent: "#d9822b" },
  dark: { paper: "#121924", ink: "#dfe6ee", muted: "#93a1b0", line: "#2c3a4c", accent: "#e9963f" },
};

/** The font of the page, by weight and size in pixels. */
export function postcardFont(size: number, weight: 400 | 600 = 400): string {
  return `${weight} ${Math.round(size * 10) / 10}px system-ui, "Segoe UI", sans-serif`;
}

/** Measures a text in a font, as `CanvasRenderingContext2D.measureText` does. */
export type Measure = (text: string, font: string) => number;

export type PostcardOp =
  | { kind: "picture"; x: number; y: number; width: number; height: number }
  | { kind: "rect"; x: number; y: number; width: number; height: number; color: string; radius?: number }
  | { kind: "text"; text: string; x: number; y: number; font: string; color: string; align: "left" | "right"; width: number }
  | { kind: "logo"; x: number; y: number; size: number; color: string; ink: string };

export interface PostcardLayout {
  width: number;
  height: number;
  /** Where the picture of the city goes. */
  picture: { x: number; y: number; width: number; height: number };
  ops: PostcardOp[];
}

/** Cuts a text to a width with "…"; empty if not even the first letter and "…" fit. */
export function fitText(text: string, font: string, width: number, measure: Measure): string {
  if (measure(text, font) <= width) return text;
  const chars = [...text];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(`${chars.slice(0, mid).join("").trimEnd()}…`, font) <= width) lo = mid;
    else hi = mid - 1;
  }
  return lo === 0 ? "" : `${chars.slice(0, lo).join("").trimEnd()}…`;
}

/**
 * Lays the card out: margin, picture, strip of paper with the words. Sizes go with the short side of the card, so a
 * square and a wide card of the same height carry the same words in the same size. Every text op carries the width it
 * takes, and none reaches beyond the card or into its neighbour.
 */
export function layoutPostcard(words: PostcardWords, size: { width: number; height: number }, colors: PostcardColors, measure: Measure): PostcardLayout {
  const { width, height } = size;
  const u = Math.min(width, height) / 1080;
  const margin = Math.round(28 * u);
  const hasWords = words.name !== null || words.facts !== null || words.lens !== null;
  const strip = Math.round((hasWords ? 140 : 84) * u);
  const picture = { x: margin, y: margin, width: width - 2 * margin, height: height - margin - strip };
  const ops: PostcardOp[] = [{ kind: "rect", x: 0, y: 0, width, height, color: colors.paper }, { kind: "picture", ...picture }];
  const top = picture.y + picture.height;
  const left = margin;
  const right = width - margin;

  // The mark at the right, at the foot of the strip: a small skyline and the name.
  const markFont = postcardFont(22 * u, 600);
  const logo = Math.round(26 * u);
  const markWidth = measure(words.mark, markFont);
  const markGap = Math.round(10 * u);
  const markBase = height - Math.round(30 * u);
  const markLeft = right - markWidth - markGap - logo;
  ops.push({ kind: "logo", x: markLeft, y: markBase - logo + Math.round(3 * u), size: logo, color: colors.accent, ink: colors.muted });
  ops.push({ kind: "text", text: words.mark, x: right, y: markBase, font: markFont, color: colors.muted, align: "right", width: markWidth });

  // The lens and its legend above the mark, right aligned, in the right part of the strip.
  const gutter = Math.round(36 * u);
  const column = Math.max(0, Math.min((right - left) * 0.46, right - left - gutter - 200 * u));
  let rightTaken = markWidth + markGap + logo;
  if (words.lens !== null) {
    const lensFont = postcardFont(21 * u, 600);
    const lensBase = top + Math.round(42 * u);
    const lens = fitText(words.lens, lensFont, column, measure);
    if (lens) {
      const w = measure(lens, lensFont);
      ops.push({ kind: "text", text: lens, x: right, y: lensBase, font: lensFont, color: colors.ink, align: "right", width: w });
      rightTaken = Math.max(rightTaken, w);
    }
    // Legend entries from the right: swatch, word; as many as fit whole in one line of the column.
    const itemFont = postcardFont(17 * u);
    const sw = Math.round(14 * u);
    const pad = Math.round(7 * u);
    const space = Math.round(18 * u);
    const items: { text: string; color: string; w: number }[] = [];
    let used = 0;
    for (const item of words.legend) {
      const text = fitText(item.text, itemFont, column * 0.6, measure);
      if (!text || item.color === null) continue;
      const w = sw + pad + measure(text, itemFont);
      if (used + (items.length > 0 ? space : 0) + w > column) break;
      used += (items.length > 0 ? space : 0) + w;
      items.push({ text, color: item.color, w });
    }
    let x = right - used;
    const base = lensBase + Math.round(28 * u);
    for (const it of items) {
      ops.push({ kind: "rect", x, y: base - sw + Math.round(1 * u), width: sw, height: sw, color: it.color, radius: Math.round(3 * u) });
      const tw = it.w - sw - pad;
      ops.push({ kind: "text", text: it.text, x: x + sw + pad, y: base, font: itemFont, color: colors.muted, align: "left", width: tw });
      x += it.w + space;
    }
    rightTaken = Math.max(rightTaken, used);
  }

  // The name and the facts at the left, in what the right part leaves.
  const room = right - left - rightTaken - gutter;
  if (words.name !== null && room > 0) {
    const nameFont = postcardFont(40 * u, 600);
    const name = fitText(words.name, nameFont, room, measure);
    if (name) ops.push({ kind: "text", text: name, x: left, y: top + Math.round((words.facts !== null ? 58 : 74) * u), font: nameFont, color: colors.ink, align: "left", width: measure(name, nameFont) });
  }
  if (words.facts !== null && room > 0) {
    const factsFont = postcardFont(20 * u);
    const facts = fitText(words.facts, factsFont, room, measure);
    const base = words.name !== null ? top + Math.round(96 * u) : top + Math.round(58 * u);
    if (facts) ops.push({ kind: "text", text: facts, x: left, y: base, font: factsFont, color: colors.muted, align: "left", width: measure(facts, factsFont) });
  }
  return { width, height, picture, ops };
}


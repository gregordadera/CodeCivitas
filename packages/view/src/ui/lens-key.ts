/**
 * The full legend of a lens that counts (Complexity, Layers; later Impact, Architecture), without DOM: a heading,
 * one row per colour with what it means, the range, how many buildings and their share, and the notes that say
 * where the numbers come from. The legend line at the bottom is the short form (`LegendItem`); this is what the panel
 * Lenses shows under "Legend". The window draws it as a table (`app/window/legend.ts`, `renderLensKey`).
 *
 * Every row has a word and, where it has a colour, a sample drawn as the city draws it (colour is never
 * the only carrier; a doubt has its pattern in the sample too).
 */

import type { LegendItem } from "./panels.js";
import { formatNumber } from "./number.js";

/**
 * Samples beyond those of the legend line: a colour with stripes over it (a doubt of the provider, as a building
 * with `NodeState.Hatched`), a paler colour with dots (a rule of CodeCivitas, `NodeState.Dotted`), and a dotted line
 * (an arc with `RenderArc.pattern` "dotted": a dispatch step of the lens Path).
 */
export type LensSwatch = "hatch-fill" | "dots" | "dotted";

/** One part of a bar in a row: a share with its own sample, e.g. how sure the layer is. */
export interface KeyBarPart {
  share: number;
  swatch: LegendItem["swatch"];
  color?: string;
  title: string;
}

export interface KeyRow {
  swatch: LegendItem["swatch"];
  color?: string;
  label: string;
  /** The range or a short qualifier: "< 5", "50 or more", "derived from names". */
  detail?: string;
  count?: number;
  /** Share of all buildings, 0..1: drawn as a bar behind the count. */
  share?: number;
  /** Colour of the bar where the sample is too dark to read as a bar (tiers that recede into the dusk). */
  barColor?: string;
  /** A bar of parts instead of the plain share (how the count splits up). */
  parts?: KeyBarPart[];
  title?: string;
  /** A row that explains a sample rather than counting (the patterns of the origin). */
  explain?: boolean;
}

/**
 * A small grid of counts by two tiers (lens Hotspots: complexity tier per row, change tier per column), drawn under
 * the table. Rows top down, columns left to right; every cell has its count, the sample of the tier it gives and a
 * title that says it in words.
 */
export interface KeyMatrix {
  /** "Complexity × changes". */
  title: string;
  /** What the rows and the columns count: "cyclomatic", "changes". */
  rowAxis: string;
  colAxis: string;
  /** Labels of the rows (top first) and the columns (left first), short: "50+", "0–1". */
  rows: string[];
  cols: string[];
  /** Words for a screen reader and the titles: "very high", "rarely". */
  rowWords: string[];
  colWords: string[];
  /** `cells[row][col]`. */
  cells: { count: number; color: string; ink: string; title: string; hot: boolean }[][];
}

export interface LensKey {
  /** "Cyclomatic complexity · fixed scale". */
  title: string;
  rows: KeyRow[];
  /** Sentences under the table: what the metric is, how the scale was chosen, what is not counted. */
  notes: string[];
  /** A grid of counts by two tiers, under the table (lens Hotspots). */
  matrix?: KeyMatrix;
  /** Further tables with a heading of their own, under the matrix (lens Hotspots: the changes alone). */
  sections?: { title: string; rows: KeyRow[] }[];
}

const fmt = (n: number) => formatNumber(n);

/** "1,520 · 12 %": count and share for a title or a screen reader. */
export function countText(count: number, share?: number): string {
  if (share === undefined) return fmt(count);
  const pct = share * 100;
  return `${fmt(count)} · ${pct > 0 && pct < 1 ? "< 1" : Math.round(pct)} %`;
}

/** The short form of a key for the legend line: the first `max` counting rows with their numbers, then the rest. */
export function keyLine(key: LensKey, max = 3, lead?: string): LegendItem[] {
  const items: LegendItem[] = lead ? [{ swatch: "none", text: lead }] : [];
  const counting = key.rows.filter((r) => !r.explain);
  for (const r of counting.slice(0, max)) items.push({ swatch: r.swatch, ...(r.color ? { color: r.color } : {}), text: r.count === undefined ? r.label : `${r.label} ${fmt(r.count)}` });
  return items;
}

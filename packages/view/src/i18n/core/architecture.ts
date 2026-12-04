/**
 * Sentences of the lens Architecture in the language of the window. Core writes them in English (`cycleBandText`,
 * `architectureSummaryText`), the words `look` and `show` read; the window says the same in German, built from the
 * same result.
 */

import {
  architectureSummaryText,
  CYCLE_SIZE_BANDS,
  cycleBandText,
  type ArchitectureLevel,
  type ArchitectureResult,
} from "@codecivitas/core";
import { locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english } from "./english.js";

const fmt = formatNumber;

/** "2", "3–5", ..., "101 or more" / "101 oder mehr": the words of a size band of cycles, as core's `cycleBandText`. */
export function cycleBand(band: number): string {
  if (locale() !== "de") return english(cycleBandText(band));
  const lo = CYCLE_SIZE_BANDS[band]!;
  const hi = band + 1 < CYCLE_SIZE_BANDS.length ? CYCLE_SIZE_BANDS[band + 1]! - 1 : -1;
  return hi < 0 ? `${fmt(lo)} oder mehr` : lo === hi ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`;
}

const cycles = (n: number) => `${fmt(n)} ${n === 1 ? "Zyklus" : "Zyklen"}`;

/**
 * "3 Zyklen von Typen, 0 von Vierteln, 1 von Städten; 14 Beziehungen gegen die Schichten, 2 zwischen Städten gegen
 * den Strom": the sentence of the filter bar, as core's `architectureSummaryText`.
 */
export function architectureSummary(r: ArchitectureResult): string {
  if (locale() !== "de") return english(architectureSummaryText(r));
  if (!r.available) return "Beziehungen in diesem Paket nicht bekannt";
  const level = (l: ArchitectureLevel) => l.cycles.length;
  const parts = `${cycles(level(r.types))} von Typen, ${fmt(level(r.districts))} von Vierteln, ${fmt(level(r.cities))} von Städten`;
  const against: string[] = [];
  if (r.hasLayers) against.push(`${fmt(r.layerTotals.relations)} ${r.layerTotals.relations === 1 ? "Beziehung" : "Beziehungen"} gegen die Schichten`);
  against.push(`${fmt(r.cityAgainst.length)} zwischen Städten gegen den Strom`);
  return `${parts}; ${against.join(", ")}`;
}

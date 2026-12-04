/**
 * The changed lines of a building under construction in the language of the window. Core writes them in English
 * (`constructionLinesText`: "lines 12–14, 9 lines inserted after line 42"), the words `look` and the agent read; the
 * window says the same in German, built the same way from the same parts (`ConstructionPart.lines` and `inserted`).
 */

import { constructionLinesText, type ConstructionPart } from "@codecivitas/core";
import { locale } from "../i18n.js";
import { formatNumber } from "../../ui/number.js";
import { english } from "./english.js";

/**
 * "lines 12–14, 9 lines inserted after line 42" / "Zeilen 12–14, 9 Zeilen nach Zeile 42 eingefügt": at most `max`
 * places, then "…"; "" when no part names lines (the whole part counts).
 */
export function constructionLinesL(parts: readonly ConstructionPart[], max = 3): string {
  if (locale() !== "de") return english(constructionLinesText(parts, max));
  const n = formatNumber;
  const places: { at: number; range: boolean; single: boolean; text: string }[] = [];
  for (const p of parts) {
    for (const [a, b] of p.lines ?? []) places.push({ at: a, range: true, single: a === b, text: a === b ? n(a) : `${n(a)}–${n(b)}` });
    for (const [after, count] of p.inserted ?? []) {
      places.push({ at: after + 0.5, range: false, single: false, text: `${n(count)} ${count === 1 ? "Zeile" : "Zeilen"} nach Zeile ${n(after)} eingefügt` });
    }
  }
  if (places.length === 0) return "";
  places.sort((x, y) => x.at - y.at);
  const shown = places.slice(0, max);
  // The ranges first ("Zeilen 12–14, 30"), then the insertions, which speak for themselves; as core orders them.
  const ranges = shown.filter((x) => x.range);
  const head = ranges.length === 1 && ranges[0]!.single ? "Zeile " : "Zeilen ";
  const words = [ranges.length > 0 ? head + ranges.map((x) => x.text).join(", ") : "", ...shown.filter((x) => !x.range).map((x) => x.text)];
  return words.filter(Boolean).join(", ") + (places.length > max ? ", …" : "");
}

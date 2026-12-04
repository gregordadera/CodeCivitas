/**
 * Which lens writes the first lines of the card of a place: the lens itself where it has a card of its own
 * (`complexityCard`, `impactCard` …), else the facts of the analysis (`factCard` in the window, which knows the lenses
 * Domain, Security, Health, Effects and Wiring and is silent otherwise). Pure logic, no DOM; tested in Node.
 *
 * The card of a building and the card of a district or city share these lines and ask for them once. Before, the
 * card of a district asked a second time further down, so the lenses Complexity, Hotspots, Impact,
 * Architecture and Path showed their lines twice.
 */

import type { Lens } from "@codecivitas/core";

/** The lenses with a card of their own, for buildings and places alike. */
export const CARD_LENSES = ["unused", "complexity", "hotspots", "layers", "impact", "architecture", "path"] as const;
export type CardLens = (typeof CARD_LENSES)[number];

/** What writes the first lines of a card: a lens with a card of its own, or the facts. */
export function cardSource(lens: Lens | string): CardLens | "facts" {
  return (CARD_LENSES as readonly string[]).includes(lens) ? (lens as CardLens) : "facts";
}

/** The lines at the head of a card: asks exactly one source, the one `cardSource` names. */
export function cardReasons(lens: Lens | string, sources: Readonly<Record<CardLens | "facts", () => string[] | null>>): string[] | null {
  return sources[cardSource(lens)]();
}

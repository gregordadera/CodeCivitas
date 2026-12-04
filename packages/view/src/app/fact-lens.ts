/**
 * What the lenses Domain, Security and Health have in common: their data is not in the city
 * package but in the lens data of the model (`CodeFacts`, message `codeFacts`), keyed by model and district IDs. Pure
 * logic without DOM or three.js.
 *
 * Decisions:
 *
 * - **Unknown stays unknown.** A lens whose data the model does not carry says in one sentence why, and leaves the city
 *   in daylight; it never shows an empty city as "nothing found". "No domain known" is not "no domain", a compiler
 *   that did not run is not a clean city, and an entrance without an attribute is not open.
 * - **The catalog shows a lens only with its data.** An older model has no new empty lenses; a scene of the agent that
 *   asks for one anyway gets the sentence in the legend.
 */

import { NodeKind, type CityPackage, type CodeFacts, type CoverageInfo, type LiveInfo } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import type { CodeFactsState } from "./code-facts.js";

/** Effects and Wiring (AICB 0.5.530.215). */
export const FACT_LENSES = ["domain", "security", "health", "effects", "wiring"] as const;
export type FactLens = (typeof FACT_LENSES)[number];

export const isFactLens = (lens: string): lens is FactLens => (FACT_LENSES as readonly string[]).includes(lens);

/** What a lens of the lens data reads. */
export interface FactInput {
  city: CityPackage | null;
  facts: CodeFacts | null;
  state: CodeFactsState;
  /** Node of a model or district ID in the city shown. */
  indexOf: (id: string) => number | undefined;
  /** Measured test coverage; absent or null without a coverage file or before it came. */
  coverage?: CoverageInfo | null;
  /** The server sent a `coverage` message at all (false: an older server). */
  coverageKnown?: boolean;
  /** The provider's runtime calls; the diagnostics after a save lie over `facts` already. */
  live?: LiveInfo | null;
  /**
   * Why the host cannot bring what is missing (`Bridge.limits`, the static demo): said instead of how to get it.
   */
  hostNote?: string;
}

const m = messages("lens.facts", {
  waiting: { en: "Waiting for the buildings.", de: "Warte auf die Gebäude." },
  pending: { en: "The data of this lens is on its way from the server.", de: "Die Daten dieser Linse kommen gerade vom Server." },
  unsupported: {
    en: "This server does not send the data of this lens yet: it is older than the window. Update CodeCivitas.",
    de: "Dieser Server sendet die Daten dieser Linse noch nicht: Er ist älter als das Fenster. CodeCivitas aktualisieren.",
  },
  noModel: { en: "No model is shown yet.", de: "Noch wird kein Modell gezeigt." },
});

/**
 * Why a lens of the lens data has nothing to show of any kind: waiting for the buildings, the data on its way, an older
 * server, no model. Null when the data is there (each lens then says what the model does not carry).
 */
export function factsMissing(input: FactInput): string | null {
  if (!input.city || input.city.stage !== "full") return m("waiting");
  if (input.facts) return null;
  if (input.state === "pending") return m("pending");
  if (input.state === "unsupported") return m("unsupported");
  return m("noModel");
}

/** Whether the lens has data to show: the catalog shows it only then. */
export function factLensAvailable(lens: FactLens, facts: CodeFacts | null, coverage?: CoverageInfo | null): boolean {
  // Health also with a coverage file alone.
  if (lens === "health" && coverage?.state === "ready") return true;
  if (!facts) return false;
  if (lens === "domain") return facts.domain !== null;
  if (lens === "security") return facts.security !== null || !!facts.routes;
  if (lens === "effects") return !!facts.effects;
  if (lens === "wiring") return !!facts.wiring;
  return facts.diagnostics !== null || facts.refactor !== null || !!facts.findings;
}

/** The city node that holds a node (itself for a city); 0 when none. */
export function cityOf(city: CityPackage, node: number): number {
  for (let q = node; q > 0; q = city.parent[q]!) if (city.kind[q] === NodeKind.City) return q;
  return 0;
}

/** Per city node the nodes of its buildings, kept per package. */
const buildingsOfCity = new WeakMap<CityPackage, Map<number, number[]>>();
export function buildingsIn(city: CityPackage, cityNode: number): readonly number[] {
  let byCity = buildingsOfCity.get(city);
  if (!byCity) {
    byCity = new Map();
    for (let i = 0; i < city.nodeCount; i++) {
      if (city.kind[i] !== NodeKind.Building) continue;
      const c = cityOf(city, i);
      let list = byCity.get(c);
      if (!list) byCity.set(c, (list = []));
      list.push(i);
    }
    buildingsOfCity.set(city, byCity);
  }
  return byCity.get(cityNode) ?? [];
}

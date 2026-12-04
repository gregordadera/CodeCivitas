/**
 * Tiered dusk: what a lens paints that ranks buildings in tiers. The lens Complexity uses it with the
 * tiers of `rateComplexity`; a later lens that ranks buildings in steps (Impact by distance, Hotspots) can hand its
 * own tiers to the same function and gets the same picture, legend samples and mini map.
 *
 * The rules are those of `render/lens-ramp.ts`: tier 0 dimmed, tier 1 the dark shape of the dusk, tiers 2 to 4 glow
 * on a ramp that grows lighter with the tier and with the position inside it; "not known" glows a dim grey and is
 * hatched; "not rated" is dimmed. The palette rises with the ramp, so the mini map can show the strongest colour of
 * a district (`RelationPaint.strongest`).
 *
 * No DOM here, tested in Node.
 */

import { NodeKind, Tier, type CityPackage } from "@codecivitas/core";
import { GLOW_TIER, RAMP_TIERS, tierColor, tierPalette, tierState, withinTier } from "../render/lens-ramp.js";
import { NodeState, type ArcLabel } from "../render/types.js";
import type { RelationPaint } from "./relations.js";

/** What a tiered lens hands over: one byte per node with the tier or a value of `Tier`, and optionally the emphasis. */
export interface TierInput {
  /** Per node: 0 to `tiers` - 1, or `Tier.Unknown`, `Tier.NotRated`, `Tier.None` (not painted). */
  tier: Uint8Array;
  /** Per node, 0..1: the tier plus the position inside it, over the number of tiers (`rateComplexity`). */
  emphasis?: Float32Array;
  /** Number of tiers; default 5. */
  tiers?: number;
  /** Stops of the ramp (`RAMP_STOPS`, the default; `HOT_RAMP_STOPS` for the lens Hotspots). */
  ramp?: readonly string[];
}

/** A paint that leaves the city as it is: the lens has nothing to show (no data), so the city stays in daylight. */
export function dayPaint(): RelationPaint {
  return { mode: "off", daylight: "day", states: null, colors: null, palette: undefined, arcs: [], labels: [], incoming: 0, outgoing: 0, truncated: false };
}

/** States, colours and the palette of a tiered dusk. Nodes that are not buildings keep the colours of the package. */
export function paintTiers(city: CityPackage, input: TierInput, labels: ArcLabel[] = []): RelationPaint {
  const n = city.nodeCount;
  const tiers = input.tiers ?? RAMP_TIERS;
  const p = tierPalette(city.palette, tiers, input.ramp);
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  const { tier, emphasis } = input;
  for (let i = 0; i < n; i++) {
    if (city.kind[i] !== NodeKind.Building) continue;
    const t = tier[i]!;
    if (t < tiers) {
      colors[i] = p.index(t, emphasis ? withinTier(emphasis[i]!, t, tiers) : 0.5);
      states[i] = tierState(t);
    } else if (t === Tier.Unknown) {
      colors[i] = p.unknown;
      states[i] = NodeState.Highlighted | NodeState.Hatched;
    } else if (t === Tier.NotRated) states[i] = NodeState.Dimmed;
  }
  return { ...dayPaint(), daylight: "dusk", states, colors, palette: p.palette, strongest: true, labels };
}

/** Ink of a label at a building of this tier: its colour on the ramp where that glows, else a light grey. */
export function tierInk(tier: number, within = 1, ramp?: readonly string[]): string {
  return tier >= GLOW_TIER && tier < RAMP_TIERS ? tierColor(tier, within, ramp) : "#dfe6ee";
}

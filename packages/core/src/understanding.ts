/**
 * "What do I know already?": the user marks a type as understood, and the mark lapses when the code changes. Only the
 * fingerprints of the provider (`types[].hash`, `analyses.fingerprints.version`) can tell whether code changed: the
 * hash of a type covers every token of its declarations (method bodies and nested types included, the parts of a
 * partial type combined), not comments, documentation, whitespace, preprocessor lines or inactive `#if` branches.
 *
 * The one rule: **never claim "unchanged" when it cannot be told.** A mark made without a fingerprint, a model without
 * fingerprints, another fingerprint version or a type without a hash all give `unchecked`, with the reason. A mark is
 * a statement about a state of the code, not an event: when the code goes back to that state, it holds again.
 *
 * Limits, as the provider states them: a hash reads tokens, not meaning. A change in another file (a base class, a
 * global using) that changes what a name binds to does not move it.
 *
 * No DOM, no Node: shared by the server (states, `look`) and the window (words).
 */

import { fingerprintsVersion, readHash } from "./model-facts.js";
import type { Model, TypeNode } from "./model.js";

/** What the mark says against the model shown. There is no state for "no mark": that is the absence of an entry. */
export type UnderstandingState = "understood" | "changed" | "unchecked";

/**
 * Why a mark cannot be checked:
 * - `no-hash-then`: the model shown when the user marked the type carried no fingerprint of it;
 * - `no-hash-now`: the model shown now carries none for it;
 * - `version`: the two fingerprints are of different versions, which do not compare.
 */
export type UncheckedReason = "no-hash-then" | "no-hash-now" | "version";

/** The fingerprint of a type with the version it is of; both or neither. */
export interface TypeFingerprint {
  hash: string;
  version: number;
}

/** The fingerprint of a type of a model, or null when the model cannot tell. */
export function typeFingerprint(model: Pick<Model, "analyses">, type: Pick<TypeNode, "hash"> | undefined): TypeFingerprint | null {
  const version = fingerprintsVersion(model);
  const hash = readHash(type?.hash);
  return version !== null && hash !== null ? { hash, version } : null;
}

/** The state of a mark made at `then` (null: without a fingerprint) against the fingerprint `now`. */
export function understandingOf(then: TypeFingerprint | null, now: TypeFingerprint | null): { state: UnderstandingState; why?: UncheckedReason } {
  if (!then) return { state: "unchecked", why: "no-hash-then" };
  if (!now) return { state: "unchecked", why: "no-hash-now" };
  if (then.version !== now.version) return { state: "unchecked", why: "version" };
  return { state: then.hash === now.hash ? "understood" : "changed" };
}

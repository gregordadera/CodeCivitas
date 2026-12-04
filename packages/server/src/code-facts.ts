/**
 * The lens data of a model for the window (message `codeFacts`): the pure functions of core
 * (`lens-cycles`, `lens-domain`, `lens-method-kind`, `lens-security`, `lens-refactor`, `lens-diagnostics`,
 * `lens-audit`, `lens-tested-by`) over the model the server holds, built once per model.
 *
 * What is left out to keep the message small: the relations listed per cycle (the window draws the closed path), the
 * kind per member (in `details`, per selection), and the tests per node (in `details` too; on a large solution they
 * are about a fifth of the model). Each part is null when the model does not carry it, so the window can say why a
 * lens has nothing to show instead of drawing an empty city.
 */

import {
  auditLens,
  diagnosticsLens,
  domainLens,
  lensFacts215,
  methodKinds,
  refactorList,
  securityLens,
  testedByLens,
  typeCycles,
  type CodeFacts,
  type Model,
} from "@codecivitas/core";
import { jsonSteps } from "./model-text.js";
import { runSteps } from "./slices.js";

const known = new WeakMap<Model, CodeFacts>();
/** The JSON of lens data the model worker made, for the windows (`codeFactsText`). */
const texts = new WeakMap<CodeFacts, Buffer>();
/** The lens data the model worker makes for a model (`precomputeCodeFacts`): resolves when they are known, or when it failed. */
const coming = new WeakMap<Model, Promise<void>>();

/**
 * Has the model worker make the lens data of a large model it holds in full, right after the model is shown: made in
 * the main thread for the first window, they held it 0.3 to 0.5 s in one block at Roslyn's
 * compilers (161,251 members). A window that asks before they come waits for them (`codeFactsComing`); when the worker
 * fails they are made here, as before. They come as JSON and are read here in short turns.
 */
export function precomputeCodeFacts(model: Model, worker: { facts(model: Model): { done: Promise<{ text: Uint8Array; ms: number; totalMs: number }> } }, log?: (line: string) => void): void {
  if (known.has(model) || coming.has(model)) return;
  const run = worker
    .facts(model)
    .done.then(async (r) => {
      log?.(`lens data in the model worker in ${Math.round(r.ms)} ms (${Math.round(r.totalMs)} ms in all)`);
      const text = Buffer.from(r.text.buffer, r.text.byteOffset, r.text.byteLength);
      // Stopped when a command made them here meanwhile (`codeFactsOf`).
      const facts = (await runSteps(jsonSteps(text), () => !known.has(model))) as CodeFacts;
      if (known.has(model)) return;
      known.set(model, facts);
      texts.set(facts, text);
    })
    .catch(() => {});
  coming.set(model, run.finally(() => coming.delete(model)));
}

/** The lens data as JSON (UTF-8), what `JSON.stringify` gives for them, when the model worker wrote it. */
export function codeFactsText(facts: CodeFacts): Buffer | undefined {
  return texts.get(facts);
}

/** While the model worker makes the lens data of a model: resolves once it is done (they may still be unknown then). */
export function codeFactsComing(model: Model): Promise<void> | null {
  return known.has(model) ? null : (coming.get(model) ?? null);
}

/**
 * The lens data of a model once the model worker made them, else built here (`look`, `show`, `details`): a call while
 * the worker is at it waits for it, so the main thread does not make them a second time.
 */
export async function codeFactsReady(model: Model): Promise<CodeFacts> {
  const coming = codeFactsComing(model);
  if (coming) await coming;
  return codeFactsOf(model);
}

/** The lens data of a model, built on first use and kept with the model. */
export function codeFactsOf(model: Model): CodeFacts {
  const had = known.get(model);
  if (had) return had;
  const c = typeCycles(model);
  const kinds = methodKinds(model);
  const tested = testedByLens(model);
  const facts: CodeFacts = {
    cycles: {
      source: c.source,
      cycles: c.cycles.map(({ edges: _edges, ...rest }) => rest),
      typesInCycles: c.typesInCycles,
      largest: c.largest,
    },
    domain: domainLens(model),
    methodKinds: kinds ? { source: kinds.source, byType: kinds.byType, values: kinds.values } : null,
    security: securityLens(model),
    refactor: refactorList(model),
    diagnostics: diagnosticsLens(model),
    audit: auditLens(model),
    testedBy: tested ? { cap: tested.cap, tests: tested.tests, types: Object.keys(tested.byType).length, members: Object.keys(tested.byMember).length } : null,
    // AICB 0.5.530.215: effects, wiring, findings, routes; about 0.1 s at AICB, so a large model
    // gets them in the model worker with the rest (`precomputeCodeFacts`), never per `look`.
    ...lensFacts215(model),
  };
  if (model.source?.revision) facts.revision = model.source.revision;
  known.set(model, facts);
  return facts;
}

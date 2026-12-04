/**
 * Writing the domain map of a solution (AICB 0.5.530.210). The user gives a
 * district or a city a business domain in the zoning plan; CodeCivitas turns those picks into the provider's domain
 * map (`domainRulesFor` in core) and has it written:
 *
 * - Way 2 (a provider started by CodeCivitas): the provider calls `apply_solution_config` with `domainRulesJson` alone
 *   (AICB writes `<Solution>.aicb.json` beside the solution, no database). The map is part of the files AICB hashes, so
 *   a new analysis follows and brings the domains with a new revision.
 * - Way 1 (the agent's provider): CodeCivitas writes nothing itself; it names the call for the agent
 *   (`domainRulesCall`, a pure call), and `export_model` afterwards; the agent's next `look` names both until the
 *   analysis carries the map (`domainAskLine`).
 *
 * The map is written on top of the one the provider read (`analyses.semantics.domainRules`); without that (a model
 * without semantics, or a provider before the map) the rules it holds are not known, and nothing is written, so no rule
 * of the user's is lost unseen. Unlike the zoning (kept under the CodeCivitas home), the map is a file of the solution:
 * it travels with the repository.
 */

import {
  domainRulesFor,
  domainRulesJson,
  previewDomains,
  readClassified,
  readDomainRules,
  type DomainPick,
  type DomainRule,
  type DomainRulesAnswer,
  type Model,
} from "@codecivitas/core";
import type { ModelProvider } from "@codecivitas/provider-aicb";

/** The provider's tool that writes the map (AICB). */
export const DOMAIN_RULES_TOOL = "apply_solution_config";

/** What writing the map did (the protocol's `DomainRulesAnswer`; `preview` is never set here). */
export type DomainRulesWrite = DomainRulesAnswer;

/** Picks a window may send at once; more are refused as a whole. */
export const DOMAIN_PICKS_MAX = 500;

const NOT_CARRIED =
  "The analysis shown does not carry the solution's domain map (it needs AICB 0.5.530.210 or later with the part semantics): analyse again first, so no rule of the map is lost.";

/**
 * What the picks would give as the domain map, without writing it: the rules, the refused picks,
 * and per type the domain the map gives (an author's tag wins and is left out), with the number of types whose domain
 * would change against the model shown. The window shows it live in the zoning plan.
 */
export function previewDomainRules(model: Model | null, picks: readonly DomainPick[]): DomainRulesAnswer {
  const base = model ? readDomainRules(model) : null;
  if (!model || base === null) return { written: false, json: "[]", rules: [], refused: [], message: NOT_CARRIED, blocked: true };
  const { rules, refused } = domainRulesFor(model, picks, base);
  const json = domainRulesJson(rules);
  const preview = previewDomains(model, rules);
  const byType: Record<string, string> = {};
  let changed = 0;
  for (const t of model.types) {
    const d = readClassified(t.domain);
    // An author's tag (a value, or none stated) wins over the map: it stays as it is.
    if (t.domainExplicitlyNone === true || d?.source === "explicit") continue;
    const next = preview.get(t.id)?.value ?? null;
    if (next !== null) byType[t.id] = next;
    if (next !== (d?.value ?? null)) changed++;
  }
  const message = changed === 0 ? "The map would change no domain." : `The map would change the domain of ${changed.toLocaleString("en-US")} ${changed === 1 ? "type" : "types"}.`;
  return { written: false, json, rules, refused, message, preview: { byType, changed } };
}

export interface DomainRulesContext {
  /** The solution file, or null when none is open. */
  solution: string | null;
  /** The model shown: its map is the base the picks change. */
  model: Model | null;
  /** Way 2: the provider CodeCivitas started; null on way 1. */
  provider: (() => Promise<ModelProvider>) | null;
  /** Starts a new analysis (way 2); returns why not, or null when it started. */
  reanalyse?: () => string | null;
}

/** The call an agent makes to write a map with its provider (way 1): a pure call; the export follows it. */
export function domainRulesCall(solution: string, json: string): string {
  return `${DOMAIN_RULES_TOOL} ${JSON.stringify({ sessionId: solution, domainRulesJson: json })}`;
}

/** Way 1: a domain map the user saved in the window, for the agent to write. */
export interface DomainRulesAsk {
  solution: string;
  json: string;
  call: string;
  rules: number;
}

/** The rules of a map, as one comparable text (order does not matter: the provider may sort them). */
function rulesKey(rules: readonly DomainRule[]): string {
  return JSON.stringify(JSON.parse(domainRulesJson(rules)).map((r: unknown) => JSON.stringify(r)).sort());
}

/** Does the model carry the map that was asked for? Then the request is done. */
export function domainAskArrived(ask: DomainRulesAsk, model: Model | null): boolean {
  const base = model ? readDomainRules(model) : null;
  if (base === null) return false;
  try {
    return rulesKey(base) === rulesKey(JSON.parse(ask.json) as DomainRule[]);
  } catch {
    return false;
  }
}

/**
 * The line of `look` for a map the user saved that the analysis shown does not carry yet: the pure call that writes it,
 * then, in a sentence of its own, the export that brings the domains (`exportText`, or by name when unknown).
 */
export function domainAskLine(ask: DomainRulesAsk, exportText: string | null): string {
  const rules = `${ask.rules} ${ask.rules === 1 ? "rule" : "rules"}`;
  const head = ask.rules === 0 ? "The user removed the domain map in the window; remove it with your provider" : `The user saved a domain map in the window (${rules}); write it with your provider`;
  return `${head}: ${ask.call}. Then analyse again (${exportText ?? "export_model"}), so the city gets the domains.`;
}

/** Turns domains per district or city into the map and has it written (way 2) or names the call (way 1). */
export async function writeDomainRules(ctx: DomainRulesContext, picks: readonly DomainPick[]): Promise<DomainRulesWrite> {
  const base = ctx.model ? readDomainRules(ctx.model) : null;
  const empty = { written: false, json: "[]", rules: [], refused: [] };
  if (!ctx.solution) return { ...empty, message: "No solution is open: there is no domain map to write." };
  if (!ctx.model || base === null) return { ...empty, message: NOT_CARRIED, blocked: true };
  if (picks.length > DOMAIN_PICKS_MAX) return { ...empty, message: `At most ${DOMAIN_PICKS_MAX} districts and cities at once.` };
  const { rules, refused } = domainRulesFor(ctx.model, picks, base);
  const json = domainRulesJson(rules);
  const out: DomainRulesWrite = { written: false, json, rules, refused, message: "" };
  if (!ctx.provider) {
    out.call = domainRulesCall(ctx.solution, json);
    out.message = `The agent writes the domain map with its provider: ${out.call}. Then it analyses again (export_model). The agent's next look names both calls.`;
    return out;
  }
  let provider: ModelProvider;
  try {
    provider = await ctx.provider();
  } catch (e) {
    out.message = `The provider did not start: ${(e as Error).message}`;
    return out;
  }
  if (!provider.applyDomainRules) {
    out.message = "This provider cannot write a domain map.";
    return out;
  }
  try {
    const answer = await provider.applyDomainRules(ctx.solution, json);
    out.written = true;
    out.count = answer.domainRuleCount;
    if (answer.sidecarPath) out.sidecarPath = answer.sidecarPath;
  } catch (e) {
    out.message = `The domain map was not written: ${(e as Error).message}`;
    return out;
  }
  const again = ctx.reanalyse ? ctx.reanalyse() : "The next analysis brings the domains.";
  const rulesText = out.count === 0 ? "The domain map was removed" : `The domain map holds ${out.count} ${out.count === 1 ? "rule" : "rules"}`;
  out.message = `${rulesText}${out.sidecarPath ? ` (${out.sidecarPath}, commit it with the solution)` : ""}; ${again === null ? "the solution is analysed again to bring the domains" : again.replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase())}.`;
  return out;
}

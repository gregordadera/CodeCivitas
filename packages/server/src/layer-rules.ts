/**
 * Writing layer rules back to the provider (AICB 0.5.530.216). The user (in
 * the window) or the agent (`codecivitas_zone` with `layer`) gives a city or a district a layer; `layerRulesFor` in core
 * turns those picks into namespace rules on top of the rules the solution's `<Solution>.aicb.json` holds, and the
 * provider writes them, as for the domain map (`domain-rules.ts`):
 *
 * - Preview: the plan builds on core's `layerRulesBase`: the rules the analysis was made with,
 *   or the file where it holds other ones (it changed since); the file is the one of the solution open, for a solution
 *   filter the filter's own. Entries AICB would refuse block the write (`foreign`), as do rules nobody knows
 *   (`unknown`). The plan says what changes, which rules of the file stay and how (active, shadowed, covered, idle),
 *   what spills onto other projects, which picks conflict or are refused, which types keep their tag or fall back.
 *   Rules limited to a project need a provider that keeps them (AICB 0.5.530.220); else nothing is written.
 * - Way 2: `applyLayerRules` (`apply_solution_config` with `layerRulesJson` alone), then the solution is analysed again.
 *   An AICB before 0.5.530.216 is refused with its own sentence (`too-old`).
 * - Way 1: CodeCivitas writes nothing itself; it names the call for the agent, and `export_model` after it.
 *
 * Nothing is removed silently: a rule of the file goes only where a new rule has its pattern and match (`replaced`) or
 * a pick without a layer removes its place (`removed`), and the plan names both.
 */

import { basename } from "node:path";
import {
  LAYER_CHARS_MAX,
  layerRulesBase,
  layerRulesFor,
  layerRulesJson,
  layerRulesPlanLines,
  readLayerRules,
  type LayerPick,
  type LayerRule,
  type LayerRulesAnswer,
  type LayerRulesBase,
  type Model,
} from "@codecivitas/core";
import { readLayerRulesFile, type ModelProvider } from "@codecivitas/provider-aicb";

/** The provider's tool that writes the rules (AICB). */
export const LAYER_RULES_TOOL = "apply_solution_config";
/** Picks a window or the agent may send at once; more are refused as a whole. */
export const LAYER_PICKS_MAX = 500;
/** The first AICB that keeps a rule's `project`; on way 1 the model's provider version says what the agent has. */
export const RULE_PROJECTS_SINCE = "0.5.530.220";

export interface LayerRulesContext {
  /** The solution file, or null when none is open. */
  solution: string | null;
  model: Model | null;
  /** Way 2: the provider CodeCivitas started; null on way 1. */
  provider: (() => Promise<ModelProvider>) | null;
  /** Starts a new analysis (way 2); returns why not, or null when it started. */
  reanalyse?: () => string | null;
  /** Reads the rules of the solution's file (tests replace it); default the provider's reader, else `readLayerRulesFile`. */
  readFile?: (solution: string) => { path: string; exists: boolean; rules: unknown[] };
  /** Names a project ID for a sentence. */
  nameOf?: (id: string) => string;
}

/** The call an agent makes to write the rules with its provider (way 1): a pure call; the export follows it. */
export function layerRulesCall(solution: string, json: string): string {
  return `${LAYER_RULES_TOOL} ${JSON.stringify({ sessionId: solution, layerRulesJson: json })}`;
}

const empty = (): LayerRulesAnswer => ({ written: false, json: "[]", rules: [], generated: [], kept: [], replaced: [], removed: [], spills: [], conflicts: [], refused: [], unreachable: 0, unranked: [], changed: 0, lines: [], message: "" });

/** The provider of way 2, or null on way 1 (and when it does not start: then the file is read here). */
async function providerOf(ctx: LayerRulesContext): Promise<{ provider: ModelProvider | null; failed: string | null }> {
  if (!ctx.provider) return { provider: null, failed: null };
  try {
    return { provider: await ctx.provider(), failed: null };
  } catch (e) {
    return { provider: null, failed: (e as Error).message };
  }
}

/** Is version `v` ("0.5.530.221+abc") at least `min`? Unknown is no. */
function atLeast(v: string | undefined, min: string): boolean {
  if (!v) return false;
  const parts = (s: string) => s.split(/[+-]/)[0]!.split(".").map(Number);
  const a = parts(v);
  const b = parts(min);
  for (let i = 0; i < b.length; i++) {
    const x = a[i] ?? 0;
    if (!Number.isFinite(x)) return false;
    if (x !== b[i]) return x > b[i]!;
  }
  return true;
}

type Base = { ok: true; base: LayerRulesBase; file: string; projectRules: boolean } | { ok: false; answer: LayerRulesAnswer };

/** The rules a plan builds on, or why nothing can be built. */
async function baseRules(ctx: LayerRulesContext, provider: ModelProvider | null): Promise<Base> {
  const no = (answer: LayerRulesAnswer) => ({ ok: false as const, answer });
  if (!ctx.solution) return no({ ...empty(), message: "No solution is open: there are no layer rules to write (they live in <Solution>.aicb.json beside the solution).", blocked: "noSolution" });
  let raw: { path: string; exists: boolean; rules: unknown[] };
  try {
    raw = ctx.readFile ? ctx.readFile(ctx.solution) : provider?.readLayerRules ? await provider.readLayerRules(ctx.solution) : readLayerRulesFile(ctx.solution);
  } catch (e) {
    return no({ ...empty(), message: (e as Error).message, blocked: "unreadable" });
  }
  const file = basename(raw.path);
  const own = readLayerRules(raw.rules);
  const base = layerRulesBase(ctx.model!, raw);
  // The file's own foreign entries block also where the model's rules would be the base: a write replaces the file.
  const foreign = own.foreign.length > 0 ? own.foreign : base.foreign;
  if (foreign.length > 0) {
    const at = foreign.slice(0, 5).map((i) => i + 1).join(", ");
    return no({ ...empty(), file, message: `${file} holds ${foreign.length === 1 ? "an entry" : `${foreign.length} entries`} in layerRules that ${foreign.length === 1 ? "is" : "are"} no rule AICB takes (no. ${at}${foreign.length > 5 ? ", …" : ""}): fix ${foreign.length === 1 ? "it" : "them"} in the file first, so nothing of it is lost.`, blocked: "foreign" });
  }
  if (base.from === "unknown") return no({ ...empty(), file, message: base.note ?? "The layer rules of the solution are not known.", blocked: "unknown" });
  const projectRules = ctx.provider ? provider?.ruleProjects === true : atLeast(ctx.model!.source.providerVersion, RULE_PROJECTS_SINCE);
  return { ok: true, base, file, projectRules };
}

const changedText = (n: number) => (n === 0 ? "The rules would change no layer." : `The rules would change the layer of ${n.toLocaleString("en-US")} ${n === 1 ? "type" : "types"}.`);

/** What the picks would give, without writing; `preview` carries the layer per type. */
export async function previewLayerRules(ctx: LayerRulesContext, picks: readonly LayerPick[]): Promise<LayerRulesAnswer> {
  if (!ctx.model) return { ...empty(), message: "No model is shown." };
  if (picks.length > LAYER_PICKS_MAX) return { ...empty(), message: `At most ${LAYER_PICKS_MAX} districts and cities at once.` };
  const { provider } = await providerOf(ctx);
  const base = await baseRules(ctx, provider);
  if (!base.ok) return base.answer;
  const answer = planAnswer(ctx, picks, base);
  answer.message = changedText(answer.changed);
  return answer;
}

function planAnswer(ctx: LayerRulesContext, picks: readonly LayerPick[], from: Extract<Base, { ok: true }>): LayerRulesAnswer {
  const { base, file, projectRules } = from;
  const plan = layerRulesFor(ctx.model!, picks, base.rules, { projectRules });
  const byType: Record<string, string> = {};
  for (const [id, p] of plan.preview) byType[id] = p.layer;
  const byName = [...plan.fallbacks.values()].filter((f) => f.by === "projectName");
  const extra: Partial<LayerRulesAnswer> = {};
  if (plan.tagged > 0) extra.tagged = plan.tagged;
  if (plan.fallbacks.size > 0) extra.fallbacks = { projectName: byName.length, layers: [...new Set(byName.map((f) => f.layer!))].sort(), open: plan.fallbacks.size - byName.length };
  if (plan.needsProjectRules) extra.needsProjectRules = true;
  if (base.note !== null) {
    extra.note = base.note;
    extra.base = { from: base.from === "file" ? "file" : "model", differs: base.differs, ...(base.profile ? { profile: base.profile } : {}) };
  }
  return {
    written: false,
    json: layerRulesJson(plan.rules),
    rules: plan.rules,
    generated: plan.generated,
    kept: plan.kept,
    replaced: plan.replaced,
    removed: plan.removed,
    spills: plan.spills,
    conflicts: plan.conflicts,
    refused: plan.refused,
    unreachable: plan.unreachable,
    unranked: plan.unranked,
    changed: plan.changed,
    lines: [...(base.note !== null ? [base.note] : []), ...layerRulesPlanLines(plan, ctx.nameOf)],
    message: "",
    file,
    preview: { byType },
    ...extra,
  };
}

/** Turns layers per city or district into rules and has them written (way 2) or names the call (way 1). */
export async function writeLayerRules(ctx: LayerRulesContext, picks: readonly LayerPick[]): Promise<LayerRulesAnswer> {
  if (!ctx.model) return { ...empty(), message: "No model is shown." };
  if (picks.length > LAYER_PICKS_MAX) return { ...empty(), message: `At most ${LAYER_PICKS_MAX} districts and cities at once.` };
  const { provider, failed } = await providerOf(ctx);
  const base = await baseRules(ctx, provider);
  if (!base.ok) return base.answer;
  const out = planAnswer(ctx, picks, base);
  delete out.preview;
  const solution = ctx.solution!;
  if (failed !== null) {
    out.message = `The provider did not start: ${failed}`;
    return out;
  }
  if (out.needsProjectRules) {
    out.blocked = "needsProjectRules";
    out.message = `${out.file ?? "The file"} limits layer rules to projects, which needs AICB ${RULE_PROJECTS_SINCE} or later: nothing is written, so no rule loses its project.`;
    return out;
  }
  if (out.generated.length === 0 && out.replaced.length === 0 && out.removed.length === 0) {
    out.message = "Nothing to write: the picks give no new rule and remove none.";
    return out;
  }
  if (!ctx.provider) {
    out.call = layerRulesCall(solution, out.json);
    out.message = `The agent writes the layer rules with its provider: ${out.call}. Then it analyses again (export_model). The agent's next look names both calls.`;
    return out;
  }
  if (!provider?.applyLayerRules) {
    out.message = "This provider cannot write layer rules (it needs AICB 0.5.530.216 or later).";
    out.blocked = "tooOld";
    return out;
  }
  try {
    const answer = await provider.applyLayerRules(solution, out.json);
    out.written = true;
    out.count = answer.layerRuleCount;
    if (answer.sidecarPath) out.file = basename(answer.sidecarPath);
  } catch (e) {
    // The provider's own sentence (an AICB too old names its version and how to update it).
    const code = (e as { code?: string }).code;
    // Too old: the provider's sentence alone, so the window can put its own words before it.
    if (code === "too-old") out.blocked = "tooOld";
    out.message = code === "too-old" ? (e as Error).message : `The layer rules were not written: ${(e as Error).message}`;
    return out;
  }
  const again = ctx.reanalyse ? ctx.reanalyse() : "The next analysis brings the layers.";
  const rulesText = out.count === 0 ? "The layer rules were removed" : `${out.file ?? "The file"} holds ${out.count} layer ${out.count === 1 ? "rule" : "rules"}`;
  out.message = `${rulesText} (commit it with the solution); ${again === null ? "the solution is analysed again to bring the layers" : again.replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase())}.`;
  return out;
}

/** Way 1: layer rules the user saved in the window, for the agent to write. */
export interface LayerRulesAsk {
  solution: string;
  json: string;
  call: string;
  rules: number;
}

/** Does the solution's file hold the rules that were asked for? Then the request is done (order does not matter). */
export function layerAskArrived(ask: LayerRulesAsk, read: (solution: string) => { rules: unknown[] } = readLayerRulesFile): boolean {
  try {
    const key = (rules: readonly LayerRule[]) => JSON.stringify(JSON.parse(layerRulesJson(rules)).map((r: unknown) => JSON.stringify(r)).sort());
    return key(readLayerRules(read(ask.solution).rules).rules) === key(readLayerRules(JSON.parse(ask.json)).rules);
  } catch {
    return false;
  }
}

/** The line of `look` for rules the user saved that the file does not hold yet: the call, then the export. */
export function layerAskLine(ask: LayerRulesAsk, exportText: string | null): string {
  const rules = `${ask.rules} ${ask.rules === 1 ? "rule" : "rules"}`;
  return `The user saved layer rules in the window (${rules}); write them with your provider: ${ask.call}. Then analyse again (${exportText ?? "export_model"}), so the city gets the layers.`;
}

/** The picks of the agent's `codecivitas_zone` entries with `layer` ("" removes the rules of the place). */
export function layerPicksOf(plans: readonly { id: string; layer?: string | undefined }[]): LayerPick[] {
  return plans.filter((p) => typeof p.layer === "string").map((p) => ({ node: p.id, layer: p.layer!.trim() === "" ? null : p.layer!.trim().slice(0, LAYER_CHARS_MAX + 1) }));
}

/** What the agent hears after `codecivitas_zone` with layers: the plan in sentences and what was done. */
export function layerRulesAgentText(a: LayerRulesAnswer, nameOf: (id: string) => string = (id) => id): string {
  const refused = a.refused.map((r) => `${nameOf(r.node)} (${r.reason})`);
  const parts = [...a.lines, ...(refused.length > 0 ? [`Not taken: ${refused.join(", ")}.`] : []), a.message];
  return `Layer rules: ${parts.filter((x) => x).join(" ")}`;
}

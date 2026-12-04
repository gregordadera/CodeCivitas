/**
 * What `look` and `open` say about the facts an analysis carries beyond structure and use (AICB up to 0.5.530.209): why code is
 * used (`reachedVia`), how tests reach it (`testReach`), fingerprints, signs in the code
 * (`[Obsolete]`, task comments) and relations only a documentation cref makes. Short on purpose: one line per analysis
 * that says what is known, and one line on why the selection is used, where the model says.
 */

import {
  entryText,
  isKnownReachedViaKind,
  modelEvidence,
  readEntry,
  semanticsOf,
  witnessChain,
  witnessIndex,
  ROOT_KIND_TEXT,
  ROOT_KINDS,
  type KnownRootKind,
  type Model,
  type ModelEvidence,
  type ReachedVia,
  type SemanticAxis,
  type Usage,
  type WitnessChain,
} from "@codecivitas/core";
import { factLines } from "./facts-look.js";

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

const evidenceOf = new WeakMap<Model, ModelEvidence>();
const indexOf = new WeakMap<Model, ReturnType<typeof witnessIndex>>();

/** The facts of a model, counted once per model. */
export function evidence(model: Model): ModelEvidence {
  let e = evidenceOf.get(model);
  if (!e) evidenceOf.set(model, (e = modelEvidence(model)));
  return e;
}

/**
 * One line for `look` and `open`, once per analysis: "The analysis also says why code is used (24,000 types and
 * members), how tests reach 9,796 methods (1,203 directly, 2,500 indirectly, 6,093 not), and carries fingerprints;
 * signs in the code: 12 [Obsolete], 40 task comments. 1,673 relations only a documentation cref makes are not counted."
 * Empty when the model carries none of it.
 */
export function evidenceLines(model: Model): string[] {
  const e = evidence(model);
  const says: string[] = [];
  if (e.reachedVia > 0) says.push(`why code is used (${plural(e.reachedVia, "type or member", "types and members")}; ask look with a selection for the chain)`);
  if (e.testReach) {
    const t = e.testReach;
    const parts = [`${fmt(t.direct)} directly`, `${fmt(t.indirect)} indirectly`, `${fmt(t.none)} not`];
    if (t.unknown > 0) parts.push(`${fmt(t.unknown)} not known`);
    says.push(`how tests reach ${plural(t.judged, "method")} (${parts.join(", ")}; from recorded calls, no test was run)`);
  }
  if (e.fingerprints) says.push(`fingerprints of ${plural(e.fingerprints.files, "file")}, types and members`);
  if (e.summaries.types + e.summaries.members > 0) says.push(`the documentation summary of ${plural(e.summaries.types, "type")} and ${plural(e.summaries.members, "member")}`);
  // Only what the authors stated themselves: a domain from the domain map has a line of its own.
  const stated = statedByAuthors(model);
  const axes = (["domain", "responsibility", "context"] as const).filter((a) => (stated[a] ?? 0) > 0);
  if (axes.length > 0) says.push(`what authors stated as ${joinAnd(axes.map((a) => `${a} (${fmt(stated[a]!)})`))}`);
  const out: string[] = [];
  const signs: string[] = [];
  if (e.signs.obsolete > 0) signs.push(`${fmt(e.signs.obsolete)} [Obsolete]${e.signs.obsoleteError > 0 ? ` (${fmt(e.signs.obsoleteError)} as errors)` : ""}`);
  if (e.signs.task > 0) signs.push(plural(e.signs.task, "task comment"));
  let line = says.length > 0 ? `The analysis also says ${joinAnd(says)}` : "";
  if (signs.length > 0) line += `${line ? "; signs in the code: " : "Signs in the code: "}${signs.join(", ")}`;
  if (line) out.push(`${line}.`);
  if (e.docRefs > 0) out.push(`${plural(e.docRefs, "relation")} only a documentation cref makes (<see cref>) ${e.docRefs === 1 ? "is" : "are"} not counted as relations.`);
  // AICB 0.5.530.210 and .211: cycles, method kinds, entrances, tests per building, the domain map.
  out.push(...factLines(model, e));
  return out;
}

const statedOf = new WeakMap<Model, Partial<Record<SemanticAxis, number>>>();

/** Types and members per axis whose value the authors stated (`source: "explicit"`), not one a rule or a guess gave. */
function statedByAuthors(model: Model): Partial<Record<SemanticAxis, number>> {
  let out = statedOf.get(model);
  if (out) return out;
  out = {};
  const count = (node: Parameters<typeof semanticsOf>[0]) => {
    for (const [axis, v] of Object.entries(semanticsOf(node)) as [SemanticAxis, ReturnType<typeof semanticsOf>[SemanticAxis]][]) {
      if (v !== null && v !== "none" && v.source === "explicit") out![axis] = (out![axis] ?? 0) + 1;
    }
  };
  for (const t of model.types) count(t as Parameters<typeof semanticsOf>[0]);
  for (const m of model.members ?? []) count({ domain: m.domain, domainExplicitlyNone: m.domainExplicitlyNone });
  statedOf.set(model, out);
  return out;
}

function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** Steps of the chain named in `look` at most; the rest is counted. */
const CHAIN_SHOWN = 4;

const STEP_WORD: Record<string, string> = {
  call: "called by",
  use: "used by",
  event: "its event used by",
  inherit: "derived or implemented by",
  inject: "injected into",
  reference: "referred to by",
  member: "through its member",
  nested: "through its nested type",
  withType: "with its type",
  dispatch: "through the member it implements or overrides,",
  user: "used by",
};

/**
 * "Why Mixer is used: called by DemoRunner, called by Program, a root (an entry point: top-level statements)." for the
 * first selected node that is used and carries `reachedVia`. Empty when the model does not say.
 */
export function whyUsedLines(model: Model, selected: readonly string[], label: (id: string) => string): string[] {
  const id = selected[0];
  if (!id) return [];
  let nodeOf = indexOf.get(model);
  if (!nodeOf) indexOf.set(model, (nodeOf = witnessIndex(model)));
  const node = nodeOf(id);
  if (!node || node.reachedVia === undefined) return [];
  const chain = witnessChain(nodeOf, id);
  if (!chain || chain.steps.length === 0 || chain.steps[0]!.via === null) return [];
  return [`Why ${label(id)} is used: ${chainText(chain, nodeOf, label, (name) => userName(model, name))}.`];
}

const qualifiedOf = new WeakMap<Model, Map<string, string>>();

/**
 * A user outside the model as the provider names it ("global::Shop.Billing.InvoiceService.Key.get"), shortened as
 * `look` names code: without `global::`, and from the type on when a type of the model starts it
 * ("InvoiceService.Key.get").
 */
export function userName(model: Model, raw: string): string {
  const name = raw.replace(/\bglobal::/g, "");
  let byQualified = qualifiedOf.get(model);
  if (!byQualified) {
    byQualified = new Map();
    for (const t of model.types) if (typeof t.qualifiedName === "string") byQualified.set(t.qualifiedName, t.name);
    qualifiedOf.set(model, byQualified);
  }
  for (let end = name.length; end > 0; end = name.lastIndexOf(".", end - 1)) {
    const type = byQualified.get(name.slice(0, end));
    if (type !== undefined) return `${type}${name.slice(end)}`;
  }
  return name;
}

function chainText(chain: WitnessChain, nodeOf: ReturnType<typeof witnessIndex>, label: (id: string) => string, user: (name: string) => string): string {
  const parts: string[] = [];
  const steps = chain.steps.filter((s) => s.via !== null);
  for (const step of steps.slice(0, CHAIN_SHOWN)) parts.push(stepText(step.via!, label, user));
  if (steps.length > CHAIN_SHOWN) parts.push(`${plural(steps.length - CHAIN_SHOWN, "step")} more`);
  switch (chain.end) {
    case "root": {
      const last = chain.steps[chain.steps.length - 1]!;
      parts.push(rootText(chain.rootKind ?? "", nodeOf(last.id)?.usage as Usage | undefined));
      break;
    }
    case "user":
      break;
    case "cycle":
      parts.push("then the chain comes back on itself (the model says no more)");
      break;
    case "limit":
      parts.push("and further (the chain is longer than shown)");
      break;
    default:
      parts.push("then the model says no more");
  }
  return parts.join(", ");
}

function stepText(via: ReachedVia, label: (id: string) => string, user: (name: string) => string): string {
  const word = isKnownReachedViaKind(via.kind) ? STEP_WORD[via.kind]! : `reached (${via.kind}) from`;
  if (via.from !== undefined) return `${word} ${label(via.from)}`;
  return `${word} ${via.user !== undefined ? user(via.user) : via.userNode !== undefined ? label(via.userNode) : "code outside the model"}`;
}

function rootText(kind: string, usage: Usage | undefined): string {
  const what = (ROOT_KINDS as readonly string[]).includes(kind) ? ROOT_KIND_TEXT[kind as KnownRootKind] : kind ? `a root of kind ${kind}` : "a root";
  const entry = readEntry(usage);
  return `a root (${what}${entry ? `: ${entryText(entry)}` : ""})`;
}

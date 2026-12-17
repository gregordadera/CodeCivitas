/**
 * Readers and lens data for the findings of the provider's insight producers (`include: ["insights"]`, AICB
 * 0.5.530.215): per type and member at most 10 lines with producer, severity,
 * state and the producer's text, `insightsTotal` beyond that.
 *
 * The state decides how a line is shown: `open` and `inProgress` stand (the finding is still there), `suppressed` (by
 * design) and `dismissed` (seen) are tolerated and shown greyed, `resolved` is done. A state or severity a reader does
 * not know is kept as written and counted under `other`, never read as open. With `triage: "notRead"` no triage was
 * read and every line reads open: that says nothing about what a team tolerates. Pure functions; the model is never
 * changed.
 */

import { INSIGHT_SEVERITIES, type Insight, type Member, type Model, type TypeNode } from "./model.js";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const WORD = /^[a-z][a-zA-Z0-9]*$/;

/** How a line stands: still there, tolerated (suppressed or dismissed), done, or a state the reader does not know. */
export type InsightStanding = "open" | "tolerated" | "resolved" | "other";

export function insightStanding(state: string): InsightStanding {
  switch (state) {
    case "open":
    case "inProgress":
      return "open";
    case "suppressed":
    case "dismissed":
      return "tolerated";
    case "resolved":
      return "resolved";
    default:
      return "other";
  }
}

/** The insight lines of a node as written; a line without producer, severity, state or text is dropped. */
export function readInsights(raw: unknown): Insight[] {
  if (!Array.isArray(raw)) return [];
  const out: Insight[] = [];
  for (const i of raw) {
    if (!isObject(i) || !isText(i.producer) || typeof i.severity !== "string" || !WORD.test(i.severity) || typeof i.state !== "string" || !WORD.test(i.state) || typeof i.text !== "string") continue;
    const line: Insight = { producer: i.producer, severity: i.severity, state: i.state, text: i.text };
    if (isText(i.member)) line.member = i.member;
    out.push(line);
  }
  return out;
}

/** The lines of one node. */
export interface NodeInsights {
  /** As the provider ordered them: open lines first, then by severity. */
  items: Insight[];
  /** All lines on the node, never fewer than listed. */
  total: number;
  capped: boolean;
  /** Listed lines per standing. */
  open: number;
  tolerated: number;
  resolved: number;
  other: number;
  /** The most severe known severity of a standing line, or null. */
  worstOpen: string | null;
}

const severityRank = (s: string): number => {
  const i = (INSIGHT_SEVERITIES as readonly string[]).indexOf(s);
  return i < 0 ? INSIGHT_SEVERITIES.length : i;
};

/** The insights of a node, or null when none is listed. */
export function insightsOf(node: { insights?: unknown; insightsTotal?: unknown }): NodeInsights | null {
  const items = readInsights(node.insights);
  if (items.length === 0) return null;
  const total = isCount(node.insightsTotal) && node.insightsTotal >= items.length ? node.insightsTotal : items.length;
  const out: NodeInsights = { items, total, capped: total > items.length, open: 0, tolerated: 0, resolved: 0, other: 0, worstOpen: null };
  for (const i of items) {
    const s = insightStanding(i.state);
    out[s]++;
    if (s === "open" && severityRank(i.severity) < INSIGHT_SEVERITIES.length && (out.worstOpen === null || severityRank(i.severity) < severityRank(out.worstOpen))) out.worstOpen = i.severity;
  }
  return out;
}

export interface InsightsLens {
  /** `read`, `notRead`, or as written; null when the model does not say. */
  triage: string | null;
  /**
   * With a triage that was read: whether it knows the solution. `false`: it holds nothing for this solution, so every
   * line is open for that reason. Null when the model does not say.
   */
  solutionKnown: boolean | null;
  /** Producers that failed in the provider's run: their findings are missing, which is not "no findings". */
  degradedProducers: string[];
  /** Per type and member ID with lines. */
  byType: Record<string, NodeInsights>;
  byMember: Record<string, NodeInsights>;
  /** Listed lines per producer and standing, counted from the nodes. */
  byProducer: Record<string, Record<InsightStanding, number>>;
  /** Listed lines per standing, and lines the nodes have beyond their lists. */
  listed: Record<InsightStanding, number>;
  beyondLists: number;
  /** The producers as the provider lists them, with their titles (which name the thresholds). */
  producers: { id: string; severity?: string; title?: string; findings?: number; unplaced?: number }[];
  /** The profile's thresholds by name; empty when the model does not say. */
  thresholds: Record<string, number>;
  profile: string | null;
  /** Lines on no node, as the provider counted them. */
  unplaced: number;
}

/** The lens data of insights; null without `analyses.insights`. */
export function insightsLens(model: Pick<Model, "types" | "members" | "analyses">): InsightsLens | null {
  const a = model.analyses?.insights;
  if (!isObject(a) || !isCount(a.version) || a.version < 1) return null;
  const out: InsightsLens = {
    triage: typeof a.triage === "string" && WORD.test(a.triage) ? a.triage : null,
    solutionKnown: typeof a.solutionKnown === "boolean" ? a.solutionKnown : null,
    degradedProducers: Array.isArray(a.degradedProducers) ? a.degradedProducers.filter((p): p is string => typeof p === "string" && p !== "").slice(0, 100) : [],
    byType: {},
    byMember: {},
    byProducer: {},
    listed: { open: 0, tolerated: 0, resolved: 0, other: 0 },
    beyondLists: 0,
    producers: [],
    thresholds: {},
    profile: null,
    unplaced: 0,
  };
  const take = (id: string, node: { insights?: unknown; insightsTotal?: unknown }, into: Record<string, NodeInsights>) => {
    const n = insightsOf(node);
    if (!n) return;
    into[id] = n;
    out.beyondLists += n.total - n.items.length;
    for (const i of n.items) {
      const s = insightStanding(i.state);
      out.listed[s]++;
      (out.byProducer[i.producer] ??= { open: 0, tolerated: 0, resolved: 0, other: 0 })[s]++;
    }
  };
  for (const t of model.types as TypeNode[]) take(t.id, t, out.byType);
  for (const m of (model.members ?? []) as Member[]) take(m.id, m, out.byMember);
  for (const p of Array.isArray(a.producers) ? a.producers : []) {
    if (!isObject(p) || !isText(p.id)) continue;
    const row: InsightsLens["producers"][number] = { id: p.id };
    if (isText(p.severity)) row.severity = p.severity;
    if (isText(p.title)) row.title = p.title;
    if (isCount(p.findings)) row.findings = p.findings;
    if (isCount(p.unplaced)) row.unplaced = p.unplaced;
    out.producers.push(row);
  }
  if (isObject(a.profile)) {
    if (isText(a.profile.name)) out.profile = a.profile.name;
    else if (isText(a.profile.id)) out.profile = a.profile.id;
    if (isObject(a.profile.thresholds)) for (const [k, v] of Object.entries(a.profile.thresholds)) if (typeof v === "number" && Number.isFinite(v)) out.thresholds[k] = v;
  }
  if (isObject(a.unplaced)) for (const v of Object.values(a.unplaced)) if (isCount(v)) out.unplaced += v;
  return out;
}

/** The lines of a node that still stand (open, in progress), then the tolerated ones: what a card lists in order. */
export function insightsInOrder(n: NodeInsights): { standing: Insight[]; tolerated: Insight[]; resolved: Insight[]; other: Insight[] } {
  const out = { standing: [] as Insight[], tolerated: [] as Insight[], resolved: [] as Insight[], other: [] as Insight[] };
  for (const i of n.items) {
    const s = insightStanding(i.state);
    (s === "open" ? out.standing : out[s]).push(i);
  }
  return out;
}

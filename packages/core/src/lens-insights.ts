/**
 * The data of the sight Findings of the lens Health (AICB 0.5.530.215): the
 * findings of the provider's insight producers per building (long methods, fat interfaces, many parameters, ...),
 * marked when open, grey when tolerated (suppressed by design, dismissed as seen), and resolved ones apart.
 *
 * A building takes the lines on the type and on its members (its floors). Its stage, first that holds:
 * - `open` with the worst severity of an open line (`inProgress` counts as open: the finding is still there);
 * - `other`: a line in a state the reader does not know, never read as open or tolerated;
 * - `tolerated`, `resolved`;
 * - none (absent from `byType`).
 * A node lists at most 10 lines, open ones first; lines beyond its list are counted (`beyond`), their state is not
 * known, unless the list holds no open line (then none beyond is open either).
 *
 * With `triage: "notRead"` no triage was read: every line is open because nothing was looked at, which says nothing
 * about what a team tolerates (`triageNote`).
 */

import {
  insightsLens,
  insightsOf,
  insightStanding,
  type InsightStanding,
  type InsightsLens,
  type NodeInsights,
} from "./insights.js";
import { ordinal } from "./lens-cycles.js";
import { INSIGHT_SEVERITIES, type Insight, type Model } from "./model.js";

export const FINDING_STAGES = ["open", "other", "tolerated", "resolved"] as const;
export type FindingStage = (typeof FINDING_STAGES)[number];

export interface TypeFindings {
  stage: FindingStage;
  /** With `open`: the worst known severity of an open line, or null when none is known. */
  worst: string | null;
  /** Listed lines on the type and its members, per standing. */
  open: number;
  tolerated: number;
  resolved: number;
  other: number;
  /** Lines beyond the lists of the type and its members (their state is not listed). */
  beyond: number;
  /** Members with lines (its floors). */
  members: string[];
}

export interface FindingRow {
  /** The type or member the line stands on. */
  node: string;
  /** The building. */
  type: string;
  line: Insight;
  standing: InsightStanding;
}

export interface FindingsFacts {
  /** `read`, `notRead`, as written, or null when the model does not say. */
  triage: string | null;
  /** Without a triage, every line reads open: said in the legend. */
  triageNote: string | null;
  byType: Record<string, TypeFindings>;
  /** Buildings per stage. */
  counts: Record<FindingStage, number>;
  /** Listed lines per standing, and lines beyond the lists. */
  lines: Record<InsightStanding, number> & { beyond: number };
  /** Per producer its title (with the threshold) and listed lines per standing, most open first. */
  producers: { id: string; title?: string; severity?: string; open: number; tolerated: number; resolved: number; other: number }[];
  /** Open lines, worst severity first, then by producer and node, at most `FINDING_ROWS_MAX`; tolerated ones apart. */
  open: FindingRow[];
  tolerated: FindingRow[];
  resolved: FindingRow[];
  openTotal: number;
  /** Lines on no node, as the provider counted them. */
  unplaced: number;
  profile: string | null;
  thresholds: Record<string, number>;
}

export const FINDING_ROWS_MAX = 500;

const severityRank = (s: string): number => {
  const i = (INSIGHT_SEVERITIES as readonly string[]).indexOf(s);
  return i < 0 ? INSIGHT_SEVERITIES.length : i;
};

/** The sentence for a model whose triage was not read; null when it was or the model does not say. */
export function triageNote(triage: string | null): string | null {
  return triage === "notRead"
    ? "No triage was read: every line counts as open because nobody's decisions were read, not because nothing is tolerated."
    : null;
}

const cache = new WeakMap<object, FindingsFacts | null>();

/** The lens data of Findings; null without `analyses.insights`. Kept per model. */
export function findingsFacts(model: Pick<Model, "types" | "members" | "analyses">, lens: InsightsLens | null = null): FindingsFacts | null {
  if (cache.has(model)) return cache.get(model)!;
  const ins = lens ?? insightsLens(model);
  if (!ins) {
    cache.set(model, null);
    return null;
  }
  const byType: Record<string, TypeFindings> = {};
  const rows: FindingRow[] = [];
  const typeOfMember = new Map<string, string>();
  for (const m of model.members ?? []) if (ins.byMember[m.id] !== undefined) typeOfMember.set(m.id, m.type);
  const take = (node: string, type: string, n: NodeInsights, member: boolean) => {
    let f = byType[type];
    if (!f) byType[type] = f = { stage: "resolved", worst: null, open: 0, tolerated: 0, resolved: 0, other: 0, beyond: 0, members: [] };
    f.open += n.open;
    f.tolerated += n.tolerated;
    f.resolved += n.resolved;
    f.other += n.other;
    f.beyond += n.total - n.items.length;
    if (member) f.members.push(node);
    if (n.worstOpen !== null && (f.worst === null || severityRank(n.worstOpen) < severityRank(f.worst))) f.worst = n.worstOpen;
    for (const line of n.items) rows.push({ node, type, line, standing: insightStanding(line.state) });
  };
  for (const [id, n] of Object.entries(ins.byType)) take(id, id, n, false);
  for (const [id, n] of Object.entries(ins.byMember)) {
    const type = typeOfMember.get(id);
    if (type) take(id, type, n, true);
  }
  const counts = { open: 0, other: 0, tolerated: 0, resolved: 0 } as Record<FindingStage, number>;
  for (const f of Object.values(byType)) {
    f.stage = f.open > 0 ? "open" : f.other > 0 ? "other" : f.tolerated > 0 ? "tolerated" : "resolved";
    if (f.stage !== "open") f.worst = null;
    f.members.sort(ordinal);
    counts[f.stage]++;
  }
  const byRow = (a: FindingRow, b: FindingRow) => severityRank(a.line.severity) - severityRank(b.line.severity) || ordinal(a.line.producer, b.line.producer) || ordinal(a.node, b.node) || ordinal(a.line.text, b.line.text);
  const of = (s: InsightStanding) => rows.filter((r) => r.standing === s).sort(byRow);
  const open = of("open");
  const titles = new Map(ins.producers.map((p) => [p.id, p] as const));
  const producers = Object.entries(ins.byProducer)
    .map(([id, c]) => {
      const p = titles.get(id);
      return { id, ...(p?.title ? { title: p.title } : {}), ...(p?.severity ? { severity: p.severity } : {}), ...c };
    })
    .sort((a, b) => b.open - a.open || ordinal(a.id, b.id));
  const out: FindingsFacts = {
    triage: ins.triage,
    triageNote: triageNote(ins.triage),
    byType,
    counts,
    lines: { ...ins.listed, beyond: ins.beyondLists },
    producers,
    open: open.slice(0, FINDING_ROWS_MAX),
    tolerated: of("tolerated").slice(0, FINDING_ROWS_MAX),
    resolved: of("resolved").slice(0, FINDING_ROWS_MAX),
    openTotal: open.length,
    unplaced: ins.unplaced,
    profile: ins.profile,
    thresholds: ins.thresholds,
  };
  cache.set(model, out);
  return out;
}

/** The lines of one node for a card, open first, then tolerated, resolved and those of an unknown state. */
export function findingLinesOf(node: { insights?: unknown; insightsTotal?: unknown }): { open: Insight[]; tolerated: Insight[]; resolved: Insight[]; other: Insight[]; beyond: number } {
  const n = insightsOf(node);
  const out = { open: [] as Insight[], tolerated: [] as Insight[], resolved: [] as Insight[], other: [] as Insight[], beyond: 0 };
  if (!n) return out;
  for (const i of n.items) out[insightStanding(i.state)].push(i);
  out.beyond = n.total - n.items.length;
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "3 open (worst warning), 1 tolerated; 4 more not listed": the line of a card; null without findings. */
export function findingsCardLine(f: TypeFindings | undefined): string | null {
  if (!f) return null;
  const parts: string[] = [];
  if (f.open > 0) parts.push(`${f.open.toLocaleString("en-US")} open${f.worst ? ` (worst ${f.worst})` : ""}`);
  if (f.other > 0) parts.push(`${f.other.toLocaleString("en-US")} in a state not known`);
  if (f.tolerated > 0) parts.push(`${f.tolerated.toLocaleString("en-US")} tolerated`);
  if (f.resolved > 0) parts.push(`${f.resolved.toLocaleString("en-US")} resolved`);
  return `Findings: ${parts.join(", ")}${f.beyond > 0 ? `; ${plural(f.beyond, "more line")} not listed` : ""}.`;
}

/** The line `look` says once for the model. */
export function findingsSummaryLine(f: FindingsFacts): string {
  const c = f.counts;
  const top = f.producers.slice(0, 3).map((p) => `${p.id} ${p.open.toLocaleString("en-US")}`).join(", ");
  const triage = f.triageNote ? ` ${f.triageNote}` : "";
  return `Findings: ${plural(c.open, "building")} with open lines, ${c.tolerated.toLocaleString("en-US")} only tolerated, ${c.resolved.toLocaleString("en-US")} only resolved${c.other > 0 ? `, ${c.other.toLocaleString("en-US")} in a state not known` : ""}; ${plural(f.lines.open, "open line")}${top ? ` (most: ${top})` : ""}.${triage}`;
}

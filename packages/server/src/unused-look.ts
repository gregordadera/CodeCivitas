/**
 * What `look` says in the lens Unused. The agent reads it to know what the user sees, and can then check a candidate
 * with its own tools before it says anything about it.
 *
 * - Stage 2, when the city carries the verdict of the provider's analysis (`usage`): the counts by confidence and
 *   level, what was not judged, where the verdict comes from, and the largest candidates with ID, level and reason.
 * - Stage 1 otherwise: the fact from the type relations (no other type refers to them), labelled as one.
 * - A selected type: one sentence on it, in either stage (`unusedSelectionLine`).
 */

import {
  approximateUnused,
  cityGraph,
  hasUsage,
  linesOf,
  NodeKind,
  ROOT_KIND_TEXT,
  rootKindOf,
  UsageCode,
  usageCodeOf,
  summarizeUsage,
  UnusedState,
  unusedSummary,
  USAGE_DOUBT_TEXT,
  USAGE_REASON_TEXT,
  usageCandidates,
  usageSourceText,
  unusedBuildings,
  type UnusedBuilding,
  type CityPackage,
  type KeptElsewhere,
  type UsageCandidate,
} from "@codecivitas/core";
import { reachOf, throughText } from "./reach-look.js";

const LARGEST = 5;
const number = (n: number) => n.toLocaleString("en-US");
const count = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

/** "type, likely, no references, island of 3, 120 lines" */
function describe(c: UsageCandidate): string {
  const parts: string[] = [c.level, c.confidence];
  parts.push(...c.reasons.map((r) => USAGE_REASON_TEXT[r].short));
  if (c.doubts.length > 0) parts.push(`doubt: ${c.doubts.map((d) => USAGE_DOUBT_TEXT[d].short).join(", ")}`);
  if (c.island !== undefined) parts.push(`island of ${c.island}`);
  parts.push(`${c.linesAtLeast ? "at least " : ""}${count(c.lines, "line")}`);
  return parts.join(", ");
}

/**
 * The lines of `look` for the lens Unused. `label` gives the name of a type by ID; `keptElsewhere` names what the
 * user keeps outside the model (local notes, note lines not analysed yet).
 */
export function unusedLook(city: CityPackage | null, label: (id: string) => string, keptElsewhere?: KeptElsewhere): string[] {
  if (!hasUsage(city)) return approximationLook(city, label);
  const info = city.usageInfo;
  const candidates = usageCandidates(city, keptElsewhere);
  const s = summarizeUsage(city, candidates);
  const head = [`${count(s.candidates, "candidate")}${s.lines > 0 ? `, ${s.linesAtLeast ? "at least" : "about"} ${number(s.lines)} lines` : ""}`];
  if (s.candidates > 0) {
    const levels = [`${number(s.likely)} likely, ${number(s.possible)} possible`];
    if (s.testsOnly > 0) levels.push(`${number(s.testsOnly)} of them used by tests only`);
    levels.push(s.members > 0 ? `${count(s.types, "type")}, ${count(s.members, "member")} in ${count(s.typesWithMembers, "used type")}` : count(s.types, "type"));
    if (s.islands > 0) levels.push(count(s.islands, "island"));
    head.push(levels.join("; "));
  }
  const out = [
    `Unused (${usageSourceText(info)}): ${head.join(": ")}${s.kept > 0 ? `; ${number(s.kept)} kept on purpose` : ""}. Candidates, not proof: check one with your own tools before you call it unused.`,
  ];
  if (s.notJudged > 0) {
    const why = ["test projects", "generated code"];
    if (info.notJudgedProjects > 0) why.push(`${count(info.notJudgedProjects, "project")} that code outside the analysis could use`);
    out.push(`Not judged: ${count(s.notJudged, "type")} (${why.join(", ")}).`);
  }
  const roots = Object.entries(info.roots).filter(([, n]) => n > 0);
  if (roots.length > 0) out.push(`Roots of the analysis: ${roots.map(([kind, n]) => `${number(n)} ${kind}`).join(", ")}.`);
  // The buildings the window names in the dusk, in its order, then the single candidates.
  const buildings = unusedBuildings(city, candidates).slice(0, LARGEST);
  if (buildings.length > 0) {
    const building = (b: UnusedBuilding) => {
      const id = city.strings[city.idRef[b.node]!]!;
      if (b.type) return `${label(id)} = ${id} (${describe(b.type)})`;
      const top = b.members.reduce((x, y) => (y.lines > x.lines ? y : x));
      return `${label(id)} = ${id} (a used type: ${count(b.members.length, "unused member")}, ${count(b.lines, "line")}; largest ${top.name} = ${top.id}, ${top.confidence}, ${count(top.lines, "line")})`;
    };
    out.push(`Largest buildings, as the window names them (by lines: a candidate type by its own, a used type by those of its unused members; the user's filter may narrow them): ${buildings.map(building).join("; ")}.`);
  }
  const open = candidates.filter((c) => c.confidence !== "kept");
  if (open.length > 0) out.push(`Single candidates in the order of the window's list (likely before possible, then by lines): ${open.slice(0, LARGEST).map((c) => `${c.name} = ${c.id} (${describe(c)})`).join("; ")}.`);
  const kept = candidates.filter((c) => c.confidence === "kept");
  if (kept.length > 0) out.push(`Kept on purpose: ${kept.slice(0, LARGEST).map((c) => `${c.name} = ${c.id}${c.note ? ` ("${c.note}")` : ""}`).join("; ")}${kept.length > LARGEST ? ` and ${kept.length - LARGEST} more` : ""}`);
  if (info.limits.length > 0) out.push(`Limits of the analysis: ${info.limits.join(" ")}`);
  return out;
}

/**
 * The sentence of `look` in the lens Unused for the first selected type (or member): whether
 * it is a candidate and why, or why not, and the interfaces or base types it can be reached through with their users
 * (`reach-look.ts`) when nothing refers to it. The largest candidates `unusedLook` names may leave it out; this says
 * it either way. Null when nothing is selected or the selection is not a type or a candidate member.
 * `keptElsewhere` names what the user keeps outside the model (orders and local notes), as for `unusedLook`.
 */
export function unusedSelectionLine(city: CityPackage | null, select: readonly string[], label: (id: string) => string, keptElsewhere?: KeptElsewhere): string | null {
  const id = select[0];
  if (id === undefined || !city) return null;
  if (hasUsage(city)) {
    const candidates = usageCandidates(city, keptElsewhere);
    const member = candidates.find((c) => c.level === "member" && c.id === id);
    if (member) return `${member.name} is a candidate: ${describeWithNote(member)}.`;
    const node = nodeOf(city, id);
    if (node === null) return null;
    const verdict = city.usage[node]!;
    const name = label(id);
    switch (usageCodeOf(verdict)) {
      case UsageCode.Unused:
      case UsageCode.TestsOnly: {
        const c = candidates.find((x) => x.level === "type" && x.node === node);
        return `${name} is a candidate${c ? `: ${describeWithNote(c)}` : ""}${reachClause(city, id, label)}.`;
      }
      case UsageCode.Used: {
        const members = candidates.filter((c) => c.level === "member" && c.node === node && c.confidence !== "kept");
        const of = members.length > 0 ? `; ${members.length === 1 ? "1 of its members is" : `${number(members.length)} of its members are`}: ${members.slice(0, 3).map((c) => `${c.name} = ${c.id} (${c.confidence})`).join(", ")}${members.length > 3 ? ` and ${number(members.length - 3)} more` : ""}` : "";
        return `${name} is not a candidate: a root of the analysis reaches it${of}.`;
      }
      case UsageCode.Root: {
        const kind = rootKindOf(city.usageWhy[node]!);
        return `${name} is not a candidate: it is a root of the analysis${kind ? ` (${ROOT_KIND_TEXT[kind]})` : ""}.`;
      }
      case UsageCode.NotJudged:
        return `${name} was not judged (test projects, generated code and projects outside the analysis are not).`;
      default:
        return null;
    }
  }
  const a = approximateUnused(city);
  const node = nodeOf(city, id);
  if (!a || node === null) return null;
  const name = label(id);
  switch (a.state[node]) {
    case UnusedState.NoIncoming:
      return `${name} has no incoming relations: no other type refers to it${reachClause(city, id, label)}.`;
    case UnusedState.NoIncomingPublic:
      return `${name} has no incoming relations, but it is public: code outside the solution may use it${reachClause(city, id, label)}.`;
    case UnusedState.NotCounted:
      return `${name} is not counted: entry points, tests and generated types are left out.`;
    default:
      return `${name} has incoming relations: ${count(city.fanIn?.[node] ?? 0, "type refers", "types refer")} to it.`;
  }
}

/** "type, likely, no references, 120 lines", with the note of a kept one. */
function describeWithNote(c: UsageCandidate): string {
  return `${describe(c)}${c.note ? `; kept on purpose: "${c.note}"` : ""}`;
}

/** The building of an ID, or null. */
function nodeOf(city: CityPackage, id: string): number | null {
  const graph = cityGraph(city);
  const node = graph?.nodeOfId.get(id) ?? findNode(city, id);
  return node !== undefined && node !== null && city.kind[node] === NodeKind.Building ? node : null;
}

function findNode(city: CityPackage, id: string): number | null {
  for (let i = 0; i < city.nodeCount; i++) if (city.strings[city.idRef[i]!] === id) return i;
  return null;
}

/** "; it can still be reached through IFoo = id (interface; 3 users), if …" when nothing refers to it directly. */
function reachClause(city: CityPackage, id: string, label: (id: string) => string): string {
  const r = reachOf(city, id);
  if (!r || r.through.length === 0 || r.direct > 0) return "";
  return `; it can still be reached through ${throughText(r.through, label)}, if reflection or a DI scan creates it`;
}

/** Stage 1: the counts as a fact, what is not counted, and the largest types. */
function approximationLook(city: CityPackage | null, label: (id: string) => string): string[] {
  const a = approximateUnused(city);
  if (!a || !city) return ["Unused: the city has no relation counts yet."];
  const out = [
    `Unused: ${unusedSummary(a)}; not counted: ${a.notCounted} entry points, tests and generated types. A fact from type relations (no other type refers to them), not a verdict: reflection, DI and configuration are not checked.`,
  ];
  if (a.notAnalysed > 0) out.push(`${a.notAnalysed} ${a.notAnalysed === 1 ? "project was not analysed: its" : "projects were not analysed: their"} uses are missing.`);
  const largest: { id: string; lines: number; public: boolean }[] = [];
  for (let i = 0; i < city.nodeCount; i++) {
    const s = a.state[i];
    if (s === UnusedState.NoIncoming || s === UnusedState.NoIncomingPublic) largest.push({ id: city.strings[city.idRef[i]!]!, lines: linesOf(city, i) ?? 0, public: s === UnusedState.NoIncomingPublic });
  }
  largest.sort((x, y) => y.lines - x.lines);
  if (largest.length > 0) out.push(`Largest: ${largest.slice(0, LARGEST).map((c) => `${label(c.id)} = ${c.id} (${c.lines} lines${c.public ? ", public" : ""})`).join("; ")}`);
  return out;
}

/**
 * The lens Path (`lens-path.ts`): the facts of a way and the words of the answers, and a tour along a way.
 */

import { Flag, type CityPackage } from "./city.js";
import { gatesOf, START_KIND_TEXT, type StartKind } from "./lens-gates.js";
import { cityGraph } from "./lens-graph.js";
import { shareText } from "./lens-impact.js";
import type { KnownEdgeKind } from "./model.js";
import { cleanTourText, TOUR_LIMITS, TOUR_SCHEMA, type Tour, type TourStation } from "./tour.js";
import { sideGateOf } from "./lens-path-from-gates.js";
import { isStartGate, pathGraphOf } from "./lens-path-graph.js";
import type { PathResult, PathStep, PathWay, WayFacts } from "./lens-path-types.js";

// ---------------------------------------------------------------------------------------------------------------
// Facts and words

/** What a way consists of: kinds of steps, uncertain and dispatch steps, hubs, gates and tests in the middle. */
export function factsOf(city: CityPackage, way: PathWay): WayFacts {
  const gates = gatesOf(city);
  const graph = cityGraph(city);
  const pg = graph ? pathGraphOf(city, graph) : null;
  const f: WayFacts = { calls: 0, uses: 0, others: 0, injections: 0, events: 0, inherits: 0, uncertain: 0, dispatch: 0, hubs: [], tests: [], gates: [] };
  way.stations.forEach((s, i) => {
    const st = s.step;
    if (st) {
      if (st.kind === "call") f.calls++;
      else if (st.kind === "use") f.uses++;
      else if (st.kind === "dispatch") f.dispatch++;
      else {
        f.others++;
        if (st.kind === "inject") f.injections++;
        else if (st.kind === "event") f.events++;
        else f.inherits++;
      }
      if (st.uncertain) f.uncertain++;
    }
    if (i > 0 && i < way.stations.length - 1) {
      if (pg && pg.hub[s.node]) f.hubs.push(s.node);
      if (city.flags[s.node]! & Flag.Test) f.tests.push(s.node);
      if (gates && isStartGate(gates, s.node)) f.gates.push(s.node);
    }
  });
  return f;
}

const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** Words of a step between two stations: "A calls B", "A inherits from B", "A is implemented by B" (dispatch). */
export const STEP_TEXT: Record<KnownEdgeKind | "dispatch", string> = {
  call: "calls",
  use: "uses",
  inherit: "inherits from",
  inject: "gets injected",
  event: "handles or raises an event of",
  dispatch: "is implemented by",
};

/** "calls (12 locations)", "is implemented by (one of 3), uncertain". */
export function stepText(step: PathStep): string {
  let text = STEP_TEXT[step.kind];
  if (step.kind === "dispatch") {
    if (step.implementations && step.implementations > 1) text += ` (one of ${fmt(step.implementations)})`;
  } else if (step.locations > 0) text += ` (${plural(step.locations, "location")})`;
  return step.uncertain ? `${text}, uncertain` : text;
}

/** Why a way ranks where it does, in a few words: "only calls", "2 calls, 1 use, 1 dispatch step; 1 uncertain step". */
export function wayReasonText(f: WayFacts, hops: number): string {
  const parts: string[] = [];
  if (hops > 0 && f.calls === hops) parts.push("only calls");
  else {
    const kinds: string[] = [];
    if (f.calls > 0) kinds.push(plural(f.calls, "call"));
    if (f.injections > 0) kinds.push(plural(f.injections, "injection"));
    if (f.events > 0) kinds.push(plural(f.events, "event"));
    if (f.inherits > 0) kinds.push(f.inherits === 1 ? "1 inheritance" : `${fmt(f.inherits)} inheritances`);
    if (f.uses > 0) kinds.push(plural(f.uses, "use"));
    if (f.dispatch > 0) kinds.push(plural(f.dispatch, "dispatch step"));
    if (kinds.length > 0) parts.push(kinds.join(", "));
  }
  if (f.uncertain > 0) parts.push(plural(f.uncertain, "uncertain step"));
  if (f.hubs.length > 0) parts.push(`through ${plural(f.hubs.length, "hub")}`);
  if (f.gates.length > 0) parts.push(`through ${plural(f.gates.length, "gate")}`);
  if (f.tests.length > 0) parts.push(`through ${plural(f.tests.length, "test")}`);
  return parts.join("; ");
}

/** "3 steps". */
export const hopsText = (hops: number) => plural(hops, "step");

/** The words of a start kind or "test". */
export const startKindWord = (k: StartKind | "test") => (k === "test" ? "test" : START_KIND_TEXT[k].one);
/** "an entry point", "a request gate". */
export const withArticle = (word: string) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
const reachText = (n: number, of: number) => `${fmt(n)} of ${plural(of, "gate")} ${n === 1 ? "reaches" : "reach"} it`;

/** The sentence of the filter bar and of `show` for each question. `name` gives the label of a node. */
export function pathSummaryText(city: CityPackage, r: PathResult, name: (node: number) => string = (v) => city.strings[city.labelRef[v]!]!): string {
  if (r.mode === "gates") {
    if (!r.gates) return "no buildings yet";
    const t = r.gates.total;
    const top = r.gates.topLevel ? plural(r.gates.topLevel.files, "entry point") + " without a type" : "";
    if (t.gates === 0 && t.roots === 0) return top ? `no gate a type carries; ${top}` : "no gates known";
    return `${plural(t.gates, "gate")}${t.roots > 0 ? `, ${plural(t.roots, "other root")}` : ""}${top ? `, ${top}` : ""}`;
  }
  if (r.unknown.length > 0) return `not in the city: ${r.unknown.join(", ")}`;
  if (r.mode === "between" && r.toNode === null) return "select a second symbol: the way leads from the first to the second";
  if (r.mode === "gate" && r.test) return "it is a test: tests are starts of their own, no gate leads to them";
  if (r.mode === "gate" && !r.available && r.self) return `it is itself ${withArticle(startKindWord(r.self.kind))}`;
  if (!r.available) return "relations not known in this package";
  if (r.mode === "between") {
    if (r.same) return "the two selections share a type";
    const from = name(r.fromNode!);
    const to = name(r.toNode!);
    const round = (w: PathWay) => (w.around !== undefined ? ` round the hub ${name(w.around)}` : "");
    if (r.ways.length === 0 && r.limited) return `no way from ${from} to ${to} found within the search limit`;
    if (r.ways.length === 0) return r.back ? `no way from ${from} to ${to}; from ${to} to ${from} in ${hopsText(r.back.hops)}${round(r.back)}` : `no way between ${from} and ${to} in either direction`;
    const w = r.ways[0]!;
    if (w.around !== undefined) {
      const through = r.ways.find((x) => x.around === undefined);
      return `${hopsText(w.hops)} from ${from} to ${to}${round(w)}${through ? ` (${hopsText(through.hops)} through it)` : ""}`;
    }
    const more = r.equal > 1 ? `, ${r.equal >= 1e15 ? "very many" : fmt(r.equal)} equally short` : "";
    return `${hopsText(w.hops)} from ${from} to ${to}${more}${r.limited ? "; the search stopped at its limit" : ""}`;
  }
  if (r.mode === "gate") {
    const self = r.self ? `it is itself ${withArticle(startKindWord(r.self.kind))}` : "";
    if (r.gates.length > 0) {
      const g = r.gates[0]!;
      const side = sideGateOf(city, g);
      const where = side ? ` of the ${side.word} project ${side.project}` : "";
      const main = side && r.main ? ` (from the application: ${hopsText(r.main.way.hops)} from the ${startKindWord(r.main.kind)} ${name(r.main.node)})` : "";
      return `${self ? `${self}; ` : ""}${hopsText(g.way.hops)} from the ${startKindWord(g.kind)} ${name(g.node)}${where}${main}; ${reachText(r.reached.gates, r.gateCount)}`;
    }
    if (self) return self;
    if (r.enteredSelf) return "no gate a type carries reaches it, and it needs none: the top-level statements most likely start it";
    if (r.entered.length > 0) return `no gate a type carries reaches it; ${hopsText(r.entered[0]!.way.hops)} from ${name(r.entered[0]!.node)}, which the top-level statements most likely start`;
    if (r.roots.length > 0) return `no gate reaches it; ${hopsText(r.roots[0]!.way.hops)} from the ${startKindWord(r.roots[0]!.kind)} ${name(r.roots[0]!.node)}`;
    if (r.tests.length > 0) return `no gate reaches it, only tests: ${hopsText(r.tests[0]!.way.hops)} from ${name(r.tests[0]!.node)}`;
    return "no gate, root or test reaches it over type relations";
  }
  if (r.types === 0 && r.tests === 0) return "it depends on no other type of the solution";
  const s = r.stages;
  const parts = r.wide
    ? `${fmt(s[1]!)} direct, ${fmt(s[2]!)} at distance 2 and ${fmt(s[3]!)} more at distance 3 or more, ${shareText(r.share, r.solution)}`
    : [`${fmt(s[1]!)} direct`, ...(s[2]! > 0 || s[3]! > 0 ? [`${fmt(s[2]!)} at distance 2`] : []), ...(s[3]! > 0 ? [`${fmt(s[3]!)} at distance 3 or more (up to ${r.maxDistance})`] : [])].join(", ");
  return `leads to ${plural(r.types, "type")} (${parts})${r.tests > 0 ? `, ${plural(r.tests, "test")}` : ""}`;
}

/** One way in a line: "A = id → calls B = id → uses C = id". `named` gives the name (with ID) of a node. */
export function wayText(way: PathWay, named: (node: number) => string): string {
  return way.stations.map((s, i) => (i === 0 || !s.step ? named(s.node) : `${STEP_TEXT[s.step.kind]}${s.step.uncertain ? " (uncertain)" : ""} ${named(s.node)}`)).join(" → ");
}

/**
 * A tour along a way (`codecivitas.tour/0.1`, origin `generated`), for a later button "Walk this path": one station
 * per station of the way. Each shows the whole way (lens Path, the first and the last station selected, question
 * `between`), frames its station and marks it with its number and step; the text says where the step leads, with the
 * names as code, and the last station says that it is an approximation. A way longer than a tour holds
 * (`TOUR_LIMITS.stations`) keeps its first stations and its last, and says which are left out. Not wired to the tour
 * player here.
 */
export function pathTour(city: CityPackage, way: PathWay, title?: string): Tour {
  const id = (v: number) => city.strings[city.idRef[v]!]!;
  const label = (v: number) => city.strings[city.labelRef[v]!]!;
  // A name as code; one with a backtick stays plain text, as a code mark ends at the first backtick.
  const code = (v: number) => (label(v).includes("`") ? label(v) : `\`${label(v)}\``);
  const first = way.stations[0]!.node;
  const last = way.stations[way.stations.length - 1]!.node;
  const total = way.stations.length;
  const max = TOUR_LIMITS.stations;
  // The stations of the way in the tour: all, or the first max - 1 and the last.
  const shown = total <= max ? way.stations.map((_, i) => i) : [...Array.from({ length: max - 1 }, (_, i) => i), total - 1];
  const gap = total > max ? `stations ${max} to ${total - 1}` : "";
  const stations: TourStation[] = shown.map((i) => {
    const s = way.stations[i]!;
    const where = s.city >= 0 ? ` in ${code(s.city)}` : "";
    const before = i > 0 ? way.stations[i - 1]!.node : -1;
    let text: string;
    if (i === 0) {
      text = `The way starts at ${code(s.node)}${where}. ${hopsText(way.hops)} lead to ${code(last)}.`;
      if (gap) text += ` A tour holds ${max} stations: this one shows the first ${max - 1} and the last, ${gap} are left out.`;
    } else {
      const step = s.step!;
      const how = step.kind === "dispatch" ? `${code(before)} is implemented by ${code(s.node)}${step.implementations && step.implementations > 1 ? `, one of ${fmt(step.implementations)} implementations` : ""}` : `${code(before)} ${STEP_TEXT[step.kind]} ${code(s.node)}${step.locations > 0 ? ` at ${plural(step.locations, "place")}` : ""}`;
      const skipped = gap && i === total - 1 ? ` (${gap} are left out)` : "";
      text = `Station ${i + 1} of ${total}${skipped}: ${how}${where}.${step.uncertain ? " The provider marks this relation as uncertain." : ""}`;
      if (i === total - 1) text += "\n\nAn approximation over type relations: the way shows which type refers to which, not what runs at run time.";
    }
    const mark = i === 0 ? "1 · start" : `${i + 1} · ${s.step ? STEP_TEXT[s.step.kind] : ""}`;
    return {
      title: `${i + 1}. ${label(s.node)}`.slice(0, TOUR_LIMITS.stationTitle),
      scene: { select: [id(first), id(last)], lens: "path", path: "between", camera: { frame: [id(s.node)], distance: "building" }, marks: [{ at: id(s.node), text: mark }] },
      text: cleanTourText(text, TOUR_LIMITS.text),
      symbols: [...new Set([id(s.node), ...(before >= 0 ? [id(before)] : [])])],
    };
  });
  return {
    schema: TOUR_SCHEMA,
    title: cleanTourText(title ?? `From ${label(first)} to ${label(last)}`, TOUR_LIMITS.title),
    lang: "en",
    level: "developer",
    origin: "generated",
    stations,
  };
}

/** Per node the station number (1-based) on the way, 0 elsewhere: the numbers on the arcs of the view. */
export function stationNumbers(n: number, way: PathWay | null | undefined): Uint16Array {
  const out = new Uint16Array(n);
  way?.stations.forEach((s, i) => (out[s.node] = Math.min(0xffff, i + 1)));
  return out;
}

/**
 * Lens "relations": who uses this, and what does it use?
 *
 * This module holds the logic of the lens without DOM and without three.js:
 *
 * - `RelationsLens` decides what to ask the server for (focus arcs, or the main connections between cities
 *   when nothing is selected), how far ends collapse, and keeps the answer.
 * - `paintRelations` turns that answer into what the renderer needs: state bits and colours per node, the
 *   arcs, the labels at collapsed ends, and the numbers for the view report.
 *
 * **Colour by kind and warm/cool together.** Both are wanted, and they would fight for the same
 * channel. They are given to different things:
 *
 *   arcs      hue = kind of the relation (five colours, `ARC_KIND_COLORS`), taper = direction
 *   buildings warm = the focus depends on it, cool = it uses the focus (`RELATION_COLORS`)
 *
 * The kind is a property of the line, so the line carries it; a building can be reached by several kinds at
 * once, but it has exactly one role towards the focus, so the building carries the role. The arc palette leaves
 * out orange and sky blue, so no arc looks like a statement about direction. Districts and cities that stand
 * for collapsed ends carry the role colour on their plate and a label with the count.
 *
 * **One arc per pair.** Between two buildings every kind is a line of its own. As soon as one end is a district
 * or a city, the kinds of a pair are merged into one arc per direction, in the colour of the kind that carries
 * most code locations (one arc per pair on the current level). If there are still more arcs than can
 * be read, only the nearest and strongest are drawn and the report says so.
 */

import {
  DEFAULT_FOCUS,
  EDGE_KINDS,
  NodeKind,
  type Arc,
  type ArcGroup,
  type ArcQuery,
  type CityPackage,
  type KnownEdgeKind,
  type ResolvedScene,
} from "@codecivitas/core";
import { arcInk, ARC_KIND_COLORS, arcKindOrder } from "../render/arc-style.js";
import type { LensLight } from "../render/daylight.js";
import { NodeState, type ArcLabel, type LotMark, type RenderArc } from "../render/types.js";
import { localTable, messages } from "../i18n/i18n.js";

const m = messages("lens.relations", {
  call: { en: "calls", de: "ruft auf" },
  inherit: { en: "inherits or implements", de: "erbt oder implementiert" },
  use: { en: "uses the type", de: "benutzt den Typ" },
  inject: { en: "gets it injected", de: "bekommt ihn injiziert" },
  event: { en: "event", de: "Ereignis" },
  dependency: { en: "the focus depends on it", de: "der Fokus hängt davon ab" },
  dependent: { en: "it uses the focus", de: "benutzt den Fokus" },
  mutual: { en: "both", de: "beides" },
  width: { en: "thicker: more places in the code", de: "dicker: mehr Stellen im Code" },
  taper: { en: "narrows towards what is used", de: "wird zum Benutzten hin schmaler" },
  dashed: { en: "uncertain (reflection, dynamic call)", de: "unsicher (Reflection, dynamischer Aufruf)" },
  callers: { en: { one: "{count} caller", other: "{count} callers" }, de: "{count} Aufrufer" },
  subtypes: { en: { one: "{count} subtype", other: "{count} subtypes" }, de: { one: "{count} Untertyp", other: "{count} Untertypen" } },
  dependents: { en: { one: "{count} dependent", other: "{count} dependents" }, de: { one: "{count} abhängiger Typ", other: "{count} abhängige Typen" } },
  callees: { en: { one: "{count} callee", other: "{count} callees" }, de: { one: "{count} Aufgerufener", other: "{count} Aufgerufene" } },
  baseTypes: { en: { one: "{count} base type", other: "{count} base types" }, de: { one: "{count} Basistyp", other: "{count} Basistypen" } },
  dependencies: { en: { one: "{count} dependency", other: "{count} dependencies" }, de: { one: "{count} Abhängigkeit", other: "{count} Abhängigkeiten" } },
  groupIn: { en: "{parts} in {name}", de: "{parts} in {name}" },
});

// ---------------------------------------------------------------------------------------------------------
// Colours and legend

export type RelationRole = "dependency" | "dependent" | "mutual";

/**
 * Colours of the nodes around a focus. Warm: the focus depends on it. Cool: it uses the focus. The `Far`
 * variants are for nodes more than one hop away. `mutual`: both at the same distance.
 */
export const RELATION_COLORS = {
  dependency: "#ffb454",
  dependencyFar: "#a87f4b",
  dependent: "#6cc7ff",
  dependentFar: "#4f86ab",
  mutual: "#b4f5c8",
} as const;

export interface RelationLegend {
  arcs: { kind: KnownEdgeKind; color: string; label: string }[];
  nodes: { role: RelationRole; color: string; label: string }[];
  marks: { mark: "width" | "taper" | "dashed"; label: string }[];
}

const KIND_LABELS: Record<KnownEdgeKind, string> = localTable(() => ({ call: m("call"), inherit: m("inherit"), use: m("use"), inject: m("inject"), event: m("event") }));

/** Everything a legend needs to explain the lens (the legend itself is part of the interface). */
export function relationLegend(): RelationLegend {
  return {
    arcs: EDGE_KINDS.map((kind) => ({ kind, color: ARC_KIND_COLORS[kind], label: KIND_LABELS[kind] })),
    nodes: [
      { role: "dependency", color: RELATION_COLORS.dependency, label: m("dependency") },
      { role: "dependent", color: RELATION_COLORS.dependent, label: m("dependent") },
      { role: "mutual", color: RELATION_COLORS.mutual, label: m("mutual") },
    ],
    marks: [
      { mark: "width", label: m("width") },
      { mark: "taper", label: m("taper") },
      { mark: "dashed", label: m("dashed") },
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------
// What the lens shows

/**
 * `off`: no arcs (no model yet, or a lens that does not draw relations).
 * `overview`: day view, the main connections between cities as ink.
 * `network`: relations lens without a selection, the main connections coloured by kind.
 * `focus`: relations lens with a selection.
 */
export type RelationsMode = "off" | "overview" | "network" | "focus";

export interface RelationsContext {
  city: CityPackage | null;
  indexOf(id: string): number | undefined;
  scene: ResolvedScene;
  /** Dark mode: the ink of the main connections is light, for the dark ground of the night. */
  night?: boolean;
}

export interface RelationsResult {
  mode: RelationsMode;
  arcs: readonly Arc[];
  groups: readonly ArcGroup[];
  truncated: boolean;
  /** The arcs for the focus are still on their way. */
  pending: boolean;
}

export interface RelationPaint {
  mode: RelationsMode;
  /** What the lens asks for: `day` to look, `dusk` to ask. The appearance turns it into a time of day. */
  daylight: LensLight;
  /** `NodeState` bits per node (dimmed, hidden, highlighted), or null if the lens marks nothing. */
  states: Uint8Array | null;
  /** Colour override per node as index into `palette`, or null for the base colours. */
  colors: Uint16Array | null;
  palette: string[] | undefined;
  /** The palette rises with the strength of what it says (a tiered lens): the mini map shows the strongest colour. */
  strongest?: boolean;
  arcs: RenderArc[];
  labels: ArcLabel[];
  /** Frames on the ground the lens puts on lots (Architecture: districts and cities in cycles); none if absent. */
  marks?: LotMark[];
  /** Arcs that end at the selection, and arcs that start there. */
  incoming: number;
  outgoing: number;
  truncated: boolean;
}

/** At most this many related buildings are named; the nearest and strongest first. */
export const NAMED_BUILDINGS_MAX = 30;
/** Ink of the label at the focus itself. */
export const FOCUS_LABEL_COLOR = "#ffffff";

/** A node related in both directions counts as one-sided if one side carries this many times the code locations. */
export const MUTUAL_RATIO = 4;

/** At most this many arcs are drawn around a focus; beyond that the nearest and strongest stay. */
export const SHOWN_ARCS_MAX = 110;
/** Related buildings more than one hop away that are named. */
export const NAMED_FAR_MAX = 8;

/** More arcs than this around a focus and the far ends collapse one level further. */
export const COLLAPSE_ABOVE = 60;
/** The overview shows at most this many connections between cities, … */
export const MAIN_CONNECTIONS_MAX = 30;
/** … and about this many per city. */
export const MAIN_CONNECTIONS_PER_CITY = 1.2;

/** Widths of the main connections; they stay slimmer than focus arcs so the city remains the picture. */
export const OVERVIEW_MIN_WIDTH_PX = 1.4;
export const OVERVIEW_MAX_WIDTH_PX = 6;
export const OVERVIEW_DAY_OPACITY = 0.5;

const NEXT_LEVEL: Record<ArcQuery["collapse"], ArcQuery["collapse"] | null> = { building: "district", district: "city", city: null };

export function relationsMode(ctx: RelationsContext): RelationsMode {
  const { city, scene } = ctx;
  if (!city || city.stage !== "full") return "off";
  if (scene.lens === "overview") return "overview";
  if (scene.lens !== "relations") return "off";
  return scene.select.some((id) => ctx.indexOf(id) !== undefined) ? "focus" : "network";
}

/**
 * Where collapsing starts: at the level of the coarsest selected node. Around a building every arc is worth
 * seeing, around a whole project one line per class relation would hide the city.
 */
export function collapseLevel(city: CityPackage, selected: readonly number[]): ArcQuery["collapse"] {
  let coarsest: number = NodeKind.Building;
  for (const i of selected) coarsest = Math.min(coarsest, city.kind[i]!);
  return coarsest <= NodeKind.City ? "city" : coarsest === NodeKind.District ? "district" : "building";
}

/** Asks for arcs and keeps the answer. One instance per view. */
export class RelationsLens {
  private arcList: Arc[] = [];
  private groupList: ArcGroup[] = [];
  private cut = false;
  private mode: RelationsMode = "off";
  private pendingId: string | null = null;
  private level: ArcQuery["collapse"] = "building";
  private opened: string[] = [];
  /** City and first query of the current answer; the same question is not asked twice. */
  private askedCity: CityPackage | null = null;
  private askedKey = "";

  constructor(
    private readonly send: (requestId: string, query: ArcQuery) => void,
    private readonly nextId: () => string,
  ) {}

  get arcs(): readonly Arc[] {
    return this.arcList;
  }
  get truncated(): boolean {
    return this.cut;
  }
  /** Level the far ends of the current answer collapse to. */
  get collapse(): ArcQuery["collapse"] {
    return this.level;
  }
  /** True while the arcs for a focus are on their way; a scene is confirmed only after they arrived. */
  get pending(): boolean {
    return this.pendingId !== null && this.mode === "focus";
  }
  get result(): RelationsResult {
    return { mode: this.mode, arcs: this.arcList, groups: this.groupList, truncated: this.cut, pending: this.pending };
  }

  /** Is this node a collapsed end that `expand` can open? */
  isCollapsed(id: string): boolean {
    return this.mode === "focus" && this.groupList.some((g) => g.id === id);
  }

  /** Call when selection, lens, focus settings or the city changed. Returns true if the arcs were reset. */
  request(ctx: RelationsContext): boolean {
    const mode = relationsMode(ctx);
    const level = mode === "focus" ? collapseLevel(ctx.city!, this.selected(ctx)) : "city";
    const query = mode === "off" ? null : this.query(ctx, mode, level, []);
    const key = `${mode}:${JSON.stringify(query)}`;
    if (key === this.askedKey && ctx.city === this.askedCity) return false;
    this.askedKey = key;
    this.askedCity = ctx.city;
    this.mode = mode;
    this.level = level;
    this.opened = [];
    this.arcList = [];
    this.groupList = [];
    this.cut = false;
    this.pendingId = null;
    if (query) this.ask(query);
    return true;
  }

  /** Opens a collapsed end: the types in that district or city are shown one by one. */
  expand(ctx: RelationsContext, id: string): boolean {
    if (!this.isCollapsed(id) || this.opened.includes(id)) return false;
    this.opened = [...this.opened, id];
    this.ask(this.query(ctx, "focus", this.level, this.opened));
    return true;
  }

  /** Takes an `arcs` answer. Returns false if it does not answer the current request. */
  receive(ctx: RelationsContext, requestId: string, arcs: Arc[], truncated: boolean, groups: ArcGroup[] = []): boolean {
    if (requestId !== this.pendingId) return false;
    this.pendingId = null;
    const next = NEXT_LEVEL[this.level];
    if (this.mode === "focus" && this.opened.length === 0 && next !== null && (arcs.length > COLLAPSE_ABOVE || truncated)) {
      // Too many lines to read: ask again with the far ends collapsed one level further.
      this.level = next;
      this.ask(this.query(ctx, "focus", next, []));
      return true;
    }
    this.arcList = arcs;
    this.groupList = groups;
    this.cut = truncated;
    return true;
  }

  /** The server answered the request with an error. Returns false if it was not the current request. */
  fail(requestId: string): boolean {
    if (requestId !== this.pendingId) return false;
    this.pendingId = null;
    this.askedKey = ""; // nothing was answered, so the same question may be asked again
    return true;
  }

  paint(ctx: RelationsContext): RelationPaint {
    return paintRelations(ctx, this.result);
  }

  private selected(ctx: RelationsContext): number[] {
    const out: number[] = [];
    for (const id of ctx.scene.select) {
      const i = ctx.indexOf(id);
      if (i !== undefined) out.push(i);
    }
    return out;
  }

  private query(ctx: RelationsContext, mode: RelationsMode, collapse: ArcQuery["collapse"], expand: string[]): ArcQuery {
    const focus = ctx.scene.focus ?? DEFAULT_FOCUS;
    const kinds = mode !== "overview" && focus.kinds?.length ? { kinds: focus.kinds } : {};
    if (mode !== "focus") return { from: [], direction: "both", depth: 1, collapse: "city", ...kinds };
    return { from: [...ctx.scene.select], direction: focus.direction, depth: focus.depth, collapse, ...kinds, ...(expand.length > 0 ? { expand } : {}) };
  }

  private ask(query: ArcQuery): void {
    this.pendingId = this.nextId();
    this.send(this.pendingId, query);
  }
}

// ---------------------------------------------------------------------------------------------------------
// From arcs to states, colours and labels

/** An aggregated endpoint stands for its whole area. Keep its parent plates visible too. */
function keepRelationArea(city: CityPackage, keep: Uint8Array, node: number): void {
  keep.fill(1, node, city.subtreeEnd[node]!);
  for (let i = city.parent[node]!; i >= 0 && !keep[i]; i = city.parent[i]!) keep[i] = 1;
}

/** What the lens shows for a result. Pure: the same input gives the same paint. */
export function paintRelations(ctx: RelationsContext, result: RelationsResult): RelationPaint {
  const { city, scene } = ctx;
  const paint: RelationPaint = {
    mode: result.mode,
    daylight: scene.lens === "relations" ? "dusk" : "day",
    states: null,
    colors: null,
    palette: undefined,
    arcs: [],
    labels: [],
    incoming: 0,
    outgoing: 0,
    truncated: result.truncated,
  };
  if (!city || result.mode === "off") return paint;
  if (result.mode !== "focus") {
    paint.arcs = mainConnections(ctx, result.arcs, result.mode === "overview");
    if (result.mode === "network" && scene.focus?.rest === "isolate" && paint.arcs.length) {
      const keep = new Uint8Array(city.nodeCount);
      for (const { from, to } of paint.arcs) {
        keepRelationArea(city, keep, from);
        keepRelationArea(city, keep, to);
      }
      paint.states = Uint8Array.from(keep, (on) => on ? 0 : NodeState.Hidden);
    }
    return paint;
  }
  // While the first answer is on its way nothing is dimmed yet, so the city does not flicker.
  if (result.pending && result.arcs.length === 0) return paint;

  const n = city.nodeCount;
  const { kind, subtreeEnd } = city;
  const inFocus = new Uint8Array(n);
  const keep = new Uint8Array(n);
  const selected: number[] = [];
  for (const id of scene.select) {
    const i = ctx.indexOf(id);
    if (i === undefined) continue;
    selected.push(i);
    inFocus[i] = 1;
    keepRelationArea(city, keep, i);
  }

  // Role of every arc end: hops on the "depends on" side (warm) and on the "is used by" side (cool).
  const warm = new Uint8Array(n);
  const cool = new Uint8Array(n);
  const fromKinds = new Uint8Array(n);
  const toKinds = new Uint8Array(n);
  const weight = new Float64Array(n); // code locations behind the arcs of a node
  const warmWeight = new Float64Array(n);
  const coolWeight = new Float64Array(n);
  for (const arc of result.arcs) {
    const a = ctx.indexOf(arc.from);
    const b = ctx.indexOf(arc.to);
    if (a === undefined || b === undefined) continue;
    const bit = 1 << arcKindOrder(arc.kind);
    fromKinds[a]! |= bit;
    toKinds[b]! |= bit;
  }
  const merged = mergePairs(ctx, result.arcs);
  const shown = merged.slice(0, SHOWN_ARCS_MAX);
  if (shown.length < merged.length) paint.truncated = true;
  for (const { from: a, to: b, arc } of shown) {
    paint.arcs.push({ from: a, to: b, arc });
    keepRelationArea(city, keep, a);
    keepRelationArea(city, keep, b);
    weight[a]! += arc.count;
    weight[b]! += arc.count;
    if (inFocus[b]) paint.incoming++;
    else if (inFocus[a]) paint.outgoing++;
    const d = Math.min(255, Math.max(1, arc.distance));
    const outward = inFocus[a] === 1 || (warm[a]! > 0 && warm[a]! < d);
    const inward = inFocus[b] === 1 || (cool[b]! > 0 && cool[b]! < d);
    if (outward && !inFocus[b]) {
      if (warm[b] === 0 || d < warm[b]!) warm[b] = d;
      warmWeight[b]! += arc.count;
    }
    if (inward && !inFocus[a]) {
      if (cool[a] === 0 || d < cool[a]!) cool[a] = d;
      coolWeight[a]! += arc.count;
    }
  }
  // A node on both sides at the same distance takes the colour of the side that clearly outweighs the other.
  for (let i = 1; i < n; i++) {
    if (warm[i] === 0 || warm[i] !== cool[i]) continue;
    if (warmWeight[i]! >= MUTUAL_RATIO * coolWeight[i]!) cool[i] = 0;
    else if (coolWeight[i]! >= MUTUAL_RATIO * warmWeight[i]!) warm[i] = 0;
  }

  const palette = [...city.palette, RELATION_COLORS.dependency, RELATION_COLORS.dependencyFar, RELATION_COLORS.dependent, RELATION_COLORS.dependentFar, RELATION_COLORS.mutual];
  const base = city.palette.length;
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  const isolate = (scene.focus ?? DEFAULT_FOCUS).rest === "isolate";
  for (let i = 1; i < n; i++) {
    if (!keep[i]) {
      states[i] = isolate ? NodeState.Hidden : NodeState.Dimmed;
      continue;
    }
    const slot = roleSlot(warm[i]!, cool[i]!);
    if (slot < 0) continue;
    colors[i] = base + slot;
    states[i] = NodeState.Highlighted;
  }
  // A selected district or city is the focus as a whole: its buildings stay lit in their own colours.
  for (const i of selected) {
    if (kind[i] === NodeKind.Building) continue;
    for (let j = i + 1; j < subtreeEnd[i]!; j++) if (kind[j] === NodeKind.Building) states[j] = NodeState.Highlighted;
  }

  // Labels, most important first: the focus, collapsed ends with their count, then the related buildings.
  for (const i of selected) paint.labels.push({ node: i, text: label(city, i), color: FOCUS_LABEL_COLOR });
  const roleColor = (i: number): { color: string } | Record<string, never> => {
    const slot = roleSlot(warm[i]!, cool[i]!);
    return slot >= 0 ? { color: palette[base + slot]! } : {};
  };
  for (const group of result.groups) {
    const i = ctx.indexOf(group.id);
    if (i === undefined || inFocus[i]) continue;
    const text = groupText(group, fromKinds[i]!, toKinds[i]!, label(city, i));
    if (text) paint.labels.push({ node: i, text, ...roleColor(i) });
  }
  const named: number[] = [];
  for (let i = 1; i < n; i++) if (kind[i] === NodeKind.Building && !inFocus[i] && (warm[i]! > 0 || cool[i]! > 0)) named.push(i);
  const hops = (i: number) => Math.min(warm[i]! || 255, cool[i]! || 255);
  named.sort((x, y) => hops(x) - hops(y) || weight[y]! - weight[x]! || x - y);
  let far = 0;
  for (const i of named.slice(0, NAMED_BUILDINGS_MAX)) {
    if (hops(i) > 1 && ++far > NAMED_FAR_MAX) break;
    paint.labels.push({ node: i, text: label(city, i), ...roleColor(i) });
  }

  paint.states = states;
  paint.colors = colors;
  paint.palette = palette;
  return paint;
}

/**
 * One arc per pair and direction where an end is a district or a city; arcs between two buildings stay as they
 * are. The merged arc takes the kind with the most code locations, the smallest distance, and is uncertain only
 * if all its parts are. Result: nearest first, then strongest.
 */
export function mergePairs(ctx: RelationsContext, arcs: readonly Arc[]): RenderArc[] {
  const city = ctx.city!;
  const out: RenderArc[] = [];
  const pairs = new Map<number, { item: RenderArc; strongest: number }>();
  for (const arc of arcs) {
    const from = ctx.indexOf(arc.from);
    const to = ctx.indexOf(arc.to);
    if (from === undefined || to === undefined) continue;
    if (city.kind[from] === NodeKind.Building && city.kind[to] === NodeKind.Building) {
      out.push({ from, to, arc });
      continue;
    }
    const key = from * city.nodeCount + to;
    const pair = pairs.get(key);
    if (!pair) {
      const item: RenderArc = { from, to, arc: { ...arc } };
      pairs.set(key, { item, strongest: arc.count });
      out.push(item);
      continue;
    }
    const sum = pair.item.arc;
    sum.count += arc.count;
    sum.edges += arc.edges;
    sum.uncertain &&= arc.uncertain;
    sum.distance = Math.min(sum.distance, arc.distance);
    if (arc.count > pair.strongest) {
      pair.strongest = arc.count;
      sum.kind = arc.kind;
    }
  }
  return out.sort((a, b) => a.arc.distance - b.arc.distance || b.arc.count - a.arc.count || a.from - b.from || a.to - b.to || arcKindOrder(a.arc.kind) - arcKindOrder(b.arc.kind));
}

/** Index into the five relation colours for a node with these hops; -1 if it has no role. */
function roleSlot(warm: number, cool: number): number {
  if (warm === 0 && cool === 0) return -1;
  if (warm > 0 && cool > 0 && warm === cool) return 4;
  const isWarm = cool === 0 || (warm > 0 && warm < cool);
  const hops = isWarm ? warm : cool;
  return (isWarm ? 0 : 2) + (hops > 1 ? 1 : 0);
}

/** Role of a node as `paintRelations` colours it, for tests and for lists. */
export function roleOfColor(paint: RelationPaint, city: CityPackage, node: number): { role: RelationRole; far: boolean } | null {
  if (!paint.colors) return null;
  const slot = paint.colors[node]! - city.palette.length;
  if (slot < 0) return null;
  return { role: slot === 4 ? "mutual" : slot < 2 ? "dependency" : "dependent", far: slot === 1 || slot === 3 };
}

/**
 * The main connections between cities: the strongest pairs, at most `MAIN_CONNECTIONS_MAX`, one arc per pair
 * and direction. The day view draws them as ink; the relations lens in the colour of the strongest kind.
 */
function mainConnections(ctx: RelationsContext, arcs: readonly Arc[], ink: boolean): RenderArc[] {
  const city = ctx.city!;
  let cities = 0;
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.City) cities++;
  const limit = Math.max(6, Math.min(MAIN_CONNECTIONS_MAX, Math.round(cities * MAIN_CONNECTIONS_PER_CITY)));

  interface Pair {
    from: number;
    to: number;
    count: number;
    edges: number;
    uncertain: boolean;
    kind: KnownEdgeKind;
    strongest: number;
  }
  const pairs = new Map<string, Pair>();
  for (const arc of arcs) {
    const from = ctx.indexOf(arc.from);
    const to = ctx.indexOf(arc.to);
    if (from === undefined || to === undefined) continue;
    const key = `${from}>${to}`;
    let pair = pairs.get(key);
    if (!pair) pairs.set(key, (pair = { from, to, count: 0, edges: 0, uncertain: true, kind: arc.kind, strongest: -1 }));
    pair.count += arc.count;
    pair.edges += arc.edges;
    pair.uncertain &&= arc.uncertain;
    if (arc.count > pair.strongest) {
      pair.strongest = arc.count;
      pair.kind = arc.kind;
    }
  }
  const top = [...pairs.values()].sort((a, b) => b.count - a.count || a.from - b.from || a.to - b.to).slice(0, limit);
  // Between cities every connection stands for many places in the code. The width therefore shows the weight
  // relative to the strongest connection on screen, not the absolute number.
  const strongest = Math.max(1, ...top.map((p) => p.count));
  const width = (count: number) => OVERVIEW_MIN_WIDTH_PX + (OVERVIEW_MAX_WIDTH_PX - OVERVIEW_MIN_WIDTH_PX) * Math.sqrt(count / strongest);
  const id = (i: number) => city.strings[city.idRef[i]!]!;
  return top.map((pair) => {
    const arc: Arc = { from: id(pair.from), to: id(pair.to), kind: pair.kind, count: pair.count, edges: pair.edges, uncertain: pair.uncertain, distance: 0 };
    const item: RenderArc = { from: pair.from, to: pair.to, arc, width: width(pair.count) };
    return ink ? { ...item, color: arcInk(ctx.night === true), opacity: OVERVIEW_DAY_OPACITY } : item;
  });
}

const LABEL_MAX = 26;

function label(city: CityPackage, node: number): string {
  const text = city.strings[city.labelRef[node]!] ?? "";
  return text.length > LABEL_MAX ? text.slice(0, LABEL_MAX - 1) + "…" : text;
}

const CALL = 1 << EDGE_KINDS.indexOf("call");
const INHERIT = 1 << EDGE_KINDS.indexOf("inherit");

/** "12 callers in Web": what stands behind a collapsed end, worded by the kinds of its arcs. */
function groupText(group: ArcGroup, fromKinds: number, toKinds: number, name: string): string {
  const parts: string[] = [];
  if (group.dependents > 0) parts.push(m(fromKinds === CALL ? "callers" : fromKinds === INHERIT ? "subtypes" : "dependents", { count: group.dependents }));
  if (group.dependencies > 0) parts.push(m(toKinds === CALL ? "callees" : toKinds === INHERIT ? "baseTypes" : "dependencies", { count: group.dependencies }));
  return parts.length > 0 ? m("groupIn", { parts: parts.join(", "), name }) : "";
}

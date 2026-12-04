/**
 * Relations from one floor: with a member chosen in an opened building, the relations lens shows who
 * calls or uses this member and what it calls or uses, instead of the relations of the whole type. Pure logic,
 * no DOM and no three.js; the data is the `member.relations` answer of the server.
 *
 * The grammar is the one of the type arcs (`relations.ts`): an arc points from what depends to what it
 * depends on and narrows that way, its colour is the kind, its width the number of places in the code, dashes
 * mean uncertain. Buildings carry the direction: warm = the member depends on something in it, cool = something
 * in it uses the member.
 *
 * Decisions:
 *
 * - **One arc per building, direction and kind.** Several members of one type that call the chosen member are one
 *   arc with their places in the code added up, as everywhere (always aggregated). The label at the far
 *   end names the member, or says how many there are.
 * - **The arc attaches to the floor, the far end to the roof.** At the opened building the arc starts at the
 *   height of the floor. The building at the other end is closed: its floors are not on screen, so a height there
 *   would point at nothing one can see. Its label names the member instead, and a click opens it there.
 * - **Relations inside the type draw no arcs.** Both ends are floors of the same body. A loop would sit on one
 *   facade and be hidden from the other side, or would have to follow the camera. The floors themselves say it:
 *   the ones the chosen member uses are warm, the ones that use it cool (`paintFloors`). Kind and count are in the
 *   name under the pointer and in the bar of the code panel.
 * - **Steps.** The focus setting "steps" does not apply: member relations are direct ones. Direction and kinds do.
 */

import {
  DEFAULT_FOCUS,
  NodeKind,
  type Arc,
  type KnownEdgeKind,
  type MemberRelation,
  type MemberRelations,
} from "@codecivitas/core";
import { arcKindOrder } from "../render/arc-style.js";
import { NodeState, type RenderArc } from "../render/types.js";
import {
  FOCUS_LABEL_COLOR,
  NAMED_BUILDINGS_MAX,
  RELATION_COLORS,
  SHOWN_ARCS_MAX,
  type RelationPaint,
  type RelationsContext,
} from "./relations.js";
import { messages } from "../i18n/i18n.js";

const m = messages("member-arcs", {
  // C# syntax: a constructor reads as it is written in the code, in both languages.
  constructor: { en: "new {owner}", de: "new {owner}" },
  members: { en: { one: "{owner} · {count} member", other: "{owner} · {count} members" }, de: "{owner} · {count} Member" },
});

export interface MemberFocus {
  /** Node index and ID of the opened building. */
  node: number;
  typeId: string;
  /** "InvoiceService.Issue", for the label at the building. */
  label: string;
  relations: MemberRelations;
  /** Metres above the ground at which the arcs attach to the opened building; missing = at its roof. */
  height?: number;
}

/** What the lens paints for a member, plus what only a member focus has. */
export interface MemberPaint extends RelationPaint {
  /** Far end of an arc → the member to open there on a click: the one with the most places in the code. */
  ends: Map<number, MemberRelation>;
  /** Relations to members of the same type; they show as floor colours, not as arcs. */
  within: { callers: number; callees: number };
}

const LABEL_MAX = 34;

function clip(text: string): string {
  return text.length > LABEL_MAX ? text.slice(0, LABEL_MAX - 1) + "…" : text;
}

/** "InvoiceService.Issue"; a constructor reads "new Invoice". */
export function relationName(r: Pick<MemberRelation, "owner" | "name" | "kind">): string {
  return r.kind === "constructor" ? m("constructor", { owner: r.owner }) : `${r.owner}.${r.name}`;
}

/**
 * Arcs, states, colours and labels for the relations of one member. Null when the model knows no relations
 * between members (`known: false`): the lens then shows the relations of the type, as without an opened building.
 */
export function paintMemberRelations(ctx: RelationsContext, focus: MemberFocus): MemberPaint | null {
  const { city, scene } = ctx;
  const r = focus.relations;
  if (!city || !r.known) return null;
  const settings = scene.focus ?? DEFAULT_FOCUS;
  const kinds = settings.kinds && settings.kinds.length > 0 ? new Set<string>(settings.kinds) : null;
  const n = city.nodeCount;
  const paint: MemberPaint = {
    mode: "focus",
    daylight: "dusk",
    states: null,
    colors: null,
    palette: undefined,
    arcs: [],
    labels: [],
    incoming: 0,
    outgoing: 0,
    truncated: r.moreCallers > 0 || r.moreCallees > 0,
    ends: new Map(),
    within: { callers: 0, callees: 0 },
  };

  interface Group {
    node: number;
    incoming: boolean;
    kind: KnownEdgeKind;
    count: number;
    uncertain: boolean;
    members: MemberRelation[];
  }
  const groups = new Map<string, Group>();
  const collect = (list: readonly MemberRelation[], incoming: boolean): void => {
    for (const x of list) {
      if (kinds && !kinds.has(x.edge)) continue;
      if (x.type === focus.typeId) {
        if (x.id !== r.id) paint.within[incoming ? "callers" : "callees"]++;
        continue;
      }
      const node = ctx.indexOf(x.type);
      if (node === undefined || city.kind[node] !== NodeKind.Building) continue;
      const key = `${node}|${incoming ? 1 : 0}|${x.edge}`;
      const g = groups.get(key);
      if (!g) groups.set(key, { node, incoming, kind: x.edge, count: x.count, uncertain: x.uncertain === true, members: [x] });
      else {
        g.count += x.count;
        g.uncertain &&= x.uncertain === true;
        g.members.push(x);
      }
    }
  };
  if (settings.direction !== "out") collect(r.callers, true);
  if (settings.direction !== "in") collect(r.callees, false);

  const sorted = [...groups.values()].sort((a, b) => b.count - a.count || a.node - b.node || arcKindOrder(a.kind) - arcKindOrder(b.kind) || Number(a.incoming) - Number(b.incoming));
  const shown = sorted.slice(0, SHOWN_ARCS_MAX);
  if (shown.length < sorted.length) paint.truncated = true;

  const keep = new Uint8Array(n);
  const warm = new Float64Array(n); // places in the code on the "member depends on it" side
  const cool = new Float64Array(n);
  const mark = (i: number): void => {
    for (let p = i; p >= 0 && !keep[p]; p = city.parent[p]!) keep[p] = 1;
  };
  mark(focus.node);
  const best = new Map<number, MemberRelation>();
  const members = new Map<number, Set<string>>();
  const id = (i: number): string => city.strings[city.idRef[i]!]!;
  for (const g of shown) {
    const arc: Arc = { from: id(g.incoming ? g.node : focus.node), to: id(g.incoming ? focus.node : g.node), kind: g.kind, count: g.count, edges: g.members.length, uncertain: g.uncertain, distance: 1 };
    const item: RenderArc = g.incoming ? { from: g.node, to: focus.node, arc } : { from: focus.node, to: g.node, arc };
    if (focus.height !== undefined) {
      if (g.incoming) item.toHeight = focus.height;
      else item.fromHeight = focus.height;
    }
    paint.arcs.push(item);
    mark(g.node);
    if (g.incoming) {
      paint.incoming++;
      cool[g.node]! += g.count;
    } else {
      paint.outgoing++;
      warm[g.node]! += g.count;
    }
    let names = members.get(g.node);
    if (!names) members.set(g.node, (names = new Set()));
    for (const m of g.members) {
      names.add(m.id);
      const current = best.get(g.node);
      if (!current || m.count > current.count) best.set(g.node, m);
    }
  }
  paint.ends = best;

  // States and colours as for the relations of a type: what takes part is lit in the colour of its role.
  const palette = [...city.palette, RELATION_COLORS.dependency, RELATION_COLORS.dependencyFar, RELATION_COLORS.dependent, RELATION_COLORS.dependentFar, RELATION_COLORS.mutual];
  const base = city.palette.length;
  const colors = Uint16Array.from(city.color);
  const states = new Uint8Array(n);
  const isolate = settings.rest === "isolate";
  const slotOf = (i: number): number => (warm[i]! > 0 && cool[i]! > 0 ? 4 : warm[i]! > 0 ? 0 : cool[i]! > 0 ? 2 : -1);
  for (let i = 1; i < n; i++) {
    if (!keep[i]) {
      states[i] = isolate ? NodeState.Hidden : NodeState.Dimmed;
      continue;
    }
    const slot = slotOf(i);
    if (slot < 0) continue;
    colors[i] = base + slot;
    states[i] = NodeState.Highlighted;
  }
  // The opened building is the focus: it stays lit also when it is not selected (a scene that only opens a member).
  states[focus.node] = NodeState.Highlighted;

  paint.labels.push({ node: focus.node, text: clip(focus.label), color: FOCUS_LABEL_COLOR });
  const ends = [...best.keys()].sort((a, b) => warm[b]! + cool[b]! - (warm[a]! + cool[a]!) || a - b);
  for (const node of ends.slice(0, NAMED_BUILDINGS_MAX)) {
    const count = members.get(node)!.size;
    const one = best.get(node)!;
    const text = count === 1 ? relationName(one) : m("members", { owner: one.owner, count });
    paint.labels.push({ node, text: clip(text), color: palette[base + slotOf(node)]! });
  }

  paint.states = states;
  paint.colors = colors;
  paint.palette = palette;
  return paint;
}

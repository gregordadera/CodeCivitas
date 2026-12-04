import { describe, expect, it } from "vitest";
import {
  buildCity,
  namespaceId,
  NodeKind,
  previewProposal,
  type CityPackage,
  type Model,
  type MovePreview,
  type ProposalEntry,
  type SplitPreview,
  type StepPreview,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { layoutFloors, slabOfMember } from "../src/app/floors.js";
import {
  involves,
  keepPick,
  metresText,
  planCaption,
  planFrame,
  proposalPlan,
  proposalsAt,
  roomLine,
  shownProposal,
  type PlanContext,
} from "../src/app/proposal-city.js";
import { ProposalGhosts, type GhostHost } from "../src/app/proposal-ghosts.js";
import { bodyHeightOf } from "../src/render/cutaway.js";
import { lotOf } from "../src/render/lots.js";
import { planPicture, type PlanPreview } from "../src/render/plan.js";
import { GhostLook } from "../src/render/preview.js";

const model: Model = generateModel({ ...PRESETS.tiny, seed: 7 });
const city: CityPackage = buildCity(model).city;
const index = new Map<string, number>();
for (let i = 0; i < city.nodeCount; i++) index.set(city.strings[city.idRef[i]!]!, i);
const nodeOf = (id: string) => index.get(id)!;
const ctx = (floors: PlanContext["floors"] = null): PlanContext => ({ indexOf: (id) => index.get(id), floors });

/** Top-level classes that stand in the city. `a` is referred to and has a neighbour district in its project. */
const types = model.types.filter((t) => t.kind === "class" && !t.outer && !t.generated && index.has(t.id));
const a = types.find((t) => model.edges.some((e) => e.to === t.id && e.from !== t.id) && types.some((x) => x.project === t.project && x.ns !== t.ns))!;
const b = types.find((t) => t.project === a.project && t.ns !== a.ns)!;
const preview = (steps: object[]) => {
  const p = previewProposal(model, { schema: "codecivitas.proposal/0.1", title: "T", origin: "user", steps });
  if (!p.valid) throw new Error(JSON.stringify(p.problems));
  return p.steps;
};
let nextId = 1;
const entry = (steps: StepPreview[], over: Partial<ProposalEntry> = {}): ProposalEntry => ({
  id: nextId++,
  title: "T",
  origin: "user",
  state: "draft",
  createdAt: "2026-11-26T10:00:00.000Z",
  changedAt: "2026-11-26T10:00:00.000Z",
  steps: [],
  preview: steps,
  summary: "T",
  assumptions: [],
  basis: "approximation",
  warnings: [],
  current: true,
  ...over,
});
const planOf = (steps: StepPreview[], floors: PlanContext["floors"] = null) => proposalPlan(city, entry(steps), ctx(floors));

describe("a proposal in the city: which one is shown", () => {
  const rename = preview([{ op: "rename", target: a.id, name: "Renamed" }]);
  const other = preview([{ op: "rename", target: b.id, name: "Other" }]);

  it("lists the open proposals on a type, the picked one first, then the newest", () => {
    const list = [entry(rename, { id: 1 }), entry(rename, { id: 2, state: "ordered" }), entry(rename, { id: 3, state: "accepted" }), entry(other, { id: 4 }), entry(rename, { id: 5, state: "deviates" }), entry(rename, { id: 6, state: "withdrawn" })];
    expect(proposalsAt(list, a.id).map((p) => p.id)).toEqual([5, 2, 1]);
    expect(proposalsAt(list, a.id, 1).map((p) => p.id)).toEqual([1, 5, 2]);
    // A pick that is not among them changes nothing.
    expect(proposalsAt(list, a.id, 4).map((p) => p.id)).toEqual([5, 2, 1]);
    expect(proposalsAt(list, undefined)).toEqual([]);
    expect(involves(list[0]!, a.id)).toBe(true);
    expect(involves(list[0]!, b.id)).toBe(false);
  });

  it("shows one proposal: that of the single selected type, the picked one before the newest", () => {
    const list = [entry(rename, { id: 1 }), entry(rename, { id: 2 }), entry(other, { id: 3 })];
    expect(shownProposal(list, [a.id])!.id).toBe(2);
    expect(shownProposal(list, [a.id], 1)!.id).toBe(1);
    expect(shownProposal(list, [b.id])!.id).toBe(3);
    // Nothing selected, several selected, a type without a proposal: nothing is shown.
    expect(shownProposal(list, [])).toBeNull();
    expect(shownProposal(list, [a.id, b.id])).toBeNull();
    expect(shownProposal(list, ["t:none"])).toBeNull();
  });

  it("keeps a pick only while the selection is one of its types and it is open", () => {
    const list = [entry(rename, { id: 1 }), entry(other, { id: 2 }), entry(rename, { id: 3, state: "accepted" })];
    expect(keepPick(list, 1, [a.id])).toBe(1);
    expect(keepPick(list, 1, [b.id])).toBeNull();
    expect(keepPick(list, 1, [])).toBeNull();
    expect(keepPick(list, 1, [a.id, b.id])).toBeNull();
    expect(keepPick(list, 3, [a.id])).toBeNull();
    expect(keepPick(list, 9, [a.id])).toBeNull();
    expect(keepPick(list, null, [a.id])).toBeNull();
  });
});

describe("a proposal in the city: what is shown of it", () => {
  it("shows nothing without a city, without a proposal, and for a proposal that only notes something", () => {
    const rename = preview([{ op: "rename", target: a.id, name: "Renamed" }]);
    expect(proposalPlan(null, entry(rename), ctx())).toBeNull();
    expect(proposalPlan(city, null, ctx())).toBeNull();
    expect(proposalPlan({ ...city, stage: "site" }, entry(rename), ctx())).toBeNull();
    expect(planOf(preview([{ op: "note", target: a.id, kind: "keep", text: "look at this" }]))).toBeNull();
    // A target the city does not have: nothing to show.
    expect(proposalPlan(city, entry(rename), { indexOf: () => undefined, floors: null })).toBeNull();
  });

  it("remove: the building goes away, and what still refers to it is marked", () => {
    const steps = preview([{ op: "remove", target: a.id }]);
    const s = steps[0]!;
    if (s.op !== "remove") throw new Error("remove");
    expect(s.referrers.length).toBeGreaterThan(0);
    const plan = planOf(steps)!;
    expect(plan.leaving).toEqual(s.removed.map((t) => nodeOf(t.id)).filter((n) => n !== undefined));
    expect(plan.leaving).toContain(nodeOf(a.id));
    expect(plan.touched).toEqual([...new Set(s.referrers.map((r) => nodeOf(r.id)).filter((n) => n !== undefined))]);
    expect(plan.arrivals).toEqual([]);
    expect(plan.labels).toEqual([]);
    // In the picture: a pale ghost in place of the building, nothing red, thin frames at the referrers.
    const picture = planPicture(city, plan)!;
    expect(picture.hidden).toContain(nodeOf(a.id));
    expect(picture.ghosts.every((g) => g.look === GhostLook.Leaves)).toBe(true);
    expect(planCaption(entry(steps), plan)).toBe("In the city: pale with a dashed outline: goes away; thin frames: types that still refer to it.");
  });

  it("rename: no ghost, the old and the new name at the building", () => {
    const steps = preview([{ op: "rename", target: a.id, name: "Renamed" }]);
    const plan = planOf(steps)!;
    expect(plan).toEqual({ arrivals: [], leaving: [], touched: [], outlines: [], areas: [], floors: [], labels: [{ node: nodeOf(a.id), text: `${a.name} → Renamed` }] });
    const picture = planPicture(city, plan)!;
    expect(picture.ghosts).toEqual([]);
    expect(picture.hidden).toEqual([]);
    expect(picture.labels.map((l) => l.text)).toEqual([`${a.name} → Renamed`]);
    // Nothing to explain: the words say it.
    expect(planCaption(entry(steps), plan)).toBeNull();
  });

  it("move with a lot that is free now: a ghost there, the building at its old place goes away", () => {
    const steps = preview([{ op: "move", target: a.id, to: b.ns }]);
    const s = steps[0] as MovePreview;
    const district = lotOf(city, nodeOf(namespaceId(b.project, b.ns)));
    s.lot = { x: district.x + 1, z: district.z + 1, w: 6, d: 6 };
    const plan = planOf(steps)!;
    expect(plan.arrivals).toEqual([{ node: nodeOf(a.id), x: district.x + 1, z: district.z + 1, label: a.name }]);
    expect(plan.leaving).toContain(nodeOf(a.id));
    expect(plan.outlines).toEqual([]);
    expect(plan.areas).toEqual([]);
    const picture = planPicture(city, plan)!;
    expect(picture.ghosts.map((g) => g.look).sort()).toEqual([GhostLook.Arrives, ...Array(plan.leaving.length).fill(GhostLook.Leaves)]);
    expect(planCaption(entry(steps), plan)).toBe("In the city: pale with a dashed outline: goes away; ghost on a framed lot: where it would stand, a lot that is free now.");
    // The camera frames the building where it stands and the district it would go to, together.
    const target = nodeOf(namespaceId(b.project, b.ns));
    const framed = planFrame(city, plan);
    expect(framed[0]).toBe(nodeOf(a.id));
    const there = framed.filter((n) => city.kind[n] === NodeKind.District);
    expect(there).toHaveLength(1);
    expect(there[0]! >= target && there[0]! < city.subtreeEnd[target]!).toBe(true);
  });

  it("frames what a proposal changes, not the types that merely refer to it", () => {
    const steps = preview([{ op: "remove", target: a.id }]);
    const plan = planOf(steps)!;
    const framed = planFrame(city, plan);
    expect(framed).toEqual(plan.leaving);
    for (const t of plan.touched) if (!plan.leaving.includes(t)) expect(framed).not.toContain(t);
    expect(planFrame(null, plan)).toEqual([]);
    expect(planFrame(city, null)).toEqual([]);
  });

  it("move with an estimated lot: marked as an estimate, with the district as it would be", () => {
    const steps = preview([{ op: "move", target: a.id, to: "Brand.New" }, { op: "move", target: b.id, to: "Brand.New" }]);
    const ground = { id: namespaceId(a.project, "Brand.New"), x: 300, z: 20, w: 40, d: 30 };
    (steps[0] as MovePreview).lot = { x: 304, z: 24, w: 6, d: 6, estimate: true, district: ground };
    (steps[1] as MovePreview).lot = { x: 314, z: 24, w: 6, d: 6, estimate: true, district: ground };
    const plan = planOf(steps)!;
    expect(plan.arrivals).toEqual([
      { node: nodeOf(a.id), x: 304, z: 24, estimate: true, label: `${a.name} (estimate)` },
      { node: nodeOf(b.id), x: 314, z: 24, estimate: true, label: `${b.name} (estimate)` },
    ]);
    // The district once, however many buildings go there.
    expect(plan.areas).toEqual([{ x: 300, z: 20, w: 40, d: 30 }]);
    expect(planPicture(city, plan)!.ghosts.filter((g) => g.look === GhostLook.Estimate)).toHaveLength(2);
    expect(planCaption(entry(steps), plan)).toContain("hatched ghost and dashed lines: an estimate of the layout after the change, the district would grow or be new");
    // An estimate inside a district that stays as it is: no line around it.
    delete (steps[0] as MovePreview).lot!.district;
    delete (steps[1] as MovePreview).lot!.district;
    const plain = planOf(steps)!;
    expect(plain.areas).toEqual([]);
    expect(planCaption(entry(steps), plain)).toContain("hatched ghost: an estimate of the layout after the change, the ground is not free now.");
  });

  it("buildings that make room: drawn where they would stand, named in the card with how far", () => {
    const steps = preview([{ op: "move", target: a.id, to: b.ns }]);
    (steps[0] as MovePreview).lot = { x: 304, z: 24, w: 6, d: 6, estimate: true };
    const neighbours = types.filter((t) => t.ns === b.ns && t.project === b.project && t.id !== a.id).slice(0, 3);
    const room = neighbours.map((t, k) => {
      const now = lotOf(city, nodeOf(t.id));
      return { id: t.id, name: t.name, district: namespaceId(t.project, t.ns), x: now.x + 8 * (k + 1), z: now.z, w: now.w, d: now.d, from: now, distance: 8 * (k + 1) + 0.25 };
    });
    const withRoom = entry(steps, { ground: { estimate: true, groups: [], total: 0, room, roomTotal: 9 } });
    const plan = proposalPlan(city, withRoom, ctx())!;
    expect(plan.room).toEqual(room.map((r) => ({ node: nodeOf(r.id), x: r.x, z: r.z, w: r.w, d: r.d })));
    expect(planPicture(city, plan)!.room).toBe(room.length);
    expect(planCaption(withRoom, plan)).toContain(`${room.length} buildings of the district make room: dashed outline where they stand, hatched ghost and a dashed arrow where they would stand, an estimate`);
    const line = roomLine(withRoom)!;
    expect(line.text).toBe("9 buildings make room (an estimate)");
    expect(line.named.map((n) => n.distance)).toEqual(["8.3 m", "16 m", "24 m"]);
    expect(line.more).toBe(9 - room.length);
    // One alone, and an older server without the list.
    expect(roomLine(entry(steps, { ground: { estimate: true, groups: [], total: 0, room: room.slice(0, 1), roomTotal: 1 } }))!.text).toBe("1 building makes room (an estimate)");
    expect(roomLine(entry(steps, { ground: { estimate: true, groups: [], total: 0 } }))).toBeNull();
    expect(metresText(4.5)).toBe("4.5 m");
    expect(metresText(33.4)).toBe("33 m");
  });

  it("move without a lot: only an outline in the target district; no place for a district that is not there yet", () => {
    const known = preview([{ op: "move", target: a.id, to: b.ns }]);
    const plan = planOf(known)!;
    expect(plan.arrivals).toEqual([]);
    expect(plan.outlines).toEqual([{ node: nodeOf(a.id), district: nodeOf(namespaceId(b.project, b.ns)) }]);
    expect(city.kind[plan.outlines[0]!.district]).toBe(NodeKind.District);
    expect(planPicture(city, plan)!.ghosts.every((g) => g.look === GhostLook.Leaves)).toBe(true);
    expect(planCaption(entry(known), plan)).toContain("dashed outline in the target district: no lot is known, it would stand somewhere in there");

    const unknown = preview([{ op: "move", target: a.id, to: "Brand.New" }]);
    const nowhere = planOf(unknown)!;
    expect(nowhere.outlines).toEqual([]);
    expect(nowhere.leaving).toContain(nodeOf(a.id));
    expect(planCaption(entry(unknown), nowhere)).toBe("In the city: pale with a dashed outline: goes away; the target district is not in the city yet, so no place is shown.");
  });

  it("several steps together: a type that is renamed and moved arrives under its new name", () => {
    const steps = preview([{ op: "rename", target: a.id, name: "Renamed" }, { op: "move", target: a.id, to: b.ns }, { op: "remove", target: b.id }]);
    const move = steps.find((s) => s.op === "move") as MovePreview;
    move.lot = { x: 500, z: 500, w: 6, d: 6 };
    const plan = planOf(steps)!;
    expect(plan.arrivals).toEqual([{ node: nodeOf(a.id), x: 500, z: 500, label: `${a.name} → Renamed` }]);
    // The name stands at the ghost, not also at the building that goes.
    expect(plan.labels).toEqual([]);
    expect(plan.leaving).toEqual(expect.arrayContaining([nodeOf(a.id), nodeOf(b.id)]));
    expect(new Set(plan.leaving).size).toBe(plan.leaving.length);
  });

  it("split: the parts as estimates beside the type, where the preview names a lot", () => {
    const withMembers = types.find((t) => model.members!.filter((m) => m.type === t.id && m.kind === "method").length >= 2)!;
    const methods = model.members!.filter((m) => m.type === withMembers.id && m.kind === "method");
    const steps = preview([{ op: "split", target: withMembers.id, into: [{ name: "PartOne", members: [methods[0]!.name] }, { name: "PartTwo", members: [methods[1]!.name] }] }]);
    expect(planOf(steps)).toBeNull();
    const s = steps[0] as SplitPreview;
    s.parts[0]!.lot = { x: 40, z: 50, w: 4, d: 4 };
    const plan = planOf(steps)!;
    const node = nodeOf(withMembers.id);
    expect(plan.arrivals).toEqual([{ node, x: 40, z: 50, w: 4, d: 4, height: Math.max(3, city.height[node]! / 3), estimate: true, label: "PartOne (new, estimate)" }]);
    // The type itself stays where it is.
    expect(plan.leaving).toEqual([]);
    expect(planPicture(city, plan)!.ghosts).toEqual([{ node, x: 40, z: 50, look: GhostLook.Estimate, w: 4, d: 4, height: Math.max(3, city.height[node]! / 3) }]);
  });
});

describe("a proposal in the city: members", () => {
  /** A type with methods; its floors as the opened building has them. */
  const owner = types.find((t) => model.members!.filter((m) => m.type === t.id && m.kind === "method").length >= 2)!;
  const members = model.members!.filter((m) => m.type === owner.id);
  const method = members.find((m) => m.kind === "method")!;
  const node = nodeOf(owner.id);
  const stack = layoutFloors(members.map((m) => ({ id: m.id, name: m.name, kind: m.kind, access: m.access, file: m.file, start: m.start, end: m.end, loc: m.loc })));
  const open = { type: owner.id, node, stack };
  const span = (() => {
    const slab = stack.slabs[slabOfMember(stack, method.id)]!;
    const body = bodyHeightOf(city, node);
    return { bottom: body * (1 - slab.to), top: body * (1 - slab.from) };
  })();
  const target = types.find((t) => t.id !== owner.id && t.project === owner.project)!;

  it("closed building: a word at the building, no floor", () => {
    const steps = preview([{ op: "remove", target: method.id }]);
    const plan = planOf(steps)!;
    expect(plan.floors).toEqual([]);
    expect(plan.leaving).toEqual([]);
    expect(plan.labels).toHaveLength(1);
    expect(plan.labels[0]).toMatchObject({ node });
    expect(plan.labels[0]!.text).toMatch(/: remove$/);
    expect(plan.labels[0]!.height).toBeUndefined();
    // The building itself does not go: no ghost.
    expect(planPicture(city, plan)!.ghosts).toEqual([]);
  });

  it("open building: the floor of the member goes, the words stand at its height", () => {
    const steps = preview([{ op: "remove", target: method.id }]);
    const plan = planOf(steps, open)!;
    expect(plan.floors).toEqual([{ node, ...span, kind: "leaves" }]);
    expect(span.top).toBeGreaterThan(span.bottom);
    expect(plan.labels[0]!.height).toBeCloseTo((span.bottom + span.top) / 2, 9);
    expect(planCaption(entry(steps), plan)).toBe("In the city: dashed floor: the member goes.");
    // Another building is open: this one counts as closed.
    expect(planOf(steps, { ...open, node: nodeOf(target.id), type: target.id })!.floors).toEqual([]);
  });

  it("rename of a member: the old and the new name, the floor stays", () => {
    const steps = preview([{ op: "rename", target: method.id, name: "Renamed" }]);
    const plan = planOf(steps, open)!;
    expect(plan.floors).toEqual([]);
    expect(plan.labels).toHaveLength(1);
    expect(plan.labels[0]!.text).toMatch(/ → Renamed$/);
    expect(plan.labels[0]!.height).toBeCloseTo((span.bottom + span.top) / 2, 9);
  });

  it("move of a member: its floor goes, and it would be a floor of the target, shown where that is open", () => {
    const steps = preview([{ op: "move", target: method.id, to: target.qualifiedName }]);
    const s = steps[0] as MovePreview;
    expect(s.toType).toBe(target.id);
    const to = nodeOf(target.id);
    // Its own building open: the floor goes; the target is closed and gets a word.
    const here = planOf(steps, open)!;
    expect(here.floors).toEqual([{ node, ...span, kind: "leaves" }]);
    expect(here.labels.map((l) => l.node)).toEqual([node, to]);
    expect(here.labels[0]!.text).toContain(` → ${target.name}`);
    expect(here.labels[1]!.text).toMatch(/^\+ /);
    expect(here.labels[1]!.height).toBeUndefined();
    // The target open: a floor on top of it.
    const there = planOf(steps, { type: target.id, node: to, stack: layoutFloors([]) })!;
    expect(there.floors).toHaveLength(1);
    const floor = there.floors[0]!;
    expect(floor).toMatchObject({ node: to, kind: "arrives" });
    expect(floor.bottom).toBeCloseTo(city.height[to]! + 0.4, 9);
    expect(floor.top - floor.bottom).toBeGreaterThanOrEqual(0.9);
    expect(there.labels[1]!.height).toBeCloseTo((floor.bottom + floor.top) / 2, 9);
    expect(planCaption(entry(steps), there)).toBe("In the city: see-through floor on top: the member would come here.");
    // A proposal that moves a member into a type is one of that type's proposals.
    expect(involves(entry(steps), target.id)).toBe(true);
    expect(involves(entry(steps), owner.id)).toBe(true);
  });
});

describe("a proposal in the city: in step with the view", () => {
  function host(list: ProposalEntry[]) {
    const listeners: ((e: { type: string }) => void)[] = [];
    const plans: (PlanPreview | null)[] = [];
    const app = {
      cityPackage: city as CityPackage | null,
      scene: { select: [] as string[] },
      proposals: { list },
      mapView: false,
      floors: null as GhostHost["floors"],
      indexOf: (id: string) => index.get(id),
      subscribe: (l: (e: { type: string }) => void) => {
        listeners.push(l);
        return () => void listeners.splice(listeners.indexOf(l), 1);
      },
    };
    const glides: boolean[] = [];
    const ghosts = new ProposalGhosts(app, { planPreview: (p, o) => void (plans.push(p), glides.push(o?.glide === true)) });
    return { app, ghosts, plans, glides, tell: () => listeners.forEach((l) => l({ type: "scene" })), listeners };
  }
  const rename = preview([{ op: "rename", target: a.id, name: "Renamed" }]);
  const remove = preview([{ op: "remove", target: a.id }]);

  it("shows the newest proposal of the selected type, the picked one on a pick, and nothing without a selection", () => {
    const { app, ghosts, plans, tell } = host([entry(rename, { id: 1 }), entry(remove, { id: 2 })]);
    tell();
    expect(ghosts.shown).toBeNull();
    expect(plans.at(-1)).toBeNull();
    app.scene.select = [a.id];
    tell();
    expect(ghosts.shown!.id).toBe(2);
    expect(plans.at(-1)!.leaving).toContain(nodeOf(a.id));
    expect(ghosts.at(a.id).map((p) => p.id)).toEqual([2, 1]);
    ghosts.pick(1);
    expect(ghosts.shown!.id).toBe(1);
    expect(ghosts.picked).toBe(1);
    expect(plans.at(-1)!.labels[0]!.text).toBe(`${a.name} → Renamed`);
    expect(ghosts.at(a.id).map((p) => p.id)).toEqual([1, 2]);
    expect(ghosts.caption).toBeNull();
    // The selection goes elsewhere: the pick is given up, the city shows nothing of it.
    app.scene.select = [b.id];
    tell();
    expect(ghosts.picked).toBeNull();
    expect(ghosts.shown).toBeNull();
    expect(plans.at(-1)).toBeNull();
    app.scene.select = [a.id];
    tell();
    expect(ghosts.shown!.id).toBe(2);
  });

  it("shows no floors on the map from above, and lets go on dispose", () => {
    const owner = types.find((t) => model.members!.some((m) => m.type === t.id && m.kind === "method"))!;
    const method = model.members!.find((m) => m.type === owner.id && m.kind === "method")!;
    const members = model.members!.filter((m) => m.type === owner.id);
    const { app, ghosts, plans, tell, listeners } = host([entry(preview([{ op: "remove", target: method.id }]), { id: 1 })]);
    app.scene.select = [owner.id];
    app.floors = { type: owner.id, node: nodeOf(owner.id), stack: layoutFloors(members.map((m) => ({ id: m.id, name: m.name, kind: m.kind, access: m.access, file: m.file, start: m.start, end: m.end, loc: m.loc }))) };
    tell();
    expect(plans.at(-1)!.floors).toHaveLength(1);
    const key = ghosts.key();
    app.mapView = true;
    tell();
    expect(plans.at(-1)!.floors).toEqual([]);
    expect(plans.at(-1)!.labels).toHaveLength(1);
    expect(ghosts.key()).not.toBe(key);
    ghosts.dispose();
    expect(plans.at(-1)).toBeNull();
    expect(listeners).toEqual([]);
  });
});

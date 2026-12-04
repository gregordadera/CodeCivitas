import { describe, expect, it } from "vitest";
import {
  buildCity,
  namespaceId,
  previewProposal,
  type CityPackage,
  type Model,
  type MovePreview,
  type PreviewLot,
  type ProposalEntry,
  type StepPreview,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { planCaption, proposalPlan, type PlanContext } from "../src/app/proposal-city.js";
import { ProposalGhosts, type GhostHost } from "../src/app/proposal-ghosts.js";
import { MarkStyle } from "../src/render/lots.js";
import { glidePlan, planPicture, plansGlide, type PlanPreview } from "../src/render/plan.js";
import { GhostLook } from "../src/render/preview.js";
import { gridCity } from "./helpers.js";

// Where a building would stand, as the server tells it in two steps: a provisional lot first (`placing`), then the lot
// of the layout after the steps (`settled`), with what gives way (`entry.ground`) and a name clash (`conflict`).

const model: Model = generateModel({ ...PRESETS.tiny, seed: 7 });
const city: CityPackage = buildCity(model).city;
const index = new Map<string, number>();
for (let i = 0; i < city.nodeCount; i++) index.set(city.strings[city.idRef[i]!]!, i);
const ctx: PlanContext = { indexOf: (id) => index.get(id), floors: null };
const types = model.types.filter((t) => t.kind === "class" && !t.outer && !t.generated && index.has(t.id));
const a = types.find((t) => types.some((x) => x.project === t.project && x.ns !== t.ns))!;
const b = types.find((t) => t.project === a.project && t.ns !== a.ns)!;
const node = index.get(a.id)!;
const move = (lot?: PreviewLot): StepPreview[] => {
  const p = previewProposal(model, { schema: "codecivitas.proposal/0.1", title: "T", origin: "user", steps: [{ op: "move", target: a.id, to: b.ns }] });
  if (lot) (p.steps[0] as MovePreview).lot = lot;
  return p.steps;
};
const entry = (steps: StepPreview[], over: Partial<ProposalEntry> = {}): ProposalEntry => ({
  id: 1,
  title: "T",
  origin: "user",
  state: "draft",
  createdAt: "2026-11-27T10:00:00.000Z",
  changedAt: "2026-11-27T10:00:00.000Z",
  steps: [],
  preview: steps,
  summary: "T",
  assumptions: [],
  basis: "approximation",
  warnings: [],
  current: true,
  ...over,
});
const blank = (over: Partial<PlanPreview> = {}): PlanPreview => ({ arrivals: [], leaving: [], touched: [], outlines: [], areas: [], floors: [], labels: [], ...over });

describe("where a building would stand: a name clash at the target", () => {
  it("shows the ghost as what cannot be, by form and colour, and says so in words", () => {
    const e = entry(move({ x: 500, z: 500, w: 6, d: 6, settled: true, conflict: true }));
    const plan = proposalPlan(city, e, ctx)!;
    expect(plan.arrivals).toEqual([{ node, x: 500, z: 500, conflict: true, label: `${a.name} (name taken)` }]);
    const picture = planPicture(city, plan)!;
    // Hatched in the warning colour on a crossed frame: the forms of a blocked drag, none of an arrival or an estimate.
    expect(picture.ghosts.find((g) => g.node === node && g.x === 500)!.look).toBe(GhostLook.Blocked);
    expect(picture.marks.some((m) => m.x === 500 && m.style === MarkStyle.Blocked)).toBe(true);
    expect(picture.marks.some((m) => m.x === 500 && (m.style === MarkStyle.Target || m.style === MarkStyle.Dashed))).toBe(false);
    expect(planCaption(e, plan)).toContain("hatched in the warning colour on a crossed frame: the target already has a type of this name");
    expect(planCaption(e, plan)).not.toContain("ghost on a framed lot");
  });

  it("keeps the clash before the estimate, and both in the words", () => {
    const e = entry(move({ x: 500, z: 500, w: 6, d: 6, settled: true, estimate: true, conflict: true }));
    const plan = proposalPlan(city, e, ctx)!;
    expect(plan.arrivals[0]).toMatchObject({ estimate: true, conflict: true, label: `${a.name} (name taken, estimate)` });
    expect(planPicture(city, plan)!.ghosts.find((g) => g.x === 500)!.look).toBe(GhostLook.Blocked);
  });
});

describe("where a building would stand: what gives way (entry.ground)", () => {
  const target = namespaceId(a.project, b.ns);
  const lot: PreviewLot = { x: 304, z: 24, w: 6, d: 6, settled: true, estimate: true, district: { id: target, x: 300, z: 20, w: 40, d: 30 } };
  const ground = {
    estimate: true as const,
    total: 5,
    groups: [
      { id: target, x: 300, z: 20, w: 40, d: 30 },
      { id: namespaceId(a.project, "Other.Place"), x: 350, z: 20, w: 20, d: 20, from: { x: 340, z: 20, w: 20, d: 20 } },
      { id: a.project, x: 290, z: 10, w: 200, d: 100 },
      { id: "~root", x: 0, z: 0, w: 900, d: 900 },
    ],
  };

  it("outlines the districts as they would be, the target once, and no city or land", () => {
    const e = entry(move(lot), { ground });
    const plan = proposalPlan(city, e, ctx)!;
    expect(plan.areas).toEqual([{ x: 300, z: 20, w: 40, d: 30 }, { x: 350, z: 20, w: 20, d: 20 }]);
    expect(planPicture(city, plan)!.marks.filter((m) => m.style === MarkStyle.Area)).toHaveLength(2);
    // The card says that more gives way than the city outlines.
    expect(planCaption(e, plan)).toContain("3 more areas of the city would give way, not outlined");
  });

  it("outlines nothing of the ground while no lot is an estimate", () => {
    const e = entry(move({ x: 304, z: 24, w: 6, d: 6, settled: true }), { ground });
    expect(proposalPlan(city, e, ctx)!.areas).toEqual([]);
  });

  it("an estimate without a district: the lot is taken now by a building that goes", () => {
    const e = entry(move({ x: 304, z: 24, w: 6, d: 6, settled: true, estimate: true }));
    const plan = proposalPlan(city, e, ctx)!;
    expect(plan.areas).toEqual([]);
    expect(plan.arrivals[0]).toMatchObject({ estimate: true, label: `${a.name} (estimate)` });
    expect(planCaption(e, plan)).toContain("hatched ghost: an estimate of the layout after the change, the ground is not free now.");
  });
});

describe("where a building would stand: provisional, then settled", () => {
  it("says while the server lays out that the places are provisional, and what a settled place is", () => {
    const first = entry(move({ x: 100, z: 100, w: 6, d: 6 }), { placing: true });
    expect(planCaption(first, proposalPlan(city, first, ctx))).toBe("In the city: pale with a dashed outline: goes away; ghost on a framed lot: where it would stand, a lot that is free now; the places are provisional, the layout after the change follows in a moment.");
    const settled = entry(move({ x: 120, z: 100, w: 6, d: 6, settled: true }));
    expect(planCaption(settled, proposalPlan(city, settled, ctx))).toBe("In the city: pale with a dashed outline: goes away; ghost on a framed lot: where it would stand after the change.");
    // No lot yet, and the district is new: nothing is claimed about a place while the server still lays out.
    const waiting = entry(previewProposal(model, { schema: "codecivitas.proposal/0.1", title: "T", origin: "user", steps: [{ op: "move", target: a.id, to: "Brand.New" }] }).steps, { placing: true });
    const caption = planCaption(waiting, proposalPlan(city, waiting, ctx))!;
    expect(caption).toContain("the places are provisional");
    expect(caption).not.toContain("not in the city yet");
  });

  it("lets the ghost glide once: when the proposal shown loses `placing`, and at no other change", () => {
    const listeners: ((e: { type: string }) => void)[] = [];
    const calls: { plan: PlanPreview | null; glide: boolean }[] = [];
    const list: ProposalEntry[] = [entry(move({ x: 100, z: 100, w: 6, d: 6 }), { placing: true })];
    const app: GhostHost & { scene: { select: string[] }; proposals: { list: ProposalEntry[] } } = {
      cityPackage: city,
      scene: { select: [a.id] },
      proposals: { list },
      mapView: false,
      floors: null,
      indexOf: (id: string) => index.get(id),
      subscribe: (l) => {
        listeners.push(l);
        return () => void listeners.splice(listeners.indexOf(l), 1);
      },
    };
    const ghosts = new ProposalGhosts(app, { planPreview: (plan, options) => void calls.push({ plan, glide: options?.glide === true }) });
    const tell = () => listeners.forEach((l) => l({ type: "proposals" }));
    tell();
    expect(calls.at(-1)).toMatchObject({ glide: false });
    expect(calls.at(-1)!.plan!.arrivals[0]).toMatchObject({ x: 100, z: 100 });
    expect(ghosts.caption).toContain("provisional");
    // The second message: the same proposal, settled.
    app.proposals.list = [entry(move({ x: 140, z: 90, w: 6, d: 6, settled: true }))];
    tell();
    expect(calls.at(-1)).toMatchObject({ glide: true });
    expect(calls.at(-1)!.plan!.arrivals[0]).toMatchObject({ x: 140, z: 90 });
    // Told again, or another proposal on the same building: no glide.
    tell();
    expect(calls.at(-1)).toMatchObject({ glide: false });
    app.proposals.list = [entry(move({ x: 140, z: 90, w: 6, d: 6, settled: true })), entry(move({ x: 10, z: 10, w: 6, d: 6 }), { id: 2 })];
    tell();
    expect(ghosts.shown!.id).toBe(2);
    expect(calls.at(-1)).toMatchObject({ glide: false });
  });
});

describe("a ghost on its way to the place that settled", () => {
  const { city: grid, buildings } = gridCity();
  const [p, q] = buildings[0]!;
  const from = blank({ arrivals: [{ node: p!, x: 70, z: 30, label: "P" }, { node: q!, x: 80, z: 30 }], leaving: [p!] });
  const to = blank({ arrivals: [{ node: p!, x: 90, z: 50, estimate: true, label: "P (estimate)" }, { node: q!, x: 80, z: 30 }], leaving: [p!], areas: [{ x: 85, z: 45, w: 20, d: 20 }] });

  it("moves only the place of the ghost; everything else is that of the new plan at once", () => {
    expect(plansGlide(from, to)).toBe(true);
    const start = glidePlan(from, to, 0);
    expect(start.arrivals[0]).toEqual({ node: p, x: 70, z: 30, estimate: true, label: "P (estimate)" });
    expect(start.arrivals[1]).toBe(to.arrivals[1]);
    expect(start.areas).toBe(to.areas);
    const half = glidePlan(from, to, 0.5);
    expect(half.arrivals[0]).toMatchObject({ x: 80, z: 40 });
    expect(glidePlan(from, to, 1)).toBe(to);
    expect(glidePlan(from, to, 7)).toBe(to);
    // The frame and the words go with the ghost.
    const picture = planPicture(grid, half)!;
    expect(picture.ghosts[0]).toMatchObject({ x: 80, z: 40, look: GhostLook.Estimate });
    expect(picture.marks.find((m) => m.style === MarkStyle.Dashed)).toMatchObject({ x: 80, z: 40 });
    expect(picture.labels[0]!.anchor[0]).toBeCloseTo(83, 9);
  });

  it("does not glide where nothing moved, a ghost is new, or there was no plan", () => {
    expect(plansGlide(from, from)).toBe(false);
    expect(plansGlide(null, to)).toBe(false);
    expect(plansGlide(from, null)).toBe(false);
    const other = blank({ arrivals: [{ node: buildings[1]![0]!, x: 1, z: 1 }] });
    expect(plansGlide(from, other)).toBe(false);
    expect(glidePlan(from, other, 0.3)).toBe(other);
    // An outline that becomes a ghost has nothing to glide from.
    expect(plansGlide(blank({ outlines: [{ node: p!, district: 2 }] }), to)).toBe(false);
  });
});

/**
 * Estimated lots for the ghosts of a preview: when the target district has no free lot for the
 * building, or does not exist yet, the lot is where the layout after the steps puts it. Traps: a lot on another
 * building's ground, a lot that is not what the real layout after the move gives, two moves into one full district on
 * the same lot, an estimated lot a view cannot tell from a free one, and a preview that moves the server's city plan.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  compareModels,
  comparisonIndex,
  FOOTPRINTS,
  followPlan,
  freeLotsIn,
  NodeKind,
  previewProposal,
  sizeClassOf,
  type CityPackage,
  type Model,
  type MovePreview,
  type ProposalStep,
  type SplitPreview,
  type TypeNode,
} from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { modelAfterSteps, splitPartId } from "../src/proposal-lots.js";
import { placeProposal, ProposalStore } from "../src/proposals.js";
import { proposal } from "./proposal-helpers.js";

const model = generateModel({ types: 600, seed: 11 });
const first = buildCity(model);
// The city as the server shows it: laid out with its own plan.
const shown = buildCity(model, { plan: first.plan });
const plan = shown.plan;

type Box = [number, number, number, number];
const lotOf = (city: CityPackage, i: number): Box => [city.lot[i * 4]!, city.lot[i * 4 + 1]!, city.lot[i * 4 + 2]!, city.lot[i * 4 + 3]!];
const idOf = (city: CityPackage, i: number) => city.strings[city.idRef[i]!]!;
const nodeOf = (city: CityPackage, id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (idOf(city, i) === id) return i;
  return -1;
};
const overlap = (a: Box, b: Box) => a[0] < b[0] + b[2] - 0.01 && b[0] < a[0] + a[2] - 0.01 && a[1] < b[1] + b[3] - 0.01 && b[1] < a[1] + a[3] - 0.01;
const inside = (a: Box, b: Box) => a[0] >= b[0] - 0.01 && a[1] >= b[1] - 0.01 && a[0] + a[2] <= b[0] + b[2] + 0.01 && a[1] + a[3] <= b[1] + b[3] + 0.01;
const box = (l: { x: number; z: number; w: number; d: number }): Box => [l.x, l.z, l.w, l.d];

const bigTypes = model.types.filter((t) => !t.outer && t.kind === "class" && t.metrics.members >= 24 && !model.types.some((x) => x.outer === t.id));
const sideOf = (t: TypeNode) => FOOTPRINTS[sizeClassOf(t.metrics.members)]!;
/** A district of another namespace with no free lot for `t` now. */
function fullDistrictFor(t: TypeNode, skip: (d: string) => boolean = () => false): string {
  const found = plan.ids.find((d) => d.startsWith("~n:") && !skip(d) && d !== `~n:${t.project}|${t.ns}` && freeLotsIn(plan, d, [sideOf(t)])?.[0] === null);
  if (!found) throw new Error("no full district in the sample");
  return found;
}
const split = (district: string) => {
  const [project, ns] = district.slice(3).split("|") as [string, string];
  return { project, ns };
};

/** The move as the code would carry it out and the server see it: new ID, compared, plan followed, laid out. */
function realMove(before: Model, id: string, ns: string, project: string): { city: CityPackage; id: string } {
  const after = structuredClone(before);
  const t = after.types.find((x) => x.id === id)!;
  t.ns = ns;
  t.project = project;
  t.qualifiedName = ns === "" ? t.name : `${ns}.${t.name}`;
  const next = `t:${project.slice(2)}|${t.qualifiedName}`;
  const oldKey = id.slice(2);
  const newKey = next.slice(2);
  t.id = next;
  for (const e of after.edges) {
    if (e.from === id) e.from = next;
    if (e.to === id) e.to = next;
  }
  const memberIds = new Map<string, string>();
  for (const m of after.members ?? []) {
    if (m.type !== id) continue;
    const nid = m.id.startsWith(`m:${oldKey}.`) ? `m:${newKey}.${m.id.slice(3 + oldKey.length)}` : m.id;
    memberIds.set(m.id, nid);
    m.id = nid;
    m.type = next;
  }
  for (const e of after.memberEdges ?? []) {
    e.from = memberIds.get(e.from) ?? e.from;
    e.to = memberIds.get(e.to) ?? e.to;
  }
  const followed = followPlan(plan, comparisonIndex(compareModels(before, after)));
  return { city: buildCity(after, { plan: followed }).city, id: next };
}

const previewOf = (steps: ProposalStep[]) => {
  const p = previewProposal(model, proposal(steps));
  expect(p.problems.filter((x) => x.severity === "error")).toEqual([]);
  return p;
};
const estimateOn = { estimate: true, city: shown.city, zoning: null } as const;

describe("estimated lots when no lot is free", () => {
  it("gives a move into a full district the lot the real layout after the move gives it, and says it grows", () => {
    const t = bigTypes[0]!;
    const district = fullDistrictFor(t);
    const { project, ns } = split(district);
    const planBefore = JSON.stringify(plan);
    const preview = previewOf([{ op: "move", target: t.id, to: ns, project }]);
    const report = placeProposal(preview, model, plan, estimateOn);
    const step = preview.steps[0] as MovePreview;
    expect(report).toMatchObject({ free: 0, estimated: 1, none: 0 });
    expect(step.lot?.estimate).toBe(true);
    // From the layout after the steps: settled, even without the worker.
    expect(step.lot?.settled).toBe(true);
    expect(step.notices.some((n) => n.includes("estimate"))).toBe(true);
    // The preview changes neither the plan nor the city shown.
    expect(JSON.stringify(plan)).toBe(planBefore);

    const real = realMove(model, t.id, ns, project);
    const i = nodeOf(real.city, real.id);
    expect(idOf(real.city, real.city.parent[i]!)).toBe(district);
    const [x, z, w, d] = lotOf(real.city, i);
    expect(step.lot).toMatchObject({ x: expect.closeTo(x, 1), z: expect.closeTo(z, 1), w, d });
    // On free ground of the city after the move, inside its district.
    for (let k = 0; k < real.city.nodeCount; k++) if (k !== i && real.city.kind[k] === NodeKind.Building) expect(overlap(box(step.lot!), lotOf(real.city, k))).toBe(false);
    expect(inside(box(step.lot!), lotOf(real.city, nodeOf(real.city, district)))).toBe(true);
    // The district after the steps, with its lot now: it grew (or was laid out again).
    if (step.lot!.district) {
      expect(step.lot!.district.id).toBe(district);
      expect(step.lot!.district.from).toBeDefined();
      expect(preview.ground?.groups[0]?.id).toBe(district);
      expect(preview.ground?.estimate).toBe(true);
    }
  });

  it("gives a move into a namespace that does not exist yet the lot of the real layout, with the new district", () => {
    const t = bigTypes[1]!;
    const project = model.projects.find((p) => p.id !== t.project)!;
    const ns = `${project.name}.Brandnew`;
    const preview = previewOf([{ op: "move", target: t.id, to: ns, project: project.id }]);
    placeProposal(preview, model, plan, estimateOn);
    const step = preview.steps[0] as MovePreview;
    expect(step.lot?.estimate).toBe(true);
    const district = `~n:${project.id}|${ns}`;
    expect(step.lot!.district).toMatchObject({ id: district });
    expect(step.lot!.district!.from).toBeUndefined();
    expect(step.notices.some((n) => n.includes("new"))).toBe(true);
    const real = realMove(model, t.id, ns, project.id);
    const [x, z] = lotOf(real.city, nodeOf(real.city, real.id));
    expect(step.lot!.x).toBeCloseTo(x, 1);
    expect(step.lot!.z).toBeCloseTo(z, 1);
  });

  it("never gives two moves into one full district the same place", () => {
    const [a, b] = [bigTypes[2]!, bigTypes[3]!];
    const district = fullDistrictFor(a, (d) => d === `~n:${b.project}|${b.ns}`);
    const { project, ns } = split(district);
    const preview = previewOf([
      { op: "move", target: a.id, to: ns, project },
      { op: "move", target: b.id, to: ns, project },
    ]);
    placeProposal(preview, model, plan, estimateOn);
    const [s1, s2] = preview.steps as [MovePreview, MovePreview];
    expect(s1.lot?.estimate).toBe(true);
    expect(s2.lot?.estimate).toBe(true);
    expect(overlap(box(s1.lot!), box(s2.lot!))).toBe(false);
  });

  it("keeps free lots without the mark where the district has room, and estimates only the full one", () => {
    const t = bigTypes[4]!;
    const small = model.types.find((x) => !x.outer && x.kind === "class" && x.metrics.members < 3 && x.id !== t.id)!;
    const district = fullDistrictFor(t);
    const { project, ns } = split(district);
    const roomy = plan.ids.find((d) => d.startsWith("~n:") && d !== district && d !== `~n:${small.project}|${small.ns}` && freeLotsIn(plan, d, [FOOTPRINTS[0]!])?.[0])!;
    const r = split(roomy);
    const preview = previewOf([
      { op: "move", target: small.id, to: r.ns, project: r.project },
      { op: "move", target: t.id, to: ns, project },
    ]);
    const report = placeProposal(preview, model, plan, estimateOn);
    const [free, full] = preview.steps as [MovePreview, MovePreview];
    expect(free.lot).toBeDefined();
    expect(free.lot!.estimate).toBeUndefined();
    expect(free.lot!.settled).toBeUndefined();
    expect(free.lot!.district).toBeUndefined();
    expect(full.lot?.estimate).toBe(true);
    expect(report).toMatchObject({ free: 1, estimated: 1 });
  });

  it("estimates the parts of a split in a full district, beside the target", () => {
    const methodsOf = (x: TypeNode) => [...new Set((model.members ?? []).filter((m) => m.type === x.id && m.kind !== "constructor").map((m) => m.name))];
    const t = bigTypes.find((x) => {
      const n = methodsOf(x).length;
      return n >= 3 && freeLotsIn(plan, `~n:${x.project}|${x.ns}`, [FOOTPRINTS[sizeClassOf(n)]!])?.[0] === null;
    });
    expect(t).toBeDefined();
    if (!t) return;
    const members = methodsOf(t);
    const preview = previewOf([{ op: "split", target: t.id, into: [{ name: `${t.name.replace(/<.*$/, "")}Part`, members }] }]);
    placeProposal(preview, model, plan, estimateOn);
    const part = (preview.steps[0] as SplitPreview).parts[0]!;
    expect(part.lot?.estimate).toBe(true);
    const after = buildCity(modelAfterSteps(model, preview), { plan }).city;
    const i = nodeOf(after, splitPartId(t.id, 0));
    expect(idOf(after, after.parent[i]!)).toBe(`~n:${t.project}|${t.ns}`);
  });

  it("estimates nothing when it is off, or the model is too large", () => {
    const t = bigTypes[0]!;
    const { project, ns } = split(fullDistrictFor(t));
    const off = previewOf([{ op: "move", target: t.id, to: ns, project }]);
    expect(placeProposal(off, model, plan)).toMatchObject({ estimated: 0, none: 1 });
    expect((off.steps[0] as MovePreview).lot).toBeUndefined();
    const large = previewOf([{ op: "move", target: t.id, to: ns, project }]);
    expect(placeProposal(large, model, plan, { ...estimateOn, maxTypes: 100 })).toMatchObject({ estimated: 0, none: 1, tooLarge: true });
    expect((large.steps[0] as MovePreview).lot).toBeUndefined();
    expect(large.ground).toBeUndefined();
  });

  it("builds the model after the steps without changing the model", () => {
    const t = bigTypes[0]!;
    const before = JSON.stringify(model);
    const preview = previewOf([
      { op: "move", target: t.id, to: "Somewhere.Else" },
      { op: "rename", target: bigTypes[1]!.id, name: "Renamed" },
      { op: "remove", target: bigTypes[2]!.id },
    ]);
    const after = modelAfterSteps(model, preview);
    expect(JSON.stringify(model)).toBe(before);
    expect(after.types.find((x) => x.id === t.id)).toMatchObject({ ns: "Somewhere.Else" });
    expect(after.types.find((x) => x.id === bigTypes[1]!.id)!.name).toBe("Renamed");
    expect(after.types.some((x) => x.id === bigTypes[2]!.id)).toBe(false);
    expect(after.edges.some((e) => e.from === bigTypes[2]!.id || e.to === bigTypes[2]!.id)).toBe(false);
    expect(after.members).toBeUndefined();
  });

  it("stores estimated lots with the draft when the store knows the city", () => {
    const t = bigTypes[0]!;
    const { project, ns } = split(fullDistrictFor(t));
    const store = ProposalStore.open(mkdtempSync(join(tmpdir(), "codecivitas-lots-")), join(tmpdir(), "Gen", "Gen.sln"), { plan: () => plan, ground: () => ({ city: shown.city, zoning: null }) });
    const p = store.create(proposal([{ op: "move", target: t.id, to: ns, project }]), model, { by: "agent" });
    expect((p.preview.steps[0] as MovePreview).lot?.estimate).toBe(true);
    expect(store.lastPlace).toMatchObject({ estimated: 1 });
    // Without the city the store keeps to free lots, as before.
    const plain = ProposalStore.open(mkdtempSync(join(tmpdir(), "codecivitas-lots-")), join(tmpdir(), "Gen", "Gen.sln"), { plan: () => plan });
    const q = plain.create(proposal([{ op: "move", target: t.id, to: ns, project }]), model, { by: "agent" });
    expect((q.preview.steps[0] as MovePreview).lot).toBeUndefined();
  });
});

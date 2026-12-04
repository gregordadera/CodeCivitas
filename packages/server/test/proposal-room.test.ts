/**
 * Buildings that make room: in a full district up to six buildings of the
 * field move up instead of the district growing, and the preview of a proposal names them (`ground.room`) with their
 * lot now, their lot after the steps and how far they move; the sentence of the step says which. Traps: a list that
 * only looks plausible (so every entry is held against the real change, laid out as the next analysis would, and every
 * building of the district that really moves must be listed), a district that moves as a whole (its buildings do not
 * make room: `ground.groups` says it), the sentence "taken by a building that leaves" for a building that only moves
 * up, and the same answer with and without the worker.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCity,
  freeLotsIn,
  FOOTPRINTS,
  NodeKind,
  sizeClassOf,
  type CityPackage,
  type Model,
  type MovePreview,
  type ProposalPreview,
} from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import type { LotLayouts } from "../src/model-worker.js";
import { groupBoxesOf, layoutLots, roomOf } from "../src/proposal-lots.js";
import { proposalLook } from "../src/proposal-look.js";
import { ProposalStore, type LotGround } from "../src/proposals.js";
import { apart, box, idOf, lotOf, nodeOf, realMove } from "./lot-helpers.js";
import { proposal } from "./proposal-helpers.js";

const model: Model = generateModel({ types: 600, seed: 11 });
const shown = buildCity(model, { plan: buildCity(model).plan });
const plan = shown.plan;
const groups = groupBoxesOf(shown.city);
const districts = plan.ids.filter((d) => d.startsWith("~n:"));
const classes = model.types.filter((t) => !t.outer && t.kind === "class" && !model.types.some((x) => x.outer === t.id));
const part = (district: string) => {
  const [project, ns] = district.slice(3).split("|") as [string, string];
  return { project, ns };
};

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

/** The buildings of a district in a city, by ID, with their lots. */
function buildingsOf(city: CityPackage, district: string): Map<string, [number, number, number, number]> {
  const out = new Map<string, [number, number, number, number]>();
  const d = nodeOf(city, district);
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building && city.parent[i] === d) out.set(idOf(city, i), lotOf(city, i));
  return out;
}

/** Moves of large classes into full districts, until `want` of them make room and `grow` of them do not (fixed order). */
function fullMoves(want: number) {
  const room: { type: string; district: string }[] = [];
  const none: { type: string; district: string }[] = [];
  for (const t of classes.filter((c) => c.metrics.members >= 12)) {
    for (const district of districts) {
      if (district === `~n:${t.project}|${t.ns}`) continue;
      if (freeLotsIn(plan, district, [FOOTPRINTS[sizeClassOf(t.metrics.members)]!])?.[0] !== null) continue;
      const { project, ns } = part(district);
      const preview = new ProposalPreviewOf(t.id, ns, project).preview;
      const laid = layoutLots(preview, model, plan, [{ id: t.id, district }], { zoning: null, groups });
      if (!laid.lots[0]) continue;
      (roomOf(laid.room, shown.city).total > 0 ? room : none).push({ type: t.id, district });
      if (room.length >= want && none.length >= 1) return { room, none };
    }
  }
  return { room, none };
}

/** A preview of one move, as the store makes it. */
class ProposalPreviewOf {
  readonly preview: ProposalPreview;
  constructor(type: string, ns: string, project: string) {
    const store = ProposalStore.open(mkdtempSync(join(tmpdir(), "codecivitas-room-")), join(tmpdir(), "Gen", "Gen.sln"), {});
    this.preview = store.create(proposal([{ op: "move", target: type, to: ns, project }]), model, { by: "agent" }).preview;
    store.stop();
  }
}

const found = fullMoves(4);

describe("buildings that make room in a full district", () => {
  it("finds moves where buildings make room and moves where the district grows", () => {
    expect(found.room.length).toBeGreaterThanOrEqual(4);
    expect(found.none.length).toBeGreaterThanOrEqual(1);
  });

  it("names every building that moves up, with its lot now and after the real change, and no other", () => {
    for (const { type, district } of found.room) {
      const { project, ns } = part(district);
      const preview = new ProposalPreviewOf(type, ns, project).preview;
      const laid = layoutLots(preview, model, plan, [{ id: type, district }], { zoning: null, groups });
      const { room, total } = roomOf(laid.room, shown.city);
      expect(total).toBe(room.length);
      // Up to six buildings of the field make room.
      expect(total).toBeLessThanOrEqual(6);
      const real = realMove(model, plan, type, ns, project);
      const now = buildingsOf(shown.city, district);
      const after = buildingsOf(real.city, district);
      for (const b of room) {
        expect(b.district).toBe(district);
        expect(b.name).toBe(shown.city.strings[shown.city.labelRef[nodeOf(shown.city, b.id)]!]);
        expect(apart(box(b), after.get(b.id)!)).toBeLessThan(0.01);
        expect(apart(box(b.from), now.get(b.id)!)).toBeLessThan(0.01);
        expect(b.distance).toBeGreaterThan(0);
      }
      // Complete: every building of the district that stands elsewhere after the real change is listed, unless the
      // district itself moves (then `ground.groups` says so).
      if (!laid.ground?.groups.some((g) => g.id === district)) {
        const moved = [...now].filter(([id, lot]) => after.has(id) && apart(lot, after.get(id)!) >= 0.01).map(([id]) => id);
        expect(room.map((b) => b.id).sort()).toEqual(moved.sort());
      }
    }
  });

  it("puts them into the preview with a sentence that names them, with the worker and without it alike", async () => {
    const layouts: LotLayouts = {
      layout: async (input) => ({ ...layoutLots({ steps: input.steps }, input.model, input.plan, input.asks, { zoning: input.zoning, groups: groupBoxesOf(input.city) }), readMs: 0, totalMs: 1 }),
    };
    const ground = (): LotGround => ({ city: shown.city, zoning: null, model });
    const open = (withWorker: boolean) => {
      const store = ProposalStore.open(mkdtempSync(join(tmpdir(), "codecivitas-room-")), join(tmpdir(), "Gen", "Gen.sln"), { plan: () => plan, ground, layouts: withWorker ? layouts : null });
      cleanup.push(() => store.stop());
      return store;
    };
    const worker = open(true);
    const main = open(false);
    for (const { type, district } of found.room) {
      const { project, ns } = part(district);
      const steps = [{ op: "move" as const, target: type, to: ns, project }];
      const a = worker.create(proposal(steps), model, { by: "agent" });
      await worker.placed();
      const b = main.create(proposal(steps), model, { by: "agent" });
      const viaWorker = worker.get(a.id)!.preview;
      const here = b.preview;
      for (const preview of [viaWorker, here]) {
        const step = preview.steps[0] as MovePreview;
        const room = preview.ground!.room!;
        expect(room.length).toBeGreaterThan(0);
        expect(preview.ground!.roomTotal).toBe(room.length);
        expect(step.lot?.estimate).toBe(true);
        const sentence = step.notices.find((n) => n.startsWith("No free lot of its size in the district: "))!;
        expect(sentence).toContain(room[0]!.name);
        expect(sentence).toMatch(room.length === 1 ? / makes room \(moving [\d.]+ m\)/ : / make room \(moving up to [\d.]+ m\)/);
        // Not the sentence for a building that leaves, nor the vague one.
        expect(step.notices.some((n) => n.startsWith("Its lot is taken now"))).toBe(false);
        expect(step.notices.some((n) => n.includes("grows or some of its buildings make room"))).toBe(false);
      }
      // The worker settles on the same layout: the same buildings, the same lot.
      expect(viaWorker.ground!.room).toEqual(here.ground!.room);
      expect((viaWorker.steps[0] as MovePreview).lot).toMatchObject({ x: (here.steps[0] as MovePreview).lot!.x, z: (here.steps[0] as MovePreview).lot!.z });
      // `look` names them for the agent.
      const line = proposalLook(worker.list()).lines.find((l) => l.startsWith(`Proposal ${a.id} `) && l.includes("room after the steps"))!;
      expect(line).toContain(viaWorker.ground!.room![0]!.name);
      expect(line).toContain(`in ${part(district).ns} `);
      // A withdrawn proposal is not named any more.
      worker.withdraw(a.id);
      expect(proposalLook(worker.list()).lines.some((l) => l.includes("room after the steps"))).toBe(false);
    }
  });

  it("names none where the district grows, and none for a move into a district with room", async () => {
    for (const { type, district } of found.none) {
      const { project, ns } = part(district);
      const preview = new ProposalPreviewOf(type, ns, project).preview;
      const laid = layoutLots(preview, model, plan, [{ id: type, district }], { zoning: null, groups });
      expect(roomOf(laid.room, shown.city).total).toBe(0);
    }
    const t = classes.find((c) => c.metrics.members < 6)!;
    const roomy = districts.find((d) => d !== `~n:${t.project}|${t.ns}` && freeLotsIn(plan, d, [FOOTPRINTS[sizeClassOf(t.metrics.members)]!])?.[0])!;
    const { project, ns } = part(roomy);
    const laid = layoutLots(new ProposalPreviewOf(t.id, ns, project).preview, model, plan, [{ id: t.id, district: roomy }], { zoning: null, groups });
    expect(roomOf(laid.room, shown.city)).toEqual({ room: [], total: 0 });
  });
});

import { describe, expect, it } from "vitest";
import {
  memberSignature,
  previewProposal,
  type MemberRelations,
  type Model,
  type ProposalEntry,
  type ServerMessage,
  type StepPreview,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import {
  floorMoveChoices,
  floorOps,
  floorProposal,
  memberShort,
  Proposals,
  proposalsOn,
  proposalsOnMember,
  stepLines,
  type FloorTarget,
  type ProposalNote,
} from "../src/app/proposals.js";
import { currentFloor, floorKey } from "../src/ui/floor-proposals.js";
import type { Floor } from "../src/ui/code.js";

const model: Model = generateModel({ ...PRESETS.tiny, seed: 7 });
const typeName = (id: string) => model.types.find((t) => t.id === id)!.name;
/** A method that something calls, with its callers in another type. */
const called = model.members!.find((m) => m.kind === "method" && model.memberEdges!.some((e) => e.to === m.id && model.members!.find((x) => x.id === e.from)?.type !== m.type))!;
const floor: FloorTarget = { id: called.id, name: called.name, kind: called.kind, typeName: typeName(called.type) };
const shown = memberSignature(called.id, called.type, called.name);
const preview = (steps: object[]) => previewProposal(model, { schema: "codecivitas.proposal/0.1", title: "T", origin: "user", steps });

const entry = (steps: StepPreview[], over: Partial<ProposalEntry> = {}): ProposalEntry => ({
  id: 1,
  title: "Floor",
  origin: "user",
  state: "draft",
  createdAt: "2026-11-26T10:00:00.000Z",
  changedAt: "2026-11-26T10:00:00.000Z",
  steps: [{ op: "remove", target: called.id }],
  preview: steps,
  summary: "Floor: 1 step.",
  assumptions: [],
  basis: "approximation",
  warnings: [],
  current: true,
  ...over,
});

describe("proposals on a floor", () => {
  it("offers remove, rename and move for a method; remove only for a constructor", () => {
    expect(floorOps(floor)).toEqual(["remove", "rename", "move"]);
    expect(floorOps({ ...floor, name: ".ctor", kind: "constructor" })).toEqual(["remove"]);
    expect(floorOps({ ...floor, kind: "indexer" })).toEqual(["remove"]);
  });

  it("makes drafts that name the member by its ID, so an overload is never mistaken", () => {
    expect(floorProposal("remove", floor, shown)).toEqual({ title: `Remove ${floor.typeName.replace(/<.*$/, "")}.${shown}`, steps: [{ op: "remove", target: called.id }] });
    expect(floorProposal("rename", floor, shown, "  Renamed ")!.steps).toEqual([{ op: "rename", target: called.id, name: "Renamed" }]);
    expect(floorProposal("rename", floor, shown, " ")).toBeNull();
    expect(floorProposal("move", floor, shown, "Shop.Tax.TaxRules")).toMatchObject({ title: expect.stringContaining("into TaxRules"), steps: [{ op: "move", target: called.id, to: "Shop.Tax.TaxRules" }] });
    expect(floorProposal("move", floor, shown, "")).toBeNull();
    // The drafts are valid proposals on the model.
    for (const input of [floorProposal("remove", floor, shown)!, floorProposal("rename", floor, shown, "Renamed")!]) {
      const p = previewProposal(model, { schema: "codecivitas.proposal/0.1", origin: "user", ...input });
      expect(p.problems.filter((x) => x.severity === "error")).toEqual([]);
      expect(p.steps[0]!.member?.member.id).toBe(called.id);
    }
  });

  it("offers the types a member calls or that call it as targets of a move, most places first", () => {
    const relations: MemberRelations = {
      id: called.id,
      known: true,
      callers: [
        { id: "m:a", name: "A", kind: "method", type: "t:X", owner: "X", edge: "call", count: 1 },
        { id: "m:own", name: "B", kind: "method", type: called.type, owner: "Own", edge: "call", count: 9 },
      ],
      callees: [{ id: "m:c", name: "C", kind: "method", type: "t:Y", owner: "Y", edge: "call", count: 3 }, { id: "m:d", name: "D", kind: "method", type: "t:X", owner: "X", edge: "use", count: 3 }],
      moreCallers: 0,
      moreCallees: 0,
    };
    expect(floorMoveChoices(relations, called.type)).toEqual([
      { type: "t:X", label: "X", places: 4 },
      { type: "t:Y", label: "Y", places: 3 },
    ]);
    expect(floorMoveChoices({ ...relations, known: false }, called.type)).toEqual([]);
    expect(floorMoveChoices(null, called.type)).toEqual([]);
  });

  it("words a member step with what the model says apart from the estimate", () => {
    const remove = stepLines(preview([{ op: "remove", target: called.id }]).steps[0]!);
    expect(remove.sentence).toMatch(/^Removing /);
    expect(remove.facts[0]).toMatch(/^Frees \d+ lines? in /);
    expect(remove.facts.some((f) => /^Called or used by \d+ members? in \d+ types? at \d+ places?: /.test(f))).toBe(true);
    expect(remove.estimates).toHaveLength(1);
    expect(remove.estimates[0]).toMatch(/^(Then \d+ private members? would be unused|Nothing else would become unused)/);

    const rename = stepLines(preview([{ op: "rename", target: called.id, name: "Renamed" }]).steps[0]!);
    expect(rename.facts[0]).toMatch(/^Changes \d+ places? in \d+ types? that call or use it\.$/);
    expect(rename.estimates).toEqual([]);

    const other = model.types.find((t) => t.id !== called.type && t.kind === "class" && !t.generated)!;
    const move = stepLines(preview([{ op: "move", target: called.id, to: other.id }]).steps[0]!);
    expect(move.facts[0]).toContain(`into ${other.name.replace(/<.*$/, "")}`);
    expect(move.estimates.some((e) => /between districts\.$/.test(e))).toBe(true);
    for (const f of move.facts) expect(f).not.toMatch(/relation|cycle|layering/);
  });

  it("finds the open proposals of a floor, and the card of its building lists them too", () => {
    const steps = preview([{ op: "rename", target: called.id, name: "Renamed" }]).steps;
    const list = [entry(steps), entry(steps, { id: 2, state: "withdrawn" })];
    expect(proposalsOnMember(list, called.id).map((p) => p.id)).toEqual([1]);
    expect(proposalsOnMember(list, "m:other")).toEqual([]);
    expect(proposalsOn(list, called.type).map((p) => p.id)).toEqual([1]);
    expect(memberShort("Shop.Billing.IIssuer.Issue(Shop.Billing.Invoice)")).toBe("IIssuer.Issue(Shop.Billing.Invoice)");
  });

  it("tells an acceptance with what changed outside, and the types that changed only in lines", () => {
    const notes: ProposalNote[] = [];
    const proposals = new Proposals(() => {}, () => "p1", (n) => n && notes.push(n));
    const steps = preview([{ op: "rename", target: called.id, name: "Renamed" }]).steps;
    const ordered = entry(steps, { state: "ordered" });
    proposals.receive({ type: "proposals", proposals: [ordered] } as ServerMessage, null);
    const sentences = ["As planned: 1 of 1 step.", "Nothing changed outside this order. 2 other types changed only in lines (not counted as outside the order).", "No new cycles."];
    proposals.receive({ type: "proposals", proposals: [{ ...ordered, state: "accepted", acceptance: { at: "t1", verdict: "asPlanned", sentences } }] } as ServerMessage, null);
    expect(notes.pop()).toEqual({ kind: "accepted", id: 1, text: `Proposal “Floor”: As planned: 1 of 1 step. ${sentences[1]}` });
  });

  it("offers the section only for the floor being read while its type is selected alone", () => {
    const row: Floor = { id: called.id, name: called.name, kind: called.kind, access: called.access, file: 0, start: 1, end: 2, loc: 2 };
    const reading = { type: called.type, floor: row, relations: null };
    const name = (id: string) => typeName(id);
    expect(currentFloor(null, [called.type], [], name)).toBeNull();
    expect(currentFloor(reading, [], [], name)).toBeNull();
    expect(currentFloor(reading, ["t:other"], [], name)).toBeNull();
    expect(currentFloor(reading, [called.type, "t:other"], [], name)).toBeNull();
    const c = currentFloor(reading, [called.type], [], name)!;
    expect(c.target).toEqual(floor);
    expect(c.open).toEqual([]);
  });

  it("changes the key of the card when the floor, its proposals, its relations or the draft change, and only then", () => {
    const row = (m: typeof called): Floor => ({ id: m.id, name: m.name, kind: m.kind, access: m.access, file: 0, start: 1, end: 2, loc: 2 });
    const other = model.members!.find((m) => m.type === called.type && m.id !== called.id)!;
    const steps = preview([{ op: "rename", target: called.id, name: "Renamed" }]).steps;
    const at = (member: typeof called, list: ProposalEntry[] = [], relations: MemberRelations | null = null) =>
      currentFloor({ type: called.type, floor: row(member), relations }, [called.type], list, typeName);
    const base = floorKey(at(called), null);
    expect(floorKey(null, null)).toBe("");
    expect(base).not.toBe("");
    // The same floor again: the card is not drawn again (a field keeps its caret).
    expect(floorKey(at(called), null)).toBe(base);
    expect(floorKey(at(called), { member: called.id, op: "rename", value: "a" })).toBe(floorKey(at(called), { member: called.id, op: "rename", value: "ab" }));
    // Another floor, a new or changed proposal on it, relations that came, another draft: drawn again.
    expect(floorKey(at(other), null)).not.toBe(base);
    const drafted = floorKey(at(called, [entry(steps)]), null);
    expect(drafted).not.toBe(base);
    expect(floorKey(at(called, [entry(steps, { state: "ordered", changedAt: "2026-11-26T10:05:00.000Z" })]), null)).not.toBe(drafted);
    expect(floorKey(at(called, [entry(steps, { state: "withdrawn" })]), null)).toBe(base);
    const relations: MemberRelations = { id: called.id, known: true, callers: [], callees: [], moreCallers: 0, moreCallees: 0 };
    expect(floorKey(at(called, [], relations), null)).not.toBe(base);
    expect(floorKey(at(called), { member: called.id, op: "move", value: "" })).not.toBe(base);
    // A draft left on another member does not count.
    expect(floorKey(at(called), { member: other.id, op: "move", value: "" })).toBe(base);
  });
});

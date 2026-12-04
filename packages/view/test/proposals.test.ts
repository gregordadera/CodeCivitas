import { describe, expect, it } from "vitest";
import {
  buildCity,
  NodeKind,
  previewProposal,
  type CityPackage,
  type Model,
  type ProposalEntry,
  type ServerMessage,
  type StepPreview,
  type ViewMessage,
} from "@codecivitas/core";
import { generateModel, PRESETS } from "../../sample/src/generator.js";
import { BuildMode, type BuildNote } from "../src/app/build-mode.js";
import {
  cardProposal,
  crossingOffer,
  districtOf,
  districtPlace,
  moveChoices,
  proposalRows,
  proposalsOn,
  Proposals,
  stepLines,
  suggestedDrafts,
  type ProposalNote,
} from "../src/app/proposals.js";

const model: Model = generateModel({ ...PRESETS.tiny, seed: 7 });
const city: CityPackage = buildCity(model).city;
const idOf = (i: number) => city.strings[city.idRef[i]!]!;
const nodeOf = (id: string) => {
  for (let i = 0; i < city.nodeCount; i++) if (idOf(i) === id) return i;
  return -1;
};

/** Two top-level classes of one project in different districts, with relations. */
const types = model.types.filter((t) => t.kind === "class" && !t.outer && !t.generated && nodeOf(t.id) >= 0);
const a = types.find((t) => model.edges.some((e) => e.to === t.id) && types.some((x) => x.project === t.project && x.ns !== t.ns))!;
const b = types.find((t) => t.project === a.project && t.ns !== a.ns)!;
const preview = (steps: object[]) => previewProposal(model, { schema: "codecivitas.proposal/0.1", title: "T", origin: "user", steps });

const entry = (over: Partial<ProposalEntry>): ProposalEntry => {
  const p = preview([{ op: "rename", target: a.id, name: "Renamed" }]);
  return {
    id: 1,
    title: "Rename it",
    origin: "user",
    state: "draft",
    createdAt: "2026-11-26T10:00:00.000Z",
    changedAt: "2026-11-26T10:00:00.000Z",
    steps: [{ op: "rename", target: a.id, name: "Renamed" }],
    preview: p.steps,
    summary: "Rename it: 1 step.",
    assumptions: p.assumptions,
    basis: p.basis,
    warnings: [],
    current: true,
    ...over,
  };
};

describe("proposals in the window: what the card says", () => {
  it("keeps what the model says apart from what the preview estimates", () => {
    const remove = stepLines(preview([{ op: "remove", target: a.id }]).steps[0]!);
    expect(remove.sentence).toMatch(/^Removing /);
    expect(remove.facts[0]).toMatch(/^Frees \d+ lines?/);
    expect(remove.facts.some((f) => /^Still used by \d+ types? at \d+ places?: /.test(f))).toBe(true);
    expect(remove.estimates).toHaveLength(1);
    expect(remove.estimates[0]).toMatch(/^(Then \d+ more types? would be unused|Nothing else would become unused)/);

    const rename = stepLines(preview([{ op: "rename", target: a.id, name: "Renamed" }]).steps[0]!);
    expect(rename.facts[0]).toMatch(/^Changes \d+ places? in \d+ types? that name it\.$/);
    expect(rename.estimates).toEqual([]);

    const move = stepLines(preview([{ op: "move", target: a.id, to: "Somewhere.Else" }]).steps[0]!);
    expect(move.facts[0]).toContain("to Somewhere.Else");
    expect(move.estimates.some((e) => /between districts\.$/.test(e))).toBe(true);
    expect(move.estimates.some((e) => /cycles?/.test(e))).toBe(true);
    // Estimates never appear among the facts.
    for (const f of move.facts) expect(f).not.toMatch(/relation|cycle|layering/);
  });

  it("makes the drafts of the three buttons, and none without a name", () => {
    expect(cardProposal("remove", a.id, "Store<T>")).toEqual({ title: "Remove Store<T>", steps: [{ op: "remove", target: a.id }] });
    expect(cardProposal("rename", a.id, "X", "  Y  ")).toEqual({ title: "Rename X to Y", steps: [{ op: "rename", target: a.id, name: "Y" }] });
    expect(cardProposal("rename", a.id, "X", " ")).toBeNull();
    expect(cardProposal("move", a.id, "X", "")).toEqual({ title: "Move X to the global namespace", steps: [{ op: "move", target: a.id, to: "" }] });
    expect(cardProposal("move", a.id, "X", "A.B", "p:Other")).toEqual({ title: "Move X to A.B", steps: [{ op: "move", target: a.id, to: "A.B", project: "p:Other" }] });
  });

  it("lists drafts first, says who made them, and offers only what the state allows", () => {
    const list = [
      entry({ id: 1, state: "accepted", acceptance: { at: "x", verdict: "asPlanned", sentences: ["As planned: 1 of 1 step."] } }),
      entry({ id: 2, state: "ordered", order: { at: "x", read: true, sent: 1 } }),
      entry({ id: 3, origin: "agent", agent: "Codex" }),
      entry({ id: 4, current: false }),
      entry({ id: 5, stale: ["Unknown target"] }),
    ];
    const rows = proposalRows(list, "Claude");
    expect(rows.map((r) => r.entry.id)).toEqual([5, 4, 3, 2, 1]);
    expect(rows.find((r) => r.entry.id === 3)!.state).toBe("draft, not ordered · suggested by Codex");
    expect(rows.find((r) => r.entry.id === 2)!.state).toBe("ordered, read by Claude · yours");
    expect(rows.find((r) => r.entry.id === 3)!.actions).toEqual(["order", "withdraw"]);
    expect(rows.find((r) => r.entry.id === 4)!.actions).toEqual(["order", "refresh", "withdraw"]);
    expect(rows.find((r) => r.entry.id === 5)!.actions).toEqual(["withdraw"]);
    expect(rows.find((r) => r.entry.id === 2)!.actions).toEqual(["again", "withdraw"]);
    expect(rows.find((r) => r.entry.id === 1)!.actions).toEqual(["remove"]);
    expect(rows.find((r) => r.entry.id === 1)!.acceptance).toEqual(["As planned: 1 of 1 step."]);
    expect(rows[0]!.steps[0]).toMatch(/^Renaming /);
    expect(proposalsOn(list, a.id).map((p) => p.id)).toEqual([5, 4, 3, 2]);
    expect(suggestedDrafts(list)).toBe(1);
  });
});

describe("proposals in the window: across a district border", () => {
  it("reads district IDs and finds the district of a building", () => {
    expect(districtPlace("~n:p:Shop.Core|Shop.Billing")).toMatchObject({ project: "p:Shop.Core", namespace: "Shop.Billing" });
    expect(districtPlace("~n:p:Shop.Core|")).toMatchObject({ namespace: "" });
    expect(districtPlace("t:Shop|X")).toBeNull();
    const d = districtOf(city, nodeOf(a.id))!;
    expect(d).toMatchObject({ project: a.project, namespace: a.ns });
    expect(city.kind[d.node]).toBe(NodeKind.District);
  });

  it("offers to move the first building into the district of the second", () => {
    const offer = crossingOffer(city, nodeOf(a.id), nodeOf(b.id), a.name)!;
    expect(offer.question).toBe(`Move ${a.name} to ${b.ns}? (a proposal for the agent)`);
    expect(offer.proposal).toEqual({ title: `Move ${a.name} to ${b.ns}`, steps: [{ op: "move", target: a.id, to: b.ns }] });
    // The server takes it: a valid move.
    expect(preview(offer.proposal.steps).valid).toBe(true);
    // Same district, or not two buildings: no offer.
    const twin = types.find((t) => t.ns === a.ns && t.project === a.project && t.id !== a.id);
    if (twin) expect(crossingOffer(city, nodeOf(a.id), nodeOf(twin.id), a.name)).toBeNull();
    expect(crossingOffer(city, nodeOf(a.id), districtOf(city, nodeOf(b.id))!.node, a.name)).toBeNull();
  });

  it("names the project when the other building stands in another one", () => {
    const other = types.find((t) => t.project !== a.project)!;
    const offer = crossingOffer(city, nodeOf(a.id), nodeOf(other.id), a.name)!;
    expect(offer.proposal.steps[0]).toEqual({ op: "move", target: a.id, to: other.ns, project: other.project });
    expect(offer.question).toMatch(/ in .+\? \(a proposal for the agent\)$/);
  });

  it("offers the namespaces of its own project first, without its own district", () => {
    const choices = moveChoices(city, nodeOf(a.id));
    expect(choices.length).toBeGreaterThan(0);
    expect(choices.some((c) => c.project === a.project && c.namespace === a.ns)).toBe(false);
    const firstOther = choices.findIndex((c) => !c.own);
    if (firstOther >= 0) expect(choices.slice(firstOther).every((c) => !c.own)).toBe(true);
  });

  it("hands a refused swap across the border to the window", () => {
    const notes: BuildNote[] = [];
    const sent: ViewMessage[] = [];
    const build = new BuildMode((m) => sent.push(m), () => "z1", (n) => n && notes.push(n));
    build.startSwap(a.id);
    build.swapWith(b.id, "swap");
    build.receive({ type: "error", requestId: "z1", code: "other-district", message: "stands in another district" });
    expect(notes).toEqual([{ kind: "error", text: "stands in another district", crossing: [a.id, b.id] }]);
  });
});

describe("proposals in the window: requests and answers", () => {
  function proposals() {
    const sent: ViewMessage[] = [];
    const notes: (ProposalNote | undefined)[] = [];
    let n = 0;
    const state = new Proposals((m) => sent.push(m), () => `q${++n}`, (note) => notes.push(note));
    return { state, sent, notes };
  }

  it("sends the requests with their own IDs and tells the answer", () => {
    const { state, sent, notes } = proposals();
    state.create({ title: "Rename it", steps: [{ op: "rename", target: a.id, name: "Renamed" }] });
    state.order(1);
    state.withdraw(1);
    state.remove(1);
    state.refresh();
    expect(sent.map((m) => [m.type, (m as { requestId: string }).requestId])).toEqual([
      ["proposal.create", "q1"],
      ["proposal.order", "q2"],
      ["proposal.withdraw", "q3"],
      ["proposal.remove", "q4"],
      ["proposal.refresh", "q5"],
    ]);
    expect(state.receive({ type: "proposals", proposals: [entry({})], requestId: "q1", id: 1 }, null)).toBe(true);
    expect(notes.pop()).toEqual({ kind: "created", id: 1, text: "Draft made: “Rename it”. Nothing is ordered yet." });
    expect(state.receive({ type: "proposals", proposals: [entry({ state: "ordered" })], requestId: "q2", id: 1 }, "Claude")).toBe(true);
    expect(notes.pop()).toMatchObject({ kind: "ordered", text: "Ordered: “Rename it”. Claude reads it with look." });
    expect(state.receive({ type: "error", requestId: "q3", code: "bad-proposal", message: "Proposal 1 is not open." }, null)).toBe(true);
    expect(notes.pop()).toEqual({ kind: "error", text: "Proposal 1 is not open." });
    // Errors of other requests are not its own.
    expect(state.receive({ type: "error", requestId: "z9", code: "bad-zoning", message: "no" }, null)).toBe(false);
    expect(state.list.map((p) => p.state)).toEqual(["ordered"]);
  });

  it("tells a new suggestion of the agent and a fresh acceptance once", () => {
    const { state, notes } = proposals();
    const list = (...l: ProposalEntry[]): ServerMessage => ({ type: "proposals", proposals: l });
    state.receive(list(entry({ id: 1, state: "ordered" })), "Claude");
    expect(notes.pop()).toBeUndefined();
    state.receive(list(entry({ id: 1, state: "ordered" }), entry({ id: 2, origin: "agent", agent: "Claude", title: "Move it" })), "Claude");
    expect(notes.pop()).toEqual({ kind: "suggested", id: 2, text: "Claude suggests a proposal: Move it. The panel Agent lists it." });
    const accepted = entry({ id: 1, state: "accepted", acceptance: { at: "t1", verdict: "asPlanned", sentences: ["As planned: 1 of 1 step."] } });
    state.receive(list(accepted, entry({ id: 2, origin: "agent" })), "Claude");
    expect(notes.pop()).toEqual({ kind: "accepted", id: 1, text: "Proposal “Rename it”: As planned: 1 of 1 step." });
    state.receive(list(accepted, entry({ id: 2, origin: "agent" })), "Claude");
    expect(notes.pop()).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkProposal,
  freeLotsIn,
  namespaceId,
  planBuildingSide,
  previewProposal,
  projectId,
  proposalOrderText,
  proposalStepSentence,
  proposalSummary,
  signatureParameters,
  splitMemberRef,
  type Member,
  type Model,
  type MovePreview,
  type NotePreview,
  type Proposal,
  type ProposalStep,
  type RemovePreview,
  type RenamePreview,
} from "../src/index.js";
import { makeModel, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

const proposal = (steps: ProposalStep[], over: Partial<Proposal> = {}): Proposal => ({ schema: "codecivitas.proposal/0.1", title: "Members", origin: "user", steps, ...over });

function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) freeze(v);
    Object.freeze(value);
  }
  return value;
}

const C = "Shop.Core";
const W = "Shop.Web";
const S = "Shop.Core|Shop.Billing.InvoiceService";

/**
 * A service with two overloads of Issue, private helpers (Format uses Pad alone; Log is used by Format and by the
 * other overload), an interface it implements and a type that overrides Issue(Invoice). A controller in another
 * project calls Issue(Invoice) twice; Issue(Invoice) also asks the tax rules for a rate.
 */
function shop(): Model {
  const types: TypeSpec[] = [
    { project: C, ns: "Shop.Billing", name: "InvoiceService", loc: 120 },
    { project: C, ns: "Shop.Billing", name: "Invoice", loc: 40 },
    { project: C, ns: "Shop.Billing", name: "IIssuer", kind: "interface", loc: 8 },
    { project: C, ns: "Shop.Billing", name: "SpecialService", loc: 30 },
    { project: C, ns: "Shop.Tax", name: "TaxRules", loc: 50 },
    { project: W, ns: "Shop.Web", name: "InvoiceController", loc: 60 },
  ];
  const edges: EdgeSpec[] = [
    [S, "Shop.Core|Shop.Billing.IIssuer", "inherit"],
    ["Shop.Core|Shop.Billing.SpecialService", S, "inherit"],
    ["Shop.Web|Shop.Web.InvoiceController", S, "call", 2],
    [S, "Shop.Core|Shop.Billing.Invoice", "use", 1],
    [S, "Shop.Core|Shop.Tax.TaxRules", "call", 1],
  ];
  const model = makeModel([{ name: C }, { name: W }], types, edges, "Shop.sln");
  const members: Member[] = [];
  const add = (type: string, rest: string, access: Member["access"] = "public", kind: Member["kind"] = rest.includes("(") ? "method" : "property", start = 10) => {
    const t = tid(type);
    const name = rest.replace(/\(.*$/, "");
    members.push({ id: `m:${t.slice(2)}.${rest}`, type: t, name, kind: name === ".ctor" ? "constructor" : kind, access, file: 0, start, end: start + 4, loc: 5 });
  };
  add(S, "Issue(Shop.Billing.Invoice)", "public", "method", 10);
  add(S, "Issue(int)", "public", "method", 20);
  add(S, "Format(Shop.Billing.Invoice)", "private", "method", 30);
  add(S, "Pad(string)", "private", "method", 40);
  add(S, "Log(string)", "private", "method", 50);
  add(S, "_repo", "private", "field", 5);
  add(S, ".ctor()", "public", "constructor", 7);
  add("Shop.Core|Shop.Billing.Invoice", "Total");
  add("Shop.Core|Shop.Billing.IIssuer", "Issue(Shop.Billing.Invoice)");
  add("Shop.Core|Shop.Billing.SpecialService", "Issue(Shop.Billing.Invoice)");
  add("Shop.Core|Shop.Tax.TaxRules", "RateFor(string)");
  add("Shop.Web|Shop.Web.InvoiceController", "Post(Shop.Billing.Invoice)");
  model.members = members;
  const m = (type: string, rest: string) => `m:${tid(type).slice(2)}.${rest}`;
  model.memberEdges = [
    { from: m("Shop.Web|Shop.Web.InvoiceController", "Post(Shop.Billing.Invoice)"), to: m(S, "Issue(Shop.Billing.Invoice)"), kind: "call", count: 2 },
    { from: m(S, "Issue(Shop.Billing.Invoice)"), to: m(S, "Format(Shop.Billing.Invoice)"), kind: "call", count: 1 },
    { from: m(S, "Issue(Shop.Billing.Invoice)"), to: m("Shop.Core|Shop.Tax.TaxRules", "RateFor(string)"), kind: "call", count: 1 },
    { from: m(S, "Format(Shop.Billing.Invoice)"), to: m(S, "Pad(string)"), kind: "call", count: 1 },
    { from: m(S, "Format(Shop.Billing.Invoice)"), to: m(S, "Log(string)"), kind: "call", count: 1 },
    { from: m(S, "Issue(int)"), to: m(S, "Log(string)"), kind: "call", count: 1 },
    { from: m(S, "Format(Shop.Billing.Invoice)"), to: m("Shop.Core|Shop.Billing.Invoice", "Total"), kind: "use", count: 1 },
  ];
  return model;
}

const FORMAT = "m:Shop.Core|Shop.Billing.InvoiceService.Format(Shop.Billing.Invoice)";

describe("member references", () => {
  it("split a reference at the last dot outside brackets, and read parameters", () => {
    expect(splitMemberRef("Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)")).toEqual({ type: "Shop.Billing.InvoiceService", member: "Issue(Shop.Billing.Invoice)" });
    expect(splitMemberRef("Store<T>.Get(Map<K, V>)")).toEqual({ type: "Store<T>", member: "Get(Map<K, V>)" });
    expect(splitMemberRef("InvoiceMapper..ctor()")).toEqual({ type: "InvoiceMapper", member: ".ctor()" });
    expect(splitMemberRef("Invoice")).toBeNull();
    expect(signatureParameters("Get(Map<K, V>, int)")).toEqual(["Map<K,V>", "int"]);
    expect(signatureParameters("Total")).toBeNull();
    expect(signatureParameters("Clear()")).toEqual([]);
  });
});

describe("checkProposal with members", () => {
  it("resolves a member by ID, as Type.Member, and an overload by its parameters", () => {
    const model = freeze(shop());
    const check = checkProposal(
      proposal([
        { op: "remove", target: "InvoiceService.Format" },
        { op: "rename", target: "Shop.Billing.InvoiceService.Issue(int)", name: "IssueNumber" },
        { op: "rename", target: "InvoiceService.issue(Invoice)", name: "Send" },
        { op: "note", target: "m:Shop.Core|Shop.Billing.InvoiceService.Pad(string)", kind: "keep", text: "Called by reflection from the PDF plug-in." },
      ]),
      model,
    );
    expect(check.problems).toEqual([]);
    expect(check.steps.map((s) => [s.targetId, s.memberId])).toEqual([
      [tid(S), FORMAT],
      [tid(S), "m:Shop.Core|Shop.Billing.InvoiceService.Issue(int)"],
      [tid(S), "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)"],
      [tid(S), "m:Shop.Core|Shop.Billing.InvoiceService.Pad(string)"],
    ]);
  });

  it("never guesses an overload, and says what is wrong with a member step", () => {
    const model = shop();
    const codes = (steps: ProposalStep[]) => checkProposal(proposal(steps), model).problems.filter((p) => p.severity === "error").map((p) => [p.step, p.code]);
    const ambiguous = checkProposal(proposal([{ op: "remove", target: "InvoiceService.Issue" }]), model).problems[0]!;
    expect(ambiguous.code).toBe("ambiguousTarget");
    expect(ambiguous.message).toContain("InvoiceService.Issue(Shop.Billing.Invoice)");
    expect(ambiguous.message).toContain("InvoiceService.Issue(int)");
    expect(codes([{ op: "remove", target: "InvoiceService.Nothing" }])).toEqual([[0, "unknownTarget"]]);
    expect(codes([{ op: "rename", target: "InvoiceService..ctor()", name: "Make" }])).toEqual([[0, "invalidName"]]);
    expect(codes([{ op: "rename", target: "InvoiceService.Format", name: "Format<T>" }])).toEqual([[0, "invalidName"]]);
    expect(codes([{ op: "rename", target: "InvoiceService.Format", name: "Format" }])).toEqual([[0, "noChange"]]);
    expect(codes([{ op: "split", target: "InvoiceService.Format", into: [{ name: "X", members: ["Pad"] }] }])).toEqual([[0, "notAType"]]);
    expect(codes([{ op: "move", target: "InvoiceService.Format", to: "Shop.Tax", project: "Shop.Web" }])).toContainEqual([0, "shape"]);
    expect(codes([{ op: "move", target: "InvoiceService.Format", to: "InvoiceService" }])).toEqual([[0, "noChange"]]);
    expect(codes([{ op: "move", target: "InvoiceService.Format", to: "Invoice.Total" }])).toEqual([[0, "notAType"]]);
    // A member goes with its type; it cannot go into a type that is removed.
    expect(codes([{ op: "remove", target: "InvoiceService" }, { op: "rename", target: "InvoiceService.Format", name: "Render" }])).toEqual([[1, "conflictingSteps"]]);
    expect(codes([{ op: "remove", target: "TaxRules" }, { op: "move", target: "InvoiceService.Format", to: "TaxRules" }])).toEqual([[1, "conflictingSteps"]]);
    // The same member twice, and removed and renamed.
    expect(codes([{ op: "remove", target: FORMAT }, { op: "rename", target: "InvoiceService.Format", name: "Render" }])).toEqual([[1, "conflictingSteps"]]);
    // One change per member: a rename and a move of one member cannot be checked step by step.
    expect(codes([{ op: "move", target: "InvoiceService.Format", to: "TaxRules" }, { op: "rename", target: FORMAT, name: "Render" }])).toEqual([[1, "conflictingSteps"]]);
    // Two overloads are two targets.
    expect(codes([{ op: "rename", target: "InvoiceService.Issue(int)", name: "A" }, { op: "rename", target: "InvoiceService.Issue(Invoice)", name: "B" }])).toEqual([]);
    // A step on the type and one on its member do not contradict each other.
    expect(codes([{ op: "rename", target: "InvoiceService", name: "Billing" }, { op: "rename", target: "InvoiceService.Format", name: "Render" }])).toEqual([]);
    // Two steps that end on one signature in one type. Two overloads renamed to one name stay two overloads.
    expect(codes([{ op: "rename", target: "InvoiceService.Pad", name: "Write" }, { op: "rename", target: "InvoiceService.Log", name: "Write" }])).toEqual([[1, "conflictingSteps"]]);
    expect(codes([{ op: "rename", target: "InvoiceService.Issue(int)", name: "Send" }, { op: "rename", target: "InvoiceService.Issue(Invoice)", name: "Send" }])).toEqual([]);
    expect(codes([{ op: "rename", target: "TaxRules.RateFor", name: "Pad" }, { op: "move", target: "InvoiceService.Pad", to: "TaxRules" }])).toEqual([[1, "conflictingSteps"]]);
    // A split names members of its type: not one another step removes, renames, moves or notes, and each once.
    const split = (members: string[][]) => ({ op: "split" as const, target: "InvoiceService", into: members.map((m, k) => ({ name: `Part${k}`, members: m })) });
    expect(codes([split([["Format", "Pad"]]), { op: "remove", target: "InvoiceService.Pad" }])).toEqual([[1, "conflictingSteps"]]);
    expect(codes([{ op: "move", target: "InvoiceService.Format", to: "TaxRules" }, split([["Format"]])])).toEqual([[0, "conflictingSteps"]]);
    expect(codes([split([["Format"], ["Format", "Pad"]])])).toEqual([[0, "conflictingSteps"]]);
    expect(codes([split([["Format"]]), { op: "remove", target: "InvoiceService.Pad" }])).toEqual([]);
  });

  it("knows no members in a model without them", () => {
    const model = shop();
    delete model.members;
    const p = checkProposal(proposal([{ op: "remove", target: "InvoiceService.Format" }]), model).problems[0]!;
    expect(p.code).toBe("unknownTarget");
    expect(p.message).toBe('"InvoiceService.Format" names no type in the model.');
  });
});

describe("previewProposal with members", () => {
  it("removes a member: facts from the model, the private chain as an estimate, the model untouched", () => {
    const model = freeze(shop());
    const preview = previewProposal(model, proposal([{ op: "remove", target: "InvoiceService.Format" }]));
    expect(preview.valid).toBe(true);
    const p = preview.steps[0] as RemovePreview;
    expect(p.target).toBe(tid(S));
    expect(p.name).toBe("Shop.Billing.InvoiceService.Format(Shop.Billing.Invoice)");
    expect(p.member!.member).toMatchObject({ signature: "Format(Shop.Billing.Invoice)", kind: "method", access: "private", lines: 5, file: "Shop.Core/InvoiceService.cs", line: 30, overloads: 0 });
    expect(p.member!.callers.map((c) => [c.name, c.places])).toEqual([["Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)", 1]]);
    expect(p.freedLines).toBe(5);
    expect(p.removed).toEqual([]);
    // Pad is only called by Format; Log is also called by Issue(int).
    expect(p.memberChain!.map((c) => [c.name, c.depth])).toEqual([["Shop.Billing.InvoiceService.Pad(string)", 1]]);
    expect(p.estimate).toBe(true);
    expect(p.notices[0]).toBe("Still called or used by 1 member in 1 type (1 place): those uses have to go first.");
    // The same notices as a key and values, for views in other languages (one per notice).
    expect(p.noticeNotes).toHaveLength(p.notices.length);
    expect(p.noticeNotes![0]).toMatchObject({ key: "stillCalled" });
    expect(proposalStepSentence(p)).toBe("Removing InvoiceService.Format(Shop.Billing.Invoice) frees 5 lines; 1 private member would then be unused. Now called or used by 1 member in 1 type (1 place).");
    expect(preview.totals).toMatchObject({ removedTypes: 0, removedMembers: 1, freedLines: 5, stillReferenced: 1 });
    expect(proposalSummary(preview)).toBe("Members: 1 step; frees 5 lines; 1 removed member is still used.");
    expect(preview.scope.types).toEqual([tid(S)]);
    const order = proposalOrderText(preview, { id: 3 })!;
    expect(order).toContain('1. Remove the method "Shop.Billing.InvoiceService.Format(Shop.Billing.Invoice)" in "Shop.Core/InvoiceService.cs" (line 30 in the last analysis); it has 5 lines.');
    expect(order).toContain("Names in double quotes are type and member names");
    expect(order).toContain('Afterwards 1 private member would be unused ("Shop.Billing.InvoiceService.Pad(string)")');
  });

  it("renames one overload: places from the member relations, kin along the inheritance, the new signature", () => {
    const model = freeze(shop());
    const preview = previewProposal(model, proposal([{ op: "rename", target: "InvoiceService.Issue(Invoice)", name: "Send" }]));
    const p = preview.steps[0] as RenamePreview;
    expect(p.newSignature).toBe("Send(Shop.Billing.Invoice)");
    expect(p.newQualifiedName).toBe("Shop.Billing.InvoiceService.Send(Shop.Billing.Invoice)");
    expect([p.places, p.referrerTotal]).toEqual([2, 1]);
    expect(p.member!.kin.map((k) => [k.how, k.name])).toEqual([
      ["implements", "Shop.Billing.IIssuer.Issue(Shop.Billing.Invoice)"],
      ["overriddenBy", "Shop.Billing.SpecialService.Issue(Shop.Billing.Invoice)"],
    ]);
    expect(p.member!.member.overloads).toBe(1);
    expect(proposalStepSentence(p)).toBe("Renaming InvoiceService.Issue(Shop.Billing.Invoice) to Send changes 2 places in 1 type.");
    // Kin and the controller are in the scope: their code changes with it.
    expect(preview.scope.referrers).toEqual([tid("Shop.Core|Shop.Billing.IIssuer"), tid("Shop.Core|Shop.Billing.SpecialService"), tid("Shop.Web|Shop.Web.InvoiceController")].sort());
    const order = proposalOrderText(preview)!;
    expect(order).toContain('Rename the method "Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)" in "Shop.Core/InvoiceService.cs" (line 10 in the last analysis) to "Send" (new signature "Send(Shop.Billing.Invoice)")');
    expect(order).toContain('Only this one: 1 other member named "Issue" in "Shop.Billing.InvoiceService" stays as it is.');
    expect(order).toContain("Rename them together with it, as the IDE does");
  });

  it("tells an overload from a clash when renaming", () => {
    const model = shop();
    const overload = previewProposal(model, proposal([{ op: "rename", target: "InvoiceService.Issue(int)", name: "Format" }])).steps[0] as RenamePreview;
    expect(overload.memberOverloads).toEqual(["Format(Shop.Billing.Invoice)"]);
    expect(overload.memberConflicts).toEqual([]);
    const clash = previewProposal(model, proposal([{ op: "rename", target: "InvoiceService.Format", name: "_repo" }]));
    expect((clash.steps[0] as RenamePreview).memberConflicts).toEqual(["_repo"]);
    expect(clash.totals.conflicts).toBe(1);
    expect(proposalStepSentence(clash.steps[0]!)).toContain("Name taken: _repo.");
  });

  it("moves a member into another type: what stays behind, and the relations it takes along (estimate)", () => {
    const model = freeze(shop());
    const preview = previewProposal(model, proposal([{ op: "move", target: "InvoiceService.Format", to: "TaxRules" }]));
    expect(preview.valid).toBe(true);
    const p = preview.steps[0] as MovePreview;
    expect(p.toType).toBe(tid("Shop.Core|Shop.Tax.TaxRules"));
    expect(p.newQualifiedName).toBe("Shop.Tax.TaxRules.Format(Shop.Billing.Invoice)");
    expect(p.leftBehind).toEqual(["Log(string)", "Pad(string)"]);
    // TaxRules would use InvoiceService (what stays behind) and Invoice: Shop.Tax → Shop.Billing is new, and with
    // Shop.Billing → Shop.Tax (Issue asks for the rate) that closes a cycle between the two districts.
    expect(p.districts.added.map((l) => [l.fromLabel, l.toLabel])).toEqual([["Shop.Tax in Shop.Core", "Shop.Billing in Shop.Core"]]);
    expect(p.newCycles.map((c) => [c.level, c.members.map((m) => m.label)])).toEqual([["district", ["Shop.Billing in Shop.Core", "Shop.Tax in Shop.Core"]]]);
    expect(p.estimate).toBe(true);
    expect(proposalStepSentence(p)).toBe("Moving InvoiceService.Format(Shop.Billing.Invoice) into TaxRules (estimate): 1 new and 0 dropped relation between districts, 1 new or grown cycle. It uses 2 members that stay behind.");
    expect(preview.totals).toMatchObject({ movedTypes: 0, movedMembers: 1, newCycles: 1 });
    expect(preview.scope.types).toEqual([tid(S), tid("Shop.Core|Shop.Tax.TaxRules")]);
    const order = proposalOrderText(preview)!;
    expect(order).toContain('Move the method "Shop.Billing.InvoiceService.Format(Shop.Billing.Invoice)" in "Shop.Core/InvoiceService.cs" (line 30 in the last analysis) into the type "Shop.Tax.TaxRules"');
    expect(order).toContain('It uses 2 members of "Shop.Billing.InvoiceService" that stay there ("Log(string)" and "Pad(string)")');
  });

  it("moves a member out of the only relation between two types: the relation ends", () => {
    const model = shop();
    // Issue(Invoice) is all of InvoiceService → TaxRules and of InvoiceController → InvoiceService. Moved into the
    // controller, Shop.Billing → Shop.Tax ends and Shop.Web → Shop.Tax begins; Shop.Web → Shop.Billing ends and begins
    // again, because Issue still needs Format, which stays behind.
    const p = previewProposal(model, proposal([{ op: "move", target: "InvoiceService.Issue(Invoice)", to: "InvoiceController" }])).steps[0] as MovePreview;
    expect(p.districts.removed.map((l) => [l.fromLabel, l.toLabel])).toEqual([["Shop.Billing in Shop.Core", "Shop.Tax in Shop.Core"]]);
    expect(p.districts.added.map((l) => [l.fromLabel, l.toLabel])).toEqual([["Shop.Web in Shop.Web", "Shop.Tax in Shop.Core"]]);
    expect(p.projects.added).toEqual([]);
    expect(p.access).toEqual([]);
    expect(p.notices).toContain("Issue(Shop.Billing.Invoice) overrides or implements Shop.Billing.IIssuer.Issue(Shop.Billing.Invoice) (same signature): it no longer does in another type.");
  });

  it("lets the steps after a member move see the member in its new type, and counts no removed caller", () => {
    // Frozen: the working copy carries the change, the model does not.
    const model = freeze(shop());
    // A member move first, then the move of a type: the second sees the relations the first made.
    const alone = previewProposal(model, proposal([{ op: "move", target: "TaxRules", to: "Shop.Billing" }])).steps[0] as MovePreview;
    const both = previewProposal(model, proposal([{ op: "move", target: "InvoiceService.Format", to: "TaxRules" }, { op: "move", target: "TaxRules", to: "Shop.Billing" }]));
    const [first, after] = both.steps as MovePreview[];
    // Format calls Pad and Log, which stay behind: TaxRules now uses InvoiceService, a cycle between the districts.
    expect(first!.districts.added.map((l) => `${l.fromLabel} → ${l.toLabel}`)).toEqual(["Shop.Tax in Shop.Core → Shop.Billing in Shop.Core"]);
    expect(first!.newCycles.map((c) => [c.level, c.members.map((x) => x.label)])).toEqual([["district", ["Shop.Billing in Shop.Core", "Shop.Tax in Shop.Core"]]]);
    // Moving TaxRules to Shop.Billing then takes both relations into the district, the one of the member too.
    expect(alone.districts.removed.map((l) => `${l.fromLabel} → ${l.toLabel}`)).toEqual(["Shop.Billing in Shop.Core → Shop.Tax in Shop.Core"]);
    expect(after!.districts.removed.map((l) => `${l.fromLabel} → ${l.toLabel}`).sort()).toEqual(["Shop.Billing in Shop.Core → Shop.Tax in Shop.Core", "Shop.Tax in Shop.Core → Shop.Billing in Shop.Core"]);
    // Two new edges of TaxRules (to InvoiceService for Pad and Log, to Invoice for Total) no longer cross either.
    expect(after!.districts.noLongerCrossing).toBe(alone.districts.noLongerCrossing + 2);
    expect(after!.newCycles).toEqual([]);
    // A later rename of Format's old neighbour Pad knows its caller is in TaxRules now.
    const renamed = previewProposal(model, proposal([{ op: "move", target: "InvoiceService.Format", to: "TaxRules" }, { op: "rename", target: "InvoiceService.Pad", name: "PadLeft" }])).steps[1] as RenamePreview;
    expect(renamed.member!.callers.map((c) => c.name)).toEqual(["Shop.Tax.TaxRules.Format(Shop.Billing.Invoice)"]);
    expect(renamed.referrers.map((r) => r.name)).toEqual(["Shop.Tax.TaxRules"]);
    // Names as the steps before left them: Pad removed first, so Log may take its name; renamed first, Log clashes.
    const free = previewProposal(model, proposal([{ op: "remove", target: "InvoiceService.Pad" }, { op: "rename", target: "InvoiceService.Log", name: "Pad" }])).steps[1] as RenamePreview;
    expect(free.memberConflicts).toEqual([]);
    const overload = previewProposal(model, proposal([{ op: "rename", target: "InvoiceService.Format", name: "Write" }, { op: "rename", target: "InvoiceService.Log", name: "Write" }])).steps[1] as RenamePreview;
    expect([overload.memberConflicts, overload.memberOverloads]).toEqual([[], ["Write(Shop.Billing.Invoice)"]]);
    const taken = previewProposal(model, proposal([{ op: "rename", target: "InvoiceService._repo", name: "Write" }, { op: "rename", target: "InvoiceService.Log", name: "Write" }])).steps[1] as RenamePreview;
    expect(taken.memberConflicts).toEqual(["Write"]);
    // Format is removed in step 1: Pad has no caller left in step 2.
    const two = previewProposal(model, proposal([{ op: "remove", target: "InvoiceService.Format" }, { op: "remove", target: "InvoiceService.Pad" }]));
    expect((two.steps[1] as RemovePreview).member!.callerTotal).toBe(0);
    expect(two.totals.stillReferenced).toBe(1);
  });

  it("notes a member at its own line", () => {
    const model = shop();
    const preview = previewProposal(model, proposal([{ op: "note", target: "InvoiceService.Pad", kind: "keep", text: "The PDF plug-in calls it by name." }]));
    const p = preview.steps[0] as NotePreview;
    expect([p.file, p.line, p.name]).toEqual(["Shop.Core/InvoiceService.cs", 40, "Shop.Billing.InvoiceService.Pad(string)"]);
    expect(proposalStepSentence(p)).toBe("Keep note on InvoiceService.Pad(string): nothing to estimate.");
  });

  it("says so when the model has no member relations", () => {
    const model = shop();
    delete model.memberEdges;
    const preview = previewProposal(model, proposal([{ op: "rename", target: "InvoiceService.Format", name: "Render" }]));
    const p = preview.steps[0] as RenamePreview;
    expect(p.member!.relationsKnown).toBe(false);
    expect(p.estimate).toBe(true);
    expect(p.notices[0]).toContain("The model has no relations between members");
    expect(preview.assumptions).toContain("The model has no relations between members: who calls a member is not known.");
    // The scope falls back to the types that refer to its type.
    expect(preview.scope.referrers).toContain(tid("Shop.Web|Shop.Web.InvoiceController"));
  });
});

describe("free lots in a district (ghosts of proposals)", () => {
  it("finds lots of the given sides in a district of the plan, each kept free for the next", () => {
    const model = shop();
    const { plan } = buildCity(model);
    const district = namespaceId(projectId(C), "Shop.Tax");
    const side = planBuildingSide(plan, tid(S))!;
    expect(side).toBeGreaterThan(0);
    const lots = freeLotsIn(plan, district, [side, 4, 4, 400])!;
    expect(lots).toHaveLength(4);
    const [a, b, c] = lots;
    expect(a!.w).toBe(side);
    // A lot too large for the field is null; the others do not overlap and keep the street.
    expect(lots[3]).toBeNull();
    const apart = (p: typeof a, q: typeof a) => p!.x + p!.w + 3 <= q!.x || q!.x + q!.w + 3 <= p!.x || p!.z + p!.d + 3 <= q!.z || q!.z + q!.d + 3 <= p!.z;
    for (const [p, q] of [[a, b], [a, c], [b, c]] as const) if (p && q) expect(apart(p, q)).toBe(true);
    expect(freeLotsIn(plan, namespaceId(projectId(C), "Shop.Nowhere"), [side])).toBeNull();
    expect(planBuildingSide(plan, "t:nothing")).toBeNull();
  });
});

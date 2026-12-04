import { describe, expect, it } from "vitest";
import { previewProposal, type Model, type NotesAnalysis, type ProposalStep } from "@codecivitas/core";
import { acceptProposal } from "../src/acceptance.js";
import { expectGerman } from "./acceptance-german.js";
import {
  addEdge,
  copyType,
  moveType,
  proposal,
  removeType,
  renameType,
  shop,
  touchType,
  typeOf,
} from "./proposal-helpers.js";

const preview = (model: Model, steps: ProposalStep[]) => {
  const p = previewProposal(model, proposal(steps));
  expect(p.problems.filter((x) => x.severity === "error")).toEqual([]);
  return p;
};
const accept = (model: Model, steps: ProposalStep[], after: Model, changedFiles?: string[]) => expectGerman(acceptProposal(preview(model, steps), model, after, changedFiles ? { changedFiles } : {}).acceptance);

const RENAME: ProposalStep = { op: "rename", target: "Shop.Billing.InvoiceMapper", name: "InvoiceTranslator" };
const MOVE: ProposalStep = { op: "move", target: "Shop.Legacy.TaxCalculator", to: "Shop.Tax" };
const REMOVE: ProposalStep = { op: "remove", target: "Shop.Legacy.FtpUploader" };

describe("acceptance of a proposal", () => {
  it("finds a rename, a move and a removal as planned, by the matching of old and new types", () => {
    const before = shop();
    let after = renameType(before, "Shop.Billing.InvoiceMapper", "InvoiceTranslator");
    after = moveType(after, "Shop.Legacy.TaxCalculator", "Shop.Tax");
    after = removeType(after, "Shop.Legacy.FtpUploader");
    // The service no longer calls the uploader: its code changed, but it referred to a target, so it is in the scope.
    const a = accept(before, [RENAME, MOVE, REMOVE], after);
    expect(a.verdict).toBe("asPlanned");
    expect(a.steps.map((s) => s.outcome)).toEqual(["asPlanned", "asPlanned", "asPlanned"]);
    expect(a.steps[0]).toMatchObject({ now: { qualifiedName: "Shop.Billing.InvoiceTranslator" }, by: "evidence" });
    expect(a.steps[1]).toMatchObject({ now: { qualifiedName: "Shop.Tax.TaxCalculator" } });
    expect(a.outside.typeTotal).toBe(0);
    expect(a.hints).toEqual([]);
    expect(a.sentences[0]).toBe("As planned: 3 of 3 steps.");
    expect(a.sentences).toContain("Nothing changed outside this order.");
    // The move closes a cycle between the namespaces Billing and Tax, as the preview said it would.
    expect(a.cycles).toEqual([{ level: "district", state: "new", members: ["Shop.Billing", "Shop.Tax"] }]);
    expect(a.expected.newCycles).toBe(1);
  });

  it("does not take a copy with the planned name for a rename: the old type is still there (trap)", () => {
    const before = shop();
    const after = copyType(before, "Shop.Billing.InvoiceMapper", "InvoiceTranslator");
    const a = accept(before, [RENAME], after);
    expect(a.verdict).toBe("deviates");
    expect(a.steps[0]).toMatchObject({ outcome: "deviates", reason: "copied", untouched: false, now: { qualifiedName: "Shop.Billing.InvoiceMapper" } });
    expect(a.steps[0]!.sentence).toBe('Step 1: "InvoiceMapper" is still there; a new type "InvoiceTranslator" was added beside it.');
    // The copy is reported with its step, not a second time as outside the order.
    expect(a.outside.types).toEqual([]);
  });

  it("does not take a copy at the target namespace for a move either", () => {
    const before = shop();
    const moved = moveType(before, "Shop.Legacy.TaxCalculator", "Shop.Tax");
    // Old type stays, a copy appears in Shop.Tax.
    const after = structuredClone(before);
    after.types.push(typeOf(moved, "Shop.Tax.TaxCalculator"));
    const a = accept(before, [MOVE], after);
    expect(a.steps[0]).toMatchObject({ outcome: "deviates", reason: "copied" });
  });

  it("says not started when the new analysis shows none of the steps", () => {
    const before = shop();
    const a = accept(before, [RENAME, MOVE, REMOVE], structuredClone(before));
    expect(a.verdict).toBe("notStarted");
    expect(a.steps.map((s) => s.reason)).toEqual(["notDone", "notDone", "stillThere"]);
    expect(a.sentences[0]).toBe("Not carried out yet: no step shows in the new analysis.");
  });

  it("names the deviation: another name, another place, removed instead of renamed, renamed instead of removed", () => {
    const before = shop();
    expect(accept(before, [RENAME], renameType(before, "Shop.Billing.InvoiceMapper", "InvoiceConverter")).steps[0]).toMatchObject({ reason: "otherName" });
    expect(accept(before, [MOVE], moveType(before, "Shop.Legacy.TaxCalculator", "Shop.Billing")).steps[0]).toMatchObject({ reason: "otherPlace" });
    const moveElsewhere = accept(before, [MOVE], moveType(before, "Shop.Legacy.TaxCalculator", "Shop.Tax", "Shop.Data"));
    expect(moveElsewhere.steps[0]).toMatchObject({ reason: "otherPlace" });
    expect(moveElsewhere.steps[0]!.sentence).toContain("project Shop.Data");
    expect(accept(before, [RENAME], removeType(before, "Shop.Billing.InvoiceMapper")).steps[0]).toMatchObject({ reason: "removed" });
    const renamedNotRemoved = accept(before, [REMOVE], renameType(before, "Shop.Legacy.FtpUploader", "FtpSender", true));
    expect(renamedNotRemoved.steps[0]).toMatchObject({ reason: "stillThere", untouched: false, now: { qualifiedName: "Shop.Legacy.FtpSender" } });
    expect(renamedNotRemoved.verdict).toBe("deviates");
  });

  it("lists what changed outside the order, also by hand, without counting it against the steps", () => {
    const before = shop();
    let after = renameType(before, "Shop.Billing.InvoiceMapper", "InvoiceTranslator");
    // The user edits other code meanwhile.
    after = touchType(after, "Shop.Web.Startup");
    after = addEdge(after, "Shop.Data.InvoiceStore", "Shop.Tax.TaxRules");
    const a = accept(before, [RENAME], after, ["Shop.Web/Startup.cs", "Shop.Core/InvoiceTranslator.cs", "README.md"]);
    expect(a.verdict).toBe("asPlanned");
    expect(a.outside.types.map((t) => [t.name, t.change, t.what])).toEqual([
      ["Shop.Data.InvoiceStore", "changed", ["relations"]],
      ["Shop.Web.Startup", "changed", ["loc", "members", "membersAdded"]],
    ]);
    // The renamed file is in the scope (`newFiles`); README.md and the two edited files are not.
    expect(a.outside.files).toEqual(["README.md", "Shop.Data/InvoiceStore.cs", "Shop.Web/Startup.cs"]);
    expect(a.sentences).toContain('Changed outside this order, by the agent or by hand: 2 types, "InvoiceStore" (relations) and "Startup" (1 member added; lines 40 → 47), in 3 files ("README.md", "Shop.Data/InvoiceStore.cs" and "Shop.Web/Startup.cs").');
  });

  it("does not count referrers of a target as outside: their code may change with it", () => {
    const before = shop();
    let after = renameType(before, "Shop.Billing.InvoiceMapper", "InvoiceTranslator");
    after = touchType(after, "Shop.Billing.InvoiceService");
    expect(accept(before, [RENAME], after).outside.types).toEqual([]);
  });

  it("takes a rename the comparison cannot see from the plan, and compares again with it as a hint", () => {
    const before = shop();
    // Renamed with a new file, all members rewritten and no relations left: no evidence for the comparison.
    let after = renameType(before, "Shop.Tax.TaxRules", "TaxTable");
    const t = typeOf(after, "Shop.Tax.TaxTable");
    after.members = after.members!.map((m) => (m.type === t.id ? { ...m, id: `${m.id}x` } : m));
    const p = preview(before, [{ op: "rename", target: "Shop.Tax.TaxRules", name: "TaxTable" }]);
    const plain = acceptProposal(p, before, after, { rematch: false });
    expect(plain.comparison.types.removed.map((x) => x.qualifiedName)).toEqual(["Shop.Tax.TaxRules"]);
    const r = acceptProposal(p, before, after);
    expect(r.acceptance.steps[0]).toMatchObject({ outcome: "asPlanned", by: "plan", confidence: "low" });
    expect(r.acceptance.hints).toEqual([{ before: typeOf(before, "Shop.Tax.TaxRules").id, after: t.id }]);
    expect(r.comparison.types.removed).toEqual([]);
    expect(r.comparison.hints).toEqual({ used: 1, ignored: 0 });
    expect(r.acceptance.outside.types).toEqual([]);
  });

  it("does not take a planned name from the plan while the old type is still there", () => {
    const before = shop();
    // The old type keeps its ID, a stranger of the planned name appears with nothing in common.
    const after = structuredClone(before);
    after.types.push({ ...structuredClone(typeOf(before, "Shop.Tax.TaxRules")), id: "t:Shop.Core|Shop.Tax.TaxTable", name: "TaxTable", qualifiedName: "Shop.Tax.TaxTable", files: [{ path: "Shop.Core/Other.cs", start: 1, end: 9 }] });
    const a = accept(before, [{ op: "rename", target: "Shop.Tax.TaxRules", name: "TaxTable" }], after);
    expect(a.steps[0]).toMatchObject({ outcome: "deviates", reason: "copied" });
    expect(a.hints).toEqual([]);
  });

  it("reports new cycles and dependencies against the layering of the new model", () => {
    const before = shop();
    // The move of the controller into Shop.Core makes Core depend on Data, which depends on Core.
    const after = moveType(before, "Shop.Web.InvoiceController", "Shop.Billing", "Shop.Core");
    const a = accept(before, [{ op: "move", target: "Shop.Web.InvoiceController", to: "Shop.Billing", project: "Shop.Core" }], after);
    expect(a.steps[0]).toMatchObject({ outcome: "asPlanned" });
    expect(a.cycles).toContainEqual({ level: "project", state: "new", members: ["Shop.Core", "Shop.Data"] });
    expect(a.expected.newCycles).toBeGreaterThan(0);
    expect(a.sentences.some((s) => s.startsWith("New cycle between the projects Shop.Core and Shop.Data"))).toBe(true);
  });

  it("checks a note in the new analysis, and does not check a split or a note without an analysis of notes", () => {
    const notes: NotesAnalysis = { version: 1, syntax: { keep: { example: '/// <ai keep="reason" />', pattern: '<ai keep="(?<reason>[^"]*)"' } }, placement: "above" };
    const before = shop();
    before.analyses = { notes };
    const steps: ProposalStep[] = [
      { op: "note", target: "Shop.Legacy.FtpClient", kind: "keep", text: "Used by the nightly job." },
      { op: "split", target: "Shop.Billing.InvoiceService", into: [{ name: "InvoiceExporter", members: ["Export"] }] },
    ];
    const after = structuredClone(before);
    typeOf(after, "Shop.Legacy.FtpClient").notes = [{ kind: "keep", form: "comment", text: "Used by the nightly job." }];
    const a = accept(before, steps, after);
    expect(a.steps.map((s) => [s.outcome, s.reason])).toEqual([
      ["asPlanned", undefined],
      ["notChecked", "split"],
    ]);
    expect(a.verdict).toBe("asPlanned");
    expect(a.sentences[0]).toBe("As planned: 1 of 1 step. 1 step is not checked.");
    expect(accept(before, steps, structuredClone(before)).steps[0]).toMatchObject({ outcome: "deviates", reason: "noteMissing" });
    const blind = structuredClone(after);
    delete blind.analyses;
    const b = accept(before, steps, blind);
    expect(b.steps[0]).toMatchObject({ outcome: "notChecked", reason: "noNotes" });
    expect(b.verdict).toBe("notChecked");
  });

  it("is a deviation when a removed type leaves a nested type behind", () => {
    const before = shop();
    const nested = { ...structuredClone(typeOf(before, "Shop.Legacy.FtpClient")), id: "t:Shop.Core|Shop.Legacy.FtpUploader.Options", name: "Options", qualifiedName: "Shop.Legacy.FtpUploader.Options", outer: typeOf(before, "Shop.Legacy.FtpUploader").id };
    before.types.push(nested);
    const after = removeType(before, "Shop.Legacy.FtpUploader");
    const a = accept(before, [REMOVE], after);
    expect(a.steps[0]).toMatchObject({ outcome: "deviates", reason: "nestedStillThere" });
    expect(accept(before, [REMOVE], removeType(after, "Shop.Legacy.FtpUploader.Options")).steps[0]).toMatchObject({ outcome: "asPlanned" });
  });
});

describe("acceptance: steps on the same type, nested types, moved files", () => {
  const RENAME_TAX: ProposalStep = { op: "rename", target: "Shop.Legacy.TaxCalculator", name: "TaxEngine" };

  it("judges a rename and a move of one type each by its own part", () => {
    const before = shop();
    const steps = [RENAME_TAX, MOVE];
    // Nothing done: not started, not a deviation.
    expect(accept(before, steps, structuredClone(before)).verdict).toBe("notStarted");
    // Only the rename done: the rename is as planned, the move is not done.
    const renamed = renameType(before, "Shop.Legacy.TaxCalculator", "TaxEngine");
    expect(accept(before, steps, renamed).steps.map((s) => [s.outcome, s.reason ?? null])).toEqual([
      ["asPlanned", null],
      ["deviates", "notDone"],
    ]);
    // Only the move done: the other way round.
    const moved = moveType(before, "Shop.Legacy.TaxCalculator", "Shop.Tax");
    expect(accept(before, steps, moved).steps.map((s) => [s.outcome, s.reason ?? null])).toEqual([
      ["deviates", "notDone"],
      ["asPlanned", null],
    ]);
    // Both done.
    expect(accept(before, steps, moveType(renamed, "Shop.Legacy.TaxEngine", "Shop.Tax")).verdict).toBe("asPlanned");
  });

  it("expects a nested type where its outer type moves", () => {
    const before = shop();
    const outer = typeOf(before, "Shop.Legacy.FtpUploader");
    before.types.push({ ...structuredClone(typeOf(before, "Shop.Legacy.FtpClient")), id: "t:Shop.Core|Shop.Legacy.FtpUploader.Options", name: "Options", qualifiedName: "Shop.Legacy.FtpUploader.Options", outer: outer.id, files: [{ path: "Shop.Core/FtpUploader.cs", start: 50, end: 60 }] });
    const after = moveType(before, "Shop.Legacy.FtpUploader", "Shop.Tax");
    const nested = typeOf(after, "Shop.Legacy.FtpUploader.Options");
    const newOuter = typeOf(after, "Shop.Tax.FtpUploader");
    Object.assign(nested, { id: "t:Shop.Core|Shop.Tax.FtpUploader.Settings", name: "Settings", qualifiedName: "Shop.Tax.FtpUploader.Settings", ns: "Shop.Tax", outer: newOuter.id, files: [{ path: newOuter.files[0]!.path, start: 50, end: 60 }] });
    const a = accept(before, [{ op: "move", target: "Shop.Legacy.FtpUploader", to: "Shop.Tax" }, { op: "rename", target: "Shop.Legacy.FtpUploader.Options", name: "Settings" }], after);
    expect(a.steps.map((s) => s.outcome)).toEqual(["asPlanned", "asPlanned"]);
  });

  it("counts the new file of a moved type as inside the order", () => {
    const before = shop();
    const after = moveType(before, "Shop.Legacy.TaxCalculator", "Shop.Tax");
    const a = accept(before, [MOVE], after, ["Shop.Core/Tax/TaxCalculator.cs", "Shop.Core/TaxCalculator.cs"]);
    expect(a.verdict).toBe("asPlanned");
    expect(a.outside.files).toEqual([]);
  });

  it("does not count a type that only shared a renamed file with a target", () => {
    const before = shop();
    // InvoiceMapper.cs holds a second type.
    typeOf(before, "Shop.Billing.Invoice").files = [{ path: "Shop.Core/InvoiceMapper.cs", start: 90, end: 140 }];
    const after = renameType(before, "Shop.Billing.InvoiceMapper", "InvoiceTranslator");
    typeOf(after, "Shop.Billing.Invoice").files = [{ path: "Shop.Core/InvoiceTranslator.cs", start: 90, end: 140 }];
    const a = accept(before, [RENAME], after);
    expect(a.outside.types).toEqual([]);
    expect(a.sentences).toContain("No new cycles.");
  });
});

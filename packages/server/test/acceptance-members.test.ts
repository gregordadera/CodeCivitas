/**
 * The acceptance of steps on members (decision of 2026-11-26) and the threshold for "outside the order": members are
 * paired by their signature inside the type the comparison matched, never by name alone (traps: a member of the same
 * name in another type, another overload, a copy beside the old one).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildCity,
  previewProposal,
  type Member,
  type Model,
  type MovePreview,
  type ProposalStep,
  type SplitPreview,
} from "@codecivitas/core";
import { acceptProposal } from "../src/acceptance.js";
import { expectGerman } from "./acceptance-german.js";
import { placeProposal, ProposalStore } from "../src/proposals.js";
import { proposal, renameType, shop, typeOf } from "./proposal-helpers.js";

/** The shop with an overload of Issue in InvoiceService. */
function shopWithOverload(): Model {
  const m = shop();
  const t = typeOf(m, "Shop.Billing.InvoiceService");
  m.members!.push({ id: `m:${t.id.slice(2)}.Issue(int)`, type: t.id, name: "Issue", kind: "method", access: "public", file: 0, start: 20, end: 24, loc: 5 });
  return m;
}

const memberId = (model: Model, type: string, rest: string) => `m:${typeOf(model, type).id.slice(2)}.${rest}`;

/** Renames one member: a new name, the parameters kept, as an IDE rename does. */
function renameMember(model: Model, type: string, rest: string, name: string): Model {
  const m = structuredClone(model);
  const id = memberId(m, type, rest);
  const x = m.members!.find((y) => y.id === id)!;
  const tail = rest.slice(x.name.length);
  x.id = `m:${typeOf(m, type).id.slice(2)}.${name}${tail}`;
  x.name = name;
  return m;
}

function removeMember(model: Model, type: string, rest: string): Model {
  const m = structuredClone(model);
  const id = memberId(m, type, rest);
  m.members = m.members!.filter((x) => x.id !== id);
  typeOf(m, type).metrics.members -= 1;
  return m;
}

function addMember(model: Model, type: string, rest: string): Model {
  const m = structuredClone(model);
  const t = typeOf(m, type);
  const member: Member = { id: `m:${t.id.slice(2)}.${rest}`, type: t.id, name: rest.replace(/\(.*$/, ""), kind: rest.includes("(") ? "method" : "property", access: "public", file: 0, start: 2, end: 3, loc: 2 };
  m.members!.push(member);
  t.metrics.members += 1;
  return m;
}

const moveMember = (model: Model, from: string, rest: string, to: string) => addMember(removeMember(model, from, rest), to, rest);

const accept = (before: Model, steps: ProposalStep[], after: Model) => {
  const p = previewProposal(before, proposal(steps));
  expect(p.problems.filter((x) => x.severity === "error")).toEqual([]);
  return expectGerman(acceptProposal(p, before, after).acceptance);
};

const RENAME_ISSUE: ProposalStep = { op: "rename", target: "InvoiceService.Issue(Invoice)", name: "Send" };

describe("acceptance of member steps", () => {
  it("takes a member rename as planned by the pairing of signatures in the matched type", () => {
    const before = shopWithOverload();
    const a = accept(before, [RENAME_ISSUE], renameMember(before, "Shop.Billing.InvoiceService", "Issue(Shop.Billing.Invoice)", "Send"));
    expect(a.verdict).toBe("asPlanned");
    expect(a.steps[0]).toMatchObject({
      outcome: "asPlanned",
      member: memberId(before, "Shop.Billing.InvoiceService", "Issue(Shop.Billing.Invoice)"),
      memberNow: memberId(before, "Shop.Billing.InvoiceService", "Send(Shop.Billing.Invoice)"),
      sentence: 'Step 1: "InvoiceService.Issue(Shop.Billing.Invoice)" renamed to "Send" as planned.',
    });
  });

  it("does not take a member of the same name in another type (trap)", () => {
    const before = shopWithOverload();
    // Nothing changes in InvoiceService; the store gets a member called Send.
    const after = renameMember(before, "Shop.Data.InvoiceStore", "Save(Shop.Billing.Invoice)", "Send");
    const a = accept(before, [RENAME_ISSUE], after);
    expect(a.steps[0]).toMatchObject({ outcome: "deviates", reason: "notDone", untouched: true });
    expect(a.verdict).toBe("notStarted");
  });

  it("tells overloads apart: renaming the other one is not the planned step (trap)", () => {
    const before = shopWithOverload();
    const after = renameMember(before, "Shop.Billing.InvoiceService", "Issue(int)", "Send");
    const a = accept(before, [RENAME_ISSUE], after);
    expect(a.steps[0]).toMatchObject({ outcome: "deviates", reason: "notDone", untouched: false });
    expect(a.steps[0]!.sentence).toBe('Step 1: "InvoiceService.Issue(Shop.Billing.Invoice)" was not renamed; "Send(int)" appeared instead (another overload?).');
  });

  it("finds a copy beside the old member, another name, and a member that is gone", () => {
    const before = shopWithOverload();
    const copy = addMember(before, "Shop.Billing.InvoiceService", "Send(Shop.Billing.Invoice)");
    expect(accept(before, [RENAME_ISSUE], copy).steps[0]).toMatchObject({ reason: "copied" });
    const other = renameMember(before, "Shop.Billing.InvoiceService", "Issue(Shop.Billing.Invoice)", "Dispatch");
    const o = accept(before, [RENAME_ISSUE], other).steps[0]!;
    expect(o).toMatchObject({ reason: "otherName" });
    expect(o.sentence).toContain('renamed to "Dispatch", not "Send"');
    const gone = removeMember(before, "Shop.Billing.InvoiceService", "Issue(Shop.Billing.Invoice)");
    expect(accept(before, [RENAME_ISSUE], gone).steps[0]).toMatchObject({ reason: "removed" });
  });

  it("follows the type when it is renamed in the same proposal", () => {
    const before = shopWithOverload();
    let after = renameMember(before, "Shop.Billing.InvoiceService", "Issue(Shop.Billing.Invoice)", "Send");
    after = renameType(after, "Shop.Billing.InvoiceService", "BillingService");
    const a = accept(before, [{ op: "rename", target: "InvoiceService", name: "BillingService" }, RENAME_ISSUE], after);
    expect(a.steps.map((s) => s.outcome)).toEqual(["asPlanned", "asPlanned"]);
    expect(a.steps[1]).toMatchObject({ now: { qualifiedName: "Shop.Billing.BillingService" }, memberNow: "m:Shop.Core|Shop.Billing.BillingService.Send(Shop.Billing.Invoice)" });
  });

  it("removes a member, and moves one into another type", () => {
    const before = shopWithOverload();
    const REMOVE: ProposalStep = { op: "remove", target: "InvoiceService.Issue(int)" };
    expect(accept(before, [REMOVE], removeMember(before, "Shop.Billing.InvoiceService", "Issue(int)")).verdict).toBe("asPlanned");
    const kept = accept(before, [REMOVE], removeMember(before, "Shop.Billing.InvoiceService", "Issue(Shop.Billing.Invoice)"));
    expect(kept.steps[0]).toMatchObject({ outcome: "deviates", reason: "stillThere" });

    const MOVE: ProposalStep = { op: "move", target: "TaxCalculator.Round", to: "TaxRules" };
    const moved = accept(before, [MOVE], moveMember(before, "Shop.Legacy.TaxCalculator", "Round(decimal)", "Shop.Tax.TaxRules"));
    expect(moved.steps[0]).toMatchObject({ outcome: "asPlanned", now: { qualifiedName: "Shop.Tax.TaxRules" }, memberNow: "m:Shop.Core|Shop.Tax.TaxRules.Round(decimal)" });
    // With other parameters on the way (it takes what it used of its old type), the name counts.
    const withParameter = accept(before, [MOVE], addMember(removeMember(before, "Shop.Legacy.TaxCalculator", "Round(decimal)"), "Shop.Tax.TaxRules", "Round(decimal,int)"));
    expect(withParameter.steps[0]).toMatchObject({ outcome: "asPlanned" });
    const copied = accept(before, [MOVE], addMember(before, "Shop.Tax.TaxRules", "Round(decimal)"));
    expect(copied.steps[0]).toMatchObject({ reason: "copied" });
    expect(accept(before, [MOVE], before).steps[0]).toMatchObject({ reason: "notDone", untouched: true });
    // A member of that signature that was in the target before is not the moved one.
    const taken = addMember(before, "Shop.Tax.TaxRules", "Round(decimal)");
    expect(accept(taken, [MOVE], taken).steps[0]).toMatchObject({ reason: "notDone", untouched: true });
    expect(accept(taken, [MOVE], removeMember(taken, "Shop.Legacy.TaxCalculator", "Round(decimal)")).steps[0]).toMatchObject({ outcome: "deviates", reason: "otherPlace" });
  });

  it("does not check member steps against a model without members", () => {
    const before = shopWithOverload();
    const after = structuredClone(before);
    delete after.members;
    const a = accept(before, [RENAME_ISSUE], after);
    expect(a.steps[0]).toMatchObject({ outcome: "notChecked", reason: "noMembers" });
    expect(a.verdict).toBe("notChecked");
  });
});

describe("outside the order: only real changes count (decision of 2026-11-26)", () => {
  it("counts types that changed only in lines, and lists those whose members changed", () => {
    const before = shopWithOverload();
    let after = renameMember(before, "Shop.Billing.InvoiceService", "Issue(Shop.Billing.Invoice)", "Send");
    // Lines only: a longer method body in two other types.
    for (const name of ["Shop.Web.Startup", "Shop.Tax.TaxRules"]) typeOf(after, name).metrics.loc += 5;
    let a = accept(before, [RENAME_ISSUE], after);
    expect(a.verdict).toBe("asPlanned");
    expect(a.outside).toMatchObject({ typeTotal: 0, linesOnly: 2 });
    expect(a.sentences).toContain("Nothing changed outside this order. 2 other types changed only in lines (not counted as outside the order).");
    // A new member is a real change.
    after = addMember(after, "Shop.Web.Startup", "Seed()");
    a = accept(before, [RENAME_ISSUE], after);
    expect(a.outside.types.map((t) => [t.name, t.what])).toEqual([["Shop.Web.Startup", ["loc", "members", "membersAdded"]]]);
    expect(a.outside.linesOnly).toBe(1);
    expect(a.sentences).toContain('Changed outside this order, by the agent or by hand: 1 type, "Startup" (1 member added; lines 40 → 45), in 1 file ("Shop.Web/Startup.cs"). 1 other type changed only in lines (not counted as outside the order).');
  });

  it("counts a type with more lines and a new relation as changed, with both", () => {
    const before = shopWithOverload();
    const after = renameMember(before, "Shop.Billing.InvoiceService", "Issue(Shop.Billing.Invoice)", "Send");
    typeOf(after, "Shop.Data.InvoiceStore").metrics.loc += 3;
    after.edges.push({ from: typeOf(after, "Shop.Data.InvoiceStore").id, to: typeOf(after, "Shop.Tax.TaxRules").id, kind: "call", count: 1 });
    const a = accept(before, [RENAME_ISSUE], after);
    expect(a.outside.types.map((t) => [t.name, t.what])).toEqual([["Shop.Data.InvoiceStore", ["loc", "relations"]]]);
    expect(a.outside.linesOnly).toBe(0);
  });
});

describe("lots for the ghosts of a preview", () => {
  it("places a move in its target district and the parts of a split in their own, from the city plan", () => {
    const model = shop();
    const { plan } = buildCity(model);
    const preview = previewProposal(
      model,
      proposal([
        { op: "move", target: "Shop.Legacy.TaxCalculator", to: "Shop.Tax" },
        { op: "move", target: "Shop.Legacy.FtpClient", to: "Shop.Nowhere" },
        { op: "split", target: "Shop.Billing.InvoiceService", into: [{ name: "InvoiceExporter", members: ["Export"] }] },
      ]),
    );
    placeProposal(preview, model, plan);
    const [move, nowhere, split] = preview.steps as [MovePreview, MovePreview, SplitPreview];
    expect(move.lot).toMatchObject({ w: expect.any(Number), d: expect.any(Number) });
    expect(move.lot!.w).toBeGreaterThan(0);
    // A namespace that is no district yet has no lot.
    expect(nowhere.lot).toBeUndefined();
    expect(split.parts[0]!.lot).toMatchObject({ w: 4, d: 4 });
    // Without a plan nothing is placed.
    const bare = previewProposal(model, proposal([{ op: "move", target: "Shop.Legacy.TaxCalculator", to: "Shop.Tax" }]));
    placeProposal(bare, model, null);
    expect((bare.steps[0] as MovePreview).lot).toBeUndefined();
  });

  it("stores the lots with the draft when the store knows the plan", () => {
    const model = shop();
    const { plan } = buildCity(model);
    const store = ProposalStore.open(mkdtempSync(join(tmpdir(), "codecivitas-lots-")), join(tmpdir(), "Shop", "Shop.sln"), { plan: () => plan });
    const p = store.create(proposal([{ op: "move", target: "Shop.Legacy.TaxCalculator", to: "Shop.Tax" }]), model, { by: "user" });
    expect((p.preview.steps[0] as MovePreview).lot).toBeDefined();
  });
});

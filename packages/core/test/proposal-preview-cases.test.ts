/**
 * Cases of the proposal preview that no other test pins down: file renames of a partial type, a cycle that grows
 * against one that is new, a member renamed onto a method with the same parameters, and a chain whose types stay
 * reached by a type only tests use.
 */
import { describe, expect, it } from "vitest";
import { previewProposal, type Member, type Model, type MovePreview, type Proposal, type ProposalStep, type RemovePreview, type RenamePreview } from "../src/index.js";
import { makeModel, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

const proposal = (steps: ProposalStep[]): Proposal => ({ schema: "codecivitas.proposal/0.1", title: "Cases", origin: "user", steps });

describe("preview: type steps", () => {
  it("renames the files named after the type, the parts of a partial type too, and no file of a longer name", () => {
    const model = makeModel([{ name: "App" }], [{ project: "App", ns: "App.Billing", name: "InvoiceMapper" }]);
    model.types[0]!.files = [
      { path: "App/Billing/InvoiceMapper.cs", start: 1, end: 20 },
      { path: "App/Billing/InvoiceMapper.Pdf.cs", start: 1, end: 20 },
      { path: "App/Billing/InvoiceMapperExtras.cs", start: 1, end: 20 },
    ];
    const preview = previewProposal(model, proposal([{ op: "rename", target: "App.Billing.InvoiceMapper", name: "PdfMapper" }]));
    const p = preview.steps[0] as RenamePreview;
    expect(p.fileRenames).toEqual([
      { from: "App/Billing/InvoiceMapper.cs", to: "App/Billing/PdfMapper.cs" },
      { from: "App/Billing/InvoiceMapper.Pdf.cs", to: "App/Billing/PdfMapper.Pdf.cs" },
    ]);
    expect(preview.scope.newFiles).toEqual(["App/Billing/PdfMapper.Pdf.cs", "App/Billing/PdfMapper.cs"]);
  });

  /** Districts N1, N2, N3 of one project; Z in N2 is used by A in N1, X in N3 uses A. */
  function districts(withCycle: boolean): Model {
    const types: TypeSpec[] = [
      { project: "Lib", ns: "Lib.N1", name: "A" },
      { project: "Lib", ns: "Lib.N2", name: "B" },
      { project: "Lib", ns: "Lib.N2", name: "Z" },
      { project: "Lib", ns: "Lib.N3", name: "X" },
    ];
    const edges: EdgeSpec[] = [
      ["Lib|Lib.N1.A", "Lib|Lib.N2.B"],
      ["Lib|Lib.N1.A", "Lib|Lib.N2.Z"],
      ["Lib|Lib.N3.X", "Lib|Lib.N1.A"],
    ];
    if (withCycle) edges.push(["Lib|Lib.N2.B", "Lib|Lib.N1.A"]);
    return makeModel([{ name: "Lib" }], types, edges);
  }

  it("tells a cycle that grows from one that is new", () => {
    const move = proposal([{ op: "move", target: "Lib.N2.Z", to: "Lib.N3" }]);
    // N1 and N2 are a cycle already; with Z in N3, N1 → N3 → N1 joins N3 to it.
    const grown = (previewProposal(districts(true), move).steps[0] as MovePreview).newCycles;
    expect(grown.map((c) => [c.level, c.size, c.grown, c.members.map((m) => m.label)])).toEqual([["district", 3, true, ["Lib.N1 in Lib", "Lib.N2 in Lib", "Lib.N3 in Lib"]]]);
    // Without B → A there was no cycle: N1 ↔ N3 is new.
    const fresh = (previewProposal(districts(false), move).steps[0] as MovePreview).newCycles;
    expect(fresh.map((c) => [c.level, c.size, c.grown, c.members.map((m) => m.label)])).toEqual([["district", 2, false, ["Lib.N1 in Lib", "Lib.N3 in Lib"]]]);
  });
});

describe("preview: member steps", () => {
  it("calls a rename onto a method with the same parameters a clash, not an overload", () => {
    const S = "Lib|Lib.Service";
    const model = makeModel([{ name: "Lib" }], [{ project: "Lib", ns: "Lib", name: "Service" }]);
    const t = tid(S);
    const add = (rest: string): Member => ({ id: `m:${t.slice(2)}.${rest}`, type: t, name: rest.replace(/\(.*$/, ""), kind: "method", access: "private", file: 0, start: 1, end: 5, loc: 5 });
    model.members = [add("Pad(string)"), add("Log(string)"), add("Trace(int)")];
    const clash = previewProposal(model, proposal([{ op: "rename", target: "Service.Pad", name: "Log" }])).steps[0] as RenamePreview;
    expect([clash.memberConflicts, clash.memberOverloads]).toEqual([["Log(string)"], []]);
    const overload = previewProposal(model, proposal([{ op: "rename", target: "Service.Pad", name: "Trace" }])).steps[0] as RenamePreview;
    expect([overload.memberConflicts, overload.memberOverloads]).toEqual([[], ["Trace(int)"]]);
  });
});

describe("preview: chain with an analysis of use", () => {
  /** Root → A → D; B, which only tests use, refers to D as well. */
  function judged(bRefersToD: boolean): Model {
    const types: TypeSpec[] = ["Root", "A", "B", "D"].map((name) => ({ project: "Lib", ns: "Lib", name }));
    const edges: EdgeSpec[] = [
      ["Lib|Lib.Root", "Lib|Lib.A"],
      ["Lib|Lib.A", "Lib|Lib.D"],
    ];
    if (bRefersToD) edges.push(["Lib|Lib.B", "Lib|Lib.D"]);
    const model = makeModel([{ name: "Lib" }], types, edges);
    model.analyses = { usage: { version: 1, roots: { entryPoint: 1 } } };
    model.types.find((x) => x.name === "Root")!.usage = { state: "root", root: "entryPoint" };
    model.types.find((x) => x.name === "B")!.usage = { state: "testsOnly" };
    return model;
  }

  it("keeps a type reached by a type only tests use as used by tests only, not unused", () => {
    const remove = proposal([{ op: "remove", target: "Lib.A" }]);
    const reached = previewProposal(judged(true), remove);
    expect(reached.basis).toBe("analysis");
    expect((reached.steps[0] as RemovePreview).chain.map((c) => [c.name, c.depth, c.becomes])).toEqual([["Lib.D", 1, "testsOnly"]]);
    const alone = previewProposal(judged(false), remove);
    expect((alone.steps[0] as RemovePreview).chain.map((c) => [c.name, c.depth, c.becomes])).toEqual([["Lib.D", 1, "unused"]]);
  });
});

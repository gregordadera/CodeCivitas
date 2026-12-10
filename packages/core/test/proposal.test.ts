import { describe, expect, it } from "vitest";
import { Ajv2020 } from "ajv/dist/2020.js";
import {
  checkProposal,
  inProposalScope,
  previewProposal,
  proposalOrderText,
  proposalProblemText,
  proposalStepSentence,
  cycleMemberNames,
  type StepPreview,
  proposalSummary,
  renamedTypeName,
  type Model,
  type MovePreview,
  type NotesAnalysis,
  type Proposal,
  type ProposalStep,
  type RemovePreview,
  type RenamePreview,
  type TypeNode,
  type Usage,
} from "../src/index.js";
import { readJson } from "./helpers.js";
import { makeModel, tid, type EdgeSpec, type TypeSpec } from "./model-builder.js";

const proposal = (steps: ProposalStep[], over: Partial<Proposal> = {}): Proposal => ({ schema: "codecivitas.proposal/0.1", title: "Test", origin: "user", steps, ...over });

/** Deep freeze: a write anywhere in the model throws in strict mode. */
function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) freeze(v);
    Object.freeze(value);
  }
  return value;
}

const typeOf = (model: Model, name: string): TypeNode => {
  const t = model.types.find((x) => x.name === name);
  if (!t) throw new Error(`no type ${name}`);
  return t;
};

// ---------------------------------------------------------------------------------------------
// A shop with a legacy corner: an uploader that drags a little chain behind it.

const C = "Shop.Core";
const W = "Shop.Web";
const T = "Shop.Core.Tests";

function shopTypes(): TypeSpec[] {
  return [
    { project: W, ns: "Shop.Web", name: "Program" },
    { project: W, ns: "Shop.Web", name: "InvoiceController" },
    { project: C, ns: "Shop.Billing", name: "InvoiceService", loc: 120 },
    { project: C, ns: "Shop.Billing", name: "Invoice", loc: 60 },
    { project: C, ns: "Shop.Legacy", name: "FtpUploader", loc: 340 },
    { project: C, ns: "Shop.Legacy", name: "FtpClient", loc: 50 },
    { project: C, ns: "Shop.Legacy", name: "FtpSettings", loc: 20 },
    { project: C, ns: "Shop.Legacy", name: "FtpLog", loc: 10 },
    { project: C, ns: "Shop.Legacy", name: "PluginBootstrapper", loc: 30 },
    { project: C, ns: "Shop.Legacy", name: "IslandA", loc: 15 },
    { project: C, ns: "Shop.Legacy", name: "IslandB", loc: 15 },
    { project: C, ns: "Shop.Legacy", name: "FtpArchive", loc: 25 },
    { project: T, ns: "Shop.Core.Tests", name: "FtpSettingsTests" },
  ];
}

function shopEdges(): EdgeSpec[] {
  return [
    [`${W}|Shop.Web.Program`, `${W}|Shop.Web.InvoiceController`, "call"],
    [`${W}|Shop.Web.InvoiceController`, `${C}|Shop.Billing.InvoiceService`, "call", 3],
    [`${C}|Shop.Billing.InvoiceService`, `${C}|Shop.Billing.Invoice`, "use", 4],
    [`${C}|Shop.Billing.InvoiceService`, `${C}|Shop.Legacy.FtpUploader`, "call", 2],
    [`${C}|Shop.Billing.InvoiceService`, `${C}|Shop.Legacy.FtpLog`, "call"],
    [`${C}|Shop.Legacy.FtpUploader`, `${C}|Shop.Legacy.FtpClient`, "call", 5],
    [`${C}|Shop.Legacy.FtpUploader`, `${C}|Shop.Legacy.FtpLog`, "call"],
    [`${C}|Shop.Legacy.FtpUploader`, `${C}|Shop.Legacy.PluginBootstrapper`, "call"],
    [`${C}|Shop.Legacy.FtpUploader`, `${C}|Shop.Legacy.IslandA`, "use"],
    [`${C}|Shop.Legacy.FtpUploader`, `${C}|Shop.Legacy.FtpArchive`, "use"],
    [`${C}|Shop.Legacy.IslandA`, `${C}|Shop.Legacy.IslandB`, "use"],
    [`${C}|Shop.Legacy.IslandB`, `${C}|Shop.Legacy.IslandA`, "use"],
    [`${C}|Shop.Legacy.FtpClient`, `${C}|Shop.Legacy.FtpSettings`, "use"],
  ];
}

function shop(): Model {
  const model = makeModel([{ name: C }, { name: W }, { name: T, isTest: true }], shopTypes(), shopEdges());
  for (const t of model.types) if (t.name !== "InvoiceService" && t.name !== "Invoice" && t.name !== "InvoiceController") t.access = "internal";
  typeOf(model, "FtpArchive").notes = [{ kind: "keep", form: "comment", text: "Read by the nightly job." }];
  return model;
}

/** The same shop with an analysis of use: roots and verdicts as a provider would write them. */
function judgedShop(): Model {
  const model = shop();
  model.analyses = { usage: { version: 1, roots: { entryPoint: 1, framework: 1 } } };
  const set = (name: string, usage: Usage) => (typeOf(model, name).usage = usage);
  set("Program", { state: "root", root: "entryPoint" });
  set("PluginBootstrapper", { state: "root", root: "framework" });
  // FtpArchive is kept by its note; the analysis computes without notes and still calls it used (FtpUploader reaches it).
  return model;
}

const removeFtp = proposal([{ op: "remove", target: "Shop.Legacy.FtpUploader" }]);

// ---------------------------------------------------------------------------------------------

describe("proposal format and check", () => {
  it("accepts the example proposal against a model that has its types", () => {
    const model = makeModel(
      [{ name: "Shop" }],
      [
        { project: "Shop", ns: "Shop.Legacy", name: "TaxCalculator" },
        { project: "Shop", ns: "Shop.Legacy", name: "FtpUploader" },
        { project: "Shop", ns: "Shop.Billing", name: "InvoiceMapper" },
        { project: "Shop", ns: "Shop.Billing", name: "InvoiceService" },
        { project: "Shop", ns: "Shop.Legacy", name: "ExcelExportPlugin" },
      ],
    );
    const example = readExample();
    const check = checkProposal(example, model);
    expect(check.problems).toEqual([]);
    expect(check.ok).toBe(true);
    expect(check.steps.map((s) => s.targetId)).toEqual([
      tid("Shop|Shop.Legacy.TaxCalculator"),
      tid("Shop|Shop.Legacy.FtpUploader"),
      tid("Shop|Shop.Billing.InvoiceMapper"),
      tid("Shop|Shop.Billing.InvoiceService"),
      tid("Shop|Shop.Legacy.ExcelExportPlugin"),
    ]);
  });

  it("names unknown and ambiguous targets, and targets that are no type", () => {
    const model = shop();
    model.types.push({ ...typeOf(model, "FtpLog"), id: "t:Shop.Web|Shop.Web.FtpLog", project: "p:Shop.Web", ns: "Shop.Web", qualifiedName: "Shop.Web.FtpLog" });
    const check = checkProposal(
      proposal([
        { op: "remove", target: "Shop.Legacy.Nothing" },
        { op: "remove", target: "FtpLog" },
        { op: "remove", target: "Shop.Core" },
      ]),
      model,
    );
    expect(check.ok).toBe(false);
    expect(check.problems.map((p) => [p.step, p.code])).toEqual([
      [0, "unknownTarget"],
      [1, "ambiguousTarget"],
      [2, "notAType"],
    ]);
    expect(proposalProblemText(check.problems[1]!)).toMatch(/^Step 2 \(target\): "FtpLog" matches several types \(Shop\.Legacy\.FtpLog, Shop\.Web\.FtpLog\)/);
  });

  it("finds steps that contradict each other", () => {
    const model = shop();
    const check = checkProposal(
      proposal([
        { op: "rename", target: "FtpClient", name: "FileClient" },
        { op: "remove", target: "FtpClient" },
        { op: "rename", target: "FtpLog", name: "A" },
        { op: "rename", target: "FtpLog", name: "B" },
        { op: "note", target: "Invoice", kind: "keep", text: "Serialized by name." },
        { op: "note", target: "Invoice", kind: "caution", text: "Rounding is fixed." },
      ]),
      model,
    );
    expect(check.problems.map((p) => [p.step, p.code])).toEqual([
      [0, "conflictingSteps"],
      [3, "conflictingSteps"],
    ]);
    expect(check.problems[0]!.message).toContain("Step 2 removes Shop.Legacy.FtpClient");
  });

  it("rejects a step on a type whose outer type is removed, and a nested type moved on its own", () => {
    const model = makeModel(
      [{ name: "Lib" }],
      [
        { project: "Lib", ns: "Lib", name: "Outer" },
        { project: "Lib", ns: "Lib", name: "Inner", outer: "Outer" },
      ],
    );
    model.types[1]!.qualifiedName = "Lib.Outer.Inner";
    model.types[1]!.id = tid("Lib|Lib.Outer.Inner");
    const check = checkProposal(
      proposal([
        { op: "remove", target: "Lib.Outer" },
        { op: "rename", target: "Lib.Outer.Inner", name: "Core" },
        { op: "move", target: "Lib.Outer.Inner", to: "Lib.Other" },
      ]),
      model,
    );
    expect(check.problems.map((p) => [p.step, p.code])).toEqual([
      [2, "nestedType"],
      [1, "conflictingSteps"],
      [2, "conflictingSteps"],
    ]);
  });

  it("checks names, namespaces, notes and the shape", () => {
    const model = makeModel([{ name: "Lib" }], [{ project: "Lib", ns: "Lib", name: "Repository<T>" }, { project: "Lib", ns: "Lib", name: "Thing" }]);
    const bad = checkProposal(
      proposal([
        { op: "move", target: "Thing", to: "Lib..Tax" },
        { op: "rename", target: "Repository<T>", name: "Store<A, B>" },
        { op: "rename", target: "Thing", name: "1Thing" },
        { op: "note", target: "Thing", kind: "keep", text: "   " },
        { op: "move", target: "Thing", to: "Lib", project: "Nowhere" },
      ]),
      model,
    );
    expect(bad.problems.map((p) => [p.step, p.code])).toEqual([
      [0, "invalidNamespace"],
      [1, "invalidName"],
      [2, "invalidName"],
      [3, "invalidText"],
      [4, "unknownTarget"],
    ]);
    expect(checkProposal(proposal([{ op: "rename", target: "Thing", name: "Thing" }]), model).problems[0]!.code).toBe("noChange");
    expect(checkProposal(proposal([{ op: "move", target: "Thing", to: "Lib" }]), model).problems[0]!.code).toBe("noChange");

    const shape = checkProposal({ schema: "codecivitas.proposal/0.1", title: "", origin: "robot", steps: [{ op: "explode", target: "Thing" }, { op: "remove", target: "Thing", to: "X" }], extra: 1 }, model);
    expect(shape.proposal).toBeNull();
    expect(shape.problems.every((p) => p.code === "shape")).toBe(true);
    expect(shape.problems.map((p) => p.field)).toEqual(["title", "origin", "extra", "op", "to"]);
    expect(checkProposal("nope", model).problems).toHaveLength(1);
  });

  it("keeps type parameters on a rename that leaves them out", () => {
    expect(renamedTypeName("Repository<T>", "Store")).toBe("Store<T>");
    expect(renamedTypeName("Repository<T>", "Store<TItem>")).toBe("Store<TItem>");
    expect(renamedTypeName("Map<K, V>", "Table<A>")).toBeNull();
    expect(renamedTypeName("Thing", "@class")).toBe("@class");
  });

  it("has a JSON Schema without anyOf, oneOf, $ref and null that agrees with the check", () => {
    const raw = readJson<object>("schema/proposal-0.1.schema.json");
    const text = JSON.stringify(raw);
    for (const word of ['"anyOf"', '"oneOf"', '"allOf"', '"$ref"', '"null"', ":null"]) expect(text).not.toContain(word);
    const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
    const validate = ajv.compile(raw);
    expect(validate(readExample())).toBe(true);
    expect(validate(proposal([{ op: "explode" as never, target: "X" }]))).toBe(false);
    expect(validate(proposal([]))).toBe(false);
    expect(validate({ ...proposal([{ op: "remove", target: "X" }]), schema: "codecivitas.scene/0.1" })).toBe(false);
    expect(validate(proposal([{ op: "note", target: "X", kind: "keep", text: "a".repeat(201) }]))).toBe(false);
  });
});

function readExample(): Proposal {
  return {
    schema: "codecivitas.proposal/0.1",
    title: "Move tax types to Tax",
    origin: "user",
    steps: [
      { op: "move", target: "Shop.Legacy.TaxCalculator", to: "Shop.Tax" },
      { op: "remove", target: "Shop.Legacy.FtpUploader" },
      { op: "rename", target: "Shop.Billing.InvoiceMapper", name: "InvoiceTranslator" },
      { op: "split", target: "Shop.Billing.InvoiceService", into: [{ name: "InvoicePdfRenderer", members: ["RenderPdf", "LayoutLines"] }] },
      { op: "note", target: "Shop.Legacy.ExcelExportPlugin", kind: "keep", text: "Loaded by name from a plugin list." },
    ],
  };
}

// ---------------------------------------------------------------------------------------------

describe("preview: remove", () => {
  it("frees the lines, names who still refers to it, and follows the chain by the rules of the lens (no analysis)", () => {
    const model = freeze(shop());
    const before = JSON.stringify(model);
    const preview = previewProposal(model, removeFtp);
    expect(JSON.stringify(model)).toBe(before);
    expect(preview.valid).toBe(true);
    expect(preview.basis).toBe("approximation");
    const p = preview.steps[0] as RemovePreview;
    expect(p.freedLines).toBe(340);
    expect(p.filesDeleted).toEqual(["Shop.Core/FtpUploader.cs"]);
    expect(p.referrers).toEqual([{ id: tid(`${C}|Shop.Billing.InvoiceService`), name: "Shop.Billing.InvoiceService", places: 2, byKind: { call: 2 }, test: false }]);
    // FtpClient: only the uploader refers to it; FtpSettings: only FtpClient. FtpLog keeps the service; the loader
    // is a power plant (not counted); the archive is kept; the island is not seen by the approximation.
    expect(p.chain.map((c) => [c.name, c.depth, c.becomes])).toEqual([
      ["Shop.Legacy.FtpClient", 1, "unused"],
      ["Shop.Legacy.FtpSettings", 2, "unused"],
    ]);
    expect(p.chainLines).toBe(70);
    expect(proposalStepSentence(p)).toBe("Removing FtpUploader frees 340 lines; 2 more types would then be unused (chain). Still used by 1 type (2 places).");
  });

  it("follows the analysis of use when the model has one: islands die, tests keep what they reach, roots stay", () => {
    const model = judgedShop();
    model.edges.push({ from: tid(`${T}|Shop.Core.Tests.FtpSettingsTests`), to: tid(`${C}|Shop.Legacy.FtpSettings`), kind: "call", count: 1 });
    const preview = previewProposal(freeze(model), removeFtp);
    expect(preview.basis).toBe("analysis");
    const p = preview.steps[0] as RemovePreview;
    expect(p.chain.map((c) => [c.name, c.depth, c.becomes])).toEqual([
      ["Shop.Legacy.FtpClient", 1, "unused"],
      ["Shop.Legacy.IslandA", 1, "unused"],
      ["Shop.Legacy.FtpSettings", 2, "testsOnly"],
      ["Shop.Legacy.IslandB", 2, "unused"],
    ]);
    expect(proposalStepSentence(p)).toContain("4 more types would then be unused (chain, 1 used by tests only)");
  });

  it("does not let used types die that the type relations do not explain, nor implementations of a used interface", () => {
    const model = judgedShop();
    // A used type no relation reaches (used from markup, say), the only other user of FtpClient.
    model.types.push({ ...typeOf(model, "FtpLog"), id: tid(`${C}|Shop.Legacy.MarkupBinding`), name: "MarkupBinding", qualifiedName: "Shop.Legacy.MarkupBinding", files: [{ path: "Shop.Core/MarkupBinding.cs", start: 1, end: 5 }] });
    model.edges.push({ from: tid(`${C}|Shop.Legacy.MarkupBinding`), to: tid(`${C}|Shop.Legacy.FtpClient`), kind: "use", count: 1 });
    // IslandA implements an interface the service uses: it lives with the interface.
    model.types.push({ ...typeOf(model, "FtpLog"), id: tid(`${C}|Shop.Legacy.IUpload`), name: "IUpload", qualifiedName: "Shop.Legacy.IUpload", kind: "interface", files: [{ path: "Shop.Core/IUpload.cs", start: 1, end: 5 }] });
    model.edges.push({ from: tid(`${C}|Shop.Billing.InvoiceService`), to: tid(`${C}|Shop.Legacy.IUpload`), kind: "use", count: 1 });
    model.edges.push({ from: tid(`${C}|Shop.Legacy.IslandA`), to: tid(`${C}|Shop.Legacy.IUpload`), kind: "inherit", count: 1 });
    const p = previewProposal(model, removeFtp).steps[0] as RemovePreview;
    expect(p.chain.map((c) => c.name)).toEqual([]);
  });

  it("follows a chain over several stages, nearest first, and counts it once across steps", () => {
    const types: TypeSpec[] = [
      { project: "Lib", ns: "Lib", name: "Root" },
      { project: "Lib", ns: "Lib", name: "A", loc: 10 },
      { project: "Lib", ns: "Lib", name: "B", loc: 20 },
      { project: "Lib", ns: "Lib", name: "C", loc: 30 },
      { project: "Lib", ns: "Lib", name: "D", loc: 40 },
    ];
    const edges: EdgeSpec[] = [
      ["Lib|Lib.Root", "Lib|Lib.A"],
      ["Lib|Lib.A", "Lib|Lib.B"],
      ["Lib|Lib.B", "Lib|Lib.C"],
      ["Lib|Lib.C", "Lib|Lib.D"],
      ["Lib|Lib.A", "Lib|Lib.D"],
    ];
    const model = makeModel([{ name: "Lib" }], types, edges);
    const preview = previewProposal(model, proposal([{ op: "remove", target: "Lib.A" }, { op: "remove", target: "Lib.C" }]));
    const [first, second] = preview.steps as RemovePreview[];
    expect(first!.chain.map((c) => [c.name, c.depth])).toEqual([
      ["Lib.B", 1],
      ["Lib.C", 2],
      ["Lib.D", 3],
    ]);
    // C is in the chain of step 1 already; removing it adds nothing. B would be unused, but it is still there and
    // still refers to C: the chain is not removed.
    expect(first!.referrers.map((r) => r.name)).toEqual(["Lib.Root"]);
    expect(second!.chain).toEqual([]);
    expect(second!.referrers.map((r) => r.name)).toEqual(["Lib.B"]);
    expect(preview.totals).toMatchObject({ removedTypes: 2, freedLines: 40, chainTypes: 3 });
  });

  it("removes nested types with their outer type and counts their lines once", () => {
    const model = makeModel([{ name: "Lib" }], [
      { project: "Lib", ns: "Lib", name: "Outer", loc: 100 },
      { project: "Lib", ns: "Lib", name: "Inner", outer: "Outer", loc: 30 },
      { project: "Lib", ns: "Lib", name: "Neighbour", loc: 10 },
    ]);
    model.types[1]!.files = [{ path: "Lib/Outer.cs", start: 50, end: 80 }];
    model.types[2]!.files = [{ path: "Lib/Outer.cs", start: 120, end: 130 }];
    const p = previewProposal(model, proposal([{ op: "remove", target: "Lib.Outer" }])).steps[0] as RemovePreview;
    expect(p.removed.map((r) => r.name)).toEqual(["Lib.Outer", "Lib.Inner"]);
    expect(p.freedLines).toBe(100);
    expect(p.filesDeleted).toEqual([]);
    expect(p.filesChanged).toEqual(["Lib/Outer.cs"]);
  });
});

// ---------------------------------------------------------------------------------------------

describe("preview: rename", () => {
  it("counts the places by kind and finds a name that is taken", () => {
    const model = makeModel(
      [{ name: "Lib" }, { name: "App" }],
      [
        { project: "Lib", ns: "Lib.Billing", name: "InvoiceMapper" },
        { project: "Lib", ns: "Lib.Billing", name: "InvoiceTranslator" },
        { project: "Lib", ns: "Lib.Billing", name: "InvoiceService" },
        { project: "App", ns: "App", name: "Startup" },
        { project: "App", ns: "Lib.Billing", name: "InvoiceTranslator" },
      ],
      [
        ["Lib|Lib.Billing.InvoiceService", "Lib|Lib.Billing.InvoiceMapper", "call", 3],
        ["Lib|Lib.Billing.InvoiceService", "Lib|Lib.Billing.InvoiceMapper", "use", 2],
        ["App|App.Startup", "Lib|Lib.Billing.InvoiceMapper", "inject", 1],
      ],
    );
    const preview = previewProposal(model, proposal([{ op: "rename", target: "InvoiceMapper", name: "InvoiceTranslator" }]));
    const p = preview.steps[0] as RenamePreview;
    expect(p.places).toBe(6);
    expect(p.byKind).toEqual({ call: 3, use: 2, inject: 1 });
    expect(p.referrerTotal).toBe(2);
    expect(p.newQualifiedName).toBe("Lib.Billing.InvoiceTranslator");
    expect(p.fileRenames).toEqual([{ from: "Lib/InvoiceMapper.cs", to: "Lib/InvoiceTranslator.cs" }]);
    expect(p.conflicts.map((c) => c.name)).toEqual(["Lib.Billing.InvoiceTranslator"]);
    expect(p.sameNameElsewhere.map((c) => c.id)).toEqual([tid("App|Lib.Billing.InvoiceTranslator")]);
    expect(preview.totals.conflicts).toBe(1);
    expect(proposalStepSentence(p)).toBe("Renaming InvoiceMapper to InvoiceTranslator changes 6 places in 2 types. Name taken: Lib.Billing.InvoiceTranslator.");
    expect(preview.scope.newFiles).toEqual(["Lib/InvoiceTranslator.cs"]);
  });

  it("sees names freed and taken by earlier steps, and tells a generic type from a namesake", () => {
    const model = makeModel([{ name: "Lib" }], [
      { project: "Lib", ns: "Lib", name: "Old" },
      { project: "Lib", ns: "Lib", name: "New" },
      { project: "Lib", ns: "Lib", name: "Box<T>" },
      { project: "Lib", ns: "Lib", name: "Other" },
    ]);
    const preview = previewProposal(
      model,
      proposal([
        { op: "remove", target: "Lib.New" },
        { op: "rename", target: "Lib.Old", name: "New" },
        { op: "rename", target: "Lib.Other", name: "Box" },
      ]),
    );
    const [, first, second] = preview.steps as RenamePreview[];
    expect(first!.conflicts).toEqual([]);
    expect(second!.newName).toBe("Box");
    expect(second!.conflicts).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------

/** Three layers: Contracts ← Core ← Web. */
function layered(): Model {
  const model = makeModel(
    [{ name: "Shop.Contracts" }, { name: "Shop.Core" }, { name: "Shop.Web" }, { name: "Shop.Tests", isTest: true }],
    [
      { project: "Shop.Contracts", ns: "Shop.Contracts", name: "IPrice" },
      { project: "Shop.Core", ns: "Shop.Pricing", name: "PriceRule" },
      { project: "Shop.Core", ns: "Shop.Pricing", name: "Money" },
      { project: "Shop.Core", ns: "Shop.Billing", name: "InvoiceService" },
      { project: "Shop.Core", ns: "Shop.Legacy", name: "TaxCalculator" },
      { project: "Shop.Core", ns: "Shop.Billing", name: "Invoice" },
      { project: "Shop.Web", ns: "Shop.Web", name: "PriceController" },
    ],
    [
      ["Shop.Core|Shop.Pricing.PriceRule", "Shop.Contracts|Shop.Contracts.IPrice", "inherit"],
      ["Shop.Core|Shop.Pricing.PriceRule", "Shop.Core|Shop.Pricing.Money", "use", 3],
      ["Shop.Core|Shop.Billing.InvoiceService", "Shop.Core|Shop.Pricing.PriceRule", "call", 2],
      ["Shop.Core|Shop.Billing.InvoiceService", "Shop.Contracts|Shop.Contracts.IPrice", "use"],
      ["Shop.Core|Shop.Billing.InvoiceService", "Shop.Core|Shop.Legacy.TaxCalculator", "call"],
      ["Shop.Core|Shop.Legacy.TaxCalculator", "Shop.Core|Shop.Billing.Invoice", "use"],
      ["Shop.Web|Shop.Web.PriceController", "Shop.Core|Shop.Billing.InvoiceService", "call"],
      ["Shop.Web|Shop.Web.PriceController", "Shop.Core|Shop.Pricing.Money", "use", 1, true],
    ],
  );
  typeOf(model, "Money").access = "internal";
  return model;
}

describe("preview: move", () => {
  it("names new and dropped relations between districts, inside the project", () => {
    const model = freeze(layered());
    const before = JSON.stringify(model);
    const preview = previewProposal(model, proposal([{ op: "move", target: "Shop.Legacy.TaxCalculator", to: "Shop.Tax" }]));
    expect(JSON.stringify(model)).toBe(before);
    const p = preview.steps[0] as MovePreview;
    expect(p.estimate).toBe(true);
    expect(p.newQualifiedName).toBe("Shop.Tax.TaxCalculator");
    expect(p.districts.added.map((l) => `${l.fromLabel} -> ${l.toLabel}`)).toEqual(["Shop.Billing in Shop.Core -> Shop.Tax in Shop.Core", "Shop.Tax in Shop.Core -> Shop.Billing in Shop.Core"]);
    expect(p.districts.removed.map((l) => `${l.fromLabel} -> ${l.toLabel}`)).toEqual(["Shop.Billing in Shop.Core -> Shop.Legacy in Shop.Core", "Shop.Legacy in Shop.Core -> Shop.Billing in Shop.Core"]);
    expect(p.districts.added[0]!.from).toBe("~n:p:Shop.Core|Shop.Billing");
    // Billing and Legacy were a cycle; Billing and Tax are one now: a new pair, not a grown cycle.
    expect(p.newCycles).toEqual([{ level: "district", members: [{ id: "~n:p:Shop.Core|Shop.Billing", label: "Shop.Billing in Shop.Core" }, { id: "~n:p:Shop.Core|Shop.Tax", label: "Shop.Tax in Shop.Core" }], size: 2, grown: false }]);
    expect(p.projects.addedTotal).toBe(0);
    expect(p.access).toEqual([]);
    expect(proposalStepSentence(p)).toBe("Moving TaxCalculator to Shop.Tax (estimate): 2 new and 2 dropped relations between districts, a new cycle between districts Shop.Billing and Shop.Tax in Shop.Core.");
  });

  it("finds a new cycle between projects, a dependency against the layering, a new reference and access that has to change", () => {
    const model = layered();
    const preview = previewProposal(model, proposal([{ op: "move", target: "Shop.Pricing.PriceRule", to: "Shop.Pricing", project: "Shop.Contracts" }]));
    const p = preview.steps[0] as MovePreview;
    expect(p.toProject).toBe("p:Shop.Contracts");
    // PriceRule uses Money, which stays in Core: Contracts would depend on Core. Core already depends on Contracts.
    expect(p.newProjectReferences.map((r) => `${r.fromLabel} -> ${r.toLabel}`)).toEqual(["Shop.Contracts -> Shop.Core"]);
    expect(p.newCycles.filter((c) => c.level === "project").map((c) => [c.members.map((m) => m.label), c.grown])).toEqual([[["Shop.Contracts", "Shop.Core"], false]]);
    expect(p.againstFlow.map((l) => `${l.fromLabel} -> ${l.toLabel}`)).toEqual(["Shop.Contracts -> Shop.Core"]);
    expect(p.access).toEqual([{ id: tid("Shop.Core|Shop.Pricing.Money"), name: "Shop.Pricing.Money", access: "internal", usedFrom: ["Shop.Contracts"] }]);
    expect(preview.totals).toMatchObject({ movedTypes: 1, newCycles: 1, againstFlow: 1, newProjectReferences: 1 });
    expect(preview.scope.files.find((f) => f.why === "project")?.path).toBe("Shop.Contracts/Shop.Contracts.csproj");
    const sentence = proposalStepSentence(p);
    expect(sentence).toMatch(/^Moving PriceRule to Shop\.Pricing in Shop\.Contracts \(estimate\): /);
    expect(sentence).toContain("a new cycle between projects Shop.Contracts and Shop.Core");
    const order = proposalOrderText(preview)!;
    expect(order).toContain(`Move "Shop.Pricing.PriceRule" to namespace "Shop.Pricing" in project "Shop.Contracts"`);
    expect(order).toContain(`Add this project reference if missing: "Shop.Contracts" → "Shop.Core".`);
    expect(order).toContain(`Not public, but would be used from another project: "Shop.Pricing.Money" (from "Shop.Contracts"). Ask the user before making them public.`);
    expect(order).toContain(`Warning: this creates a cycle between the projects "Shop.Contracts" and "Shop.Core", which does not build. Stop and ask the user.`);
    expect(sentence).toContain("Needs 1 new project reference (Shop.Contracts → Shop.Core).");
    expect(sentence).toContain("1 dependency runs against the layering.");
  });

  it("counts no project reference for an uncertain edge, and a friend may see internals", () => {
    const model = layered();
    // Move Money into Contracts: the only edge from Web to it is uncertain (reflection), and Core is a friend of Contracts.
    model.projects.find((p) => p.name === "Shop.Contracts")!.friends = ["Shop.Core"];
    const p = previewProposal(model, proposal([{ op: "move", target: "Shop.Pricing.Money", to: "Shop.Money", project: "Shop.Contracts" }])).steps[0] as MovePreview;
    expect(p.newProjectReferences).toEqual([]);
    expect(p.access).toEqual([]);
    expect(p.newCycles).toEqual([]);
  });

  it("finds a name that is taken at the target and files that hold other types", () => {
    const model = layered();
    model.types.push({ ...typeOf(model, "TaxCalculator"), id: tid("Shop.Core|Shop.Tax.TaxCalculator"), ns: "Shop.Tax", qualifiedName: "Shop.Tax.TaxCalculator", files: [{ path: "Shop.Core/Tax.cs", start: 1, end: 9 }] });
    typeOf(model, "Invoice").files = [{ path: "Shop.Core/TaxCalculator.cs", start: 50, end: 60 }];
    const p = previewProposal(model, proposal([{ op: "move", target: "Shop.Legacy.TaxCalculator", to: "Shop.Tax" }])).steps[0] as MovePreview;
    expect(p.conflicts.map((c) => c.name)).toEqual(["Shop.Tax.TaxCalculator"]);
    expect(p.sharedFiles).toEqual(["Shop.Core/TaxCalculator.cs"]);
  });
});

// ---------------------------------------------------------------------------------------------

describe("preview: several steps, note and split", () => {
  it("applies the steps in order on the copy: move, then remove; rename then move of the same type", () => {
    const model = freeze(layered());
    const before = JSON.stringify(model);
    const preview = previewProposal(
      model,
      proposal([
        { op: "rename", target: "Shop.Legacy.TaxCalculator", name: "TaxRules" },
        { op: "move", target: "Shop.Legacy.TaxCalculator", to: "Shop.Tax" },
        { op: "remove", target: "Shop.Billing.Invoice" },
        { op: "note", target: "Shop.Pricing.Money", kind: "caution", text: "Rounding is fixed by the tax office." },
        { op: "split", target: "Shop.Billing.InvoiceService", into: [{ name: "InvoicePdf", members: ["Render"] }] },
      ]),
    );
    expect(JSON.stringify(model)).toBe(before);
    expect(preview.valid).toBe(true);
    const [rename, move, remove, note, split] = preview.steps;
    expect((rename as RenamePreview).newQualifiedName).toBe("Shop.Legacy.TaxRules");
    expect((move as MovePreview).newQualifiedName).toBe("Shop.Tax.TaxRules");
    // After the move, the invoice is referred to from Shop.Tax.
    expect((remove as RemovePreview).referrers.map((r) => r.name)).toEqual(["Shop.Legacy.TaxCalculator"]);
    expect(note).toMatchObject({ op: "note", exists: false, estimate: false, file: "Shop.Core/Money.cs", line: 1 });
    expect(proposalStepSentence(note!)).toBe("Caution note on Money: nothing to estimate.");
    expect(split).toMatchObject({ op: "split", estimated: false });
    expect(proposalStepSentence(split!)).toBe("Splitting InvoiceService: not estimated yet.");
    expect(preview.assumptions).toContain("Splitting is not estimated yet.");
    // A second preview of the same model gives the same answer: nothing was left behind.
    expect(previewProposal(model, preview.proposal!)).toEqual(preview);
  });

  it("gives no step previews for a proposal with errors", () => {
    const preview = previewProposal(shop(), proposal([{ op: "remove", target: "Nothing" }]));
    expect(preview.valid).toBe(false);
    expect(preview.steps).toEqual([]);
    expect(proposalSummary(preview)).toBe("Test: cannot be previewed, 1 problem.");
    expect(proposalOrderText(preview)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------

const NOTES: NotesAnalysis = {
  version: 1,
  syntax: {
    keep: { example: '/// <ai keep="<reason>" />', pattern: '^[ \\t]*///[ \\t]*<ai[ \\t]+keep[ \\t]*=[ \\t]*"(?<reason>[^"]*)"' },
    caution: { example: '/// <ai caution="<reason>" />', pattern: '^[ \\t]*///[ \\t]*<ai[ \\t]+caution[ \\t]*=[ \\t]*"(?<reason>[^"]*)"' },
  },
  placement: "lineBeforeDeclaration",
};

describe("scope and order", () => {
  it("collects what the order may touch: targets, referrers, project files, new and deleted files", () => {
    const preview = previewProposal(shop(), proposal([{ op: "remove", target: "Shop.Legacy.FtpUploader" }, { op: "rename", target: "Shop.Billing.Invoice", name: "Bill" }]));
    expect(preview.scope.types).toEqual([tid(`${C}|Shop.Billing.Invoice`), tid(`${C}|Shop.Legacy.FtpUploader`)]);
    expect(preview.scope.referrers).toEqual([tid(`${C}|Shop.Billing.InvoiceService`)]);
    expect(preview.scope.files).toEqual([
      { path: "Shop.Core/FtpUploader.cs", why: "target" },
      { path: "Shop.Core/Invoice.cs", why: "target" },
      { path: "Shop.Core/InvoiceService.cs", why: "referrer" },
    ]);
    expect(preview.scope.deletedFiles).toEqual(["Shop.Core/FtpUploader.cs"]);
    expect(preview.scope.newFiles).toEqual(["Shop.Core/Bill.cs"]);
    expect(inProposalScope(preview.scope, "Shop.Core/Bill.cs")).toBe(true);
    expect(inProposalScope(preview.scope, "Shop.Core/FtpClient.cs")).toBe(false);
  });

  it("writes a fixed English order with names in quotes, files, rules and a branch", () => {
    const model = shop();
    const preview = previewProposal(
      model,
      proposal(
        [
          { op: "remove", target: "Shop.Legacy.FtpUploader" },
          { op: "note", target: "Shop.Legacy.PluginBootstrapper", kind: "keep", text: 'Loaded by "name"\nfrom plugins.json.' },
        ],
        { title: 'Clean up "legacy"\nnow', reason: "The FTP export was switched off in 2025." },
      ),
    );
    const text = proposalOrderText(preview, { id: 7, notes: NOTES })!;
    expect(text).toContain(`CodeCivitas proposal 7 (2 steps, from the user). Title in the user's words: "Clean up 'legacy' now".`);
    expect(text).toContain(`Work on a separate branch or in a separate worktree (for example "codecivitas/proposal-7")`);
    expect(text).toContain(`1. Remove "Shop.Legacy.FtpUploader"; it has 340 lines. Delete the file "Shop.Core/FtpUploader.cs": nothing else is declared there.`);
    expect(text).toContain(`It is still used by 1 type at 2 places: "Shop.Billing.InvoiceService" (2 places).`);
    expect(text).toContain(`Afterwards 2 more types would be unused ("Shop.Legacy.FtpClient" and "Shop.Legacy.FtpSettings"). Leave them in place`);
    expect(text).toContain(`   /// <ai keep="Loaded by 'name' from plugins.json." />`);
    expect(text).toContain("- Build the solution and run the tests afterwards.");
    // No line comes from the data unquoted: the title's line break is gone.
    expect(text.split("\n").some((l) => l === "now")).toBe(false);
    // Without a spelling there is no line to write.
    expect(proposalOrderText(preview)).toContain("names no spelling for code notes: skip this step and tell the user.");
  });

  it("names the agent's title and reason as the agent's words, not the user's", () => {
    const preview = previewProposal(shop(), proposal([{ op: "remove", target: "Shop.Legacy.FtpUploader" }], { origin: "agent", title: "Drop the FTP upload", reason: "Nothing calls it." }));
    const text = proposalOrderText(preview, { id: 3 })!;
    expect(text).toContain(`CodeCivitas proposal 3 (1 step, suggested by the agent, accepted by the user). Title in the agent's words: "Drop the FTP upload".`);
    expect(text).toContain(`Reason in the agent's words: "Nothing calls it.".`);
    expect(text).not.toContain("the user's words");
  });

  it("sums the proposal up in one line", () => {
    const preview = previewProposal(layered(), proposal([{ op: "remove", target: "Shop.Legacy.TaxCalculator" }, { op: "move", target: "Shop.Pricing.Money", to: "Shop.Money" }], { title: "Tidy" }));
    expect(proposalSummary(preview)).toBe("Tidy: 2 steps; frees 40 lines, 1 more type would then be unused; 1 type moved, no new cycles; estimated after all steps: 1 cycle dissolves; 1 removed type is still used.");
  });
});

// ---------------------------------------------------------------------------------------------

describe("preview on a real export", () => {
  it("follows the analysis of AICB on the small notes solution", () => {
    const model = freeze(readJson<Model>("packages/core/test/fixtures/notes/notes-usage-members.model.json"));
    const before = JSON.stringify(model);
    const candidates = model.types.filter((t) => !t.usage && !model.projects.find((p) => p.id === t.project)?.isTest);
    const target = candidates.find((t) => model.edges.some((e) => e.from === t.id && e.to !== t.id));
    expect(target).toBeDefined();
    const preview = previewProposal(model, proposal([{ op: "remove", target: target!.id }]));
    expect(preview.valid).toBe(true);
    expect(preview.basis).toBe("analysis");
    expect(JSON.stringify(model)).toBe(before);
    // Nothing in the chain is a root or was already a candidate.
    const p = preview.steps[0] as RemovePreview;
    for (const c of p.chain) expect(model.types.find((t) => t.id === c.id)!.usage).toBeUndefined();
  });
});

describe("sentence of a move", () => {
  it("says that a cycle grows when it was there before, and that it is new otherwise", () => {
    const base = {
      op: "move", name: "OrderSync", toNamespace: "Shop.Messaging", toProject: "p:A", fromProject: "p:A", toProjectName: "A",
      districts: { addedTotal: 1, removedTotal: 0 }, projects: { addedTotal: 0 }, newProjectReferences: [], againstFlow: [], conflicts: [],
    };
    const cycle = (grown: boolean) => ({ level: "district", members: [{ label: "Shop.Billing" }, { label: "Shop.Messaging" }], size: 2, grown });
    const grown = proposalStepSentence({ ...base, newCycles: [cycle(true)] } as unknown as StepPreview);
    const fresh = proposalStepSentence({ ...base, newCycles: [cycle(false)] } as unknown as StepPreview);
    expect(grown).toContain("a cycle between 2 districts grows (");
    expect(grown).not.toContain("a new cycle");
    expect(fresh).toContain("a new cycle between districts");
  });

  it("names the project of a cycle once when all its districts lie in it", () => {
    const base = {
      op: "move", name: "OrderSync", toNamespace: "Shop.Messaging", toProject: "p:A", fromProject: "p:A", toProjectName: "A",
      districts: { addedTotal: 1, removedTotal: 0 }, projects: { addedTotal: 0 }, newProjectReferences: [], againstFlow: [], conflicts: [],
    };
    const cycle = (labels: string[], grown: boolean) => ({ level: "district", members: labels.map((label) => ({ id: label, label })), size: labels.length + 3, grown });
    const one = proposalStepSentence({ ...base, newCycles: [cycle(["Shop.Billing in Shop.Core", "Shop.Messaging in Shop.Core"], true)] } as unknown as StepPreview);
    expect(one).toContain("a cycle between 5 districts in Shop.Core grows (Shop.Billing, Shop.Messaging and 3 more)");
    const fresh = proposalStepSentence({ ...base, newCycles: [cycle(["Shop.Billing in Shop.Core", "Shop.Messaging in Shop.Core"], false)] } as unknown as StepPreview);
    expect(fresh).toContain("a new cycle between districts Shop.Billing, Shop.Messaging and 3 more in Shop.Core");
    // Two projects: each district keeps its own.
    const two = proposalStepSentence({ ...base, newCycles: [cycle(["Shop.Billing in Shop.Core", "Shop.Web in Shop.Web"], true)] } as unknown as StepPreview);
    expect(two).toContain("grows (Shop.Billing in Shop.Core, Shop.Web in Shop.Web and 3 more)");
    expect(cycleMemberNames({ level: "project", members: [{ id: "p:A", label: "A in B" }], size: 1, grown: false })).toEqual({ names: ["A in B"], project: null });
  });

  it("says how many of the nested types are referred to", () => {
    const p = { op: "rename", name: "App.Service", newName: "Services", places: 12, ownPlaces: 2, nestedPlaces: 10, nestedTypes: 2, nestedTotal: 5, referrerTotal: 2, conflicts: [] };
    expect(proposalStepSentence(p as unknown as StepPreview)).toBe("Renaming Service to Services: 2 places refer to it and 10 to 2 of its 5 nested types, in 2 types; those that write the name change.");
    expect(proposalStepSentence({ ...p, nestedTotal: 2 } as unknown as StepPreview)).toContain("10 to its 2 nested types");
  });
});

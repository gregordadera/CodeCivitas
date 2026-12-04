/** The window says what a proposal changes before and after, in its language, among the estimates. */

import { afterEach, describe, expect, it } from "vitest";
import { previewProposal, type ProposalEntry, type ProposalStep, type StepPreview } from "@codecivitas/core";
import { makeModel, type TypeSpec, type EdgeSpec } from "../../core/test/model-builder.js";
import { proposalRows, stepLines } from "../src/app/proposals.js";
import { setLocale } from "../src/i18n/i18n.js";

const ref = (name: string, ns: string) => `Shop|Shop.${ns}.${name}`;
const TYPES: TypeSpec[] = [["Invoice", "Billing"], ["Ledger", "Billing"], ["Rate", "Tax"], ["Report", "Tax"]].map(([name, ns]) => ({ project: "Shop", ns: `Shop.${ns}`, name: name! }));
const EDGES: EdgeSpec[] = [
  [ref("Invoice", "Billing"), ref("Rate", "Tax")],
  [ref("Report", "Tax"), ref("Ledger", "Billing")],
];
const model = () => makeModel([{ name: "Shop" }], TYPES, EDGES);

/** The steps as the server sends them: what all of them change sits on the last one. */
function sent(...steps: ProposalStep[]): StepPreview[] {
  const p = previewProposal(model(), { schema: "codecivitas.proposal/0.1", title: "Tidy", origin: "user", steps });
  return p.steps.map((s, i) => (i === p.steps.length - 1 && p.effect ? { ...s, overall: p.effect } : s));
}

const entry = (preview: StepPreview[]): ProposalEntry => ({ id: 1, title: "Tidy", origin: "user", state: "draft", createdAt: "x", changedAt: "x", steps: [{ op: "move", target: "t", to: "Shop.Billing" }], preview, summary: "Tidy.", assumptions: [], basis: "approximation", warnings: [], current: true });

const MOVE: ProposalStep = { op: "move", target: "Shop.Tax.Report", to: "Shop.Billing" };

afterEach(() => setLocale("en"));

describe("before and after in the window", () => {
  it("adds what dissolves to the estimates of a single step, never to the facts", () => {
    const lines = stepLines(sent(MOVE)[0]!);
    const at = lines.estimates.indexOf("Before and after:");
    expect(at).toBeGreaterThan(0);
    expect(lines.estimates.slice(at + 1)).toEqual([
      "The cycle between the districts Shop.Billing and Shop.Tax in Shop dissolves.",
      "Relations against the layers are not judged: the model has no layers.",
    ]);
    for (const f of lines.facts) expect(f).not.toMatch(/cycle|Before and after/);
  });

  it("says it for all steps together below the last one, and in one line of the list", () => {
    const preview = sent(MOVE, { op: "rename", target: "Shop.Billing.Invoice", name: "Bill" });
    expect(stepLines(preview[0]!, preview).estimates).not.toContain("Before and after, all steps together:");
    const last = stepLines(preview[1]!);
    expect(last.estimates[0]).toBe("Before and after, all steps together:");
    expect(last.estimates[1]).toContain("dissolves");
    // In the list: the steps, then a label over one item per sentence (the panel draws a `<ul>`), not one
    // paragraph and no bullet in the text.
    const row = proposalRows([entry(preview)], null)[0]!;
    expect(row.steps).toHaveLength(2);
    expect(row.overallLabel).toBe("Before and after (estimate)");
    expect(row.overall).toEqual(["The cycle between the districts Shop.Billing and Shop.Tax in Shop dissolves.", "Relations against the layers are not judged: the model has no layers."]);
    expect(proposalRows([entry(sent({ op: "rename", target: "Shop.Billing.Invoice", name: "Bill" }))], null)[0]!.overallLabel).toBe("");
  });

  it("speaks German in a German window", () => {
    setLocale("de");
    const lines = stepLines(sent(MOVE)[0]!);
    expect(lines.estimates).toContain("Vorher und nachher:");
    expect(lines.estimates).toContain("Der Zyklus zwischen den Vierteln Shop.Billing und Shop.Tax in Shop löst sich auf.");
    expect(lines.estimates).toContain("Beziehungen gegen die Schichten sind nicht beurteilt: Das Modell kennt keine Schichten.");
    const row = proposalRows([entry(sent(MOVE))], null)[0]!;
    expect(row.steps).toHaveLength(1);
    expect(row.overallLabel).toBe("Vorher und nachher (Schätzung)");
    expect(row.overall).toEqual([
      "Der Zyklus zwischen den Vierteln Shop.Billing und Shop.Tax in Shop löst sich auf.",
      "Beziehungen gegen die Schichten sind nicht beurteilt: Das Modell kennt keine Schichten.",
    ]);
  });

  it("shows nothing more for a preview without a comparison (older servers, renames)", () => {
    const preview = sent({ op: "rename", target: "Shop.Billing.Invoice", name: "Bill" });
    expect(stepLines(preview[0]!).estimates).toEqual([]);
    const row = proposalRows([entry(preview)], null)[0]!;
    expect(row.steps).toHaveLength(1);
    expect(row.overall).toEqual([]);
  });
});

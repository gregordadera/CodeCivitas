import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { withoutDocRefs, type Model } from "@codecivitas/core";
import { evidenceLines, userName, whyUsedLines } from "../src/evidence-look.js";
import { analysisNotesLines, explainCode, statusWarnings } from "../src/freshness-look.js";
import { hasProviderReferences } from "../src/project-files.js";

const facts = (): Model => JSON.parse(readFileSync(fileURLToPath(new URL("../../../schema/examples/facts.model.json", import.meta.url)), "utf8")) as Model;
const label = (id: string) => [...facts().types, ...facts().members!].find((n) => n.id === id)?.name ?? id;

describe("what look says about the facts of AICB up to 0.5.530.209", () => {
  it("names once what the analysis knows beyond structure", () => {
    const lines = evidenceLines(withoutDocRefs(facts()));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^The analysis also says why code is used \(3 types and members; /);
    expect(lines[0]).toContain("how tests reach 2 methods (1 directly, 0 indirectly, 1 not; from recorded calls, no test was run)");
    expect(lines[0]).toContain("fingerprints of 6 files, types and members");
    expect(lines[0]).toContain("the documentation summary of 1 type and 1 member");
    expect(lines[0]).toContain("what authors stated as domain (2) and responsibility (1)");
    expect(lines[0]).toContain("signs in the code: 1 [Obsolete] (1 as errors), 1 task comment.");
    expect(lines[1]).toBe("1 relation only a documentation cref makes (<see cref>) is not counted as relations.");
  });

  it("counts as stated by authors only what they stated, not a domain from the domain map", () => {
    const m = facts();
    const tagged = [...m.types, ...(m.members ?? [])].filter((t) => (t.domain as { source?: string } | undefined)?.source === "explicit");
    expect(tagged.length).toBeGreaterThan(0);
    for (const t of tagged) (t.domain as { source: string }).source = "rule";
    expect(evidenceLines(m)[0]).not.toMatch(/stated as domain/);
  });

  it("names a user outside the model without global:: and from its type on", () => {
    const m = facts();
    const type = m.types[0]!;
    expect(userName(m, `global::${type.qualifiedName}.Key.get`)).toBe(`${type.name}.Key.get`);
    expect(userName(m, "global::Other.Place.Thing")).toBe("Other.Place.Thing");
  });

  it("says nothing for a model without the facts", () => {
    const m = facts();
    const plain: Model = { schema: m.schema, source: { provider: "x", solution: "x.sln" }, projects: m.projects, types: m.types.map(({ reachedVia: _r, hash: _h, notes: _n, summary: _s, domain: _d, responsibility: _p, ...t }) => t), edges: [] };
    expect(evidenceLines(plain)).toEqual([]);
  });

  it("names why the selection is used, step by step to the root", () => {
    const model = facts();
    expect(whyUsedLines(model, ["t:Paint.Core|Paint.Core.Color"], label)).toEqual([
      "Why Color is used: used by Mix, called by <Main>$, a root (an entry point: top-level statements).",
    ]);
    // A root, a candidate, nothing selected: no line.
    expect(whyUsedLines(model, ["t:Paint.App|Program"], label)).toEqual([]);
    expect(whyUsedLines(model, ["t:Paint.Core|Paint.Core.Legacy"], label)).toEqual([]);
    expect(whyUsedLines(model, [], label)).toEqual([]);
  });

  it("puts a sentence of its own before the codes AICB names", () => {
    const w = "Workload 'maui' is missing: run dotnet workload restore. Code: workload-missing.";
    expect(explainCode(w)).toBe(`A .NET workload the solution needs is not installed, so some of its projects are missing from the city: ${w}`);
    expect(explainCode(explainCode(w))).toBe(explainCode(w));
    expect(explainCode("2 projects failed to load.")).toBe("2 projects failed to load.");
    expect(statusWarnings([w])[0]).toMatch(/^A \.NET workload/);
    expect(analysisNotesLines([w])[0]).toContain("A .NET workload the solution needs is not installed");
  });

  it("reads the project files itself when the provider could read the references of no project", () => {
    const m = facts();
    expect(hasProviderReferences(m)).toBe(true);
    const none: Model = { ...m, projects: m.projects.map(({ packages: _p, outsideProjects: _o, unresolved: _u, ...p }) => p) };
    none.analyses = { ...m.analyses, references: { version: 2, source: "fact", by: "aicb", notRead: none.projects.map((p) => p.id) } };
    expect(hasProviderReferences(none)).toBe(false);
    none.analyses.references!.notRead = [none.projects[0]!.id];
    expect(hasProviderReferences(none)).toBe(true);
  });
});

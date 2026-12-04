import { describe, expect, it } from "vitest";
import { generateModel, PRESETS } from "../src/generator.js";
import { sampleSolution, sampleSources } from "../src/sources.js";

describe("sample sources", () => {
  const model = generateModel(PRESETS.S);
  const sources = sampleSources(model);

  it("writes one file per path, with the type and every member at its lines", () => {
    expect(sources.size).toBe(new Set(model.types.flatMap((t) => t.files.map((f) => f.path))).size);
    const lines = (path: string) => sources.get(path)!.split("\n");
    for (const t of model.types.filter((t) => !t.outer).slice(0, 200)) {
      const f = t.files[0];
      if (!f) continue;
      expect(lines(f.path)[f.start - 1]).toContain(t.name);
    }
    const types = new Map(model.types.map((t) => [t.id, t]));
    const sample = (model.members ?? []).filter((m) => m.kind === "method" && m.end > m.start + 1 && !types.get(m.type)!.outer).slice(0, 200);
    expect(sample.length).toBeGreaterThan(50);
    for (const m of sample) {
      const file = types.get(m.type)!.files[m.file ?? 0]!;
      const text = lines(file.path);
      expect(text[m.start - 1]).toContain(`${m.name}(`);
      expect(text[m.end - 1]!.trim()).toBe("}");
    }
  });

  it("starts files with usings and the namespace, and lists the projects in the solution", () => {
    const [first] = sources.values();
    expect(first!.startsWith("using System;\n")).toBe(true);
    expect(first).toMatch(/^namespace \S+;$/m);
    const sln = sampleSolution(model);
    for (const p of model.projects) expect(sln).toContain(`<Project Path="${p.path}" />`);
    expect(sln.startsWith("<Solution>")).toBe(true);
  });
});

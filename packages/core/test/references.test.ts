import { describe, expect, it } from "vitest";
import { checkModel, type Model } from "@codecivitas/core";
import { readJson, validators } from "./helpers.js";

const { model } = validators();
const shop = () => readJson<Model>("schema/examples/shop.model.json");
const references = () => readJson<Model>("schema/examples/references.model.json");

describe("checkModel: packages and references beside the solution", () => {
  it("accepts the example, and older models without the fields", () => {
    expect(checkModel(references())).toEqual([]);
    const old = shop();
    expect(old.projects.some((p) => p.packages || p.outsideProjects || p.unresolved)).toBe(false);
    expect(checkModel(old).map((i) => i.code)).not.toContain("references-without-analysis");
  });

  it("warns about doubled packages, backslashes, absolute paths, projects of the solution and unknown IDs", () => {
    const m = references();
    const core = m.projects[0]!;
    core.packages!.push({ name: "serilog", version: "3.1.2" });
    core.outsideProjects!.push({ name: "Shop.Web", path: "src\\Shop.Web\\Shop.Web.csproj", found: true });
    m.projects[1]!.unresolved!.push({ kind: "assembly", name: "Abs", path: "C:/libs/Abs.dll", reason: "fileMissing" });
    m.analyses!.references!.notRead = ["p:Nowhere"];
    const issues = checkModel(m);
    expect(issues.every((i) => i.level === "warning")).toBe(true);
    expect(issues.map((i) => i.code)).toEqual([
      "duplicate-package",
      "backslash-path",
      "outside-project-in-solution",
      "absolute-path",
      "unknown-not-read-project",
    ]);
  });

  it("asks where the references come from when the analysis is missing", () => {
    const m = references();
    delete m.analyses;
    expect(checkModel(m).map((i) => [i.level, i.code])).toEqual([["warning", "references-without-analysis"]]);
  });
});

describe("JSON Schema: packages and references beside the solution", () => {
  const data = () => readJson<any>("schema/examples/references.model.json");

  it("rejects wrong shapes and keeps kinds and reasons open", () => {
    const wrong = [
      (d: any) => (d.projects[0].packages[0].name = ""),
      (d: any) => (d.projects[0].outsideProjects[0].found = "yes"),
      (d: any) => delete d.projects[0].outsideProjects[0].path,
      (d: any) => delete d.projects[1].unresolved[0].reason,
      (d: any) => (d.analyses.references.source = "guess"),
      (d: any) => delete d.analyses.references.by,
      (d: any) => (d.analyses.references.conditional = -1),
    ];
    for (const change of wrong) {
      const d = data();
      change(d);
      expect(model(d), change.toString()).toBe(false);
    }
    const open = data();
    open.projects[1].unresolved[0].kind = "comReference";
    open.projects[1].unresolved[0].reason = "signatureMismatch";
    expect(model(open)).toBe(true);
  });

  it("uses no anyOf, oneOf or null in the new definitions", () => {
    const schema = readJson<any>("schema/model-0.1.schema.json");
    const defs = schema.$defs;
    const text = JSON.stringify([defs.packageUse, defs.outsideProject, defs.unresolvedReference, defs.referencesAnalysis, defs.project.properties.packages]);
    expect(text).not.toMatch(/anyOf|oneOf|"null"/);
  });
});

/**
 * `analyses.references.audit.narrowed` in both forms: project IDs, and the objects {project, level?, mode?} AICB writes
 * since 0.5.530.212 (level or mode absent: not recorded). The schema takes both, the model check follows the project
 * ID of either, and the reader keeps level and mode instead of dropping the objects.
 */

import { describe, expect, it } from "vitest";
import { checkConformance, readPackageAudit, type Model } from "../src/index.js";
import { readJson, validators } from "./helpers.js";

const WEB = "p:Shop.Web";
const TESTS = "p:Shop.Tests";

/** The example with a package audit (cycles.model.json), its narrowed list replaced. */
function withNarrowed(narrowed: unknown[]): Model {
  const m = readJson<Model>("schema/examples/cycles.model.json");
  (m.analyses!.references!.audit as { narrowed: unknown[] }).narrowed = narrowed;
  return m;
}

const { model: schema } = validators();
const schemaErrors = (m: Model) => (schema(m) ? [] : schema.errors!.map((e) => e.instancePath));
const auditIssues = (m: Model) => checkConformance(m).filter((i) => i.code === "unknown-audit-project").map((i) => [i.level, i.at]);

describe("audit.narrowed", () => {
  it("takes the objects AICB writes, with level and mode or without", () => {
    const m = withNarrowed([{ project: WEB, level: "moderate", mode: "direct" }, { project: TESTS }]);
    expect(schemaErrors(m)).toEqual([]);
    expect(auditIssues(m)).toEqual([]);
    expect(readPackageAudit(m)!.narrowed).toEqual([{ project: WEB, level: "moderate", mode: "direct" }, { project: TESTS }]);
  });

  it("takes project IDs and objects side by side, and reads IDs as objects", () => {
    const m = withNarrowed([TESTS, { project: WEB, mode: "direct" }]);
    expect(schemaErrors(m)).toEqual([]);
    expect(auditIssues(m)).toEqual([]);
    expect(readPackageAudit(m)!.narrowed).toEqual([{ project: TESTS }, { project: WEB, mode: "direct" }]);
  });

  it("names an object whose project is not one of the model, at its project", () => {
    const m = withNarrowed([{ project: "p:Nowhere", level: "high" }, "p:Elsewhere"]);
    expect(schemaErrors(m)).toEqual([]);
    expect(auditIssues(m)).toEqual([
      ["warning", "/analyses/references/audit/narrowed/0/project"],
      ["warning", "/analyses/references/audit/narrowed/1"],
    ]);
  });

  it("refuses an object without a project, or with a field of its own", () => {
    expect(schemaErrors(withNarrowed([{ level: "moderate", mode: "direct" }]))).toContain("/analyses/references/audit/narrowed/0");
    expect(schemaErrors(withNarrowed([{ project: WEB, severity: "high" }]))).toContain("/analyses/references/audit/narrowed/0");
    expect(schemaErrors(withNarrowed([{ project: "" }]))).toContain("/analyses/references/audit/narrowed/0/project");
    // The reader drops what names no project and keeps the rest.
    expect(readPackageAudit(withNarrowed([{ level: "moderate" }, { project: WEB, level: 3 }]))!.narrowed).toEqual([{ project: WEB }]);
  });
});

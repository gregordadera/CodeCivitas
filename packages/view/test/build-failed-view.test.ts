// A failed design-time build is said wherever the diagnostics show (never "clean" or "0 errors"
// there); the card of the first analysis; the words of the warm-up and of a call that loads first.
import { describe, expect, it } from "vitest";
import {
  liveBuildFailures,
  readDiagnosticsAnswer,
  type CityPackage,
  type CodeFacts,
  type DiagnosticsLens,
  type LiveDiagnosticsInfo,
  type LiveInfo,
  type ModelStatus,
  type ProposalEntry,
  type ProposalNoticeKey,
  type StepPreview,
} from "@codecivitas/core";
import { noticeDe } from "../src/i18n/core/proposal.js";
import { staleTexts, stepLines, warningTexts } from "../src/app/proposals.js";
import { healthChips, healthLegend } from "../src/app/health-lens.js";
import {
  diagnosticsCardLines,
  liveCompilerCard,
  liveFacts,
  runningText,
  warmingText,
  LiveRequests,
  type LiveNote,
} from "../src/app/live.js";
import { setLocale } from "../src/i18n/i18n.js";
import { analysisCard, analysisPhaseText } from "../src/ui/analysis.js";

/** As AICB 0.5.530.230 answers for a project whose target framework no longer fits its references. */
const answer = () =>
  readDiagnosticsAnswer({
    errorCount: 0,
    warningCount: 0,
    designTimeBuildFailures: {
      diagnosticsInAffectedProjects: 0,
      note: "…",
      projects: [{ projectFile: "Infra\\Shop.Infra.csproj", projects: ["Shop.Infra"], failures: 1, firstFailure: "MSBuild: the target framework net8.0 cannot be referenced.", affectedDependents: ["Shop.App"] }],
    },
    diagnostics: { items: [], totalFound: 0 },
  })!;

const lens: DiagnosticsLens = { verdict: "complete", counts: { errors: 0, warnings: 0, infos: 0 }, incompleteProjects: [], byType: {}, itemsByType: {}, outside: [], unlocated: null, staleRestore: [], inStaleRestore: null, staleByType: {} };
const diagnostics = (): LiveDiagnosticsInfo => ({ state: "ready", at: 0, after: "save", counts: { errors: 0, warnings: 0, infos: 0 }, complete: true, byBuilding: {}, unplaced: 0, buildFailures: liveBuildFailures(answer().buildFailures!) });
const info = (patch: Partial<LiveInfo> = {}): LiveInfo => ({ way: "provider", calls: ["diagnostics"], running: [], evaluations: [], usages: [], diagnostics: diagnostics(), ...patch });
const input = (f: CodeFacts, live: LiveInfo) => ({ city: { stage: "full", nodeCount: 0 } as never, facts: f, state: "ready" as never, indexOf: () => undefined, live });

describe("a failed design-time build", () => {
  it("is read with its projects, what depends on them and the first message", () => {
    expect(answer().buildFailures).toEqual({ unconfirmed: 0, projects: [{ projectFile: "Infra\\Shop.Infra.csproj", projects: ["Shop.Infra"], dependents: ["Shop.App"], message: "MSBuild: the target framework net8.0 cannot be referenced." }] });
    expect(liveBuildFailures(answer().buildFailures!)).toEqual({ projects: ["Shop.Infra"], dependents: ["Shop.App"], unconfirmed: 0, message: "MSBuild: the target framework net8.0 cannot be referenced." });
    // A file without project names is named after the file; no entry, no field.
    expect(readDiagnosticsAnswer({ errorCount: 0, warningCount: 0, designTimeBuildFailures: { projects: [{ projectFile: "a/B.csproj" }] } })!.buildFailures!.projects[0]!.projects).toEqual(["B"]);
    expect(readDiagnosticsAnswer({ errorCount: 0, warningCount: 0, designTimeBuildFailures: { projects: [] } })!.buildFailures).toBeUndefined();
  });

  it("is never called clean or 0 errors, and names the projects", () => {
    setLocale("en");
    const i = info();
    const over = liveFacts({ diagnostics: lens } as unknown as CodeFacts, i)!;
    expect(over.diagnostics!.live!.unconfirmed).toMatchObject({ failed: ["Shop.Infra"], dependents: ["Shop.App"] });
    const legend = healthLegend(input(over, i), "compiler").map((x) => x.text).join(" ");
    expect(legend).not.toContain("found no error");
    expect(legend).toContain("design-time build of Shop.Infra reported a failure");
    expect(legend).toContain("Shop.App");
    const chips = healthChips(input(over, i), "compiler").map((c) => c.text);
    expect(chips.join(" ")).not.toContain("0 error");
    expect(chips).toContain("build unconfirmed");
    expect(liveCompilerCard(over.diagnostics!, "t:Shop.App|Shop.App.Run", null)![0]).toContain("not known to be clean");
    expect(liveCompilerCard(over.diagnostics!, "t:Shop.Web|Shop.Web.Page", null)![0]).toContain("no error and no warning here");
  });

  it("marks the errors of such a project on the card", () => {
    const d = { ...diagnostics(), byBuilding: { "t:Shop.App|A": { errors: 1, warnings: 0, infos: 0, items: [] } }, counts: { errors: 1, warnings: 0, infos: 0 } };
    expect(diagnosticsCardLines(info({ diagnostics: d }), "t:Shop.App|A").map((l) => l.text).join(" ")).toContain("Unconfirmed");
  });
});

describe("waiting for the provider", () => {
  it("says that a call loads the solution first, and the warm-up with its seconds", () => {
    setLocale("de");
    expect(runningText({ kind: "explain", label: "A", startedAt: 0, loads: true }, 12_000)).toBe("AICB erklärt A, AICB lädt zuerst die Solution, 12 s");
    expect(warmingText({ startedAt: 0 }, 1000)).toBe("AICB lädt die Solution im Hintergrund, damit Fragen schnell beantwortet werden");
    setLocale("en");
    expect(warmingText({ startedAt: 0 }, 5000)).toMatch(/, 5 s$/);
  });

  it("says that a call was cancelled", () => {
    setLocale("en");
    const notes: (LiveNote | undefined)[] = [];
    const sent: unknown[] = [];
    const live = new LiveRequests((m) => sent.push(m), () => "x1", (n) => notes.push(n));
    live.cancel("review");
    expect(sent).toEqual([{ type: "live.cancel", requestId: "x1", kind: "review" }]);
    expect(notes).toEqual([{ kind: "info", text: "Cancelled." }]);
  });
});

describe("the card of the first analysis", () => {
  const status = (patch: Partial<ModelStatus>): ModelStatus => ({ state: "waiting", solution: "Shop.sln", way: "provider", ...patch }) as ModelStatus;
  const site = { stage: "site" } as unknown as CityPackage;

  it("names the phase, the share and the seconds in the words of the window", () => {
    setLocale("de");
    expect(analysisCard(status({ message: "Analyzing documents: 33 / 3327", progress: 0.01 }), site, 0, 21_000)).toEqual({ title: "AICB analysiert die Solution", phase: "Dokumente werden analysiert: 33 von 3.327 · 1 % · bisher 21 s", progress: 0.01 });
    expect(analysisCard(status({ message: "finishing the analysis: relations, metrics and the model file" }), site, 0, 1000)).toEqual({ title: "AICB analysiert die Solution", phase: "Beziehungen, Kennzahlen und Modelldatei", progress: null });
    expect(analysisPhaseText("Opening solution 'Shop.sln' (MSBuild)...")).toBe("Solution wird geöffnet (MSBuild)");
    expect(analysisPhaseText("something new of AICB")).toBe("something new of AICB");
    expect(analysisCard(status({ state: "loading" }), site, null, 0)!.title).toBe("Die Stadt wird gebaut");
    setLocale("en");
  });

  it("is not shown with a city on screen, for way 1, or when ready", () => {
    expect(analysisCard(status({ message: "x" }), { stage: "full" } as unknown as CityPackage, null, 0)).toBeNull();
    expect(analysisCard(status({ way: "agent" }), site, null, 0)).toBeNull();
    expect(analysisCard(status({ state: "ready" }), site, null, 0)).toBeNull();
  });
});

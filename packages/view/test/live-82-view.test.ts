// The runtime calls in the window: an explanation is foreign Markdown that becomes text only; the
// diagnostics after a save lie over the analysis without ever saying "clean" or "0 errors" of an incomplete answer; the
// words of the review and of a check.
import { describe, expect, it } from "vitest";
import type {
  CodeFacts,
  DiagnosticsLens,
  LiveDiagnosticsInfo,
  LiveEvaluation,
  LiveInfo,
  ServerMessage,
  ViewMessage,
} from "@codecivitas/core";
import { healthChips, healthLegend } from "../src/app/health-lens.js";
import { layerSaidByName } from "../src/app/layer-edit.js";
import {
  diagnosticsCardLines,
  evaluationLines,
  liveCompilerCard,
  liveFacts,
  LiveRequests,
  rowFacts,
  type LiveNote,
} from "../src/app/live.js";
import { foldLongNotes, parseMarkdown } from "../src/ui/markdown.js";

describe("an explanation of the provider", () => {
  it("keeps HTML as words: no element of it, sections as headings, legends folded, comments as notes", () => {
    const { blocks, cut } = parseMarkdown("<!-- generated -->\n<CALLERS count=\"2\">\n- `A.B` <img src=x onerror=alert(1)>\n</CALLERS>\n<ID_LEGEND>\n| a | b |\n</ID_LEGEND>\n[x](javascript:alert(1))\n```\n<b>\n```");
    expect(cut).toBe(false);
    expect(blocks.map((b) => b.kind)).toEqual(["note", "heading", "list", "legend", "paragraph", "code"]);
    expect(blocks[2]).toEqual({ kind: "list", items: [{ depth: 0, parts: [{ text: "A.B", style: "code" }, { text: " <img src=x onerror=alert(1)>" }] }] });
    expect(blocks[4]).toEqual({ kind: "paragraph", lines: [[{ text: "[x](javascript:alert(1))" }]] });
    expect(blocks[5]).toEqual({ kind: "code", text: "<b>" });
  });

  it("reads only so many lines", () => {
    expect(parseMarkdown("x\n".repeat(5000)).cut).toBe(true);
  });
});

const lens = (patch: Partial<DiagnosticsLens> = {}): DiagnosticsLens => ({
  verdict: "complete",
  counts: { errors: 0, warnings: 1, infos: 0 },
  incompleteProjects: [],
  byType: { old: { errors: 0, warnings: 1, infos: 0 } },
  itemsByType: { old: [{ id: "CS0168", severity: "warning", message: "unused", line: 3, path: "Old.cs" }] },
  outside: [],
  unlocated: null,
  staleRestore: [],
  inStaleRestore: null,
  staleByType: {},
  ...patch,
});
const facts = (d = lens()) => ({ diagnostics: d }) as unknown as CodeFacts;
const diagnostics = (patch: Partial<LiveDiagnosticsInfo> = {}): LiveDiagnosticsInfo => ({ state: "ready", at: 0, after: "save", counts: { errors: 0, warnings: 0, infos: 0 }, complete: true, byBuilding: {}, unplaced: 0, ...patch });
const info = (d?: LiveDiagnosticsInfo, patch: Partial<LiveInfo> = {}): LiveInfo => ({ way: "provider", calls: ["diagnostics"], running: [], evaluations: [], usages: [], ...(d ? { diagnostics: d } : {}), ...patch });
const input = (f: CodeFacts, live: LiveInfo) => ({ city: { stage: "full" } as never, facts: f, state: "ready" as never, indexOf: () => undefined, live });

describe("the diagnostics after a save over the analysis", () => {
  it("replaces the analysis with a complete answer and keeps it where an incomplete one lists nothing", () => {
    const full = liveFacts(facts(), info(diagnostics()))!;
    expect(full.diagnostics!.byType).toEqual({});
    expect(full.diagnostics!.live).toMatchObject({ complete: true });
    const part = liveFacts(facts(), info(diagnostics({ complete: false, byBuilding: { neu: { errors: 1, warnings: 0, infos: 0, items: [{ code: "CS0103", severity: "error", message: "m", path: "N.cs", line: 2, memberId: "m:x" }] } } })))!;
    expect(Object.keys(part.diagnostics!.byType).sort()).toEqual(["neu", "old"]);
    expect(part.diagnostics!.itemsByType.neu![0]).toMatchObject({ id: "CS0103", path: "N.cs", memberId: "m:x" });
    expect(part.diagnostics!.live).toMatchObject({ complete: false, fromAnalysis: 1 });
    // The same state gives the same object, so the paints are kept.
    const f = facts();
    const i = info(diagnostics());
    expect(liveFacts(f, i)).toBe(liveFacts(f, i));
    expect(liveFacts(f, info(diagnostics({ state: "failed" })))).toBe(f);
  });

  it("never says clean or 0 errors of an incomplete answer", () => {
    const i = info(diagnostics({ complete: false }));
    const over = liveFacts(facts(lens({ byType: {}, itemsByType: {}, counts: { errors: 0, warnings: 0, infos: 0 } })), i)!;
    const legend = healthLegend(input(over, i), "compiler").map((x) => x.text).join(" ");
    expect(legend).not.toContain("no error");
    expect(legend).toContain("not complete");
    const chips = healthChips(input(over, i), "compiler").map((c) => c.text).join(" ");
    expect(chips).not.toContain("0 error");
    expect(liveCompilerCard(over.diagnostics!, "any", null)![0]).toContain("not known to be clean");
  });

  it("puts the errors of a building on its card, and says when the code changed since", () => {
    const i = info(diagnostics({ byBuilding: { b: { errors: 1, warnings: 0, infos: 0, items: [{ code: "CS0103", severity: "error", message: "gone", line: 9 }] } }, outdated: true }));
    const lines = diagnosticsCardLines(i, "b").map((l) => l.text);
    expect(lines[0]).toMatch(/^Since you saved \(live, .*\): 1 error\.$/);
    expect(lines).toContain("CS0103 line 9: gone");
    expect(lines).toContain("The code changed since.");
    expect(diagnosticsCardLines(i, "other")).toEqual([]);
  });
});

describe("the words of a review and of a check", () => {
  it("says summed numbers as an upper bound and an unanswered place as not rated", () => {
    expect(rowFacts({ typeId: "t", label: "A.B", lines: 2, risk: "high", fanIn: 3, transitive: 9, tests: 0, countsUnion: true })).toBe("risk high, up to 3 direct users (AICB), no test, 9 depend on it through others, 2 lines changed");
    expect(rowFacts({ typeId: "t", label: "A.B", lines: 2, fanIn: 0, transitive: 0, tests: 0, notAnswered: true })).toBe("not rated");
  });

  it("says that only the declaration was checked where nothing was compiled", () => {
    const e: LiveEvaluation = { proposal: 1, title: "t", state: "ready", at: 0, result: "pass", compiled: false, findings: [], declarationOnly: true };
    expect(evaluationLines(e).map((l) => l.text)).toEqual(["AICB: pass. No new finding.", "Only the declaration was checked, nothing was compiled (AICB 0.5.530.225 or later compiles)."]);
    const compiled = evaluationLines({ ...e, result: "block", compiled: true, declarationOnly: false, compile: { projects: 2, errorsBefore: 1, introducedCount: 1, introduced: [{ id: "CS0103", message: "gone", file: "x/A.cs", line: 4, typeId: "t:a" }] } });
    expect(compiled.map((l) => l.text)).toEqual(["AICB: block.", "Compiling gives 1 new error.", "CS0103 A.cs line 4: gone", "1 error was there before and is not counted."]);
    expect(compiled[2]!.typeId).toBe("t:a");
  });

  it("says that no project was compiled instead of 'no new compile error'", () => {
    const e: LiveEvaluation = { proposal: 1, title: "t", state: "ready", at: 0, result: "pass", compiled: true, findings: [], declarationOnly: false, compile: { projects: 0, errorsBefore: 0, introducedCount: 0, introduced: [] } };
    expect(evaluationLines(e).map((l) => l.text)).toEqual(["AICB: pass. No new finding.", "No project was compiled: the check says nothing about compile errors."]);
  });
});

describe("the requests of the window", () => {
  it("offers what the server lists, keeps its own answers and drops those of others", () => {
    const sent: ViewMessage[] = [];
    const notes: (LiveNote | undefined)[] = [];
    let n = 0;
    const live = new LiveRequests((m) => sent.push(m), () => `l${++n}`, (note) => notes.push(note));
    expect(live.can("explain")).toBe(false);
    live.receive({ type: "live", live: info(undefined, { calls: ["explain", "nonsense" as never] }) });
    expect(live.info!.calls).toEqual(["explain"]);
    live.explain("t:x", "X");
    expect(sent).toEqual([{ type: "live.explain", requestId: "l1", id: "t:x" }]);
    expect(live.busy("explain")).toBe(true);
    const other: ServerMessage = { type: "live.answer", requestId: "z", answer: { kind: "failed", what: "explain", code: "x", message: "y" } };
    expect(live.receive(other)).toBe(true);
    expect(live.explanation!.state).toBe("waiting");
    live.receive({ type: "live.answer", requestId: "l1", answer: { kind: "explain", id: "t:x", name: "X", markdown: "# X", clipped: false, ms: 1 } });
    expect(live.explanation!.state).toBe("ready");
    expect(live.busy("explain")).toBe(false);
    live.closeExplanation();
    live.usages("t:x");
    live.receive({ type: "live.answer", requestId: "l2", answer: { kind: "failed", what: "usages", code: "call-failed", message: "no" } });
    expect(notes.at(-1)).toEqual({ kind: "error", text: "AICB did not answer: no" });
  });

  it("says a name AICB does not know as not known, never as 'nobody uses it', and an answer of an older model as such", () => {
    const notes: (LiveNote | undefined)[] = [];
    let n = 0;
    const live = new LiveRequests(() => {}, () => `n${++n}`, (note) => notes.push(note));
    live.usages("t:x");
    live.receive({ type: "live.answer", requestId: "n1", answer: { kind: "failed", what: "usages", code: "not-found", message: "m", name: "X.Y", nearest: "X.Z" } });
    expect(notes.at(-1)).toEqual({ kind: "info", text: "AICB does not know X.Y (the nearest it knows: X.Z), so it cannot say who uses it. A new analysis may help." });
    live.usages("t:x");
    live.receive({ type: "live.answer", requestId: "n2", answer: { kind: "failed", what: "usages", code: "not-found", message: "m", name: "X.Y" } });
    expect(notes.at(-1)).toEqual({ kind: "info", text: "AICB does not know X.Y, so it cannot say who uses it. A new analysis may help." });
    live.usages("t:x");
    live.receive({ type: "live.answer", requestId: "n3", answer: { kind: "failed", what: "usages", code: "outdated", message: "m" } });
    expect(notes.at(-1)).toEqual({ kind: "info", text: "A new analysis was shown while AICB answered: ask again." });
  });
});

describe("long comments of an explanation", () => {
  it("are folded after the content; short ones stay; a comment over several lines is one note", () => {
    const long = "ask a caller by name ".repeat(12);
    const { blocks } = parseMarkdown(`<!-- short -->
<!--
${long}
-->
## Domain
text`);
    expect(blocks.map((b) => b.kind)).toEqual(["note", "note", "heading", "paragraph"]);
    const shown = foldLongNotes(blocks, "Notes");
    expect(shown.map((b) => b.kind)).toEqual(["note", "heading", "paragraph", "legend"]);
    const fold = shown[3]!;
    expect(fold.kind === "legend" && fold.title === "Notes" && fold.blocks.length === 1).toBe(true);
    expect(parseMarkdown("<!-- never closed\ntext").blocks[0]!.kind).toBe("paragraph");
  });
});

describe("an out-of-date restore in a live answer", () => {
  it("is said on the card of a building of that project and as a chip, nowhere else", () => {
    const b = { errors: 1, warnings: 0, infos: 0, items: [{ code: "CS0246", severity: "error" as const, message: "m", line: 1 }] };
    const i = info(diagnostics({ staleRestore: { projects: ["App"] }, byBuilding: { "t:App|App.A": b, "t:Other|Other.B": b } }));
    const said = (id: string) => diagnosticsCardLines(i, id).some((l) => l.text.includes("dotnet restore"));
    expect(said("t:App|App.A")).toBe(true);
    expect(said("t:Other|Other.B")).toBe(false);
    const over = liveFacts(facts(lens({ byType: {}, itemsByType: {} })), i)!;
    expect(liveCompilerCard(over.diagnostics!, "t:App|App.A", ["x"])!.some((l) => l.includes("dotnet restore"))).toBe(true);
    expect(liveCompilerCard(over.diagnostics!, "t:Other|Other.B", ["x"])!.some((l) => l.includes("dotnet restore"))).toBe(false);
    expect(healthChips(input(over, i), "compiler").map((c) => c.text)).toContain("restore out of date");
  });
});

describe("a layer taken from the project name", () => {
  it("is not called a rule on the card", () => {
    expect(layerSaidByName({ by: "projectName", rules: 3 } as never)).toEqual({ source: "from the project name", line: "No layer rule matches." });
    expect(layerSaidByName({ by: "projectName", rules: 0 } as never)!.line).toBe("The analysis had no layer rules.");
    expect(layerSaidByName({ by: "rule", index: 0 } as never)).toBeNull();
  });
});

describe("asking for the callers", () => {
  it("closes an explanation already read, not one still waiting", () => {
    let n = 0;
    const live = new LiveRequests(() => {}, () => `u${++n}`, () => {});
    live.explain("t:x", "X");
    live.usages("t:x");
    expect(live.explanation!.state).toBe("waiting");
    live.receive({ type: "live.answer", requestId: "u1", answer: { kind: "explain", id: "t:x", name: "X", markdown: "# X", clipped: false, ms: 1 } });
    live.usages("t:x");
    expect(live.explanation).toBeNull();
  });
});

describe("diagnostics after a save, switched off", () => {
  const old = { b: { errors: 1, warnings: 0, infos: 0, items: [{ code: "CS0103", severity: "error" as const, message: "gone", line: 9 }] } };

  it("calls an older answer an earlier state, never live, and says that saving does not compile", () => {
    const i = info(diagnostics({ byBuilding: old, outdated: true }), { afterSave: false });
    expect(diagnosticsCardLines(i, "b")[0]!.text).toMatch(/^Earlier state \(live, .*\): 1 error\.$/);
    const over = liveFacts(facts(lens({ byType: {}, itemsByType: {} })), i)!;
    const legend = healthLegend(input(over, i), "compiler").map((x) => x.text).join(" ");
    expect(legend).toContain("these are not the current diagnostics");
    expect(legend).toContain("Saving does not compile");
    expect(legend).not.toContain("compiling again");
    const chips = healthChips(input(over, i), "compiler").map((c) => c.text);
    expect(chips).toContain("outdated");
    expect(chips).not.toContain("live");
  });

  it("offers the switch only where the server has it, and sends the choice", () => {
    const sent: ViewMessage[] = [];
    const requests = new LiveRequests((m) => sent.push(m), () => "s1", () => {});
    requests.receive({ type: "live", live: info(undefined, { calls: ["diagnostics"] }) });
    expect(requests.afterSave).toBe(null);
    requests.receive({ type: "live", live: info(undefined, { calls: ["diagnostics"], afterSave: true }) });
    expect(requests.afterSave).toBe(true);
    requests.setAfterSave(false);
    expect(sent).toEqual([{ type: "live.afterSave", requestId: "s1", on: false }]);
  });
});

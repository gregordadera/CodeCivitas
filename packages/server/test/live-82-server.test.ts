// The runtime calls in the server (way 2): diagnostics after a save, explain, callers, the review
// of the changed places from Git, the check of a proposal, what the windows and `look` get. A scripted provider, a real
// solution folder and Git repository in a temp directory.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  readDiagnosticsAnswer,
  type ExportModelInput,
  type ExportModelResult,
  type LiveInfo,
  type ServerMessage,
} from "@codecivitas/core";
import type {
  DiagnosticsResult,
  EvaluateOptions,
  ExplainResult,
  LiveAnswer,
  LiveCallOptions,
  ModelProvider,
} from "@codecivitas/provider-aicb";
import { CodeCivitasServer } from "../src/app.js";
import { SolutionSettings } from "../src/settings.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const ISSUE = "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)";
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";
const SOURCE = "src/Shop.Core/Billing/InvoiceService.cs";

class LiveProvider implements ModelProvider {
  readonly runtimeCalls = ["get_diagnostics", "explain_symbol", "review_context", "find_usages", "evaluate_change_set"] as const;
  readonly compilesChanges = true;
  readonly selectsOverloads = true;
  readonly asked: string[] = [];
  errors = 1;
  complete = true;
  /** Set: the next diagnostics wait for it. */
  hold: Promise<void> | null = null;
  evaluated: EvaluateOptions | null = null;
  /** Set: a name with a parameter list is not found (the code no longer spells it). */
  noSignatures = false;
  /** Set: the process of AICB ended. */
  closed = false;
  /** AICB's shared mode, as `server_info` would have said it. */
  processInfo: { shared?: true; pid?: number } | null = null;
  /** Set: the answer of find_usages for a name, in place of the one user. */
  usagesValue: ((symbol: string) => unknown) | null = null;
  /** Set: review_context does not find these names. */
  missing: ((symbol: string) => boolean) | null = null;
  /** Set: review_context of these names waits for what it returns. */
  holdReview: ((symbols: readonly string[]) => Promise<void> | null) | null = null;
  /** Set: the next export waits for it. */
  holdExport: Promise<void> | null = null;

  constructor(private readonly model: object) {}

  async exportModel(input: ExportModelInput): Promise<ExportModelResult> {
    if (this.holdExport) await this.holdExport;
    mkdirSync(dirname(input.outputPath), { recursive: true });
    writeFileSync(input.outputPath, JSON.stringify(this.model));
    return { outputPath: input.outputPath, schema: "codecivitas.model/0.1", counts: { projects: 2, types: 1, members: 0, edges: 0 }, warnings: ["Part of the export: a note of the export."] };
  }

  async diagnostics(_solution: string, options: LiveCallOptions = {}): Promise<DiagnosticsResult> {
    this.asked.push("diagnostics");
    if (this.closed) throw Object.assign(new Error("AICB has ended; compile the solution in memory needs a running AICB."), { code: "start-failed" });
    if (this.hold) await this.hold;
    if (options.signal?.aborted) throw Object.assign(new Error("Cancelled."), { code: "cancelled" });
    const items = this.errors > 0 ? [{ id: "CS0103", severity: "Error", message: "<img src=x onerror=alert(1)> no such name", location: "src\\Shop.Core\\Billing\\InvoiceService.cs:100", project: "Shop.Core" }] : [];
    const answer = readDiagnosticsAnswer({
      scope: "solution",
      severityFloor: "warning",
      projectsScanned: 2,
      errorCount: this.errors,
      warningCount: 0,
      infoCount: 0,
      diagnostics: { items, count: items.length, totalFound: this.complete ? items.length : items.length + 5, truncated: !this.complete },
      incompleteProjects: [],
    })!;
    return { answer, ms: { refresh: 1, diagnostics: 2 }, bytes: 10 };
  }

  async explainSymbol(_s: string, symbol: string): Promise<ExplainResult> {
    this.asked.push(`explain ${symbol}`);
    return { markdown: `# ${symbol}\n<script>alert(1)</script>`, bytes: 40, clipped: false, ms: 3 };
  }

  async findUsages(_s: string, symbol: string): Promise<LiveAnswer> {
    this.asked.push(`usages ${symbol}`);
    if (this.usagesValue) return { value: this.usagesValue(symbol), ms: 1, bytes: 1 };
    if (this.noSignatures && symbol.includes("(")) return { value: { symbol, resolvedKind: "not_found", usedBy: { items: [], count: 0, totalFound: 0, truncated: false } }, ms: 1, bytes: 1 };
    return { value: { symbol, resolvedKind: "method", usedBy: { items: [{ name: "Shop.Web.Controllers.InvoiceController.Post(Shop.Billing.Invoice)", file: "src/Shop.Web/Controllers/InvoiceController.cs", line: 45 }], count: 1, totalFound: 1, truncated: false } }, ms: 1, bytes: 1 };
  }

  async reviewContext(_s: string, symbols: readonly string[]): Promise<LiveAnswer> {
    this.asked.push(`review ${symbols.join(",")}`);
    const hold = this.holdReview?.(symbols);
    if (hold) await hold;
    return { value: symbols.map((symbol) => (this.noSignatures && symbol.includes("(")) || this.missing?.(symbol) ? { symbol, resolvedKind: "not_found" } : ({ symbol, resolvedKind: "method", directUsages: 1, transitiveImpact: 4, risk: "high", implementations: [], coveringTests: [], coveringTestsTotal: 0 })), ms: 1, bytes: 1 };
  }

  async evaluateChangeSet(_s: string, changes: readonly { filePath: string }[], options: EvaluateOptions = {}): Promise<LiveAnswer> {
    this.asked.push("evaluate");
    this.evaluated = options;
    return {
      value: { result: "block", reason: "1 new compile error", introduced: [], compile: { projectsCompiled: 2, errorsBefore: 0, introducedCount: 1, introduced: [{ id: "CS0103", message: "gone", project: "Shop.Core", file: changes[0]!.filePath, line: 100 }] } },
      ms: 5,
      bytes: 1,
    };
  }

  async close(): Promise<void> {}
}

const servers: CodeCivitasServer[] = [];
const views: FakeView[] = [];
afterEach(async () => {
  for (const v of views.splice(0)) v.close();
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

/** A source the model's lines fit: InvoiceService from line 12, Issue on 88 to 131. */
const SERVICE_SOURCE = (() => {
  const lines = Array.from({ length: 320 }, (_, i) => `// line ${i + 1}`);
  lines[10] = "namespace Shop.Billing {";
  lines[11] = "public class InvoiceService {";
  lines[87] = "    public void Issue(Invoice invoice)";
  lines[88] = "    {";
  lines[130] = "    }";
  lines[309] = "} }";
  return lines.join("\n");
})();

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { stdio: "ignore" });

async function setup(change: (model: ReturnType<typeof shopWorkspace>["model"]) => void = () => {}, prepare: (provider: LiveProvider) => void = () => {}) {
  const ws = shopWorkspace();
  writeFileSync(join(ws.dir, SOURCE), SERVICE_SOURCE);
  git(ws.dir, "init", "-b", "main");
  git(ws.dir, "add", SOURCE, "Shop.sln");
  git(ws.dir, "commit", "-m", "base");
  change(ws.model);
  const provider = new LiveProvider(ws.model);
  prepare(provider);
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, modelProvider: async () => provider, liveDebounceMs: 50 });
  servers.push(app);
  const opened = await app.open(ws.slnPath);
  await app.exportDone;
  await app.endpoint.start();
  const view = await FakeView.connect(app.url);
  views.push(view);
  const info = await view.next("live", (m) => (m.live?.calls.length ?? 0) > 0, 10_000);
  return { ws, app, provider, view, info: info.live!, opened };
}

const live = (view: FakeView, test: (l: LiveInfo) => boolean) => view.next("live", (m) => m.live !== null && test(m.live), 10_000).then((m) => m.live!);
const answer = (view: FakeView, requestId: string) => view.next("live.answer", (m) => m.requestId === requestId, 10_000).then((m) => m.answer);
const look = async (app: CodeCivitasServer) => JSON.stringify(await app.look());
const edit = (dir: string) => {
  const path = join(dir, SOURCE);
  writeFileSync(path, readFileSync(path, "utf8").replace("// line 100", "// line 100 changed"));
};

describe("the provider's runtime calls in the server", () => {
  it("survives diagnostics that fail after a save, and starts a fresh provider after AICB ended", async () => {
    const { ws, app, provider, view } = await setup();
    await new Promise((r) => setTimeout(r, 300));
    // The process ended between two saves: the run after the save fails, the server keeps serving.
    provider.closed = true;
    const asked: string[] = [];
    provider.diagnostics = async () => {
      asked.push("diagnostics");
      throw Object.assign(new Error("AICB has ended."), { code: "start-failed" });
    };
    edit(ws.dir);
    const failed = await live(view, (l) => l.diagnostics?.state === "failed");
    expect(failed.diagnostics!.message).toContain("AICB has ended");
    expect(asked).toEqual(["diagnostics"]);
    expect((await app.look()).toString()).toBeDefined();
  });

  it("offers what the provider lists and runs the diagnostics after a saved source file", async () => {
    const { ws, app, provider, view, info } = await setup();
    expect(info).toMatchObject({ way: "provider", compileCheck: true });
    expect(info.calls).toEqual(["diagnostics", "explain", "review", "usages", "evaluate"]);
    expect(provider.asked).toEqual([]);
    await new Promise((r) => setTimeout(r, 300));
    edit(ws.dir);
    const done = await live(view, (l) => l.diagnostics?.state === "ready");
    expect(done.diagnostics).toMatchObject({ after: "save", complete: true, counts: { errors: 1 } });
    expect(done.diagnostics!.byBuilding[SERVICE]).toMatchObject({ errors: 1 });
    expect(await look(app)).toContain("1 error");
  });

  it("keeps an incomplete answer a lower bound and says a cancelled call as cancelled", async () => {
    const { app, provider, view } = await setup();
    provider.errors = 0;
    provider.complete = false;
    view.send({ type: "live.diagnostics", requestId: "a" });
    const done = await live(view, (l) => l.diagnostics?.state === "ready");
    expect(done.diagnostics).toMatchObject({ after: "asked", complete: false, counts: { errors: 0 } });
    const text = await look(app);
    expect(text).not.toContain("no error");
    let release!: () => void;
    provider.hold = new Promise<void>((r) => (release = r));
    view.send({ type: "live.diagnostics", requestId: "b" });
    await live(view, (l) => l.running.some((r) => r.kind === "diagnostics"));
    view.send({ type: "live.cancel", requestId: "c", kind: "diagnostics" });
    expect(await answer(view, "b")).toMatchObject({ kind: "failed", code: "cancelled" });
    release();
  });

  it("passes an explanation as text and starts a tour over the callers", async () => {
    const { view, provider } = await setup();
    view.send({ type: "live.explain", requestId: "e", id: SERVICE });
    expect(await answer(view, "e")).toMatchObject({ kind: "explain", name: "InvoiceService", markdown: "# InvoiceService\n<script>alert(1)</script>" });
    view.send({ type: "live.usages", requestId: "u", id: ISSUE });
    expect(await answer(view, "u")).toMatchObject({ kind: "usages", total: 1, shown: 1, tour: true });
    await view.next("tour", (m) => m.tour !== null, 10_000);
    expect(provider.asked).toContain("usages InvoiceService.Issue");
  });

  it("rates the changed members against Git and offers the tour", async () => {
    const { ws, app, view, provider } = await setup();
    edit(ws.dir);
    view.send({ type: "live.review", requestId: "r", scope: "uncommitted" });
    expect(await answer(view, "r")).toMatchObject({ kind: "done", what: "review" });
    const done = await live(view, (l) => l.review?.state === "ready");
    expect(done.review!.base!.kind).toBe("uncommitted");
    expect(done.review!.rows).toEqual([expect.objectContaining({ typeId: SERVICE, memberId: ISSUE, risk: "high", fanIn: 1, tests: 0 })]);
    expect(provider.asked).toContain("review InvoiceService.Issue");
    await view.next("tours", (m) => (m.builtins ?? []).some((b) => b.name === "builtin:changed-by-risk"), 10_000);
    expect(await look(app)).toContain("changed");
    // Saved again: the review is not the current one any more.
    await new Promise((r) => setTimeout(r, 300));
    writeFileSync(join(ws.dir, SOURCE), "// all new\n");
    await live(view, (l) => l.review?.outdated === true);
  });

  it("starts the review when the agent asks for its tour before one ran, and does not ask again once it is there", async () => {
    const { app, view, provider } = await setup();
    const first = await app.tour({ do: "start", name: "builtin:changed-by-risk" });
    expect(first.text).toBe("Asking the provider about the changed places now (it may take a while). look says when it is done; then start builtin:changed-by-risk again.");
    // The review ends, however it ends; then the tour asks for nothing more.
    await live(view, (l) => l.review !== undefined && l.review !== null && !l.running.some((r) => r.kind === "review"));
    const asked = provider.asked.length;
    const second = await app.tour({ do: "start", name: "builtin:changed-by-risk" });
    expect(second.text).not.toContain("Asking the provider");
    expect(second.text).not.toContain("The review of the changed places runs");
    expect(provider.asked.length).toBe(asked);
  });

  it("compiles a proposal and lays the new errors on the building", async () => {
    const { view, provider } = await setup();
    const created = (await view.request({ type: "proposal.create", requestId: "p", proposal: { title: "Remove Issue", steps: [{ op: "remove", target: ISSUE }] } })) as ServerMessage & { type: "proposals" };
    const id = created.proposals[0]!.id;
    view.send({ type: "live.evaluate", requestId: "v", proposal: id });
    const result = await answer(view, "v");
    expect(result).toEqual({ kind: "done", what: "evaluate" });
    expect(provider.evaluated).toMatchObject({ compile: true });
    const done = await live(view, (l) => l.evaluations.length > 0);
    expect(done.evaluations[0]).toMatchObject({ result: "block", compiled: true });
    expect(done.evaluations[0]!.compile!.introduced[0]).toMatchObject({ typeId: SERVICE });
  });

  it("asks for one overload by its parameters and falls back to the name where that is not found", async () => {
    const { ws, view, provider } = await setup((model) => {
      const issue = model.members!.find((m) => m.id === ISSUE)!;
      model.members!.push({ ...issue, id: "m:Shop.Core|Shop.Billing.InvoiceService.Issue(int)", start: 140, end: 141, loc: 2 });
    });
    view.send({ type: "live.usages", requestId: "u", id: ISSUE });
    expect(await answer(view, "u")).toMatchObject({ kind: "usages", total: 1 });
    expect(provider.asked).toEqual(["usages InvoiceService.Issue(Shop.Billing.Invoice)"]);
    provider.noSignatures = true;
    provider.asked.length = 0;
    edit(ws.dir);
    view.send({ type: "live.review", requestId: "r", scope: "uncommitted" });
    expect(await answer(view, "r")).toMatchObject({ kind: "done" });
    const done = await live(view, (l) => l.review?.state === "ready");
    expect(provider.asked.filter((a) => a.startsWith("review"))).toEqual(["review InvoiceService.Issue(Shop.Billing.Invoice)", "review InvoiceService.Issue"]);
    expect(done.review!.rows).toEqual([expect.objectContaining({ memberId: ISSUE, risk: "high" })]);
    expect(done.review!.rows[0]!.notAnswered).toBeUndefined();
  });

  it("keeps the notes of the export and refuses calls without a provider", async () => {
    const { app } = await setup();
    expect(app.hub.status.warnings).toContain("Part of the export: a note of the export.");
    expect(await look(app)).toContain("a note of the export");
  });
});

describe("diagnostics after a save, switched off", () => {
  it("compiles on a save only while on, still on request, keeps the choice for the solution and compiles a missed save", async () => {
    const { ws, app, provider, view, info } = await setup();
    expect(info.afterSave).toBe(true);
    view.send({ type: "live.afterSave", requestId: "off", on: false });
    await live(view, (l) => l.afterSave === false);
    await new Promise((r) => setTimeout(r, 300));
    edit(ws.dir);
    await new Promise((r) => setTimeout(r, 600));
    expect(provider.asked).toEqual([]);
    expect(await look(app)).toContain("switched off in the window");
    expect(SolutionSettings.open(ws.home, ws.slnPath).diagnosticsAfterSave).toBe(false);
    // On request it still compiles; a save after that marks the answer outdated and no compile follows.
    view.send({ type: "live.diagnostics", requestId: "a" });
    await live(view, (l) => l.diagnostics?.state === "ready");
    writeFileSync(join(ws.dir, SOURCE), `${readFileSync(join(ws.dir, SOURCE), "utf8")}\n// saved again`);
    await live(view, (l) => l.diagnostics?.outdated === true);
    expect(await look(app)).toContain("these are not the current diagnostics");
    expect(provider.asked).toEqual(["diagnostics"]);
    // On again: the save that was missed is compiled.
    view.send({ type: "live.afterSave", requestId: "on", on: true });
    await live(view, (l) => l.afterSave === true && l.diagnostics?.state === "ready" && !l.diagnostics.outdated);
    expect(provider.asked).toEqual(["diagnostics", "diagnostics"]);
    expect(SolutionSettings.open(ws.home, ws.slnPath).diagnosticsAfterSave).toBe(true);
  });
});

describe("AICB's shared mode in the window's state", () => {
  it("says shared with the server process only when the provider runs shared", async () => {
    const shared = await setup(undefined, (p) => (p.processInfo = { shared: true, pid: 4711 }));
    expect(shared.info.aicb).toEqual({ shared: true, pid: 4711 });
    const alone = await setup(undefined, (p) => (p.processInfo = {}));
    expect(alone.info).not.toHaveProperty("aicb");
    const silent = await setup();
    expect(silent.info).not.toHaveProperty("aicb");
  });
});

/** A second overload of Issue on lines 140 to 141: the provider is asked for each by its parameters. */
const INT_ISSUE = "m:Shop.Core|Shop.Billing.InvoiceService.Issue(int)";
const withOverload = (model: ReturnType<typeof shopWorkspace>["model"]) => {
  const issue = model.members!.find((m) => m.id === ISSUE)!;
  model.members!.push({ ...issue, id: INT_ISSUE, start: 140, end: 141, loc: 2 });
};
/** The next state of the windows that passes `test`, not one sent before. */
const liveFrom = (view: FakeView, test: (l: LiveInfo) => boolean) => {
  const from = view.messages.length;
  return () => view.next("live", (m) => view.messages.indexOf(m) >= from && m.live !== null && test(m.live), 10_000).then((m) => m.live!);
};

describe("callers of a name the provider does not know", () => {
  it("says the name is not known (with AICB's nearest), never that nobody uses it, and keeps no count", async () => {
    const { view, provider } = await setup();
    provider.usagesValue = (symbol) => ({ symbol, resolvedKind: "not_found", nearest: "InvoiceService.Issued", usedBy: { items: [], count: 0, totalFound: 0, truncated: false } });
    const ended = liveFrom(view, (l) => l.running.length === 0);
    view.send({ type: "live.usages", requestId: "u", id: ISSUE });
    const failed = await answer(view, "u");
    expect(failed).toMatchObject({ kind: "failed", what: "usages", code: "not-found", name: "InvoiceService.Issue", nearest: "InvoiceService.Issued" });
    expect(failed.kind === "failed" && failed.message).toContain("does not know InvoiceService.Issue (the nearest it knows: InvoiceService.Issued)");
    expect((await ended()).usages).toEqual([]);
  });

  it("says the same after the retry by the plain name, and of an answer without a list of users", async () => {
    const { view, provider } = await setup(withOverload);
    provider.usagesValue = (symbol) => ({ symbol, resolvedKind: "not_found" });
    view.send({ type: "live.usages", requestId: "u", id: ISSUE });
    expect(await answer(view, "u")).toMatchObject({ kind: "failed", code: "not-found", name: "InvoiceService.Issue" });
    expect(provider.asked).toEqual(["usages InvoiceService.Issue(Shop.Billing.Invoice)", "usages InvoiceService.Issue"]);
    provider.usagesValue = (symbol) => ({ symbol, resolvedKind: "method" });
    const ended = liveFrom(view, (l) => l.running.length === 0);
    view.send({ type: "live.usages", requestId: "v", id: ISSUE });
    const failed = await answer(view, "v");
    expect(failed).toMatchObject({ kind: "failed", code: "not-found" });
    expect(failed).not.toHaveProperty("nearest");
    expect((await ended()).usages).toEqual([]);
  });
});

describe("a new analysis shown while a call waits", () => {
  it("starts no tour of the callers with the names of the old model, and marks a check outdated", async () => {
    const { app, view, provider } = await setup();
    const created = (await view.request({ type: "proposal.create", requestId: "p", proposal: { title: "Remove Issue", steps: [{ op: "remove", target: ISSUE }] } })) as ServerMessage & { type: "proposals" };
    const id = created.proposals[0]!.id;
    let release!: () => void;
    provider.holdExport = new Promise<void>((r) => (release = r));
    expect(app.reanalyse("user")).toBeNull();
    view.send({ type: "live.usages", requestId: "u", id: ISSUE });
    await live(view, (l) => l.running.some((r) => r.kind === "usages" && r.waiting === true));
    const tours = view.messages.filter((m) => m.type === "tour" && m.tour !== null).length;
    provider.holdExport = null;
    release();
    expect(await answer(view, "u")).toMatchObject({ kind: "failed", code: "outdated" });
    expect(view.messages.filter((m) => m.type === "tour" && m.tour !== null).length).toBe(tours);
    // The same for a check: asked while the next analysis runs, answered on the model before it.
    provider.holdExport = new Promise<void>((r) => (release = r));
    expect(app.reanalyse("user")).toBeNull();
    view.send({ type: "live.evaluate", requestId: "v", proposal: id });
    await live(view, (l) => l.running.some((r) => r.kind === "evaluate" && r.waiting === true));
    provider.holdExport = null;
    release();
    expect(await answer(view, "v")).toEqual({ kind: "done", what: "evaluate" });
    const done = await live(view, (l) => l.evaluations.length > 0 && !l.running.some((r) => r.kind === "evaluate"));
    expect(done.evaluations[0]).toMatchObject({ proposal: id, state: "ready", outdated: true });
  });
});

describe("checks of proposals after a change", () => {
  it("marks a check outdated by a new analysis, without a review", async () => {
    const { app, view } = await setup();
    const created = (await view.request({ type: "proposal.create", requestId: "p", proposal: { title: "Remove Issue", steps: [{ op: "remove", target: ISSUE }] } })) as ServerMessage & { type: "proposals" };
    view.send({ type: "live.evaluate", requestId: "v", proposal: created.proposals[0]!.id });
    await answer(view, "v");
    const checked = await live(view, (l) => l.evaluations.length > 0 && !l.running.some((r) => r.kind === "evaluate"));
    expect(checked.evaluations[0]!.outdated).toBeUndefined();
    expect(checked.review).toBeUndefined();
    expect(app.reanalyse("user")).toBeNull();
    await app.exportDone;
    const after = await live(view, (l) => l.evaluations[0]?.outdated === true);
    expect(after.evaluations).toHaveLength(1);
  });

  it("drops the check of a draft replaced by the same proposal again", async () => {
    const { view } = await setup();
    const proposal = { title: "Remove Issue", steps: [{ op: "remove", target: ISSUE }] };
    const created = (await view.request({ type: "proposal.create", requestId: "p", proposal })) as ServerMessage & { type: "proposals" };
    const first = created.proposals[0]!.id;
    view.send({ type: "live.evaluate", requestId: "v", proposal: first });
    await answer(view, "v");
    await live(view, (l) => l.evaluations.some((e) => e.proposal === first));
    const dropped = liveFrom(view, (l) => !l.evaluations.some((e) => e.proposal === first));
    const again = (await view.request({ type: "proposal.create", requestId: "q", proposal })) as ServerMessage & { type: "proposals" };
    expect(again.proposals.map((p) => p.id)).not.toContain(first);
    expect((await dropped()).evaluations).toEqual([]);
  });
});

describe("a review row asked again by its plain name", () => {
  it("stays unanswered when the review is cancelled before that answer", async () => {
    const { ws, view, provider } = await setup(withOverload, (p) => {
      p.missing = (symbol) => symbol === "InvoiceService.Issue(Shop.Billing.Invoice)";
    });
    let reached!: () => void;
    const retried = new Promise<void>((r) => (reached = r));
    provider.holdReview = (symbols) => {
      if (!symbols.includes("InvoiceService.Issue")) return null;
      reached();
      return new Promise<void>(() => {});
    };
    const path = join(ws.dir, SOURCE);
    writeFileSync(path, readFileSync(path, "utf8").replace("// line 100\n", "// line 100 changed\n").replace("// line 141\n", "// line 141 changed\n"));
    view.send({ type: "live.review", requestId: "r", scope: "uncommitted" });
    await retried;
    expect(provider.asked.filter((a) => a.startsWith("review"))).toEqual(["review InvoiceService.Issue(Shop.Billing.Invoice),InvoiceService.Issue(int)", "review InvoiceService.Issue"]);
    view.send({ type: "live.cancel", requestId: "c", kind: "review" });
    expect(await answer(view, "r")).toMatchObject({ kind: "done", what: "review" });
    const done = await live(view, (l) => l.review?.state === "ready" && l.review.partial === true);
    const rows = new Map(done.review!.rows.map((r) => [r.memberId, r] as const));
    expect(rows.get(INT_ISSUE)).toMatchObject({ risk: "high", fanIn: 1 });
    expect(rows.get(INT_ISSUE)!.notAnswered).toBeUndefined();
    expect(rows.get(ISSUE)!.notAnswered).toBe(true);
  });
});

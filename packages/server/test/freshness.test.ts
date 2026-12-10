/**
 * Way 2 stays current: a real Git repository in a temp directory, the server
 * following it, a scripted provider. A saved change makes the analysis older than the code, `look` says so with what
 * comes next, and the server analyses again by itself after a quiet time or soon after a commit; one analysis at a
 * time, never stacked; a failed one is not repeated until something changes; a provider that found nothing new is
 * taken as current. On way 1 `look` names the call. While the analysis of `open` runs, the chronicle does not say
 * "nothing changed" about the model on disk.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExportModelInput, Model } from "@codecivitas/core";
import type { ExportOptions, ModelProvider, ProviderExportResult } from "@codecivitas/provider-aicb";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { pathKey, type SourceIndex } from "../src/construction.js";
import { FreshnessTracker } from "../src/freshness.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const lines = (n: number) => Array.from({ length: n }, (_, i) => `// line ${i + 1}`).join("\n") + "\n";

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" });
}

/** The shop with every source file of its model, in a repository with one commit; the home outside of it. */
function repository() {
  const ws = shopWorkspace();
  for (const t of ws.model.types) {
    for (const f of t.files) {
      const full = join(ws.dir, f.path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, lines(f.end + 10));
    }
  }
  writeFileSync(join(ws.dir, ".gitignore"), "shop.model.json\n.home/\nsecret.txt\n");
  git(ws.dir, "init", "-q");
  git(ws.dir, "add", "-A");
  git(ws.dir, "commit", "-q", "-m", "start");
  return ws;
}

type Script = (n: number, input: ExportModelInput, options: ExportOptions) => Promise<Partial<ProviderExportResult> | void>;

/** A provider that writes the shop's model with revision `r<n>` unless the script says otherwise; it counts its calls. */
class Provider implements ModelProvider {
  calls = 0;
  running = 0;
  most = 0;
  closed = false;
  constructor(
    private readonly model: Model,
    private readonly script: Script = async () => {},
  ) {}
  async exportModel(input: ExportModelInput, options: ExportOptions = {}): Promise<ProviderExportResult> {
    const n = ++this.calls;
    this.running++;
    this.most = Math.max(this.most, this.running);
    try {
      const extra = await this.script(n, input, options);
      if (!extra?.unchanged) {
        mkdirSync(dirname(input.outputPath), { recursive: true });
        writeFileSync(input.outputPath, JSON.stringify({ ...this.model, source: { ...this.model.source, revision: `r${n}`, analyzedAt: new Date().toISOString() } }));
      }
      return { outputPath: input.outputPath, schema: "codecivitas.model/0.1", counts: { projects: 4, types: this.model.types.length, members: 0, edges: 0 }, warnings: [], ...(extra ?? {}) };
    } finally {
      this.running--;
    }
  }
  async close(): Promise<void> {
    this.closed = true;
  }
}

async function until(test: () => boolean, what: string, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const FAST_SOURCES = { debounceMs: 20, maxDelayMs: 100, metaPollMs: 100 };

async function serve(ws: ReturnType<typeof repository>, provider: Provider | null, options: ServerOptions = {}) {
  const log: string[] = [];
  const app = new CodeCivitasServer({
    home: ws.home,
    openBrowser: false,
    pollMs: 30,
    lotWorker: false,
    compareWorker: false,
    chronicle: false,
    log: (l) => log.push(l),
    sources: FAST_SOURCES,
    ...(provider ? { modelProvider: async () => provider } : {}),
    ...options,
  });
  cleanup.push(() => app.close());
  return { app, log };
}

const revision = (app: CodeCivitasServer) => app.hub.modelStore?.model.source.revision;

/**
 * A saved change counted. Under load (the whole suite on three workers) the first look of the sources (a Git process
 * for the repository, then `git status` and `git diff`) and the watcher's event take far longer than alone, so the
 * sources are first followed, and the count then has a long bound. Polled every 20 ms: as quick as ever alone.
 */
async function counted(app: CodeCivitasServer, files = 1): Promise<void> {
  await until(() => app.sources?.withGit !== undefined && app.sources.info !== null, "the sources to be followed", 45_000);
  await until(() => (app.hub.status.freshness?.changedFiles ?? 0) === files, "the change to be counted", 45_000);
}
const INVOICE_CS = "src/Shop.Core/Billing/Invoice.cs";
const edit = (ws: { dir: string }, path = INVOICE_CS, n = 60) => writeFileSync(join(ws.dir, path), lines(n));

describe.skipIf(!hasGit)("way 2 stays current", { timeout: 120_000 }, () => {
  it("counts a saved change, says so in look and the status, and analyses again after a quiet time", async () => {
    const ws = repository();
    const provider = new Provider(ws.model);
    const { app } = await serve(ws, provider, { freshness: { quietMinMs: 600, quietMaxMs: 600 } });
    await app.open(ws.slnPath);
    await until(() => revision(app) === "r1", "the first analysis");
    await app.exportDone;
    expect(app.hub.status.freshness).toMatchObject({ changedFiles: 0, auto: true });

    edit(ws);
    await counted(app);
    expect(app.hub.status.freshness!.examples).toEqual([INVOICE_CS]);
    expect(app.hub.status.freshness!.dueAt).toBeGreaterThan(Date.now() - 50);
    const look = (await app.look()).text;
    expect(look).toContain(`The analysis is older than the code: 1 source file changed since it was made (`);
    expect(look).toContain(`e.g. ${INVOICE_CS}. The city, look and show do not have these changes yet. The next analysis starts by itself in`);

    // Nothing more saved: the quiet time ends and the server analyses again.
    await until(() => revision(app) === "r2", "the analysis after the quiet time");
    await app.exportDone;
    expect(provider.calls).toBe(2);
    await until(() => app.hub.status.freshness?.changedFiles === 0, "the new analysis to count as current");
    expect((await app.look()).text).not.toContain("older than the code");
  });

  it("analyses soon after a commit, long before the quiet time", async () => {
    const ws = repository();
    const provider = new Provider(ws.model);
    const { app, log } = await serve(ws, provider, { freshness: { quietMinMs: 60_000, quietMaxMs: 60_000, commitSettleMs: 100 } });
    await app.open(ws.slnPath);
    await until(() => revision(app) === "r1", "the first analysis");
    await app.exportDone;

    edit(ws);
    await counted(app);
    git(ws.dir, "commit", "-q", "-am", "work");
    const t0 = Date.now();
    await until(() => revision(app) === "r2", "the analysis after the commit");
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(log.some((l) => l.includes("analysing again (after a commit)"))).toBe(true);
    // After the commit the scaffolds go; the new analysis has the change, so nothing is older than the code.
    await until(() => app.hub.status.freshness?.changedFiles === 0, "the new analysis to count as current");

    // A commit that brings nothing new (the analysis has every change) starts no analysis.
    git(ws.dir, "commit", "-q", "--allow-empty", "-m", "nothing");
    await new Promise((r) => setTimeout(r, 600));
    expect(provider.calls).toBe(2);
  });

  it("runs one analysis at a time and never stacks one; what changed meanwhile plans the next", async () => {
    const ws = repository();
    let release: () => void = () => {};
    const provider = new Provider(ws.model, async (n) => {
      if (n === 2) await new Promise<void>((r) => (release = r));
    });
    const { app } = await serve(ws, provider, { freshness: { quietMinMs: 200, quietMaxMs: 200, commitSettleMs: 50 } });
    await app.open(ws.slnPath);
    await until(() => revision(app) === "r1", "the first analysis");
    await app.exportDone;

    edit(ws);
    await until(() => provider.calls === 2, "the second analysis to start");
    expect(app.hub.status.freshness?.running).toBe(true);
    expect((await app.look()).text).toContain("A new analysis is running (started ");
    // Changes and commits while it runs: no second export beside it, and none waiting on top of it.
    edit(ws, INVOICE_CS, 70);
    git(ws.dir, "commit", "-q", "-am", "during");
    edit(ws, "src/Shop.Core/Billing/IInvoiceStore.cs", 30);
    await new Promise((r) => setTimeout(r, 700));
    expect(provider.calls).toBe(2);
    // The window's button while it runs: kept, nothing beside it, and the answer says that it follows.
    const view = await FakeView.connect(app.url);
    cleanup.push(() => view.close());
    const kept = await view.request({ type: "reanalyze", requestId: "a" });
    expect(kept).toEqual({ type: "reanalyze.queued", requestId: "a", after: "analysis", message: "An analysis runs already; the solution is analysed again when it ends." });
    await new Promise((r) => setTimeout(r, 200));
    expect(provider.calls).toBe(2);

    release();
    // The one the button asked for starts as soon as the second is shown, so the third may follow within a poll.
    await until(() => revision(app) === "r2" || revision(app) === "r3", "the second analysis");
    // What changed after its start is newer than it, and the button asked: exactly one more analysis follows.
    await until(() => revision(app) === "r3", "the analysis of what changed meanwhile");
    await app.exportDone;
    await new Promise((r) => setTimeout(r, 500));
    expect(provider.calls).toBe(3);
    expect(provider.most).toBe(1);
  });

  it("keeps a new analysis asked for while one runs (layer rules, parts) and starts exactly one after it", async () => {
    const ws = repository();
    let release: () => void = () => {};
    const provider = new Provider(ws.model, async (n) => {
      if (n === 2) await new Promise<void>((r) => (release = r));
    });
    const { app, log } = await serve(ws, provider, { freshness: { quietMinMs: 60_000, quietMaxMs: 60_000 } });
    await app.open(ws.slnPath);
    await until(() => revision(app) === "r1", "the first analysis");
    await app.exportDone;

    expect(app.reanalyse("user")).toBeNull();
    await until(() => provider.calls === 2, "the second analysis to start");
    // Asked for again while it runs (a file the provider reads was written after its start): kept, and said so.
    expect(app.reanalyse("user")).toBe("An analysis runs already; the solution is analysed again when it ends.");
    expect(app.reanalyse("user")).toBe("An analysis runs already; the solution is analysed again when it ends.");
    await new Promise((r) => setTimeout(r, 200));
    expect(provider.calls).toBe(2);

    release();
    await until(() => revision(app) === "r3", "the analysis asked for meanwhile");
    await app.exportDone;
    await new Promise((r) => setTimeout(r, 300));
    expect(provider.calls).toBe(3);
    expect(provider.most).toBe(1);
    expect(log.some((l) => l.startsWith("a new analysis was asked for meanwhile"))).toBe(true);
  });

  it("keeps a new analysis asked for while the city is built and starts it once the city is shown", async () => {
    const ws = repository();
    const provider = new Provider(ws.model);
    const { app } = await serve(ws, provider, { lotWorker: true, buildWorker: 0, freshness: { quietMinMs: 60_000, quietMaxMs: 60_000 } });
    await app.open(ws.slnPath);
    await until(() => revision(app) === "r1", "the first analysis");
    await app.exportDone;
    await app.citySettled();

    // The next city is held before it is shown.
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const loader = (app as unknown as { loader: { watch: { path: string }; readyToShow(store: unknown, live: () => boolean): Promise<void> } }).loader;
    const own = loader.readyToShow.bind(loader);
    loader.readyToShow = async (store, live) => {
      await held;
      return own(store, live);
    };
    // A model file written by someone else: the watch builds its city.
    writeFileSync(loader.watch.path, JSON.stringify({ ...ws.model, source: { ...ws.model.source, revision: "outside" } }));
    await until(() => app.hub.status.state === "loading", "the city to be built");
    // The window's button while the city is built: kept, and the answer says that it follows once the city is shown.
    const view = await FakeView.connect(app.url);
    cleanup.push(() => view.close());
    expect(await view.request({ type: "reanalyze", requestId: "c" })).toEqual({
      type: "reanalyze.queued",
      requestId: "c",
      after: "city",
      message: "The city is still being built from the last analysis; the solution is analysed again once it is shown.",
    });
    expect(app.reanalyse("user")).toBe("The city is still being built from the last analysis; the solution is analysed again once it is shown.");
    await new Promise((r) => setTimeout(r, 100));
    expect(provider.calls).toBe(1);

    release();
    await until(() => revision(app) === "r2", "the analysis asked for while the city was built");
    await app.exportDone;
    expect(provider.calls).toBe(2);
  });

  it("names a failed analysis and does not repeat it until something changes", async () => {
    const ws = repository();
    const provider = new Provider(ws.model, async (n) => {
      if (n === 2) throw new Error("export_model failed: the solution could not be loaded");
    });
    const { app } = await serve(ws, provider, { freshness: { quietMinMs: 200, quietMaxMs: 200 } });
    await app.open(ws.slnPath);
    await until(() => revision(app) === "r1", "the first analysis");
    await app.exportDone;

    edit(ws);
    await until(() => provider.calls === 2, "the second analysis");
    await until(() => app.hub.status.freshness?.failed !== undefined, "the failure");
    expect(app.hub.status.state).toBe("ready");
    const look = (await app.look()).text;
    expect(look).toContain("The last new analysis failed: export_model failed: the solution could not be loaded. The city shows the analysis of ");
    expect(look).toContain("A new analysis starts by itself with the next change or commit");
    await new Promise((r) => setTimeout(r, 700));
    expect(provider.calls).toBe(2);

    // A new change: tried again, and this time it works.
    edit(ws, INVOICE_CS, 80);
    await until(() => revision(app) === "r3", "the analysis after the next change");
    await until(() => app.hub.status.freshness?.failed === undefined && app.hub.status.freshness?.changedFiles === 0, "the failure to clear");
  });

  it("takes an analysis the provider found unchanged as current, without loading the model again", async () => {
    const ws = repository();
    const provider = new Provider(ws.model, async (n) => (n === 2 ? { unchanged: true } : undefined));
    const { app, log } = await serve(ws, provider, { freshness: { quietMinMs: 200, quietMaxMs: 200 } });
    await app.open(ws.slnPath);
    await until(() => revision(app) === "r1", "the first analysis");
    await app.exportDone;
    const store = app.hub.modelStore;

    // Saved again without a change of its content (the provider says so): the time moved, the code did not.
    edit(ws, INVOICE_CS, 30);
    await until(() => provider.calls === 2, "the second analysis");
    await app.exportDone;
    await until(() => app.hub.status.freshness?.changedFiles === 0, "the analysis to count as current");
    expect(app.hub.modelStore).toBe(store);
    expect(log.some((l) => l.startsWith("analysis unchanged"))).toBe(true);
  });

  it("keeps the export of open running when the same solution is opened again", async () => {
    const ws = repository();
    let release: () => void = () => {};
    const provider = new Provider(ws.model, async (n) => {
      if (n === 1) await new Promise<void>((r) => (release = r));
    });
    const { app } = await serve(ws, provider);
    await app.open(ws.slnPath);
    await until(() => provider.calls === 1, "the first analysis to start");
    await app.open(ws.slnPath);
    expect(provider.calls).toBe(1);
    release();
    await until(() => revision(app) === "r1", "the first analysis");
    expect(provider.calls).toBe(1);
  });
});

describe.skipIf(!hasGit)("way 1: the agent analyses again", { timeout: 120_000 }, () => {
  it("says the analysis is older than the code and names the call; the window's button is refused", async () => {
    const ws = repository();
    const { app } = await serve(ws, null);
    // The agent's model, written before the code changed.
    const modelPath = app.modelPathFor(ws.slnPath);
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, JSON.stringify({ ...ws.model, source: { ...ws.model.source, analyzedAt: new Date(Date.now() + 1500).toISOString() } }));
    await app.open(ws.slnPath);
    await until(() => app.hub.status.state === "ready", "the model");
    await new Promise((r) => setTimeout(r, 1700));
    edit(ws);
    await counted(app);
    expect(app.hub.status.freshness).toMatchObject({ auto: false });
    expect(app.hub.status.freshness!.dueAt).toBeUndefined();
    const look = (await app.look()).text;
    expect(look).toContain("The analysis is older than the code: 1 source file changed since it was made");
    expect(look).toContain(`To analyse again: if your provider keeps its analysis in a session, refresh it first (AICB: refresh_session {"sessionId":${JSON.stringify(ws.slnPath)}}), then call export_model {"sessionId":${JSON.stringify(ws.slnPath)},"outputPath":${JSON.stringify(modelPath)},"include":["members","memberEdges","notes","usage","fingerprints","references","tests","summaries","semantics","cycles","returnsSemantic","attributes","refactorPriority","packageAudit","effects","lifecycle","injection","routes","layerRules","effectsVia"],"unlessRevision":${JSON.stringify(ws.model.source.revision)}}.`);

    const view = await FakeView.connect(app.url);
    cleanup.push(() => view.close());
    const refused = await view.request({ type: "reanalyze", requestId: "b" });
    expect(refused).toMatchObject({ code: "no-provider", message: "Only the agent can analyse this solution again: it calls export_model with its provider." });

    // A part turned on in the window goes into the named call, and look says the analysis lacks it; the
    // call then asks for more than the file carries, so it has no unlessRevision.
    view.send({ type: "exportParts", testedBy: true } as never);
    await until(() => app.agentAskedUnread, "the part to be kept");
    const asked = (await app.look()).text;
    expect(app.agentAskedUnread).toBe(false);
    expect(asked).toContain('"include":["members","memberEdges","notes","usage","fingerprints","references","tests","summaries","semantics","cycles","returnsSemantic","attributes","refactorPriority","packageAudit","effects","lifecycle","injection","routes","layerRules","effectsVia","testedBy"]}.');
    expect(asked).toContain("The user turned on tests per building in the window; the analysis shown lacks it. The call brings it too.");
    expect(asked).not.toContain("unlessRevision");
  });

  it("never says 'nothing changed' beside 'older than the code': the chronicle says what it compared", async () => {
    const ws = repository();
    const CHRONICLE = { delayMs: 0, seenWriteMs: 10, endWriteMs: 10 };
    const modelPath = join(ws.home, "models", "agent.model.json");
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, JSON.stringify({ ...ws.model, source: { ...ws.model.source, analyzedAt: new Date(Date.now() + 1500).toISOString() } }));
    // The last visit: the city as the agent's model drew it, seen by the user.
    const first = await serve(ws, null, { chronicle: CHRONICLE });
    await first.app.open(modelPath);
    await until(() => first.app.hub.status.state === "ready", "the model");
    const v = await FakeView.connect(first.app.url);
    await until(() => first.app.chronicle!.info()?.pending !== true && first.app.chronicle!.info() !== null, "the chronicle of the first visit");
    v.close();
    await first.app.close();
    await new Promise((r) => setTimeout(r, 1700));
    // The code changes; the agent has not exported again.
    edit(ws);
    const { app } = await serve(ws, null, { chronicle: CHRONICLE });
    await app.open(modelPath);
    await until(() => app.hub.status.state === "ready", "the model");
    await counted(app);
    const lines = (await app.openLines()).join("\n");
    expect(lines).toContain("The analysis is older than the code: 1 source file changed");
    expect(lines).not.toContain("nothing changed.");
    expect(lines).toMatch(/Since your last visit \([^)]+\): the analysis shown has not changed, but it is older than the code; what changed in the code it follows once the model is exported again \(the call above\)\./);
  });

  it("counts every file of the model saved after the analysis when it opens (a model older than the code)", async () => {
    const ws = repository();
    const { app } = await serve(ws, null);
    // The fixture's analysis is of 2026-11-25; every file of the repository is newer.
    await app.open(ws.modelPath);
    await until(() => app.hub.status.state === "ready", "the model");
    await until(() => (app.hub.status.freshness?.changedFiles ?? 0) > 0, "the files to be looked at");
    const files = new Set(ws.model.types.flatMap((t) => t.files.map((f) => f.path)));
    expect(app.hub.status.freshness!.changedFiles).toBe(files.size);
  });
});

describe("the chronicle while the analysis of open runs", { timeout: 60_000 }, () => {
  it("does not say 'nothing changed' about the model on disk; it says the news follows, and look tells it after", async () => {
    const ws = shopWorkspace();
    const CHRONICLE = { delayMs: 0, seenWriteMs: 10, endWriteMs: 10 };
    // The last visit: the model as it was, seen by the user (a window connected).
    const first = await serve(ws as ReturnType<typeof repository>, new Provider(ws.model), { chronicle: CHRONICLE, sources: false });
    await first.app.open(ws.slnPath);
    await until(() => revision(first.app) === "r1", "the first analysis");
    const v = await FakeView.connect(first.app.url);
    await until(() => first.app.chronicle!.info()?.pending !== true && first.app.chronicle!.info() !== null, "the chronicle of the first visit");
    v.close();
    await first.app.close();

    // Today: the model on disk is shown at once, and the new analysis (with a new type) takes a moment.
    let release: () => void = () => {};
    const grown = structuredClone(ws.model);
    grown.types.push({ ...structuredClone(grown.types[0]!), id: "t:Shop.Core|Shop.Billing.CreditNote", name: "CreditNote", qualifiedName: "Shop.Billing.CreditNote", files: [{ path: "src/Shop.Core/Billing/CreditNote.cs", start: 1, end: 30 }] });
    const provider = new Provider(grown, async () => {
      await new Promise<void>((r) => (release = r));
    });
    const { app } = await serve(ws as ReturnType<typeof repository>, provider, { chronicle: CHRONICLE, sources: false });
    const opened = await app.open(ws.slnPath);
    expect(opened.status.state).toBe("ready");
    const lines = await app.openLines();
    expect(lines.join("\n")).toMatch(/^Since your last visit \(\d{4}-\d\d-\d\d \d\d:\d\d\): a new analysis is running; what changed follows in codecivitas_look once it is done\.$/m);
    expect(lines.join("\n")).not.toContain("nothing changed");
    expect(app.chronicle!.info()).toMatchObject({ pending: true });
    expect(app.chronicle!.info()!.report).toBeUndefined();
    expect((await app.look()).text).toContain("a new analysis is running; what changed follows once it is done (look again then).");

    release();
    await until(() => app.hub.modelStore?.model.types.length === grown.types.length, "the new analysis");
    await app.exportDone;
    const look = (await app.look()).text;
    expect(look).toMatch(/Since your last visit \([^)]*\): 1 new/);
    expect(app.chronicle!.info()!.pending).toBeUndefined();
  });
});

describe("no Git, no sources, freshness off", () => {
  it("has no freshness without the sources followed, and none when it is switched off", async () => {
    const ws = shopWorkspace();
    const a = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, chronicle: false, lotWorker: false, compareWorker: false });
    cleanup.push(() => a.close());
    await a.open(ws.modelPath);
    expect(a.freshness).toBeNull();
    expect(a.hub.status.freshness).toBeUndefined();
    const b = new CodeCivitasServer({ home: ws.home, openBrowser: false, freshness: false, sources: FAST_SOURCES, chronicle: false, lotWorker: false, compareWorker: false });
    cleanup.push(() => b.close());
    await b.open(ws.modelPath);
    expect(b.freshness).toBeNull();
    expect((await b.look()).text).not.toContain("older than the code");
  });
});

describe("the tracker against a new analysis", () => {
  // A source index of a few files, as the source tracker builds it from a model.
  const indexOf = (...paths: string[]) => {
    const keys = new Map(paths.map((p) => [pathKey(p), p]));
    return { paths: keys, spans: new Map(paths.map((p) => [pathKey(p), []])), isSource: (p: string) => p.endsWith(".cs") } as unknown as SourceIndex;
  };

  it("drops a deletion seen late once the new analysis has no such file, and counts a future file time only once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-fresh-"));
    const old = (Date.now() - 3_600_000) / 1000;
    for (const p of ["A.cs", "New.cs", "Future.cs"]) writeFileSync(join(dir, p), "class X {}\n");
    utimesSync(join(dir, "A.cs"), old, old);
    utimesSync(join(dir, "New.cs"), old, old);
    const ahead = (Date.now() + 3_600_000) / 1000;
    utimesSync(join(dir, "Future.cs"), ahead, ahead);
    const t = new FreshnessTracker();
    cleanup.push(() => t.close());

    // The server starts after Gone.cs was renamed: the analysis on disk still has it, so it counts from its first sight.
    t.shown(indexOf("A.cs", "Gone.cs", "Future.cs"), dir, Date.now() - 60_000, true, true);
    await t.settled();
    expect(t.info()!.examples.sort()).toEqual(["Future.cs", "Gone.cs"]);
    // The export of open started before that sight and has New.cs instead of Gone.cs: Gone.cs is not missing from it.
    t.shown(indexOf("A.cs", "New.cs", "Future.cs"), dir, Date.now() - 1_000, true, true);
    await t.settled();
    expect(t.info()!.examples).not.toContain("Gone.cs");
    // A file time in the future counts from its first sight, so the next analysis has it.
    await new Promise((r) => setTimeout(r, 20));
    t.shown(indexOf("A.cs", "New.cs", "Future.cs"), dir, Date.now(), true, true);
    await t.settled();
    expect(t.info()!.changedFiles).toBe(0);
  });
});

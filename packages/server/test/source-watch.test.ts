/**
 * Buildings under construction end to end: a real Git repository in a temp directory, the server following it,
 * a headless view receiving `construction`, and `look`. Edits as editors make them: in place, through a temp file
 * and a rename (atomic save), with CRLF line ends, deletions, new files, files in bin/obj and outside the solution.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ConstructionInfo, ServerMessage } from "@codecivitas/core";
import { CodeCivitasServer, type ServerOptions } from "../src/app.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const INVOICE = "t:Shop.Core|Shop.Billing.Invoice";
const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const STORE = "t:Shop.Core|Shop.Billing.IInvoiceStore";
const STATE = "t:Shop.Core|Shop.Billing.InvoiceState";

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

const lines = (n: number, eol = "\n") => Array.from({ length: n }, (_, i) => `// line ${i + 1}`).join(eol) + eol;

/** The shop workspace with every source file of the model, `IInvoiceStore.cs` with CRLF line ends. */
function workspace() {
  const ws = shopWorkspace();
  for (const t of ws.model.types) {
    for (const f of t.files) {
      const full = join(ws.dir, f.path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, lines(f.end + 10, f.path.endsWith("IInvoiceStore.cs") ? "\r\n" : "\n"));
    }
  }
  // Model file and home stay out of the repository, as a user would keep them.
  writeFileSync(join(ws.dir, ".gitignore"), "shop.model.json\n.home/\nsecret.txt\n");
  return ws;
}

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" });
}

async function serve(ws: ReturnType<typeof workspace>, sources: ServerOptions["sources"] = {}) {
  const log: string[] = [];
  const app = new CodeCivitasServer({
    home: ws.home,
    openBrowser: false,
    pollMs: 30,
    log: (l) => log.push(l),
    sources: sources === false ? false : { debounceMs: 20, maxDelayMs: 100, metaPollMs: 100, ...sources },
  });
  cleanup.push(() => app.close());
  await app.open(ws.modelPath);
  const view = await FakeView.connect(app.url);
  cleanup.push(() => view.close());
  return { app, view, log };
}

type Construction = ServerMessage & { type: "construction" };

/** The next `construction` that passes the test, after `from` messages, with the time it took. */
async function waitFor(view: FakeView, test: (c: ConstructionInfo) => boolean, from = 0, timeoutMs = 15_000): Promise<{ info: ConstructionInfo; ms: number }> {
  const t0 = performance.now();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = view.messages.slice(from).find((m): m is Construction => m.type === "construction" && m.construction !== null && test(m.construction));
    if (found) return { info: found.construction!, ms: performance.now() - t0 };
    if (Date.now() > deadline) throw new Error(`no matching construction; last: ${JSON.stringify(view.messages.filter((m) => m.type === "construction").pop())}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

const ids = (c: ConstructionInfo) => c.types.map((t) => t.id).sort();

// Git and the file system answer slowly on a loaded machine: one test waits for several rounds.
describe.skipIf(!hasGit)("construction with Git", { timeout: 60_000 }, () => {
  it("follows edits from the file system until they are committed", async () => {
    const ws = workspace();
    git(ws.dir, "init", "-q");
    git(ws.dir, "add", "-A");
    git(ws.dir, "commit", "-q", "-m", "start");
    const { app, view } = await serve(ws);

    // Clean after the commit: the first message after the city says nothing is under construction.
    const first = await waitFor(view, () => true);
    expect(first.info).toMatchObject({ since: "commit", files: 0, types: [], newFiles: [] });
    const order = view.messages.map((m) => m.type);
    expect(order.indexOf("construction")).toBeGreaterThan(order.indexOf("city"));

    // An edit in place: one line of Invoice.cs (lines 3–40 of the model).
    let mark = view.messages.length;
    const invoice = join(ws.dir, "src/Shop.Core/Billing/Invoice.cs");
    const text = lines(50).replace("// line 20\n", "// line 20 changed\n");
    writeFileSync(invoice, text);
    const edit = await waitFor(view, (c) => c.types.length === 1, mark);
    expect(edit.info.types[0]).toMatchObject({ id: INVOICE, change: "modified", parts: [{ file: 0, change: "modified", lines: [[20, 20]] }] });
    expect(edit.ms).toBeLessThan(3000);

    // An atomic save: the editor writes a temp file and renames it over the original.
    mark = view.messages.length;
    const rates = join(ws.dir, "src/Shop.Core/Tax/RateProvider.cs");
    writeFileSync(`${rates}.tmp~`, lines(98).replace("// line 50\n", "// line 50 changed\n"));
    renameSync(`${rates}.tmp~`, rates);
    const atomic = await waitFor(view, (c) => c.types.some((t) => t.id === RATES), mark);
    expect(atomic.info.types.find((t) => t.id === RATES)!.parts[0]!.lines).toEqual([[50, 50]]);

    // CRLF stays CRLF: only the line that changed counts.
    mark = view.messages.length;
    writeFileSync(join(ws.dir, "src/Shop.Core/Billing/IInvoiceStore.cs"), lines(22, "\r\n").replace("// line 8\r\n", "// line 8 changed\r\n"));
    const crlf = await waitFor(view, (c) => c.types.some((t) => t.id === STORE), mark);
    expect(crlf.info.types.find((t) => t.id === STORE)!.parts[0]!.lines).toEqual([[8, 8]]);

    // A deleted file, a new file in a folder of the model, files in obj and outside the solution.
    mark = view.messages.length;
    rmSync(join(ws.dir, "src/Shop.Core/Billing/InvoiceState.cs"));
    writeFileSync(join(ws.dir, "src/Shop.Core/Billing/Refund.cs"), lines(5));
    mkdirSync(join(ws.dir, "src/Shop.Core/obj"), { recursive: true });
    writeFileSync(join(ws.dir, "src/Shop.Core/obj/Generated.cs"), lines(5));
    writeFileSync(join(ws.dir, "..", `outside-${Date.now()}.cs`), lines(5));
    const many = await waitFor(view, (c) => c.types.some((t) => t.id === STATE) && c.newFiles.length > 0, mark);
    expect(many.info.types.find((t) => t.id === STATE)).toMatchObject({ change: "deleted" });
    expect(many.info.newFiles.map((f) => f.path)).toEqual(["src/Shop.Core/Billing/Refund.cs"]);
    expect(many.info.newFiles[0]!.district).toBeDefined();
    expect(ids(many.info)).toEqual([INVOICE, STATE, STORE, RATES].sort());
    // Paths relative to the solution, never absolute.
    expect(JSON.stringify(many.info)).not.toContain(ws.dir.replace(/\\/g, "/"));
    expect(JSON.stringify(many.info)).not.toContain(ws.dir);

    const look = (await app.look()).text;
    expect(look).toContain("Under construction since the last commit: 4 types in 5 files (1 with deleted files); 1 new file not analysed yet.");
    expect(look).toContain("Invoice = t:Shop.Core|Shop.Billing.Invoice (modified, line 20");
    expect(look).toContain("New files, no type in the model yet: src/Shop.Core/Billing/Refund.cs (in Billing).");

    // Staged but not committed is still under construction; the commit ends it.
    git(ws.dir, "add", "-A");
    await new Promise((r) => setTimeout(r, 300));
    expect(ids(app.sources!.info!)).toEqual([INVOICE, STATE, STORE, RATES].sort());
    mark = view.messages.length;
    git(ws.dir, "commit", "-q", "-m", "work");
    const done = await waitFor(view, (c) => c.types.length === 0 && c.newFiles.length === 0, mark);
    expect(done.info.files).toBe(0);
    expect((await app.look()).text).not.toContain("Under construction");
  });

  it("a new analysis keeps what is not committed, and marks what it already has", async () => {
    const ws = workspace();
    git(ws.dir, "init", "-q");
    git(ws.dir, "add", "-A");
    git(ws.dir, "commit", "-q", "-m", "start");
    const { view } = await serve(ws);
    await waitFor(view, () => true);
    let mark = view.messages.length;
    writeFileSync(join(ws.dir, "src/Shop.Core/Billing/Invoice.cs"), lines(50).replace("// line 30\n", "// line 30 changed\n"));
    const before = await waitFor(view, (c) => c.types.length === 1, mark);
    expect(before.info.types[0]!.analysed).toBeUndefined();
    // The next analysis: the model file is written again after the edit.
    await new Promise((r) => setTimeout(r, 30));
    mark = view.messages.length;
    writeFileSync(ws.modelPath, JSON.stringify({ ...ws.model, source: { ...ws.model.source, analyzedAt: new Date().toISOString() } }));
    const after = await waitFor(view, (c) => c.types.length === 1 && c.types[0]!.analysed === true, mark);
    expect(after.info.types[0]).toMatchObject({ id: INVOICE, change: "modified", parts: [{ lines: [[30, 30]] }] });
  });

  it("many files at once (a branch switch) ask Git once for the whole directory", async () => {
    const ws = workspace();
    const folder = join(ws.dir, "src/Shop.Core/Billing/Many");
    mkdirSync(folder, { recursive: true });
    for (let k = 0; k < 400; k++) writeFileSync(join(folder, `F${k}.cs`), lines(10));
    git(ws.dir, "init", "-q");
    git(ws.dir, "add", "-A");
    git(ws.dir, "commit", "-q", "-m", "start");
    const { app, view } = await serve(ws);
    await waitFor(view, () => true);
    const mark = view.messages.length;
    for (let k = 0; k < 400; k++) writeFileSync(join(folder, `F${k}.cs`), lines(11));
    // None of them has a type in the model: they are new files only if untracked, so nothing is under construction,
    // but the files count; the city is not flooded with messages either.
    const t0 = performance.now();
    const all = await waitFor(view, (c) => c.files === 400, mark, 8000);
    expect(all.info.newFiles).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(6000);
    const sent = view.messages.slice(mark).filter((m) => m.type === "construction").length;
    expect(sent).toBeLessThan(15);
    expect(app.sources!.withGit).toBe(true);
  });
});

describe("construction without Git", () => {
  it("counts changes since the model was loaded, by file time", async () => {
    const ws = workspace();
    const { app, view } = await serve(ws, { git: false });
    const first = await waitFor(view, () => true);
    expect(first.info).toMatchObject({ since: "load", files: 0, types: [] });
    expect(first.info.baseline).toBeGreaterThan(0);
    const mark = view.messages.length;
    writeFileSync(join(ws.dir, "src/Shop.Core/Billing/Invoice.cs"), lines(51));
    rmSync(join(ws.dir, "src/Shop.Core/Billing/InvoiceState.cs"));
    const edit = await waitFor(view, (c) => c.types.length === 2, mark);
    expect(edit.info.types.find((t) => t.id === INVOICE)).toMatchObject({ change: "modified", parts: [{ file: 0, change: "modified" }] });
    expect(edit.info.types.find((t) => t.id === STATE)).toMatchObject({ change: "deleted" });
    expect((await app.look()).text).toContain("Under construction since the model was loaded (no Git repository, by file time): 2 types in 2 files");
  });

  it("a missing Git binary does not stop the server", async () => {
    const ws = workspace();
    const { app, view, log } = await serve(ws, { git: "codecivitas-no-such-git" });
    const first = await waitFor(view, () => true);
    expect(first.info.since).toBe("load");
    expect(log.some((l) => l.includes("by file time"))).toBe(true);
    expect(app.sources!.withGit).toBe(false);
  });

  it("can be switched off", async () => {
    const ws = workspace();
    const { app, view } = await serve(ws, false);
    await view.next("city");
    expect(app.sources).toBeNull();
    expect(view.messages.some((m) => m.type === "construction")).toBe(false);
  });
});

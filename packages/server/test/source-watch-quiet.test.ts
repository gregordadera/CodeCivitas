/**
 * The source watcher at scale: a folder whose content changed asks for nothing beyond the file
 * that changed (before, every file written anywhere in the solution directory, the model file of the next analysis
 * among them, asked for every file of the model, which held the server for 5 s at 100,000 types). Folders that come or
 * go as a whole are still followed, now read asynchronously. Without Git, so the file system alone decides.
 */
import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ConstructionInfo, ServerMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const RATES = "t:Shop.Core|Shop.Tax.RateProvider<TRegion>";
const CONTROLLER = "t:Shop.Web|Shop.Web.Controllers.InvoiceController";
const PROGRAM = "t:Shop.Web|Shop.Web.Program";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const lines = (n: number) => Array.from({ length: n }, (_, i) => `// line ${i + 1}`).join("\n") + "\n";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function workspace() {
  const ws = shopWorkspace();
  for (const t of ws.model.types) {
    for (const f of t.files) {
      const full = join(ws.dir, f.path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, lines(f.end + 10));
    }
  }
  return ws;
}

async function serve(ws: ReturnType<typeof workspace>) {
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30, sources: { git: false, debounceMs: 20, maxDelayMs: 100 } });
  cleanup.push(() => app.close());
  await app.open(ws.modelPath);
  const view = await FakeView.connect(app.url);
  cleanup.push(() => view.close());
  return { app, view };
}

type Construction = ServerMessage & { type: "construction" };

async function waitFor(view: FakeView, test: (c: ConstructionInfo) => boolean, from = 0, timeoutMs = 15_000): Promise<ConstructionInfo> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = view.messages.slice(from).find((m): m is Construction => m.type === "construction" && m.construction !== null && test(m.construction));
    if (found) return found.construction!;
    if (Date.now() > deadline) throw new Error(`no matching construction; last: ${JSON.stringify(view.messages.filter((m) => m.type === "construction").pop())}`);
    await sleep(10);
  }
}

describe("the source watcher without Git, at scale", { timeout: 60_000 }, () => {
  it("a file written into a folder of the sources (not a source) asks for nothing; a source in it only for itself", async () => {
    const ws = workspace();
    const { app, view } = await serve(ws);
    await waitFor(view, () => true);
    // Written into folders the model has files in, and into new ones: a folder that only changed is no event.
    writeFileSync(join(ws.dir, "src/Shop.Core/Billing/notes.txt"), "a note");
    writeFileSync(join(ws.dir, "src/Shop.Core/Tax/big.model.json"), "{}");
    mkdirSync(join(ws.dir, "out/logs"), { recursive: true });
    writeFileSync(join(ws.dir, "out/logs/run.log"), "log");
    await sleep(500);
    await app.sources!.settled();
    expect(app.sources!.lastBatch?.full ?? false).toBe(false);
    // A source file in such a folder is asked for alone.
    const mark = view.messages.length;
    writeFileSync(join(ws.dir, "src/Shop.Core/Tax/RateProvider.cs"), lines(40));
    const info = await waitFor(view, (c) => c.types.some((t) => t.id === RATES), mark);
    expect(info.types.map((t) => t.id)).toEqual([RATES]);
    expect(app.sources!.lastBatch).toMatchObject({ full: false, paths: 1 });
  });

  it("a folder of the model moved away counts its types as deleted, a folder that came counts its new sources", async () => {
    const ws = workspace();
    const { app, view } = await serve(ws);
    await waitFor(view, () => true);
    const mark = view.messages.length;
    // A folder above the files (src/Shop.Web holds Program.cs and the folder Controllers), moved out as a whole.
    renameSync(join(ws.dir, "src/Shop.Web"), join(mkdtempSync(join(tmpdir(), "codecivitas-away-")), "Shop.Web"));
    const gone = await waitFor(view, (c) => c.types.length === 2, mark);
    expect(gone.types.map((t) => [t.id, t.change]).sort()).toEqual([
      [CONTROLLER, "deleted"],
      [PROGRAM, "deleted"],
    ]);
    // A folder made elsewhere, with a source written now, moved in.
    const made = join(mkdtempSync(join(tmpdir(), "codecivitas-new-")), "Reports");
    mkdirSync(join(made, "Pdf"), { recursive: true });
    writeFileSync(join(made, "Pdf", "ReportWriter.cs"), lines(20));
    const mark2 = view.messages.length;
    renameSync(made, join(ws.dir, "src/Shop.Core/Reports"));
    const came = await waitFor(view, (c) => c.newFiles.length > 0, mark2);
    expect(came.newFiles.map((f) => f.path)).toEqual(["src/Shop.Core/Reports/Pdf/ReportWriter.cs"]);
    expect(came.types).toHaveLength(2);
    expect((await app.look()).text).toContain("Under construction since the model was loaded");
  });
});

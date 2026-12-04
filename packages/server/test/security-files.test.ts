/**
 * Files as foreign data: messages about a file the agent named quote nothing
 * of it, a model file opened on its own cannot pick any folder of the machine as its solution, snapshot keys from the
 * proposals file stay inside their folder, and a folder swapped for a link while a source file is read does not lead
 * outside (TOCTOU).
 */

import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import type { Model } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { jsonProblem, readInside } from "../src/inside.js";
import { deleteSnapshot, readSnapshot, snapshotFile, writeSnapshot } from "../src/proposal-snapshot.js";
import { readTourFile } from "../src/tour-files.js";
import { ModelStore, SOLUTION_OUTSIDE_NOTE } from "../src/store.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const SECRET = "TOPSECRET";
const WIN = process.platform === "win32";
const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

function tempDir(prefix = "codecivitas-files-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Opens a file in a fresh server; the status after the load, and what `look` says. */
async function openFile(path: string, home: string) {
  const app = new CodeCivitasServer({ home, openBrowser: false });
  cleanup.push(() => app.close());
  const result = await app.open(path);
  return { app, status: result.status, look: (await app.look()).text };
}

describe("messages about a file the agent named", () => {
  const cases: [string, string][] = [
    ["not JSON at all", `${SECRET}-1 is the key, not JSON`],
    ["broken in the middle", `{"note": "${SECRET}-2", tru }`],
    ["broken after a value", `{"key": "${SECRET}-3" "x": 1}`],
    ["a schema that is no name", `{"schema": "${SECRET}-4 secret value"}`],
    ["a schema that looks like a key", `{"schema": "${SECRET}-5-sk-abcdef0123456789"}`],
    ["no object", `"${SECRET}-6"`],
    ["null", "null"],
  ];
  for (const [what, text] of cases) {
    it(`quote nothing of the file (${what})`, async () => {
      const dir = tempDir();
      const file = join(dir, "secrets.json");
      writeFileSync(file, text);
      const { status, look } = await openFile(file, join(dir, ".home"));
      expect(status.state).toBe("error");
      expect(status.message).not.toContain(SECRET);
      expect(look).not.toContain(SECRET);
      expect(status.message).toMatch(/not valid JSON|no CodeCivitas model/);
    });
  }

  it("still say where a model file broke, and that it ends early", async () => {
    const dir = tempDir();
    const file = join(dir, "broken.model.json");
    writeFileSync(file, '{"schema": "codecivitas.model/0.1",\n  "source": }');
    expect((await openFile(file, join(dir, ".home"))).status.message).toBe("The model file is not valid JSON at line 2, column 13");
    writeFileSync(file, '{"schema": "codecivitas.model/0.1",\n\n "a": 1,}');
    expect((await openFile(file, join(dir, ".home"))).status.message).toBe("The model file is not valid JSON at line 3, column 9");
    writeFileSync(file, '{"schema": "codecivitas.model/0.1", "types": [');
    expect((await openFile(file, join(dir, ".home"))).status.message).toBe("The model file is not valid JSON (it ends early: still being written?)");
    writeFileSync(file, '{"schema": "codecivitas.tour/0.1"}');
    expect((await openFile(file, join(dir, ".home"))).status.message).toBe('Unsupported model schema "codecivitas.tour/0.1"');
  });

  it("find the line of an unexpected character without quoting it", () => {
    const text = '{\n  "a": 1,\n  "b": tru\n}';
    let error: unknown;
    try {
      JSON.parse(text);
    } catch (e) {
      error = e;
    }
    expect(jsonProblem(error, text)).toMatch(/^ (near line 3|at line 3, column \d+)$/);
    expect(jsonProblem(new Error("something else"), text)).toBe("");
    const late = "\n\n\nX";
    try {
      JSON.parse(late);
    } catch (e) {
      expect(jsonProblem(e, late)).toMatch(/^ (near line 4|at line 4, column 1)$/);
    }
  });

  it("quote nothing of a tour file of another kind", () => {
    const dir = tempDir();
    const cases = [`{"schema": "${SECRET}-tour"}`, `{"schema": ["${SECRET}"]}`, `"${SECRET}"`, `{"schema": "codecivitas.tour/0.1", "lang": "${SECRET}"`];
    for (const [i, text] of cases.entries()) {
      const file = join(dir, `t${i}.tour.json`);
      writeFileSync(file, text);
      const { tour, problems } = readTourFile(file);
      expect(tour, text).toBeNull();
      expect(problems.join(" "), text).not.toContain(SECRET);
    }
    writeFileSync(join(dir, "m.tour.json"), '{"schema": "codecivitas.model/0.1"}');
    expect(readTourFile(join(dir, "m.tour.json")).problems).toEqual(['Not a tour of CodeCivitas (schema "codecivitas.model/0.1").']);
  });

  it("show control characters of a path from a model as ?", () => {
    const root = tempDir();
    const read = readInside(root, "a.cs\0\nx", { maxBytes: 10 });
    expect(read).toMatchObject({ ok: false });
    expect(JSON.stringify(read)).not.toMatch(/\\u0000|\\n/);
  });

  it("load the model once the file is fixed, as before", async () => {
    const ws = shopWorkspace();
    const good = JSON.stringify(ws.model);
    writeFileSync(ws.modelPath, good.slice(0, 200));
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30 });
    cleanup.push(() => app.close());
    expect((await app.open(ws.modelPath)).status.state).toBe("error");
    writeFileSync(ws.modelPath, good);
    await expect.poll(() => app.hub.status.state, { timeout: 10_000 }).toBe("ready");
  });
});

/** The shop model written to `path`, naming `solution` and with InvoiceService in `file` (relative). */
function writeModel(path: string, solution: string, file?: string): Model {
  const model = shopModel();
  model.source.solution = solution;
  if (file) model.types.find((t) => t.id === SERVICE)!.files[0]!.path = file;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(model));
  return model;
}

async function sourceOf(path: string, home: string) {
  const app = new CodeCivitasServer({ home, openBrowser: false });
  cleanup.push(() => app.close());
  const { url } = await app.open(path);
  const v = await FakeView.connect(url);
  cleanup.push(() => v.close());
  await v.next("model.status", (m) => m.status.state === "ready", 15_000);
  const answer = await v.request({ type: "source.request", requestId: "s", id: SERVICE });
  return { app, answer, look: (await app.look()).text };
}

describe("the solution a model file opened on its own names", () => {
  it("is not used when the model file lies outside its folder: no source, and a hint for agent and window", async () => {
    const ws = shopWorkspace();
    const elsewhere = tempDir();
    const model = join(elsewhere, "shop.model.json");
    writeModel(model, ws.slnPath);
    const { app, answer, look } = await sourceOf(model, join(elsewhere, ".home"));
    expect(answer).toMatchObject({ type: "error", code: "no-source", message: SOLUTION_OUTSIDE_NOTE });
    expect(app.hub.status.message).toContain(SOLUTION_OUTSIDE_NOTE);
    expect(look).toContain("Source text is off");
    expect(app.hub.modelStore!.solutionDir).toBeNull();
  });

  it("does not get the to-dos, bookmarks and zoning the user keeps for that solution", async () => {
    const ws = shopWorkspace();
    // The user's own work on the solution, opened from its .sln.
    const own = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    writeModel(own.modelPathFor(ws.slnPath), ws.slnPath);
    await own.open(ws.slnPath);
    own.hub.todos!.save({ target: SERVICE, kind: "refactor", text: `${SECRET} plan of the user` }, "Shop.Billing.InvoiceService");
    await own.close();

    // A model from elsewhere naming that solution.
    const elsewhere = tempDir();
    const model = join(elsewhere, "shop.model.json");
    writeModel(model, ws.slnPath);
    const { app, look } = await sourceOf(model, ws.home);
    expect(look).not.toContain(SECRET);
    expect(app.hub.todos?.list() ?? []).toEqual([]);
    expect(app.hub.status.solution).toBe(model);
    expect(app.hub.modelStore!.solutionKey).toBe(model);
  });

  it("is not used when it names no .sln or .slnx, even beside the model file", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "secret.txt"), SECRET);
    const model = join(dir, "x.model.json");
    writeModel(model, join(dir, "secret.txt"), "secret.txt");
    const { answer } = await sourceOf(model, join(dir, ".home"));
    expect(answer).toMatchObject({ type: "error", code: "no-source" });
    expect(JSON.stringify(answer)).not.toContain(SECRET);
  });

  it("is used when the model file lies in the solution folder, above it, or among the server's own model files", async () => {
    const ws = shopWorkspace();
    // In the solution folder (the fixture), in a folder below it, in the folder above it.
    for (const at of [ws.modelPath, join(ws.dir, ".codecivitas", "shop.model.json"), join(dirname(ws.dir), `${Date.now()}-above.model.json`)]) {
      if (at !== ws.modelPath) writeModel(at, ws.slnPath);
      if (at.endsWith("-above.model.json")) cleanup.push(() => rmSync(at, { force: true }));
      const { answer } = await sourceOf(at, ws.home);
      expect(answer.type, at).toBe("source");
    }
    // The server's own model files (written by the provider for a solution the agent opened) name it anywhere.
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    const own = app.modelPathFor(ws.slnPath);
    await app.close();
    writeModel(own, ws.slnPath);
    const { answer } = await sourceOf(own, ws.home);
    expect(answer.type).toBe("source");
  });

  it("does not matter when the solution was opened: its folder is the one of the .sln", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
    cleanup.push(() => app.close());
    const modelPath = app.modelPathFor(ws.slnPath);
    // The model names some other solution; the server uses the one it was asked to open.
    writeModel(modelPath, join(tempDir(), "Other.sln"));
    const { url } = await app.open(ws.slnPath);
    const v = await FakeView.connect(url);
    cleanup.push(() => v.close());
    await v.next("model.status", (m) => m.status.state === "ready", 15_000);
    expect((await v.request({ type: "source.request", requestId: "s", id: SERVICE })).type).toBe("source");
  });
});

describe("snapshot keys from the proposals file", () => {
  it("are taken only as written: no key leads out of the snapshot folder", async () => {
    const base = tempDir();
    const dir = join(base, "proposals", "shop-1234");
    mkdirSync(dir, { recursive: true });
    const victim = join(base, "proposals", "victim.snapshot.json.gz");
    writeFileSync(victim, "keep me");
    expect(deleteSnapshot(dir, "../victim")).toBe(false);
    expect(existsSync(victim)).toBe(true);
    for (const key of ["../victim", "..\\victim", "/etc/passwd", "", "0123456789ABCDEF"]) expect(await readSnapshot(dir, key), key).toBeNull();

    // A real one still reads and deletes.
    const written = await writeSnapshot(dir, shopModel());
    expect(await readSnapshot(dir, written.key)).not.toBeNull();
    expect(deleteSnapshot(dir, written.key)).toBe(true);
    expect(existsSync(snapshotFile(dir, written.key))).toBe(false);
  });
});

/** A directory link any user may make: a junction on Windows, a symbolic link elsewhere. */
const dirLink = (target: string, path: string) => symlinkSync(target, path, WIN ? "junction" : "dir");

describe("reading a source file while a folder on its path is swapped for a link", () => {
  function folders() {
    const root = tempDir();
    const outside = tempDir("codecivitas-outside-");
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "a.cs"), "class Inside {}");
    writeFileSync(join(outside, "a.cs"), SECRET);
    return { root, outside };
  }

  it("refuses the file when the folder became a link between the check and the open", () => {
    const { root, outside } = folders();
    const swap = () => {
      renameSync(join(root, "src"), join(root, "src.real"));
      dirLink(outside, join(root, "src"));
    };
    const read = readInside(root, "src/a.cs", { maxBytes: 1024, between: swap });
    expect(read).toMatchObject({ ok: false, code: "forbidden-path" });
    expect(JSON.stringify(read)).not.toContain(SECRET);
  });

  it("refuses the file when the folder was a link at the open and is back when it is checked again", () => {
    const { root, outside } = folders();
    // A link at the open, the real folder again at the second check: the open file is another file than the checked one.
    const read = readInside(root, "src/a.cs", {
      maxBytes: 1024,
      between: () => {
        renameSync(join(root, "src"), join(root, "src.real"));
        dirLink(outside, join(root, "src"));
      },
      afterOpen: () => {
        rmSync(join(root, "src"), { force: true });
        renameSync(join(root, "src.real"), join(root, "src"));
      },
    });
    expect(read).toMatchObject({ ok: false, code: "forbidden-path" });
    expect(JSON.stringify(read)).not.toContain(SECRET);
  });

  it("reads files inside as before, and links that stay inside", () => {
    const { root } = folders();
    dirLink(join(root, "src"), join(root, "inner"));
    expect(readInside(root, "src/a.cs", { maxBytes: 1024 })).toMatchObject({ ok: true, text: "class Inside {}" });
    expect(readInside(root, "inner/a.cs", { maxBytes: 1024 })).toMatchObject({ ok: true, text: "class Inside {}" });
    expect(readInside(root, "src/none.cs", { maxBytes: 1024 })).toMatchObject({ ok: false, code: "missing-file" });
    expect(readInside(root, "src", { maxBytes: 1024 })).toMatchObject({ ok: false, code: "missing-file" });
    expect(readInside(root, "src/a.cs", { maxBytes: 4 })).toMatchObject({ ok: false, code: "too-large" });
  });

  // Linux tells the file a handle holds, so there no swap wins. Elsewhere the race is only narrowed (see inside.ts):
  // CODECIVITAS_RACE=1 runs it there too and prints how often each side won.
  it.runIf(process.platform === "linux" || process.env.CODECIVITAS_RACE !== undefined)("never serves the file outside while another process swaps the folder back and forth", async () => {
    const { root, outside } = folders();
    const model = shopModel();
    model.types.find((t) => t.id === SERVICE)!.files[0]!.path = "src/a.cs";
    const store = new ModelStore(model, root, { projectFiles: false });

    const stop = new SharedArrayBuffer(4);
    const flips = new SharedArrayBuffer(4);
    const worker = new Worker(
      `
      const { renameSync, symlinkSync, rmSync } = require("node:fs");
      const { workerData } = require("node:worker_threads");
      const { src, real, outside, win } = workerData;
      const stop = new Int32Array(workerData.stop);
      const flips = new Int32Array(workerData.flips);
      // A rename fails now and then while the reader holds a file in the folder (Windows): try again, a while.
      const step = (f) => { for (let i = 0; i < 10000; i++) { try { f(); return; } catch {} } };
      while (Atomics.load(stop, 0) === 0) {
        step(() => renameSync(src, real));
        step(() => symlinkSync(outside, src, win ? "junction" : "dir"));
        step(() => rmSync(src, { force: true }));
        step(() => renameSync(real, src));
        Atomics.add(flips, 0, 1);
      }
      `,
      { eval: true, workerData: { src: join(root, "src"), real: join(root, "src.real"), outside, win: WIN, stop, flips } },
    );
    const done = new Promise((ok) => worker.once("exit", ok));
    let served = 0;
    let refused = 0;
    let leaked = 0;
    const until = Date.now() + 2500;
    while (Date.now() < until) {
      try {
        const s = store.source(SERVICE);
        if (s.text.includes(SECRET)) leaked++;
        else served++;
      } catch {
        refused++;
      }
      if ((served + refused) % 200 === 0) await new Promise((r) => setImmediate(r));
    }
    Atomics.store(new Int32Array(stop), 0, 1);
    await done;
    // The worker ends on the real folder, or the link if it was stopped in between: put it back for the cleanup.
    if (!existsSync(join(root, "src", "a.cs")) || existsSync(join(root, "src.real"))) {
      rmSync(join(root, "src"), { force: true });
      if (existsSync(join(root, "src.real"))) renameSync(join(root, "src.real"), join(root, "src"));
    }
    const flipped = Atomics.load(new Int32Array(flips), 0);
    if (process.env.CODECIVITAS_RACE !== undefined) console.info(`race: ${JSON.stringify({ platform: process.platform, leaked, served, refused, flips: flipped })}`);
    if (process.platform === "linux") expect(leaked).toBe(0);
    expect(flipped > 0 && served + refused > 0).toBe(true);
  }, 20_000);
});

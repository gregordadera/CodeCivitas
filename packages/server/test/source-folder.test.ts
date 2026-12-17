/**
 * A model file opened with the folder its paths start from (`open(path, { sourceDir })`, `codecivitas <model> --source
 * <folder>`): a model of another language shows its source text, the folder comes from the call alone, and nothing
 * outside it is read.
 */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { languageOfPath, type ServerMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { SOURCE_FOLDER_UNKNOWN } from "../src/store.js";
import { FakeView, shopModel, shopWorkspace } from "./fixtures.js";

const SECRET = "TOPSECRET";
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-source-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** One type per file of the project, each with one member on lines 4 to 6. */
const FILES = ["src/cart.ts", "src/Cart.view.tsx", "lib/legacy.js", "config/build.cjs"];
const typeId = (path: string) => `t:shop|${path}#Part`;
const memberId = (path: string) => `m:shop|${path}#Part.run`;

/** A project folder in TypeScript and JavaScript, and its model somewhere else, which names the folder only. */
function project(extra: { path: string }[] = [], solution = "shop") {
  const base = tempDir();
  const root = join(base, "shop");
  for (const path of FILES) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), [`// ${path}`, "", "export class Part {", "  run() {", `    return "${path}";`, "  }", "}", ""].join("\n"));
  }
  writeFileSync(join(root, "package.json"), '{ "name": "shop" }');
  const paths = [...FILES, ...extra.map((e) => e.path)];
  const model = {
    schema: "codecivitas.model/0.1",
    source: { provider: "example", solution },
    projects: [{ id: "p:shop", name: "shop", path: "package.json", folder: null, isTest: false, analyzed: true, language: "typescript" }],
    types: paths.map((path) => ({
      id: typeId(path),
      project: "p:shop",
      ns: "",
      name: "Part",
      qualifiedName: `${path}#Part`,
      kind: "class",
      access: "public",
      outer: null,
      generated: false,
      files: [{ path, start: 3, end: 7 }],
      metrics: { loc: 5, members: 1 },
    })),
    members: paths.map((path) => ({ id: memberId(path), type: typeId(path), name: "run", kind: "method", access: "public", file: 0, start: 4, end: 6, loc: 3, complexity: 1, signature: "run()" })),
    edges: [],
  };
  const file = join(base, "models", "shop.model.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(model));
  return { base, root, file, model, home: join(base, "home") };
}

async function opened(file: string, home: string, sourceDir?: string, options: Record<string, unknown> = {}) {
  const app = new CodeCivitasServer({ home, openBrowser: false, pollMs: 30, ...options });
  cleanup.push(() => app.close());
  const { url } = await app.open(file, sourceDir === undefined ? {} : { sourceDir });
  const v = await FakeView.connect(url);
  cleanup.push(() => v.close());
  await v.next("model.status", (m) => m.status.state === "ready", 15_000);
  let n = 0;
  const source = (id: string) => v.request({ type: "source.request", requestId: `s${++n}`, id }) as Promise<ServerMessage>;
  return { app, v, source };
}

describe("a model file opened with its source folder", () => {
  for (const [how, options] of [["", {}], [" (a large model, built in the model worker)", { buildWorker: 0 }]] as const) {
    it(`shows the text of every type and member, whatever the language${how}`, { timeout: 60_000 }, async () => {
      const p = project();
      const { app, source } = await opened(p.file, p.home, p.root, options);
      for (const path of FILES) {
        const type = await source(typeId(path));
        expect(type, path).toMatchObject({ type: "source", source: { path, type: typeId(path), language: languageOfPath(path), startLine: 1, totalLines: 7 } });
        const member = await source(memberId(path));
        expect(member, path).toMatchObject({ type: "source", source: { path, member: memberId(path), focus: 4, highlight: { start: 4, end: 6 } } });
        if (member.type !== "source") throw new Error("no source");
        expect(member.source.text.split("\n")[4], path).toBe(`    return "${path}";`);
      }
      expect(app.solutionFolder).toBe(p.root);
      // The projects of the model stay as the provider gave them.
      expect(app.hub.modelStore!.model.projects).toHaveLength(1);
    });
  }

  it("keeps the folder when the file changes and when the city is laid out again", async () => {
    const p = project();
    const { app, source } = await opened(p.file, p.home, p.root);
    const first = app.hub.modelStore;
    writeFileSync(p.file, JSON.stringify({ ...p.model, types: p.model.types.map((t) => ({ ...t, metrics: { loc: 6, members: 1 } })) }));
    await expect.poll(() => app.hub.modelStore !== first && app.hub.status.state === "ready", { timeout: 10_000 }).toBe(true);
    expect((await source(typeId("src/cart.ts"))).type).toBe("source");
    app["loader"].relayout();
    await app.citySettled();
    expect((await source(typeId("src/cart.ts"))).type).toBe("source");
  });

  it("selects the type at a line of the editor (codecivitas show)", async () => {
    const p = project();
    const { app } = await opened(p.file, p.home, p.root);
    expect(await app.editorJump({ path: join(p.root, "src", "cart.ts"), line: 5 })).toMatchObject({ status: "shown", file: "src/cart.ts" });
  });

  it("is as before without the folder: no text, and the window says how to get it", async () => {
    const p = project();
    const { app, source } = await opened(p.file, p.home);
    expect(await source(typeId("src/cart.ts"))).toMatchObject({ type: "error", code: "no-source", message: SOURCE_FOLDER_UNKNOWN });
    expect(app.solutionFolder).toBeNull();
    // A folder in the model itself is never taken.
    const named = project();
    writeFileSync(named.file, JSON.stringify({ ...named.model, source: { provider: "example", solution: named.root } }));
    expect(await (await opened(named.file, named.home)).source(typeId("src/cart.ts"))).toMatchObject({ type: "error", code: "no-source" });
  });

  it("reads nothing outside the folder: not up, not by an absolute path, not through a link", async () => {
    const outside = tempDir();
    writeFileSync(join(outside, "secret.ts"), SECRET);
    const paths = ["../secret.ts", join(outside, "secret.ts").replaceAll("\\", "/"), "linked/secret.ts"];
    const p = project(paths.map((path) => ({ path })));
    writeFileSync(join(p.base, "secret.ts"), SECRET);
    symlinkSync(outside, join(p.root, "linked"), "junction");
    const { source } = await opened(p.file, p.home, p.root);
    for (const path of paths) {
      const answer = await source(typeId(path));
      expect(answer, path).toMatchObject({ type: "error", code: "forbidden-path" });
      expect(JSON.stringify(answer), path).not.toContain(SECRET);
    }
    expect((await source(typeId("src/cart.ts"))).type).toBe("source");
  });

  for (const [how, options] of [["", {}], [" (model worker)", { buildWorker: 0 }]] as const) {
    it(`does not give a foreign model the lists of the solution it names${how}`, { timeout: 60_000 }, async () => {
      const ws = shopWorkspace();
      cleanup.push(() => rmSync(ws.dir, { recursive: true, force: true }));
      const file = join(tempDir(), "shop.model.json");
      writeFileSync(file, JSON.stringify({ ...shopModel(), source: { ...shopModel().source, solution: ws.slnPath } }));
      const { app, source } = await opened(file, ws.home, ws.dir, options);
      expect((await source("t:Shop.Core|Shop.Billing.InvoiceService")).type).toBe("source");
      expect(app.hub.modelStore!.solutionKey).toBe(file);
      expect(app.hub.modelStore!.solutionNote).toBeNull();
    });
  }

  it("refuses a folder that is missing or a file, and a folder beside a solution, and keeps what is shown", async () => {
    const p = project();
    const { app } = await opened(p.file, p.home, p.root);
    const shown = app.hub.modelStore;
    await expect(app.open(p.file, { sourceDir: join(p.root, "nowhere") })).rejects.toMatchObject({ code: "not-found" });
    await expect(app.open(p.file, { sourceDir: p.file })).rejects.toMatchObject({ code: "not-found" });
    const ws = shopWorkspace();
    cleanup.push(() => rmSync(ws.dir, { recursive: true, force: true }));
    await expect(app.open(ws.slnPath, { sourceDir: ws.dir })).rejects.toMatchObject({ code: "unsupported-file" });
    expect(app.hub.modelStore).toBe(shown);
  });
});

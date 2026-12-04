import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExportModelInput, ExportModelResult, Model, ModelStatus } from "@codecivitas/core";
import type { ExportOptions, ModelProvider } from "@codecivitas/provider-aicb";
import { CodeCivitasServer } from "../src/app.js";
import { shopWorkspace } from "./fixtures.js";

/** A provider whose export is scripted per test; it records what it was asked and whether it was closed. */
class ScriptedProvider implements ModelProvider {
  readonly inputs: ExportModelInput[] = [];
  closed = false;

  constructor(private readonly script: (input: ExportModelInput, options: ExportOptions) => Promise<void>) {}

  async exportModel(input: ExportModelInput, options: ExportOptions = {}): Promise<ExportModelResult> {
    this.inputs.push(input);
    await this.script(input, options);
    return { outputPath: input.outputPath, schema: "codecivitas.model/0.1", counts: { projects: 2, types: 1, members: 0, edges: 0 }, warnings: [] };
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

function writeModel(path: string, model: Model): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(model));
}

const servers: CodeCivitasServer[] = [];
function server(home: string, modelProvider: () => Promise<ModelProvider>) {
  const s = new CodeCivitasServer({ home, openBrowser: false, pollMs: 50, modelProvider });
  servers.push(s);
  return s;
}

/** Every status the hub publishes, in order. */
function statuses(app: CodeCivitasServer): ModelStatus[] {
  const seen: ModelStatus[] = [];
  const setStatus = app.hub.setStatus.bind(app.hub);
  app.hub.setStatus = (s: ModelStatus) => {
    seen.push(s);
    setStatus(s);
  };
  return seen;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe("way 2: the server has the provider export the model", () => {
  it("exports to the path it watches, shows the provider's progress and loads the model", async () => {
    const ws = shopWorkspace();
    const provider = new ScriptedProvider(async (input, { onProgress }) => {
      onProgress?.({ progress: 1, total: 4, message: "Opening solution 'Shop.sln' (MSBuild)..." });
      onProgress?.({ progress: 3, total: 4, message: "Analyzing documents: 3 / 4" });
      writeModel(input.outputPath, ws.model);
    });
    const app = server(ws.home, async () => provider);
    const seen = statuses(app);

    const opened = await app.open(ws.slnPath);
    expect(opened.nextStep).toBeUndefined();
    await app.exportDone;

    expect(provider.inputs).toEqual([
      { solution: ws.slnPath, outputPath: app.modelPathFor(ws.slnPath), include: ["members", "memberEdges", "notes", "usage", "fingerprints", "references", "tests", "summaries", "semantics", "cycles", "returnsSemantic", "attributes", "refactorPriority", "packageAudit", "effects", "lifecycle", "injection", "routes", "layerRules", "effectsVia"] },
    ]);
    const waiting = seen.filter((s) => s.state === "waiting");
    expect(waiting.map((s) => [s.message, s.progress])).toEqual([
      ["starting the analysis", undefined],
      ["Opening solution 'Shop.sln' (MSBuild)...", 0.25],
      ["Analyzing documents: 3 / 4", 0.75],
    ]);
    expect(app.hub.status.state).toBe("ready");
    expect(app.hub.status.counts?.types).toBe(ws.model.types.length);
  });

  it("keeps a model on screen while it exports the next one", async () => {
    const ws = shopWorkspace();
    const provider = new ScriptedProvider(async (input, { onProgress }) => {
      onProgress?.({ progress: 1, total: 2, message: "Analyzing documents: 1 / 2" });
      writeModel(input.outputPath, { ...ws.model, source: { ...ws.model.source, revision: "after-export" } });
    });
    const app = server(ws.home, async () => provider);
    writeModel(app.modelPathFor(ws.slnPath), ws.model);
    const seen = statuses(app);

    const opened = await app.open(ws.slnPath);
    expect(opened.status.state).toBe("ready");
    await app.exportDone;

    expect(seen.some((s) => s.state === "waiting")).toBe(false);
    expect(app.hub.status.state).toBe("ready");
    expect(app.hub.status.revision).toBe("after-export");
  });

  it("reports a provider that cannot start, and tries it again on the next open", async () => {
    const ws = shopWorkspace();
    let starts = 0;
    const provider = new ScriptedProvider(async (input) => writeModel(input.outputPath, ws.model));
    const app = server(ws.home, async () => {
      starts++;
      if (starts === 1) throw new Error('AICB was not found (command "aicb").');
      return provider;
    });

    await app.open(ws.slnPath);
    await app.exportDone;
    expect(app.hub.status).toMatchObject({ state: "error", message: 'AICB was not found (command "aicb").' });

    await app.open(ws.slnPath);
    await app.exportDone;
    expect(starts).toBe(2);
    expect(app.hub.status.state).toBe("ready");
  });

  it("starts a new provider when the previous one has ended (e.g. AICB crashed)", async () => {
    const ws = shopWorkspace();
    const crashing = new ScriptedProvider(async () => {
      crashing.closed = true;
      throw new Error("export_model failed: Connection closed");
    });
    const healthy = new ScriptedProvider(async (input) => writeModel(input.outputPath, ws.model));
    const started: ScriptedProvider[] = [];
    const app = server(ws.home, async () => {
      const next = started.length === 0 ? crashing : healthy;
      started.push(next);
      return next;
    });

    await app.open(ws.slnPath);
    await app.exportDone;
    expect(app.hub.status).toMatchObject({ state: "error", message: "export_model failed: Connection closed" });

    await app.open(ws.slnPath);
    await app.exportDone;
    expect(started).toEqual([crashing, healthy]);
    expect(healthy.inputs).toHaveLength(1);
    expect(app.hub.status.state).toBe("ready");
  });

  it("analyses again at once with a fresh provider when AICB's shared server ended under the export", async () => {
    const ws = shopWorkspace();
    const gone = () => Object.assign(new Error("AICB's shared server ended during the analysis; it is started again with the next call."), { code: "server-gone" });
    const ended = new ScriptedProvider(async () => {
      ended.closed = true;
      throw gone();
    });
    const healthy = new ScriptedProvider(async (input) => writeModel(input.outputPath, ws.model));
    const started: ScriptedProvider[] = [];
    const app = server(ws.home, async () => {
      const next = started.length === 0 ? ended : healthy;
      started.push(next);
      return next;
    });
    const seen = statuses(app);

    await app.open(ws.slnPath);
    await app.exportDone;
    expect(started).toEqual([ended, healthy]);
    expect(healthy.inputs).toHaveLength(1);
    expect(app.hub.status.state).toBe("ready");
    expect(seen.map((s) => s.message)).toContain("AICB's shared server ended; starting AICB again");

    // Once only: a server that ends again under the next start is said, not tried for ever.
    const again: ScriptedProvider[] = [];
    const ws2 = shopWorkspace();
    const always = server(ws2.home, async () => {
      const p = new ScriptedProvider(async () => {
        p.closed = true;
        throw gone();
      });
      again.push(p);
      return p;
    });
    await always.open(ws2.slnPath);
    await always.exportDone;
    expect(again).toHaveLength(2);
    expect(always.hub.status).toMatchObject({ state: "error", message: expect.stringContaining("shared server ended") });
  });

  it("cancels the running export and ends the provider on close", async () => {
    const ws = shopWorkspace();
    let signal: AbortSignal | undefined;
    const provider = new ScriptedProvider(
      (_, options) =>
        new Promise<void>((_resolve, reject) => {
          signal = options.signal;
          options.signal?.addEventListener("abort", () => reject(new Error("cancelled")));
        }),
    );
    const app = server(ws.home, async () => provider);

    await app.open(ws.slnPath);
    await new Promise((r) => setTimeout(r, 20));
    await app.close();
    servers.splice(servers.indexOf(app), 1);
    await app.exportDone;

    expect(signal?.aborted).toBe(true);
    expect(provider.closed).toBe(true);
    expect(app.hub.status.state).toBe("waiting");
  });
});

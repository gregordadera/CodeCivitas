// Way 2 when something is broken (final check before 0.1): a model file that cannot be read although the provider
// vouches for it, a file under the model's schema that is no model, and a provider that ended before the domain map
// is written.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { namespaceId, type ExportModelInput, type ExportModelResult, type Model } from "@codecivitas/core";
import type { DomainRulesResult, ModelProvider, ProviderExportResult } from "@codecivitas/provider-aicb";
import { CodeCivitasServer } from "../src/index.js";
import { ModelStore, StoreError } from "../src/store.js";
import { shopWorkspace } from "./fixtures.js";

const servers: CodeCivitasServer[] = [];
function server(home: string, modelProvider: () => Promise<ModelProvider>, log?: (line: string) => void) {
  const s = new CodeCivitasServer({ home, openBrowser: false, pollMs: 50, modelProvider, ...(log ? { log } : {}) });
  servers.push(s);
  return s;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

const answer = (input: ExportModelInput): ExportModelResult => ({ outputPath: input.outputPath, schema: "codecivitas.model/0.1", revision: "v2:AB", counts: { projects: 2, types: 1, members: 0, edges: 0 }, warnings: [] });

describe("way 2: a model file that cannot be read", () => {
  it("is removed and written once more when the provider left it as it was", async () => {
    const ws = shopWorkspace();
    const calls: { fileThere: boolean }[] = [];
    // As AICB after a restart: the head of the file there names the revision of the sources, so it writes nothing.
    // The file is cut short behind its head.
    const provider: ModelProvider = {
      async exportModel(input): Promise<ProviderExportResult> {
        const fileThere = existsSync(input.outputPath);
        calls.push({ fileThere });
        if (fileThere) return { ...answer(input), unchanged: true, loaded: false };
        mkdirSync(dirname(input.outputPath), { recursive: true });
        writeFileSync(input.outputPath, JSON.stringify(ws.model));
        return answer(input);
      },
      async close() {},
    };
    const lines: string[] = [];
    const app = server(ws.home, async () => provider, (l) => lines.push(l));
    const modelPath = app.modelPathFor(ws.slnPath);
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, '{"schema":"codecivitas.model/0.1","source":{"provider":"aicb","revision":"v2:AB"},"projects":[{"id":"p:Shop');

    await app.open(ws.slnPath);
    await app.exportDone;

    // Without the second export the city would stay an error on every start, while the sources are unchanged.
    expect(calls).toEqual([{ fileThere: true }, { fileThere: false }]);
    expect(app.hub.status.state).toBe("ready");
    expect(app.hub.status.counts?.types).toBe(ws.model.types.length);
    expect(lines.some((l) => l.includes("removing it and analysing again"))).toBe(true);
  });

  it("is not analysed in a loop when the file written anew cannot be read either", async () => {
    const ws = shopWorkspace();
    let calls = 0;
    const provider: ModelProvider = {
      async exportModel(input): Promise<ProviderExportResult> {
        calls++;
        mkdirSync(dirname(input.outputPath), { recursive: true });
        writeFileSync(input.outputPath, "{ no json");
        return { ...answer(input), unchanged: true };
      },
      async close() {},
    };
    const app = server(ws.home, async () => provider);
    await app.open(ws.slnPath);
    await app.exportDone;
    expect(calls).toBe(2);
    expect(app.hub.status.state).toBe("error");
  });
});

describe("a file under the model's schema that is no model", () => {
  it("is refused with what it lacks, not with the error of the code that tripped over it", () => {
    const ws = shopWorkspace();
    const bare = join(ws.dir, "bare.model.json");
    writeFileSync(bare, JSON.stringify({ schema: "codecivitas.model/0.1", solution: "Shop.sln", include: ["members"] }));
    let error: unknown;
    try {
      ModelStore.fromFile(bare);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(StoreError);
    expect((error as StoreError).code).toBe("invalid-model");
    expect((error as StoreError).message).toBe('Model has 3 conformance errors, e.g. /projects: The model has no list "projects"; /types: The model has no list "types"; /edges: The model has no list "edges"');

    // A type without its files: the lists are there, the shape is not.
    const model = JSON.parse(readFileSync(ws.modelPath, "utf8")) as Model;
    delete (model.types[0] as { files?: unknown }).files;
    const odd = join(ws.dir, "odd.model.json");
    writeFileSync(odd, JSON.stringify(model));
    expect(() => ModelStore.fromFile(odd)).toThrow(/^The model file does not have the shape of a CodeCivitas model \(.+\)\. Analyse the solution again/);
  });
});

describe("way 2: the domain map after AICB ended", () => {
  const cycles = (): Model => JSON.parse(readFileSync(fileURLToPath(new URL("../../../schema/examples/cycles.model.json", import.meta.url)), "utf8")) as Model;

  it("is written by a fresh provider, not by the one that ended", async () => {
    const ws = shopWorkspace();
    const model = cycles();
    model.source.solution = ws.slnPath;
    const written: string[] = [];
    const make = (name: string): ModelProvider & { closed: boolean } => ({
      closed: false,
      async exportModel(input): Promise<ProviderExportResult> {
        mkdirSync(dirname(input.outputPath), { recursive: true });
        writeFileSync(input.outputPath, JSON.stringify(model));
        return answer(input);
      },
      async applyDomainRules(): Promise<DomainRulesResult> {
        if (this.closed) throw new Error("Not connected");
        written.push(name);
        return { domainRuleCount: 1 };
      },
      async close() {
        this.closed = true;
      },
    });
    const first = make("first");
    const second = make("second");
    let starts = 0;
    const app = server(ws.home, async () => (starts++ === 0 ? first : second));
    await app.open(ws.slnPath);
    await app.exportDone;
    expect(app.hub.status.state).toBe("ready");

    // AICB crashed since.
    first.closed = true;
    const r = await app.writeDomainRules([{ node: namespaceId("p:Shop.Web", "Shop.Web.Billing"), domain: "Invoicing" }]);
    await app.exportDone;
    expect(r.message).not.toContain("Not connected");
    expect(r.written).toBe(true);
    expect(written).toEqual(["second"]);
  });
});

// Way 2 after a restart: an export that did not load the solution is followed by a warm-up in the
// background; the windows hear it, and a call that comes meanwhile says the provider loads first. Also the way-2
// progress once all documents are counted.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExportModelInput, ExportModelResult, LiveInfo } from "@codecivitas/core";
import type { ExplainResult, ExportOptions, ModelProvider } from "@codecivitas/provider-aicb";
import { CodeCivitasServer, FINISHING_TEXT, type ServerOptions } from "../src/app.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const SERVICE = "t:Shop.Core|Shop.Billing.InvoiceService";

class RestartedProvider implements ModelProvider {
  readonly runtimeCalls = ["explain_symbol"] as const;
  held = false;
  warmed = 0;
  release!: () => void;
  readonly loading = new Promise<void>((done) => (this.release = done));
  /** Set once the explanation waits after the load; calling it answers. */
  explainRelease: (() => void) | null = null;

  constructor(private readonly model: object) {}

  async exportModel(input: ExportModelInput, options: ExportOptions = {}): Promise<ExportModelResult> {
    options.onProgress?.({ progress: 2, total: 4, message: "Analyzing documents: 2 / 4" });
    options.onProgress?.({ progress: 4, total: 4, message: "Analyzing documents: 4 / 4" });
    mkdirSync(dirname(input.outputPath), { recursive: true });
    writeFileSync(input.outputPath, JSON.stringify(this.model));
    return { outputPath: input.outputPath, schema: "codecivitas.model/0.1", counts: { projects: 2, types: 1, members: 0, edges: 0 }, warnings: [], loaded: false };
  }

  holds(): boolean {
    return this.held;
  }

  async warmUp(): Promise<boolean> {
    this.warmed++;
    await this.loading;
    this.held = true;
    return true;
  }

  async explainSymbol(_s: string, symbol: string): Promise<ExplainResult> {
    // As AICB: the call is answered after the load.
    await this.loading;
    await new Promise<void>((done) => (this.explainRelease = done));
    return { markdown: `# ${symbol}`, bytes: 4, clipped: false, ms: 1 };
  }

  async close(): Promise<void> {}
}

const servers: CodeCivitasServer[] = [];
const views: FakeView[] = [];
afterEach(async () => {
  for (const v of views.splice(0)) v.close();
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function setup(options: Partial<ServerOptions>) {
  const ws = shopWorkspace();
  const provider = new RestartedProvider(ws.model);
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, modelProvider: async () => provider, ...options });
  servers.push(app);
  const messages: string[] = [];
  const setStatus = app.hub.setStatus.bind(app.hub);
  app.hub.setStatus = (s) => {
    if (s.message) messages.push(`${s.message}|${s.progress ?? ""}`);
    setStatus(s);
  };
  await app.open(ws.slnPath);
  await app.exportDone;
  await app.endpoint.start();
  const view = await FakeView.connect(app.url);
  views.push(view);
  return { app, provider, view, messages };
}

const live = (view: FakeView, test: (l: LiveInfo) => boolean) => view.next("live", (m) => m.live !== null && test(m.live), 10_000).then((m) => m.live!);

describe("way 2 after a restart", () => {
  it("loads the solution in the background and says so; a call meanwhile waits for the load", async () => {
    const { provider, view, messages } = await setup({ warmUpDelayMs: 20 });
    expect(messages).toContain(`${FINISHING_TEXT}|`);
    const warming = await live(view, (l) => l.warming !== undefined);
    expect(warming.warming!.startedAt).toBeGreaterThan(0);
    view.send({ type: "live.explain", requestId: "e1", id: SERVICE });
    const running = await live(view, (l) => l.running.some((r) => r.kind === "explain" && r.loads === true));
    expect(running.warming).toBeDefined();
    provider.release();
    const after = await live(view, (l) => l.warming === undefined && l.running.length === 1);
    expect(after.running[0]!.loads).toBeUndefined();
    await expect.poll(() => provider.explainRelease !== null).toBe(true);
    provider.explainRelease!();
    await view.next("live.answer", (m) => m.requestId === "e1");
    expect(provider.warmed).toBe(1);
  });

  it("can be turned off", async () => {
    const { provider, view } = await setup({ warmUpDelayMs: false });
    await live(view, (l) => l.calls.length > 0);
    await new Promise((r) => setTimeout(r, 100));
    expect(provider.warmed).toBe(0);
  });
});

/**
 * An analysis whose model file would be too large leaves out the relations between members
 * (`memberEdges`) by itself, foreseen from the last model file and the size kept with the solution's settings; the
 * window says what was left out and offers them anyway (`ExportParts.memberEdges`, the user's choice wins), `look`
 * tells the agent.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { docRefsLeftOut, type ExportModelInput, type ExportModelResult, type Model } from "@codecivitas/core";
import type { ModelProvider } from "@codecivitas/provider-aicb";
import { CodeCivitasServer } from "../src/app.js";
import { modelOfBytes } from "../src/store.js";
import {
  compactFileOf,
  leftOutLine,
  memberEdgesBytes,
  memberEdgesCompactBytes,
  MODEL_SIZE_LIMIT_BYTES,
  modelSizeLimit,
  sizePlan,
  withoutLeftOut,
} from "../src/export-size.js";
import { SolutionSettings } from "../src/settings.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const KEPT = { bytes: 600, memberEdgesBytes: 400, at: "2026-11-28T12:00:00.000Z" };

describe("the size plan", () => {
  it("leaves the relations out when the file with them would be larger than the limit", () => {
    // The file shown has them and is too large: the next analysis leaves them out.
    expect(sizePlan({ bytes: 1200, memberEdges: true }, null, false, 1000)).toEqual({ parts: ["memberEdges"], bytes: 1200, limitBytes: 1000 });
    expect(sizePlan({ bytes: 900, memberEdges: true }, null, false, 1000)).toBeNull();
    // Without them: their size from the kept measure, back in only below nine tenths of the limit.
    expect(sizePlan({ bytes: 700, memberEdges: false }, KEPT, false, 1000)).toEqual({ parts: ["memberEdges"], bytes: 1100, limitBytes: 1000 });
    expect(sizePlan({ bytes: 520, memberEdges: false }, KEPT, false, 1000)).toEqual({ parts: ["memberEdges"], bytes: 920, limitBytes: 1000 });
    expect(sizePlan({ bytes: 480, memberEdges: false }, KEPT, false, 1000)).toBeNull();
    // A file too large to read: its size counts whole.
    expect(sizePlan({ bytes: 300, memberEdges: false }, { ...KEPT, bytes: 5000, memberEdgesBytes: null }, false, 1000)?.bytes).toBe(5000);
    // Nothing known, or the user asked for them anyway: everything.
    expect(sizePlan(null, KEPT, false, 1000)).toBeNull();
    expect(sizePlan({ bytes: 700, memberEdges: false }, null, false, 1000)).toBeNull();
    expect(sizePlan({ bytes: 5000, memberEdges: true }, KEPT, true, 1000)).toBeNull();
  });

  it("takes the parts out of an export and has a limit for the heap", () => {
    expect(withoutLeftOut(["members", "memberEdges", "notes"], { parts: ["memberEdges"], bytes: 2, limitBytes: 1 })).toEqual(["members", "notes"]);
    expect(withoutLeftOut(["members", "memberEdges"], null)).toEqual(["members", "memberEdges"]);
    expect(modelSizeLimit(16e9)).toBe(MODEL_SIZE_LIMIT_BYTES);
    expect(modelSizeLimit(2.1e9)).toBe(350_000_000);
  });

  it("estimates what the relations take of the file within a few per cent", () => {
    const model = { memberEdges: Array.from({ length: 50_000 }, (_, i) => ({ from: `m:A.Method${i % 977}()`, to: `m:B${i % 13}.Other${i}(int)`, kind: "call", count: 1 + (i % 5) })) } as unknown as Model;
    const exact = JSON.stringify(model.memberEdges).length;
    const estimate = memberEdgesBytes(model)!;
    expect(Math.abs(estimate - exact) / exact).toBeLessThan(0.03);
    expect(memberEdgesBytes({} as Model)).toBeNull();
  });

  it("tells the agent what is left out and how to get it anyway", () => {
    const plan = { parts: ["memberEdges"], bytes: 650_000_000, limitBytes: 512_000_000 };
    const two = leftOutLine(plan, "provider", true);
    expect(two).toContain("The analysis shown leaves out the relations between members (memberEdges): with them the model file would be about 650 MB, more than the 512 MB");
    expect(two).toContain('"Relations between members, also when large"');
    const one = leftOutLine(plan, "agent", false);
    expect(one).toContain("The export calls named here leave out the relations between members (memberEdges)");
    expect(one).toContain('add "memberEdges" to include');
  });
});

/** The relations of a model in the compact form, as AICB 0.5.530.230 writes them. */
function compactOf(model: Model): Model {
  const index = new Map(model.members!.map((m, i) => [m.id, i]));
  const kinds = [...new Set(model.memberEdges!.map((e) => e.kind))].sort();
  const rows = model.memberEdges!.map((e) => [index.get(e.from)!, index.get(e.to)!, kinds.indexOf(e.kind), e.count]);
  const { memberEdges: _memberEdges, ...rest } = model;
  return { ...rest, memberEdgesCompact: { kinds, rows } };
}

describe("the compact relations (AICB 0.5.530.230)", () => {
  const long = { bytes: 1200, memberEdgesBytes: 600, compactBytes: 40, at: KEPT.at };

  it("foresees the next file in the form it takes", () => {
    // A long file before the first compact one: far below the limit with them.
    expect(sizePlan({ bytes: 1200, memberEdges: true, compact: false }, long, false, 1000, true)).toBeNull();
    // A compact file shown stays as it is; without them, the compact ones are added.
    expect(sizePlan({ bytes: 900, memberEdges: true, compact: true }, null, false, 1000, true)).toBeNull();
    expect(sizePlan({ bytes: 1100, memberEdges: true, compact: true }, null, false, 1000, true)?.bytes).toBe(1100);
    expect(sizePlan({ bytes: 600, memberEdges: false }, long, false, 1000, true)).toBeNull();
    expect(sizePlan({ bytes: 600, memberEdges: false }, long, false, 1000, false)?.bytes).toBe(1200);
    // An older AICB after a compact file: the long ones again.
    expect(sizePlan({ bytes: 640, memberEdges: true, compact: true }, { ...long, compactFile: true }, false, 1000, false)?.bytes).toBe(1200);
    // A size kept before there was a compact form: an eighth of the long one.
    expect(sizePlan({ bytes: 600, memberEdges: false }, { ...KEPT, bytes: 1200, memberEdgesBytes: 600 }, false, 1000, true)).toBeNull();
    // A long or unread file says nothing about a compact one: it is asked for.
    expect(sizePlan({ bytes: 5000, memberEdges: true }, null, false, 1000, true)).toBeNull();
    expect(sizePlan({ bytes: 5000, memberEdges: true, compact: false }, null, false, 1000, true)).toBeNull();
  });

  it("asks for the compact form after a long file too large to read, and leaves them out after a compact one", () => {
    const tooLarge = { bytes: 5000, memberEdgesBytes: null, at: KEPT.at };
    expect(sizePlan({ bytes: 300, memberEdges: false }, tooLarge, false, 1000, true)).toBeNull();
    expect(sizePlan({ bytes: 5000, memberEdges: true }, tooLarge, false, 1000, true)).toBeNull();
    expect(sizePlan({ bytes: 300, memberEdges: false }, { ...tooLarge, compactFile: true }, false, 1000, true)?.bytes).toBe(5000);
    expect(sizePlan({ bytes: 5000, memberEdges: true }, { ...tooLarge, compactFile: true }, false, 1000, true)?.bytes).toBe(5000);
  });

  it("estimates the compact relations near their text, and knows a compact file by its parts", () => {
    const members = Array.from({ length: 30_000 }, (_, i) => ({ id: `m:A|M${i}()` }));
    const memberEdges = Array.from({ length: 60_000 }, (_, i) => ({ from: members[(i * 7) % 30_000]!.id, to: members[(i * 13 + 5) % 30_000]!.id, kind: "call", count: 1 + (i % 3) }));
    const model = { source: { parts: ["members", "memberEdges"] }, members, memberEdges } as unknown as Model;
    const exact = JSON.stringify(compactOf(model).memberEdgesCompact).length;
    expect(Math.abs(memberEdgesCompactBytes(model)! - exact) / exact).toBeLessThan(0.03);
    expect(memberEdgesCompactBytes({} as Model)).toBeNull();
    expect(compactFileOf(model)).toBe(false);
    expect(compactFileOf({ source: { parts: ["members", "memberEdgesCompact"] } } as unknown as Model)).toBe(true);
    expect(compactFileOf({ source: { parts: ["memberEdges", "memberEdgesCompact"] } } as unknown as Model)).toBe(false);
    expect(compactFileOf({ source: {} } as unknown as Model)).toBe(false);
  });

  it("reads a compact file as the long one, before relations of documentation crefs are taken out", () => {
    const ws = shopWorkspace();
    const doc = { ...ws.model.edges[0]!, kind: "use", docCrefOnly: true };
    const long = { ...ws.model, edges: [...ws.model.edges, doc] };
    const held = modelOfBytes(Buffer.from(JSON.stringify(compactOf(long))));
    expect(long.memberEdges!.length).toBeGreaterThan(0);
    expect(held).toEqual(modelOfBytes(Buffer.from(JSON.stringify(long))));
    expect(held.memberEdgesCompact).toBeUndefined();
    expect(docRefsLeftOut(held)).toBe(1);
  });

  it("names the compact value in the line of way 1", () => {
    const plan = { parts: ["memberEdges"], bytes: 650_000_000, limitBytes: 512_000_000 };
    expect(leftOutLine(plan, "agent", false, true)).toContain('add "memberEdgesCompact" to include');
    expect(withoutLeftOut(["members", "memberEdgesCompact", "notes"], plan)).toEqual(["members", "notes"]);
  });
});

/** A provider of AICB 0.5.530.230: the compact form where the call asks for it, and parts named in `source`. */
class CompactProvider implements ModelProvider {
  readonly inputs: ExportModelInput[] = [];
  readonly compactsMemberEdges = true;
  closed = false;
  constructor(private readonly model: Model) {}
  async exportModel(input: ExportModelInput): Promise<ExportModelResult> {
    this.inputs.push(input);
    const full: Model = { ...this.model, source: { ...this.model.source, provider: "aicb", providerVersion: "0.5.530.230", revision: `r${this.inputs.length}`, parts: [...(input.include ?? [])] } };
    const model = input.include?.includes("memberEdgesCompact") ? compactOf(full) : full;
    if (!input.include?.some((p) => p === "memberEdges" || p === "memberEdgesCompact")) delete model.memberEdges;
    mkdirSync(dirname(input.outputPath), { recursive: true });
    writeFileSync(input.outputPath, JSON.stringify(model));
    return { outputPath: input.outputPath, schema: "codecivitas.model/0.1", counts: { projects: 2, types: model.types.length, members: 0, edges: 0 }, warnings: [] };
  }
  async close(): Promise<void> {
    this.closed = true;
  }
}

/** A provider that writes the model it is given, without the relations between members when the call leaves them out. */
class SizedProvider implements ModelProvider {
  readonly inputs: ExportModelInput[] = [];
  closed = false;
  constructor(private readonly model: Model) {}
  async exportModel(input: ExportModelInput): Promise<ExportModelResult> {
    this.inputs.push(input);
    const model: Model = { ...this.model, source: { ...this.model.source, revision: `r${this.inputs.length}` } };
    if (!input.include?.includes("memberEdges")) delete model.memberEdges;
    mkdirSync(dirname(input.outputPath), { recursive: true });
    writeFileSync(input.outputPath, JSON.stringify(model));
    return { outputPath: input.outputPath, schema: "codecivitas.model/0.1", counts: { projects: 2, types: model.types.length, members: 0, edges: 0 }, warnings: [] };
  }
  async close(): Promise<void> {
    this.closed = true;
  }
}

const servers: CodeCivitasServer[] = [];
const views: FakeView[] = [];
afterEach(async () => {
  for (const v of views.splice(0)) v.close();
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function until(test: () => boolean, what: string, timeoutMs = 8000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("way 2 with a model too large with its relations between members", { timeout: 30_000 }, () => {
  it("leaves them out of the next analysis, says so in the window and in look, and brings them when the user asks", async () => {
    const ws = shopWorkspace();
    // Many relations between members: the file with them is far larger than without.
    const [a, b] = ws.model.members!;
    const more = Array.from({ length: 400 }, (_, i) => ({ ...b!, id: `${b!.id}${i}`, name: `${b!.name}${i}` }));
    ws.model.members!.push(...more);
    ws.model.memberEdges = more.map((m, i) => ({ from: a!.id, to: m.id, kind: "call", count: i + 1 }));
    const full = JSON.stringify(ws.model).length;
    const provider = new SizedProvider(ws.model);
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, modelProvider: async () => provider });
    servers.push(app);
    app.modelSizeLimitBytes = Math.round(full * 0.7);

    // The first analysis: nothing is known, everything is asked for; the size is kept.
    await app.open(ws.slnPath);
    await app.exportDone;
    await until(() => app.hub.status.revision === "r1", `the first analysis (${JSON.stringify(app.hub.status)})`);
    expect(provider.inputs[0]!.include).toContain("memberEdges");
    expect(app.hub.status.leftOut).toBeUndefined();
    expect(app.hub.status.exportParts).toEqual({ testedBy: false, diagnostics: false, insights: false, memberEdges: false });
    const settings = SolutionSettings.open(ws.home, ws.slnPath);
    expect(Math.abs(settings.modelSize!.bytes - full)).toBeLessThan(100);
    expect(Math.abs(settings.modelSize!.memberEdgesBytes! - JSON.stringify(ws.model.memberEdges).length)).toBeLessThan(200);
    expect((await app.look()).text).toContain("The next analysis leaves out the relations between members (memberEdges)");

    // The next one leaves them out, and the status says what and why.
    expect(app.reanalyse("user")).toBeNull();
    await until(() => app.hub.status.revision === "r2", "the second analysis");
    expect(provider.inputs[1]!.include).not.toContain("memberEdges");
    expect(provider.inputs[1]!.include).toContain("members");
    expect(app.hub.status.leftOut).toMatchObject({ parts: ["memberEdges"], limitBytes: app.modelSizeLimitBytes });
    expect(Math.abs(app.hub.status.leftOut!.bytes - full) / full).toBeLessThan(0.05);
    expect((await app.look()).text).toContain("The analysis shown leaves out the relations between members (memberEdges)");

    // The user's choice in the window wins: the analysis again, with them.
    const view = await FakeView.connect(app.url);
    views.push(view);
    view.send({ type: "exportParts", requestId: "p", memberEdges: true } as never);
    await until(() => app.hub.status.revision === "r3", "the analysis with the relations");
    expect(provider.inputs[2]!.include).toContain("memberEdges");
    expect(app.hub.status.leftOut).toBeUndefined();
    expect(app.hub.status.exportParts?.memberEdges).toBe(true);
  });

  it("asks AICB 0.5.530.230 for the compact form and leaves nothing out where the long form would be too large", async () => {
    const ws = shopWorkspace();
    const [a, b] = ws.model.members!;
    const more = Array.from({ length: 400 }, (_, i) => ({ ...b!, id: `${b!.id}${i}`, name: `${b!.name}${i}` }));
    ws.model.members!.push(...more);
    ws.model.memberEdges = more.map((m, i) => ({ from: a!.id, to: m.id, kind: "call", count: i + 1 }));
    const full = JSON.stringify(ws.model).length;
    const provider = new CompactProvider(ws.model);
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, modelProvider: async () => provider });
    servers.push(app);
    app.modelSizeLimitBytes = Math.round(full * 0.85);
    await app.open(ws.slnPath);
    await app.exportDone;
    await until(() => app.hub.status.revision === "r1", `the first analysis (${JSON.stringify(app.hub.status)})`);
    expect(provider.inputs[0]!.include).toContain("memberEdgesCompact");
    expect(provider.inputs[0]!.include).not.toContain("memberEdges");
    // Held in the long form: the relations are there as for any model.
    expect(app.hub.modelStore!.model.memberEdges).toEqual(ws.model.memberEdges);
    expect(app.hub.modelStore!.model.memberEdgesCompact).toBeUndefined();
    expect(app.hub.status.leftOut).toBeUndefined();
    expect(app.reanalyse("user")).toBeNull();
    await until(() => app.hub.status.revision === "r2", "the second analysis");
    expect(provider.inputs[1]!.include).toContain("memberEdgesCompact");
    expect(app.hub.status.leftOut).toBeUndefined();
    expect((await app.look()).text).not.toContain("leaves out the relations between members");
  });

  it("asks for everything and offers no choice for a model of ordinary size", async () => {
    const ws = shopWorkspace();
    const provider = new SizedProvider(ws.model);
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 50, modelProvider: async () => provider });
    servers.push(app);
    await app.open(ws.slnPath);
    await app.exportDone;
    await until(() => app.hub.status.revision === "r1", "the analysis");
    expect(app.reanalyse("user")).toBeNull();
    await until(() => app.hub.status.revision === "r2", "the second analysis");
    expect(provider.inputs.every((i) => i.include?.includes("memberEdges"))).toBe(true);
    expect(app.hub.status.exportParts).toEqual({ testedBy: false, diagnostics: false, insights: false });
    expect(app.hub.status.leftOut).toBeUndefined();
    expect(SolutionSettings.open(ws.home, ws.slnPath).modelSize).toBeNull();
  });
});

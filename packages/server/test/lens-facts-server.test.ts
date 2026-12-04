/**
 * The lens data for the window: `codeFacts` per model, the preview of a domain map, the parts of
 * the analysis on request kept per solution, and the lines of `look` for the lenses Domain, Security and Health.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { namespaceId, type Model, type ServerMessage, type ViewMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { codeFactsOf } from "../src/code-facts.js";
import { DOMAIN_PICKS_MAX, previewDomainRules, writeDomainRules } from "../src/domain-rules.js";
import { factLensLines } from "../src/facts-look.js";
import { SolutionSettings } from "../src/settings.js";
import { FakeView } from "./fixtures.js";

const example = (): Model => JSON.parse(readFileSync(fileURLToPath(new URL("../../../schema/examples/cycles.model.json", import.meta.url)), "utf8")) as Model;
const shop = (): Model => JSON.parse(readFileSync(fileURLToPath(new URL("../../../schema/examples/shop.model.json", import.meta.url)), "utf8")) as Model;
const BILLING = namespaceId("p:Shop.Web", "Shop.Web.Billing");

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

async function serve(model: Model) {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-facts-"));
  const path = join(dir, "app.model.json");
  writeFileSync(path, JSON.stringify(model));
  const app = new CodeCivitasServer({ home: join(dir, "home"), openBrowser: false, pollMs: 20, sources: false, chronicle: false });
  cleanup.push(() => app.close());
  const opened = await app.open(path);
  await app.citySettled();
  const v = await FakeView.connect(opened.url, {}, {});
  cleanup.push(() => v.close());
  await v.next("city", (m) => m.city.stage === "full");
  return { dir, app, v };
}

let asked = 0;
async function ask(v: FakeView, m: Record<string, unknown> & { type: string }, answer: ServerMessage["type"]): Promise<ServerMessage> {
  const requestId = `f${++asked}`;
  const wait = v.next(answer, (x) => (x as { requestId?: string }).requestId === requestId, 20_000);
  v.send({ ...m, requestId } as ViewMessage);
  return wait;
}

describe("the preview of a domain map", () => {
  it("names per type the domain the drafts give and how many change, and leaves an author's tag as it is", () => {
    const p = previewDomainRules(example(), [{ node: BILLING, domain: "Payments" }]);
    expect(p.written).toBe(false);
    expect(p.preview?.byType["t:Shop.Web|Shop.Web.Billing.Invoice"]).toBe("Payments");
    expect(p.preview?.byType["t:Shop.Web|Shop.Web.Billing.Payment"]).toBeUndefined();
    expect(p.preview?.changed).toBe(2);
    expect(p.message).toBe("The map would change the domain of 2 types.");
    expect(previewDomainRules(example(), []).preview?.changed).toBe(0);
  });

  it("is blocked when the model does not show the map, and refuses too many picks before writing", async () => {
    expect(previewDomainRules(shop(), [{ node: BILLING, domain: "X" }])).toMatchObject({ blocked: true, written: false });
    expect(previewDomainRules(null, [])).toMatchObject({ blocked: true });
    const many = Array.from({ length: DOMAIN_PICKS_MAX + 1 }, (_, i) => ({ node: `n${i}`, domain: "X" }));
    const r = await writeDomainRules({ solution: "S.sln", model: example(), provider: null }, many);
    expect(r.written).toBe(false);
    expect(r.message).toMatch(/^At most 500/);
  });
});

describe("the parts on request per solution", () => {
  it("are off until set, keep a field left out, and say when nothing changed", () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-parts-"));
    const s = SolutionSettings.open(join(dir, "home"), join(dir, "Shop.sln"));
    expect(s.exportParts).toEqual({ testedBy: false, diagnostics: false, insights: false, memberEdges: false });
    expect(s.setExportParts({ diagnostics: true })).toBe(true);
    expect(s.setExportParts({ diagnostics: true })).toBe(false);
    expect(s.setExportParts({ testedBy: true })).toBe(true);
    expect(SolutionSettings.open(join(dir, "home"), join(dir, "Shop.sln")).exportParts).toEqual({ testedBy: true, diagnostics: true, insights: false, memberEdges: false });
  });
});

describe("look for the lenses of the lens data", () => {
  it("says one line per lens, and why it has nothing to show for a model of before", () => {
    const m = example();
    for (const lens of ["domain", "security", "health"]) expect(factLensLines(m, lens).length).toBeGreaterThan(0);
    expect(factLensLines(m, "overview")).toEqual([]);
    for (const lens of ["domain", "security", "health"]) expect(factLensLines(shop(), lens).join(" ")).not.toBe("");
  });

  it("says once and plainly that the attributes were not read, and who turns the diagnostics on", () => {
    const m = example();
    delete m.analyses!.attributes;
    for (const n of [...m.types, ...(m.members ?? [])]) delete (n as { attributes?: unknown }).attributes;
    const security = factLensLines(m, "security");
    expect(security).toHaveLength(1);
    expect(security[0]).toMatch(/^The lens security marks \d+ entrances? on \d+ buildings? by their kind alone: the analysis carries no attributes \(the part attributes, AICB 0\.5\.530\.211 or later\), so for none of them is it known whether a caller must sign in\.$/);
    const bare = example();
    delete bare.analyses!.diagnostics;
    expect(factLensLines(bare, "health", "agent")[0]).toContain("the user turns it on in the window; look then names the export_model call that brings it");
    expect(factLensLines(bare, "health", "provider")[0]).toContain("the user turns it on in the window, which analyses again");
  });
});

describe("codeFacts from the window", () => {
  it("answers with the lens data of the model shown, and the preview of drafts", { timeout: 60_000 }, async () => {
    const { v, app } = await serve(example());
    const answer = await ask(v, { type: "codeFacts.request" }, "codeFacts");
    expect(answer.type === "codeFacts" && answer.facts.domain?.values.map((d) => d.value)).toEqual(codeFactsOf(app.hub.modelStore!.model).domain!.values.map((d) => d.value));
    const preview = await ask(v, { type: "domainRules.preview", picks: [{ node: BILLING, domain: "Payments" }] }, "domainRules");
    expect(preview.type === "domainRules" && preview.answer.preview?.changed).toBe(2);
    const old = await serve(shop());
    const none = await ask(old.v, { type: "codeFacts.request" }, "codeFacts");
    expect(none.type === "codeFacts" && [none.facts.domain, none.facts.security, none.facts.diagnostics]).toEqual([null, null, null]);
  });
});

describe("way 1: what the user asks for in the window reaches the agent's look", () => {
  it("names the domain map the user saved, a pure call and then the export, until the analysis carries it", { timeout: 60_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "codecivitas-ask-"));
    const sln = join(dir, "Shop.sln");
    writeFileSync(sln, "");
    const app = new CodeCivitasServer({ home: join(dir, "home"), openBrowser: false, pollMs: 20, sources: false, chronicle: false });
    cleanup.push(() => app.close());
    const model = example();
    model.source.solution = sln;
    const modelPath = app.modelPathFor(sln);
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, JSON.stringify(model));
    const opened = await app.open(sln);
    await app.citySettled();
    const v = await FakeView.connect(opened.url, {}, {});
    cleanup.push(() => v.close());
    await v.next("city", (m) => m.city.stage === "full");
    const answer = await ask(v, { type: "domainRules.write", picks: [{ node: BILLING, domain: "Payments" }] }, "domainRules");
    const call = answer.type === "domainRules" ? answer.answer.call! : "";
    expect(call).toMatch(/^apply_solution_config \{"sessionId":.*"domainRulesJson":".*Payments.*"\}$/);
    expect(app.agentAskedUnread).toBe(true);
    const look = (await app.look()).text;
    expect(app.agentAskedUnread).toBe(false);
    const line = look.split("\n").find((l) => l.startsWith("The user saved a domain map"))!;
    expect(line).toMatch(/^The user saved a domain map in the window \(\d+ rules?\); write it with your provider: apply_solution_config \{.*\}\. Then analyse again \(export_model \{.*\}\), so the city gets the domains\.$/);
    expect(line).toContain(call);
    // The analysis now carries the map (the provider may sort it): the request is done.
    const rules = JSON.parse(answer.type === "domainRules" ? answer.answer.json : "[]") as unknown[];
    const next = example();
    next.source.solution = sln;
    next.source.revision = "r2";
    next.analyses!.semantics!.domainRules = [...rules].reverse() as never;
    writeFileSync(modelPath, JSON.stringify(next));
    for (let i = 0; i < 200 && app.hub.modelStore?.model.source.revision !== "r2"; i++) await new Promise((r) => setTimeout(r, 25));
    expect(app.hub.modelStore?.model.source.revision).toBe("r2");
    expect((await app.look()).text).not.toContain("The user saved a domain map");
  });
});

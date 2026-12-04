/**
 * The city chronicle in the server with the state of use and the brownfields: `look` and the
 * window hear what is no longer used and which lots were left free, and nothing about use where an analysis had none.
 */

import { writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { Model } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

const FAST = { delayMs: 0, seenWriteMs: 10, endWriteMs: 10 };
const EXPORT = "m:Shop.Core|Shop.Billing.InvoiceService.Export(System.IO.Stream)";
const STATE = "t:Shop.Core|Shop.Billing.InvoiceState";

async function visit(ws: ReturnType<typeof shopWorkspace>, model: Model) {
  writeFileSync(ws.modelPath, JSON.stringify(model));
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, pollMs: 30, sources: false, lotWorker: false, compareWorker: false, chronicle: FAST });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await app.close();
  };
  cleanup.push(close);
  await app.open(ws.modelPath);
  await app.chronicle!.settled();
  return { app, close };
}

/** The shop with an analysis of use (everything used), at a new time of analysis. */
function judged(model: Model): Model {
  const m = structuredClone(model);
  m.analyses = { ...m.analyses, usage: { version: 4, roots: { entryPoint: 1 } } };
  m.source.analyzedAt = new Date().toISOString();
  return m;
}

/** Export of InvoiceService lost its last user; InvoiceState is gone from Shop.Billing, which stays. */
function changed(model: Model): Model {
  const m = structuredClone(model);
  m.members!.find((x) => x.id === EXPORT)!.usage = { state: "unused", confidence: "likely", reasons: ["noReferences"], depth: 0 };
  m.types = m.types.filter((t) => t.id !== STATE);
  m.edges = m.edges.filter((e) => e.from !== STATE && e.to !== STATE);
  m.members = m.members!.filter((x) => x.type !== STATE);
  m.source.analyzedAt = new Date(Date.now() + 1000).toISOString();
  return m;
}

describe("the city chronicle with the state of use and the brownfields", () => {
  it("tells look and the window what is no longer used and which lots were left free", async () => {
    const ws = shopWorkspace();
    const first = await visit(ws, judged(ws.model));
    await first.close();

    const second = await visit(ws, changed(judged(ws.model)));
    const look = (await second.app.look()).text;
    expect(look).toMatch(/Since your last visit \([^)]+\): 1 type removed; 1 member no longer used\. Details: codecivitas_look with changes\./);
    const full = (await second.app.look(undefined, { changes: true })).text;
    expect(full).toContain("State of use: no longer used (1 member).");
    expect(full).toContain("- Shop.Billing.InvoiceService = t:Shop.Core|Shop.Billing.InvoiceService (1 member no longer used)");
    expect(full).toContain("Brownfields (1 lot left free): Shop.Billing in Shop.Core (1).");
    const info = second.app.chronicle!.info()!;
    expect(info.report!.usage).toMatchObject({ members: { unused: 1, testsOnly: 0, used: 0 }, count: 1 });
    expect(info.report!.brownfields).toMatchObject({ left: 1, moved: 0, count: 1 });
  });

  it("says nothing about use when the analysis of the last visit had none", async () => {
    const ws = shopWorkspace();
    // The last visit saw an analysis without the state of use (another provider, or an export without it).
    const first = await visit(ws, structuredClone(ws.model));
    await first.close();
    const second = await visit(ws, changed(judged(ws.model)));
    const full = (await second.app.look(undefined, { changes: true })).text;
    expect(full).toMatch(/Since your last visit \([^)]+\): 1 type removed\./);
    expect(full).not.toMatch(/no longer used|now used|State of use/);
    expect(second.app.chronicle!.info()!.report!.usage).toBeUndefined();
    // The brownfield does not depend on it.
    expect(full).toContain("Brownfields (1 lot left free): Shop.Billing in Shop.Core (1).");
  });
});

/**
 * The city package is turned into text once per city, not once per view and
 * attach (L: 20 MB, 60–80 ms of blocking at every reload or second window). Trap: the text of an old city must never go
 * out for a new one, and a city that follows renames (`city.follow`) is its own message.
 */
import { writeFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerMessage } from "@codecivitas/core";
import { CodeCivitasServer } from "../src/app.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of cleanup.splice(0).reverse()) await c();
});

describe("the text of the city", () => {
  it("is made once for every view that attaches, and anew for a new city", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, chronicle: false, pollMs: 30 });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const stringify = vi.spyOn(JSON, "stringify");
    const cityTexts = () => stringify.mock.calls.filter(([m]) => (m as ServerMessage | null)?.type === "city").length;
    const views: FakeView[] = [];
    for (let i = 0; i < 4; i++) {
      const v = await FakeView.connect(app.url);
      cleanup.push(() => v.close());
      await v.next("city");
      views.push(v);
    }
    expect(cityTexts()).toBe(1);
    const first = views[0]!.messages.find((m) => m.type === "city")!;
    for (const v of views) expect(v.messages.find((m) => m.type === "city")).toEqual(first);
    // A new analysis: one new text for all four, the new city.
    const before = app.hub.modelStore;
    const next = structuredClone(ws.model);
    next.types[0]!.metrics.loc += 500;
    next.source.analyzedAt = new Date(Date.now() + 5000).toISOString();
    writeFileSync(ws.modelPath, JSON.stringify(next));
    await expect.poll(() => app.hub.modelStore !== before, { timeout: 5000 }).toBe(true);
    const cities = (v: FakeView) => v.messages.filter((m) => m.type === "city").length;
    await expect.poll(() => views.every((v) => cities(v) >= 2), { timeout: 5000 }).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    // Each city message is turned into text once for all four views (the old hub: once per view).
    expect(views.every((v) => cities(v) === cities(views[0]!))).toBe(true);
    expect(cityTexts()).toBe(cities(views[0]!));
    const sent = cityTexts();
    const late = await FakeView.connect(app.url);
    cleanup.push(() => late.close());
    const city = await late.next("city");
    expect(JSON.stringify(city.city)).toBe(JSON.stringify(app.hub.modelStore!.encodedCity));
    expect(cityTexts()).toBe(sent);
  });

  it("of the changes and of the chronicle is made once per message for every view too", { timeout: 30_000 }, async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, pollMs: 30 });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const stringify = vi.spyOn(JSON, "stringify");
    const texts = (type: string) => stringify.mock.calls.filter(([m]) => (m as ServerMessage | null)?.type === type).length;
    const views: FakeView[] = [];
    for (let i = 0; i < 4; i++) {
      const v = await FakeView.connect(app.url);
      cleanup.push(() => v.close());
      await v.next("city");
      views.push(v);
    }
    // A new analysis: the changes since the one before (pending, then made) and its chronicle.
    const next = structuredClone(ws.model);
    next.types[0]!.metrics.loc += 500;
    next.types[3]!.metrics.loc += 7;
    next.source.analyzedAt = new Date(Date.now() + 5000).toISOString();
    writeFileSync(ws.modelPath, JSON.stringify(next));
    const got = (v: FakeView, type: string) => v.messages.filter((m) => m.type === type);
    const made = (v: FakeView) => got(v, "changes").some((m) => m.type === "changes" && m.changes !== null && m.changes.types.length > 0);
    // A first visit: the chronicle says so ("first") after its pending word for the new analysis.
    const told = (v: FakeView) => {
      const said = got(v, "chronicle") as (ServerMessage & { type: "chronicle" })[];
      return said.some((m) => m.chronicle?.pending === true) && said.at(-1)?.chronicle?.pending !== true;
    };
    await expect.poll(() => views.every((v) => made(v) && told(v)), { timeout: 10_000 }).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    for (const type of ["changes", "chronicle"]) {
      const n = got(views[0]!, type).length;
      expect(n, type).toBeGreaterThan(0);
      expect(views.every((v) => got(v, type).length === n)).toBe(true);
      // The old endpoint: once per view (four times as many).
      expect(texts(type), type).toBe(n);
    }
    // A window that comes later gets the kept messages as they are, from the text made before.
    const sent = { changes: texts("changes"), chronicle: texts("chronicle") };
    const late = await FakeView.connect(app.url);
    cleanup.push(() => late.close());
    const changes = await late.next("changes");
    expect(changes).toEqual(got(views[0]!, "changes").pop());
    await expect.poll(() => got(late, "chronicle").length, { timeout: 5000 }).toBe(1);
    expect(got(late, "chronicle")[0]).toEqual(got(views[0]!, "chronicle").pop());
    expect({ changes: texts("changes"), chronicle: texts("chronicle") }).toEqual(sent);
  });
});

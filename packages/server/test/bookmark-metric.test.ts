/**
 * The metric of a bookmark and the lens it is shown in. The
 * window keeps a metric across lens changes and saves it with every bookmark, so a bookmark of the lens Overview often
 * carries the metric chosen in the lens Complexity before. Traps: such a bookmark made `codecivitas_show { bookmark }`
 * fail ("belongs to the lens complexity, not overview"), and so did a bookmark shown in a lens whose metrics the saved
 * one is not among (Hotspots over a bookmark with "members"); the agent cannot even clear `metric`.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { ServerMessage } from "@codecivitas/core";
import { bookmarkMetric, CodeCivitasServer } from "../src/app.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

async function withBookmarks(...bookmarks: Record<string, unknown>[]) {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false });
  cleanup.push(() => app.close());
  await app.open(ws.slnPath.replace("Shop.sln", "shop.model.json"));
  const v = await FakeView.connect(app.url);
  cleanup.push(() => v.close());
  for (const b of bookmarks) v.send({ type: "bookmark.save", bookmark: { select: [], focus: null, frame: ["d:Shop.Billing"], ...b } } as never);
  await expect.poll(() => app.hub.bookmarks?.list().length).toBe(bookmarks.length);
  return { app, v };
}

const lastScene = (v: FakeView) => v.messages.filter((m): m is ServerMessage & { type: "scene" } => m.type === "scene" && m.origin === "llm").at(-1)!.scene;

describe("a bookmark's metric in the lens it is shown in", () => {
  it("shows a bookmark of a lens without metrics with the metric it keeps for later", async () => {
    // As the window saves it after Complexity by lines, then back to Overview.
    const { app, v } = await withBookmarks({ name: "Start", lens: "overview", metric: "lines" });
    const shown = await app.show({}, "Start");
    expect(shown.confirmed).toBe(true);
    expect(shown.text).not.toMatch(/belongs to the lens/);
    expect(lastScene(v)).toMatchObject({ lens: "overview", metric: "lines" });
    expect(app.hub.scene).toMatchObject({ lens: "overview", metric: "lines" });
  });

  it("takes the default of a lens with other metrics, and says so", async () => {
    const { app, v } = await withBookmarks({ name: "Size", lens: "complexity", metric: "members" }, { name: "Layers", lens: "layers", metric: "role" });
    // Hotspots weighs complexity, cognitive, complexityMax or lines; "members" is the lens Complexity's only.
    const hot = await app.show({ lens: "hotspots" }, "Size");
    expect(hot.confirmed).toBe(true);
    expect(hot.text).toContain(`The bookmark's metric "members" is not one of the lens hotspots; it shows complexity.`);
    expect(lastScene(v).metric).toBeNull();
    expect(app.hub.scene.metric).toBeUndefined();
    // The other way round: a metric of Layers in the lens Complexity.
    const complexity = await app.show({ lens: "complexity" }, "Layers");
    expect(complexity.confirmed).toBe(true);
    expect(complexity.text).toContain(`The bookmark's metric "role" is not one of the lens complexity; it shows complexity.`);
    // In its own lens it applies as saved, without a word.
    const own = await app.show({}, "Size");
    expect(own.text).not.toContain("bookmark's metric");
    expect(app.hub.scene).toMatchObject({ lens: "complexity", metric: "members" });
  });

  it("lets the agent's own metric win, and still refuses one of the agent that does not fit", async () => {
    const { app } = await withBookmarks({ name: "Size", lens: "complexity", metric: "members" });
    const own = await app.show({ metric: "lines" }, "Size");
    expect(own.confirmed).toBe(true);
    expect(app.hub.scene).toMatchObject({ lens: "complexity", metric: "lines" });
    const wrong = await app.show({ lens: "hotspots", metric: "members" }, "Size");
    expect(wrong.confirmed).toBe(false);
    expect(wrong.text).toMatch(/is a metric of the lens complexity only/);
  });

  it("decides by the lens alone (bookmarkMetric)", () => {
    expect(bookmarkMetric("overview", "role", undefined)).toEqual({ value: "role" });
    expect(bookmarkMetric("hotspots", "lines", undefined)).toEqual({ value: "lines" });
    expect(bookmarkMetric("layers", "lines", undefined)).toMatchObject({ value: null, note: expect.stringContaining("it shows layer") });
    expect(bookmarkMetric("complexity", "members", "lines")).toEqual({});
    expect(bookmarkMetric("complexity", undefined, undefined)).toEqual({});
  });
});

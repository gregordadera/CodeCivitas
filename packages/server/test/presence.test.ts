/**
 * `ViewState.presentAt`, when the leading window came to the front (focus or
 * shown), is a sign of the user for the city chronicle, and nothing else. Traps: it must not count as a user
 * input, so a playing tour plays on, a step of the agent is not held, and a scene of the agent is not made a suggestion;
 * and the check of the view's state must not drop the field.
 */
import { afterEach, describe, expect, it } from "vitest";
import { CodeCivitasServer } from "../src/app.js";
import { readViewState } from "../src/hub.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("presentAt of the leading window", () => {
  it("is a sign of the user, and pauses nothing", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({ home: ws.home, openBrowser: false, sources: false, chronicle: false, ackTimeoutMs: 1500 });
    cleanup.push(() => app.close());
    await app.open(ws.modelPath);
    const v = await FakeView.connect(app.url);
    cleanup.push(() => v.close());
    const signs: [string, number][] = [];
    app.hub.signs = (kind, at) => signs.push([kind, at]);
    await app.tour({ do: "start", title: "T", stations: [{ text: "One.", scene: { select: ["InvoiceService"] } }, { text: "Two.", scene: { select: ["Invoice"] } }] });
    expect(app.tours.info?.state).toBe("playing");
    const now = Date.now();
    const state = (presentAt: number) => ({ type: "state", state: { scene: app.hub.scene, userActiveAt: 0, lastActions: [], inView: [], presentAt } }) as never;
    v.send(state(now));
    await pause(100);
    expect(signs).toEqual([["user", now]]);
    // The same moment again is no new sign; a later one is. A time in the future counts as now.
    v.send(state(now));
    v.send(state(now + 60_000));
    await pause(100);
    expect(signs.length).toBe(2);
    expect(signs[1]![1]).toBeLessThanOrEqual(Date.now());
    // Nothing else changed: the tour plays, the agent steps on at once and its scene is applied, not suggested.
    expect(app.tours.info?.state).toBe("playing");
    expect((await app.tour({ do: "next" })).text).toMatch(/^Station 2\/2: /);
    const shown = await app.show({ select: ["InvoiceController"] });
    expect(shown.confirmed).toBe(true);
    expect((readViewState({ scene: {}, presentAt: 5 }) as { presentAt?: number }).presentAt).toBe(5);
    expect((readViewState({ scene: {}, presentAt: "5" }) as { presentAt?: number }).presentAt).toBeUndefined();
  });
});

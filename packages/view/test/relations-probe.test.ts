// @vitest-environment happy-dom
/**
 * The click probe of the release benchmark (`relations-probe.ts`): a click counts only when the frame counter moved on
 * after the class was selected and its relations reached the renderer. A wait that ran out is a timeout that names its
 * step, never a time.
 */

import { afterEach, describe, expect, it } from "vitest";
import { ClickProbe, nextFrame } from "../src/app/relations-probe.js";
import type { ViewApp } from "../src/app/view-app.js";

const ID = "t:Shop.Core|Shop.Billing.Invoice";

/** The part of the app the probe reads: the scene's selection, the relations of the focus, and its listeners. */
function fakeApp() {
  const listeners = new Set<() => void>();
  const app = {
    scene: { select: [] as string[] },
    relationsInfo: { mode: "none" as "none" | "focus", pending: false, shown: 0 },
    subscribe(f: () => void) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    emit() {
      for (const f of [...listeners]) f();
    },
  };
  return app;
}

/** A renderer whose frame counter moves on every `everyMs` (or never, with null). */
function fakeRenderer(everyMs: number | null) {
  const r = { frameCount: 0, frame: async () => undefined, screenPoint: () => null, pick: () => null, stop: () => undefined as void };
  if (everyMs !== null) {
    const t = setInterval(() => r.frameCount++, everyMs);
    r.stop = () => clearInterval(t);
  }
  return r;
}

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((s) => s()));

/** Arms the probe, clicks, selects the class and hands its relations to the renderer. */
async function click(app: ReturnType<typeof fakeApp>, probe: ClickProbe, { select = true, relations = true } = {}) {
  probe.arm(ID, 400, 200);
  dispatchEvent(new PointerEvent("pointerdown"));
  if (select) {
    app.scene.select = [ID];
    app.relationsInfo = { mode: "focus", pending: !relations, shown: 7 };
  }
  app.emit();
  return probe.result();
}

describe("nextFrame: a drawn frame or a timeout, never a time for a timeout", () => {
  it("gives a time when the frame counter moves on", async () => {
    const r = fakeRenderer(10);
    stops.push(r.stop);
    const w = await nextFrame(r, 500);
    expect(w.drawn).toBe(true);
    expect(typeof w.at).toBe("number");
  });

  it("gives a timeout without a time when the frame counter stays", async () => {
    const r = fakeRenderer(null);
    expect(await nextFrame(r, 60)).toEqual({ drawn: false, at: null });
  });
});

describe("ClickProbe: only a frame drawn after the relations makes a click valid", () => {
  it("measures a click when the frame counter moves on", async () => {
    const app = fakeApp();
    const r = fakeRenderer(10);
    stops.push(r.stop);
    const t = await click(app, new ClickProbe(app as unknown as ViewApp, () => r));
    expect(t.status).toBe("shown");
    if (t.status !== "shown") return;
    expect(t.shownMs).toBeGreaterThanOrEqual(t.selectedMs);
    expect(t.arcs).toBe(7);
  });

  it("names a timeout at the frame when the frame counter stays at 0", async () => {
    const app = fakeApp();
    const r = fakeRenderer(null);
    const t = await click(app, new ClickProbe(app as unknown as ViewApp, () => r));
    expect(t).toMatchObject({ status: "timeout", stage: "frame", shownMs: null, arcs: 7 });
    expect(r.frameCount).toBe(0);
  });

  it("names a timeout at the relations when they do not reach the renderer, and at the selection without one", async () => {
    const app = fakeApp();
    const r = fakeRenderer(10);
    stops.push(r.stop);
    const probe = new ClickProbe(app as unknown as ViewApp, () => r);
    expect(await click(app, probe, { relations: false })).toMatchObject({ status: "timeout", stage: "relations", shownMs: null });
    const other = fakeApp();
    expect(await click(other, new ClickProbe(other as unknown as ViewApp, () => r), { select: false })).toMatchObject({ status: "timeout", stage: "selected", selectedMs: null, shownMs: null });
  });

  it("stops listening for a click armed again before its result was read", async () => {
    const app = fakeApp();
    const r = fakeRenderer(10);
    stops.push(r.stop);
    const probe = new ClickProbe(app as unknown as ViewApp, () => r);
    probe.arm(ID, 400, 200);
    // Armed again: the first one no longer listens, the press belongs to the second.
    const t = await click(app, probe);
    expect(t.status).toBe("shown");
  });

  it("measures the next click after one that timed out", async () => {
    const app = fakeApp();
    const r = { ...fakeRenderer(null) };
    const probe = new ClickProbe(app as unknown as ViewApp, () => r);
    expect((await click(app, probe)).status).toBe("timeout");
    app.scene.select = [];
    app.relationsInfo = { mode: "none", pending: false, shown: 0 };
    const t = setInterval(() => r.frameCount++, 10);
    stops.push(() => clearInterval(t));
    expect((await click(app, probe)).status).toBe("shown");
  });
});

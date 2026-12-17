/** The choice of folding data types in the panel Settings (`fold-choice.ts`, `konzept/19`). */
import { describe, expect, it } from "vitest";
import type { ModelStatus, ViewMessage } from "@codecivitas/core";
import { FoldRequests, foldSection } from "../src/app/fold-choice.js";

const ready = (dataTypes?: ModelStatus["dataTypes"]): ModelStatus => ({ state: "ready", solution: "shop", ...(dataTypes ? { dataTypes } : {}) }) as ModelStatus;

function requests() {
  const sent: ViewMessage[] = [];
  let timeout: (() => void) | null = null;
  let changed = 0;
  let id = 0;
  const r = new FoldRequests((m) => void sent.push(m), () => `v${++id}`, () => void changed++, (run) => {
    timeout = run;
    return () => (timeout = null);
  });
  return { r, sent, fire: () => timeout?.(), changed: () => changed };
}

describe("the choice of folding data types", () => {
  it("is offered only where the status names data types", () => {
    expect(foldSection(ready(), { asking: null, note: null })).toBeNull();
    const s = foldSection(ready({ count: 12, folded: true }), { asking: null, note: null })!;
    expect(s.options.map((o) => [o.fold, o.on])).toEqual([[true, true], [false, false]]);
    expect(s.intro).toContain("12");
  });

  it("sends the choice once, shows the server's state and ends with the status that names it", () => {
    const { r, sent } = requests();
    expect(r.choose(true, ready({ count: 3, folded: true }))).toBe(false);
    expect(r.choose(false, ready())).toBe(false);
    expect(r.choose(false, ready({ count: 3, folded: true }))).toBe(true);
    expect(r.choose(false, ready({ count: 3, folded: true }))).toBe(false);
    expect(sent).toEqual([{ type: "fold", requestId: "v1", fold: false }]);
    expect(foldSection(ready({ count: 3, folded: true }), r)!.options.every((o) => o.disabled)).toBe(true);
    r.statusChanged(ready({ count: 3, folded: true }));
    expect(r.asking).toBe(false);
    r.statusChanged(ready({ count: 3, folded: false }));
    expect(r.asking).toBeNull();
  });

  it("frees the choice on a refusal or without an answer, and says why", () => {
    const a = requests();
    a.r.choose(false, ready({ count: 3, folded: true }));
    expect(a.r.receive({ type: "error", requestId: "v1", code: "nothing", message: "This city has no data types to fold." })).toBe(true);
    expect(a.r.asking).toBeNull();
    expect(a.r.note).toContain("no data types");
    const b = requests();
    b.r.choose(false, ready({ count: 3, folded: true }));
    b.fire();
    expect(b.r.asking).toBeNull();
    expect(foldSection(ready({ count: 3, folded: true }), b.r)!.note).toBe(b.r.note);
  });
});

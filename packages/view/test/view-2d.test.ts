import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../src/i18n/i18n.js";
import {
  map2dNote,
  map2dParagraphs,
  map2dTitle,
  VIEW_COOKIE,
  viewChoice,
  ViewControl,
  type ViewStorage,
} from "../src/app/view-mode.js";
import { SwitchingRenderer, type CountingRenderer } from "../src/render/switch-renderer.js";
import {
  CONTEXT_LOSSES_MAX,
  CONTEXT_WAIT_MS,
  ContextWatch,
  givesWayToSoftware,
  isSoftwareRenderer,
  parseViewSetting,
  startsFlat,
  webgl2Available,
} from "../src/render/view-choice.js";
import { cityKey, fineArcsLegend, legendItems } from "../src/ui/panels.js";
import { sampleCity } from "./helpers.js";

afterEach(() => {
  setLocale("en");
  vi.useRealTimers();
});

describe("choosing the view", () => {
  it("reads the setting and starts the map only when chosen", () => {
    expect(parseViewSetting("2d")).toBe("2d");
    expect(parseViewSetting(" 3D ")).toBe("3d");
    expect(parseViewSetting("map")).toBeNull();
    expect(parseViewSetting(null)).toBeNull();
    expect(startsFlat("2d")).toBe(true);
    expect(startsFlat("auto")).toBe(false);
  });

  it("knows the renderers that draw 3D in software", () => {
    expect(isSoftwareRenderer("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)")).toBe(true);
    expect(isSoftwareRenderer("llvmpipe (LLVM 15.0.7, 256 bits)")).toBe(true);
    expect(isSoftwareRenderer("ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)")).toBe(true);
    expect(isSoftwareRenderer("ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)")).toBe(false);
    expect(isSoftwareRenderer("Apple M2")).toBe(false);
    // Only Auto gives way to a software renderer; a chosen 3D city stays.
    expect(givesWayToSoftware("auto", "SwiftShader")).toBe(true);
    expect(givesWayToSoftware("3d", "SwiftShader")).toBe(false);
  });

  it("waits for a lost context, and gives up after a while or after too many losses", () => {
    const w = new ContextWatch();
    expect(w.away).toBe(false);
    expect(w.due()).toBeNull();
    w.lost(1000);
    expect(w.away).toBe(true);
    expect(w.due()).toBe(1000 + CONTEXT_WAIT_MS);
    expect(w.failed(1000 + CONTEXT_WAIT_MS - 1)).toBe(false);
    expect(w.failed(1000 + CONTEXT_WAIT_MS)).toBe(true);
    w.restored();
    expect(w.away).toBe(false);
    expect(w.failed(1000 + CONTEXT_WAIT_MS)).toBe(false);
    const many = new ContextWatch();
    for (let k = 0; k < CONTEXT_LOSSES_MAX; k++) {
      many.lost(k * 1000);
      if (k < CONTEXT_LOSSES_MAX - 1) many.restored();
    }
    expect(many.failed((CONTEXT_LOSSES_MAX - 1) * 1000)).toBe(true);
  });

  it("asks the browser for WebGL 2 on a canvas of its own and gives it back", () => {
    let lost = 0;
    const gl = { getExtension: (name: string) => (name === "WEBGL_lose_context" ? { loseContext: () => lost++ } : null) };
    const doc = (context: unknown) => ({ createElement: () => ({ width: 0, height: 0, getContext: () => context }) as unknown as HTMLCanvasElement });
    expect(webgl2Available(doc(gl))).toBe(true);
    expect(lost).toBe(1);
    expect(webgl2Available(doc(null))).toBe(false);
    expect(webgl2Available({ createElement: () => { throw new Error("no DOM"); } })).toBe(false);
  });

  it("remembers the setting; the address wins for this window and is not remembered", () => {
    const kept = new Map<string, string>();
    const storage: ViewStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
    expect(new ViewControl(storage).setting).toBe("auto");
    const c = new ViewControl(storage);
    c.set("2d");
    expect(kept.get(VIEW_COOKIE)).toBe("2d");
    expect(new ViewControl(storage).setting).toBe("2d");
    expect(new ViewControl(storage, "3d").setting).toBe("3d");
    expect(kept.get(VIEW_COOKIE)).toBe("2d");
    expect(new ViewControl(storage, "nonsense").setting).toBe("2d");
    const broken: ViewStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    const b = new ViewControl(broken);
    b.set("3d");
    expect(b.setting).toBe("3d");
  });
});

describe("words of the 2D view", () => {
  it("says quietly why the map shows, in both languages", () => {
    expect(map2dNote("no-webgl").headline).toBe("2D view: no GPU available");
    expect(map2dNote("chosen").headline).toBe("2D view");
    expect(map2dNote("software", "llvmpipe").reason).toContain("llvmpipe");
    expect(map2dTitle("context-lost")).toContain("lost");
    setLocale("de");
    expect(map2dNote("no-webgl").headline).toBe("2D-Ansicht: keine GPU verfügbar");
    expect(viewChoice("2d")).toBe("2D-Karte");
  });

  it("explains in Settings what the map shows, what the browser said and how to get the city back", () => {
    expect(map2dParagraphs(null, "", "auto")).toEqual([]);
    const p = map2dParagraphs("no-webgl", "Error creating WebGL context.", "auto");
    expect(p[0]).toMatch(/^2D view: no GPU available\. /);
    expect(p.some((s) => s.includes("Error creating WebGL context."))).toBe(true);
    expect(p.at(-1)).toContain("loads again");
    // Without a word from the browser no such line; chosen in Settings, no reload hint.
    expect(map2dParagraphs("no-webgl", "", "auto").some((s) => s.includes("browser said"))).toBe(false);
    expect(map2dParagraphs("chosen", "", "2d").some((s) => s.includes("loads again"))).toBe(false);
  });

  it("names brightness in the legend on the map, not height, windows, people or cars", () => {
    const city = sampleCity("S");
    const flat = legendItems("project", "overview", city, undefined, null, false, false, true).map((i) => i.text);
    const town = legendItems("project", "overview", city, undefined, null, false, false, false).map((i) => i.text);
    expect(town).toContain("height: lines of code");
    expect(flat).not.toContain("height: lines of code");
    expect(flat).toContain("lighter: more lines of code");
    expect(flat.length).toBeLessThan(town.length);
    const key = cityKey(city, false, false, false, true);
    expect(key[0]!.title).toBe("On the map");
    expect(key.map((s) => s.title)).not.toContain("Windows and doors");
    expect(key.find((s) => s.title === "Buildings")!.entries.every((e) => e.look === undefined)).toBe(true);
  });

  it("says in the legend how many more arcs there are than the map draws in full", () => {
    // Nothing while every arc is drawn in full, and for a renderer that does not say.
    expect(fineArcsLegend(undefined)).toEqual([]);
    expect(fineArcsLegend({ shown: 110, fine: 0 })).toEqual([]);
    const [item] = fineArcsLegend({ shown: 2000, fine: 1800 });
    expect(item!.swatch).toBe("line");
    expect(item!.line).toBe("1,800 more arcs as fine lines");
    expect(item!.text).toBe("The 200 strongest arcs are drawn in full (most places in the code first, then nearest to the selection); 1,800 more are fine lines.");
    expect(fineArcsLegend({ shown: 201, fine: 1 })[0]!.line).toBe("1 more arc as a fine line");
    // Another ink at night, so the sample is seen on the dark bar.
    expect(fineArcsLegend({ shown: 2000, fine: 1800 }, true)[0]!.color).not.toBe(item!.color);
    setLocale("de");
    const [de] = fineArcsLegend({ shown: 2000, fine: 1800 });
    expect(de!.line).toBe("1.800 weitere Bögen als feine Linien");
    expect(de!.text).toBe("Die 200 stärksten Bögen sind voll gezeichnet (zuerst die mit den meisten Stellen im Code, dann die nächsten an der Auswahl); 1.800 weitere sind feine Linien.");
    expect(fineArcsLegend({ shown: 201, fine: 1 })[0]!.line).toBe("1 weiterer Bogen als feine Linie");
  });
});

/** A renderer that only records what it is told. */
function fake(options: { mountThrows?: string; gpu?: string } = {}): CountingRenderer & { calls: string[] } {
  const calls: string[] = [];
  const target: Record<string, unknown> = { frameCount: 0, calls };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop as string];
      if (typeof prop !== "string" || prop === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push(prop);
        switch (prop) {
          case "mount":
            if (options.mountThrows) throw new Error(options.mountThrows);
            return undefined;
          case "stats":
            return { gpu: options.gpu ?? "ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)" };
          case "groundView":
            return null;
          case "onCameraChange":
          case "onDetailChange":
            return () => {};
          case "frame":
          case "grow":
            return Promise.resolve();
          case "pick":
            return args.length;
          default:
            return undefined;
        }
      };
    },
  }) as unknown as CountingRenderer & { calls: string[] };
}

function canvas(): HTMLCanvasElement {
  return new EventTarget() as unknown as HTMLCanvasElement;
}

describe("the renderer that switches to the map", () => {
  it("draws the 3D city where it starts", () => {
    const three = fake();
    const r = new SwitchingRenderer({ setting: "auto", create3d: () => three, create2d: () => fake() });
    r.mount(canvas());
    expect(r.mode).toEqual({ mode: "3d", reason: null, detail: "" });
    expect(r.active).toBe(three);
    expect(three.calls).toContain("mount");
  });

  it("starts the map when WebGL cannot start, before anything is loaded, with what the browser said", () => {
    const three = fake({ mountThrows: "Error creating WebGL context." });
    const flat = fake();
    const reasons: string[] = [];
    const r = new SwitchingRenderer({ setting: "auto", create3d: () => three, create2d: (why) => (reasons.push(why), flat) });
    r.mount(canvas());
    expect(r.mode).toEqual({ mode: "2d", reason: "no-webgl", detail: "Error creating WebGL context." });
    expect(r.active).toBe(flat);
    expect(reasons).toEqual(["no-webgl"]);
    expect(three.calls).toContain("dispose");
  });

  it("does not let the 3D city try where the browser has no WebGL 2", () => {
    const three = fake();
    const flat = fake();
    const r = new SwitchingRenderer({ setting: "3d", create3d: () => three, create2d: () => flat, webgl: () => false });
    r.mount(canvas());
    expect(r.mode).toEqual({ mode: "2d", reason: "no-webgl", detail: "" });
    expect(three.calls).not.toContain("mount");
    expect(flat.calls).toContain("mount");
  });

  it("gives way to the map for a software renderer in Auto only", () => {
    const auto = new SwitchingRenderer({ setting: "auto", create3d: () => fake({ gpu: "SwiftShader" }), create2d: () => fake() });
    auto.mount(canvas());
    expect(auto.mode).toMatchObject({ mode: "2d", reason: "software", detail: "SwiftShader" });
    const chosen = new SwitchingRenderer({ setting: "3d", create3d: () => fake({ gpu: "SwiftShader" }), create2d: () => fake() });
    chosen.mount(canvas());
    expect(chosen.mode.mode).toBe("3d");
  });

  it("shows the map when chosen, without making the 3D city", () => {
    const create3d = vi.fn(() => fake());
    const r = new SwitchingRenderer({ setting: "2d", create3d, create2d: () => fake() });
    r.mount(canvas());
    expect(r.mode).toEqual({ mode: "2d", reason: "chosen", detail: "" });
    expect(create3d).not.toHaveBeenCalled();
  });

  it("hands the map all it was told when it switches, and says so", () => {
    const three = fake();
    const flat = fake();
    const r = new SwitchingRenderer({ setting: "auto", create3d: () => three, create2d: () => flat });
    r.mount(canvas());
    const modes: string[] = [];
    let cameras = 0;
    r.onModeChange((m) => modes.push(`${m.mode}:${m.reason}`));
    r.onCameraChange(() => cameras++);
    r.setDaylight("dusk");
    r.setMapView(false);
    r.load(sampleCity("S"));
    r.setStates(new Uint8Array(3));
    r.setColors(null);
    r.setArcs([]);
    r.setCutaway(null);
    r.showFlat("context-lost");
    expect(modes).toEqual(["2d:context-lost"]);
    expect(cameras).toBe(1);
    expect(three.calls).toContain("dispose");
    expect(flat.calls).toEqual(expect.arrayContaining(["mount", "setDaylight", "setMapView", "load", "setStates", "setColors", "setArcs"]));
    expect(flat.calls.indexOf("load")).toBeLessThan(flat.calls.indexOf("setStates"));
    // Further calls go to the map; a second switch changes nothing.
    r.pick(1, 2);
    expect(flat.calls.at(-1)).toBe("pick");
    r.showFlat("software");
    expect(modes).toEqual(["2d:context-lost"]);
  });

  it("turns to the map when the context stays away, not when it comes back or the view rests", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const c = canvas();
    const r = new SwitchingRenderer({ setting: "auto", create3d: () => fake(), create2d: () => fake() });
    r.mount(c);
    c.dispatchEvent(new Event("webglcontextlost"));
    vi.advanceTimersByTime(CONTEXT_WAIT_MS / 2);
    c.dispatchEvent(new Event("webglcontextrestored"));
    vi.advanceTimersByTime(CONTEXT_WAIT_MS * 2);
    expect(r.mode.mode).toBe("3d");
    // A view that rests gives its context back on purpose.
    r.suspend();
    c.dispatchEvent(new Event("webglcontextlost"));
    vi.advanceTimersByTime(CONTEXT_WAIT_MS * 2);
    expect(r.mode.mode).toBe("3d");
    r.resume();
    c.dispatchEvent(new Event("webglcontextlost"));
    vi.advanceTimersByTime(CONTEXT_WAIT_MS + 100);
    expect(r.mode).toMatchObject({ mode: "2d", reason: "context-lost" });
  });

  it("takes no notice of the context the 3D city gives back as it makes way for the map", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const c = canvas();
      const three = fake();
      // Giving the context back: the canvas says it was lost, at once and again a moment later.
      const dispose = () => {
        c.dispatchEvent(new Event("webglcontextlost"));
        setTimeout(() => c.dispatchEvent(new Event("webglcontextlost")), 0);
      };
      const made: string[] = [];
      const r = new SwitchingRenderer({ setting: "auto", create3d: () => new Proxy(three, { get: (t, p) => (p === "dispose" ? dispose : Reflect.get(t, p)) }), create2d: (why) => (made.push(why), fake()) });
      r.mount(c);
      const modes: string[] = [];
      r.onModeChange((m) => modes.push(`${m.mode}:${m.reason}`));
      r.showFlat("software");
      // Only the second report of the loss is due; no watch for the context's return.
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(CONTEXT_WAIT_MS * 2);
      expect(made).toEqual(["software"]);
      expect(modes).toEqual(["2d:software"]);
      expect(r.mode).toMatchObject({ mode: "2d", reason: "software" });
      // Nothing waits for the context to come back.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

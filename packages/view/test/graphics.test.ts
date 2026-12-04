import { describe, expect, it } from "vitest";
import { cookieStorage } from "../src/app/browser-env.js";
import {
  GRAPHICS_AUTO_COOKIE,
  GRAPHICS_COOKIE,
  GRAPHICS_SETTINGS,
  GraphicsControl,
  graphicsChoice,
  graphicsCommandLabel,
  graphicsHint,
  graphicsSwitch,
  parseGraphicsLevel,
  parseGraphicsSetting,
} from "../src/app/graphics.js";

/** A document that keeps cookies the way a browser does: an assignment sets one cookie, reading lists all. */
function cookieDocument(initial: Record<string, string> = {}): Document & { jar: Map<string, string>; written: string[] } {
  const jar = new Map(Object.entries(initial));
  const written: string[] = [];
  return {
    jar,
    written,
    get cookie() {
      return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    set cookie(text: string) {
      written.push(text);
      const pair = text.split(";")[0]!;
      const at = pair.indexOf("=");
      jar.set(pair.slice(0, at).trim(), pair.slice(at + 1));
    },
  } as unknown as Document & { jar: Map<string, string>; written: string[] };
}

describe("graphics setting", () => {
  it("knows auto and five levels, and auto is what anything unknown means", () => {
    expect(GRAPHICS_SETTINGS).toEqual(["auto", 1, 2, 3, 4, 5]);
    expect(parseGraphicsSetting("auto")).toBe("auto");
    expect(parseGraphicsSetting("1")).toBe(1);
    expect(parseGraphicsSetting("5")).toBe(5);
    for (const other of [null, undefined, "", "0", "6", "3.5", "33", " 3", "high", "Auto"]) expect(parseGraphicsSetting(other)).toBe("auto");
  });

  it("reads the level the automatic found, level 3 for a new user", () => {
    expect(parseGraphicsLevel("4")).toBe(4);
    for (const other of [null, undefined, "", "auto", "0", "9"]) expect(parseGraphicsLevel(other)).toBe(3);
  });

  it("names the choices", () => {
    expect(graphicsChoice("auto", 4)).toBe("Auto (4 now)");
    expect(graphicsChoice(3, 4)).toBe("3 · Medium");
    expect(graphicsCommandLabel("auto", 2)).toBe("Graphics: Auto (2 now)");
    expect(GRAPHICS_SETTINGS.filter((s) => s !== "auto").map((s) => graphicsCommandLabel(s, 3))).toEqual([
      "Graphics: 1 · Lowest",
      "Graphics: 2 · Low",
      "Graphics: 3 · Medium",
      "Graphics: 4 · High",
      "Graphics: 5 · Highest",
    ]);
    expect(graphicsHint("auto")).not.toBe("");
    expect(graphicsHint(1)).toContain("fastest");
  });

  it("shows the level in force next to Auto", () => {
    expect(graphicsSwitch("auto", 4).text).toBe("Auto · 4");
    expect(graphicsSwitch("auto", 4).title).toBe("Graphics: Auto, level 4 of 5 now. Click to choose.");
    expect(graphicsSwitch("auto", 2, 6.24).title).toBe("Graphics: Auto, level 2 of 5 now, a frame took 6.2 ms. Click to choose.");
    expect(graphicsSwitch(5, 5).text).toBe("5");
    expect(graphicsSwitch(5, 5, 3).title).toBe("Graphics: level 5 of 5 (highest). Click to choose.");
  });
});

describe("graphics control and its cookies", () => {
  it("starts with auto at level 3 and writes no cookie for that", () => {
    const doc = cookieDocument();
    const control = new GraphicsControl(cookieStorage(doc));
    expect(control.setting).toBe("auto");
    expect(control.autoLevel).toBe(3);
    expect(doc.written).toEqual([]);
  });

  it("remembers a chosen level in a cookie for the host", () => {
    const doc = cookieDocument();
    const control = new GraphicsControl(cookieStorage(doc));
    control.set(2);
    expect(control.setting).toBe(2);
    expect(doc.jar.get(GRAPHICS_COOKIE)).toBe("2");
    expect(doc.written[0]).toContain("Path=/");
    expect(doc.written[0]).toContain("SameSite=Strict");
    expect(new GraphicsControl(cookieStorage(doc)).setting).toBe(2);
    control.set("auto");
    expect(doc.jar.get(GRAPHICS_COOKIE)).toBe("auto");
    expect(new GraphicsControl(cookieStorage(doc)).setting).toBe("auto");
  });

  it("remembers what the automatic found, so the next window starts there", () => {
    const doc = cookieDocument();
    const control = new GraphicsControl(cookieStorage(doc));
    control.noteLevel(3);
    expect(doc.written).toEqual([]);
    control.noteLevel(4);
    expect(doc.jar.get(GRAPHICS_AUTO_COOKIE)).toBe("4");
    control.noteLevel(4);
    expect(doc.written).toHaveLength(1);
    const next = new GraphicsControl(cookieStorage(doc));
    expect(next.setting).toBe("auto");
    expect(next.autoLevel).toBe(4);
  });

  it("does not take a fixed level for what the automatic found", () => {
    const doc = cookieDocument({ [GRAPHICS_AUTO_COOKIE]: "4" });
    const control = new GraphicsControl(cookieStorage(doc));
    control.set(1);
    control.noteLevel(1);
    expect(doc.jar.get(GRAPHICS_AUTO_COOKIE)).toBe("4");
    control.set("auto");
    expect(control.autoLevel).toBe(4);
  });

  it("ignores cookies it does not understand and lives without a place to remember", () => {
    const doc = cookieDocument({ [GRAPHICS_COOKIE]: "ultra", [GRAPHICS_AUTO_COOKIE]: "11" });
    const control = new GraphicsControl(cookieStorage(doc));
    expect(control.setting).toBe("auto");
    expect(control.autoLevel).toBe(3);

    const none = new GraphicsControl(null);
    none.set(5);
    expect(none.setting).toBe(5);
    const broken = new GraphicsControl({
      getItem() {
        throw new Error("no cookies");
      },
      setItem() {
        throw new Error("no cookies");
      },
    });
    expect(broken.setting).toBe("auto");
    broken.set(4);
    broken.noteLevel(2);
    expect(broken.setting).toBe(4);
  });
});

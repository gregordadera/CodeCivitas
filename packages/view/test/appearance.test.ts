import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APPEARANCE_COOKIE,
  APPEARANCE_SETTINGS,
  AppearanceControl,
  appearanceChoice,
  appearanceCommandLabel,
  appearanceSwitch,
  DARK_CLASS,
  parseAppearanceSetting,
  resolveAppearance,
  type AppearanceSetting,
  type SystemAppearance,
} from "../src/app/appearance.js";
import { browserSystemAppearance, cookieStorage } from "../src/app/browser-env.js";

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

/** The system preference, to be changed by a test while the control listens. */
function fakeSystem(dark = false) {
  const listeners = new Set<() => void>();
  const system: SystemAppearance & { set(dark: boolean): void; listening: number } = {
    dark: () => dark,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      dark = next;
      for (const l of [...listeners]) l();
    },
    get listening() {
      return listeners.size;
    },
  };
  return system;
}

describe("appearance setting", () => {
  it("knows three steps, and auto is what anything unknown means", () => {
    expect(APPEARANCE_SETTINGS).toEqual(["auto", "light", "dark"]);
    expect(parseAppearanceSetting("light")).toBe("light");
    expect(parseAppearanceSetting("dark")).toBe("dark");
    for (const value of ["auto", "", "DARK", "night", null, undefined]) expect(parseAppearanceSetting(value)).toBe("auto");
  });

  it("resolves auto with the system and lets light and dark stand", () => {
    expect(resolveAppearance("auto", false)).toBe("light");
    expect(resolveAppearance("auto", true)).toBe("dark");
    for (const system of [false, true]) {
      expect(resolveAppearance("light", system)).toBe("light");
      expect(resolveAppearance("dark", system)).toBe("dark");
    }
  });

  it("says in the switch what applies now, also while the system decides", () => {
    expect(appearanceSwitch("auto", "dark")).toMatchObject({ icon: "☾", text: "Auto" });
    expect(appearanceSwitch("auto", "light")).toMatchObject({ icon: "☀", text: "Auto" });
    expect(appearanceSwitch("auto", "dark").title).toContain("dark now");
    expect(appearanceSwitch("dark", "dark")).toMatchObject({ icon: "☾", text: "" });
    expect(appearanceSwitch("light", "light")).toMatchObject({ icon: "☀", text: "" });
    expect(appearanceCommandLabel("auto", "dark")).toBe("Appearance: Auto (dark now)");
    expect(appearanceCommandLabel("light", "dark")).toBe("Appearance: Light");
    expect(appearanceCommandLabel("dark", "light")).toBe("Appearance: Dark");
    expect(appearanceChoice("auto", "light")).toBe("Auto (light now)");
    expect(appearanceChoice("dark", "light")).toBe("Dark");
  });
});

describe("AppearanceControl", () => {
  it("starts on auto without a cookie and follows the system while it changes", () => {
    const system = fakeSystem(false);
    const control = new AppearanceControl(cookieStorage(cookieDocument()), system);
    const seen: string[] = [];
    control.subscribe((a) => seen.push(a));
    expect(control.setting).toBe("auto");
    expect(control.appearance).toBe("light");

    system.set(true);
    expect(control.appearance).toBe("dark");
    system.set(true); // the system reports again without a change
    system.set(false);
    expect(control.appearance).toBe("light");
    // One change of the system is exactly one change of the appearance.
    expect(seen).toEqual(["dark", "light"]);
  });

  it("starts dark on auto if the system is dark", () => {
    expect(new AppearanceControl(null, fakeSystem(true)).appearance).toBe("dark");
  });

  it("keeps light and dark whatever the system does", () => {
    const system = fakeSystem(false);
    const control = new AppearanceControl(cookieStorage(cookieDocument({ [APPEARANCE_COOKIE]: "dark" })), system);
    const seen: string[] = [];
    control.subscribe((a) => seen.push(a));
    expect(control.setting).toBe("dark");
    expect(control.appearance).toBe("dark");
    system.set(true);
    system.set(false);
    expect(control.appearance).toBe("dark");
    expect(seen).toEqual([]);

    control.set("light");
    system.set(true);
    expect(control.appearance).toBe("light");
    expect(seen).toEqual(["light"]);
  });

  it("writes the choice to the cookie and reads it back in the next window", () => {
    const doc = cookieDocument({ codecivitas_minimap: "0" });
    const control = new AppearanceControl(cookieStorage(doc), fakeSystem(false));
    control.set("dark");
    expect(doc.jar.get(APPEARANCE_COOKIE)).toBe("dark");
    // A cookie of the host, not of the port, and one that outlives the session.
    expect(doc.written.at(-1)).toMatch(/Max-Age=\d+; Path=\/; SameSite=Strict/);
    expect(doc.jar.get("codecivitas_minimap")).toBe("0");

    const next = new AppearanceControl(cookieStorage(doc), fakeSystem(false));
    expect(next.setting).toBe("dark");
    expect(next.appearance).toBe("dark");

    next.set("auto");
    expect(doc.jar.get(APPEARANCE_COOKIE)).toBe("auto");
    expect(new AppearanceControl(cookieStorage(doc), fakeSystem(true)).appearance).toBe("dark");
    expect(new AppearanceControl(cookieStorage(doc), fakeSystem(false)).appearance).toBe("light");
  });

  it("knows what auto would lead to while another setting applies", () => {
    const system = fakeSystem(false);
    const control = new AppearanceControl(null, system);
    control.set("dark");
    expect(control.appearance).toBe("dark");
    expect(control.system).toBe("light");
    system.set(true);
    expect(control.system).toBe("dark");
  });

  it("tells the window when only the setting changed: the switch reads differently", () => {
    const control = new AppearanceControl(null, fakeSystem(true));
    let calls = 0;
    control.subscribe(() => calls++);
    control.set("dark"); // auto was dark already
    expect(control.appearance).toBe("dark");
    expect(calls).toBe(1);
  });

  it("works without a place to remember, and with one that fails", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    const control = new AppearanceControl(broken, fakeSystem(false));
    expect(control.setting).toBe("auto");
    control.set("dark");
    expect(control.appearance).toBe("dark");
  });

  it("stops listening to the system when disposed", () => {
    const system = fakeSystem(false);
    const control = new AppearanceControl(null, system);
    expect(system.listening).toBe(1);
    control.dispose();
    expect(system.listening).toBe(0);
  });
});

describe("system appearance of the browser", () => {
  it("reads prefers-color-scheme and hears its changes", () => {
    let listener: (() => void) | null = null;
    const query = { matches: false, addEventListener: (_: string, l: () => void) => (listener = l), removeEventListener: () => (listener = null) };
    const asked: string[] = [];
    const win = { matchMedia: (q: string) => (asked.push(q), query) } as unknown as Window;
    const system = browserSystemAppearance(win);
    expect(asked).toEqual(["(prefers-color-scheme: dark)"]);
    expect(system.dark()).toBe(false);
    let heard = 0;
    const stop = system.onChange(() => heard++);
    query.matches = true;
    listener!();
    expect(system.dark()).toBe(true);
    expect(heard).toBe(1);
    stop();
    expect(listener).toBeNull();
  });

  it("counts a browser without the media query as light", () => {
    const system = browserSystemAppearance({} as Window);
    expect(system.dark()).toBe(false);
    expect(system.onChange(() => {})()).toBeUndefined();
  });
});

describe("the first paint of the window page", () => {
  const html = readFileSync(new URL("../window/index.html", import.meta.url), "utf8");
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";

  /** Runs the lines in the head of the page and says whether they asked for the dark colours. */
  const firstPaint = (cookie: string, systemDark: boolean | null): boolean => {
    const classes = new Set<string>();
    const doc = { cookie, documentElement: { classList: { add: (c: string) => classes.add(c) } } };
    const matchMedia = systemDark === null ? undefined : (q: string) => ({ matches: q === "(prefers-color-scheme: dark)" && systemDark });
    new Function("document", "matchMedia", script)(doc, matchMedia);
    return classes.has(DARK_CLASS);
  };

  it("decides before the style sheet and before any module", () => {
    expect(script).toContain(APPEARANCE_COOKIE);
    expect(html.indexOf("<script>")).toBeLessThan(html.indexOf("<style>"));
    expect(html.indexOf("<script>")).toBeLessThan(html.indexOf('type="module"'));
  });

  it("agrees with the setting for every cookie and system", () => {
    const cookies: [string, AppearanceSetting][] = [
      ["", "auto"],
      [`${APPEARANCE_COOKIE}=auto`, "auto"],
      [`${APPEARANCE_COOKIE}=light`, "light"],
      [`${APPEARANCE_COOKIE}=dark`, "dark"],
      [`codecivitas_minimap=0; ${APPEARANCE_COOKIE}=dark; codecivitas_seen=abc`, "dark"],
      [`codecivitas_seen=abc; ${APPEARANCE_COOKIE}=light`, "light"],
      // Another cookie that only ends like ours, and a value that is not one of the three.
      [`x${APPEARANCE_COOKIE}=dark`, "auto"],
      [`${APPEARANCE_COOKIE}=darkness`, "auto"],
    ];
    for (const [cookie, setting] of cookies) {
      expect(parseAppearanceSetting(cookieStorage({ cookie } as Document).getItem(APPEARANCE_COOKIE)), cookie).toBe(setting);
      for (const systemDark of [false, true]) {
        expect(firstPaint(cookie, systemDark), `${cookie} / system ${systemDark ? "dark" : "light"}`).toBe(resolveAppearance(setting, systemDark) === "dark");
      }
    }
  });

  it("is light in a browser without the media query", () => {
    expect(firstPaint("", null)).toBe(false);
    expect(firstPaint(`${APPEARANCE_COOKIE}=dark`, null)).toBe(true);
  });
});

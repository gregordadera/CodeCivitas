/**
 * The setting Motion: the user decides and the system only suggests; one source for the whole view; the note that
 * says why nothing moves; and the page, whose first paint and style sheet follow the same rule.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserFirstStartEnv, browserSystemMotion, cookieStorage } from "../src/app/browser-env.js";
import {
  detectMotionSystem,
  MOTION_NOTICE_KEY,
  MotionControl,
  MotionNotice,
  motionChoice,
  motionCommandLabel,
  motionNoticeView,
  motionSettingsLines,
  motionSystemOf,
  systemMotionPlace,
  windowsOf,
  type MotionSystem,
} from "../src/app/motion.js";
import { withLocale } from "../src/i18n/i18n.js";
import { lifeStands } from "../src/render/life-motion.js";
import {
  MOTION_COOKIE,
  MOTION_SETTINGS,
  onMotionChange,
  parseMotionSetting,
  REDUCED_MOTION_CLASS,
  reducedMotion,
  resolveReducedMotion,
  setMotionSource,
  type MotionSetting,
} from "../src/render/motion-pref.js";
import { MemoryStorage } from "./first-start-fakes.js";
import { readWindowSource } from "./window-source.js";

/** Storage in which the user chose a setting before (nothing stored means the default, on). */
function chose(setting: MotionSetting) {
  const storage = new MemoryStorage();
  storage.setItem(MOTION_COOKIE, setting);
  return storage;
}

/** A system whose preference a test can change while the window is open. */
function fakeSystem(reduced = false) {
  const listeners = new Set<() => void>();
  return {
    state: { reduced },
    reduced() {
      return this.state.reduced;
    },
    onChange(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    change(next: boolean) {
      this.state.reduced = next;
      for (const l of [...listeners]) l();
    },
    get watched() {
      return listeners.size;
    },
  };
}

afterEach(() => {
  setMotionSource(null);
  vi.unstubAllGlobals();
});

describe("the setting", () => {
  it("has three choices and reads anything else as on, the default", () => {
    expect(MOTION_SETTINGS).toEqual(["auto", "on", "off"]);
    expect(parseMotionSetting("auto")).toBe("auto");
    expect(parseMotionSetting("on")).toBe("on");
    expect(parseMotionSetting("off")).toBe("off");
    for (const v of [null, undefined, "", "reduce", "ON"]) expect(parseMotionSetting(v)).toBe("on");
  });

  it("follows the system only with auto", () => {
    expect(resolveReducedMotion("auto", true)).toBe(true);
    expect(resolveReducedMotion("auto", false)).toBe(false);
    for (const system of [true, false]) {
      expect(resolveReducedMotion("on", system)).toBe(false);
      expect(resolveReducedMotion("off", system)).toBe(true);
    }
  });

  it("moves with nothing stored, whatever the system asks, and remembers a choice", () => {
    const storage = new MemoryStorage();
    const system = fakeSystem(true);
    const first = new MotionControl(storage, system);
    expect(first.setting).toBe("on");
    expect(first.reduced).toBe(false);
    expect(first.systemReduced).toBe(true);
    first.set("auto");
    expect(first.reduced).toBe(true);
    expect(storage.getItem(MOTION_COOKIE)).toBe("auto");
    // The next window: the choice holds.
    const next = new MotionControl(storage, system);
    expect(next.setting).toBe("auto");
    expect(next.reduced).toBe(true);
  });

  it("follows the system while the window is open, and only with auto", () => {
    const system = fakeSystem(false);
    const control = new MotionControl(chose("auto"), system);
    let told = 0;
    control.subscribe(() => told++);
    system.change(true);
    expect(control.reduced).toBe(true);
    expect(told).toBe(1);
    control.set("on");
    expect(control.reduced).toBe(false);
    expect(told).toBe(2);
    // What applies stays, but the words about the system change: listeners hear it.
    system.change(false);
    expect(control.reduced).toBe(false);
    expect(control.systemReduced).toBe(false);
    expect(told).toBe(3);
    control.set("on");
    expect(told).toBe(3);
    control.dispose();
    expect(system.watched).toBe(0);
  });

  it("works without storage and with one that throws", () => {
    const broken = {
      getItem(): string | null {
        throw new Error("blocked");
      },
      setItem(): void {
        throw new Error("blocked");
      },
    };
    for (const storage of [null, broken]) {
      const control = new MotionControl(storage, fakeSystem(true));
      expect(control.reduced).toBe(false);
      control.set("off");
      expect(control.reduced).toBe(true);
    }
  });

  it("says each choice in words, and what auto leads to right now", () => {
    expect(motionChoice("auto", true)).toBe("Like the system (off now)");
    expect(motionChoice("auto", false)).toBe("Like the system (on now)");
    expect(motionChoice("on", true)).toBe("On");
    expect(motionCommandLabel("off", false)).toBe("Motion: Off");
    expect(withLocale("de", () => motionChoice("auto", true))).toBe("Wie das System (jetzt aus)");
    expect(withLocale("de", () => motionCommandLabel("on", true))).toBe("Bewegung: An");
  });
});

describe("the one source the view asks", () => {
  const stubSystem = (reduced: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" && reduced }));

  it("asks the system while no setting is installed", () => {
    stubSystem(true);
    expect(reducedMotion()).toBe(true);
    stubSystem(false);
    expect(reducedMotion()).toBe(false);
    vi.unstubAllGlobals();
    expect(reducedMotion()).toBe(false);
  });

  it("answers with the setting once it is installed, whatever the system says", () => {
    stubSystem(true);
    const control = new MotionControl(chose("auto"), fakeSystem(true));
    setMotionSource(control);
    expect(reducedMotion()).toBe(true);
    control.set("on");
    expect(reducedMotion()).toBe(false);
    stubSystem(false);
    control.set("off");
    expect(reducedMotion()).toBe(true);
  });

  it("tells its listeners at once: of a new setting, of the system, and of a source that answers differently", () => {
    const system = fakeSystem(false);
    const control = new MotionControl(new MemoryStorage(), system);
    let told = 0;
    const end = onMotionChange(() => told++);
    setMotionSource(control);
    expect(told).toBe(0); // the same answer as before: nothing to tell
    control.set("off");
    expect(told).toBe(1);
    control.set("auto");
    expect(told).toBe(2);
    system.change(true);
    expect(told).toBe(3);
    setMotionSource(null); // the system of this test asks for nothing: the answer changes
    expect(told).toBe(4);
    end();
    setMotionSource(control);
    expect(told).toBe(4);
  });

  it("is what the first start reads", () => {
    const control = new MotionControl(chose("auto"), fakeSystem(true));
    setMotionSource(control);
    const env = browserFirstStartEnv({ cookie: "", hidden: false, addEventListener() {}, removeEventListener() {} } as unknown as Document);
    expect(env.reducedMotion!()).toBe(true);
    control.set("on");
    expect(env.reducedMotion!()).toBe(false);
  });

  it("is what stops and starts people and cars", () => {
    const control = new MotionControl(chose("auto"), fakeSystem(true));
    setMotionSource(control);
    const stands = () => lifeStands({ level: 4, map: false, reducedMotion: reducedMotion() });
    expect(stands()).toBe(true);
    control.set("on");
    expect(stands()).toBe(false);
  });

  it("is the only place of the sources that reads the media query of the system", () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
    const sources = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? sources(path) : name.endsWith(".ts") ? [path] : [];
      });
    const readers = sources(src)
      .filter((f) => /matchMedia\([^)]*prefers-reduced-motion|["'`]\(prefers-reduced-motion/.test(readFileSync(f, "utf8")))
      .map((f) => relative(src, f).replace(/\\/g, "/"))
      .sort();
    // `motion-pref.ts` is the source; `browser-env.ts` hands the system to the setting.
    expect(readers).toEqual(["app/browser-env.ts", "render/motion-pref.ts"]);
  });

  it("reads the system of the browser, and a browser without the media query asks for nothing", () => {
    let listener: (() => void) | null = null;
    const query = { matches: true, addEventListener: (_: string, l: () => void) => (listener = l), removeEventListener: () => (listener = null) };
    const system = browserSystemMotion({ matchMedia: () => query } as unknown as Window);
    expect(system.reduced()).toBe(true);
    let told = 0;
    const end = system.onChange(() => told++);
    query.matches = false;
    listener!();
    expect(told).toBe(1);
    expect(system.reduced()).toBe(false);
    end();
    expect(listener).toBeNull();
    const none = browserSystemMotion({} as Window);
    expect(none.reduced()).toBe(false);
    expect(none.onChange(() => {})()).toBeUndefined();
  });
});

describe("the page", () => {
  const html = readFileSync(new URL("../window/index.html", import.meta.url), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).find((s) => s.includes(MOTION_COOKIE)) ?? "";
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";

  /** Runs the lines in the head of the page and says whether they asked for reduced motion. */
  const firstPaint = (cookie: string, systemReduced: boolean | null): boolean => {
    const classes = new Set<string>();
    const doc = { cookie, documentElement: { classList: { add: (c: string) => classes.add(c) } } };
    const matchMedia = systemReduced === null ? undefined : (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" && systemReduced });
    new Function("document", "matchMedia", script)(doc, matchMedia);
    return classes.has(REDUCED_MOTION_CLASS);
  };

  it("decides before the style sheet and before any module", () => {
    expect(script).not.toBe("");
    expect(html.indexOf(script)).toBeLessThan(html.indexOf("<style>"));
    expect(html.indexOf(script)).toBeLessThan(html.indexOf('type="module"'));
  });

  it("agrees with the setting for every cookie and system", () => {
    const cookies: [string, MotionSetting][] = [
      ["", "on"],
      [`${MOTION_COOKIE}=auto`, "auto"],
      [`${MOTION_COOKIE}=on`, "on"],
      [`${MOTION_COOKIE}=off`, "off"],
      [`codecivitas_appearance=dark; ${MOTION_COOKIE}=off; codecivitas_seen=abc`, "off"],
      [`codecivitas_seen=abc; ${MOTION_COOKIE}=on`, "on"],
      // Another cookie that only ends like ours, and a value that is not one of the three.
      [`x${MOTION_COOKIE}=off`, "on"],
      [`${MOTION_COOKIE}=offline`, "on"],
    ];
    for (const [cookie, setting] of cookies) {
      expect(parseMotionSetting(cookieStorage({ cookie } as Document).getItem(MOTION_COOKIE)), cookie).toBe(setting);
      for (const systemReduced of [false, true]) {
        expect(firstPaint(cookie, systemReduced), `${cookie} / system ${systemReduced ? "reduced" : "free"}`).toBe(resolveReducedMotion(setting, systemReduced));
      }
    }
  });

  it("moves in a browser without the media query, unless the setting says off", () => {
    expect(firstPaint("", null)).toBe(false);
    expect(firstPaint(`${MOTION_COOKIE}=off`, null)).toBe(true);
  });

  it("has no rule that asks the system directly: the style sheet follows the class of the setting", () => {
    expect(style).not.toContain("prefers-reduced-motion");
    expect(style).toContain(`:where(:root:not(.${REDUCED_MOTION_CLASS}))`);
    expect(style).toContain(`:where(:root.${REDUCED_MOTION_CLASS})`);
    // Every animation that runs by itself is either guarded by the class, or stopped under it.
    const rules = [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));
    const stopped = rules.filter((r) => r.selector.includes(`.${REDUCED_MOTION_CLASS}`) && /animation: none/.test(r.body)).map((r) => r.selector).join(" ");
    const loose = rules
      .filter((r) => /animation:[^;]*infinite/.test(r.body) && !r.selector.includes(REDUCED_MOTION_CLASS))
      // A state in brackets narrows a rule; the rule that stops it names the element without it.
      .map((r) => r.selector.split(",")[0]!.trim().replace(/\[[^\]]*\]/g, ""))
      .filter((selector) => !stopped.includes(selector));
    expect(loose).toEqual([]);
  });

  it("has a place for the note", () => {
    expect(html).toContain('<section id="motion-notice" class="panel" role="region" hidden></section>');
  });

  it("looks after the note every time it looks after the other notes at the foot of the city", () => {
    // The note needs no notice of the chronicle to show: the window reaches it on every pass, with no way out before.
    const source = readWindowSource();
    const body = /\n  function renderNotice\(\) \{\r?\n([\s\S]*?)\n  \}\r?\n/.exec(source)?.[1] ?? "";
    const calls = body.split("\n").map((line) => line.trim().replace(/^ctx\./, "")).filter((line) => line !== "" && !line.startsWith("//"));
    expect(calls).toEqual(["renderStart();", "renderChronicleNotice();", "renderMotionNotice();"]);
  });
});

describe("where the system has its switch", () => {
  it("tells the system from what the browser says", () => {
    expect(motionSystemOf({ userAgentData: { platform: "Windows" } })).toBe("windows");
    expect(motionSystemOf({ platform: "Win32" })).toBe("windows");
    expect(motionSystemOf({ userAgentData: { platform: "macOS" } })).toBe("mac");
    expect(motionSystemOf({ platform: "MacIntel" })).toBe("mac");
    expect(motionSystemOf({ platform: "Linux x86_64" })).toBe("linux");
    expect(motionSystemOf({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" })).toBe("windows");
    expect(motionSystemOf({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)" })).toBe("linux");
    // A phone has other settings than the desktop its platform may name.
    expect(motionSystemOf({ platform: "Linux armv8l", userAgent: "Mozilla/5.0 (Linux; Android 14)" })).toBe("other");
    expect(motionSystemOf({ platform: "MacIntel", userAgent: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)" })).toBe("other");
    expect(motionSystemOf({ platform: "FreeBSD amd64" })).toBe("other");
    expect(motionSystemOf(null)).toBe("other");
  });

  it("tells Windows 10 from Windows 11 by the platform version, where the browser gives one", async () => {
    expect(windowsOf("10.0.0")).toBe("windows10");
    expect(windowsOf("13.0.0")).toBe("windows11");
    expect(windowsOf("15.0.0")).toBe("windows11");
    expect(windowsOf("")).toBe("windows");
    expect(windowsOf(undefined)).toBe("windows");
    const windows = (platformVersion: string | (() => never)) => ({
      userAgentData: { platform: "Windows", getHighEntropyValues: async () => (typeof platformVersion === "string" ? { platformVersion } : platformVersion()) },
    });
    expect(await detectMotionSystem(windows("10.0.0"))).toBe("windows10");
    expect(await detectMotionSystem(windows("14.0.0"))).toBe("windows11");
    expect(await detectMotionSystem(windows(() => { throw new Error("denied"); }))).toBe("windows");
    expect(await detectMotionSystem({ platform: "Win32" })).toBe("windows");
    expect(await detectMotionSystem({ platform: "MacIntel" })).toBe("mac");
  });

  it("names the switch as the system does, in English and in German", () => {
    const de = (s: MotionSystem) => withLocale("de", () => systemMotionPlace(s));
    expect(systemMotionPlace("windows10")).toBe("In Windows: Settings → Ease of Access → Display → “Show animations in Windows”.");
    expect(de("windows10")).toBe("In Windows: Einstellungen → Erleichterte Bedienung → Anzeige → „Animationen in Windows anzeigen“.");
    expect(systemMotionPlace("windows11")).toBe("In Windows: Settings → Accessibility → Visual effects → “Animation effects”.");
    expect(de("windows11")).toBe("In Windows: Einstellungen → Barrierefreiheit → Visuelle Effekte → „Animationseffekte“.");
    // The version unknown: both ways.
    expect(systemMotionPlace("windows")).toContain("Windows 11");
    expect(systemMotionPlace("windows")).toContain("“Show animations in Windows”");
    expect(de("windows")).toContain("„Animationseffekte“");
    expect(systemMotionPlace("mac")).toBe("In macOS: System Settings → Accessibility → Display → “Reduce motion” off.");
    expect(de("mac")).toBe("In macOS: Systemeinstellungen → Bedienungshilfen → Anzeige → „Bewegung reduzieren“ aus.");
    expect(systemMotionPlace("linux")).toContain("GNOME: Settings → Accessibility → “Animations”");
    expect(de("linux")).toContain("GNOME: Einstellungen → Barrierefreiheit → „Animationen“");
    expect(systemMotionPlace("other")).toContain("accessibility settings");
    expect(de("other")).toContain("Barrierefreiheit");
  });
});

describe("the note when the system turns motion off", () => {
  const setup = (reduced = true, storage = chose("auto")) => {
    const system = fakeSystem(reduced);
    const control = new MotionControl(storage, system);
    return { system, control, storage, notice: new MotionNotice(control, storage) };
  };

  it("says why nothing moves, offers to turn motion on and names the switch of the system", () => {
    const view = motionNoticeView("windows10");
    expect(view.why).toBe("Your system asks for less motion, so cars, people and flights stand still in CodeCivitas.");
    expect(view.kind).toBe("still");
    expect(view.primary.label).toBe("Turn motion on in CodeCivitas");
    expect(view.primary.sets).toBe("on");
    expect(view.where).toBe(systemMotionPlace("windows10"));
    const de = withLocale("de", () => motionNoticeView("mac"));
    expect(de.why).toBe("Dein System wünscht weniger Bewegung, deshalb stehen Autos, Menschen und Flüge in CodeCivitas still.");
    expect(de.primary.label).toBe("Bewegung in CodeCivitas einschalten");
    expect(de.where).toContain("Bewegung reduzieren");
  });

  it("shows when the system asks for less motion and the setting follows it", () => {
    const s = setup(true);
    expect(s.notice.update(false)).toBe(true);
    expect(s.notice.shown).toBe(true);
  });

  it("stays away while the system asks for nothing, or the user chose Off", () => {
    expect(setup(false).notice.update(false)).toBe(false);
    expect(setup(false, new MemoryStorage()).notice.update(false)).toBe(false);
    const s = setup(true);
    s.control.set("off");
    expect(s.notice.update(false)).toBe(false);
    // Not shown, so not remembered: a later "Like the system" still gets the note once.
    expect(s.storage.getItem(MOTION_NOTICE_KEY)).toBeNull();
  });

  it("says once that the city moves anyway, with On by default, and offers to follow the system", () => {
    const view = motionNoticeView("windows10", "moving");
    expect(view.title).toBe("Motion is on");
    expect(view.why).toBe("Your system asks for less motion, but in CodeCivitas cars drive, people walk and the camera flies.");
    expect(view.where).toBe("Settings → Motion changes it at any time.");
    expect(view.primary).toMatchObject({ label: "Follow the system", sets: "auto" });
    expect(view.keep.label).toBe("Keep it moving");
    expect(withLocale("de", () => motionNoticeView("mac", "moving").primary.label)).toBe("Wie das System");
    // Nothing stored: the setting is On, the system asks for less motion.
    const s = setup(true, new MemoryStorage());
    expect(s.control.setting).toBe("on");
    expect(s.notice.update(false)).toBe(true);
    expect(s.notice.kind).toBe("moving");
    expect(s.storage.getItem(MOTION_NOTICE_KEY)).toBe("1");
    // Its button lets the setting follow the system: the note goes, and the other one does not take its place.
    s.notice.dismiss();
    s.control.set("auto");
    expect(s.control.reduced).toBe(true);
    expect(s.notice.update(false)).toBe(false);
    // The next window: seen once, never again by itself.
    expect(new MotionNotice(new MotionControl(s.storage, fakeSystem(true)), s.storage).update(false)).toBe(false);
  });

  it("goes without an answer when the setting changes under it", () => {
    const s = setup(true, new MemoryStorage());
    expect(s.notice.update(false)).toBe(true);
    s.control.set("auto"); // in the settings, not with its button
    expect(s.notice.update(false)).toBe(false);
    expect(s.notice.kind).toBeNull();
  });

  it("waits for the first flight and the guide, and steps aside for what comes later", () => {
    const s = setup(true);
    expect(s.notice.update(true)).toBe(false);
    expect(s.storage.getItem(MOTION_NOTICE_KEY)).toBeNull(); // not seen yet, so not used up
    expect(s.notice.update(false)).toBe(true);
    expect(s.notice.update(true)).toBe(false); // a tour starts
    expect(s.notice.update(false)).toBe(true); // and ends: the note is still unanswered
  });

  it("comes by itself once ever", () => {
    const s = setup(true);
    expect(s.notice.update(false)).toBe(true);
    expect(s.storage.getItem(MOTION_NOTICE_KEY)).toBe("1");
    // The next window, the same storage: it was shown before.
    const next = new MotionNotice(new MotionControl(s.storage, fakeSystem(true)), s.storage);
    expect(next.update(false)).toBe(false);
  });

  it("goes for good when the user answers it", () => {
    const s = setup(true);
    s.notice.update(false);
    s.notice.dismiss();
    expect(s.notice.shown).toBe(false);
    expect(s.notice.update(false)).toBe(false);
  });

  it("goes when the user turns motion on with its button", () => {
    const s = setup(true);
    s.notice.update(false);
    s.control.set("on");
    expect(s.control.reduced).toBe(false);
    expect(s.notice.update(false)).toBe(false);
  });

  it("goes when the system changes while the window is open, and does not come back in this window", () => {
    const s = setup(true);
    expect(s.notice.update(false)).toBe(true);
    s.system.change(false);
    expect(s.control.reduced).toBe(false); // motion sets in without a reload
    expect(s.notice.update(false)).toBe(false);
    s.system.change(true);
    expect(s.notice.update(false)).toBe(false);
  });

  it("shows once for the page where nothing can be stored: it moves, as by default, and says so", () => {
    const broken = {
      getItem(): string | null {
        throw new Error("blocked");
      },
      setItem(): void {
        throw new Error("blocked");
      },
    };
    const control = new MotionControl(broken, fakeSystem(true));
    const notice = new MotionNotice(control, broken);
    expect(control.reduced).toBe(false);
    expect(notice.update(false)).toBe(true);
    expect(notice.kind).toBe("moving");
    notice.dismiss();
    expect(notice.update(false)).toBe(false);
  });

  it("keeps the same words readable in the settings for as long as the system asks", () => {
    expect(motionSettingsLines("auto", false, "windows10")).toEqual([]);
    const auto = motionSettingsLines("auto", true, "windows10");
    expect(auto[0]).toBe("The system asks for less motion. With “Like the system”, cars, people and flights therefore stand still.");
    expect(auto[1]).toBe(systemMotionPlace("windows10"));
    expect(motionSettingsLines("on", true, "mac")[0]).toBe("The system asks for less motion. Motion is on for CodeCivitas all the same.");
    expect(withLocale("de", () => motionSettingsLines("off", true, "linux")[0])).toBe("Das System wünscht weniger Bewegung.");
  });
});

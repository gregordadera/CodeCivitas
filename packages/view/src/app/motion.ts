/**
 * The setting Motion of the window and the note that goes with it. Plain logic without DOM; the rule itself and the
 * one source everybody asks are in `render/motion-pref.ts`, the browser side is `browserSystemMotion` and
 * `cookieStorage` in `browser-env.ts`.
 *
 * - **The user decides.** `on` (the default) moves whatever the system says, `auto` follows the system, also when it
 *   changes while the window is open, `off` keeps the city calm. The choice is kept in a cookie, like the appearance.
 * - **The note.** Where the system asks for less motion, the window says once by itself what that means here
 *   (`MotionNotice`). With `on` (kind `moving`): the city moves all the same, and one button lets it follow the
 *   system. With `auto` (kind `still`): what stands still and why, a button that turns motion on for CodeCivitas, and
 *   where the switch of the system is (`systemMotionPlace`, by the operating system). It waits until the first flight
 *   and the guide are over, shows once ever (`MOTION_NOTICE_KEY`, like the card after the first flight), and goes when
 *   the user answers it or the setting or the system changes. The same words stay readable in the settings for as long
 *   as the system asks for less motion.
 */

import {
  MOTION_COOKIE,
  parseMotionSetting,
  resolveReducedMotion,
  type MotionSetting,
  type MotionSource,
} from "../render/motion-pref.js";
import { localTable, messages } from "../i18n/i18n.js";

export { MOTION_COOKIE, MOTION_SETTINGS, REDUCED_MOTION_CLASS, parseMotionSetting, resolveReducedMotion, type MotionSetting } from "../render/motion-pref.js";

const m = messages("motion", {
  section: { en: "Motion", de: "Bewegung" },
  auto: { en: "Like the system", de: "Wie das System" },
  on: { en: "On", de: "An" },
  off: { en: "Off", de: "Aus" },
  movingNow: { en: "on now", de: "jetzt an" },
  stillNow: { en: "off now", de: "jetzt aus" },
  autoChoice: { en: "Like the system ({now})", de: "Wie das System ({now})" },
  command: { en: "Motion: {choice}", de: "Bewegung: {choice}" },
  autoHint: { en: "Follows the setting of the system, also when it changes", de: "Folgt der Einstellung des Systems, auch wenn sie sich ändert" },
  onHint: { en: "Cars drive, people walk, the camera flies, whatever the system says", de: "Autos fahren, Menschen gehen, die Kamera fliegt, egal was das System sagt" },
  offHint: { en: "Nothing moves by itself; a flight becomes a short cross-fade", de: "Nichts bewegt sich von selbst; ein Flug wird zu einem kurzen Überblenden" },
  // The note, and the same sentence in the settings while the system asks for less motion.
  systemAsks: { en: "The system asks for less motion.", de: "Das System wünscht weniger Bewegung." },
  noticeTitle: { en: "Motion is off", de: "Bewegung ist aus" },
  noticeWhy: {
    en: "Your system asks for less motion, so cars, people and flights stand still in CodeCivitas.",
    de: "Dein System wünscht weniger Bewegung, deshalb stehen Autos, Menschen und Flüge in CodeCivitas still.",
  },
  stillBecause: {
    en: "With “Like the system”, cars, people and flights therefore stand still.",
    de: "Mit „Wie das System“ stehen Autos, Menschen und Flüge deshalb still.",
  },
  movingAnyway: { en: "Motion is on for CodeCivitas all the same.", de: "Für CodeCivitas ist die Bewegung trotzdem an." },
  turnOn: { en: "Turn motion on in CodeCivitas", de: "Bewegung in CodeCivitas einschalten" },
  turnOnHint: {
    en: "Sets Motion to “On” for CodeCivitas; the system stays as it is. Settings has the choice at any time.",
    de: "Stellt Bewegung für CodeCivitas auf „An“; das System bleibt, wie es ist. Die Einstellungen haben die Wahl jederzeit.",
  },
  keep: { en: "Keep it still", de: "So lassen" },
  keepHint: { en: "Closes this note; Settings → Motion says the same at any time.", de: "Schließt diesen Hinweis; Einstellungen → Bewegung sagt jederzeit dasselbe." },
  turnedOn: { en: "Motion is on. Settings → Motion changes it.", de: "Bewegung ist an. Einstellungen → Bewegung ändert das." },
  // The note while the setting is On and the system asks for less motion.
  movingTitle: { en: "Motion is on", de: "Bewegung ist an" },
  movingWhy: {
    en: "Your system asks for less motion, but in CodeCivitas cars drive, people walk and the camera flies.",
    de: "Dein System wünscht weniger Bewegung, in CodeCivitas fahren Autos, gehen Menschen und fliegt die Kamera trotzdem.",
  },
  movingWhere: { en: "Settings → Motion changes it at any time.", de: "Einstellungen → Bewegung ändert das jederzeit." },
  follow: { en: "Follow the system", de: "Wie das System" },
  followHint: {
    en: "Sets Motion to “Like the system”: nothing moves by itself, a flight becomes a short cross-fade.",
    de: "Stellt Bewegung auf „Wie das System“: nichts bewegt sich von selbst, ein Flug wird zu einem kurzen Überblenden.",
  },
  keepMoving: { en: "Keep it moving", de: "Bewegung lassen" },
  keepMovingHint: { en: "Closes this note; Settings → Motion changes it at any time.", de: "Schließt diesen Hinweis; Einstellungen → Bewegung ändert das jederzeit." },
  followed: { en: "Motion follows the system now. Settings → Motion changes it.", de: "Die Bewegung folgt jetzt dem System. Einstellungen → Bewegung ändert das." },
  // Where the system has its switch: the names as the system shows them in each language.
  whereWindows10: {
    en: "In Windows: Settings → Ease of Access → Display → “Show animations in Windows”.",
    de: "In Windows: Einstellungen → Erleichterte Bedienung → Anzeige → „Animationen in Windows anzeigen“.",
  },
  whereWindows11: {
    en: "In Windows: Settings → Accessibility → Visual effects → “Animation effects”.",
    de: "In Windows: Einstellungen → Barrierefreiheit → Visuelle Effekte → „Animationseffekte“.",
  },
  whereWindows: {
    en: "In Windows 11: Settings → Accessibility → Visual effects → “Animation effects”. In Windows 10: Settings → Ease of Access → Display → “Show animations in Windows”.",
    de: "In Windows 11: Einstellungen → Barrierefreiheit → Visuelle Effekte → „Animationseffekte“. In Windows 10: Einstellungen → Erleichterte Bedienung → Anzeige → „Animationen in Windows anzeigen“.",
  },
  whereMac: {
    en: "In macOS: System Settings → Accessibility → Display → “Reduce motion” off.",
    de: "In macOS: Systemeinstellungen → Bedienungshilfen → Anzeige → „Bewegung reduzieren“ aus.",
  },
  whereLinux: {
    en: "In GNOME: Settings → Accessibility → “Animations”. Other desktops have the switch in their accessibility or appearance settings.",
    de: "In GNOME: Einstellungen → Barrierefreiheit → „Animationen“. Andere Oberflächen haben den Schalter in ihren Einstellungen zu Barrierefreiheit oder Darstellung.",
  },
  whereOther: {
    en: "The system has the switch in its accessibility settings (animations or reduced motion).",
    de: "Das System hat den Schalter in seinen Einstellungen zur Barrierefreiheit (Animationen oder reduzierte Bewegung).",
  },
});

const SETTING_WORDS: Record<MotionSetting, string> = localTable(() => ({ auto: m("auto"), on: m("on"), off: m("off") }));
const SETTING_HINTS: Record<MotionSetting, string> = localTable(() => ({ auto: m("autoHint"), on: m("onHint"), off: m("offHint") }));

/** The name of the setting: "Motion". */
export const motionWord = (): string => m("section");

/** A choice of the setting: "Like the system (off now)", "On", "Off". `systemReduced` is what the system asks for. */
export function motionChoice(setting: MotionSetting, systemReduced: boolean): string {
  return setting === "auto" ? m("autoChoice", { now: systemReduced ? m("stillNow") : m("movingNow") }) : SETTING_WORDS[setting];
}

/** What a choice does, as its tooltip. */
export const motionHint = (setting: MotionSetting): string => SETTING_HINTS[setting];

/** Entry of the command palette: "Motion: Like the system (off now)". */
export function motionCommandLabel(setting: MotionSetting, systemReduced: boolean): string {
  return m("command", { choice: motionChoice(setting, systemReduced) });
}

// ---------------------------------------------------------------------------------------------------------------
// Where the system has its switch.

/** The operating system as far as the browser tells; `windows` when it is Windows of an unknown version. */
export type MotionSystem = "windows10" | "windows11" | "windows" | "mac" | "linux" | "other";

/** What of `navigator` says which system this is. */
export interface SystemHints {
  userAgentData?: { platform?: string; getHighEntropyValues?: (hints: string[]) => Promise<{ platformVersion?: string }> } | undefined;
  platform?: string | undefined;
  userAgent?: string | undefined;
}

/**
 * The system from what the browser says at once: its platform, never a version (Windows 10 and 11 name the same one
 * in the user agent). A phone or a tablet has other settings than the desktop its browser may claim to be: `other`.
 */
export function motionSystemOf(hints: SystemHints | null | undefined): MotionSystem {
  const platform = `${hints?.userAgentData?.platform ?? ""} ${hints?.platform ?? ""}`.toLowerCase();
  const agent = (hints?.userAgent ?? "").toLowerCase();
  if (/android|iphone|ipad|ipod/.test(`${platform} ${agent}`)) return "other";
  if (platform.includes("win")) return "windows";
  if (platform.includes("mac")) return "mac";
  if (platform.includes("linux") || platform.includes("x11")) return "linux";
  if (platform.trim() !== "") return "other";
  if (agent.includes("windows")) return "windows";
  if (agent.includes("mac os")) return "mac";
  if (agent.includes("linux")) return "linux";
  return "other";
}

/** Windows 11 reports a platform version of 13 or more, Windows 10 one below (the browsers' own rule). */
export function windowsOf(platformVersion: string | null | undefined): MotionSystem {
  const major = Number.parseInt((platformVersion ?? "").split(".")[0] ?? "", 10);
  if (!Number.isFinite(major) || major <= 0) return "windows";
  return major >= 13 ? "windows11" : "windows10";
}

/**
 * The system, with the version of Windows where the browser tells it (asked for, so it comes later). Never rejects:
 * a browser that says nothing leaves the first answer.
 */
export async function detectMotionSystem(hints: SystemHints | null | undefined): Promise<MotionSystem> {
  const system = motionSystemOf(hints);
  if (system !== "windows") return system;
  try {
    const data = await hints?.userAgentData?.getHighEntropyValues?.(["platformVersion"]);
    return windowsOf(data?.platformVersion);
  } catch {
    return "windows";
  }
}

/** Where the system has its switch, as a sentence. */
export function systemMotionPlace(system: MotionSystem): string {
  switch (system) {
    case "windows10":
      return m("whereWindows10");
    case "windows11":
      return m("whereWindows11");
    case "windows":
      return m("whereWindows");
    case "mac":
      return m("whereMac");
    case "linux":
      return m("whereLinux");
    case "other":
      return m("whereOther");
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The setting.

/** Where the setting is kept; `cookieStorage` in the browser. */
export interface MotionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** What the system asks for, and a way to hear when that changes. */
export interface SystemMotion {
  reduced(): boolean;
  /** Calls back when the preference of the system changes; returns a function that ends it. */
  onChange(listener: () => void): () => void;
}

/**
 * Holds the setting, resolves it against the system and tells whoever listens when the answer changes. It is the
 * source the whole view asks (`setMotionSource`).
 */
export class MotionControl implements MotionSource {
  private current: MotionSetting;
  private reducedNow: boolean;
  private systemNow: boolean;
  private readonly listeners = new Set<() => void>();
  private readonly unwatch: () => void;

  constructor(
    private readonly storage: MotionStorage | null,
    private readonly system: SystemMotion,
  ) {
    this.current = parseMotionSetting(read(storage, MOTION_COOKIE));
    this.systemNow = system.reduced();
    this.reducedNow = resolveReducedMotion(this.current, this.systemNow);
    this.unwatch = system.onChange(() => this.update());
  }

  get setting(): MotionSetting {
    return this.current;
  }

  /** True while nothing should move by itself: what applies now. */
  get reduced(): boolean {
    return this.reducedNow;
  }

  /** What the system asks for right now, whatever the setting is. */
  get systemReduced(): boolean {
    return this.systemNow;
  }

  /** Chooses a setting and remembers it. */
  set(setting: MotionSetting): void {
    if (setting === this.current) return;
    this.current = setting;
    try {
      this.storage?.setItem(MOTION_COOKIE, setting);
    } catch {
      // No place to remember it (cookies are off): the choice holds for this window.
    }
    this.update(true);
  }

  /** Hears every change: of what applies, of the setting, and of what the system asks for (the words change). */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.unwatch();
    this.listeners.clear();
  }

  private update(settingChanged = false): void {
    const system = this.system.reduced();
    const next = resolveReducedMotion(this.current, system);
    if (next === this.reducedNow && system === this.systemNow && !settingChanged) return;
    this.systemNow = system;
    this.reducedNow = next;
    for (const listener of [...this.listeners]) listener();
  }
}

function read(storage: MotionStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The note.

/** Set once the note has been shown; it does not come back by itself. */
export const MOTION_NOTICE_KEY = "codecivitas_motion_notice";

/** `still`: the setting follows the system, so nothing moves. `moving`: the setting is On, so the city moves anyway. */
export type MotionNoticeKind = "still" | "moving";

export interface MotionNoticeView {
  kind: MotionNoticeKind;
  title: string;
  /** What the system asks for and what follows from it here, in one sentence. */
  why: string;
  /** Where the system has its switch (`still`), or where the window has its own (`moving`). */
  where: string;
  /** The button that changes the setting: to On (`still`), to Like the system (`moving`). */
  primary: { label: string; title: string; sets: MotionSetting };
  keep: { label: string; title: string };
}

/** The words of the note for a system. */
export function motionNoticeView(system: MotionSystem, kind: MotionNoticeKind = "still"): MotionNoticeView {
  if (kind === "moving")
    return {
      kind,
      title: m("movingTitle"),
      why: m("movingWhy"),
      where: m("movingWhere"),
      primary: { label: m("follow"), title: m("followHint"), sets: "auto" },
      keep: { label: m("keepMoving"), title: m("keepMovingHint") },
    };
  return {
    kind,
    title: m("noticeTitle"),
    why: m("noticeWhy"),
    where: systemMotionPlace(system),
    primary: { label: m("turnOn"), title: m("turnOnHint"), sets: "on" },
    keep: { label: m("keep"), title: m("keepHint") },
  };
}

/** What the window says after the button of the note turned motion on. */
export const motionTurnedOn = (): string => m("turnedOn");

/** What the window says after the button of the note let the setting follow the system. */
export const motionFollowsSystem = (): string => m("followed");

/**
 * What the settings say under the choice while the system asks for less motion: that it does, what follows from it
 * for the setting chosen, and where its switch is. Empty while the system asks for nothing.
 */
export function motionSettingsLines(setting: MotionSetting, systemReduced: boolean, system: MotionSystem): string[] {
  if (!systemReduced) return [];
  const first = setting === "auto" ? `${m("systemAsks")} ${m("stillBecause")}` : setting === "on" ? `${m("systemAsks")} ${m("movingAnyway")}` : m("systemAsks");
  return [first, systemMotionPlace(system)];
}

/**
 * Whether the note shows. `update` takes whether something else has the stage (the first flight, the card after it,
 * the guide, a tour); the note waits for it, and steps aside for it later.
 *
 * It is due while the system asks for less motion and the setting is On (`moving`) or follows the system (`still`).
 * The first time it is due and nothing stands in front, it opens and is remembered, here and in every later window;
 * it then stays until the user answers it. A change of the setting or of the system ends it without an answer.
 */
export class MotionNotice {
  private opened: MotionNoticeKind | null = null;
  private closed = false;
  private visible = false;

  constructor(
    private readonly control: Pick<MotionControl, "setting" | "systemReduced">,
    private readonly storage: MotionStorage | null,
  ) {}

  get shown(): boolean {
    return this.visible;
  }

  /** Which note is open, or null. */
  get kind(): MotionNoticeKind | null {
    return this.visible ? this.opened : null;
  }

  /** Returns whether the note shows now. */
  update(blocked: boolean): boolean {
    const setting = this.control.setting;
    const due: MotionNoticeKind | null = !this.control.systemReduced ? null : setting === "auto" ? "still" : setting === "on" ? "moving" : null;
    if (due === null || (this.opened !== null && due !== this.opened)) {
      // Answered by the facts. Should the system ask again in this window, the note has been seen already.
      this.closed = this.closed || this.opened !== null;
      this.visible = false;
      return false;
    }
    if (this.opened === null && !this.closed && !blocked) {
      if (read(this.storage, MOTION_NOTICE_KEY)) this.closed = true;
      else {
        this.opened = due;
        try {
          this.storage?.setItem(MOTION_NOTICE_KEY, "1");
        } catch {
          // Storage blocked: the note shows once for this page.
        }
      }
    }
    this.visible = this.opened !== null && !this.closed && !blocked;
    return this.visible;
  }

  /** The user answered: the note is gone for good. */
  dismiss(): void {
    this.closed = true;
    this.visible = false;
  }
}

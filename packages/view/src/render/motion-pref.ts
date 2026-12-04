/**
 * Whether the window moves things by itself: the one place every part of the view asks. Pure logic and one small
 * shared source, no DOM beyond the media query of the system.
 *
 * The system can ask for less motion (`prefers-reduced-motion`), and many machines do without their user having
 * chosen it for this window: a power plan, a remote desktop, a default of the installation. So the user decides, and
 * the city moves unless they say otherwise:
 *
 *   on     cars drive, people walk, the camera flies (the default)
 *   auto   as the system says
 *   off    a calm city: nothing moves by itself, a flight becomes a short cross-fade
 *
 * A window whose system asks for less motion while the setting is `on` says so in Settings → Motion.
 *
 * - **One source.** Renderers, panels and the flow of the first start call `reducedMotion()`; nobody reads the media
 *   query on their own. The window installs its setting as the source (`setMotionSource`); without one (a renderer
 *   embedded alone, a test) the system is asked, as before there was a setting.
 * - **At once.** `onMotionChange` tells whoever keeps something that depends on it (a clock that stands, cars that
 *   stand apart), so a change of the setting or of the system shows without a reload.
 * - **The style sheet** follows a class on the root element (`REDUCED_MOTION_CLASS`), set before the first paint by a
 *   few lines in the head of the page and kept by the window afterwards.
 */

export type MotionSetting = "auto" | "on" | "off";

export const MOTION_SETTINGS: readonly MotionSetting[] = ["auto", "on", "off"];

/** Cookie that remembers the setting ("auto", "on" or "off"). */
export const MOTION_COOKIE = "codecivitas_motion";

/** Class on the root element of the page while motion is reduced. */
export const REDUCED_MOTION_CLASS = "reduced-motion";

/** The setting of a window that has none stored: the city moves (the user's choice for 0.1, 2026-12-04). */
export const DEFAULT_MOTION_SETTING: MotionSetting = "on";

/** What a stored value means; anything unknown, and nothing at all, is the default (`on`). */
export function parseMotionSetting(value: string | null | undefined): MotionSetting {
  return value === "auto" || value === "on" || value === "off" ? value : DEFAULT_MOTION_SETTING;
}

/** Whether motion is reduced for a setting, given what the system asks for. */
export function resolveReducedMotion(setting: MotionSetting, systemReduced: boolean): boolean {
  if (setting === "auto") return systemReduced;
  return setting === "off";
}

/** Something that knows whether motion is reduced now, and says when that changes. */
export interface MotionSource {
  readonly reduced: boolean;
  subscribe(listener: () => void): () => void;
}

const QUERY = "(prefers-reduced-motion: reduce)";

/** What the system asks for; false where the media query does not exist. */
export function systemReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia(QUERY).matches;
}

let source: MotionSource | null = null;
let unsubscribe: (() => void) | null = null;
const listeners = new Set<() => void>();

function tell(): void {
  for (const listener of [...listeners]) listener();
}

/** The system as a source, for as long as nobody installed a setting. Watched only while somebody listens. */
function watch(): void {
  unsubscribe?.();
  unsubscribe = null;
  if (listeners.size === 0) return;
  if (source) {
    unsubscribe = source.subscribe(tell);
    return;
  }
  if (typeof matchMedia !== "function") return;
  const query = matchMedia(QUERY);
  if (typeof query.addEventListener !== "function") return;
  query.addEventListener("change", tell);
  unsubscribe = () => query.removeEventListener("change", tell);
}

/** True while nothing should move by itself. */
export function reducedMotion(): boolean {
  return source ? source.reduced : systemReducedMotion();
}

/**
 * Installs what decides (the setting of the window), or with null hands the decision back to the system. Whoever
 * listens hears of it if the answer changed.
 */
export function setMotionSource(next: MotionSource | null): void {
  const before = reducedMotion();
  source = next;
  watch();
  if (reducedMotion() !== before) tell();
}

/** Calls back whenever `reducedMotion()` may answer differently; returns a function that ends it. */
export function onMotionChange(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) watch();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) watch();
  };
}

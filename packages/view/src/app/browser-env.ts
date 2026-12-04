/**
 * What the first start needs from the browser (`FirstStartEnv`): the memory of opened solutions, the motion
 * setting and the visibility of the page; and what the system prefers (appearance, motion). Kept apart from the flow control so that it stays testable in Node.
 */

import type { SystemAppearance } from "./appearance.js";
import type { FirstStartEnv, SeenStorage } from "./first-start.js";
import type { SystemMotion } from "./motion.js";
import { reducedMotion } from "../render/motion-pref.js";

/**
 * Storage in a cookie instead of `localStorage`: the server picks a random port unless one is configured, and
 * `localStorage` belongs to host *and* port, so it would forget everything with each server start. Cookies
 * belong to the host alone. Browsers send them to every server on that host, which is why only short hashes
 * are stored (`solutionKey`), never a path.
 */
export function cookieStorage(doc: Document, maxAgeDays = 365): SeenStorage {
  return {
    getItem(key) {
      for (const part of doc.cookie.split(";")) {
        const at = part.indexOf("=");
        if (at >= 0 && part.slice(0, at).trim() === key) return decodeURIComponent(part.slice(at + 1));
      }
      return null;
    },
    setItem(key, value) {
      doc.cookie = `${key}=${encodeURIComponent(value)}; Max-Age=${maxAgeDays * 86400}; Path=/; SameSite=Strict`;
    },
  };
}

/**
 * What the system prefers, light or dark (`prefers-color-scheme`), and when that changes. A browser without the
 * media query counts as light.
 */
export function browserSystemAppearance(win: Window = window): SystemAppearance {
  const query = typeof win.matchMedia === "function" ? win.matchMedia("(prefers-color-scheme: dark)") : null;
  return {
    dark: () => query?.matches ?? false,
    onChange(listener) {
      if (!query) return () => {};
      query.addEventListener("change", listener);
      return () => query.removeEventListener("change", listener);
    },
  };
}

/**
 * Whether the system asks for less motion (`prefers-reduced-motion`), and when that changes. A browser without the
 * media query asks for nothing.
 */
export function browserSystemMotion(win: Window = window): SystemMotion {
  const query = typeof win.matchMedia === "function" ? win.matchMedia("(prefers-reduced-motion: reduce)") : null;
  return {
    reduced: () => query?.matches ?? false,
    onChange(listener) {
      if (!query || typeof query.addEventListener !== "function") return () => {};
      query.addEventListener("change", listener);
      return () => query.removeEventListener("change", listener);
    },
  };
}

export function browserFirstStartEnv(doc: Document = document): FirstStartEnv {
  return {
    storage: cookieStorage(doc),
    // The setting Motion of the window, which follows the system unless the user chose (`render/motion-pref.ts`).
    reducedMotion,
    hidden: () => doc.hidden,
    whenVisible(callback) {
      const listener = () => {
        if (!doc.hidden) callback();
      };
      doc.addEventListener("visibilitychange", listener);
      return () => doc.removeEventListener("visibilitychange", listener);
    },
    log: (line) => console.info(`[codecivitas] ${line}`),
  };
}

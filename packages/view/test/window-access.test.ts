/**
 * How the window finds the token of its server and keeps it out of the address bar and the history (`bridge/access.ts`):
 * from a one-time code or a token in the address, which leave it at once, else from the storage of the tab; a token a
 * new start of the server does not know is dropped, and the tab says it belongs to an earlier session.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { addressWithoutSecrets, TOKEN_KEY, windowAccess, type AccessPage } from "../src/bridge/access.js";
import type { ServerAnswer } from "../src/bridge/websocket.js";
import { accessWords } from "../src/app/window-access.js";
import { withLocale } from "../src/i18n/i18n.js";

/** A tab: its address, what was put in its place, its storage, and a server with `token` and the codes it gave. */
function tab(address: string, options: { stored?: string; token?: string | null; codes?: string[]; storage?: "refused" | "throws" } = {}) {
  const url = new URL(address, "http://localhost:47800");
  const location = { pathname: url.pathname, search: url.search, hash: url.hash };
  const replaced: string[] = [];
  const store = new Map<string, string>(options.stored ? [[TOKEN_KEY, options.stored]] : []);
  const codes = new Set(options.codes ?? []);
  const token = options.token === undefined ? "T-current" : options.token;
  const asked: string[] = [];
  const order: string[] = [];
  const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => { throw new Error("denied"); } };
  const page: AccessPage = {
    location,
    replaceAddress: (a) => {
      order.push("replace");
      replaced.push(a);
    },
    storage: options.storage === "refused" ? null : options.storage === "throws" ? throwing : { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) },
    redeem: async (code) => {
      order.push("redeem");
      if (!codes.delete(code)) return null;
      return token;
    },
    check: async (t): Promise<ServerAnswer> => {
      order.push("check");
      asked.push(t);
      return token === null ? "none" : t === token ? "mine" : "other";
    },
  };
  return { page, replaced, store, asked, order, stored: () => store.get(TOKEN_KEY) ?? null };
}

describe("the address without its secrets", () => {
  it("drops launch and token, keeps the other parameters in their order and the fragment", () => {
    const at = (a: string) => {
      const u = new URL(a, "http://localhost:1");
      return addressWithoutSecrets({ pathname: u.pathname, search: u.search, hash: u.hash });
    };
    expect(at("/?token=abc")).toBe("/");
    expect(at("/?launch=abc")).toBe("/");
    expect(at("/?lang=de&token=abc&view=2d#here")).toBe("/?lang=de&view=2d#here");
    expect(at("/index.html?token=a&token=b&launch=c&lang=en")).toBe("/index.html?lang=en");
    expect(at("/?token=")).toBe("/");
    // Nothing to replace: the address stays as it is.
    expect(at("/")).toBeNull();
    expect(at("/?lang=de")).toBeNull();
  });
});

describe("the token of the window", () => {
  it("exchanges the code of the browser CodeCivitas started, after it took the code out of the address", async () => {
    const t = tab("/?launch=C1&lang=de#x", { codes: ["C1"] });
    expect(await windowAccess(t.page)).toEqual({ kind: "granted", token: "T-current" });
    expect(t.replaced).toEqual(["/?lang=de#x"]);
    expect(t.order).toEqual(["replace", "redeem"]);
    expect(t.stored()).toBe("T-current");
  });

  it("takes a token from the address (the terminal, the agent), cleans the address and keeps it for a reload", async () => {
    const t = tab("/?token=T-current&view=2d");
    expect(await windowAccess(t.page)).toEqual({ kind: "granted", token: "T-current" });
    expect(t.replaced).toEqual(["/?view=2d"]);
    expect(t.order[0]).toBe("replace");
    expect(t.stored()).toBe("T-current");
  });

  it("never puts the token or the code into an address", async () => {
    for (const address of ["/?launch=C1", "/?token=T-current", "/?lang=de&token=T-current&launch=C1#a"]) {
      const t = tab(address, { codes: ["C1"] });
      await windowAccess(t.page);
      for (const a of t.replaced) {
        expect(a).not.toContain("T-current");
        expect(a).not.toContain("C1");
      }
    }
  });

  it("reloads from the storage of the tab, without touching the address", async () => {
    const t = tab("/?lang=de", { stored: "T-current" });
    expect(await windowAccess(t.page)).toEqual({ kind: "granted", token: "T-current" });
    expect(t.replaced).toEqual([]);
    expect(t.asked).toEqual(["T-current"]);
  });

  it("drops a stored token a new start does not know, and says the tab belongs to an earlier session", async () => {
    const t = tab("/", { stored: "T-old" });
    expect(await windowAccess(t.page)).toEqual({ kind: "earlier" });
    expect(t.stored()).toBeNull();
    // A reload after that: still no token, the same answer, nothing asked.
    const again = tab("/");
    expect(await windowAccess(again.page)).toEqual({ kind: "earlier" });
    expect(again.asked).toEqual([]);
  });

  it("lets a new code or token in the address win over an old one in the storage", async () => {
    const launched = tab("/?launch=C2", { stored: "T-old", codes: ["C2"] });
    expect(await windowAccess(launched.page)).toEqual({ kind: "granted", token: "T-current" });
    expect(launched.stored()).toBe("T-current");
    expect(launched.asked).toEqual([]);

    const given = tab("/?token=T-current", { stored: "T-old" });
    expect(await windowAccess(given.page)).toEqual({ kind: "granted", token: "T-current" });
    expect(given.stored()).toBe("T-current");
    expect(given.asked).toEqual(["T-current"]);
  });

  it("falls back to the stored token when the address brings a stale one, and keeps the stored one", async () => {
    const t = tab("/?token=T-old", { stored: "T-current" });
    expect(await windowAccess(t.page)).toEqual({ kind: "granted", token: "T-current" });
    expect(t.asked).toEqual(["T-old", "T-current"]);
    expect(t.stored()).toBe("T-current");
    expect(t.replaced).toEqual(["/"]);

    const alone = tab("/?token=T-old");
    expect(await windowAccess(alone.page)).toEqual({ kind: "earlier" });
    expect(alone.stored()).toBeNull();
  });

  it("says a used or expired code is spent, unless the tab still has a token the server knows", async () => {
    const spent = tab("/?launch=C9");
    expect(await windowAccess(spent.page)).toEqual({ kind: "launch-used" });
    expect(spent.replaced).toEqual(["/"]);
    expect(await windowAccess(tab("/?launch=", {}).page)).toEqual({ kind: "launch-used" });

    const kept = tab("/?launch=C9", { stored: "T-current" });
    expect(await windowAccess(kept.page)).toEqual({ kind: "granted", token: "T-current" });
    const stale = tab("/?launch=C9", { stored: "T-old" });
    expect(await windowAccess(stale.page)).toEqual({ kind: "launch-used" });
    expect(stale.stored()).toBeNull();
  });

  it("starts the window when the server cannot say no (no answer at /health): its bridge tells what it finds", async () => {
    const t = tab("/", { stored: "T-any", token: null });
    expect(await windowAccess(t.page)).toEqual({ kind: "granted", token: "T-any" });
  });

  it("works without storage, for this page", async () => {
    for (const storage of ["refused", "throws"] as const) {
      const t = tab("/?launch=C1", { codes: ["C1"], storage });
      expect(await windowAccess(t.page), storage).toEqual({ kind: "granted", token: "T-current" });
      expect(await windowAccess(tab("/", { storage }).page), storage).toEqual({ kind: "earlier" });
    }
  });

  it("treats a failing exchange or check as no answer", async () => {
    const t = tab("/?launch=C1", { stored: "T-current" });
    t.page.redeem = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await windowAccess(t.page)).toEqual({ kind: "granted", token: "T-current" });
    const u = tab("/", { stored: "T-x" });
    u.page.check = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await windowAccess(u.page)).toEqual({ kind: "granted", token: "T-x" });
  });
});

describe("where the window reads its token", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? sources(path) : /\.(ts|html)$/.test(name) ? [path] : [];
    });

  it("starts the page through the access: the window gets the token from it, never from the address", () => {
    const main = readFileSync(join(root, "window", "main.ts"), "utf8");
    expect(main).toContain("enterWindow(document, (token) => startWindow(document, { token }))");
    const readers = [...sources(join(root, "src")), ...sources(join(root, "window"))].filter((f) => /get\(\s*["']token["']\s*\)/.test(readFileSync(f, "utf8")));
    expect(readers.map((f) => relative(root, f).replace(/\\/g, "/"))).toEqual(["src/bridge/access.ts"]);
  });
});

describe("what a tab without access says", () => {
  it("says it belongs to an earlier session, or that the link worked once, in English and German", () => {
    expect(accessWords("earlier").title).toBe("This CodeCivitas window belongs to an earlier session, or its address is incomplete.");
    expect(accessWords("earlier").text).toContain("codecivitas_open returns it");
    expect(accessWords("launch-used").title).toMatch(/works only once and only for a few minutes/);
    withLocale("de", () => {
      expect(accessWords("earlier").title).toBe("Dieses CodeCivitas-Fenster gehört zu einer früheren Sitzung, oder seine Adresse ist unvollständig.");
      expect(accessWords("launch-used").title).toMatch(/funktioniert nur einmal/);
      expect(accessWords("earlier").text).toContain("codecivitas_open nennt sie");
    });
  });
});

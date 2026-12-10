/**
 * How the window gets the token of its server, and keeps it out of the address bar and the browser history.
 *
 * - **Where the token comes from.** The browser CodeCivitas starts opens `/?launch=<one-time code>`; the page exchanges
 *   the code once, with a request of its own (`POST /launch`), for the token. An address with `?token=` (the line
 *   "Window" in the terminal, the result of `codecivitas_open`) gives it directly. A reload finds it in the
 *   `sessionStorage` of the tab (`TOKEN_KEY`).
 * - **Never in the address.** `launch` and `token` leave the address at once (`history.replaceState`), before anything
 *   else happens; the other parameters (`lang`, `view`) and the fragment stay. The history keeps at most the spent
 *   one-time code: the token is never the address of a page the browser was sent to.
 * - **Only this tab.** `sessionStorage` belongs to the tab and its origin and ends with it: no cookie (it would go to
 *   every server on this host), no `localStorage` (it would outlive the server and reach every tab). A tab the browser
 *   duplicates keeps it; a tab opened by hand at the bare address has none.
 * - **The address wins.** A code or a token in the address is used before the one stored; a token the server does not
 *   know (a new start of CodeCivitas has a new one, on the same port) is dropped from the storage, and the window says
 *   it belongs to an earlier session instead of trying to connect.
 *
 * Plain logic without DOM, tested in Node; the browser side is `browserAccessPage` and `app/window-access.ts`.
 */

import type { ServerAnswer } from "./websocket.js";

/** The key of the token in the `sessionStorage` of the tab. */
export const TOKEN_KEY = "codecivitas_token";

/** The parameters of the address that carry a secret: they leave it as soon as the page reads them. */
export const SECRET_PARAMS: readonly string[] = ["launch", "token"];

/** What the window needs of the browser to find its token. */
export interface AccessPage {
  readonly location: { readonly pathname: string; readonly search: string; readonly hash: string };
  /** Puts another address in place of the current one, without a new entry in the history. */
  replaceAddress(address: string): void;
  /** The `sessionStorage` of the tab; null where the browser refuses it. */
  readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /** Exchanges a one-time code for the token; null when the code was used already or has expired. */
  redeem(code: string): Promise<string | null>;
  /** Who answers to this token at the address of the page (`WebSocketBridge.whoAnswers`). */
  check(token: string): Promise<ServerAnswer>;
}

/**
 * What the window may do:
 * - `granted`: connect with `token`.
 * - `earlier`: no token, or one the server does not know: the tab belongs to an earlier session, or its address is
 *   incomplete.
 * - `launch-used`: the one-time code of the address was used already or has expired, and the tab has no token of its
 *   own.
 */
export type WindowAccess = { kind: "granted"; token: string } | { kind: "earlier" } | { kind: "launch-used" };

/**
 * The address without `launch` and `token`, as path, parameters and fragment; null when it holds neither (nothing to
 * replace). The order of the other parameters stays.
 */
export function addressWithoutSecrets(location: AccessPage["location"]): string | null {
  const params = new URLSearchParams(location.search);
  if (!SECRET_PARAMS.some((name) => params.has(name))) return null;
  for (const name of SECRET_PARAMS) params.delete(name);
  const rest = params.toString();
  return `${location.pathname}${rest ? `?${rest}` : ""}${location.hash}`;
}

function readStored(page: AccessPage): string | null {
  try {
    return page.storage?.getItem(TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

function store(page: AccessPage, token: string): void {
  try {
    page.storage?.setItem(TOKEN_KEY, token);
  } catch {
    // No storage (refused, or full): the token holds for this page; a reload then says the address is incomplete.
  }
}

function forget(page: AccessPage): void {
  try {
    page.storage?.removeItem(TOKEN_KEY);
  } catch {
    // Nothing stored that could be read either.
  }
}

/**
 * Finds the token of the window: from the address (a one-time code, or the token itself), else from the storage of the
 * tab. Cleans the address first. A token is kept in the storage once the server took it; one it does not know is
 * dropped. A server that does not answer at all (`none`) cannot say no: the window starts and its bridge says what it
 * finds.
 */
export async function windowAccess(page: AccessPage): Promise<WindowAccess> {
  const params = new URLSearchParams(page.location.search);
  const launch = params.get("launch");
  const given = params.get("token") || null;
  const clean = addressWithoutSecrets(page.location);
  if (clean !== null) {
    try {
      page.replaceAddress(clean);
    } catch {
      // A browser that refuses: the address keeps what it had, the window still works.
    }
  }

  if (given === null && launch) {
    const redeemed = await page.redeem(launch).catch(() => null);
    if (redeemed) {
      store(page, redeemed);
      return { kind: "granted", token: redeemed };
    }
  }

  const stored = readStored(page);
  for (const token of given !== null && given !== stored ? [given, stored] : [stored]) {
    if (!token) continue;
    const answer = await page.check(token).catch((): ServerAnswer => "none");
    if (answer === "other") {
      if (token === stored) forget(page);
      continue;
    }
    store(page, token);
    return { kind: "granted", token };
  }
  return given === null && launch !== null ? { kind: "launch-used" } : { kind: "earlier" };
}

/** The browser as `AccessPage`: the address and history of `win`, its `sessionStorage` and requests to its server. */
export function browserAccessPage(win: Window, check: (token: string) => Promise<ServerAnswer>): AccessPage {
  let storage: AccessPage["storage"] = null;
  try {
    storage = win.sessionStorage;
  } catch {
    // Storage refused for this page (a setting of the browser).
  }
  return {
    location: win.location,
    replaceAddress: (address) => win.history.replaceState(win.history.state, "", address),
    storage,
    redeem: async (code) => {
      const response = await win.fetch("/launch", { method: "POST", body: code, cache: "no-store" });
      if (!response.ok) return null;
      const body = (await response.json()) as { token?: unknown } | null;
      return typeof body?.token === "string" && body.token ? body.token : null;
    },
    check,
  };
}

// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://localhost/" }
//
// The start of the window page against a real local endpoint of the server, as the browser does it: the page the
// server serves without a token, the one-time code exchanged by `POST /launch`, the address cleaned, the token kept in
// the `sessionStorage` of the tab for a reload, and the notice of a tab without access in the window's language. Then
// a new start of the server on the same port with a new token: the old one in the storage does not confuse the tab.

import { request } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LocalEndpoint } from "../../server/src/http.js";
import type { ViewHub } from "../../server/src/hub.js";
import { TOKEN_KEY } from "../src/bridge/access.js";
import { enterWindow } from "../src/app/window-access.js";
import { setLocale } from "../src/i18n/i18n.js";

// The page as the server serves it from the sources (the built one is the same file, bundled).
const viewDir = join(fileURLToPath(import.meta.url), "../../window");
const hub = { viewCount: 0, attach: () => ({ id: "v1" }), handle() {}, detach() {} } as unknown as ViewHub;
let endpoint: LocalEndpoint;
let port = 0;

async function startServer(at = 0): Promise<void> {
  endpoint = new LocalEndpoint(hub, { viewDir, ...(at ? { port: at } : {}) });
  await endpoint.start();
  port = Number(new URL(endpoint.url).port);
}

beforeAll(() => startServer());
afterAll(() => endpoint.stop());

// A browser names the origin of the page on a request that is no GET or HEAD, also to its own origin (Fetch, "append a
// request `Origin` header"), and a text body goes as `text/plain;charset=UTF-8`. happy-dom leaves the origin out (it is
// a header a page may not set), so such a request of the page is sent here as the browser sends it.
const tabWindow = document.defaultView!;
const pageFetch = tabWindow.fetch.bind(tabWindow);
tabWindow.fetch = ((input: RequestInfo | URL, init: RequestInit = {}) => {
  const method = (init.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") return pageFetch(input, init);
  const url = new URL(String(input), location.href);
  const body = String(init.body ?? "");
  return new Promise<Response>((resolve, reject) => {
    const headers = { origin: location.origin, "content-type": "text/plain;charset=UTF-8", "content-length": String(Buffer.byteLength(body)) };
    const req = request({ host: "127.0.0.1", port: url.port, path: url.pathname + url.search, method, headers: { host: url.host, ...headers } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (d: string) => (text += d));
      res.on("end", () => resolve(new Response(text, { status: res.statusCode ?? 0 })));
    });
    req.on("error", reject);
    req.end(body);
  });
}) as typeof tabWindow.fetch;

/** Opens `address` in the tab: the page as the server serves it there (without its scripts), then its start. */
async function open(address: string): Promise<{ status: number; started: string[]; html: string }> {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(address);
  const response = await fetch(address);
  const html = await response.text();
  document.open();
  document.write(html.replace(/<script\b[\s\S]*?<\/script>/gi, ""));
  document.close();
  const started: string[] = [];
  await enterWindow(document, (token) => started.push(token));
  return { status: response.status, started, html };
}

const notice = () => document.getElementById("access-notice");

describe("the window page and its token", () => {
  it("opens with the code the browser was started with, takes it out of the address and keeps the token in the tab", async () => {
    const launch = `${endpoint.launchUrl()}&lang=de#here`;
    const page = await open(launch);
    expect(page.status).toBe(200);
    expect(page.html).not.toContain(endpoint.token);
    expect(page.started).toEqual([endpoint.token]);
    expect(location.href).toBe(`http://localhost:${port}/?lang=de#here`);
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe(endpoint.token);
    expect(notice()).toBeNull();
  });

  it("reloads from the storage of the tab: the page is served without the token", async () => {
    const page = await open(location.href);
    expect(page.status).toBe(200);
    expect(page.started).toEqual([endpoint.token]);
    expect(location.href).toBe(`http://localhost:${port}/?lang=de#here`);
  });

  it("takes the token from an address with ?token= and cleans that address too", async () => {
    sessionStorage.clear();
    const page = await open(`http://localhost:${port}/?view=2d&token=${endpoint.token}`);
    expect(page.started).toEqual([endpoint.token]);
    expect(location.href).toBe(`http://localhost:${port}/?view=2d`);
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe(endpoint.token);
  });

  it("says a used code works only once, in the language of the window, when the tab has no token", async () => {
    const launch = endpoint.launchUrl();
    expect((await open(`${launch}&lang=en`)).started).toEqual([endpoint.token]);
    sessionStorage.clear();
    const again = await open(`${launch}&lang=de`);
    expect(again.started).toEqual([]);
    expect(location.href).toBe(`http://localhost:${port}/?lang=de`);
    expect(notice()?.getAttribute("role")).toBe("alert");
    expect(notice()?.textContent).toContain("Dieser Link zum CodeCivitas-Fenster funktioniert nur einmal");
    expect(document.body.children).toHaveLength(1);
  });

  it("says a tab without any token belongs to an earlier session, or that its address is incomplete", async () => {
    sessionStorage.clear();
    const page = await open(`http://localhost:${port}/?lang=en`);
    expect(page.status).toBe(200);
    expect(page.started).toEqual([]);
    expect(notice()?.textContent).toContain("This CodeCivitas window belongs to an earlier session, or its address is incomplete.");
  });

  it("is not confused by the token of the previous start after a restart on the same port; a new address wins", async () => {
    const old = endpoint.token;
    sessionStorage.setItem(TOKEN_KEY, old);
    const at = port;
    await endpoint.stop();
    await startServer(at);
    expect(endpoint.token).not.toBe(old);

    // The old tab reloads: the server it finds does not know its token.
    const reload = await open(`http://localhost:${port}/?lang=de`);
    expect(reload.started).toEqual([]);
    expect(notice()?.textContent).toContain("Dieses CodeCivitas-Fenster gehört zu einer früheren Sitzung");
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();

    // The address of the new start, in the same tab with the old token stored: the address wins.
    sessionStorage.setItem(TOKEN_KEY, old);
    const fresh = await open(endpoint.launchUrl());
    expect(fresh.started).toEqual([endpoint.token]);
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe(endpoint.token);
    expect(location.href).toBe(`http://localhost:${port}/`);
  });
});

afterAll(() => setLocale("en"));

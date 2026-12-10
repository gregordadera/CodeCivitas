/**
 * The local endpoint against hostile requests, on the real HTTP server with raw sockets, so the
 * request target reaches the server exactly as written (no client normalises it). Any web page can send such
 * requests to localhost; none of them may end the process, reach a file outside the view folder or reach data without
 * the token. The page itself is served without it: the open-source viewer, which holds no data (as under /view/).
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { PROTOCOL } from "@codecivitas/core";
import { inlineScriptHashes, LocalEndpoint } from "../src/http.js";
import type { ViewHub } from "../src/hub.js";
import { STUB_VIEW_HTML } from "../src/stub-view.js";

const endpoints: LocalEndpoint[] = [];
afterEach(async () => {
  await Promise.all(endpoints.splice(0).map((e) => e.stop()));
});

/** A view folder with an index and an asset, and secrets beside it (one with the folder's name as prefix). */
function viewFolder() {
  const base = mkdtempSync(join(tmpdir(), "codecivitas-http-"));
  const viewDir = join(base, "view");
  mkdirSync(join(viewDir, "assets"), { recursive: true });
  writeFileSync(join(viewDir, "index.html"), "<html>VIEW</html>");
  writeFileSync(join(viewDir, "assets", "a.js"), "console.log(1)");
  writeFileSync(join(base, "secret.txt"), "SECRET-OUTSIDE");
  writeFileSync(join(base, "view-evil.txt"), "SECRET-SIBLING");
  return { base, viewDir };
}

async function started(viewDir: string | null = null) {
  const hub = { viewCount: 0, attach: () => ({ id: "v1" }), handle() {}, detach() {} } as unknown as ViewHub;
  const endpoint = new LocalEndpoint(hub, { viewDir });
  endpoints.push(endpoint);
  await endpoint.start();
  const port = Number(new URL(endpoint.url).port);
  return { endpoint, port, token: endpoint.token };
}

interface Raw {
  status: number;
  head: string;
  body: string;
}

/** Sends one request as written and reads the answer until the server closes (or 5 s pass). */
function raw(port: number, text: string): Promise<Raw> {
  return new Promise((resolve) => {
    let buf = "";
    const s = connect(port, "127.0.0.1", () => s.write(text));
    const done = () => {
      clearTimeout(timer);
      const [head = "", ...rest] = buf.split("\r\n\r\n");
      resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(head)?.[1] ?? 0), head, body: rest.join("\r\n\r\n") });
    };
    const timer = setTimeout(() => {
      s.destroy();
      done();
    }, 5000);
    s.setEncoding("utf8");
    s.on("data", (d: string) => {
      buf += d;
      // An accepted upgrade keeps the socket open: the head is all there is to read.
      if (buf.startsWith("HTTP/1.1 101") && buf.includes("\r\n\r\n")) s.destroy();
    });
    s.on("close", done);
    s.on("error", () => undefined);
  });
}

function get(port: number, target: string, headers: Record<string, string> = {}, method = "GET"): Promise<Raw> {
  const all = { Host: `localhost:${port}`, Connection: "close", ...headers };
  return raw(port, `${method} ${target} HTTP/1.1\r\n${Object.entries(all).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
}

function upgrade(port: number, target: string, headers: Record<string, string> = {}): Promise<Raw> {
  return get(port, target, { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", ...headers });
}

describe("local endpoint against malformed requests", () => {
  it("answers targets that do not parse as a path and keeps running", async () => {
    const { viewDir } = viewFolder();
    const { port, token } = await started(viewDir);
    // Each of these threw out of the request handler before (new URL("//", base), decodeURIComponent) and ended the process.
    for (const target of ["//", "//?a", "//:80", `//?token=${token}`, "/view/%zz", "/view/%c0%af", "/view/%E2%82", "*"]) {
      const r = await get(port, target);
      expect([400, 401, 404], target).toContain(r.status);
      expect((await get(port, "/health")).status, `alive after ${target}`).toBe(200);
    }
  });

  it("refuses WebSocket upgrades to malformed targets and keeps running", async () => {
    const { port, token } = await started();
    for (const target of ["//", `//ws?token=${token}`, "//:80", `/ws/?token=${token}`, `/WS?token=${token}`]) {
      const r = await upgrade(port, target);
      expect(r.status, target).not.toBe(101);
      expect((await get(port, "/health")).status, `alive after upgrade ${target}`).toBe(200);
    }
    // The right target still upgrades.
    expect((await upgrade(port, `/ws?token=${token}`)).status).toBe(101);
  });
});

describe("local endpoint: token, host and method", () => {
  it("serves the page without the token, so a reload works; it holds no token and no data", async () => {
    const { viewDir } = viewFolder();
    writeFileSync(join(viewDir, "index.html"), "<html><body>VIEW</body></html>");
    for (const dir of [null, viewDir]) {
      const { port, token } = await started(dir);
      for (const target of ["/", "/index.html", `/?token=${token}`, "/?token=wrong", "/?launch=whatever", "/?lang=de&view=2d"]) {
        for (const method of ["GET", "HEAD"]) {
          const r = await get(port, target, {}, method);
          expect(r.status, `${method} ${target}`).toBe(200);
          expect(r.head, target).toMatch(/cache-control: no-store/i);
          expect(r.head, target).toMatch(/referrer-policy: no-referrer/i);
          expect(r.head, target).not.toMatch(/^location:/im);
          expect(r.head + r.body, target).not.toContain(token);
        }
      }
      // Absolute form: the target names another host; not served.
      expect((await get(port, `http://evil.example/?token=${token}`)).status).not.toBe(200);
    }
  });

  it("needs the exact token for the socket, the question to the agent and the details of /health, in any position of the query", async () => {
    const { port, token } = await started();
    const wrong = [token.toUpperCase() === token ? token.toLowerCase() : token.toUpperCase(), token.slice(0, -1), `${token}x`, "", "wrong"];
    for (const t of wrong) {
      expect((await upgrade(port, `/ws?token=${encodeURIComponent(t)}`)).status, t).toBe(401);
      expect((await get(port, `/agent/question?token=${encodeURIComponent(t)}`)).status, t).toBe(401);
      expect((await get(port, `/health?token=${encodeURIComponent(t)}`)).body, t).not.toContain("protocol");
    }
    expect((await upgrade(port, "/ws")).status).toBe(401);
    expect((await upgrade(port, `/ws?token=x&token=${token}`)).status).toBe(401); // the first value counts
    expect((await upgrade(port, `/ws?token=${token}`)).status).toBe(101);
    expect((await get(port, `/agent/question?token=${token}`)).status).toBe(404); // no Codex question here
    expect((await get(port, `/health?token=${token}`)).body).toContain("protocol");
  });

  it("accepts only GET and HEAD", async () => {
    const { port, token } = await started();
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS", "PATCH"]) {
      expect((await get(port, `/?token=${token}`, { "Content-Length": "0" }, method)).status, method).toBe(405);
      expect((await get(port, "/", { "Content-Length": "0" }, method)).status, method).toBe(405);
    }
  });

  it("exchanges a one-time code for the token only by POST from its own origin, with the code as plain text", async () => {
    const { endpoint, port, token } = await started();
    const code = new URL(endpoint.launchUrl()).searchParams.get("launch")!;
    const origin = `http://localhost:${port}`;
    const post = (body: string, headers: Record<string, string> = {}, method = "POST") =>
      raw(port, `${method} /launch HTTP/1.1\r\n${Object.entries({ Host: `localhost:${port}`, Origin: origin, "Content-Type": "text/plain;charset=UTF-8", "Content-Length": String(Buffer.byteLength(body)), Connection: "close", ...headers }).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n${body}`);
    // Refused before the code is looked at: none of these uses it up.
    for (const method of ["GET", "HEAD", "PUT", "OPTIONS"]) expect((await post(code, {}, method)).status, method).toBe(405);
    for (const o of ["null", "https://evil.example", `http://localhost:${port + 1}`, `http://127.0.0.1:${port}`]) expect((await post(code, { Origin: o })).status, o).toBe(403);
    expect((await post(code, { Origin: "" })).status).toBe(403);
    for (const type of ["application/x-www-form-urlencoded", "multipart/form-data", "application/json", "text/plain"]) expect((await post(code, { "Content-Type": type })).status, type).toBe(415);
    expect((await post("x".repeat(129))).status).toBe(413);
    for (const host of [`evil.example:${port}`, `localhost:${port + 1}`]) expect((await post(code, { Host: host, Origin: `http://${host}` })).status, host).toBe(403);
    // The code works once; the answer is the token in a body that is not kept, never an address.
    const ok = await post(code);
    expect(ok.status).toBe(200);
    expect(ok.body).toContain(JSON.stringify({ token })); // as sent: in a chunk of its own
    expect(ok.head).toMatch(/cache-control: no-store/i);
    expect(ok.head).toMatch(/content-type: application\/json/i);
    expect(ok.head).not.toMatch(/^location:/im);
    expect(ok.head).not.toMatch(/access-control-allow-origin/i);
    const again = await post(code);
    expect(again.status).toBe(401);
    expect(again.body).not.toContain(token);
    // Not the token itself, nor a guess.
    for (const guess of [token, "", "x", `${code}x`]) expect((await post(guess)).status, guess).not.toBe(200);
  });

  it("refuses Host headers that are not the loopback interface on this port", async () => {
    const { port, token } = await started();
    for (const host of [`localhost.:${port}`, `127.1:${port}`, `[::ffff:127.0.0.1]:${port}`, `evil.example:${port}`, "localhost", `localhost:${port + 1}`, `localhost:${port}@evil.example`]) {
      expect((await get(port, `/?token=${token}`, { Host: host })).status, host).toBe(403);
      expect((await upgrade(port, `/ws?token=${token}`, { Host: host })).status, `upgrade ${host}`).toBe(403);
    }
    for (const host of [`127.0.0.1:${port}`, `LOCALHOST:${port}`]) expect((await get(port, `/?token=${token}`, { Host: host })).status, host).toBe(200);
  });

  it("refuses WebSocket origins other than this server", async () => {
    const { port, token } = await started();
    for (const origin of ["null", "https://evil.example", `https://localhost:${port}`, `http://localhost:${port}.evil.example`, `http://localhost:${port + 1}`, "file://"]) {
      expect((await upgrade(port, `/ws?token=${token}`, { Origin: origin })).status, origin).toBe(403);
    }
    expect((await upgrade(port, `/ws?token=${token}`, { Origin: `http://localhost:${port}` })).status).toBe(101);
    expect((await upgrade(port, "/ws?token=wrong", { Origin: `http://localhost:${port}` })).status).toBe(401);
  });

  it("sends a content security policy that allows only this server", async () => {
    const { port, token } = await started();
    const r = await get(port, `/?token=${token}`);
    const csp = /content-security-policy: ([^\r\n]+)/i.exec(r.head)?.[1] ?? "";
    expect(csp).toContain("default-src 'self'");
    // 'self' covers the socket on the page's own host and port, also on [::1], which browsers refuse as a source.
    expect(csp).toContain(`connect-src 'self' ws://localhost:${port} ws://127.0.0.1:${port};`);
    expect(csp).not.toContain("[::1]");
    expect(csp).not.toMatch(/ws:\/\/[^ ]*:\*/);
    for (const d of ["object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"]) expect(csp).toContain(d);
    expect(r.head).toMatch(/x-content-type-options: nosniff/i);
  });

  it("allows inline scripts by their hash only, never 'unsafe-inline'", async () => {
    // The stub view: one inline script.
    const stub = await started();
    const page = await get(stub.port, `/?token=${stub.token}`);
    const scriptSrc = (head: string) => /content-security-policy: [^\r\n]*script-src ([^;\r\n]+)/i.exec(head)?.[1] ?? "";
    expect(scriptSrc(page.head)).not.toContain("unsafe-inline");
    expect(scriptSrc(page.head).split(" ")).toEqual(["'self'", ...inlineScriptHashes(STUB_VIEW_HTML)]);
    expect(inlineScriptHashes(STUB_VIEW_HTML)).toHaveLength(1);

    // A built view saved with CRLF: hashed as the browser parses it (LF); a script with src needs no hash.
    const { viewDir } = viewFolder();
    const inline = "\r\n  var dark = 1;\r\n";
    writeFileSync(join(viewDir, "index.html"), `<html><head><script>${inline}</script><script type="module" crossorigin src="/view/assets/a.js"></script></head><body>VIEW</body></html>`);
    const built = await started(viewDir);
    const head = (await get(built.port, `/?token=${built.token}`)).head;
    const expected = `'sha256-${createHash("sha256").update("\n  var dark = 1;\n").digest("base64")}'`;
    expect(scriptSrc(head).split(" ")).toEqual(["'self'", expected]);
    // The page without a token has the same policy; answers that are no page run no script at all.
    expect(scriptSrc((await get(built.port, "/")).head).split(" ")).toEqual(["'self'", expected]);
    expect(scriptSrc((await get(built.port, "/nothing")).head)).toBe("'self'");
  });

  it("tells only the token holder the protocol and the number of windows on /health", async () => {
    const { port, token } = await started();
    const open = await fetch(`http://localhost:${port}/health`);
    expect(open.status).toBe(200);
    // Who answers, without the token: CodeCivitas and its instance (the command line tells its own from another).
    const who = (await open.json()) as Record<string, unknown>;
    expect(who).toEqual({ ok: true, app: "codecivitas", instance: expect.stringMatching(/^[A-Za-z0-9_-]{1,64}$/) });
    const full = await fetch(`http://localhost:${port}/health?token=${token}`);
    expect(await full.json()).toEqual({ ok: true, app: "codecivitas", instance: who.instance, protocol: PROTOCOL, views: 0 });
  });
});

describe("local endpoint: view assets", () => {
  it("serves files of the view folder and nothing beside it, however the path is written", async () => {
    const { viewDir } = viewFolder();
    const { port } = await started(viewDir);
    const asset = await get(port, "/view/assets/a.js");
    expect(asset.status).toBe(200);
    expect(asset.body).toContain("console.log(1)");
    const attacks = [
      "/view/../secret.txt",
      "/view/..%2fsecret.txt",
      "/view/..%5csecret.txt",
      "/view/%2e%2e/secret.txt",
      "/view/%2e%2e%2fsecret.txt",
      "/view/%252e%252e%252fsecret.txt",
      "/view/..\\secret.txt",
      "/view/assets/..%2f..%2fsecret.txt",
      "/view/../view-evil.txt",
      "/view/%2e%2e%2fview-evil.txt",
      "/view/..%2fview-evil.txt",
      `/view/${encodeURIComponent(join(viewDir, "..", "secret.txt"))}`,
      "/view/C:%2fWindows%2fwin.ini",
      "/view/%5c%5c127.0.0.1%5cc$%5cWindows%5cwin.ini",
      "/view/a.js%00",
      "/view/",
      "/view/assets",
    ];
    for (const target of attacks) {
      const r = await get(port, target);
      expect([400, 404], target).toContain(r.status);
      expect(r.body, target).not.toContain("SECRET");
    }
  });

  it("guards the practice page under /view/ as the window at /: its inline scripts by their hash, no framing, no sniffing", async () => {
    // The window's own page (the practice tab of the guide opens it as /view/index.html), built when it is.
    const pages = [fileURLToPath(new URL("../../view/window/index.html", import.meta.url)), fileURLToPath(new URL("../../view/dist/window/index.html", import.meta.url))].filter((p) => existsSync(p));
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      const { viewDir } = viewFolder();
      const html = readFileSync(page, "utf8");
      writeFileSync(join(viewDir, "index.html"), html);
      const { port, token } = await started(viewDir);
      const r = await get(port, "/view/index.html?guide=relations&lang=de");
      expect(r.status, page).toBe(200);
      expect(r.head).toMatch(/content-type: text\/html/i);
      expect(r.head).toMatch(/x-content-type-options: nosniff/i);
      expect(r.head).toMatch(/referrer-policy: no-referrer/i);
      const csp = /content-security-policy: ([^\r\n]+)/i.exec(r.head)?.[1] ?? "";
      for (const d of ["default-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"]) expect(csp, page).toContain(d);
      // Every inline script of the page runs (its hash, taken here on its own), and nothing else inline does.
      const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].filter((m) => !/\bsrc\s*=/i.test(m[1]!));
      expect(scripts.length, page).toBeGreaterThan(0);
      const hashes = scripts.map((m) => `'sha256-${createHash("sha256").update(m[2]!.replace(/\r\n?/g, "\n")).digest("base64")}'`);
      const scriptSrc = /script-src ([^;]+)/.exec(csp)?.[1] ?? "";
      expect(scriptSrc.split(" "), page).toEqual(["'self'", ...hashes]);
      expect(scriptSrc).not.toContain("unsafe-inline");
      // The same policy as the window at /, which serves the same page, with or without the token.
      const window = /content-security-policy: ([^\r\n]+)/i.exec((await get(port, `/?token=${token}`)).head)?.[1];
      expect(csp).toBe(window);
      expect(/content-security-policy: ([^\r\n]+)/i.exec((await get(port, "/")).head)?.[1]).toBe(window);
    }
  });

  it("sends every other file under /view/ with nosniff and no referrer, without a policy that would bind a worker", async () => {
    const { viewDir } = viewFolder();
    const { port } = await started(viewDir);
    const asset = await get(port, "/view/assets/a.js");
    expect(asset.status).toBe(200);
    expect(asset.head).toMatch(/content-type: text\/javascript/i);
    expect(asset.head).toMatch(/x-content-type-options: nosniff/i);
    expect(asset.head).toMatch(/referrer-policy: no-referrer/i);
    expect(asset.head).not.toMatch(/content-security-policy/i);
  });
});

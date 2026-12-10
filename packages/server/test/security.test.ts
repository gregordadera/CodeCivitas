import { request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { CodeCivitasServer } from "../src/app.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const servers: CodeCivitasServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function started() {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
  servers.push(app);
  const { url } = await app.open(ws.modelPath);
  return new URL(url);
}

function get(url: URL, path: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: url.port, path, headers: { host: url.host, ...headers } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

describe("local endpoint security", () => {
  it("serves the page with or without a token (it finds the token itself), its data only with the right one", async () => {
    const url = await started();
    const token = url.searchParams.get("token")!;
    expect(await get(url, `/?token=${token}`)).toBe(200);
    expect(await get(url, "/")).toBe(200);
    expect(await get(url, "/?token=wrong")).toBe(200);
    expect(await get(url, `/agent/question?token=${token}`)).toBe(404);
    expect(await get(url, "/agent/question?token=wrong")).toBe(401);
  });

  it("rejects foreign Host headers (DNS rebinding)", async () => {
    const url = await started();
    expect(await get(url, `/?token=${url.searchParams.get("token")}`, { host: `evil.example:${url.port}` })).toBe(403);
  });

  it("rejects WebSocket connections without token or from foreign origins", async () => {
    const url = await started();
    const noToken = new URL(url);
    noToken.searchParams.set("token", "nope");
    await expect(FakeView.connect(noToken.toString())).rejects.toThrow(/401/);
    await expect(FakeView.connect(url.toString(), { origin: "https://evil.example" })).rejects.toThrow(/403/);
    const ok = await FakeView.connect(url.toString(), { origin: `http://localhost:${url.port}` });
    ok.close();
  });

  it("listens on the loopback interface only", async () => {
    const url = await started();
    const app = servers[0]!;
    // @ts-expect-error private access for the test
    const addresses = app.endpoint.servers.map((s) => s.address().address);
    for (const a of addresses) expect(["127.0.0.1", "::1"]).toContain(a);
    expect(url.hostname).toBe("localhost");
  });
});

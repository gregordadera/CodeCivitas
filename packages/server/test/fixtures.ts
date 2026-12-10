import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import {
  PROTOCOL,
  type Model,
  type ServerMessage,
  type ViewCapabilities,
  type ViewMessage,
  type ViewReport,
} from "@codecivitas/core";

const root = fileURLToPath(new URL("../../../", import.meta.url));

export function shopModel(): Model {
  return JSON.parse(readFileSync(join(root, "schema/examples/shop.model.json"), "utf8")) as Model;
}

/** A temp solution directory with the shop model, a .sln and one real source file. */
export function shopWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), "codecivitas-test-"));
  const model = shopModel();
  model.source.solution = join(dir, "Shop.sln");
  const file = join(dir, "src/Shop.Core/Billing/InvoiceService.cs");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Array.from({ length: 320 }, (_, i) => `// line ${i + 1}`).join("\n"));
  writeFileSync(join(dir, "secret.txt"), "do not serve");
  writeFileSync(
    join(dir, "Shop.sln"),
    [
      'Project("{9A19103F-16F7-4668-BE54-9A1E7A4F7556}") = "Shop.Core", "src\\Shop.Core\\Shop.Core.csproj", "{22222222-0000-0000-0000-000000000001}"',
      "EndProject",
      'Project("{9A19103F-16F7-4668-BE54-9A1E7A4F7556}") = "Shop.Web", "src\\Shop.Web\\Shop.Web.csproj", "{22222222-0000-0000-0000-000000000002}"',
      "EndProject",
    ].join("\n"),
  );
  const modelPath = join(dir, "shop.model.json");
  writeFileSync(modelPath, JSON.stringify(model));
  return { dir, model, modelPath, slnPath: join(dir, "Shop.sln"), home: join(dir, ".home") };
}

/**
 * The address with the token that a page opened with `url` ends up connecting with: the address the server starts a
 * browser with carries a one-time code (`?launch=`), which the page exchanges for the token (`redeemLaunch`).
 */
export async function pageAddress(url: string): Promise<string> {
  const u = new URL(url);
  const code = u.searchParams.get("launch");
  if (code === null) return url;
  const token = await redeemLaunch(url);
  if (token === null) throw new Error("the launch code was refused");
  return `${u.origin}/?token=${token}`;
}

/**
 * What the page opened with a one-time code does (`view/src/bridge/access.ts`): `POST /launch` from its own origin,
 * with the code as text; the token, or null when the server refuses the code.
 */
export async function redeemLaunch(url: string, headers: Record<string, string> = {}): Promise<string | null> {
  const u = new URL(url);
  const r = await fetch(`${u.origin}/launch`, { method: "POST", body: u.searchParams.get("launch") ?? "", headers: { origin: u.origin, "content-type": "text/plain;charset=UTF-8", ...headers } });
  if (r.status !== 200) return null;
  return ((await r.json()) as { token: string }).token;
}

type Auto = (m: ServerMessage & { type: "scene" }) => ViewReport | null;

/** A headless view: connects, records messages, acknowledges scenes automatically. */
export class FakeView {
  readonly messages: ServerMessage[] = [];
  private waiters: { test: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void }[] = [];
  viewId = "";
  autoAck: Auto = (m) => ({
    status: "applied",
    focus: m.scene.select ?? [],
    visible: { buildings: 10, dimmed: 7, incoming: 2, outgoing: 1 },
    durationMs: 300,
  });

  private constructor(readonly ws: WebSocket) {
    ws.on("message", (data) => {
      const m = JSON.parse(data.toString()) as ServerMessage;
      this.messages.push(m);
      if (m.type === "hello") this.viewId = m.viewId;
      if (m.type === "scene" && m.origin !== "server") {
        const report = this.autoAck(m);
        if (report) this.send({ type: "scene.ack", seq: m.seq, report });
      }
      this.waiters = this.waiters.filter((w) => {
        if (!w.test(m)) return true;
        w.resolve(m);
        return false;
      });
    });
  }

  /**
   * `capabilities` replace those of the hello, e.g. `{ lenses: [...] }` for a view that draws more lenses.
   * `resumeViewId`: the view connects again after a drop (`hello.resumeViewId`).
   */
  static async connect(url: string, headers: Record<string, string> = {}, capabilities: Partial<ViewCapabilities> = {}, resumeViewId?: string): Promise<FakeView> {
    const u = new URL(await pageAddress(url));
    const ws = new WebSocket(`ws://${u.host}/ws?token=${u.searchParams.get("token")}`, { headers });
    await new Promise<void>((ok, fail) => {
      ws.once("open", () => ok());
      ws.once("error", fail);
      ws.once("unexpected-response", (_req, res) => fail(new Error(`HTTP ${res.statusCode}`)));
    });
    const view = new FakeView(ws);
    view.send({ type: "hello", protocol: PROTOCOL, capabilities: { host: "window", webgl: false, toolCalls: false, speech: false, ...capabilities }, ...(resumeViewId ? { resumeViewId } : {}) });
    await view.next("hello");
    return view;
  }

  send(m: ViewMessage): void {
    this.ws.send(JSON.stringify(m));
  }

  next<T extends ServerMessage["type"]>(type: T, test: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true, timeoutMs = 3000) {
    const found = this.messages.find((m) => m.type === type && test(m as Extract<ServerMessage, { type: T }>));
    if (found) return Promise.resolve(found as Extract<ServerMessage, { type: T }>);
    return new Promise<Extract<ServerMessage, { type: T }>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), timeoutMs);
      this.waiters.push({
        test: (m) => m.type === type && test(m as Extract<ServerMessage, { type: T }>),
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m as Extract<ServerMessage, { type: T }>);
        },
      });
    });
  }

  /** Sends a request and waits for the answer with the same requestId (or an error). */
  async request(m: ViewMessage & { requestId: string }): Promise<ServerMessage> {
    const answer = (x: ServerMessage) => "requestId" in x && x.requestId === m.requestId;
    const result = new Promise<ServerMessage>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for answer to ${m.type}`)), 3000);
      this.waiters.push({
        test: answer,
        resolve: (x) => {
          clearTimeout(timer);
          resolve(x);
        },
      });
    });
    this.send(m);
    return result;
  }

  close(): void {
    this.ws.close();
  }
}

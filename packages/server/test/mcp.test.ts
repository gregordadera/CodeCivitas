import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CodeCivitasServer } from "../src/app.js";
import { agentLabel, createMcpServer } from "../src/mcp.js";
import { FakeView, shopWorkspace } from "./fixtures.js";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

async function connected(clientName = "test") {
  const ws = shopWorkspace();
  const app = new CodeCivitasServer({ home: ws.home, openBrowser: false });
  const mcp = createMcpServer(app);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  const client = new Client({ name: clientName, version: "0" });
  await client.connect(clientSide);
  cleanup.push(() => app.close(), () => client.close());
  return { ws, app, client };
}

const textOf = (r: Awaited<ReturnType<Client["callTool"]>>) => (r.content as { type: string; text: string }[])[0]!.text;

describe("MCP tools", () => {
  it("offers exactly open, show, look, survey, zone, propose and tour with compact descriptions", async () => {
    const { client } = await connected();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["codecivitas_look", "codecivitas_open", "codecivitas_propose", "codecivitas_show", "codecivitas_survey", "codecivitas_tour", "codecivitas_zone"]);
    // Rough token estimate: ~4 characters per token for JSON tool definitions. The limit was 1,500 for five tools
    // (1,498 then). Proposals add codecivitas_propose (about 260) and shortened the texts of the others (1,420 now);
    // about 140 of the total are what the SDK adds to every tool ($schema, execution), not words. Then split comes
    // to codecivitas_propose (`into`), which drops the lengths and counts checkProposal checks anyway: about 1,698.
    // Tours add codecivitas_tour (about 290; the SDK adds about 25 of it): one flat tool for start, add, branch, the
    // steps, pause, resume, stop, status, wait and save, with the station's scene as a plain object the server checks
    // (the fields of codecivitas_show spelled out again would cost about 300 more). The 1,800 allowed for a new field
    // do not fit a whole tool; 2,000 is the least that does (about 1,990 now).
    // The lenses complexity and layers come to show: two words in the lens text and `metric` with its nine
    // values (about 72, the enum alone about 35); quality before tokens, as the user decided: 2,100.
    // The lens path: six words in the lens text and `path` with its three questions (gate, between, onward;
    // about 62 in all, 2,147 now). Without the field the agent could not ask what a type leads to; the other two
    // questions follow from the number of selected symbols, so the field stays one short enum: 2,160.
    // The lens hotspots: five words in the lens text (2,156 now); its metric is one of complexity's, and a
    // metric that does not fit is refused in words, so the text of `metric` stays as it is.
    // A station of codecivitas_tour is a loose object, so title, seconds and texts reach the server
    // (about 6 more); three shorter words in the tour give them back (2,159 now).
    // The lenses domain, security and health (three enum values in show and tour, three short
    // phrases in the lens text; 2,185 now). Without them the agent could not show what the model now knows: 2,190.
    // `healthView` (compiler, refactor, coverage; about 18) without a description of its own, the
    // lens text says "health = what needs repair (healthView)"; paid for by shorter words in open (its path), the lens
    // changes, show and look (2,187 as before).
    // The lenses effects and wiring (two enum values in show and tour, two phrases in the lens text),
    // "findings" in healthView, the sights as metrics and `layer` on a zone plan (no tool of its own); paid for by
    // shorter lens, look, clear and metric texts (2,188 now).
    // The tool annotations (readOnlyHint and the like) are counted apart: hosts decide by them whether
    // to ask the user, and do not hand them to the model, so they cost no tokens of the model (about 120 characters in
    // the listing each). Everything the model reads keeps the limit. focus names its depth 1-5 in words, since Codex
    // drops minimum and maximum from the schema (2,189 now); the other bounds are named by the error when one is missed.
    // `selection` on look (the selection alone, for "this"), a plain boolean whose words are in the text of look;
    // paid for by shorter words in that text (2,189 still).
    const forModel = tools.map(({ annotations: _annotations, ...rest }) => rest);
    const tokens = JSON.stringify(forModel).length / 4;
    console.log(`tool definitions ≈ ${Math.round(tokens)} tokens (annotations not counted)`);
    expect(tokens).toBeLessThan(2190);
    const tour = forModel.find((t) => t.name === "codecivitas_tour")!;
    expect(JSON.stringify(tour).length / 4).toBeLessThan(300);
  });

  it("annotates every tool, so Codex calls them without asking (read-only, or neither destructive nor open-world)", async () => {
    const { client } = await connected();
    const { tools } = await client.listTools();
    const hints = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    expect(hints).toEqual({
      codecivitas_open: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      codecivitas_show: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      codecivitas_look: { readOnlyHint: true, openWorldHint: false },
      codecivitas_survey: { readOnlyHint: true, openWorldHint: false },
      codecivitas_zone: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      codecivitas_propose: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      codecivitas_tour: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    });
    // Codex's rule (codex-rs, MCP tool call approval in its default mode): no question when read-only, or when the tool
    // says it is neither destructive nor open-world; a missing hint counts as true.
    const codexAsks = (a: (typeof tools)[number]["annotations"]) => !(a?.readOnlyHint === true || ((a?.destructiveHint ?? true) === false && (a?.openWorldHint ?? true) === false));
    expect(tools.filter((t) => codexAsks(t.annotations)).map((t) => t.name)).toEqual([]);
  });

  it("puts the tools, the rule on deleting and the recipe resources into the first 512 characters of the instructions", async () => {
    const { client } = await connected();
    const instructions = client.getInstructions() ?? "";
    const start = instructions.slice(0, 512);
    for (const word of ["codecivitas_open", "codecivitas_show", "codecivitas_look", "Never call code deletable", "codecivitas://recipes/onboarding", "codecivitas://recipes/what-breaks", "codecivitas://recipes/can-it-go"]) {
      expect(start).toContain(word);
    }
    expect(instructions).toContain("codecivitas_tour");
    expect(instructions.length).toBeLessThan(820);
  });

  it("does not tie the city to .NET: a model file in the open format, such as TypeScript, opens too", async () => {
    const { client } = await connected();
    const instructions = client.getInstructions() ?? "";
    // The start, all some hosts show, names no language; the end says what opens.
    expect(instructions.split(". ")[0]).toBe("CodeCivitas shows code as a 3D city you share with the user");
    expect(instructions).not.toContain(".NET");
    expect(instructions).toContain("It opens a C# solution, or a model file in the open format, such as one of TypeScript or JavaScript.");
  });

  it("runs open → show → look through the protocol", async () => {
    const { ws, client } = await connected();
    const opened = textOf(await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath } }));
    expect(opened).toContain("Loaded: 4 projects, 10 types");
    const url = /Window: (\S+)/.exec(opened)![1]!;
    const v = await FakeView.connect(url);
    cleanup.push(() => v.close());

    const shown = textOf(await client.callTool({ name: "codecivitas_show", arguments: { select: ["Shop.Billing.Invoice"], camera: { frame: ["Shop.Billing"] } } }));
    expect(shown).toContain("Focus: Invoice");

    const look = textOf(await client.callTool({ name: "codecivitas_look", arguments: {} }));
    expect(look).toContain("Selected: Invoice = t:Shop.Core|Shop.Billing.Invoice");

    const search = textOf(await client.callTool({ name: "codecivitas_look", arguments: { search: "invoice" } }));
    expect(search.split("\n")[0]).toBe("Shop.Billing.Invoice [record]");
  });

  it("names fields the schema does not know instead of dropping them without a word", async () => {
    const { ws, client } = await connected();
    const opened = textOf(await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath } }));
    const v = await FakeView.connect(/Window: (\S+)/.exec(opened)![1]!);
    cleanup.push(() => v.close());
    const shown = textOf(await client.callTool({ name: "codecivitas_show", arguments: { select: ["Shop.Billing.Invoice"], code: { symbol: "Invoice" } } }));
    expect(shown).toContain("Focus: Invoice");
    expect(shown).toContain('Not read: unknown field "code"; to open code use open: {"symbol": "Type" or "Type.Member", "line"}.');
    const odd = textOf(await client.callTool({ name: "codecivitas_look", arguments: { colour: "red", sizes: 1 } }));
    expect(odd).toMatch(/Not read: unknown fields "colour", "sizes"; the fields are .*search/);
    // A known field alone says nothing more.
    const plain = textOf(await client.callTool({ name: "codecivitas_show", arguments: { select: ["Shop.Billing.Invoice"] } }));
    expect(plain).not.toContain("Not read");
  });

  it("names the export call when the model is missing", async () => {
    const { ws, client } = await connected();
    const opened = textOf(await client.callTool({ name: "codecivitas_open", arguments: { path: ws.slnPath } }));
    expect(opened).toContain("Model: waiting");
    expect(opened).toMatch(/Next step: call export_model \{"sessionId":".*Shop\.sln","outputPath":".*\.model\.json","include":\["members","memberEdges","notes","usage","fingerprints","references","tests","summaries","semantics","cycles","returnsSemantic","attributes","refactorPriority","packageAudit","effects","lifecycle","injection","routes","layerRules","effectsVia"]\}/);
    expect(opened).toContain("call it again without that value");
    // No analysis yet, so the AICB's version is not known: the long relations in the call (every AICB takes them), and
    // a line the agent can decide by what its own export_model lists.
    expect(opened).toContain('If the include values your export_model lists contain "memberEdgesCompact" (AICB 0.5.530.230 or later), send it in place of "memberEdges", not beside it');
    expect(opened).toContain('should "memberEdgesCompact" be rejected, use "memberEdges" again rather than neither');
    expect(opened).toContain("export_model and close_session are in the opt-in bundle 'model-export'");
  });

  it("keeps the tool schemas to a subset every MCP host reads (no anyOf, oneOf, allOf, $ref, null types)", async () => {
    const { client } = await connected();
    const { tools } = await client.listTools();
    const found: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${path}[${i}]`));
      if (node === null || typeof node !== "object") return;
      for (const [k, v] of Object.entries(node)) {
        if (["anyOf", "oneOf", "allOf", "$ref", "$defs", "definitions"].includes(k)) found.push(`${path}.${k}`);
        if (k === "type" && (Array.isArray(v) || v === "null")) found.push(`${path}.type=${JSON.stringify(v)}`);
        walk(v, `${path}.${k}`);
      }
    };
    for (const t of tools) {
      expect(t.name).toMatch(/^[a-z0-9_]{1,64}$/);
      expect(t.inputSchema.type).toBe("object");
      walk(t.inputSchema, t.name);
    }
    expect(found).toEqual([]);
  });

  it("offers the full abroad lines on look as an optional plain boolean", async () => {
    const { ws, client } = await connected();
    const { tools } = await client.listTools();
    const look = tools.find((t) => t.name === "codecivitas_look")!;
    const props = look.inputSchema.properties as Record<string, { type?: unknown; description?: string }>;
    expect(props.abroad?.type).toBe("boolean");
    expect(props.abroad?.description).toMatch(/packages, outside projects and references in full/);
    expect(look.inputSchema.required ?? []).not.toContain("abroad");
    await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath } });
    const text = textOf(await client.callTool({ name: "codecivitas_look", arguments: { abroad: true } }));
    expect(text).toContain("Model: ready");
  });

  it("resets focus, camera and the code panel through clear", async () => {
    const { ws, app, client } = await connected();
    const opened = textOf(await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath } }));
    const v = await FakeView.connect(/Window: (\S+)/.exec(opened)![1]!);
    cleanup.push(() => v.close());

    await client.callTool({ name: "codecivitas_show", arguments: { select: ["Shop.Billing.Invoice"], open: { symbol: "Shop.Billing.Invoice" }, camera: { frame: ["Shop.Billing"] } } });
    expect(app.hub.scene.open?.symbol).toBeDefined();
    expect(app.hub.scene.camera).not.toBeNull();

    await client.callTool({ name: "codecivitas_show", arguments: { clear: ["open", "camera"] } });
    expect(app.hub.scene.open).toBeNull();
    expect(app.hub.scene.camera).toBeNull();
    expect(app.hub.scene.select).toHaveLength(1);

    const both = await client.callTool({ name: "codecivitas_show", arguments: { open: { symbol: "Shop.Billing.Invoice" }, clear: ["open"] } });
    expect(both.isError).toBe(true);
    // open as a plain string: the schema refuses it with a message, the server keeps running.
    const plain = await client.callTool({ name: "codecivitas_show", arguments: { open: "Shop.Billing.Invoice" } });
    expect(plain.isError).toBe(true);
    expect(textOf(plain)).toContain("open");
    await client.callTool({ name: "codecivitas_show", arguments: { open: { symbol: "Shop.Billing.Invoice" } } });
    expect(app.hub.scene.open?.symbol).toBe("t:Shop.Core|Shop.Billing.Invoice");
  });

  it("names the connected agent for the window", async () => {
    const { app } = await connected();
    expect(app.hub.agent).toBeNull(); // the test client is called "test"
    expect(agentLabel("claude-code")).toBe("Claude");
    expect(agentLabel("opencode")).toBe("OpenCode");
    expect(agentLabel("codex-mcp-client")).toBe("Codex");
    expect(agentLabel("mcp-client")).toBeNull();
    expect(agentLabel(undefined)).toBeNull();
    expect(agentLabel("acme-mcp-client", "Acme Agent")).toBe("Acme Agent");
    expect(agentLabel("acme-mcp-client", "<b>x</b>")).toBeNull();

    const codex = await connected("codex-mcp-client");
    await expect.poll(() => codex.app.hub.agent).toBe("Codex");
  });

  it("lets a scene right after open wait for the window the server opened", async () => {
    const ws = shopWorkspace();
    const app = new CodeCivitasServer({
      home: ws.home,
      // The browser needs a moment to start and load the window.
      launchBrowser: (url) => setTimeout(() => void FakeView.connect(url).then((v) => cleanup.push(() => v.close())), 300),
    });
    const mcp = createMcpServer(app);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);
    cleanup.push(() => app.close(), () => client.close());

    await client.callTool({ name: "codecivitas_open", arguments: { path: ws.modelPath } });
    const shown = textOf(await client.callTool({ name: "codecivitas_show", arguments: { select: ["Shop.Billing.Invoice"] } }));
    expect(shown).toContain("Focus: Invoice");
  });

  it("rejects invalid scenes at the schema level", async () => {
    const { client } = await connected();
    const r = await client.callTool({ name: "codecivitas_show", arguments: { lens: "nonsense" } });
    expect(r.isError).toBe(true);
  });
});

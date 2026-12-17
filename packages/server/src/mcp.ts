/**
 * MCP layer: registers codecivitas_open, codecivitas_show and codecivitas_look on an McpServer, and
 * codecivitas_survey and codecivitas_zone for the city planning, codecivitas_propose for proposals and
 * codecivitas_tour for tours. Descriptions are kept short (all together ≈ 2,000 tokens at most, see the test).
 * The recipes (`recipes.ts`) are offered as prompts and resources, so they add nothing to the tool list.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  CAMERA_DISTANCES,
  CAMERA_TRANSITIONS,
  EDGE_KINDS,
  FOCUS_DEPTH_MAX,
  FOCUS_DIRECTIONS,
  FOCUS_RESTS,
  HEALTH_VIEWS,
  LENS_METRICS,
  LENSES,
  MEMBER_EDGES_COMPACT_SINCE,
  PANELS,
  PATH_MODES,
  type Scene,
} from "@codecivitas/core";
import { SERVER_VERSION, type CodeCivitasServer } from "./app.js";
import { TOOL_LOOK, TOOL_OPEN, TOOL_PROPOSE, TOOL_SHOW, TOOL_SURVEY, TOOL_TOUR, TOOL_ZONE } from "./tools.js";
import { TOUR_DO } from "./tours.js";
import { UNLOCK_HINT } from "./freshness-look.js";
import { RECIPES, recipeText, recipeUri } from "./recipes.js";
import { startAskHint } from "./start-check.js";

const ref = z.string().min(1).max(500);

/** Fields a call can reset with `clear`; the scene contract resets them with null. */
const CLEARABLE = ["focus", "camera", "open"] as const;

// The tool schemas avoid "object or null" (anyOf), $ref and oneOf: some MCP hosts flatten or drop such schemas
// before the model sees them. Resetting a field goes through `clear` instead of null.
const sceneShape = {
  select: z.array(ref).max(50).optional().describe("Symbols to select: type name, qualified name, namespace, project name or ID. [] clears."),
  lens: z.enum(LENSES).optional().describe("relations: who uses what (a selection); unused: candidates (look says the basis); changes: since the last analysis; complexity; layers: layer or role; impact: what depends on the selection; architecture: cycles, relations against layers; path: way between types or from the gates; hotspots: complex and often changed; domain: business area; security: entrances, sign-in; health: repair (healthView); effects: what touches outside; wiring: who builds it, DI."),
  metric: z.enum(LENS_METRICS).optional().describe("What the lens colours by; effects: a token."),
  path: z.enum(PATH_MODES).optional().describe("Lens path: gate (from nearest entry point), between (first to second selected), onward (what it leads to)."),
  healthView: z.enum(HEALTH_VIEWS).optional(),
  focus: z
    .object({
      direction: z.enum(FOCUS_DIRECTIONS),
      depth: z.number().int().min(1).max(FOCUS_DEPTH_MAX),
      kinds: z.array(z.enum(EDGE_KINDS)).optional(),
      rest: z.enum(FOCUS_RESTS),
    })
    .optional()
    // The bound in words too: some hosts (Codex) drop minimum and maximum from the schema the model sees.
    .describe("Relations around the selection; depth 1-5."),
  camera: z
    .object({
      frame: z.array(ref).max(50).describe("Symbols that must be in view; [] = whole solution."),
      distance: z.enum(CAMERA_DISTANCES).optional(),
      transition: z.enum(CAMERA_TRANSITIONS).optional(),
    })
    .optional(),
  open: z
    .object({ symbol: ref, line: z.number().int().min(1).max(1e6).optional() })
    .optional()
    .describe('Source in the code panel: a type, or a member as "Type.Member".'),
  clear: z
    .array(z.enum(CLEARABLE))
    .max(3)
    .optional()
    .describe("Reset: focus, camera (to the user), open (close the code panel)."),
  marks: z
    .array(z.object({ at: ref, text: z.string().min(1).max(200) }))
    .max(20)
    .optional()
    .describe("Short notes pinned to buildings, shown as yours. [] clears."),
};

/**
 * The name the window uses for the agent ("Ask Codex"), from the client info the MCP host sends when it connects
 * (Claude Code "claude-code", OpenCode "opencode", Codex "codex-mcp-client" with the title "Codex"). An unknown host
 * is named by its title if it has a short, plain one; otherwise the window says "your agent".
 */
export function agentLabel(clientName: string | undefined, title?: string): string | null {
  if (!clientName) return null;
  const known: [RegExp, string][] = [
    [/claude/i, "Claude"],
    [/opencode/i, "OpenCode"],
    [/codex/i, "Codex"],
    [/cursor/i, "Cursor"],
    [/gemini/i, "Gemini"],
    [/copilot|vscode|visual studio code/i, "Copilot"],
  ];
  const match = known.find(([re]) => re.test(clientName))?.[1];
  if (match) return match;
  const plain = title?.trim();
  return plain && /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,23}$/u.test(plain) ? plain : null;
}

/**
 * The server instructions. Some hosts show only their start to the model (Codex: about the first 512 characters), so
 * the tools, the rule on deleting and the recipe resources come first; a test keeps them within that start.
 */
export const SERVER_INSTRUCTIONS =
  "CodeCivitas shows code as a 3D city you share with the user. " +
  "Open it once with codecivitas_open; codecivitas_show steers it, codecivitas_look reads what the user sees or selected (first, on 'this' or 'here'). " +
  "Never call code deletable: unused code is a candidate, not a proof. " +
  `To show someone around, say what a change breaks or whether code can go, follow the recipe (read it unless you have it): ${RECIPES.map(recipeUri).join(", ")}. ` +
  "For a guided tour, plan the first station and start it with codecivitas_tour at once; add the others while it plays. " +
  "Use the qualified names from the city with your code-analysis tools. " +
  "It opens a C# solution, or a model file in the open format, such as one of TypeScript or JavaScript.";

/**
 * What each tool does to its surroundings, as MCP tool annotations. They do not reach the model; hosts decide by them
 * whether to ask the user first. Codex in its default mode asks for every tool that is not read-only, or that does not
 * say both destructiveHint false and openWorldHint false (a missing hint counts as true), so without them `codex exec`
 * refuses every call. All tools stay on this machine (the local window and the CodeCivitas home): openWorldHint false.
 * - look and survey only read. look also marks what it gave as read (orders, a question, the start check): a receipt of
 *   the reading itself, which changes no code, no file of the solution and nothing the window shows.
 * - open, show, zone and propose change what the window shows or CodeCivitas keeps (a plan, a draft proposal); none
 *   deletes or replaces anything of the user's: zone keeps what the user set, a proposal is a draft the user orders.
 * - tour plays a tour in the window; its `save` writes a tour file into `.codecivitas/tours/` of the solution, as a new
 *   file, or in place of an unchecked draft this run started or wrote; never a tour a person reviewed, never one that
 *   changed on disk since (tours.ts `save`). Not destructive.
 */
const READS = { readOnlyHint: true, openWorldHint: false } as const;
const CHANGES_LOCALLY = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
export const TOOL_ANNOTATIONS = {
  [TOOL_OPEN]: CHANGES_LOCALLY,
  [TOOL_SHOW]: CHANGES_LOCALLY,
  [TOOL_LOOK]: READS,
  [TOOL_SURVEY]: READS,
  [TOOL_ZONE]: CHANGES_LOCALLY,
  [TOOL_PROPOSE]: CHANGES_LOCALLY,
  [TOOL_TOUR]: CHANGES_LOCALLY,
} as const;

function text(t: string, isError = false) {
  return { content: [{ type: "text" as const, text: t }], ...(isError ? { isError: true } : {}) };
}

export function createMcpServer(app: CodeCivitasServer): McpServer {
  const server = new McpServer(
    { name: "codecivitas", version: SERVER_VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );
  // This server serves an agent: it writes the model with its own AICB (way 1), so the window's start check offers to
  // ask it.
  app.servesAgent();

  // The views hear at once when the agent comes or goes: the aircraft lands or takes off. Over stdio the host
  // starts one server per agent, so a server has one agent at most; it goes when the host closes the connection.
  server.server.oninitialized = () => {
    const client = server.server.getClientVersion();
    app.hub.agent = agentLabel(client?.name, client?.title);
  };
  const closed = server.server.onclose;
  server.server.onclose = () => {
    app.hub.agent = null;
    app.endpoint.codexQuestion.close();
    closed?.();
  };

  // Every tool call, reading or writing, is a sign of work for the light at the airport, bundled by the hub.
  type Handler = (...args: unknown[]) => unknown;
  const register = server.registerTool.bind(server) as unknown as (name: string, config: unknown, handler: Handler) => unknown;
  // Each tool says what it does to its surroundings (TOOL_ANNOTATIONS), so a host need not ask before every call.
  server.registerTool = ((name: string, config: unknown, handler: Handler) => {
    const fields = Object.keys((config as { inputSchema?: Record<string, unknown> }).inputSchema ?? {});
    const annotations = (TOOL_ANNOTATIONS as Record<string, object>)[name];
    const annotated = annotations ? { ...(config as object), annotations: { ...annotations } } : config;
    return register(name, annotated, async (...args: unknown[]) => {
      app.hub.agentCalled();
      const unknown = unknownFieldsOf(args[0]);
      const result = await handler(...args);
      return unknown.length > 0 ? withNote(result, unknownFieldsText(unknown, fields)) : result;
    });
  }) as unknown as typeof server.registerTool;
  noteUnknownFields(server);

  // Orders wait on the server until the agent looks; every other result says that there are some.
  // So do proposal orders, until look has given their text once; and an order the agent read that a later
  // acceptance found deviating, until look has given that acceptance (look names every deviation it knows). Kept per
  // connection: a new agent session hears of a deviation once more.
  const deviationsSeen = new Set<string>();
  const deviationKey = (d: { id: number; at: string }) => `${d.id}@${d.at}`;
  // The lines about the land around the cities this agent's last look named: look names them again only when they
  // changed. Per connection, as above: a new agent session hears them in full.
  let cityTold: string | undefined;
  const ordersHint = () => {
    const n = app.openOrders;
    const p = app.unreadProposalOrders;
    const parts: string[] = [];
    if (n > 0) parts.push(`${n} open ${n === 1 ? "order" : "orders"}`);
    if (p > 0) parts.push(`${p} proposal ${p === 1 ? "order" : "orders"}`);
    const lines: string[] = [];
    if (parts.length > 0) lines.push(`${parts.join(" and ")} from the user: call ${TOOL_LOOK}.`);
    // A question of the user at a tour station waits in the same way, until look or the tour tool gave it.
    if (app.tours.unreadQuestion) lines.push(`The user asked a question in the tour: call ${TOOL_LOOK}.`);
    // Way 1: a domain map saved or a part of the analysis turned on in the window, which only the agent can bring.
    if (app.agentAskedUnread) lines.push(`The user asked in the window for something only your provider can do: call ${TOOL_LOOK}.`);
    // The start check: to check AICB and analyse, or to plan the city now, until look gave it.
    const startAsk = startAskHint(app.startAsksUnread, TOOL_LOOK);
    if (startAsk) lines.push(startAsk);
    const deviating = (app.hub.proposals?.deviations() ?? []).filter((d) => !deviationsSeen.has(deviationKey(d))).map((d) => d.id);
    if (deviating.length > 0) {
      const ids = deviating.length === 1 ? `Proposal ${deviating[0]}` : `Proposals ${deviating.slice(0, -1).join(", ")} and ${deviating[deviating.length - 1]}`;
      lines.push(`${ids} ${deviating.length === 1 ? "deviates" : "deviate"} from the plan in the last analysis: call ${TOOL_LOOK}.`);
    }
    return lines.length === 0 ? "" : `\n${lines.join("\n")}`;
  };

  server.registerTool(
    TOOL_OPEN,
    {
      title: "Open city",
      description:
        "Open a solution (.sln/.slnx/.slnf) or model file (.json) as a city in a local window. Call once per solution. " +
        "If the result names a next step (export_model with an outputPath), make exactly that call with your AICB tools; the window then updates by itself.",
      inputSchema: { path: z.string().min(1).describe("Absolute path") },
    },
    async ({ path }, extra) => {
      try {
        const r = await app.open(path);
        // A coverage file for the city shown: what it gave, nothing else changed.
        if (r.note !== undefined) return text(`Window: ${r.url}\n${r.note}` + ordersHint());
        if (server.server.getClientVersion()?.name === "codex-mcp-client") {
          app.endpoint.codexQuestion.bind(extra._meta?.threadId);
        }
        const s = r.status;
        const lines = [`Window: ${r.url}`];
        if (s.state === "ready" && s.counts) lines.push(`Loaded: ${s.counts.projects} projects, ${s.counts.types} types, ${s.counts.edges} relations.`);
        else lines.push(`Model: ${s.state}${s.message ? ` (${s.message})` : ""}. The window shows the building land.`);
        // The state of the analysis, and what changed since the user's last visit: the sentence when it is made in
        // time, else a word that look says it; while a new analysis runs, that it follows.
        if (s.state === "ready") lines.push(...(await app.openLines()));
        if (r.nextStep) lines.push(`Next step: call ${r.nextStep}`);
        if (r.nextStep?.includes('"include"')) lines.push("If it rejects an include value as unknown, call it again without that value.");
        // No analysis yet, so the AICB's version is not known (`compactsNext`). The call stays one every AICB takes; the
        // agent decides by what its own export_model lists, not by a version it may not know. Never both forms (AICB
        // writes both), and a refusal must not drop the relations through the line above.
        if (r.nextStep?.includes('"memberEdges"')) lines.push(`If the include values your export_model lists contain "memberEdgesCompact" (AICB ${MEMBER_EDGES_COMPACT_SINCE} or later), send it in place of "memberEdges", not beside it: the same relations, a much smaller file. Otherwise make the call as written; should "memberEdgesCompact" be rejected, use "memberEdges" again rather than neither.`);
        // AICB's own sentence on how its export tools are switched on (AICB 0.5.530.199 on).
        if (r.nextStep?.startsWith("export_model ")) lines.push(UNLOCK_HINT);
        const userWindow = app.userWindowLine(path);
        if (userWindow) lines.push(userWindow);
        return text(lines.join("\n") + ordersHint());
      } catch (e) {
        return text((e as Error).message, true);
      }
    },
  );

  server.registerTool(
    TOOL_SHOW,
    {
      title: "Show in city",
      description:
        "Change what the city shows; only the given fields change. The camera is semantic: name what must be in view. " +
        "Returns what is visible and whether the view confirmed; while the user is busy it becomes a suggestion.",
      inputSchema: {
        bookmark: z.string().min(1).max(80).optional().describe("A bookmark by name (look lists them); other fields apply on top."),
        ...sceneShape,
        panel: z.enum(PANELS).optional().describe("Panel to open with it, e.g. list (a table of what is shown)."),
      },
    },
    async ({ bookmark, clear, panel, ...args }) => {
      try {
        const scene = { ...args } as Scene;
        for (const field of clear ?? []) {
          if (scene[field] !== undefined) return text(`"${field}" is both given and in clear; pass one of them.`, true);
          scene[field] = null;
        }
        const r = await app.show(scene, bookmark, panel);
        return text(r.text + ordersHint(), false);
      } catch (e) {
        return text((e as Error).message, true);
      }
    },
  );

  server.registerTool(
    TOOL_LOOK,
    {
      title: "Look at city",
      description:
        "The view: selection with IDs, lens, what is in view, user actions, bookmarks, to-dos, orders (notes, " +
        "proposals) and their acceptance, changes since last analysis and visit, the land beyond. " +
        "selection: only that; search: type names.",
      inputSchema: {
        search: z.string().max(200).optional().describe("Part of a type name"),
        selection: z.boolean().optional(),
        abroad: z.boolean().optional().describe("true: packages, outside projects and references in full"),
        changes: z.boolean().optional().describe("true: all changes, by name and ID"),
      },
    },
    async ({ search, abroad, changes, selection }) => {
      const brief = selection === true && (search === undefined || search.trim() === "");
      const r = await app.look(search, { abroad: abroad === true, changes: changes === true, selection: selection === true, ...(cityTold !== undefined ? { cityTold } : {}) });
      if (r.cityTold !== undefined) cityTold = r.cityTold;
      // look has waited for the acceptance and named every deviation (not with search, which lists names only, nor with
      // selection, which names the selection only: what waits is then said as after any other tool).
      if (brief) return text(r.text + ordersHint());
      if (search === undefined || search.trim() === "") for (const d of app.hub.proposals?.deviations() ?? []) deviationsSeen.add(deviationKey(d));
      return text(r.text);
    },
  );

  // City planning. Offered in look; only when the user agreed. Values are checked per item in
  // planning.ts, so one wrong value does not fail a whole batch: plain strings, not enums.
  server.registerTool(
    TOOL_SURVEY,
    {
      title: "Survey city plan",
      description:
        "Only after the user agreed to plan the city (look offers it): the next batch of districts, then of types whose building form is only guessed. Answer with codecivitas_zone.",
      inputSchema: {
        after: z.string().max(500).optional().describe("Last ID of the previous batch"),
        district: z.string().max(500).optional().describe("District ID: only inside it"),
      },
    },
    async ({ after, district }) => text(app.survey({ after, district }) + ordersHint()),
  );

  server.registerTool(
    TOOL_ZONE,
    {
      title: "Plan city",
      description:
        "Planning suggestions for IDs from codecivitas_survey: a district takes a ring; a type a form (or keep: true) and maybe a place; each a short reason the user sees. What the user set stays.",
      inputSchema: {
        plans: z
          .array(
            z.object({
              id: ref,
              ring: z.string().max(20).optional().describe("core, middle or edge"),
              form: z.string().max(20).optional().describe("Key from the survey"),
              keep: z.boolean().optional(),
              place: z.string().max(20).optional().describe("square, normal or edge"),
              layer: z.string().max(60).optional().describe('City/district layer, written as AICB rule; "" removes'),
              reason: z.string().max(200).optional(),
            }),
          )
          .min(1)
          .max(100),
      },
    },
    async ({ plans }) => text((await app.planCityAndLayers(plans)) + ordersHint()),
  );

  // Proposals. The agent makes drafts only: no field orders, and the server sets the origin; the user
  // orders in the window. One flat step object, as in the schema of the format, split included (`into`: a list
  // of plain objects, no anyOf/oneOf/$ref/null, so hosts that flatten tool schemas keep it whole).
  server.registerTool(
    TOOL_PROPOSE,
    {
      title: "Propose change",
      description: "Suggest a refactoring of types or members; the user sees a preview and may order it.",
      // Lengths and counts are checked by checkProposal, with a reason the agent reads: the schema leaves them out.
      inputSchema: {
        title: z.string(),
        reason: z.string().optional(),
        steps: z
          .array(
            z.object({
              op: z.enum(["remove", "rename", "move", "note", "split"]),
              // A member as "Type.Member", "Type.Member(int)" for one overload, or its ID (checkProposal resolves it).
              target: z.string().describe("Type or Type.Member"),
              // Names and namespaces are checked by checkProposal too.
              name: z.string().optional().describe("rename: new name"),
              to: z.string().optional().describe("move: namespace (member: type)"),
              project: z.string().optional().describe("move: project"),
              kind: z.enum(["keep", "caution"]).optional(),
              text: z.string().optional().describe("note: reason"),
              into: z
                .array(z.object({ name: z.string(), members: z.array(z.string()) }))
                .optional()
                .describe("split: new types with member names"),
            }),
          ),
      },
    },
    async ({ title, reason, steps }) => {
      const r = app.propose({ title, reason, steps });
      return text(r.text + ordersHint(), !r.ok);
    },
  );

  // Tours. A station's scene takes the fields of codecivitas_show; it is a plain object here and checked by
  // the server (readTourStation), so the definition stays small and flat for hosts that flatten tool schemas.
  server.registerTool(
    TOOL_TOUR,
    {
      title: "Tour",
      description:
        "Guided tour in the window. start: title, stations; station 1 plays at once, add more while it plays (total: planned). " +
        "next, back, go n, pause, resume, stop, status, save name. wait: returns when the user asks; answer with branch.",
      // Whole numbers are checked by the server: z.number().int() would add two long bounds to the definition.
      inputSchema: {
        do: z.enum(TOUR_DO),
        title: z.string().optional(),
        stations: z
          .array(
            // Loose: the server reads title, seconds and texts too (readTourStation); spelled out they would cost tokens.
            z.looseObject({
              text: z.string().describe("Plain text"),
              scene: z.looseObject({}).describe("As codecivitas_show"),
              symbols: z.array(z.string()).optional().describe("Evidence"),
            }),
          )
          .optional(),
        total: z.number().optional(),
        level: z.enum(["beginner", "developer", "architect"]).optional(),
        lang: z.string().optional().describe("e.g. de"),
        n: z.number().optional(),
        name: z.string().optional(),
      },
    },
    async (input) => {
      const r = await app.tour(input);
      return text(r.text + ordersHint(), !r.ok);
    },
  );

  registerRecipes(server);

  return server;
}

/**
 * The recipes: as prompts for the user to pick (with one optional argument), and as resources an agent can read by
 * itself, also in a host that does not list prompts.
 */
function registerRecipes(server: McpServer): void {
  for (const recipe of RECIPES) {
    const { name, argument } = recipe;
    const about = { title: recipe.title, description: recipe.summary };
    server.registerPrompt(name, { ...about, argsSchema: { [argument.name]: z.string().optional().describe(argument.description) } }, (args) => {
      const value = (args as Record<string, string | undefined>)[argument.name];
      return { description: recipe.summary, messages: [{ role: "user" as const, content: { type: "text" as const, text: recipeText(recipe, value) } }] };
    });
    server.registerResource(name, recipeUri(recipe), { ...about, mimeType: "text/markdown" }, (uri) => ({
      contents: [{ uri: uri.href, mimeType: "text/markdown", text: recipeText(recipe) }],
    }));
  }
}

// --- fields the schema does not know ---------------------------------------------------------------------------------

/** The unknown fields of a call, kept beside the validated arguments (not enumerable: a handler's rest leaves it). */
const UNKNOWN_FIELDS = Symbol("unknown fields");

/**
 * The SDK validates the arguments against the schema and drops what it does not know (zod strips), so a field the
 * agent got wrong ("code" for "open") would vanish without a word. The schemas stay as they are (no catch-all, which
 * would cost tokens in every tool list); the validation is wrapped instead, and the answer names the dropped fields.
 * If a later SDK no longer validates this way, nothing is named and nothing else changes.
 */
function noteUnknownFields(server: McpServer): void {
  const inner = server as unknown as { validateToolInput?: (tool: unknown, args: unknown, name: string) => Promise<unknown> };
  if (typeof inner.validateToolInput !== "function") return;
  const validate = inner.validateToolInput.bind(server);
  inner.validateToolInput = async (tool: unknown, args: unknown, name: string) => {
    const data = await validate(tool, args, name);
    if (data !== null && typeof data === "object" && args !== null && typeof args === "object" && !Array.isArray(args)) {
      const unknown = Object.keys(args).filter((k) => !(k in data));
      if (unknown.length > 0) Object.defineProperty(data, UNKNOWN_FIELDS, { value: unknown, enumerable: false });
    }
    return data;
  };
}

function unknownFieldsOf(args: unknown): string[] {
  if (args === null || typeof args !== "object") return [];
  const unknown = (args as { [UNKNOWN_FIELDS]?: unknown })[UNKNOWN_FIELDS];
  return Array.isArray(unknown) ? unknown.filter((k): k is string => typeof k === "string") : [];
}

/** Fields an agent may take for another one, and the one meant. */
const MEANT: Readonly<Record<string, string>> = {
  code: 'to open code use open: {"symbol": "Type" or "Type.Member", "line"}',
  source: 'to open code use open: {"symbol": "Type" or "Type.Member", "line"}',
  file: 'to open code use open: {"symbol": "Type" or "Type.Member", "line"}',
  codePanel: 'to open code use open: {"symbol": "Type" or "Type.Member", "line"}',
  selection: "to select use select",
  selected: "to select use select",
  symbols: "to select use select",
  frame: 'to frame use camera: {"frame": [...]}',
  zoom: 'to frame use camera: {"frame": [...], "distance"}',
  view: 'to frame use camera: {"frame": [...]}',
  relations: 'for relations use lens "relations" and focus',
  direction: 'direction belongs in focus: {"direction", "depth", "rest"}',
  depth: 'depth belongs in focus: {"direction", "depth", "rest"}',
};

/** "Not read: unknown field "code" (to open code use open: …)." */
function unknownFieldsText(unknown: readonly string[], fields: readonly string[]): string {
  const shown = unknown.slice(0, 5).map((k) => k.slice(0, 40));
  const hints = [...new Set(shown.map((k) => MEANT[k]).filter((h): h is string => h !== undefined))];
  const names = shown.map((k) => `"${k}"`).join(", ");
  const more = unknown.length > shown.length ? ` and ${unknown.length - shown.length} more` : "";
  const head = `Not read: unknown ${unknown.length === 1 ? "field" : "fields"} ${names}${more}`;
  return hints.length > 0 ? `${head}; ${hints.join("; ")}.` : `${head}; the fields are ${fields.join(", ")}.`;
}

/** The result of a tool with one more line at the end of its first text. */
function withNote(result: unknown, note: string): unknown {
  const r = result as { content?: { type: string; text?: string }[] } | null;
  const first = r?.content?.find((c) => c.type === "text" && typeof c.text === "string");
  if (!first) return result;
  first.text = `${first.text}\n${note}`;
  return result;
}

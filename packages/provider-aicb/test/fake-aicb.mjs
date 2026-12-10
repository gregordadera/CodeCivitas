// A stand-in for `aicb mcp` in the provider tests: an MCP server over stdio with one tool, export_model.
//
// FAKE_AICB_VERSION sets the version it reports, also to `--version` (then it prints it and ends, as AICB does). The
// tool is listed only when AICB_MCP_TOOLS switches it on, as in AICB: the bundle "model-export" (or its old class
// name), or "model-export-only" from 0.5.530.196 on (an older AICB ignores that name). What a call does depends on the
// output path's file name: "fail" answers with an error, "hang" reports one progress step and then waits until the
// call is cancelled, "crash" ends the process in the middle of the call, anything else reports progress and writes the
// file. A solution ending in "nosdk.sln" is answered as AICB answers without a .NET SDK ("Code: sdk-not-installed.").
//
// refresh_session is listed unless FAKE_AICB_REFRESH is "0". Its answer depends on the session's name: one ending in
// "unchanged.sln" says nothing changed, "refreshfail.sln" answers with an error, anything else says it re-analysed.
// Every export answer counts the refreshes before it (`refreshes`), so a test sees their order.
//
// FAKE_AICB_REVISION "1" acts as AICB 0.5.530.195: the revision of a solution stays the same until a refresh changes
// something (`changed: true`) or FAKE_AICB_BUMP names the solution (another client refreshed it), refresh_session
// answers it, and export_model takes `unlessRevision` (writes nothing for the same revision and parts, answering
// `unchanged: true`). close_session is listed with FAKE_AICB_CLOSE "1" or with "model-export-only"; the export answer
// names the sessions closed so far (`closed`).
//
// FAKE_AICB_ARG says how the solution is named. "sessionId" (default, as AICB 0.5.530.176): the schemas in the tool
// list name `sessionId`, and a call may name it `sessionId` or `solution`. "solution" (an older AICB): the schemas name
// nothing, and a call without `solution` is refused as AICB's SDK refuses a missing argument. "solution-listed": as
// "solution", with `solution` in the schemas. The model file and the answer say which name a call used (`argument`).
//
// apply_solution_config (AICB 0.5.530.210 on) is listed with the lean set only, not with "model-export-only", as in
// AICB. With `domainRulesJson` alone it writes `<Solution>.aicb.json` beside the solution (`{"domainRules": [...]}`)
// and answers `domainRuleCount` and `sidecarPath`; a value that is no JSON array is refused. An export writes the map
// it finds there into the model file (`domainRules`), so a test sees that the export after it read it.
// FAKE_AICB_EXPORT_DELAY_MS: an export waits that long after its progress (after it read the map), so a test can write
// the map while it runs.
//
// "model-export-live" (0.5.530.217 on) adds the runtime calls (see `liveAnswer`); from 0.5.530.218 their answers name
// model IDs and find_usages is listed. FAKE_AICB_COMPILE "1" acts as AICB 0.5.530.225: evaluate_change_set lists
// `compile` in its schema. The answer of a call that sends `compile` repeats it (`compiled`).
//
// AICB's shared mode when FAKE_AICB_SHARED_PIPE names a pipe: with AICB_SHARED=1 (or true) this
// process is a mediator to the fake's server (fake-aicb-server.mjs), which it starts when none runs. The answers are
// this fake's assumptions about AICB's, for a test to hold CodeCivitas against:
// - server_info adds `shared: true`, `serverPid` (the server's process) and `connection` (a number) at the top of its
//   structured content and of its text (FAKE_AICB_INFO_TEXT_ONLY "1": in the text alone). Its footprints are this
//   connection's: a file `<serverPid>-<stamp>.jsonl` with a stamp of its own per connection and a session tag of its
//   own. FAKE_AICB_SHARED_STAMP "same": one stamp for all, the files `<stem>-<connection>.jsonl` (which read as parts of
//   one track); FAKE_AICB_SHARED_SESSION "server": one session tag for all connections.
// - Every call but server_info writes a footprint line into AICB_FOOTPRINT_DIR, naming the MCP client
//   (FAKE_AICB_SHARED_NO_CLIENT "1": without it) and the server's process ID.
// - close_session answers `otherConnections`: how many other connections still use the solution.
// - When the server ends, or a write to it fails, the mediator ends with exit code 2. When the server runs another
//   version, the mediator works alone and says so on stderr (server_info then says nothing of shared).
// Without FAKE_AICB_SHARED_PIPE the fake is an AICB without shared mode: it ignores AICB_SHARED and refuses `--shared`.

import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { dirname, basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const version = process.env.FAKE_AICB_VERSION ?? "0.5.530.155+0123abc";
if (process.argv.includes("--version")) {
  process.stdout.write(`${version}\n`);
  process.exit(0);
}
// The MCP SDK only after `--version`: loading it is most of a start (0.4 s idle, seconds on a busy machine), and
// `--version` answers without it, as AICB does.
const { Server } = await import("@modelcontextprotocol/sdk/server/index.js");
const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
const { CallToolRequestSchema, ListToolsRequestSchema } = await import("@modelcontextprotocol/sdk/types.js");
const atLeast = (min) => {
  const a = version.split("+")[0].split(".").map(Number);
  const b = min.split(".").map(Number);
  for (let i = 0; i < 4; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
};

// --- shared mode -----------------------------------------------------------------------------------------------------
const sharedPipe = process.env.FAKE_AICB_SHARED_PIPE;
if (process.argv.includes("--shared") && !sharedPipe) {
  process.stderr.write("Unrecognized option '--shared'.\n");
  process.exit(1);
}
const sharedAsked = /^(1|true)$/i.test((process.env.AICB_SHARED ?? "").trim()) || process.argv.includes("--shared");
// FAKE_AICB_GONE_AT_START "1": the shared server ends while the mediator starts, before it answers initialize;
// "always": AICB ends with exit code 2 at start whether shared mode was asked or not.
const goneAtStart = process.env.FAKE_AICB_GONE_AT_START;
if (goneAtStart === "always" || (sharedPipe && sharedAsked && goneAtStart === "1")) process.exit(2);
// FAKE_AICB_LEAN_FAILS "1": a start with the lean tool set (the helper AICB of `withLeanAicb`) writes a line naming a
// file in the user's home and ends before it answers; a start with another tool set runs as usual.
if (process.env.FAKE_AICB_LEAN_FAILS === "1" && process.env.AICB_MCP_TOOLS === "lean,model-export") {
  process.stderr.write(`Unhandled exception. System.IO.IOException: ${join(homedir(), ".aicb", "config.db")} is locked.\n`);
  process.exit(1);
}

/** Connects to the pipe, starting the server once when nobody answers (not as a child: it outlives this process). */
async function reach(pipe) {
  const deadline = Date.now() + 15_000;
  let started = false;
  for (;;) {
    try {
      return await new Promise((resolve, reject) => {
        const s = connect(pipe);
        s.once("connect", () => {
          s.off("error", reject);
          resolve(s);
        });
        s.once("error", reject);
      });
    } catch (e) {
      if (Date.now() > deadline) throw e;
      if (!started) {
        started = true;
        spawn(process.execPath, [fileURLToPath(new URL("./fake-aicb-server.mjs", import.meta.url)), pipe], { detached: true, stdio: "ignore", windowsHide: true, env: process.env }).unref();
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }
}

/** The link to the shared server, or null when this process works alone. */
async function joinShared(pipe) {
  const socket = await reach(pipe);
  const waiting = new Map();
  let pending = "";
  let ids = 0;
  socket.on("data", (chunk) => {
    const lines = (pending + chunk.toString("utf8")).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim() === "") continue;
      const m = JSON.parse(line);
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    }
  });
  // The server ended, or cannot be written to: the mediator ends with 2, it never connects again by itself.
  const serverGone = () => process.exit(2);
  socket.on("close", serverGone);
  socket.on("error", serverGone);
  const ask = (op, body = {}) =>
    new Promise((resolve) => {
      const id = ++ids;
      waiting.set(id, resolve);
      socket.write(JSON.stringify({ id, op, ...body }) + "\n");
    });
  const hello = await ask("hello", { version });
  if (hello.version !== version) {
    socket.off("close", serverGone);
    socket.off("error", serverGone);
    socket.on("error", () => {});
    socket.destroy();
    process.stderr.write(`The shared AICB server runs ${hello.version}, this is ${version}: working alone.\n`);
    return null;
  }
  return { serverPid: hello.serverPid, connection: hello.connection, ask };
}

const link = sharedPipe && sharedAsked ? await joinShared(sharedPipe) : null;
if (link) {
  // The client closed its end: the mediator ends (its socket would keep it alive).
  process.stdin.on("end", () => process.exit(0));
  process.stdin.on("close", () => process.exit(0));
}
/** This connection's footprint track in the shared server. */
const track = (() => {
  if (!link) return null;
  const n = link.connection;
  const same = process.env.FAKE_AICB_SHARED_STAMP === "same";
  const stem = same ? `${link.serverPid}-20260101T000000Z` : `${link.serverPid}-20260101T0000${String(n % 60).padStart(2, "0")}Z`;
  const session = (process.env.FAKE_AICB_SHARED_SESSION === "server" ? link.serverPid : n).toString(16).padStart(16, "0");
  return { stem, file: same ? `${stem}-${n}.jsonl` : `${stem}.jsonl`, session };
})();

const server = new Server({ name: "aicb", version }, { capabilities: { tools: {} } });

/** A footprint line of this connection, as the shared server writes it. */
function footprint(tool, args) {
  const dir = process.env.AICB_FOOTPRINT_DIR;
  if (!track || !dir || tool === "server_info") return;
  const client = process.env.FAKE_AICB_SHARED_NO_CLIENT === "1" ? undefined : server.getClientVersion()?.name;
  const asked = [args.symbol, ...(args.symbols ?? [])].filter((s) => typeof s === "string" && s !== "");
  // A name asked for that is a model ID already ("t:…", "m:…") stands for what AICB resolved it to.
  const symbols = asked.filter((s) => /^[tm]:/.test(s));
  const solution = typeof (args.sessionId ?? args.solution) === "string" ? { solution: args.sessionId ?? args.solution } : {};
  const line = { v: 1, t: new Date().toISOString(), session: track.session, ...(client ? { client } : {}), ...solution, tool, symbols, asked, ok: true, pid: link.serverPid };
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, track.file), JSON.stringify(line) + "\n");
}
const toolSet = (process.env.AICB_MCP_TOOLS ?? "").split(",");
// "model-export-live" (0.5.530.217 on; FAKE_AICB_NO_LIVE "1": a build that does not know it) is the export-only set
// plus the runtime calls; an AICB that does not know the name lists no export tool.
const live = toolSet.includes("model-export-live") && atLeast("0.5.530.217") && process.env.FAKE_AICB_NO_LIVE !== "1";
const exportOnly = (toolSet.includes("model-export-only") && atLeast("0.5.530.196")) || live;
// AICB accepts the bundle name and, from older launches, the class name.
const exportOn = exportOnly || toolSet.some((n) => n === "model-export" || n === "ModelExportTools");
let calls = 0;
let refreshes = 0;
const refreshOn = process.env.FAKE_AICB_REFRESH !== "0";
const revisions = process.env.FAKE_AICB_REVISION === "1";
const closeOn = exportOnly || process.env.FAKE_AICB_CLOSE === "1";
const argMode = process.env.FAKE_AICB_ARG ?? "sessionId";
const schemaOf = (extraProps) =>
  argMode === "sessionId"
    ? { type: "object", properties: { sessionId: { type: "string" }, ...extraProps }, required: ["sessionId"] }
    : argMode === "solution-listed"
      ? { type: "object", properties: { solution: { type: "string" }, ...extraProps }, required: ["solution"] }
      : { type: "object" };
/** Calls by the name of their solution argument, in the order they came. */
const named = [];
/** Per solution: the generation of its analysis, and per output path the revision and parts last written. */
const generation = new Map();
const written = new Map();
const closed = [];
const revisionOf = (solution) => `v2:${solution.length}-${generation.get(solution) ?? 1}`;
const configOn = exportOn && !exportOnly && atLeast("0.5.530.210");
// FAKE_AICB_HEAD "1" acts as AICB 0.5.530.215 (with FAKE_AICB_REVISION "1"): the file carries a source block (parts,
// refactorLimit, buildInputs), and an export with unlessRevision for a solution this process holds no session of is
// answered before loading (`unchanged: true, loaded: false`, no counts) when the file's parts cover the call's, its
// revision is the current one and its buildInputs are FAKE_AICB_BUILD (default "b1:0000000000000001").
const head = process.env.FAKE_AICB_HEAD === "1";
const buildInputs = process.env.FAKE_AICB_BUILD ?? "b1:0000000000000001";
const sessions = new Set();
let preloadAnswers = 0;
const sidecarOf = (solution) => solution.replace(/.slnx?$/i, "") + ".aicb.json";
const domainRulesOf = (solution) => {
  try {
    return JSON.parse(readFileSync(sidecarOf(solution), "utf8")).domainRules ?? null;
  } catch {
    return null;
  }
};
// From 0.5.530.216 apply_solution_config takes layerRulesJson (FAKE_AICB_NO_LAYER_RULES "1": a build without it); an
// export writes the layer rules it finds into the model file (`layerRules`).
const layerRulesOn = atLeast("0.5.530.216") && process.env.FAKE_AICB_NO_LAYER_RULES !== "1";
const layerRulesOf = (solution) => {
  try {
    return JSON.parse(readFileSync(sidecarOf(solution), "utf8")).layerRules ?? null;
  } catch {
    return null;
  }
};

// "server_info" of the export-only sets: with AICB_FOOTPRINT_DIR it names its own footprint track from
// 0.5.530.222 on (FAKE_AICB_VERSION), in structuredContent.
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    ...(exportOnly ? [{ name: "server_info", inputSchema: { type: "object" } }] : []),
    ...(exportOn ? [{ name: "export_model", inputSchema: schemaOf({ outputPath: { type: "string" }, include: { type: "array" }, ...(revisions ? { unlessRevision: { type: "string" } } : {}) }) }] : []),
    ...(refreshOn ? [{ name: "refresh_session", inputSchema: schemaOf({}) }] : []),
    ...(configOn ? [{ name: "apply_solution_config", inputSchema: { type: "object", properties: { sessionId: { type: "string" }, domainRulesJson: { type: ["string", "null"] }, ...(layerRulesOn ? { layerRulesJson: { type: "string" }, layeringPolicy: { type: "string" } } : {}) }, required: ["sessionId"] } }] : []),
    ...(closeOn ? [{ name: "close_session", inputSchema: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] } }] : []),
    ...(live ? ["get_diagnostics", "review_context", "evaluate_change_set", "explain_symbol", ...(withIds ? ["find_usages"] : [])].map((name) => ({ name, inputSchema: { type: "object", properties: { sessionId: { type: "string" }, ...(name === "evaluate_change_set" && compileOn ? { compile: { type: "boolean" } } : {}) }, required: ["sessionId"] } })) : []),
  ],
}));

// The runtime calls of "model-export-live". From 0.5.530.218 (`withIds`) the answers name model IDs ("t:Fake|<name>")
// and find_usages is listed. The answers depend on the request: a review name "boom" fails, a change whose file path
// holds "hang" waits until the call is cancelled, FAKE_AICB_EXPLAIN_BYTES sets the size of the Markdown.
const withIds = atLeast("0.5.530.218");
const compileOn = process.env.FAKE_AICB_COMPILE === "1";
const liveCalls = [];
async function liveAnswer(name, args, extra) {
  liveCalls.push(name);
  const json = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
  if (name === "get_diagnostics") {
    const items = [
      { id: "CS0029", severity: "Error", message: "Cannot convert", location: "Shop\\A.cs:6", project: "Shop", ...(withIds ? { memberId: "m:Fake|A.M()", typeId: "t:Fake|A" } : {}) },
      { id: "CS0219", severity: "Warning", message: "unused", location: "Shop\\B.cs:3", project: "Shop" },
    ];
    return json({ scope: "solution", severityFloor: args.severityFloor === "warning" ? "warning" : "auto", projectsScanned: 1, errorCount: 1, warningCount: 1, infoCount: 0, refreshesBefore: refreshes, diagnostics: { items, count: 2, totalFound: 2, truncated: false }, incompleteProjects: [] });
  }
  if (name === "review_context") {
    if ((args.symbols ?? []).includes("boom")) return { isError: true, content: [{ type: "text", text: "Review failed." }] };
    return json([...(args.symbols ?? [])].sort().map((s) => {
      const member = s.includes(".");
      const ids = !withIds ? {} : member ? { memberId: `m:Fake|${s}()`, typeId: `t:Fake|${s.split(".")[0]}` } : { typeId: `t:Fake|${s}` };
      return { symbol: s, resolvedKind: member ? "method" : "type", directUsages: 1, transitiveImpact: 2, risk: "low", implementations: [], coveringTestsTotal: 0, coveringTestsTruncated: false, coveringTests: [], ...ids };
    }));
  }
  if (name === "find_usages") return json({ symbol: args.symbol, resolvedKind: "type", usedBy: { items: [{ name: "B", file: "Shop/B.cs", line: 1, typeId: "t:Fake|B" }], count: 1, totalFound: 1, truncated: false }, typeId: `t:Fake|${args.symbol}`, includeTests: args.includeTests ?? true });
  if (name === "explain_symbol") {
    const size = Number(process.env.FAKE_AICB_EXPLAIN_BYTES ?? 200);
    const line = `<!-- explain_symbol | symbol: "${args.symbol}" | include: ${(args.include ?? []).join(", ")} | budget: ${args.budget} -->\n`;
    return { content: [{ type: "text", text: line + "x".repeat(79).concat("\n").repeat(Math.max(0, Math.ceil((size - line.length) / 80))) }] };
  }
  if (name === "evaluate_change_set") {
    const changes = args.changes ?? [];
    if (changes.some((c) => String(c.filePath).includes("hang"))) {
      await new Promise((resolve) => extra.signal.addEventListener("abort", resolve));
      return { content: [] };
    }
    return json({ result: "warn", reason: "1 new finding", policy: args.policy ?? "block_on_critical", introduced: [{ id: "quality-complexity-hotspots", detail: "A.M: cognitive 21", severity: "info", locator: { typeName: "A", memberName: "M", ...(withIds ? { typeId: "t:Fake|A", memberId: "m:Fake|A.M()" } : {}) } }], changes: changes.length, ...("compile" in args ? { compiled: args.compile } : {}) });
  }
  return null;
}

server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const args = request.params.arguments ?? {};
  const argument = args.sessionId !== undefined ? "sessionId" : args.solution !== undefined ? "solution" : "none";
  named.push(`${request.params.name}:${argument}`);
  footprint(request.params.name, args);
  const used = args.sessionId ?? args.solution;
  if (link && used !== undefined && request.params.name !== "close_session" && request.params.name !== "server_info") await link.ask("use", { solution: String(used) });
  if (request.params.name === "server_info") {
    const dir = process.env.AICB_FOOTPRINT_DIR;
    const slash = (dir ?? "").replaceAll("\\", "/");
    const footprints = !dir || !atLeast("0.5.530.222")
      ? {}
      : track
        ? { footprints: { directory: slash, file: `${slash}/${track.file}`, stem: track.stem, session: track.session, pid: link.serverPid } }
        : { footprints: { directory: slash, file: `${slash}/${process.pid}-20260101T000000Z.jsonl`, stem: `${process.pid}-20260101T000000Z`, session: "00000000000000aa", pid: process.pid } };
    if (!link) return { content: [{ type: "text", text: "{}" }], structuredContent: footprints };
    const info = { ...footprints, shared: true, serverPid: link.serverPid, connection: link.connection };
    return { content: [{ type: "text", text: JSON.stringify(info) }], ...(process.env.FAKE_AICB_INFO_TEXT_ONLY === "1" ? {} : { structuredContent: info }) };
  }
  if (request.params.name === "close_session") {
    closed.push(String(args.sessionId));
    generation.delete(String(args.sessionId));
    const others = link ? { otherConnections: (await link.ask("close", { solution: String(args.sessionId) })).otherConnections } : {};
    return { content: [{ type: "text", text: JSON.stringify({ closed: [{ sessionId: "s1", solutionPath: args.sessionId }], heldAfter: 0, ...others }) }] };
  }
  if (live) {
    const answer = await liveAnswer(request.params.name, args, extra);
    if (answer) return answer;
  }
  // An older AICB knows only `solution`, and its SDK refuses a call without it.
  if (argMode !== "sessionId" && args.solution === undefined) {
    return { isError: true, content: [{ type: "text", text: "Missing required argument 'solution'." }] };
  }
  const solution = String(args.sessionId ?? args.solution);
  if (request.params.name === "apply_solution_config") {
    let file = {};
    try {
      file = JSON.parse(readFileSync(sidecarOf(solution), "utf8"));
    } catch {
      file = {};
    }
    if (args.layerRulesJson !== undefined) {
      // From 0.5.530.216: the layer rules alone, each entry checked, nothing written on a bad one; other keys stay.
      let rules;
      try {
        rules = JSON.parse(String(args.layerRulesJson));
      } catch {
        rules = null;
      }
      if (!Array.isArray(rules)) return { isError: true, content: [{ type: "text", text: "layerRulesJson must be a JSON array." }] };
      for (const [i, r] of rules.entries()) {
        if (typeof r?.pattern !== "string" || r.pattern === "" || typeof r?.layer !== "string" || r.layer === "") return { isError: true, content: [{ type: "text", text: `layerRulesJson entry ${i} is not usable. Nothing was written.` }] };
        if (r.matchType !== undefined && !["Contains", "StartsWith", "EndsWith", "Exact"].includes(r.matchType)) return { isError: true, content: [{ type: "text", text: `layerRulesJson entry ${i} has the matchType "${r.matchType}". Nothing was written.` }] };
      }
      mkdirSync(dirname(solution), { recursive: true });
      // As AICB 0.5.530.216: the file's policy stays when none is given, and goes with the rules on [].
      const { layeringPolicy: policy, ...others } = file;
      const keep = args.layeringPolicy ?? policy;
      writeFileSync(sidecarOf(solution), JSON.stringify({ ...others, layerRules: rules, ...(keep && rules.length > 0 ? { layeringPolicy: keep } : {}) }));
      return { content: [{ type: "text", text: JSON.stringify({ layerProfileInitialized: false, layerRuleCount: rules.length, warnings: [], sidecarPath: sidecarOf(solution) }) }] };
    }
    let rules;
    try {
      rules = JSON.parse(String(args.domainRulesJson));
    } catch {
      rules = null;
    }
    if (!Array.isArray(rules)) return { isError: true, content: [{ type: "text", text: "domainRulesJson must be a JSON array." }] };
    // As AICB 0.5.530.242: nothing to remove writes nothing and answers no domainRuleCount, only a warning.
    if (rules.length === 0 && !Array.isArray(file.domainRules)) {
      const warning = existsSync(sidecarOf(solution)) ? "The sidecar holds no rule and the call names none, so it is left as it is." : "No sidecar exists and the call names no rule, so nothing was written.";
      return { content: [{ type: "text", text: JSON.stringify({ layerProfileInitialized: false, layerRuleCount: (file.layerRules ?? []).length, warnings: [warning] }) }] };
    }
    mkdirSync(dirname(solution), { recursive: true });
    const { domainRules: _old, ...rest } = file;
    writeFileSync(sidecarOf(solution), JSON.stringify({ layerRules: [], ...rest, ...(rules.length > 0 ? { domainRules: rules } : {}) }));
    return { content: [{ type: "text", text: JSON.stringify({ layerRuleCount: (rest.layerRules ?? []).length, warnings: [], sidecarPath: sidecarOf(solution), domainRuleCount: rules.length }) }] };
  }
  if (process.env.FAKE_AICB_BUMP && solution.endsWith(process.env.FAKE_AICB_BUMP)) generation.set(solution, (generation.get(solution) ?? 1) + 1);
  if (request.params.name === "refresh_session") {
    refreshes++;
    sessions.add(solution);
    const session = solution;
    if (session.endsWith("refreshfail.sln")) return { isError: true, content: [{ type: "text", text: "Solution could not be reloaded." }] };
    const changed = !session.endsWith("unchanged.sln");
    if (changed) generation.set(solution, (generation.get(solution) ?? 1) + 1);
    const answer = { changed, reason: changed ? "Re-analyzed incrementally" : "No source file changed" };
    if (revisions) answer.revision = revisionOf(solution);
    return { content: [{ type: "text", text: JSON.stringify(answer) }] };
  }
  const token = request.params._meta?.progressToken;
  const progress = async (value, total, message) => {
    if (token === undefined) return;
    await extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: value, total, message } });
  };
  const name = basename(String(args.outputPath));
  // An older AICB knows fewer parts and refuses the others (0.5.530.155: members and memberEdges only).
  const known = (process.env.FAKE_AICB_PARTS ?? "members,memberEdges,notes,usage").split(",");
  const unknown = (args.include ?? []).filter((p) => !known.includes(p));
  if (unknown.length > 0) {
    // FAKE_AICB_UNNAMED_PARTS "1": the refusal names no part.
    if (process.env.FAKE_AICB_UNNAMED_PARTS === "1") return { isError: true, content: [{ type: "text", text: "Unknown include value in this request." }] };
    return { isError: true, content: [{ type: "text", text: `Unknown include value(s): ${unknown.join(", ")}. Known: ${known.join(", ")}.${atLeast("0.5.530.195") ? " Code: unknown-include." : ""}` }] };
  }
  if (solution.endsWith("nosdk.sln")) {
    return { isError: true, content: [{ type: "text", text: "No .NET SDK was found to load the solution. Install one from https://dotnet.microsoft.com/download. Code: sdk-not-installed." }] };
  }

  if (name.startsWith("crash")) {
    await progress(1, 10, "Analyzing documents: 1 / 10");
    process.exit(3);
  }
  if (name.startsWith("fail")) return { isError: true, content: [{ type: "text", text: "No solution file at 'x.sln'." }] };
  // FAKE_AICB_HANG_FIRST names a marker file: the first export of all processes that see it hangs.
  const hangFirst = process.env.FAKE_AICB_HANG_FIRST;
  const firstOfAll = hangFirst !== undefined && !existsSync(hangFirst);
  if (firstOfAll) writeFileSync(hangFirst, String(process.pid));
  if (name.startsWith("hang") || firstOfAll) {
    await progress(1, 10, "Analyzing documents: 1 / 10");
    await new Promise((resolve) => extra.signal.addEventListener("abort", resolve));
    return { content: [] };
  }

  const parts = [...(args.include ?? [])].sort().join(",");
  const revision = revisions ? revisionOf(solution) : `v2:${calls + 1}`;
  const before = written.get(String(args.outputPath));
  const base = { outputPath: args.outputPath, schema: "codecivitas.model/0.1", revision, refreshes, closed: [...closed], counts: { projects: 1, types: 2, members: 0, edges: 3 }, warnings: [] };
  if (revisions && args.unlessRevision === revision && before && before.revision === revision && before.parts === parts && existsSync(String(args.outputPath))) {
    return { content: [{ type: "text", text: JSON.stringify({ ...base, unchanged: true }) }] };
  }
  // AICB 0.5.530.215 without a session for the solution: decided before loading, from the file's source block.
  if (head && revisions && !sessions.has(solution) && args.unlessRevision && existsSync(String(args.outputPath))) {
    let source = null;
    try {
      source = JSON.parse(readFileSync(String(args.outputPath), "utf8")).source ?? null;
    } catch {
      source = null;
    }
    const covers = Array.isArray(source?.parts) && (args.include ?? []).every((p) => source.parts.includes(p));
    if (covers && source.revision === args.unlessRevision && source.revision === revision && source.buildInputs === buildInputs) {
      preloadAnswers++;
      return { content: [{ type: "text", text: JSON.stringify({ outputPath: args.outputPath, schema: "codecivitas.model/0.1", revision, warnings: [], parts: args.include ?? [], unchanged: true, loaded: false }) }] };
    }
  }
  sessions.add(solution);

  calls++;
  await progress(1, 4, "Opening solution 'Shop.sln' (MSBuild)...");
  await progress(4, 4, "Analyzing documents: 4 / 4");
  const domainRulesRead = domainRulesOf(solution);
  if (process.env.FAKE_AICB_EXPORT_DELAY_MS) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_AICB_EXPORT_DELAY_MS)));
  mkdirSync(dirname(String(args.outputPath)), { recursive: true });
  const filtered = atLeast("0.5.530.219") && /\.slnf$/i.test(solution) ? { solution: solution.replace(/\\/g, "/").replace(/\.slnf$/i, ".sln"), filter: solution.replace(/\\/g, "/") } : { solution: solution.replace(/\\/g, "/") };
  const sourceBlock = head ? { source: { provider: "aicb", providerVersion: version.split("+")[0], ...filtered, revision, parts: args.include ?? [], ...((args.include ?? []).includes("refactorPriority") ? { refactorLimit: 50 } : {}), buildInputs, files: [{ path: "a.cs", hash: "0123456789abcdef" }] } } : {};
  // FAKE_AICB_MODEL_FILE: a real model to write instead, for a server that loads it.
  if (process.env.FAKE_AICB_MODEL_FILE) writeFileSync(String(args.outputPath), readFileSync(process.env.FAKE_AICB_MODEL_FILE));
  else writeFileSync(String(args.outputPath), JSON.stringify({ schema: "codecivitas.model/0.1", ...sourceBlock, solution, argument, named, include: args.include ?? [], domainRules: domainRulesRead, layerRules: layerRulesOf(solution), export: calls, refreshes, tools: process.env.AICB_MCP_TOOLS, unlessRevision: args.unlessRevision ?? null }));
  written.set(String(args.outputPath), { revision, parts });
  const answer = {
    ...base,
    // AICB adds members of its own beside the contract's, e.g. how fresh its analysis is.
    staleness: { stale: false },
  };
  return { content: [{ type: "text", text: JSON.stringify(answer) }] };
});

await server.connect(new StdioServerTransport());

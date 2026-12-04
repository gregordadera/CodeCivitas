#!/usr/bin/env node
/**
 * Development harness: runs the CodeCivitas server in-process with a generated (or given) model and plays the
 * LLM's part over a small control port, so a view can be tested in the browser without an MCP host.
 *
 *   node packages/server/scripts/llm-sim.mjs [--preset tiny|S|M|L] [--model file.model.json] [--delay <s>]
 *        [--sources [--git]] [--history [--history-weeks 26]] [--port 4799] [--control 4798] [--token <t>] [--dir <work dir>] [--agent <name>]
 *        [--edit '<json>']
 *
 * Way 1 is simulated: a .slnx with the model's projects is written and opened, so the view shows the building land
 * first. After --delay seconds (default 0) the model file appears where the server expects it, as if the LLM had
 * called export_model; a model file of an earlier run is removed first, so the run starts on building land. --sources writes C#-like source files
 * (see `sampleSources` in the sample package), so the code panel has text.
 *
 * Control port (loopback only), answers with what the LLM would read:
 *   curl -X POST http://127.0.0.1:4798/show -d '{"select":["InvoiceService"],"lens":"relations","panel":"list"}'
 *   curl http://127.0.0.1:4798/look          curl "http://127.0.0.1:4798/look?search=Service"
 *   curl "http://127.0.0.1:4798/look?abroad=1"   the full list of packages and references beside the solution
 *   curl "http://127.0.0.1:4798/look?changes=1"   everything that changed since the previous analysis and since
 *        the last visit (city chronicle)
 *
 * City chronicle: the server keeps what the user saw in --dir/home/chronicle/. Start again with the same --dir: the
 * window shows the model file of the last run, then the new export, and look says what changed since the last visit.
 * --edit '<json>' (a body of POST /export, e.g. '{"rename":3}', '{"grow":{"target":"InvoiceService","lines":40}}' or
 * '{"namespace":{"from":"Sample.Billing","to":"Sample.Invoicing"}}') changes the generated model before its export, as
 * the code changed overnight.
 *   curl http://127.0.0.1:4798/chronicle          the chronicle now: summary, counts, visits, files in the home, times
 *   curl -X POST http://127.0.0.1:4798/visit      as if the user came back tomorrow: a new visit from what was seen; look
 *   curl -X POST http://127.0.0.1:4798/export   writes the model file again (new mtime, same content)
 *   curl -X POST http://127.0.0.1:4798/export -d '{"rename":3}'   renames three classes first (same file, members and
 *        relations), so the server compares two analyses: look says "Changes since", the buildings stay on their lots
 *   curl -X POST http://127.0.0.1:4798/zone -d '{"by":"user","changes":[{"target":"InvoiceService","form":"post"}]}'
 *        writes the zoning as the user or as an agent ("by":"agent","agent":"Claude") and lays the city out
 *        again; a change has a target (ID or name) and any of form, place (square, normal, edge), ring (core, middle,
 *        edge; namespaces), reason, clear (["form","place","ring"]). Before the build mode this was the way in for the user.
 *   curl "http://127.0.0.1:4798/survey?after=<last id>&district=<district id>"   a batch to plan, as codecivitas_survey
 *   curl -X POST http://127.0.0.1:4798/plan -d '{"plans":[{"id":"t:…","form":"post","reason":"sends mail"}]}'
 *        suggestions of the agent, as codecivitas_zone (IDs only; ring, form or keep, place, reason); the city is
 *        laid out again a moment after the last one. --agent <name> names the simulated agent (window and card);
 *        with --agent-after <s> it connects only after that many seconds, so an open window sees its aircraft land.
 *   curl -X POST http://127.0.0.1:4798/agent -d '{"name":"Codex"}'   an agent connects (or {"name":null}: it goes);
 *        every open window hears it at once. show, look, survey, plan and zone as agent count as tool calls
 *        and light the airport like the calls of a real agent.
 *   curl -X POST http://127.0.0.1:4798/propose -d '{"title":"Rename it","steps":[{"op":"rename","target":"InvoiceService","name":"BillingService"}]}'
 *        a proposal of the agent, as codecivitas_propose: a draft the window shows as its suggestion. The sim
 *        cannot order it; the user orders in the window.
 *   curl -X POST http://127.0.0.1:4798/export -d '{"carry":1}'   carries out proposal 1 as the agent would (rename, move,
 *        remove, of types and of members; notes are left out), then writes the model file: the next analysis, and its
 *        acceptance in the window. A proposal of the agent on a member: '{"title":"…","steps":[{"op":"rename",
 *        "target":"InvoiceService.Issue(int)","name":"IssueNumber"}]}' to /propose.
 *        '{"rename":{"target":"InvoiceService","name":"BillingService"}}' renames one type to a given name;
 *        '{"copy":{"target":"InvoiceService","name":"BillingService"}}' adds a copy beside it (the acceptance says copied).
 *        '{"namespace":{"from":"Shop.Billing","to":"Shop.Invoicing"}}' renames a namespace and every namespace within it
 *        (optional "project": its name or ID; without it, in every project; "files":true moves the files of its types
 *        to the folder of the new namespace too, as renaming the folder in the IDE does); '{"project":{"from":"Shop.Core",
 *        "to":"Shop.Kernel"}}' renames a project (name and ID; namespaces and files stay). As the IDE renames a project:
 *        '{"project":{"from":"Shop.Core","to":"Shop.Kernel","ide":true}}', the same as "namespace":true (the root
 *        namespace and every namespace within it, Shop.Core.X → Shop.Kernel.X) with "files":true (the project folder
 *        and the project file when they are named like the project, and every file below it). The district or city
 *        keeps its lot. Every rename keeps a nested type within its outer type (Ns.Outer.Inner stays so, with the
 *        new namespace or outer name), and the types within a renamed type follow it.
 *        For the lens Changes: '{"remove":{"target":"Invoice"}}' removes a type (its lot becomes a brownfield),
 *        '{"move":{"target":"Invoice","ns":"Shop.Tax"}}' moves one to another namespace (optional "project"),
 *        '{"grow":{"target":"InvoiceService","lines":40,"member":"Refund"}}' changes one in place (more lines, and a new
 *        member when "member" is given). They can be combined with each other and with "rename".
 *   curl -X POST http://127.0.0.1:4798/tour -d '{"demo":5}'   an AI tour of five stations planned from this model:
 *        station 1 starts at once, the other four follow 1.5 s later ("planMs") while it plays; "title", "level"
 *        (beginner, developer, architect) and "lang" are passed on. Any other body is a codecivitas_tour call:
 *        '{"do":"next"}', '{"do":"go","n":3}', '{"do":"pause"}', '{"do":"resume"}', '{"do":"wait"}',
 *        '{"do":"branch","stations":[{"text":"…","scene":{"select":["InvoiceService"]}}]}', '{"do":"save","name":"intro"}'
 *        (written to .codecivitas/tours/ in the work directory), '{"do":"start","name":"intro"}'.
 *   curl -X POST http://127.0.0.1:4798/tour/ask -d '{"text":"Why is this so central?"}'   the user's question at the
 *        current station, as the window's tour bar sends it: the tour pauses, look and wait give it to the agent.
 *
 * Buildings under construction, with --sources: --git makes the work directory a Git repository and commits the
 * sources (needs git; without it, or without --git, the server counts changes since the load by file time).
 *   curl -X POST http://127.0.0.1:4798/touch -d '{"type":"InvoiceService"}'   changes one line in the middle of the
 *        type's first file ("line": n for another; "file": "src/…/X.cs" for a file; "atomic": true saves through a temp
 *        file and a rename; "count": 2000 changes that many files at once; "new": "src/…/New.cs" adds a file;
 *        "delete": "src/…/X.cs" deletes one). The window shows the scaffold, look names it.
 *   curl -X POST http://127.0.0.1:4798/commit   commits everything (with --git): the scaffolds come down.
 *   curl http://127.0.0.1:4798/construction   what the server follows now and how long its last batch took.
 *
 * Hotspots: --history (implies --git and --sources) writes a believable history instead of one commit: an import
 * of every file 26 weeks ago (--history-weeks n), about six commits a week by six authors, each changing a few files
 * picked by a Zipf law (some files often, most rarely), a registration file in four of ten commits, one sweeping
 * formatting commit and one that only moves three files (--history-seed n for another history). /commit adds one on top.
 * Twelve commits change two or three types the code does not connect together ("changed together"; their names are
 * printed): select the first and open the list on its card.
 *   curl -X POST http://127.0.0.1:4798/show -d '{"lens":"hotspots"}'   then GET /look names the hotspots.
 *   curl http://127.0.0.1:4798/churn   what the server read from Git (window, counts, sweeping commits) and how long.
 *
 * Start check, the ways an analysis comes:
 *   --mcp            the server serves an agent over MCP (way 1, the agent's own AICB): the window offers to ask it
 *   --no-export      the model file is not written at the start (an agent that has not analysed); POST /export writes it
 *   --stale-model    a model file lies there from before this start (an hour old, no session vouched for it)
 *   --aicb own|fail|broken|hang|missing|off   way 2 with a stand-in for AICB: `own` writes the generated model after
 *                    --delay seconds with progress, `fail` fails the export, `broken` cannot start ("too old"), `hang`
 *                    never ends; `missing` / `off` as a window started without AICB (not found / --no-aicb)
 *   --aicb-shared    with --aicb own|fail|hang: the stand-in says it runs in AICB's shared mode (one server process for
 *                    the user's clients); --aicb-shared-alone: shared mode was asked for, but it works alone
 *
 * Needs `pnpm build`. Model files go to the work directory, not to ~/.codecivitas.
 */

import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CodeCivitasServer } from "../dist/app.js";
import { generateModel, PRESETS, sampleSolution, sampleSources } from "../../sample/dist/index.js";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const flag = (name) => process.argv.includes(`--${name}`);

const preset = arg("preset", "S");
const modelFile = arg("model");
const delayS = Number(arg("delay", "0"));
const port = Number(arg("port", "4799"));
const controlPort = Number(arg("control", "4798"));
const dir = arg("dir", join(tmpdir(), `codecivitas-sim-${modelFile ? "model" : preset}`));
mkdirSync(dir, { recursive: true });

const model = modelFile ? JSON.parse(readFileSync(modelFile, "utf8")) : generateModel({ ...PRESETS[preset], seed: 7 });

// --- solution file and optional sources -----------------------------------------------------------------------
const solution = join(dir, "Sim.slnx");
// A generated model names the solution that was opened, as an export for that solution would.
if (!modelFile) model.source.solution = solution;
const modelText = JSON.stringify(model);
writeFileSync(solution, sampleSolution(model));

/** C#-like text with every member at its lines, so the code panel, its member rail and the search have text. */
let written = null;
const writeSources = (m) => {
  const files = sampleSources(m);
  for (const [path, text] of files) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  written = files;
  return files.size;
};
// A history (--history) needs the sources on disk: its last commit is their text.
if (flag("sources") || flag("history")) console.log(`sources: ${writeSources(model)} files`);

// --- Git (buildings under construction) --------------------------------------------------------------------------
const git = (...args) =>
  execFileSync("git", ["-c", "user.name=CodeCivitas Sim", "-c", "user.email=sim@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
    cwd: dir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    // `status` of a fresh M or L repository lists every file.
    maxBuffer: 256 * 1024 * 1024,
  });
/** A small seeded generator (mulberry32), so a history comes out the same for the same seed. */
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/**
 * A believable history for the lens Hotspots (--history): an import of every file `weeks` weeks ago, then commits on
 * workdays by six authors, each changing one to six files around a file picked by a Zipf law (a few files change
 * often, most rarely), one file in four of ten commits (a registration file), one sweeping formatting commit, and a
 * commit that only moves three files (followed by the lens, not counted). Written with `git fast-import`; the last
 * version of every file is the text on disk, so the work tree is clean afterwards. Returns what it wrote.
 */
/** Up to `count` types, one per file, outside tests, with no relation between them and no file in `taken`. */
const unrelated = (count, taken) => {
  const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
  const perFile = new Map();
  for (const t of model.types) for (const f of t.files) perFile.set(f.path, (perFile.get(f.path) ?? 0) + 1);
  const near = new Map();
  const link = (a, b) => (near.get(a) ?? near.set(a, new Set()).get(a)).add(b);
  for (const e of model.edges) link(e.from, e.to), link(e.to, e.from);
  const bases = (id) => model.edges.filter((e) => e.kind === "inherit" && e.from === id).map((e) => e.to);
  const out = [];
  const above = new Set();
  for (const t of model.types) {
    if (out.length === count) break;
    const path = t.files[0]?.path;
    if (!path || t.files.length !== 1 || t.outer || t.generated || tests.has(t.project) || taken.has(path) || perFile.get(path) !== 1) continue;
    if (t.kind !== "class" || out.some((o) => near.get(o.id)?.has(t.id) || o.project === t.project) || bases(t.id).some((b) => above.has(b))) continue;
    for (const b of bases(t.id)) above.add(b);
    out.push({ id: t.id, name: t.name, path, project: t.project });
  }
  return out;
};

const writeHistory = (files, weeks, seed) => {
  const rnd = random(seed);
  const paths = [...files.keys()];
  // Zipf over an order by chance, leaning to complex files (complicated code tends to change more): rank 1 changes most.
  const complexity = new Map();
  for (const t of model.types) for (const f of t.files) complexity.set(f.path, (complexity.get(f.path) ?? 0) + (t.metrics?.complexity ?? 0));
  const key = new Map(paths.map((p) => [p, rnd() * (1 + Math.log1p(complexity.get(p) ?? 0))]));
  const order = [...paths].sort((a, b) => key.get(b) - key.get(a) || (a < b ? -1 : 1));
  const weights = order.map((_, r) => 1 / Math.pow(r + 1, 1.1));
  const total = weights.reduce((a, w) => a + w, 0);
  const cumulative = [];
  weights.reduce((a, w) => (cumulative.push((a + w) / total), a + w), 0);
  const pick = () => {
    const x = rnd();
    let lo = 0;
    let hi = cumulative.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumulative[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return order[lo];
  };
  const byFolder = new Map();
  for (const p of paths) {
    const folder = p.slice(0, p.lastIndexOf("/"));
    (byFolder.get(folder) ?? byFolder.set(folder, []).get(folder)).push(p);
  }
  // A registration file and three to move among the simple files, none generated by name (those do not count).
  const plain = order.filter((p) => !/(\.g|\.g\.i|\.designer|\.generated)\.cs$|assemblyinfo\.cs$/i.test(p));
  const registration = plain[plain.length - 1];
  const moved = plain.slice(plain.length - 4, plain.length - 1);
  const now = Math.floor(Date.now() / 1000) - 60;
  const start = now - weeks * 7 * 86_400;
  // Commits on workdays, about six a week.
  const plans = [];
  const ordinary = weeks * 6;
  for (let k = 0; k < ordinary; k++) {
    let at = Math.floor(start + ((k + 1) / (ordinary + 1)) * (now - start) + (rnd() - 0.5) * 3600);
    const weekday = new Date(at * 1000).getUTCDay();
    if (weekday === 0) at += 86_400;
    if (weekday === 6) at += 2 * 86_400;
    const set = new Set([pick()]);
    const first = [...set][0];
    const siblings = byFolder.get(first.slice(0, first.lastIndexOf("/"))) ?? [];
    const more = Math.floor(rnd() * rnd() * 6);
    for (let m = 0; m < more; m++) set.add(rnd() < 0.6 && siblings.length > 0 ? siblings[Math.floor(rnd() * siblings.length)] : pick());
    if (rnd() < 0.4) set.add(registration);
    plans.push({ at: Math.min(at, now - 120), files: [...set], author: 1 + Math.floor(rnd() * rnd() * 6), message: `sim: change ${k + 1}` });
  }
  // A formatting run in the middle: sweeping, more files than the lens counts as ordinary.
  const sweep = order.slice(0, Math.min(paths.length, Math.max(1000, Math.ceil(paths.length * 0.05))));
  plans.push({ at: Math.floor((start + now) / 2), files: sweep, author: 2, message: "sim: format everything" });
  plans.push({ at: Math.floor(start + (now - start) * 0.7), files: [], move: moved, author: 3, message: "sim: move three files" });
  // Three types the code does not connect, committed together a dozen times: "changed together" has partners to show
  // (the card of the first one, printed below). Their names come from the generated model.
  const together = unrelated(3, new Set([registration, ...moved]));
  for (let k = 0; k < 12 && together.length > 1; k++) {
    const set = together.slice(0, k < 7 ? together.length : 2).map((t) => t.path);
    plans.push({ at: Math.floor(start + ((k + 1) / 14) * (now - start)), files: set, author: 1, message: `sim: two ends together ${k + 1}` });
  }
  if (together.length > 1) console.log(`history: changed together without a relation: ${together.map((t) => t.name).join(", ")}`);
  // The moved files change once more after the move, so their last version is the text on disk.
  plans.push({ at: now - 60, files: [...moved], author: 3, message: "sim: after the move" });
  plans.sort((a, b) => a.at - b.at);

  const chunks = [];
  const out = (s) => chunks.push(typeof s === "string" ? Buffer.from(s, "utf8") : s);
  let mark = 0;
  const blob = (text) => {
    const data = Buffer.from(text, "utf8");
    out(`blob\nmark :${++mark}\ndata ${data.length}\n`);
    out(data);
    out("\n");
    return mark;
  };
  // Per file: how often it is still touched after this point, so the last touch writes the text on disk.
  const left = new Map(paths.map((p) => [p, 0]));
  for (const plan of plans) for (const p of plan.files) left.set(p, left.get(p) + 1);
  const isMoved = new Set(moved);
  const where = (p, afterMove) => (isMoved.has(p) && !afterMove ? `Old/${p}` : p);
  const blobOf = new Map();
  const version = (p) => {
    const text = files.get(p);
    const n = left.get(p);
    return n > 0 ? `${text}\n// sim revision ${n}\n` : text;
  };
  const extra = [
    [".gitignore", "home/\n"],
    ["Sim.slnx", readFileSync(solution, "utf8")],
  ];
  let afterMove = false;
  const commit = (at, author, message, lines) => {
    const who = `Sim Dev ${author} <dev${author}@example.invalid> ${at} +0000`;
    const msg = Buffer.from(message, "utf8");
    out(`commit refs/heads/main\nauthor ${who}\ncommitter ${who}\ndata ${msg.length}\n`);
    out(msg);
    out("\n");
    for (const l of lines) out(`${l}\n`);
    out("\n");
    commits++;
  };
  let commits = 0;
  // The import: every file once.
  const importLines = [];
  for (const [p, text] of extra) importLines.push(`M 100644 :${blob(text)} ${p}`);
  for (const p of paths) {
    const m = blob(version(p));
    blobOf.set(p, m);
    importLines.push(`M 100644 :${m} ${where(p, false)}`);
  }
  commit(start, 1, "sim: sources", importLines);
  for (const plan of plans) {
    const lines = [];
    if (plan.move) {
      for (const p of plan.move) lines.push(`D Old/${p}`, `M 100644 :${blobOf.get(p)} ${p}`);
      afterMove = true;
    }
    for (const p of plan.files) {
      left.set(p, left.get(p) - 1);
      const m = blob(version(p));
      blobOf.set(p, m);
      lines.push(`M 100644 :${m} ${where(p, afterMove)}`);
    }
    commit(plan.at, plan.author, plan.message, lines);
  }
  out("done\n");
  execFileSync("git", ["-c", "core.autocrlf=false", "fast-import", "--quiet", "--done", "--force"], { cwd: dir, input: Buffer.concat(chunks), stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  git("symbolic-ref", "HEAD", "refs/heads/main");
  // The index from the last commit and the times of the files on disk, so the work tree is clean.
  git("reset", "-q");
  git("update-index", "-q", "--refresh");
  return { commits, sweep: sweep.length, registration, moved };
};

if (flag("git") || flag("history")) {
  try {
    const history = flag("history");
    // A history is written anew each time (a repository of an earlier run would mix with it).
    if (history && existsSync(join(dir, ".git"))) rmSync(join(dir, ".git"), { recursive: true, force: true });
    if (!existsSync(join(dir, ".git"))) git("init", "-q");
    // The server's home (model file, plans, notes) lives in the work directory but is no source.
    writeFileSync(join(dir, ".gitignore"), "home/\n");
    if (history) {
      const weeks = Number(arg("history-weeks", "26"));
      const started = Date.now();
      const h = writeHistory(written, weeks, Number(arg("history-seed", "7")));
      console.log(`git: history of ${h.commits} commits over ${weeks} weeks (one sweeping of ${h.sweep} files, a move of three, ${h.registration} in four of ten) in ${Date.now() - started} ms`);
    }
    git("add", "-A");
    const staged = git("status", "--porcelain").trim();
    if (staged !== "") git("commit", "-q", "-m", "sim: sources");
    console.log(`git: ${staged === "" ? "nothing new to commit" : "sources committed"} in ${dir}`);
  } catch (error) {
    console.log(`git: not available (${String(error?.message ?? error).split("\n")[0]}); the server follows the sources by file time`);
  }
}

// --- server ---------------------------------------------------------------------------------------------------
// The start check: how the analysis comes. A stand-in for AICB on way 2 (--aicb own|fail|broken|hang),
// or a window without AICB (--aicb missing|off).
const aicbMode = arg("aicb");
const ownAicb = aicbMode === "own" || aicbMode === "fail" || aicbMode === "broken" || aicbMode === "hang";
const sleep = (ms, signal) => new Promise((ok, fail) => {
  const timer = setTimeout(ok, ms);
  signal?.addEventListener("abort", () => (clearTimeout(timer), fail(new Error("cancelled"))), { once: true });
});
const standIn = () => {
  if (aicbMode === "broken") return Promise.reject(new Error("AICB 0.5.100 is too old: CodeCivitas needs AICB 0.5.530.155 or later."));
  // The processes behind it, as provider-aicb reads them from `server_info` (`processInfo`); the server's ID is made up.
  const processInfo = flag("aicb-shared")
    ? { pid: 47110, started: process.pid, shared: true, connection: "2", sharedAsked: true }
    : flag("aicb-shared-alone")
      ? { pid: process.pid, started: process.pid, sharedAsked: true }
      : null;
  return Promise.resolve({
    closed: false,
    ...(processInfo ? { processInfo } : {}),
    async exportModel(input, options = {}) {
      const steps = Math.max(4, Math.round(delayS * 2));
      for (let k = 1; k <= steps; k++) {
        options.onProgress?.({ progress: k, total: steps + 1, message: `Analyzing documents: ${k} / ${steps}` });
        await sleep(Math.max(250, (delayS * 1000) / steps), options.signal);
        if (aicbMode === "hang") k = Math.min(k, steps - 1);
      }
      if (aicbMode === "fail") throw new Error("MSBuild could not load the solution (stand-in for AICB).");
      writeFileSync(input.outputPath, current);
      return { outputPath: input.outputPath, schema: "codecivitas.model/0.1", counts: { projects: model.projects.length, types: model.types.length, members: 0, edges: 0 }, warnings: [] };
    },
    async close() {
      this.closed = true;
    },
  });
};
const app = new CodeCivitasServer({
  port,
  ...(arg("token") ? { token: arg("token") } : {}),
  home: join(dir, "home"),
  viewDir: new URL("../../view/dist/window/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
  openBrowser: false,
  log: (line) => console.log(`[server] ${line}`),
  ...(ownAicb ? { modelProvider: standIn } : {}),
  ...(aicbMode === "missing" || aicbMode === "off" ? { aicbAbsent: aicbMode } : {}),
});
// An agent's server over MCP (way 1 with the agent's own AICB), as `codecivitas mcp` is.
if (flag("mcp")) app.servesAgent();
// The name an MCP host would give; the window says "Ask Claude" and the card "suggested by Claude". The agent comes
// after --agent-after seconds (default 0: at once), so an open window sees its aircraft land; POST /agent changes it
// live. Every control call that stands for a tool (show, look, survey, plan, zone as agent) is a sign of work.
const agentName = arg("agent");
if (agentName) {
  const after = Number(arg("agent-after", "0"));
  if (after > 0) setTimeout(() => (app.hub.agent = agentName), after * 1000).unref?.();
  else app.hub.agent = agentName;
}
const toolCall = () => app.hub.agentCalled();
const modelPath = app.modelPathFor(solution);
// With a delay the run starts on building land: a model file left over from an earlier run would be loaded at once.
if (delayS > 0 && !flag("stale-model")) rmSync(modelPath, { force: true });
// --stale-model: an analysis of an hour ago lies there, which no session of this start vouched for.
if (flag("stale-model")) {
  mkdirSync(dirname(modelPath), { recursive: true });
  writeFileSync(modelPath, modelText);
  const past = new Date(Date.now() - 3600_000);
  utimesSync(modelPath, past, past);
}
// `current` is the text the stand-in for AICB writes too.
let current = modelText;
const opened = await app.open(solution);
console.log(`window: ${opened.url}`);
console.log(`model: ${model.types.length} types, file appears in ${delayS} s at ${modelPath}`);

const exportModel = () => {
  mkdirSync(dirname(modelPath), { recursive: true });
  writeFileSync(modelPath + ".tmp", current);
  renameSync(modelPath + ".tmp", modelPath);
  console.log("model file written");
};

/**
 * Gives types of model `m` a new name, namespace or project (a project ID), as a refactoring would: the same file,
 * members and relations, every reference rewritten in one pass. `changes` is a list of [type, {name?, ns?, project?}].
 * A nested type keeps its outer type in its full name (`Ns.Outer.Inner`) and follows it: when the outer type gets a
 * new name, namespace or project, so do the types within it. Returns old ID → new ID of every type whose ID changed.
 */
const reidentifyAll = (m, changes) => {
  const byId = new Map(m.types.map((t) => [t.id, t]));
  const inner = new Map();
  for (const t of m.types) if (t.outer) (inner.get(t.outer) ?? inner.set(t.outer, []).get(t.outer)).push(t);
  // The old full names and IDs, before anything changes.
  const old = new Map();
  const touched = [];
  const touch = (t) => {
    if (old.has(t)) return;
    old.set(t, { id: t.id, qualifiedName: t.qualifiedName });
    touched.push(t);
    for (const x of inner.get(t.id) ?? []) touch(x);
  };
  for (const [t, next] of changes) {
    touch(t);
    if (next.name !== undefined) {
      // A new name may leave out the type parameters; they stay as they are.
      const generic = next.name.includes("<") ? "" : (t.name.match(/<.*$/)?.[0] ?? "");
      t.name = `${next.name}${generic}`;
    }
    if (next.ns !== undefined) t.ns = next.ns;
    if (next.project) t.project = next.project;
  }
  // Full names outer first: a nested type takes namespace and project of its outer type, and its full name.
  const done = new Set();
  const settle = (t) => {
    if (done.has(t)) return;
    done.add(t);
    // `outer` still holds the old ID here; the references are rewritten below.
    const outer = t.outer ? byId.get(t.outer) : undefined;
    if (outer) {
      if (old.has(outer)) settle(outer);
      t.ns = outer.ns;
      t.project = outer.project;
      t.qualifiedName = `${outer.qualifiedName}.${t.name}`;
    } else t.qualifiedName = t.ns === "" ? t.name : `${t.ns}.${t.name}`;
    t.id = `t:${t.project.replace(/^p:/, "")}|${t.qualifiedName}`;
  };
  for (const t of touched) settle(t);
  const ids = new Map();
  const keys = new Map();
  for (const t of touched) {
    const was = old.get(t);
    if (was.id === t.id) continue;
    ids.set(was.id, t.id);
    keys.set(was.id, { from: `${was.id.slice(2, was.id.indexOf("|"))}|${was.qualifiedName}.`, to: `${t.id.slice(2)}.` });
  }
  if (ids.size === 0) return ids;
  for (const e of m.edges) {
    e.from = ids.get(e.from) ?? e.from;
    e.to = ids.get(e.to) ?? e.to;
  }
  for (const x of m.types) if (x.outer) x.outer = ids.get(x.outer) ?? x.outer;
  const memberIds = new Map();
  for (const x of m.members ?? []) {
    const k = keys.get(x.type);
    if (!k) continue;
    const id = x.id.startsWith(`m:${k.from}`) ? `m:${k.to}${x.id.slice(2 + k.from.length)}` : x.id;
    if (id !== x.id) memberIds.set(x.id, id);
    x.id = id;
    x.type = ids.get(x.type);
  }
  if (memberIds.size > 0) {
    for (const e of m.memberEdges ?? []) {
      e.from = memberIds.get(e.from) ?? e.from;
      e.to = memberIds.get(e.to) ?? e.to;
    }
  }
  return ids;
};

/** One type, as `reidentifyAll`. Returns its new ID. */
const reidentify = (m, t, next) => {
  reidentifyAll(m, [[t, next]]);
  return t.id;
};

/** A type of the model by ID, qualified name or simple name (the first of that name). */
const findType = (m, ref) => m.types.find((t) => t.id === ref) ?? m.types.find((t) => t.qualifiedName === ref) ?? m.types.find((t) => t.name === ref || t.name.replace(/<.*$/, "") === ref);

/**
 * Renames `count` classes of the model, as a refactoring would: a new simple name, the same file, members and
 * relations, every reference rewritten. The next export carries it; later renames build on it. Returns old → new.
 */
let renameSerial = 0;
const renameTypes = (count) => {
  const m = JSON.parse(current);
  const nested = new Set(m.types.filter((t) => t.outer).map((t) => t.outer));
  const pool = m.types.filter((t) => t.kind === "class" && !t.outer && !t.generated && !nested.has(t.id) && t.id.startsWith("t:") && t.files.length > 0);
  const done = [];
  for (let k = 0; k < count && pool.length > 0; k++) {
    const t = pool.splice((renameSerial * 7919 + k * 104729) % pool.length, 1)[0];
    const from = t.id;
    done.push(`${from} → ${reidentify(m, t, { name: `${t.name.replace(/<.*$/, "")}Renamed${++renameSerial}` })}`);
  }
  m.source.analyzedAt = new Date().toISOString();
  current = JSON.stringify(m);
  return done;
};

/**
 * Carries out a step on a member as the agent would (members as targets): a rename keeps the parameters (the IDE
 * renames the declaration and every call), a removal takes the member and its relations, a move puts it into the target
 * type with the same signature. Member IDs are `m:<TypeKey>.<signature>`; relations follow the new ID. `now` maps a
 * type ID to the one an earlier step of the proposal gave it.
 */
const carryMember = (m, step, now) => {
  const f = step.member.member;
  const typeId = now(f.type);
  const key = (t) => t.slice(2);
  const id = `m:${key(typeId)}.${f.signature}`;
  const x = (m.members ?? []).find((y) => y.id === id) ?? (m.members ?? []).find((y) => y.id === f.id);
  if (!x) return `step ${step.step + 1}: member ${f.id} is not in the model`;
  const owner = m.types.find((t) => t.id === x.type);
  const rekey = (from, to) => {
    for (const e of m.memberEdges ?? []) {
      if (e.from === from) e.from = to;
      if (e.to === from) e.to = to;
    }
  };
  if (step.op === "remove") {
    m.members = m.members.filter((y) => y !== x);
    if (m.memberEdges) m.memberEdges = m.memberEdges.filter((e) => e.from !== x.id && e.to !== x.id);
    if (owner) owner.metrics = { ...owner.metrics, members: Math.max(0, (owner.metrics.members ?? 1) - 1), loc: Math.max(1, owner.metrics.loc - (x.loc ?? 0)) };
    return `removed member ${x.id}`;
  }
  if (step.op === "rename") {
    const sig = step.newSignature ?? step.newName;
    const next = `m:${key(x.type)}.${sig}`;
    rekey(x.id, next);
    const was = x.id;
    x.id = next;
    x.name = step.newName;
    return `renamed member ${was} → ${next}`;
  }
  if (step.op === "move") {
    const into = m.types.find((t) => t.id === now(step.toType));
    if (!into) return `step ${step.step + 1}: type ${step.toType} is not in the model`;
    const next = `m:${key(into.id)}.${f.signature}`;
    rekey(x.id, next);
    const was = x.id;
    x.id = next;
    x.type = into.id;
    x.file = into.files.length > 0 ? 0 : null;
    if (owner) owner.metrics = { ...owner.metrics, members: Math.max(0, (owner.metrics.members ?? 1) - 1) };
    into.metrics = { ...into.metrics, members: (into.metrics.members ?? 0) + 1 };
    return `moved member ${was} → ${next}`;
  }
  return `step ${step.step + 1} (${step.op} of a member) left out`;
};

/**
 * Edits of the model as the agent would make them in the code: `rename` one type to a given name, `copy` one
 * beside it under a new name (what a careless rename does), or `carry` out the steps of a proposal (rename, move,
 * remove; a note is left out, the sample model has no note spelling to check). Returns what was done.
 */
const editModel = ({ rename, copy, carry, remove, move, grow }) => {
  const m = JSON.parse(current);
  const done = [];
  const typeOf = (ref) => {
    const t = findType(m, ref);
    if (!t) throw new Error(`no type ${ref}`);
    return t;
  };
  if (remove) {
    const t = typeOf(remove.target);
    const gone = new Set([t.id, ...m.types.filter((x) => x.outer === t.id).map((x) => x.id)]);
    m.types = m.types.filter((x) => !gone.has(x.id));
    m.edges = m.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
    if (m.members) m.members = m.members.filter((x) => !gone.has(x.type));
    if (m.memberEdges) {
      const members = new Set((m.members ?? []).map((x) => x.id));
      m.memberEdges = m.memberEdges.filter((e) => members.has(e.from) && members.has(e.to));
    }
    done.push(`removed ${[...gone].join(", ")}`);
  }
  if (move) {
    const t = typeOf(move.target);
    const from = t.id;
    const p = move.project ? m.projects.find((x) => x.id === move.project || x.name === move.project) : null;
    if (move.project && !p) throw new Error(`no project ${move.project}`);
    done.push(`moved ${from} → ${reidentify(m, t, { ns: move.ns ?? t.ns, ...(p && p.id !== t.project ? { project: p.id } : {}) })}`);
  }
  if (grow) {
    const t = typeOf(grow.target);
    const lines = Number(grow.lines ?? 20);
    t.metrics = { ...t.metrics, loc: t.metrics.loc + lines };
    for (const f of t.files.slice(0, 1)) f.end += lines;
    if (grow.member && m.members) {
      const key = t.id.slice(2);
      const file = m.members.find((x) => x.type === t.id)?.file ?? 0;
      m.members.push({ id: `m:${key}.${grow.member}()`, type: t.id, name: grow.member, kind: "method", access: "public", file, start: 1, end: 2, loc: 2 });
      t.metrics.members = (t.metrics.members ?? 0) + 1;
    }
    done.push(`changed ${t.id} (${lines} more lines${grow.member ? `, member ${grow.member}` : ""})`);
  }
  if (rename) {
    const t = findType(m, rename.target);
    if (!t) throw new Error(`no type ${rename.target}`);
    const from = t.id;
    done.push(`renamed ${from} → ${reidentify(m, t, { name: rename.name })}`);
  }
  if (copy) {
    const t = findType(m, copy.target);
    if (!t) throw new Error(`no type ${copy.target}`);
    const twin = structuredClone(t);
    m.types.push(twin);
    const project = t.id.slice(2, t.id.indexOf("|"));
    twin.name = copy.name;
    twin.qualifiedName = t.ns === "" ? copy.name : `${t.ns}.${copy.name}`;
    twin.id = `t:${project}|${twin.qualifiedName}`;
    for (const e of m.edges.filter((x) => x.from === t.id)) m.edges.push({ ...e, from: twin.id });
    done.push(`copied ${t.id} → ${twin.id}`);
  }
  if (carry !== undefined) {
    const p = app.hub.proposals?.get(Number(carry));
    if (!p) throw new Error(`no proposal ${carry}`);
    // Types renamed or moved by an earlier step of the same proposal: their members went with them.
    const followed = new Map();
    const now = (id) => followed.get(id) ?? id;
    for (const step of p.preview.steps) {
      if (step.member) {
        done.push(carryMember(m, step, now));
        continue;
      }
      const t = m.types.find((x) => x.id === step.target);
      if (!t) {
        done.push(`step ${step.step + 1}: ${step.target} is not in the model`);
        continue;
      }
      if (step.op === "rename" || step.op === "move") {
        const before = t.id;
        const after = step.op === "rename" ? reidentify(m, t, { name: step.newName }) : reidentify(m, t, { ns: step.toNamespace, ...(step.toProject !== step.fromProject ? { project: step.toProject } : {}) });
        followed.set(before, after);
        done.push(`${step.op === "rename" ? "renamed" : "moved"} ${before} → ${after}`);
        continue;
      }
      if (step.op === "remove") {
        const gone = new Set(step.removed.map((x) => x.id));
        m.types = m.types.filter((x) => !gone.has(x.id));
        m.edges = m.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
        if (m.members) m.members = m.members.filter((x) => !gone.has(x.type));
        if (m.memberEdges) {
          const members = new Set((m.members ?? []).map((x) => x.id));
          m.memberEdges = m.memberEdges.filter((e) => members.has(e.from) && members.has(e.to));
        }
        done.push(`removed ${[...gone].join(", ")}`);
      } else done.push(`step ${step.step + 1} (${step.op}) left out`);
    }
  }
  m.source.analyzedAt = new Date().toISOString();
  current = JSON.stringify(m);
  return done;
};
/**
 * Renames a namespace (and every namespace within it), or a project, as a refactoring would: every
 * type keeps its file, members and relations; only the IDs change. Returns what was done.
 */
const renameGroups = ({ namespace, project }) => {
  const m = JSON.parse(current);
  const done = [];
  if (namespace) {
    const { from, to } = namespace;
    if (typeof from !== "string" || typeof to !== "string" || from === "" || to === "") throw new Error("namespace needs from and to");
    const p = namespace.project ? m.projects.find((x) => x.id === namespace.project || x.name === namespace.project) : null;
    if (namespace.project && !p) throw new Error(`no project ${namespace.project}`);
    const list = m.types.filter((t) => (!p || t.project === p.id) && inNamespace(t.ns, from));
    reidentifyAll(m, list.map((t) => [t, { ns: to + t.ns.slice(from.length) }]));
    const files = namespace.files ? renameFolders(m, list, from, to) : 0;
    done.push(`namespace ${from} → ${to}: ${list.length} types${namespace.files ? `, ${files} files moved` : ""}`);
  }
  if (project) {
    const p = m.projects.find((x) => x.id === project.from || x.name === project.from);
    if (!p || typeof project.to !== "string" || project.to === "") throw new Error(`no project ${project.from}, or no new name`);
    const oldId = p.id;
    const oldName = p.name;
    const newId = `p:${project.to}`;
    const ide = project.ide === true;
    // As the IDE renames a project: its root namespace (the namespaces named like it) and its folder go along.
    const withNamespace = ide || project.namespace === true;
    const withFiles = ide || project.files === true;
    p.id = newId;
    p.name = project.to;
    const list = m.types.filter((t) => t.project === oldId);
    reidentifyAll(
      m,
      list.map((t) => [t, { project: newId, ...(withNamespace && inNamespace(t.ns, oldName) ? { ns: project.to + t.ns.slice(oldName.length) } : {}) }]),
    );
    let files = 0;
    if (withFiles) {
      // src/Shop.Core/Shop.Core.csproj → src/Shop.Kernel/Shop.Kernel.csproj: the folder when it is named like the project,
      // the project file when it is; every file of its types under the folder moves with it.
      const slash = p.path.lastIndexOf("/");
      const dir = slash >= 0 ? p.path.slice(0, slash) : "";
      const base = p.path.slice(slash + 1);
      const dirName = dir.slice(dir.lastIndexOf("/") + 1);
      const newDir = dirName === oldName ? `${dir.slice(0, dir.length - dirName.length)}${project.to}` : dir;
      const newBase = base.startsWith(`${oldName}.`) ? `${project.to}${base.slice(oldName.length)}` : base;
      p.path = newDir === "" ? newBase : `${newDir}/${newBase}`;
      if (newDir !== dir) for (const t of list) for (const f of t.files) if (f.path.startsWith(`${dir}/`)) (f.path = `${newDir}${f.path.slice(dir.length)}`), files++;
    }
    for (const x of m.projects) if (x.friends) x.friends = x.friends.map((f) => (f === oldId ? newId : f));
    for (const list of [m.analyses?.usage?.notJudged, m.analyses?.references?.notRead]) {
      if (list) list.forEach((id, k) => id === oldId && (list[k] = newId));
    }
    const also = [withNamespace ? "namespace" : "", withFiles ? `folder (${files} files)` : ""].filter(Boolean).join(" and ");
    done.push(`project ${oldId} → ${newId}${also ? ` with its ${also}` : ""}: ${list.length} types`);
  }
  m.source.analyzedAt = new Date().toISOString();
  current = JSON.stringify(m);
  return done;
};

/** True when namespace `ns` is `root` or lies within it. */
const inNamespace = (ns, root) => ns === root || ns.startsWith(`${root}.`);

/**
 * Moves the files of `types` (already in namespace `to`) from the folder of namespace `from` to the folder of `to`,
 * as the IDE does when a folder is renamed with its namespace: the folder of a namespace is the folder of its project
 * plus the namespace below the root namespace (the project's name), one folder per part. Types outside a project whose
 * root namespace both names lie in stay where they are. Returns the number of files moved.
 */
const renameFolders = (m, types, from, to) => {
  const projects = new Map(m.projects.map((p) => [p.id, p]));
  let n = 0;
  for (const t of types) {
    const p = projects.get(t.project);
    if (!p || !inNamespace(from, p.name) || !inNamespace(to, p.name)) continue;
    const dir = p.path.slice(0, Math.max(0, p.path.lastIndexOf("/")));
    const folder = (ns) => [dir, ...ns.slice(p.name.length).split(".").filter(Boolean)].filter(Boolean).join("/");
    const a = folder(from);
    const b = folder(to);
    if (a === b) continue;
    for (const f of t.files) if (f.path.startsWith(`${a}/`)) (f.path = `${b}${f.path.slice(a.length)}`), n++;
  }
  return n;
};
/**
 * Edits source files as an editor or an agent would: one line of a type ({"type": "InvoiceService", "line"?: n},
 * default the middle of its first span), one file ({"file": "src/…/X.cs", "line"?}), `count` files at once (the first
 * file of that many types, as a format run or a branch switch would), a new file ({"new": "src/…/New.cs"}) or a deleted
 * one ({"delete": "src/…/X.cs"}). "atomic": true saves through a temp file and a rename. Returns what was touched.
 */
let touchSerial = 0;
const touch = ({ type, file, line, count, atomic, new: added, delete: removed }) => {
  const m = JSON.parse(current);
  const done = [];
  const save = (path, text) => {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    if (atomic) {
      writeFileSync(`${full}.tmp~`, text);
      renameSync(`${full}.tmp~`, full);
    } else writeFileSync(full, text);
  };
  const editLine = (path, at) => {
    const full = join(dir, path);
    const lines = existsSync(full) ? readFileSync(full, "utf8").split("\n") : [];
    while (lines.length < at) lines.push("");
    lines[at - 1] = `${lines[at - 1]} // touched ${++touchSerial}`;
    save(path, lines.join("\n"));
    done.push(`${path}:${at}`);
  };
  if (type) {
    const t = findType(m, type);
    if (!t || t.files.length === 0) throw new Error(`no type ${type} with a file`);
    const f = t.files[0];
    editLine(f.path, Number(line ?? Math.round((f.start + f.end) / 2)));
  }
  if (file) {
    const span = m.types.flatMap((t) => t.files).find((f) => f.path === file);
    editLine(file, Number(line ?? (span ? Math.round((span.start + span.end) / 2) : 1)));
  }
  if (count) {
    const seen = new Set();
    for (const t of m.types) {
      if (seen.size >= Number(count)) break;
      const f = t.files[0];
      if (!f || seen.has(f.path)) continue;
      seen.add(f.path);
      editLine(f.path, f.start);
    }
    done.splice(0, done.length, `${seen.size} files`);
  }
  if (added) {
    save(added, `namespace Sim;\n\npublic class ${added.replace(/^.*\//, "").replace(/\..*$/, "")} { }\n`);
    done.push(`new ${added}`);
  }
  if (removed) {
    rmSync(join(dir, removed), { force: true });
    done.push(`deleted ${removed}`);
  }
  return { text: `touched ${done.join(", ") || "nothing"}`, at: Date.now() };
};

/** The edits of `POST /export` and `--edit` on the model of the next export; returns what was done. */
const applyEdits = ({ rename = 0, copy, carry, namespace, project, remove, move, grow } = {}) => {
  const done = [];
  if (namespace || project) {
    done.push(...renameGroups({ namespace, project }));
    // Files moved: the solution names the new project file, and the sources stand where the model says.
    if (namespace?.files || project?.files || project?.ide) {
      const m = JSON.parse(current);
      writeFileSync(solution, sampleSolution(m));
      if (flag("sources")) writeSources(m);
    }
  }
  if (typeof rename === "object" && rename !== null) done.push(...editModel({ rename, copy, carry, remove, move, grow }));
  else {
    if (Number(rename) > 0) done.push(...renameTypes(Math.min(1000, Number(rename))).map((x) => `renamed ${x}`));
    if (copy || carry !== undefined || remove || move || grow) done.push(...editModel({ copy, carry, remove, move, grow }));
  }
  return done;
};

// --edit '<json>' (the body of POST /export): the generated model is edited before its first export, so a second
// start with the same --dir finds the code changed since the last visit (city chronicle). The window first shows
// the model file of the last run, then this one.
const startEdit = arg("edit");
if (startEdit) console.log(`edit: ${applyEdits(JSON.parse(startEdit)).join("; ") || "nothing"}`);
// Way 1 writes the model as the agent would; way 2 and a window without AICB leave it to the stand-in, --no-export to nobody.
if (!ownAicb && !flag("no-export") && aicbMode !== "missing") setTimeout(exportModel, Math.max(0, delayS) * 1000);

/**
 * Stations of a tour planned from the model now shown, as an agent would from its analysis: the land, the
 * largest city, the most central type with who depends on it, a member of it in the code panel, the largest district
 * of another city. Plain texts with the marks of a tour (`code`, **emphasis**).
 */
const demoTour = (count) => {
  const store = app.hub.modelStore;
  if (!store) throw new Error("No model yet: wait until the city stands.");
  const m = store.model;
  const typesOf = new Map();
  for (const t of m.types) typesOf.set(t.project, (typesOf.get(t.project) ?? 0) + 1);
  const projects = [...m.projects].sort((a, b) => (typesOf.get(b.id) ?? 0) - (typesOf.get(a.id) ?? 0));
  const central = store.facts.central ? m.types.find((t) => t.id === store.facts.central.id) : m.types[0];
  const member = (m.members ?? []).find((x) => x.type === central?.id);
  const other = projects.find((p) => p.id !== central?.project) ?? projects[0];
  const nsCount = new Map();
  for (const t of m.types) if (t.project === other.id && t.ns) nsCount.set(t.ns, (nsCount.get(t.ns) ?? 0) + 1);
  const district = [...nsCount].sort((a, b) => b[1] - a[1])[0]?.[0];
  const stations = [
    {
      text: `This solution has ${m.projects.length} projects and ${m.types.length.toLocaleString("en")} types. Each project is a city; each class is a building.`,
      scene: { camera: { frame: [], distance: "land" } },
      symbols: projects.slice(0, 3).map((p) => p.id),
    },
    {
      text: `**${projects[0].name}** is the largest city, with ${typesOf.get(projects[0].id) ?? 0} types. Most of the work happens here.`,
      scene: { camera: { frame: [projects[0].id], distance: "city" } },
      symbols: [projects[0].id],
    },
    central && {
      text: `\`${central.name}\` is the most central building: ${store.facts.central?.dependents ?? "many"} types depend on it. Changes here reach far.`,
      scene: { select: [central.id], camera: { frame: [central.id], distance: "building" } },
      symbols: [central.id],
    },
    central && {
      text: `These are the buildings that use \`${central.name}\`. The arcs show who calls whom.\n\nDimmed buildings have nothing to do with it.`,
      scene: { select: [central.id], lens: "relations", focus: { direction: "in", depth: 1, rest: "dim" } },
      symbols: [central.id],
    },
    member && {
      text: `Inside \`${central.name}\`, \`${member.name}\` is one of its members. The code panel shows it.`,
      scene: { select: [central.id], open: { symbol: member.id } },
      symbols: [member.id],
    },
    district && {
      text: `In **${other.name}**, the district \`${district}\` holds the most types. That is where to look next.`,
      scene: { select: [district], camera: { frame: [district], distance: "district" } },
      symbols: [district],
    },
  ].filter(Boolean);
  return stations.slice(0, Math.max(1, Math.min(count, stations.length)));
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  let body = "";
  for await (const chunk of req) body += chunk;
  try {
    let out;
    if (url.pathname === "/show" && req.method === "POST") {
      // `bookmark` and `panel` stand beside the scene, as in the MCP tool.
      const { bookmark, panel, ...scene } = JSON.parse(body);
      toolCall();
      out = await app.show(scene, bookmark, panel);
    }
    else if (url.pathname === "/look") {
      toolCall();
      out = await app.look(url.searchParams.get("search") ?? undefined, { abroad: url.searchParams.has("abroad"), changes: url.searchParams.has("changes") });
    }
    else if (url.pathname === "/export" && req.method === "POST") {
      // {"rename": 3} renames three classes first, as a refactoring between two analyses would; {"rename":
      // {target, name}}, {"copy": {target, name}} and {"carry": id} edit as the agent would.
      const done = applyEdits(JSON.parse(body || "{}"));
      exportModel();
      out = { text: done.length > 0 ? `model file written; ${done.join("; ")}` : "model file written" };
    }
    else if (url.pathname === "/zone" && req.method === "POST") {
      const { by = "user", agent, changes } = JSON.parse(body);
      if (by === "agent") toolCall();
      out = app.zone(Array.isArray(changes) ? changes : [], by === "agent" ? { by: "agent", ...(agent ? { agent } : {}) } : { by: "user" });
    }
    else if (url.pathname === "/survey") {
      const after = url.searchParams.get("after") ?? undefined;
      const district = url.searchParams.get("district") ?? undefined;
      toolCall();
      out = { text: app.survey({ after, district }) };
    }
    else if (url.pathname === "/plan" && req.method === "POST") {
      const { plans } = JSON.parse(body);
      toolCall();
      out = { text: app.planCity(Array.isArray(plans) ? plans : []) };
    }
    else if (url.pathname === "/propose" && req.method === "POST") {
      // As codecivitas_propose: a draft suggested by the agent. Never an order.
      const { title, reason, steps } = JSON.parse(body);
      toolCall();
      out = app.propose({ title, reason, steps });
    }
    else if (url.pathname === "/touch" && req.method === "POST") {
      out = touch(JSON.parse(body || "{}"));
    }
    else if (url.pathname === "/commit" && req.method === "POST") {
      // Commits everything, as the user would after the work: the scaffolds come down.
      const { message = "sim: work" } = JSON.parse(body || "{}");
      git("add", "-A");
      out = { text: git("commit", "-q", "-m", message) || "committed" };
    }
    else if (url.pathname === "/churn") {
      // The history for the lens Hotspots: what was read and how long it took (for measuring), without the columns.
      const churn = (await app.churn?.settled(30_000)) ?? null;
      out = { info: churn?.info ?? null, lastRead: app.churn?.lastRead ?? null };
    }
    else if (url.pathname === "/construction") {
      // What the server follows now, and how long its last batch took (for measuring).
      const construction = (await app.sources?.settled()) ?? null;
      out = { withGit: app.sources?.withGit, lastBatch: app.sources?.lastBatch ?? null, construction };
    }
    else if (url.pathname === "/tour" && req.method === "POST") {
      // As codecivitas_tour: {"do":"start","title":…,"stations":[…]}, add, branch, next, back, go (n), pause,
      // resume, stop, status, wait, save (name). {"demo":5} plans a tour of five stations from this model the way an
      // agent would: the first station at once, the other four a moment later while it plays.
      const input = JSON.parse(body || "{}");
      toolCall();
      if (input.demo !== undefined) {
        const stations = demoTour(Number(input.demo) || 5);
        const first = await app.tour({ do: "start", title: input.title ?? "A first look at this solution", total: stations.length, level: input.level, lang: input.lang, stations: stations.slice(0, 1) });
        await new Promise((r) => setTimeout(r, Number(input.planMs ?? 1500)));
        toolCall();
        const rest = await app.tour({ do: "add", stations: stations.slice(1) });
        out = { text: `${first.text}\n${rest.text}`, ok: first.ok && rest.ok };
      } else out = await app.tour(input);
    }
    else if (url.pathname === "/tour/ask" && req.method === "POST") {
      // The user's question at the current station, as the window's tour bar sends it (tour.question).
      const { text = "" } = JSON.parse(body || "{}");
      let answer = null;
      app.hub.tours.handle({ type: "tour.question", text }, "sim", (m) => (answer = m));
      out = answer ?? { text: "Asked; the tour is paused. Read it with GET /look or POST /tour {\"do\":\"wait\"}." };
    }
    else if (url.pathname === "/chronicle") {
      // The city chronicle: what changed since the last visit, the visits before, the files and how long it took.
      const keeper = app.chronicle;
      await keeper?.settled();
      const info = keeper?.info() ?? null;
      const files = keeper?.dir && existsSync(keeper.dir) ? readdirSync(keeper.dir).map((name) => ({ name, bytes: statSync(join(keeper.dir, name)).size })) : [];
      const { report, ...rest } = info ?? {};
      out = { ...rest, counts: report?.counts, hot: report?.hot, cityEntries: report ? report.city.types.length + report.city.gone.length : undefined, stats: keeper?.stats ?? null, dir: keeper?.dir ?? null, files };
    }
    else if (url.pathname === "/visit" && req.method === "POST") {
      // As if the user came back the next day: the visit ends, a new one begins from what the user saw; then look.
      await app.chronicle?.newVisit();
      toolCall();
      out = await app.look();
    }
    else if (url.pathname === "/agent" && req.method === "POST") {
      // {"name":"Codex"} connects (or renames) the agent, {"name":null} lets it go; every window hears it at once.
      const { name = null } = JSON.parse(body || "{}");
      app.hub.agent = typeof name === "string" && name !== "" ? name : null;
      out = { text: app.hub.agent ? `${app.hub.agent} is connected.` : "No agent is connected." };
    }
    else {
      res.statusCode = 404;
      return res.end("POST /show, GET /look[?search=|?abroad=1|?changes=1], POST /export [body: rename n | rename {target,name} | copy {target,name} | carry id | namespace {from,to,project?,files?} | project {from,to,ide?|namespace?,files?} | remove {target} | move {target,ns,project?} | grow {target,lines,member?}], POST /zone, GET /survey[?after=&district=], POST /plan, POST /propose, POST /tour [body: as codecivitas_tour, or {demo: 5}], POST /tour/ask [body: {text}], POST /agent, POST /touch [body: type | file | count | new | delete, line?, atomic?], POST /commit, GET /construction, GET /chronicle, POST /visit\n");
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(out, null, 1) + "\n");
  } catch (error) {
    res.statusCode = 500;
    res.end(String(error?.stack ?? error) + "\n");
  }
}).listen(controlPort, "127.0.0.1", () => console.log(`control: http://127.0.0.1:${controlPort} (POST /show, GET /look, POST /export, POST /zone, GET /survey, POST /plan, POST /propose, POST /tour, POST /tour/ask, POST /agent, POST /touch, POST /commit, GET /construction, GET /churn, GET /chronicle, POST /visit)`));

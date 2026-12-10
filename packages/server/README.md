# @codecivitas/server

MCP server for CodeCivitas. It gives the LLM seven tools and serves the city window on `localhost`. The three an
agent uses all the time:

| Tool | Purpose |
|---|---|
| `codecivitas_open` | Open a `.sln`, `.slnx`, `.slnf` or `.model.json`. Returns the window address and, if the model is missing, the exact `export_model` call to make. |
| `codecivitas_show` | Apply a scene (selection, lens, focus, camera, code panel, marks), or a bookmark of the user by name. `clear` resets focus, camera or code panel; `panel` opens a panel of the window with it (`list`, `lenses`, `places`, `tours`, `agent`, `settings`). Returns what is now visible and whether the view confirmed. |
| `codecivitas_look` | Read the current view: selection, lens, what is in view, recent user actions, bookmarks, the orders the user made in the city (code notes to write, with file, place and the exact line), and the user's to-do list (types remembered for later, e.g. to refactor). With `search`, list matching types; with `selection: true`, only the selection (IDs, why it is used, its facts) and the code panel, for "this" or "here". After a new analysis, what changed since the previous one; `changes: true` lists it all, by name and ID. The lines about the land around the cities (abroad, landscape, harbour, special places, car parks) come in full the first time an agent session looks and whenever they change; otherwise one line says they are as before. |

The other four have sections of their own below: `codecivitas_survey` and `codecivitas_zone` (City planning by the
agent), `codecivitas_propose` (Proposals) and `codecivitas_tour` (Tours).

In the lens `unused`, `look` adds what the lens shows. With an analysis of use in the model: the counts by confidence
and level, what was not judged, the source, the largest candidates with id, level, confidence and reason, what is
kept on purpose, and the limits the analysis names; always as candidates, not proof. Without one: the types no other
type refers to, as a fact from type relations.

In the lenses `complexity` and `layers`, `codecivitas_show` takes `metric`: what the lens colours by (`complexity`,
`cognitive`, `complexityMax`, `lines`, `members`, `fanIn`, `fanOut`; or `layer`, `role`), and refuses a metric of the
other lens. `look` names the scale and counts, the five most complex types and the hottest districts with IDs, or the
layers top down with their origin (certain, derived by the analyser, derived from names) and the cities that mix
layers. Both say when the window does not draw the lens yet.

In the lens `impact`, `look` names what depends on the selection: the count by distance (direct, distance 2, distance
3 or more), by city, the direct dependents or the most used of them, the nearest tests, the ones reached only through
uncertain relations, and always that it is an approximation over type relations; `focus.kinds` narrows the kinds.
When the dependents are a large part of the solution, it says so and names the cycle that makes them so. In the lens
`architecture`, `look` names the cycles of types, districts and cities with the relations that close them, cycles
through tests or generated code apart, and the relations against the layers (with their origin) and against the flow
between cities. `show` adds one sentence for both lenses. The lens Relations counts all relations of the selection,
not only the arcs the window is sent, and names a type's own nested types apart; `details` gives them as
`counts.dependents.nested`.

In the lens `path`, `codecivitas_show` takes `select` and optionally `path`: `gate` (the way from the nearest entry
point, that is why the type is used), `between` (from the first to the second selected type) or `onward` (what the
type leads to). Without a selection it lists the city gates by kind and origin. `look` gives the ways station by
station with IDs, city › district and the step with its locations; uncertain steps and dispatch to implementations are
named. It is an approximation over type relations, not calls between members.

Bookmarks are kept per solution in `~/.codecivitas/bookmarks/`, orders and local notes in `~/.codecivitas/notes/`, the to-do list in `~/.codecivitas/todos/` (see
`docs/contracts.md`). Every tool result names the open orders; the server follows them in the source files and in the
next model by itself.

## Recipes

`src/recipes.ts` holds three ready-made ways of working with the city: `onboarding`, `what-breaks` and `can-it-go`. One
text each, offered as

- **MCP prompts** of the same names, with one optional argument (`focus` or `target`). One argument only: hosts split
  what the user types at spaces. OpenCode 1.x asks with its own placeholder (`$1`) and fills it in the answer, so the
  argument passes through unchanged and the texts hold no other `$`.
- **MCP resources** `codecivitas://recipes/<name>`, which an agent can read by itself; the server instructions name them.
- **Skills** (`codecivitas recipes install` of the package): folder `codecivitas-<name>` with a `SKILL.md`.

None of them is in the tool list. `test/recipes.test.ts` checks every call in a recipe against the real tool schemas
(no unknown field passes), every word in backticks against tools, fields and values, and runs all calls against a
server with a model. When a tool, a field or a lens changes, that test says which recipe to follow up. "Can it go?" has
three verdicts (keep it, candidate not proven, cannot judge) and none that says yes.

What the hosts do with them, as of November 2026:

| Host | Prompts | Skills | Checked |
|---|---|---|---|
| Claude Code 2.1.310 | `/mcp__codecivitas__<name>`; only the first word becomes the argument | `.claude/skills` | run locally against a stand-in model |
| OpenCode 1.18.21 | `/codecivitas:<name>` | `.agents/skills`, `.claude/skills` | run locally against a stand-in model |
| OpenCode 2.x | `/codecivitas:<name>`, quotes keep words together | the same folders | from its source and documentation only |
| Codex | not listed (openai/codex issue 5059); the model can read MCP resources | `.agents/skills` | from its source and documentation only |

## Run

For users the server ships inside the package `codecivitas` (`packages/cli`): `npx codecivitas <Solution.sln>`,
`npx codecivitas --sample`, and `npx codecivitas mcp` for agents. It bundles this server with core, provider-aicb,
the sample and the built window; `pnpm build` bundles it, `pnpm pack:cli` writes the tarball. `codecivitas-server`
below stays for development in the repository.

```sh
pnpm build
# without MCP: the server starts AICB itself and analyses the solution (way 2)
node packages/server/dist/main.js --open path/to/Solution.sln
node packages/sample/dist/cli.js --preset S --out sample.model.json
node packages/server/dist/main.js --open sample.model.json
```

## Connect an agent

The server speaks MCP over stdio and is meant for any MCP host. Claude Code, OpenCode and Codex are set up as below;
OpenCode 1.18.21 and Codex 0.171 (`codex exec`, without any approval setting for CodeCivitas) were tested in
December 2026 with a model that opened a solution, looked, showed a type, read a recipe resource, played a tour of two
stations and pinned a note. The window names the agent that connected ("Ask Claude", "Ask OpenCode", "Ask Codex"), or
says "your agent" for a host it does not know.

**Claude Code**

```sh
claude mcp add codecivitas -- node <repo>/packages/server/dist/main.js
```

**OpenCode**: in `opencode.json` (global in `~/.config/opencode/`, or in the project):

```json
{
  "mcp": {
    "codecivitas": { "type": "local", "command": ["node", "<repo>/packages/server/dist/main.js"] }
  }
}
```

Newer OpenCode versions with the V2 configuration expect the entry under `mcp.servers` instead of directly under
`mcp`. `opencode mcp list` shows whether the server connected.

**Codex** (CLI, IDE extension and desktop app share `~/.codex/config.toml`):

```sh
codex mcp add codecivitas -- node <repo>/packages/server/dist/main.js
```

or by hand:

```toml
[mcp_servers.codecivitas]
command = "node"
args = ['<repo>/packages/server/dist/main.js']
startup_timeout_sec = 60   # for npx: the first start downloads the package (Codex waits 10 s by default)
```

Codex needs no approval setting for these tools: each one carries MCP tool annotations (see Tool annotations below),
and Codex in its default mode does not ask before a tool that is read-only, or neither destructive nor open-world.
Should a Codex ask all the same (an older one, or one set to ask), `default_tools_approval_mode = "approve"` in the
entry lets them through; without either, `codex exec` (no one to ask) refuses the calls.

On Windows, write the path with forward slashes or in single quotes (a TOML literal string), so backslashes stay as
they are. Codex hands an MCP server only a few variables of its own environment (such as `PATH` and the home folder):
`CODECIVITAS_HOME` and the like go into the entry (`env`, or `--env` on `codex mcp add`), not into the shell. The
60 s Codex allows per call are enough here: `codecivitas_open` returns at once, the analysis runs in the background,
and `codecivitas_tour` waits 50 s at most. AICB's `export_model` of a large solution may need more: give the aicb
entry `tool_timeout_sec = 600`. AICB annotates its tools too: `export_model` lists itself as not destructive, and
Codex calls it without asking.

**OpenCode** applies a `timeout` of an MCP entry to every tool call too. Leave it out of the CodeCivitas entry, or set
it to `60000` or more, so a tour that waits for the user is not cut off.

When Codex opens the city with chat metadata, its external browser tab offers **Ask Codex**, then **Send to Codex**
in the question editor. The server uses the local Codex installation's `queue` command. The message goes into the
queue of the chat that opened the city, so an active turn can finish first. The confirmation reports queue
acceptance. **Copy** is also available for manual transfer. Use a Codex CLI version with `codex queue` and make its
native executable available to the MCP process. The server looks for it by full path, in this order:
`CODEX_APP_RUNTIME_CLI_PATH` or `CODEX_CLI_PATH` when the Codex app provides one; `codex.exe` (Windows) or `codex` on
the `PATH`, and on Windows the program an npm shim `codex.cmd` starts (run by Node, never through `cmd`, so the
question never meets a shell); on Windows the newest copy of the Codex desktop app under
`%LOCALAPPDATA%\OpenAI\Codex\bin`. A relative `PATH` entry is passed over. When none is found, the editor offers Copy.

For way 1 the agent also needs AICB as an MCP server (`aicb mcp`), set up the same way, with
`AICB_MCP_TOOLS=lean,model-export` in the environment of its entry (for Codex in the entry itself, see above). With
way 2 the server starts AICB itself.

The tool schemas use plain objects, enums and arrays only (no `anyOf`, `oneOf`, `$ref` or null types), because some
hosts flatten such schemas before the model sees them; a test keeps it that way. Codex also drops `minimum`,
`maximum`, `minLength`, `maxLength` and `maxItems`; the depth of a focus (1-5) is named in words, the other bounds in
the error of a call that misses one.

### Tool annotations

Every tool says what it does to its surroundings. Hosts decide by it whether to ask the user first; the model does not
see it.

| Tool | Annotations | Why |
|---|---|---|
| `codecivitas_look`, `codecivitas_survey` | `readOnlyHint` | They read. `look` marks what it gave as read (orders, a question, the start check): a receipt of the reading, no change to code, solution or view. |
| `codecivitas_open`, `codecivitas_show`, `codecivitas_zone`, `codecivitas_propose` | `destructiveHint: false` | They change what the window shows or what CodeCivitas keeps (a plan, a draft proposal); nothing of the user's is deleted or replaced. |
| `codecivitas_tour` | `destructiveHint: false` | `save` writes a tour file into `.codecivitas/tours/` as a new file, or in place of an unchecked draft this run started or wrote; never a tour a person reviewed, never one changed on disk since. |

All of them have `openWorldHint: false`: they stay on this machine.

## Options

Options: `--port <n>`, `--view-dir <dir>`, `--no-browser`, `--aicb <command>`, `--no-aicb`. Environment:
`CODECIVITAS_HOME` (default `~/.codecivitas`, where model files are expected), `CODECIVITAS_PORT`,
`CODECIVITAS_NO_BROWSER=1`, `CODECIVITAS_AICB` (the AICB executable, default `aicb` from the PATH).

The window opens on port 47800 unless `--port` or `CODECIVITAS_PORT` names another; if 47800 is taken (a second
server at the same time), it takes a random port. A configured port that is taken is an error.

The browser opens on `codecivitas_open` whenever no window is connected: the first time, and again after the user
closed the tab (a window started a moment ago that has not connected yet is not started twice). A machine without a
program to open a browser loses nothing: the address is in the answer. When the host closes stdin or sends a
signal, the server closes (chronicle and plans written, AICB ended) and ends after at most 5 s, also when the close
hangs. An error that nothing caught ends the process after one sentence and its details in the log (stderr), with
exit code 1.

## How the model arrives (way 1)

1. `codecivitas_open` on a solution shows the building land at once and names the expected model path.
2. The LLM calls `export_model` on its own AICB with that `outputPath` (`sessionId` = the solution path; when AICB
   keeps a session, `refresh_session` with the same `sessionId` first).
3. The server polls the path and loads the model when it appears or changes. No further call is needed.

If the agent's AICB does not list `export_model`, `open` repeats AICB's sentence on how to switch the bundle
`model-export` on.

## How the model arrives (way 2)

Started with `--open` on a `.sln`, `.slnx` or `.slnf` (no agent), the server starts AICB itself over stdio, calls
`export_model` (with `sessionId`; an older AICB that refuses it is asked again with `solution`) with the same model
path and the same parts as on way 1, and shows AICB's progress
on the building land ("analysis running · 40 %"). An AICB that refuses a part as unknown is asked again
without it. AICB is started with a small tool set of its own (checked with `aicb --version`): from 0.5.530.217
`AICB_MCP_TOOLS=model-export-live` (the export tools and the calls the window makes while it runs), from 0.5.530.196
`model-export-only`, older ones `lean,model-export`. Parts AICB
does not know yet (`fingerprints`, `references`, `tests` from 0.5.530.204, `summaries`, `semantics` from 0.5.530.209,
and the later ones)
are left out by its version. A repeated export is skipped when AICB holds the revision of the file already written.
When the server opens another solution or closes, AICB frees the session (`close_session`). A missing .NET SDK or
workload is named with a sentence of its own.
AICB 0.5.600.1 or later is needed (the first release on NuGet with `export_model`); a missing or older AICB is reported in the window with the command that
installs or updates it. A model already on disk stays on screen until the new one replaces it. The AICB process lives
as long as the server; if it ends on its own (a crash), the next export starts a new one. `--no-aicb` turns this off: the server then
only waits for the file, as in way 1.

With the status `ready` the server sends a few key figures of the model (`facts`: lines of code, the most central
type and how many types depend on it). The view uses them for its first flight.

## Packages and references beside the solution

When the model does not say which packages and outside projects a project uses, the server reads them from the
project files: the nearest `Directory.Build.props`, `Directory.Packages.props` and `Directory.Build.targets` on the way
up from the project to the repository root (the nearest folder above the solution with a `.git`, a folder or a
worktree's file; the solution directory when there is none), plain imports inside that root, the project file and
`packages.config`. It does not run MSBuild or `dotnet` and does not touch the network. Conditions are not evaluated:
entries under one are marked and counted, and rank behind packages used without one. Nothing above the repository root
is read, and folders beside the way up are never looked at. Project files outside the solution and assemblies named by
a `HintPath` are never opened; the server only tests whether the file exists, so `found` is known for them too. The
result is labelled as an approximation ("from the project files, approximate") and is replaced by exact data as soon as
the provider delivers it. `codecivitas_look` carries one short line with the numbers (named again only when it
changed, with the rest of the land around the cities). With `abroad: true` it
lists the packages most used, projects outside the solution (found, missing, not checked), unresolved references, what
could not be read and up to which folder it read (the simulation: `GET /look?abroad=1`). Reading takes a few
milliseconds for small solutions and about 0.35 s for 265 projects.

## Zoning

What a type is as a building and where it stands is kept per solution under
`~/.codecivitas/zoning/<name>-<hash>.json`. The user's choices win per field; an agent writes only its own
suggestions. The zoning is an input of the layout; a change lays the city out again and keeps the city plan. `look`
names it in one line. The agent plans with the two tools below; the user's choices come with the build mode.
For tests, write it through the development harness:
`curl -X POST http://127.0.0.1:4798/zone -d '{"by":"user","changes":[{"target":"InvoiceService","form":"post"}]}'`
(`by: "agent"` with `agent` for a suggestion; fields form, place, ring, reason, clear).

### Zoning from the repository

A repository may bring a zoning in `.codecivitas/zoning.json` beside the solution (for a solution filter, beside the
solution it filters), written by `codecivitas zoning export`. While the home has no zoning of that solution, the server
lays the city out with it and counts it as planned, so a clone opens without the offer to plan. It stays in memory:
the first change of the user or an agent writes the whole zoning into the home, which wins from then on (also when the
file changes later); following renamed types alone writes nothing. The server never writes the file. It is foreign
data, read like a tour file: only from a plain `.codecivitas` folder (no link or junction), only a plain file of at
most 16 MB, schema `codecivitas.zoning/0.1` without a `solution` path and without an absolute path in any entry,
every entry checked (a reason or agent name with a control character or direction mark is left out). Its
`solutionName` (the solution's file name without ending; for a filter, that of the solution it filters) keeps two
solutions of one folder apart: a file of another solution is left aside; anything wrong leaves it aside with one line in the log (`zoning: … is not used: …`).

The build mode says where the zoning comes from. When the user's own differs from the repository's, it offers "Adopt
the repository's zoning…". The own zoning is then set aside in the home (`zoning/<name>-<hash>.set-aside.json`, one
per solution), and the home follows the repository again as on a fresh clone; "Back to my zoning" brings it back (a
zoning made since is set aside in its place). While the home follows the repository it also follows a change of the
file, for example after a pull. `look` names the origin in one line; only the user adopts or goes back.

### Bookmarks from the repository

A repository may share bookmarks in `.codecivitas/bookmarks.json` beside the solution, written by `codecivitas bookmarks
export`. The server lists them after the user's own, marked `fromRepository` and read-only; an own bookmark of the same
name wins, deleting a shared one is refused (`bookmark-shared`). They are read when the solution opens and again with a
new model when the file changed. The server never writes the file. It is foreign data, read like a tour file (plain
folder and file, at most 16 MB, schema `codecivitas.bookmarks/0.1` without `solution`, no absolute path in a name or ID,
`solutionName` of this solution, every bookmark checked; names and IDs with control or format characters are left out);
anything wrong leaves it aside with one line in the log (`bookmarks: … is not used: …`).

### City planning by the agent (`codecivitas_survey`, `codecivitas_zone`)

The city is laid out by rules at once; planning by the agent is offered, never automatic. While something is open,
`codecivitas_look` says once: "The city is not planned yet: N districts, M uncertain types, about T tokens. Ask the
user before you start (codecivitas_survey)." After the first survey it gives only the numbers. After a new analysis
it names the new types again.

- `codecivitas_survey { after?, district? }` returns the next batch: first districts that have siblings (with type
  count, most common forms, dependencies on other districts), then types whose building form the rules only guessed
  or left at the office (ID, kind, form by the rules, base types, first members, fan-in and fan-out, file). Facts are
  never asked for: interfaces, enums, delegates, tests, roles the model states, records, structs, static classes and
  generated code. Anything with a zoning entry counts as planned. A batch has at most 40 items and about 2,500
  tokens. `after` is the last ID of the previous batch; at the end the survey goes back for what was passed over.
  `district` (a district ID) plans one district.
- `codecivitas_zone { plans: [{ id, ring?, form?, keep?, place?, layer?, reason? }] }` takes up to 100 suggestions by ID
  (names are refused). A district takes a ring (`core`, `middle`, `edge`); a type takes a form key from the survey or
  `keep: true` (the rule is right), and optionally a place (`square`, `normal`, `edge`). A city or district also
  takes `layer` (written as a rule of the analyser; `""` removes it). A form, place or ring needs
  a short reason; the card shows it. Each item is checked on its own. What the user set stays, and the answer says
  so. Suggestions are written as the agent, once per call. The city is laid out again 300 ms after the last call.
- The estimate is 70 tokens per open item, there and back.
- Development harness: `GET /survey?after=&district=`, `POST /plan {"plans":[…]}`, `--agent <name>`.

### Build mode of the window

The window changes the zoning through `zoning.get`, `zoning.set`, `zoning.reset` and `lots.swap` (see the contracts).
The server checks them like `codecivitas_zone` (IDs only, choosable forms, no form where the kind decides; all or
none) and answers with the zoning before and after for undo. A change lays the city out again from the model in
memory (`ModelStore.relaid`): about 0.8 s instead of 1.9 s for 20,000 types, the same city byte for byte; the model
file is read again only when it changed.

`zoning.reset` takes `agent?: true` to remove the agents' suggestions too (only entries of types and districts of the
model). `zoning.set` with `restore: true` takes `agents?` to put those layers back (`setUserZoning`, `resetUserZoning`
in `build-mode.ts`). `lots.swap` and `lots.move` no longer refuse a building at the square or the edge:
`placesAfterSwap` sets it to normal in the user's layer once the plan agreed, in the same step, or applies `restore`
for undo and redo. `ModelStatus.changes.types` is counted from the changes per building, without relation-only ones
(`changesInfo`). `codecivitas_look` names swaps, moves and resets since the last look in one line each
(`build-log.ts`); undo takes them back, and an undo after a `look` is named as an undo.

### The agent, live

The views hear at once when the agent connects or goes (`agent`) and get a short signal for every tool call
(`agent.activity`, at most one per second). One server serves one agent: every MCP host starts its own over stdio.
Simulator: `--agent <name>` with `--agent-after <s>` lets the agent connect later; `curl -X POST
http://127.0.0.1:4798/agent -d '{"name":"Codex"}'` connects or (`{"name":null}`) lets it go; show, look, survey, plan
and zone as agent count as tool calls.

### The agent's timeline

Besides the footprints, the trail folder of a solution may hold event files: AICB 0.5.600.1 or later writes
one per process with a line at the start and at the end of every call, and its hook for Claude Code (`aicb init
--trace`) one per agent session for the agent's own tools. The server reads them with the footprints (same watch,
same poll, same cleaning), puts each start and its end together and sends the windows `timeline`: what runs now and
what happened in the last 8 hours, the newest 250 calls. The server's own AICB is left out. Without event files the
timeline is made of the footprints alone, and the window says what is missing.

### Proposals

Planned changes as data: the window makes drafts, the agent suggests them with `codecivitas_propose`, only the user
orders. After every new analysis the server checks open orders against it ("as planned", deviations, changes outside
the order); `look` reports the result. Simulator: `POST /propose` as the agent, `POST /export {"carry":<id>}` to carry
out a proposal, `{"rename":{"target","name"}}` and `{"copy":{"target","name"}}`.

`ProposalStore` keeps planned changes per solution under the CodeCivitas home: drafts (from the user, or suggested
by an agent), orders (fixed text for the agent, with a snapshot of the model they were made from) and the result of
their acceptance against the next analysis: each step as planned, deviating (with the reason) or not checked, what
changed outside the order, new cycles and dependencies against the layering. `proposalLook` gives the lines for
`codecivitas_look`. CodeCivitas never changes code; only the user turns a proposal into an order.

Proposals on members: `codecivitas_propose` takes a member as target (`Type.Member`, `Type.Member(params)` or
a member ID) for remove, rename, move into another type, and note. The acceptance pairs members by signature inside
the matched type. Only real changes (signatures, members, relations) count as outside the order; types changed only in
lines are counted in `outside.linesOnly`. Previews of moves and splits carry a `lot` on the current city plan, so the
window can draw where the result would stand. When the target district has no room, or is new, the lot comes from the
layout of the city after the steps and is marked `estimate`; `ground` names what grows and what gives way.
The preview comes at once with the free lots; the model worker then lays out the city after the steps for every
proposal with moves or splits, at any size, and the window gets those lots (`settled`) with the next `proposals`
message (`placing` until then): 0.2 to 0.7 s at 2,000 types; from 20,000 types on it lays out on the model it holds
from the load (first lots 3.1 to 3.5 s after a load at 100,000 types). A free lot now was often not where the building ends up after the real change (median
16 to 31 m beside it); the layout's lot matched in every sampled case. A move onto a taken name gets `conflict`.
Option `lotWorker: false` estimates in the main thread instead, where no lot is free, up to 50,000 types. The simulator's `/export` with `carry` also carries member steps.

`codecivitas_propose` also takes `split` steps: `{ op: "split", target: "Type", into: [{ name: "NewType", members:
["MemberName", …] }] }`. Members are given by name, each once, and not one that another step changes. Split is
previewed as "not estimated yet". Lengths and counts are checked by the proposal check, which gives the reason. When an
order the agent has read deviates in a later acceptance, every other tool result says so until `codecivitas_look` has
given it. When the acceptance found a rename only by the plan of the order, the building of the new type takes back
the lot of the old one.

## Changes since the previous analysis

New analysis that renamed namespaces or projects: districts and cities keep their lots (`ModelComparison.districts`,
`followPlan` with `groupAfterOf`); rings follow sure districts. The city message carries `follow` so windows move their
selection along. Build mode: `lots.free`, `lots.move`. Simulator: `POST /export {"namespace":{"from","to","project"?}}`,
`{"project":{"from","to"}}`.

With the lens `changes` the server sends the changes since the previous analysis per building (`changes` message) and
`look` says what the colours show: counts per kind, weak matches as estimates, a few examples with IDs; without an
earlier analysis it says there is nothing to compare yet. The simulator edits the model with
`POST /export {"remove":{target}}`, `{"move":{target,ns,project?}}` and `{"grow":{target,lines,member?}}` as well.

When the model file it shows is written again, the server compares the previous model with the new one
(`compareModels` in core). A renamed type keeps its lot and, when the match is sure, its zoning, to-do entries,
bookmarks and local notes. A weak match moves only the lot; `look` names it. `look` says in one line what changed;
`changes: true` gives the full list. The comparison runs before the layout when a type ID or a solution folder went, else a second after
the load (about 0.35 s at 20,000 types, 1 to 3 s at 100,000). There is nothing to compare after a restart until the
next analysis. Development harness: `curl -X POST http://127.0.0.1:4798/export -d '{"rename":3}'` renames three
classes before writing the file; `curl "http://127.0.0.1:4798/look?changes=1"` lists the changes.

Large models (20,000 types or more, option `compareWorker`) are held by the model worker: the server moves the bytes
it read the model file with to a worker thread right after the load, which reads them while the windows get the city
and keeps the model. The comparison after the next load runs there, so the windows and the agent are answered
meanwhile (at 100,000 types the longest stall of the main thread after a load is 40–50 ms; the comparison is done
2.7–3.0 s after the load, `look` right after a load waits 1.4–2.1 s). The main thread keeps no copy of the file and
reads it only once, so an exporter can replace it right after the load. An analysis that comes before the comparison
of the previous one was made is compared with the one before that, in the worker too. If anything goes wrong, the
server compares in the main thread as before. The worker tests start the thread from the TypeScript source of server
and core (module hooks); no build of `core` is needed.

A model file of 512 KiB or more (option `buildWorker`) is read, checked and laid out in the model worker, at a new
analysis and at a re-layout too; the main thread reads its own copy in short steps and takes the city in parts, so
windows, the agent and timers are answered throughout. The city shown stays until the new one is ready, and the status
says that a city is being built. Measured (median of 3), the longest block of the event loop at a load / a new
analysis: S 23 / 21 ms (before 253 / 217), M 44 / 36 ms (826 / 818), L 49 / 51 ms (3,763 / 3,895). What is left at L
is garbage collection of the main heap. The load takes a little longer (L 3.8 → 4.2 s), and the worker holds a second
copy of the model (L +0.3 GB). `pnpm bench` reports these blocks per preset (goal under 50 ms), each run in a process
of its own.

### Staying current (way 2)

The server follows the solution's source files and counts those saved after the analysis shown (`look`, `open` and the
status say so). When it started the provider itself it analyses again by itself: about 2 s after a commit, else after a
quiet time of three times the last export (10 s to 2 min), at the latest after six quiet times. One analysis at a time;
a failed one is repeated only after new changes. The AICB provider refreshes its session (`refresh_session`) before
every repeated export, and keeps the city when AICB found nothing new. The window can ask with `reanalyze`. On way 1
`look` names the call the agent makes. Options: `freshness: false` switches it off; `freshness: { quietMinMs,
quietMaxMs, quietFactor, commitSettleMs, longestWaitQuiets }` tunes it. While the analysis of an `open` runs, the city
chronicle says so instead of "nothing changed".

### Surveying the city anew

Only the user can survey the city anew, from the window (`resurvey`): the server sets the city plan aside, lays the
city out fresh as for its first analysis (in the model worker for large models) and answers with the buildings that
moved and the land before and after. The plan before stays as a backup beside the plan file
(`<name>-<hash>.before-resurvey.plan.json`, with a meta file); the window can undo it (`resurveyUndo`) while nothing
changed the plan, also after a restart. Zoning, bookmarks, the to-do list, notes and tours stay; brownfields go; the
lens Changes loses the lots of the previous city (undo brings them back); the chronicle hears no new analysis. `look`
says once per analysis when the city stands on an older plan whose fresh layout would be markedly more compact
(measured in the model worker, by itself 2 s after the city is shown when the window offers the button, so the
window learns it without an agent), and not again after the user undid a resurvey.

## City chronicle

When a solution opens, `codecivitas_open` (or the first `codecivitas_look`) says in one sentence what changed since the
user's last visit, for example "Since your last visit (2026-11-27 05:38): 1 type changed (1 grew), 1 removed, 3
renamed." `codecivitas_look` with `changes` adds the details and the earlier visits. The window gets the message
`chronicle`.

A visit: the signs of the user are a window that connects, a window whose `userActiveAt` advances, and
`codecivitas_open`. Tool calls of the agent count only within two hours of the user's last sign; a new analysis is no
sign. A visit begins with a new process or solution, or with a sign of the user after two hours without one. The
report compares the model shown now with what was seen at the end of the last visit; that baseline stays fixed for
the whole visit. `ChronicleKeeper` (`chronicle.ts`) keeps a compact print in the home directory under
`chronicle/<name>-<hash>/` (`chronicle.json` with at most 30 visits, one gzip-packed print), written atomically. The
report is made in the model worker; without a worker, models of more than 20,000 types get no chronicle. At L (100,000
types) it takes about 2.7 s and blocks the main thread for a few milliseconds at most. `ServerOptions.chronicle` takes
the times (`gapMs`, `delayMs`, `seenWriteMs`, `endWriteMs`, `mainTypes`), or `false`. Simulator: `--edit '<json>'`
applies the body of `POST /export` before the first export (the next start brings a changed model), `GET /chronicle`,
`POST /visit`.

## Tours (`codecivitas_tour`)

`do: "start"` with `title`, optional `level` (beginner, developer, architect), `lang`, `total` (stations planned) and
`stations` (`[{ text, scene, symbols }]`, `scene` with the fields of `codecivitas_show`) plays station 1 at once; add
the rest with `do: "add"` while it plays. `next`, `back`, `go` (`n`, 1-based), `pause`, `resume`, `stop`, `status`.
`wait` returns when the user asks a question at a station (at most 50 s); answer with `do: "branch"` (stations inserted
after the current one, not saved); the detour plays at once and the tour goes on after it by itself. `save` (`name`) writes `.codecivitas/tours/<name>.tour.json` into the
solution folder (never replacing another tour's file); `do: "start", name` plays a saved tour. `look` names the running
tour, outdated stations, an unread question and the saved tours. The window steps on by itself when a station's text
is done. Development: `POST /tour {"demo":5}`, `POST /tour/ask {"text":"…"}` on the simulator's control port.

A station without a selection, with `camera.frame: []` and without code is titled "Overview of <solution>". A view that
comes while a tour plays (reload, second window) gets the station's scene instead of the synchronising scene
(`TourHooks.playing`). The pause button pauses with `"button"`; `look` says whether the leading view can speak.

## Sources and buildings under construction

`SourceTracker` (`source-watch.ts`) follows the solution directory of the model shown: a recursive `fs.watch`
(ignoring `bin`, `obj`, `.git`, `node_modules`, `.vs`), debounced (30 ms quiet, at most 150 ms), and Git
(`git status --porcelain -z`, `git diff -U0 HEAD`, spawned with a time limit, `GIT_OPTIONAL_LOCKS=0`). Before the first call the repository's own files are read without Git (`git-trust.ts`):
where they name a program Git could start (a filter's `clean` runs on `git status`, an `uploadpack` on a lazy fetch) or
a network path (a `.git` file, an include, the alternates), no Git is called for that repository; the server follows by
file time and `look` says why (`refused`). Nothing is fetched (`GIT_NO_LAZY_FETCH=1`). Up to 200
changed paths are asked for alone; more, a folder that came, went or was renamed, or a change of the index, HEAD or
its log (polled every second) ask for the whole directory; a folder whose content merely changed is no event (the file
in it has its own). One Git call at a time. Above 1,000 modified files no diff is asked for. Without Git (no
repository, binary missing or failing) changes since the model was loaded count, by file time; a folder that came or
went asks only for the files of the model under it and the new sources in it, read asynchronously, and a pass over
every file reads file times asynchronously (at 100,000 files about 1 s, the server stays responsive). The pure mapping
(`construction.ts`: status and diff readers, file → types by line spans, districts) is tested without processes.
`ServerOptions.sources`: tracker options, or `false` to switch it off. After every batch of changed files the server
checks open orders at once (about 0.1 s after the save). The simulator writes a Git repository with
`--sources --git`; `POST /touch`, `POST /commit` and `GET /construction` drive and measure it. The buildings under
construction and the history of the lens Hotspots share one source index per model and city (`sourceIndexOf`, a
`WeakMap`); it is not changed after it is built. The layout after the steps of a proposal (`layoutLots`, in the
worker) uses `layoutModel` (no lens data; about 0.6 s faster at L) and reports the buildings that make room
(`ground.room`); the sentence of the step and `look` name them.

## Change history for the lens Hotspots

`ChurnTracker` (`churn.ts`) reads the Git history of the solution shown, asynchronously and at low priority, through
the helpers of `source-git.ts` (`--no-pager`, `core.fsmonitor=false`, `GIT_OPTIONAL_LOCKS=0`, no hooks, external
diffs, text conversion, notes or signatures). One `git log --no-merges --name-status -M -z` (`--no-renames` in a partial clone) over the 365 days before
HEAD (at most 10,000 commits, 60 s; what was read until then counts) is read in chunks. Author addresses become a
salted hash at once; only their count leaves the module. Files are mapped to types through the spans of the source
index in slices, so the server stays responsive (at 100,000 files ready after about 0.8 s, largest pause about 50
ms). HEAD is checked every 2 s. A new commit on top is read alone (about 0.1 s at L); a reset or another branch reads
again. Without Git, without a repository, without a commit, or with Git refused for the repository, the lens says so. `ServerOptions.churn`: tracker
options, or `false` to switch it off; it is off when `sources` is `false`. The view gets the message `churn`; `look`
with the lens Hotspots waits for the history.

The simulator's `--history` (implies `--git` and `--sources`) writes a believable history with `git fast-import`: an
import 26 weeks ago (`--history-weeks`), then about six commits a week by six authors (`@example.invalid`), leaning to
complex files, one registration file in 40 % of the commits, a formatting run over max(1,000, 5 %) files in the
middle and a move of three files; `--history-seed` changes it. `GET /churn` returns the history the server read.

## Two CodeCivitas on one home

A window started from the command line and an agent's MCP server (or `--new-window`) may share one home. Every store
file (bookmarks, to-dos, notes and orders, zoning, proposals, settings, the chronicle record) is read again when
another process changed it. It is changed under a lock file next to it (`<file>.lock`, taken over when its process is
gone or it is older than 10 s) and written atomically under a temporary name of its own. Proposals are merged by
number. The visits of the chronicle are merged. A plan is one layout and cannot be merged: the last writer wins, and a
plan another process wrote is read again before the next layout. A file that is there but cannot be read for a moment
keeps what the server holds. Snapshots of orders that another process may still need are collected only after ten
minutes.

**Layer direction.** `settings/` holds the layer direction per solution (`auto`, `clean`, `classic`), set from the
window; `look` names it in one sentence. `/health` names the app and the instance, so a start tells its own holder
from another CodeCivitas on the port at once.

## Security

Loopback only (127.0.0.1 and ::1), port 47800 or a random one, random token on every start for the WebSocket and every
request with data, Host check against DNS rebinding, Origin check for WebSockets and `POST`, source files restricted to
the solution directory, no external requests from the page (Content Security Policy). The page itself holds no data
and is served without the token; it takes the token (or the one-time code the browser was started with, exchanged by
`POST /launch`) out of its address at once and keeps it in the `sessionStorage` of its tab, so a reload works and the
token stays out of the address bar and the browser history.

## Development harness

`scripts/llm-sim.mjs` runs the server in-process with a generated model and plays the LLM's part over a control
port, so a view can be tested in the browser without an MCP host:

```
node packages/server/scripts/llm-sim.mjs --preset S --delay 10 --sources
curl -X POST http://127.0.0.1:4798/show -d '{"select":["BatchService"],"lens":"relations"}'
curl "http://127.0.0.1:4798/look?search=Service"
```

`--delay` opens a generated `.slnx` first (building land) and writes the model file after that many seconds, as way 1
does; a model file left over from an earlier run is removed first. `curl -X POST http://127.0.0.1:4798/export` writes
the model file again, as a new export would. `--sources` writes placeholder source files, so the code panel has text. See the header of the script for all
options.

- `POST /export {"project":{"from":"Shop.Core","to":"Shop.Kernel","ide":true}}` renames a project as the IDE does: the
  root namespace and every namespace within it (`namespace: true`), the project folder and project file and every file
  below them (`files: true`). `{"namespace":{"from","to","files":true}}` moves the files to the folder of the new
  namespace. Every rename keeps nested types within their outer type, and they follow it.

The generated model carries a simulated analysis of use (`analyses.usage`, with its own random stream: likely and
possible candidates, types only tests use, islands, unused members, one keep note), so the lens Unused shows its
second stage. The limits in the model say that it is simulated. `--model <file>` opens a real export instead; the
sample CLI writes a model without the analysis with `--no-usage`.

## Interim parts

- The city plan of a layout is kept per model file in `~/.codecivitas/plans/`, so the city stays in place when the
  model changes and after a restart; for a model in the home's `models/` folder the name follows its place in the
  home, so moving or copying the home keeps the city; plans named the old way are taken over once (copied, the old
  files stay). Only the difference is placed; a broken plan file means a fresh layout.
- The window is the 3D view from `packages/view/dist/window/` (`pnpm build` bundles it). Without that bundle the
  server serves a 2D stub view that speaks the same protocol.

## Testing

    pnpm test               unit and integration tests (vitest)
    pnpm validate           schema and conformance of the examples and test fixtures; pass files to check your own,
                            add --result <export_model result> to compare the counts
    pnpm test:stability     layout stability with many more cases (minutes)
    pnpm bench              server-side numbers against the performance targets (S, M, L; minutes; JSON with --out)
    pnpm bench:release      the same city and settings in a real browser, for comparing releases (see below)
    node packages/server/scripts/shots.mjs --baseline <dir> [--update]
                            image comparison of fixed scenes; needs a machine with a GPU, not over Remote Desktop

The security tests (`test/security-*.test.ts`) run against a live server: unparsable request targets, `/view/`
traversal, token, host, origin, methods, the content security policy, paths outside the solution (also junctions and
network paths), tour folders that are links, Git's `fsmonitor`, and Git's trust (`security-git.test.ts`: programs and network paths in a repository's own config,
includes, `.git` file, `commondir` and alternates keep Git away; a partial clone is read without loading an object).

`pnpm bench:release` (`scripts/bench-release.mjs`, after `pnpm build`) runs the built CLI with a fixed model (preset M,
seed 7, by default; `--preset`, `--model <file>` or `--solution <sln>` for the model `codecivitas <sln>` keeps in the
home), opens its window in Chrome, Edge or Chromium at a fixed size (1600×900, pixel ratio 1) and graphics level
(`--detail`, the window's own setting) and measures: the renderer benchmark's overview flight and low flight apart
(average FPS and 1 % low FPS, draw calls, triangles), and click to visible: a real mouse click on one fixed class
(`--select`, default the class outside test projects with the most dependents) to the first frame that shows it selected
with its relations (`clickProbe`, `view/src/app/relations-probe.ts`), of `--clicks` (7). A click counts only when the
frame counter moved on after its relations reached the renderer; one that timed out is named with the step it waited
for and left out of the median, and the next click is measured all the same. The JSON and the console name the clicks
requested, valid and timed out; with none valid the median is null (shown as "none"). The JSON
(`codecivitas-bench-release/1`) names the version and commit, the model (ID, SHA-256, types, relations, lines of code),
size, graphics level, the GPU the browser reports, browser, CPU and memory. `--gpu high` asks the browser for the high-performance adapter on a machine with two; over Remote Desktop
the display mode is held to about 30 frames per second, `--mode sync` measures the cost per frame without it. `--compare a.json b.json` sets two results
side by side, warns where model, settings or GPU differ, where clicks timed out, and where a file comes from before
0.2.1 (its click times did not tell a timeout from a drawn frame), and calls a change of less than 3 % noise. A row
without a rating says why (`unrated`: `noise`, `hidden-page` for the frame rates when a page was hidden, `no-value`). A reference run on
given hardware, e.g. with a real solution:

    codecivitas C:\src\Big.sln             once: analyses it and keeps its model in the home
    pnpm bench:release -- --solution C:\src\Big.sln --select "t:Big.Core|Big.Core.Orders.OrderService" --detail 3 --label "GT 1030 2 GB" --out gt1030-0.2.0.json
    pnpm bench:release -- --compare gt1030-0.1.2.json gt1030-0.2.0.json

`pnpm bench` also reports `cityAtView`: from `open` until the city package has been read by a view that was already
connected (load, sending over the WebSocket, parsing). Budgets as for `cacheOpen`.

`pnpm bench` also reports, after an `open` with a waiting view: the agent's first command one second later
(`firstCommand`, budget as `command`), the first change to the lens Architecture three seconds later (`lensChange`,
budget 100 ms), and the longest block of the server's event loop in the three seconds after the open
(no budget). After a load the server builds the symbol index in turns of 8 ms (`slices.ts`), and the model worker
computes the findings of the lens Architecture for models it holds.

Git calls run without the `GIT_*` variables of the environment (only `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`,
`GIT_CONFIG_NOSYSTEM` pass); the repository's own files are checked when opened and looked at again before every call
(`recheckRepo`, 0.1 ms); a change that names a program stops Git until the solution is opened again
(`security-git-env.test.ts`). After a load the symbol index and the store's lookups are built in 8 ms turns (L: about
0.9 s); the first `open` of a member no longer blocks. `city`, `churn`, `changes` and `chronicle` are turned into text
once per message for all windows. A name in the zoning goes to a district for a ring and to a type for a form; a name
that is both asks for the ID.

`close()` runs once and returns the same promise; after it, `open`, loads, relayouts, exports and planning are refused
("The CodeCivitas server is closed."). Windows are disconnected before the chronicle writes its last entry; waiting
tools and tours return at once. The city and churn messages are encoded once and sent to every window as the same
text. Tour files are checked against the symbol index once it is warm. A bookmark's metric is kept in a lens without
metrics and replaced by the lens default, with a sentence, in a lens it does not belong to. The home folder is created
with mode 0700 on POSIX; the default home is tightened if group or others can read it. Malformed view messages are
answered with `bad-message` or `internal` and never end the process (`security-view-input.test.ts`,
`lifecycle-close.test.ts`).

The security tests also cover the address the browser is started with (`test/security-launch.test.ts`: a one-time
code, never the token, exchanged once for the token by `POST /launch`, never by a redirect) and files as foreign data
(`test/security-files.test.ts`: messages that quote nothing of a file, the solution a model file opened on its own may
name, snapshot keys, a folder swapped for a link while a source file is read). The race against a process that swaps
a folder back and forth runs on Linux, where it must never serve the file outside; elsewhere
`CODECIVITAS_RACE=1 npx vitest run packages/server/test/security-files.test.ts -t "swaps the folder"` runs it as a
measurement and prints how often each side won.

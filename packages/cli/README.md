# CodeCivitas

Your codebase as a 3D city, explored together with your AI assistant: a C# / .NET solution, or a TypeScript or
JavaScript project.

Every type is a building, every namespace a district, every project a city. Relations are roads and arcs. The window
runs in your browser on `localhost`; an agent (Claude Code, Codex, OpenCode or any other MCP host) can steer it and
read what you see.

## Try it

```sh
npx codecivitas --sample
```

opens the sample city: some 2,000 generated types in 26 projects. It needs no .NET and no AICB.

## Open your solution

```sh
cd path/to/your/repository
npx codecivitas                 # the .sln or .slnx in this folder, or one level down
npx codecivitas src/Shop.slnx   # or name it
npx codecivitas Backend.slnf    # a solution filter: a part of a large solution
```

A solution filter (`.slnf`, as Visual Studio saves it) is a city of its own: its plan, bookmarks and
settings are kept apart from those of the whole solution, while it reads the sources and tours of the solution it
filters. For a very large solution it is the way to a city that loads fast.

CodeCivitas reads the solution through **[AICB](https://github.com/gregordadera/aicb-roslyn-mcp)**, a separate .NET tool that analyses it with Roslyn. Install it once:

```sh
dotnet tool install -g aicb-roslyn-mcp
```

CodeCivitas starts AICB itself, shows its progress on the building land and builds the city when the analysis is
done. The next start shows the last city at once while AICB brings it up to date. Ctrl+C ends both.

A model file that an analysis wrote earlier opens directly: `npx codecivitas Shop.model.json`. When it names no
solution file on this computer (the model of another language, or one a colleague sent you), add the folder its paths
start from, and the window shows the code too: `npx codecivitas shop.model.json --source path/to/shop`. The window can
then show every file in that folder that the model names, so give the folder of the project, not one above it.
The window colours and edits C#, VB, F#, TypeScript, JavaScript and Vue files, and opens them in your editor.

One CodeCivitas per solution: started again on a solution that a window shows already (from another terminal, or
your agent's), `codecivitas` brings up that window and ends, instead of running a second AICB. A CodeCivitas that
crashed or was killed does not stand in the way; the next start notices and takes over. `--new-window` starts a
window of its own anyway.

## Open a TypeScript or JavaScript project

A TypeScript or JavaScript project is read by **[EcmaScope](https://github.com/gregordadera/EcmaScope)**, which writes
its model. Install it once, let it write the model, then open the model with the folder of its code:

```sh
npm install -g ecmascope
ecmascope export path/to/shop --out shop.model.json
npx codecivitas shop.model.json --source path/to/shop
```

`ecmascope export` takes a folder, a `package.json` or a `tsconfig.json`. Run the installed `ecmascope`, not
`npx ecmascope` in the folder of the project: there npm follows the project's `.npmrc`. Export again when the code has
changed.

## Connect an agent

The agent starts CodeCivitas as an MCP server and opens the window when you ask it to show you something:

| Agent | Set up with |
|---|---|
| Claude Code | `claude mcp add codecivitas -- npx -y codecivitas mcp` |
| Codex | `codex mcp add codecivitas -- npx -y codecivitas mcp` |
| OpenCode | in `opencode.json`: `"mcp": { "codecivitas": { "type": "local", "command": ["npx", "-y", "codecivitas", "mcp"] } }` |

On Windows, put `cmd /c` in front of `npx` (`... -- cmd /c npx -y codecivitas mcp`, or `["cmd", "/c", "npx", ...]`):
the hosts start programs without a shell there. `codecivitas --help` prints the lines for your system.

For a solution the agent also needs AICB as an MCP server (`aicb mcp`), set up the same way, with its export tools
switched on by `AICB_MCP_TOOLS=lean,model-export` in the environment of that entry:

| Agent | AICB with its export tools |
|---|---|
| Claude Code | `claude mcp add aicb -e AICB_MCP_TOOLS=lean,model-export -- aicb mcp` |
| Codex | `codex mcp add aicb --env AICB_MCP_TOOLS=lean,model-export -- aicb mcp` |
| OpenCode | `"aicb": { "type": "local", "command": ["aicb", "mcp"], "environment": { "AICB_MCP_TOOLS": "lean,model-export" } }` |

The agent then has AICB write the model, and CodeCivitas shows it; nothing is analysed twice.

To see in the city what your agent reads (its footprints: what it has just looked at lights up), its AICB entry needs
one more variable, `AICB_FOOTPRINT_DIR`. The window's panel Agent shows the exact lines for your agent under
Footprints, "Set up another agent".

The panel Agent also has a timeline: every call your agent made, what runs now and how long each took. With AICB
0.5.600.1 or later it shows every AICB call. For Claude Code it can also show the agent's own tools (Read, Edit,
Bash …): run `aicb init --trace` in the project folder, then restart Claude Code.

**Codex** (CLI, IDE extension and desktop app share `~/.codex/config.toml`):

- The CodeCivitas tools say what they do (MCP tool annotations: they read, or change only the local window and what
  CodeCivitas keeps, and nothing outside this machine), so Codex calls them without asking, also in `codex exec`.
  Should a Codex ask all the same (an older one, or one set to ask), `default_tools_approval_mode = "approve"` in the
  entry lets them through.
- AICB's tools carry such annotations too. Its `export_model`, which writes the model file CodeCivitas reads, lists
  itself as not destructive (it replaces only an empty file or an earlier model), so Codex calls it without asking.
- Codex hands an MCP server only a few variables of your shell (such as `PATH` and the home folder). Variables for
  CodeCivitas or AICB belong in the entry: `--env` on `codex mcp add`, or its `env` in the file. A table
  `[mcp_servers.aicb.env]` and a line `env = { … }` in the same entry are one key twice, and Codex then does not start.
- Give the first start and a large export time (Codex waits 10 s for a server to start and 60 s for a call):

```toml
[mcp_servers.codecivitas]
# command and args as codex mcp add wrote them
startup_timeout_sec = 60   # a first npx start downloads the package

[mcp_servers.aicb]
# command, args and env as codex mcp add wrote them
tool_timeout_sec = 600     # export_model of a large solution
```

**OpenCode**: a `timeout` in an MCP entry limits every tool call too, and a tour (`codecivitas_tour` with `wait`)
waits up to 50 s for you. Leave `timeout` out of the CodeCivitas entry, or set it to `60000` or more.

If your AICB has a shared mode, put `AICB_SHARED=1` in the environment of the agent's AICB entry and start the
window with `codecivitas --aicb-shared`: the agent and the window then use one AICB, and a large solution is held in
memory once.

## Recipes for your agent

Three ready-made ways of working with the city:

| Recipe | Ask for it when |
|---|---|
| `onboarding` | "Show me around." A short tour, built from facts in the city. |
| `what-breaks` | "What breaks if I change this?" Users, dependents, tests, and what cannot be seen. |
| `can-it-go` | "Can this be deleted?" The answer is never yes: unused code is a candidate, not a proof. |

Each one makes the agent steer the window and say for every statement whether it is a fact, an estimate or a guess.

- **Claude Code and OpenCode** offer them as commands once CodeCivitas is connected: `/mcp__codecivitas__can-it-go`
  in Claude Code, `/codecivitas:can-it-go` in OpenCode. Name a type behind the command, or select it in the city first.
  Only one word is taken safely, so write a type or `Type.Member` without spaces.
- **Codex** does not list MCP prompts. Install the recipes as skills and call `$codecivitas-can-it-go`, or ask in plain
  words.
- **Any agent** can read them as MCP resources (`codecivitas://recipes/can-it-go`), and the server tells it to.
  `codecivitas recipes can-it-go` prints one to paste.

Skills, also for the other agents:

```sh
npx codecivitas recipes install                 # into this project: .claude/skills and .agents/skills
npx codecivitas recipes install --user          # for all your projects
npx codecivitas recipes install --for codex     # only the folder this agent reads (claude, codex, opencode)
```

Start a new agent session afterwards. Running it again brings the files up to date; a file you changed stays as it is
(`--force` replaces it). With both folders OpenCode finds each skill twice, notes that in its log and uses one; the two
are identical.

## Options

```
codecivitas [solution]   Open a .sln, .slnx, .slnf or .model.json (or a folder that holds one)
codecivitas --sample     Open the sample city
codecivitas mcp          Serve an agent over MCP (stdio)
codecivitas recipes [name [target]]                       List the agent recipes, or print one
codecivitas recipes install [folder] [--user] [--for <agent>] [--force]   Add them as skills

--port <n>      Port of the window (default 47800, or a free one if that is taken)
--no-browser    Do not open the browser; only print the address
--source <dir>  With a .model.json: the folder its paths start from, so the window shows the code
--no-aicb       Do not start AICB; wait for the model file an agent writes
--aicb <cmd>    The AICB executable (default: aicb from the PATH)
--aicb-shared   Share one AICB with your agent, so a solution is loaded once (sets AICB_SHARED=1 for AICB;
                an AICB without shared mode works alone, as before)
--new-window    A window of its own, even when one shows this solution already
--verbose       Also print the log of the server and of AICB, and the details of an unexpected error
-v, --version   Print the version
-h, --help      Print the help (also: codecivitas help)
```

Two options are left out of `--help` on purpose: `--view-dir <dir>` serves another built window (for working on
the window itself), and `--open <file>` is an older spelling of naming the file.

Under `mcp` only `--port`, `--no-browser` and `--view-dir` apply: the agent opens the window, and the agent's own
AICB entry analyses. An option that would do nothing there (`--aicb`, `--no-aicb`, `--aicb-shared`, `--verbose`,
`--new-window`, `--source`), or any AICB option beside `--sample`, is refused with exit code 2 instead of being ignored.

Environment: `CODECIVITAS_HOME` (default `~/.codecivitas`: models, city plans, bookmarks, notes, the sample, and in
`running/` which window shows which solution),
`CODECIVITAS_PORT`, `CODECIVITAS_NO_BROWSER=1`, `CODECIVITAS_AICB`.

Started without arguments by a program rather than in a terminal (no TTY), `codecivitas` serves MCP, so a host set up
with a bare `codecivitas` works too.

## Check the tours of a team

```sh
codecivitas tours check [solution|folder] [--model <file>] [--json | --github]
```

Reads every curated tour in `.codecivitas/tours` and prints one line per tour: OK, OUTDATED (a station names a symbol
the model no longer has), FORMAT, BROKEN or IGNORED. It ends with exit code 1 on any problem, so a team can run it in a
pull request. Without a model it checks the format only and says so. Translations written before their station's text
changed are named as "to check", without failing. A model without member data (an export without members) cannot
say whether a method is still there: such members are named "not checked", never outdated, and do not fail the check.
Tours are edited, reviewed and saved in the window (panel Tours); only a person marks a tour as reviewed.

- `--json` prints the same check as one JSON object (`"schema": "codecivitas.tours-check/0.1"`): `ok`, `folder`,
  `link`, `checked` (`symbols` or `format`), `model` or `noModel`, `tours` (each with `name`, `file`, `status` of `ok`,
  `outdated`, `format` or `broken`, `title`, `stations`, `problems`, `outdated`, `unchecked`, `staleTexts`, and
  `origin`, `author`, `draftedBy` when the file names them), `ignored` and `summary`; `model.members` says whether the
  model carries member data.
  Field names are stable and only grow; no field is `null`.
- `--github` prints the lines and then GitHub Actions annotations (`::error file=…,line=…::…`, a warning for a
  translation to check), on the line where the station starts; a tour that cannot play points to the line of its
  reason where the file tells (the broken JSON, the `schema`, the `stations`). Run it from the root of the repository:

```yaml
- run: npx codecivitas tours check --github --model path/to/solution.model.json
```

`tours` is a command word: to open a folder named `tours`, write `codecivitas ./tours`.

## Read a tour without CodeCivitas

```sh
codecivitas tours markdown [solution|folder|file.tour.json] [--tour <name>] [--model <file>] [--lang <tag>] [--output <file>]
```

Writes the curated tours of a solution (or the one named with `--tour`, or one tour file) as a Markdown document: each
station with its title, its text, what the city shows there in words, and the symbols it rests on with namespace, file
and line from the last analysis in the CodeCivitas home (or the model named with `--model`). Without an analysis the
symbols are listed as the tour names them. Files are named relative to the solution folder, never by an absolute path.
`--lang de` takes the texts in that language where the tour has them. The document goes to stdout; with
`--output docs/onboarding.md` it is written there, with links to the source files relative to it (when the file lies in
the solution's Git repository; elsewhere the files are named without links, so the document never spells the folders
above the repository). Exit code 1 when a
tour cannot be read (the others are still written) or there is none, 2 when the command cannot run.

```sh
codecivitas tours markdown --output docs/onboarding.md --pictures   # a picture of the city at each station
codecivitas tours pdf --tour onboarding                             # the tour as onboarding.pdf
```

Pictures and PDF are made by Chrome, Edge or Chromium as installed on your computer, without a window
(`--browser <path>` or `CODECIVITAS_BROWSER` names one). The city is drawn from the last analysis, as your window lays
it out; your CodeCivitas home is only read. `--map` takes the 2D map instead of the 3D city. A PDF names the source
files without linking them.

## Share the planned city

```sh
codecivitas zoning export [solution|folder]
```

Writes your zoning of a solution (the building form of each type and the ring of each district, as you set them in the
build mode or your agent suggested them) from the CodeCivitas home into `.codecivitas/zoning.json` beside the solution.
It names the solution by its file name only (`solutionName`, so two solutions in one folder do not take each other's)
and leaves out the solution's path, entries of types that are gone, any reason that names an absolute path and
anything a clone would not read; it sorts the entries, so the same zoning gives the same bytes, and it refuses a
zoning larger than a clone reads (16 MB). Commit the file: a clone then opens with the city planned,
as long as that user has no zoning of their own for the solution. What a user changes later stays in their home and
wins over the file; export again to share it. Exit code 1 when there is nothing to export or the file cannot be
written, 2 when no solution is found. `zoning` is a command word: to open a folder named `zoning`, write
`codecivitas ./zoning`.

## Share bookmarks with your team

```sh
codecivitas bookmarks export [solution|folder] [--name <bookmark>]...
```

Puts your bookmarks of a solution (the views you saved in the window with B) from the CodeCivitas home into
`.codecivitas/bookmarks.json` beside the solution: all of them, or only those named with `--name` (as often as you
like). What the file holds already stays; a bookmark of yours with the same name replaces it. It leaves out the
solution's path and the time of saving, and any bookmark whose name or IDs name an absolute path or that a clone would
not read; the same bookmarks give the same bytes. It does not write over a file it cannot read in full (a broken file,
or one with bookmarks of a newer CodeCivitas). Commit the file: whoever opens the solution then finds the bookmarks
under "Shared in the repository", read-only, beside their own; saving one under its name keeps a copy of their own. To
take one out, edit the file. Exit code 1 when there is nothing to export, a name is not one of yours, or the file
cannot be used or written; 2 when no solution is found. `bookmarks` is a command word: to open a folder named
`bookmarks`, write `codecivitas ./bookmarks`.

## Share the city without CodeCivitas

```sh
codecivitas city export [solution|folder|model.json] [--sample] [--output <file.html>]
```

Writes the city of the last analysis in the CodeCivitas home (or of the model file named, or the sample city) as one
HTML file that anyone can open in a browser, also straight from disk: no CodeCivitas, no server, no network. The city
stands as in your window (your city plan, zoning, layer direction and landscape come along; bookmarks stay in the
window) and the solution's own tours from `.codecivitas/tours` play in it. The file contains names from the code (projects, namespaces, types, members, files
relative to the solution) with the numbers, relations and verdicts of the analysis; it contains no source code and no
comments (documentation summaries, reasons of code notes, `<ai>` tag values, the responsibility and context stated for
a type, and attribute arguments are left out; the role, layer and domain the analysis gives a type stay). Your own
words go into the page as written: the reasons of your zoning and the texts of the tours.
Share it only with whoever may read these names and words. There is no size limit: a large solution makes a large
file (about 4 MB per thousand types, beside 3.7 MB for the page itself; a solution of 5,400 types gives 26 MB), and
above about 20 MB the command says so, as a browser takes a while to open it and mail or chat may refuse it. Before writing, every part is checked for paths of this computer;
one found writes nothing. Without `--output` the file is `<Solution>.city.html` here; a file that is not an earlier
export is never written over. Exit code 1 when there is no analysis, the export would name this computer or the file
cannot be written, 2 when the command cannot run. `city` is a command word: to open a folder named `city`, write
`codecivitas ./city`.

## From your editor into the city

```sh
codecivitas show src/Shop/Cart.cs:42
```

The running CodeCivitas whose solution holds the file flies to the type at that line and selects it (the innermost
type; a line outside every type selects the nearest type of the file; without a line, the file's first type). When no
window is open, it opens one with that selection (`--no-browser`: it prints the address instead). Your agent sees the
selection in `look`, with the file and line it came from.

Accepted forms: `path:line`, `path:line:column`, `path(line,column)`, `file:///…` URLs, or the line as a word of its own
(`codecivitas show Cart.cs 42`). Paths may be relative or absolute.

Exit codes: 0 shown · 1 not shown (the analysis does not know the file, it declares no type, or the city is not ready)
· 2 wrong call (no such file, no line number) · 3 no CodeCivitas runs for the file's solution · 4 the one that runs did
not answer.

**VS Code**: a task in `.vscode/tasks.json`

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "label": "Show in CodeCivitas",
      "type": "shell",
      "command": "codecivitas",
      "args": ["show", "${file}:${lineNumber}"],
      "presentation": { "reveal": "silent", "close": true },
      "problemMatcher": []
    }
  ]
}
```

and a key in `keybindings.json`:

```json
{ "key": "ctrl+alt+c", "command": "workbench.action.tasks.runTask", "args": "Show in CodeCivitas" }
```

**Visual Studio**: Tools › External Tools › Add, with Title `Show in CodeCivitas`, Command the path `where codecivitas`
prints (e.g. `%APPDATA%\npm\codecivitas.cmd`), Arguments `show "$(ItemPath)" $(CurLine)`, Initial directory
`$(SolutionDir)`, Use Output window on. Then bind a key under Tools › Options › Environment › Keyboard to
`Tools.ExternalCommandN` (N = its place in the list).

**Rider**: Settings › Tools › External Tools, Program `codecivitas`, Arguments `show "$FilePath$:$LineNumber$"`.

## Formats

The model, tours, scenes and proposals are open, documented formats with JSON Schemas: anyone may write a provider
for another language or read the files in another tool. See
[Formats and interfaces](https://github.com/gregordadera/CodeCivitas/blob/main/docs/formats.md), and for writing a
provider [the guide beside the schemas](https://github.com/gregordadera/CodeCivitas/blob/main/schema/README.md).

## Check a file of the formats

```sh
codecivitas validate <file>... [--strict] [--json] [--model <file>] [--result <file>]
```

Checks model, scene, tour and proposal files (and `.codecivitas/zoning.json`, `.codecivitas/bookmarks.json`) against
their schema and against the rules a schema cannot express: unique IDs, references that lead somewhere, lines inside
their files, counts and parts that match the file, analyses that do not contradict the structure. It is made for
authors of providers and for CI; it needs no window, no AICB and no network.

Each finding has a level (`error`, `warning`, `info`), a code, the place in the file, and what was expected and found.
`--strict` lets warnings fail too. `--json` writes one JSON object for a program. `--model` names the model a scene,
tour or proposal speaks about, so that its symbols are looked up. `--result` names the saved answer of the
`export_model` call that wrote a model, and compares the two. The format of a file is taken from its `schema` field.
Exit code 1 when a file has errors (with `--strict`: or warnings), 2 when the call lacks something, else 0.
`validate` is a command word: to open a folder named `validate`, write `codecivitas ./validate`.

## Troubleshooting

Something does not start, the city stays empty, or your agent does not see CodeCivitas? The
[troubleshooting guide](https://github.com/gregordadera/CodeCivitas/blob/main/docs/troubleshooting.md) goes through
the usual causes and what helps. `--verbose` prints the details of a start.

## Requirements

- Node.js 24 or later.
- For your own solutions: AICB 0.5.600.1 or later (`dotnet tool update -g aicb-roslyn-mcp` updates it) and the .NET
  SDK your solution builds with.
- For TypeScript and JavaScript: EcmaScope 0.1 or later (`npm install -g ecmascope`).

## Security

The window listens on the loopback interface only (127.0.0.1 and ::1). Every start makes a new random token; the
window's WebSocket needs it, and the server checks Host and Origin. The token is never written to disk; the browser is
started with a link that works once, for two minutes, and so is a second start. The window takes the token out of its
address at once and keeps it in its tab only, so it is neither in the address bar nor in the browser history, and a
reload of the tab still works. Source files are served only from the solution's
folder. The page makes no requests to the internet. The optional voice of tours is your browser's speech; some
browsers offer voices their vendor computes online. Unless you choose one in Settings (Tour sound), CodeCivitas takes a
voice of this computer where there is one.
CodeCivitas changes a source file only when you edit it in the window and save it; your agent cannot change code
through CodeCivitas.

## License

Apache-2.0. The package bundles third-party software under MIT and similar licenses; see `NOTICE` and the
`THIRD_PARTY_LICENSES.txt` files in `dist/` and `dist/window/`. AICB is a separate product under its own license
and is not part of this package.

Source and documentation: https://github.com/gregordadera/CodeCivitas

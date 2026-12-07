# ColorMixer.SelectionLab

A small C# / .NET solution to try CodeCivitas on: a console app that mixes two RGB colors. It is ready to open: AICB is
set up for your agent, the city is planned (layers, business areas and the buildings of every district), and a short
tour explains the code.

## What is in it

Five projects, one per layer, about 700 lines of C#:

| Project | Layer | Business area | What it holds |
|---|---|---|---|
| `ColorMixer.SelectionLab.Contracts` | Contracts | Color mixing | Requests, results, presets and the interfaces the others share |
| `ColorMixer.SelectionLab.Core` | Domain | Color mixing | The color math: blending, clamping, brightness |
| `ColorMixer.SelectionLab.Application` | Application | Color mixing | Use cases (mix a color, load and save a preset) and their services |
| `ColorMixer.SelectionLab.Infrastructure` | Infrastructure | Presets and history | Presets and the mix history, kept in memory |
| `ColorMixer.SelectionLab.ConsoleApp` | Presentation | Demo | Wires everything by hand and runs four scenarios |

Run it with the .NET SDK 8 or later:

    dotnet run --project ColorMixer.SelectionLab.ConsoleApp

## Open it in CodeCivitas

You need [Node.js](https://nodejs.org) 24 or later and AICB (`dotnet tool install -g aicb-roslyn-mcp`; AICB itself
needs the .NET 10 SDK). In this folder:

    npx codecivitas

The window shows each project as a city of its own. Press `4` for the lens Layers and `Shift+1` for the lens Domain:
both come from the plan in `ColorMixer.SelectionLab.aicb.json`, not from guesses. The panel Tours offers **How a
color is mixed**, eight stations from `Program` through the use case and the color math to the business areas.

The buildings are planned too: `.codecivitas/zoning.json` gives each type its building form and each district its
place in its city (core, middle or edge), each with a short reason you see on the building's card. CodeCivitas follows
it as long as you have no zoning of your own for this solution. Change a building in the build mode (`B`) and your
own zoning, kept on your machine, takes over; the file stays as it is. `npx codecivitas zoning export` writes your
zoning into the file, for a pull request.

## With your agent

AICB is already registered for **Claude Code** (`.mcp.json`), **Codex** (`.codex/config.toml`) and **OpenCode**
(`opencode.json`), and its skill `aicb-csharp-context` lies in `.claude/skills` and `.agents/skills`. Start your agent in
this folder and approve the project's MCP server when it asks. Codex reads `.codex/config.toml` only in a project it
trusts: open Codex here once and trust the folder.

To let the agent steer the window too, add CodeCivitas the same way as for your own projects:

| Agent | Set up with |
|---|---|
| Claude Code | `claude mcp add codecivitas -- npx -y codecivitas mcp` |
| Codex | `codex mcp add codecivitas -- npx -y codecivitas mcp` |
| OpenCode | in `opencode.json`: `"codecivitas": { "type": "local", "command": ["npx", "-y", "codecivitas", "mcp"] }` under `"mcp"` |

On Windows, put `cmd /c` in front of `npx`. Then ask, for example, "Show me around" or "What breaks if I change
`IColorMixerService`?".

## What was prepared, and by what

- `.mcp.json`, `.codex/config.toml`, `opencode.json` and the two `SKILL.md` files were written by `aicb init`.
  `aicb skills sync` brings the skill up to date for your AICB version.
- `ColorMixer.SelectionLab.aicb.json` holds the layer rules and the domain map. CodeCivitas had AICB write it when
  the layers and business areas were set in the window (build mode, card of each city). AICB reads it on every
  analysis, so the window, AICB and every agent see the same plan. Change it in the window, and commit it like any
  other file of the solution.
- `.codecivitas/zoning.json` is the zoning: an agent (Claude) planned the city the way **Have the city planned** in the
  window asks it to (`codecivitas_survey`, then `codecivitas_zone`), and `codecivitas zoning export` wrote it without
  the paths of that machine.
- `.codecivitas/bookmarks.json` shares two bookmarks with everyone who opens the example: the layers of the solution,
  and the use case that mixes a color with its neighbours. They appear in the panel Places under "Shared in the
  repository"; `npx codecivitas bookmarks export` puts your own there.
- `.codecivitas/tours/how-a-color-is-mixed.tour.json` is the tour. `npx codecivitas tours check` checks it against
  the code.

- `.claude/settings.json` and `.claude/hooks/` were written by `aicb init --trace --hooks claude-code`, for Claude Code
  only:
  - the **symbol guard** refuses a text search for a C# symbol (Grep and the like) and sends the agent to AICB's tools
    instead;
  - the **skill sync** keeps the skill in step with your AICB on each start;
  - the **trace hook** writes the agent's own tool calls (Read, Edit, Bash …, never file contents or command
    arguments) for the timeline in the panel Agent.

  The trace hook writes only where the `aicb` entry names a folder in `AICB_FOOTPRINT_DIR`. A clone names none, so it
  writes nothing until you set that variable: the panel Agent shows the exact line for your machine under Footprints,
  "Set up another agent".

For Codex, `aicb init --hooks codex` installs the guard as well. It writes the path of your folder, so `.gitignore` keeps
that part out of the repository.

## License

The files written by `aicb init` (`.mcp.json`, `.codex/config.toml`, `opencode.json`, the `aicb-csharp-context`
skill, `.claude/settings.json` and the scripts in `.claude/hooks/`) come from AICB and fall under its license; the rest of this example is under the Apache License 2.0 like
CodeCivitas.

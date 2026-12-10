# Troubleshooting

Something does not work as expected? Look for what you see below. Each entry says what it means and what helps.

If nothing here fits, see [Still stuck?](#still-stuck) at the end.

**Contents**

- [Starting CodeCivitas](#starting-codecivitas)
- [Opening your solution](#opening-your-solution)
- [The window](#the-window)
- [Your agent](#your-agent)
- [Still stuck?](#still-stuck)

---

## Starting CodeCivitas

### `npx codecivitas` fails at once, or complains about the Node.js version

CodeCivitas needs **Node.js 24 or later**. Check with:

```sh
node --version
```

Install a current version from [nodejs.org](https://nodejs.org) and open a new terminal.

### "Port 47800 is in use"

Another program, or another CodeCivitas, uses the port. Leave out `--port` and CodeCivitas takes a free one, or
choose one yourself:

```sh
npx codecivitas --port 48000
```

### "CodeCivitas is already showing this solution"

Only one CodeCivitas runs per solution. A second start brings up the window that is already open (yours or your
agent's) and ends. That is on purpose: it saves a second analysis. Use `--new-window` for a window of its own anyway.

A CodeCivitas that crashed or was killed does not stand in the way: the next start notices and takes over.

### "Cannot write … (EACCES / EPERM / ENOSPC)"

CodeCivitas keeps its files (the sample city, analyses, city plans, notes) in `~/.codecivitas`. If it may not write
there, or the disk is full, point it to another folder:

```sh
# Windows (PowerShell)
$env:CODECIVITAS_HOME = "D:\codecivitas"
# macOS, Linux
export CODECIVITAS_HOME=~/somewhere/codecivitas
```

### "CodeCivitas stopped after an unexpected error"

Start it again. If it happens again, start it with `--verbose` to see the details, and please
[report it](#still-stuck).

---

## Opening your solution

### "No .sln, .slnx or .slnf in this folder"

CodeCivitas looks in the current folder and one level down. Name the solution instead:

```sh
npx codecivitas path/to/App.sln
```

A project file (`.csproj`) is not enough: open the solution that contains it. To look around without a solution of
your own, use `npx codecivitas --sample`.

### "AICB was not found"

CodeCivitas reads C# / .NET code through **AICB**, a separate .NET tool. Install it once:

```sh
dotnet tool install -g aicb-roslyn-mcp
```

Then **open a new terminal**, so that it is on the PATH. If `dotnet` itself is unknown, install the
[.NET SDK](https://dotnet.microsoft.com/download) first.

### AICB is too old, or the window says a tool is missing

CodeCivitas needs **AICB 0.5.600.1 or later**. Check and update:

```sh
aicb --version
dotnet tool update -g aicb-roslyn-mcp
```

### "AICB found no .NET SDK" or "A .NET workload … is not installed"

AICB loads your solution with the .NET SDK, like a build does. Install the SDK your solution builds with (see its
`global.json`, if it has one). For a missing workload (for example MAUI or WebAssembly), run in the solution's folder:

```sh
dotnet workload restore
```

Projects AICB could not load are missing from the city until then.

### The window reports errors "from an out-of-date restore"

The packages on disk do not match the project files anymore. These are most likely not errors in your code. Run
`dotnet restore` in the solution's folder; the city updates by itself.

### The first analysis of a large solution takes long

The first analysis reads the whole solution and can take a few minutes for a large one. You see its progress on the
building land. The next start shows the last city at once and brings it up to date in the background.

For a very large solution, open only a part of it with a **solution filter** (`.slnf`, as Visual Studio saves it):

```sh
npx codecivitas Backend.slnf
```

### "The new analysis failed; the window keeps the last one"

The window goes on showing the last city that worked. The line says why the new analysis failed. Fix that (often one
of the points above) and save a file or start again.

---

## The window

### "This CodeCivitas window belongs to an earlier session" or "This link … works only once"

Every start of CodeCivitas makes a new secret address, and the link that opens the browser works once, for a few
minutes. A tab from an earlier start, or a link used before, does not work anymore. The window keeps its secret in its
own tab, not in the address bar: `http://localhost:47800/` typed into a new tab is such an incomplete address (a
duplicated tab keeps the secret). Close the tab and use the window of the current start. Or start `npx codecivitas`
again (it brings up the right window), or ask your agent for the current address.

### A flat map instead of the 3D city

The 3D city needs WebGL 2 with a graphics card. Without it CodeCivitas shows a flat map, and the badge on it says
why. What helps:

- Turn on hardware acceleration in your browser (in Chrome and Edge: Settings → System → "Use graphics acceleration
  when available"), then restart the browser.
- Update the graphics driver.
- In a virtual machine or over Remote Desktop there is often no graphics card: the map is then the best view.

Settings → View in the window shows the reason and lets you choose the map or the city.

### Cars and people do not move, the first flight shows still pictures

Motion is on by default. Nothing moves when Settings → Motion is "Off", or "Like the system" while your system asks
for **less motion**: then flights become short cross-fades. Systems often ask for it without anyone noticing
(performance settings, Remote Desktop). The window says once what that means: "Motion is on" (it moves anyway, and
offers to follow the system) or, with "Like the system", "Motion is off".

- **In CodeCivitas:** Settings → Motion → "On". Cars drive, people walk and the camera flies, whatever the system
  says. Press `I` to see the first flight again.
- **Or in the system**, for all applications (this counts with "Like the system"):
  - **Windows 10:** Settings → Ease of Access → Display → "Show animations in Windows" (shortcut: Windows key + U).
  - **Windows 11:** Settings → Accessibility → Visual effects → "Animation effects".
  - **macOS:** System Settings → Accessibility → Display → turn off "Reduce motion".
  - **Linux (GNOME):** Settings → Accessibility → "Animations".

Both take effect at once, without a reload.

Even with motion on, cars and people stand still where they would be too small for their movement to be seen (far
away, or on the map from above), and they are hidden while a lens darkens the city.

### The city is empty or misses projects

See [Opening your solution](#opening-your-solution): projects that AICB could not load (missing SDK or workload) are
left out. The status line of the window names the analyser's notes.

---

## Your agent

### The agent does not see CodeCivitas

- Check that it is set up: see [Connect your agent](https://www.npmjs.com/package/codecivitas#connect-an-agent).
  `npx codecivitas --help` prints the exact lines for your system.
- **Windows:** agents start programs without a shell, so `npx` alone is not found. Put `cmd /c` in front:
  `claude mcp add codecivitas -- cmd /c npx -y codecivitas mcp`.
- Restart the agent after adding it. In Claude Code, `/mcp` shows whether the server runs.

### Codex gives up when starting CodeCivitas or during a large export

The first start through `npx` downloads the package, and Codex waits only 10 seconds for a server to start and 60
seconds for a call. Give it more time in `~/.codex/config.toml`:

```toml
[mcp_servers.codecivitas]
startup_timeout_sec = 60

[mcp_servers.aicb]
tool_timeout_sec = 600
```

### OpenCode stops a tour after a while

A `timeout` in an OpenCode MCP entry limits every call, and a tour waits up to 50 seconds for you. Leave `timeout` out
of the CodeCivitas entry, or set it to `60000` or more.

### The panel Agent shows no footprints or no timeline

The panel Agent says in one line what is missing and what would bring it. In short:

- **Footprints** (what the agent has just read lights up): the agent's AICB entry needs the variable
  `AICB_FOOTPRINT_DIR`. The panel shows the exact line under Footprints, "Set up another agent".
- **Timeline of AICB calls:** needs AICB 0.5.600.1 or later.
- **The agent's own tools** (Read, Edit, Bash …, Claude Code only): run `aicb init --trace` in the project folder, then
  restart Claude Code.

After changing an agent's settings, restart the agent.

---

## Still stuck?

Please open an [issue](https://github.com/gregordadera/CodeCivitas/issues/new/choose). It helps a lot to include:

- the versions: `npx codecivitas --version`, `aicb --version`, `node --version`, and your operating system;
- what you did, what you expected and what happened;
- the output of the start with `--verbose` (look through it first: it may contain paths of your machine).

### Let your agent write the report

The skill [`codecivitas-issue`](../skills/codecivitas-issue/SKILL.md) turns a problem or an idea into such an issue
with your agent: it checks this guide first, collects the versions, looks for an existing issue, and writes a draft
without your code, names, paths or secrets. You see the whole draft, and it creates the issue (with GitHub's `gh`
tool, under your account) only after your yes. Install it once for all your projects:

```sh
# Claude Code
mkdir -p ~/.claude/skills/codecivitas-issue
curl -fsSL https://raw.githubusercontent.com/gregordadera/CodeCivitas/main/skills/codecivitas-issue/SKILL.md -o ~/.claude/skills/codecivitas-issue/SKILL.md
# Codex and OpenCode
mkdir -p ~/.agents/skills/codecivitas-issue
curl -fsSL https://raw.githubusercontent.com/gregordadera/CodeCivitas/main/skills/codecivitas-issue/SKILL.md -o ~/.agents/skills/codecivitas-issue/SKILL.md
```

In PowerShell on Windows:

```powershell
$url = "https://raw.githubusercontent.com/gregordadera/CodeCivitas/main/skills/codecivitas-issue/SKILL.md"
foreach ($dir in "$HOME\.claude\skills\codecivitas-issue", "$HOME\.agents\skills\codecivitas-issue") {
  New-Item -ItemType Directory -Force $dir | Out-Null
  Invoke-WebRequest $url -OutFile "$dir\SKILL.md"
}
```

Then ask your agent, for example: "Report this CodeCivitas problem as an issue."

Questions are welcome in [Discussions](https://github.com/gregordadera/CodeCivitas/discussions). Security problems
are reported privately: see [SECURITY.md](../SECURITY.md).

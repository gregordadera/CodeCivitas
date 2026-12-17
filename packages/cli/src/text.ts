/**
 * What the command says: the help, the lines that connect an agent, and the messages for what can go wrong. Pure, so
 * tests read them as the user does.
 */

import { AICB_AGENT_TOOLS, AICB_INSTALL, AICB_TOOL, AICB_UPDATE } from "@codecivitas/core";

/** The AICB package on NuGet (a .NET tool), installed and updated with `dotnet tool`; the window's start check says the same. */
export { AICB_AGENT_TOOLS, AICB_INSTALL, AICB_TOOL, AICB_UPDATE };
export const REPOSITORY = "https://github.com/gregordadera/CodeCivitas";

export interface Invocation {
  /** `process.platform`: on Windows the hosts start `npx` through `cmd /c`. */
  platform: string;
  /** Run through `npx` (not installed): the agent lines then use `npx -y codecivitas` too. */
  viaNpx: boolean;
}

/** The command an MCP host runs to start CodeCivitas, as words. */
export function serverCommand(how: Invocation): string[] {
  const base = how.viaNpx ? ["npx", "-y", "codecivitas", "mcp"] : ["codecivitas", "mcp"];
  // Hosts on Windows spawn without a shell, and `npx` (and a global install) are .cmd shims there.
  return how.platform === "win32" ? ["cmd", "/c", ...base] : base;
}

export interface AgentLine {
  agent: string;
  line: string;
}

/** One line per agent to copy, set up the same way: the host starts `codecivitas mcp` itself. */
export function agentLines(how: Invocation): AgentLine[] {
  const words = serverCommand(how);
  const shell = words.join(" ");
  const json = JSON.stringify(words).replace(/","/g, '", "');
  return [
    { agent: "Claude Code", line: `claude mcp add codecivitas -- ${shell}` },
    { agent: "Codex", line: `codex mcp add codecivitas -- ${shell}` },
    { agent: "OpenCode", line: `opencode.json: "mcp": { "codecivitas": { "type": "local", "command": ${json} } }` },
  ];
}

/**
 * What the agent lines need beside them, for all three agents: AICB as a second server with its
 * export tools; for Codex, which hands an MCP server only a few variables of the shell, the variable in the entry,
 * time for a first npx start (10 s by default) and a large export (60 s by default); for OpenCode, whose `timeout`
 * limits every call, room for a tour that waits for the user (up to 50 s). No word about leave for export_model: every
 * AICB on NuGet that has the tool lists it as not destructive, so Codex calls it without asking.
 */
export function agentNotes(): string[] {
  return [
    "  For a solution add AICB as a second MCP server, with its export tools (Claude Code: -e in place of --env):",
    `    codex mcp add aicb --env ${AICB_AGENT_TOOLS} -- aicb mcp`,
    "  Codex: in ~/.codex/config.toml set startup_timeout_sec = 60 for codecivitas (a slow first npx start), for aicb",
    "  tool_timeout_sec = 600 (the export of a large solution).",
    "  OpenCode: leave out timeout, or set it to 60000 or more (a tour waits for you).",
  ];
}

export function helpText(version: string, how: Invocation): string {
  const agents = agentLines(how).map((a) => `  ${a.agent.padEnd(14)}${a.line}`);
  return [
    `CodeCivitas ${version}: your code as a 3D city, from a C# solution or an open-format model, such as one of TypeScript.`,
    "",
    "Usage",
    "  codecivitas [solution]   Open a .sln, .slnx, .slnf (solution filter) or .model.json in the window.",
    "                           Without one: the solution in this folder (or one level down).",
    "  codecivitas --sample     Open the sample city. Needs no AICB and no .NET.",
    "  codecivitas mcp          Serve an agent over MCP (stdio); the agent opens the window.",
    "  codecivitas tours check [solution] [--model <file>] [--json | --github]",
    "                           Check the curated tours in .codecivitas/tours: format, and outdated stations against",
    "                           the last analysis; exit code 1 on any problem. --json or --github for CI. Folder: ./tours",
    "  codecivitas tours markdown [solution|file] [--tour <name>] [--output <file>]  The tours as a Markdown document;",
    "                           --pictures: a picture of the city per station. codecivitas tours pdf [solution|file]: a PDF.",
    "  codecivitas zoning export [solution]  Your zoning into .codecivitas/zoning.json: a clone opens it planned.",
    "  codecivitas bookmarks export [solution] [--name <bookmark>]  Your bookmarks into .codecivitas/bookmarks.json.",
    "  codecivitas city export [solution] [--sample] [--output <file>]  One HTML file to share: no code, its names.",
    "                           The page also holds your zoning reasons and the texts of the tours.",
    "  codecivitas show <file>[:line]  From your editor into the city: the running window flies to the type there.",
    "  codecivitas validate <file>... [--strict] [--json] [--model <file>] [--result <file>]  Check model, scene, tour",
    "                           and proposal files against the public formats (providers, CI); exit code 1 on errors.",
    "  codecivitas recipes [name [target]] | codecivitas recipes install [folder] [--user] [--for <agent>] [--force]",
    "                           Ways for an agent (show me around, what breaks, can it go); install: as skills.",
    "",
    "Options",
    "  --port <n>      Port of the window (default 47800, or a free one if that is taken)",
    "  --no-browser    Do not open the browser; only print the address",
    "  --source <dir>  With a .model.json: the folder of its code, for the window and for city export (its tours, zoning)",
    "  --no-aicb       Do not start AICB; wait for the model file an agent writes",
    "  --aicb <cmd>    The AICB executable (default: aicb from the PATH; or CODECIVITAS_AICB)",
    "  --aicb-shared   Share one AICB with your agent, a solution loaded once (sets AICB_SHARED=1 for AICB)",
    "  --new-window    A window of its own, even when one shows this solution already",
    "  --verbose       Also print the log of the server and of AICB, and the details of an unexpected error",
    "  -v, --version   Print the version",
    "  -h, --help      Print this help (also: codecivitas help)",
    "",
    "Connect an agent (it then starts CodeCivitas by itself):",
    ...agents,
    ...agentNotes(),
    `Reading a .NET solution needs AICB, a separate .NET tool: ${AICB_INSTALL}`,
    `More: ${REPOSITORY}`,
  ].join("\n");
}

/** The short pointer to the agent lines, printed once the window is open. */
export function agentHint(): string {
  return "Explore it with an agent (Claude Code, Codex, OpenCode): codecivitas --help shows the line to add.";
}

export function noSolutionText(models: string[]): string {
  const lines = [
    "No .sln, .slnx or .slnf in this folder (or one level down).",
    "  Name one:              codecivitas path/to/App.sln",
  ];
  if (models.length > 0) lines.push(`  Or open the model:     codecivitas ${quote(models[0]!)}`);
  lines.push("  Or try the sample:     codecivitas --sample", "  All options:           codecivitas --help");
  return lines.join("\n");
}

export function manySolutionsText(paths: string[]): string {
  const shown = paths.slice(0, 12);
  return [
    `${paths.length} solutions found here. Name the one to open, for example:`,
    ...shown.map((p) => `  codecivitas ${quote(p)}`),
    ...(paths.length > shown.length ? [`  … and ${paths.length - shown.length} more`] : []),
  ].join("\n");
}

/** Solution filters beside the solution opened: the whole is opened, the filters are named. */
export function filtersBesideText(shown: string, filters: string[]): string {
  const first = filters.slice(0, 3).map(quote).join(", ");
  const more = filters.length > 3 ? ` and ${filters.length - 3} more` : "";
  const what = filters.length === 1 ? "a solution filter" : `${filters.length} solution filters`;
  return `Opening the whole of ${quote(shown)}; beside it lies ${what} (${first}${more}). To open only its projects: codecivitas ${quote(filters[0]!)}`;
}

export function notFoundText(target: string): string {
  return `Not found: ${target}`;
}

export function noSourceFolderText(source: string): string {
  return `--source takes the folder the paths of the model are relative to; there is no folder ${source}.`;
}

/** A second start named a source folder that the window running already does not use (`claimWindow`). */
export function otherSourceText(source: string, again: string): string {
  return [`  That window was started without the source folder ${source}. End it and start again, or start a window of its own:`, `  ${again}`].join("\n");
}

export function unsupportedText(target: string, kind: "project" | "other"): string {
  if (kind === "project") return `${target} is a project. Open the solution (.sln or .slnx) that contains it.`;
  return `CodeCivitas opens a .sln, .slnx, .slnf or .model.json, not ${target}.`;
}

export function aicbMissingText(command: string, isDefault: boolean): string {
  return [
    isDefault ? "AICB was not found on the PATH." : `AICB was not found: ${command}`,
    "CodeCivitas reads a .NET solution through AICB, a separate .NET tool. Install it with:",
    `  ${AICB_INSTALL}`,
    "  (then open a new terminal, so the PATH knows it)",
    "Or try the sample city without it:  codecivitas --sample",
  ].join("\n");
}

/**
 * The line under the start that names AICB: its version and, in shared mode, that it is shared
 * and which process holds the analysis; asked for shared mode but working alone, that too.
 */
export function aicbStartedText(version: string, process: { shared?: true; sharedAsked?: true; pid?: number } | null | undefined): string {
  const v = `AICB ${version.split("+")[0]}`;
  if (process?.shared) return `${v} · shared${process.pid !== undefined ? ` (server process ${process.pid})` : ""}`;
  if (process?.sharedAsked) return `${v} · not shared: this AICB works alone (an AICB without shared mode, or its shared server runs another version)`;
  return v;
}

/**
 * What to say when CodeCivitas cannot write a file of its own (its home, or the model file beside it): the folder and
 * the way out, instead of Node's stack trace or a sentence about ports. Null for every other error.
 */
export function cannotWriteText(error: { code?: string | undefined; path?: string | undefined; syscall?: string | undefined }): string | null {
  if (error.syscall === "listen") return null;
  if (!["EACCES", "EPERM", "EROFS", "ENOSPC"].includes(error.code ?? "")) return null;
  const what = error.code === "ENOSPC" ? "The disk is full" : "CodeCivitas may not write there";
  return [
    `Cannot write ${error.path ?? "a file CodeCivitas keeps"} (${error.code}). ${what}.`,
    "  CodeCivitas keeps its files (the sample city, analyses, plans) in its home folder.",
    "  Set CODECIVITAS_HOME to a folder you may write, and start again.",
  ].join("\n");
}

export function portTakenText(port: number): string {
  return [`Port ${port} is in use (another CodeCivitas, or another program).`, "  Choose another with --port <n>, or leave out --port to take a free one."].join("\n");
}

// --- one CodeCivitas per solution (`lock.ts`) --------------------------------------------------------

/** What a start shows: a solution, a model file, or the sample city. */
export type ShownKind = "solution" | "model" | "sample";

function thing(kind: ShownKind): string {
  return kind === "solution" ? "this solution" : kind === "model" ? "this model" : "the sample city";
}

export interface HolderInfo {
  role: "window" | "agent";
  port: number;
  pid: number;
}

/**
 * A second start found the CodeCivitas that shows the same file and had it bring up its window. `again` is the command
 * that starts a window of its own anyway.
 */
export function alreadyShownText(kind: ShownKind, holder: HolderInfo, answer: { opened: boolean; launchUrl?: string }, again: string): string {
  const who = holder.role === "agent" ? "Your agent's CodeCivitas" : "CodeCivitas";
  const lines = [`${who} is already showing ${thing(kind)}: http://localhost:${holder.port}`];
  if (answer.opened) lines.push("  Opened its window in your browser.");
  else if (answer.launchUrl) lines.push(`  Open it with: ${answer.launchUrl}  (works once, within two minutes)`);
  else if (holder.role === "window") lines.push("  Its full address (with the token) is the Window line in the terminal where it runs.");
  else lines.push("  Your agent has its full address: codecivitas_open returns it.");
  if (holder.role === "window") lines.push(`  It runs as process ${holder.pid}; Ctrl+C in its terminal ends it.`);
  else if (kind === "solution") lines.push("  It shows what the agent analyses. A window of its own, which AICB keeps up to date:", `  ${again}`);
  else lines.push("  It ends with the agent's session.");
  return lines.join("\n");
}

export function waitingForStartText(kind: ShownKind): string {
  return `Another CodeCivitas is starting for ${thing(kind)}; waiting for its window …`;
}

export function stuckStartText(kind: ShownKind, pid: number, seconds: number, again: string): string {
  return [
    `Another CodeCivitas (process ${pid}) is starting for ${thing(kind)} and is not ready after ${seconds} s.`,
    "  Wait for it and start again, end it, or start a window of its own:",
    `  ${again}`,
  ].join("\n");
}

export function slowAnswerText(kind: ShownKind, pid: number): string {
  return `The CodeCivitas that shows ${thing(kind)} (process ${pid}) has not answered yet; waiting a moment …`;
}

export function silentHolderText(kind: ShownKind, pid: number): string {
  return `The CodeCivitas that showed ${thing(kind)} (process ${pid}) does not answer; starting a new one.`;
}

/**
 * The city is empty, or has no buildings: what may be the cause. Null when it has both. `warnings` are what the
 * analyser noted (`ModelStatus.warnings`), at most three of them shown.
 */
export function emptyCityText(kind: "solution" | "model", counts: { projects: number; types: number }, warnings: readonly string[] = []): string | null {
  let first: string;
  if (counts.projects === 0) {
    first = kind === "solution" ? "The solution has no projects (or none could be loaded): the city is empty." : "The model has no projects: the city is empty.";
  } else if (counts.types === 0) {
    const projects = counts.projects === 1 ? "The project holds" : `The ${counts.projects} projects hold`;
    first = kind === "solution" ? `${projects} no types (or none could be analysed): the city has no buildings.` : "The model has no types: the city has no buildings.";
  } else return null;
  const lines = [first];
  const shown = warnings.slice(0, 3);
  for (const w of shown) lines.push(`  AICB: ${w}`);
  if (warnings.length > shown.length) lines.push(`  … and ${warnings.length - shown.length} more notes`);
  if (kind === "solution" && shown.length === 0) {
    lines.push("  Check that the solution lists its projects and that they build (dotnet build); --verbose shows what AICB says.");
  }
  return lines.join("\n");
}

/** Quotes a path for the shell when it holds spaces. */
export function quote(path: string): string {
  return /[\s"'&|;<>()$`]/.test(path) ? `"${path.replace(/"/g, '\\"')}"` : path;
}

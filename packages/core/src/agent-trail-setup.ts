/**
 * Where the agent's trail is written, and who sets it up. AICB writes footprint lines into the
 * folder its environment variable `AICB_FOOTPRINT_DIR` names. CodeCivitas reads one folder per solution under its home
 * (`<home>/trails/<name>-<hash>`, named like the model files and the zoning of the solution).
 *
 * - Way 2 (CodeCivitas starts AICB): the provider sets the variable for the AICB it starts. Its calls (tours, cards)
 *   are written with the client "codecivitas".
 * - Way 1 (the agent runs its own AICB): the user adds the variable to the agent's MCP entry for AICB, once.
 *
 * Pure: the caller passes the home, the platform and the 10-hex hash of the solution path the server already uses
 * for its other files. Without a home the texts use "~/.codecivitas", so a guide shows no path of this machine.
 */

import { AICB_AGENT_TOOLS } from "./start-check.js";

/** The variable AICB reads. */
export const TRAIL_ENV_VARIABLE = "AICB_FOOTPRINT_DIR";

/** The folder under the home that holds the trail folders. */
export const TRAIL_HOME_FOLDER = "trails";

/** The home as a guide writes it. */
export const TRAIL_HOME_PLACEHOLDER = "~/.codecivitas";

/** The name of a solution's trail folder: `<solution name>-<hash>`, as the server names models and zoning. */
export function trailFolderName(solutionPath: string, hash: string): string {
  const base = solutionPath.replace(/[\\/]+$/, "").replace(/^.*[\\/]/, "");
  const name = base.replace(/\.(sln[xf]?|model\.json|json)$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");
  return `${name || "solution"}-${hash}`;
}

export interface TrailSetupInput {
  /** 2: CodeCivitas starts AICB (`provider`); 1: the agent runs its own (`agent`). */
  way: "provider" | "agent";
  solutionPath: string;
  /** The hash of the solution path the server uses for its files (10 hex digits). */
  hash: string;
  /** The CodeCivitas home; absent: `TRAIL_HOME_PLACEHOLDER` (for a guide). */
  home?: string;
  /** `process.platform` of the machine the folder is on; decides the path separator. Default: "/". */
  platform?: string;
}

/** Which place a snippet goes to, for a window that says it in the user's language. */
export type TrailSetupPlace = "claude-json" | "claude-command" | "claude-trace" | "codex-toml" | "codex-command" | "opencode-json";

/**
 * The AICB the trace hook needs: the first release that writes event files (0.5.600.1), and the same in words. One
 * place, so the guide and the window change together.
 */
export const TRAIL_TRACE_SINCE = "0.5.600.1";
export const TRAIL_TRACE_AICB = `${TRAIL_TRACE_SINCE} or later`;

/** The command that installs AICB's trace hook for Claude Code (the agent's own tools in the timeline). */
export const TRAIL_TRACE_COMMAND = "aicb init --trace";

/** A ready snippet for one agent's MCP configuration. */
export interface TrailSetupSnippet {
  agent: "Claude Code" | "Codex" | "OpenCode";
  /** Where it goes, in English. */
  file: string;
  /** The same place as a key (additive): the window words it in its own language and falls back to `file`. */
  place?: TrailSetupPlace;
  text: string;
}

export interface TrailSetup {
  variable: typeof TRAIL_ENV_VARIABLE;
  /** The folder, also the variable's value. */
  folder: string;
  /** Who sets the variable: the provider (way 2) or the user in the agent's configuration (way 1). */
  setBy: "provider" | "user";
  /** For a provider: what to add to the environment of the AICB it starts. */
  env: Record<string, string>;
  /** The guide in plain sentences (English). */
  steps: string[];
  /** Way 1: snippets for the agents' MCP entries for AICB. */
  snippets: TrailSetupSnippet[];
}

export function trailFolder(input: Pick<TrailSetupInput, "solutionPath" | "hash" | "home" | "platform">): string {
  const sep = input.platform === "win32" && input.home !== undefined ? "\\" : "/";
  const home = (input.home ?? TRAIL_HOME_PLACEHOLDER).replace(/[\\/]+$/, "");
  return [home, TRAIL_HOME_FOLDER, trailFolderName(input.solutionPath, input.hash)].join(sep);
}

export function trailSetup(input: TrailSetupInput): TrailSetup {
  const folder = trailFolder(input);
  const env = { [TRAIL_ENV_VARIABLE]: folder };
  if (input.way === "provider") {
    return {
      variable: TRAIL_ENV_VARIABLE,
      folder,
      setBy: "provider",
      env,
      steps: [
        `CodeCivitas starts AICB with ${TRAIL_ENV_VARIABLE} set to ${folder}; there is nothing to set up.`,
        "Calls CodeCivitas makes there for tours and cards show as CodeCivitas.",
        `To see the footprints of an agent that runs its own AICB as well, add ${TRAIL_ENV_VARIABLE} to that agent's AICB entry (see way 1).`,
      ],
      snippets: [],
    };
  }
  // A JSON string is a TOML basic string too (backslashes escaped).
  const json = JSON.stringify(folder);
  // The entry's other variable (`AICB_AGENT_TOOLS`): every snippet names it too. A command replaces the entry, and an
  // `env` pasted over one drops what it held; without it the agent's AICB would no longer offer export_model.
  const [toolsName, toolsValue] = AICB_AGENT_TOOLS.split("=") as [string, string];
  // One word for any shell (cmd, PowerShell, bash): double quotes keep the backslashes of a Windows path.
  const pair = `"${TRAIL_ENV_VARIABLE}=${folder}"`;
  return {
    variable: TRAIL_ENV_VARIABLE,
    folder,
    setBy: "user",
    env,
    steps: [
      `Add the environment variable ${TRAIL_ENV_VARIABLE} with the value ${folder} to the agent's MCP entry for AICB.`,
      ...(input.home === undefined ? [`Write ${TRAIL_HOME_PLACEHOLDER} as the full path of your home folder: AICB does not expand "~".`] : []),
      "It must be in the entry itself: Codex hands an MCP server only a few variables of your shell and the ones its entry names.",
      "Restart the agent (or its AICB server), so AICB starts with the variable.",
      "AICB then writes one line per tool call that names a symbol; CodeCivitas shows them as footprints in the city.",
      "The folder may serve several solutions: CodeCivitas shows only the lines of the solution it shows.",
      `For the timeline of Claude Code's own tools (Read, Grep, Edit, Bash …), run ${TRAIL_TRACE_COMMAND} in the project folder and restart Claude Code (needs AICB ${TRAIL_TRACE_AICB}; Codex and OpenCode have no such hook yet).`,
    ],
    snippets: [
      { agent: "Claude Code", place: "claude-json", file: ".mcp.json (the AICB entry under mcpServers)", text: `"env": { "${toolsName}": "${toolsValue}", "${TRAIL_ENV_VARIABLE}": ${json} }` },
      { agent: "Claude Code", place: "claude-command", file: "a terminal, to set AICB up with it (if aicb is set up already: claude mcp remove aicb first)", text: `claude mcp add aicb -e ${AICB_AGENT_TOOLS} -e ${pair} -- aicb mcp` },
      {
        agent: "Codex",
        place: "codex-toml",
        file: "~/.codex/config.toml, after the [mcp_servers.aicb] entry. Has that an env already: add only the last line to it (a second env stops Codex from starting)",
        text: `[mcp_servers.aicb.env]\n${toolsName} = "${toolsValue}"\n${TRAIL_ENV_VARIABLE} = ${json}`,
      },
      { agent: "Codex", place: "codex-command", file: "a terminal, to set AICB up with it (replaces an aicb entry made before, with its settings)", text: `codex mcp add aicb --env ${AICB_AGENT_TOOLS} --env ${pair} -- aicb mcp` },
      { agent: "OpenCode", place: "opencode-json", file: "opencode.json (the AICB entry under mcp)", text: `"environment": { "${toolsName}": "${toolsValue}", "${TRAIL_ENV_VARIABLE}": ${json} }` },
      // Last: a step after the entry, only for Claude Code (Codex and OpenCode have no trace hook yet).
      {
        agent: "Claude Code",
        place: "claude-trace",
        file: `a terminal in the project folder, once AICB's entry has the folder: Claude Code's own tools (Read, Edit, Bash …) then show in the timeline. Restart Claude Code afterwards. Needs AICB ${TRAIL_TRACE_AICB}`,
        text: TRAIL_TRACE_COMMAND,
      },
    ],
  };
}

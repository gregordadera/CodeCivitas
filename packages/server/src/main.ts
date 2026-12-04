#!/usr/bin/env node
/**
 * codecivitas-server
 *
 *   codecivitas-server                     MCP server over stdio (used by Claude Code and other hosts)
 *   codecivitas-server --open <path>       Standalone: open a .sln/.slnx/.slnf/.model.json without MCP and print the URL
 *
 * Options: --port <n>  --view-dir <dir>  --no-browser  --aicb <command>  --no-aicb
 * Environment: CODECIVITAS_HOME (model files), CODECIVITAS_PORT, CODECIVITAS_NO_BROWSER=1, CODECIVITAS_AICB
 *
 * A solution opened standalone is analysed by an AICB this server starts itself (way 2): `aicb` from the PATH, or the
 * executable --aicb / CODECIVITAS_AICB names. --no-aicb only waits for the model file, as under an agent (way 1).
 *
 * Without --port or CODECIVITAS_PORT the window uses port 47800, or a random one if that is taken.
 *
 * Logs go to stderr; stdout belongs to the MCP protocol.
 */

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AicbProvider, DEFAULT_AICB_LAUNCH } from "@codecivitas/provider-aicb";
import { CodeCivitasServer, type ServerOptions } from "./app.js";
import { installCrashNet } from "./crash.js";
import { DEFAULT_PORT } from "./http.js";
import { createMcpServer } from "./mcp.js";
import { MCP_CLOSE_MS, stopOnce } from "./stop.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const log = (line: string) => process.stderr.write(`[codecivitas] ${line}\n`);

// An error nothing caught: one sentence and the details in the log (stderr), then the end (`crash.ts`).
const net = installCrashNet({ write: (text) => text.split("\n").forEach((line) => log(line)) });
net.mode = { mcp: arg("open") === undefined, verbose: true };

async function main(): Promise<void> {
  const port = arg("port") ?? process.env.CODECIVITAS_PORT;
  // The built window page of the view package (`pnpm build` bundles it) is used when it exists;
  // otherwise the server falls back to the 2D stub view.
  const defaultViewDir = fileURLToPath(new URL("../../view/dist/window/", import.meta.url));
  const viewDir = arg("view-dir") ?? (existsSync(defaultViewDir + "index.html") ? defaultViewDir : null);
  const options: ServerOptions = {
    log,
    viewDir,
    openBrowser: !process.argv.includes("--no-browser") && process.env.CODECIVITAS_NO_BROWSER !== "1",
  };
  if (port) options.port = Number(port);
  else options.preferredPort = DEFAULT_PORT;
  if (process.env.CODECIVITAS_HOME) options.home = process.env.CODECIVITAS_HOME;

  const openPath = arg("open");
  if (openPath && !process.argv.includes("--no-aicb")) {
    const command = arg("aicb") ?? process.env.CODECIVITAS_AICB ?? DEFAULT_AICB_LAUNCH.command;
    options.modelProvider = async (context) => {
      const provider = await AicbProvider.start({ ...DEFAULT_AICB_LAUNCH, command, env: { ...DEFAULT_AICB_LAUNCH.env, ...context?.env } }, { log: (line) => log(`aicb: ${line}`) });
      // In AICB's shared mode (AICB_SHARED=1 inherited) the analysis lives in AICB's server process.
      const p = provider.processInfo;
      log(`AICB ${provider.version} started${p.shared ? `, shared (server process ${p.pid ?? "unknown"}${p.connection ? `, connection ${p.connection}` : ""})` : p.sharedAsked ? ", alone (AICB_SHARED is set, but this AICB does not run shared)" : ""}`);
      return provider;
    };
  }
  const app = new CodeCivitasServer(options);
  net.onCrash(() => app.close());

  if (openPath) {
    // Ctrl+C ends the AICB process this server started, too.
    process.on("SIGINT", () => void app.close().finally(() => process.exit(0)));
    const r = await app.open(openPath);
    log(`window: ${r.url}`);
    log(`model: ${r.status.state}${r.status.message ? ` (${r.status.message})` : ""}`);
    if (r.nextStep) log(`next step: ${r.nextStep}`);
    log("press Ctrl+C to stop");
    return;
  }

  const server = createMcpServer(app);
  await server.connect(new StdioServerTransport());
  log("MCP server ready on stdio");
  const shutdown = stopOnce({ close: () => app.close(), exit: (code) => process.exit(code), graceMs: MCP_CLOSE_MS, late: (ms) => log(`not closed within ${ms / 1000} s; ending now`) });
  process.stdin.on("close", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((e) => net.crash(e));

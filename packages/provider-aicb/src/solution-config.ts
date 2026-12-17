/**
 * Writing and reading the solution's configuration (`.aicb.json` beside the solution): the domain map and the layer
 * rules through AICB's `apply_solution_config`, with a helper AICB of the lean tool set where the provider's own does
 * not list it, and the layer rules as the file holds them. Alone because it is a subject of its own and needs of the
 * provider only what `AicbCaller` hands over.
 */

import { existsSync, readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { AicbCaller } from "./caller.js";
import { AicbError } from "./errors.js";
import { forwardLines, inheritedEnvironment, startError, withoutHome } from "./launch.js";
import { programPath } from "./program.js";
import { LAYERING_POLICIES, type AicbLaunch, type AicbProviderOptions, type DomainRulesResult, type ExportOptions, type LayerRulesFile, type LayerRulesOptions, type LayerRulesResult, type ToolInfo } from "./types.js";
import { CONFIG_TOOL, DEFAULT_AICB_LAUNCH, MIN_DOMAIN_RULES_VERSION, MIN_LAYER_RULE_PROJECT_VERSION, MIN_LAYER_RULES_VERSION, isAtLeast } from "./versions.js";

/** The `.aicb.json` AICB writes beside a solution: its file name without `.sln`, `.slnx` or `.slnf`. */
export function sidecarPathOf(solution: string): string {
  return solution.replace(/\.sln[xf]?$/i, "") + ".aicb.json";
}

/**
 * Reads the layer rules of a solution's `.aicb.json`. A missing file has none. A file that cannot be read or is no
 * JSON object is refused (`config-failed`), as AICB refuses to rewrite it: a writer must not build on a guess.
 */
export function readLayerRulesFile(solution: string): LayerRulesFile {
  const path = sidecarPathOf(solution);
  if (!existsSync(path)) return { path, exists: false, rules: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, ""));
  } catch (e) {
    throw new AicbError("config-failed", `The solution's configuration ${path} cannot be read (${(e as Error).message}); fix or remove it before writing layer rules.`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new AicbError("config-failed", `The solution's configuration ${path} is no JSON object; fix or remove it before writing layer rules.`);
  const o = parsed as Record<string, unknown>;
  const out: LayerRulesFile = { path, exists: true, rules: Array.isArray(o.layerRules) ? [...o.layerRules] : [] };
  if (typeof o.layeringPolicy === "string" && o.layeringPolicy !== "") out.layeringPolicy = o.layeringPolicy;
  return out;
}

/**
 * Writes the domain map of a solution through `apply_solution_config` with `domainRulesJson` alone (no `dbPath`, so
 * AICB writes the `.aicb.json` beside the solution and no database). From 0.5.530.213 AICB lists that tool in its own
 * set for exports (`EXPORT_ONLY_TOOLS`) too and writes the map without loading the solution (0.3 s): the provider's own
 * AICB makes the call. AICB 0.5.530.210 to .212 list it only with the lean tool set; an AICB started with the set for
 * exports then starts a second AICB with the lean set for the call and ends it after. That one analyses the solution
 * first (measured on a small solution of 25 types: 8 s; a large one takes as long as its first export).
 *
 * The map is part of the files AICB hashes, so the next export of the solution refreshes the analysis first and
 * writes the file again, with a new revision and the domains.
 */
export async function applyDomainRules(caller: AicbCaller, solution: string, rulesJson: string, options: ExportOptions = {}): Promise<DomainRulesResult> {
  if (!isAtLeast(caller.version, MIN_DOMAIN_RULES_VERSION)) {
    throw new AicbError("too-old", `AICB ${caller.version} cannot write a domain map: ${CONFIG_TOOL} takes domainRulesJson from ${MIN_DOMAIN_RULES_VERSION} on. Update it with: dotnet tool update -g aicb-roslyn-mcp`);
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(rulesJson);
  } catch {
    // Answered below.
  }
  if (!Array.isArray(parsed)) throw new AicbError("config-failed", "The domain map is no JSON array.");
  let result: DomainRulesResult;
  const empty = parsed.length === 0;
  if (caller.has(CONFIG_TOOL)) result = await configCall(caller.client, solution, rulesJson, caller.idleTimeoutMs, options, empty);
  else {
    if (!caller.launch) throw new AicbError("no-tool", `AICB ${caller.version} does not offer ${CONFIG_TOOL} with this launch.`);
    result = await withLeanAicb(caller.launch, caller.options, (client) => configCall(client, solution, rulesJson, caller.idleTimeoutMs, options, empty));
  }
  return result;
}

/**
 * Writes the layer rules of a solution through `apply_solution_config` with `layerRulesJson` alone (AICB 0.5.530.216;
 * `layeringPolicy` when given). AICB writes only the `.aicb.json` beside the solution, no database, and loads
 * nothing; it refuses an entry without pattern or layer or with another matchType, naming its index, and then
 * writes nothing. Checked first: the version, then that the tool takes `layerRulesJson` (an AICB built otherwise
 * may lack it), then that the rules are a JSON array. Like the domain map, the next export refreshes first.
 */
export async function applyLayerRules(caller: AicbCaller, solution: string, rulesJson: string, options: LayerRulesOptions = {}): Promise<LayerRulesResult> {
  if (!isAtLeast(caller.version, MIN_LAYER_RULES_VERSION)) {
    throw new AicbError("too-old", `AICB ${caller.version} cannot write layer rules: ${CONFIG_TOOL} takes layerRulesJson from ${MIN_LAYER_RULES_VERSION} on. Update it with: dotnet tool update -g aicb-roslyn-mcp`);
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(rulesJson);
  } catch {
    // Answered below.
  }
  if (!Array.isArray(parsed)) throw new AicbError("config-failed", "The layer rules are no JSON array.");
  // An older AICB would drop `project` and write a rule for every project: refused instead.
  if (!keepsRuleProjects(caller.version) && parsed.some((r) => typeof r === "object" && r !== null && "project" in r)) {
    throw new AicbError("too-old", `AICB ${caller.version} cannot limit a layer rule to a project (from ${MIN_LAYER_RULE_PROJECT_VERSION} on). Update it with: dotnet tool update -g aicb-roslyn-mcp`);
  }
  if (options.layeringPolicy !== undefined && !(LAYERING_POLICIES as readonly string[]).includes(options.layeringPolicy)) {
    throw new AicbError("config-failed", `The layering policy must be ${LAYERING_POLICIES.join(" or ")}.`);
  }
  const args: Record<string, unknown> = { sessionId: solution, layerRulesJson: rulesJson, ...(options.layeringPolicy ? { layeringPolicy: options.layeringPolicy } : {}) };
  const call = (client: Client, tools: readonly ToolInfo[]) => {
    const props = tools.find((t) => t.name === CONFIG_TOOL)?.inputSchema?.properties ?? {};
    if (!("layerRulesJson" in props)) throw new AicbError("too-old", `AICB ${caller.version} offers ${CONFIG_TOOL} without layerRulesJson: it cannot write layer rules. Update it with: dotnet tool update -g aicb-roslyn-mcp`);
    return configCallWith(client, args, caller.idleTimeoutMs, options, "layer rules", (answer) => {
      if (typeof answer.layerRuleCount !== "number") throw new AicbError("config-failed", `${CONFIG_TOOL} did not say how many layer rules the file holds: this AICB does not know layerRulesJson.`);
      return { layerRuleCount: answer.layerRuleCount, ...(typeof answer.sidecarPath === "string" && answer.sidecarPath !== "" ? { sidecarPath: answer.sidecarPath } : {}) };
    });
  };
  let result: LayerRulesResult;
  if (caller.has(CONFIG_TOOL)) result = await call(caller.client, caller.tools);
  else {
    if (!caller.launch) throw new AicbError("no-tool", `AICB ${caller.version} does not offer ${CONFIG_TOOL} with this launch.`);
    result = await withLeanAicb(caller.launch, caller.options, call);
  }
  return result;
}

/** This AICB keeps a layer rule's `project` (core `layerRulesFor`, `projectRules`). */
export function keepsRuleProjects(version: string): boolean {
  return isAtLeast(version, MIN_LAYER_RULE_PROJECT_VERSION);
}

/**
 * Starts an AICB with the lean tool set, runs one job with it and ends it. A start that fails says what that AICB wrote
 * last, as the provider's own start does (`startError`), with the user's home folder as "~".
 */
export async function withLeanAicb<T>(launch: AicbLaunch, options: AicbProviderOptions, job: (client: Client, tools: readonly ToolInfo[]) => Promise<T>): Promise<T> {
  const lean: AicbLaunch = { ...launch, env: { ...launch.env, AICB_MCP_TOOLS: DEFAULT_AICB_LAUNCH.env!.AICB_MCP_TOOLS! } };
  const transport = new StdioClientTransport({ command: programPath(lean.command), args: lean.args, env: { ...inheritedEnvironment(), ...lean.env }, stderr: "pipe" });
  const lastWords = forwardLines(transport, options.log);
  const client = new Client({ name: "codecivitas", version: "0.3.0" });
  try {
    await client.connect(transport);
  } catch (e) {
    await client.close().catch(() => {});
    throw startError(lean, e as Error & { code?: string }, withoutHome(lastWords()));
  }
  try {
    const { tools } = await client.listTools();
    if (!tools.some((t) => t.name === CONFIG_TOOL)) throw new AicbError("no-tool", `AICB does not offer ${CONFIG_TOOL} with the tool set ${lean.env!.AICB_MCP_TOOLS}.`);
    return await job(client, tools);
  } finally {
    await client.close().catch(() => {});
  }
}

/**
 * One call of `apply_solution_config` with the domain map alone; its answer, or an error that names AICB's message.
 * `empty`: the call removes the map (`[]`). AICB then answers no `domainRuleCount` when there was nothing to remove (no
 * `.aicb.json`, or one without a map; it writes nothing and says so in `warnings`, seen with AICB 0.5.530.242): the map
 * holds no rule, which is what was asked for.
 */
async function configCall(client: Client, solution: string, rulesJson: string, timeoutMs: number, options: ExportOptions, empty = false): Promise<DomainRulesResult> {
  return configCallWith(client, { sessionId: solution, domainRulesJson: rulesJson }, timeoutMs, options, "domain map", (answer) => {
    if (typeof answer.domainRuleCount !== "number" && empty && typeof answer.layerRuleCount === "number") return { domainRuleCount: 0 };
    if (typeof answer.domainRuleCount !== "number") throw new AicbError("config-failed", `${CONFIG_TOOL} did not say how many rules the map holds: this AICB does not know domainRulesJson.`);
    return { domainRuleCount: answer.domainRuleCount, ...(typeof answer.sidecarPath === "string" && answer.sidecarPath !== "" ? { sidecarPath: answer.sidecarPath } : {}) };
  });
}

/** One call of `apply_solution_config` with `args`; `read` turns its JSON answer into the result. */
async function configCallWith<T>(client: Client, args: Record<string, unknown>, timeoutMs: number, options: ExportOptions, what: string, read: (answer: Record<string, unknown>) => T): Promise<T> {
  const { onProgress, signal } = options;
  let result;
  try {
    result = await client.callTool({ name: CONFIG_TOOL, arguments: args }, undefined, {
      onprogress: (p) => onProgress?.({ progress: p.progress, ...(p.total !== undefined ? { total: p.total } : {}), ...(p.message ? { message: p.message } : {}) }),
      ...(signal ? { signal } : {}),
      timeout: timeoutMs,
      resetTimeoutOnProgress: true,
    });
  } catch (e) {
    if (signal?.aborted) throw new AicbError("cancelled", `Writing the ${what} was cancelled.`);
    throw new AicbError("config-failed", `${CONFIG_TOOL} failed: ${(e as Error).message}`);
  }
  const text = ((result.content ?? []) as { type: string; text?: string }[])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text!)
    .join(" ");
  if (result.isError) throw new AicbError("config-failed", text || `${CONFIG_TOOL} failed without a message.`);
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    throw new AicbError("config-failed", `${CONFIG_TOOL} did not answer with JSON: ${text.slice(0, 200)}`);
  }
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) throw new AicbError("config-failed", `${CONFIG_TOOL} did not answer with a JSON object: ${text.slice(0, 200)}`);
  return read(answer as Record<string, unknown>);
}

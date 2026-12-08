/**
 * What the provider knows of AICB's versions: the first version of each ability it uses, the tool names and tool sets,
 * the default launch, and how version numbers are read and compared. Constants and pure functions; alone so the
 * version rules can be read in one place.
 */

import { MEMBER_EDGES_COMPACT_SINCE, type ExportPart } from "@codecivitas/core";
import type { AicbLaunch } from "./types.js";

/** The first AICB version that offers `export_model` under the bundle name `model-export`. */
export const MIN_AICB_VERSION = "0.5.530.155";

/**
 * `export_model` is outside AICB's default tool set. The environment variable adds it to the lean core for this
 * process only; the user's AICB profile stays as it is.
 */
export const DEFAULT_AICB_LAUNCH: AicbLaunch = {
  command: "aicb",
  args: ["mcp"],
  env: { AICB_MCP_TOOLS: "lean,model-export" },
};

/** AICB's tool set for a provider like this one: export_model, refresh_session, server_info and close_session only. */
export const EXPORT_ONLY_TOOLS = "model-export-only";
/** The first AICB version that knows `EXPORT_ONLY_TOOLS`; an older one ignores it. */
export const MIN_EXPORT_ONLY_VERSION = "0.5.530.196";

/**
 * The sentence of AICB (since 0.5.530.199) that says how the export tools are switched on in an agent's AICB (way 1).
 * The provider switches them on itself (`DEFAULT_AICB_LAUNCH`, `EXPORT_ONLY_TOOLS`).
 */
export const UNLOCK_SENTENCE =
  "export_model and close_session are in the opt-in bundle 'model-export': restart aicb mcp with AICB_MCP_TOOLS=lean,model-export in its environment, or under an MCP profile that enables that bundle (aicb mcp --mcp-profile <profile-id>).";

/** The first AICB version that may know `LIVE_TOOL_SET`; an older one is not started with it (it would cost a start). */
export const MIN_LIVE_VERSION = "0.5.530.217";
/** The first AICB version whose `LIVE_TOOL_SET` lists `find_usages`. */
export const MIN_USAGES_VERSION = "0.5.530.218";
/** From here a parameter list after a member name picks one overload. */
export const MIN_OVERLOAD_VERSION = "0.5.530.226";
/** From here a qualified type name beside a namesake answers that declaration alone. */
export const MIN_DECLARATION_VERSION = "0.5.530.227";

/** The parts every AICB with `export_model` knows; later parts (`notes`, `usage`) came with 0.5.530.156 and .157. */
export const BASIC_EXPORT_PARTS: readonly ExportPart[] = ["members", "memberEdges"];

/**
 * The AICB version that brought a part, for the parts after notes and usage: an older AICB is not asked for them (it
 * would refuse the call, which costs a round trip). A refusal is still handled for any part (`afterRefusal`).
 */
export const PART_SINCE: Readonly<Partial<Record<ExportPart, string>>> = {
  fingerprints: "0.5.530.204",
  references: "0.5.530.204",
  tests: "0.5.530.204",
  summaries: "0.5.530.209",
  semantics: "0.5.530.209",
  cycles: "0.5.530.211",
  returnsSemantic: "0.5.530.211",
  attributes: "0.5.530.211",
  testedBy: "0.5.530.211",
  refactorPriority: "0.5.530.212",
  diagnostics: "0.5.530.212",
  packageAudit: "0.5.530.212",
  effects: "0.5.530.215",
  lifecycle: "0.5.530.215",
  injection: "0.5.530.215",
  insights: "0.5.530.215",
  routes: "0.5.530.215",
  layerRules: "0.5.530.219",
  effectsVia: "0.5.530.221",
  memberEdgesCompact: MEMBER_EDGES_COMPACT_SINCE,
};

/** AICB's tool that writes a solution's configuration, the domain map among it (`domainRulesJson`, 0.5.530.210). */
export const CONFIG_TOOL = "apply_solution_config";
/** The first AICB version whose `apply_solution_config` takes `domainRulesJson`. */
export const MIN_DOMAIN_RULES_VERSION = "0.5.530.210";

/** The first AICB version whose `apply_solution_config` takes `layerRulesJson`. */
export const MIN_LAYER_RULES_VERSION = "0.5.530.216";

/** The first AICB version that keeps a layer rule's `project`. */
export const MIN_LAYER_RULE_PROJECT_VERSION = "0.5.530.220";

/** AICB's tool that brings the analysis of a session up to date with the sources. */
export const REFRESH_TOOL = "refresh_session";
/** AICB's tool that frees what a session holds (0.5.530.199). */
export const CLOSE_TOOL = "close_session";

/** Compares dotted version numbers; anything after "+" or "-" (build metadata, pre-release) is ignored. */
export function isAtLeast(version: string, minimum: string): boolean {
  const parse = (v: string) => v.split(/[+-]/)[0]!.split(".").map((n) => Number(n));
  const a = parse(version);
  const b = parse(minimum);
  if (version.trim() === "" || a.some((n) => !Number.isInteger(n))) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

/** A version without what follows "+" (the commit), for comparing two of them. */
export function versionOf(version: string): string {
  return version.split("+")[0]!.trim();
}

/** "0.5.530.208" from what `aicb --version` prints ("0.5.530.208+22c5f4291..."), or null when it is no version. */
export function versionOfOutput(output: string): string | null {
  const line = output.split(/\r?\n/).map((l) => l.trim()).find((l) => /^\d+(\.\d+)+/.test(l));
  if (!line) return null;
  const v = line.split("+")[0]!.split(/\s/)[0]!;
  return /^\d+(\.\d+)+$/.test(v) ? v : null;
}

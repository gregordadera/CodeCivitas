/**
 * Contract for data providers: the `export_model` MCP tool.
 *
 * A provider implements one tool. It writes the model file and answers with a short JSON text.
 * The tool name is neutral (`export_model`, not `codecivitas_*`), so a provider does not carry a foreign product name.
 */

import type { MODEL_SCHEMA } from "./model.js";

export const EXPORT_TOOL = "export_model" as const;

/**
 * What CodeCivitas asks a provider for, as its own code holds it. This is not the wire form: on the wire the tool takes
 * `sessionId` where this says `solution`, and may take `unlessRevision` and `refactorLimit` beside these. The wire form
 * is written down once, in `schema/export-model-0.1.schema.json` (`$defs.arguments` and `$defs.result`).
 */
export interface ExportModelInput {
  /**
   * What to analyse: the absolute path of the solution file, or a reference the provider gave out. Sent as the
   * argument `sessionId` (a provider that only knows the older name `solution` is asked once more with that).
   */
  solution: string;
  /** Absolute path the model file is written to. Parent directories are created. Existing files are replaced atomically. */
  outputPath: string;
  /**
   * Optional parts. Without "members" the model has no `members` array; "memberEdges" (relations between members,
   * implies "members") adds `memberEdges`. "notes" adds code notes and `<ai>` keys, "usage" the classification of use
   * (`analyses`, `usage` on types, and on members together with "members"). Since AICB 0.5.530.204: "fingerprints"
   * (content hashes per file, type and member), "references" (packages, project references outside the solution and
   * unresolved ones, from the restore), "tests" (how tests reach each method). Since 0.5.530.209: "summaries" (the first
   * sentence of each XML doc summary), "semantics" (domain, responsibility and context an author stated, a domain also
   * from the solution's domain map since 0.5.530.210). Since 0.5.530.211: "cycles" (dependency cycles between types),
   * "returnsSemantic" (the kind of a method by its name), "attributes" (attributes per type and member, and
   * authorization), "testedBy" (the tests that reach a type or member, capped). Since 0.5.530.212: "refactorPriority"
   * (complex methods no test aims at), "diagnostics" (compiler errors, warnings and infos), "packageAudit" (known
   * vulnerabilities of the packages). Since 0.5.530.215: "effects" (side effects per member and type, direct and through
   * calls), "lifecycle" (who creates, provides, injects and refers to each type), "injection" (the registrations of the
   * container, and the implementations behind each inject edge), "insights" (findings of the insight producers per type
   * and member, with their state), "routes" (HTTP routes with verbs, template and authorization). Since 0.5.530.219:
   * "layerRules" (the namespace rules the layers were judged by, and per type the rule that decided; a rule's project
   * since 0.5.530.220). Since 0.5.530.221: "effectsVia" (per member and token that arrives only through calls, the step
   * towards its cause; implies effects and members). Since 0.5.530.230: "memberEdgesCompact" (the relations of
   * "memberEdges" as rows of positions in `members`; implies members). "httpCalls" (the HTTP requests the code sends:
   * verb, address, the member that calls; a part for providers of calling code, AICB does not know it and is not asked).
   */
  include?: ExportPart[];
}

export const EXPORT_PARTS = [
  "members",
  "memberEdges",
  "notes",
  "usage",
  "fingerprints",
  "references",
  "tests",
  "summaries",
  "semantics",
  "cycles",
  "returnsSemantic",
  "attributes",
  "testedBy",
  "refactorPriority",
  "diagnostics",
  "packageAudit",
  "effects",
  "lifecycle",
  "injection",
  "insights",
  "routes",
  "layerRules",
  "effectsVia",
  "memberEdgesCompact",
  "httpCalls",
] as const;
export type ExportPart = (typeof EXPORT_PARTS)[number];

/**
 * The first AICB version with `memberEdgesCompact`. Where the include lists here say "memberEdges", AICB from this
 * version on is asked for the compact form instead (`relationsAs`): the same relations, the file far smaller (AICB
 * itself: 3.1 MB instead of 61 MB for them, 52.7 MB instead of 110.8 MB in all). An older one is asked as before.
 */
export const MEMBER_EDGES_COMPACT_SINCE = "0.5.530.230";

/**
 * The parts with the relations between members in one form: the compact one (`compact`) or `memberEdges`. A list that
 * names that form already, or neither, stays as it is.
 */
export function relationsAs(include: readonly ExportPart[], compact: boolean): ExportPart[] {
  const from: ExportPart = compact ? "memberEdges" : "memberEdgesCompact";
  const to: ExportPart = compact ? "memberEdgesCompact" : "memberEdges";
  return include.includes(to) ? [...include] : include.map((p) => (p === from ? to : p));
}

/**
 * What CodeCivitas asks a provider for: everything the city and the code panel can show. A provider that does not know
 * a part may refuse the call; way 2 then repeats it without the parts it does not know. The three parts of AICB up to 0.5.530.209
 * cost little (measured on AICB itself, 5,188 types: 113.6 MB and 2.6 s to write without them, 117.3 MB and 3.5 s with
 * them); "summaries" about 1.9 % and 0.85 s more, "semantics" next to nothing. "cycles",
 * "returnsSemantic" and "attributes" add 2.5 % together (AICB, 5,204 types: 119.9 MB without them, 122.9 MB with
 * them). "testedBy" is not asked for by default: it adds 28 MB, more than a fifth
 * (`exportIncludeFor`). "refactorPriority" and "packageAudit" (0.5.530.212) cost next to nothing; "diagnostics"
 * compiles the solution in memory first (AICB: about 11 s on a first export, as the provider measured) and is asked for
 * on request too. Of the parts of 0.5.530.215 (measured on AICB itself, 5,254 types, 124.2 MB with the parts above):
 * "effects" +1.6 MB, "lifecycle" +4.1 MB, "injection" +0.37 MB and about 6 s once per session (the
 * registrations are scanned on the first export), "routes" next to nothing; together +6.1 MB (+4.9 %). "insights"
 * (+0.9 MB) runs the insight producers on every export, about 2.7 s each time (an export 5.5 s to 8.3 s), and is asked
 * for on request. "layerRules" (0.5.530.219) costs next to nothing (AICB itself, 5,263 types, 2,721 of them by one of
 * 10 rules: 39 KB more of 130.6 MB, +0.03 %; AICB 0.5.530.220) and is asked for by default.
 * "effectsVia" (0.5.530.221; AICB itself, 5,264 types, 26,036 tokens that arrive through calls, every one with a step:
 * 5.4 MB more of 130.7 MB, +4.1 %, export time unchanged, about +6 MB of memory per reading of the model) is asked for
 * by default: the provider's own chains replace a search that names another cause in part of the
 * cases, and they hold where an export leaves the relations between members out.
 */
export const EXPORT_INCLUDE: readonly ExportPart[] = [
  "members",
  "memberEdges",
  "notes",
  "usage",
  "fingerprints",
  "references",
  "tests",
  "summaries",
  "semantics",
  "cycles",
  "returnsSemantic",
  "attributes",
  "refactorPriority",
  "packageAudit",
  "effects",
  "lifecycle",
  "injection",
  "routes",
  "layerRules",
  "effectsVia",
];

/**
 * Parts CodeCivitas asks for only on request, because they cost much (`testedBy`: about a fifth of a large model;
 * `diagnostics`: a compile; `insights`: the insight producers on every export).
 */
export const EXPORT_ON_REQUEST: readonly ExportPart[] = ["testedBy", "diagnostics", "insights"];

/**
 * The parts of an export: `EXPORT_INCLUDE`, with `testedBy` when a view of the tests asked for it, `diagnostics` when a
 * view of the compiler's findings did, and `insights` when a view of the insight findings did.
 */
export function exportIncludeFor(options: { testedBy?: boolean; diagnostics?: boolean; insights?: boolean } = {}): ExportPart[] {
  return [
    ...EXPORT_INCLUDE,
    ...(options.testedBy ? (["testedBy"] as const) : []),
    ...(options.diagnostics ? (["diagnostics"] as const) : []),
    ...(options.insights ? (["insights"] as const) : []),
  ];
}

/**
 * Result of `export_model`, returned as the text content of the tool result (one JSON object).
 * Kept short on purpose: the LLM sees it.
 */
export interface ExportModelResult {
  outputPath: string;
  schema: typeof MODEL_SCHEMA;
  revision?: string;
  /** The parts the provider wrote (AICB since 0.5.530.195). */
  parts?: string[];
  counts: { projects: number; types: number; members: number; edges: number };
  warnings: string[];
  /** The file was not written: it holds this revision with these parts already (AICB since 0.5.530.195). */
  unchanged?: true;
  /**
   * `false`: the provider decided that before loading the solution, from the head of the existing file and the disk
   * (AICB 0.5.530.215, a call without a session for the solution). Such an answer names no counts.
   */
  loaded?: boolean;
  /** The answer named no counts (an unchanged answer before loading): `counts` are zeros, not the model's. */
  countsUnknown?: true;
}

/** Parses the tool result text. Throws with a readable message if it is not a valid result. */
export function parseExportResult(text: string): ExportModelResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`export_model did not return JSON: ${text.slice(0, 200)}`);
  }
  const r = value as Partial<ExportModelResult>;
  const noCounts = typeof r.counts !== "object" || r.counts === null;
  // An unchanged answer given before loading (AICB 0.5.530.215, `loaded: false`) names no counts: the file is current.
  if (noCounts && r.unchanged === true && typeof r.outputPath === "string" && typeof r.schema === "string") {
    return { warnings: [], ...r, counts: { projects: 0, types: 0, members: 0, edges: 0 }, countsUnknown: true } as ExportModelResult;
  }
  if (typeof r.outputPath !== "string" || typeof r.schema !== "string" || noCounts) {
    throw new Error("export_model result lacks outputPath, schema or counts");
  }
  return { warnings: [], ...r } as ExportModelResult;
}

/**
 * Runtime calls beside `export_model`. AICB 0.5.530.217 offers them under its own tool set
 * `model-export-live` (the tools of `model-export-only` plus these; no configuration database), 0.5.530.218 adds
 * `find_usages` and model IDs in the answers. A provider that lacks one leaves it out; the answers are read in core
 * (`live-answers.ts`).
 */
export const LIVE_TOOL_SET = "model-export-live" as const;
/** Compiler diagnostics of the session's snapshot, after `refresh_session`. */
export const DIAGNOSTICS_TOOL = "get_diagnostics" as const;
/** One symbol's source and surroundings as Markdown, to show only. */
export const EXPLAIN_TOOL = "explain_symbol" as const;
/** Fan-in, risk, implementations and covering tests per symbol. */
export const REVIEW_TOOL = "review_context" as const;
/** Which findings an edit would introduce: pass, warn or block. */
export const EVALUATE_TOOL = "evaluate_change_set" as const;
/** The argument of `EVALUATE_TOOL` that compiles the change set too (AICB 0.5.530.225). */
export const EVALUATE_COMPILE_ARGUMENT = "compile" as const;
/** The users of a symbol (a short tour of its callers). */
export const USAGES_TOOL = "find_usages" as const;
export const LIVE_TOOLS = [DIAGNOSTICS_TOOL, EXPLAIN_TOOL, REVIEW_TOOL, EVALUATE_TOOL, USAGES_TOOL] as const;
export type LiveTool = (typeof LIVE_TOOLS)[number];

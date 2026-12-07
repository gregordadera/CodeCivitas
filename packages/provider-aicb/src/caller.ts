/**
 * What the calls of AICB need of the provider that makes them (`AicbCaller`). The provider hands it over explicitly to
 * the modules of its calls (export and refresh, the runtime calls, the solution's configuration), so each of them can
 * be read without the provider's class and none keeps state of its own.
 */

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { AicbError, AicbErrorCode } from "./errors.js";
import type { AicbLaunch, AicbProviderOptions, ToolInfo } from "./types.js";

/** The provider's connection to AICB and what it knows of it, for one call. */
export interface AicbCaller {
  /** The connection to the AICB the provider started. */
  readonly client: Client;
  /** The version AICB reported, e.g. "0.5.530.155". */
  readonly version: string;
  /** The tool set AICB was started with (`AICB_MCP_TOOLS`), e.g. "model-export-only". */
  readonly toolSet: string | null;
  /** AICB's tool list. */
  readonly tools: readonly ToolInfo[];
  /** Silence this long ends a call of export_model, refresh_session or apply_solution_config. */
  readonly idleTimeoutMs: number;
  /** The launch this AICB was started with: a helper for `apply_solution_config` starts like it, with the lean set. */
  readonly launch: AicbLaunch | null;
  readonly options: AicbProviderOptions;
  /** Solutions (path keys) AICB holds an analysis of: a call that answered adds its solution. */
  readonly held: Set<string>;
  /** True once the provider can no longer call (its process ended or it was closed); read when a call asks. */
  readonly ended: boolean;
  /** AICB lists the tool with this launch. */
  has(tool: string): boolean;
  /** The error for a call that failed because AICB's shared server ended under it, or null. */
  goneError(what: string): AicbError | null;
  /** The error for a call that failed because the AICB process ended under it, or null (see the provider). */
  endedError(code: AicbErrorCode, what: string, e: unknown): AicbError | null;
}

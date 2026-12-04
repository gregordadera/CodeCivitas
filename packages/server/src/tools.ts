/**
 * MCP tools the server offers to the LLM. Contract only; the implementation is in `app.ts` and `mcp.ts`.
 *
 * Registered: open, show, look, survey and zone for the city planning, propose, and tour. All definitions
 * together at most ~2,000 tokens (see the test). Only `codecivitas_open` has a UI resource
 * (every tool call with a UI opens a new widget in Claude). Internal sync tools for the widget are
 * `visibility: ["app"]` and not listed here.
 */

import type { Scene, ModelStatus } from "@codecivitas/core";

export const TOOL_OPEN = "codecivitas_open" as const;
export const TOOL_SHOW = "codecivitas_show" as const;
export const TOOL_LOOK = "codecivitas_look" as const;
/** Tours: start, add, branch, step, pause, resume, stop, status, wait, save. Input: `TourInput` in tours.ts. */
export const TOOL_TOUR = "codecivitas_tour" as const;
/** City planning by the agent: offered in look, started only when the user agrees. */
export const TOOL_SURVEY = "codecivitas_survey" as const;
export const TOOL_ZONE = "codecivitas_zone" as const;
/** A proposal of the agent: a draft the user sees in the window; only the user orders it. */
export const TOOL_PROPOSE = "codecivitas_propose" as const;

export interface SurveyInput {
  /** The last ID of the previous batch: continue after it. */
  after?: string;
  /** A district ID: only what lies inside that district ("plan this district"). */
  district?: string;
}

/** One suggestion. Districts take a ring; types a form or keep, and a place. A short reason for the card. */
export interface ZonePlan {
  id: string;
  form?: string;
  place?: "square" | "normal" | "edge";
  ring?: "core" | "middle" | "edge";
  /** true: the form of the rules is right; marks the type as planned. */
  keep?: boolean;
  reason?: string;
}

export interface ZoneInput {
  plans: ZonePlan[];
}

export interface OpenInput {
  /** Solution file (.sln/.slnx/.slnf) or an existing model file (.json). */
  path: string;
}

export interface OpenResult {
  /** Window address including the access token. */
  url: string;
  status: ModelStatus;
  /**
   * When the model is missing: the exact call the LLM should make next (way 1), e.g.
   * `export_model { "sessionId": "<solution path>", "outputPath": "..." }`. Phrased so that no third call is needed.
   */
  nextStep?: string;
  /** What a coverage file named with `codecivitas_open` gave; the city stays as it is. */
  note?: string;
}

export type ShowInput = Scene;

/** Text answer for the LLM, built from the view report. At most ~150 tokens. */
export interface ShowResult {
  text: string;
  confirmed: boolean;
}

export interface LookInput {
  /** Optional name search; returns matching IDs instead of the state. */
  search?: string;
  /** The full lines about packages, outside projects and unresolved references instead of the short one. */
  abroad?: boolean;
  /** The full list of what changed since the previous analysis instead of its first line. */
  changes?: boolean;
}

export interface LookResult {
  text: string;
}

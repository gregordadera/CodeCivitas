/**
 * Reader for outgoing HTTP calls (`include: ["httpCalls"]`): the places in the code that send an HTTP request, with
 * verb, address, the kind of client and the member that calls. The counterpart of `routes.ts`: a provider of calling
 * code states what its code says and knows nothing of the service that answers. `http-links.ts` brings the two
 * together.
 *
 * Reader rules:
 * - without `verb` or `path` the call carries the source text of the expression instead (`verbExpression`,
 *   `pathExpression`); a call that names a constant and its expression is read by the constant;
 * - `baseKnown: false` says something may stand before the path that the analysis did not follow;
 * - `operationId` stands only on a call of a generated client, read from the code or the API description;
 * - a client word a reader does not know is kept as written.
 * Pure functions; the model is never changed.
 */

import type { HttpCall, Model } from "./model.js";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const WORD = /^[a-z][a-zA-Z0-9]*$/;

/** One call as written; null without a client word. */
export function readHttpCall(raw: unknown): HttpCall | null {
  if (!isObject(raw) || typeof raw.client !== "string" || !WORD.test(raw.client)) return null;
  const c: HttpCall = { client: raw.client };
  for (const k of ["verb", "verbExpression", "path", "pathExpression", "operationId", "member", "type", "file"] as const) if (isText(raw[k])) c[k] = raw[k];
  // The expression stands for a constant that is missing: beside the constant it says nothing.
  if (c.verb !== undefined) delete c.verbExpression;
  if (c.path !== undefined) delete c.pathExpression;
  if (typeof raw.baseKnown === "boolean") c.baseKnown = raw.baseKnown;
  if (isCount(raw.line) && raw.line >= 1) c.line = raw.line;
  return c;
}

export interface HttpCallsList {
  /** As listed (at most `cap`). */
  calls: HttpCall[];
  /** Every call, also those beyond the list; never fewer than listed. */
  total: number;
  /** The list holds fewer than `total`. */
  capped: boolean;
  /** Per type ID and member ID: indices into `calls`. */
  byType: Record<string, number[]>;
  byMember: Record<string, number[]>;
  /** Listed calls per client word. */
  byClient: Record<string, number>;
}

/** The outgoing calls of a model; null without `analyses.httpCalls`: nobody looked, which is not "none". */
export function httpCallsOf(model: Pick<Model, "analyses">): HttpCallsList | null {
  const a = model.analyses?.httpCalls;
  if (!isObject(a) || !isCount(a.version) || a.version < 1) return null;
  const calls: HttpCall[] = [];
  for (const raw of Array.isArray(a.items) ? a.items : []) {
    const c = readHttpCall(raw);
    if (c) calls.push(c);
  }
  const total = isCount(a.total) && a.total >= calls.length ? a.total : calls.length;
  const out: HttpCallsList = { calls, total, capped: total > calls.length, byType: {}, byMember: {}, byClient: {} };
  calls.forEach((c, i) => {
    if (c.type) (out.byType[c.type] ??= []).push(i);
    if (c.member) (out.byMember[c.member] ??= []).push(i);
    out.byClient[c.client] = (out.byClient[c.client] ?? 0) + 1;
  });
  return out;
}

/**
 * "GET /api/orders/${id}", "POST ‹url›" (no constant), "‹method› /x", "GET /x (base may be missing)": a call in one
 * line.
 */
export function httpCallText(c: HttpCall): string {
  const verb = c.verb ?? (c.verbExpression ? `‹${c.verbExpression}›` : "");
  const where = c.path ?? (c.pathExpression ? `‹${c.pathExpression}›` : "‹address not known›");
  const base = c.baseKnown === false ? " (base may be missing)" : "";
  return `${verb ? `${verb} ` : ""}${where}${base}`;
}

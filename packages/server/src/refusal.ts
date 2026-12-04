/**
 * Which sentence a refusal says: the English `message` of an `error` for the window gets
 * its `reason` and the `values` in it (protocol `error`, `ERROR_REASONS`), so the window can say it in its own
 * language. The reason travels on the error that is thrown, from where the sentence is written to where the message is
 * sent; an error without one is sent as before.
 */

import { ERROR_REASONS, type ErrorReason, type ErrorValues } from "@codecivitas/core";

/** The fields an `error` message gets for a refusal with a known sentence (none for any other). */
export interface ReasonFields {
  reason?: ErrorReason;
  values?: ErrorValues;
}

const REASON = Symbol("codecivitas.reason");

interface Reasoned {
  [REASON]?: ReasonFields;
}

/** Names the sentence of `error` (and the values in it); returns the error, to be thrown. */
export function withReason<E extends Error>(error: E, reason: ErrorReason, values?: ErrorValues): E {
  (error as E & Reasoned)[REASON] = { reason, ...(values ? { values } : {}) };
  return error;
}

/** The fields for the `error` message of a thrown error: its reason when one was named, else none. */
export function reasonOf(error: unknown): ReasonFields {
  const fields = error instanceof Error ? (error as Error & Reasoned)[REASON] : undefined;
  return fields?.reason !== undefined && (ERROR_REASONS as readonly string[]).includes(fields.reason) ? { ...fields } : {};
}

/** The fields for a refusal sent without an error thrown. */
export function reason(reason: ErrorReason, values?: ErrorValues): ReasonFields {
  return { reason, ...(values ? { values } : {}) };
}

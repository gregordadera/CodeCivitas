/**
 * The errors of the provider: one class with a code a caller can act on, and the two small readers of what AICB says
 * that the error messages are built from. Alone, so every other module can name its errors without depending on the
 * provider.
 */

/**
 * `call-failed`: a runtime call answered with an error or with no answer it knows. `timeout`: it took longer than its
 * limit. `too-large`: its answer is larger than its limit, or the request is. `server-gone`: AICB's shared server ended
 * during the call (the mediator's exit code 2); a fresh provider may make it again.
 */
export type AicbErrorCode = "not-found" | "start-failed" | "too-old" | "no-tool" | "export-failed" | "cancelled" | "sdk-not-installed" | "config-failed" | "call-failed" | "timeout" | "too-large" | "server-gone";

export class AicbError extends Error {
  constructor(
    readonly code: AicbErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AicbError";
  }
}

/** A code AICB ends a message with, e.g. "... Code: sdk-not-installed." (null without one). */
export function aicbCodeOf(text: string): string | null {
  const m = /\bCode:\s*([a-z][a-z0-9-]*)\.?\s*$/i.exec(text.trim());
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * " AICB's last output: …" for an error message, or nothing when it wrote nothing. Named as output, not as the cause:
 * an AICB ended from outside wrote nothing about its end.
 */
export function saidLast(lastWords: string): string {
  return lastWords === "" ? "" : ` AICB's last output: ${lastWords}`;
}

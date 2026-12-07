/**
 * The window's `scenery`: the user picks which landscape the land between the cities of the solution is shown as
 * (`core/src/scenery.ts`). The server keeps the choice with the settings of the solution and sends the status with it,
 * so every window of the solution shows the same land, today and after a restart.
 *
 * Nothing here touches the model, the city or its plan: a scenery is a picture of the same lots.
 */

import { isScenery, SCENERIES, type Scenery, type ServerMessage } from "@codecivitas/core";

export interface ScenerySettings {
  /** The scenery kept for the solution, or null while nobody chose one. */
  readonly scenery: Scenery | null;
  /** Keeps it; false when it was that already. Throws when the file cannot be written. */
  setScenery(scenery: Scenery): boolean;
}

export interface SceneryHost {
  /** The settings of the solution shown, or null while no model is shown. */
  settings(): ScenerySettings | null;
  /** Sends the status again, which carries the scenery. */
  publish(): void;
  log?(line: string): void;
}

/**
 * Keeps the scenery for the solution shown and publishes the status. Refused with `invalid` (not a scenery),
 * `no-model` (nothing is shown) or `failed` (the settings could not be written).
 */
export function sceneryRequest(host: SceneryHost, message: { requestId?: string; scenery: unknown }, reply: (m: ServerMessage) => void): void {
  const requestId = message.requestId;
  const fail = (code: string, text: string) => reply({ type: "error", ...(requestId !== undefined ? { requestId } : {}), code, message: text });
  if (!isScenery(message.scenery)) return fail("invalid", `The landscape is one of: ${SCENERIES.join(", ")}.`);
  const settings = host.settings();
  if (!settings) return fail("no-model", "No model is shown yet.");
  try {
    if (settings.setScenery(message.scenery)) host.log?.(`landscape of the solution: ${message.scenery}`);
  } catch (e) {
    return fail("failed", `The landscape could not be kept (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).`);
  }
  // Also when it was that already: the window that asked waits for a status that names it.
  host.publish();
}

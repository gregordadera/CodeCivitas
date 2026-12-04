/**
 * Fields of the status and one message that newer servers send. The types are those of
 * `@codecivitas/core`; the readers stay tolerant, as an older server never sends the fields.
 *
 *   LayerStyle         "auto" | "clean" | "classic": how the lens Architecture reads relations between Infrastructure
 *                      and Application or Domain (`ModelStatus.layerStyle`, absent means "auto")
 *   LayerStyleMessage  view → server: `{ type: "layerStyle", requestId?, style }`; errors `invalid`, `no-model`
 *   way                `ModelStatus.way`: "agent" (way 1, the agent writes the model) or "provider" (way 2)
 *   resurvey.fresh     `ModelStatus.resurvey.fresh`: a resurvey would move nothing
 *
 * No DOM, tested in Node.
 */

import { isLayerStyle, LAYER_STYLES, type LayerStyle, type ModelStatus, type ViewMessage } from "@codecivitas/core";

// The three, in the order the window offers them, and the check, as core has them.
export { isLayerStyle, LAYER_STYLES, type LayerStyle };

/** view → server: set the layer direction of the solution shown. */
export type LayerStyleMessage = Extract<ViewMessage, { type: "layerStyle" }>;

/** The layer direction the server holds; absent (an older server, or never set) and unknown values are "auto". */
export function layerStyleOf(status: ModelStatus): LayerStyle {
  const style: unknown = status.layerStyle;
  return isLayerStyle(style) ? style : "auto";
}

/** The way the model comes, when the status says it; undefined from an older server. */
export function wayOf(status: ModelStatus): "agent" | "provider" | undefined {
  const way: unknown = status.way;
  return way === "agent" || way === "provider" ? way : undefined;
}

/** A resurvey would move nothing: the server says so ahead (`resurvey.fresh`). */
export function resurveyFresh(status: ModelStatus): boolean {
  return status.resurvey?.fresh === true;
}

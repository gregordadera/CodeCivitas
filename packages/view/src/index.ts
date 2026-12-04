/**
 * @codecivitas/view: one bundle for the window and the inline widget.
 *
 * Modules and their boundaries:
 *   app/     state store: resolved scene, selection, user priority, history. Talks to bridge and renderer.
 *   bridge/  Bridge interface + one implementation per host. Only module that does I/O.
 *   render/  CityRenderer interface + Three.js implementation. Only module that imports three.
 *   ui/      Preact components: search, path bar, lens bar, selection card, filter bar, legend, code panel.
 *
 * Dependencies point inward: ui → app → (bridge, render) → core. ui never touches three or the bridge.
 */
export * from "./bridge/types.js";
export * from "./bridge/websocket.js";
export * from "./app/view-app.js";
export * from "./app/relations.js";
export * from "./render/arc-style.js";
export * from "./app/first-start.js";
export * from "./app/browser-env.js";
export * from "./app/appearance.js";
export * from "./render/daylight.js";
export * from "./render/types.js";
export * from "./render/index.js";

/**
 * Scene, schema `codecivitas.scene/0.1`: the shared view state.
 *
 * One structure for five purposes: LLM command, tour station, bookmark, history entry, test case.
 * JSON Schema: `schema/scene-0.1.schema.json`.
 *
 * Rules:
 * - Partial scenes are merged into the current one (`mergeScene`). Only fields that are present change.
 *   Arrays replace, they are not concatenated. `null` clears a field.
 * - Symbols are referenced by ID or by name (`SymbolRef`). The server resolves names; see `resolve.ts`.
 * - The camera is semantic ("frame these symbols"), never coordinates.
 * - A scene is data. Nothing in it is executed; mark texts are plain text.
 */

import type { KnownEdgeKind } from "./model.js";

export const SCENE_SCHEMA = "codecivitas.scene/0.1" as const;

/**
 * A model ID, a derived ID (district, region), a qualified name ("Shop.Billing.InvoiceService"),
 * a project name ("Shop.Core") or an unambiguous simple name ("InvoiceService").
 */
export type SymbolRef = string;

export const LENSES = [
  "overview",
  "relations",
  /** Stage 2: the verdict of the provider's analysis of use (`usage-city.ts`). Without one, stage 1: types no other type refers to (`unused.ts`). */
  "unused",
  /** What changed since the previous analysis of the model (`changes-city.ts`). */
  "changes",
  /**
   * Where it is complicated: tiers of a metric (`lens-complexity.ts`). The data is in the city package; a view that
   * draws it names it in `ViewCapabilities.lenses`.
   */
  "complexity",
  /** How the system is structured: colour by layer or by role, with their origin (`lens-layers.ts`). As above. */
  "layers",
  /**
   * What depends on the selection, in stages by distance over incoming type relations, tests apart; an approximation
   * (`lens-impact.ts`). Follows the kinds of the focus. The data comes from the type relations (`lens-graph.ts`).
   */
  "impact",
  /** Cycles of types, districts and cities and relations against the layers and the flow (`lens-architecture.ts`). */
  "architecture",
  /**
   * How one type reaches another, or how the gates (entry points) reach the selection, station by station over the
   * type relations; an approximation (`lens-path.ts`). `path` says which question (`PATH_MODES`); the gates are in
   * `lens-gates.ts`.
   */
  "path",
  /**
   * Where it is complicated *and* changed often: the tier of a complexity metric against the tier of the changes in
   * the Git history (`lens-hotspots.ts`). The history comes from the server beside the city package (message `churn`);
   * `metric` chooses the complexity metric (`HOTSPOT_METRICS`).
   */
  "hotspots",
  /**
   * Which business area is this? The domain of each building as the model states it (an author's tag or the
   * solution's domain map), districts and cities by their dominant one; never guessed (`lens-domain.ts`). The data
   * comes from the server beside the city package (message `codeFacts`).
   */
  "domain",
  /**
   * Which entrances need a sign-in? Controller actions, endpoints, page handlers, hub methods and MCP tools with the
   * access the attributes give: required, anonymous, or unknown, which is never open (`lens-security.ts`). As above.
   */
  "security",
  /**
   * What needs repair first? Compiler errors and warnings per building (`lens-diagnostics.ts`), and the complex methods
   * no test aims at (`lens-refactor.ts`). As above; a model that was not compiled says so and is never a clean city.
   */
  "health",
  /**
   * What each building touches outside the code (database, network, files, logging, ...), by its own code or only
   * through the code it calls, and the ways the effects flow (`lens-effects.ts`, AICB 0.5.530.215).
   * Not analysed is never pure. `metric` filters by a token (`EFFECT_METRICS`; `logging` are the street lamps). As
   * above.
   */
  "effects",
  /**
   * How each building comes to life: who creates, provides or injects it (`made`), and its part in the dependency
   * injection container with lifetimes and the implementation behind each inject relation (`container`); a relation
   * the analysis knows nothing for is not known, never unbound (`lens-wiring.ts`). As above.
   */
  "wiring",
] as const;
export type Lens = (typeof LENSES)[number];
export const PREVIEW_LENSES: readonly Lens[] = ["overview", "relations", "unused", "changes"];

/**
 * What the lens Complexity rates (`lens-complexity.ts`): `complexity` cyclomatic complexity summed over the methods of
 * a type, `cognitive` cognitive complexity of the type (when the provider reports it), `complexityMax` cyclomatic
 * complexity of its most complex member (needs members), `lines` lines of code, `members` number of members, `fanIn`
 * distinct types that depend on it, `fanOut` distinct types it depends on.
 */
export const COMPLEXITY_METRICS = ["complexity", "cognitive", "complexityMax", "lines", "members", "fanIn", "fanOut"] as const;
export type ComplexityMetric = (typeof COMPLEXITY_METRICS)[number];
/**
 * The complexity metrics the lens Hotspots weighs against the changes (`lens-hotspots.ts`): the ones that say how hard a
 * type is to change. The size of its interface (`members`) and its coupling (`fanIn`, `fanOut`) stay in the lens
 * Complexity.
 */
export const HOTSPOT_METRICS = ["complexity", "cognitive", "complexityMax", "lines"] as const satisfies readonly ComplexityMetric[];
export type HotspotMetric = (typeof HOTSPOT_METRICS)[number];
/** What the lens Layers colours by (`lens-layers.ts`). */
export const LAYER_METRICS = ["layer", "role"] as const;
export type LayerMetric = (typeof LAYER_METRICS)[number];
/**
 * What the lens Effects shows: `effects` every token, or one token (`unclassified` is the token
 * `unknown`: an outside call no rule classifies); `logging` are the street lamps.
 */
export const EFFECT_METRICS = ["effects", "database", "network", "io", "messaging", "cache", "serialization", "logging", "unclassified"] as const;
export type EffectMetric = (typeof EFFECT_METRICS)[number];
/** The sight of the lens Wiring: `made` who builds it, `container` the registrations of the container. */
export const WIRING_METRICS = ["made", "container"] as const;
export type WiringMetric = (typeof WIRING_METRICS)[number];
/** The sight of the lens Security: `entrances` per building, `routes` the HTTP routes as signs. */
export const SECURITY_METRICS = ["entrances", "routes"] as const;
export type SecurityMetric = (typeof SECURITY_METRICS)[number];
/**
 * The metric of a lens: what its colours show. A metric of another lens stays in the scene and has no effect there.
 * The sights of the lenses Effects, Wiring and Security came later: a view that does not know them shows
 * its default there, as for any metric of another lens.
 */
export const LENS_METRICS = [...COMPLEXITY_METRICS, ...LAYER_METRICS, ...EFFECT_METRICS, ...WIRING_METRICS, ...SECURITY_METRICS] as const;
export type LensMetric = (typeof LENS_METRICS)[number];

/** The metrics a lens takes, its default first; [] for a lens without metrics. */
export function metricsOfLens(lens: Lens): readonly LensMetric[] {
  if (lens === "complexity") return COMPLEXITY_METRICS;
  if (lens === "layers") return LAYER_METRICS;
  if (lens === "hotspots") return HOTSPOT_METRICS;
  if (lens === "effects") return EFFECT_METRICS;
  if (lens === "wiring") return WIRING_METRICS;
  if (lens === "security") return SECURITY_METRICS;
  return [];
}

/** The lenses that take a metric, in the order of `LENSES`. */
export const METRIC_LENSES: readonly Lens[] = LENSES.filter((lens) => metricsOfLens(lens).length > 0);

/** The metric a lens shows: the scene's when it belongs to the lens, else the lens's default; null for a lens without metrics. */
export function lensMetricOf(lens: Lens, metric: LensMetric | null | undefined): LensMetric | null {
  if (lens === "complexity") return metric && (COMPLEXITY_METRICS as readonly string[]).includes(metric) ? metric : "complexity";
  if (lens === "layers") return metric && (LAYER_METRICS as readonly string[]).includes(metric) ? metric : "layer";
  if (lens === "hotspots") return metric && (HOTSPOT_METRICS as readonly string[]).includes(metric) ? metric : "complexity";
  if (lens === "effects") return metric && (EFFECT_METRICS as readonly string[]).includes(metric) ? metric : "effects";
  if (lens === "wiring") return metric && (WIRING_METRICS as readonly string[]).includes(metric) ? metric : "made";
  if (lens === "security") return metric && (SECURITY_METRICS as readonly string[]).includes(metric) ? metric : "entrances";
  return null;
}

/**
 * The question of the lens Path (`Scene.path`): `gate` the way from the nearest gate (entry point) to the selection,
 * `between` the way from the first selected symbol to the second, `onward` what the selection leads to, in stages.
 * Absent: by the selection, `gate` for one symbol, `between` for two; without a selection the lens shows the gates.
 */
export const PATH_MODES = ["gate", "between", "onward"] as const;
export type PathMode = (typeof PATH_MODES)[number];

/**
 * The view of the lens Health (`Scene.healthView`): `compiler` the compiler's errors and warnings
 * per building, `refactor` the refactor list (complex methods no test aims at), `coverage` the measured test coverage
 * of a coverage file, `findings` the findings of the provider's insight producers: open, tolerated, resolved (AICB
 * 0.5.530.215; a view that does not know the value keeps its own choice, as for an absent field).
 * Absent: the view the window has (the user's choice, else the first one with data).
 */
export const HEALTH_VIEWS = ["compiler", "refactor", "coverage", "findings"] as const;
export type HealthView = (typeof HEALTH_VIEWS)[number];

/** The question the lens Path answers: the scene's mode, or the one the selection implies; `gates` without a selection. */
export function pathModeOf(path: PathMode | null | undefined, selected: number): PathMode | "gates" {
  if (selected === 0) return "gates";
  if (path) return path;
  return selected >= 2 ? "between" : "gate";
}

/** The direction a focus follows relations in: towards the selection, away from it, or both. */
export const FOCUS_DIRECTIONS = ["in", "out", "both"] as const;
export type Direction = (typeof FOCUS_DIRECTIONS)[number];

/** What a focus does with everything outside it: `dim` fades it, `isolate` hides it. */
export const FOCUS_RESTS = ["dim", "isolate"] as const;
export type FocusRest = (typeof FOCUS_RESTS)[number];

/** The deepest a focus follows relations (hops). */
export const FOCUS_DEPTH_MAX = 5;

export interface Focus {
  direction: Direction;
  /** Hops along edges, 1 = direct neighbours; 1 to `FOCUS_DEPTH_MAX`. */
  depth: number;
  /** Empty or missing = all kinds. */
  kinds?: KnownEdgeKind[];
  /** What happens to everything outside the focus. Position never changes. */
  rest: FocusRest;
}

/** How far the camera stands, from the whole land to one building up close. */
export const CAMERA_DISTANCES = ["land", "city", "district", "building", "close"] as const;
export type CameraDistance = (typeof CAMERA_DISTANCES)[number];

/** How the camera gets there: `fly` (default) animates, `cut` jumps. */
export const CAMERA_TRANSITIONS = ["fly", "cut"] as const;
export type CameraTransition = (typeof CAMERA_TRANSITIONS)[number];

export interface Camera {
  /** Symbols that must be in view. Empty = whole land. */
  frame: SymbolRef[];
  distance?: CameraDistance;
  /** `fly` (default) animates, `cut` jumps. */
  transition?: CameraTransition;
}

export interface OpenCode {
  symbol: SymbolRef;
  /** 1-based line inside the file of the symbol; default: start of the symbol. */
  line?: number;
}

export interface Mark {
  at: SymbolRef;
  /** Plain text, at most 200 characters. Shown as coming from the AI. */
  text: string;
}

export interface Scene {
  schema?: typeof SCENE_SCHEMA;
  select?: SymbolRef[];
  lens?: Lens;
  /** What the colours of the lens show (`LENS_METRICS`); `null` goes back to the lens's default. Kept when the lens changes. */
  metric?: LensMetric | null;
  /** The question of the lens Path (`PATH_MODES`); `null` goes back to the one the selection implies. Kept when the lens changes. */
  path?: PathMode | null;
  /**
   * The view of the lens Health (`HEALTH_VIEWS`). No `null`: absent keeps the view the window has. Kept when the lens
   * changes, like `metric`. Added later; a view that does not know it ignores it.
   */
  healthView?: HealthView;
  focus?: Focus | null;
  camera?: Camera | null;
  /** Code panel. `null` closes it. */
  open?: OpenCode | null;
  marks?: Mark[];
}

/** The fully resolved scene the view holds. All refs are IDs. */
export interface ResolvedScene {
  select: string[];
  lens: Lens;
  /** Absent: the lens's default (`lensMetricOf`). Optional, so the scene of a view that does not know it stays valid. */
  metric?: LensMetric;
  /** Absent: the question the selection implies (`pathModeOf`). Optional for the same reason as `metric`. */
  path?: PathMode;
  /** Absent: the window's own choice of the view of the lens Health. Optional for the same reason as `metric`. */
  healthView?: HealthView;
  focus: Focus | null;
  camera: Camera | null;
  open: OpenCode | null;
  marks: Mark[];
}

export const EMPTY_SCENE: ResolvedScene = Object.freeze({
  select: [],
  lens: "overview",
  focus: null,
  camera: null,
  open: null,
  marks: [],
}) as ResolvedScene;

export const DEFAULT_FOCUS: Focus = Object.freeze({ direction: "both", depth: 1, rest: "dim" }) as Focus;

/** Merge a partial scene into a resolved one. Does not resolve names; call after resolution. */
export function mergeScene(base: ResolvedScene, patch: Scene): ResolvedScene {
  const metric = patch.metric !== undefined ? patch.metric : base.metric;
  const path = patch.path !== undefined ? patch.path : base.path;
  const healthView = patch.healthView ?? base.healthView;
  return {
    select: patch.select !== undefined ? [...patch.select] : base.select,
    lens: patch.lens ?? base.lens,
    ...(metric ? { metric } : {}),
    ...(path ? { path } : {}),
    ...(healthView ? { healthView } : {}),
    focus: patch.focus !== undefined ? patch.focus : base.focus,
    camera: patch.camera !== undefined ? patch.camera : base.camera,
    open: patch.open !== undefined ? patch.open : base.open,
    marks: patch.marks !== undefined ? [...patch.marks] : base.marks,
  };
}

/** All symbol refs a scene mentions, for resolution and tour validation. */
export function sceneRefs(scene: Scene): SymbolRef[] {
  const refs: SymbolRef[] = [];
  if (scene.select) refs.push(...scene.select);
  if (scene.camera) refs.push(...scene.camera.frame);
  if (scene.open) refs.push(scene.open.symbol);
  if (scene.marks) refs.push(...scene.marks.map((m) => m.at));
  return refs;
}

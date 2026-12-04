/**
 * History with back and forward, as in a browser. It remembers whole views (selection, lens, focus),
 * not camera positions: going back frames the selection of that view again.
 *
 * Whether a view was seen in the city or on the map from above belongs to it: going back to a view shows it the
 * way it was left. Switching between city and map is no step of its own, so back never just flips the map.
 *
 * The same holds for the code: a view remembers the member that was open in it (the floor of an opened building),
 * and going back opens it again. Reading on to another member, or closing the code, is no step of its own;
 * otherwise back would walk through every member the code was scrolled past.
 */

import {
  lensMetricOf,
  pathModeOf,
  type Focus,
  type Lens,
  type HealthView,
  type LensMetric,
  type PathMode,
  type ResolvedScene,
} from "@codecivitas/core";

export interface HistoryView {
  select: string[];
  lens: Lens;
  /** What the colours of the lens showed (`scene.metric`); absent: the lens's default. */
  metric?: LensMetric;
  /** The question of the lens Path (`scene.path`); absent: the one the selection implies. */
  path?: PathMode;
  /** The view of the lens Health (`scene.healthView`); absent: the window's own choice. */
  healthView?: HealthView;
  focus: Focus | null;
  /** The view was last seen on the map from above. */
  map: boolean;
  /** Type or member whose code was open when the view was last seen; null: the code panel was closed. */
  open?: string | null;
}

export const HISTORY_MAX = 50;

export function viewOf(scene: ResolvedScene, map = false): HistoryView {
  return { select: [...scene.select], lens: scene.lens, ...(scene.metric ? { metric: scene.metric } : {}), ...(scene.path ? { path: scene.path } : {}), ...(scene.healthView ? { healthView: scene.healthView } : {}), focus: scene.focus ? { ...scene.focus, ...(scene.focus.kinds ? { kinds: [...scene.focus.kinds] } : {}) } : null, map, open: scene.open?.symbol ?? null };
}

/**
 * Same selection, lens, metric of the lens, question of the lens Path, view of the lens Health and focus. City or map, and the member open in
 * the code, do not make a different view; neither does a metric or question the lens does not use.
 */

export function sameView(a: HistoryView, b: HistoryView): boolean {
  return a.lens === b.lens && lensMetricOf(a.lens, a.metric) === lensMetricOf(b.lens, b.metric) && (a.lens !== "path" || pathModeOf(a.path, a.select.length) === pathModeOf(b.path, b.select.length)) && (a.lens !== "health" || (a.healthView ?? "") === (b.healthView ?? "")) && a.select.length === b.select.length && a.select.every((id, k) => id === b.select[k]) && sameFocus(a.focus, b.focus);
}

function sameFocus(a: Focus | null, b: Focus | null): boolean {
  if (a === null || b === null) return a === b;
  const ka = [...(a.kinds ?? [])].sort().join(",");
  const kb = [...(b.kinds ?? [])].sort().join(",");
  return a.direction === b.direction && a.depth === b.depth && a.rest === b.rest && ka === kb;
}

export class ViewHistory {
  private entries: HistoryView[] = [];
  private at = -1;

  get current(): HistoryView | null {
    return this.entries[this.at] ?? null;
  }
  get canBack(): boolean {
    return this.at > 0;
  }
  get canForward(): boolean {
    return this.at < this.entries.length - 1;
  }
  get size(): number {
    return this.entries.length;
  }

  /**
   * Records the view the window shows now. The same view again is no new entry; it only notes whether the view is
   * now seen in the city or on the map, and which member is open. A new view after going back drops the entries
   * ahead, as a browser does.
   */
  record(view: HistoryView): boolean {
    const current = this.current;
    if (current && sameView(current, view)) {
      current.map = view.map;
      if (view.open !== undefined) current.open = view.open;
      return false;
    }
    this.entries = this.entries.slice(0, this.at + 1);
    this.entries.push(view);
    if (this.entries.length > HISTORY_MAX) this.entries.shift();
    this.at = this.entries.length - 1;
    return true;
  }

  /** Every view, oldest first, and which one is shown: for the list of recent views. */
  get views(): readonly HistoryView[] {
    return this.entries;
  }
  get position(): number {
    return this.at;
  }

  /** Goes straight to one entry, as a long press on the back button does. */
  go(position: number): HistoryView | null {
    if (position < 0 || position >= this.entries.length) return null;
    this.at = position;
    return this.entries[position]!;
  }

  back(): HistoryView | null {
    if (!this.canBack) return null;
    return this.entries[--this.at]!;
  }

  forward(): HistoryView | null {
    if (!this.canForward) return null;
    return this.entries[++this.at]!;
  }

  clear(): void {
    this.entries = [];
    this.at = -1;
  }

  /**
   * A new analysis renamed types, districts or projects: every view remembered takes the new IDs, so going back
   * shows the renamed building instead of nothing. An ID without a new one stays; going back then selects what is
   * still there.
   */
  follow(next: (id: string) => string | undefined): void {
    const one = (id: string) => next(id) ?? id;
    for (const v of this.entries) {
      v.select = v.select.map(one);
      if (typeof v.open === "string") v.open = one(v.open);
    }
  }
}

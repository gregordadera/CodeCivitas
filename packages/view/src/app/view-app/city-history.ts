/**
 * What changed in the city, as the view app (`ViewApp`) heard it from the server: the changes since the previous
 * analysis or the last visit (lens Changes), the city chronicle, the history of the sources (lens Hotspots, "changed
 * together"), the buildings under construction and the signs in the code.
 */

import {
  churnFits,
  type ChronicleInfo,
  type CityChanges,
  type CityChurn,
  type ChurnInfo,
  type CodeSignsOfType,
  type ConstructionInfo,
  decodeChurn,
  type EncodedCityChurn,
  type CityPackage,
} from "@codecivitas/core";
import { DEFAULT_CHANGES_FILTER, type ChangesFilter } from "../changes.js";
import { visitBasis, type VisitBasis } from "../chronicle.js";
import type { HotspotHistory } from "../hotspots.js";
import { constructionSites } from "../construction.js";
import { signMarksOf } from "../type-facts.js";
import type { ViewAppHost } from "./host.js";

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type CityHistoryHost = Pick<
  ViewAppHost,
  | "byId"
  | "city"
  | "current"
  | "emit"
  | "paintedTogether"
  | "renderer"
  | "repaint"
  | "togetherOn"
  | "updateStates"
>;

export class CityHistory {
  /** The changes since the previous analysis per building (lens "changes"), as the server sent them. */
  cityChanges: CityChanges | null = null;
  cityChangesPending = false;
  /** Counts the `changes` messages, so the window rebuilds what depends on them. */
  cityChangesNo = 0;
  /** What the lens "changes" shows; a setting of the view, not of the scene. */
  changesShown: ChangesFilter = { ...DEFAULT_CHANGES_FILTER };
  /** The city chronicle as the server sent it last; `chronicleReceived`: a `chronicle` message came at all. */
  chronicleInfo: ChronicleInfo | null = null;
  chronicleReceived = false;
  chronicleNo = 0;
  /** Buildings under construction as the last `construction` message said, and how many came. */
  constructionInfo: ConstructionInfo | null = null;
  constructionNo = 0;
  /**
   * The history of the sources for the lens Hotspots (`churn`): what the server said last and for which city
   * (`churnFor`; a new city makes it stale), the columns shown (of this city, or carried over from the city before by
   * ID until its own come: `churnCarried`), and how many messages came.
   */
  private churnInfo: ChurnInfo | null = null;
  private churnFor: CityPackage | null = null;
  churnShown: CityChurn | null = null;
  churnCarried = false;
  churnNo = 0;

  constructor(private readonly host: CityHistoryHost) {}

  /**
   * The history of the sources for the lens Hotspots, for the city shown: what the server said last for it, and the
   * columns when they fit it (its own, or those of the city before taken over by ID until its own come).
   */
  get hotspotHistory(): HotspotHistory {
    const info = this.churnFor === this.host.city ? this.churnInfo : null;
    const churn = this.churnShown && churnFits(this.host.city, this.churnShown) ? this.churnShown : null;
    const carried = churn !== null && this.churnCarried;
    return { info, churn, carried, updating: churn !== null && (carried || info?.state === "pending") };
  }

  /** Counts the `churn` messages and the cities, so the window rebuilds what depends on the history. */
  get churnVersion(): number {
    return this.churnNo;
  }

  /** The history as received, for the card: its columns and pairs are of this city unless `carried`. */
  get togetherHistory(): { churn: CityChurn | null; carried: boolean } {
    return { churn: this.churnShown && churnFits(this.host.city, this.churnShown) ? this.churnShown : null, carried: this.churnCarried };
  }

  /** The city chronicle as the server sent it last; null without one (no solution, or an older server). */
  get chronicle(): ChronicleInfo | null {
    return this.chronicleInfo;
  }

  /** Counts the `chronicle` messages, so the window rebuilds what depends on them. */
  get chronicleVersion(): number {
    return this.chronicleNo;
  }

  /** Whether the lens Changes can show the changes since the last visit, and why not. */
  get visitBasis(): VisitBasis {
    return visitBasis(this.chronicleInfo, this.chronicleReceived);
  }

  /**
   * The changes per building the lens Changes shows: since the previous analysis, or since the user's last visit
   * (`ChangesFilter.visit`, the report of the city chronicle). Null when there is nothing to compare (yet).
   */
  get changes(): CityChanges | null {
    if (this.changesShown.visit) return this.chronicleInfo?.report?.city ?? null;
    return this.cityChanges;
  }

  /** The changes since the previous analysis, whatever the lens shows (the line of the window counts these). */
  get analysisChanges(): CityChanges | null {
    return this.cityChanges;
  }

  /** The server is still comparing: the changes follow in a moment. */
  get changesPending(): boolean {
    if (this.changesShown.visit) return !this.chronicleInfo?.report && this.visitBasis.pending;
    return this.cityChanges === null && this.cityChangesPending;
  }

  get changesVersion(): number {
    return this.cityChangesNo;
  }

  get changesFilter(): ChangesFilter {
    return this.changesShown;
  }

  /** Buildings under construction since the last commit; null without the message (an older server). */
  get construction(): ConstructionInfo | null {
    return this.constructionInfo;
  }

  /** Counts the `construction` messages, so the window rebuilds what depends on them. */
  get constructionVersion(): number {
    return this.constructionNo;
  }

  /** Narrows the lens "changes" (relation-only changes on or off). */
  setChangesFilter(filter: ChangesFilter): void {
    // Another basis is another set of changes: what depends on them is built again.
    if ((filter.visit === true) !== (this.changesShown.visit === true)) this.cityChangesNo++;
    this.host.togetherOn = false;
    this.changesShown = { ...filter };
    if (this.host.current.lens === "changes") {
      this.host.repaint();
      this.host.updateStates();
    }
    this.host.emit({ type: "changed" });
  }

  /**
   * The history of the sources for the city shown. Columns of this city replace what is shown; "none" takes it
   * away; "pending" (or a history for another city) keeps the one shown until the new one is there, so a new commit or
   * a new analysis paints anew without passing through daylight. A history that is not followed or refused comes as
   * "none" with its reason (`off`, `refused` with `refused`), said by `churnStateText`. `null`: no model, so no
   * history either; the lens waits for one (an older server sent null for "not followed": the words of waiting
   * name that too).
   */
  receiveChurn(encoded: EncodedCityChurn | null): void {
    const city = this.host.city;
    if (!encoded) {
      this.churnNo++;
      this.churnFor = city;
      this.churnInfo = null;
      this.churnShown = null;
      this.churnCarried = false;
      if ((this.host.current.lens === "hotspots" || this.host.togetherOn || this.host.paintedTogether) && city) {
        this.host.repaint();
        this.host.updateStates();
      }
      return;
    }
    const churn = decodeChurn(encoded);
    this.churnNo++;
    this.churnFor = city;
    this.churnInfo = churn.info;
    if (churnFits(city, churn)) {
      this.churnShown = churn;
      this.churnCarried = false;
    } else if (churn.info.state === "none") {
      this.churnShown = null;
      this.churnCarried = false;
    } else if (churn.info.state === "ready") {
      // Columns of another length: not of the city shown (it came late). Nothing said for this city then.
      this.churnInfo = null;
    }
    // Hotspots paints from the history; "changed together" too, in whatever lens: before the window hears of it.
    if ((this.host.current.lens === "hotspots" || this.host.togetherOn || this.host.paintedTogether) && city) {
      this.host.repaint();
      this.host.updateStates();
    }
  }

  /** The signs in the code of the last `codeSigns` message; null before one came. */
  codeSigns: CodeSignsOfType[] | null = null;

  /** Hands the renderer the marks of the signs in the code, in the city shown now. */
  applySignMarks(): void {
    if (!this.host.city) return;
    // Part generated code: panels on the top storey of those buildings.
    if (this.host.renderer.setPartGenerated) {
      const nodes = new Set<number>();
      for (const s of this.codeSigns ?? []) {
        const v = s.generated ? this.host.byId.get(s.id) : undefined;
        if (v !== undefined) nodes.add(v);
      }
      this.host.renderer.setPartGenerated(nodes);
    }
    if (!this.host.renderer.setSignMarks) return;
    this.host.renderer.setSignMarks(this.codeSigns ? signMarksOf(this.codeSigns, (id) => this.host.byId.get(id)) : null);
  }

  /** Hands the renderer the sites of the last `construction` message; a renderer without sites leaves them out. */
  applyConstruction(): void {
    if (!this.host.renderer.setConstruction || !this.host.city) return;
    this.host.renderer.setConstruction(constructionSites(this.host.city, this.constructionInfo, (id) => this.host.byId.get(id)));
  }
}

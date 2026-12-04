/**
 * The brownfields of the lens Changes in the city: keeps the frames of the renderer (`CityRenderer.setLotMarks`) in
 * step with the lens and the changes, and answers what lies under the pointer. No DOM; which lots are meant is
 * decided in `changes-lots.ts`.
 *
 * Outside the lens Changes there are no frames: brownfields are plain gravel, old and new alike. The frames another
 * lens puts on the ground (Architecture: districts and cities in cycles, `ViewApp.lensMarks`) go out with the same
 * call, since the renderer holds one set of frames.
 */

import type { CityChanges, CityPackage } from "@codecivitas/core";
import type { CityRenderer, LotMark } from "../render/types.js";
import { changeLotAt, changeLotMarks, changeLots, type ChangeLot } from "./changes-lots.js";

/** What the class reads of the view app; `ViewApp` fits. */
export interface ChangeMarksHost {
  readonly cityPackage: CityPackage | null;
  readonly scene: { lens: string };
  readonly changes: CityChanges | null;
  /** Frames of another lens, drawn as they are. */
  readonly lensMarks?: readonly LotMark[] | null;
  subscribe(listener: (event: { type: string }) => void): () => void;
}

const NONE: ChangeLot[] = [];

export class ChangeMarks {
  private shown: readonly ChangeLot[] = NONE;
  private shownIn: CityPackage | null = null;
  private shownExtra: readonly LotMark[] | null = null;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly app: ChangeMarksHost,
    private readonly renderer: Pick<CityRenderer, "setLotMarks" | "pickLot">,
  ) {
    this.unsubscribe = app.subscribe(() => this.sync());
  }

  /** The brownfields this analysis left, while the lens Changes shows them; empty otherwise. */
  get lots(): readonly ChangeLot[] {
    return this.shown;
  }

  /** Brings the frames in step with lens, city and changes. Does nothing when they are as they were. */
  sync(): void {
    const { app } = this;
    const city = app.cityPackage;
    const lots = app.scene.lens === "changes" ? changeLots(city, app.changes) : NONE;
    const extra = app.lensMarks ?? null;
    // A new city took the frames of the old one away (`load`).
    const sameExtra = extra === this.shownExtra && (extra === null || city === this.shownIn);
    if (sameExtra && (lots.length === 0 ? this.shown.length === 0 : lots === this.shown && city === this.shownIn)) return;
    this.shown = lots.length > 0 ? lots : NONE;
    this.shownIn = city;
    this.shownExtra = extra;
    const marks = [...(lots.length > 0 ? changeLotMarks(lots) : []), ...(extra ?? [])];
    this.renderer.setLotMarks?.(marks.length > 0 ? marks : null);
  }

  /**
   * The brownfield of this analysis under the pointer, or null: nothing is marked, the pointer is on a building, or
   * the renderer cannot say which lot lies there.
   */
  at(clientX: number, clientY: number): ChangeLot | null {
    if (this.shown.length === 0) return null;
    const hit = this.renderer.pickLot?.(clientX, clientY);
    return hit && hit.occupant === null ? changeLotAt(this.shown, hit.at.x, hit.at.z) : null;
  }

  dispose(): void {
    this.unsubscribe();
    this.renderer.setLotMarks?.(null);
  }
}

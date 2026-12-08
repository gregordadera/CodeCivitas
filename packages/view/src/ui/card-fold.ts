/**
 * The selection card folded to its title and its buttons. With the code below the city a narrow
 * window keeps a strip of the city (321 px at 375 × 812), and the full card took half of it. There the card shows
 * its title and its actions; a click on the title unfolds it for the selection shown. Closing the code makes it whole
 * again, and opening the code again folds it again. Decided here without DOM, drawn by `app/window/card.ts`.
 */
import type { Layout } from "./cockpit.js";

/** Below this height of the city a card folds also in a medium or wide window, when the code lies below the city. */
export const CARD_FOLD_CITY_BELOW = 300;

export interface CardFoldRoom {
  layout: Layout;
  /** The code panel takes the lower part of the free rectangle (`Zones.codeBelow`). */
  codeBelow: boolean;
  /** Height of the city in CSS pixels. */
  cityHeight: number;
}

/** Whether the card folds in this room: the code lies below the city, and the window is narrow or the city low. */
export function cardFolds(room: CardFoldRoom): boolean {
  return room.codeBelow && (room.layout === "narrow" || room.cityHeight < CARD_FOLD_CITY_BELOW);
}

/** `full`: no folding here. `folded`: title and buttons only. `open`: folding applies, the user unfolded it. */
export type CardFoldState = "full" | "folded" | "open";

/** What the user unfolded: kept for one selection while the code stays below the city. */
export class CardFold {
  private openFor: string | null = null;

  /** The state for the selection (its ids joined) in this room. A room without folding forgets the unfolding. */
  state(room: CardFoldRoom | null, selection: string): CardFoldState {
    if (room === null || !cardFolds(room)) {
      this.openFor = null;
      return "full";
    }
    return this.openFor === selection ? "open" : "folded";
  }

  /** Folds or unfolds the card of this selection; returns the new state. */
  toggle(room: CardFoldRoom | null, selection: string): CardFoldState {
    const now = this.state(room, selection);
    if (now === "full") return now;
    this.openFor = now === "folded" ? selection : null;
    return this.state(room, selection);
  }
}

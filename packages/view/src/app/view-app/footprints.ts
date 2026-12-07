/**
 * The agent's footprints and timeline in the view app (`ViewApp`): the last `trail` and `timeline` messages, aged on by
 * the server's clock, and the picture of the trail handed to the renderer (a setting of this window).
 */

import type { ServerMessage, TimelineWire, TrailSetupWire, TrailWire } from "@codecivitas/core";
import type { TrailPicture } from "../../render/types.js";
import { slabOfMember } from "../floors.js";
import {
  AgentColors,
  trailAgents,
  trailCardText,
  trailPicture,
  type TrailAgentRow,
  type TrailCardText,
} from "../trail.js";
import { timelinePanel, type TimelineFilter, type TimelinePanel } from "../timeline.js";
import type { ViewAppHost } from "./host.js";

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type FootprintsHost = Pick<
  ViewAppHost,
  | "byId"
  | "city"
  | "cut"
  | "emit"
  | "label"
  | "now"
  | "openType"
  | "renderer"
  | "stack"
>;

export class Footprints {
  /**
   * The agent's trail: the last `trail` message, the server's clock minus this
   * window's, how many came, and the picture handed to the renderer (as JSON, to tell a change). Footprints are a
   * setting of this window; the scene does not know them.
   */
  trailWire: TrailWire | null = null;
  private trailSetupInfo: TrailSetupWire | null = null;
  private trailOffset = 0;
  private trailNo = 0;
  trailDrawn = "";
  /** The picture handed to the renderer last: the legend reads it, so drawing the window never builds it again. */
  private trailPic: TrailPicture | null = null;
  private trailOn = true;
  trailTimer: ReturnType<typeof setInterval> | null = null;
  private readonly trailColors = new AgentColors();
  /** The agent's timeline: the last `timeline` message and the server's clock minus this window's at its time. */
  timelineWire: TimelineWire | null = null;
  timelineOffset = 0;
  timelineNo = 0;

  constructor(private readonly host: FootprintsHost) {}

  /** Footprints of the agents shown in the city (a setting of this window). */
  get footprints(): boolean {
    return this.trailOn;
  }

  setFootprints(on: boolean): void {
    if (on === this.trailOn) return;
    this.trailOn = on;
    this.trailNo++;
    this.applyTrail();
    this.host.emit({ type: "changed" });
  }

  /** The server's clock, as the ages of the trail are counted. */
  private trailNow(): number {
    return this.host.now() + this.trailOffset;
  }

  /** The agents with footprints, newest first, each with its colour. */
  get trailAgentRows(): TrailAgentRow[] {
    return trailAgents(this.trailWire, this.trailNow(), this.trailColors, (id) => this.host.label(id));
  }

  /** Where the trail comes from (the window's guide); null without a solution or from an older server. */
  get trailSetup(): TrailSetupWire | null {
    return this.trailSetupInfo;
  }

  /** Counts the trail messages and switches: a key for what shows the trail. */
  get trailVersion(): number {
    return this.trailNo;
  }

  /** Counts the timeline messages: a key for the panel that shows it. */
  get timelineVersion(): number {
    return this.timelineNo;
  }

  /** Whether the server sends a timeline (an older one does not). */
  get hasTimeline(): boolean {
    return this.timelineWire !== null;
  }

  /** The timeline as the panel shows it now, or null without one; colours are those of the footprints. */
  timelinePanel(filter: TimelineFilter): TimelinePanel | null {
    const offset = this.timelineOffset;
    return timelinePanel(this.timelineWire, this.host.now() + offset, filter, this.trailColors, (id) => this.host.label(id), (t) => t - offset);
  }

  /** The card's lines about a building's footprints. */
  trailCard(type: string): TrailCardText | null {
    return trailCardText(this.trailWire, type, this.trailNow(), this.trailColors);
  }

  /** The footprints the city shows now (mini map); none while switched off. */
  get trailPrints(): TrailPicture["prints"] {
    return this.trailPic?.prints ?? [];
  }

  /** What of the trail the city shows now (legend): nothing while switched off. */
  get trailShown(): { prints: number; glows: boolean; stale: boolean } {
    const picture = this.trailPic;
    return { prints: picture?.prints.length ?? 0, glows: (picture?.glows.length ?? 0) > 0, stale: picture?.prints.some((p) => p.stale) ?? false };
  }

  private trailPictureNow(): TrailPicture | null {
    if (!this.host.city || this.host.city.stage !== "full") return null;
    // In the opened building the floors are its slabs; elsewhere the place the server gave.
    const slabs = this.host.cut && this.host.stack ? { type: this.host.openType, stack: this.host.stack } : null;
    const shares = slabs
      ? (member: string): [number, number] | undefined => {
          const i = slabOfMember(slabs.stack, member);
          const slab = i >= 0 ? slabs.stack.slabs[i] : undefined;
          return slab ? [slab.from, slab.to] : undefined;
        }
      : undefined;
    return trailPicture(this.trailWire, this.trailNow(), this.trailColors, (id) => this.host.byId.get(id), shares);
  }

  /** Hands the renderer the trail as it is now; true when it changed. */
  applyTrail(): boolean {
    if (!this.host.renderer.setTrail) return false;
    const picture = (this.trailPic = this.trailOn ? this.trailPictureNow() : null);
    const key = picture ? JSON.stringify(picture) : "";
    if (key === this.trailDrawn) return false;
    this.trailDrawn = key;
    this.host.renderer.setTrail(picture);
    return true;
  }

  receiveTrail(m: ServerMessage & { type: "trail" }): void {
    this.trailWire = m.trail ?? null;
    this.trailSetupInfo = m.setup ?? null;
    if (this.trailWire) this.trailOffset = this.trailWire.view.at - this.host.now();
    this.trailNo++;
    this.applyTrail();
    // Footprints age on without a message: fresh to recent to earlier, and then away.
    const some = (this.trailWire?.view.buildings.length ?? 0) > 0;
    if (some && this.trailTimer === null) {
      this.trailTimer = setInterval(() => {
        if (this.applyTrail()) {
          this.trailNo++;
          this.host.emit({ type: "changed" });
        }
      }, 5000);
    } else if (!some && this.trailTimer !== null) {
      clearInterval(this.trailTimer);
      this.trailTimer = null;
    }
    this.host.emit({ type: "changed" });
  }
}

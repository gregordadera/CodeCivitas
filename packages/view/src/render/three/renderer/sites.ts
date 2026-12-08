/**
 * Buildings under construction in the 3D city: the sites as set, their picture for this moment, and the timer for the
 * next change that comes by itself.
 */

import { nextSiteChange, sitePicture, type ConstructionSites } from "../../construction.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeSitesHost = Pick<
  RendererHost,
  | "applyAgentTags"
  | "applyFacades"
  | "canAnimate"
  | "frameCount"
  | "invalidate"
>;

/** Building sites. */
export class ThreeSites {
  private siteTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeSitesHost,
  ) {}

  setConstruction(sites: ConstructionSites | null): void {
    if (!this.st.index) return;
    const some = sites !== null && (sites.buildings.length > 0 || sites.districts.length > 0);
    if (!some && !this.st.sites) return;
    this.st.sites = some ? sites : null;
    // The first picture stands at once, as everything that was there before the window opened.
    this.applySites(this.host.frameCount > 0 && this.host.canAnimate());
  }

  /** Makes the picture of the sites for this moment and hands it to the layers. */
  private applySites(animate: boolean): void {
    const index = this.st.index;
    if (!index) return;
    const now = Date.now();
    this.st.sitePic = this.st.sites ? sitePicture(index.city, this.st.sites, now) : null;
    this.st.siteLayer?.set(this.st.sitePic, performance.now(), animate);
    this.host.applyFacades();
    this.host.applyAgentTags();
    this.clearSiteTimer();
    const next = this.st.sites ? nextSiteChange(index.city, this.st.sites, now) : null;
    // A course of a facade, or workers that go: the picture changes by itself then, and only then. At most once a
    // second: many young sites at different times would otherwise draw a new picture every few milliseconds.
    if (next !== null) {
      this.siteTimer = setTimeout(() => {
        this.siteTimer = null;
        this.applySites(this.host.canAnimate());
      }, Math.max(1000, next - now + 20));
    }
    this.st.viewDirty = true; // summarised districts open by their size on screen
    this.host.invalidate();
  }

  clearSiteTimer(): void {
    if (this.siteTimer !== null) clearTimeout(this.siteTimer);
    this.siteTimer = null;
  }
}

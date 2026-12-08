/**
 * The layers of the 3D city: built from the retained city and runtime state (never patched after a context loss),
 * disposed, and handed what was set since: states and colours, labels of arcs and tags of agents, facades of building
 * sites, the opened building, the mark of pointing.
 */

import { NodeKind } from "@codecivitas/core";
import { AIRPORT } from "../../airport.js";
import { growthShare, type GrowthShare } from "../../growth.js";
import { specialSceneOf } from "../../special-places.js";
import type { Vec3 } from "../../math.js";
import { NodeState, type ArcLabel } from "../../types.js";
import { arcAnchor } from "../../arc-geometry.js";
import { AGENT_COLOR } from "../../town-colors.js";
import { AirportLayer } from "../airport.js";
import { ArcLayer } from "../arcs.js";
import { BuildingLayer } from "../buildings.js";
import { CutawayLayer } from "../cutaway.js";
import { SITE_COLORS, SiteLayer } from "../construction.js";
import { settle } from "../still-scene.js";
import { TrailLayer } from "../trail.js";
import { LitMarkLayer } from "../lit-marks.js";
import { PointerLayer } from "../pointer-mark.js";
import { pointerTarget, samePointer } from "../../pointer-mark.js";
import { DRAG_COLORS, PreviewLayer } from "../drag.js";
import { DecorLayer, SkyLayer } from "../ground.js";
import { LabelLayer, type Tag } from "../labels.js";
import { LandscapeLayer } from "../landscape.js";
import { LifeLayer } from "../life.js";
import { ParkFurnitureLayer } from "../park-furniture.js";
import { PlateLayer } from "../plates.js";
import { SpecialPlacesLayer } from "../special-places.js";
import { StreetLayer } from "../street-furniture.js";
import { THEME, THEME_NIGHT } from "../theme.js";
import type { RendererHost } from "./host.js";
import type { RendererState } from "./state.js";

/** Height above the ground of a label that stands at a ground point (`ArcLabel.at`), in metres. */
const GROUND_LABEL_LIFT = 2;

/** What this part reads and calls of the renderer and its other parts (`host.ts`). */
export type ThreeLayersHost = Pick<
  RendererHost,
  | "applyDetail"
  | "clearOccluderOutline"
  | "invalidate"
>;

/** The layers of the scene. */
export class ThreeLayers {
  constructor(
    private readonly st: RendererState,
    private readonly host: ThreeLayersHost,
  ) {}

  /** Hands the opened building to its layer: as slabs in the city, closed on the map from above. */
  applyCutaway(animate: boolean): void {
    const { index, cutLayer } = this.st;
    if (!index || !cutLayer) return;
    const cut = this.st.mapOn ? null : this.st.cut;
    let base = "#888888";
    if (cut) {
      const palette = this.st.colorPalette ?? index.city.palette;
      base = palette[this.st.colors ? this.st.colors[cut.node]! : index.city.color[cut.node]!] ?? base;
    }
    cutLayer.set(cut, base, animate);
    // The signs in the code at its floors.
    this.st.labels?.setFloorSigns(cut);
    this.st.labelsStale = true;
    // The opened building stands without its scaffold: the floors are what is read.
    this.st.siteLayer?.setStates(this.st.drawnStates, this.openedNode);
  }

  /** Hands the target to its layer (a hidden node has none); true when what is drawn changed. Writes uniforms only. */
  applyPointer(): boolean {
    const layer = this.st.pointerLayer;
    if (!layer) return false;
    const target = pointerTarget(this.st.index?.city ?? null, this.st.drawnStates, this.st.pointerNode);
    if (samePointer(layer.target, target)) return false;
    layer.set(target);
    return true;
  }

  /** The facades of the buildings under construction; those of a summarised district while it shows its sites. */
  applyFacades(): void {
    const { buildings, siteLayer } = this.st;
    if (!buildings) return;
    const codes = new Map<number, number>();
    for (const f of this.st.sitePic?.facades ?? []) if (f.code > 0 && (!siteLayer || siteLayer.isOpen(f.slot))) codes.set(f.node, f.code);
    buildings.setWork(codes);
  }

  /**
   * Hands the build-up to what sits on or at a building and is not drawn by the shader of the buildings: scaffolds
   * and their workers, names and signs, the marks over lit buildings, the mark of pointing, the trail, the slabs of
   * the opened building. With every frame while a build-up runs, and once when it is over: everything stands again.
   */
  applyGrowth(): void {
    const starts = this.st.growStarts;
    const kind = this.st.index?.city.kind;
    let share: GrowthShare | null = null;
    if (starts && kind && this.st.growClock.running) {
      // Read when asked: a layer that writes itself anew within a frame (a layout of the names) gets the same clock.
      const time = this.st.shared["uGrowTime"]!;
      const rise = this.st.shared["uGrowRise"]!;
      share = (node) => (kind[node] === NodeKind.Building ? growthShare(time.value as number, starts[node]!, rise.value as number) : 1);
    }
    this.st.siteLayer?.setGrowth(share);
    this.st.labels?.setGrowth(share);
    this.st.litLayer?.setGrowth(share);
    this.st.pointerLayer?.setGrowth(share);
    this.st.trailLayer?.setGrowth(share);
    this.st.cutLayer?.setGrowth(share);
  }

  /** The opened building as it is drawn: open in the city, closed on the map. */
  get openedNode(): number {
    return this.st.mapOn ? -1 : (this.st.cut?.node ?? -1);
  }

  /** The colour a building has at the moment: that of the lens if one colours it, else that of the package. */
  colorOfNode(node: number): string {
    const index = this.st.index;
    if (!index) return "#888888";
    const palette = this.st.colorPalette ?? index.city.palette;
    return palette[this.st.colors ? this.st.colors[node]! : index.city.color[node]!] ?? "#888888";
  }

  /**
   * The names on signs that are not names of nodes: each agent above its aircraft while it stands at its stand, and
   * abroad the neighbour countries and the border crossings (not at the lowest graphics level, where no post stands).
   */
  applyAgentTags(): void {
    const { traffic, labels } = this.st;
    if (!labels) return;
    const tags: Tag[] = (traffic?.aircraft ?? [])
      .filter((a) => a.phase === "gate" && a.name !== "")
      .map((a) => ({ text: a.name, anchor: [a.x, AIRPORT.aircraft.height + 1.4, a.z] as Vec3, extent: AIRPORT.aircraft.length, color: AGENT_COLOR.day, colorNight: AGENT_COLOR.night, thin: true }));
    // Small aircraft carry a name only while those of several agents stand there.
    traffic?.padNames().forEach((text, k) => {
      const a = traffic.shuttles[k]!;
      const size = AIRPORT.shuttle.scale;
      if (text !== "") tags.push({ text, anchor: [a.x, AIRPORT.aircraft.height * size + 1.2, a.z] as Vec3, extent: AIRPORT.aircraft.length * size, color: AGENT_COLOR.day, colorNight: AGENT_COLOR.night, thin: true });
    });
    if (this.st.land && this.st.level > 1) for (const t of this.st.land.tags) tags.push({ text: t.text, anchor: t.anchor, extent: t.extent, color: THEME.labelRegion, colorNight: THEME_NIGHT.labelRegion ?? THEME.labelRegion, thin: true });
    // The words of building sites: the sign of a summarised district, a pit of new files.
    for (const t of this.st.sitePic?.tags ?? []) tags.push({ text: t.text, anchor: t.anchor, extent: t.extent, color: SITE_COLORS.ink, colorNight: SITE_COLORS.inkNight, max: 34 });
    labels.setTags(tags);
    this.st.labelsStale = true;
    this.st.dirty = true;
  }

  rebuildScene(): void {
    this.disposeScene();
    const { index, atlas, rig } = this.st;
    if (!index || !atlas || !rig) return;
    const colors = this.st.themeColors;
    this.st.sky = new SkyLayer(this.st.shared, colors);
    this.st.plates = new PlateLayer(index, this.st.shared, colors);
    this.st.decor = new DecorLayer(index, this.st.shared, colors);
    this.st.buildings = new BuildingLayer(index, this.st.shared, colors);
    this.st.life = new LifeLayer(index, this.st.shared, this.st.daylight.dusk, colors, this.st.land);
    this.st.furniture = new ParkFurnitureLayer(index, this.st.shared, colors);
    this.st.street = new StreetLayer(index, this.st.shared, colors, this.st.land?.ways ?? []);
    this.st.arcLayer = new ArcLayer(index, this.st.viewport, this.st.daylight.dusk);
    this.st.labels = new LabelLayer(index, atlas, this.st.daylight.dusk, this.st.daylight.night, colors);
    if (this.st.signMarks) this.st.labels.setMarks(this.st.signMarks);
    if (this.st.partGenerated) this.st.buildings.setPartGenerated(this.st.partGenerated);
    this.st.cutLayer = new CutawayLayer(index, this.st.shared, colors, (node) => this.st.buildings?.setOpen(node));
    this.st.scene.add(this.st.sky.mesh, this.st.plates.mesh, this.st.decor.mesh, this.st.buildings.group, this.st.life.group, this.st.furniture.group, this.st.street.group, this.st.cutLayer.mesh, this.st.arcLayer.mesh, this.st.labels.mesh);
    if (this.st.land) {
      this.st.landLayer = new LandscapeLayer(this.st.land, this.st.shared, colors);
      this.st.scene.add(this.st.landLayer.group);
    }
    const places = specialSceneOf(index.city);
    if (places.sites.length > 0) {
      this.st.special = new SpecialPlacesLayer(places, this.st.shared, colors);
      this.st.scene.add(this.st.special.group);
    }
    if (this.st.traffic) {
      this.st.airport = new AirportLayer(this.st.traffic.site, this.st.shared, colors);
      this.st.scene.add(this.st.airport.group);
      this.st.trafficVersion = this.st.trafficStanding = -1; // written anew with the next frame
    }
    this.st.dragLayer = new PreviewLayer(index, this.st.shared, colors);
    this.st.scene.add(this.st.dragLayer.group);
    this.st.siteLayer = new SiteLayer(index, this.st.shared, colors);
    const viewport = this.st.viewport;
    this.st.trailLayer = new TrailLayer(index, this.st.shared, { get value() { return viewport.y; } });
    this.st.scene.add(this.st.trailLayer.group);
    if (this.st.trail) this.st.trailLayer.set(this.st.trail, this.st.drawnStates);
    this.st.litLayer = new LitMarkLayer(index, this.st.shared, this.st.shared["uViewport"]!);
    this.st.scene.add(this.st.litLayer.mesh);
    this.st.pointerLayer = new PointerLayer(this.st.shared, this.st.shared["uViewport"]!);
    this.st.scene.add(this.st.pointerLayer.group);
    this.st.scene.add(this.st.siteLayer.group);
    settle(this.st.scene);
    if (this.st.sitePic) this.st.siteLayer.set(this.st.sitePic, performance.now(), false);
    if (this.st.shown || this.st.lensMarks.length > 0) this.st.dragLayer.set(this.st.shown, this.st.lensMarks, (node) => this.colorOfNode(node));
    this.applyAgentTags();
    this.host.applyDetail();
    if (this.st.states || this.st.dragHidden.length > 0) this.applyStates();
    this.applyPointer();
    if (this.st.colors) {
      this.st.buildings.setColors(this.st.colors, this.st.colorPalette ?? index.city.palette);
      this.st.plates.setColors(this.st.colors, this.st.colorPalette ?? index.city.palette);
    }
    if (this.st.growStarts) this.st.buildings.setGrowth(this.st.growStarts);
    this.applyFacades();
    this.st.arcLayer.hold(this.st.growClock.running);
    if (this.st.arcs.length > 0) this.st.arcLayer.set(this.st.arcs);
    this.applyCutaway(false);
    this.applyArcLabels();
    if (this.st.growStarts) this.applyGrowth();
    this.st.viewDirty = true;
    this.st.labelsStale = true;
    this.host.invalidate();
  }

  /**
   * Hands the node states to every layer that shows them: those of the lens, with the buildings hidden that a
   * preview of a drag shows elsewhere as ghosts. `force` writes them also when the lens set none (a preview ended).
   */
  applyStates(force = false): void {
    const index = this.st.index;
    if (!index) return;
    let states = this.st.states;
    if (this.st.dragHidden.length > 0) {
      states = states ? states.slice() : new Uint8Array(index.city.nodeCount);
      for (const node of this.st.dragHidden) states[node] = states[node]! | NodeState.Hidden;
    } else if (!states && force) states = new Uint8Array(index.city.nodeCount);
    this.st.drawnStates = states;
    this.st.siteLayer?.setStates(states, this.openedNode);
    if (this.st.trail) this.st.trailLayer?.set(this.st.trail, states);
    this.st.litLayer?.set(states, (node) => this.colorOfNode(node));
    // A hidden node loses its mark, and gets it back when it shows again.
    this.applyPointer();
    if (!states) return;
    this.st.buildings?.setStates(states);
    this.st.plates?.setStates(states);
    this.st.decor?.setStates(states);
    this.st.life?.setStates(states);
    this.st.furniture?.setStates(states);
    this.st.street?.setStates(states);
    this.st.landLayer?.setStates(states);
    this.st.special?.setStates(states);
    if (this.st.labels) {
      // Selected buildings carry their name at any distance.
      const selected: number[] = [];
      for (let j = 0; j < index.buildingCount && selected.length < 24; j++) {
        const i = index.order[j]!;
        if (states[i]! & NodeState.Selected && !(states[i]! & NodeState.Hidden)) selected.push(i);
      }
      this.st.labels.setSelected(selected);
    }
  }

  applyArcLabels(): void {
    const { index, labels } = this.st;
    if (!index || !labels) return;
    const valid = this.st.arcLabels.filter((l) => Number.isInteger(l.node) && l.node >= 0 && l.node < index.city.nodeCount);
    // The words of a preview come first: they are what the user asked to see, and few.
    // On a plate with a rim in the accent: they read on meadow, road and roof alike, by day and at night.
    const words = (this.st.shown?.labels ?? []).map((l) => ({ node: l.node, text: l.text, anchor: l.anchor, color: DRAG_COLORS.ink, colorNight: DRAG_COLORS.inkNight, plate: true }));
    // A label with a ground point (the signs of the gates at the edge of a city) stands just above it.
    const anchor = (l: ArcLabel): [number, number, number] => (l.at && Number.isFinite(l.at.x) && Number.isFinite(l.at.z) ? [l.at.x, GROUND_LABEL_LIFT, l.at.z] : arcAnchor(index, l.node));
    labels.setBadges([...words, ...valid.map((l) => ({ node: l.node, text: l.text, anchor: anchor(l), ...(l.color ? { color: l.color } : {}) }))]);
    this.st.labelsStale = true;
  }

  disposeScene(): void {
    this.st.restFrames.reset();
    this.st.restCache?.release();
    this.host.clearOccluderOutline();
    this.st.occluder = -1;
    this.st.scene.clear();
    this.st.buildings?.dispose();
    this.st.plates?.dispose();
    this.st.labels?.dispose();
    this.st.arcLayer?.dispose();
    this.st.cutLayer?.dispose();
    this.st.sky?.dispose();
    this.st.decor?.dispose();
    this.st.life?.dispose();
    this.st.furniture?.dispose();
    this.st.street?.dispose();
    this.st.street = null;
    this.st.airport?.dispose();
    this.st.airport = null;
    this.st.dragLayer?.dispose();
    this.st.dragLayer = null;
    this.st.siteLayer?.dispose();
    this.st.siteLayer = null;
    this.st.trailLayer?.dispose();
    this.st.trailLayer = null;
    this.st.litLayer?.dispose();
    this.st.litLayer = null;
    this.st.pointerLayer?.dispose();
    this.st.pointerLayer = null;
    this.st.landLayer?.dispose();
    this.st.landLayer = null;
    this.st.special?.dispose();
    this.st.special = null;
    this.st.buildings = this.st.plates = this.st.labels = this.st.arcLayer = this.st.cutLayer = this.st.sky = this.st.decor = this.st.life = this.st.furniture = null;
  }

  updateWorld(): void {
    const { index, rig } = this.st;
    if (!index || !rig) return;
    const [x, z, w, d] = [index.city.lot[0] ?? 0, index.city.lot[1] ?? 0, index.city.lot[2] ?? 1, index.city.lot[3] ?? 1];
    rig.setWorld(x, z, x + w, z + d, this.st.grid, index.city.bounds.maxHeight, [this.st.traffic?.site.bounds, this.st.land?.reach]);
    this.st.shared["uHeightRef"]!.value = Math.max(1, index.city.bounds.maxHeight);
    const extent = Math.max(100, w, d);
    this.st.shared["uFogNear"]!.value = extent * 1.5;
    this.st.shared["uFogFar"]!.value = extent * 5;
  }
}

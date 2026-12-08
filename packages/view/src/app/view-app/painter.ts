/**
 * What the lens of the view app (`ViewApp`) paints: daylight, arcs with labels and colours handed to the renderer
 * (`repaint`), and the state of every node (`updateStates`): what the lens marks, plus selected, hovered and the station of
 * the first start.
 */

import { cityGraph, NodeKind, type Arc, type CityPackage, type ViewReport } from "@codecivitas/core";
import { bodyHeightOf } from "../../render/cutaway.js";
import { timeOfDay, type LensLight } from "../../render/daylight.js";
import { NodeState, type LotMark } from "../../render/types.js";
import { slabOfMember } from "../floors.js";
import { paintMemberRelations, type MemberPaint } from "../member-arcs.js";
import { RelationsLens, type RelationPaint, type RelationsContext } from "../relations.js";
import { paintUnused } from "../unused.js";
import { paintComplexity, shownMetric } from "../complexity.js";
import { paintLayers, shownLayerMetric } from "../layers.js";
import { paintChanges } from "../changes.js";
import { paintImpact } from "../impact.js";
import { paintArchitecture } from "../architecture.js";
import { paintPath } from "../path.js";
import { paintUnderstood } from "../understood.js";
import { paintHotspots, shownHotspotMetric } from "../hotspots.js";
import { paintDomain } from "../domain-lens.js";
import { paintRoutes, paintSecurity, securitySightOf } from "../security-lens.js";
import { paintEffects } from "../effects-lens.js";
import { paintWiring } from "../wiring-lens.js";
import { paintHealth } from "../health-lens.js";
import { analysisCycleArcs } from "../cycles-facts.js";
import type { ViewAppHost } from "./host.js";

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type LensPainterHost = Pick<
  ViewAppHost,
  | "architecture"
  | "architectureShown"
  | "bridge"
  | "byId"
  | "changes"
  | "changesShown"
  | "checkSpecialHidden"
  | "city"
  | "codeFacts"
  | "current"
  | "domainPreview"
  | "emit"
  | "factInput"
  | "firstStart"
  | "healthView"
  | "hotspotHistory"
  | "impact"
  | "impactShown"
  | "keptElsewhere"
  | "look"
  | "memberFocus"
  | "memberName"
  | "memberPending"
  | "memberRelations"
  | "nextId"
  | "paintCutaway"
  | "pathAnswer"
  | "pathView"
  | "renderer"
  | "selectedIndices"
  | "stack"
  | "switchMap"
  | "togetherPaint"
  | "understoodData"
  | "understoodOn"
  | "unusedShown"
>;

export class LensPainter {
  states = new Uint8Array(0);
  readonly relations: RelationsLens;
  paint: RelationPaint | null = null;
  /** The renderer currently shows colours of the lens instead of the base colours. */
  coloured = false;
  /** The colours and the palette last handed to the renderer. */
  shownColors: Uint16Array | null = null;
  shownPalette: string[] | undefined = undefined;
  /** The main connections are known but wait until the buildings stand (see `repaint`). */
  arcsHeld = false;
  hovered: number | null = null;
  spotlight: number | null = null;
  /** The buildings "grown anew" lights for a moment (`new-growth.ts`), with the city they are of. */
  newlyGrown: { city: CityPackage; nodes: readonly number[] } | null = null;
  /** Counts what the lens paints, so the mini map redraws its areas only when they changed. */
  paintNo = 0;
  memberPaint: MemberPaint | null = null;

  constructor(private readonly host: LensPainterHost) {
    this.relations = new RelationsLens(
      (requestId, query) => this.host.bridge.send({ type: "arcs.request", requestId, query }),
      () => this.host.nextId("a"),
    );
  }

  get arcs(): readonly Arc[] {
    return this.relations.arcs;
  }

  /** What the relations lens currently shows: mode, collapse level, number of arcs drawn, whether more exist. */
  get relationsInfo(): { mode: string; collapse: string; truncated: boolean; shown: number; pending: boolean; incoming: number; outgoing: number; member: string | null } {
    const mode = this.paint?.mode ?? "off";
    const shown = this.arcsHeld ? 0 : (this.paint?.arcs.length ?? 0);
    const focus = mode === "focus";
    const member = this.memberPaint ? this.host.memberFocus() : null;
    return {
      mode,
      collapse: member ? "building" : this.relations.collapse,
      truncated: focus && (this.paint?.truncated ?? false),
      shown,
      pending: this.relations.pending || this.host.memberPending,
      incoming: focus ? (this.paint?.incoming ?? 0) : 0,
      outgoing: focus ? (this.paint?.outgoing ?? 0) : 0,
      // The arcs are those of one member, starting at its floor: its name, e.g. "InvoiceService.Issue".
      member: member ? this.host.memberName(member.member) : null,
    };
  }

  /**
   * What the lens paints, for a second picture of the same city (the mini map): daylight, colour per node with its
   * palette, state bits per node as the lens sets them (without selection and hover). `version` changes whenever
   * any of it does, and with the appearance (`night`).
   */
  get lensPaint(): { version: number; daylight: LensLight; night: boolean; colors: Uint16Array | null; palette: readonly string[] | null; states: Uint8Array | null; strongest: boolean } {
    const p = this.paint;
    return { version: this.paintNo, daylight: p?.daylight ?? "day", night: this.host.look === "dark", colors: p?.colors ?? null, palette: p?.palette ?? null, states: p?.states ?? null, strongest: p?.strongest === true };
  }

  paintedTogether = false;

  hover(index: number | null): void {
    if (index === this.hovered) return;
    this.hovered = index;
    this.updateStates();
  }

  /** The frames a lens puts on the ground (Architecture: districts and cities in cycles); null for none. */
  get lensMarks(): readonly LotMark[] | null {
    const marks = this.paint?.marks;
    return marks && marks.length > 0 ? marks : null;
  }

  relationsContext(): RelationsContext {
    return { city: this.host.city, indexOf: (id) => this.host.byId.get(id), scene: this.host.current, night: this.host.look === "dark" };
  }

  /**
   * Hands the renderer what the relations lens shows: daylight, arcs with labels, colours.
   *
   * While the buildings rise, the main connections between cities wait: above empty plates they would connect
   * nothing. They appear when the city stands (`onFirstStart`). Arcs around a selection are shown at once,
   * because somebody asked for them.
   */
  repaint(): void {
    const ctx = this.relationsContext();
    // A chosen floor takes the place of the type: the arcs are those of the member and start at its floor.
    const focus = this.host.memberFocus();
    const relations = focus ? this.host.memberRelations.get(focus.member) : undefined;
    let member: MemberPaint | null = null;
    if (focus && relations && this.host.city) {
      const slab = this.host.stack?.slabs[slabOfMember(this.host.stack, focus.member)];
      const body = bodyHeightOf(this.host.city, focus.node);
      member = paintMemberRelations(ctx, { node: focus.node, typeId: focus.typeId, label: this.host.memberName(focus.member), relations, ...(slab ? { height: body * (1 - (slab.from + slab.to) / 2) } : {}) });
    }
    this.memberPaint = member;
    // The lens Unused needs no answer from the server: the city package carries what it shows.
    // The lens Changes neither: the server sent the changes per building with the analysis.
    const lens = this.host.current.lens;
    let paint = (this.paint =
      member ??
      (lens === "unused"
        ? paintUnused(this.host.city, this.host.unusedShown, this.host.keptElsewhere)
        : lens === "changes"
          ? paintChanges(this.host.city, this.host.changes, this.host.changesShown)
          : lens === "complexity"
            ? paintComplexity(this.host.city, shownMetric(this.host.city, this.host.current.metric))
            : lens === "layers"
              ? paintLayers(this.host.city, shownLayerMetric(this.host.current.metric))
              : lens === "impact"
                ? paintImpact(this.host.city, this.host.impact, this.host.impactShown)
                : lens === "architecture"
                  ? paintArchitecture(this.host.city, this.host.architecture, cityGraph(this.host.city), this.host.architectureShown, this.host.selectedIndices())
                  : lens === "path"
                    ? paintPath(this.host.city, this.host.pathAnswer, this.host.pathView)
                    : lens === "hotspots"
                      ? paintHotspots(this.host.city, this.host.hotspotHistory, shownHotspotMetric(this.host.city, this.host.current.metric))
                      : lens === "domain"
                        ? paintDomain(this.host.factInput, this.host.domainPreview)
                        : lens === "security"
                          ? securitySightOf(this.host.current.metric) === "routes"
                            ? paintRoutes(this.host.factInput)
                            : paintSecurity(this.host.factInput)
                          : lens === "health"
                            ? paintHealth(this.host.factInput, this.host.healthView)
                            : lens === "effects"
                              ? paintEffects(this.host.factInput, this.host.current.metric, this.host.selectedIndices())
                              : lens === "wiring"
                                ? paintWiring(this.host.factInput, this.host.current.metric, this.host.selectedIndices())
                                : this.relations.paint(ctx)));
    // The switch "What I know" colours the overview; any other lens ends it.
    if (this.host.understoodOn && lens !== "overview") this.host.understoodOn = false;
    if (this.host.understoodOn && this.host.understoodData && !member) paint = this.paint = paintUnderstood(this.host.city, this.host.understoodData, (id) => this.host.byId.get(id));
    // "Changed together" in place of everything drawn, also the relations of a member: never mixed with code relations.
    const together = this.host.togetherPaint();
    this.paintedTogether = together !== null;
    if (together) paint = this.paint = together;
    // The lens Architecture draws the closed path of the selection's cycle as the analysis states it.
    if (!member && !together && lens === "architecture" && this.host.city && this.host.codeFacts.facts) {
      const ring = analysisCycleArcs(this.host.city, this.host.codeFacts.facts, this.host.selectedIndices(), (id) => this.host.byId.get(id));
      if (ring.length > 0) paint = this.paint = { ...paint, arcs: [...paint.arcs, ...ring] };
    }
    this.paintNo++;
    this.host.paintCutaway();
    if (!this.host.city) return;
    this.arcsHeld = paint.mode !== "focus" && together === null && paint.arcs.length > 0 && this.host.firstStart.phase === "growing";
    this.host.renderer.setDaylight(timeOfDay(this.host.look, paint.daylight));
    this.host.renderer.setArcs(this.arcsHeld ? [] : paint.arcs, this.arcsHeld ? [] : paint.labels);
    // A lens keeps its colours per package and metric (Complexity, Layers): the same arrays again are not written again.
    if ((paint.colors || this.coloured) && (paint.colors !== this.shownColors || paint.palette !== this.shownPalette)) this.host.renderer.setColors(paint.colors, paint.palette);
    this.coloured = paint.colors !== null;
    this.shownColors = paint.colors;
    this.shownPalette = paint.palette;
  }

  /** What the relations lens marks (dimmed, hidden, highlighted), plus selected and hovered. */
  updateStates(): void {
    const city = this.host.city;
    if (!city) return;
    const states = this.states;
    const lens = this.paint?.states;
    if (lens && lens.length === states.length) states.set(lens);
    else states.fill(0);
    for (const i of this.host.selectedIndices()) states[i] = states[i]! | NodeState.Selected;
    if (this.spotlight !== null && this.spotlight < states.length) states[this.spotlight] = states[this.spotlight]! | NodeState.Highlighted;
    // "Grown anew": lit over whatever the lens dims, so they are found again; what the lens hides stays hidden.
    if (this.newlyGrown && this.newlyGrown.city === city) for (const i of this.newlyGrown.nodes) if (i < states.length) states[i] = (states[i]! & ~NodeState.Dimmed) | NodeState.Highlighted;
    if (this.hovered !== null && this.hovered < states.length) states[this.hovered] = states[this.hovered]! | NodeState.Hovered;
    this.host.renderer.setStates(states);
    this.host.checkSpecialHidden();
  }

  visibleCounts(): ViewReport["visible"] {
    let buildings = 0;
    let dimmed = 0;
    const city = this.host.city;
    if (city) {
      for (let i = 0; i < city.nodeCount; i++) {
        if (city.kind[i] !== NodeKind.Building) continue;
        if (this.states[i]! & NodeState.Hidden) continue;
        buildings++;
        if (this.states[i]! & NodeState.Dimmed) dimmed++;
      }
    }
    const paint = this.paint;
    const focus = paint?.mode === "focus";
    return { buildings, dimmed, incoming: focus ? paint.incoming : 0, outgoing: focus ? paint.outgoing : 0, ...(focus && paint.truncated ? { truncated: true } : {}) };
  }

  /** Lights the buildings "grown anew" (`new-growth.ts`), or none with null. */
  markNew(city: CityPackage | null, nodes: readonly number[] | null): void {
    this.newlyGrown = city && nodes && nodes.length > 0 ? { city, nodes } : null;
    this.updateStates();
  }

  /** The first start changed what it shows: light up the node of its station, tell the shell. */
  onFirstStart(): void {
    // The first flight shows the city from the side; it does not run on the map.
    if (this.host.firstStart.phase === "flight") this.host.switchMap(false);
    if (this.arcsHeld && this.host.firstStart.phase !== "growing") this.repaint();
    if (this.host.firstStart.spotlight !== this.spotlight) {
      this.spotlight = this.host.firstStart.spotlight;
      this.updateStates();
    }
    this.host.emit({ type: "changed" });
  }
}

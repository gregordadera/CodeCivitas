/**
 * The opened building of the view app (`ViewApp`): the type whose code the panel shows, its members as floors, the
 * member being read, and the callers and callees of one member, whose arcs start at its floor in the relations lens.
 */

import {
  type CityChanges,
  NodeKind,
  type CityPackage,
  type MemberRelation,
  type MemberRelations,
  type SourceText,
  type TypeDetails,
  type CoverageInfo,
} from "@codecivitas/core";
import { bodyHeightOf, type Cutaway } from "../../render/cutaway.js";
import { NodeState } from "../../render/types.js";
import { memberLabel, memberRows, type Floor } from "../../ui/code.js";
import { readableName } from "../../ui/generated-names.js";
import { floorTarget, floorTitle, layoutFloors, paintFloors, type FloorLens, type FloorStack } from "../floors.js";
import { unusedStage } from "../unused.js";
import { complexityCarriers, slabComplexity } from "../floors.js";
import { changesOn } from "../changes.js";
import { floorChanges, floorChangesLegend, type FloorChanges } from "../floor-changes.js";
import { floorSigns } from "../floor-signs.js";
import type { LegendItem } from "../../ui/panels.js";
import { touchedSlabs } from "../construction.js";
import { floorVerdicts, type FloorVerdict } from "../unused-verdict.js";
import { mainFileIndex } from "../../ui/type-files.js";
import { effectFilterOf } from "../effects-lens.js";
import { coverageIdentity } from "../coverage-lens.js";
import { factFloorClass, factFloorLegend, FACT_FLOOR_IDLE, hasKinds, type FactFloorMode } from "../floor-facts.js";
import type { ViewAppHost } from "./host.js";

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type OpenedBuildingHost = Pick<
  ViewAppHost,
  | "applyTrail"
  | "askDetails"
  | "bridge"
  | "byId"
  | "changes"
  | "city"
  | "codeFacts"
  | "constructionInfo"
  | "current"
  | "emit"
  | "facts"
  | "flushAcks"
  | "healthView"
  | "idOf"
  | "keptElsewhere"
  | "label"
  | "map"
  | "memberPaint"
  | "nextId"
  | "paint"
  | "renderer"
  | "repaint"
  | "selectedIndices"
  | "trailWire"
  | "updateStates"
  | "userAction"
>;

export class OpenedBuilding {
  /** Latest source and member requests: older answers are dropped. */
  sourceRequest: string | null = null;
  memberRequest: string | null = null;
  /**
   * The opened building: type and file of the source text the panel shows (as the server named them), the
   * details of that type, and its members as a stack of floors.
   */
  openType: string | null = null;
  private openFile = 0;
  private openDetails: TypeDetails | null = null;
  stack: FloorStack | null = null;
  /** A source request is on its way: which type and member the panel shows is not known yet. */
  private sourcePending = false;
  /** Last details answer; it often arrives before the source text says which type is open. */
  lastDetails: TypeDetails | null = null;
  /** What the details asked for last knew of the coverage (`coverageIdentity`); null before the first message. */
  private coverageShown: string | null = null;
  /** Member being read as the code panel reports it, and the slab under the pointer. */
  private readingId: string | null = null;
  floorHover: number | null = null;
  /** What the renderer shows as the opened building. */
  cut: Cutaway | null = null;
  /** Callers and callees per member, as far as asked for; cleared with a new city. */
  readonly memberRelations = new Map<string, MemberRelations>();
  readonly memberRequests = new Map<string, string>();
  /** The floors show the kind of each method by name where they would show visibility (a setting of the window). */
  private floorKindsOn = false;

  constructor(private readonly host: OpenedBuildingHost) {}

  /**
   * The opened building as floors, for the shell (legend, hover, clicks): null while no building is open or its
   * members are not known yet. `arcs` is true while the arcs start at a floor.
   */
  get floors(): { type: string; node: number; stack: FloorStack; lens: FloorLens; marks?: FloorVerdict[]; complexityUnknown?: boolean; complexityNone?: boolean; changeItems?: LegendItem[]; arcs: boolean; partial: boolean; counts: boolean } | null {
    const cut = this.cut;
    if (!cut || !this.stack || !this.openType || !this.openDetails) return null;
    const lens = this.floorLens();
    const changes = lens === "changes" ? this.floorChangesShown() : null;
    return {
      type: this.openType,
      node: cut.node,
      stack: this.stack,
      lens,
      ...(lens === "unused" ? { marks: [...new Set(this.floorMarks(cut.node)?.values() ?? [])] } : {}),
      ...(lens === "complexity" ? this.floorComplexity(this.stack) : {}),
      ...(changes ? { changeItems: floorChangesLegend(this.stack.slabs, changes) } : {}),
      ...(lens === "fact" ? { factItems: factFloorLegend(this.factFloorMode()!, this.stack.slabs.flatMap((s) => s.members), this.factFloorOptions().factClass ?? null, effectFilterOf(this.host.current.metric)) } : {}),
      arcs: this.host.memberPaint !== null,
      partial: this.stack.slabs.some((s) => s.file !== this.openFile),
      counts: this.openDetails.members.some((m) => m.callers !== undefined),
    };
  }

  /**
   * Height in metres at which the anchor line of the code panel ends at the opened building: the middle of the
   * floor being read. Undefined when nothing is read or the floors are not shown (map from above): then the roof.
   */
  get readingHeight(): number | undefined {
    const mark = this.host.map ? null : (this.cut?.mark ?? null);
    const slab = mark === null ? undefined : this.cut!.slabs[mark];
    return slab ? (slab.bottom + slab.top) / 2 : undefined;
  }

  /** The member being read in the opened building (its floor is marked), with its type; null when none (proposals on floors). */
  get readingFloor(): { type: string; floor: Floor; relations: MemberRelations | null } | null {
    const m = this.readingId && this.openType ? this.openDetails?.members.find((x) => x.id === this.readingId) : undefined;
    return m ? { type: this.openType!, floor: memberRows(this.openDetails).find((f) => f.id === m.id)!, relations: this.memberRelations.get(m.id) ?? null } : null;
  }

  /** Callers and callees of the member the arcs start from, for a list; null without such a member. */
  get memberFocusRelations(): MemberRelations | null {
    const focus = this.host.memberPaint ? this.memberFocus() : null;
    return focus ? (this.memberRelations.get(focus.member) ?? null) : null;
  }

  /** Slab of the opened building under the pointer (`CityRenderer.pickSlab`), or null. */
  hoverFloor(slab: number | null): void {
    if (slab === this.floorHover) return;
    this.floorHover = slab;
    this.paintCutaway();
  }

  /**
   * The code panel reports the member being read (scrolling, or a jump): the mark at the building moves there at
   * once. The scene follows a moment later with `noteOpen`. No second computation of the reading line here.
   */
  noteReading(memberId: string | null): void {
    if (memberId === this.readingId) return;
    this.readingId = memberId;
    this.paintCutaway();
  }

  /** The member a click on a slab goes to, with its type; null for a slab without a place in the source. */
  floorAt(slab: number): { type: string; floor: Floor } | null {
    const floor = floorTarget(this.stack, slab);
    return floor && this.openType ? { type: this.openType, floor } : null;
  }

  /** What a slab is called under the pointer: "Issue · public method · 24 lines". */
  floorTitle(slab: number): string {
    if (!this.openType || !this.openDetails) return "";
    return floorTitle(this.stack, slab, this.host.label(this.openType), {
      files: this.openDetails.files.map((f) => f.path),
      shownFile: this.openFile,
      relations: this.memberFocusRelations,
      typeId: this.openType,
      verdicts: this.cut ? this.floorMarks(this.cut.node) : null,
      complexity: this.floorLens() === "complexity",
      changes: this.floorLens() === "changes" ? this.floorChangesShown() : null,
    });
  }

  /** Lens Complexity: whether some floors of the opened building lack a value, and whether some have no code paths. */
  private floorComplexity(stack: FloorStack): { complexityUnknown: boolean; complexityNone: boolean } {
    const carriers = complexityCarriers(stack);
    const shown = stack.slabs.map((s) => slabComplexity(s, carriers));
    return { complexityUnknown: shown.includes("unknown"), complexityNone: shown.includes("none") };
  }

  /** How the floors of the opened building are coloured: by relations, by the verdict of the analysis, else by visibility. */
  private floorLens(): FloorLens {
    return this.factFloorMode() !== null ? "fact" : this.baseFloorLens();
  }

  private baseFloorLens(): FloorLens {
    if (this.host.current.lens === "relations") return "relations";
    if (this.host.current.lens === "complexity") return "complexity";
    // Lens Changes: the floors say which members are new, changed or stayed, once there is a comparison.
    if (this.host.current.lens === "changes" && this.host.changes) return "changes";
    return this.host.current.lens === "unused" && unusedStage(this.host.city) === 2 ? "unused" : "visibility";
  }

  /**
   * Lens Changes: what the floors of the opened building show (new, changed and unchanged members, those that went),
   * from the changes shown (since the last analysis or since the last visit). Kept per changes and type.
   */
  private floorChangesShown(): FloorChanges | null {
    const changes = this.host.changes;
    const type = this.openType;
    if (!changes || !type || !this.host.city) return null;
    if (this.floorChangesKey?.changes === changes && this.floorChangesKey.type === type && this.floorChangesKey.city === this.host.city) return this.floorChangesKey.value;
    const node = this.host.byId.get(type);
    const entry = node === undefined ? undefined : changesOn(this.host.city, changes)?.byNode.get(node);
    const value = floorChanges(changes, entry, type);
    this.floorChangesKey = { changes, type, city: this.host.city, value };
    return value;
  }

  private floorChangesKey: { changes: CityChanges; type: string; city: CityPackage; value: FloorChanges } | null = null;

  /** Lens Unused, stage 2: the marks on the members of the opened building; null in every other case. */
  private floorMarks(node: number): Map<string, FloorVerdict> | null {
    if (this.floorLens() !== "unused" || !this.openDetails) return null;
    return floorVerdicts(this.host.city, node, this.openDetails.members, this.host.keptElsewhere);
  }

  /**
   * The member to open at a building that is the far end of an arc from a floor (flow C): the one with
   * the most places in the code. Null if the node is no such end.
   */
  relatedAt(index: number): MemberRelation | null {
    return this.host.memberPaint?.ends.get(index) ?? null;
  }

  /** The details of the building opened (its floors), or null. */
  get openTypeDetails(): TypeDetails | null {
    return this.openDetails;
  }

  /** The floors show the kind of each method by name (where they would show visibility). */
  get floorKinds(): boolean {
    return this.floorKindsOn;
  }

  setFloorKinds(on: boolean): void {
    if (this.floorKindsOn === on) return;
    this.floorKindsOn = on;
    this.paintCutaway();
    this.host.emit({ type: "changed" });
  }

  /** The mode of the floors from the lens data, or null where the floors show something else. */
  private factFloorMode(): FactFloorMode | null {
    const lens = this.host.current.lens;
    if (lens === "security" && this.host.codeFacts.facts?.security) return "security";
    // AICB 0.5.530.215: the effects of each member, the findings of each member.
    if (lens === "effects" && this.host.codeFacts.facts?.effects) return "effects";
    if (lens === "health") {
      const view = this.host.healthView;
      if (view === "refactor" && this.host.codeFacts.facts?.refactor) return "refactor";
      if (view === "compiler" && this.host.facts?.diagnostics && this.host.facts.diagnostics.verdict !== "notRun") return "compiler";
      if (view === "coverage" && this.host.codeFacts.coverage?.state === "ready") return "coverage";
      if (view === "findings" && this.host.codeFacts.facts?.findings) return "findings";
      return null;
    }
    if (this.floorKindsOn && hasKinds(this.openDetails) && this.baseFloorLens() === "visibility") return "kinds";
    return null;
  }

  /**
   * Opens the code panel at a type or member (ID). `line` is a line in the file, `file` one of the files of a
   * partial type. The answer arrives as a `source` event; an older answer that arrives later is dropped.
   */
  openCode(id: string, where: { line?: number; file?: number } | number = {}): void {
    const { line, file } = typeof where === "number" ? { line: where, file: undefined } : where;
    this.host.current = { ...this.host.current, open: line === undefined ? { symbol: id } : { symbol: id, line } };
    this.requestSource(id, line, file);
    this.host.userAction("open", id);
  }

  /**
   * The code panel moved to another member or line within the text it already has: the scene says so (the LLM
   * sees it in `look`), without asking the server again.
   */
  noteOpen(id: string, line?: number): void {
    const open = this.host.current.open;
    if (open && open.symbol === id && open.line === line) return;
    const other = open?.symbol !== id;
    this.host.current = { ...this.host.current, open: line === undefined ? { symbol: id } : { symbol: id, line } };
    // Another member is the chosen floor now: in the relations lens the arcs start there.
    if (other && this.host.current.lens === "relations") this.refreshOpened();
    this.host.userAction("open", id);
  }

  closeCode(): void {
    this.sourceRequest = null;
    this.host.current = { ...this.host.current, open: null };
    this.clearOpened();
    this.host.emit({ type: "source", source: null });
    this.host.userAction("open");
  }

  /** Members by name for the search; the answer arrives as a `members` event. */
  findMembers(query: string, limit = 20): void {
    const requestId = this.host.nextId("m");
    this.memberRequest = requestId;
    this.host.bridge.send({ type: "members.request", requestId, query, limit });
  }

  /**
   * Who calls a member and what it calls, for the code panel and for the arcs from a floor; the answer arrives as
   * a `memberRelations` event. Asked once per member and city: a known answer is handed out again.
   */
  requestMemberRelations(id: string): void {
    const known = this.memberRelations.get(id);
    if (known) {
      queueMicrotask(() => this.host.emit({ type: "memberRelations", relations: known }));
      return;
    }
    for (const asked of this.memberRequests.values()) if (asked === id) return;
    const requestId = this.host.nextId("r");
    this.memberRequests.set(requestId, id);
    this.host.bridge.send({ type: "member.relations.request", requestId, id });
  }

  /** The source text arrived: it names the type and file the panel shows, and the member that was asked for. */
  sourceArrived(source: SourceText): void {
    this.sourcePending = false;
    const type = source.type ?? null;
    this.openFile = source.file ?? 0;
    this.readingId = source.member ?? null;
    if (type !== this.openType) {
      this.openType = type;
      this.openDetails = null;
      this.stack = null;
      this.floorHover = null;
      if (type !== null && this.lastDetails?.id === type) this.setOpenDetails(this.lastDetails, false);
      else if (type !== null && this.host.byId.has(type)) this.host.askDetails(type);
    }
    this.refreshOpened();
    this.host.flushAcks();
  }

  /**
   * A coverage message came. The coverage of a type and its members travels with `details`, so
   * once the coverage is another one (another file or measurement, other stale files, or none any more) the details
   * of the opened building and of the selected one are asked for again: its floors and its card follow at once,
   * without opening it again. The same coverage sent once more (every look of the server) asks nothing.
   */
  coverageArrived(info: CoverageInfo | null): void {
    if (info?.state === "pending") return;
    const identity = coverageIdentity(info);
    if (identity === this.coverageShown) return;
    const first = this.coverageShown === null;
    this.coverageShown = identity;
    // The first one after the start answers nothing yet: details asked for later carry it.
    if (first && info === null) return;
    const ids = new Set<string>();
    if (this.openType !== null && this.host.byId.has(this.openType)) ids.add(this.openType);
    const selected = this.host.selectedIndices();
    if (selected.length === 1 && this.host.city?.kind[selected[0]!] === NodeKind.Building) ids.add(this.host.idOf(selected[0]!));
    for (const id of ids) this.host.askDetails(id);
  }

  /** The members of the opened type are known: they become the floors. */
  setOpenDetails(details: TypeDetails, paint = true): void {
    this.openDetails = details;
    this.stack = layoutFloors(memberRows(details));
    if (paint) this.refreshOpened();
  }

  /** Nothing is open any more. */
  clearOpened(paint = true): void {
    const was = this.openType !== null || this.sourcePending;
    this.openType = null;
    this.openDetails = null;
    this.stack = null;
    this.readingId = null;
    this.floorHover = null;
    this.sourcePending = false;
    if (paint && was) this.refreshOpened();
  }

  /** Back and forward: the code that was open in a view, or none. */
  restoreOpen(symbol: string | null): void {
    if (symbol === (this.host.current.open?.symbol ?? null)) return;
    if (symbol === null) {
      this.sourceRequest = null;
      this.host.current = { ...this.host.current, open: null };
      this.clearOpened();
      this.host.emit({ type: "source", source: null });
    } else {
      this.host.current = { ...this.host.current, open: { symbol } };
      this.requestSource(symbol);
    }
  }

  /** What is open or chosen changed: ask for what is missing and paint arcs, states and floors anew. */
  private refreshOpened(): void {
    this.requestMemberArcs();
    this.host.repaint();
    this.host.updateStates();
  }

  /**
   * The member whose relations the lens shows instead of those of its type: a member is open, the relations lens
   * is on, and the selection is empty or the opened building itself. With something else selected the lens
   * answers for the selection, as always.
   */
  memberFocus(): { member: string; node: number; typeId: string } | null {
    const s = this.host.current;
    const city = this.host.city;
    if (s.lens !== "relations" || !s.open || this.sourcePending || !this.openType || s.open.symbol === this.openType) return null;
    if (!city || city.stage !== "full") return null;
    const node = this.host.byId.get(this.openType);
    if (node === undefined || city.kind[node] !== NodeKind.Building) return null;
    if (s.select.length > 1 || (s.select.length === 1 && s.select[0] !== this.openType)) return null;
    return { member: s.open.symbol, node, typeId: this.openType };
  }

  /** True while it is not known yet what the arcs from a floor will be; a scene is confirmed only after. */
  get memberPending(): boolean {
    const s = this.host.current;
    if (s.lens !== "relations" || !s.open) return false;
    if (this.sourcePending) return true;
    const focus = this.memberFocus();
    return focus !== null && !this.memberRelations.has(focus.member);
  }

  requestMemberArcs(): void {
    const focus = this.memberFocus();
    if (focus && !this.memberRelations.has(focus.member)) this.requestMemberRelations(focus.member);
  }

  /** "InvoiceService.Issue" for a member of the opened type. */
  memberName(id: string): string {
    const type = this.openType ? this.host.label(this.openType) : "";
    const m = this.openDetails?.members.find((x) => x.id === id);
    return m ? readableName(`${type}.${memberLabel(m.name, m.kind, type)}`) : type;
  }

  /** Hands the renderer the opened building: floors, colours by lens, the mark and the slab under the pointer. */
  paintCutaway(): void {
    const city = this.host.city;
    const node = this.openType ? this.host.byId.get(this.openType) : undefined;
    let cut: Cutaway | null = null;
    if (city && city.stage === "full" && node !== undefined && city.kind[node] === NodeKind.Building &&
        !((this.host.paint?.states?.[node] ?? 0) & NodeState.Hidden) && this.stack && this.stack.slabs.length > 0) {
      const focus = this.host.memberPaint ? this.memberFocus() : null;
      cut = paintFloors(this.stack, {
        node,
        height: bodyHeightOf(city, node),
        lens: this.floorLens(),
        verdicts: this.floorMarks(node),
        changes: this.floorLens() === "changes" ? this.floorChangesShown() : null,
        file: this.openFile,
        chosen: focus?.member ?? null,
        reading: this.readingId,
        hover: this.floorHover,
        relations: focus ? (this.memberRelations.get(focus.member) ?? null) : null,
        typeId: this.openType!,
        construction: touchedSlabs(this.stack, this.host.constructionInfo?.types.find((t) => t.id === this.openType)?.parts),
        signs: floorSigns(this.stack, this.openDetails?.signs),
        ...this.factFloorOptions(),
      });
    }
    if (cut === null && this.cut === null) return;
    this.cut = cut;
    this.host.renderer.setCutaway(cut);
    // The lit floors of a footprint follow the slabs of the opened building.
    if (this.host.trailWire) this.host.applyTrail();
  }

  /** The floors from the lens data: what each member shows. */
  private factFloorOptions(): { factClass?: ReturnType<typeof factFloorClass>; factIdle?: string } {
    const mode = this.factFloorMode();
    if (mode === null || !this.openDetails) return {};
    return { factClass: factFloorClass(mode, this.openDetails, this.host.facts, effectFilterOf(this.host.current.metric)), factIdle: FACT_FLOOR_IDLE };
  }

  requestSource(id: string, line?: number, file?: number): void {
    this.sourcePending = true;
    // A partial type opens at its main file (named like the type, else the largest), not at the first by name.
    if (file === undefined && line === undefined && this.lastDetails?.id === id && this.lastDetails.files.length > 1) {
      const main = mainFileIndex(this.lastDetails.files, this.lastDetails.qualifiedName);
      if (main > 0) file = main;
    }
    const requestId = (this.sourceRequest = this.host.nextId("s"));
    this.host.bridge.send({ type: "source.request", requestId, id, ...(line !== undefined ? { line } : {}), ...(file !== undefined ? { file } : {}), changes: true });
  }
}

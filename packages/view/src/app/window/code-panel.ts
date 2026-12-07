/**
 * The code panel beside the city: opening a building, the member being read, and following relations from member to
 * member with the way back (`Esc`).
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { NodeKind } from "@codecivitas/core";
import { memberRows, type Floor } from "../../ui/code.js";
import { CodePanel } from "../../ui/code-panel.js";
import { SourceEditor } from "../../ui/source-editor.js";
import { mainFileIndex } from "../../ui/type-files.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

/** Scrolling the code tells the scene which member is read, once the scrolling has settled. */
const READING_NOTE_MS = 800;
/** Steps `Esc` can lead back along relations that were followed from member to member. */
const TRAIL_MAX = 30;

export function setupCodePanel(ctx: WindowContext): void {
  const {
    doc, $, canvas, renderer, bridge, lacks, app, relationsById, relationsAsked, detailsOf, city, single, say,
  } = ctx;
  share(ctx, {
    get readingMember() { return readingMember; },
    set readingMember(value) { readingMember = value; },
    get cardMembers() { return cardMembers; },
    get typeSimpleName() { return typeSimpleName; },
    get code() { return code; },
    get openMember() { return openMember; },
    get openBuilding() { return openBuilding; },
    get toggleCode() { return toggleCode; },
    get trail() { return trail; },
    get trailType() { return trailType; },
    set trailType(value) { trailType = value; },
    get followedAt() { return followedAt; },
    set followedAt(value) { followedAt = value; },
    get goToMember() { return goToMember; },
    get follow() { return follow; },
    get stepBack() { return stepBack; },
  });

  // --- code panel -------------------------------------------------------------------------------------------

  /** Member being read in the code panel, marked in the card's member list. */
  let readingMember: string | null = null;
  const cardMembers = new Map<string, HTMLElement>();
  let readingTimer: ReturnType<typeof setTimeout> | undefined;
  const typeSimpleName = (typeId: string) => {
    const i = app.indexOf(typeId);
    return i === undefined ? "" : app.labelOf(i);
  };
  const sourceEditor = lacks("save") ? null : new SourceEditor(doc, bridge, say, (target) => {
    if (code.showing?.type === target.id && code.showing.file === target.file) {
      app.openCode(target.id, { file: target.file, line: target.line });
    }
  });
  const code = new CodePanel(doc, $("code"), $("anchor") as unknown as SVGSVGElement, {
    ...(sourceEditor ? { localSource: (target, editor) => sourceEditor.open(target, editor) } : {}),
    typeName: (id) => detailsOf(id)?.qualifiedName ?? (app.indexOf(id) !== undefined ? app.label(id) : null),
    files: (id) => detailsOf(id)?.files ?? null,
    floors: (id, file) => {
      const d = detailsOf(id);
      return d ? memberRows(d).filter((m) => m.file === file) : null;
    },
    needDetails: (id) => app.requestDetails(id),
    relations: (id) => relationsById.get(id) ?? null,
    needRelations: (id) => {
      if (relationsAsked.has(id)) return;
      relationsAsked.add(id);
      app.requestMemberRelations(id);
    },
    openRelated: (r) => follow(r.type, r.id),
    openKin: (r) => follow(r.type, r.id),
    openFile: (id, file) => app.openCode(id, { file }),
    reading: (typeId, floor, line, jumped, placed) => {
      const was = readingMember;
      readingMember = floor?.id ?? null;
      // The mark at the opened building follows at once; the anchor ends at the floor being read.
      app.noteReading(readingMember);
      code.updateAnchor();
      for (const [id, e] of cardMembers) e.classList.toggle("current", id === readingMember);
      // The card offers proposals on the floor being read.
      if (readingMember !== was) {
        ctx.renderCard();
        ctx.renderCodeTools();
      }
      clearTimeout(readingTimer);
      // Where the panel put the text is what was opened (by the user or the agent), not something the user read.
      if (placed) return;
      const note = () => (floor ? app.noteOpen(floor.id) : app.noteOpen(typeId, line));
      if (jumped) note();
      else readingTimer = setTimeout(note, READING_NOTE_MS);
    },
    showInCity: (id) => {
      const i = app.indexOf(id);
      if (i !== undefined) app.select(i, { fly: true });
    },
    close: () => app.closeCode(),
    resized: () => {
      ctx.layoutZones();
      ctx.renderMap();
    },
    say,
    anchor: (id) => {
      const i = app.indexOf(id);
      if (i === undefined) return null;
      // At the floor being read while the building shows its floors, else at the roof.
      return renderer.screenPoint(i, app.floors?.type === id ? app.readingHeight : undefined);
    },
  });
  /** Goes to a member: within the text shown if it is there, else asks the server. */
  const openMember = (typeId: string, floor: Floor) => {
    if (code.showing?.type === typeId && code.jump(floor)) return;
    app.openCode(floor.id);
  };
  /** Opens a building: its code next to the city, the camera close enough to read its floors. */
  const openBuilding = (index: number, symbol = app.idOf(index)) => {
    trail.length = 0;
    // A partial type opens at its main file, not at the first of its files by name.
    const d = symbol === app.idOf(index) ? detailsOf(symbol) : null;
    const main = d && d.files.length > 1 ? mainFileIndex(d.files, d.qualifiedName) : -1;
    app.openCode(symbol, main > 0 ? { file: main } : {});
    app.frameOpened(index);
  };
  /** Opens the code of the selected building, or closes it (C). */
  function toggleCode() {
    if (code.isOpen) return app.closeCode();
    const i = single();
    if (i !== null && city()?.kind[i] === NodeKind.Building) openBuilding(i);
    else say(w("selectBuildingCode"));
  }

  // Following relations from member to member (flow C): a click on the far end of an arc from a floor, or
  // on a member in the bar of the code panel. `Esc` leads back along the same way, step by step.
  const trail: { type: string; member: string }[] = [];
  let trailType: string | null = null;
  let followedAt = -Infinity;
  /** Shows a member: in the code if its type is open, else at its building, which becomes the selection. */
  const goToMember = (typeId: string, memberId: string) => {
    trailType = typeId;
    const floor = memberRows(detailsOf(typeId)).find((f) => f.id === memberId);
    if (code.showing?.type === typeId) {
      if (!floor || !code.jump(floor)) app.openCode(memberId);
      return;
    }
    const i = app.indexOf(typeId);
    if (i !== undefined) app.select(i);
    app.openCode(memberId);
    if (i !== undefined) app.frameOpened(i);
  };
  function follow(typeId: string, memberId: string) {
    const from = code.showing?.type;
    const at = app.scene.open?.symbol;
    if (from !== undefined && at !== undefined) {
      trail.push({ type: from, member: at });
      if (trail.length > TRAIL_MAX) trail.shift();
    }
    followedAt = performance.now();
    goToMember(typeId, memberId);
  }
  /** One step back along the relations that were followed. False if there is none. */
  const stepBack = (): boolean => {
    const previous = trail.pop();
    if (!previous) return false;
    goToMember(previous.type, previous.member);
    return true;
  };
  renderer.onCameraChange(() => code.updateAnchor());
  // Opening the panel narrows the city (CSS); redraw the anchor once the renderer has taken the new size.
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => requestAnimationFrame(() => code.updateAnchor())).observe(canvas);
}

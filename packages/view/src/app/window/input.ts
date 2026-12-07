/**
 * Input: the pointer in the city (signs, floors, clicks, the card of a road), the keys of the window and of a tour,
 * driving with the keyboard.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { NodeKind, type CityPackage } from "@codecivitas/core";
import { driveInput, isDriveKey, isViewKey } from "../../render/drive.js";
import { domainHover } from "../domain-lens.js";
import { packageAuditLines, routesHover, securityHover, securitySightOf } from "../security-lens.js";
import { effectsHover } from "../effects-lens.js";
import { wiringHover } from "../wiring-lens.js";
import { healthHover } from "../health-lens.js";
import { attachBuildDrag } from "../build-drag.js";
import { closeMenus, h } from "../../ui/dom.js";
import { ownsHomeKeys } from "../key-scope.js";
import { singleKeyBlocked } from "../single-keys.js";
import { hoverText } from "../../ui/places.js";
import { isSearchKey } from "../../ui/structure-panel.js";
import { complexityHover, shownMetric } from "../complexity.js";
import { shownLayerMetric } from "../layers.js";
import { impactHover } from "../impact.js";
import { architectureHover } from "../architecture.js";
import { hotspotsHover, shownHotspotMetric } from "../hotspots.js";
import { pathHover } from "../path.js";
import { changeLotHover, goneCard } from "../changes-lots.js";
import { constructionWord } from "../construction.js";
import { agentCallsLine, agentLine } from "../agents.js";
import { landCard, landHover } from "../../ui/land-text.js";
import type { LandFeature } from "../../render/types.js";
import { shiftLensOf } from "../lens-keys.js";
import { formatTime } from "../../i18n/i18n.js";
import { classText } from "../../i18n/core/layers.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

const CAMERA_NOTE_MS = 400;
/** A double click that follows a click on the far end of an arc belongs to that click. */
const FOLLOW_GUARD_MS = 600;

export function setupInput(ctx: WindowContext): void {
  const {
    doc, $, canvas, overlay, renderer, app, cockpit, city, go, say, setLens, back, forward, code, openMember,
    openBuilding, toggleCode, follow, stepBack, labelOfId, openBookmarkForm, search, toggleMap, openTodoForSelection,
    shortName, toggleBuild, buildUndo, buildRedo, renderBuild, toggleList, toggleStructure, welcome, tourSound,
    playback, setPresenting, tourBar, changeMarks, structurePanel, panelBox, panelChanged, togglePanel, closePanel,
    noticeBox, notice, focusZone, livePanels,
  } = ctx;
  share(ctx, {
    get lensHoverWord() { return lensHoverWord; },
    get noteCamera() { return noteCamera; },
  });

  // --- input ------------------------------------------------------------------------------------------------

  // Any input ends what the view does by itself (turning above the building land, first flight). Listening in
  // the capture phase of the document comes before every other handler, the camera's included. A click or key
  // that skipped the flight does nothing else.
  let skippedBy: Event | null = null;
  const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "NumLock", "ScrollLock", "ContextMenu"]);
  const rawInput = (e: Event) => {
    if (e instanceof KeyboardEvent && (e.ctrlKey || e.metaKey || e.altKey || MODIFIER_KEYS.has(e.key))) return;
    // The card after the first flight takes its own clicks and keys; anything else closes it. The tour bar's buttons
    // and its question field are no user input either (contracts, "Tours").
    // Nor the sound switch of the first flight and Tab to reach it, nor the key V, which switches the sound of whatever
    // runs (flight, tour, guide) and goes no further, wherever the focus is.
    if (!(e instanceof KeyboardEvent && singleKeyBlocked(e)) && tourSound.soundKey(e)) return;
    if ((e.target instanceof Node && (welcome.contains(e.target) || tourBar.contains(e.target))) || tourSound.spares(e)) return;
    skippedBy = app.userInput() === "flight" ? e : null;
    // The user works in the city: the notice of the chronicle may go by itself a while after (they saw it).
    if (!(e.target instanceof Node && noticeBox.contains(e.target))) notice.userInput();
  };
  doc.addEventListener("pointerdown", rawInput, true);
  doc.addEventListener("keydown", rawInput, true);
  doc.addEventListener("wheel", rawInput, { capture: true, passive: true });

  // Floors of the opened building: the pointer names the floor under it, a click goes to its member.
  const floorTip = $("floor-tip");
  let tipSlab: number | null = null;
  const hoverFloor = (slab: number | null, x: number, y: number) => {
    app.hoverFloor(slab);
    canvas.style.cursor = slab === null ? "" : "pointer";
    floorTip.hidden = slab === null;
    if (slab === null) return void (tipSlab = null);
    if (slab !== tipSlab) floorTip.textContent = app.floorTitle(slab);
    tipSlab = slab;
    const win = doc.defaultView;
    const w = floorTip.offsetWidth;
    floorTip.style.left = `${Math.max(4, Math.min((win?.innerWidth ?? 1e4) - w - 4, x + 14))}px`;
    floorTip.style.top = `${Math.max(4, y + 18 + floorTip.offsetHeight > (win?.innerHeight ?? 1e4) ? y - floorTip.offsetHeight - 10 : y + 18)}px`;
  };
  // Any place of the city: the pointer names it and says what it is, at once and everywhere. A road, a
  // bridge, a package or a border crossing is named the same way, though it is not a node (`feature`).
  const placeTip = $("place-tip");
  let tipNode: number | null = null;
  let tipFeature = "";
  /** What the lens says of a building in a few words (the sign under the pointer, the dots of the panel Structure). */
  const lensHoverWord = (c: CityPackage, building: number): string | null => {
    const lens = app.scene.lens;
    return lens === "complexity"
      ? complexityHover(c, building, shownMetric(c, app.scene.metric))
      : lens === "hotspots"
      ? hotspotsHover(c, app.hotspotHistory, building, shownHotspotMetric(c, app.scene.metric))
      : lens === "layers"
        ? classText(c, shownLayerMetric(app.scene.metric), building)
        : lens === "impact"
          ? impactHover(c, app.impact, building)
          : lens === "architecture"
            ? architectureHover(c, app.architecture, building)
            : lens === "path"
              ? pathHover(c, app.pathAnswer, building, app.pathView)
              : lens === "domain"
              ? domainHover(app.factInput, building, app.domainPreview)
              : lens === "security"
              ? securitySightOf(app.scene.metric) === "routes"
                ? routesHover(app.factInput, building)
                : securityHover(app.factInput, building)
              : lens === "health"
              ? healthHover(app.factInput, building, app.healthView)
              : lens === "effects"
              ? effectsHover(app.factInput, building)
              : lens === "wiring"
              ? wiringHover(app.factInput, building, app.scene.metric)
              : null;
  };
  const hoverPlace = (node: number | null, x: number, y: number, feature: LandFeature | null = null, words: string | null = null) => {
    const c = city();
    const key = words ?? (feature ? JSON.stringify(feature) : "");
    const base = !c ? null : (words ?? (feature ? landHover(c, feature) : node === null ? null : hoverText(c, node)));
    // A building under construction says so (the scaffold is not a node of its own).
    const site = c && !words && !feature && node !== null && c.kind[node] === NodeKind.Building ? constructionWord(app.construction, app.idOf(node)) : null;
    // The lenses that count add their word: "lines 1,234 · very high", "Domain, derived from names".
    const building = c && !words && !feature && node !== null && c.kind[node] === NodeKind.Building ? node : null;
    const lensWord = building === null || !c ? null : lensHoverWord(c, building);
    const text = base === null ? null : [base, lensWord, site].filter((t) => t).join(" · ");
    placeTip.hidden = text === null;
    if (text === null) {
      tipFeature = "";
      return void (tipNode = null);
    }
    if (node !== tipNode || key !== tipFeature || placeTip.textContent !== text) placeTip.textContent = text;
    tipNode = node;
    tipFeature = key;
    const win = doc.defaultView;
    const w = placeTip.offsetWidth;
    placeTip.style.left = `${Math.max(4, Math.min((win?.innerWidth ?? 1e4) - w - 4, x + 14))}px`;
    placeTip.style.top = `${Math.max(4, y + 18 + placeTip.offsetHeight > (win?.innerHeight ?? 1e4) ? y - placeTip.offsetHeight - 10 : y + 18)}px`;
  };
  const clickFloor = (slab: number) => {
    // Operating the building is a user activity like dragging the city.
    app.noteCamera();
    const target = app.floorAt(slab);
    if (!target) return say(w("memberPlaceUnknown"));
    openMember(target.type, target.floor);
  };

  // Landscape and abroad: a click on a road, a bridge, a package or a border crossing shows its card
  // next to the pointer. The card stays until the next click or key; nothing of it is a node, so the selection card
  // and the path bar stay with the city.
  const landCardBox = $("land-card");
  const closeLandCard = () => {
    landCardBox.hidden = true;
  };
  const openLandCard = (card: { title: string; kind: string; warning?: string | null; lines: readonly string[] }, x: number, y: number) => {
    landCardBox.textContent = "";
    landCardBox.append(h(doc, "div", { cls: "title", text: card.title }), h(doc, "div", { cls: "muted", text: card.kind }));
    if (card.warning) landCardBox.append(h(doc, "div", { cls: "warning", text: card.warning }));
    for (const line of card.lines) landCardBox.append(h(doc, "div", { cls: "line", text: line }));
    landCardBox.hidden = false;
    dropPlaceTip();
    const win = doc.defaultView;
    const w = landCardBox.offsetWidth;
    const hgt = landCardBox.offsetHeight;
    landCardBox.style.left = `${Math.max(4, Math.min((win?.innerWidth ?? 1e4) - w - 4, x + 16))}px`;
    landCardBox.style.top = `${Math.max(4, y + 20 + hgt > (win?.innerHeight ?? 1e4) ? y - hgt - 12 : y + 20)}px`;
  };
  const showLandCard = (feature: LandFeature, x: number, y: number): boolean => {
    const c = city();
    const plain = c ? landCard(c, feature) : null;
    if (!c || !plain) return false;
    // The package audit: a harbour lot with a known vulnerability says so on its card, in every lens.
    const audit = feature.kind === "package" ? packageAuditLines(app.codeFacts.facts, plain.title) : { lines: [] };
    const card = audit.lines.length > 0 ? { ...plain, lines: [...audit.lines, ...plain.lines], ...(audit.warning && !plain.warning ? { warning: audit.warning } : {}) } : plain;
    openLandCard(card, x, y);
    // A package or a crossing abroad selects the cities whose projects use it: they are what one can go to. A road
    // or a bridge between two cities is read on its card; the selection stays as it is.
    if (feature.kind === "package" || feature.kind === "gate" || feature.kind === "country" || feature.kind === "special" || feature.kind === "carPark") {
      const ids = card.select.map((i) => c.strings[c.idRef[i]!]).filter((id): id is string => typeof id === "string");
      if (ids.length > 0) app.setSelection(ids);
    }
    return true;
  };
  // Any press, in the city or on a button, takes the card away; a click on the next bridge brings the next one.
  doc.addEventListener("pointerdown", closeLandCard, true);
  /** The road, bridge, package or crossing under the pointer, where no building or city is meant. */
  const featureAt = (x: number, y: number): LandFeature | null => renderer.pickFeature?.(x, y) ?? null;
  // Lens Changes: the brownfields this analysis left carry a frame. A click on one names the type that went
  // (a card next to the pointer: it has no building to select), or goes to the type that moved away from there.
  const clickChangeLot = (x: number, y: number): boolean => {
    const lot = changeMarks.at(x, y);
    if (!lot) return false;
    if (lot.kind === "left" && lot.node !== undefined) go(lot.node);
    else if (lot.gone && app.changes) openLandCard(goneCard(lot.gone, app.changes.since, labelOfId), x, y);
    else return false;
    return true;
  };

  let down: { x: number; y: number; moved: boolean } | null = null;
  let hoverPending: PointerEvent | null = null;
  let lastCameraNote = 0;
  const noteCamera = () => {
    const now = performance.now();
    if (now - lastCameraNote < CAMERA_NOTE_MS) return;
    lastCameraNote = now;
    app.noteCamera();
  };

  canvas.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY, moved: skippedBy === e };
    canvas.focus();
  });
  // While the city moves under the pointer the sign would name what is no longer there.
  const dropPlaceTip = () => hoverPlace(null, 0, 0);
  canvas.addEventListener("pointermove", (e) => {
    if (down && e.buttons !== 0) {
      if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) down.moved = true;
      if (down.moved) {
        noteCamera();
        dropPlaceTip();
      }
      return;
    }
    if (!hoverPending) requestAnimationFrame(() => {
      const event = hoverPending;
      hoverPending = null;
      if (!event) return;
      const node = renderer.pick(event.clientX, event.clientY);
      const slab = renderer.pickSlab(event.clientX, event.clientY);
      app.hover(node);
      hoverFloor(slab, event.clientX, event.clientY);
      // A road, a bridge or something abroad lies on the ground of the land or of a region, or outside the land:
      // there it is what the pointer means.
      const kind = node === null ? -1 : (city()?.kind[node] ?? -1);
      // Build mode: a building can be taken by the hand.
      if (slab === null && kind === NodeKind.Building && app.build.on && app.build.swapping === null) canvas.style.cursor = "grab";
      // A special place stands on the meadow of its city, maybe in front of a building: it is asked for everywhere.
      const found = slab === null ? featureAt(event.clientX, event.clientY) : null;
      // So is a car park: it lies on the free land of its city.
      const feature = found && (found.kind === "special" || found.kind === "carPark" || kind <= NodeKind.Region) ? found : null;
      if (feature?.kind === "special" && kind === NodeKind.Building) app.hover(null);
      // A brownfield this analysis left (lens Changes) says what stood there.
      const lot = slab === null && kind !== NodeKind.Building ? changeMarks.at(event.clientX, event.clientY) : null;
      const stood = lot ? changeLotHover(lot, (i) => app.labelOf(i)) : null;
      if (stood) canvas.style.cursor = "pointer";
      // On a floor of the opened building the floor is named instead.
      hoverPlace(slab === null ? node : null, event.clientX, event.clientY, feature, stood);
    });
    hoverPending = e;
  });
  canvas.addEventListener("pointerup", (e) => {
    const click = down !== null && !down.moved && e.button === 0;
    down = null;
    if (!click) return;
    // A click into the city puts a fleeting panel away (medium and narrow windows), and still does what it does.
    const before = cockpit.panel;
    if (cockpit.cityClicked(ctx.layout)) panelChanged(before, true);
    const add = e.ctrlKey || e.metaKey;
    // An aircraft at the airport: whose it is and since when, nothing else. Selection and view stay as they are.
    const agent = add ? null : renderer.pickAgent(e.clientX, e.clientY);
    if (agent !== null) return say(agentLine(agent, agent === app.agent ? app.agentSince : null, (at) => formatTime(at)));
    // A small aircraft there: whose tool calls it carries.
    const calls = add ? null : renderer.pickAgentCalls(e.clientX, e.clientY);
    if (calls !== null) return say(agentCallsLine(calls.name, calls.calls, calls.running));
    // A floor of the opened building: the code goes to its member.
    const slab = add ? null : renderer.pickSlab(e.clientX, e.clientY);
    if (slab !== null) return clickFloor(slab);
    const node = renderer.pick(e.clientX, e.clientY);
    // Build mode, choosing the building to swap with: the click names it instead of selecting it.
    if (app.build.on && app.build.swapping !== null && !add) {
      if (node === null || city()?.kind[node] !== NodeKind.Building) return say(w("swapClick"));
      const from = app.build.swapping;
      app.noteBuild(from);
      app.build.swapWith(app.idOf(node), w("swapped", { a: shortName(from), b: app.labelOf(node) }));
      return;
    }
    // The far end of an arc from a floor: the member there opens (flow C).
    const related = node === null || add ? null : app.relatedAt(node);
    if (related) return follow(related.type, related.id);
    // A brownfield this analysis left (lens Changes): the type that stood there.
    if (!add && (node === null || city()?.kind[node] !== NodeKind.Building) && clickChangeLot(e.clientX, e.clientY)) return;
    // A road, a bridge, a package, a border crossing: its card. They lie on open ground, never on a city.
    // A special place lies in its city: its card comes wherever the pointer meets it.
    if (!add) {
      const feature = featureAt(e.clientX, e.clientY);
      const open = node === null || (city()?.kind[node] ?? 9) <= NodeKind.Region;
      if (feature && (open || feature.kind === "special" || feature.kind === "carPark") && showLandCard(feature, e.clientX, e.clientY)) return;
    }
    // Ctrl (Cmd) adds to the selection or takes out; a click on a collapsed arc end opens it; else it selects.
    if (node !== null && add) app.select(node, { toggle: true });
    else if (node === null || !app.expandRelation(node)) app.select(node);
  });
  canvas.addEventListener("pointerleave", () => {
    app.hover(null);
    hoverFloor(null, 0, 0);
    dropPlaceTip();
  });
  canvas.addEventListener("dblclick", (e) => {
    if (e.ctrlKey || e.metaKey) return;
    // On a floor the two clicks already went to its member; after following an arc the building is open already.
    if (renderer.pickSlab(e.clientX, e.clientY) !== null || performance.now() - ctx.followedAt < FOLLOW_GUARD_MS) return;
    const node = renderer.pick(e.clientX, e.clientY);
    if (node === null) return;
    // Opening a building shows its code and its floors.
    if (city()?.kind[node] === NodeKind.Building) {
      app.select(node);
      openBuilding(node);
    } else app.select(node, { fly: true });
  });
  // Dragging a building in the build mode. Attached after the listeners above, so a drag has the last word
  // on the line next to the pointer; everything else of it lives in `build-drag.ts`.
  ctx.buildDrag = attachBuildDrag({
    doc,
    canvas,
    app,
    renderer,
    tip: placeTip,
    allowed: (e) => skippedBy !== e,
    say,
    offer: (offer) => {
      ctx.crossing = offer;
      renderBuild();
    },
  });
  canvas.addEventListener("wheel", noteCamera, { passive: true });
  canvas.addEventListener("wheel", dropPlaceTip, { passive: true });
  canvas.addEventListener("wheel", closeLandCard, { passive: true });

  const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);
  // A focused select takes letters, digits and arrows itself (type-ahead, the next entry); Escape stays the window's.
  const choosing = (e: KeyboardEvent) => e.target instanceof HTMLSelectElement && e.key !== "Escape";
  // Keys of a tour, before the keys of the window: Space pauses and resumes, ← and → go to the previous
  // and next station (they drive sideways otherwise; A and D still do), Esc leaves the presentation, then ends the
  // tour, then closes the bar of an ended one. Only while the bar shows, never in a text field, a menu or a panel
  // whose lists use the arrows; Space on a button stays the button's.
  doc.addEventListener("keydown", (e) => {
    if (!playback.active || search.isOpen || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typing(e.target) || choosing(e)) return;
    const tour = app.tour;
    if (!tour) return;
    const target = e.target instanceof Element ? e.target : null;
    const inBar = target !== null && tourBar.contains(target);
    const elsewhere = target !== null && !inBar && target !== canvas && target !== doc.body && target.closest(".panel, .menu, [role='dialog']") !== null;
    const key = e.key;
    let done = true;
    if (key === " " || key === "Spacebar") {
      if (elsewhere || (target !== null && target.closest("button, a, select, [role='menuitem'], [role='radio'], [role='checkbox']") !== null)) return;
      playback.control("toggle");
    } else if (key === "ArrowLeft" || key === "ArrowRight") {
      if (elsewhere || tour.state === "ended") return;
      playback.control(key === "ArrowLeft" ? "back" : "next");
    } else if (key === "Escape") {
      // A menu, the card of a road, the build mode and its questions, and the open panel the focus is in take their
      // Esc first.
      if (!landCardBox.hidden || app.build.on || doc.querySelector(".menu") !== null || (target !== null && panelBox.contains(target))) return;
      if (ctx.presenting) setPresenting(false);
      else if (tour.state === "ended") playback.dismiss();
      else playback.control("stop");
    } else done = false;
    if (!done) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  });
  doc.addEventListener("keydown", (e) => {
    if (search.isOpen) return;
    // F6 also leaves a text field: it walks the zones of the cockpit.
    if (e.key === "F6" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      return focusZone(e.shiftKey);
    }
    if (typing(e.target) || choosing(e)) return;
    if (skippedBy === e) return e.preventDefault();
    const key = e.key;
    const ctrl = e.ctrlKey || e.metaKey;
    // Any key that does something takes the card of a road or a package away; Escape does nothing else then.
    if (!landCardBox.hidden) {
      closeLandCard();
      if (key === "Escape") return e.preventDefault();
    }
    // Build mode: undo and redo as in every editor (Ctrl+Z; Ctrl+Y or Ctrl+Shift+Z).
    if (app.build.on && ctrl && !e.altKey && (key === "z" || key === "Z" || key === "y" || key === "Y")) {
      e.preventDefault();
      return (key === "y" || key === "Y" || e.shiftKey) ? buildRedo() : buildUndo();
    }
    if (ctrl && (key === "k" || key === "K")) search.open();
    else if (ctrl && (key === "f" || key === "F") && code.isOpen) code.focusFind();
    else if (isSearchKey(e)) {
      // Ctrl+; (Strg+ü), as in Visual Studio: the search of the panel Structure, which opens for it.
      e.preventDefault();
      if (cockpit.panel !== "structure") togglePanel("structure");
      structurePanel.focusFilter();
    } else if (ctrl || (e.altKey && key !== "ArrowLeft" && key !== "ArrowRight")) return;
    // The setting "Single-key shortcuts" off: letters, digits and signs do nothing here (`single-keys.ts`).
    else if (singleKeyBlocked(e)) return;
    else if (shiftLensOf(e)) setLens(shiftLensOf(e)!);
    else if (key === "/") search.open();
    else if (e.altKey && key === "ArrowLeft") back();
    else if (e.altKey && key === "ArrowRight") forward();
    // In the code, a panel, a list or a menu Home and Backspace stay theirs (to the start; `key-scope.ts`).
    else if ((key === "Backspace" || key === "Home") && ownsHomeKeys(e.target)) return;
    else if (key === "Backspace") back();
    else if (key === "Home") app.frameLand();
    else if (key === "1") setLens("overview");
    else if (key === "2") setLens("relations");
    else if (key === "3") setLens("complexity");
    else if (key === "4") setLens("layers");
    else if (key === "6") setLens("impact");
    else if (key === "7") setLens("architecture");
    else if (key === "8") setLens("hotspots");
    else if (key === "5") setLens("path");
    else if (key === "0") setLens("unused");
    else if (key === "9") setLens("changes");
    else if (key === "i" || key === "I") app.replayFirstFlight();
    else if (key === "f" || key === "F") app.frameSelection();
    else if (key === "Enter" && e.target === canvas && app.scene.select.length > 0) app.frameSelection();
    else if (key === "l" || key === "L") toggleList();
    else if (key === "c" || key === "C") toggleCode();
    else if (key === "b" || key === "B") openBookmarkForm();
    else if (key === "t" || key === "T") openTodoForSelection();
    else if (key === "m" || key === "M") toggleMap();
    else if (key === "p" || key === "P") togglePanel(null);
    else if (key === "o" || key === "O") toggleStructure();
    else if (key === "z" || key === "Z") toggleBuild();
    else if (key === "Escape") {
      if (closeMenus()) return;
      // An explanation of the provider is on top of the city.
      if (livePanels.explaining) {
        app.live.closeExplanation();
        e.preventDefault();
        return;
      }
      // In the build mode Esc steps out of it: first the swap or the question being asked, then the mode itself.
      if (app.build.on) {
        if (app.build.swapping !== null) app.build.startSwap(null);
        else if (app.build.moving !== null) app.build.startMove(null);
        else if (ctx.crossing) {
          ctx.crossing = null;
          renderBuild();
        } else if (ctx.resetAsked || ctx.surveyAsked) {
          ctx.resetAsked = false;
          ctx.surveyAsked = false;
          renderBuild();
        } else toggleBuild(false);
        e.preventDefault();
        return;
      }
      // One step back: a fleeting panel first, then the code (back along the relations that were followed, one
      // member per press), then the selection, and a docked panel last.
      if (cockpit.closesFirst(ctx.layout)) closePanel();
      else if (code.isOpen) {
        if (!stepBack()) app.closeCode();
      } else if (app.scene.select.length > 0) app.select(null);
      else if (cockpit.panel) closePanel();
    } else if (key === "r" || key === "R") setLens(app.scene.lens === "relations" ? "overview" : "relations");
    else return;
    e.preventDefault();
  });

  // Driving with the keyboard: W A S D or the arrows move, Q/E turn, PageUp/PageDown tilt, Shift is faster
  // (render/drive.ts). Keys go by position, so they lie under the same fingers on every layout. Arrows and the
  // page keys inside a panel or menu stay theirs (scrolling the code, moving through a menu). Driving counts as
  // user activity like dragging.
  const held = new Set<string>();
  let fast = false;
  const updateDrive = () => renderer.drive(driveInput(held, fast));
  const releaseKeys = () => {
    if (held.size === 0) return;
    held.clear();
    updateDrive();
  };
  doc.addEventListener("keydown", (e) => {
    if (e.key === "Shift") {
      fast = true;
      if (held.size > 0) updateDrive();
      return;
    }
    // W A S D Q E are single-key shortcuts too; the arrows and the page keys drive with the setting off as well.
    if (!isDriveKey(e.code) || e.ctrlKey || e.metaKey || e.altKey || search.isOpen || typing(e.target) || choosing(e) || skippedBy === e || singleKeyBlocked(e)) return;
    if ((e.code.startsWith("Arrow") || e.code.startsWith("Page")) && e.target instanceof Element && e.target.closest(".panel, .menu")) return;
    // The map from above keeps north up and looks straight down: turning and tilting are off there.
    if (app.mapView && isViewKey(e.code)) return;
    e.preventDefault();
    noteCamera();
    if (held.has(e.code)) return; // key repeat
    held.add(e.code);
    fast = e.shiftKey;
    updateDrive();
  });
  doc.addEventListener("keyup", (e) => {
    if (e.key === "Shift") {
      fast = false;
      if (held.size > 0) updateDrive();
    } else if (held.delete(e.code)) updateDrive();
  });
  // A key released while the window had no focus never sends its keyup.
  globalThis.addEventListener("blur", releaseKeys);
  doc.addEventListener("visibilitychange", () => {
    if (doc.hidden) releaseKeys();
  });

  $("suggest-apply").onclick = () => app.acceptSuggestion();
  $("suggest-dismiss").onclick = () => app.dismissSuggestion();
  overlay.onclick = () => {
    if (!app.isLeading) app.noteCamera();
  };

  // The search index of a large solution takes a moment; build it when the browser has nothing else to do.
  let preparedFor: unknown = null;
  app.subscribe((event) => {
    if (event.type !== "changed" || city() === preparedFor || city()?.stage !== "full") return;
    preparedFor = city();
    const idle = (globalThis as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 200));
    idle(() => search.prepare());
  });
}

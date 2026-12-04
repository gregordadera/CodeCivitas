/**
 * Dragging a building in the build mode, in the window: connects the pointer on the canvas, the
 * renderer and the build mode. What a drag is and what letting go does is decided in `drag.ts`; this file only
 * listens, asks and shows.
 *
 * - A press on a building while the build mode is on holds the camera (`holdCamera`); moved past the threshold it
 *   is a drag, otherwise the click it always was. The ground still moves the view, as do the keys, the wheel and
 *   the other mouse buttons.
 * - While dragging, the renderer shows where the building would stand (`dragPreview`) and a line next to the
 *   pointer says what letting go does. Only the ghost under the hand moves.
 * - Let go: a move or a swap goes to the server like the same action from the card, with the same undo. The ghost
 *   stays where the building will stand until the city follows, so nothing flies and nothing jumps back first.
 * - Across a district border nothing moves: the dashed outline stays at the target while the window asks whether
 *   to make a proposal for the agent, and goes with the answer.
 * - `Esc` ends a drag without a change; so does a lost pointer, a new city and leaving the build mode.
 */

import { NodeKind, type CityPackage, type FreeLotsInfo } from "@codecivitas/core";
import { districtOfNode, lotOf } from "../render/lots.js";
import type { CityRenderer } from "../render/types.js";
import { DragSession, type DragDecision, type DragSubject, type DropAction } from "./drag.js";
import { crossingOfferTo, type CrossingOffer } from "./proposals.js";
import type { ViewApp } from "./view-app.js";
import { messages } from "../i18n/i18n.js";

const t = messages("build.drag", {
  keepsLot: { en: "{name} keeps its lot: that is another district.", de: "{name} behält sein Grundstück: Das ist ein anderes Viertel." },
  otherDistrict: {
    en: "That lies in another district. Moving {name} there moves the class to another namespace: a proposal for {agent}, not a move.",
    de: "Das liegt in einem anderen Viertel. {name} dorthin zu verschieben, verschiebt die Klasse in einen anderen Namespace: ein Vorhaben für {agent}, kein Umzug.",
  },
  otherDistrictYourAgent: {
    en: "That lies in another district. Moving {name} there moves the class to another namespace: a proposal for your agent, not a move.",
    de: "Das liegt in einem anderen Viertel. {name} dorthin zu verschieben, verschiebt die Klasse in einen anderen Namespace: ein Vorhaben für deinen Agenten, kein Umzug.",
  },
});

/** The ghost of a move the server was asked for stays at most this long without the city following. */
const PENDING_MS = 6000;
/** While the server has not listed the free lots: none, but the buildings to swap with are framed already. */
const NO_LOTS: FreeLotsInfo["lots"] = [];

export interface BuildDragHost {
  doc: Document;
  canvas: HTMLCanvasElement;
  app: ViewApp;
  renderer: CityRenderer;
  /** The line next to the pointer. */
  tip: HTMLElement;
  /** False for a press that already did something else (it ended the first flight). */
  allowed(e: PointerEvent): boolean;
  say(text: string): void;
  /** Shows the question whether to make a proposal (the bar of the build mode). */
  offer(offer: CrossingOffer): void;
}

export interface BuildDrag {
  /** True from the press on a building until it is let go. */
  readonly active: boolean;
  /** Ends a drag without a change; true if one was under way. */
  cancel(): boolean;
  /**
   * The window drew the bar of the build mode: `offerOpen` says whether the question of a proposal is on screen. The
   * outline of a move across a border goes when the question does.
   */
  sync(offerOpen: boolean): void;
  dispose(): void;
}

export function attachBuildDrag(host: BuildDragHost): BuildDrag {
  const { doc, canvas, app, renderer, tip } = host;
  const session = new DragSession();
  /** The free lots of the building being dragged; null until the server answered. */
  let free: FreeLotsInfo | null = null;
  let lastPointer = { x: 0, y: 0 };
  /** The city the drag or the standing preview belongs to. */
  let cityAtPress: CityPackage | null = null;
  /** A preview that stays after letting go: until the city follows (`pending`) or the question is answered (`asking`). */
  let standing: { node: number; kind: "pending" | "asking"; timer?: ReturnType<typeof setTimeout> } | null = null;

  const city = () => app.cityPackage;
  const nameOf = (node: number) => app.labelOf(node);
  const can = () => typeof renderer.pickLot === "function" && typeof renderer.dragPreview === "function";

  const hideTip = () => {
    tip.hidden = true;
  };
  const showTip = (text: string, x: number, y: number) => {
    if (tip.textContent !== text) tip.textContent = text;
    tip.hidden = false;
    const win = doc.defaultView;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.max(4, Math.min((win?.innerWidth ?? 1e4) - w - 4, x + 14))}px`;
    tip.style.top = `${Math.max(4, y + 18 + tip.offsetHeight > (win?.innerHeight ?? 1e4) ? y - tip.offsetHeight - 10 : y + 18)}px`;
  };

  const endStanding = () => {
    if (!standing) return;
    if (standing.timer !== undefined) clearTimeout(standing.timer);
    renderer.dragPreview?.(standing.node, null);
    standing = null;
  };

  /** Camera, capture, cursor and tip as they were before the press. */
  const release = (pointerId: number) => {
    renderer.holdCamera?.(false);
    if (pointerId >= 0 && canvas.hasPointerCapture?.(pointerId)) canvas.releasePointerCapture(pointerId);
    canvas.style.cursor = "";
    hideTip();
    free = null;
  };

  const aim = (x: number, y: number) => {
    const subject = session.subject;
    if (!session.dragging || !subject) return;
    lastPointer = { x, y };
    const decision = session.aim(renderer.pickLot?.(x, y) ?? null, free, nameOf);
    if (!decision) return;
    // Off the land there is nothing to show but where it stands and where it could go.
    const target = decision.target ?? { x: subject.lot.x, z: subject.lot.z };
    renderer.dragPreview?.(subject.node, target, decision.target ? decision.state : "ok", free?.lots ?? NO_LOTS);
    showTip(decision.hint, x, y);
  };

  const begin = (subject: DragSubject, pointerId: number) => {
    try {
      canvas.setPointerCapture(pointerId);
    } catch {
      // A pointer that is gone already: the drag ends with the next event.
    }
    canvas.style.cursor = "grabbing";
    // The building in hand is the selection, as after a click on it.
    if (app.scene.select.length !== 1 || app.scene.select[0] !== subject.id) app.select(subject.node);
    free = null;
    app.build.askFree(subject.id, (answer) => {
      if (!session.dragging || session.subject?.id !== subject.id) return;
      // No answer of use: every free lot counts as taken, and a swap still works.
      free = answer ?? { id: subject.id, district: "", field: subject.lot, lot: subject.lot, lots: [], more: false };
      aim(lastPointer.x, lastPointer.y);
    });
  };

  const act = (subject: DragSubject, action: DropAction, decision: DragDecision | null) => {
    const c = city();
    /** What stays after letting go: the target alone, without the frames of where else it could have gone. */
    const stand = () => {
      if (decision?.target) renderer.dragPreview?.(subject.node, decision.target, decision.state);
    };
    switch (action.kind) {
      case "none":
        renderer.dragPreview?.(subject.node, null);
        if (action.say) host.say(action.say);
        return;
      case "offer": {
        const offer = c ? crossingOfferTo(c, action.node, action.district, subject.name) : null;
        if (!offer) {
          renderer.dragPreview?.(subject.node, null);
          host.say(t("keepsLot", { name: subject.name }));
          return;
        }
        // The outline stays at the target while the question is on screen.
        standing = { node: subject.node, kind: "asking" };
        stand();
        host.say(app.agent ? t("otherDistrict", { name: subject.name, agent: app.agent }) : t("otherDistrictYourAgent", { name: subject.name }));
        host.offer(offer);
        return;
      }
      case "move":
      case "swap": {
        // The ghost stays where the building will stand until the city follows; a refusal takes it away.
        standing = { node: subject.node, kind: "pending", timer: setTimeout(endStanding, PENDING_MS) };
        stand();
        app.noteBuild(subject.id);
        if (action.kind === "move") app.build.moveTo(action.id, action.x, action.z, action.label);
        else app.build.swap(action.id, app.idOf(action.other), action.label);
        return;
      }
    }
  };

  const onDown = (e: PointerEvent) => {
    if (session.phase !== "idle" || !e.isPrimary || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!app.build.on || !app.isLeading || app.build.swapping !== null || !can() || !host.allowed(e)) return;
    const c = city();
    if (!c || c.stage !== "full") return;
    // A floor of the opened building and an aircraft keep their clicks.
    if (renderer.pickSlab(e.clientX, e.clientY) !== null || (renderer.pickAgent?.(e.clientX, e.clientY) ?? null) !== null || (renderer.pickAgentCalls?.(e.clientX, e.clientY) ?? null) !== null) return;
    const node = renderer.pick(e.clientX, e.clientY);
    if (node === null || c.kind[node] !== NodeKind.Building) return;
    const district = districtOfNode(c, node);
    if (district < 0) return;
    endStanding();
    cityAtPress = c;
    session.press({ node, id: app.idOf(node), name: app.labelOf(node), district, lot: lotOf(c, node) }, e.clientX, e.clientY, e.pointerId);
    // From here on the pointer moves the building, not the view.
    renderer.holdCamera?.(true);
  };

  const onMove = (e: PointerEvent) => {
    if (session.phase === "idle" || e.pointerId !== session.pointer) return;
    const step = session.move(e.clientX, e.clientY);
    if (step === "started") begin(session.subject!, e.pointerId);
    if (session.dragging) aim(e.clientX, e.clientY);
  };

  const onUp = (e: PointerEvent) => {
    if (session.phase === "idle" || e.pointerId !== session.pointer) return;
    const subject = session.subject;
    if (session.dragging) aim(e.clientX, e.clientY);
    const decision = session.decision;
    const action = session.drop(nameOf);
    release(e.pointerId);
    if (subject && action) act(subject, action, decision);
  };

  const cancel = (): boolean => {
    const subject = session.subject;
    const pointer = session.pointer;
    if (session.phase === "idle") return false;
    const was = session.cancel();
    release(pointer);
    if (subject) renderer.dragPreview?.(subject.node, null);
    return was;
  };

  const onLost = (e: PointerEvent) => {
    if (session.dragging && e.pointerId === session.pointer) cancel();
  };

  // Esc ends a drag and nothing else: before the window's own keys, which would step out of the build mode.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !session.dragging) return;
    cancel();
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  const onBlur = () => void cancel();

  const unsubscribe = app.subscribe((event) => {
    if (event.type === "build" && event.note.kind === "error" && standing?.kind === "pending") endStanding();
    if (event.type !== "changed") return;
    const c = city();
    if (c === cityAtPress) return;
    // A new city: its nodes are others, and the renderer has put the preview away with the old one.
    cityAtPress = c;
    if (standing) {
      if (standing.timer !== undefined) clearTimeout(standing.timer);
      standing = null;
    }
    cancel();
  });

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onLost);
  canvas.addEventListener("lostpointercapture", onLost);
  doc.addEventListener("keydown", onKey, true);
  doc.defaultView?.addEventListener("blur", onBlur);

  return {
    get active() {
      return session.phase !== "idle";
    },
    cancel,
    sync(offerOpen: boolean) {
      if (!app.build.on) {
        cancel();
        endStanding();
      } else if (!offerOpen && standing?.kind === "asking") endStanding();
    },
    dispose() {
      cancel();
      endStanding();
      unsubscribe();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onLost);
      canvas.removeEventListener("lostpointercapture", onLost);
      doc.removeEventListener("keydown", onKey, true);
      doc.defaultView?.removeEventListener("blur", onBlur);
    },
  };
}

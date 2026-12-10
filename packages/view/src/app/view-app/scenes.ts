/**
 * Scenes from the server and their confirmations (`ViewApp`): a scene of the agent while the user is active becomes a
 * suggestion; every other scene is applied, and answered with `scene.ack` once the camera has arrived and the arcs are
 * there (at most `ackWaitMs`). A station of a walk this window plays itself is applied the same way.
 */

import { mergeScene, USER_PRIORITY_MS, type PanelId, type Scene, type ViewReport } from "@codecivitas/core";
import { locale, messages } from "../../i18n/i18n.js";
import { ACC_M, moreTextDe, placeGenderDe } from "../../i18n/core/more-de.js";
import { areas, lensInfo } from "../../ui/cockpit.js";
import { MAX_REPORTED_IDS, type PendingAck } from "./types.js";
import type { ViewAppHost } from "./host.js";

/** What a suggestion of the agent names, in the language of the window. */
const t = messages("app", {
  // The object of "wants to show": the accusative, in the gender of the place (a type, a district, a city).
  andMore: { en: "and {count} more", de: moreTextDe("und {count} {weitere}", ACC_M) },
  andMoreN: { en: "and {count} more", de: moreTextDe("und {count} {weitere}", { case: "acc", gender: "n" }) },
  andMoreF: { en: "and {count} more", de: moreTextDe("und {count} {weitere}", { case: "acc", gender: "f" }) },
  lens: { en: "the lens {lens}", de: "die Linse {lens}" },
  panel: { en: "the {panel} panel", de: "das Panel {panel}" },
  otherView: { en: "a different view", de: "eine andere Ansicht" },
});

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type SceneDeskHost = Pick<
  ViewAppHost,
  | "activity"
  | "afterSelectionChange"
  | "agent"
  | "bridge"
  | "byId"
  | "city"
  | "clearOpened"
  | "current"
  | "emit"
  | "firstStart"
  | "flyTo"
  | "indices"
  | "label"
  | "local"
  | "memberPending"
  | "monotonic"
  | "now"
  | "options"
  | "paintCutaway"
  | "paintNo"
  | "relations"
  | "rememberMetric"
  | "repaint"
  | "reportState"
  | "requestSource"
  | "switchMap"
  | "syncAgents"
  | "togetherOn"
  | "understoodOn"
  | "understoodVersion"
  | "updateStates"
  | "userAction"
  | "userActiveAt"
  | "visibleCounts"
>;

export class SceneDesk {
  acks: PendingAck[] = [];
  private suggestion: Scene | null = null;
  /** The panel that came with the suggestion; it opens when the user accepts. */
  private suggestedPanel: PanelId | null = null;
  /** The next scene is the server's for synchronisation after a drop, and the user changed the view meanwhile. */
  private keepLocal = false;

  constructor(private readonly host: SceneDeskHost) {}

  /**
   * The user changed the view while the connection was down, and the server heard it only now (`sendUnsent`). The
   * scene the server sends a view that comes back holds the state from before; the first scene to arrive, if it is
   * that one (origin "server"), is not applied. A tour's station or a scene of the agent is applied as always.
   */
  keepLocalScene(): void {
    this.keepLocal = true;
  }

  get pendingSuggestion(): boolean {
    return this.suggestion !== null;
  }

  acceptSuggestion(): void {
    const s = this.suggestion;
    if (!s) return;
    const panel = this.suggestedPanel;
    this.suggestion = null;
    this.suggestedPanel = null;
    this.host.emit({ type: "suggestion", text: null });
    void this.applyScene(s, true, true);
    if (panel) this.host.emit({ type: "panel", panel });
    this.host.userAction("camera");
  }

  dismissSuggestion(): void {
    if (!this.suggestion) return;
    this.suggestion = null;
    this.suggestedPanel = null;
    this.host.emit({ type: "suggestion", text: null });
  }

  onScene(seq: number, scene: Scene, origin: "llm" | "tour" | "server", panel: PanelId | null = null, tour: { id: number; index: number } | null = null): void {
    const kept = this.keepLocal;
    this.keepLocal = false;
    // Nobody waits for the confirmation of a scene for synchronisation: it goes unanswered.
    if (kept && origin === "server") return;
    const t0 = this.host.monotonic();
    // A scene of the agent is the sign that it works, whether it is applied or held back as a suggestion.
    if (origin === "llm") {
      this.host.activity.sceneArrived(t0);
      this.host.syncAgents("fly");
      // A walk along a path waits for the user while the agent shows something.
      this.host.local.pause("agent");
    }
    if (origin === "llm" && this.host.userActiveAt > 0 && this.host.now() - this.host.userActiveAt < USER_PRIORITY_MS) {
      this.suggestion = scene;
      this.suggestedPanel = panel;
      this.host.emit({ type: "suggestion", text: this.describe(scene, panel) });
      this.ack(seq, t0, "suggested", "user-active");
      return;
    }
    // Claude's scenes come before the first flight; the scene the server sends for synchronisation does not count.
    if (origin !== "server") this.host.firstStart.sceneArrived();
    const entry: PendingAck = { seq, t0, cameraDone: false, timer: setTimeout(() => this.flushAcks(entry, true), this.host.options.ackWaitMs ?? 3000) };
    if (tour) entry.tour = { id: tour.id, index: tour.index };
    this.acks.push(entry);
    void this.applyScene(scene, origin !== "server", origin !== "server").then(() => {
      entry.cameraDone = true;
      this.flushAcks();
    });
    if (panel) this.host.emit({ type: "panel", panel });
  }

  /**
   * A station of a walk this window plays itself (`LocalTour`): applied like the scene of a tour of the server and
   * confirmed to the tour bar once the camera has arrived (`tourArrived`), without a scene of the server to answer.
   * The server hears of the new state, so `look` says what is shown.
   */
  playLocal(scene: Scene, id: number, index: number): void {
    const t0 = this.host.monotonic();
    const entry: PendingAck = { seq: -1, t0, cameraDone: false, timer: setTimeout(() => this.flushAcks(entry, true), this.host.options.ackWaitMs ?? 3000), tour: { id, index } };
    this.acks.push(entry);
    void this.applyScene(scene, true, true).then(() => {
      entry.cameraDone = true;
      this.flushAcks();
    });
    this.host.reportState();
    this.host.emit({ type: "changed" });
  }

  /**
   * Merges the scene; resolves when the camera has arrived (or nothing had to move). `directed` marks a scene
   * somebody composed (Claude, a tour): its camera request means a view of the city, so it leaves the map. The
   * scene the server sends for synchronisation keeps whatever is on.
   */
  private applyScene(patch: Scene, animate: boolean, directed = false): Promise<void> {
    const before = this.host.current;
    this.host.current = mergeScene(this.host.current, patch);
    this.host.rememberMetric();
    // A scene with a lens or a selection of its own (the agent, a tour, a bookmark) is to be seen as it says.
    if (directed && (patch.lens !== undefined || patch.select !== undefined)) this.host.togetherOn = false;
    const knew = this.host.understoodOn;
    if (directed && (patch.lens !== undefined || patch.select !== undefined)) this.host.understoodOn = false;
    if (knew && !this.host.understoodOn) this.host.understoodVersion++;
    const painted = this.host.paintNo;
    if (patch.select !== undefined || patch.lens !== undefined || patch.focus !== undefined) this.host.afterSelectionChange(patch.select !== undefined);
    // A lens without arcs, or another metric or question, asks the server for nothing: paint it here (as `setLens` does).
    if (this.host.paintNo === painted && ((knew && !this.host.understoodOn) || before.lens !== this.host.current.lens || before.metric !== this.host.current.metric || before.path !== this.host.current.path)) {
      this.host.repaint();
      this.host.updateStates();
    }
    // Another view of the lens Health (the agent's `healthView`): the floors too; the city when the lens stayed.
    if (before.healthView !== this.host.current.healthView) {
      if (this.host.current.lens === "health" && before.lens === "health") {
        this.host.repaint();
        this.host.updateStates();
      }
      this.host.paintCutaway();
    }
    if (patch.open !== undefined) {
      if (patch.open) this.host.requestSource(patch.open.symbol, patch.open.line);
      else {
        this.host.clearOpened();
        if (before.open) this.host.emit({ type: "source", source: null });
      }
    }
    if (!patch.camera) return Promise.resolve();
    const transition = !animate ? "cut" : (patch.camera.transition ?? "fly");
    if (directed && this.host.switchMap(false, transition)) this.host.reportState();
    return this.host.flyTo(this.host.indices(patch.camera.frame), patch.camera.distance, transition);
  }

  flushAcks(only?: PendingAck, force = false): void {
    this.acks = this.acks.filter((entry) => {
      if (only && entry !== only) return true;
      if (!force && (!entry.cameraDone || this.host.relations.pending || this.host.memberPending)) return true;
      clearTimeout(entry.timer);
      // A station of a walk this window plays itself has no scene of the server to confirm.
      if (entry.seq >= 0) this.ack(entry.seq, entry.t0, "applied");
      if (entry.tour) {
        const tour = entry.tour;
        // After the filter has run: the bar may react with a step, which must not see this entry as pending.
        queueMicrotask(() => this.host.emit({ type: "tourArrived", id: tour.id, index: tour.index, durationMs: Math.round(this.host.monotonic() - entry.t0), fallback: force, camera: entry.cameraDone }));
      }
      return false;
    });
  }

  private ack(seq: number, t0: number, status: ViewReport["status"], reason?: string): void {
    const report: ViewReport = {
      status,
      focus: this.host.current.select.slice(0, MAX_REPORTED_IDS),
      visible: this.host.visibleCounts(),
      durationMs: Math.round(this.host.monotonic() - t0),
    };
    if (reason) report.reason = reason;
    this.host.bridge.send({ type: "scene.ack", seq, report });
  }

  /** "and 2 more" after three names; German says one more in the gender of that place. */
  private andMore(ids: readonly string[]): string {
    const gender = placeGenderDe(this.host.city?.kind[this.host.byId.get(ids[3]!) ?? -1]);
    return t(gender === "n" ? "andMoreN" : gender === "f" ? "andMoreF" : "andMore", { count: ids.length - 3 });
  }

  private describe(scene: Scene, panel: PanelId | null = null): string {
    const ids = scene.select?.length ? scene.select : (scene.camera?.frame ?? []);
    if (ids.length > 0) return ids.slice(0, 3).map((id) => this.host.label(id)).join(", ") + (ids.length > 3 ? ` ${this.andMore(ids)}` : "");
    if (scene.lens) return t("lens", { lens: lensInfo(scene.lens).name });
    return panel ? t("panel", { panel: locale() === "en" ? (areas(this.host.agent).find((a) => a.id === panel)?.name ?? panel).toLowerCase() : (areas(this.host.agent).find((a) => a.id === panel)?.name ?? panel) }) : t("otherView");
  }
}

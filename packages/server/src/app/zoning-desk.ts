/**
 * The zoning of the solution open and who writes it: the build mode of the window (zoning, swaps and moves of lots,
 * the origin of the plan), the agent's planning (`survey`, `planCity`, `planCityAndLayers`) and `zone` by ID or
 * name. Each change lays the city out again through the loader.
 */

import {
  buildingFormWord,
  formOfKey,
  NodeKind,
  type ModelStatus,
  type ServerMessage,
  freeLots,
  moveLot,
  swapLots,
} from "@codecivitas/core";
import type { ViewHub, BuildMessage } from "../hub.js";
import {
  moveRefusalText,
  placesAfterSwap,
  resetUserZoning,
  setUserZoning,
  swapPrecheck,
  swapRefusalText,
  zoningInfo,
} from "../build-mode.js";
import {
  simpleName,
  ZoningError,
  zoningPathFor,
  ZoningStore,
  type ZoningAuthor,
  type ZoningChange,
  type ZoningTarget,
} from "../zoning.js";
import { repositoryZoningReader, repositoryZoningSeed, ZONING_FILE } from "../zoning-file.js";
import { reasonOf } from "../refusal.js";
import { layerPicksOf, layerRulesAgentText } from "../layer-rules.js";
import { BuildLog } from "../build-log.js";
import type { Proposal } from "../planning.js";
import { USER_RELAYOUT_DELAY_MS } from "./common.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type ZoningDeskHost = Pick<
  ServerHost,
  | "closed"
  | "home"
  | "keepPlan"
  | "landPlace"
  | "loadedFile"
  | "planFor"
  | "planning"
  | "relayout"
  | "resurveying"
  | "scheduleRelayout"
  | "solution"
  | "writeLayerRules"
>;

export class ZoningDesk {
  constructor(private readonly host: ZoningDeskHost, private readonly hub: ViewHub, private readonly options: ServerOptions) {}

  /** The zoning of the solution now open; an input of every layout of its models. */
  zoningStore: ZoningStore | null = null;
  /** Swaps, moves and resets of the build mode since the last `look`. */
  readonly buildLog = new BuildLog();
  /** Tells the window when the agent stops counting as planning. */
  planningTimer: NodeJS.Timeout | null = null;
  /** When a window last adopted the repository's plan or brought the set-aside one back (ISO), for this solution. */
  private switchedAt: string | null = null;

  /**
   * The zoning belongs to the solution too. While the home has none, the one the repository brings in
   * `.codecivitas/zoning.json` is shown (`zoning-file.ts`).
   */
  useZoning(solution: string): ZoningStore {
    if (this.zoningStore?.path !== zoningPathFor(this.host.home, solution)) {
      this.zoningStore = ZoningStore.open(this.host.home, solution, { seed: repositoryZoningSeed(this.host.landPlace(solution), this.options.log), repository: repositoryZoningReader(this.host.landPlace(solution)) });
      // What the user did in the build mode belongs to the solution it was done in.
      this.buildLog.clear();
      this.switchedAt = null;
    }
    return this.zoningStore;
  }

  /** The zoning of the solution now open, or null before a model was loaded. */
  get zoning(): ZoningStore | null {
    return this.zoningStore;
  }

  /**
   * The repository's `.codecivitas/zoning.json` changed on disk while the solution is open (`ShareDesk` watches it):
   * nothing is laid out anew; every window hears what the origin says now and asks the user (`repositoryChanged`).
   */
  repositoryFileChanged(): void {
    const zoning = this.zoningStore;
    if (!zoning || !zoning.repositoryNews()) return;
    const origin = zoning.origin();
    if (origin?.repositoryChanged) this.options.log?.(`zoning: ${ZONING_FILE} of the solution changed and decides the city otherwise; the window asks the user whether to apply it`);
    if (!this.host.closed && this.hub.status.state === "ready") this.hub.setStatus({ ...this.hub.status });
  }

  /**
   * What every status carries besides (`ViewHub.statusDecor`): where the zoning plan of the solution comes from, with
   * `ready`, when there is something to say (`ZoningStore.origin`).
   */
  decorateStatus(status: ModelStatus): ModelStatus {
    const next: ModelStatus = { ...status };
    delete next.zoningOrigin;
    const zoning = this.zoningStore;
    if (status.state !== "ready" || !zoning || status.solution === null || zoningPathFor(this.host.home, status.solution) !== zoning.path) return next;
    const origin = zoning.origin();
    if (origin) next.zoningOrigin = this.switchedAt ? { ...origin, switchedAt: this.switchedAt } : origin;
    return next;
  }

  /**
   * The agent's `codecivitas_zone` with layers: the entries with `layer` become layer rules and are written (way
   * 2) or named as the call for the agent (way 1); the rest is planned as before.
   */
  async planCityAndLayers(plans: readonly (Proposal & { id: string; layer?: string | undefined })[]): Promise<string> {
    const picks = layerPicksOf(plans);
    const rest = plans.filter((p) => p.layer === undefined || p.ring !== undefined || p.form !== undefined || p.keep !== undefined || p.place !== undefined).map(({ layer: _layer, ...p }) => p);
    const out: string[] = [];
    if (rest.length > 0) out.push(this.planCity(rest));
    if (picks.length > 0) {
      const store = this.hub.modelStore;
      if (!store) out.push("No model loaded yet.");
      else out.push(layerRulesAgentText(await this.host.writeLayerRules(picks), (id) => store.label(id)));
    }
    return out.join("\n");
  }

  // --- zoning ------------------------------------------------------------------------------------

  /**
   * Writes the zoning of targets in the model now shown, then lays the city out again with it, as for a new
   * model: buildings change form and place, the city grows into the new layout and the city plan stays valid. An
   * agent writes only its own suggestions; what the user set stays. `target` is an ID or a name the model knows
   * once. Used by the development harness (`llm-sim.mjs`, `POST /zone`) and tests; the window writes through the
   * build mode (`build`) and the agent through `survey` and `planCity`, both with IDs only.
   */
  zone(changes: readonly (ZoningChange & { target?: unknown })[], author: ZoningAuthor): { text: string; changed: number } {
    const store = this.hub.modelStore;
    if (!store) return { text: "No model loaded yet.", changed: 0 };
    const zoning = this.useZoning(this.host.solution?.path ?? store.solutionKey);
    const types = new Map(store.model.types.map((t) => [t.id, t]));
    const who: ZoningAuthor = author.by === "agent" ? { by: "agent", agent: author.agent ?? this.hub.agent } : author;
    const lines: string[] = [];
    let changed = 0;
    for (const change of changes) {
      const target = this.zoningTarget(change.target, types, change);
      if (typeof target === "string") {
        lines.push(target);
        continue;
      }
      const shown = target.kind === "district" ? target.name : simpleName(target.name);
      try {
        const { entry, heldByUser } = zoning.set(target, who, change);
        changed++;
        const layer = who.by === "user" ? entry.user : entry.agent;
        const parts: string[] = [];
        if (layer?.form !== undefined) parts.push(buildingFormWord(formOfKey(layer.form)!));
        if (layer?.place !== undefined) parts.push(`place ${layer.place}`);
        if (layer?.ring !== undefined) parts.push(`ring ${layer.ring}`);
        if (layer?.keep) parts.push("the form of the rules");
        const what = parts.length > 0 ? parts.join(", ") : "back to the rules";
        let line = `${shown}: ${what} (${who.by === "user" ? "set by the user" : "suggested"}).`;
        if (heldByUser.length > 0) line += ` The user chose ${heldByUser.map((f) => (f === "form" ? buildingFormWord(formOfKey(entry.user!.form!)!) : `${f} ${entry.user![f]}`)).join(", ")}; that stays.`;
        lines.push(line);
      } catch (e) {
        if (!(e instanceof ZoningError)) throw e;
        lines.push(`${shown}: ${e.message}`);
      }
    }
    if (changed > 0) this.host.relayout();
    return { text: lines.join("\n"), changed };
  }

  /**
   * A type or district of the model by ID or name, or the reason why not. A name is read for what the change can
   * apply to: a ring only to a district, a form, a place or `keep` only to a type. So a namespace named like its
   * project (or like a type) is the district for a ring, and the type for a form; where the name stays ambiguous for
   * that kind (a namespace in two projects, two types of that name), the agent is asked for the ID. Only when no
   * district or type of that name is there does the symbol index decide, as before.
   */
  private zoningTarget(ref: unknown, types: ReadonlyMap<string, { qualifiedName: string; kind: ZoningTarget["kind"] }>, change: ZoningChange = {}): ZoningTarget | string {
    const store = this.hub.modelStore!;
    if (typeof ref !== "string" || ref.trim() === "") return "A change needs a target: the ID or name of a type or namespace.";
    if (!store.nodeOf.has(ref) && !types.has(ref)) {
      const byName = this.zoningByName(ref, types, change);
      if (byName) return byName;
    }
    let id = ref;
    if (!store.nodeOf.has(id)) {
      const found = store.index.resolve(ref);
      if (!found.ok) return found.reason === "ambiguous" ? `"${ref}" names several: ${found.candidates.slice(0, 5).join(", ")}. Use the ID.` : `"${ref}" is not in the model.`;
      if (found.ids.length !== 1) return `"${ref}" names ${found.ids.length} places. Use the ID.`;
      id = found.ids[0]!;
    }
    const type = types.get(id);
    if (type) return { id, name: type.qualifiedName, kind: type.kind };
    const node = store.nodeOf.get(id);
    if (node !== undefined && store.city.kind[node] === NodeKind.District) return { id, name: store.label(id), kind: "district" };
    return `"${ref}" is neither a type nor a namespace.`;
  }

  /**
   * `zoningTarget` by name: the districts whose namespace is `ref` and the types whose qualified name is `ref`, the
   * kind the change applies to first (`ring`: districts; `form`, `place`, `keep`: types; `clear` alone: both). One of
   * them: it; several: a question for the ID; none of the wanted kind: the one of the other kind, whose check then says
   * what fits it. Null when neither is there (the symbol index decides).
   */
  private zoningByName(ref: string, types: ReadonlyMap<string, { qualifiedName: string; kind: ZoningTarget["kind"] }>, change: ZoningChange): ZoningTarget | string | null {
    const store = this.hub.modelStore!;
    const city = store.city;
    const districts: ZoningTarget[] = [];
    for (let i = 0; i < city.nodeCount; i++) {
      if (city.kind[i] !== NodeKind.District) continue;
      const id = city.strings[city.idRef[i]!]!;
      // The namespace as the index names it (the city's label of a district may be its last part only).
      if (store.index.label(id) === ref) districts.push({ id, name: store.label(id), kind: "district" });
    }
    const typed: ZoningTarget[] = [];
    for (const [id, t] of types) if (t.qualifiedName === ref) typed.push({ id, name: t.qualifiedName, kind: t.kind });
    if (districts.length === 0 && typed.length === 0) return null;
    const ring = change.ring !== undefined;
    const forType = change.form !== undefined || change.place !== undefined || change.keep !== undefined;
    const wanted = ring && !forType ? districts : forType && !ring ? typed : [...districts, ...typed];
    const pick = wanted.length > 0 ? wanted : districts.length > 0 ? districts : typed;
    if (pick.length === 1) return pick[0]!;
    const ids = `${pick.slice(0, 5).map((t) => t.id).join(", ")}${pick.length > 5 ? ", …" : ""}`;
    if (pick.every((t) => t.kind === "district")) return `"${ref}" names ${pick.length} namespaces (one per project): ${ids}. Use the ID.`;
    if (pick.every((t) => t.kind !== "district")) return `"${ref}" names ${pick.length} types: ${ids}. Use the ID.`;
    return `"${ref}" names both a namespace and a type: ${ids}. Use the ID (a ring is for the namespace, a form or place for the type).`;
  }

  // --- build mode of the window ------------------------------------------------------------------------

  /**
   * Answers the build mode: the zoning of one target, changes of the user's layer, "reset to rules", and two buildings
   * that trade lots in the city plan. The answer goes out first, the city a moment later (`USER_RELAYOUT_DELAY_MS`).
   * What the user sets is checked like the suggestions of an agent: IDs only, known forms, no form where the kind or
   * the test project decides. A bad request gets `error` with its requestId and changes nothing.
   */
  build(message: BuildMessage, reply: (m: ServerMessage) => void): void {
    const store = this.hub.modelStore;
    const requestId = String(message.requestId);
    const fail = (text: string, code = "bad-zoning") => reply({ type: "error", requestId, code, message: text });
    if (!store) return fail("No model is loaded yet", "no-model");
    // While the city is surveyed anew, it has no plan to trade or move lots in; its zoning may change (laid out after it).
    if (this.host.resurveying && (message.type === "lots.swap" || message.type === "lots.move" || message.type === "lots.free")) {
      return fail(this.host.resurveying.kind === "undo" ? "The city is being put back as it was; try again in a moment." : "The city is being surveyed anew; try again in a moment.", "busy");
    }
    const zoning = this.useZoning(this.host.solution?.path ?? store.solutionKey);
    try {
      switch (message.type) {
        case "zoning.get": {
          const info = typeof message.id === "string" ? zoningInfo(store, zoning, message.id) : null;
          if (!info) return fail(`"${String(message.id)}" is neither a type nor a district of the model.`);
          return reply({ type: "zoning", requestId, entries: [info] });
        }
        case "zoning.set": {
          const r = setUserZoning(store, zoning, message.changes, message.restore === true, message.agents);
          // Undo and redo of a reset are restores: what they put back no longer counts as taken away.
          if (message.restore === true) this.buildLog.restored(r.after);
          reply({ type: "zoning", requestId, entries: r.after, before: r.before });
          return this.host.scheduleRelayout(USER_RELAYOUT_DELAY_MS);
        }
        case "zoning.reset": {
          const r = resetUserZoning(store, zoning, { agent: message.agent === true });
          this.buildLog.reset(r.before, message.agent === true);
          reply({ type: "zoning", requestId, entries: r.after, before: r.before });
          if (r.before.length > 0) this.host.scheduleRelayout(USER_RELAYOUT_DELAY_MS);
          return;
        }
        case "lots.swap": {
          const refused = swapPrecheck(store, message.a, message.b);
          if (refused) return fail(refused, "bad-swap");
          const path = this.host.loadedFile?.path;
          // The plan kept last, not the one of the store: a second swap before the city is laid out keeps the first.
          const plan = path ? this.host.planFor(path) : null;
          if (!path || !plan) return fail("The city has no plan yet; wait for the model.", "bad-swap");
          const swapped = swapLots(plan, message.a, message.b);
          if (typeof swapped === "string") return fail(swapRefusalText(store, message.a, message.b, swapped), swapped === "other-district" ? "other-district" : "bad-swap");
          // A building at the square or the edge becomes normal in the same step (or undo puts its place back).
          const places = placesAfterSwap(store, zoning, [message.a, message.b], message.restore);
          this.host.keepPlan(path, swapped);
          this.buildLog.swapped(message.a, message.b);
          reply({ type: "zoning", requestId, entries: places.after, before: places.before, swapped: [message.a, message.b] });
          return this.host.scheduleRelayout(USER_RELAYOUT_DELAY_MS);
        }
        case "lots.move": {
          const id = message.id;
          const refused = swapPrecheck(store, id, id);
          if (refused) return fail(refused, "bad-move");
          if (typeof message.x !== "number" || typeof message.z !== "number" || !Number.isFinite(message.x) || !Number.isFinite(message.z)) {
            return fail("A move needs the corner of the new lot: x and z in metres.", "bad-move");
          }
          const path = this.host.loadedFile?.path;
          const plan = path ? this.host.planFor(path) : null;
          if (!path || !plan) return fail("The city has no plan yet; wait for the model.", "bad-move");
          const moved = moveLot(plan, id, message.x, message.z);
          if (typeof moved === "string") return fail(moveRefusalText(store, id, moved), moved === "other-district" ? "other-district" : "bad-move");
          // Onto a building of the same footprint it is a swap; that one must be a building of the model too.
          if (moved.swapped) {
            const other = swapPrecheck(store, id, moved.swapped);
            if (other) return fail(other, "bad-move");
          }
          const places = placesAfterSwap(store, zoning, moved.swapped ? [id, moved.swapped] : [id], message.restore);
          this.host.keepPlan(path, moved.plan);
          if (moved.swapped) this.buildLog.swapped(id, moved.swapped);
          else this.buildLog.moved(id, moved.from, moved.to);
          if (moved.swapped) reply({ type: "zoning", requestId, entries: places.after, before: places.before, swapped: [id, moved.swapped] });
          else reply({ type: "zoning", requestId, entries: places.after, before: places.before, moved: { id, x: moved.to.x, z: moved.to.z, from: moved.from } });
          return this.host.scheduleRelayout(USER_RELAYOUT_DELAY_MS);
        }
        case "lots.free": {
          const path = this.host.loadedFile?.path;
          const plan = path ? this.host.planFor(path) : null;
          if (!plan) return fail("The city has no plan yet; wait for the model.", "bad-move");
          const free = typeof message.id === "string" ? freeLots(plan, message.id) : null;
          if (!free) return fail(`"${String(message.id)}" is not a building of the city.`, "bad-move");
          return reply({ type: "lots", requestId, free: { id: message.id, ...free } });
        }
        case "zoning.origin": {
          const action = message.action;
          if (action !== "adopt" && action !== "back" && action !== "later") return fail('The origin of the zoning plan takes "adopt", "back" or "later".');
          if (action === "later") {
            // The question about the changed plan of the repository goes for every window; nothing is laid out anew.
            zoning.laterRepository();
            reply({ type: "zoning.switched", requestId, action, entries: zoning.size, origin: zoning.origin() ?? { plan: "own" } });
            if (!this.host.closed && this.hub.status.state === "ready") this.hub.setStatus({ ...this.hub.status });
            return;
          }
          const at = typeof message.at === "string" ? message.at : undefined;
          const done = action === "adopt" ? zoning.adoptRepository() : zoning.bringBack(at);
          this.switchedAt = new Date().toISOString();
          this.options.log?.(action === "adopt"
            ? `zoning: the city follows the ${done.entries} entries of the repository's plan; yours (${done.setAside ?? 0} entries) is set aside in the home`
            : `zoning: your plan of ${done.entries} entries is back${done.setAside !== null ? `; the one made since (${done.setAside} entries) is set aside` : ""}`);
          reply({ type: "zoning.switched", requestId, action, entries: done.entries, origin: zoning.origin() ?? { plan: "own" } });
          // Every window hears where the plan comes from now; the city follows a moment later.
          if (!this.host.closed && this.hub.status.state === "ready") this.hub.setStatus({ ...this.hub.status });
          return this.host.scheduleRelayout(USER_RELAYOUT_DELAY_MS);
        }
      }
    } catch (e) {
      if (!(e instanceof ZoningError)) throw e;
      reply({ type: "error", requestId, code: "bad-zoning", message: e.message, ...reasonOf(e) });
    }
  }

  // --- planning by the agent -----------------------------------------------------------------------

  /**
   * One batch of what is still open to plan (`codecivitas_survey`): districts first, then the uncertain types.
   * `after` continues after the last ID of the previous batch; `district` keeps to what lies inside one district.
   */
  survey(input: { after?: string | undefined; district?: string | undefined } = {}): string {
    const store = this.hub.modelStore;
    if (!store) return "No model loaded yet.";
    const zoning = this.useZoning(this.host.solution?.path ?? store.solutionKey);
    const text = this.host.planning.survey(store, zoning, input);
    this.publishPlanning();
    return text;
  }

  /**
   * Writes the suggestions of the agent (`codecivitas_zone`) into its own layer of the zoning and lays the city out
   * again a moment later. What the user set stays.
   */
  planCity(proposals: readonly Proposal[]): string {
    const store = this.hub.modelStore;
    if (!store) return "No model loaded yet.";
    const zoning = this.useZoning(this.host.solution?.path ?? store.solutionKey);
    const r = this.host.planning.propose(store, zoning, this.hub.agent, proposals);
    this.publishPlanning();
    if (r.written > 0) this.host.scheduleRelayout();
    return r.text;
  }

  /** Sends the planning state to the windows now, and again when the agent stops counting as planning. */
  private publishPlanning(): void {
    if (this.host.closed) return;
    const store = this.hub.modelStore;
    if (!store || this.hub.status.state !== "ready") return;
    this.hub.setStatus({ ...this.hub.status, planning: this.host.planning.state(store, this.zoningStore) });
    if (this.planningTimer) clearTimeout(this.planningTimer);
    const wait = this.host.planning.activeFor;
    if (wait > 0) {
      this.planningTimer = setTimeout(() => this.publishPlanning(), wait + 50);
      this.planningTimer.unref();
    }
  }
}

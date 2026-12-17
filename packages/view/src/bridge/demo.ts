/**
 * DemoBridge: the bridge of the static online demo. No server, no socket: the city, the lens data, the cards, the
 * source text and the members come from files of the same folder (`demo-data.ts`), the relations between types are
 * computed here with core, and one guided tour is played by `LocalTour`.
 *
 * - Every view message is either answered or refused out loud: `UNAVAILABLE` names the ones the demo cannot do, and
 *   the type check fails when the protocol gains a message nobody decided about.
 * - `limits` tells the window not to offer what would be refused.
 * - The language of the refusals and of the tour list is the window's.
 *
 * No DOM, tested in Node: `load` reads a file of the demo, by its path relative to the page.
 */

import {
  deriveModel,
  EMPTY_SCENE,
  normalizeModel,
  overviewArcs,
  PROTOCOL,
  queryArcs,
  type Arc,
  type ArcQuery,
  type CodeFacts,
  type Derived,
  type FileTree,
  type MemberHit,
  type Model,
  type ModelStatus,
  type ServerMessage,
  type ViewCapabilities,
  type ViewMessage,
  type ViewMessageType,
  type ViewState,
} from "@codecivitas/core";
import { LocalTour } from "../app/local-tour.js";
import { locale, messages, onLocaleChange } from "../i18n/i18n.js";
import {
  chunkOf,
  DEMO_FORMAT,
  DemoMemberIndex,
  demoSource,
  type DemoChunk,
  type DemoMembers,
  type DemoSession,
  type DemoType,
} from "./demo-data.js";
import { DEMO_TOUR_NAME, type DemoTour, type NamedDemoTour } from "./demo-tour.js";
import type { Bridge, HostLimits, HostTopic, Unsubscribe } from "./types.js";

/** The code of an `error` for something the demo cannot do; the window says its message. */
export const DEMO_UNAVAILABLE = "demo-unavailable";

/** As `MAX_ARCS` of the server. */
const MAX_ARCS = 500;

const m = messages("demo.bridge", {
  agent: {
    en: "Not in this demo: no AI assistant is connected here. Installed, CodeCivitas lets your assistant see and steer the same city.",
    de: "Nicht in dieser Demo: Hier ist kein KI-Assistent verbunden. Installiert lässt CodeCivitas deinen Assistenten dieselbe Stadt sehen und steuern.",
  },
  save: {
    en: "Not in this demo: nothing is saved here. Installed, CodeCivitas keeps what you mark, and your tours, for each solution.",
    de: "Nicht in dieser Demo: Hier wird nichts gespeichert. Installiert merkt sich CodeCivitas je Solution, was du markierst, und deine Touren.",
  },
  analyse: {
    en: "Not in this demo: nothing is analysed here. This city was made from a generated example beforehand.",
    de: "Nicht in dieser Demo: Hier wird nichts analysiert. Diese Stadt wurde vorab aus einem erzeugten Beispiel gebaut.",
  },
  missing: { en: "This file of the demo could not be loaded: {file}", de: "Diese Datei der Demo konnte nicht geladen werden: {file}" },
});

type Answered = "hello" | "scene.ack" | "state" | "arcs.request" | "details.request" | "source.request" | "members.request" | "member.relations.request" | "files.request" | "codeFacts.request" | "tour.control" | "layerStyle";

/** Everything the demo cannot do, by what is missing for it. A new view message must be placed here or answered. */
export const UNAVAILABLE: Record<Exclude<ViewMessageType, Answered>, HostTopic> = {
  "source.edit": "save",
  "source.save": "save",
  "source.openEditor": "save",
  "bookmark.save": "save",
  "bookmark.delete": "save",
  "order.create": "agent",
  "order.withdraw": "agent",
  "note.save": "save",
  "note.delete": "save",
  "todo.save": "save",
  "todo.done": "save",
  "todo.delete": "save",
  "understood.set": "save",
  "understood.undo": "save",
  "zoning.get": "save",
  "zoning.set": "save",
  "zoning.reset": "save",
  "zoning.origin": "save",
  // Sharing with the team writes into the repository: the demo has none (the status names no files to share into).
  share: "save",
  "lots.swap": "save",
  "lots.move": "save",
  "lots.free": "save",
  "proposal.create": "save",
  "proposal.order": "agent",
  "proposal.withdraw": "save",
  "proposal.remove": "save",
  "proposal.refresh": "save",
  "tour.question": "agent",
  "tour.edit": "save",
  "tour.save": "save",
  reanalyze: "analyse",
  // The start check: the demo has no solution, so the window never offers it there.
  "startCheck.later": "analyse",
  "startCheck.ask": "agent",
  resurvey: "analyse",
  resurveyUndo: "analyse",
  exportParts: "analyse",
  // The landscape: where nothing is saved the window keeps the choice itself and never sends it.
  scenery: "save",
  fold: "save",
  "domainRules.preview": "analyse",
  "domainRules.write": "analyse",
  "layerRules.preview": "analyse",
  "layerRules.write": "analyse",
  "coverage.use": "analyse",
  "live.explain": "analyse",
  "live.usages": "analyse",
  "live.review": "analyse",
  "live.evaluate": "analyse",
  "live.diagnostics": "analyse",
  "live.afterSave": "analyse",
  "live.cancel": "analyse",
};

/** Two pure functions of the server, handed in by the page (and by the tests) so the demo answers as a server does. */
export interface DemoServerLogic {
  searchMembers(find: (query: string, limit: number) => MemberHit[], query: string, limit: number): MemberHit[];
  withUncertainReasons(arcs: Arc[], model: Model): Arc[];
}

export interface DemoBridgeOptions {
  capabilities: ViewCapabilities;
  /** Reads a JSON file of the demo by its path relative to the page, e.g. `data/session.json`. */
  load(path: string): Promise<unknown>;
  logic: DemoServerLogic;
  /** A file could not be read; the page says so. */
  failed?(file: string, error: unknown): void;
}

export class DemoBridge implements Bridge {
  readonly capabilities: ViewCapabilities;
  readonly limits: HostLimits = { lacks: new Set<HostTopic>(["agent", "save", "analyse"]), note: (topic) => m(topic) };

  private readonly messageHandlers = new Set<(message: ServerMessage) => void>();
  private readonly connectionHandlers = new Set<(connected: boolean) => void>();
  private readonly files = new Map<string, Promise<unknown>>();
  private session: DemoSession | null = null;
  private status: ModelStatus | null = null;
  private graph: Promise<{ model: Model; derived: Derived }> | null = null;
  private members: Promise<DemoMemberIndex> | null = null;
  /** The tours of the list: the one made from the model first, then the solution's own (`DemoSession.curated`). */
  private tourData: NamedDemoTour[] = [];
  private seq = 0;
  private lastAction = 0;
  private closed = false;
  private unsubscribeLocale: (() => void) | null = null;
  private readonly tour = new LocalTour({
    publish: (tour) => this.emit({ type: "tour", tour }),
    play: (scene, id, index) => this.emit({ type: "scene", seq: ++this.seq, scene, origin: "tour", timeoutMs: 0, tour: { id, index } }),
  });

  constructor(private readonly options: DemoBridgeOptions) {
    this.capabilities = options.capabilities;
  }

  async connect(): Promise<void> {
    this.closed = false;
    let session: DemoSession;
    try {
      session = (await this.read("data/session.json")) as DemoSession;
      if (session.format !== DEMO_FORMAT) throw new Error(`format ${String(session.format)}`);
      const made = (await this.read("data/tour.json")) as DemoTour;
      const curated = (session.curated ?? 0) > 0 ? ((await this.read("data/curated-tours.json")) as NamedDemoTour[]) : [];
      this.tourData = [{ name: DEMO_TOUR_NAME, ...made }, ...curated.filter((t) => t.name !== DEMO_TOUR_NAME)];
    } catch (error) {
      this.options.failed?.("data/session.json", error);
      return;
    }
    if (this.closed) return;
    this.session = session;
    this.connectionHandlers.forEach((h) => h(true));
    // The demo answers `files.request` from its own data, or with an error when that cannot be read.
    this.emit({ type: "hello", protocol: PROTOCOL, serverVersion: session.serverVersion, viewId: "demo", generation: 1, files: true });
    for (const message of session.messages) {
      if (message.type === "model.status") this.status = message.status;
      this.emit(message);
    }
    this.emit({ type: "views.lead", viewId: "demo", generation: 1 });
    this.emit({ type: "scene", seq: this.seq, scene: { ...EMPTY_SCENE }, origin: "server", timeoutMs: 0 });
    this.emitTours();
    this.unsubscribeLocale = onLocaleChange(() => this.emitTours());
  }

  send(message: ViewMessage): void {
    if (this.closed || !this.session) return;
    switch (message.type) {
      case "hello":
      case "scene.ack":
        return;
      case "state":
        return this.onState(message.state);
      case "details.request":
        return void this.answer(message.requestId, async () => {
          const type = await this.typeOf(message.id);
          return type ? { type: "details", requestId: message.requestId, details: type.details } : this.unknown(message.requestId, message.id);
        });
      case "source.request":
        return void this.answer(message.requestId, async () => {
          const index = await this.memberIndex();
          const owner = index.hasType(message.id) ? null : index.typeOfMember(message.id);
          const type = await this.typeOf(owner ?? message.id);
          if (!type) return this.unknown(message.requestId, message.id);
          const member = owner !== null ? (type.details.members.find((x) => x.id === message.id) ?? null) : null;
          const source = demoSource(type, member, { ...(message.file !== undefined ? { file: message.file } : {}), ...(message.line !== undefined ? { line: message.line } : {}) });
          return source ? { type: "source", requestId: message.requestId, source } : { type: "error", requestId: message.requestId, code: "no-source", message: `No source file known for "${message.id}"` };
        });
      case "members.request":
        return void this.answer(message.requestId, async () => {
          const index = await this.memberIndex();
          const limit = Math.max(1, Math.min(100, message.limit ?? 20));
          const hits = this.options.logic.searchMembers((query, most) => index.find(query, most), message.query, limit + 1);
          return { type: "members", requestId: message.requestId, query: message.query, hits: hits.slice(0, limit), more: hits.length > limit };
        });
      case "member.relations.request":
        return void this.answer(message.requestId, async () => {
          const relations = (await this.memberIndex()).relations(message.id, Math.max(1, Math.min(200, message.limit ?? 30)));
          return relations ? { type: "member.relations", requestId: message.requestId, relations } : this.unknown(message.requestId, message.id);
        });
      case "arcs.request":
        return void this.answer(message.requestId, async () => this.arcs(message.requestId, message.query));
      case "codeFacts.request":
        return void this.answer(message.requestId, async () => ({ type: "codeFacts", requestId: message.requestId, facts: (await this.read("data/code-facts.json")) as CodeFacts }));
      case "files.request":
        return void this.answer(message.requestId, async () => ({ type: "files", requestId: message.requestId, tree: (await this.read("data/files.json")) as FileTree }));
      case "tour.control":
        if (message.action === "start") {
          if (message.file === undefined || !this.startTour(message.file)) this.emit({ type: "error", ...(message.requestId !== undefined ? { requestId: message.requestId } : {}), code: "no-tour", message: m("save") });
          return;
        }
        return this.tour.control(message.action, message.at, message.index, message.auto === true);
      case "layerStyle": {
        // A reading of the same city, which the view judges itself: kept for as long as the page is open.
        if (!this.status) return;
        this.status = { ...this.status, layerStyle: message.style };
        return this.emit({ type: "model.status", status: this.status });
      }
      default: {
        const topic = UNAVAILABLE[message.type];
        const requestId = (message as { requestId?: unknown }).requestId;
        return this.emit({ type: "error", ...(typeof requestId === "string" ? { requestId } : {}), code: DEMO_UNAVAILABLE, message: this.limits.note(topic) });
      }
    }
  }

  onMessage(handler: (message: ServerMessage) => void): Unsubscribe {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onConnectionChange(handler: (connected: boolean) => void): Unsubscribe {
    this.connectionHandlers.add(handler);
    return () => this.connectionHandlers.delete(handler);
  }

  close(): void {
    this.closed = true;
    this.unsubscribeLocale?.();
    this.unsubscribeLocale = null;
  }

  protected emit(message: ServerMessage): void {
    if (this.closed) return;
    this.messageHandlers.forEach((h) => h(message));
  }

  private async answer(requestId: string, produce: () => Promise<ServerMessage>): Promise<void> {
    try {
      this.emit(await produce());
    } catch (error) {
      this.emit({ type: "error", requestId, code: "internal", message: (error as Error).message });
    }
  }

  private unknown(requestId: string, id: string): ServerMessage {
    return { type: "error", requestId, code: "unknown-symbol", message: `"${id}" is not known` };
  }

  /** A file of the demo, read once; a failed read is tried again the next time. */
  private read(path: string): Promise<unknown> {
    let file = this.files.get(path);
    if (!file) {
      file = this.options.load(path).catch((error: unknown) => {
        this.files.delete(path);
        this.options.failed?.(path, error);
        throw new Error(m("missing", { file: path }));
      });
      this.files.set(path, file);
    }
    return file;
  }

  private async typeOf(id: string): Promise<DemoType | null> {
    const chunk = (await this.read(`data/types/${chunkOf(id, this.session!.chunks)}.json`)) as DemoChunk;
    return Object.hasOwn(chunk, id) ? chunk[id]! : null;
  }

  private memberIndex(): Promise<DemoMemberIndex> {
    this.members ??= this.read("data/members.json").then((data) => new DemoMemberIndex(data as DemoMembers));
    this.members.catch(() => (this.members = null));
    return this.members;
  }

  private async arcs(requestId: string, query: ArcQuery): Promise<ServerMessage> {
    this.graph ??= this.read("data/graph.json").then((data) => ({ model: data as Model, derived: deriveModel(normalizeModel(data as Model)) }));
    this.graph.catch(() => (this.graph = null));
    const { model, derived } = await this.graph;
    const found =
      query.from.length === 0
        ? { ...overviewArcs(derived, query.kinds?.length ? { kinds: query.kinds } : {}), groups: [] }
        : queryArcs(derived, query, { limit: MAX_ARCS });
    const { arcs, truncated, groups } = found;
    return { type: "arcs", requestId, arcs: this.options.logic.withUncertainReasons(arcs, model), truncated, ...(groups.length > 0 ? { groups } : {}) };
  }

  /**
   * The tours: the one made from the model as a built-in one, those of the solution the page carries (`curated`) as
   * the solution's own tours; nothing of them can be edited or saved here.
   */
  private emitTours(): void {
    if (this.tourData.length === 0) return;
    const lang = locale();
    const info = ({ name, tour }: NamedDemoTour) => {
      const title = (lang !== tour.lang ? tour.titles?.find((t) => t.lang.toLowerCase().split("-")[0] === lang)?.title : undefined) ?? tour.title;
      return { name, title, ...(tour.titles ? { titles: tour.titles } : {}), stations: tour.stations.length, outdated: 0, level: tour.level, lang: tour.lang, origin: tour.origin, problems: 0 };
    };
    this.emit({
      type: "tours",
      tours: this.tourData.filter((t) => t.name !== DEMO_TOUR_NAME).map(info),
      builtins: this.tourData.filter((t) => t.name === DEMO_TOUR_NAME).map(info),
    });
  }

  /** Starts a tour of the list by its name; false when there is none of that name. */
  private startTour(name: string): boolean {
    const data = this.tourData.find((t) => t.name === name);
    if (!data) return false;
    this.tour.start(data.tour, (ref) => (Object.hasOwn(data.labels, ref) ? { id: ref, label: data.labels[ref]! } : null));
    return true;
  }

  /** As the server does with its tours: a navigation of the user pauses a playing tour. */
  private onState(state: ViewState): void {
    const newest = (state.lastActions ?? []).reduce((max, a) => Math.max(max, a.at), 0);
    if (newest <= this.lastAction) return;
    this.lastAction = newest;
    this.tour.pause("user");
  }
}

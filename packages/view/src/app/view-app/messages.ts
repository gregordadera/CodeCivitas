/**
 * The messages of the server, handed on to the part of the view app (`ViewApp`) they are for. The request objects of
 * the window (build mode, proposals, city actions, layer style, landscape, lens data, runtime calls) take theirs first.
 */

import { decodeCity, type ServerMessage } from "@codecivitas/core";
import { airportCalls } from "../timeline.js";
import { statusPhase } from "../../ui/analysis.js";
import { readUnderstood } from "../understood.js";
import { followIds } from "../follow.js";
import type { RequestKind } from "./types.js";
import type { ViewAppHost } from "./host.js";

/** Request IDs start with a letter for their kind (see `nextId`). */
const REQUEST_KINDS: Record<string, RequestKind> = { a: "arcs", d: "details", s: "source", m: "members", r: "relations" };

/** What this part reads and calls of the view app and its other parts (`host.ts`). */
export type MessageDeskHost = Pick<
  ViewAppHost,
  | "folds"
  | "activity"
  | "agentName"
  | "applyConstruction"
  | "applySignMarks"
  | "askDetails"
  | "bookmarkList"
  | "build"
  | "byId"
  | "changesShown"
  | "chronicleInfo"
  | "chronicleNo"
  | "chronicleReceived"
  | "city"
  | "cityActions"
  | "cityArrivedAt"
  | "cityChanges"
  | "cityChangesNo"
  | "cityChangesPending"
  | "cityNo"
  | "clearOpened"
  | "codeFacts"
  | "codeSigns"
  | "constructionInfo"
  | "constructionNo"
  | "coverageArrived"
  | "current"
  | "cut"
  | "detailsAsked"
  | "emit"
  | "firstStart"
  | "flushAcks"
  | "followProbably"
  | "generationNo"
  | "helloCount"
  | "keepLocalScene"
  | "lastDetails"
  | "layerStyles"
  | "linked"
  | "live"
  | "loadCity"
  | "local"
  | "memberFocus"
  | "memberRelations"
  | "memberRequest"
  | "memberRequests"
  | "modelStatus"
  | "monotonic"
  | "noteSummary"
  | "now"
  | "onScene"
  | "openType"
  | "ordersInfo"
  | "paintCutaway"
  | "proposals"
  | "reading"
  | "receiveChurn"
  | "receiveTrail"
  | "relations"
  | "relationsContext"
  | "renderer"
  | "repaint"
  | "reportRelationsIfChanged"
  | "sceneries"
  | "sendUnsent"
  | "setLeading"
  | "setOpenDetails"
  | "sourceArrived"
  | "sourceRequest"
  | "statusSinceAt"
  | "syncAgents"
  | "timelineNo"
  | "timelineOffset"
  | "timelineWire"
  | "todoList"
  | "tour"
  | "tourBrokenList"
  | "tourBuiltinList"
  | "tourFileList"
  | "tourInfo"
  | "understoodData"
  | "understoodShown"
  | "understoodVersion"
  | "updateStates"
  | "viewId"
  | "zoningOrigin"
  | "teamShare"
>;

export class MessageDesk {
  constructor(private readonly host: MessageDeskHost) {}

  onMessage(m: ServerMessage): void {
    // Answers to the build mode, and its refusals, are its own.
    if (this.host.build.receive(m)) return this.host.emit({ type: "changed" });
    if (this.host.zoningOrigin.receive(m)) return this.host.emit({ type: "changed" });
    if (this.host.teamShare.receive(m)) return;
    if (this.host.proposals.receive(m, this.host.agentName)) return this.host.emit({ type: "changed" });
    if (this.host.cityActions.receive(m)) return this.host.emit({ type: "changed" });
    if (this.host.layerStyles.receive(m)) return;
    if (this.host.folds.receive(m)) return;
    if (this.host.sceneries.receive(m)) return;
    if (this.host.live.receive(m)) return;
    if (m.type === "coverage") this.host.coverageArrived(m.coverage);
    if (this.host.codeFacts.receive(m)) return;
    switch (m.type) {
      case "hello":
        this.host.viewId = m.viewId;
        this.host.generationNo = m.generation;
        this.host.agentName = m.agent ?? null;
        this.host.linked = true;
        this.host.activity.useSignals(m.activity === true);
        // An agent that is there when the window opens stands at its gate; one that comes later lands.
        this.host.syncAgents(this.host.helloCount++ === 0 ? "cut" : "fly");
        // Back after a drop: what the user did meanwhile went nowhere. The server hears it now, and its scene for
        // synchronisation, sent before it heard this, does not take the view back.
        if (this.host.sendUnsent()) this.host.keepLocalScene();
        break;
      case "agent":
        // The agent came or went while this view was open: its aircraft lands or takes off.
        if ((m.agent ?? null) === this.host.agentName) break;
        this.host.agentName = m.agent ?? null;
        this.host.syncAgents("fly");
        break;
      case "agent.activity":
        this.host.activity.signal(this.host.monotonic());
        this.host.syncAgents("fly");
        break;
      case "zoning":
        break;
      case "changes":
        this.host.cityChanges = m.changes;
        this.host.cityChangesPending = m.pending === true;
        this.host.cityChangesNo++;
        this.host.followProbably();
        if (this.host.current.lens === "changes" && this.host.city) {
          this.host.repaint();
          this.host.updateStates();
        }
        break;
      case "churn":
        this.host.receiveChurn(m.churn);
        break;
      case "chronicle":
        this.host.chronicleInfo = m.chronicle ?? null;
        this.host.chronicleReceived = true;
        this.host.chronicleNo++;
        // The lens since the last visit paints the new report; the keys of the window follow the count.
        if (this.host.changesShown.visit) {
          this.host.cityChangesNo++;
          if (this.host.current.lens === "changes" && this.host.city) {
            this.host.repaint();
            this.host.updateStates();
          }
        }
        break;
      case "codeSigns":
        // Signs in the code: marks after the names on the signs of the buildings.
        this.host.codeSigns = Array.isArray(m.signs) ? m.signs : [];
        this.host.applySignMarks();
        break;
      case "trail":
        this.host.receiveTrail(m);
        break;
      case "timeline":
        this.host.timelineWire = m.timeline ?? null;
        if (this.host.timelineWire) this.host.timelineOffset = this.host.timelineWire.at - this.host.now();
        // The calls at the airport: what ran when the window opened stands there, what begins later lands.
        this.host.renderer.setAgentCalls?.(airportCalls(this.host.timelineWire), this.host.timelineNo === 0 ? "cut" : "fly");
        this.host.timelineNo++;
        this.host.emit({ type: "changed" });
        break;
      case "construction":
        this.host.constructionInfo = m.construction ?? null;
        this.host.constructionNo++;
        this.host.applyConstruction();
        // The floors of the opened building follow the changed lines.
        if (this.host.cut) this.host.paintCutaway();
        break;
      case "model.status":
        if (this.host.statusSinceAt === null || statusPhase(m.status) !== statusPhase(this.host.modelStatus)) this.host.statusSinceAt = this.host.now();
        this.host.modelStatus = m.status;
        this.host.cityActions.statusChanged(m.status);
        this.host.layerStyles.statusChanged(m.status);
        this.host.folds.statusChanged(m.status);
        this.host.sceneries.statusChanged(m.status);
        this.host.zoningOrigin.statusChanged(m.status);
        this.host.teamShare.statusChanged(m.status);
        this.host.codeFacts.statusChanged(m.status);
        this.host.firstStart.statusChanged(m.status);
        break;
      case "city": {
        const arrivedAt = this.host.monotonic();
        const city = decodeCity(m.city);
        this.host.cityArrivedAt = city.stage === "full" ? this.host.now() : null;
        this.host.loadCity(city, arrivedAt, followIds(m.follow));
        break;
      }
      case "views.lead":
        this.host.setLeading(m.viewId === this.host.viewId);
        break;
      case "scene":
        this.host.onScene(m.seq, m.scene, m.origin, m.panel ?? null, m.origin === "tour" ? (m.tour ?? null) : null);
        break;
      case "tour":
        // Always before the scene of its station: the bar knows the text when the scene arrives.
        this.host.tourInfo = m.tour ?? null;
        // A tour of the server takes the place of a walk along a path in this window.
        if (m.tour && m.tour.state !== "ended" && this.host.local.active) this.host.local.clear();
        this.host.emit({ type: "tour", tour: this.host.tour });
        break;
      case "tours":
        this.host.tourFileList = m.tours;
        this.host.tourBuiltinList = Array.isArray(m.builtins) ? m.builtins : [];
        this.host.tourBrokenList = Array.isArray(m.broken) ? m.broken : [];
        break;
      case "tour.saved":
        this.host.emit({ type: "tourSaved", file: m.file, origin: m.origin });
        break;
      case "arcs":
        if (this.host.relations.receive(this.host.relationsContext(), m.requestId, m.arcs, m.truncated, m.groups)) {
          this.host.repaint();
          this.host.updateStates();
          this.host.flushAcks();
          this.host.reportRelationsIfChanged();
        }
        break;
      case "understood":
        this.host.understoodData = readUnderstood(m);
        this.host.understoodVersion++;
        if (this.host.understoodShown) {
          this.host.repaint();
          this.host.updateStates();
        }
        if (m.done) this.host.emit({ type: "understood", id: m.done.id, action: m.done.action });
        break;
      case "details": {
        // An answer asked for an older city (a new analysis or solution came meanwhile) is dropped: the selection
        // asked anew with the city, the panel Structure asks again for the types it holds open, and so does the
        // opened building here.
        const askedFor = this.host.detailsAsked.get(m.requestId);
        this.host.detailsAsked.delete(m.requestId);
        if (askedFor !== undefined && askedFor !== this.host.cityNo) {
          const id = m.details?.id;
          if (id !== undefined && id === this.host.openType && this.host.byId.has(id)) this.host.askDetails(id);
          return;
        }
        // The panel Structure asks for the members of types it opens ("dT…"): those answers are not the
        // details of the selection, which a partial type's main file is chosen from (`requestSource`).
        if (!m.requestId.startsWith("dT") || this.host.lastDetails?.id === m.details?.id) this.host.lastDetails = m.details;
        if (m.details && this.host.reading.details(m.details.id, m.details.fingerprint)) this.host.understoodVersion++;
        this.host.noteSummary(m.details);
        if (m.details && m.details.id === this.host.openType) this.host.setOpenDetails(m.details);
        this.host.emit({ type: "details", details: m.details });
        break;
      }
      case "bookmarks":
        this.host.bookmarkList = m.bookmarks;
        break;
      case "orders":
        this.host.ordersInfo = { orders: m.orders, localNotes: m.localNotes, spelling: m.spelling, notNeeded: m.notNeeded };
        // A local note or a note line found in the file keeps code: the lens Unused shows it at once.
        if (this.host.current.lens === "unused" && this.host.city) {
          this.host.repaint();
          this.host.updateStates();
        }
        break;
      case "todos":
        this.host.todoList = m.todos;
        break;
      case "source":
        if (m.requestId !== this.host.sourceRequest) return;
        this.host.sourceArrived(m.source);
        this.host.emit({ type: "source", source: m.source });
        break;
      case "source.changes":
        if (m.requestId === this.host.sourceRequest) this.host.emit({ type: "sourceChanges", changes: m.changes });
        return;
      case "members":
        if (m.requestId !== this.host.memberRequest) return;
        this.host.emit({ type: "members", query: m.query, hits: m.hits, more: m.more });
        return;
      case "member.relations":
        // An answer not asked for any more (a new city cleared the requests) belongs to the model it was asked of.
        if (!this.host.memberRequests.has(m.requestId)) return;
        this.host.memberRequests.delete(m.requestId);
        this.host.memberRelations.set(m.relations.id, m.relations);
        this.host.emit({ type: "memberRelations", relations: m.relations });
        // The arcs from the chosen floor were waiting for this answer.
        if (this.host.memberFocus()?.member !== m.relations.id) return;
        this.host.repaint();
        this.host.updateStates();
        this.host.flushAcks();
        break;
      case "error":
        if (m.requestId?.startsWith("local-source-")) return;
        if (m.requestId !== undefined) this.host.detailsAsked.delete(m.requestId);
        if (m.requestId !== undefined && this.host.relations.fail(m.requestId)) {
          this.host.repaint();
          this.host.updateStates();
          this.host.flushAcks();
        }
        const request = m.requestId === undefined ? undefined : REQUEST_KINDS[m.requestId.charAt(0)];
        if (request === "source" && m.requestId === this.host.sourceRequest) {
          // No source text, so no opened building: nothing says which type the panel would show.
          this.host.clearOpened();
          this.host.flushAcks();
        }
        if (request === "relations" && m.requestId !== undefined) {
          // Nothing is known about this member: the lens shows the relations of the type instead.
          const id = this.host.memberRequests.get(m.requestId);
          this.host.memberRequests.delete(m.requestId);
          if (id !== undefined) this.host.memberRelations.set(id, { id, known: false, callers: [], callees: [], moreCallers: 0, moreCallees: 0, moreByGroup: { callers: {}, callees: {} } });
          this.host.flushAcks();
        }
        // A failed request that a newer one replaced says nothing about what is shown now.
        if ((request === "source" && m.requestId !== this.host.sourceRequest) || (request === "members" && m.requestId !== this.host.memberRequest)) break;
        this.host.emit({ type: "error", code: m.code, message: m.message, ...(request ? { request } : {}), ...(m.reason !== undefined ? { reason: m.reason } : {}), ...(m.values !== undefined ? { values: m.values } : {}) });
        break;
    }
    this.host.emit({ type: "changed" });
  }
}

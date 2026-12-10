/**
 * The types of the view app (`ViewApp`, `../view-app.ts`) that its parts share: the events to the shell, the kinds of
 * requests, the options, a scene waiting for its confirmation, and how many IDs a report names.
 */

import type {
  PanelId,
  MemberHit,
  MemberRelations,
  ErrorValues,
  SourceChanges,
  SourceText,
  TourOrigin,
  TourInfo,
  TypeDetails,
} from "@codecivitas/core";
import type { Appearance } from "../../render/daylight.js";
import type { FirstStartEnv } from "../first-start.js";
import type { BuildNote } from "../build-mode.js";
import type { ProposalNote } from "../proposals.js";
import type { LiveNote } from "../live.js";
import type { ShareNote } from "../share-requests.js";
import type { CityActionNote } from "../city-actions.js";
import type { LayerStyleNote } from "../layer-style.js";
import type { SceneryNote, SceneryStorage } from "../scenery-choice.js";
import type { WorkerLike } from "../architecture-source.js";
import type { UnderstoodAction } from "../understood.js";
import type { FollowIds } from "../follow.js";
import type { CodeFactsNote } from "../code-facts.js";

export type ViewAppEvent =
  | { type: "changed" }
  | { type: "details"; details: TypeDetails | null }
  | { type: "source"; source: SourceText | null }
  /** The changed lines of the source text last shown (idea 3); arrives after its `source`. */
  | { type: "sourceChanges"; changes: SourceChanges }
  /** Answer to `findMembers`; only the answer to the latest query is passed on. */
  | { type: "members"; query: string; hits: MemberHit[]; more: boolean }
  /** Answer to `requestMemberRelations`. */
  | { type: "memberRelations"; relations: MemberRelations }
  | { type: "suggestion"; text: string | null }
  /** A mark of this window was saved (`understood.ts`). */
  | { type: "understood"; id: string; action: UnderstoodAction }
  /** A scene came with a panel of the cockpit to open (beside the scene, see `ServerMessage` "scene"). */
  | { type: "panel"; panel: PanelId }
  /**
   * `request` says which kind of request failed, if the error answers one. `reason`, `values`: which sentence `message`
   * is, for the window's own words (protocol `error`).
   */
  | { type: "error"; code: string; message: string; request?: RequestKind; reason?: string; values?: ErrorValues }
  /** The server answered a change of the build mode: done, undone, redone, or refused with its reason. */
  | { type: "build"; note: BuildNote }
  /** About proposals: an answer to this view, a suggestion of the agent, an acceptance, or a refusal. */
  | { type: "proposal"; note: ProposalNote }
  /** A new analysis or surveying the city anew: done, undone, or refused with its reason. */
  | { type: "city"; note: CityActionNote }
  /** The layer direction: taken, refused, or not answered (an older server). */
  | { type: "layerStyle"; note: LayerStyleNote }
  /** The landscape of the solution changed (every name and colour of the land is another), or a choice was answered. */
  | { type: "scenery"; note?: SceneryNote }
  /** The lens data: a domain map written or refused, a part on request refused or not answered. */
  | { type: "facts"; note: CodeFactsNote }
  /** The provider's runtime calls: their state changed, or an answer to say. */
  | { type: "live"; note?: LiveNote }
  /** "Share with the team": the file was written, was up to date, or was refused. */
  | { type: "share"; note: ShareNote }
  /**
   * A new analysis renamed types, districts or projects (`city.follow`): the view moved its selection and open
   * code along; the shell moves what it holds by ID too (history).
   */
  | { type: "followed"; next: FollowIds; estimate?: [string, string][] }
  /** The tour as the server holds it now (message `tour`); the station's scene follows. */
  | { type: "tour"; tour: TourInfo | null }
  /**
   * The scene of a tour station is confirmed (`scene.ack` sent): the camera has arrived and the arcs are there, or
   * the view gave up waiting after `ackWaitMs` (`fallback`; `camera` says whether the camera had arrived by then).
   * The tour bar starts the station's text now.
   */
  | { type: "tourArrived"; id: number; index: number; durationMs: number; fallback: boolean; camera: boolean }
  /** The server saved the tour this window asked to save (`tour.saved`): the file and the origin it has now. */
  | { type: "tourSaved"; file: string; origin: TourOrigin };

export type RequestKind = "arcs" | "details" | "source" | "members" | "relations";

export interface ViewAppOptions {
  /** Longest wait for camera and arcs before a scene is confirmed anyway. Default 3000 ms (server waits 4000). */
  ackWaitMs?: number;
  /** Wall clock for user priority, default `Date.now`. */
  now?: () => number;
  /** Monotonic clock for durations, default `performance.now`. */
  monotonic?: () => number;
  /** Browser side of the first start (memory, motion preference, visibility); see `browserFirstStartEnv`. */
  firstStart?: FirstStartEnv;
  /** Light or dark mode at the start (`AppearanceControl`). Default: light. */
  appearance?: Appearance;
  /** Where the landscape is remembered when the host keeps nothing (the demo): the cookies of the window. */
  sceneryStorage?: SceneryStorage;
  /**
   * Starts the worker that finds the cycles of the lens Architecture (`architecture-worker.ts`); without one they are
   * computed on the main thread, a turn of the event loop later.
   */
  architectureWorker?: () => WorkerLike | null;
}

export interface PendingAck {
  seq: number;
  t0: number;
  cameraDone: boolean;
  timer: ReturnType<typeof setTimeout>;
  /** The scene of a tour station: its confirmation starts the station's text. */
  tour?: { id: number; index: number };
}

export const MAX_REPORTED_IDS = 20;

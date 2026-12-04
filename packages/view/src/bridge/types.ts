/**
 * Bridge: the only way the view talks to the server. One implementation per host:
 * - WebSocketBridge for the window (preview)
 * - DemoBridge for the static online demo: answers from files built beforehand, no server (`demo.ts`)
 * - ResourcePollBridge for the inline widget (MVP; resource polling every 500 ms, selection via digit URIs, PoC)
 * The rest of the view must not know which one is active.
 */

import type { ServerMessage, ViewCapabilities, ViewMessage } from "@codecivitas/core";

export type Unsubscribe = () => void;

/**
 * What a host without a server cannot do:
 * - `agent`: no agent is connected, so asking it, orders, suggestions, footprints and questions at a tour have no
 *   reader.
 * - `save`: nothing the user marks is kept: bookmarks, to-dos, code notes, proposals, the build mode, tour edits.
 * - `analyse`: nothing is analysed or written: coverage files, layer and domain rules, the provider's calls.
 */
export type HostTopic = "agent" | "save" | "analyse";

/**
 * Said by a bridge whose host cannot do everything, so the window does not offer what would run into nothing. The
 * words come from the bridge: a window that talks to a server carries none of them.
 */
export interface HostLimits {
  readonly lacks: ReadonlySet<HostTopic>;
  /** One or two sentences in the window's language: why something of `topic` is not available here. */
  note(topic: HostTopic): string;
}

/**
 * Why a window that lost its server will not get it back by waiting a moment:
 * - `restarted`: a CodeCivitas answers at the address of the page, but not to this window's token. Every start has a
 *   new token, so this window belongs to an earlier start and can never connect again.
 * - `ended`: nothing answers there. The server ended, or the computer slept; only the second comes back.
 */
export type ServerLost = "restarted" | "ended";

export interface Bridge {
  readonly capabilities: ViewCapabilities;
  /** Absent: the host can do everything (a CodeCivitas server). */
  readonly limits?: HostLimits;
  connect(): Promise<void>;
  send(message: ViewMessage): void;
  onMessage(handler: (message: ServerMessage) => void): Unsubscribe;
  onConnectionChange(handler: (connected: boolean) => void): Unsubscribe;
  /**
   * Optional: tells when a lost connection turned out to be more than a short drop (`ServerLost`), and `null` when
   * it is back. A bridge that cannot know never calls it.
   */
  onLostChange?(handler: (lost: ServerLost | null) => void): Unsubscribe;
  close(): void;
}

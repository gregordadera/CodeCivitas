/**
 * Asking the server for the folders and files of the solution (`files.request`), for the view by
 * folders of the panel Structure. One request at a time, for the city shown; the answer or a refusal ends it, and an
 * answer to an older request is dropped. Kept out of the window so it runs in Node.
 *
 * What the view waits for is the server's answer. A server from before the folders ignores the request and stays
 * silent, and only time tells that. So the wait is bounded by what a server needs for a solution of this size, no
 * longer: the server makes the tree once per model in short turns (preset L, 100,000 types: about 1.2 s of work and
 * 12.5 MB, measured), so the patience is 3 s plus 0.06 ms per node of the city (L: some 9.6 s instead of 30 s). A late
 * answer still counts.
 *
 * A request without a connection, or one lost with it, is no silence of the server: the waiting stops with the
 * connection. The server sends its city after every `hello`, and the next city asks anew; when none comes within the
 * patience after the reconnect, the same city is asked again.
 *
 * A server that says in `hello` whether it answers (`hello.files`) needs no guess. One that says
 * false is not asked at all: the default view falls back at once. One that says true answers every request, with the
 * tree or an error, so the view keeps waiting for as long as the server works on it; only a much longer bound
 * (`FILES_PROMISED_FACTOR` times the patience) is left as a guard against an answer that really never comes, a fault
 * of the server, so that a window does not say "loading" forever.
 */

import type { FileTree } from "@codecivitas/core";

export const FILES_PATIENCE_BASE_MS = 3_000;
export const FILES_PATIENCE_PER_NODE_MS = 0.06;
/** How many times the patience the view waits for a server that announced the folders and files (`hello.files`). */
export const FILES_PROMISED_FACTOR = 10;

/** How long the view waits for the folders and files of a city with so many nodes before it calls the server silent. */
export function filesPatienceMs(nodeCount: number): number {
  return Math.round(FILES_PATIENCE_BASE_MS + Math.max(0, nodeCount) * FILES_PATIENCE_PER_NODE_MS);
}

/**
 * How long the view waits for a server that announced the folders and files: a guard against a fault only (small
 * solution: 30 s; preset L: some 96 s). The server makes the tree in short turns next to other work, an analysis
 * among it, so a busy server is given plenty of time.
 */
export function filesPromisedMs(nodeCount: number): number {
  return filesPatienceMs(nodeCount) * FILES_PROMISED_FACTOR;
}

export interface FilesAskHost {
  /** Sends `files.request` with this ID. */
  send(requestId: string): void;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** Something the panel shows changed without an answer: the server is now called silent. */
  changed(): void;
}

export interface FilesRefusal {
  code: string;
  message: string;
}

export class FilesAsk<C extends { nodeCount: number }> {
  /** The city the last request was for. */
  asked: C | null = null;
  /** The request on its way, null when none is (answered, refused, or lost with the connection). */
  requestId: string | null = null;
  /** The request was not sent or went with a connection that dropped: asked anew once the connection is back. */
  lost = false;
  /** No answer within the patience: an older server that does not know the request. */
  slow = false;
  /** The answer that did not come was announced (`hello.files`): a fault of the server, not an older one. */
  broke = false;
  error: FilesRefusal | null = null;
  tree: FileTree | null = null;
  /** The city and the solution (its memory key in the window) the tree was asked for. */
  treeFor: C | null = null;
  treeOf: string | null = null;
  private no = 0;
  private timer: unknown = undefined;
  /** What the server said in `hello.files`: true answers every request, false none, undefined an older server. */
  private support: boolean | undefined = undefined;

  constructor(
    private readonly host: FilesAskHost,
    private connected = true,
  ) {}

  /** A request answered by nothing yet: sent and waited for, or waiting for the connection. */
  get onItsWay(): boolean {
    return this.requestId !== null || this.lost;
  }

  /** The server does not send folders and files (`hello.files: false`): nothing is asked, the view falls back at once. */
  get unsupported(): boolean {
    return this.support === false;
  }

  /**
   * What the server said in `hello` (`hello.files`), after every connect. A request on its way to a server that says
   * it never answers is given up.
   */
  server(files: boolean | undefined): void {
    this.support = files === true ? true : files === false ? false : undefined;
    if (this.support !== false || !this.onItsWay) return;
    this.requestId = null;
    this.lost = false;
    this.stopTimer();
    this.host.changed();
  }

  /** Asks for the folders and files of this city; an answer to an earlier request no longer counts. */
  ask(city: C): void {
    this.asked = city;
    this.error = null;
    this.slow = false;
    this.broke = false;
    this.send();
  }

  /** The answer to a request: true when it answers the one on its way (the tree is taken), false for an older one. */
  answer(requestId: string, tree: FileTree, solution: string | null): boolean {
    if (requestId !== this.requestId) return false;
    this.requestId = null;
    this.tree = tree;
    this.treeFor = this.asked;
    this.treeOf = solution;
    this.stopTimer();
    return true;
  }

  /** A refusal of the request on its way (`no-model`, `internal`): true when it was this one's. */
  refuse(requestId: string, error: FilesRefusal): boolean {
    if (requestId !== this.requestId) return false;
    this.requestId = null;
    this.error = error;
    this.stopTimer();
    return true;
  }

  /** The connection to the server opened or dropped. */
  connection(connected: boolean): void {
    if (connected === this.connected) return;
    this.connected = connected;
    if (!connected) {
      // Whatever was on its way is gone with the socket; no clock runs while there is no server to answer.
      if (this.requestId !== null) this.lost = true;
      this.requestId = null;
      this.stopTimer();
      return;
    }
    // Back: the city the server sends after `hello` asks anew. Should none come, the same city is asked again.
    if (!this.lost || this.asked === null) return;
    const asked = this.asked;
    this.timer = this.host.setTimer(() => {
      this.timer = undefined;
      if (this.lost && this.asked === asked && this.connected) this.send();
    }, this.waitMs(asked.nodeCount));
  }

  /**
   * The default view falls back to namespaces for this city: the server refused the folders or stayed silent, and no
   * tree of this city is there.
   */
  cannot(city: C): boolean {
    return (this.error !== null || this.slow || this.unsupported) && this.treeFor !== city;
  }

  /**
   * The tree there is shown for this city: its own, or the one of the city before while the new one is on its way for
   * the same solution. A refusal, a silent server or another solution show their message instead of an old tree.
   */
  usable(city: C, solution: string | null): boolean {
    if (!this.tree) return false;
    if (this.treeFor === city) return true;
    return this.onItsWay && this.error === null && !this.slow && this.treeOf === solution;
  }

  private send(): void {
    this.stopTimer();
    if (!this.connected || this.asked === null) {
      // Sent now it would be lost: the request waits for the connection.
      this.requestId = null;
      this.lost = this.asked !== null;
      return;
    }
    this.lost = false;
    if (this.unsupported) {
      // The server said it does not answer: no request, and no wait.
      this.requestId = null;
      return;
    }
    const requestId = (this.requestId = `F${++this.no}`);
    const promised = this.support === true;
    this.host.send(requestId);
    this.timer = this.host.setTimer(() => {
      this.timer = undefined;
      if (this.requestId !== requestId) return;
      this.slow = true;
      this.broke = promised;
      this.host.changed();
    }, this.waitMs(this.asked.nodeCount));
  }

  /** The wait for an answer: the patience for an older server, the guard against a fault for one that announced it. */
  private waitMs(nodeCount: number): number {
    return this.support === true ? filesPromisedMs(nodeCount) : filesPatienceMs(nodeCount);
  }

  private stopTimer(): void {
    if (this.timer === undefined) return;
    this.host.clearTimer(this.timer);
    this.timer = undefined;
  }
}

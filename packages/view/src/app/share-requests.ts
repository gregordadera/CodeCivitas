/**
 * "Share with the team": the user's own bookmarks or zoning written into the repository's file beside the solution
 * (`.codecivitas/bookmarks.json`, `.codecivitas/zoning.json`). Pure logic without DOM: the files the status names
 * (`ModelStatus.shareFiles`), the requests (`share`), their answers (`shared` or a refusal), and the words.
 *
 * Decisions:
 *
 * - **The server names the files.** The button shows only while the status names the files: a solution in a folder of
 *   this machine. A model file opened on its own, the demo, the practice page and an older server name none.
 * - **Asks first, naming the file.** The question says which file is written, relative to the repository, and that
 *   nothing is committed; only then is the request sent.
 * - **Only the file.** CodeCivitas writes it and never runs Git: the answer says to commit it.
 * - **One request at a time**; without an answer after `SHARE_TIMEOUT_MS` the window says so.
 */

import type { ModelStatus, ServerMessage, ShareFiles, ShareWhat, ViewMessage } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import { serverErrorText } from "../ui/server-error-text.js";

const m = messages("share", {
  button: { en: "Share with the team…", de: "Mit dem Team teilen …" },
  bookmarksHint: {
    en: "Writes your bookmarks into {file} in the repository, so everyone who opens the solution finds them. Nothing is committed.",
    de: "Schreibt deine Lesezeichen in {file} im Repository, damit alle, die die Solution öffnen, sie finden. Es wird nichts committet.",
  },
  zoningHint: {
    en: "Writes your zoning into {file} in the repository, so a clone opens with the city planned. Nothing is committed.",
    de: "Schreibt deinen Bebauungsplan in {file} im Repository, damit ein Klon mit geplanter Stadt öffnet. Es wird nichts committet.",
  },
  bookmarksQuestion: {
    en: "Write your bookmarks into {file}? Bookmarks of the same name are replaced, the others in the file stay. CodeCivitas commits nothing; you commit the file.",
    de: "Deine Lesezeichen in {file} schreiben? Lesezeichen gleichen Namens werden ersetzt, die übrigen in der Datei bleiben. CodeCivitas committet nichts; du committest die Datei.",
  },
  zoningQuestion: {
    en: "Write your zoning into {file}? It replaces the zoning in the file. CodeCivitas commits nothing; you commit the file.",
    de: "Deinen Bebauungsplan in {file} schreiben? Er ersetzt den Plan in der Datei. CodeCivitas committet nichts; du committest die Datei.",
  },
  confirm: { en: "Write the file", de: "Datei schreiben" },
  cancel: { en: "Cancel", de: "Abbrechen" },
  asking: { en: "Writing {file} …", de: "{file} wird geschrieben …" },
  written: { en: "Wrote {file}: {count}. Commit it to share it with the team.", de: "{file} geschrieben: {count}. Committe die Datei, um sie mit dem Team zu teilen." },
  upToDate: { en: "{file} is up to date: {count}. Nothing was written.", de: "{file} ist aktuell: {count}. Nichts wurde geschrieben." },
  pathsLeftOut: {
    en: "Left out because they named an absolute path of this machine: {count}.",
    de: "Weggelassen, weil sie einen absoluten Pfad dieses Rechners nannten: {count}.",
  },
  unreadable: { en: "Left out because a clone would not read them: {count}.", de: "Weggelassen, weil ein Klon sie nicht lesen würde: {count}." },
  lost: { en: "Left out: {count} of types gone from the code.", de: "Weggelassen: {count} zu Typen, die es im Code nicht mehr gibt." },
  bookmarks: { en: { one: "{count} bookmark", other: "{count} bookmarks" }, de: { one: "{count} Lesezeichen", other: "{count} Lesezeichen" } },
  entries: { en: { one: "{count} entry", other: "{count} entries" }, de: { one: "{count} Eintrag", other: "{count} Einträge" } },
  noAnswer: { en: "The server did not answer; whether {file} was written is not known.", de: "Der Server hat nicht geantwortet; ob {file} geschrieben wurde, ist unklar." },
});

/** Without an answer the request counts as lost after this long. */
export const SHARE_TIMEOUT_MS = 15_000;

/** The files the status names to share into, or null: none (no solution folder, the demo, an older server). */
export function shareFilesOf(status: ModelStatus | null | undefined): ShareFiles | null {
  const f: unknown = status?.shareFiles;
  if (!f || typeof f !== "object") return null;
  const r = f as Partial<ShareFiles>;
  const ok = (s: unknown) => typeof s === "string" && s.length > 0 && s.length <= 1000;
  return ok(r.bookmarks) && ok(r.zoning) ? { bookmarks: r.bookmarks!, zoning: r.zoning! } : null;
}

/** The button, its hint, and the question before writing, for one file. */
export function shareWords(what: ShareWhat, file: string): { button: string; title: string; question: string; confirm: string; cancel: string } {
  return {
    button: m("button"),
    title: m(what === "bookmarks" ? "bookmarksHint" : "zoningHint", { file }),
    question: m(what === "bookmarks" ? "bookmarksQuestion" : "zoningQuestion", { file }),
    confirm: m("confirm"),
    cancel: m("cancel"),
  };
}

/** What the window says about an answer `shared`. */
export function sharedText(msg: Extract<ServerMessage, { type: "shared" }>): string {
  const count = m(msg.what === "bookmarks" ? "bookmarks" : "entries", { count: msg.count });
  const lines = [m(msg.changed ? "written" : "upToDate", { file: msg.file, count })];
  if (msg.pathsLeftOut > 0) lines.push(m("pathsLeftOut", { count: msg.pathsLeftOut }));
  if (msg.unreadable > 0) lines.push(m("unreadable", { count: msg.unreadable }));
  if (msg.lost !== undefined && msg.lost > 0) lines.push(m("lost", { count: m("entries", { count: msg.lost }) }));
  return lines.join(" ");
}

export type ShareNote = { kind: "done" | "error"; what: ShareWhat; text: string };

type Timer = (run: () => void, ms: number) => () => void;

const defaultTimer: Timer = (run, ms) => {
  const t = setTimeout(run, ms);
  return () => clearTimeout(t);
};

export interface ShareOptions {
  send(message: ViewMessage): void;
  nextId(): string;
  /** Something changed for the window to draw; with a note the window says it. */
  changed(note?: ShareNote): void;
  timer?: Timer;
}

/** The requests of one window to share into the repository, and the files the server names. */
export class ShareRequests {
  private pending: { requestId: string; what: ShareWhat; file: string; cancel: () => void } | null = null;
  private shown: ShareFiles | null = null;
  /** The last answer per file, said below its button until the next request. */
  private readonly last = new Map<ShareWhat, ShareNote>();
  private readonly timer: Timer;

  constructor(private readonly options: ShareOptions) {
    this.timer = options.timer ?? defaultTimer;
  }

  /** The files to share into, as the last status named them; null: no button. */
  get files(): ShareFiles | null {
    return this.shown;
  }

  /** The file asked for while its answer is out. */
  get asking(): ShareWhat | null {
    return this.pending?.what ?? null;
  }

  /** The text while a request is out ("Writing … …"), else null. */
  get busyText(): string | null {
    return this.pending ? m("asking", { file: this.pending.file }) : null;
  }

  /** The last answer about a file, until the next request. */
  note(what: ShareWhat): ShareNote | null {
    return this.last.get(what) ?? null;
  }

  /** A new status: the files it names (a status while loading names them too). */
  statusChanged(status: ModelStatus): void {
    this.shown = shareFilesOf(status);
  }

  /** Writes the file of `what` (the user said yes to the question); false while a request is out or no file is named. */
  share(what: ShareWhat): boolean {
    const files = this.shown;
    if (this.pending || !files) return false;
    const requestId = this.options.nextId();
    const file = files[what];
    const cancel = this.timer(() => this.timedOut(requestId), SHARE_TIMEOUT_MS);
    this.pending = { requestId, what, file, cancel };
    this.last.delete(what);
    this.options.send({ type: "share", requestId, what });
    this.options.changed();
    return true;
  }

  private timedOut(requestId: string): void {
    const p = this.pending;
    if (!p || p.requestId !== requestId) return;
    this.pending = null;
    this.settle({ kind: "error", what: p.what, text: m("noAnswer", { file: p.file }) });
  }

  private settle(note: ShareNote): void {
    this.last.set(note.what, note);
    this.options.changed(note);
  }

  /** Takes the answers to this window's requests; true if `msg` was one. */
  receive(msg: ServerMessage): boolean {
    const p = this.pending;
    if (!p || (msg.type !== "shared" && msg.type !== "error") || msg.requestId !== p.requestId) return false;
    p.cancel();
    this.pending = null;
    if (msg.type === "error") this.settle({ kind: "error", what: p.what, text: serverErrorText(msg) });
    else this.settle({ kind: "done", what: p.what, text: sharedText(msg) });
    return true;
  }
}

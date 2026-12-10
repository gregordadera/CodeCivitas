/**
 * The repository's shared files of the solution open, from the window: "Share with the team" (`share`) writes the
 * user's own bookmarks or zoning into `.codecivitas/` beside the solution, and the watch of those files hears a pull.
 *
 * - **Only the file.** Sharing writes what `codecivitas bookmarks export` and `codecivitas zoning export` write, with
 *   their checks (`share-files.ts`); nothing is added to Git or committed. The window names the file before (it is in
 *   the status, `ModelStatus.shareFiles`) and asks first.
 * - **After a pull.** Shared bookmarks are read again quietly and every window gets the list; no analysis runs. A
 *   changed zoning is not taken: the zoning desk names it in the status and the user decides (`repositoryFileChanged`).
 *   What the server wrote itself is no news.
 */

import { basename } from "node:path";
import type { ModelStatus, ServerMessage, ShareFiles, ShareWhat, ViewMessage } from "@codecivitas/core";
import type { ViewHub } from "../hub.js";
import { BookmarkStore } from "../bookmarks.js";
import { reason } from "../refusal.js";
import { RepositoryFilesWatch, shareBookmarks, shareFilesOf, shareZoning, type NotWritten } from "../share-files.js";
import { zoningFolderOf, zoningSolutionName } from "../zoning-file.js";
import { ZoningStore } from "../zoning.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

export type ShareMessage = Extract<ViewMessage, { type: "share" }>;

/** What this part reads of the server (`host.ts`). */
export type ShareDeskHost = Pick<ServerHost, "closed" | "home" | "solution">;

export class ShareDesk {
  constructor(
    private readonly host: ShareDeskHost,
    private readonly hub: ViewHub,
    private readonly options: ServerOptions,
    /** The repository's zoning file changed on disk (`ZoningDesk.repositoryFileChanged`). */
    private readonly zoningChanged: () => void,
  ) {}

  /** The watch of the shared files of the solution open; null without one. */
  watch: RepositoryFilesWatch | null = null;
  /** The files of the solution open as the user finds them, for the key they were made for. */
  private files: { key: string; files: ShareFiles | null } | null = null;

  /** The files "Share with the team" writes for the solution open; null when it has no folder to write into. */
  shareFiles(): ShareFiles | null {
    const solution = this.host.solution?.path ?? null;
    if (solution === null) return null;
    if (this.files?.key !== solution) this.files = { key: solution, files: shareFilesOf(solution) };
    return this.files.files;
  }

  /**
   * Watches the shared files of a solution from now on (null: none, a model file opened on its own). Called when a
   * solution opens; the watch of the one before ends.
   */
  follow(solution: string | null): void {
    const dir = solution === null ? null : zoningFolderOf(solution);
    if (this.watch && this.watch.solutionDir === dir) return;
    this.watch?.stop();
    this.watch = null;
    this.files = null;
    if (dir === null || this.options.repositoryWatch === false) return;
    this.watch = new RepositoryFilesWatch(dir, (what) => this.heard(what), this.options.repositoryWatch ?? {});
    this.watch.start();
  }

  stop(): void {
    this.watch?.stop();
    this.watch = null;
  }

  /** A shared file changed on disk and stood still since. */
  private heard(what: ShareWhat): void {
    if (this.host.closed) return;
    if (what === "zoning") return this.zoningChanged();
    // Read again as when the solution opens, without an analysis; every window gets the list when it changed.
    const bookmarks = this.hub.bookmarks;
    if (bookmarks?.refreshShared()) this.hub.broadcastLists();
  }

  /** What every status carries besides (`ViewHub.statusDecor`): the files to share into, while a solution is open. */
  decorateStatus(status: ModelStatus): ModelStatus {
    const next: ModelStatus = { ...status };
    delete next.shareFiles;
    const solution = this.host.solution?.path;
    if (!solution || status.solution === null || status.solution === undefined) return next;
    const files = this.shareFiles();
    if (files) next.shareFiles = files;
    return next;
  }

  /** The window's "Share with the team": writes the file, says what it holds now, or why not. */
  shareRequest(message: ShareMessage, reply: (m: ServerMessage) => void): void {
    const requestId = String(message.requestId);
    const what = message.what;
    const solution = this.host.solution?.path ?? null;
    const files = this.shareFiles();
    const dir = solution === null ? null : zoningFolderOf(solution);
    const refuse = (text: string, fields: ReturnType<typeof reason>) => reply({ type: "error", requestId, code: "share-refused", message: text, ...fields });
    if (what !== "bookmarks" && what !== "zoning") return reply({ type: "error", requestId, code: "bad-share", message: 'Share takes "bookmarks" or "zoning".' });
    if (solution === null || dir === null || files === null) {
      return refuse("Only a solution in a folder of this machine can share into its repository; open the .sln.", reason("share-no-folder"));
    }
    const file = files[what];
    const name = zoningSolutionName(solution);
    const failed = (r: NotWritten) => {
      this.options.log?.(`share: ${file} was not written: ${r.code ?? r.message}`);
      refuse(`${file} cannot be written${r.code ? ` (${r.code})` : `: ${r.message}`}. Nothing was written.`, reason("share-not-written", { file }));
    };
    if (what === "bookmarks") {
      // Only the home, as the export reads it: the file of the repository is what is written, never a source of own bookmarks.
      const result = shareBookmarks(BookmarkStore.open(this.host.home, solution).own(), dir, name);
      if (!result.done) {
        switch (result.why) {
          case "nothing":
            return refuse(`There is no bookmark of yours for ${basename(solution)} yet: save a view first (key B).`, reason("share-nothing", { what }));
          case "unusable":
            return refuse(`${file} is there but cannot be used: ${result.problem} Fix or remove it first; it is not overwritten.`, reason("share-unusable", { file }));
          case "unreadable":
            return refuse(`${file} holds ${result.skipped} bookmark(s) this version of CodeCivitas cannot read; writing it would lose them. Nothing was written.`, reason("share-unreadable", { file, count: result.skipped }));
          case "none-fits":
            return refuse("None of your bookmarks can go into the repository: they name an absolute path of this machine, or a clone would not read them. Nothing was written.", reason("share-none-fits", { what }));
          case "too-large":
            return refuse("The file would be larger than a clone reads; it is not written.", reason("share-too-large", { what }));
          case "not-written":
            return failed(result);
        }
      }
      this.watch?.wrote("bookmarks");
      this.options.log?.(`share: ${result.changed ? "wrote" : "kept"} ${file} (${result.file.count} bookmarks; nothing committed)`);
      reply({ type: "shared", requestId, what, file, changed: result.changed, count: result.file.count, pathsLeftOut: result.file.pathsLeftOut, unreadable: result.file.unreadable });
      // The list shows the file as it is now (shared ones beside the own).
      if (this.hub.bookmarks?.refreshShared()) this.hub.broadcastLists();
      return;
    }
    // Only the home, as the export reads it: a home that follows the repository has no zoning of the user's to share.
    const result = shareZoning(ZoningStore.open(this.host.home, solution).list(), dir, name);
    if (!result.done) {
      switch (result.why) {
        case "nothing":
          return refuse(`There is no zoning of yours for ${basename(solution)} yet: plan the city first.`, reason("share-nothing", { what }));
        case "too-large":
          return refuse("The zoning would be larger than a clone reads; it is not written.", reason("share-too-large", { what }));
        case "not-written":
          return failed(result);
      }
    }
    this.watch?.wrote("zoning");
    const f = result.file;
    this.options.log?.(`share: ${result.changed ? "wrote" : "kept"} ${file} (${f.districts + f.types} entries; nothing committed)`);
    reply({ type: "shared", requestId, what, file, changed: result.changed, count: f.districts + f.types, pathsLeftOut: f.pathsLeftOut, unreadable: f.unreadable, lost: f.lost });
    // The origin now names the repository's plan as the user's: every window hears it.
    this.zoningChanged();
  }
}

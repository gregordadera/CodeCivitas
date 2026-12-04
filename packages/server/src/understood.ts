/**
 * The types the user marked as understood ("What do I know already?"), kept per solution in a file of their own under
 * the CodeCivitas home (`understood/<name>-<hash>.json`). Nothing is written into the solution.
 *
 * A mark keeps the fingerprint the type had when it was marked; whether it still holds is judged against the model
 * shown (`core/understanding.ts`), never stored. So a mark holds again when the code goes back to what was understood
 * (another branch), and a mark of a type the analysis does not have is kept, not dropped.
 *
 * Only the hub writes here, on a message of a window in a browser, and the server when renamed types are followed.
 * No tool of the agent reaches this file.
 *
 * Unlike the other lists of the home, a file that cannot be read in full is not silently replaced: it is the only
 * record of what the user took the time to learn. A damaged file is copied aside before the first change; a file of a
 * newer CodeCivitas is left as it is and the marks are read-only here.
 */

import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  readHash,
  understandingOf,
  UNDERSTOOD_MAX,
  type TypeFingerprint,
  type UncheckedReason,
  type UnderstoodType,
} from "@codecivitas/core";
import { HomeFile } from "./home-file.js";

export const UNDERSTOOD_SCHEMA = "codecivitas.understood/0.1";
const ID_LENGTH_MAX = 1000;
/** `understood.undo` reaches back over this many changed types of one server run. */
const UNDO_MAX = 50;

/** One mark as the file keeps it. */
export interface UnderstoodRecord {
  /** Type ID. */
  id: string;
  /** Full name when marked, to recognise it when it is gone. */
  name: string;
  /** Fingerprint of the type when marked and its version; both absent when the model carried none. */
  hash?: string;
  version?: number;
  /** ISO time of marking. */
  at: string;
  /** The analysis the mark was last moved with (`follow`), so a second server on the same home does not move it again. */
  followed?: string;
}

export class UnderstoodError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnderstoodError";
  }
}

/** Where the marks of a solution are kept. */
export function understoodPathFor(home: string, solution: string): string {
  const full = resolve(solution);
  const hash = createHash("sha256").update(process.platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 10);
  const name = basename(full).replace(/\.(sln[xf]?|model\.json|json)$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");
  return join(home, "understood", `${name}-${hash}.json`);
}

const same = (a: UnderstoodRecord | undefined, b: UnderstoodRecord | undefined): boolean =>
  a === undefined || b === undefined ? a === b : a.at === b.at && a.hash === b.hash && a.version === b.version;

const thenOf = (r: UnderstoodRecord): TypeFingerprint | null => (r.hash !== undefined && r.version !== undefined ? { hash: r.hash, version: r.version } : null);

/** One entry of the file, or null when it is none. */
function readRecord(raw: unknown): UnderstoodRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id === "" || r.id.length > ID_LENGTH_MAX) return null;
  const out: UnderstoodRecord = { id: r.id, name: typeof r.name === "string" ? r.name.slice(0, ID_LENGTH_MAX) : r.id, at: typeof r.at === "string" ? r.at : "" };
  const hash = readHash(r.hash);
  const version = typeof r.version === "number" && Number.isInteger(r.version) && r.version > 0 ? r.version : null;
  if (hash !== null && version !== null) Object.assign(out, { hash, version });
  if (typeof r.followed === "string") out.followed = r.followed.slice(0, ID_LENGTH_MAX);
  return out;
}

export class UnderstoodStore {
  private items = new Map<string, UnderstoodRecord>();
  /** Per type the last change of this process: what was there before and what it left, so it can be taken back. */
  private readonly changes = new Map<string, { before: UnderstoodRecord | undefined; after: UnderstoodRecord | undefined }>();
  private readonly file: HomeFile;
  /** The text of a file that could not be read in full: copied aside before it is written over. */
  private damaged: string | null = null;
  private newer = false;
  /** The file is there but could not be read: nothing is written over what nobody has seen. */
  private unreadable = false;

  private constructor(
    readonly path: string,
    readonly solution: string,
    private readonly log?: (line: string) => void,
  ) {
    this.file = new HomeFile(path, log);
  }

  static open(home: string, solution: string, log?: (line: string) => void): UnderstoodStore {
    const store = new UnderstoodStore(understoodPathFor(home, solution), solution, log);
    store.load();
    return store;
  }

  /** The file is of a newer CodeCivitas: the marks it names are not changed here. */
  get readOnly(): boolean {
    this.fresh();
    return this.newer;
  }

  private load(): void {
    const text = this.file.read();
    // Gone, or there but not readable now: what this process holds stays (`HomeFile.read`).
    this.unreadable = text === undefined && existsSync(this.path);
    if (text === undefined) return;
    this.items = new Map();
    this.damaged = null;
    this.newer = false;
    if (text === null) return;
    let whole = false;
    try {
      const file = JSON.parse(text) as { schema?: unknown; types?: unknown };
      const schema = typeof file?.schema === "string" ? file.schema : "";
      // Another schema of this family is a newer CodeCivitas: read what reads, write nothing.
      this.newer = schema !== UNDERSTOOD_SCHEMA && schema.startsWith("codecivitas.understood/");
      if ((schema === UNDERSTOOD_SCHEMA || this.newer) && Array.isArray(file.types)) {
        whole = true;
        for (const raw of file.types) {
          const r = readRecord(raw);
          if (r) this.items.set(r.id, r);
          else whole = false;
        }
      }
    } catch {
      // Not JSON: damaged.
    }
    if (!whole && !this.newer) this.damaged = text;
  }

  private fresh(): void {
    if (this.file.changed()) this.load();
  }

  /** A change on the file as it is now, under its lock. A change that cannot be written did not happen. */
  private change<T>(apply: () => T): T {
    return this.file.locked(() => {
      this.fresh();
      if (this.newer) throw new UnderstoodError("The marks of this solution were written by a newer CodeCivitas. Update this one to change them.");
      if (this.unreadable) throw new UnderstoodError("The file of marks cannot be read right now; nothing was changed. Try again.");
      const items = new Map(this.items);
      const changes = new Map(this.changes);
      try {
        return apply();
      } catch (e) {
        this.items = items;
        this.changes.clear();
        for (const [id, c] of changes) this.changes.set(id, c);
        if (e instanceof UnderstoodError) throw e;
        throw new UnderstoodError(`The mark could not be saved; nothing was changed (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).`);
      }
    });
  }

  records(): UnderstoodRecord[] {
    this.fresh();
    return [...this.items.values()].map((r) => ({ ...r }));
  }

  get(id: string): UnderstoodRecord | undefined {
    this.fresh();
    const r = this.items.get(id);
    return r ? { ...r } : undefined;
  }

  /** Marks a type as understood as it is now (`now`: its fingerprint, null when the model cannot tell). */
  mark(id: string, name: string, now: TypeFingerprint | null, at: Date = new Date()): void {
    this.change(() => {
      const before = this.items.get(id);
      if (!before && this.items.size >= UNDERSTOOD_MAX) throw new UnderstoodError(`At most ${UNDERSTOOD_MAX} types can be marked per solution.`);
      const after: UnderstoodRecord = { id, name, ...(now ? { hash: now.hash, version: now.version } : {}), at: at.toISOString() };
      this.items.set(id, after);
      this.remember(id, before, after);
      this.write();
    });
  }

  /** Takes a mark away. False when there was none. */
  remove(id: string): boolean {
    return this.change(() => {
      const before = this.items.get(id);
      if (!before) return false;
      this.items.delete(id);
      this.remember(id, before, undefined);
      this.write();
      return true;
    });
  }

  /** Takes the last change of a type back, unless another CodeCivitas changed it since. False when there is none. */
  undo(id: string): boolean {
    return this.change(() => {
      const change = this.changes.get(id);
      if (!change) return false;
      this.changes.delete(id);
      if (!same(this.items.get(id), change.after)) return false;
      if (change.before) this.items.set(id, change.before);
      else this.items.delete(id);
      this.write();
      return true;
    });
  }

  /** IDs whose last change can be taken back. */
  undoable(): string[] {
    this.fresh();
    return [...this.changes].filter(([id, c]) => same(this.items.get(id), c.after)).map(([id]) => id);
  }

  private remember(id: string, before: UnderstoodRecord | undefined, after: UnderstoodRecord | undefined): void {
    this.changes.delete(id);
    this.changes.set(id, { before, after });
    for (const old of this.changes.keys()) {
      if (this.changes.size <= UNDO_MAX) break;
      this.changes.delete(old);
    }
  }

  /**
   * Hangs marks on the new ID of their type after a new analysis: `succession` gives the new ID of an old one
   * (sure matches only), `nameOf` its full name now. The fingerprint stays the one understood, so a moved type whose
   * code is the same still holds and a renamed one reads as changed. Two marks that meet keep the newer one. Returns
   * the number moved. `analysis` names the new analysis: a mark another server already moved with it stays.
   */
  follow(succession: (id: string) => string | null | undefined, nameOf: (id: string) => string | null, analysis?: string): number {
    // Nothing to write for a file of a newer CodeCivitas.
    if (this.readOnly || this.items.size === 0) return 0;
    return this.change(() => {
      const moved: [string, UnderstoodRecord][] = [];
      for (const r of this.items.values()) {
        if (analysis && r.followed === analysis) continue;
        const next = succession(r.id);
        if (typeof next !== "string" || next === r.id) continue;
        const name = nameOf(next);
        if (name !== null) moved.push([r.id, { ...r, id: next, name, ...(analysis ? { followed: analysis } : {}) }]);
      }
      if (moved.length === 0) return 0;
      // All taken away before any is put back: two types that swapped their names keep both marks.
      for (const [old] of moved) {
        this.items.delete(old);
        this.changes.delete(old);
      }
      for (const [, r] of moved) {
        const there = this.items.get(r.id);
        if (!there || there.at < r.at) this.items.set(r.id, r);
        this.changes.delete(r.id);
      }
      this.write();
      return moved.length;
    });
  }

  private write(): void {
    if (this.damaged !== null) {
      const kept = `${this.path}.kept-${new Date().toISOString().replace(/[:.]/g, "-")}`;
      // Fails loudly: better no change than the only copy written over.
      writeFileSync(kept, this.damaged, { flag: "wx" });
      this.log?.(`the file of understood types could not be read in full; kept as ${kept}`);
      this.damaged = null;
    }
    const file = { schema: UNDERSTOOD_SCHEMA, solution: this.solution, types: [...this.items.values()] };
    this.file.write(JSON.stringify(file, null, 1) + "\n");
  }
}

/** What the model shown knows about a type, as the marks need it. */
export interface UnderstoodLookup {
  /** Full name, or null when the model has no type of that ID. */
  typeName(id: string): string | null;
  typeFingerprint(id: string): TypeFingerprint | null;
}

/** The marks judged against the model shown; those of types it does not have are only counted. */
export function judge(records: readonly UnderstoodRecord[], model: UnderstoodLookup | null): { types: UnderstoodType[]; missing: number } {
  const types: UnderstoodType[] = [];
  let missing = 0;
  if (!model) return { types, missing };
  for (const r of records) {
    if (model.typeName(r.id) === null) missing++;
    else types.push({ id: r.id, at: r.at, ...understandingOf(thenOf(r), model.typeFingerprint(r.id)) });
  }
  return { types, missing };
}

// --- look ------------------------------------------------------------------------------------------------------------

/** Names `look` lists per group, and selected types it judges one by one. */
const LOOK_NAMES_MAX = 15;
const LOOK_SELECTED_MAX = 5;

const WHY: Record<UncheckedReason, string> = {
  "no-hash-then": "the analysis shown when it was marked carried no fingerprint of it",
  "no-hash-now": "this analysis carries no fingerprint of it",
  version: "the analyser's fingerprints are of another version now",
};

const day = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : "an unknown day");

function names(list: readonly UnderstoodType[], label: (id: string) => string): string {
  const shown = list.slice(0, LOOK_NAMES_MAX).map((t) => label(t.id));
  return `${shown.join("; ")}${list.length > shown.length ? `; and ${list.length - shown.length} more` : ""}`;
}

/**
 * What `look` says about the user's marks. Nothing while the user marked nothing. `selected`: what the user has
 * selected. Read only: the words say that only the user sets a mark.
 */
export function understoodLines(records: readonly UnderstoodRecord[], model: UnderstoodLookup | null, selected: readonly string[]): string[] {
  if (records.length === 0 || !model) return [];
  const { types, missing } = judge(records, model);
  const byId = new Map(types.map((t) => [t.id, t]));
  const label = (id: string) => `${model.typeName(id)} = ${id}`;
  const out = [
    "Types the user marked as understood (only the user sets or takes away a mark, in the window; you cannot, so do not offer to). A type without a mark only has no mark: it says nothing about what the user knows.",
  ];
  for (const id of selected.filter((s) => model.typeName(s) !== null).slice(0, LOOK_SELECTED_MAX)) {
    const t = byId.get(id);
    const words = !t
      ? "not marked"
      : t.state === "understood"
        ? `marked understood on ${day(t.at)}, code unchanged as of this analysis`
        : t.state === "changed"
          ? `marked understood on ${day(t.at)}, changed since`
          : `marked understood on ${day(t.at)}; whether it changed since cannot be told: ${WHY[t.why!]}`;
    out.push(`- Selected ${model.typeName(id)}: ${words}.`);
  }
  const of = (state: UnderstoodType["state"]) => types.filter((t) => t.state === state).sort((a, b) => b.at.localeCompare(a.at));
  const changed = of("changed");
  const unchanged = of("understood");
  const unchecked = of("unchecked");
  if (changed.length > 0) out.push(`- Changed since marked: ${names(changed, label)}`);
  if (unchanged.length > 0) out.push(`- Unchanged as of this analysis: ${names(unchanged, label)}`);
  if (unchecked.length > 0) {
    const reasons = [...new Set(unchecked.map((t) => WHY[t.why!]))].join("; ");
    out.push(`- Marked, but whether it changed cannot be told (${reasons}): ${names(unchecked, label)}`);
  }
  if (missing > 0) out.push(`- Marks of types that are not in this analysis: ${missing} (kept).`);
  return out;
}

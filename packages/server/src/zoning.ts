/**
 * The zoning of one solution: what a type is as a building, where it stands in its district and where a
 * district stands in its city, as chosen by the user or suggested by the agent. Kept by the server in a file of its
 * own under the CodeCivitas home (`zoning/<name>-<hash>.json`), like bookmarks and the to-do list; nothing is written
 * into the solution.
 *
 * A repository may bring a zoning (`.codecivitas/zoning.json`, `zoning-file.ts`): while the home has no zoning of this
 * solution, the store starts from it (`seed`). It is held in memory only; the first change of the user or an agent
 * writes the whole zoning into the home, which wins from then on. The file in the repository is never written here.
 * A change of that file while the solution is open (a pull) is never taken on its own: the server hears of it
 * (`repositoryNews`), `origin` names it (`repositoryChanged`), and the user applies it (`adoptRepository`) or puts the
 * question off (`laterRepository`).
 * The user may adopt the repository's plan later (`adoptRepository`: the own plan is set aside in the home and the home
 * follows the repository again, as on a clone) and bring a set-aside plan back (`bringBack`; the home keeps the last
 * `ZONING_SET_ASIDE_MAX`); `origin` says which plan the city follows and whether the repository's differs
 * (`zoning-origin.ts`).
 *
 * Every entry has two layers, one per author: what the user chose and what an agent suggested, each with its time and
 * reason. Per field the user's layer wins. An agent only ever writes its own layer, so it never overwrites what the
 * user set; its suggestion stays beside the user's choice, for "back to the suggestion" in the build mode.
 *
 * The zoning is an input of the layout like the city plan (`zoningSnapshot` → `LayoutOptions.zoning`).
 *
 * Renames: an entry hangs on the ID. When the server compared the previous analysis with the new one, the entry
 * follows a sure match of that comparison (`follow` with a succession, `changes.ts`); a type it saw go is not looked
 * for by name. Otherwise, when the model no longer has that ID, the entry is found again by its name: first
 * a type of the same full name (a new ID scheme), then the one type of the same simple name and kind that has no entry
 * of its own (moved to another namespace). Two candidates, or a type of the old name while the old ID is still there,
 * inherit nothing. A district hangs on its ID only. An entry that is not found stays, and `look` counts it.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileStamp, HomeFile } from "./home-file.js";
import { withReason } from "./refusal.js";
import { FOLLOWS_REPOSITORY, planKey, samePlan, setAsidePathOf, stageFile } from "./zoning-origin.js";
import {
  BUILDING_FORMS,
  formOfKey,
  isPathName,
  shortNameOfId,
  TYPE_KINDS,
  ZONE_PLACES,
  ZONE_RINGS,
  type LayoutZoning,
  type TypeKind,
  type TypeZoning,
  type ZonedType,
  type ZonePlace,
  type ZoneRing,
  type ZoningChoice,
  type ZoningOrigin,
  ZONING_SET_ASIDE_MAX,
} from "@codecivitas/core";

export const ZONING_SCHEMA = "codecivitas.zoning/0.1";
/** Entries kept per solution: enough for every type of a large solution. */
export const ZONING_MAX = 50_000;
export const ZONING_REASON_MAX = 200;

/** What one author chose for an entry. */
export interface ZoningLayer {
  /** Key of a building form (`BUILDING_FORMS`), types only. */
  form?: string;
  /** Types only. */
  place?: ZonePlace;
  /** Districts only. */
  ring?: ZoneRing;
  /**
   * Types only, never with `form`: the author looked at the type and the form of the rules stays ("keep the
   * rule"). It changes nothing in the city; it only marks the type as planned.
   */
  keep?: true;
  reason?: string;
  /** ISO time of the last change of this layer. */
  at: string;
}

export interface AgentLayer extends ZoningLayer {
  /** Name of the agent ("Claude"); absent when it did not name itself. */
  agent?: string;
}

export interface ZoningEntry {
  /** Type ID or district ID (`~…`). */
  target: string;
  /** Full name of the type, or the name of the district, to find a type again after a rename and for `look`. */
  name: string;
  /** Kind of the type ("class"), or "district". */
  kind: TypeKind | "district";
  user?: ZoningLayer;
  agent?: AgentLayer;
  /**
   * The comparison of two analyses saw this type go without a sure successor (removed, several equally good ones,
   * or only a weak match): the entry stays for `look`, but it is no longer looked for by name. Gone again as soon as a
   * model has the ID.
   */
  lost?: true;
}

interface ZoningFile {
  schema: typeof ZONING_SCHEMA;
  solution: string;
  /**
   * `"repository"`: the home has no plan of its own and follows the one the repository brings (after an adoption,
   * `ZoningStore.adoptRepository`); `entries` is then a copy of it for an older CodeCivitas only.
   */
  from?: typeof FOLLOWS_REPOSITORY;
  entries: ZoningEntry[];
}

/**
 * The own plans adoptions set aside (`<name>-<hash>.set-aside.json` beside the zoning file): the newest at the top, as
 * an older CodeCivitas reads it, the ones before in `earlier`.
 */
interface SetAsideFile {
  schema: typeof ZONING_SCHEMA;
  solution: string;
  /** When it was set aside (ISO). */
  setAsideAt: string;
  entries: ZoningEntry[];
  /**
   * The plans set aside before, newest first, at most `ZONING_SET_ASIDE_MAX` - 1. An older CodeCivitas reads only the
   * newest and drops these when it sets a plan aside.
   */
  earlier?: { setAsideAt: string; entries: ZoningEntry[] }[];
}

/** A plan set aside: when, and its entries. */
export interface SetAsidePlan {
  at: string;
  entries: ZoningEntry[];
}

/** The newest plan set aside in a file, or null when there is none or it cannot be read. */
export function readSetAside(path: string): SetAsidePlan | null {
  return readSetAsides(path)[0] ?? null;
}

/**
 * The plans set aside in a file, newest first, at most `ZONING_SET_ASIDE_MAX`; none when there is no file or it cannot
 * be read. An earlier plan that cannot be read is left out.
 */
export function readSetAsides(path: string): SetAsidePlan[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const when = (at: unknown) => (typeof at === "string" && !Number.isNaN(Date.parse(at)) ? at : new Date(0).toISOString());
  try {
    const file = JSON.parse(text) as Partial<SetAsideFile>;
    if (file.schema !== ZONING_SCHEMA || !Array.isArray(file.entries)) return [];
    const plans: SetAsidePlan[] = [{ at: when(file.setAsideAt), entries: zoningEntriesOf(file.entries).entries }];
    for (const p of Array.isArray(file.earlier) ? file.earlier : []) {
      if (plans.length >= ZONING_SET_ASIDE_MAX) break;
      if (p && typeof p === "object" && Array.isArray(p.entries)) plans.push({ at: when(p.setAsideAt), entries: zoningEntriesOf(p.entries).entries });
    }
    return plans;
  } catch {
    return [];
  }
}

/** The file of the plans set aside, newest first (at least one). */
function setAsidesText(solution: string, plans: readonly SetAsidePlan[]): string {
  const [newest, ...earlier] = plans;
  const file: SetAsideFile = { schema: ZONING_SCHEMA, solution, setAsideAt: newest!.at, entries: newest!.entries.map(copy) };
  if (earlier.length > 0) file.earlier = earlier.map((p) => ({ setAsideAt: p.at, entries: p.entries.map(copy) }));
  return `${JSON.stringify(file, null, 2)}\n`;
}

/**
 * The plans set aside with `plan` as the newest: one that decides the city as it does goes (it is the same plan, set
 * aside again), and the oldest beyond `ZONING_SET_ASIDE_MAX`.
 */
function withSetAside(plans: readonly SetAsidePlan[], plan: SetAsidePlan): SetAsidePlan[] {
  const key = planKey(plan.entries);
  return [plan, ...plans.filter((p) => planKey(p.entries) !== key)].slice(0, ZONING_SET_ASIDE_MAX);
}

export class ZoningError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZoningError";
  }
}

/** The thing an entry is about, as the caller looked it up in the model. */
export interface ZoningTarget {
  id: string;
  name: string;
  kind: TypeKind | "district";
}

/** Who writes: the user, or an agent (with its name when known). */
export type ZoningAuthor = { by: "user" } | { by: "agent"; agent?: string | null };

/** A change for one target. A field left out stays; `clear` takes fields of the author's own layer away. */
export interface ZoningChange {
  form?: unknown;
  place?: unknown;
  ring?: unknown;
  /** true: keep the form of the rules (types only, not with `form`). */
  keep?: unknown;
  reason?: unknown;
  clear?: unknown;
}

export interface ZoningWrite {
  entry: ZoningEntry;
  /** Fields of the agent's suggestion that do not count because the user chose them (an agent writes only). */
  heldByUser: ("form" | "place" | "ring")[];
}

const FIELDS = ["form", "place", "ring"] as const;
type Field = (typeof FIELDS)[number];

/** Where the zoning of a solution is kept. */
export function zoningPathFor(home: string, solution: string): string {
  const full = resolve(solution);
  const hash = createHash("sha256").update(process.platform === "win32" ? full.toLowerCase() : full).digest("hex").slice(0, 10);
  const name = basename(full).replace(/\.(sln[xf]?|model\.json|json)$/i, "").replace(/[^A-Za-z0-9._-]/g, "_");
  return join(home, "zoning", `${name}-${hash}.json`);
}

/** One line, spaces collapsed, at most `ZONING_REASON_MAX` characters. */
export function cleanReason(text: unknown): string {
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim().slice(0, ZONING_REASON_MAX) : "";
}

const isPlace = (v: unknown): v is ZonePlace => typeof v === "string" && (ZONE_PLACES as readonly string[]).includes(v);
const isRing = (v: unknown): v is ZoneRing => typeof v === "string" && (ZONE_RINGS as readonly string[]).includes(v);
const isForm = (v: unknown): v is string => typeof v === "string" && formOfKey(v) !== undefined;
const isKind = (v: unknown): v is TypeKind | "district" => v === "district" || (typeof v === "string" && (TYPE_KINDS as readonly string[]).includes(v));

/** An ISO time as the store writes it (`toISOString`), or with an offset; at most 40 characters. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * A layer read from a file; null when nothing usable is in it. `strict` (a file from a repository): a time that is not
 * an ISO time reads as the start of 1970.
 */
function cleanLayer(raw: unknown, district: boolean, strict = false): ZoningLayer | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const timeOk = typeof r.at === "string" && (!strict || (r.at.length <= 40 && ISO_TIME.test(r.at)));
  const layer: ZoningLayer = { at: timeOk ? (r.at as string) : new Date(0).toISOString() };
  if (!district && isForm(r.form)) layer.form = r.form;
  if (!district && isPlace(r.place)) layer.place = r.place;
  if (district && isRing(r.ring)) layer.ring = r.ring;
  if (!district && r.keep === true && layer.form === undefined) layer.keep = true;
  const reason = cleanReason(r.reason);
  // From a repository, a reason or an agent's name with a control or direction mark is left out.
  if (reason && !(strict && CONTROL.test(reason))) layer.reason = reason;
  if (typeof r.agent === "string" && r.agent.trim() && !(strict && CONTROL.test(r.agent))) (layer as AgentLayer).agent = r.agent.trim().slice(0, 60);
  return hasChoice(layer) ? layer : null;
}

/** The longest target ID and name a file from a repository may give (`zoningEntriesOf`, strict). */
export const ZONING_ID_MAX = 1_000;
/** Control characters, line and paragraph separators, and the marks that turn the direction of text. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/;

/**
 * The entries of a zoning file as the store holds them: what cannot be read is left out (and counted in `skipped`), a
 * target only once, at most `ZONING_MAX`. `strict` is for a file from a repository (`zoning-file.ts`): a target is at
 * most `ZONING_ID_MAX` characters without control characters, a district's starts with "~" and a type's does not, a
 * name, a reason and an agent's name have no control characters or direction marks (a reason or name with one is left
 * out, a name gives way to the target), a time is an ISO time, and `lost` is not taken (it belongs to one home's history).
 */
export function zoningEntriesOf(raw: unknown, strict = false): { entries: ZoningEntry[]; skipped: number } {
  const entries: ZoningEntry[] = [];
  let skipped = 0;
  const seen = new Set<string>();
  for (const item of Array.isArray(raw) ? raw : []) {
    if (entries.length >= ZONING_MAX) {
      skipped++;
      continue;
    }
    const r = (item && typeof item === "object" ? item : {}) as Partial<Record<keyof ZoningEntry, unknown>>;
    const target = r.target;
    if (typeof target !== "string" || target === "" || seen.has(target) || !isKind(r.kind)) {
      skipped++;
      continue;
    }
    const district = r.kind === "district";
    if (strict && (target.length > ZONING_ID_MAX || CONTROL.test(target) || target.startsWith("~") !== district)) {
      skipped++;
      continue;
    }
    let name = typeof r.name === "string" ? r.name : target;
    if (strict && (name.length > ZONING_ID_MAX || CONTROL.test(name) || name.trim() === "")) name = target;
    const entry: ZoningEntry = { target, name, kind: r.kind };
    const user = cleanLayer(r.user, district, strict);
    const agent = cleanLayer(r.agent, district, strict);
    if (user) {
      delete (user as AgentLayer).agent;
      entry.user = user;
    }
    if (agent) entry.agent = agent;
    if (!user && !agent) {
      skipped++;
      continue;
    }
    if (!strict && r.lost === true && !district) entry.lost = true;
    seen.add(target);
    entries.push(entry);
  }
  return { entries, skipped };
}

/** True if a layer says anything: a form, a place, a ring, or that the form of the rules stays. */
function hasChoice(layer: Partial<ZoningLayer>): boolean {
  return FIELDS.some((f) => layer[f] !== undefined) || layer.keep === true;
}

/**
 * The name the user knows a type by: the last part of its full name, without type parameters. A name in path form
 * ("@shop/web|src/orders/order.service", "…#OrderService") ends at its last "/", "#" or "|"; a dot there belongs to
 * the file name.
 */
export function simpleName(name: string): string {
  if (isPathName(name) || name.includes("/")) return shortNameOfId(name.includes("|") ? name : `|${name}`) ?? name.slice(name.lastIndexOf("|") + 1);
  let depth = 0;
  let plain = "";
  for (const c of name) {
    if (c === "<") depth++;
    else if (c === ">") depth = Math.max(0, depth - 1);
    else if (depth === 0) plain += c;
  }
  const cut = plain.replace(/`\d+$/, "");
  return cut.slice(cut.lastIndexOf(".") + 1);
}

/** The types of a model as the zoning needs them to find renamed types again. */
export interface ZoningType {
  id: string;
  name: string;
  qualifiedName: string;
  kind: TypeKind;
}

export interface ZoningOpenOptions {
  /**
   * The zoning to start from while the home has none of this solution: the one the repository brings
   * (`repositoryZoningSeed`, `zoning-file.ts`). Called each time the store finds no file in the home; null: none.
   */
  seed?: (() => ZoningEntry[] | null) | null;
  /**
   * The entries of the plan the repository brings, read quietly and again only when its file changed
   * (`repositoryZoningReader`, `zoning-file.ts`): for `origin` (does it differ from the own plan?) and
   * `adoptRepository`. Null: none, or one that is not used.
   */
  repository?: (() => ZoningEntry[] | null) | null;
}

/** What `adoptRepository` and `bringBack` did. */
export interface ZoningSwitch {
  /** Entries of the plan the city follows now. */
  entries: number;
  /** Entries of the plan set aside now; null when nothing is set aside any more. */
  setAside: number | null;
}

export class ZoningStore {
  private items: ZoningEntry[] = [];
  /** While `batch` runs, changes are written once at its end. */
  private batching = 0;
  private dirty = false;
  /**
   * The entries came from `seed` (the repository), not from the home. They are written into the home with the first
   * change of the user or an agent; following renamed types (`follow`) alone does not write them.
   */
  private seeded = false;
  /**
   * The home has no plan of its own: no zoning file, or one that follows the repository (`from: "repository"`, after
   * an adoption). The entries are then the repository's (`seeded`), or none when it brings none.
   */
  private following = false;
  /** Counts what the entries went through (read, written), so `origin` compares again only after a change. */
  private version = 0;
  /** The last comparison of the own plan with the repository's: for which version and which entries of the repository. */
  private compared: { version: number; repository: ZoningEntry[]; same: boolean } | null = null;
  /** The plans set aside by adoptions, as last read, and the stamp of their file. */
  private aside: { stamp: string | null; plans: SetAsidePlan[] } | null = null;
  /** The entries of the repository's plan as the store last heard of them (`repositoryNews`); undefined before. */
  private seenRepository: ZoningEntry[] | null | undefined = undefined;
  /** When the repository's plan was heard to change into another than the city follows; null: no question open. */
  private changedAt: string | null = null;

  /** The file, which another CodeCivitas on the same home may write too (`home-file.ts`). */
  private readonly file: HomeFile;
  /** Where the own plan an adoption sets aside is kept (`zoning-origin.ts`). */
  readonly setAsidePath: string;

  private constructor(
    readonly path: string,
    readonly solution: string,
    private readonly seed: (() => ZoningEntry[] | null) | null,
    private readonly repository: (() => ZoningEntry[] | null) | null,
  ) {
    this.file = new HomeFile(path);
    this.setAsidePath = setAsidePathOf(path);
  }

  /**
   * The zoning of a solution; an unreadable file counts as empty and is replaced on the next change. Without a file in
   * the home, the zoning of `options.seed` (the repository's) is shown until the first change.
   */
  static open(home: string, solution: string, options: ZoningOpenOptions = {}): ZoningStore {
    const store = new ZoningStore(zoningPathFor(home, solution), solution, options.seed ?? null, options.repository ?? null);
    store.load();
    // What the repository brings now is no news: a change of its file from now on is.
    store.seenRepository = store.repository?.() ?? null;
    return store;
  }

  /** True while the zoning shown is the one the repository brings: the home has none of this solution yet. */
  get fromRepository(): boolean {
    this.fresh();
    return this.seeded;
  }

  /**
   * What another CodeCivitas wrote since is read first; never in the middle of a batch, whose changes are not written
   * yet (it reads once, when it begins).
   */
  private fresh(): void {
    if (this.batching === 0 && !this.dirty && this.file.changed()) this.load();
  }

  /**
   * The repository's file changed on disk (a pull, another branch; the server watches it). Nothing changes in the city:
   * when the repository's plan now decides it otherwise than the plan it follows, and otherwise than the repository's
   * did before, `origin` names the change (`repositoryChanged`) until the user applies it (`adoptRepository`) or puts
   * it off (`laterRepository`). A plan that changed only in reasons, times or names is no news. True when the plan of
   * the repository is another object than before, so what `origin` says may have changed.
   */
  repositoryNews(now: Date = new Date()): boolean {
    this.fresh();
    const repository = this.repository?.() ?? null;
    if (repository === this.seenRepository) return false;
    const before = this.seenRepository ?? null;
    this.seenRepository = repository;
    if (!repository || repository.length === 0 || samePlan(this.items, repository)) this.changedAt = null;
    else if (!before || !samePlan(before, repository)) this.changedAt = now.toISOString();
    return true;
  }

  /** The user put the question about the changed plan of the repository off; it comes again with the next change. False: none was open. */
  laterRepository(): boolean {
    const open = this.changedAt !== null;
    this.changedAt = null;
    return open;
  }

  /** A change on the file as it is now, under its lock. */
  private change<T>(apply: () => T): T {
    return this.file.locked(() => {
      this.fresh();
      return apply();
    });
  }

  private load(): void {
    const text = this.file.read();
    // There but not readable now: what this process holds stays (`HomeFile.read`).
    if (text === undefined) return;
    this.version++;
    this.items = [];
    this.seeded = false;
    this.following = false;
    let file: Partial<ZoningFile> | null = null;
    if (text !== null) {
      try {
        file = JSON.parse(text) as Partial<ZoningFile>;
      } catch {
        // A broken file shows as no zoning; the next change writes a fresh one.
        return;
      }
    }
    if (file === null || file.from === FOLLOWS_REPOSITORY) {
      // No zoning in the home (and there never was one in this run), or one that follows the repository since an
      // adoption: the repository's, if it brings one.
      this.following = true;
      const seed = this.seed?.() ?? null;
      if (seed && seed.length > 0) {
        this.items = seed.map(copy);
        this.seeded = true;
      }
      return;
    }
    this.items = zoningEntriesOf(file.entries).entries;
  }

  /**
   * Which plan the city follows, whether the repository brings another one, and the plan set aside; null when there is
   * nothing to say (the user's own plan, none in the repository, nothing set aside). Compares again only after a
   * change of either plan.
   */
  origin(): ZoningOrigin | null {
    this.fresh();
    const repository = this.repository?.() ?? null;
    const out: ZoningOrigin = { plan: this.seeded ? "repository" : "own" };
    if (repository && repository.length > 0) {
      out.repositoryEntries = repository.length;
      const known = this.compared;
      const same = known && known.version === this.version && known.repository === repository ? known.same : samePlan(this.items, repository);
      this.compared = { version: this.version, repository, same };
      if (!same) out.differs = true;
    } else if (this.seeded) out.repositoryEntries = this.items.length;
    // The question about a change of the repository's plan stands while that plan still decides the city otherwise.
    if (!out.differs) this.changedAt = null;
    if (this.changedAt !== null) out.repositoryChanged = this.changedAt;
    const [aside, ...earlier] = this.setAsides();
    if (aside) out.setAside = { at: aside.at, entries: aside.entries.length };
    if (earlier.length > 0) out.earlier = earlier.map((p) => ({ at: p.at, entries: p.entries.length }));
    return out.plan === "own" && out.repositoryEntries === undefined && !out.setAside ? null : out;
  }

  /** The plans adoptions set aside, newest first, read again only when their file changed. */
  private setAsides(): SetAsidePlan[] {
    const stamp = fileStamp(this.setAsidePath);
    if (!this.aside || this.aside.stamp !== stamp) this.aside = { stamp, plans: stamp === null ? [] : readSetAsides(this.setAsidePath) };
    return this.aside.plans;
  }

  /**
   * The city follows the plan the repository brings, as on a clone: the user's own plan is set aside beside the zoning
   * file (as the newest of the last `ZONING_SET_ASIDE_MAX`; the oldest goes, and one that decides the city alike is not
   * kept twice; nothing is set aside when the own plan is empty or decides the city as the repository's does), and the
   * zoning file says that the home follows the repository. The first change of the user or an agent makes the plan the
   * user's own again. While the home follows the repository already, a changed plan of the repository is taken
   * (`repositoryChanged`); nothing is set aside then.
   * Throws `ZoningError` (reason `zoning-no-repository-plan`) when the repository brings no plan to use or the city
   * follows it already.
   */
  adoptRepository(now: Date = new Date()): ZoningSwitch {
    return this.change(() => {
      const none = (text: string) => withReason(new ZoningError(text), "zoning-no-repository-plan");
      const repository = this.repository?.() ?? null;
      if (this.seeded && (!repository || repository.length === 0 || samePlan(this.items, repository))) throw none("The city follows the zoning of the repository already.");
      if (!repository || repository.length === 0) throw none("The repository brings no zoning to adopt (.codecivitas/zoning.json beside the solution).");
      if (!this.following) {
        // The own plan goes aside first; only then does the zoning file say that the home follows the repository, so a
        // failure in between leaves the own plan in both files. An own plan that is empty or the repository's says
        // nothing the repository does not: the plans set aside before stay as they are then.
        const key = planKey(this.items);
        if (key !== "" && key !== planKey(repository)) {
          const staged = stageFile(this.setAsidePath, setAsidesText(this.solution, withSetAside(this.setAsides(), { at: now.toISOString(), entries: this.items.map(copy) })));
          try {
            staged.commit();
          } catch (e) {
            staged.drop();
            throw e;
          }
        }
        this.file.write(followsText(this.solution, repository));
      } else if (existsSync(this.path)) {
        // The mark of an earlier adoption keeps its copy for an older CodeCivitas up to date.
        this.file.write(followsText(this.solution, repository));
      }
      this.version++;
      this.dirty = false;
      this.items = repository.map(copy);
      this.seeded = true;
      this.following = true;
      this.seenRepository = repository;
      this.changedAt = null;
      const aside = this.setAsides()[0];
      return { entries: this.items.length, setAside: aside ? aside.entries.length : null };
    });
  }

  /**
   * A plan an adoption set aside is the user's own again: the one set aside at `at`, else the newest. An own plan made
   * since is set aside as the newest in its place, so neither is lost; the others stay, and the set-aside file goes
   * with the last one. Throws `ZoningError` (reason `zoning-nothing-set-aside`) when nothing (or nothing at `at`) is
   * set aside.
   */
  bringBack(at?: string, now: Date = new Date()): ZoningSwitch {
    return this.change(() => {
      const plans = readSetAsides(this.setAsidePath);
      const aside = at === undefined ? plans[0] : plans.find((p) => p.at === at);
      if (!aside) throw withReason(new ZoningError(at === undefined || plans.length === 0 ? "No zoning of yours is set aside." : "No zoning of yours is set aside at that time."), "zoning-nothing-set-aside");
      const rest = plans.filter((p) => p !== aside);
      // An own plan made since the adoption goes aside in its place (an empty one says nothing): written beside the
      // others first, renamed once the zoning file holds the plan that comes back.
      const swap = !this.following && this.items.length > 0;
      const next = swap ? withSetAside(rest, { at: now.toISOString(), entries: this.items.map(copy) }) : rest;
      const staged = next.length > 0 ? stageFile(this.setAsidePath, setAsidesText(this.solution, next)) : null;
      const before = { items: this.items, seeded: this.seeded, following: this.following };
      const restore = () => {
        this.items = before.items;
        this.seeded = before.seeded;
        this.following = before.following;
      };
      this.items = aside.entries.map(copy);
      try {
        this.write();
      } catch (e) {
        staged?.drop();
        restore();
        throw e;
      }
      if (staged && !swap) {
        try {
          staged.commit();
        } catch {
          // The plan that came back stays set aside too: it offers to come back once more, which changes nothing.
          staged.drop();
        }
      } else if (staged) {
        try {
          staged.commit();
        } catch (e) {
          // The plan made since is in the temporary file only: the zoning file gets it back, and the plan that was to
          // come back stays set aside. Should that fail too, the temporary file stays, so the plan is not lost.
          const back = this.items;
          restore();
          try {
            this.write();
            staged.drop();
          } catch {
            this.items = back;
            this.seeded = false;
            this.following = false;
          }
          throw e;
        }
      } else {
        try {
          rmSync(this.setAsidePath, { force: true });
        } catch {
          // Still there: it offers to come back once more, which changes nothing.
        }
      }
      const left = this.setAsides()[0];
      return { entries: this.items.length, setAside: left ? left.entries.length : null };
    });
  }

  get size(): number {
    this.fresh();
    return this.items.length;
  }

  list(): ZoningEntry[] {
    this.fresh();
    return this.items.map(copy);
  }

  get(target: string): ZoningEntry | undefined {
    this.fresh();
    const e = this.items.find((x) => x.target === target);
    return e ? copy(e) : undefined;
  }

  /**
   * Writes the choice of one author for one target. The user's layer is written only by the user; an agent writes its
   * own and learns which of its fields the user holds. Throws `ZoningError` on bad input; writes nothing then.
   */
  set(target: ZoningTarget, author: ZoningAuthor, change: ZoningChange, now: Date = new Date()): ZoningWrite {
    return this.change(() => {
      const district = target.kind === "district";
      const layer: Partial<ZoningLayer> = {};
      if (change.form !== undefined) {
        if (district) throw new ZoningError("A district has no building form; give it a ring: core, middle or edge.");
        if (!isForm(change.form)) throw new ZoningError(`A building form is one of: ${BUILDING_FORMS.map((f) => f.key).join(", ")}.`);
        layer.form = change.form;
      }
      if (change.place !== undefined) {
        if (district) throw new ZoningError("A district has a ring, not a place.");
        if (!isPlace(change.place)) throw new ZoningError(`A place in the district is one of: ${ZONE_PLACES.join(", ")}.`);
        layer.place = change.place;
      }
      if (change.ring !== undefined) {
        if (!district) throw new ZoningError("Only a district has a ring; a type has a place: square, normal or edge.");
        if (!isRing(change.ring)) throw new ZoningError(`A ring is one of: ${ZONE_RINGS.join(", ")}.`);
        layer.ring = change.ring;
      }
      if (change.keep !== undefined) {
        if (change.keep !== true) throw new ZoningError("keep is true or left out.");
        if (district) throw new ZoningError("A district has no building form to keep; give it a ring: core, middle or edge.");
        if (change.form !== undefined) throw new ZoningError("Give a form or keep, not both.");
        layer.keep = true;
      }
      let clear: Field[] = [];
      if (change.clear !== undefined) {
        if (!Array.isArray(change.clear) || !change.clear.every((c) => (FIELDS as readonly unknown[]).includes(c))) throw new ZoningError(`clear lists fields: ${FIELDS.join(", ")}.`);
        clear = change.clear as Field[];
      }
      if (!hasChoice(layer) && clear.length === 0) throw new ZoningError("Nothing to change: give a form, a place, a ring or fields to clear.");
      const reason = cleanReason(change.reason);

      let entry = this.items.find((x) => x.target === target.id);
      if (!entry) {
        if (this.items.length >= ZONING_MAX) throw new ZoningError(`The zoning is full (${ZONING_MAX} entries).`);
        entry = { target: target.id, name: target.name, kind: target.kind };
        this.items.push(entry);
      }
      entry.name = target.name;
      entry.kind = target.kind;
      const key = author.by === "user" ? "user" : "agent";
      const own: ZoningLayer = { ...(entry[key] ?? { at: "" }) };
      for (const f of clear) delete own[f];
      // Keeping the rule and a form of one's own exclude each other; taking the form away takes the keep away too.
      if (clear.includes("form") || layer.form !== undefined) delete own.keep;
      if (layer.keep) delete own.form;
      for (const f of FIELDS) if (layer[f] !== undefined) (own as unknown as Record<string, unknown>)[f] = layer[f];
      if (layer.keep) own.keep = true;
      // A new choice brings its own reason; taking fields away keeps the reason of what stays.
      if (reason) own.reason = reason;
      else if (hasChoice(layer) || change.reason !== undefined) delete own.reason;
      own.at = now.toISOString();
      if (author.by === "agent") {
        const name = author.agent?.trim();
        if (name) (own as AgentLayer).agent = name.slice(0, 60);
      }
      if (hasChoice(own)) entry[key] = own;
      else delete entry[key];
      if (!entry.user && !entry.agent) this.items = this.items.filter((x) => x !== entry);
      this.write();
      const heldByUser = author.by === "agent" && entry.user ? FIELDS.filter((f) => own[f] !== undefined && entry!.user![f] !== undefined) : [];
      return { entry: copy(entry), heldByUser };
    });
  }

  /** Takes an entry away altogether (both layers). False if there is none. */
  remove(target: string): boolean {
    return this.change(() => {
      const before = this.items.length;
      this.items = this.items.filter((x) => x.target !== target);
      if (this.items.length === before) return false;
      this.write();
      return true;
    });
  }

  /**
   * Moves entries of types the model no longer has to their new ID. With `succession`, the comparison of the previous
   * analysis with this one (`changes.ts`), first by it: an entry follows a sure match, and one whose type the
   * comparison saw go is marked `lost`. Then, for entries the comparison does not know (from an earlier session, or
   * without one), by their name (see the module comment). Writes the file when something changed. Returns the number of
   * entries moved.
   */
  follow(types: readonly ZoningType[], succession?: (id: string) => string | null | undefined): number {
    return this.change(() => {
      const byId = new Map(types.map((t) => [t.id, t]));
      let moved = 0;
      let marked = false;
      if (succession) {
        const moves = new Map<ZoningEntry, ZoningType>();
        for (const e of this.items) {
          if (e.kind === "district") continue;
          const next = succession(e.target);
          if (next === null && !byId.has(e.target)) {
            if (!e.lost) marked = true;
            e.lost = true;
          } else if (typeof next === "string" && next !== e.target && byId.has(next)) moves.set(e, byId.get(next)!);
        }
        if (moves.size > 0) {
          // An entry already under a new ID (its type went long ago) gives way to the one that followed its type.
          const taken = new Set([...moves.values()].map((t) => t.id));
          this.items = this.items.filter((e) => moves.has(e) || !taken.has(e.target));
          for (const [e, t] of moves) {
            e.target = t.id;
            e.name = t.qualifiedName;
            e.kind = t.kind;
            delete e.lost;
            moved++;
          }
        }
      }
      for (const e of this.items) {
        if (e.lost && byId.has(e.target)) {
          delete e.lost;
          marked = true;
        }
      }
      const done = () => {
        if (moved > 0 || marked) this.write(true);
        return moved;
      };
      const held = new Set(this.items.map((e) => e.target));
      const orphans = this.items.filter((e) => e.kind !== "district" && !e.lost && !byId.has(e.target));
      if (orphans.length === 0) return done();
      const byQualified = new Map<string, ZoningType[]>();
      const bySimple = new Map<string, ZoningType[]>();
      for (const t of types) {
        if (held.has(t.id)) continue;
        push(byQualified, t.qualifiedName, t);
        // A type in path form by its full name: its own `name` may carry its folder ("users · page").
        push(bySimple, `${t.kind}|${simpleName(isPathName(t.qualifiedName) ? t.qualifiedName : t.name)}`, t);
      }
      const claims = new Map<string, ZoningEntry[]>();
      const choice = new Map<ZoningEntry, ZoningType>();
      for (const e of orphans) {
        const same = byQualified.get(e.name);
        const found = same?.length === 1 ? same[0] : same === undefined ? single(bySimple.get(`${e.kind}|${simpleName(e.name)}`)) : undefined;
        if (!found) continue;
        choice.set(e, found);
        push(claims, found.id, e);
      }
      for (const [e, t] of choice) {
        // Two old entries that point to the same type: neither gets it.
        if (claims.get(t.id)!.length !== 1) continue;
        e.target = t.id;
        e.name = t.qualifiedName;
        moved++;
      }
      return done();
    });
  }

  /**
   * Moves the rings of districts that followed their types to their new ID: `next` gives the new
   * ID of an old district (`sureDistrictSuccessor`, sure matches only), undefined when it stays. An entry already under
   * a new ID that did not move itself gives way to the one that followed, as with types. Writes the file when something
   * changed. Returns the number of entries moved.
   */
  followDistricts(next: (id: string) => string | undefined): number {
    return this.change(() => {
      const moves = new Map<ZoningEntry, string>();
      for (const e of this.items) {
        if (e.kind !== "district") continue;
        const to = next(e.target);
        if (to !== undefined && to !== e.target) moves.set(e, to);
      }
      if (moves.size === 0) return 0;
      const taken = new Set(moves.values());
      this.items = this.items.filter((e) => moves.has(e) || !taken.has(e.target));
      for (const [e, to] of moves) {
        e.target = to;
        // The name is what `look` and the survey say: the namespace, as the key holds it.
        e.name = to.slice(to.lastIndexOf("|") + 1) || e.name;
        delete e.lost;
      }
      this.write(true);
      return moves.size;
    });
  }

  /**
   * Runs `fn` and writes the file once at its end instead of once per change: many suggestions of an agent in one
   * call cost one write.
   */
  batch<T>(fn: () => T): T {
    return this.change(() => {
      this.batching++;
      try {
        return fn();
      } finally {
        if (--this.batching === 0 && this.dirty) this.write();
      }
    });
  }

  /**
   * Writes the zoning into the home. `auto`: a change nobody asked for (following renamed types); it is not written while
   * the zoning is the repository's, which stays in memory until the first change of the user or an agent.
   */
  private write(auto = false): void {
    if (auto && this.following) return;
    if (this.batching > 0) {
      this.dirty = true;
      return;
    }
    this.dirty = false;
    const file: ZoningFile = { schema: ZONING_SCHEMA, solution: this.solution, entries: this.items };
    // Written next to it, then renamed: a crash never leaves half a file.
    this.file.write(JSON.stringify(file, null, 2) + "\n");
    // The plan is the user's own from now on, also when it came from the repository.
    this.seeded = false;
    this.following = false;
    this.version++;
  }
}

/** The zoning file of a home that follows the repository: the mark and, for an older CodeCivitas, a copy. */
function followsText(solution: string, entries: readonly ZoningEntry[]): string {
  const file: ZoningFile = { schema: ZONING_SCHEMA, solution, from: FOLLOWS_REPOSITORY, entries: entries.map(copy) };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** What the store of a model takes from the zoning: the input of the layout and the card per type. */
export interface ZoningSnapshot {
  layout: LayoutZoning;
  /** The zoning of a type for its card; `formShown` is the key of the form the city shows. */
  details(id: string, formShown: string | undefined): TypeZoning | undefined;
}

/**
 * The zoning as the layout and the card read it, for one model: renamed types are followed first (`follow`), then per
 * field the user's layer before the agent's. Null when there is nothing to apply.
 */
export function zoningSnapshot(store: ZoningStore, types: readonly ZoningType[]): ZoningSnapshot | null {
  store.follow(types);
  const entries = store.list();
  if (entries.length === 0) return null;
  const typeZoning = new Map<string, ZonedType>();
  const districts = new Map<string, ZoneRing>();
  const cards = new Map<string, ZoningEntry>();
  for (const e of entries) {
    if (e.kind === "district") {
      const ring = e.user?.ring ?? e.agent?.ring;
      if (ring) districts.set(e.target, ring);
      continue;
    }
    const zoned: ZonedType = {};
    const user = e.user?.form !== undefined ? formOfKey(e.user.form) : undefined;
    const agent = e.agent?.form !== undefined ? formOfKey(e.agent.form) : undefined;
    if (user !== undefined) zoned.user = user;
    if (agent !== undefined) zoned.agent = agent;
    const place = e.user?.place ?? e.agent?.place;
    if (place) zoned.place = place;
    if (zoned.user === undefined && zoned.agent === undefined && zoned.place === undefined) continue;
    typeZoning.set(e.target, zoned);
    cards.set(e.target, e);
  }
  return {
    layout: { types: typeZoning, districts },
    details(id, formShown) {
      const e = cards.get(id);
      if (!e) return undefined;
      const out: TypeZoning = {};
      const form = e.user?.form !== undefined ? choiceOf(e.user, "user") : e.agent?.form !== undefined ? choiceOf(e.agent, "agent") : null;
      if (form) {
        const value = (e.user?.form ?? e.agent!.form)!;
        out.form = { ...form, value, ...(formShown !== undefined && formShown !== value ? { overruled: true } : {}) };
      }
      const place = e.user?.place !== undefined ? choiceOf(e.user, "user") : e.agent?.place !== undefined ? choiceOf(e.agent, "agent") : null;
      if (place) out.place = { ...place, value: (e.user?.place ?? e.agent!.place)! };
      return out.form || out.place ? out : undefined;
    },
  };
}

function choiceOf(layer: ZoningLayer | AgentLayer, by: "user" | "agent"): ZoningChoice {
  const c: ZoningChoice = { by, at: layer.at };
  const agent = (layer as AgentLayer).agent;
  if (by === "agent" && agent) c.agent = agent;
  if (layer.reason) c.reason = layer.reason;
  return c;
}

function copy(e: ZoningEntry): ZoningEntry {
  const out: ZoningEntry = { target: e.target, name: e.name, kind: e.kind };
  if (e.user) out.user = { ...e.user };
  if (e.agent) out.agent = { ...e.agent };
  if (e.lost) out.lost = true;
  return out;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function single<T>(list: T[] | undefined): T | undefined {
  return list?.length === 1 ? list[0] : undefined;
}

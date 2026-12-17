import type { Model } from "./model.js";
import { isDerivedId, namespaceChain, namespaceId } from "./ids.js";
import { endsAtPart } from "./path-ids.js";
import type { SymbolRef } from "./scene.js";

/**
 * Resolves symbol references (IDs or names) against a model.
 *
 * Order: exact ID → qualified type name → project name → namespace ("Shop.Billing", all projects)
 * → simple type name (case-sensitive, then case-insensitive). Ambiguity is an error with candidates,
 * never a guess.
 */

export type ResolveResult =
  | { ok: true; ids: string[] }
  | { ok: false; reason: "not-found"; ref: SymbolRef }
  | { ok: false; reason: "ambiguous"; ref: SymbolRef; candidates: string[] };

export interface SymbolIndex {
  resolve(ref: SymbolRef): ResolveResult;
  /** Display name for an ID (type qualified name, project name, namespace). */
  label(id: string): string | undefined;
}

const MAX_CANDIDATES = 10;

/** A type name without type parameters: "A.Repository<T>" and "A.Repository`1" both become "A.Repository". */
function plainName(name: string): string {
  // Most names have neither; both patterns need their character.
  if (!name.includes("<") && !name.includes("`")) return name.trim();
  return name.replace(/<[^<>]*(<[^<>]*>[^<>]*)*>/g, "").replace(/`\d+/g, "").trim();
}

export function buildSymbolIndex(model: Model): SymbolIndex {
  return symbolIndexSteps(model).finish();
}

/** Entries (types, members) between two looks at the clock while an index is built in steps. */
const STEP_ENTRIES = 1024;

/**
 * The index of `buildSymbolIndex`, built in steps: a server builds it in short turns of its event loop instead of one
 * block (0.2 s at 100,000 types), and whoever needs it before it is done builds the rest at once (`finish`). The same
 * code builds both ways, entry by entry in the same order, so the index is the same. The model must not change while
 * the steps run.
 */
export interface SymbolIndexSteps {
  /**
   * Builds while `more()` says so (asked every `STEP_ENTRIES` types and members, e.g. "the time of this turn is not
   * up"); the index when it is done, else null.
   */
  step(more: () => boolean): SymbolIndex | null;
  /** Builds the rest at once. */
  finish(): SymbolIndex;
  /** True once the index is built. */
  readonly done: boolean;
}

export function symbolIndexSteps(model: Model): SymbolIndexSteps {
  const work = indexWork(model);
  let index: SymbolIndex | null = null;
  const run = (more: () => boolean): SymbolIndex | null => {
    while (!index) {
      const r = work.next();
      if (r.done) index = r.value;
      else if (!more()) return null;
    }
    return index;
  };
  return {
    step: run,
    finish: () => run(() => true)!,
    get done() {
      return index !== null;
    },
  };
}

/** The building of the index; yields every `STEP_ENTRIES` types and members. */
function* indexWork(model: Model): Generator<undefined, SymbolIndex, undefined> {
  const byId = new Map<string, string>();
  const byQualified = new Map<string, string[]>();
  const byProjectName = new Map<string, string>();
  const byNamespace = new Map<string, string[]>();
  const bySimple = new Map<string, string[]>();
  const bySimpleLower = new Map<string, string[]>();

  /** For long lists (a simple name many types share), the IDs in them as a set: `includes` would scan the list. */
  const inList = new Map<string[], Set<string>>();
  const push = (map: Map<string, string[]>, key: string, id: string) => {
    const list = map.get(key);
    if (!list) map.set(key, [id]);
    else if (list.length < 16) {
      if (!list.includes(id)) list.push(id);
    } else {
      let ids = inList.get(list);
      if (!ids) inList.set(list, (ids = new Set(list)));
      if (!ids.has(id)) {
        ids.add(id);
        list.push(id);
      }
    }
  };

  for (const p of model.projects) {
    byId.set(p.id, p.name);
    byProjectName.set(p.name, p.id);
  }
  /** Display names with type parameters ("PaymentValidator<T>"): they tell a generic type from a namesake without. */
  const byDisplay = new Map<string, string[]>();
  /** Qualified names without type parameters, lower case, for "Caching.PaymentValidator" and "…PaymentValidator<T>". */
  const plainQualified: { id: string; plain: string }[] = [];
  // The namespaces of a project and namespace are the same for all its types: entered once per pair (the entries
  // would only be written again with the same values). Unless a type ID looks like the ID of a namespace (a reserved
  // prefix, which `checkModel` reports): then a later type may have overwritten it, and every type enters them again.
  const entered = new Map<string, Set<string>>();
  const again = model.types.some((t) => isDerivedId(t.id));
  let count = 0;
  for (const t of model.types) {
    if (++count === STEP_ENTRIES) {
      count = 0;
      yield;
    }
    byId.set(t.id, t.qualifiedName);
    push(byQualified, t.qualifiedName, t.id);
    const simple = t.name.includes("<") ? t.name.replace(/<.*$/, "") : t.name;
    push(bySimple, simple, t.id);
    push(bySimpleLower, simple.toLowerCase(), t.id);
    if (t.name !== simple) push(byDisplay, t.name, t.id);
    plainQualified.push({ id: t.id, plain: plainName(t.qualifiedName).toLowerCase() });
    let spaces = entered.get(t.project);
    if (!spaces) entered.set(t.project, (spaces = new Set()));
    if (!again && spaces.has(t.ns)) continue;
    spaces.add(t.ns);
    for (const ns of namespaceChain(t.ns)) {
      const nid = namespaceId(t.project, ns);
      byId.set(nid, ns);
      push(byNamespace, ns, nid);
    }
  }
  for (const m of model.members ?? []) {
    if (++count === STEP_ENTRIES) {
      count = 0;
      yield;
    }
    byId.set(m.id, m.name);
  }

  const fromList = (ref: string, list: string[] | undefined): ResolveResult | undefined => {
    if (!list || list.length === 0) return undefined;
    if (list.length === 1) return { ok: true, ids: [list[0]!] };
    return { ok: false, reason: "ambiguous", ref, candidates: list.slice(0, MAX_CANDIDATES) };
  };

  return {
    resolve(ref) {
      if (byId.has(ref)) return { ok: true, ids: [ref] };
      const q = fromList(ref, byQualified.get(ref));
      if (q) return q;
      const p = byProjectName.get(ref);
      if (p) return { ok: true, ids: [p] };
      // A namespace present in several projects means several districts; selecting all is intended.
      const ns = byNamespace.get(ref);
      if (ns) return { ok: true, ids: [...ns] };
      // Names as people write them: with or without type parameters ("Repository<T>", "Repository`1"), and the end
      // of a qualified name ("Caching.PaymentValidator"), which also narrows an ambiguous simple name.
      const plain = plainName(ref);
      // Parts end at dots, and in the path form of a file-based provider also at "/", "#" and "|"
      // ("orders/order.service", "src/orders/cart#Cart", "app/(shop)/page").
      const byEnd = (): string[] | undefined => {
        const want = plain.toLowerCase();
        const hits = plainQualified.filter((t) => endsAtPart(t.plain, want)).map((t) => t.id);
        return hits.length > 0 ? hits : undefined;
      };
      return (
        fromList(ref, byDisplay.get(ref)) ??
        fromList(ref, bySimple.get(plain)) ??
        fromList(ref, bySimpleLower.get(plain.toLowerCase())) ??
        (/[./#|]/.test(plain) ? fromList(ref, byEnd()) : undefined) ?? { ok: false, reason: "not-found", ref }
      );
    },
    label(id) {
      return byId.get(id);
    },
  };
}

/**
 * The data of the lens Method kind (AICB 0.5.530.211): what kind of method each
 * member is by its name and return type (`returnsSemantic`), and per building how many of its methods read and how
 * many write, for floors a view colours.
 *
 * The kinds are a naming convention the provider applies (source `inferred`), not a reading of the body: a hint, never
 * a fact. A method no rule matches has no kind (`unlabelled`), which says nothing about what it does. Test projects
 * carry no kinds (a test's name describes the case), so their types are left out.
 *
 * Reading are `query` and `predicate`, writing is `command`; the other kinds (factory, mapper, validator, builder,
 * initializer, handler) neither only read nor clearly write and count as `other`.
 */

import { readReturnsSemantic } from "./model-facts.js";
import type { KnownReturnsSemantic, Model } from "./model.js";
import { ordinal } from "./lens-cycles.js";

export type MethodKindClass = "reading" | "writing" | "other";

export const METHOD_KIND_CLASS: Record<KnownReturnsSemantic, MethodKindClass> = {
  query: "reading",
  predicate: "reading",
  command: "writing",
  factory: "other",
  mapper: "other",
  validator: "other",
  builder: "other",
  initializer: "other",
  handler: "other",
};

/** The class of a kind; a kind this reader does not know is `other`. */
export function methodKindClass(kind: string): MethodKindClass {
  return (METHOD_KIND_CLASS as Record<string, MethodKindClass>)[kind] ?? "other";
}

/** The methods of a type by class of their kind. */
export interface TypeMethodKinds {
  reading: number;
  writing: number;
  other: number;
  /** Methods no rule gave a kind. */
  unlabelled: number;
  /** All its methods: the four above together. */
  methods: number;
}

export interface MethodKinds {
  /** Always `inferred`: named, not read from the body. */
  source: "inferred";
  /** Per member ID its kind (an unknown one as written); a method without one is absent. */
  byMember: Record<string, string>;
  /** Per type ID outside test projects with at least one method. */
  byType: Record<string, TypeMethodKinds>;
  /** Members per kind over the model, most first. */
  values: { value: string; members: number; class: MethodKindClass }[];
}

/** The lens Method kind; null without `analyses.returnsSemantic` (the model does not say) or without members. */
export function methodKinds(model: Pick<Model, "types" | "projects" | "members" | "analyses">): MethodKinds | null {
  if (!model.analyses?.returnsSemantic || !model.members) return null;
  const testProjects = new Set(model.projects.filter((p) => p.isTest || p.outputKind === "test").map((p) => p.id));
  const typeOf = new Map(model.types.map((t) => [t.id, t]));
  const byMember: Record<string, string> = {};
  const byType: Record<string, TypeMethodKinds> = {};
  const tally = new Map<string, number>();
  for (const m of model.members) {
    if (m.kind !== "method" || m.implicit === true) continue;
    const t = typeOf.get(m.type);
    if (!t || testProjects.has(t.project)) continue;
    const kinds = (byType[m.type] ??= { reading: 0, writing: 0, other: 0, unlabelled: 0, methods: 0 });
    kinds.methods++;
    const kind = readReturnsSemantic(m.returnsSemantic);
    if (kind === null) {
      kinds.unlabelled++;
      continue;
    }
    byMember[m.id] = kind;
    kinds[methodKindClass(kind)]++;
    tally.set(kind, (tally.get(kind) ?? 0) + 1);
  }
  const values = [...tally].map(([value, members]) => ({ value, members, class: methodKindClass(value) })).sort((a, b) => b.members - a.members || ordinal(a.value, b.value));
  return { source: "inferred", byMember, byType, values };
}

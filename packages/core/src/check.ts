import type { Model } from "./model.js";
import { isDerivedId } from "./ids.js";
import { expandMemberEdges } from "./member-edges.js";

/**
 * Conformance check for providers. Covers what JSON Schema cannot express:
 * unique IDs, resolvable references, consistent spans. Run it after schema validation.
 */

export type IssueLevel = "error" | "warning";

export interface Issue {
  level: IssueLevel;
  code: string;
  message: string;
  /** JSON pointer-like location, e.g. "/types/12/project". */
  at: string;
}

export function checkModel(model: Model): Issue[] {
  const issues: Issue[] = [];
  const err = (code: string, at: string, message: string) => issues.push({ level: "error", code, at, message });
  const warn = (code: string, at: string, message: string) => issues.push({ level: "warning", code, at, message });
  // The locations are written only for an issue: a model of 100,000 types has some million rows to look at.

  // What a schema validation would refuse first. A file under the model's schema without these lists (a provider that
  // wrote something else, or left a part out) cannot be checked further; said as that, not as a failure of this code.
  const lists = model as unknown as Record<string, unknown>;
  for (const name of ["projects", "types", "edges"]) {
    if (!Array.isArray(lists[name])) err("missing-list", `/${name}`, `The model has no list "${name}"`);
  }
  for (const name of ["members", "memberEdges"]) {
    if (lists[name] !== undefined && !Array.isArray(lists[name])) err("missing-list", `/${name}`, `"${name}" of the model is no list`);
  }
  if (issues.length > 0) return issues;

  const seen = new Set<string>();
  const claim = (id: string, list: string, i: number) => {
    if (isDerivedId(id)) err("reserved-id", `/${list}/${i}/id`, `ID "${id}" uses the reserved prefix "~"`);
    if (seen.has(id)) err("duplicate-id", `/${list}/${i}/id`, `ID "${id}" is used more than once`);
    seen.add(id);
  };

  const projects = new Map<string, Model["projects"][number]>();
  model.projects.forEach((p, i) => {
    claim(p.id, "projects", i);
    projects.set(p.id, p);
  });

  /** Type ID → index of the (last) type with it. */
  const types = new Map<string, number>();
  model.types.forEach((t, i) => {
    claim(t.id, "types", i);
    types.set(t.id, i);
  });

  model.types.forEach((t, i) => {
    const project = projects.get(t.project);
    if (!project) err("unknown-project", `/types/${i}/project`, `Type "${t.id}" refers to unknown project "${t.project}"`);
    else if (!project.analyzed) warn("type-in-unanalyzed-project", `/types/${i}/project`, `Project "${t.project}" is marked as not analysed but has types`);

    if (t.outer !== null) {
      const o = types.get(t.outer);
      if (o === undefined) err("unknown-outer", `/types/${i}/outer`, `Type "${t.id}" refers to unknown outer type "${t.outer}"`);
      else if (model.types[o]!.project !== t.project) err("outer-other-project", `/types/${i}/outer`, `Outer type of "${t.id}" is in another project`);
      else if (t.outer === t.id) err("outer-self", `/types/${i}/outer`, `Type "${t.id}" is its own outer type`);
    }

    t.files.forEach((f, j) => {
      if (f.end < f.start) err("bad-span", `/types/${i}/files/${j}`, `End line ${f.end} before start line ${f.start}`);
      if (f.path.includes("\\")) warn("backslash-path", `/types/${i}/files/${j}/path`, `Paths should use forward slashes`);
    });
    if (t.files.length === 0 && !t.generated) warn("no-files", `/types/${i}/files`, `Type "${t.id}" has no source files`);
  });

  model.members?.forEach((m, i) => {
    claim(m.id, "members", i);
    const k = types.get(m.type);
    if (k === undefined) {
      err("unknown-type", `/members/${i}/type`, `Member "${m.id}" refers to unknown type "${m.type}"`);
      return;
    }
    const type = model.types[k]!;
    if (m.file !== null && (m.file < 0 || m.file >= type.files.length)) {
      err("bad-file-index", `/members/${i}/file`, `File index ${m.file} out of range (type has ${type.files.length} ${type.files.length === 1 ? "file" : "files"})`);
    }
    if (m.end < m.start) err("bad-span", `/members/${i}`, `End line ${m.end} before start line ${m.start}`);
  });

  /** Member ID → index of the (last) member with it; its `type` is the declaring type. */
  const memberIds = new Map<string, number>();
  model.members?.forEach((m, i) => memberIds.set(m.id, i));
  // The type edges by (from, to, kind), each end and kind as a number (`EdgeKeys`); those seen before are duplicates.
  const typeEdges = new EdgeKeys(model.edges, types, model.types.length);
  // The compact form (a file as it was written) is checked like the long one; the server has expanded it before.
  const compact = model.memberEdgesCompact === undefined ? null : expandMemberEdges(model.memberEdgesCompact, model.members);
  if (compact) {
    if (!model.members) err("member-edges-without-members", "/memberEdgesCompact", "memberEdgesCompact needs members");
    else if (compact.edges === null) err("bad-member-edges-compact", "/memberEdgesCompact", `memberEdgesCompact cannot be read: ${compact.problem}`);
    if (compact.dropped > 0) err("bad-member-edge-row", "/memberEdgesCompact/rows", `${compact.dropped} ${compact.dropped === 1 ? "row is" : "rows are"} not [from, to, kind, count, generatedCount?] with positions in members and kinds and a count of at least 1`);
    if (model.memberEdges && compact.edges && compact.edges.length !== model.memberEdges.length) warn("member-edges-forms-differ", "/memberEdgesCompact", `memberEdgesCompact has ${compact.edges.length} ${compact.edges.length === 1 ? "relation" : "relations"}, memberEdges ${model.memberEdges.length}`);
  }
  const memberRows = model.memberEdges ?? compact?.edges ?? [];
  const memberEdges = new EdgeKeys(memberRows, memberIds, model.members?.length ?? 0);
  if (model.memberEdges && !model.members) err("member-edges-without-members", "/memberEdges", "memberEdges need members");
  memberRows.forEach((e, i) => {
    const from = memberIds.get(e.from);
    const to = memberIds.get(e.to);
    const fromType = from === undefined ? undefined : model.members![from]!.type;
    const toType = to === undefined ? undefined : model.members![to]!.type;
    if (!fromType && model.members) err("unknown-edge-end", `/memberEdges/${i}/from`, `Member edge source "${e.from}" is not a known member`);
    if (!toType && model.members) err("unknown-edge-end", `/memberEdges/${i}/to`, `Member edge target "${e.to}" is not a known member`);
    if (memberEdges.self(i)) warn("self-edge", `/memberEdges/${i}`, `Member edge from "${e.from}" to itself`);
    if (!Number.isInteger(e.count) || e.count < 1) err("bad-count", `/memberEdges/${i}/count`, `Count must be a whole number of at least 1`);
    if (memberEdges.duplicate[i]) err("duplicate-edge", `/memberEdges/${i}`, `Member edges must be aggregated per (from, to, kind)`);
    // Across types a member relation refines a type edge; a missing one is worth a note, not an error.
    if (fromType && toType && fromType !== toType && !typeEdges.has(fromType, toType, e.kind)) {
      warn("member-edge-without-type-edge", `/memberEdges/${i}`, `No ${e.kind} edge from "${fromType}" to "${toType}" for this member edge`);
    }
  });

  checkReferences(model, projects, warn);

  model.edges.forEach((e, i) => {
    if (!typeEdges.knownFrom(i)) err("unknown-edge-end", `/edges/${i}/from`, `Edge source "${e.from}" is not a known type`);
    if (!typeEdges.knownTo(i)) err("unknown-edge-end", `/edges/${i}/to`, `Edge target "${e.to}" is not a known type`);
    if (typeEdges.self(i)) warn("self-edge", `/edges/${i}`, `Edge from "${e.from}" to itself`);
    if (typeEdges.duplicate[i]) err("duplicate-edge", `/edges/${i}`, `Edges must be aggregated per (from, to, kind)`);
  });

  return issues;
}

/**
 * The relations of a model by (from, to, kind), for duplicates and lookups: every end a number (its index among the
 * known IDs, or a number after them for an unknown ID, the same for the same text) and every kind one, so a key is a
 * number instead of a long string. Strings of the ends are only looked up once each.
 */
class EdgeKeys {
  /** Per row: 1 if a row before it has the same from, to and kind. */
  readonly duplicate: Uint8Array;
  private readonly from: Int32Array;
  private readonly to: Int32Array;
  private readonly keys: Set<number | string>;
  private readonly kinds = new Map<string, number>();
  private readonly unknown = new Map<string, number>();
  private readonly ends: number;

  constructor(
    rows: readonly { from: string; to: string; kind: string }[],
    private readonly known: ReadonlyMap<string, number>,
    private readonly knownCount: number,
  ) {
    const n = rows.length;
    this.from = new Int32Array(n);
    this.to = new Int32Array(n);
    const kind = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const r = rows[i]!;
      this.from[i] = this.number(r.from);
      this.to[i] = this.number(r.to);
      let k = this.kinds.get(r.kind);
      if (k === undefined) this.kinds.set(r.kind, (k = this.kinds.size));
      kind[i] = k;
    }
    this.ends = knownCount + this.unknown.size;
    this.keys = new Set();
    this.duplicate = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const key = this.key(this.from[i]!, this.to[i]!, kind[i]!);
      if (this.keys.has(key)) this.duplicate[i] = 1;
      else this.keys.add(key);
    }
  }

  /** A number for an end; unknown IDs get the numbers after the known ones, in the order they come. */
  private number(id: string): number {
    const k = this.known.get(id);
    if (k !== undefined) return k;
    let u = this.unknown.get(id);
    if (u === undefined) this.unknown.set(id, (u = this.knownCount + this.unknown.size));
    return u;
  }

  /** The key of a row: one number while it stays exact (below 2^53), otherwise text of the three numbers. */
  private key(from: number, to: number, kind: number): number | string {
    const kinds = Math.max(1, this.kinds.size);
    const ends = Math.max(1, this.ends);
    return ends * ends * kinds <= Number.MAX_SAFE_INTEGER ? (from * ends + to) * kinds + kind : `${from},${to},${kind}`;
  }

  knownFrom(i: number): boolean {
    return this.from[i]! < this.knownCount;
  }

  knownTo(i: number): boolean {
    return this.to[i]! < this.knownCount;
  }

  /** From and to are the same ID. */
  self(i: number): boolean {
    return this.from[i] === this.to[i];
  }

  /** Whether a row has this from, to and kind. */
  has(from: string, to: string, kind: string): boolean {
    const f = this.known.get(from) ?? this.unknown.get(from);
    const t = this.known.get(to) ?? this.unknown.get(to);
    const k = this.kinds.get(kind);
    return f !== undefined && t !== undefined && k !== undefined && this.keys.has(this.key(f, t, k));
  }
}

/** A path as a key: forward slashes, no "./" segments, case folded (project paths differ by case on Windows). */
function pathKey(path: string): string {
  return path.replaceAll("\\", "/").replace(/(^|\/)\.\//g, "$1").toLowerCase();
}

const ABSOLUTE = /^([a-zA-Z]:)?[\\/]/;

/** Packages and references beside the solution (`packages`, `outsideProjects`, `unresolved`, `analyses.references`). */
function checkReferences(
  model: Model,
  projects: Map<string, Model["projects"][number]>,
  warn: (code: string, at: string, message: string) => void,
): void {
  const inSolution = new Set(model.projects.map((p) => pathKey(p.path)));
  const pathRules = (path: string | undefined, at: string) => {
    if (path === undefined) return;
    if (path.includes("\\")) warn("backslash-path", at, "Paths should use forward slashes");
    if (ABSOLUTE.test(path)) warn("absolute-path", at, "Paths should be relative to the solution directory");
  };
  let carries = false;
  model.projects.forEach((p, i) => {
    const at = `/projects/${i}`;
    if (p.packages || p.outsideProjects || p.unresolved) carries = true;
    const names = new Set<string>();
    p.packages?.forEach((k, j) => {
      const key = k.name.toLowerCase();
      if (names.has(key)) warn("duplicate-package", `${at}/packages/${j}`, `Package "${k.name}" is listed more than once for project "${p.id}"`);
      names.add(key);
    });
    p.outsideProjects?.forEach((o, j) => {
      pathRules(o.path, `${at}/outsideProjects/${j}/path`);
      if (inSolution.has(pathKey(o.path))) warn("outside-project-in-solution", `${at}/outsideProjects/${j}`, `"${o.path}" is a project of the solution`);
    });
    p.unresolved?.forEach((u, j) => pathRules(u.path, `${at}/unresolved/${j}/path`));
  });
  const analysis = model.analyses?.references;
  if (carries && !analysis) {
    warn("references-without-analysis", "/analyses/references", "Projects carry packages or references, but analyses.references does not say where they come from");
  }
  analysis?.notRead?.forEach((id, j) => {
    if (!projects.has(id)) warn("unknown-not-read-project", `/analyses/references/notRead/${j}`, `"${id}" is not a known project`);
  });
}

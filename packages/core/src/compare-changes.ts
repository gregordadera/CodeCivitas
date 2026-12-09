/**
 * What changed in a matched type (`typeChanges`) and in a matched project (`projectChanges`), field by field. Only
 * reads the two sides and the pairs of the matching.
 */

import type { Access, PackageUse } from "./model.js";
import type { Comparer } from "./compare-matcher.js";
import type { Side } from "./compare-side.js";
import type { ListChange, OptionalChange, PackageChange, ProjectChanges, TypeChanges } from "./compare-types.js";
import { compareStrings } from "./text.js";

// --- changes -------------------------------------------------------------------------------------

function listChange(before: readonly string[], after: readonly string[]): ListChange<string> | undefined {
  if (before.length === after.length && before.every((x, i) => x === after[i])) return undefined;
  const b = [...new Set(before)].sort(compareStrings);
  const a = [...new Set(after)].sort(compareStrings);
  const added = a.filter((x) => !b.includes(x));
  const removed = b.filter((x) => !a.includes(x));
  return added.length > 0 || removed.length > 0 ? { added, removed } : undefined;
}

function usageState(side: Side, row: number): string | undefined {
  if (!side.model.analyses?.usage) return undefined;
  const t = side.types[row]!;
  const p = side.projects[side.typeProject[row]!]!;
  if (t.generated || p.isTest || p.outputKind === "test" || side.notJudged.has(p.id)) return undefined;
  return t.usage?.state ?? "used";
}

export function typeChanges(c: Comparer, b: number, a: number): TypeChanges {
  const { B, A } = c;
  const tb = B.types[b]!;
  const ta = A.types[a]!;
  const ch: TypeChanges = {};
  if (tb.name !== ta.name) ch.name = { before: tb.name, after: ta.name };
  if (tb.ns !== ta.ns) ch.namespace = { before: tb.ns, after: ta.ns };
  if (c.pB2A[B.typeProject[b]!] !== A.typeProject[a]) ch.project = { before: tb.project, after: ta.project };
  if (tb.kind !== ta.kind) ch.kind = { before: tb.kind, after: ta.kind };
  if (tb.access !== ta.access) ch.access = { before: tb.access, after: ta.access };
  if (tb.role?.value !== ta.role?.value) {
    const role: OptionalChange<string> = {};
    if (tb.role) role.before = tb.role.value;
    if (ta.role) role.after = ta.role.value;
    ch.role = role;
  }
  const locB = tb.metrics?.loc ?? 0;
  const locA = ta.metrics?.loc ?? 0;
  if (locB !== locA) ch.loc = { before: locB, after: locA };
  const memB = tb.metrics?.members ?? 0;
  const memA = ta.metrics?.members ?? 0;
  if (memB !== memA) ch.members = { before: memB, after: memA };
  if (B.sigs && A.sigs && B.sigAccess && A.sigAccess) {
    const x = B.sigs[b]!;
    const y = A.sigs[a]!;
    const added: string[] = [];
    const removed: string[] = [];
    const access: { member: string; before: Access; after: Access }[] = [];
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      const cmp = i >= x.length ? 1 : j >= y.length ? -1 : compareStrings(x[i]!, y[j]!);
      if (cmp === 0) {
        const before = B.sigAccess[b]![i]!;
        const after = A.sigAccess[a]![j]!;
        if (before !== after) access.push({ member: x[i]!, before, after });
        i++;
        j++;
      } else if (cmp < 0) removed.push(x[i++]!);
      else added.push(y[j++]!);
    }
    if (added.length > 0) ch.membersAdded = added;
    if (removed.length > 0) ch.membersRemoved = removed;
    if (access.length > 0) ch.memberAccess = access;
  }
  const modifiers = listChange(tb.modifiers ?? [], ta.modifiers ?? []);
  if (modifiers) ch.modifiers = modifiers;
  const files = listChange(
    (tb.files ?? []).map((f) => f.path),
    (ta.files ?? []).map((f) => f.path),
  );
  if (files) ch.files = files;
  const ub = usageState(B, b);
  const ua = usageState(A, a);
  if (ub !== undefined && ua !== undefined && ub !== ua) ch.usage = { before: ub, after: ua };
  return ch;
}

function packageKey(p: PackageUse): string {
  return p.name.toLowerCase();
}

/**
 * The change of a package both analyses reference, or null: the version as written and the restored one, compared
 * apart. A restored version only one side knows is no change (an older model, or a reader of the project files,
 * restores nothing).
 */
export function packageChange(before: PackageUse, after: PackageUse): PackageChange | null {
  const pc: PackageChange = { name: after.name };
  const declared = before.version !== after.version;
  const r0 = before.resolved;
  const r1 = after.resolved;
  const resolved = r0 !== undefined && r1 !== undefined && r0 !== r1;
  if (!declared && !resolved) return null;
  if (declared) {
    const d: OptionalChange<string> = {};
    if (before.version !== undefined) d.before = before.version;
    if (after.version !== undefined) d.after = after.version;
    pc.declared = d;
  } else if (after.version !== undefined) pc.declaredUnchanged = after.version;
  if (resolved) pc.resolved = { before: r0, after: r1 };
  else if (r0 !== undefined && r0 === r1) pc.resolvedUnchanged = r1;
  return pc;
}

export function projectChanges(c: Comparer, b: number, a: number, references: boolean): ProjectChanges {
  const pb = c.B.projects[b]!;
  const pa = c.A.projects[a]!;
  const ch: ProjectChanges = {};
  if (pb.name !== pa.name) ch.name = { before: pb.name, after: pa.name };
  if (pb.path !== pa.path) ch.path = { before: pb.path, after: pa.path };
  if ((pb.folder ?? null) !== (pa.folder ?? null)) {
    const folder: OptionalChange<string> = {};
    if (pb.folder) folder.before = pb.folder;
    if (pa.folder) folder.after = pa.folder;
    ch.folder = folder;
  }
  if (pb.isTest !== pa.isTest) ch.isTest = { before: pb.isTest, after: pa.isTest };
  if (pb.analyzed !== pa.analyzed) ch.analyzed = { before: pb.analyzed, after: pa.analyzed };
  if (pb.outputKind !== pa.outputKind) {
    const kind: OptionalChange<string> = {};
    if (pb.outputKind) kind.before = pb.outputKind;
    if (pa.outputKind) kind.after = pa.outputKind;
    ch.outputKind = kind;
  }
  if (references && !c.B.notRead.has(pb.id) && !c.A.notRead.has(pa.id)) {
    const before = new Map((pb.packages ?? []).map((p) => [packageKey(p), p]));
    const after = new Map((pa.packages ?? []).map((p) => [packageKey(p), p]));
    const byName = (x: PackageUse, y: PackageUse) => compareStrings(packageKey(x), packageKey(y));
    const added = [...after].filter(([k]) => !before.has(k)).map(([, p]) => p).sort(byName);
    const removed = [...before].filter(([k]) => !after.has(k)).map(([, p]) => p).sort(byName);
    const changed: PackageChange[] = [];
    for (const [k, p] of after) {
      const old = before.get(k);
      if (!old) continue;
      const pc = packageChange(old, p);
      if (pc) changed.push(pc);
    }
    changed.sort((x, y) => compareStrings(x.name.toLowerCase(), y.name.toLowerCase()));
    if (added.length + removed.length + changed.length > 0) ch.packages = { added, removed, changed };
    const outside = keyedChange(pb.outsideProjects ?? [], pa.outsideProjects ?? [], (o) => o.path.toLowerCase());
    if (outside) ch.outsideProjects = outside;
    const unresolved = keyedChange(pb.unresolved ?? [], pa.unresolved ?? [], (u) => `${u.kind}|${u.name}|${u.path ?? ""}`.toLowerCase());
    if (unresolved) ch.unresolved = unresolved;
  }
  return ch;
}

function keyedChange<T>(before: readonly T[], after: readonly T[], key: (x: T) => string): ListChange<T> | undefined {
  const b = new Map(before.map((x) => [key(x), x]));
  const a = new Map(after.map((x) => [key(x), x]));
  const order = (x: [string, T], y: [string, T]) => compareStrings(x[0], y[0]);
  const added = [...a].filter(([k]) => !b.has(k)).sort(order).map(([, x]) => x);
  const removed = [...b].filter(([k]) => !a.has(k)).sort(order).map(([, x]) => x);
  return added.length > 0 || removed.length > 0 ? { added, removed } : undefined;
}

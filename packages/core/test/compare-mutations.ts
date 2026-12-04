/**
 * Random mutations of a model with the known truth, for testing `compareModels`. Uses the recommended ID form
 * (`t:<Project>|<qualifiedName>`, `m:<Project>|<qualifiedName>.<rest>`), as the sample generator does.
 *
 * Only type imports, so a plain Node script can load this file too (for measurements).
 */
import type { Edge, Member, Model, TypeNode } from "@codecivitas/core";

export const MUTATIONS = [
  "rename", // new name, file renamed with it
  "renameKeepFile", // new name, same file
  "move", // other namespace of the same project, file moves
  "moveProject", // other project, same namespace, file moves
  "renameAndMove", // new name and other namespace, file renamed and moved
  "remove",
  "add",
  "edit", // a member more, a member less, more lines; same ID
  "renameReuse", // renamed, and a new type takes the old name (and the old ID)
  "removeAndNameElsewhere", // removed, and a stranger of the same name appears in another namespace
] as const;
export type Mutation = (typeof MUTATIONS)[number];

export interface Truth {
  /** Old ID → new ID for every old type that survives, unchanged ones included. */
  pairs: Map<string, string>;
  removed: Set<string>;
  added: Set<string>;
  /** Old IDs of survivors that keep no evidence the comparison could see: missing them is no error. */
  hidden: Set<string>;
}

export interface Mutated {
  model: Model;
  truth: Truth;
  applied: { kind: Mutation; before?: string; after?: string }[];
}

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]! };
}

const projectName = (projectId: string) => projectId.slice(2);
const typeIdOf = (project: string, qualifiedName: string) => `t:${projectName(project)}|${qualifiedName}`;

/** Applies `count` random mutations of the given kinds; the model passed in stays as it is. */
export function mutate(source: Model, seed: number, count: number, kinds: readonly Mutation[] = MUTATIONS): Mutated {
  const model = structuredClone(source);
  const r = rng(seed);
  const applied: Mutated["applied"] = [];
  const truth: Truth = { pairs: new Map(), removed: new Set(), added: new Set(), hidden: new Set() };
  // current ID of each original type (undefined once removed)
  const current = new Map<string, string>(model.types.map((t) => [t.id, t.id]));
  const origin = new Map<string, string>(model.types.map((t) => [t.id, t.id]));
  const touched = new Set<string>();
  const byId = new Map(model.types.map((t) => [t.id, t]));
  const hasChildren = new Set(model.types.filter((t) => t.outer).map((t) => t.outer!));
  const ids = new Set(model.types.map((t) => t.id));
  let serial = 0;

  const membersOf = new Map<string, Member[]>();
  for (const m of model.members ?? []) {
    const list = membersOf.get(m.type);
    if (list) list.push(m);
    else membersOf.set(m.type, [m]);
  }
  const edgesTouching = (id: string) => model.edges.filter((e) => e.from === id || e.to === id);

  const projects = model.projects.filter((p) => p.analyzed);
  const namespacesOf = (project: string) => [...new Set(model.types.filter((t) => t.project === project).map((t) => t.ns))];

  /** Gives type t a new project, namespace and name; rewrites every reference. */
  const reidentify = (t: TypeNode, project: string, ns: string, name: string, path: string | null) => {
    const oldId = t.id;
    const container = t.outer ? byId.get(t.outer)!.qualifiedName : ns;
    const qualifiedName = container === "" ? name : `${container}.${name}`;
    const newId = typeIdOf(project, qualifiedName);
    if (ids.has(newId)) return false;
    const oldKey = `${projectName(t.project)}|${t.qualifiedName}.`;
    const newKey = `${projectName(project)}|${qualifiedName}.`;
    ids.delete(oldId);
    ids.add(newId);
    t.id = newId;
    t.project = project;
    t.ns = ns;
    t.name = name;
    t.qualifiedName = qualifiedName;
    if (path !== null) t.files = t.files.map((f, i) => ({ ...f, path: i === 0 ? path : path.replace(/\.cs$/, `.Part${i}.cs`) }));
    byId.delete(oldId);
    byId.set(newId, t);
    for (const e of model.edges) {
      if (e.from === oldId) e.from = newId;
      if (e.to === oldId) e.to = newId;
    }
    const members = membersOf.get(oldId) ?? [];
    const renamedMembers = new Map<string, string>();
    for (const m of members) {
      const id = m.id.startsWith(`m:${oldKey}`) ? `m:${newKey}${m.id.slice(2 + oldKey.length)}` : m.id;
      renamedMembers.set(m.id, id);
      m.id = id;
      m.type = newId;
    }
    membersOf.delete(oldId);
    membersOf.set(newId, members);
    for (const e of model.memberEdges ?? []) {
      e.from = renamedMembers.get(e.from) ?? e.from;
      e.to = renamedMembers.get(e.to) ?? e.to;
    }
    const o = origin.get(oldId);
    origin.delete(oldId);
    if (o !== undefined) {
      origin.set(newId, o);
      current.set(o, newId);
    }
    return true;
  };

  const dropType = (t: TypeNode) => {
    model.types = model.types.filter((x) => x !== t);
    ids.delete(t.id);
    byId.delete(t.id);
    model.edges = model.edges.filter((e) => e.from !== t.id && e.to !== t.id);
    const gone = new Set((membersOf.get(t.id) ?? []).map((m) => m.id));
    if (model.members) model.members = model.members.filter((m) => m.type !== t.id);
    if (model.memberEdges) model.memberEdges = model.memberEdges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
    membersOf.delete(t.id);
    const o = origin.get(t.id);
    if (o !== undefined) current.delete(o);
    origin.delete(t.id);
  };

  /** A stranger: fresh members and fresh relations to random types. */
  const addType = (project: string, ns: string, name: string, kind: TypeNode["kind"], path: string): TypeNode | null => {
    const qualifiedName = ns === "" ? name : `${ns}.${name}`;
    const id = typeIdOf(project, qualifiedName);
    if (ids.has(id)) return null;
    const loc = 20 + r.int(200);
    const t: TypeNode = {
      id,
      project,
      ns,
      name,
      qualifiedName,
      kind,
      access: "public",
      outer: null,
      generated: false,
      files: [{ path, start: 1, end: loc }],
      metrics: { loc, members: 4 },
    };
    model.types.push(t);
    ids.add(id);
    byId.set(id, t);
    if (model.members) {
      const list: Member[] = [];
      for (let i = 0; i < 4; i++) {
        const sig = `Fresh${serial}x${i}(${i})`;
        list.push({ id: `m:${projectName(project)}|${qualifiedName}.${sig}`, type: id, name: sig.replace(/\(.*$/, ""), kind: "method", access: "public", file: 0, start: 2 + i, end: 2 + i, loc: 1 });
      }
      model.members.push(...list);
      membersOf.set(id, list);
    }
    const pool = model.types;
    for (let i = 0; i < 4; i++) {
      const other = r.pick(pool);
      if (other.id === id) continue;
      const e: Edge = i % 2 === 0 ? { from: id, to: other.id, kind: "use", count: 1 } : { from: other.id, to: id, kind: "call", count: 1 };
      if (!model.edges.some((x) => x.from === e.from && x.to === e.to && x.kind === e.kind)) model.edges.push(e);
    }
    truth.added.add(id);
    serial++;
    return t;
  };

  /** A type that has not been touched yet, of the original model, not generated, without nested types. */
  const victim = (topLevel = false): TypeNode | null => {
    for (let tries = 0; tries < 50; tries++) {
      const t = r.pick(model.types);
      const o = origin.get(t.id);
      if (o === undefined || touched.has(o) || hasChildren.has(o) || t.generated || (topLevel && t.outer)) continue;
      touched.add(o);
      return t;
    }
    return null;
  };

  const plain = (name: string) => name.replace(/<.*$/, "");
  const generic = (name: string) => (name.match(/<.*$/)?.[0] ?? "");
  const folder = (t: TypeNode) => (t.files[0]?.path ?? "x/x.cs").replace(/\/[^/]*$/, "");

  /** Whether the comparison can see anything of the old type in its new form (members or relations). */
  const visible = (t: TypeNode) =>
    (membersOf.get(t.id)?.length ?? 0) >= 2 || new Set(edgesTouching(t.id).map((e) => (e.from === t.id ? `>${e.to}` : `<${e.from}`))).size >= 2;

  for (let n = 0; n < count; n++) {
    const kind = r.pick(kinds);
    if (kind === "add") {
      const p = r.pick(projects);
      const ns = r.pick(namespacesOf(p.id).concat([`${p.name}.Fresh`]));
      const t = addType(p.id, ns, `Fresh${serial}Thing`, "class", `fresh/${serial}/Fresh${serial}Thing.cs`);
      if (t) applied.push({ kind, after: t.id });
      continue;
    }
    const t = victim(kind !== "edit" && kind !== "remove" && kind !== "rename" && kind !== "renameKeepFile");
    if (!t) continue;
    const before = t.id;
    const o = origin.get(before)!;
    const newName = () => `${plain(t.name)}R${serial++}${generic(t.name)}`;
    let ok = true;
    switch (kind) {
      case "rename": {
        const name = newName();
        ok = reidentify(t, t.project, t.ns, name, t.outer ? null : `${folder(t)}/${plain(name)}.cs`);
        // Renamed and its file renamed: what is left is members and relations.
        if (ok && !visible(t)) truth.hidden.add(o);
        break;
      }
      case "renameKeepFile":
        ok = reidentify(t, t.project, t.ns, newName(), null);
        break;
      case "move": {
        const target = r.pick(namespacesOf(t.project).filter((ns) => ns !== t.ns).concat([`${t.ns}.Moved`]));
        ok = reidentify(t, t.project, target, t.name, `moved/${target.replaceAll(".", "/")}/${plain(t.name)}.cs`);
        // Same simple name only: without members or relations that is no evidence, by design.
        if (ok && !visible(t)) truth.hidden.add(o);
        break;
      }
      case "moveProject": {
        const others = projects.filter((p) => p.id !== t.project);
        if (others.length === 0) {
          ok = false;
          break;
        }
        const p = r.pick(others);
        ok = reidentify(t, p.id, t.ns, t.name, `elsewhere/${p.name}/${plain(t.name)}.cs`);
        break;
      }
      case "renameAndMove": {
        const target = r.pick(namespacesOf(t.project).filter((ns) => ns !== t.ns).concat([`${t.ns}.Moved`]));
        const name = newName();
        ok = reidentify(t, t.project, target, name, `moved/${target.replaceAll(".", "/")}/${plain(name)}.cs`);
        if (ok && !visible(t)) truth.hidden.add(o);
        break;
      }
      case "remove":
        dropType(t);
        truth.removed.add(o);
        break;
      case "edit": {
        t.metrics = { ...t.metrics, loc: t.metrics.loc + 7, members: t.metrics.members + 1 };
        if (model.members) {
          const sig = `Edited${serial++}()`;
          const m: Member = { id: `m:${projectName(t.project)}|${t.qualifiedName}.${sig}`, type: t.id, name: sig.replace(/\(.*$/, ""), kind: "method", access: "public", file: 0, start: 1, end: 1, loc: 1 };
          model.members.push(m);
          const list = membersOf.get(t.id);
          if (list) list.push(m);
          else membersOf.set(t.id, [m]);
        }
        break;
      }
      case "renameReuse": {
        const oldName = t.name;
        const oldNs = t.ns;
        const oldPath = t.files[0]?.path ?? `reuse/${plain(oldName)}.cs`;
        const name = newName();
        ok = reidentify(t, t.project, t.ns, name, `${folder(t)}/${plain(name)}.cs`);
        if (!ok) break;
        const stranger = addType(t.project, oldNs, oldName, t.kind, oldPath);
        // Only members can tell the renamed type from the stranger that took its ID.
        if (!model.members || (membersOf.get(t.id)?.length ?? 0) < 3) truth.hidden.add(o);
        if (stranger) applied.push({ kind: "add", after: stranger.id });
        break;
      }
      case "removeAndNameElsewhere": {
        const ns = `${t.ns}.Elsewhere`;
        const p = t.project;
        dropType(t);
        truth.removed.add(o);
        addType(p, ns, t.name, t.kind, `elsewhere/${serial}/${plain(t.name)}.cs`);
        break;
      }
    }
    if (!ok) {
      touched.delete(o);
      continue;
    }
    applied.push({ kind, before, ...(current.has(o) ? { after: current.get(o)! } : {}) });
  }

  for (const [o, id] of current) truth.pairs.set(o, id);
  // A type re-added under an old ID is a stranger; it is in `added`, its predecessor in `pairs` or `removed`.
  return { model, truth, applied };
}

/** Fisher–Yates over a copy, with its own seed: the same model in another row order. */
export function shuffled(model: Model, seed: number): Model {
  const r = rng(seed);
  const mix = <T>(xs: readonly T[]): T[] => {
    const out = [...xs];
    for (let i = out.length - 1; i > 0; i--) {
      const j = r.int(i + 1);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  const copy = structuredClone(model);
  copy.projects = mix(copy.projects);
  copy.types = mix(copy.types);
  copy.edges = mix(copy.edges);
  if (copy.members) copy.members = mix(copy.members);
  if (copy.memberEdges) copy.memberEdges = mix(copy.memberEdges);
  return copy;
}

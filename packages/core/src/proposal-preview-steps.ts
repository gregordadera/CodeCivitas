/**
 * The previews of the steps on types (note, remove, rename, move, split), each on the working copy as the steps before
 * left it, and what the steps on members share with them: the relations between groups that come and go, the cycles
 * they close, and the notices of a step.
 */

import { plainTypeName, renamedTypeName, type ProposalNotice, type ResolvedStep } from "./proposal.js";
import { key2, type Agg, type LevelGraph } from "./proposal-preview-graph.js";
import {
  PREVIEW_LIST_MAX,
  type AccessNeed,
  type ChainEntry,
  type CycleFinding,
  type GroupLink,
  type LevelChange,
  type MovePreview,
  type NotePreview,
  type RemovePreview,
  type RenamePreview,
  type SplitPreview,
} from "./proposal-preview-types.js";
import type { Workspace } from "./proposal-preview-workspace.js";
import { compareStrings } from "./text.js";

export const sortedLinks = (links: GroupLink[]) => links.sort((a, b) => b.edges - a.edges || compareStrings(a.fromLabel, b.fromLabel) || compareStrings(a.toLabel, b.toLabel));

export function levelChange(
  w: Workspace,
  level: "district" | "project",
  flushed: { added: [number, number, Agg][]; removed: [number, number, Agg][] },
  now: number,
  noLonger: number,
): LevelChange {
  const link = ([a, b, agg]: [number, number, Agg]): GroupLink =>
    level === "district"
      ? { from: w.districtId(a), to: w.districtId(b), fromLabel: w.districtLabel(a), toLabel: w.districtLabel(b), edges: agg.edges, locations: agg.locations }
      : { from: w.projectIdOf(a), to: w.projectIdOf(b), fromLabel: w.projectName[a]!, toLabel: w.projectName[b]!, edges: agg.edges, locations: agg.locations };
  const added = sortedLinks(flushed.added.map(link));
  const removed = sortedLinks(flushed.removed.map(link));
  return {
    added: added.slice(0, PREVIEW_LIST_MAX),
    removed: removed.slice(0, PREVIEW_LIST_MAX),
    addedTotal: added.length,
    removedTotal: removed.length,
    nowCrossing: now,
    noLongerCrossing: noLonger,
  };
}

/** Cycles the added relations close, compared with the graph before the step. */
export function newCycles(
  w: Workspace,
  level: "district" | "project",
  graph: LevelGraph,
  nodeCount: number,
  flushed: { added: [number, number, Agg][]; removed: [number, number, Agg][] },
): CycleFinding[] {
  if (flushed.added.length === 0) return [];
  // Before the step: the components kept from the step that last changed the graph, if this step is the next change;
  // otherwise the graph as it is, without the relations the step added and with those it removed.
  const kept = graph.cached && graph.cached.version === graph.version - 1 ? graph.cached.comp : null;
  const after = graph.components(nodeCount, new Set(), new Map());
  graph.cached = { version: graph.version, comp: after };
  const beforeGraph = (): Int32Array => {
    if (kept) return Int32Array.from({ length: nodeCount }, (_, v) => (v < kept.length ? kept[v]! : -1 - v));
    const skip = new Set(flushed.added.map(([a, b]) => key2(a, b)));
    const extra = new Map<number, number[]>();
    for (const [a, b] of flushed.removed) {
      const list = extra.get(a);
      if (list) list.push(b);
      else extra.set(a, [b]);
    }
    return graph.components(nodeCount, skip, extra);
  };
  let before: Int32Array | null = null;
  const out: CycleFinding[] = [];
  const seen = new Set<number>();
  for (const [a, b] of flushed.added) {
    const c = after[a]!;
    if (c !== after[b] || seen.has(c)) continue;
    seen.add(c);
    before ??= beforeGraph();
    const members: number[] = [];
    for (let v = 0; v < nodeCount; v++) if (after[v] === c) members.push(v);
    const beforeComps = new Map<number, number>();
    for (const v of members) beforeComps.set(before[v]!, (beforeComps.get(before[v]!) ?? 0) + 1);
    if (beforeComps.size === 1) continue; // all of them were one cycle already
    const grown = [...beforeComps.values()].some((count) => count > 1);
    const label = (v: number) => (level === "district" ? { id: w.districtId(v), label: w.districtLabel(v) } : { id: w.projectIdOf(v), label: w.projectName[v]! });
    const named = members.map(label).sort((x, y) => compareStrings(x.label, y.label));
    out.push({ level, members: named.slice(0, PREVIEW_LIST_MAX), size: members.length, grown });
  }
  return out;
}

/** The notices of a step: the English sentence and its key with values, in step. */
export class Notes {
  readonly text: string[] = [];
  readonly keys: ProposalNotice[] = [];
  add(text: string, key: ProposalNotice["key"], values?: ProposalNotice["values"]): void {
    this.text.push(text);
    this.keys.push(values ? { key, values } : { key });
  }
  /** The fields of a step preview; no keys where there is no notice. */
  fields(): { notices: string[]; noticeNotes?: ProposalNotice[] } {
    return this.keys.length > 0 ? { notices: this.text, noticeNotes: this.keys } : { notices: this.text };
  }
}

export function previewNote(w: Workspace, step: ResolvedStep & { op: "note" }, i: number, t: number): NotePreview {
  const exists = w.noteKinds(t).has(step.kind);
  const notes = new Notes();
  if (exists) notes.add(`${w.name[t]} already has a ${step.kind} note in the model.`, "noteExists", { name: w.name[t]!, kind: step.kind });
  const p: NotePreview = {
    op: "note",
    step: i,
    target: w.ids[t]!,
    name: w.qualified[t]!,
    estimate: false,
    ...notes.fields(),
    kind: step.kind,
    text: step.text.replace(/\s+/g, " ").trim(),
    exists,
  };
  const file = w.files[t]![0];
  if (file !== undefined) {
    p.file = file;
    p.line = w.firstLine[t]!;
  }
  return p;
}

export function previewRemove(w: Workspace, i: number, t: number): RemovePreview {
  const group = w.subtree(t).filter((g) => !w.removed[g]);
  const refs = w.referrers(group);
  const inGroup = new Set(group);
  // The level graphs hold the edges between live types: take away those of the removed ones (inner edges once).
  for (const g of group) {
    for (const e of w.outOf(g)) if (!w.removed[w.edgeTo(e)]) w.addEdge(e, -1);
    for (const e of w.inOf(g)) if (!w.removed[w.edgeFrom(e)] && !inGroup.has(w.edgeFrom(e))) w.addEdge(e, -1);
  }
  for (const g of group) {
    w.removed[g] = 1;
    w.touched.add(g);
    w.releaseName(g);
  }
  w.districts.flush();
  w.projects.flush();
  const filesDeleted: string[] = [];
  const filesChanged: string[] = [];
  for (const f of new Set(group.flatMap((g) => w.files[g]!))) {
    const all = w.fileTypes.get(f) ?? [];
    (all.every((x) => w.removed[x]) ? filesDeleted : filesChanged).push(f);
  }
  const chainRaw = w.chain.remove(group);
  const chainSet = new Set(chainRaw.map((c) => c.index));
  const chain: ChainEntry[] = chainRaw
    .map((c) => ({
      id: w.ids[c.index]!,
      name: w.qualified[c.index]!,
      lines: w.loc[c.index]!,
      depth: c.depth,
      becomes: c.testsOnly ? ("testsOnly" as const) : ("unused" as const),
      public: w.isPublic(c.index),
    }))
    .sort((a, b) => a.depth - b.depth || compareStrings(a.name, b.name));
  const notes = new Notes();
  if (refs.total > 0) notes.add(`Still referenced by ${refs.total} ${refs.total === 1 ? "type" : "types"} (${refs.places} ${refs.places === 1 ? "place" : "places"}): those uses have to go first.`, "stillReferenced", { types: refs.total, places: refs.places });
  if (w.kept[t]) notes.add(`${w.name[t]} has a keep note: someone decided it stays.`, "keepNote", { name: w.name[t]! });
  return {
    op: "remove",
    step: i,
    target: w.ids[t]!,
    name: w.qualified[t]!,
    estimate: chain.length > 0 || refs.total > 0,
    ...notes.fields(),
    removed: group.map((g) => w.previewType(g)),
    freedLines: w.lines(group, (x) => inGroup.has(x)),
    filesDeleted: filesDeleted.sort(compareStrings),
    filesChanged: filesChanged.sort(compareStrings),
    referrers: refs.list,
    referrerTotal: refs.total,
    referrerPlaces: refs.places,
    chain: chain.slice(0, PREVIEW_LIST_MAX),
    chainTotal: chain.length,
    chainLines: w.lines(chainSet, (x) => chainSet.has(x) || w.removed[x] === 1),
  };
}

function fileRenamesFor(files: string[], oldName: string, newName: string): { from: string; to: string }[] {
  const oldPlain = plainTypeName(oldName);
  const newPlain = plainTypeName(newName);
  const out: { from: string; to: string }[] = [];
  for (const f of new Set(files)) {
    const slash = f.lastIndexOf("/");
    const dir = f.slice(0, slash + 1);
    const base = f.slice(slash + 1);
    // "InvoiceMapper.cs", and parts of a partial type: "InvoiceMapper.Pdf.cs".
    if (base === `${oldPlain}.cs` || (base.startsWith(`${oldPlain}.`) && base.endsWith(".cs"))) out.push({ from: f, to: dir + newPlain + base.slice(oldPlain.length) });
  }
  return out;
}

export function previewRename(w: Workspace, step: ResolvedStep & { op: "rename" }, i: number, t: number): RenamePreview {
  const newName = renamedTypeName(w.name[t]!, step.name)!;
  const group = w.subtree(t);
  const refs = w.referrers(group);
  // The places on the type itself and on its nested types, apart: a nested type names its outer one only where it is
  // written in full.
  const inGroup = new Set(group);
  let ownPlaces = 0;
  let nestedTypes = 0;
  for (const g of group) {
    let any = false;
    for (const e of w.inOf(g)) {
      const f = w.edgeFrom(e);
      if (inGroup.has(f) || w.removed[f]) continue;
      if (g === t) ownPlaces += w.edgeCountOf(e);
      any = true;
    }
    if (any && g !== t) nestedTypes++;
  }
  const clash = w.clashes(t, newName, w.ns[t]!, w.project[t]!);
  w.releaseName(t);
  const oldName = w.name[t]!;
  w.name[t] = newName;
  w.claimName(t);
  const notes = new Notes();
  if (clash.same.length > 0) notes.add(`The name ${newName} is taken: ${clash.same.map((j) => w.currentQualified(j)).join(", ")}.`, "nameTaken", { name: newName, names: clash.same.map((j) => w.currentQualified(j)) });
  if (refs.byKind["inherit"]) notes.add("Types that inherit from it or implement it name it too; they are counted.", "inheritorsName");
  return {
    op: "rename",
    step: i,
    target: w.ids[t]!,
    name: w.qualified[t]!,
    estimate: false,
    ...notes.fields(),
    newName,
    newQualifiedName: w.currentQualified(t),
    places: refs.places,
    ownPlaces,
    nestedPlaces: refs.places - ownPlaces,
    nestedTypes,
    nestedTotal: group.length - 1,
    byKind: refs.byKind,
    referrerTotal: refs.total,
    referrers: refs.list,
    files: [...new Set(w.files[t])],
    fileRenames: fileRenamesFor(w.files[t]!, oldName, newName),
    conflicts: clash.same.map((j) => w.previewType(j)),
    sameNameElsewhere: clash.elsewhere.map((j) => w.previewType(j)),
  };
}

export function previewMove(w: Workspace, step: ResolvedStep & { op: "move" }, i: number, t: number): MovePreview {
  const group = w.subtree(t).filter((g) => !w.removed[g]);
  const inGroup = new Set(group);
  const toProject = step.projectId ?? w.project[t]!;
  const fromProject = w.project[t]!;
  const fromNs = w.ns[t]!;
  const clash = w.clashes(t, w.name[t]!, step.to, toProject);
  const crossProject = toProject !== fromProject;

  // Edges between the moved types and the rest: their contribution before, the move, their contribution after.
  const border: number[] = [];
  for (const g of group) {
    for (const e of w.outOf(g)) if (!inGroup.has(w.edgeTo(e)) && !w.removed[w.edgeTo(e)]) border.push(e);
    for (const e of w.inOf(g)) if (!inGroup.has(w.edgeFrom(e)) && !w.removed[w.edgeFrom(e)]) border.push(e);
  }
  const crossesBefore = border.map((e) => [w.district(w.edgeFrom(e)) !== w.district(w.edgeTo(e)), w.projectOf(w.edgeFrom(e)) !== w.projectOf(w.edgeTo(e))] as const);
  const visibleBefore = border.map((e) => w.visible(w.edgeTo(e), w.projectOf(w.edgeTo(e)), w.projectOf(w.edgeFrom(e))));
  for (const e of border) w.addEdge(e, -1);
  for (const g of group) w.releaseName(g);
  for (const g of group) w.place(g, toProject, step.to);
  w.replace(group);
  for (const g of group) w.claimName(g);
  for (const e of border) w.addEdge(e, 1);
  let districtNow = 0;
  let districtNoLonger = 0;
  let projectNow = 0;
  let projectNoLonger = 0;
  const accessNeeds = new Map<number, Set<string>>();
  border.forEach((e, k) => {
    const a = w.edgeFrom(e);
    const b = w.edgeTo(e);
    const [dBefore, pBefore] = crossesBefore[k]!;
    const dAfter = w.district(a) !== w.district(b);
    const pAfter = w.projectOf(a) !== w.projectOf(b);
    if (dAfter && !dBefore) districtNow++;
    if (!dAfter && dBefore) districtNoLonger++;
    if (pAfter && !pBefore) projectNow++;
    if (!pAfter && pBefore) projectNoLonger++;
    if (crossProject && visibleBefore[k] && !w.visible(b, w.projectOf(b), w.projectOf(a))) {
      const set = accessNeeds.get(b) ?? new Set<string>();
      set.add(w.projectName[w.projectOf(a)]!);
      accessNeeds.set(b, set);
    }
  });
  const dFlushed = w.districts.flush();
  const pFlushed = w.projects.flush();
  const districts = levelChange(w, "district", dFlushed, districtNow, districtNoLonger);
  const projects = levelChange(w, "project", pFlushed, projectNow, projectNoLonger);
  const cycles = [
    ...newCycles(w, "project", w.projects, w.projectName.length, pFlushed),
    ...newCycles(w, "district", w.districts, w.districtProject.length, dFlushed),
  ];
  const ref = (l: GroupLink) => ({ from: l.from, to: l.to, fromLabel: l.fromLabel, toLabel: l.toLabel });
  const againstFlow = pFlushed.added
    .filter(([a, b]) => w.rank[a]! < w.rank[b]!)
    .map(([a, b, agg]) => ({ from: w.projectIdOf(a), to: w.projectIdOf(b), fromLabel: w.projectName[a]!, toLabel: w.projectName[b]!, edges: agg.edges, locations: agg.locations }));
  const files = [...new Set(group.flatMap((g) => w.files[g]!))].sort(compareStrings);
  const sharedFiles = files.filter((f) => (w.fileTypes.get(f) ?? []).some((x) => !inGroup.has(x) && !w.removed[x]));
  const notes = new Notes();
  notes.add("Estimate: assumes every reference to the type is updated.", "estimateReferences");
  if (clash.same.length > 0) notes.add(`The target already has a type named ${w.name[t]}: ${clash.same.map((j) => w.currentQualified(j)).join(", ")}.`, "targetHasType", { name: w.name[t]!, names: clash.same.map((j) => w.currentQualified(j)) });
  if (sharedFiles.length > 0) notes.add(`${sharedFiles.length === 1 ? "A file holds" : `${sharedFiles.length} files hold`} other types as well: the moved types have to go into a file of their own.`, "sharedFiles", { count: sharedFiles.length });
  for (const [a, b] of pFlushed.added) if (w.projectTest[b] && !w.projectTest[a]) notes.add(`${w.projectName[a]} would depend on the test project ${w.projectName[b]}.`, "dependsOnTest", { project: w.projectName[a]!, test: w.projectName[b]! });
  const access: AccessNeed[] = [...accessNeeds]
    .map(([b, from]) => ({ id: w.ids[b]!, name: w.qualified[b]!, access: w.access[b]!, usedFrom: [...from].sort(compareStrings) }))
    .sort((x, y) => compareStrings(x.name, y.name));
  return {
    op: "move",
    step: i,
    target: w.ids[t]!,
    name: w.qualified[t]!,
    estimate: true,
    ...notes.fields(),
    moved: group.map((g) => w.previewType(g)),
    fromProject,
    fromProjectName: w.projectName[w.projectIndex.get(fromProject)!]!,
    fromNamespace: fromNs,
    toProject,
    toProjectName: w.projectName[w.projectIndex.get(toProject)!]!,
    toNamespace: step.to,
    newQualifiedName: w.currentQualified(t),
    conflicts: clash.same.map((j) => w.previewType(j)),
    districts,
    projects,
    newCycles: cycles,
    againstFlow: sortedLinks(againstFlow).slice(0, PREVIEW_LIST_MAX),
    newProjectReferences: projects.added.map(ref),
    unusedProjectReferences: projects.removed.map(ref),
    access: access.slice(0, PREVIEW_LIST_MAX),
    sharedFiles,
    files,
  };
}

export function previewSplit(w: Workspace, step: ResolvedStep & { op: "split" }, i: number, t: number): SplitPreview {
  return {
    op: "split",
    step: i,
    target: w.ids[t]!,
    name: w.qualified[t]!,
    estimate: false,
    notices: ["Splitting is not estimated yet."],
    noticeNotes: [{ key: "splitNotEstimated" }],
    parts: step.into.map((p) => ({ name: p.name, members: [...p.members] })),
    estimated: false,
    files: [...new Set(w.files[t])],
  };
}

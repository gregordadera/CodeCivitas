/**
 * The previews of the steps on members (note, remove, rename, move), each on the working copy as the steps before left
 * it: what the model says about the member (callers, what it overrides or implements and what overrides it), and what
 * the step changes. The relation changes and notices are those of the steps on types (`proposal-preview-steps.ts`).
 */

import { normalizeEdgeKind, type Member, type MemberKind } from "./model.js";
import { plainTypeName, type ResolvedStep } from "./proposal.js";
import { memberDisplaySignature, renamedSignature, signatureRest } from "./proposal-member.js";
import { neighboursOf } from "./proposal-preview-graph.js";
import { levelChange, newCycles, Notes, sortedLinks } from "./proposal-preview-steps.js";
import {
  PREVIEW_LIST_MAX,
  type AccessNeed,
  type GroupLink,
  type MemberCaller,
  type MemberChainEntry,
  type MemberFacts,
  type MemberKin,
  type MovePreview,
  type NotePreview,
  type PreviewMember,
  type PreviewReferrer,
  type RemovePreview,
  type RenamePreview,
} from "./proposal-preview-types.js";
import type { Workspace } from "./proposal-preview-workspace.js";
import { compareStrings } from "./text.js";

/** Kin searched along `inherit` at most this deep each way, and listed at most this often. */
const KIN_DEPTH = 16;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The display signature of a member of type row t: "Issue(Shop.Order)", "InvoiceMapper(int)" for a constructor. */
function memberShown(w: Workspace, m: Member, t: number): string {
  return memberDisplaySignature(w.members.signature(m), m.name, m.kind, w.name[t]!);
}

/** What the model says about member `id` of type row t, on the working copy as the steps before left it. */
function memberFacts(w: Workspace, id: string, t: number): MemberFacts {
  const mi = w.members;
  const m = mi.byId.get(id)!;
  const signature = mi.signature(m);
  const display = memberShown(w, m, t);
  const member: PreviewMember = {
    id,
    name: m.name,
    kind: m.kind,
    access: m.access,
    signature,
    display,
    qualifiedName: `${w.qualified[t]}.${display}`,
    type: w.ids[t]!,
    typeName: w.qualified[t]!,
    lines: m.loc ?? 0,
    overloads: w.membersOf(t).filter((x) => x !== m && w.memberNow(x).name === m.name).length,
  };
  const file = m.file !== null ? w.files[t]![m.file] : undefined;
  if (file !== undefined) {
    member.file = file;
    member.line = m.start;
  }
  // Callers, per calling member.
  const per = new Map<string, MemberCaller>();
  const types = new Set<number>();
  let places = 0;
  for (const e of mi.callers(id)) {
    if (w.goneMembers.has(e.from)) continue;
    const from = mi.byId.get(e.from)!;
    const ft = w.memberRow(from);
    if (ft === undefined || w.removed[ft]) continue;
    const c = Math.max(1, e.count || 1);
    const kind = normalizeEdgeKind(e.kind);
    let r = per.get(e.from);
    if (!r) per.set(e.from, (r = { id: e.from, name: `${w.qualified[ft]}.${memberShown(w, from, ft)}`, type: w.ids[ft]!, places: 0, byKind: {}, test: w.inTest[ft] === 1 }));
    r.places += c;
    r.byKind[kind] = (r.byKind[kind] ?? 0) + c;
    places += c;
    types.add(ft);
  }
  const callers = [...per.values()].sort((a, b) => b.places - a.places || compareStrings(a.name, b.name));
  // Kin: the same signature along `inherit`, up (bases and interfaces) and down (derived types and implementations).
  const kin: MemberKin[] = [];
  const sigOf = (typeRow: number) => w.membersOf(typeRow).find((x) => w.memberNow(x).signature === signature);
  const walk = (dir: "up" | "down") => {
    const seen = new Set<number>([t]);
    let level = [t];
    for (let depth = 0; depth < KIN_DEPTH && level.length > 0; depth++) {
      const next: number[] = [];
      for (const v of level) {
        const list = dir === "up" ? neighboursOf(w.outEdges, v) : neighboursOf(w.inEdges, v);
        for (const e of list) {
          if (w.eKind[e] !== "inherit") continue;
          const u = dir === "up" ? w.eTo[e]! : w.eFrom[e]!;
          if (seen.has(u) || w.removed[u]) continue;
          seen.add(u);
          next.push(u);
          const x = sigOf(u);
          if (!x) continue;
          const iface = (dir === "up" ? w.kind[u] : w.kind[t]) === "interface";
          const how = dir === "up" ? (iface ? "implements" : "overrides") : iface ? "implementedBy" : "overriddenBy";
          kin.push({ id: x.id, name: `${w.qualified[u]}.${memberShown(w, x, u)}`, type: w.ids[u]!, how });
        }
      }
      level = next;
    }
  };
  walk("up");
  walk("down");
  kin.sort((a, b) => compareStrings(a.how, b.how) || compareStrings(a.name, b.name));
  return {
    member,
    relationsKnown: mi.relationsKnown,
    callers: callers.slice(0, PREVIEW_LIST_MAX),
    callerTotal: callers.length,
    callerPlaces: places,
    callerTypes: types.size,
    kin: kin.slice(0, PREVIEW_LIST_MAX),
    kinTotal: kin.length,
    kept: (m.notes ?? []).some((note) => note.kind === "keep"),
  };
}

/** Types (other than `except`) of the callers of a member, as referrers: their code changes with it. */
function memberReferrers(w: Workspace, facts: MemberFacts, except: number | null): { list: PreviewReferrer[]; total: number; places: number; byKind: Record<string, number> } {
  const per = new Map<string, PreviewReferrer>();
  const byKind: Record<string, number> = {};
  let places = 0;
  const mi = w.members;
  for (const e of mi.callers(facts.member.id)) {
    if (w.goneMembers.has(e.from)) continue;
    const from = mi.byId.get(e.from)!;
    const ft = w.memberRow(from);
    if (ft === undefined || w.removed[ft] || ft === except) continue;
    const c = Math.max(1, e.count || 1);
    const kind = normalizeEdgeKind(e.kind);
    let r = per.get(w.ids[ft]!);
    if (!r) per.set(w.ids[ft]!, (r = { id: w.ids[ft]!, name: w.qualified[ft]!, places: 0, byKind: {}, test: w.inTest[ft] === 1 }));
    r.places += c;
    r.byKind[kind] = (r.byKind[kind] ?? 0) + c;
    byKind[kind] = (byKind[kind] ?? 0) + c;
    places += c;
  }
  const list = [...per.values()].sort((a, b) => b.places - a.places || compareStrings(a.name, b.name));
  return { list: list.slice(0, PREVIEW_LIST_MAX), total: list.length, places, byKind };
}

/** Notices every member step shares: the limits of what the model knows, and kin. */
function memberNotices(out: Notes, facts: MemberFacts, op: "remove" | "rename" | "move" | "note"): void {
  const name = facts.member.display;
  if (!facts.relationsKnown && op !== "note") out.add("The model has no relations between members: who calls it is not known, only which types refer to its type.", "noMemberRelations");
  const up = facts.kin.filter((k) => k.how === "overrides" || k.how === "implements");
  const down = facts.kinTotal - up.length;
  if (op !== "note" && up.length > 0) out.add(`${name} overrides or implements ${up.map((k) => k.name).slice(0, 3).join(", ")} (same signature): ${op === "rename" ? "rename them together, or it no longer does" : op === "remove" ? "removing it changes which code runs, or does not build" : "it no longer does in another type"}.`, "overrides", { name, names: up.map((k) => k.name).slice(0, 3), op });
  if (op !== "note" && down > 0) out.add(`${plural(down, "type declares", "types declare")} it again with the same signature (overrides or implementations): ${op === "rename" ? "rename them together" : "they no longer override or implement it"}.`, "redeclared", { count: down, op });
}

export function previewMemberNote(w: Workspace, step: ResolvedStep & { op: "note" }, i: number, t: number): NotePreview {
  const facts = memberFacts(w, step.memberId!, t);
  const m = w.members.byId.get(step.memberId!)!;
  const exists = (m.notes ?? []).some((note) => note.kind === step.kind);
  const notes = new Notes();
  if (exists) notes.add(`${facts.member.display} already has a ${step.kind} note in the model.`, "noteExists", { name: facts.member.display, kind: step.kind });
  const p: NotePreview = {
    op: "note",
    step: i,
    target: w.ids[t]!,
    name: facts.member.qualifiedName,
    estimate: false,
    ...notes.fields(),
    kind: step.kind,
    text: step.text.replace(/\s+/g, " ").trim(),
    exists,
    member: facts,
  };
  if (facts.member.file !== undefined) {
    p.file = facts.member.file;
    p.line = facts.member.line!;
  }
  return p;
}

export function previewMemberRemove(w: Workspace, step: ResolvedStep & { op: "remove" }, i: number, t: number): RemovePreview {
  const facts = memberFacts(w, step.memberId!, t);
  const mi = w.members;
  const refs = memberReferrers(w, facts, t);
  // Estimate: private members of its type that only the removed member, or this chain, calls.
  const dead = new Set<string>([facts.member.id]);
  const chain: MemberChainEntry[] = [];
  let level = [facts.member.id];
  for (let depth = 1; level.length > 0 && depth <= 64; depth++) {
    const next: string[] = [];
    for (const id of level) {
      for (const e of mi.callees(id)) {
        const c = mi.byId.get(e.to)!;
        if (dead.has(c.id) || w.memberRow(c) !== t || c.access !== "private") continue;
        const callers = mi.callers(c.id).filter((x) => !w.goneMembers.has(x.from));
        if (callers.length === 0 || !callers.every((x) => dead.has(x.from))) continue;
        dead.add(c.id);
        next.push(c.id);
        chain.push({ id: c.id, name: `${w.qualified[t]}.${memberShown(w, c, t)}`, lines: c.loc ?? 0, depth });
      }
    }
    level = next;
  }
  w.goneMembers.add(facts.member.id);
  chain.sort((a, b) => a.depth - b.depth || compareStrings(a.name, b.name));
  const notes = new Notes();
  if (facts.callerTotal > 0) notes.add(`Still called or used by ${plural(facts.callerTotal, "member", "members")} in ${plural(facts.callerTypes, "type", "types")} (${plural(facts.callerPlaces, "place", "places")}): those uses have to go first.`, "stillCalled", { members: facts.callerTotal, types: facts.callerTypes, places: facts.callerPlaces });
  if (facts.kept) notes.add(`${facts.member.display} has a keep note: someone decided it stays.`, "keepNote", { name: facts.member.display });
  memberNotices(notes, facts, "remove");
  const files = facts.member.file !== undefined ? [facts.member.file] : [...new Set(w.files[t])].sort(compareStrings);
  return {
    op: "remove",
    step: i,
    target: w.ids[t]!,
    name: facts.member.qualifiedName,
    estimate: chain.length > 0 || facts.callerTotal > 0 || !facts.relationsKnown,
    ...notes.fields(),
    member: facts,
    removed: [],
    freedLines: facts.member.lines,
    filesDeleted: [],
    filesChanged: files,
    referrers: refs.list,
    referrerTotal: refs.total,
    referrerPlaces: refs.places,
    chain: [],
    chainTotal: 0,
    chainLines: 0,
    memberChain: chain.slice(0, PREVIEW_LIST_MAX),
    memberChainTotal: chain.length,
  };
}

/**
 * Members of type row t (other than `self`) whose name clashes with a member called `name` with `rest` as parameters:
 * the members as the steps before left them (removed, moved and renamed ones followed).
 */
function memberClashes(w: Workspace, t: number, self: string | null, name: string, rest: string, kind: MemberKind): { conflicts: string[]; overloads: string[] } {
  const conflicts: string[] = [];
  const overloads: string[] = [];
  for (const x of w.membersOf(t)) {
    const now = w.memberNow(x);
    if (x.id === self || now.name !== name) continue;
    const shown = memberDisplaySignature(now.signature, now.name, x.kind, w.name[t]!);
    // Methods of one name are overloads when the parameters differ; any other pair of one name does not build.
    if (x.kind === "method" && kind === "method" && signatureRest(now.signature, now.name) !== rest) overloads.push(shown);
    else conflicts.push(shown);
  }
  return { conflicts: conflicts.sort(compareStrings), overloads: overloads.sort(compareStrings) };
}

export function previewMemberRename(w: Workspace, step: ResolvedStep & { op: "rename" }, i: number, t: number): RenamePreview {
  const facts = memberFacts(w, step.memberId!, t);
  const m = facts.member;
  const newName = step.name.trim();
  const newSignature = renamedSignature(m.signature, m.name, newName);
  const clash = memberClashes(w, t, m.id, newName, signatureRest(m.signature, m.name), m.kind);
  if (plainTypeName(w.name[t]!) === newName) clash.conflicts.push(`${newName} (the name of its type)`);
  const refs = memberReferrers(w, facts, null);
  const notes = new Notes();
  if (clash.conflicts.length > 0) notes.add(`The name ${newName} is taken in ${plainTypeName(w.name[t]!)}: ${clash.conflicts.join(", ")}.`, "memberNameTaken", { name: newName, type: plainTypeName(w.name[t]!), names: clash.conflicts });
  if (clash.overloads.length > 0) notes.add(`${newName} becomes an overload of ${clash.overloads.join(", ")}.`, "overloadOf", { name: newName, names: clash.overloads });
  memberNotices(notes, facts, "rename");
  const shownNew = memberDisplaySignature(newSignature, newName, m.kind, w.name[t]!);
  // The steps after see it under its new name (name clashes, kin by signature).
  w.renamedMembers.set(m.id, { name: newName, signature: newSignature });
  return {
    op: "rename",
    step: i,
    target: w.ids[t]!,
    name: m.qualifiedName,
    estimate: !facts.relationsKnown,
    ...notes.fields(),
    member: facts,
    newName,
    newQualifiedName: `${w.currentQualified(t)}.${shownNew}`,
    places: refs.places,
    byKind: refs.byKind,
    referrerTotal: refs.total,
    referrers: refs.list,
    files: m.file !== undefined ? [m.file] : [...new Set(w.files[t])],
    fileRenames: [],
    conflicts: [],
    sameNameElsewhere: [],
    newSignature,
    memberConflicts: clash.conflicts,
    memberOverloads: clash.overloads,
  };
}

/**
 * A member into another type (estimate): its relations go with it. Each relation of the member between its type A and
 * another type C becomes one between the target B and C. The relations of the types follow the places of the member
 * relations (`Workspace.moveMember`, `proposal-member-shift.ts`): A–C ends when every place of it went and none came,
 * what no member makes stays, B–C begins where B had none. Counted on the state the steps before left, as the
 * comparison of before and after counts it, so several member steps that touch one another add up to what applying
 * all of them to the model gives. The type edges of the working copy take the change, so districts, projects, cycles
 * and the layering are judged as for a type, and the steps after see the member in its new type: a later move of
 * either type takes the new relations along, a later removal counts them among its referrers. The chain of a later
 * removal of a type still follows the relations of the model.
 */
export function previewMemberMove(w: Workspace, step: ResolvedStep & { op: "move" }, i: number, t: number): MovePreview {
  const facts = memberFacts(w, step.memberId!, t);
  const mi = w.members;
  const m = facts.member;
  const b = w.index.get(step.toTypeId!)!;
  const clash = memberClashes(w, b, null, m.name, signatureRest(m.signature, m.name), m.kind);
  /** The type row a member is in now: an earlier step may have moved it. */
  const typeOf = (memberId: string) => w.memberRow(mi.byId.get(memberId)!);

  // Per member relation: the pair of types before and after, for what stays behind and what crosses a border now.
  const leftBehind: string[] = [];
  const moves: { from: [number, number]; to: [number, number] }[] = [];
  for (const e of mi.callees(m.id)) {
    if (w.goneMembers.has(e.to)) continue;
    const c = typeOf(e.to);
    if (c === undefined || w.removed[c]) continue;
    if (c === t) leftBehind.push(memberShown(w, mi.byId.get(e.to)!, t));
    moves.push({ from: [t, c], to: [b, c] });
  }
  for (const e of mi.callers(m.id)) {
    if (w.goneMembers.has(e.from)) continue;
    const x = typeOf(e.from);
    if (x === undefined || w.removed[x]) continue;
    // A caller in the target type calls it in its own type afterwards: no relation between types.
    moves.push({ from: [x, t], to: [x, b] });
  }
  let districtNow = 0;
  let districtNoLonger = 0;
  let projectNow = 0;
  let projectNoLonger = 0;
  for (const { from: [a, c], to: [a2, c2] } of moves) {
    const before = [w.district(a) !== w.district(c), w.projectOf(a) !== w.projectOf(c)];
    const after = [w.district(a2) !== w.district(c2), w.projectOf(a2) !== w.projectOf(c2)];
    if (after[0] && !before[0]) districtNow++;
    if (!after[0] && before[0]) districtNoLonger++;
    if (after[1] && !before[1]) projectNow++;
    if (!after[1] && before[1]) projectNoLonger++;
  }
  // The change lies on the type edges of the working copy; the level graphs follow edge by edge.
  w.moveMember(m.id, b);
  const dFlushed = w.districts.flush();
  const pFlushed = w.projects.flush();
  const districts = levelChange(w, "district", dFlushed, districtNow, districtNoLonger);
  const projects = levelChange(w, "project", pFlushed, projectNow, projectNoLonger);
  const cycles = [...newCycles(w, "project", w.projects, w.projectName.length, pFlushed), ...newCycles(w, "district", w.districts, w.districtProject.length, dFlushed)];
  const ref = (l: GroupLink) => ({ from: l.from, to: l.to, fromLabel: l.fromLabel, toLabel: l.toLabel });
  const againstFlow = pFlushed.added
    .filter(([x, y]) => w.rank[x]! < w.rank[y]!)
    .map(([x, y, agg]) => ({ from: w.projectIdOf(x), to: w.projectIdOf(y), fromLabel: w.projectName[x]!, toLabel: w.projectName[y]!, edges: agg.edges, locations: agg.locations }));
  // Access: into another project, a member that is not public is no longer seen by callers of its old project.
  const access: AccessNeed[] = [];
  const pb = w.projectOf(b);
  if (pb !== w.projectOf(t)) {
    const users = new Set<string>();
    for (const e of mi.callers(m.id)) {
      const x = typeOf(e.from);
      if (x !== undefined && w.projectOf(x) !== pb) users.add(w.projectName[w.projectOf(x)]!);
    }
    if (users.size > 0 && (m.access !== "public" || !w.isPublic(b))) access.push({ id: m.id, name: m.qualifiedName, access: m.access, usedFrom: [...users].sort(compareStrings) });
  }
  const notes = new Notes();
  notes.add("Estimate: assumes every call follows the member into its new type.", "estimateCalls");
  const behindCount = new Set(leftBehind).size;
  if (behindCount > 0) notes.add(`It uses ${plural(behindCount, "member", "members")} of ${plainTypeName(w.name[t]!)} that ${behindCount === 1 ? "stays behind: it needs a way to reach it, or it moves" : "stay behind: it needs a way to reach them, or they move"} too.`, "leftBehind", { count: behindCount, type: plainTypeName(w.name[t]!) });
  if (clash.conflicts.length > 0) notes.add(`${plainTypeName(w.name[b]!)} already has ${clash.conflicts.join(", ")}.`, "targetAlreadyHas", { type: plainTypeName(w.name[b]!), names: clash.conflicts });
  memberNotices(notes, facts, "move");
  const files = [...new Set([...(m.file !== undefined ? [m.file] : w.files[t]!), ...w.files[b]!])].sort(compareStrings);
  const behind = [...new Set(leftBehind)].sort(compareStrings);
  return {
    op: "move",
    step: i,
    target: w.ids[t]!,
    name: m.qualifiedName,
    estimate: true,
    ...notes.fields(),
    member: facts,
    moved: [],
    fromProject: w.project[t]!,
    fromProjectName: w.projectName[w.projectOf(t)]!,
    fromNamespace: w.ns[w.root[t]!]!,
    toProject: w.project[b]!,
    toProjectName: w.projectName[pb]!,
    toNamespace: w.ns[w.root[b]!]!,
    newQualifiedName: `${w.currentQualified(b)}.${m.display}`,
    conflicts: [],
    districts,
    projects,
    newCycles: cycles,
    againstFlow: sortedLinks(againstFlow).slice(0, PREVIEW_LIST_MAX),
    newProjectReferences: projects.added.map(ref),
    unusedProjectReferences: projects.removed.map(ref),
    access,
    sharedFiles: [],
    files,
    toType: w.ids[b]!,
    toTypeName: w.currentQualified(b),
    leftBehind: behind.slice(0, PREVIEW_LIST_MAX),
    leftBehindTotal: behind.length,
    memberConflicts: clash.conflicts,
  };
}

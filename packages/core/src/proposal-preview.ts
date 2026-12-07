/**
 * Preview of a proposal (preview of the effect): the steps applied in order to a working copy of the model,
 * and what each one changes. The model passed in is never changed.
 *
 * What is a fact and what is an estimate:
 * - Facts from the model: the lines and files of a type, who refers to it and how often, names already taken, the
 *   relations between districts and projects as they are today.
 * - Estimates: everything after a step assumes that all references follow it ("estimate from the model"). The chain
 *   of a removal assumes the referring code is changed so it no longer needs the type. A move assumes that every
 *   reference to the type is updated. Each step preview says `estimate: true` where it rests on that.
 *
 * Chain of a removal: what would then be unused as well. It keeps to the reader rules, never to "fan-in 0":
 * - With the provider's analysis of use (`analyses.usage`, basis `analysis`): what the roots reach along the type
 *   relations lives. Roots are the roots of the analysis, kept code (`keep` notes), code that was not judged, and used
 *   types the type relations do not reach (their use is outside the model: top-level statements, markup). An
 *   implementation lives with its base type or interface, a nested type with its outer type. Candidates are never
 *   entered. What only tests reach afterwards `becomes: "testsOnly"`.
 * - Without it (basis `approximation`): the rules of the lens Unused, stage 1 (`unused.ts`): a type without incoming
 *   relations, not counting entry points, request handlers, start-up wiring, tests and generated code; kept code stays.
 *   Like the lens it cannot see islands (types that only use each other), and it cannot tell tests from other users.
 *
 * Levels: a district is a namespace inside a project (the district of the outermost type, as in the city); a city is a
 * project. Relations between projects count only edges that are not `uncertain`: a reference by reflection needs no
 * project reference and makes no build cycle. The direction of the layers is the dependency rank of the city
 * (`dependencyRank`, all edges, as `deriveModel` computes it): a new project dependency from a lower to a higher rank
 * runs against the flow.
 *
 * The steps of a move report what each of them makes. What all steps together change, also what dissolves or shrinks
 * and the relations against the layers, is `ProposalPreview.effect` (`proposal-effect.ts`).
 */

// The parts of the preview stand in modules of their own: the result types (`proposal-preview-types.ts`), the graphs
// (`proposal-preview-graph.ts`), the chain of a removal (`proposal-preview-chain.ts`), the base of a model
// (`proposal-preview-base.ts`), the working copy (`proposal-preview-workspace.ts`) and the steps on types and on
// members (`proposal-preview-steps.ts`, `proposal-preview-members.ts`). This module runs the steps in order.

import type { Model } from "./model.js";
import { checkProposal, type ProposalProblem } from "./proposal.js";
import { proposalEffectOf, type EffectGap, type ProposalEffect } from "./proposal-effect.js";
import { workspaceBase, type WorkspaceBase } from "./proposal-preview-base.js";
import { previewMemberMove, previewMemberNote, previewMemberRemove, previewMemberRename } from "./proposal-preview-members.js";
import { previewMove, previewNote, previewRemove, previewRename, previewSplit } from "./proposal-preview-steps.js";
import type { PreviewOptions, ProposalPreview, ProposalScope, ProposalTotals, ScopeReason, StepPreview } from "./proposal-preview-types.js";
import { Workspace } from "./proposal-preview-workspace.js";

export * from "./proposal-member.js";
export type {
  EffectCycle,
  EffectCycleKind,
  EffectCycleLevel,
  EffectGap,
  EffectFlow,
  LayerEffect,
  LayerPairChange,
  ProposalEffect,
} from "./proposal-effect.js";
export * from "./proposal-preview-types.js";
import type { LayerStyle } from "./protocol.js";
import { compareStrings } from "./text.js";

const emptyTotals = (): ProposalTotals => ({
  removedTypes: 0,
  freedLines: 0,
  chainTypes: 0,
  chainLines: 0,
  renamePlaces: 0,
  movedTypes: 0,
  newCycles: 0,
  againstFlow: 0,
  newProjectReferences: 0,
  conflicts: 0,
  stillReferenced: 0,
});

/**
 * What all steps together change, compared with the model as it is. Undefined when no step moves or removes anything:
 * a rename, a note and a split change no relation in the preview.
 */
function overallEffect(base: WorkspaceBase, w: Workspace, steps: readonly StepPreview[], layerStyle: LayerStyle): ProposalEffect | undefined {
  if (!steps.some((s) => s.op === "move" || s.op === "remove")) return undefined;
  const result = proposalEffectOf(base, w.after(), layerStyle);
  const gaps: EffectGap[] = [];
  if (steps.some((s) => s.op === "remove" && s.member)) gaps.push("removedMember");
  if (steps.some((s) => s.op === "move" && s.member && !s.member.relationsKnown)) gaps.push("memberRelations");
  if (steps.some((s) => s.op === "split")) gaps.push("split");
  // Removed types something left still refers to after the last step, and removed members that still have callers.
  let stillUsed = 0;
  for (const s of steps) {
    if (s.op !== "remove") continue;
    if (s.member) {
      if (s.member.callers.some((c) => !w.removed[w.index.get(c.type)!])) stillUsed++;
      continue;
    }
    const t = w.index.get(s.target)!;
    if (w.subtree(t).some((g) => [...w.inOf(g)].some((e) => !w.removed[w.edgeFrom(e)]))) stillUsed++;
  }
  if (stillUsed > 0) gaps.push("stillUsed");
  const effect: ProposalEffect = { ...result.effect, gaps };
  if (stillUsed > 0) effect.stillUsed = stillUsed;
  const passing = steps.some(
    (s) => s.op === "move" && (s.newCycles.some((c) => !result.stillCycle(c.level, c.members.map((x) => x.id))) || s.againstFlow.some((l) => !result.stillDepends(l.from, l.to))),
  );
  if (passing) effect.passing = true;
  return effect;
}

/**
 * Previews a proposal on a working copy of the model: each step in order, on the state the steps before left. The
 * model is not changed. With errors in the proposal there are no step previews, only the problems.
 */
export function previewProposal(model: Model, proposal: unknown, options: PreviewOptions = {}): ProposalPreview {
  const check = checkProposal(proposal, model);
  const basis = model.analyses?.usage && typeof model.analyses.usage === "object" ? "analysis" : "approximation";
  const empty: ProposalScope = { types: [], referrers: [], files: [], newFiles: [], deletedFiles: [] };
  if (!check.ok) return { valid: false, problems: check.problems, proposal: check.proposal, basis, steps: [], totals: emptyTotals(), scope: empty, assumptions: [] };

  const base = workspaceBase(model);
  const w = new Workspace(base);
  // A type whose project is missing from the model has no place in the city: nothing to preview (checkModel reports it).
  const lost = check.steps.map((s, i) => [s, i] as const).filter(([s]) => !w.index.has(s.targetId) || (s.toTypeId !== undefined && !w.index.has(s.toTypeId)));
  if (lost.length > 0) {
    const problems = [...check.problems, ...lost.map(([s, i]): ProposalProblem => ({ severity: "error", code: "unknownTarget", step: i, field: "target", message: `${s.target} belongs to a project the model does not list.` }))];
    return { valid: false, problems, proposal: check.proposal, basis, steps: [], totals: emptyTotals(), scope: empty, assumptions: [] };
  }
  const totals = emptyTotals();
  const steps: StepPreview[] = [];
  const scopeTypes = new Set<number>();
  const scopeReferrers = new Set<number>();
  const scopeFiles = new Map<string, ScopeReason>();
  const newFiles = new Set<string>();
  const deletedFiles = new Set<string>();
  const strength: Record<ScopeReason, number> = { target: 3, referrer: 2, project: 1 };
  const addFile = (path: string, why: ScopeReason) => {
    const had = scopeFiles.get(path);
    if (!had || strength[had] < strength[why]) scopeFiles.set(path, why);
  };
  const addReferrers = (group: number[]) => {
    const inGroup = new Set(group);
    for (const g of group) {
      for (const e of w.inOf(g)) {
        const f = w.edgeFrom(e);
        if (inGroup.has(f) || w.removed[f]) continue;
        scopeReferrers.add(f);
        for (const path of w.files[f]!) addFile(path, "referrer");
      }
    }
  };

  /** The types of the callers of a member and its kin: their code may change with it (generous, as for types). */
  const addMemberReferrers = (p: StepPreview, t: number) => {
    const facts = p.member!;
    if (!facts.relationsKnown) return addReferrers([t]);
    for (const e of w.members.callers(facts.member.id)) {
      if (w.goneMembers.has(e.from)) continue;
      const f = w.memberRow(w.members.byId.get(e.from)!);
      if (f === undefined || f === t || w.removed[f]) continue;
      scopeReferrers.add(f);
      for (const path of w.files[f]!) addFile(path, "referrer");
    }
    for (const k of facts.kin) {
      const f = w.index.get(k.type);
      if (f === undefined || w.removed[f]) continue;
      scopeReferrers.add(f);
      for (const path of w.files[f]!) addFile(path, "referrer");
    }
  };
  let memberSteps = 0;

  check.steps.forEach((step, i) => {
    const t = w.index.get(step.targetId)!;
    if (step.memberId !== undefined) {
      memberSteps++;
      // A step on a member: its type (not the nested ones) is in the scope; for a move, the target type too.
      scopeTypes.add(t);
      for (const path of w.files[t]!) addFile(path, "target");
      const into = step.op === "move" ? w.index.get(step.toTypeId!) : undefined;
      if (into !== undefined) {
        scopeTypes.add(into);
        for (const path of w.files[into]!) addFile(path, "target");
      }
      let p: StepPreview;
      switch (step.op) {
        case "note":
          p = previewMemberNote(w, step, i, t);
          break;
        case "remove": {
          const r = (p = previewMemberRemove(w, step, i, t));
          totals.removedMembers = (totals.removedMembers ?? 0) + 1;
          totals.freedLines += r.freedLines;
          if (r.member!.callerTotal > 0) totals.stillReferenced++;
          break;
        }
        case "rename": {
          const r = (p = previewMemberRename(w, step, i, t));
          totals.renamedMembers = (totals.renamedMembers ?? 0) + 1;
          totals.renamePlaces += r.places;
          totals.conflicts += (r.memberConflicts?.length ?? 0) > 0 ? 1 : 0;
          break;
        }
        case "move": {
          const r = (p = previewMemberMove(w, step, i, t));
          totals.movedMembers = (totals.movedMembers ?? 0) + 1;
          totals.newCycles += r.newCycles.length;
          totals.againstFlow += r.againstFlow.length;
          totals.newProjectReferences += r.projects.addedTotal;
          totals.conflicts += (r.memberConflicts?.length ?? 0) > 0 ? 1 : 0;
          for (const x of r.newProjectReferences) {
            const project = w.projectIndex.get(x.from);
            if (project !== undefined) addFile(w.projectPath[project]!, "project");
          }
          break;
        }
        case "split":
          // `checkProposal` refuses a split of a member.
          return;
      }
      if (step.op !== "note") addMemberReferrers(p, t);
      steps.push(p);
      return;
    }
    const group = w.subtree(t);
    for (const g of group) {
      scopeTypes.add(g);
      for (const path of w.files[g]!) addFile(path, "target");
    }
    switch (step.op) {
      case "note":
        steps.push(previewNote(w, step, i, t));
        break;
      case "remove": {
        addReferrers(group);
        const p = previewRemove(w, i, t);
        totals.removedTypes += p.removed.length;
        totals.freedLines += p.freedLines;
        totals.chainTypes += p.chainTotal;
        totals.chainLines += p.chainLines;
        if (p.referrerTotal > 0) totals.stillReferenced++;
        for (const f of p.filesDeleted) deletedFiles.add(f);
        steps.push(p);
        break;
      }
      case "rename": {
        addReferrers(group);
        const p = previewRename(w, step, i, t);
        totals.renamePlaces += p.places;
        totals.renameNestedPlaces = (totals.renameNestedPlaces ?? 0) + (p.nestedPlaces ?? 0);
        totals.conflicts += p.conflicts.length > 0 ? 1 : 0;
        for (const r of p.fileRenames) newFiles.add(r.to);
        steps.push(p);
        break;
      }
      case "move": {
        addReferrers(group);
        const p = previewMove(w, step, i, t);
        totals.movedTypes += p.moved.length;
        totals.movedNested = (totals.movedNested ?? 0) + Math.max(0, p.moved.length - 1);
        totals.newCycles += p.newCycles.length;
        totals.againstFlow += p.againstFlow.length;
        totals.newProjectReferences += p.projects.addedTotal;
        totals.conflicts += p.conflicts.length > 0 ? 1 : 0;
        for (const r of p.newProjectReferences) {
          const project = w.projectIndex.get(r.from);
          if (project !== undefined) addFile(w.projectPath[project]!, "project");
        }
        steps.push(p);
        break;
      }
      case "split":
        steps.push(previewSplit(w, step, i, t));
        break;
    }
  });
  // A file that a later step deletes is no longer one to create.
  for (const f of deletedFiles) newFiles.delete(f);

  const assumptions: string[] = [];
  const ops = new Set(check.steps.map((s) => s.op));
  if (ops.has("move") || ops.has("rename") || ops.has("remove")) assumptions.push("Estimate from the model: every reference follows the change.");
  const typeOps = new Set(check.steps.filter((s) => s.memberId === undefined).map((s) => s.op));
  if (memberSteps > 0) {
    assumptions.push(
      w.members.relationsKnown
        ? "Who calls a member comes from the relations between members; overrides and implementations are found by signature along the inheritance."
        : "The model has no relations between members: who calls a member is not known.",
    );
  }
  if (typeOps.has("remove")) {
    assumptions.push(
      basis === "analysis"
        ? "The chain follows the analysis of use along the type relations: roots, kept code and code that was not judged stay alive."
        : "The chain uses the approximation of the lens Unused: types without incoming relations; islands and reflection are not seen.",
    );
  }
  if (ops.has("move")) assumptions.push("Relations between projects count certain edges only; a reference by reflection needs no project reference.");
  if (check.steps.some((s) => s.memberId !== undefined && s.op === "remove")) assumptions.push("A removed member leaves unused only the private members of its type that nothing else calls.");
  if (w.unanalysedProjects > 0) assumptions.push(`${w.unanalysedProjects} ${w.unanalysedProjects === 1 ? "project was" : "projects were"} not analysed: their uses are missing.`);
  if (ops.has("split")) assumptions.push("Splitting is not estimated yet.");
  const effect = overallEffect(base, w, steps, options.layerStyle ?? "auto");
  if (effect && (effect.layers || effect.flow.length > 0)) assumptions.push("Before and after compares with the layering and the order of the layers as they are today.");
  if (effect?.layers?.assumed) assumptions.push("The model carries no layer rules: a moved type is assumed to take the layer of its new neighbours.");

  const byName = (a: number, b: number) => compareStrings(w.ids[a]!, w.ids[b]!);
  for (const t of scopeTypes) scopeReferrers.delete(t);
  return {
    valid: true,
    problems: check.problems,
    proposal: check.proposal,
    basis: w.chain.basis,
    steps,
    totals,
    scope: {
      types: [...scopeTypes].sort(byName).map((i) => w.ids[i]!),
      referrers: [...scopeReferrers].sort(byName).map((i) => w.ids[i]!),
      files: [...scopeFiles].map(([path, why]) => ({ path, why })).sort((a, b) => compareStrings(a.path, b.path)),
      newFiles: [...newFiles].sort(compareStrings),
      deletedFiles: [...deletedFiles].sort(compareStrings),
    },
    assumptions,
    ...(effect ? { effect } : {}),
  };
}

/** Convenience for the acceptance: is a changed file inside the scope of a proposal? */
export function inProposalScope(scope: ProposalScope, path: string): boolean {
  return scope.files.some((f) => f.path === path) || scope.newFiles.includes(path);
}

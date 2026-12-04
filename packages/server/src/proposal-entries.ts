/**
 * Proposals as the window lists them: what the store keeps, without what only the server needs (the scope of
 * the acceptance, the order text, the snapshot). The preview per step goes as it is (its lists hold at most
 * `PREVIEW_LIST_MAX` entries), so the window words it with `proposalStepSentence` and keeps facts and estimates apart.
 * What all steps together change (`ProposalPreview.effect`) goes with the last step (`StepPreview.overall`).
 */

import {
  proposalProblemText,
  proposalSummary,
  type Model,
  type ProposalEntry,
  type ProposalPreview,
  type StepPreview,
} from "@codecivitas/core";
import { sameAnalysis, type StoredProposal } from "./proposals.js";

function stepsWithEffect(preview: ProposalPreview): StepPreview[] {
  const effect = preview.effect;
  if (!effect || preview.steps.length === 0) return preview.steps;
  return preview.steps.map((s, i) => (i === preview.steps.length - 1 ? { ...s, overall: effect } : s));
}

/**
 * One proposal for the window; `model` is the one shown now (null before a model), for `current`; `placing` tells
 * whether the server still lays out the city after its steps (`ProposalStore.isPlacing`).
 */
export function proposalEntry(p: StoredProposal, model: Model | null, placing = false): ProposalEntry {
  const entry: ProposalEntry = {
    id: p.id,
    title: p.proposal.title,
    origin: p.proposal.origin,
    state: p.state,
    createdAt: p.createdAt,
    changedAt: p.changedAt,
    steps: p.proposal.steps,
    preview: stepsWithEffect(p.preview),
    summary: proposalSummary(p.preview),
    assumptions: p.preview.assumptions,
    basis: p.preview.basis,
    warnings: p.preview.problems.filter((x) => x.severity === "warning").map(proposalProblemText),
    warningNotes: p.preview.problems.filter((x) => x.severity === "warning").map((x) => ({ ...(x.step !== undefined ? { step: x.step } : {}), ...(x.note ? { note: x.note } : {}) })),
    // A draft that no longer fits counts as current once it was previewed again on this analysis.
    current: model !== null && (sameAnalysis(p.previewOf, model) || (p.staleOf !== undefined && sameAnalysis(p.staleOf, model))),
  };
  if (p.proposal.reason) entry.reason = p.proposal.reason;
  if (p.agent) entry.agent = p.agent;
  if (p.stale && p.stale.length > 0) {
    entry.stale = p.stale.map(proposalProblemText);
    entry.staleProblems = p.stale.map((x) => ({ code: x.code, ...(x.step !== undefined ? { step: x.step } : {}) }));
  }
  if (p.order) entry.order = { at: p.order.at, read: p.order.readAt !== undefined, sent: p.order.sent };
  if (p.acceptance) entry.acceptance = { at: p.acceptance.at, verdict: p.acceptance.verdict, sentences: p.acceptance.sentences, ...(p.acceptance.sentenceNotes ? { notes: p.acceptance.sentenceNotes } : {}) };
  if (p.preview.ground) entry.ground = p.preview.ground;
  if (placing) entry.placing = true;
  return entry;
}

/** All proposals of a solution for the window, newest first. */
export function proposalEntries(list: readonly StoredProposal[], model: Model | null, placing: (id: number) => boolean = () => false): ProposalEntry[] {
  return list.map((p) => proposalEntry(p, model, placing(p.id))).sort((a, b) => b.id - a.id);
}

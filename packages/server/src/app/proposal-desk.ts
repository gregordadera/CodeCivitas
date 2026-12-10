/**
 * Proposals: the agent's `codecivitas_propose`, the window's requests about proposals, what `look` says of them,
 * and the acceptance of open orders against each new analysis (a moment after its load, or when `look` asks).
 */

import {
  PROPOSAL_SCHEMA,
  proposalProblemText,
  proposalStepSentence,
  proposalSummary,
  type Model,
  type ModelComparison,
  type TypeHint,
  type ServerMessage,
} from "@codecivitas/core";
import type { ViewHub, ProposalMessage } from "../hub.js";
import { ProposalError, type StoredProposal } from "../proposals.js";
import { proposalLook } from "../proposal-look.js";
import { followAcceptanceHints, goneLots } from "../acceptance-plan.js";
import { ACCEPT_DELAY_MS } from "./common.js";
import type { ServerOptions } from "./options.js";
import type { ServerHost } from "./host.js";

/** What this part reads and calls of the server and its other parts (`host.ts`). */
export type ProposalDeskHost = Pick<
  ServerHost,
  | "analysisNo"
  | "changesSettled"
  | "closed"
  | "keepPlan"
  | "lastAcceptance"
  | "live"
  | "loadedFile"
  | "modelChanges"
  | "modelChangesFrom"
  | "modelChangesNo"
  | "pendingComparison"
  | "planFor"
  | "relayout"
>;

export class ProposalDesk {
  constructor(private readonly host: ProposalDeskHost, private readonly hub: ViewHub, private readonly options: ServerOptions) {}

  /**
   * Orders made from the model now shown, by snapshot key. With the next analysis this model is the previous
   * one, which is compared with the new one anyway: the acceptance of these orders takes that comparison and the model
   * in memory instead of reading the snapshot and comparing again. Only the model now shown is held, never older ones.
   */
  orderedFrom: { model: Model; keys: Set<string> } | null = null;
  /** The acceptance still to be made for the analysis now shown (`ACCEPT_DELAY_MS` after its load, or when look asks). */
  private pendingAcceptance: {
    no: number;
    model: Model;
    previous: Model | null;
    keys: Set<string>;
    only: ((p: StoredProposal) => boolean) | undefined;
    timer: NodeJS.Timeout | null;
  } | null = null;
  /** The acceptance running now. */
  private acceptanceRun: Promise<void> | null = null;

  // --- proposals ------------------------------------------------------------------------------------

  /** The acceptance of the analysis now shown, a moment after its load; nothing when no order waits. */
  scheduleAcceptance(model: Model, previous: Model | null, keys: Set<string>, only: ((p: StoredProposal) => boolean) | undefined): void {
    this.dropAcceptance();
    if (!this.hub.proposals?.hasPendingOrders(only)) return;
    const pending: NonNullable<typeof this.pendingAcceptance> = { no: this.host.analysisNo, model, previous, keys, only, timer: null };
    this.pendingAcceptance = pending;
    // As for the comparison: every wait starts in a fresh turn, and the time left is measured.
    const at = performance.now() + ACCEPT_DELAY_MS;
    const arm = (): void => {
      if (this.pendingAcceptance !== pending) return;
      const left = at - performance.now();
      if (left <= 5) return void this.runAcceptance();
      pending.timer = setTimeout(() => setImmediate(arm), left);
      pending.timer.unref();
    };
    setImmediate(arm);
  }

  dropAcceptance(): void {
    if (this.pendingAcceptance?.timer) clearTimeout(this.pendingAcceptance.timer);
    this.pendingAcceptance = null;
  }

  /**
   * Judges the open orders against the analysis now shown (`ProposalStore.accept`). Orders made from the previous
   * analysis take the comparison made of the two (made now if it still waits) and the previous model in memory;
   * the others read their snapshot. The windows hear the result.
   */
  private runAcceptance(): Promise<void> {
    const p = this.pendingAcceptance;
    this.dropAcceptance();
    const proposals = this.hub.proposals;
    if (!p || !proposals || this.host.loadedFile?.store.model !== p.model) return this.acceptanceRun ?? Promise.resolve();
    const reuse = p.previous !== null && p.keys.size > 0;
    // The comparison of the two analyses: one that still waits starts now; one in a worker is waited for.
    const compared = reuse && this.host.pendingComparison ? this.host.changesSettled() : Promise.resolve(reuse ? this.host.modelChanges : null);
    const run = compared
      .then((changes) => {
        // A newer analysis came meanwhile: its own acceptance judges the orders.
        if (this.host.loadedFile?.store.model !== p.model) return null;
        // Only a comparison of the previous analysis itself (not of the one before it) stands for these orders.
        const comparison: ModelComparison | undefined = changes && this.host.modelChangesNo === p.no && p.previous !== null && this.host.modelChangesFrom?.deref() === p.previous ? changes.comparison : undefined;
        const known = reuse ? { keys: p.keys, before: p.previous!, ...(comparison ? { comparison } : {}) } : undefined;
        const start = performance.now();
        return proposals.accept(p.model, { ...(p.only ? { only: p.only } : {}), ...(known ? { known } : {}) }).then((r) => ({ r, ms: performance.now() - start }));
      })
      .then(
        (done) => {
          if (!done) return;
          const { r, ms } = done;
          if (r.runs.length > 0 || r.missing.length > 0) this.host.lastAcceptance = { ms, judged: r.runs.length, reused: r.reused.length, missing: r.missing.length };
          if (r.runs.length > 0) {
            this.options.log?.(`accepted ${r.runs.length} proposal ${r.runs.length === 1 ? "order" : "orders"} in ${Math.round(ms)} ms${r.reused.length > 0 ? " (comparison of the previous analysis reused)" : ""}`);
            this.hub.broadcastProposals();
            this.followAcceptance(r.runs.flatMap((x) => x.proposal.acceptance?.hints ?? []), p.no);
          }
          if (r.missing.length > 0) this.options.log?.(`no snapshot for the proposal orders ${r.missing.join(", ")}: they cannot be accepted`);
        },
        (e: unknown) => this.options.log?.(`the acceptance of the proposals failed: ${(e as Error).message}`),
      );
    const settled: Promise<void> = run.finally(() => {
      if (this.acceptanceRun === settled) this.acceptanceRun = null;
    });
    this.acceptanceRun = settled;
    return settled;
  }

  /**
   * The city plan follows the pairs an acceptance took from the plan of a proposal (`acceptance-plan.ts`):
   * the new type takes the lot of the old one back, and the city is laid out again. Only for the analysis now shown,
   * with the comparison of the two analyses that saw the old type go.
   */
  private followAcceptance(hints: TypeHint[], no: number): void {
    const loaded = this.host.loadedFile;
    const changes = this.host.modelChanges;
    if (this.host.closed || hints.length === 0 || !loaded || !changes || this.host.modelChangesNo !== no || this.host.analysisNo !== no) return;
    const plan = this.host.planFor(loaded.path);
    if (!plan) return;
    const r = followAcceptanceHints(plan, hints, goneLots(changes.city), new Set(changes.comparison.types.added.map((t) => t.id)));
    if (r.moved.length === 0) return;
    this.host.keepPlan(loaded.path, r.plan);
    this.options.log?.(`${r.moved.length} ${r.moved.length === 1 ? "type takes" : "types take"} the lot of the old type back, by the plan of the acceptance`);
    this.host.relayout();
  }

  /** Waits for the acceptance of the analysis now shown, and starts it at once if it still waits (look, tests). */
  async acceptanceSettled(): Promise<void> {
    if (this.pendingAcceptance) await this.runAcceptance();
    else if (this.acceptanceRun) await this.acceptanceRun;
  }

  /** Proposal orders of the user that no agent has read yet; every tool result names their number. */
  get unreadProposalOrders(): number {
    return this.hub.proposals?.unreadOrders() ?? 0;
  }

  /**
   * A proposal of the agent (`codecivitas_propose`): checked, previewed and kept as a draft that the user sees in the
   * window. Never an order: only the user orders, by a click in the window. `ok` false: the proposal was refused.
   */
  propose(input: { title?: unknown; reason?: unknown; steps?: unknown }): { text: string; ok: boolean } {
    const store = this.hub.modelStore;
    if (!store) return { text: "No model loaded yet.", ok: false };
    const proposals = this.hub.proposals;
    if (!proposals) return { text: "Open a solution first: proposals belong to it.", ok: false };
    const value: Record<string, unknown> = { schema: PROPOSAL_SCHEMA, title: input.title, steps: input.steps };
    if (typeof input.reason === "string" && input.reason.trim() !== "") value.reason = input.reason;
    let stored: StoredProposal;
    try {
      const made = proposals.create(value, store.model, { by: "agent", agent: this.hub.agent });
      if (made.replaced !== undefined) this.host.live.proposalChanged(made.replaced, true);
      stored = made;
    } catch (e) {
      if (e instanceof ProposalError) return { text: e.message, ok: false };
      throw e;
    }
    this.hub.broadcastProposals();
    const preview = stored.preview;
    const lines = [`Proposal ${stored.id}: ${proposalSummary(preview)}`];
    preview.steps.forEach((s, i) => lines.push(`${i + 1}. ${proposalStepSentence(s)}`));
    const warnings = preview.problems.filter((w) => w.severity === "warning");
    if (warnings.length > 0) lines.push(`Worth knowing: ${warnings.slice(0, 5).map(proposalProblemText).join(" ")}${warnings.length > 5 ? ` And ${warnings.length - 5} more.` : ""}`);
    if (preview.assumptions.length > 0) lines.push(preview.assumptions.join(" "));
    lines.push("The user decides in the window whether to order it.");
    return { text: lines.join("\n"), ok: true };
  }

  /**
   * Answers the window about proposals: a draft of the user, the order (the user's click), withdraw, remove,
   * preview again. The window that asked gets the list with its requestId, the others the list; a refusal is `error`
   * with the requestId and `bad-proposal`.
   */
  async proposalRequest(message: ProposalMessage, reply: (m: ServerMessage) => void, viewId: string): Promise<void> {
    const requestId = String(message.requestId);
    const fail = (text: string, code = "bad-proposal") => reply({ type: "error", requestId, code, message: text });
    const proposals = this.hub.proposals;
    if (!proposals) return fail("Open a solution to make proposals.", "no-solution");
    const store = this.hub.modelStore;
    try {
      switch (message.type) {
        case "proposal.create": {
          if (!store) return fail("No model is loaded yet", "no-model");
          const input = (typeof message.proposal === "object" && message.proposal !== null ? message.proposal : {}) as unknown as Record<string, unknown>;
          const stored = proposals.create({ ...input, schema: PROPOSAL_SCHEMA }, store.model, { by: "user" });
          if (stored.replaced !== undefined) this.host.live.proposalChanged(stored.replaced, true);
          return this.hub.answerProposals(viewId, requestId, stored.id);
        }
        case "proposal.order": {
          if (!store) return fail("No model is loaded yet", "no-model");
          const id = Number(message.id);
          const wasDraft = proposals.get(id)?.state === "draft";
          const model = store.model;
          const stored = await proposals.order(id, model);
          // A new order from the model now shown: after the next analysis the comparison of the two serves its acceptance.
          if (wasDraft && stored.order && this.host.loadedFile?.store.model === model) {
            if (this.orderedFrom?.model !== model) this.orderedFrom = { model, keys: new Set() };
            this.orderedFrom.keys.add(stored.order.snapshot);
          }
          return this.hub.answerProposals(viewId, requestId, id);
        }
        case "proposal.withdraw": {
          const id = Number(message.id);
          if (!proposals.withdraw(id)) return fail(`Proposal ${id} is not open: only a draft or an order before its acceptance can be withdrawn.`);
          this.host.live.proposalChanged(id, false);
          return this.hub.answerProposals(viewId, requestId, id);
        }
        case "proposal.remove": {
          const id = Number(message.id);
          if (!proposals.remove(id)) return fail(`There is no proposal ${id}.`);
          this.host.live.proposalChanged(id, true);
          return this.hub.answerProposals(viewId, requestId, id);
        }
        case "proposal.refresh": {
          if (!store) return fail("No model is loaded yet", "no-model");
          proposals.refresh(store.model);
          return this.hub.answerProposals(viewId, requestId);
        }
      }
    } catch (e) {
      if (e instanceof ProposalError) return fail(e.message);
      throw e;
    }
  }

  /** What `look` says about proposals: open orders in full the first time (they count as read then), drafts, the last acceptance. */
  proposalLines(): string[] {
    const proposals = this.hub.proposals;
    if (!proposals) return [];
    const r = proposalLook(proposals.list(), { agent: this.hub.agent });
    if (r.delivered.length > 0 && proposals.markRead(r.delivered)) this.hub.broadcastProposals();
    return r.lines;
  }
}

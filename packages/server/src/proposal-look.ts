/**
 * What `look` says about proposals, short: open orders (in full the first time, so the agent can carry
 * them out; then one line), the drafts that wait for the user, what the open ones would change before and after
 * (cycles, relations against the layers), and the result of the last acceptance. Pure; the caller marks the delivered
 * orders as read (`ProposalStore.markRead`).
 */

import { plainLine, proposalEffectLines } from "@codecivitas/core";
import type { StoredProposal } from "./proposals.js";

/** Drafts named before "and n more". */
const DRAFTS_SHOWN = 5;
/** Sentences of an acceptance given in `look`. */
const ACCEPTANCE_SENTENCES = 4;

export interface ProposalLook {
  lines: string[];
  /** Orders whose full text these lines carry for the first time: mark them read. */
  delivered: number[];
}

/** Open proposals whose comparison of before and after `look` gives. */
const EFFECT_PROPOSALS = 3;

/** "Proposal 4 "Move tax", before and after (estimate): The cycle between … dissolves. …" */
function effectLine(p: StoredProposal): string {
  return `Proposal ${p.id} ${title(p)}, before and after all its steps (an estimate: every reference follows): ${proposalEffectLines(p.preview.effect!, p.preview.steps).join(" ")}`;
}

/** Proposals whose buildings that make room `look` names, and buildings named per proposal. */
const ROOM_PROPOSALS = 3;
const ROOM_NAMED = 4;

/** "Proposal 4 "Move tax": its building is an estimate: in Sample.Tax, RateTable (6 m) and 2 more make room." */
function roomLine(p: StoredProposal): string {
  const ground = p.preview.ground!;
  const room = ground.room ?? [];
  const total = ground.roomTotal ?? room.length;
  const byDistrict = new Map<string, string[]>();
  for (const b of room.slice(0, ROOM_NAMED)) {
    const where = b.district.slice(b.district.indexOf("|") + 1) || b.district;
    byDistrict.set(where, [...(byDistrict.get(where) ?? []), `${b.name} (${b.distance < 10 ? b.distance.toFixed(1).replace(/\.0$/, "") : Math.round(b.distance)} m)`]);
  }
  const named = [...byDistrict].map(([where, names]) => `in ${where} ${names.join(", ")}`).join("; ");
  const more = total - Math.min(room.length, ROOM_NAMED);
  return `Proposal ${p.id} ${title(p)}: no free lot where its buildings go, so ${total === 1 ? "one building makes" : `${total} buildings make`} room after the steps (an estimate): ${named}${more > 0 ? ` and ${more} more` : ""}.`;
}

const title = (p: StoredProposal) => `"${plainLine(p.proposal.title, 80)}"`;
const steps = (p: StoredProposal) => `${p.proposal.steps.length} ${p.proposal.steps.length === 1 ? "step" : "steps"}`;

/**
 * The lines of `look`. `full` gives the text of every open order again, not only of those not read yet. `agent` is
 * the name of the agent that asks, for the drafts it suggested.
 */
export function proposalLook(list: readonly StoredProposal[], options: { full?: boolean; agent?: string | null } = {}): ProposalLook {
  const lines: string[] = [];
  const delivered: number[] = [];

  const pending = list.filter((p) => (p.state === "ordered" || p.state === "deviates") && p.order);
  if (pending.length > 0) {
    lines.push(
      `Proposal orders from the user (${pending.length}). Carry them out on a separate branch or worktree; CodeCivitas checks each against the next analysis by itself.`,
    );
    for (const p of pending) {
      const order = p.order!;
      if (p.state === "deviates" && p.acceptance) {
        const deviations = p.acceptance.steps.filter((s) => s.outcome === "deviates").map((s) => s.sentence);
        lines.push(`Proposal ${p.id} ${title(p)} deviates from the plan in the last analysis: ${deviations.slice(0, 3).join(" ")}${deviations.length > 3 ? ` And ${deviations.length - 3} more.` : ""}`);
      }
      if (!order.readAt || options.full) {
        lines.push(order.text);
        if (!order.readAt) delivered.push(p.id);
      } else if (p.state === "ordered") {
        lines.push(`Proposal ${p.id} ${title(p)} (${steps(p)}): read, waiting for the next analysis.`);
      }
    }
  }

  const drafts = list.filter((p) => p.state === "draft");
  if (drafts.length > 0) {
    const named = drafts.slice(0, DRAFTS_SHOWN).map((p) => {
      const who = p.proposal.origin === "user" ? "from the user" : `suggested by ${p.agent ?? "an agent"}`;
      const mine = p.proposal.origin === "agent" && options.agent && p.agent === options.agent ? ", yours" : "";
      return `${p.id} ${title(p)} (${steps(p)}, ${who}${mine}${p.stale ? ", no longer fits the model" : ""})`;
    });
    const more = drafts.length - named.length;
    lines.push(`Proposals not ordered yet (${drafts.length}): ${named.join("; ")}${more > 0 ? `; and ${more} more` : ""}. Only the user orders them.`);
  }

  // What the open proposals would change: cycles and relations against the layers, newest first. A draft that no
  // longer fits keeps an old preview, which says nothing about the code now.
  const compared = list.filter((p) => (p.state === "draft" || p.state === "ordered" || p.state === "deviates") && !p.stale && p.preview.effect).sort((a, b) => b.id - a.id);
  for (const p of compared.slice(0, EFFECT_PROPOSALS)) lines.push(effectLine(p));
  if (compared.length > EFFECT_PROPOSALS) lines.push(`${compared.length - EFFECT_PROPOSALS} older proposals have a comparison of before and after too; the window shows it.`);

  // Where buildings of a target district make room for a proposal's buildings: which ones.
  const making = list.filter((p) => (p.state === "draft" || p.state === "ordered" || p.state === "deviates") && (p.preview.ground?.roomTotal ?? 0) > 0);
  for (const p of making.slice(0, ROOM_PROPOSALS)) lines.push(roomLine(p));
  if (making.length > ROOM_PROPOSALS) lines.push(`${making.length - ROOM_PROPOSALS} more proposals move buildings that make room; the window shows them.`);

  const last = list
    .filter((p) => p.acceptance && p.state !== "withdrawn")
    .sort((a, b) => (a.acceptance!.at < b.acceptance!.at ? 1 : a.acceptance!.at > b.acceptance!.at ? -1 : b.id - a.id))[0];
  if (last) lines.push(`Last acceptance, proposal ${last.id} ${title(last)}: ${last.acceptance!.sentences.slice(0, ACCEPTANCE_SENTENCES).join(" ")}`);

  return { lines, delivered };
}

/**
 * Proposals from the card: the draft, the steps with what the model says and the preview estimates, the actions; and
 * the pins of the to-do list over the buildings.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { NodeKind, type ProposalEntry } from "@codecivitas/core";
import { checkBlock } from "../../ui/live-blocks.js";
import { FloorProposals } from "../../ui/floor-proposals.js";
import type { BuildDrag } from "../build-drag.js";
import { button, h } from "../../ui/dom.js";
import { TODO_COLORS, todoPins } from "../todos.js";
import { roomLine, type RoomLine } from "../proposal-city.js";
import { ProposalGhosts } from "../proposal-ghosts.js";
import {
  cardProposal,
  moveChoices,
  projectOf,
  proposalRows,
  stepLines,
  type CardOp,
  type CrossingOffer,
  type ProposalAction,
  type ProposalRow,
} from "../proposals.js";
import { localeVersion } from "../../i18n/i18n.js";
import { pinLetter, w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupProposals(ctx: WindowContext): void {
  const { doc, canvas, renderer, app, city, go, say, selectMembers, copySentence } = ctx;
  share(ctx, {
    get proposalDraft() { return proposalDraft; },
    set proposalDraft(value) { proposalDraft = value; },
    get proposalFocus() { return proposalFocus; },
    set proposalFocus(value) { proposalFocus = value; },
    get ghosts() { return ghosts; },
    get proposalsKeyOf() { return proposalsKeyOf; },
    get frameProposal() { return frameProposal; },
    get floorProposals() { return floorProposals; },
    get openProposal() { return openProposal; },
    get closeProposal() { return closeProposal; },
    get proposalButtons() { return proposalButtons; },
    get showBuildings() { return showBuildings; },
    get proposalCheck() { return proposalCheck; },
    get proposalSection() { return proposalSection; },
    get proposalForm() { return proposalForm; },
    get crossing() { return crossing; },
    set crossing(value) { crossing = value; },
    get buildDrag() { return buildDrag; },
    set buildDrag(value) { buildDrag = value; },
    get pinKey() { return pinKey; },
    set pinKey(value) { pinKey = value; },
    get renderPins() { return renderPins; },
  });

  // --- proposals: drafts from the card, the user orders, the agent builds, the server accepts ---

  /** The proposal being written in the card: the new name, or the namespace and project to move to. */
  let proposalDraft: { target: string; op: CardOp; value: string; project: string } | null = null;
  let proposalFocus = false;
  /** Ghost buildings: the city shows the proposal the card shows in full; a click on another one picks it. */
  const ghosts = new ProposalGhosts(app, renderer);
  const proposalsKeyOf = (id: string | undefined) =>
    id === undefined ? "" : JSON.stringify([ghosts.at(id).map((p) => [p.id, p.state, p.changedAt, p.current]), proposalDraft?.target === id ? proposalDraft.op : null, ghosts.key()]);
  /**
   * The user picked a proposal: the camera frames where it starts and where it ends together, beside the card.
   * Nothing moves by itself: only this click flies. An opened building stays as it is: its floors are the
   * picture. False when the plan shows nothing to frame.
   */
  const frameProposal = (): boolean => {
    if (app.floors && !app.mapView) return true;
    const nodes = ghosts.frameNodes();
    if (nodes.length === 0) return false;
    app.frameNodes(nodes);
    return true;
  };
  /** Proposals on the floor being read (members as targets): a section of the card with its own draft. */
  const floorProposals = new FloorProposals(doc, app, () => ctx.renderCard());
  const openProposal = (target: string, op: CardOp, name: string) => {
    const same = proposalDraft?.target === target && proposalDraft.op === op;
    proposalDraft = same ? proposalDraft : { target, op, value: op === "rename" ? name : "", project: "" };
    ctx.noteDraft = null;
    ctx.todoDraft = null;
    proposalFocus = true;
    ctx.cardKey = "";
    ctx.renderCard();
  };
  const closeProposal = () => {
    proposalDraft = null;
    ctx.cardKey = "";
    ctx.renderCard();
  };
  const proposalActionWords = (a: ProposalAction): [string, string] => {
    switch (a) {
      case "order":
        return [w("pOrder"), app.agent ? w("pOrderHint", { agent: app.agent }) : w("pOrderHintYours")];
      case "again":
        return [w("pAgain"), w("pAgainHint")];
      case "withdraw":
        return [w("pWithdraw"), w("pWithdrawHint")];
      case "refresh":
        return [w("pRefresh"), w("pRefreshHint")];
      case "remove":
        return [w("pClear"), w("pClearHint")];
    }
  };
  const runProposalAction = (a: ProposalAction, p: ProposalEntry) => {
    switch (a) {
      case "order":
      case "again":
        app.proposals.order(p.id);
        return void copySentence(a === "order" ? w("ordered") : w("sentAgain"));
      case "withdraw":
        return app.proposals.withdraw(p.id);
      case "refresh":
        return app.proposals.refresh();
      case "remove":
        return app.proposals.remove(p.id);
    }
  };
  const proposalButtons = (row: ProposalRow): HTMLElement => {
    const acts = h(doc, "div", { cls: "actions" });
    for (const a of row.actions) {
      const [word, title] = proposalActionWords(a);
      acts.append(button(doc, word, () => runProposalAction(a, row.entry), { cls: a === "order" ? "primary" : "", title }));
    }
    return acts;
  };
  /** Selects and frames buildings named by a check or a review. */
  const showBuildings = (ids: string[]) => {
    const nodes = ids.map((id) => app.indexOf(id)).filter((v): v is number => v !== undefined);
    if (nodes.length === 1) app.select(nodes[0]!, { fly: true });
    else if (nodes.length > 1) selectMembers(nodes);
  };
  /** "Check with AICB" of a proposal and what it answered. */
  const proposalCheck = (row: ProposalRow): HTMLElement | null => checkBlock(doc, app.live, row.entry.id, row.entry.state === "draft" || row.entry.state === "ordered" || row.entry.state === "deviates", showBuildings);
  /**
   * The buildings of a full district that make room for a proposal (an estimate of the layout after the steps): how
   * many, and the first by name with how far they move; a name looks at the building and keeps the selection, so the
   * city goes on showing the proposal.
   */
  const roomBlock = (room: RoomLine): HTMLElement => {
    const box = h(doc, "div", { cls: "pestimates proom", attrs: { role: "group", "aria-label": w("makeRoom") } }, h(doc, "span", { cls: "plabel", text: room.text }));
    const names = h(doc, "div", { cls: "room-names" });
    room.named.forEach((b, k) => {
      const i = app.indexOf(b.id);
      const label = `${b.name} ${b.distance}`;
      names.append(i !== undefined ? button(doc, label, () => app.lookAt(i), { cls: "link", title: w("roomMove", { name: b.name, distance: b.distance }) }) : h(doc, "span", { text: label }));
      if (k < room.named.length - 1) names.append(doc.createTextNode(", "));
    });
    // "A 6 m, B 4 m und 1 weiteres": no comma before "und", as in the line of the panel Agent.
    if (room.more > 0) names.append(doc.createTextNode(` ${w("andMore", { count: room.more })}`));
    box.append(names);
    return box;
  };
  /** One proposal in full: its steps with what the model says and what the preview estimates, apart. */
  const proposalDetail = (row: ProposalRow): HTMLElement => {
    const p = row.entry;
    const box = h(doc, "div", { cls: `proposal ${p.origin}` });
    box.append(h(doc, "div", { cls: "ptitle" }, h(doc, "b", { text: row.title }), h(doc, "span", { cls: "muted", text: ` · ${row.state}` })));
    if (p.reason) box.append(h(doc, "div", { cls: p.origin === "agent" ? "pwhy agent" : "pwhy", text: w("quoted", { text: p.reason }) }));
    p.preview.forEach((s, k) => {
      const lines = stepLines(s);
      if (p.preview.length > 1) box.append(h(doc, "div", { cls: "pstep", text: w("step", { n: k + 1, sentence: lines.sentence }) }));
      if (lines.facts.length > 0) {
        const facts = h(doc, "div", { cls: "pfacts", attrs: { role: "group", "aria-label": w("fromModel") } }, h(doc, "span", { cls: "plabel", text: w("fromModel") }));
        for (const f of lines.facts) facts.append(h(doc, "div", { text: f }));
        box.append(facts);
      }
      if (lines.estimates.length > 0) {
        const est = h(doc, "div", { cls: "pestimates", attrs: { role: "group", "aria-label": w("estimate") } }, h(doc, "span", { cls: "plabel", text: w("estimateLong") }));
        for (const e of lines.estimates) est.append(h(doc, "div", { text: e }));
        box.append(est);
      }
      for (const n of lines.notices) box.append(h(doc, "div", { cls: "note", text: n }));
    });
    const room = roomLine(p);
    if (room) box.append(roomBlock(room));
    for (const text of row.warnings) box.append(h(doc, "div", { cls: "note", text }));
    for (const x of row.stale) box.append(h(doc, "div", { cls: "note warn", text: w("staleFit", { what: x }) }));
    if (!p.current && p.state === "draft") box.append(h(doc, "div", { cls: "note", text: w("earlierPreview") }));
    if (row.acceptance.length > 0) {
      const acc = h(doc, "div", { cls: `pacceptance ${p.acceptance?.verdict ?? ""}`, attrs: { role: "group", "aria-label": w("acceptance") } }, h(doc, "span", { cls: "plabel", text: w("acceptanceLong") }));
      for (const a of row.acceptance) acc.append(h(doc, "div", { text: a }));
      box.append(acc);
    }
    box.append(proposalButtons(row));
    const check = proposalCheck(row);
    if (check) box.append(check);
    return box;
  };
  /**
   * The open proposals on a building: one in full (the one the user picked, else the newest), which is the one the
   * city shows; the others in one line each, a click picks one.
   */
  const proposalSection = (target: string): HTMLElement | null => {
    const open = ghosts.at(target);
    if (open.length === 0) return null;
    const rows = open.map((p) => proposalRows([p], app.agent)[0]!);
    const box = h(doc, "div", { cls: "proposals" }, h(doc, "h3", { text: rows.length === 1 ? w("proposal") : w("proposals", { count: rows.length }) }));
    rows.forEach((r, k) => {
      if (k === 0) {
        box.append(proposalDetail(r));
        // How to read what the city shows of it: the forms in words.
        const caption = ghosts.caption;
        if (caption) box.append(h(doc, "div", { cls: "note plan-caption", text: caption }));
      } else {
        box.append(button(doc, `${r.title} · ${r.state}`, () => {
          ghosts.pick(r.entry.id);
          ctx.renderCard();
          frameProposal();
        }, { cls: `link noteline ${r.entry.origin === "agent" ? "order" : ""}`, title: w("proposalShow") }));
      }
    });
    return box;
  };
  /** The form of a proposal from the card: remove asks once, rename takes a name, move a namespace (and a project). */
  const proposalForm = (i: number, name: string): HTMLElement => {
    const draft = proposalDraft!;
    const c = city()!;
    const box = h(doc, "div", { cls: "noteform proposalform" });
    const titles: Record<CardOp, string> = { remove: w("pRemoveTitle", { name }), rename: w("pRenameTitle", { name }), move: w("pMoveTitle", { name }) };
    box.append(h(doc, "h3", { text: titles[draft.op] }));
    const make = button(doc, w("makeDraft"), () => {
      const input = cardProposal(draft.op, draft.target, name, draft.value, draft.project || undefined);
      if (!input) return say(w("nameFirst"));
      app.proposals.create(input);
      closeProposal();
    }, { cls: "primary", title: app.agent ? w("makeDraftHint", { agent: app.agent }) : w("makeDraftHintYours") });
    const keys = (field: HTMLInputElement | HTMLSelectElement) =>
      field.addEventListener("keydown", (e) => {
        const k = (e as KeyboardEvent).key;
        if (k === "Escape") {
          e.stopPropagation();
          closeProposal();
        } else if (k === "Enter") {
          e.preventDefault();
          make.click();
        }
      });
    let first: HTMLElement | null = null;
    if (draft.op === "rename") {
      const field = h(doc, "input", { cls: "todo-text proposal-name", attrs: { type: "text", maxlength: "200", "aria-label": w("newName"), spellcheck: "false" } }) as HTMLInputElement;
      field.value = draft.value;
      field.addEventListener("input", () => (draft.value = field.value));
      keys(field);
      box.append(field);
      first = field;
    } else if (draft.op === "move") {
      const choices = moveChoices(c, i);
      const listId = "proposal-namespaces";
      const field = h(doc, "input", { cls: "todo-text proposal-ns", attrs: { type: "text", maxlength: "500", list: listId, placeholder: w("nsPlaceholder"), "aria-label": w("targetNs"), spellcheck: "false" } }) as HTMLInputElement;
      field.value = draft.value;
      const options = h(doc, "datalist", { attrs: { id: listId } });
      const fill = () => {
        options.textContent = "";
        for (const ch of choices) if (draft.project === "" ? ch.own : ch.project === draft.project) options.append(h(doc, "option", { attrs: { value: ch.namespace }, text: ch.label }));
      };
      fill();
      field.addEventListener("input", () => (draft.value = field.value));
      keys(field);
      const projects = h(doc, "select", { cls: "proposal-project", attrs: { "aria-label": w("project") } }) as HTMLSelectElement;
      projects.append(h(doc, "option", { attrs: { value: "" }, text: w("ownProject") }));
      const own = projectOf(c, i);
      for (let k = 0; k < c.nodeCount; k++) {
        if (c.kind[k] !== NodeKind.City) continue;
        const id = app.idOf(k);
        if (id === own) continue;
        projects.append(h(doc, "option", { attrs: { value: id }, text: w("intoProject", { name: app.labelOf(k) }) }));
      }
      projects.value = draft.project;
      projects.addEventListener("change", () => {
        draft.project = projects.value;
        fill();
      });
      keys(projects);
      box.append(field, options, projects);
      first = field;
    }
    box.append(
      h(doc, "div", { cls: "note", text: app.agent ? w("draftNote", { agent: app.agent }) : w("draftNoteYours") }),
      h(doc, "div", { cls: "actions" }, make, button(doc, w("cancel"), closeProposal)),
    );
    if (proposalFocus) {
      proposalFocus = false;
      const target = first ?? make;
      queueMicrotask(() => target.focus());
    }
    return box;
  };
  /** A swap the build mode refused across a district border: the offer to propose a move instead. */
  let crossing: CrossingOffer | null = null;
  /** Dragging a building in the build mode (`build-drag.ts`); attached below, next to the pointer input. */
  let buildDrag: BuildDrag | null = null;

  // Pins over the buildings on the list: a small flag with the letter of each kind, in the colour of the kind.
  const pinLayer = h(doc, "div", { attrs: { id: "todo-pins" } });
  canvas.after(pinLayer);
  const pinEls = new Map<string, HTMLElement>();
  let pinKey = "";
  const placePins = () => {
    if (pinEls.size === 0) return;
    const box = canvas.getBoundingClientRect();
    for (const [target, el] of pinEls) {
      const i = app.indexOf(target);
      const p = i === undefined ? null : renderer.screenPoint(i);
      const inside = p !== null && p.x >= box.left && p.x <= box.right && p.y >= box.top && p.y <= box.bottom;
      el.hidden = !inside;
      if (inside) {
        el.style.left = `${Math.round(p.x - box.left)}px`;
        el.style.top = `${Math.round(p.y - box.top)}px`;
      }
    }
  };
  const renderPins = () => {
    const c = city();
    const pins = c?.stage === "full" ? todoPins(app.todos).filter((pin) => app.indexOf(pin.target) !== undefined) : [];
    const key = `${app.cityNo}:${c?.nodeCount}|${JSON.stringify(pins)}|${localeVersion()}`;
    if (key !== pinKey) {
      pinKey = key;
      pinLayer.textContent = "";
      pinEls.clear();
      for (const pin of pins) {
        const i = app.indexOf(pin.target)!;
        // The index at the click: the pin may have been drawn before the city changed under it.
        const goPin = () => {
          const now = app.indexOf(pin.target);
          if (now !== undefined) go(now);
        };
        const el = button(doc, "", goPin, { cls: "todo-pin", title: `${app.labelOf(i)}\n${pin.lines.join("\n")}`, attrs: { tabindex: "-1", "aria-hidden": "true" } });
        for (const k of pin.kinds) {
          const flag = h(doc, "span", { text: pinLetter(k) });
          flag.style.background = TODO_COLORS[k];
          el.append(flag);
        }
        if (pin.count > pin.kinds.length) el.append(h(doc, "sup", { text: String(pin.count) }));
        pinEls.set(pin.target, el);
        pinLayer.append(el);
      }
    }
    placePins();
  };
  renderer.onCameraChange(placePins);
}

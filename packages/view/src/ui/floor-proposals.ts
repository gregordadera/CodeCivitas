/**
 * Proposals on a floor (decision of 2026-11-26: members as targets): while a floor of the opened building is being
 * read, the card shows it with Remove…, Rename… and Move to…. A click makes a draft through the same request as the
 * buttons of a building (`proposal.create`); the server previews it, the card of the building lists it with its facts
 * and estimates apart, and only the user orders it.
 *
 * The card (`app/window/card.ts`) draws the section like its other parts: `key()` joins the key of the card, so the card is
 * drawn again when the floor being read, its open proposals, its relations or the draft change, and only then;
 * `section()` gives the section to append. Words and drafts come from `app/proposals.ts` (pure, tested in Node); names
 * from the model are set as text only.
 */

import {
  memberDisplaySignature,
  memberSignature,
  plainLine,
  type MemberRelations,
  type ProposalEntry,
} from "@codecivitas/core";
import {
  floorLabel,
  floorMoveChoices,
  floorOps,
  floorProposal,
  PROPOSAL_STATE_WORDS,
  proposalAuthor,
  proposalsOnMember,
  type CardOp,
  type FloorTarget,
} from "../app/proposals.js";
import type { ViewApp } from "../app/view-app.js";
import { button, h } from "./dom.js";
import { localTable, messages } from "../i18n/i18n.js";
import { memberKindText } from "./code.js";

const t = messages("floor.proposals", {
  remove: { en: "Remove…", de: "Entfernen …" },
  removeTitle: { en: "Propose to delete this member: see who still calls it", de: "Vorschlagen, diesen Member zu löschen: sehen, wer ihn noch aufruft" },
  rename: { en: "Rename…", de: "Umbenennen …" },
  renameTitle: { en: "Propose a new name for this member: see how many places change", de: "Einen neuen Namen für diesen Member vorschlagen: sehen, wie viele Stellen sich ändern" },
  move: { en: "Move to…", de: "Verschieben nach …" },
  moveTitle: { en: "Propose to move this member into another type: see what stays behind", de: "Vorschlagen, diesen Member in einen anderen Typ zu verschieben: sehen, was zurückbleibt" },
  group: { en: "Proposals on this floor", de: "Vorhaben auf dieser Etage" },
  floor: { en: "Floor: {name}", de: "Etage: {name}" },
  kindOf: { en: "{kind} of {type}", de: "{kind} von {type}" },
  headRemove: { en: "Remove {label}?", de: "{label} entfernen?" },
  headRename: { en: "Rename {label}", de: "{label} umbenennen" },
  headMove: { en: "Move {label} into …", de: "{label} verschieben nach …" },
  makeDraft: { en: "Make a draft", de: "Entwurf anlegen" },
  makeDraftTitle: { en: "The server previews it; nothing goes to {agent} until you order it", de: "Der Server berechnet die Vorschau; nichts geht an {agent}, bis du es beauftragst" },
  makeDraftTitleYourAgent: { en: "The server previews it; nothing goes to your agent until you order it", de: "Der Server berechnet die Vorschau; nichts geht an deinen Agenten, bis du es beauftragst" },
  newName: { en: "New member name", de: "Neuer Name des Members" },
  targetType: { en: "Target type", de: "Zieltyp" },
  typeExample: { en: "Type, e.g. Shop.Tax.TaxRules", de: "Typ, z. B. Shop.Tax.TaxRules" },
  choice: { en: { one: "{label} ({count} place)", other: "{label} ({count} places)" }, de: { one: "{label} ({count} Stelle)", other: "{label} ({count} Stellen)" } },
  noRelations: { en: "The model has no relations between members: name the type yourself.", de: "Das Modell kennt keine Beziehungen zwischen Membern: Nenne den Typ selbst." },
  offered: { en: "Offered: the types it calls or uses, and those that call it ({count}).", de: "Angeboten: die Typen, die er aufruft oder benutzt, und die, die ihn aufrufen ({count})." },
  draftOnly: {
    en: "A draft only: the card of {type} shows what it changes, then you decide whether {agent} gets it as an order. CodeCivitas changes no code.",
    de: "Nur ein Entwurf: Die Karte von {type} zeigt, was er ändert; dann entscheidest du, ob {agent} ihn als Auftrag bekommt. CodeCivitas ändert keinen Code.",
  },
  draftOnlyYourAgent: {
    en: "A draft only: the card of {type} shows what it changes, then you decide whether your agent gets it as an order. CodeCivitas changes no code.",
    de: "Nur ein Entwurf: Die Karte von {type} zeigt, was er ändert; dann entscheidest du, ob dein Agent ihn als Auftrag bekommt. CodeCivitas ändert keinen Code.",
  },
  cancel: { en: "Cancel", de: "Abbrechen" },
});

const WORDS: Record<CardOp, [string, string]> = localTable(() => ({
  remove: [t("remove"), t("removeTitle")],
  rename: [t("rename"), t("renameTitle")],
  move: [t("move"), t("moveTitle")],
}));

/** The floor the card offers proposals for: the member being read, with its type selected alone. */
export interface CurrentFloor {
  target: FloorTarget;
  /** The signature as the section shows it: it tells overloads apart ("Issue(Shop.Order)", "InvoiceMapper(int)"). */
  shown: string;
  relations: MemberRelations | null;
  type: string;
  /** Open proposals on the member, newest first. */
  open: ProposalEntry[];
}

/** The draft being written on a floor; kept while the card is drawn again. */
export interface FloorDraft {
  member: string;
  op: CardOp;
  value: string;
}

/**
 * The floor of the section, or null: nothing is read, or the selection is not the one opened building. Pure, for the
 * card and for tests.
 */
export function currentFloor(
  reading: ViewApp["readingFloor"],
  select: readonly string[],
  proposals: readonly ProposalEntry[],
  typeName: (type: string) => string,
): CurrentFloor | null {
  if (!reading || select.length !== 1 || select[0] !== reading.type) return null;
  const { floor, type } = reading;
  const name = typeName(type);
  const target: FloorTarget = { id: floor.id, name: floor.name, kind: floor.kind, ...(floor.nativeKind !== undefined ? { nativeKind: floor.nativeKind } : {}), typeName: name };
  const shown = memberDisplaySignature(memberSignature(floor.id, type, floor.name), floor.name, floor.kind, name);
  return { target, shown, relations: reading.relations, type, open: proposalsOnMember(proposals, floor.id) };
}

/** What the section shows, as a key of the card: empty without a floor. */
export function floorKey(c: CurrentFloor | null, draft: FloorDraft | null): string {
  if (!c) return "";
  return JSON.stringify([
    c.target.id,
    c.shown,
    c.open.map((p) => [p.id, p.state, p.changedAt, p.title, p.origin, p.agent ?? null]),
    // The relations only matter once they are there, and only for the choices of a move.
    c.relations ? [c.relations.id, c.relations.known] : null,
    draft && draft.member === c.target.id ? draft.op : null,
  ]);
}

/** The section of the card for the floor being read: one per window, kept by `app/window/proposals.ts` across redraws of the card. */
export class FloorProposals {
  private draft: FloorDraft | null = null;
  /** Put the caret back into the field once the section is drawn. */
  private focus = false;
  private caret: [number, number] | null = null;
  private field: HTMLInputElement | null = null;
  private floor: CurrentFloor | null = null;

  /** `redraw` asks the card to be drawn again (it compares keys and draws only on a change). */
  constructor(
    private readonly doc: Document,
    private readonly app: ViewApp,
    private readonly redraw: () => void,
  ) {
    // The relations of the member come later: the choices of a move follow.
    app.subscribe((e) => {
      if (e.type === "memberRelations" && e.relations.id === this.floor?.target.id) redraw();
    });
  }

  /** Part of the key of the card. Also takes note of the floor the section will be drawn for. */
  key(): string {
    const app = this.app;
    this.floor = currentFloor(app.readingFloor, app.scene.select, app.proposals.list, (type) => {
      const i = app.indexOf(type);
      return i === undefined ? "" : app.labelOf(i);
    });
    // Another floor (or none): the draft of the previous one is gone.
    if (this.draft && this.draft.member !== this.floor?.target.id) this.draft = null;
    return floorKey(this.floor, this.draft);
  }

  /** Before the card is emptied: a field being typed in keeps the caret across the redraw. */
  keepFocus(): void {
    const f = this.field;
    if (f && this.doc.activeElement === f) {
      this.focus = true;
      this.caret = [f.selectionStart ?? f.value.length, f.selectionEnd ?? f.value.length];
    }
  }

  /** The section for the floor noted by the last `key()`, or null without one. */
  section(): HTMLElement | null {
    this.field = null;
    const c = this.floor;
    if (!c) {
      this.focus = false;
      return null;
    }
    const doc = this.doc;
    const app = this.app;
    const box = h(doc, "div", { cls: "notes floor-proposals", attrs: { role: "group", "aria-label": t("group") } });
    box.append(h(doc, "h3", { text: t("floor", { name: plainLine(c.shown, 160) }), title: t("kindOf", { kind: memberKindText(c.target), type: c.target.typeName }) }));
    for (const p of c.open) box.append(h(doc, "div", { cls: `noteline ${p.origin === "agent" ? "order" : ""}`, text: `${plainLine(p.title, 120)} · ${PROPOSAL_STATE_WORDS[p.state]} · ${proposalAuthor(p, app.agent)}` }));
    const actions = h(doc, "div", { cls: "actions" });
    for (const op of floorOps(c.target)) {
      const [word, title] = WORDS[op];
      const on = this.draft?.op === op;
      actions.append(
        button(doc, word, () => {
          this.draft = on ? null : { member: c.target.id, op, value: op === "rename" ? c.target.name : "" };
          this.focus = !on;
          this.caret = null;
          // Move needs the relations of the member to offer types.
          if (!on && op === "move" && !c.relations) app.requestMemberRelations(c.target.id);
          this.redraw();
        }, { title, attrs: { "aria-expanded": String(on) } }),
      );
    }
    box.append(actions);
    if (this.draft) box.append(this.form(c));
    else this.focus = false;
    return box;
  }

  private close(): void {
    this.draft = null;
    this.redraw();
  }

  private form(c: CurrentFloor): HTMLElement {
    const doc = this.doc;
    const app = this.app;
    const d = this.draft!;
    const label = floorLabel(c.target, c.shown);
    // Not `proposalform`: the card keeps the caret of that form (a type's proposal) by its class.
    const wrap = h(doc, "div", { cls: "noteform floorform" });
    const heads: Record<CardOp, string> = { remove: t("headRemove", { label }), rename: t("headRename", { label }), move: t("headMove", { label }) };
    wrap.append(h(doc, "h3", { text: heads[d.op] }));
    const make = button(doc, t("makeDraft"), () => {
      const input = floorProposal(d.op, c.target, c.shown, d.value);
      if (!input) return;
      app.proposals.create(input);
      this.close();
    }, { cls: "primary", title: app.agent ? t("makeDraftTitle", { agent: app.agent }) : t("makeDraftTitleYourAgent") });
    let first: HTMLElement = make;
    if (d.op !== "remove") {
      const field = h(doc, "input", {
        cls: "floor-proposal-field",
        attrs: { type: "text", maxlength: "500", spellcheck: "false", "aria-label": d.op === "rename" ? t("newName") : t("targetType"), ...(d.op === "move" ? { placeholder: t("typeExample"), list: "floor-proposal-types" } : {}) },
      }) as HTMLInputElement;
      field.style.width = "100%";
      field.style.boxSizing = "border-box";
      field.value = d.value;
      field.addEventListener("input", () => (d.value = field.value));
      field.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          this.close();
        } else if (e.key === "Enter") {
          e.preventDefault();
          make.click();
        }
        // Letters typed here are not shortcuts of the window.
        e.stopPropagation();
      });
      wrap.append(field);
      this.field = field;
      if (d.op === "move") {
        const choices = floorMoveChoices(c.relations, c.type);
        const options = h(doc, "datalist", { attrs: { id: "floor-proposal-types" } });
        for (const ch of choices) options.append(h(doc, "option", { attrs: { value: ch.type }, text: t("choice", { label: ch.label, count: ch.places }) }));
        wrap.append(options);
        if (c.relations && !c.relations.known) wrap.append(h(doc, "div", { cls: "note", text: t("noRelations") }));
        else if (choices.length > 0) wrap.append(h(doc, "div", { cls: "note", text: t("offered", { count: choices.length }) }));
      }
      first = field;
    }
    wrap.append(
      h(doc, "div", { cls: "note", text: app.agent ? t("draftOnly", { type: plainLine(c.target.typeName, 80), agent: app.agent }) : t("draftOnlyYourAgent", { type: plainLine(c.target.typeName, 80) }) }),
      h(doc, "div", { cls: "actions" }, make, button(doc, t("cancel"), () => this.close())),
    );
    if (this.focus) {
      this.focus = false;
      const caret = this.caret;
      this.caret = null;
      queueMicrotask(() => {
        first.focus();
        if (caret && first instanceof HTMLInputElement) first.setSelectionRange(caret[0], caret[1]);
      });
    }
    return wrap;
  }
}

/**
 * "New tour" at the top of the panel Tours: the DOM for `tour-new-text.ts`. Two buttons, "Draft
 * with <agent>" (a request the user can change, sent the way of the question draft) and "Compose it yourself" (a title
 * and the text of the first station; the view becomes that station). The composed tour is then edited and saved in
 * the tour editor below; this part only starts it.
 *
 * - **Every text goes in as text** (`textContent`, input values), never as HTML.
 * - **Typing survives a redraw.** The panel is drawn again on every `tour` message; title and text are kept here.
 * - **No half tour.** "Start the tour" sends `tour.edit` `new` only with a title and a text; nothing is written until
 *   the user saves in the editor. Unsaved edits of another tour need a second click.
 * - **A walk along a path becomes the user's own tour**: "Take over as your own tour" where the
 *   panel shows the walk sends all its stations in one `new`, after the documentation summaries of its stations came
 *   (or a short wait ran out). A tour of the server with unsaved edits, hidden behind the walk, is named first with two
 *   choices: show it (the walk ends) or replace it.
 */

import type { Scene, Tour, TourEdit, TourInfo } from "@codecivitas/core";
import type { Locale } from "../i18n/i18n.js";
import { button, h } from "./dom.js";
import {
  composedArrived,
  composedUnsaved,
  composeProblem,
  newTourEdit,
  newTourOffer,
  newTourWords as m,
  replaceWarning,
  walkTourEdit,
  type NewTourAbilities,
} from "./tour-new-text.js";
import { TOUR_LIMITS } from "@codecivitas/core";

export interface TourNewHost {
  /** What the host can do now, and whether a city is shown. */
  abilities(): NewTourAbilities;
  /** The agent's name from the server, or null. */
  agent(): string | null;
  /** The tour on screen (of the server or a walk of this window). */
  tour(): TourInfo | null;
  /** The tour of the server, also while a walk of this window covers it: what a new tour would replace. */
  serverTour(): TourInfo | null;
  /** A walk along a path of this window plays (the lens Path). */
  walking(): boolean;
  /** The walk as it should become a tour (with the summaries of its stations), or null when there is none any more. */
  walkTour(): Promise<Tour | null>;
  /** Ends the walk of this window, so the tour of the server shows again. */
  endWalk(): void;
  /** Says a sentence in the window (the line at the bottom). */
  say(text: string): void;
  /** Opens the request for the agent the way of the question draft (annotation in Codex, else the dialog). */
  draft(anchor: HTMLElement): void;
  /** What the city shows now, as the scene of a station. */
  sceneNow(): Scene;
  locale(): Locale;
  edit(edit: TourEdit): void;
  /** Draw the panel again (the form opened or closed). */
  redraw(): void;
}

export class TourNew {
  /** The form of "Compose it yourself" is open. */
  private open = false;
  private title = "";
  private text = "";
  /**
   * Sent `new`: the id of the tour of the server before (null: none), until the new tour arrives; `walk`: it is a walk
   * taken over (while `sent` is false, the window still waits for the summaries of its stations).
   */
  private pending: { before: number | null; walk: boolean; sent: boolean } | null = null;
  /** The first click on "Start the tour" while another tour has unsaved edits. */
  private armed = false;
  /** The first click on "Take over as your own tour" while a tour of the server has unsaved edits. */
  private walkArmed = false;
  private focus = false;

  constructor(
    private readonly doc: Document,
    private readonly host: TourNewHost,
  ) {}

  /** The part of the panel key that changes this section (typing does not redraw). */
  key(): string {
    return `${this.open}|${this.pending ? `${this.pending.walk}${this.pending.sent}` : ""}|${this.armed}|${this.walkArmed}`;
  }

  /**
   * Called with every `tour` message before the panel is drawn: true once the tour this window asked for has
   * arrived (the form closes; the window opens the editor on it).
   */
  arrived(tour: TourInfo | null): boolean {
    if (!this.pending?.sent || !composedArrived(tour, this.pending.before)) return false;
    if (!this.pending.walk) this.open = false;
    this.pending = null;
    if (!this.open) {
      this.title = "";
      this.text = "";
    }
    this.armed = false;
    this.walkArmed = false;
    return true;
  }

  /**
   * The tour came from a walk taken over (and is still the user's own, unsaved): its editor says so. The server keeps
   * it beside the tour (`TourInfo.madeFrom`), so it holds after a reload and in a second window.
   */
  tookFromWalk(tour: Pick<TourInfo, "file" | "origin" | "madeFrom"> | null): boolean {
    return composedUnsaved(tour) && tour!.madeFrom === "walk";
  }

  /**
   * "Take over as your own tour": the walk with all its stations becomes the user's own tour,
   * held unsaved by the server and opened in the editor. A tour of the server with unsaved edits is named first; the
   * second click (`replace`) replaces it.
   */
  async takeWalk(replace = false): Promise<void> {
    if (this.pending) return;
    if (!replace && replaceWarning(this.host.serverTour())) {
      this.walkArmed = true;
      return this.host.redraw();
    }
    this.walkArmed = false;
    const pending = { before: this.host.serverTour()?.id ?? null, walk: true, sent: false };
    this.pending = pending;
    this.host.redraw();
    const tour = await this.host.walkTour();
    // Cancelled meanwhile (a refusal, another new tour).
    if (this.pending !== pending) return;
    const edit = tour ? walkTourEdit(tour) : null;
    if (!edit) {
      this.pending = null;
      this.host.say(m("walkGone"));
      return this.host.redraw();
    }
    pending.sent = true;
    this.host.edit(edit);
    this.host.redraw();
  }

  /**
   * Where the panel shows a walk of this window: what it is and, where tours can be saved, the button that takes it
   * over; with a tour of the server that would be lost, the warning and its two choices.
   */
  renderWalk(body: HTMLElement): void {
    const doc = this.doc;
    if (!this.host.abilities().save) return void body.append(h(doc, "p", { cls: "muted", text: m("walkLineDemo") }));
    body.append(h(doc, "p", { cls: "muted", text: m("walkLine") }));
    const warning = this.walkArmed ? replaceWarning(this.host.serverTour()) : null;
    if (!warning) this.walkArmed = false;
    // Its own container (`tour-walk`): the panel styles a main button only within a box of its own (the editor, this
    // block), not every `primary` of the panel (these stayed grey beside the editor's orange).
    const acts = h(doc, "div", { cls: "acts tour-walk" });
    if (warning) {
      body.append(h(doc, "p", { cls: "note warn", attrs: { role: "status" }, text: warning }));
      acts.append(
        button(doc, m("showUnsaved"), () => {
          this.walkArmed = false;
          this.host.endWalk();
          this.host.redraw();
        }, { cls: "primary", title: m("showUnsavedHint") }),
        button(doc, m("replaceAnyway"), () => void this.takeWalk(true)),
        button(doc, m("cancel"), () => {
          this.walkArmed = false;
          this.host.redraw();
        }),
      );
    } else {
      const busy = this.pending?.walk === true;
      const take = button(doc, busy ? m("takingWalk") : m("takeWalk"), () => void this.takeWalk(), { cls: "primary", title: m("takeWalkHint") });
      take.disabled = this.pending !== null;
      acts.append(take);
    }
    body.append(acts);
  }

  /** The server refused the new tour (an older server, a text too short after cleaning): the form stays as typed. */
  refused(): void {
    if (!this.pending?.sent) return;
    this.pending = null;
    this.host.redraw();
  }

  /** Whether this window waits for the tour it asked for. */
  get waiting(): boolean {
    return this.pending !== null;
  }

  /** Draws the section into `body`. */
  render(body: HTMLElement, section: (title: string) => void): void {
    const doc = this.doc;
    const can = this.host.abilities();
    const offer = newTourOffer(can, this.host.agent());
    section(m("section"));
    body.append(h(doc, "p", { cls: can.save || can.agent ? "muted" : "", text: offer.intro }));
    if (!offer.draft && !offer.compose) return;
    const acts = h(doc, "div", { cls: "acts" });
    if (offer.draft) {
      const draft: HTMLButtonElement = button(doc, offer.draft, () => this.host.draft(draft), { title: m("draftHint") });
      acts.append(draft);
    }
    if (offer.compose && !this.open) {
      const compose = button(doc, m("compose"), () => {
        this.open = true;
        this.focus = true;
        this.host.redraw();
      }, { title: m("composeHint"), attrs: { "aria-expanded": "false" } });
      compose.disabled = !can.city;
      acts.append(compose);
    }
    body.append(acts);
    if (offer.compose && !can.city) body.append(h(doc, "p", { cls: "muted", text: m("noCity") }));
    if (offer.compose && this.open && can.city) this.renderForm(body);
  }

  private renderForm(body: HTMLElement): void {
    const doc = this.doc;
    const box = h(doc, "div", { cls: "tour-edit tour-new", attrs: { role: "group", "aria-label": m("compose") } });
    const title = h(doc, "input", { attrs: { type: "text", "aria-label": m("title"), maxlength: String(TOUR_LIMITS.title) } }) as HTMLInputElement;
    title.value = this.title;
    title.placeholder = m("titlePlaceholder");
    const text = h(doc, "textarea", { attrs: { "aria-label": m("firstText"), maxlength: String(TOUR_LIMITS.text), rows: "4" } }) as HTMLTextAreaElement;
    text.value = this.text;
    const problem = h(doc, "p", { cls: "note warn" });
    problem.hidden = true;
    const create = button(doc, this.pending ? m("starting") : m("create"), () => {
      const why = composeProblem(title.value, text.value);
      if (why) {
        problem.textContent = why;
        problem.hidden = false;
        return (title.value.trim() === "" ? title : text).focus();
      }
      // Unsaved edits of the tour of the server would be lost (also one a walk of this window covers in the bar): the first
// click says so, a second one starts the new tour.
      const now = this.host.serverTour();
      if (now?.edited === "unsaved" && !this.armed) {
        this.armed = true;
        return this.host.redraw();
      }
      this.armed = false;
      this.pending = { before: now?.id ?? null, walk: false, sent: true };
      this.host.edit(newTourEdit(title.value, text.value, this.host.sceneNow(), this.host.locale()));
      this.host.redraw();
    }, { cls: "primary", title: m("createHint") });
    create.disabled = this.pending !== null;
    const cancel = button(doc, m("cancel"), () => {
      this.open = false;
      this.armed = false;
      this.pending = null;
      this.host.redraw();
    });
    const update = () => {
      this.title = title.value;
      this.text = text.value;
      if (!problem.hidden && composeProblem(title.value, text.value) === null) problem.hidden = true;
    };
    title.addEventListener("input", update);
    text.addEventListener("input", update);
    const label = (words: string, field: HTMLElement) => {
      const l = h(doc, "label", { text: words });
      l.append(field);
      return l;
    };
    box.append(label(m("title"), title), label(m("firstText"), text), h(doc, "p", { cls: "muted", text: m("firstHint") }));
    if (this.host.walking()) box.append(h(doc, "p", { cls: "muted", text: m("walkEnds") }));
    if (this.armed) box.append(h(doc, "p", { cls: "note warn", text: m("unsavedFirst") }));
    box.append(problem, h(doc, "div", { cls: "acts" }, create, cancel));
    body.append(box);
    if (this.focus) {
      this.focus = false;
      queueMicrotask(() => (this.title.trim() === "" ? title : text).focus());
    }
  }
}

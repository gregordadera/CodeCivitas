/**
 * The tour editor in the panel Tours: the DOM for `tour-edit-text.ts`. It edits the tour of the server (the one in
 * the tour bar, or a saved one opened for it) through `tour.edit` and saves it through `tour.save`; the server answers
 * with the tour as it is now, and the panel is drawn again from that.
 *
 * - **Every text goes in as text** (`textContent`, input values), never as HTML: titles, texts and names come from a
 *   file in a repository or from the agent.
 * - **Drafts survive a redraw.** What the user typed and did not apply yet is kept here per tour and station, so a
 *   `tour` message (the agent added a station, another window edited) does not throw it away.
 * - **Only the user reviews.** The box "I checked the wording" is the only way to `origin: "reviewed"`.
 * - **Translations** of the station shown are edited beside its text and applied with it; one
 *   marked "may be outdated" (its station's text changed after it) can be edited or confirmed ("Still fits").
 * - **A file changed on disk** since it was opened (`TourInfo.fileChanged`) is not saved over without a choice:
 *   overwrite it, open the version on disk (a second click when edits would be lost), or save as a new file.
 */

import {
  TOUR_LEVELS,
  TOUR_LIMITS,
  type Scene,
  type TourEdit,
  type TourFileInfo,
  type TourInfo,
  type TourLevel,
} from "@codecivitas/core";
import { button, h } from "./dom.js";
import {
  applyWords,
  canAddStation,
  editorStations,
  editorWords as m,
  fileChangedLine,
  reviewedBlocked,
  fileNameState,
  newTranslationProblem,
  reviewAuthorLine,
  reviewedByDefault,
  stationDraft,
  stationEditOf,
  suggestedFileName,
  translationName,
  type StationDraft,
} from "./tour-edit-text.js";
import { LEVEL_NAMES } from "./tour-text.js";
import { composedUnsaved, newTourWords } from "./tour-new-text.js";

export interface TourEditorHost {
  edit(edit: TourEdit): void;
  /** `overwrite`: replace the tour's own file although it changed on disk since it was opened (`TourInfo.fileChanged`). */
  save(options: { name?: string; reviewed: boolean; author?: string; overwrite?: boolean }): void;
  /** What the city shows now, as the scene of a station. */
  sceneNow(): Scene;
  files(): readonly TourFileInfo[];
  /** Leaves the editor (the button "Done editing"). */
  close(): void;
  /** Plays the tour from its first station with its texts; absent: no preview button. */
  preview?(): void;
  /**
   * The user's own tour came from a walk along a path the window took over: its texts are the
   * window's words, so the editor asks to read them before the save. Absent: never.
   */
  fromWalk?(tour: TourInfo): boolean;
}

/** A name the user typed once, kept in the browser (a convenience; the window works without storage). */
const AUTHOR_KEY = "codecivitas.tour.author";

function readAuthor(storage: Storage | null): string {
  try {
    return storage?.getItem(AUTHOR_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeAuthor(storage: Storage | null, name: string): void {
  try {
    if (name.trim() === "") storage?.removeItem(AUTHOR_KEY);
    else storage?.setItem(AUTHOR_KEY, name.trim());
  } catch {
    // Storage blocked: the name is asked again next time.
  }
}

export class TourEditor {
  /** Texts, names and translations typed and not applied yet, by "tour id|station index". */
  private drafts = new Map<string, StationDraft>();
  /** The language and level typed for a new translation, by the same key. */
  private addingText: { key: string; lang: string; level: TourLevel | "" } | null = null;
  /** "tour id|file": the first click on "Open the version on disk" with unsaved edits; the second one opens it. */
  private reloadArmed: string | null = null;
  private adding: { tour: number; text: string; focus: boolean } | null = null;
  private saveAs: { tour: number; name: string } | null = null;
  private reviewed: { tour: number; on: boolean } | null = null;
  private author: string;

  constructor(
    private readonly doc: Document,
    private readonly host: TourEditorHost,
    private readonly storage: Storage | null,
  ) {
    this.author = readAuthor(storage);
  }

  /** The part of the panel key that changes the editor (drafts are not in it: typing does not redraw). */
  key(tour: TourInfo): string {
    return JSON.stringify([tour.id, tour.index, tour.title, tour.level, tour.origin, tour.author, tour.draftedBy, tour.file, tour.edited, tour.fileChanged, tour.stations.map((s) => [s.title, s.text, s.branch, s.missing?.length, s.texts]), this.adding?.tour === tour.id]);
  }

  /** Forgets what belongs to another tour. */
  private forget(tour: TourInfo): void {
    for (const k of this.drafts.keys()) if (!k.startsWith(`${tour.id}|`)) this.drafts.delete(k);
    if (this.adding && this.adding.tour !== tour.id) this.adding = null;
    if (this.saveAs && this.saveAs.tour !== tour.id) this.saveAs = null;
    if (this.reviewed && this.reviewed.tour !== tour.id) this.reviewed = null;
    if (this.addingText && !this.addingText.key.startsWith(`${tour.id}|`)) this.addingText = null;
    if (this.reloadArmed && (!this.reloadArmed.startsWith(`${tour.id}|`) || !tour.fileChanged)) this.reloadArmed = null;
  }

  /** Draws the editor for `tour` into `body`. `redraw` asks the panel to draw again (a choice changed). */
  render(body: HTMLElement, tour: TourInfo, redraw: () => void): void {
    const doc = this.doc;
    this.forget(tour);
    const box = h(doc, "div", { cls: "tour-edit" });
    body.append(box);
    // The own file changed on disk: the choice stands first, where the person sees it after a refused save; it is filled
// below, once the tick "reviewed" and the name it uses exist.
    const conflict = tour.file ? fileChangedLine(tour) : null;
    const conflictBox = h(doc, "div", { cls: "tour-conflict", attrs: { role: "group", "aria-label": conflict ?? "" } });
    if (conflict) box.append(conflictBox);

    // The tour: title and level.
    const title = this.field("input", m("title"), tour.title, TOUR_LIMITS.title);
    title.addEventListener("change", () => {
      if (title.value.trim() !== "" && title.value.trim() !== tour.title) this.host.edit({ op: "tour", title: title.value });
    });
    box.append(this.label(m("title"), title));
    const levels = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": m("level") } });
    for (const level of TOUR_LEVELS) {
      levels.append(button(doc, LEVEL_NAMES[level as TourLevel], () => level !== tour.level && this.host.edit({ op: "tour", level }), { attrs: { role: "radio", "aria-checked": String(level === tour.level) } }));
    }
    box.append(h(doc, "label", { text: m("level") }), levels);

    // The stations: show, move, delete.
    box.append(h(doc, "label", { text: m("stations") }));
    for (const s of editorStations(tour)) {
      const n = s.index + 1;
      const show = button(doc, "", () => this.host.edit({ op: "show", index: s.index }), { cls: "item", title: m("showStation", { station: n }), attrs: { "aria-pressed": String(s.current) } });
      show.append(h(doc, "span", { cls: "t" }, h(doc, "b", { text: s.label }), s.notes.length > 0 ? h(doc, "span", { text: s.notes.join(" · ") }) : null));
      const up = button(doc, "↑", () => this.host.edit({ op: "move", index: s.index, to: s.index - 1 }), { cls: "remove", title: m("moveUp", { station: n }), attrs: { "aria-label": m("moveUp", { station: n }) } });
      const down = button(doc, "↓", () => this.host.edit({ op: "move", index: s.index, to: s.index + 1 }), { cls: "remove", title: m("moveDown", { station: n }), attrs: { "aria-label": m("moveDown", { station: n }) } });
      const remove = button(doc, "×", () => this.host.edit({ op: "delete", index: s.index }), { cls: "remove", title: m("remove", { station: n }), attrs: { "aria-label": m("remove", { station: n }) } });
      up.disabled = !s.canUp;
      down.disabled = !s.canDown;
      remove.disabled = !s.canDelete;
      box.append(h(doc, "div", { cls: "row-item" }, show, up, down, remove));
    }

    // The station shown now: its name, text and translations, its scene.
    const station = tour.stations[tour.index];
    if (station) {
      const key = `${tour.id}|${tour.index}`;
      const draft = this.drafts.get(key) ?? stationDraft(station, tour.lang);
      const n = tour.index + 1;
      const name = this.field("input", m("stationTitle"), draft.title, TOUR_LIMITS.stationTitle);
      const text = this.field("textarea", m("stationText", { station: n }), draft.text, TOUR_LIMITS.text);
      const keep = () => {
        draft.title = name.value;
        draft.text = text.value;
        this.drafts.set(key, draft);
      };
      name.addEventListener("input", keep);
      text.addEventListener("input", keep);
      // "Apply" stands under the text it applies, and again under the translations when there are some:
      // both apply name, text and translations together, as one edit of the station.
      const applyButton = () => {
        const problem = h(doc, "p", { cls: "note warn" });
        problem.hidden = true;
        const words = applyWords(draft);
        const apply = button(doc, words.label, () => {
          const { edit, problem: why } = stationEditOf(tour.index, station, draft, tour);
          if (why) {
            problem.textContent = why;
            problem.hidden = false;
            return;
          }
          this.drafts.delete(key);
          if (edit) this.host.edit(edit);
        }, { cls: "primary", title: words.title });
        return { apply, problem };
      };
      const use = button(doc, m("useView"), () => this.host.edit({ op: "scene", index: tour.index, scene: this.host.sceneNow() }), { title: m("useViewHint") });
      const first = applyButton();
      box.append(this.label(m("stationTitle"), name), this.label(m("stationText", { station: n }), text), h(doc, "p", { cls: "muted", text: m("textHint") }), first.problem, h(doc, "div", { cls: "acts" }, first.apply, use));
      this.renderTexts(box, tour, key, draft, redraw);
      if (draft.texts.length > 0) {
        const again = applyButton();
        box.append(again.problem, h(doc, "div", { cls: "acts" }, again.apply));
      }
    }

    // A new station from the view.
    if (this.adding?.tour === tour.id) {
      const text = this.field("textarea", m("newText"), this.adding.text, TOUR_LIMITS.text);
      text.addEventListener("input", () => this.adding && (this.adding.text = text.value));
      const add = button(doc, m("add"), () => {
        if (text.value.trim() === "") return text.focus();
        this.host.edit({ op: "add", after: tour.index, scene: this.host.sceneNow(), text: text.value });
        this.adding = null;
      }, { cls: "primary", title: m("addHint", { station: tour.index + 1 }) });
      const cancel = button(doc, m("cancel"), () => {
        this.adding = null;
        redraw();
      });
      box.append(this.label(m("newText"), text), h(doc, "div", { cls: "acts" }, add, cancel));
      if (this.adding.focus) {
        this.adding.focus = false;
        queueMicrotask(() => text.focus());
      }
    } else {
      // Add a view as the next station, and play the tour from the start to see it as others will.
      const acts = h(doc, "div", { cls: "acts" });
      if (canAddStation(tour)) {
        acts.append(button(doc, m("addStation"), () => {
          this.adding = { tour: tour.id, text: "", focus: true };
          redraw();
        }, { title: m("addHint", { station: tour.index + 1 }) }));
      }
      const preview = this.host.preview;
      if (preview) acts.append(button(doc, newTourWords("preview"), () => preview(), { title: newTourWords("previewHint") }));
      if (acts.childElementCount > 0) box.append(acts);
    }

    // Saving: reviewed or not, to the own file or as a new one.
    if (tour.edited === "unsaved") box.append(h(doc, "p", { cls: "note warn", text: m("unsaved") }));
    else if (tour.edited === "saved") box.append(h(doc, "p", { cls: "muted", text: m("saved") }));
    // A tour the person composed here holds the person's own words: it is saved as reviewed, with no box to untick
    // (unticked it would read as an agent's draft).
    const own = composedUnsaved(tour);
    const reviewedOn = own || (this.reviewed?.tour === tour.id ? this.reviewed.on : reviewedByDefault(tour));
    const check = h(doc, "input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
    check.checked = reviewedOn;
    check.addEventListener("change", () => {
      this.reviewed = { tour: tour.id, on: check.checked };
      redraw();
    });
    if (own) box.append(h(doc, "p", { cls: "muted", text: newTourWords(this.host.fromWalk?.(tour) ? "fromWalkSave" : "ownSave") }));
    else box.append(h(doc, "label", { cls: "check", title: m("reviewedHint") }, check, doc.createTextNode(m("reviewed"))));
    // Reviewed only when every translation is checked: a stale one blocks the saves while the tick is on.
    const blocked = reviewedOn ? reviewedBlocked(tour) : null;
    if (blocked) box.append(h(doc, "p", { cls: "note warn", text: blocked }));
    let author: HTMLInputElement | null = null;
    if (reviewedOn) {
      author = this.field("input", m("yourName"), this.author, TOUR_LIMITS.author);
      author.placeholder = m("yourNamePlaceholder");
      // A review names the person as reviewer and keeps the author of the draft (draftedBy); the editor says so.
      const replaced = h(doc, "p", { cls: "muted" });
      const sayReplaced = () => {
        const line = reviewAuthorLine(tour, author!.value);
        replaced.textContent = line ?? "";
        replaced.hidden = line === null;
      };
      author.addEventListener("input", () => {
        this.author = author!.value;
        sayReplaced();
      });
      sayReplaced();
      box.append(this.label(m("yourName"), author), replaced);
    }
    const files = this.host.files();
    const asName = this.saveAs?.tour === tour.id ? this.saveAs.name : suggestedFileName(tour.title, files);
    const fileName = this.field("input", m("fileName"), asName, TOUR_LIMITS.name);
    fileName.title = m("fileNameHint");
    fileName.setAttribute("spellcheck", "false");
    const saveNew = button(doc, m("saveNew"), () => {
      const state = fileNameState(fileName.value, files, tour.file);
      if (state.name === "" || state.taken) return fileName.focus();
      this.saveAs = null;
      this.send({ name: state.name, reviewed: check.checked, author });
    }, { cls: tour.file ? "" : "primary", title: m("fileNameHint") });
    const refresh = () => {
      this.saveAs = { tour: tour.id, name: fileName.value };
      const state = fileNameState(fileName.value, files, tour.file);
      saveNew.disabled = state.name === "" || state.taken || blocked !== null;
    };
    fileName.addEventListener("input", refresh);
    refresh();
    const acts = h(doc, "div", { cls: "acts" });
    // The own file changed on disk since it was opened: the person chooses at the top (overwrite, open that version),
    // or saves as a new file here; a line here points up.
    if (tour.file && conflict) {
      this.renderConflict(conflictBox, tour, conflict, check, () => author, redraw, blocked);
      acts.append(h(doc, "p", { cls: "note warn", text: m("conflictBelow", { file: `${tour.file}.tour.json` }) }));
    } else if (tour.file) {
      const file = tour.file;
      const save = button(doc, m("saveTo", { file }), () => this.send({ reviewed: check.checked, author }), { cls: "primary", title: m("saveToHint", { file }) });
      save.disabled = blocked !== null;
      acts.append(save);
    }
    box.append(this.label(m("fileName"), fileName), h(doc, "div", { cls: "acts" }, saveNew), acts);
    box.append(h(doc, "div", { cls: "acts" }, button(doc, m("doneEditing"), () => this.host.close())));
    box.append(h(doc, "p", { cls: "muted", text: m("checkHint") }));
  }

  /**
   * The translations of the station shown: each with its text, the mark "may be outdated" and
   * "Still fits", a button to remove it, and a row to add one. Applied together with the station's text.
   */
  private renderTexts(box: HTMLElement, tour: TourInfo, key: string, draft: StationDraft, redraw: () => void): void {
    const doc = this.doc;
    box.append(h(doc, "label", { text: m("translations") }), h(doc, "p", { cls: "muted", text: m("translationsHint") }));
    const changed = () => this.drafts.set(key, draft);
    draft.texts.forEach((t, i) => {
      const name = translationName(t, tour);
      const field = this.field("textarea", m("translationText", { name }), t.text, TOUR_LIMITS.text);
      field.setAttribute("lang", t.lang);
      field.addEventListener("input", () => {
        t.text = field.value;
        changed();
      });
      const remove = button(doc, "×", () => {
        draft.texts.splice(i, 1);
        changed();
        redraw();
      }, { cls: "remove", title: m("removeTranslation", { name }), attrs: { "aria-label": m("removeTranslation", { name }) } });
      const head = h(doc, "div", { cls: "row-item" }, h(doc, "span", { cls: "t" }, h(doc, "b", { text: name })), remove);
      box.append(head, field);
      if (t.stale) {
        const fits = button(doc, m("stillFits"), () => {
          delete t.stale;
          changed();
          redraw();
        }, { title: m("stillFitsHint") });
        box.append(h(doc, "p", { cls: "note warn", text: m("stale") }), h(doc, "div", { cls: "acts" }, fits));
      }
    });
    if (draft.texts.length >= TOUR_LIMITS.texts) return;
    // A new translation: language and level, then its text in the list above (empty until the user writes it).
    const adding = this.addingText?.key === key ? this.addingText : { key, lang: "", level: "" as TourLevel | "" };
    const lang = this.field("input", m("langField"), adding.lang, 20);
    lang.setAttribute("spellcheck", "false");
    lang.placeholder = m("langPlaceholder");
    const level = h(doc, "select", { attrs: { "aria-label": m("levelField") } }) as HTMLSelectElement;
    level.append(h(doc, "option", { text: m("levelOfTour"), attrs: { value: "" } }));
    for (const l of TOUR_LEVELS) level.append(h(doc, "option", { text: LEVEL_NAMES[l], attrs: { value: l } }));
    level.value = adding.level;
    const why = h(doc, "p", { cls: "note warn" });
    why.hidden = true;
    const remember = () => (this.addingText = { key, lang: lang.value, level: level.value as TourLevel | "" });
    lang.addEventListener("input", remember);
    level.addEventListener("change", remember);
    const add = button(doc, m("addTranslation"), () => {
      const chosen = level.value === "" ? undefined : (level.value as TourLevel);
      const problem = newTranslationProblem(lang.value, chosen, draft.texts, tour);
      if (problem) {
        why.textContent = problem;
        why.hidden = false;
        return lang.focus();
      }
      draft.texts.push({ lang: lang.value.trim(), ...(chosen ? { level: chosen } : {}), text: "" });
      this.addingText = null;
      changed();
      redraw();
    }, { title: m("addTranslationHint") });
    box.append(h(doc, "div", { cls: "acts" }, this.label(m("langField"), lang), this.label(m("levelField"), level), add), why);
  }

  /** The tour's own file changed or went on disk: overwrite it, open the version on disk, or save as a new file. */
  private renderConflict(box: HTMLElement, tour: TourInfo, line: string, check: HTMLInputElement, author: () => HTMLInputElement | null, redraw: () => void, blocked: string | null): void {
    const doc = this.doc;
    const file = tour.file!;
    const acts = h(doc, "div", { cls: "acts" });
    const removed = tour.fileChanged === "removed";
    const write = button(doc, removed ? m("writeBack") : m("overwrite"), () => this.send({ reviewed: check.checked, author: author(), overwrite: true }), { cls: "primary", title: removed ? m("writeBackHint") : m("overwriteHint") });
    write.disabled = blocked !== null;
    acts.append(write);
    if (!removed) {
      const armed = this.reloadArmed === `${tour.id}|${file}`;
      acts.append(button(doc, m("reload"), () => {
        // Edits that are not saved are lost by it: the first click says so, the second one opens the file.
        if (tour.edited === "unsaved" && !armed) {
          this.reloadArmed = `${tour.id}|${file}`;
          return redraw();
        }
        this.reloadArmed = null;
        this.drafts.clear();
        this.host.edit({ op: "open", file });
      }, { title: m("reloadHint") }));
    }
    box.append(h(doc, "p", { cls: "note warn", text: line }), acts);
    if (blocked) box.append(h(doc, "p", { cls: "muted", text: blocked }));
    if (this.reloadArmed === `${tour.id}|${file}` && !removed) box.append(h(doc, "p", { cls: "note warn", text: m("reloadConfirm") }));
  }

  private send(options: { name?: string; reviewed: boolean; author: HTMLInputElement | null; overwrite?: boolean }): void {
    const author = options.reviewed ? (options.author?.value ?? this.author).trim() : "";
    if (options.reviewed) writeAuthor(this.storage, author);
    this.host.save({ reviewed: options.reviewed, ...(options.name ? { name: options.name } : {}), ...(author ? { author } : {}), ...(options.overwrite ? { overwrite: true } : {}) });
  }

  private field<K extends "input" | "textarea">(tag: K, label: string, value: string, max: number): HTMLElementTagNameMap[K] {
    const e = h(this.doc, tag, { attrs: { "aria-label": label, maxlength: String(max), ...(tag === "input" ? { type: "text" } : { rows: "5" }) } }) as HTMLInputElement | HTMLTextAreaElement;
    e.value = value;
    return e as HTMLElementTagNameMap[K];
  }

  private label(text: string, field: HTMLElement): HTMLElement {
    const l = h(this.doc, "label", { text });
    l.append(field);
    return l;
  }
}

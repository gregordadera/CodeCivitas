/**
 * The postcard dialog (DOM): preview, choices, saving. What the card says and where it goes is `postcard.ts`; the
 * picture of the city comes from the renderer, drawn at the size of the card (`CityRenderer.capture`).
 *
 * - The preview is the card itself, scaled down: what is saved is what the user saw, and nothing else.
 * - Saving is a download in the browser (a PNG file); nothing goes to the server. "Copy picture" puts the same PNG
 *   on the clipboard, where the browser allows it.
 * - The choices are kept in a cookie (format, size, view, which words); the name is not, it belongs to the solution.
 * - The card draws anew after every change of a choice, a moment later, so typing a name does not draw at every key.
 */

import { messages } from "../i18n/i18n.js";
import type { CaptureRequest, CaptureResult } from "../render/types.js";
import { button, h } from "./dom.js";
import {
  DEFAULT_POSTCARD,
  formatChoice,
  layoutPostcard,
  POSTCARD_COLORS,
  POSTCARD_FORMATS,
  postcardFileName,
  postcardSize,
  postcardTitle,
  postcardWords,
  type PostcardInput,
  type PostcardLayout,
  type PostcardOptions,
} from "./postcard.js";

const m = messages("postcard.panel", {
  close: { en: "Close (Esc)", de: "Schließen (Esc)" },
  preview: { en: "Preview of the postcard", de: "Vorschau der Postkarte" },
  format: { en: "Format", de: "Format" },
  large: { en: "Twice the size ({size})", de: "Doppelte Größe ({size})" },
  largeHint: { en: "For print or a large screen; the file is about four times as large", de: "Für Druck oder einen großen Bildschirm; die Datei wird etwa viermal so groß" },
  view: { en: "View", de: "Ausschnitt" },
  viewCurrent: { en: "This view", de: "Diese Ansicht" },
  viewCurrentHint: { en: "What the camera shows now, with the lens on screen", de: "Was die Kamera gerade zeigt, mit der Linse auf dem Bildschirm" },
  viewCity: { en: "Whole city", de: "Ganze Stadt" },
  viewCityHint: { en: "The whole land from a raised angle; the camera of the window stays where it is", de: "Das ganze Land aus erhöhtem Winkel; die Kamera des Fensters bleibt, wo sie ist" },
  words: { en: "On the card", de: "Auf der Karte" },
  name: { en: "Name", de: "Name" },
  nameField: { en: "Name on the card", de: "Name auf der Karte" },
  facts: { en: "Date and size", de: "Datum und Größe" },
  lens: { en: "Lens and legend", de: "Linse und Legende" },
  lensOverview: { en: "The overview needs no legend.", de: "Der Überblick braucht keine Legende." },
  privacy: {
    en: "Only what the preview shows is in the picture: the city, with the names on its signs. No paths, nothing from the code. The file stays on this computer until you share it.",
    de: "Im Bild ist nur, was die Vorschau zeigt: die Stadt mit den Namen auf ihren Schildern. Keine Pfade, nichts aus dem Code. Die Datei bleibt auf diesem Rechner, bis du sie teilst.",
  },
  save: { en: "Save PNG", de: "PNG speichern" },
  saveHint: { en: "Saves the card as a file with the browser", de: "Speichert die Karte als Datei über den Browser" },
  copy: { en: "Copy picture", de: "Bild kopieren" },
  copyHint: { en: "Puts the picture on the clipboard, to paste it into a post or a chat", de: "Legt das Bild in die Zwischenablage, zum Einfügen in einen Beitrag oder Chat" },
  cancel: { en: "Cancel", de: "Abbrechen" },
  drawing: { en: "Drawing the card …", de: "Zeichne die Karte …" },
  scaled: { en: "The graphics card draws at most {size}: the picture is that size.", de: "Die Grafikkarte zeichnet höchstens {size}: Das Bild hat diese Größe." },
  failed: { en: "The city cannot be drawn right now.", de: "Die Stadt lässt sich gerade nicht zeichnen." },
  saved: { en: "Postcard saved: {file}", de: "Postkarte gespeichert: {file}" },
  copied: { en: "Picture copied.", de: "Bild kopiert." },
  noCopy: { en: "This browser cannot copy pictures; save the PNG instead.", de: "Dieser Browser kann keine Bilder kopieren; speichere stattdessen das PNG." },
});

/** Cookie with the choices of the last card. */
export const POSTCARD_COOKIE = "codecivitas_postcard";

export interface PostcardHost {
  capture(request: CaptureRequest): CaptureResult | null;
  /** The words of the card as of now: solution, figures, lens. */
  input(): PostcardInput;
  appearance(): "light" | "dark";
  storage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  say(text: string): void;
}

/** Reads the choices of the last card; unknown values fall back to the defaults. */
export function parsePostcardCookie(value: string | null): Omit<PostcardOptions, "name"> {
  const o = { ...DEFAULT_POSTCARD };
  if (!value) return o;
  const [format, large, view, flags] = value.split(".");
  if (format === "wide" || format === "square" || format === "portrait") o.format = format;
  o.large = large === "2";
  if (view === "current" || view === "city") o.view = view;
  if (flags && /^[01]{3}$/.test(flags)) {
    o.showName = flags[0] === "1";
    o.showFacts = flags[1] === "1";
    o.showLens = flags[2] === "1";
  }
  return o;
}

export function postcardCookie(o: Omit<PostcardOptions, "name">): string {
  return `${o.format}.${o.large ? "2" : "1"}.${o.view}.${o.showName ? 1 : 0}${o.showFacts ? 1 : 0}${o.showLens ? 1 : 0}`;
}

export class PostcardPanel {
  private box: HTMLElement | null = null;
  private options: PostcardOptions = { ...DEFAULT_POSTCARD, name: "" };
  private card: HTMLCanvasElement | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private returnTo: HTMLElement | null = null;
  private status: HTMLElement | null = null;
  private preview: HTMLCanvasElement | null = null;

  constructor(
    private readonly doc: Document,
    private readonly host: PostcardHost,
  ) {}

  get isOpen(): boolean {
    return this.box !== null;
  }

  /** The card as last drawn, at its full size: what "Save PNG" saves. */
  get picture(): HTMLCanvasElement | null {
    return this.card;
  }

  open(): void {
    if (this.box) return;
    let stored: string | null = null;
    try {
      stored = this.host.storage.getItem(POSTCARD_COOKIE);
    } catch {
      stored = null;
    }
    this.options = { ...parsePostcardCookie(stored), name: this.host.input().solution };
    this.returnTo = this.doc.activeElement as HTMLElement | null;
    this.build();
    this.draw(0);
  }

  close(): void {
    clearTimeout(this.timer);
    this.box?.remove();
    this.box = null;
    this.card = null;
    this.doc.getElementById("postcard-back")?.remove();
    this.returnTo?.focus();
  }

  /** The language changed: the dialog speaks it at once, with what was chosen. */
  relabel(): void {
    if (!this.box) return;
    this.box.remove();
    this.doc.getElementById("postcard-back")?.remove();
    this.box = null;
    this.build();
    this.draw(0);
  }

  private remember(): void {
    try {
      this.host.storage.setItem(POSTCARD_COOKIE, postcardCookie(this.options));
    } catch {
      // No cookies: the choices hold for this card.
    }
  }

  private build(): void {
    const doc = this.doc;
    const o = this.options;
    const back = h(doc, "div", { attrs: { id: "postcard-back" } });
    back.addEventListener("pointerdown", () => this.close());
    const box = h(doc, "div", { cls: "panel", attrs: { id: "postcard", role: "dialog", "aria-modal": "true", "aria-labelledby": "postcard-title" } });
    this.box = box;
    const head = h(doc, "header", {}, h(doc, "h2", { text: postcardTitle(), attrs: { id: "postcard-title" } }), button(doc, "×", () => this.close(), { title: m("close"), attrs: { "aria-label": m("close") } }));
    const preview = h(doc, "canvas", { cls: "pc-preview", attrs: { role: "img", "aria-label": m("preview") } }) as HTMLCanvasElement;
    this.preview = preview;
    const status = h(doc, "div", { cls: "pc-status muted", attrs: { role: "status", "aria-live": "polite" } });
    this.status = status;
    const stage = h(doc, "div", { cls: "pc-stage" }, preview);

    const controls = h(doc, "div", { cls: "pc-controls" });
    const change = (next: Partial<PostcardOptions>, redraw = true) => {
      this.options = { ...this.options, ...next };
      this.remember();
      if (redraw) this.draw();
    };
    const radios = (label: string, items: { text: string; title: string; on: boolean; pick: () => void }[]) => {
      const group = h(doc, "div", { cls: "opts", attrs: { role: "radiogroup", "aria-label": label } });
      for (const it of items) {
        const b = button(doc, it.text, () => {
          for (const other of group.querySelectorAll("button")) other.setAttribute("aria-checked", String(other === b));
          it.pick();
        }, { title: it.title, attrs: { role: "radio", "aria-checked": String(it.on) } });
        group.append(b);
      }
      return group;
    };
    const check = (text: () => string, on: boolean, toggle: (on: boolean) => void, title?: string) => {
      const b = button(doc, `${on ? "☑" : "☐"} ${text()}`, () => {
        const next = b.getAttribute("aria-checked") !== "true";
        b.setAttribute("aria-checked", String(next));
        b.textContent = `${next ? "☑" : "☐"} ${text()}`;
        toggle(next);
      }, { cls: "pc-check", ...(title ? { title } : {}), attrs: { role: "checkbox", "aria-checked": String(on) } });
      return b;
    };
    // The size in the box "twice the size" follows the format.
    const largeText = () => m("large", { size: formatChoice(this.options.format, true).size });
    const large = check(largeText, o.large, (on) => change({ large: on }), m("largeHint"));
    controls.append(
      h(doc, "div", { cls: "muted label", text: m("format") }),
      radios(m("format"), POSTCARD_FORMATS.map((f) => {
        const c = formatChoice(f, o.large);
        return {
          text: c.label,
          title: `${c.title} · ${c.size}`,
          on: f === o.format,
          pick: () => {
            change({ format: f });
            large.textContent = `${this.options.large ? "☑" : "☐"} ${largeText()}`;
          },
        };
      })),
      large,
      h(doc, "div", { cls: "muted label", text: m("view") }),
      radios(m("view"), [
        { text: m("viewCity"), title: m("viewCityHint"), on: o.view === "city", pick: () => change({ view: "city" }) },
        { text: m("viewCurrent"), title: m("viewCurrentHint"), on: o.view === "current", pick: () => change({ view: "current" }) },
      ]),
      h(doc, "div", { cls: "muted label", text: m("words") }),
    );
    const nameField = h(doc, "input", { cls: "pc-name", attrs: { type: "text", maxlength: "80", spellcheck: "false", autocomplete: "off", "aria-label": m("nameField") } }) as HTMLInputElement;
    nameField.value = o.name;
    nameField.disabled = !o.showName;
    nameField.addEventListener("input", () => change({ name: nameField.value }));
    controls.append(
      h(doc, "div", { cls: "pc-row" }, check(() => m("name"), o.showName, (on) => {
        nameField.disabled = !on;
        change({ showName: on });
      }), nameField),
      check(() => m("facts"), o.showFacts, (on) => change({ showFacts: on })),
    );
    const lensBox = check(() => m("lens"), o.showLens, (on) => change({ showLens: on }));
    if (this.host.input().lens === null) {
      lensBox.disabled = true;
      lensBox.title = m("lensOverview");
    }
    controls.append(lensBox, h(doc, "p", { cls: "pc-note muted", text: m("privacy") }));
    const save = button(doc, m("save"), () => this.save(), { cls: "primary", title: m("saveHint") });
    const copy = button(doc, m("copy"), () => void this.copy(), { title: m("copyHint") });
    const clip = (globalThis as { ClipboardItem?: unknown }).ClipboardItem;
    if (typeof clip !== "function") copy.hidden = true;
    controls.append(status, h(doc, "div", { cls: "actions" }, save, copy, button(doc, m("cancel"), () => this.close())));
    box.append(head, h(doc, "div", { cls: "pc-body" }, stage, controls));
    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      } else if (e.key === "Tab") {
        // The focus stays in the dialog.
        const focusable = [...box.querySelectorAll<HTMLElement>("button:not([disabled]):not([hidden]), input:not([disabled])")];
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && doc.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && doc.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
      // Keys of the city do not reach it while the dialog is open.
      e.stopPropagation();
    });
    doc.body.append(back, box);
    save.focus();
  }

  /** Draws the card anew, `delay` ms after the last change. */
  private draw(delay = 120): void {
    clearTimeout(this.timer);
    if (this.status) this.status.textContent = m("drawing");
    this.timer = setTimeout(() => this.drawNow(), delay);
  }

  private drawNow(): void {
    if (!this.box || !this.preview) return;
    const card = renderPostcard(this.doc, this.host, this.options);
    if (!card) {
      this.card = null;
      if (this.status) this.status.textContent = m("failed");
      return;
    }
    this.card = card.canvas;
    if (this.status) this.status.textContent = card.scaled ? m("scaled", { size: `${card.canvas.width} × ${card.canvas.height}` }) : "";
    // The preview at the size it is shown, sharp on the display.
    const p = this.preview;
    const ratio = this.doc.defaultView?.devicePixelRatio ?? 1;
    const stage = p.parentElement!;
    const room = { width: Math.max(80, stage.clientWidth), height: Math.max(80, stage.clientHeight) };
    const scale = Math.min(room.width / card.canvas.width, room.height / card.canvas.height);
    const cssW = Math.max(1, Math.floor(card.canvas.width * scale));
    const cssH = Math.max(1, Math.floor(card.canvas.height * scale));
    p.style.width = `${cssW}px`;
    p.style.height = `${cssH}px`;
    p.width = Math.round(cssW * ratio);
    p.height = Math.round(cssH * ratio);
    const ctx = p.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(card.canvas, 0, 0, p.width, p.height);
  }

  private fileName(): string {
    return postcardFileName(this.options.showName ? this.options.name : null, new Date());
  }

  private save(): void {
    const card = this.card;
    if (!card) return;
    const file = this.fileName();
    card.toBlob((blob) => {
      if (!blob) return this.host.say(m("failed"));
      const url = URL.createObjectURL(blob);
      const a = h(this.doc, "a", { attrs: { href: url, download: file } });
      this.doc.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      this.host.say(m("saved", { file }));
      this.close();
    }, "image/png");
  }

  private async copy(): Promise<void> {
    const card = this.card;
    const Item = (globalThis as { ClipboardItem?: new (items: Record<string, Blob | Promise<Blob>>) => ClipboardItem }).ClipboardItem;
    if (!card || !Item || !navigator.clipboard?.write) return this.host.say(m("noCopy"));
    try {
      const blob = new Promise<Blob>((resolve, reject) => card.toBlob((b) => (b ? resolve(b) : reject(new Error("no picture"))), "image/png"));
      await navigator.clipboard.write([new Item({ "image/png": blob })]);
      this.host.say(m("copied"));
    } catch {
      this.host.say(m("noCopy"));
    }
  }
}

/** The whole card at its full size: paper, the picture of the city, the words. Null when the city cannot be drawn. */
export function renderPostcard(doc: Document, host: PostcardHost, options: PostcardOptions): { canvas: HTMLCanvasElement; scaled: boolean } | null {
  const words = postcardWords(host.input(), options);
  const colors = POSTCARD_COLORS[host.appearance()];
  const measureCanvas = doc.createElement("canvas").getContext("2d");
  if (!measureCanvas) return null;
  const measure = (text: string, font: string) => {
    measureCanvas.font = font;
    return measureCanvas.measureText(text).width;
  };
  const size = postcardSize(options);
  let layout = layoutPostcard(words, size, colors, measure);
  const shot = host.capture({ width: layout.picture.width, height: layout.picture.height, view: options.view });
  if (!shot) return null;
  // The card cannot draw the picture that large: the whole card shrinks with it, so its proportions stay.
  if (shot.scaled) {
    const f = shot.canvas.width / layout.picture.width;
    layout = layoutPostcard(words, { width: Math.floor(size.width * f), height: Math.floor(size.height * f) }, colors, measure);
  }
  const canvas = doc.createElement("canvas");
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  paint(ctx, layout, shot.canvas, colors.line);
  return { canvas, scaled: shot.scaled };
}

function paint(ctx: CanvasRenderingContext2D, layout: PostcardLayout, picture: HTMLCanvasElement, line: string): void {
  ctx.textBaseline = "alphabetic";
  for (const op of layout.ops) {
    switch (op.kind) {
      case "rect":
        ctx.fillStyle = op.color;
        if (op.radius && typeof ctx.roundRect === "function") {
          ctx.beginPath();
          ctx.roundRect(op.x, op.y, op.width, op.height, op.radius);
          ctx.fill();
        } else ctx.fillRect(op.x, op.y, op.width, op.height);
        break;
      case "picture":
        ctx.drawImage(picture, op.x, op.y, op.width, op.height);
        // A hairline round the picture, as the edge of a print.
        ctx.strokeStyle = line;
        ctx.lineWidth = Math.max(1, Math.round(layout.height / 1080));
        ctx.strokeRect(op.x + 0.5, op.y + 0.5, op.width - 1, op.height - 1);
        break;
      case "text":
        ctx.font = op.font;
        ctx.fillStyle = op.color;
        ctx.textAlign = op.align;
        ctx.fillText(op.text, op.x, op.y);
        break;
      case "logo": {
        // A small skyline: three towers of the accent colour on a line.
        const s = op.size;
        const w = s * 0.24;
        const gap = s * 0.14;
        const heights = [0.58, 1, 0.76];
        ctx.fillStyle = op.color;
        heights.forEach((hgt, k) => ctx.fillRect(op.x + k * (w + gap), op.y + s * (1 - hgt), w, s * hgt));
        ctx.fillStyle = op.ink;
        ctx.fillRect(op.x - s * 0.06, op.y + s, s * 1.12, Math.max(1, s * 0.07));
        break;
      }
    }
  }
}

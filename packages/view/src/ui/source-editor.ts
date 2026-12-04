import type { LocalEditor, SourceDraft, ViewMessage } from "@codecivitas/core";
import type { Bridge } from "../bridge/types.js";
import { messages } from "../i18n/i18n.js";
import { button, h } from "./dom.js";
import type { SourceSurface } from "./source-surface.js";

const m = messages("source.editor", {
  edit: { en: "Edit file…", de: "Datei bearbeiten …" },
  title: { en: "Edit source file", de: "Quelldatei bearbeiten" },
  save: { en: "Save file", de: "Datei speichern" },
  cancel: { en: "Cancel", de: "Abbrechen" },
  discard: { en: "Discard unsaved changes?", de: "Ungespeicherte Änderungen verwerfen?" },
  saved: { en: "Source file saved.", de: "Quelldatei gespeichert." },
  conflict: { en: "The file changed on disk. Copy your edits before closing, then open the current version.", de: "Die Datei wurde auf der Festplatte geändert. Kopiere deine Änderungen vor dem Schließen und öffne danach die aktuelle Fassung." },
  unsupported: { en: "This file cannot be used here. Editing requires a local UTF-8 source file with consistent line endings.", de: "Diese Datei kann hier nicht verwendet werden. Zum Bearbeiten brauchst du eine lokale UTF-8-Quelldatei mit einheitlichen Zeilenenden." },
  large: { en: "This editor supports files up to 128 KiB.", de: "Dieser Editor unterstützt Dateien bis 128 KiB." },
  missing: { en: "{editor} was not found on the machine running CodeCivitas.", de: "{editor} wurde auf dem Rechner mit CodeCivitas nicht gefunden." },
  editorFailed: { en: "Could not start {editor}.", de: "{editor} konnte nicht gestartet werden." },
  failed: { en: "The file operation failed. Check the file and its write permissions.", de: "Der Dateivorgang ist fehlgeschlagen. Prüfe die Datei und ihre Schreibrechte." },
  disconnected: { en: "No reply from CodeCivitas. Check the connection and verify the current file before trying again.", de: "Keine Antwort von CodeCivitas. Prüfe die Verbindung und die aktuelle Datei vor einem neuen Versuch." },
});

export const editSourceLabel = () => m("edit");
export const editorName = (editor: LocalEditor) => editor === "vscode" ? "VS Code" : "Visual Studio";
export type SourceTarget = { id: string; file: number; line: number };
type LocalRequest = Extract<ViewMessage, { type: "source.edit" | "source.save" | "source.openEditor" }>;

function problemText(code: string, editor?: LocalEditor): string {
  switch (code) {
    case "editor-missing": return editor ? m("missing", { editor: editorName(editor) }) : m("failed");
    case "editor-failed": return editor ? m("editorFailed", { editor: editorName(editor) }) : m("failed");
    case "source-conflict": return m("conflict");
    case "too-large": return m("large");
    case "unsupported-source": return m("unsupported");
    default: return m("failed");
  }
}

/** The modal holds one whole-file draft even if the code panel changes to a different symbol. */
export class SourceEditor {
  private readonly dialog: HTMLDialogElement;
  private readonly title: HTMLElement;
  /** Holds the coloured text field (CodeMirror), which is loaded with the first draft. */
  private readonly box: HTMLElement;
  private surface: SourceSurface | null = null;
  private loading: Promise<SourceSurface> | null = null;
  /** A draft has arrived and waits for the text field to load. */
  private arriving = false;
  private readonly saveButton: HTMLButtonElement;
  private readonly cancelButton: HTMLButtonElement;
  private readonly status: HTMLElement;
  private draft: SourceDraft | null = null;
  private target: SourceTarget | null = null;
  private pending: { id: string; timer: ReturnType<typeof setTimeout>; type: LocalRequest["type"]; editor?: LocalEditor } | null = null;

  constructor(
    private readonly doc: Document,
    private readonly bridge: Bridge,
    private readonly say: (text: string) => void,
    private readonly saved: (target: SourceTarget) => void,
  ) {
    this.title = h(doc, "h2", { attrs: { id: "source-editor-title" } });
    this.status = h(doc, "p", { attrs: { role: "status" } });
    this.box = h(doc, "div", { cls: "source-editor-code" });
    this.saveButton = button(doc, "", () => this.save());
    this.cancelButton = button(doc, "", () => this.close());
    this.dialog = h(doc, "dialog", { cls: "source-editor-dialog", attrs: { "aria-labelledby": "source-editor-title" } }, this.title, this.box, this.status,
      h(doc, "div", { cls: "acts" }, this.cancelButton, this.saveButton));
    doc.body.append(this.dialog);
    this.dialog.addEventListener("cancel", (event) => { event.preventDefault(); this.close(); });
    this.dialog.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        this.save();
      }
    });
    doc.defaultView?.addEventListener("beforeunload", (event) => {
      if (this.dirty) { event.preventDefault(); event.returnValue = ""; }
    });
    bridge.onMessage((message) => {
      const pending = this.pending;
      if (!pending || !("requestId" in message) || message.requestId !== pending.id) return;
      this.finish();
      if (message.type === "source.draft" && this.target) this.arrive(message.draft, this.target);
      if (message.type === "source.saved" && this.target) {
        const target = this.target;
        this.dismiss();
        this.saved(target);
        this.say(m("saved"));
      }
      if (message.type === "error") this.problem(problemText(message.code, pending.editor));
    });
    bridge.onConnectionChange((connected) => { if (!connected && this.pending) this.timeout(); });
  }

  open(target: SourceTarget, editor?: LocalEditor): void {
    if (this.pending || this.arriving || this.dialog.open) return;
    this.target = target;
    if (!editor) void this.field().catch(() => {}); // loads while the server reads the file
    const requestId = "local-source-" + crypto.randomUUID();
    if (editor) this.send({ ...target, type: "source.openEditor", requestId, editor });
    else this.send({ id: target.id, file: target.file, type: "source.edit", requestId });
  }

  /** The text field, loaded once (a chunk of its own with CodeMirror). */
  private field(): Promise<SourceSurface> {
    this.loading ??= import("./source-surface.js").then(({ SourceSurface }) => {
      this.surface = new SourceSurface(this.doc, this.box, { labelledBy: "source-editor-title", changed: () => this.buttons() });
      return this.surface;
    });
    this.loading.catch(() => (this.loading = null));
    return this.loading;
  }

  private arrive(draft: SourceDraft, target: SourceTarget): void {
    this.arriving = true;
    this.field().then(
      (surface) => {
        this.arriving = false;
        if (this.target === target && !this.dialog.open) this.show(surface, draft, target.line);
      },
      () => {
        this.arriving = false;
        this.problem(m("failed"));
      },
    );
  }

  private show(surface: SourceSurface, draft: SourceDraft, line: number): void {
    this.draft = draft;
    this.title.textContent = m("title") + " · " + draft.path;
    this.status.textContent = "";
    this.cancelButton.textContent = m("cancel");
    this.saveButton.textContent = m("save");
    this.dialog.showModal();
    // After `showModal`, so the editor measures itself in the open dialog.
    surface.show(draft.text, draft.path, line);
    surface.focus();
    this.buttons();
  }

  private get dirty(): boolean {
    return this.draft !== null && !!this.surface?.changed;
  }

  private get text(): string {
    return this.surface?.value ?? "";
  }

  private save(): void {
    if (!this.target || !this.draft || !this.dirty || this.pending) return;
    const text = this.text;
    if (new TextEncoder().encode(text).length > 128 * 1024) return this.problem(m("large"));
    this.status.textContent = "";
    const { id, file } = this.target;
    this.send({ type: "source.save", requestId: "local-source-" + crypto.randomUUID(), id, file, revision: this.draft.revision, text });
  }

  private send(request: LocalRequest): void {
    this.pending = {
      id: request.requestId, type: request.type, timer: setTimeout(() => this.timeout(), 10_000),
      ...(request.type === "source.openEditor" ? { editor: request.editor } : {}),
    };
    this.buttons();
    this.bridge.send(request);
  }

  private buttons(): void {
    this.surface?.setReadOnly(this.pending?.type === "source.save");
    this.saveButton.disabled = !!this.pending || !this.dirty;
  }

  private finish(): void {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = null;
    this.buttons();
  }

  private problem(text: string): void {
    if (this.dialog.open) this.status.textContent = text;
    else this.say(text);
  }

  private timeout(): void {
    this.finish();
    this.problem(m("disconnected"));
  }

  private close(): void {
    if (this.pending || (this.dirty && !this.doc.defaultView?.confirm(m("discard")))) return;
    this.dismiss();
  }

  private dismiss(): void {
    this.draft = this.target = null;
    this.surface?.clear();
    this.dialog.close();
  }
}

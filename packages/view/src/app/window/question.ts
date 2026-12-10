/**
 * The agent by name and the question about the selection: the draft dialog that copies it for the chat or, where the
 * host allows it, sends it to the agent.
 *
 * It is one part of `startWindow` (`../window.ts`), run once in the order of the page; what it shares with the other
 * parts goes through the context (`context.ts`).
 */

import { NodeKind } from "@codecivitas/core";
import { askText } from "../../ui/panels.js";
import { requestQuestionAnnotation } from "../browser-annotation.js";
import { KIND_NAMES } from "../../ui/places.js";
import { formatList } from "../../i18n/i18n.js";
import { w } from "../window-text.js";
import { share, type WindowContext } from "./context.js";

export function setupQuestion(ctx: WindowContext): void {
  const { options, doc, $, lacks, unavailable, app, detailsOf, city, single, whereOf, say } = ctx;
  share(ctx, {
    get askLabel() { return askLabel; },
    get chatWith() { return chatWith; },
    get agentName() { return agentName; },
    get questionText() { return questionText; },
    get questionDialog() { return questionDialog; },
    get openQuestion() { return openQuestion; },
    get ask() { return ask; },
  });

  // The agent is whichever MCP host started the server (Claude, OpenCode, Codex …); unknown hosts are "your agent".
  const askLabel = () => (app.agent ? w("askAgent", { agent: app.agent }) : w("askYourAgent"));
  const chatWith = () => (app.agent ? w("chatWith", { agent: app.agent }) : w("chatWithYours"));
  /** The agent by name, or "your agent". */
  const agentName = () => app.agent ?? w("yourAgent");
  /** The question about the selection that "Ask" opens as a draft. */
  const questionText = (): string => {
    const i = single();
    const c = city();
    if (i !== null && c) {
      const name = detailsOf(app.idOf(i))?.qualifiedName ?? app.labelOf(i);
      return askText(name, KIND_NAMES[c.kind[i] as NodeKind], whereOf(i));
    }
    if (app.scene.select.length > 1) return w("questionSeveral", { names: formatList(app.scene.select.map((id) => app.label(id))) });
    return w("questionWhole");
  };
  const annotationTarget = (anchor?: HTMLElement): HTMLElement => (!ctx.card.hidden && ctx.card.getClientRects().length > 0 ? ctx.card : (anchor?.isConnected ? anchor : $("top")));
  const questionDialog = $<HTMLDialogElement>("question-draft");
  const questionInput = $<HTMLTextAreaElement>("question-input");
  const questionStatus = $("question-status");
  const questionCancel = $<HTMLButtonElement>("question-cancel");
  const questionSend = $<HTMLButtonElement>("question-send");
  // The token of the window (`WindowOptions.token`), never the page address: that no longer holds it (`bridge/access.ts`).
  const questionUrl = options.token ? `/agent/question?token=${encodeURIComponent(options.token)}` : null;
  let questionVersion = 0;
  let sendingQuestion = false;
  let submittedQuestion: string | null = null;
  const updateQuestionSend = () => {
    questionSend.disabled = sendingQuestion || !questionInput.value.trim() || questionInput.value === submittedQuestion;
  };
  questionCancel.onclick = () => questionDialog.close();
  questionDialog.addEventListener("cancel", (e) => { if (sendingQuestion) e.preventDefault(); });
  questionDialog.addEventListener("keydown", (e) => e.stopPropagation());
  questionInput.oninput = () => {
    questionStatus.textContent = "";
    updateQuestionSend();
  };
  questionSend.onclick = async () => {
    if (!questionUrl || questionSend.disabled || questionSend.hidden) return;
    const text = questionInput.value;
    sendingQuestion = questionInput.readOnly = questionCancel.disabled = true;
    updateQuestionSend();
    questionStatus.textContent = w("questionSending");
    const messages = {
      unavailable: "questionUnavailable", busy: "questionBusy",
      "missing-cli": "questionMissingCli", rejected: "questionRejected", invalid: "questionInvalid", unknown: "questionUnknown",
    } as const;
    let outcome: keyof typeof messages | "queued" = "unknown";
    try {
      const response = await fetch(questionUrl, { method: "POST", body: text });
      const result = await response.text();
      if (response.status === 202 && result === "queued") outcome = "queued";
      else if (Object.hasOwn(messages, result)) outcome = result as keyof typeof messages;
    } catch { /* A lost response cannot tell us whether Codex accepted the question. */ }
    sendingQuestion = questionInput.readOnly = questionCancel.disabled = false;
    if (outcome === "queued") {
      questionDialog.close();
      return say(w("questionQueued"));
    }
    if (outcome === "unknown") submittedQuestion = text;
    if (outcome === "unavailable") questionSend.hidden = true;
    questionStatus.textContent = w(messages[outcome]);
    updateQuestionSend();
  };
  $<HTMLFormElement>("question-form").onsubmit = async (e) => {
    e.preventDefault();
    const text = questionInput.value;
    try {
      await navigator.clipboard.writeText(text);
      if (questionInput.value === text) questionStatus.textContent = w("questionCopied", { chat: chatWith() });
    } catch {
      questionStatus.textContent = w("copyFailed");
    }
  };
  /**
   * `title`: the dialog's own title (a new tour by the agent). `example`: a draft the interface guide shows;
   * like every question of the practice tab, it never reaches the chat.
   */
  const openQuestion = (text: string, anchor?: HTMLElement, title?: string, example = false) => {
    if (!example && !options.guide && requestQuestionAnnotation(doc, annotationTarget(anchor), text)) return say(w("questionOpened", { chat: chatWith() }));
    $("question-title").textContent = title ?? askLabel();
    $("question-copy").textContent = w("copy");
    questionSend.textContent = w("questionSendCodex");
    questionSend.hidden = true;
    submittedQuestion = null;
    questionStatus.textContent = "";
    questionInput.value = text;
    updateQuestionSend();
    questionDialog.showModal();
    questionInput.setSelectionRange(text.length, text.length);
    const version = ++questionVersion;
    if (questionUrl && app.agent === "Codex") {
      void fetch(questionUrl).then((response) => {
        if (version === questionVersion && questionDialog.open) questionSend.hidden = response.status !== 204;
      }).catch(() => { /* Copy remains available when the local bridge cannot be reached. */ });
    }
  };
  const ask = (anchor?: HTMLElement) => {
    if (lacks("agent")) return unavailable("agent");
    openQuestion(questionText(), anchor);
  };
}

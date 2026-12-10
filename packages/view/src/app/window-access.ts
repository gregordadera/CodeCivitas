/**
 * The start of the window page: find the token of its server (`bridge/access.ts`), then start the window with it, or
 * say why this tab cannot connect. The server serves the page without the token (the page holds no data; the socket,
 * `/health` with its details and the question to the agent need the token), so a reload of the tab works; what a tab
 * without a token sees is said here, in the language of the window.
 */

import { messages } from "../i18n/i18n.js";
import { browserAccessPage, windowAccess, type AccessPage, type WindowAccess } from "../bridge/access.js";
import { WebSocketBridge } from "../bridge/websocket.js";
import { h } from "../ui/dom.js";
import { cookieStorage } from "./browser-env.js";
import { LanguageControl } from "./language.js";

const m = messages("access", {
  earlierTitle: {
    en: "This CodeCivitas window belongs to an earlier session, or its address is incomplete.",
    de: "Dieses CodeCivitas-Fenster gehört zu einer früheren Sitzung, oder seine Adresse ist unvollständig.",
  },
  earlierText: {
    en: "Close this tab and use the window CodeCivitas opened for the current session, or ask your agent for the current address (codecivitas_open returns it).",
    de: "Schließe diesen Tab und nimm das Fenster, das CodeCivitas für die aktuelle Sitzung geöffnet hat, oder frag deinen Agenten nach der aktuellen Adresse (codecivitas_open nennt sie).",
  },
  launchUsedTitle: {
    en: "This link to the CodeCivitas window works only once and only for a few minutes; it was used already or has expired.",
    de: "Dieser Link zum CodeCivitas-Fenster funktioniert nur einmal und nur wenige Minuten lang; er wurde schon benutzt oder ist abgelaufen.",
  },
  launchUsedText: {
    en: "Use the CodeCivitas tab that is already open, or ask your agent for the current address (codecivitas_open returns it).",
    de: "Nimm den CodeCivitas-Tab, der schon offen ist, oder frag deinen Agenten nach der aktuellen Adresse (codecivitas_open nennt sie).",
  },
});

/** What a tab without access says: a title and what to do. */
export function accessWords(kind: Exclude<WindowAccess["kind"], "granted">): { title: string; text: string } {
  return kind === "launch-used" ? { title: m("launchUsedTitle"), text: m("launchUsedText") } : { title: m("earlierTitle"), text: m("earlierText") };
}

/**
 * Shows only the notice on the page, in the language of the window (`?lang=`, else the setting, else the browser's):
 * the window does not start, so nothing of it stands empty around the notice.
 */
export function showAccessNotice(doc: Document, kind: Exclude<WindowAccess["kind"], "granted">): void {
  const win = doc.defaultView;
  new LanguageControl(cookieStorage(doc), () => win?.navigator.languages, new URLSearchParams(win?.location.search ?? "").get("lang"));
  const words = accessWords(kind);
  doc.title = "CodeCivitas";
  doc.body.replaceChildren(h(doc, "main", { cls: "panel", attrs: { id: "access-notice", role: "alert" } }, h(doc, "h1", { text: words.title }), h(doc, "p", { text: words.text })));
}

/**
 * Finds the token and starts the window with it (`start`), or shows why it cannot. `page`: the browser by default
 * (`browserAccessPage`), asking `/health` of the server that served the page.
 */
export async function enterWindow(doc: Document, start: (token: string) => void, page?: AccessPage): Promise<WindowAccess> {
  const win = doc.defaultView!;
  const access = await windowAccess(page ?? browserAccessPage(win, (token) => WebSocketBridge.whoAnswers(token, (url) => win.fetch(url, { cache: "no-store" }))));
  if (access.kind === "granted") start(access.token);
  else showAccessNotice(doc, access.kind);
  return access;
}

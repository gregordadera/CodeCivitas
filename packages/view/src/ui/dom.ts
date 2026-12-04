/**
 * Small DOM helpers for the window shell. Texts are always set with `textContent`, never as HTML, because labels
 * come from the model of a foreign code base.
 */

export interface ElementOptions {
  text?: string;
  cls?: string;
  title?: string;
  attrs?: Record<string, string>;
}

export function h<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, options: ElementOptions = {}, ...children: (Node | null)[]): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  if (options.text !== undefined) e.textContent = options.text;
  if (options.cls) e.className = options.cls;
  if (options.title) e.title = options.title;
  if (options.attrs) for (const [k, v] of Object.entries(options.attrs)) e.setAttribute(k, v);
  for (const c of children) if (c) e.append(c);
  return e;
}

/**
 * A qualified name with a chance to break after each dot (`<wbr>`), so it wraps at a dot rather than inside a word
 * ("Sample.Billing.Contracts.Events." / "UploadModel"). Text nodes only: model names never become HTML.
 */
export function breakAtDots(doc: Document, text: string): Node[] {
  const parts = text.split(".");
  const out: Node[] = [];
  parts.forEach((part, k) => {
    const last = k === parts.length - 1;
    out.push(doc.createTextNode(last ? part : `${part}.`));
    if (!last) out.push(doc.createElement("wbr"));
  });
  return out;
}

export function button(doc: Document, text: string, onClick: (e: MouseEvent) => void, options: ElementOptions = {}): HTMLButtonElement {
  const b = h(doc, "button", { ...options, text });
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

export interface MenuItem {
  label: string;
  hint?: string;
  current?: boolean;
  onPick(): void;
}

let closeOpenMenu: (() => void) | null = null;

/**
 * A popup list below `anchor` (path bar). Closes on a pick, on Escape, on a click outside and when another menu
 * opens. Arrow keys move between the entries.
 */
export function openMenu(doc: Document, anchor: HTMLElement, items: readonly MenuItem[], label: string): void {
  closeOpenMenu?.();
  const menu = h(doc, "div", { cls: "menu", attrs: { role: "menu", "aria-label": label } });
  const buttons = items.map((item) => {
    const b = button(doc, item.label, () => {
      close();
      // The focus was on the entry, which is gone now: back to the button that opened the menu (as Escape does),
      // before the pick, which may move it on.
      if (anchor.isConnected) anchor.focus();
      item.onPick();
    }, { cls: item.current ? "current" : "", attrs: { role: "menuitem", ...(item.current ? { "aria-current": "true" } : {}) } });
    if (item.hint) b.title = item.hint;
    return b;
  });
  menu.append(...buttons);
  const r = anchor.getBoundingClientRect();
  menu.style.left = `${Math.round(r.left)}px`;
  menu.style.top = `${Math.round(r.bottom + 4)}px`;
  doc.body.append(menu);
  // Near the bottom edge (the switch at the foot of the bar) the menu opens upwards; it stays inside the window.
  const view = doc.defaultView;
  if (view) {
    if (r.bottom + 4 + menu.offsetHeight > view.innerHeight) menu.style.top = `${Math.max(4, Math.round(r.top - 4 - menu.offsetHeight))}px`;
    if (r.left + menu.offsetWidth > view.innerWidth - 4) menu.style.left = `${Math.max(4, Math.round(view.innerWidth - 4 - menu.offsetWidth))}px`;
  }
  const onKey = (e: KeyboardEvent) => {
    const k = buttons.indexOf(doc.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      close();
      anchor.focus();
    } else if (e.key === "ArrowDown") buttons[Math.min(buttons.length - 1, k + 1)]?.focus();
    else if (e.key === "ArrowUp") buttons[Math.max(0, k - 1)]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onDown = (e: Event) => {
    if (!menu.contains(e.target as Node) && e.target !== anchor) close();
  };
  const close = () => {
    menu.remove();
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("pointerdown", onDown, true);
    if (closeOpenMenu === close) closeOpenMenu = null;
  };
  closeOpenMenu = close;
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("pointerdown", onDown, true);
  (buttons.find((b) => b.classList.contains("current")) ?? buttons[0])?.focus();
}

/**
 * A popup with lines of text above or below `anchor`, styled like a menu (the changes since the last analysis).
 * Closes on Escape, on a click outside, on a second click on the anchor and when a menu opens. Opening it again while
 * it is open closes it.
 */
export function openTextPopup(doc: Document, anchor: HTMLElement, lines: readonly string[], label: string): void {
  if (closeOpenMenu && (closeOpenMenu as { anchor?: HTMLElement }).anchor === anchor) {
    closeOpenMenu();
    return;
  }
  closeOpenMenu?.();
  const box = h(doc, "div", { cls: "menu", attrs: { role: "dialog", "aria-label": label, tabindex: "-1" } });
  box.style.maxWidth = "min(640px, calc(100vw - 16px))";
  box.style.padding = "6px 12px";
  box.style.whiteSpace = "normal";
  for (const [i, line] of lines.entries()) {
    const row = h(doc, "div", { text: line });
    row.style.padding = "1px 0";
    if (i === 0) row.style.fontWeight = "600";
    box.append(row);
  }
  doc.body.append(box);
  const r = anchor.getBoundingClientRect();
  const view = doc.defaultView;
  box.style.left = `${Math.max(4, Math.round(Math.min(r.left, (view?.innerWidth ?? r.left + box.offsetWidth) - 4 - box.offsetWidth)))}px`;
  box.style.top = `${Math.round(r.bottom + 4)}px`;
  if (view && r.bottom + 4 + box.offsetHeight > view.innerHeight) box.style.top = `${Math.max(4, Math.round(r.top - 4 - box.offsetHeight))}px`;
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    close();
    anchor.focus();
    e.preventDefault();
    e.stopPropagation();
  };
  const onDown = (e: Event) => {
    if (!box.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
  };
  const close = Object.assign(
    () => {
      box.remove();
      doc.removeEventListener("keydown", onKey, true);
      doc.removeEventListener("pointerdown", onDown, true);
      if (closeOpenMenu === close) closeOpenMenu = null;
    },
    { anchor },
  );
  closeOpenMenu = close;
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("pointerdown", onDown, true);
  box.focus();
}

/** An open popup of `openPopup`: its content can be filled again while it stays where it is. */
export interface PopupHandle {
  /** Fills the popup again (the state it shows changed); keeps the focus on a button of the same text. */
  refresh(): void;
  close(): void;
  readonly open: boolean;
}

/**
 * A popup with content of its own below `anchor` (the data state: the analysis behind the city), styled like a menu.
 * `fill` draws into the empty box, now and on every `refresh`. Closes on Escape, on a click outside, on a second
 * click on the anchor and when a menu opens; `onClose` hears it.
 */
export function openPopup(doc: Document, anchor: HTMLElement, label: string, fill: (box: HTMLElement) => void, onClose?: () => void): PopupHandle | null {
  if (closeOpenMenu && (closeOpenMenu as { anchor?: HTMLElement }).anchor === anchor) {
    closeOpenMenu();
    return null;
  }
  closeOpenMenu?.();
  const box = h(doc, "div", { cls: "menu popup", attrs: { role: "dialog", "aria-label": label, tabindex: "-1" } });
  box.style.maxWidth = "min(560px, calc(100vw - 16px))";
  box.style.padding = "8px 12px";
  box.style.whiteSpace = "normal";
  const place = () => {
    const r = anchor.getBoundingClientRect();
    const view = doc.defaultView;
    box.style.left = `${Math.max(4, Math.round(Math.min(r.left, (view?.innerWidth ?? r.left + box.offsetWidth) - 4 - box.offsetWidth)))}px`;
    box.style.top = `${Math.round(r.bottom + 4)}px`;
    if (view && r.bottom + 4 + box.offsetHeight > view.innerHeight) box.style.top = `${Math.max(4, Math.round(r.top - 4 - box.offsetHeight))}px`;
  };
  const draw = () => {
    const focused = doc.activeElement instanceof HTMLButtonElement && box.contains(doc.activeElement) ? doc.activeElement.textContent : null;
    box.textContent = "";
    fill(box);
    place();
    if (focused !== null) [...box.querySelectorAll("button")].find((b) => b.textContent === focused && !b.disabled)?.focus();
  };
  doc.body.append(box);
  draw();
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    close();
    anchor.focus();
    e.preventDefault();
    e.stopPropagation();
  };
  const onDown = (e: Event) => {
    if (!box.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
  };
  let open = true;
  const close = Object.assign(
    () => {
      if (!open) return;
      open = false;
      box.remove();
      doc.removeEventListener("keydown", onKey, true);
      doc.removeEventListener("pointerdown", onDown, true);
      if (closeOpenMenu === close) closeOpenMenu = null;
      onClose?.();
    },
    { anchor },
  );
  closeOpenMenu = close;
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("pointerdown", onDown, true);
  box.focus();
  return {
    refresh: () => {
      if (open) draw();
    },
    close,
    get open() {
      return open;
    },
  };
}

export function closeMenus(): boolean {
  if (!closeOpenMenu) return false;
  closeOpenMenu();
  return true;
}

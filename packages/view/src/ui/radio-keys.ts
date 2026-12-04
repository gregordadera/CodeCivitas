/**
 * Choice groups of the window with the arrow keys, as the WAI-ARIA pattern "radio group" asks: one stop of the Tab key
 * per group (the chosen entry, else the first), and the arrows move to the next or previous entry and choose it.
 *
 * The window builds its groups as buttons with `role="radio"` in a `role="radiogroup"` (settings, filters, the card,
 * the postcard, the tour editor), many of them written anew after a choice. So this works for the whole page from
 * one place: a watcher of the page keeps the Tab stops right, one key handler moves and chooses, and the focus finds
 * the group again when the choice wrote it anew. The steps without DOM are tested in Node.
 */

/** The entry the arrow `key` goes to from entry `at` of `count`, round at both ends; null for any other key. */
export function radioStep(key: string, at: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === "ArrowRight" || key === "ArrowDown") return at < 0 ? 0 : (at + 1) % count;
  if (key === "ArrowLeft" || key === "ArrowUp") return at < 0 ? count - 1 : (at - 1 + count) % count;
  return null;
}

/** The entry of a group the Tab key stops at: the chosen one, else the first that can be chosen; -1 for none. */
export function tabStopOf(entries: readonly { checked: boolean; disabled: boolean }[]): number {
  const chosen = entries.findIndex((e) => e.checked && !e.disabled);
  return chosen >= 0 ? chosen : entries.findIndex((e) => !e.disabled);
}

const GROUP = "[role='radiogroup']";
const RADIO = "[role='radio']";

/** The entries of a group, not those of a group inside it. */
function radiosOf(group: Element): HTMLElement[] {
  return [...group.querySelectorAll<HTMLElement>(RADIO)].filter((r) => r.closest(GROUP) === group);
}

const disabledOf = (r: HTMLElement) => (r as HTMLButtonElement).disabled === true || r.getAttribute("aria-disabled") === "true";

/** Sets the one Tab stop of a group. */
function setTabStop(group: Element): void {
  const radios = radiosOf(group);
  const stop = tabStopOf(radios.map((r) => ({ checked: r.getAttribute("aria-checked") === "true", disabled: disabledOf(r) })));
  radios.forEach((r, k) => {
    const index = k === stop ? 0 : -1;
    if (r.tabIndex !== index) r.tabIndex = index;
  });
}

/**
 * Gives every choice group of `doc` one Tab stop and the arrow keys, now and for every group written later. Call
 * once; returns a function that stops it.
 */
export function attachRadioGroups(doc: Document): () => void {
  const view = doc.defaultView;
  for (const group of doc.querySelectorAll(GROUP)) setTabStop(group);
  const observer = new (view?.MutationObserver ?? MutationObserver)((records) => {
    const groups = new Set<Element>();
    for (const record of records) {
      if (record.type === "attributes") {
        const group = (record.target as Element).closest?.(GROUP);
        if (group) groups.add(group);
        continue;
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        const el = node as Element;
        const group = el.closest(GROUP);
        if (group) groups.add(group);
        for (const inner of el.querySelectorAll(GROUP)) groups.add(inner);
      }
    }
    for (const group of groups) if (group.isConnected) setTabStop(group);
  });
  observer.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-checked", "disabled", "aria-disabled"] });

  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const radio = e.target instanceof Element ? e.target.closest<HTMLElement>(RADIO) : null;
    const group = radio?.closest(GROUP);
    if (!radio || !group) return;
    const all = radiosOf(group);
    const usable = all.filter((r) => !disabledOf(r) && r.getClientRects().length > 0);
    const step = radioStep(e.key, usable.indexOf(radio), usable.length);
    if (step === null) return;
    // The arrows are the group's: they neither drive the city nor step through a tour.
    e.preventDefault();
    e.stopPropagation();
    const next = usable[step]!;
    if (next === radio) return;
    const index = all.indexOf(next);
    const label = group.getAttribute("aria-label");
    const ordinal = [...doc.querySelectorAll(GROUP)].indexOf(group);
    next.focus();
    if (next.getAttribute("aria-checked") !== "true") next.click();
    // A choice may write the group anew: the focus goes to the same entry of the new one.
    const refocus = () => {
      if (next.isConnected) return;
      const groups = [...doc.querySelectorAll(GROUP)];
      const again = groups.find((g) => label !== null && g.getAttribute("aria-label") === label && radiosOf(g).length === all.length) ?? groups[ordinal];
      const radios = again ? radiosOf(again) : [];
      if (radios.length === all.length) radios[index]?.focus();
    };
    refocus();
    (view?.requestAnimationFrame ?? ((f: () => void) => setTimeout(f, 16)))(() => refocus());
  };
  // On the window, in the capture phase: before every handler of the document (driving, the tour, the guide's count of
  // camera moves).
  const target: Pick<EventTarget, "addEventListener" | "removeEventListener"> = view ?? doc;
  target.addEventListener("keydown", onKey as EventListener, true);
  return () => {
    observer.disconnect();
    target.removeEventListener("keydown", onKey as EventListener, true);
  };
}

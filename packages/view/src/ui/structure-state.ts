/**
 * What the panel Structure keeps across a reload of the page: whether it was open, and per
 * solution the view chosen and the entries expanded. Kept in the window's `localStorage` (per origin; the server's
 * fixed port keeps it), under a short hash of the solution, never its path. Without DOM, tested in Node.
 *
 * Every access may fail (storage off, full, a private window, a broken value): then nothing is kept and the panel
 * works as it would without. The amount is bounded: at most `MAX_KEYS` expanded entries in all, the solutions used
 * longest ago go first, and within one solution the entries opened longest ago.
 */

export const STRUCTURE_STORAGE_KEY = "codecivitas.structure";
/** Expanded entries kept in all, over every solution. */
export const MAX_KEYS = 4000;
/** Solutions kept. */
export const MAX_SOLUTIONS = 12;

export interface StructureMemory {
  open: boolean;
  view: string;
  expanded: string[];
}

interface Stored {
  v: 1;
  open: boolean;
  solutions: Record<string, { at: number; view: string; expanded: string[] }>;
}

/** The part of `Storage` that is used. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function read(store: KeyValueStore | null): Stored {
  const empty: Stored = { v: 1, open: false, solutions: {} };
  if (!store) return empty;
  try {
    const raw = store.getItem(STRUCTURE_STORAGE_KEY);
    if (!raw) return empty;
    const data = JSON.parse(raw) as Partial<Stored> | null;
    if (!data || typeof data !== "object" || data.v !== 1 || typeof data.solutions !== "object" || data.solutions === null) return empty;
    const solutions: Stored["solutions"] = {};
    for (const [key, s] of Object.entries(data.solutions)) {
      if (!s || typeof s !== "object" || !Array.isArray(s.expanded)) continue;
      solutions[key] = { at: Number.isFinite(s.at) ? s.at : 0, view: typeof s.view === "string" ? s.view : "", expanded: s.expanded.filter((k): k is string => typeof k === "string") };
    }
    return { v: 1, open: data.open === true, solutions };
  } catch {
    return empty;
  }
}

/** What was kept for this solution (`solution`: its hash), or the defaults. */
export function loadStructureMemory(store: KeyValueStore | null, solution: string): StructureMemory {
  const data = read(store);
  const s = data.solutions[solution];
  return { open: data.open, view: s?.view ?? "", expanded: s?.expanded ?? [] };
}

/**
 * Keeps the memory of one solution (the most recent now) and whether the panel is open. Trims to the bounds. Returns
 * whether it could be written.
 */
export function saveStructureMemory(store: KeyValueStore | null, solution: string, memory: StructureMemory, now: number): boolean {
  if (!store) return false;
  const data = read(store);
  data.open = memory.open;
  // The newest entries last in a set's order: keep the end.
  const own = memory.expanded.length > MAX_KEYS ? memory.expanded.slice(memory.expanded.length - MAX_KEYS) : memory.expanded;
  data.solutions[solution] = { at: now, view: memory.view, expanded: own };
  const order = Object.entries(data.solutions).sort((a, b) => b[1].at - a[1].at);
  const kept: Stored["solutions"] = {};
  let budget = MAX_KEYS;
  for (const [key, s] of order.slice(0, MAX_SOLUTIONS)) {
    if (key !== solution && s.expanded.length > budget) continue;
    kept[key] = s;
    budget -= s.expanded.length;
  }
  data.solutions = kept;
  try {
    store.setItem(STRUCTURE_STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/** Only whether the panel is open (before any solution is known). */
export function saveStructureOpen(store: KeyValueStore | null, open: boolean): boolean {
  if (!store) return false;
  const data = read(store);
  if (data.open === open) return true;
  data.open = open;
  try {
    store.setItem(STRUCTURE_STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

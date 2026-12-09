/**
 * Which window leads and which confirmed scene counts for the shared scene, as pure rules beside `ViewHub`.
 *
 * - **A new input leads.** A window that follows takes the lead when it reports a user action newer than any it
 *   reported before (`newestAction`, view clock). Its history of actions travels with every state report, so the same
 *   report sent again (a resend, a timer, a reconnect) is no new input and leaves the lead where it is.
 * - **Scenes count in the order sent.** Scenes go to the leading window with a running `seq`; the window applies them
 *   in that order, each a partial change of what the one before left. Confirmations may come back in another order (a
 *   long camera flight is confirmed late), so a confirmation sets only the fields that no scene sent after it and
 *   confirmed already set (`SceneLedger`): a late confirmation does not undo a newer scene.
 * - **The user's own change is newer still.** When the leading window reports a new user action and shows a field
 *   other than the scenes still waiting for their confirmation would leave it (`changedFields`), the user changed that
 *   field after those scenes were sent: their confirmations no longer set it. Other fields of the same scenes still
 *   count, and a report sent again without a new action holds nothing back.
 * - **Only from the window that led throughout.** A confirmation changes the shared scene only when the window it was
 *   sent to has led without a break since (`term` of the hub): after a change of lead, what the new lead shows is the
 *   shared scene, and the agent's request still gets its own report.
 */

import type { ResolvedScene, Scene, UserAction } from "@codecivitas/core";

/** The newest user action a view reports (view clock, ms); 0 without one. */
export function newestAction(actions: readonly Pick<UserAction, "at">[] | undefined): number {
  let newest = 0;
  for (const a of actions ?? []) if (typeof a?.at === "number" && Number.isFinite(a.at) && a.at > newest) newest = a.at;
  return newest;
}

/** The fields a scene sets: those present (a field set to null clears, so it sets too). */
function fieldsOf(scene: Scene): string[] {
  return Object.entries(scene)
    .filter(([, v]) => v !== undefined)
    .map(([k]) => k);
}

/** A field's value as compared: the same value gives the same text, whatever the order of its keys. */
function valueKey(value: unknown): string {
  return JSON.stringify(value ?? null, (_k, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  );
}

/**
 * The fields of `fields` in which the window shows (`shown`) other than expected (`expected`: the shared scene with the
 * open scenes applied in order).
 */
export function changedFields(expected: ResolvedScene, shown: ResolvedScene, fields: Iterable<string>): string[] {
  const out: string[] = [];
  const e = expected as unknown as Record<string, unknown>;
  const s = shown as unknown as Record<string, unknown>;
  for (const f of new Set(fields)) if (valueKey(e[f]) !== valueKey(s[f])) out.push(f);
  return out;
}

/** The confirmed scenes of the leading window, and the user's changes there, that a confirmation still open may come before. */
export class SceneLedger {
  /** Per `seq` of a confirmed scene, the fields it set. */
  private readonly confirmed = new Map<number, ReadonlySet<string>>();
  /** Per `seq` of the newest scene sent before a change of the user, the fields the user changed. */
  private readonly user = new Map<number, Set<string>>();

  /**
   * The part of the scene `seq` that its confirmation sets now: the scene without the fields that a scene sent later
   * and confirmed already set, and without those the user changed after it was sent. Records the scene as confirmed.
   */
  confirm(seq: number, scene: Scene): Scene {
    const later = new Set<string>();
    for (const [s, fields] of this.confirmed) if (s > seq) for (const f of fields) later.add(f);
    for (const [after, fields] of this.user) if (after >= seq) for (const f of fields) later.add(f);
    const fields = fieldsOf(scene);
    this.confirmed.set(seq, new Set(fields));
    const out: Record<string, unknown> = {};
    for (const f of fields) if (!later.has(f)) out[f] = (scene as Record<string, unknown>)[f];
    return out as Scene;
  }

  /**
   * The user changed `fields` in the leading window after the scenes up to `after` were sent: a confirmation of one of
   * them that comes now no longer sets these fields.
   */
  userChanged(after: number, fields: Iterable<string>): void {
    const set = this.user.get(after) ?? new Set<string>();
    for (const f of fields) set.add(f);
    if (set.size > 0) this.user.set(after, set);
  }

  /**
   * Forgets what no open scene needs: a confirmation can only come for an open scene, so only confirmed scenes sent
   * after the oldest open one (`oldestOpen`, null: none is open) can still stand before it.
   */
  prune(oldestOpen: number | null): void {
    if (oldestOpen === null) {
      this.confirmed.clear();
      this.user.clear();
      return;
    }
    for (const s of this.confirmed.keys()) if (s < oldestOpen) this.confirmed.delete(s);
    // A change after `after` holds back scenes up to `after`: none of them is open any more.
    for (const after of this.user.keys()) if (after < oldestOpen) this.user.delete(after);
  }

  /** A new lead: nothing confirmed before counts against what comes now. */
  clear(): void {
    this.confirmed.clear();
    this.user.clear();
  }
}

/**
 * Keys of the lenses, without DOM: tested in Node.
 *
 * The digits 0 to 9 open ten lenses (`window/input.ts`, `ui/cockpit.ts`). The three lenses Domain, Health and Security
 * take Shift with the digits 1, 2 and 3, in the order of the catalog (Domain under "Understand", then Health and
 * Security under "Assess"). Effects and Wiring take Shift with 4 and 5: they type "$" and "%" on a
 * US or German layout, which the window does not listen to either.
 *
 * Decisions:
 *
 * - **By the key's place, not its character.** Shift+1 types "!" on a US or German layout, so the place
 *   (`KeyboardEvent.code`, "Digit1") decides. Shift+7 would type "/" on a German layout, which opens the search: only
 *   the places 1 to 5 are used, which type no character the window listens to.
 * - **A digit stays a digit.** On a French (AZERTY) layout the digits themselves need Shift: a key that types a digit
 *   keeps its lens of 0 to 9, so the new keys never take an old lens away there.
 * - **Letters were not taken.** The free ones (G, H, J, K, N, O, U, V, X, Y) name none of the three in both languages
 *   (Domain/Fachbereich, Health/Zustand, Security/Sicherheit), and D and S drive. Shift with a letter drives fast.
 * - **Fields keep their keys**: the window asks before (`typing`), as for every other key.
 */

import type { Lens } from "@codecivitas/core";

/** The lenses on Shift with a digit, by the key's place. */
export const SHIFT_LENS_KEYS: Readonly<Record<string, Lens>> = { Digit1: "domain", Digit2: "health", Digit3: "security", Digit4: "effects", Digit5: "wiring" };

/** The digit a lens takes with Shift ("1"), or null. */
export function shiftDigitOf(lens: Lens): string | null {
  for (const [code, l] of Object.entries(SHIFT_LENS_KEYS)) if (l === lens) return code.slice("Digit".length);
  return null;
}

/** The lens of a key press with Shift and a digit, or null (another key, another modifier, or a digit typed). */
export function shiftLensOf(e: { key: string; code: string; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }): Lens | null {
  if (!e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return null;
  if (/^[0-9]$/.test(e.key)) return null;
  return SHIFT_LENS_KEYS[e.code] ?? null;
}

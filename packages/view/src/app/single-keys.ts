/**
 * The setting "Single-key shortcuts" (WCAG 2.1.4), without DOM: tested in Node.
 *
 * The window acts on letters, digits and signs without Ctrl, Alt or Cmd (C the code, 1 to 9 the lenses, / the search,
 * W A S D Q E driving, V the sound, G the guide's card). A speech input or a stray key can trigger them. The setting
 * turns all of them off; keys with Ctrl, Alt or Cmd, Esc, the arrows, Home, Backspace, Page Up/Down, Enter, Space and
 * F6 stay, and so does every key in a field, the editor, a select list or the tree, which never were shortcuts.
 * Kept in a cookie as the other settings of the window; on unless it was switched off. While off, the texts leave
 * out their hints at single keys (`setKeyHints`) and the page hides the key at a button (`kbd`, not "Ctrl K").
 */

import { setKeyHints } from "../i18n/i18n.js";

/** The cookie of the setting: "0" off, anything else on. */
export const SINGLE_KEYS_COOKIE = "codecivitas_single_keys";

let allowed = true;

/** The setting as stored: on unless "0". */
export function singleKeysFromStore(stored: string | null): boolean {
  return stored !== "0";
}

/** Whether single-key shortcuts act now. */
export function singleKeysOn(): boolean {
  return allowed;
}

/** Switches single-key shortcuts on or off for the page (the window stores the setting), and with them the hints. */
export function setSingleKeys(on: boolean): void {
  allowed = on;
  setKeyHints(on);
}

/** The part of a key event the setting looks at. */
export interface SingleKeyEvent {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/** A press that types one character (a letter, a digit, a sign; with or without Shift) and no Ctrl, Alt or Cmd. */
export function isSingleKeyShortcut(e: SingleKeyEvent): boolean {
  return !e.ctrlKey && !e.altKey && !e.metaKey && [...e.key].length === 1 && e.key !== " ";
}

/** True when the press is a single-key shortcut and those are switched off: the window does nothing with it. */
export function singleKeyBlocked(e: SingleKeyEvent): boolean {
  return !allowed && isSingleKeyShortcut(e);
}

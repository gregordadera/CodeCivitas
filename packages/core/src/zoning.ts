/**
 * Zoning: what a type is as a building and where it should stand, as chosen by the user or suggested by the
 * agent. The server keeps it per solution; the layout takes it as an input beside the city plan, so the same model,
 * the same plan and the same zoning give the same city, byte for byte. Without zoning the layout is what it was.
 *
 * Who decides the form of a building, strongest first:
 *
 * 1. A fact of the kind or the project that is the whole story: an interface stays an open framework, an enum a
 *    kiosk, a delegate a shed, a type in a test project a school. Zoning never overrules these: the roof and the
 *    test zone already say so, and a building that claimed otherwise would lie about the code.
 * 2. The user (`explicit`): the human steers. The user also overrules a role that the model states as a fact
 *    ("Controller"): the role says which technical part a type is, the user says what it is for in this city.
 * 3. A role that the model states as a fact or that someone wrote down (`fact`, `explicit`). The agent does not
 *    overrule the analyser (facts from the analyser, words from the AI).
 * 4. The agent (`inferred`, but asked for): it may have read the code, so it goes before the rules.
 * 5. The rules of `classifyBuilding`: names, inferred roles, the project, records and static classes, the office.
 *
 * A form from the user is no guess; a form from the agent stays one (paler details, "suggested by …" in the card).
 *
 * Where a building stands inside its district (`place`) and where a district stands in its city or parent district
 * (`ring`) never cross a border: containment stays hard.
 */

import type { TypeKind } from "./model.js";
import type { TypeZoning, ZoningChoice } from "./protocol.js";
import { BUILDING_FORMS, type BuildingForm, type FormResult } from "./townscape.js";

/** Where a building stands in its district: at the square (the middle of the built-up part), as laid out, at the edge. */
export const ZONE_PLACES = ["square", "normal", "edge"] as const;
export type ZonePlace = (typeof ZONE_PLACES)[number];

/** Where a district stands among its siblings: core (inside), middle, edge (outside) (`LayoutZoning.ringForm`). */
export const ZONE_RINGS = ["core", "middle", "edge"] as const;
export type ZoneRing = (typeof ZONE_RINGS)[number];

/** Zoning of one type, as the layout reads it: each field already decided between user and agent. */
export interface ZonedType {
  /** Form the user chose. */
  user?: BuildingForm;
  /** Form the agent suggested; counts only where the user chose none. */
  agent?: BuildingForm;
  place?: ZonePlace;
}

/** Input of the layout (`LayoutOptions.zoning`). Empty maps are the same as no zoning. */
export interface LayoutZoning {
  /** By type ID. */
  types?: ReadonlyMap<string, ZonedType>;
  /** By district ID (`~…`). */
  districts?: ReadonlyMap<string, ZoneRing>;
  /**
   * How the districts of a group with rings are packed: `around` a middle (core inside, edge outside; the default) or
   * in `bands` from north to south (core north, edge south; the earlier substitute form). Changes nothing by itself.
   */
  ringForm?: RingForm;
}

/** How districts with rings are packed (`LayoutZoning.ringForm`). */
export type RingForm = "around" | "bands";

/** True if the zoning would change anything at all. */
export function hasZoning(zoning: LayoutZoning | null | undefined): zoning is LayoutZoning {
  return !!zoning && ((zoning.types?.size ?? 0) > 0 || (zoning.districts?.size ?? 0) > 0);
}

/**
 * Keys of the forms a user or an agent can choose for a type: all but framework, kiosk and school, which
 * say a fact of the code (an interface, an enum, a test). A class drawn as one of them would lie about what it is.
 */
export const ZONING_FORM_KEYS: readonly string[] = BUILDING_FORMS.map((f) => f.key).filter((k) => k !== "frame" && k !== "kiosk" && k !== "school");

/** The form of a key ("post"), or undefined. */
export function formOfKey(key: string): BuildingForm | undefined {
  return BUILDING_FORMS.find((f) => f.key === key)?.form;
}

/** A form that no zoning overrules: the kind or the test project is the whole story. */
export function formIsFixed(rule: FormResult, kind: TypeKind): boolean {
  if (rule.by === "test") return true;
  return rule.by === "kind" && (kind === "interface" || kind === "enum" || kind === "delegate");
}

/**
 * The form of a building with its zoning, by the order in the module comment. `rule` is what `classifyBuilding`
 * said; it is returned unchanged when the zoning does not decide.
 */
export function zonedForm(rule: FormResult, kind: TypeKind, zoned: ZonedType | undefined): FormResult {
  if (!zoned || formIsFixed(rule, kind)) return rule;
  if (zoned.user !== undefined) return { form: zoned.user, guessed: false, by: "user" };
  // A role the model states or someone wrote down is no guess; the agent leaves it.
  if (rule.by === "role" && !rule.guessed) return rule;
  if (zoned.agent !== undefined) return { form: zoned.agent, guessed: true, by: "agent" };
  return rule;
}

/** One line of the card about the zoning; `agent` lines are words of the AI and are drawn as such. */
export interface ZoningCardLine {
  text: string;
  agent: boolean;
}

const PLACE_WORDS: Readonly<Record<string, string>> = {
  square: "at the square of its district",
  normal: "where the layout puts it",
  edge: "at the edge of its district",
};

/**
 * What the card says about the zoning of a type: "Building: post office, set by you", or "✦ Building: customs gate at
 * the edge of its district, suggested by Claude: calls the payment provider". `shown` is the word of the form the city
 * shows, for a choice a fact of the model overrules; `agent` names the agent when the entry does not.
 */
export function zoningCardLines(zoning: TypeZoning, shown: string, agent: string | null): ZoningCardLine[] {
  const by = (c: ZoningChoice) => (c.by === "user" ? "set by you" : `suggested by ${c.agent ?? agent ?? "your agent"}`);
  const why = (c: ZoningChoice) => (c.reason ? (c.by === "user" ? ` (${c.reason})` : `: ${c.reason}`) : "");
  const line = (c: ZoningChoice, what: string, after = ""): ZoningCardLine => ({ text: `${c.by === "agent" ? "✦ " : ""}${what}, ${by(c)}${why(c)}${after}`, agent: c.by === "agent" });
  const { form, place } = zoning;
  const formWord = form ? (BUILDING_FORMS.find((f) => f.key === form.value)?.word ?? form.value) : "";
  const overruled = form?.overruled ? `; the model keeps it ${/^[aeiou]/i.test(shown) ? "an" : "a"} ${shown}` : "";
  const placeWord = place ? (PLACE_WORDS[place.value] ?? place.value) : "";
  if (form && place && form.by === place.by && form.agent === place.agent && form.reason === place.reason) return [line(form, `Building: ${formWord} ${placeWord}`, overruled)];
  const out: ZoningCardLine[] = [];
  if (form) out.push(line(form, `Building: ${formWord}`, overruled));
  if (place) out.push(line(place, `Stands ${placeWord}`));
  return out;
}

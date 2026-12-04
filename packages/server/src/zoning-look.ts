/**
 * What `look` says about the zoning: one line, so the agent learns how the user reads the city. It counts the
 * choices of the user and the suggestions of agents and names a few of the user's choices in the user's words of the
 * city ("the user made OrderSync a post office"). Nothing when the zoning is empty.
 */

import { buildingFormWord, formOfKey } from "@codecivitas/core";
import { simpleName, type ZoningEntry } from "./zoning.js";

/** User choices named in full; the rest are counted. */
const LOOK_EXAMPLES_MAX = 5;

const PLACE_WORDS: Record<string, string> = { square: "at the square of its district", normal: "where the layout puts it", edge: "at the edge of its district" };
const RING_WORDS: Record<string, string> = { core: "in the core", middle: "in the middle", edge: "at the edge" };

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

/** What the user chose for one entry, as a clause: "made OrderSync a post office at the edge of its district". */
function userClause(e: ZoningEntry): string | null {
  const u = e.user;
  if (!u) return null;
  const name = e.kind === "district" ? e.name : simpleName(e.name);
  if (e.kind === "district") return u.ring ? `put the namespace ${name} ${RING_WORDS[u.ring]}` : null;
  const form = u.form !== undefined && formOfKey(u.form) !== undefined ? article(buildingFormWord(formOfKey(u.form)!)) : null;
  const place = u.place ? PLACE_WORDS[u.place] : null;
  if (form && place) return `made ${name} ${form} ${place}`;
  if (form) return `made ${name} ${form}`;
  return place ? `put ${name} ${place}` : null;
}

/**
 * The line of `look`. `known` tells whether the model now has the target of an entry (an entry outlives a rename it
 * could not follow).
 */
export function zoningLook(entries: readonly ZoningEntry[], known: (id: string) => boolean): string[] {
  if (entries.length === 0) return [];
  const byUser = entries.filter((e) => e.user);
  // An agent that only confirmed the rules ("keep") suggested nothing; it is counted apart.
  const confirmsOnly = (e: ZoningEntry) => e.agent !== undefined && e.agent.form === undefined && e.agent.place === undefined && e.agent.ring === undefined && e.agent.keep === true;
  const byAgent = entries.filter((e) => e.agent && !confirmsOnly(e));
  const confirmed = entries.filter(confirmsOnly).length;
  const gone = entries.filter((e) => !known(e.target)).length;
  const counts = [`${byUser.length} set by the user`, `${byAgent.length} suggested by an agent`];
  if (confirmed > 0) counts.push(`${confirmed} kept by an agent as the rules have them`);
  if (gone > 0) counts.push(`${gone} not in the model now`);
  let line = `Zoning (${counts.join(", ")}).`;
  const clauses = byUser.filter((e) => known(e.target)).map(userClause).filter((c): c is string => c !== null);
  if (clauses.length > 0) {
    const more = clauses.length - LOOK_EXAMPLES_MAX;
    line += ` The user ${clauses.slice(0, LOOK_EXAMPLES_MAX).join("; ")}${more > 0 ? `; and ${more} more` : ""}.`;
  }
  if (byUser.length > 0) line += " What the user set stays; read the city that way.";
  return [line];
}

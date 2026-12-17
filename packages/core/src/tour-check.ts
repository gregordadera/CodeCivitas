/**
 * The check of curated tours for a team: what `codecivitas tours check` prints and the panel Tours shows per tour.
 * Pure logic; reading the files is the server's (`tour-files.ts`, the same reader the window uses).
 *
 * A tour file has a problem when it cannot play (broken JSON, another schema, no station that can play), when reading
 * it changed something (a field left out or cut: the file is not what it says), or when a station names a symbol the
 * model lacks (outdated). Without a model only the format can be checked. A model that carries no member data cannot
 * say whether a member is still there: such members are named as not checked, never as outdated, as long as their type
 * is in the model.
 */

import type { Model } from "./model.js";
import { pathMemberRef } from "./path-ids.js";
import { symbolIndexOf } from "./proposal.js";
import type { SymbolRef } from "./scene.js";
import { checkTourSymbols, hasMemberData, memberRefOwner, type Tour, type TourLevel, type TourOrigin, type TourRefFound } from "./tour.js";

/** What the check found for one file. */
export interface TourFileCheck {
  /** File name without `.tour.json`. */
  name: string;
  /** Null when the file cannot play (`problems` says why). */
  title: string | null;
  stations: number;
  /** What reading changed or why it cannot play; never a quote of the file. */
  problems: string[];
  /** Outdated stations (1-based) with the refs the model lacks; empty without a model. */
  outdated: { station: number; missing: SymbolRef[] }[];
  /**
   * Stations (1-based) naming members the model cannot answer for: it carries no member data, their type is there.
   * Not a problem: `ok` stays as it is. Absent when there are none.
   */
  unchecked?: { station: number; members: SymbolRef[] }[];
  /** The file can play and nothing is wrong with it. */
  ok: boolean;
  /**
   * Translations marked possibly outdated (`TourText.stale`: the station's own text changed after them), 1-based
   * stations. Not a problem: `ok` stays as it is; the check names them so a team can look. Absent when there are none.
   */
  staleTexts?: { station: number; lang: string; level?: TourLevel }[];
  /**
   * Who stands behind the words, from the file as read: its origin, its author (the reviewer when
   * `reviewed`) and the author of the draft a person reviewed (`draftedBy`). Absent when the file cannot play or
   * names nobody.
   */
  origin?: TourOrigin;
  author?: string;
  draftedBy?: string;
}

/** The check of one tour file as `readTour` read it; `exists` null: no model, the format only. */
export function checkTourFile(name: string, read: { tour: Tour | null; problems: readonly string[] }, exists: ((ref: SymbolRef) => TourRefFound) | null): TourFileCheck {
  const tour = read.tour;
  const checks = tour && exists ? checkTourSymbols(tour.stations, exists) : [];
  const outdated = checks.flatMap((c, i) => (c.missing.length > 0 ? [{ station: i + 1, missing: c.missing }] : []));
  const unchecked = checks.flatMap((c, i) => (c.unchecked && c.unchecked.length > 0 ? [{ station: i + 1, members: c.unchecked }] : []));
  const out: TourFileCheck = { name, title: tour?.title ?? null, stations: tour?.stations.length ?? 0, problems: [...read.problems], outdated, ok: tour !== null && read.problems.length === 0 && outdated.length === 0 };
  if (unchecked.length > 0) out.unchecked = unchecked;
  const stale = (tour?.stations ?? []).flatMap((s, i) => (s.texts ?? []).filter((t) => t.stale).map((t) => ({ station: i + 1, lang: t.lang, ...(t.level ? { level: t.level } : {}) })));
  if (stale.length > 0) out.staleTexts = stale;
  if (tour) {
    out.origin = tour.origin;
    if (tour.author) out.author = tour.author;
    if (tour.draftedBy) out.draftedBy = tour.draftedBy;
  }
  return out;
}

/**
 * Does a ref name something in the model, exactly (an ambiguous name does not)? As the server checks a station: the
 * symbol index (types, namespaces, projects), else a member by ID or as "Type.Member" (the type unambiguous, the member
 * by name, then by name in any case). A model without member data (`hasMemberData`) answers "unchecked" for a member
 * whose type it has.
 */
export function modelRefExists(model: Model): (ref: SymbolRef) => TourRefFound {
  const index = symbolIndexOf(model);
  const withMembers = hasMemberData(model);
  let members: { ids: Set<string>; byType: Map<string, string[]> } | null = null;
  const types = new Set(model.types.map((t) => t.id));
  const typeOf = (nameOrId: string): string | null => {
    const r = index.resolve(nameOrId);
    return r.ok && r.ids.length === 1 && types.has(r.ids[0]!) ? r.ids[0]! : null;
  };
  const memberLookup = () => {
    if (members) return members;
    const ids = new Set<string>();
    const byType = new Map<string, string[]>();
    for (const m of model.members ?? []) {
      ids.add(m.id);
      const list = byType.get(m.type);
      if (list) list.push(m.name);
      else byType.set(m.type, [m.name]);
    }
    return (members = { ids, byType });
  };
  return (ref) => {
    if (typeof ref !== "string") return false;
    if (index.resolve(ref).ok) return true;
    if (!withMembers) return memberRefOwner(ref, typeOf) !== null ? "unchecked" : false;
    const { ids, byType } = memberLookup();
    if (ids.has(ref)) return true;
    // A member ID names one overload: exactly, or it is gone (as `tourSymbolLookup` reads it for the document).
    if (ref.startsWith("m:")) return false;
    const path = pathMemberRef(ref);
    if (path) {
      const owner = typeOf(path.owner);
      const list = owner === null ? [] : (byType.get(owner) ?? []);
      return list.includes(path.name) || list.some((n) => n.toLowerCase() === path.name.toLowerCase());
    }
    const dot = ref.lastIndexOf(".");
    if (dot <= 0) return false;
    const owner = typeOf(ref.slice(0, dot));
    if (owner === null) return false;
    const name = ref.slice(dot + 1).replace(/\(.*$/, "");
    const list = byType.get(owner) ?? [];
    return list.includes(name) || list.some((n) => n.toLowerCase() === name.toLowerCase());
  };
}

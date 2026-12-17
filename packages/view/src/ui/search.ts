/**
 * Search ("search first"): finds cities, districts and buildings of the loaded city package by name, and
 * the commands of the window. Runs in the view on the package it already holds; no request to the server.
 *
 * Ranking, best first, on the last segment of a dotted name ("Core" of "Shop.Core", as the city shows it):
 *   exact name · name starts with the query · initials ("IS" → InvoiceService) · a word inside the name starts with
 *   it ("service" → InvoiceService) · name contains it · only an earlier segment of the name has it ("mix" in
 *   "ColorMixer.Lab.Core") · only the location contains it. A query with a dot is matched against the whole name.
 * More words narrow the location: "billing invoice" finds invoice types below something called billing.
 * Full names: a query with a dot is also matched against the full namespace of a district and
 * the qualified name of a type ("Shop.Billing", "Shop.Billing.InvoiceService", "Billing.Inv"), which the labels of
 * the city do not show. It only adds hits; an exact full name counts as an exact name. What lies inside a namespace
 * named in full comes after it, like any other location match.
 * A prefix or word match that runs into the next word of the name with only its first letter ("Analyzer" in
 * "AnalyzeReuseProfileNoteTests"), or against the capitals the query was typed with, counts as "contains": the name
 * has no word there that the query means.
 * Tests: an exact name counts as it is; a prefix, initials or word match of a type in a test project comes after those
 * of production ("Analyzer": CodeAnalyzer before AnalyzerThen of the tests), but before what only contains the query.
 * Ties: production before tests, landmarks first, then the shorter name, then cities before districts before
 * buildings, then the taller.
 *
 * IDs in path form (a provider for TypeScript and JavaScript: `t:<package>|<module>#<Type>`): the name of a building is
 * its whole name, a dot in it belongs to a file name ("order.service"); a full name splits at "/", "#" and "|" as at
 * dots, and a query with "#" or "|" is a full name, not a location.
 *
 * Folded types (`CityPackage.folded`, pure data types folded into the building of their file) are found like buildings,
 * by their own name, in the place of their host and below it ("player › types"); a hit names them and leads to the host.
 *
 * Target: first hits in under 100 ms. One linear pass over plain strings; the index is built once per
 * city package.
 */

import { Flag, foldedTypes, NodeKind, type CityPackage, type FoldedType } from "@codecivitas/core";
import { placeText } from "./places.js";

export interface SearchHit {
  /** The node to select and fly to; for a folded type the building it is folded into. */
  index: number;
  /** Only for a folded type (`CityPackage.folded`): its ID, which the selection takes, and what it is ("interface"). */
  folded?: { id: string; what: string };
  label: string;
  kind: NodeKind;
  /** Location without the land, e.g. "Shop.Core › Billing". Empty for cities directly on the land. */
  where: string;
  /** Lower is better; see the ranking in the header. */
  score: number;
}

export const SEARCH_LIMIT = 50;

/** Score for a match only in an earlier segment of a dotted name: "mix" in "ColorMixer.SelectionLab.Core". */
const EARLIER_SEGMENT = 5;
/** Score for a match only in the location (path), not in the name. */
const LOCATION_ONLY = 6;
/** Score for a match that only contains the query (also a prefix or word match that runs into the next word). */
const CONTAINS = 4;

/**
 * The order of the lists: exact names of production, then of tests; prefix, initials and word matches of production,
 * then those of tests; then what only contains the query, has it in an earlier segment or in the location.
 */
function tierOf(score: number, test: boolean): number {
  if (score === 0) return test ? 1 : 0;
  if (score < CONTAINS) return test ? score + 4 : score + 1;
  return score + 4;
}
const TIERS = LOCATION_ONLY + 5;

/** Characters after which a part of a full name starts. */
const PART_START = new Set([".", "/", "#", "|"]);

/** True for a type ID in path form: its key (after "|") names a module with "/" or a type in it with "#". */
function pathFormId(id: string): boolean {
  if (!id.startsWith("t:")) return false;
  const key = id.slice(id.indexOf("|") + 1);
  return key.includes("#") || key.includes("/");
}

export class SearchIndex {
  private readonly lower: string[] = [];
  private readonly initials: string[] = [];
  private readonly words: number[][] = [];
  /** Where the last segment of the name starts (after its last dot), and its initials. */
  private readonly segment: number[] = [];
  private readonly segmentInitials: string[] = [];
  /** Lower-case labels of all ancestors below the land, joined by " ". */
  private readonly location: string[] = [];
  /** Lower-case full names (namespace of a district, qualified name of a type); filled when a query has a dot. */
  private qualified: string[] | null = null;
  /** A district with the name of the city or district it lies in: its hit would say the same as its parent's. */
  private readonly sameAsParent: Uint8Array;
  /** The city holds IDs in path form (see the header). */
  private pathCity = false;
  /** Folded types: entry `city.nodeCount + k` of the index is `folded[k]`. */
  private readonly folded: FoldedType[];
  /** Entries of the index: the nodes, then the folded types. */
  private readonly entries: number;

  constructor(private readonly city: CityPackage) {
    const n = city.nodeCount;
    this.folded = foldedTypes(city);
    this.entries = n + this.folded.length;
    this.sameAsParent = new Uint8Array(this.entries);
    // A city of IDs in path form names its buildings by their whole labels, also a module at the root of its package
    // ("next.config"). A provider writes one form for all its IDs; AICB's are dotted and have none.
    let pathCity = false;
    for (let i = 0; i < n && !pathCity; i++) pathCity = city.kind[i] === NodeKind.Building && pathFormId(city.strings[city.idRef[i]!] ?? "");
    this.pathCity = pathCity;
    // Names repeat a lot (Internal, Models, Options …): split each distinct name once.
    const split = new Map<string, { initials: string; words: number[]; segment: number; segmentInitials: string }>();
    for (let i = 0; i < this.entries; i++) {
      const label = this.labelOf(i);
      // A building whose ID is in path form is named by its whole label ("order.service"): no earlier segment.
      const whole = pathCity && city.kind[this.nodeOf(i)] === NodeKind.Building;
      const cacheKey = whole ? `\u0000${label}` : label;
      let parts = split.get(cacheKey);
      if (!parts) {
        const words = wordStarts(label);
        const segment = whole ? 0 : label.lastIndexOf(".") + 1;
        const initials = (from: number) => words.filter((k) => k >= from).map((k) => label[k]!).join("").toLowerCase();
        parts = { initials: initials(0), words, segment, segmentInitials: initials(segment) };
        split.set(cacheKey, parts);
      }
      this.lower.push(label.toLowerCase());
      this.initials.push(parts.initials);
      this.words.push(parts.words);
      this.segment.push(parts.segment);
      this.segmentInitials.push(parts.segmentInitials);
      // A folded type lies in its host: its location is the host's and the host itself.
      const p = i < n ? city.parent[i]! : this.folded[i - n]!.host;
      this.location.push(p <= 0 ? "" : (this.location[p] ? `${this.location[p]} ` : "") + this.lower[p]);
      if (i < n && p > 0 && city.kind[i] === NodeKind.District && (city.kind[p] === NodeKind.City || city.kind[p] === NodeKind.District) && label === this.labelOf(p)) this.sameAsParent[i] = 1;
    }
  }

  labelOf(i: number): string {
    const n = this.city.nodeCount;
    if (i >= n) return this.folded[i - n]!.name;
    return this.city.strings[this.city.labelRef[i]!] ?? "";
  }

  /** The node of an entry: the node itself, for a folded type its host. */
  private nodeOf(i: number): number {
    const n = this.city.nodeCount;
    return i < n ? i : this.folded[i - n]!.host;
  }

  /** Location of a node as shown in the hit list; see `placeText`. A folded type lies in its host. */
  whereOf(i: number): string {
    const n = this.city.nodeCount;
    if (i < n) return placeText(this.city, i);
    const host = this.folded[i - n]!.host;
    const where = placeText(this.city, host);
    return where ? `${where} › ${this.labelOf(host)}` : this.labelOf(host);
  }

  query(text: string, limit = SEARCH_LIMIT): SearchHit[] {
    // A full name in path form ("src/orders/cart#Cart", "@shop/web|src/orders/cart") is one word: "/" in it is no
    // step of a location.
    const trimmedText = text.trim();
    const pathName = /[#|]/.test(trimmedText) && !/\s/.test(trimmedText);
    const typed = pathName ? [trimmedText] : text.split(/[\s›>/]+/).filter((t) => t.length > 0);
    const tokens = typed.map((t) => t.toLowerCase());
    if (tokens.length === 0) return [];
    const last = tokens[tokens.length - 1]!;
    const lastTyped = typed[typed.length - 1]!;
    const narrow = tokens.slice(0, -1);
    const city = this.city;
    // One bucket per score: only the buckets needed for `limit` hits are sorted (a single letter matches almost
    // every name, and sorting all of them is what would make a large solution slow).
    const buckets: number[][] = Array.from({ length: TIERS }, () => []);
    const scores = new Map<number, number>();
    // The query as a full name: without a trailing dot, and only when it has a dot inside.
    const trimmed = last.replace(/\.+$/, "");
    const dotted = trimmed.includes(".") || pathName ? trimmed : "";
    for (let i = 1; i < this.entries; i++) {
      // A district named like its city (the root namespace of a project) is found as the city, not twice.
      if (this.sameAsParent[i]) continue;
      let score = this.nameScore(i, last, lastTyped);
      if (dotted && score !== 0) {
        const full = this.fullNameScore(i, dotted);
        if (full !== null && (score === null || full === 0)) score = full;
      }
      if (score === null) {
        // The last word only in the location: e.g. "billing" lists Billing itself first, then what is in it.
        if (narrow.length > 0 || !this.location[i]!.includes(last)) continue;
        score = LOCATION_ONLY;
      }
      if (narrow.length > 0) {
        const where = this.location[i]!;
        if (!narrow.every((t) => where.includes(t) || (t.includes(".") && this.fullNames()[i]!.includes(t)))) continue;
      }
      buckets[tierOf(score, (city.flags[this.nodeOf(i)]! & Flag.Test) !== 0)]!.push(i);
      scores.set(i, score);
    }
    const found: { index: number; score: number }[] = [];
    for (let tier = 0; tier < buckets.length && found.length < limit; tier++) {
      const bucket = buckets[tier]!.sort((a, b) => this.tieBreak(a, b));
      for (const index of bucket.slice(0, limit - found.length)) found.push({ index, score: scores.get(index)! });
    }
    const n = city.nodeCount;
    return found.map(({ index, score }) => {
      const node = this.nodeOf(index);
      const hit: SearchHit = { index: node, score, label: this.labelOf(index), kind: city.kind[node] as NodeKind, where: this.whereOf(index) };
      if (index >= n) hit.folded = { id: this.folded[index - n]!.id, what: this.folded[index - n]!.what };
      return hit;
    });
  }

  private nameScore(i: number, t: string, typed: string = t): number | null {
    const l = this.lower[i]!;
    if (l === t) return 0;
    // A query with a dot is a qualified name: the whole name counts.
    const from = t.includes(".") ? 0 : this.segment[i]!;
    if (from === 0) {
      if (l.startsWith(t) && !this.crosses(i, 0, typed)) return 1;
      if (t.length >= 2 && this.initials[i]!.startsWith(t)) return 2;
      if (this.words[i]!.some((w) => l.startsWith(t, w) && !this.crosses(i, w, typed))) return 3;
      if (l.includes(t)) return CONTAINS;
      return null;
    }
    if (l.length - from === t.length && l.startsWith(t, from)) return 0;
    if (l.startsWith(t, from) && !this.crosses(i, from, typed)) return 1;
    if (t.length >= 2 && this.segmentInitials[i]!.startsWith(t)) return 2;
    if (this.words[i]!.some((w) => w > from && l.startsWith(t, w) && !this.crosses(i, w, typed))) return 3;
    if (l.indexOf(t, from) >= 0) return CONTAINS;
    return l.includes(t) ? EARLIER_SEGMENT : null;
  }

  private fullNames(): string[] {
    if (this.qualified) return this.qualified;
    const city = this.city;
    const out: string[] = [];
    // The namespace each node lies in, taken from the derived district IDs ("~n:<project>|<namespace>").
    const space: string[] = [];
    for (let i = 0; i < city.nodeCount; i++) {
      const id = city.strings[city.idRef[i]!] ?? "";
      const p = city.parent[i]!;
      const inherited = p <= 0 ? "" : (space[p] ?? "");
      if (city.kind[i] === NodeKind.District && id.startsWith("~n:")) {
        space.push(id.slice(id.lastIndexOf("|") + 1).toLowerCase());
        out.push(space[i]!);
        continue;
      }
      space.push(inherited);
      if (city.kind[i] !== NodeKind.Building) {
        out.push("");
        continue;
      }
      // A type ID of the recommended form carries the qualified name; else namespace of the district and name.
      const bar = id.startsWith("t:") ? id.indexOf("|") : -1;
      // In path form the qualified name is the whole ID after "t:", with its package ("@shop/web|src/orders/cart").
      out.push(bar >= 0 ? (this.pathCity ? id.slice(2) : id.slice(bar + 1)).toLowerCase() : inherited ? `${inherited}.${this.lower[i]}` : "");
    }
    // A folded type by its own ID, in the form of the buildings beside it.
    for (let k = 0; k < this.folded.length; k++) {
      const id = this.folded[k]!.id;
      const bar = id.startsWith("t:") ? id.indexOf("|") : -1;
      out.push(bar >= 0 ? (this.pathCity ? id.slice(2) : id.slice(bar + 1)).toLowerCase() : "");
    }
    this.qualified = out;
    return out;
  }

  /**
   * How a query with a dot matches the full name of a node, from the start of a part of it; null when it does not.
   * A match that ends before a later part names the place the node lies in, not the node.
   */
  private fullNameScore(i: number, t: string): number | null {
    const full = this.fullNames()[i]!;
    // The first occurrence that starts where a part of the name starts: after a dot, or after "/", "#" or "|" of a name
    // in path form (C# names hold none of them).
    let at = full.indexOf(t);
    while (at > 0 && !PART_START.has(full.charAt(at - 1))) at = full.indexOf(t, at + 1);
    if (at < 0) return null;
    // Without the type parameters: "Shop.Billing.Ledger" is the full name of "Shop.Billing.Ledger<TEntry>".
    const generic = full.indexOf("<");
    const plain = generic < 0 ? full : full.slice(0, generic);
    if (full === t || plain === t) return 0;
    const rest = plain.slice(at + t.length);
    // In path form a later part starts at "/", "#" or "|", and at a dot only after "#" (`Outer.Inner`): a dot of the
    // last folder or file belongs to its name ("order.service").
    const later = /[|#/]/.test(full) ? /[|#/]/.test(rest) || (rest.includes(".") && plain.slice(0, at).includes("#")) : rest.includes(".");
    if (later) return LOCATION_ONLY;
    return at === 0 ? 1 : 3;
  }

  /**
   * True when the query, matched at `at` in the name, runs into a word of the name that it does not mean: it takes only
   * the first letter of that word ("analyzer" in "AnalyzeReuse…"), or, typed with capitals of its own ("CodeAnalyzer",
   * not "codeanalyzer"), it has a small letter where that word starts.
   */
  private crosses(i: number, at: number, typed: string): boolean {
    const camel = typed !== typed.toLowerCase() && typed !== typed.toUpperCase();
    for (const w of this.words[i]!) {
      if (w <= at) continue;
      const k = w - at;
      if (k >= typed.length) break;
      if (camel) {
        const c = typed.charCodeAt(k);
        if (c >= 97 && c <= 122) return true;
      } else if (k === typed.length - 1) return true;
    }
    return false;
  }

  private tieBreak(a: number, b: number): number {
    const city = this.city;
    const na = this.nodeOf(a);
    const nb = this.nodeOf(b);
    // A folded type is no landmark, whatever its host is.
    const landmark = (i: number) => (i < city.nodeCount && (city.flags[i]! & Flag.Landmark) !== 0 ? 0 : 1);
    const test = (i: number) => ((city.flags[i]! & Flag.Test) !== 0 ? 1 : 0);
    // A building before a type folded into one, at the same score and length.
    const folded = (i: number) => (i >= city.nodeCount ? 1 : 0);
    return (
      test(na) - test(nb) ||
      landmark(a) - landmark(b) ||
      this.lower[a]!.length - this.lower[b]!.length ||
      city.kind[na]! - city.kind[nb]! ||
      folded(a) - folded(b) ||
      city.height[nb]! - city.height[na]! ||
      a - b
    );
  }
}

/** Lower-case initials of the words of a name: "InvoiceService" → "is", "Shop.Web" → "sw", "IOStream" → "is". */
export function initialsOf(label: string): string {
  return wordStarts(label)
    .map((k) => label[k]!)
    .join("")
    .toLowerCase();
}

/** Positions where a word starts: after a separator, at an upper-case letter after a lower-case one or a digit. */
export function wordStarts(label: string): number[] {
  const out: number[] = [];
  let prev = 0; // 0 = separator, 1 = lower case or digit, 2 = upper case
  for (let k = 0; k < label.length; k++) {
    const c = label.charCodeAt(k);
    const now = c >= 65 && c <= 90 ? 2 : (c >= 97 && c <= 122) || (c >= 48 && c <= 57) ? 1 : 0;
    if (now !== 0) {
      const next = label.charCodeAt(k + 1);
      if (
        prev === 0 ||
        (now === 2 && prev === 1) ||
        // "IOStream": the S starts a word because a lower-case letter follows
        (now === 2 && prev === 2 && next >= 97 && next <= 122)
      ) {
        out.push(k);
      }
    }
    prev = now;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Commands

export interface Command {
  id: string;
  label: string;
  /** Shortcut as shown, e.g. "F". */
  keys?: string;
}

/** Commands whose label contains every word of the query; all of them for an empty query. */
export function matchCommands(commands: readonly Command[], text: string): Command[] {
  const tokens = text.toLowerCase().split(/\s+/).filter((t) => t.length > 0);
  return commands.filter((c) => {
    const l = c.label.toLowerCase();
    return tokens.every((t) => l.includes(t));
  });
}

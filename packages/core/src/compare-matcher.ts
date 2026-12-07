/**
 * Which type of the earlier model is which type of the later one (`Comparer`): the matching steps of the module
 * comment of `compare.ts` (hints, IDs, evidence, the same place inside a followed district) and the matching of
 * projects. It works on two sides (`compare-side.ts`) and keeps the pairs; what changed in a pair is
 * `compare-changes.ts`.
 */

import { namespaceChain, namespaceId } from "./ids.js";
import type { Project } from "./model.js";
import {
  MATCH_EVIDENCE,
  MATCH_HIGH_SCORE,
  MATCH_MARGIN,
  MATCH_MIN_SCORE,
  type DistrictPair,
  type MatchDoubt,
  type MatchEvidence,
  type ProjectPair,
  type TypeHint,
  type TypeMatch,
} from "./compare-types.js";
import { folderOf, kindGroup, push, type Side } from "./compare-side.js";
import { compareStrings } from "./text.js";

function overlap(x: readonly string[], y: readonly string[]): number {
  let i = 0;
  let j = 0;
  let n = 0;
  while (i < x.length && j < y.length) {
    const c = compareStrings(x[i]!, y[j]!);
    if (c === 0) {
      n++;
      i++;
      j++;
    } else if (c < 0) i++;
    else j++;
  }
  return n;
}

function jaccard(x: readonly string[], y: readonly string[]): number {
  const n = overlap(x, y);
  return n / (x.length + y.length - n);
}

const round2 = (v: number) => Math.round(v * 100) / 100;

// --- the comparison ------------------------------------------------------------------------------

export interface Scored {
  b: number;
  a: number;
  score: number;
  evidence: MatchEvidence[];
  doubts: MatchDoubt[];
  /** A small type renamed with everything it has (`smallRename` "sure"): `high` without doubts, whatever the score. */
  sure?: true;
}

/** Candidate lists longer than this (a very common name, a file of many types, a hub) are not used. */
const CANDIDATE_CAP = 50;
const SIGNATURE_CAP = 20;
const MAX_ROUNDS = 200;

export class Comparer {
  readonly b2a: Int32Array;
  readonly a2b: Int32Array;
  readonly matchOf: (TypeMatch | undefined)[];
  /** Old project row → new project row, -1 when unmatched; and back. */
  readonly pB2A: Int32Array;
  readonly pA2B: Int32Array;
  readonly projectBy: (ProjectPair["by"] | undefined)[];
  /** Related types per old type, valid while the matching does not change (see `relationsOfB`). */
  private related = new Map<number, Set<number>>();
  ambiguous: Scored[] = [];
  hintsUsed = 0;
  hintsIgnored = 0;

  constructor(
    readonly B: Side,
    readonly A: Side,
  ) {
    this.b2a = new Int32Array(B.types.length).fill(-1);
    this.a2b = new Int32Array(A.types.length).fill(-1);
    this.matchOf = new Array<TypeMatch | undefined>(B.types.length);
    this.pB2A = new Int32Array(B.projects.length).fill(-1);
    this.pA2B = new Int32Array(A.projects.length).fill(-1);
    this.projectBy = new Array<ProjectPair["by"] | undefined>(B.projects.length);
  }

  pair(b: number, a: number, match: TypeMatch): void {
    this.b2a[b] = a;
    this.a2b[a] = b;
    this.matchOf[b] = match;
  }

  unpair(b: number): void {
    const a = this.b2a[b]!;
    if (a >= 0) this.a2b[a] = -1;
    this.b2a[b] = -1;
    this.matchOf[b] = undefined;
  }

  pairProject(b: number, a: number, by: ProjectPair["by"]): void {
    this.pB2A[b] = a;
    this.pA2B[a] = b;
    this.projectBy[b] = by;
  }

  // --- projects ----------------------------------------------------------------------------------

  matchProjectsByName(): void {
    const { B, A } = this;
    B.projects.forEach((p, b) => {
      const a = A.projectRow.get(p.id);
      if (a !== undefined) this.pairProject(b, a, "id");
    });
    const unique = (key: (p: Project) => string, by: ProjectPair["by"]) => {
      const fromB = new Map<string, number[]>();
      const fromA = new Map<string, number[]>();
      B.projects.forEach((p, b) => this.pB2A[b]! < 0 && push(fromB, key(p), b));
      A.projects.forEach((p, a) => this.pA2B[a]! < 0 && push(fromA, key(p), a));
      for (const [k, bs] of fromB) {
        const as = fromA.get(k);
        if (bs.length === 1 && as?.length === 1) this.pairProject(bs[0]!, as[0]!, by);
      }
    };
    unique((p) => p.path.replaceAll("\\", "/").toLowerCase(), "path");
    unique((p) => p.name.toLowerCase(), "name");
  }

  /** Unmatched old projects whose matched types went mostly to one unmatched new project (both ways at least half). */
  matchProjectsByTypes(): void {
    const { B, A } = this;
    const tally = new Map<number, Map<number, number>>();
    const matchedA = new Map<number, number>();
    for (let b = 0; b < B.types.length; b++) {
      const a = this.b2a[b]!;
      if (a < 0) continue;
      const pb = B.typeProject[b]!;
      const pa = A.typeProject[a]!;
      matchedA.set(pa, (matchedA.get(pa) ?? 0) + 1);
      if (this.pB2A[pb]! >= 0 || this.pA2B[pa]! >= 0) continue;
      let row = tally.get(pb);
      if (!row) tally.set(pb, (row = new Map()));
      row.set(pa, (row.get(pa) ?? 0) + 1);
    }
    const matchedB = new Map<number, number>();
    for (let b = 0; b < B.types.length; b++) if (this.b2a[b]! >= 0) matchedB.set(B.typeProject[b]!, (matchedB.get(B.typeProject[b]!) ?? 0) + 1);
    const choice = new Map<number, number>();
    const claims = new Map<number, number>();
    for (const [pb, row] of tally) {
      let best = -1;
      let bestCount = 0;
      let tie = false;
      for (const [pa, n] of row) {
        if (n > bestCount) {
          best = pa;
          bestCount = n;
          tie = false;
        } else if (n === bestCount) tie = true;
      }
      if (best < 0 || tie || 2 * bestCount < matchedB.get(pb)! || 2 * bestCount < matchedA.get(best)!) continue;
      choice.set(pb, best);
      claims.set(best, (claims.get(best) ?? 0) + 1);
    }
    for (const [pb, pa] of choice) if (claims.get(pa) === 1) this.pairProject(pb, pa, "types");
  }

  // --- types -------------------------------------------------------------------------------------

  applyHints(hints: readonly TypeHint[]): void {
    const { B, A } = this;
    const countB = new Map<number, number>();
    const countA = new Map<number, number>();
    const valid: [number, number][] = [];
    for (const h of hints) {
      const b = B.typeRow.get(h.before);
      const a = A.typeRow.get(h.after);
      if (b === undefined || a === undefined) {
        this.hintsIgnored++;
        continue;
      }
      valid.push([b, a]);
      countB.set(b, (countB.get(b) ?? 0) + 1);
      countA.set(a, (countA.get(a) ?? 0) + 1);
    }
    // A type named by two hints gets neither: the caller contradicts itself.
    for (const [b, a] of valid) {
      if (countB.get(b) !== 1 || countA.get(a) !== 1) {
        this.hintsIgnored++;
        continue;
      }
      this.pair(b, a, { by: "hint", confidence: "certain", evidence: [] });
      this.hintsUsed++;
    }
  }

  matchIds(): void {
    const { B, A } = this;
    for (let b = 0; b < B.types.length; b++) {
      if (this.b2a[b]! >= 0) continue;
      const a = A.typeRow.get(B.types[b]!.id);
      if (a !== undefined && this.a2b[a]! < 0) this.pair(b, a, { by: "id", confidence: "certain", evidence: [] });
    }
  }

  /** Step 2's exception: the old ID now names a stranger, while one unmatched new type has the old members. */
  contestIds(): void {
    const { B, A } = this;
    if (!B.sigs || !A.sigs) return;
    const contested: number[] = [];
    for (let b = 0; b < B.types.length; b++) {
      const a = this.b2a[b]!;
      if (a < 0 || this.matchOf[b]!.by !== "id") continue;
      const x = B.sigs[b]!;
      const y = A.sigs[a]!;
      if (x.length >= 3 && y.length >= 3 && jaccard(x, y) < 0.3) contested.push(b);
    }
    if (contested.length === 0) return;
    const bySig = new Map<string, number[]>();
    for (let a = 0; a < A.types.length; a++) if (this.a2b[a]! < 0) for (const s of A.sigs[a]!) push(bySig, s, a);
    const choice = new Map<number, number>();
    const claims = new Map<number, number>();
    for (const b of contested) {
      const seen = new Set<number>();
      for (const s of B.sigs[b]!) {
        const list = bySig.get(s);
        if (list && list.length <= SIGNATURE_CAP) for (const a of list) seen.add(a);
      }
      let best = -1;
      let bestJ = 0;
      let second = 0;
      for (const a of seen) {
        if (kindGroup(A.types[a]!.kind) !== kindGroup(B.types[b]!.kind) || A.sigs[a]!.length < 3) continue;
        const j = jaccard(B.sigs[b]!, A.sigs[a]!);
        if (j > bestJ) {
          second = bestJ;
          bestJ = j;
          best = a;
        } else if (j > second) second = j;
      }
      if (best < 0 || bestJ < 0.6 || bestJ - second < 0.2) continue;
      choice.set(b, best);
      claims.set(best, (claims.get(best) ?? 0) + 1);
    }
    // All contested pairs are opened at once and scored before any is decided, so no row order plays a part.
    const open = [...choice].filter(([, a]) => claims.get(a) === 1).map(([b, a]) => ({ b, a, old: this.b2a[b]! }));
    for (const o of open) this.unpair(o.b);
    this.related.clear();
    const scored = open.map((o) => ({ ...o, s: this.scorePair(o.b, o.a) }));
    for (const { b, a, old, s } of scored) {
      if (s) this.pair(b, a, matchOfScore(s));
      else this.pair(b, old, { by: "id", confidence: "certain", evidence: [] });
    }
    this.related.clear();
  }

  /** Related types of old type b, as codes in the new model (row * 2 + direction), only those already matched. */
  private relationsOfB(b: number): Set<number> {
    const { B } = this;
    const cached = this.related.get(b);
    if (cached) return cached;
    const out = new Set<number>();
    for (let k = B.nbStart[b]!, end = B.nbStart[b + 1]!; k < end; k++) {
      const code = B.nb[k]!;
      const m = this.b2a[code >>> 1]!;
      if (m >= 0) out.add(m * 2 + (code & 1));
    }
    this.related.set(b, out);
    return out;
  }

  /** Overlap of the related types; null when either side has no matched related type. */
  private relationSimilarity(b: number, a: number): { j: number; min: number } | null {
    const { A } = this;
    const bs = this.relationsOfB(b);
    let size = 0;
    let shared = 0;
    let prev = -1;
    for (let k = A.nbStart[a]!, end = A.nbStart[a + 1]!; k < end; k++) {
      const code = A.nb[k]!;
      if (code === prev) continue;
      prev = code;
      if (this.a2b[code >>> 1]! < 0) continue;
      size++;
      if (bs.has(code)) shared++;
    }
    if (bs.size === 0 || size === 0) return null;
    return { j: shared / (bs.size + size - shared), min: Math.min(bs.size, size) };
  }

  /**
   * The evidence that old type b is new type a (module comment, step 3); null when it is not enough. Weights:
   * full name 3.5, else simple name 1.5; a shared file 2 (1 when the file holds other types too), else a shared
   * folder 0.5; members 4 × similarity, relations 2 × similarity, both scaled down below three on either side;
   * size 0.5 × ratio; namespace 0.5; project 0.5; outer type 1. Members below 20 % similarity −2, relations below
   * 10 % −1, another kind −1, nested on one side only −1.
   */
  scorePair(b: number, a: number): Scored | null {
    const e = this.evaluate(b, a);
    if (!e || !e.content || e.score < MATCH_MIN_SCORE) return null;
    return { b, a, score: e.score, evidence: MATCH_EVIDENCE.filter((x) => e.ev.has(x)), doubts: e.doubts, ...(e.sure ? { sure: true as const } : {}) };
  }

  /**
   * How many types of each side have a member signature, for the signatures of small types (fewer than three members
   * on either side; `smallRename`), counted over all types, matched or not. Built on first use: one pass over the
   * signatures of both models.
   */
  private smallSigs: { B: Map<string, number>; A: Map<string, number> } | null = null;

  private signatureSpread(): { B: Map<string, number>; A: Map<string, number> } {
    if (this.smallSigs) return this.smallSigs;
    const sides = [this.B.sigs ?? [], this.A.sigs ?? []];
    const wanted = new Set<string>();
    for (const sigs of sides) for (const s of sigs) if (s.length > 0 && s.length < 3) for (const x of s) wanted.add(x);
    const count = (sigs: string[][]): Map<string, number> => {
      const m = new Map<string, number>();
      for (const s of sigs) for (const x of s) if (wanted.has(x)) m.set(x, (m.get(x) ?? 0) + 1);
      return m;
    };
    this.smallSigs = { B: count(sides[0]!), A: count(sides[1]!) };
    return this.smallSigs;
  }

  /**
   * A small type renamed: a type of one or two members has too few for the signal of members (three
   * at least) and usually too few relations for that of relations (two at least), so a class renamed together with its
   * file was "1 new, 1 removed". It counts as a signal beyond names and place when all of this holds:
   * - the same member signatures on both sides (one or two, all of them), and each of them is had by no other type of
   *   either model, so a common one ("Id", "Name", "Execute()") never pairs two strangers;
   * - and the same related types (at least one, all of those matched so far), or the file renamed alongside: each side
   *   in a file of its own in the same folder, the old file gone from the new model and the new one not in the old.
   *   The file alone counts only with a member that takes parameters: a property or field is just a name.
   * "sure" (the match is `high` without doubts) when both of these hold and the namespace and the project are the same;
   * "likely" (a `low` match: the lot follows, zoning, to-do list and notes do not) with one of them. Null otherwise.
   */
  private smallRename(b: number, a: number, rel: { j: number; min: number } | null): "sure" | "likely" | null {
    const { B, A } = this;
    if (!B.sigs || !A.sigs) return null;
    const x = B.sigs[b]!;
    const y = A.sigs[a]!;
    if (x.length === 0 || x.length >= 3 || x.length !== y.length || overlap(x, y) !== x.length) return null;
    const spread = this.signatureSpread();
    if (!x.every((s) => spread.B.get(s) === 1 && spread.A.get(s) === 1)) return null;
    const relations = rel !== null && rel.j === 1;
    const fb = B.types[b]!.files ?? [];
    const fa = A.types[a]!.files ?? [];
    const file =
      fb.length === 1 &&
      fa.length === 1 &&
      fb[0]!.path !== fa[0]!.path &&
      folderOf(fb[0]!.path) === folderOf(fa[0]!.path) &&
      B.fileCount.get(fb[0]!.path) === 1 &&
      A.fileCount.get(fa[0]!.path) === 1 &&
      !A.fileCount.has(fb[0]!.path) &&
      !B.fileCount.has(fa[0]!.path);
    if (!relations && !(file && x.some((s) => /\(.+\)/.test(s)))) return null;
    const place = B.types[b]!.ns === A.types[a]!.ns && this.pB2A[B.typeProject[b]!] === A.typeProject[a];
    return relations && file && place ? "sure" : "likely";
  }

  /** The signals of `scorePair` before its bar is applied; null for kinds that never match. */
  private evaluate(b: number, a: number): { score: number; ev: Set<MatchEvidence>; doubts: MatchDoubt[]; content: boolean; sure: boolean } | null {
    const { B, A } = this;
    const tb = B.types[b]!;
    const ta = A.types[a]!;
    if (kindGroup(tb.kind) !== kindGroup(ta.kind)) return null;
    const ev = new Set<MatchEvidence>();
    const doubts: MatchDoubt[] = [];
    let score = 0;
    let content = false;

    if (tb.qualifiedName === ta.qualifiedName) {
      score += 3.5;
      ev.add("fullName");
      ev.add("name");
      content = true;
    } else if (B.plain[b] === A.plain[a]) {
      score += 1.5;
      ev.add("name");
    }

    let file = 0;
    let folder = false;
    const filesB = tb.files ?? [];
    const filesA = ta.files ?? [];
    for (const fb of filesB) {
      for (const fa of filesA) {
        if (fb.path === fa.path) file = Math.max(file, B.fileCount.get(fb.path) === 1 && A.fileCount.get(fa.path) === 1 ? 2 : 1);
        else if (folderOf(fb.path) === folderOf(fa.path)) folder = true;
      }
    }
    if (file > 0) {
      score += file;
      ev.add("file");
      if (file === 2) content = true;
    } else if (folder) {
      score += 0.5;
      ev.add("folder");
    }

    if (B.sigs && A.sigs) {
      const x = B.sigs[b]!;
      const y = A.sigs[a]!;
      if (x.length > 0 && y.length > 0) {
        const j = jaccard(x, y);
        const min = Math.min(x.length, y.length);
        if (j >= 0.2) {
          score += 4 * j * Math.min(1, min / 3);
          if (j >= 0.5) {
            ev.add("members");
            // Two members ("Id", "Name") are too common to tell types apart on their own.
            if (min >= 3) content = true;
          }
        } else if (min >= 2) {
          score -= 2;
          doubts.push("membersDiffer");
        }
      }
    }

    const rel = this.relationSimilarity(b, a);
    if (rel) {
      if (rel.j >= 0.1) {
        score += 2 * rel.j * Math.min(1, rel.min / 3);
        if (rel.j >= 0.5 && rel.min >= 2) {
          ev.add("relations");
          content = true;
        }
      } else if (rel.min >= 3) {
        score -= 1;
        doubts.push("relationsDiffer");
      }
    }

    const locB = Math.max(1, tb.metrics?.loc ?? 1);
    const locA = Math.max(1, ta.metrics?.loc ?? 1);
    const ratio = Math.min(locB, locA) / Math.max(locB, locA);
    score += 0.5 * ratio;
    if (ratio >= 0.8) ev.add("size");
    if (tb.ns === ta.ns) {
      score += 0.5;
      ev.add("namespace");
    }
    if (this.pB2A[B.typeProject[b]!] === A.typeProject[a]) {
      score += 0.5;
      ev.add("project");
    }
    if (tb.kind !== ta.kind) {
      score -= 1;
      doubts.push("kindChanged");
    }
    const outerB = tb.outer ? B.typeRow.get(tb.outer) : undefined;
    const outerA = ta.outer ? A.typeRow.get(ta.outer) : undefined;
    if (outerB !== undefined && outerA !== undefined) {
      if (this.b2a[outerB] === outerA) {
        score += 1;
        ev.add("outer");
        // The same simple name inside the outer type it was matched with: the same place relative to its outer type,
        // as when a namespace or the outer type was renamed.
        if (B.plain[b] === A.plain[a]) content = true;
      }
    } else if ((outerB === undefined) !== (outerA === undefined)) {
      score -= 1;
      doubts.push("nestingChanged");
    }

    // A small type has too few members and relations for the signals above.
    let sure = false;
    if (!content) {
      const small = this.smallRename(b, a, rel);
      if (small) {
        content = true;
        sure = small === "sure";
        // Its few related types agreed: a signal it went by, though too few for the signal of relations above.
        if (rel && rel.j === 1) ev.add("relations");
      }
    }

    return { score: round2(score), ev, doubts, content, sure };
  }

  /** All scored pairs of unmatched types that share a name, a file, a member signature or a related type. */
  candidates(): Scored[] {
    const { B, A } = this;
    this.related.clear();
    const byFull = new Map<string, number[]>();
    const byName = new Map<string, number[]>();
    const byFile = new Map<string, number[]>();
    const bySig = new Map<string, number[]>();
    const byRelated = new Map<number, number[]>();
    for (let a = 0; a < A.types.length; a++) {
      if (this.a2b[a]! >= 0) continue;
      const t = A.types[a]!;
      push(byFull, t.qualifiedName, a);
      push(byName, `${kindGroup(t.kind)}|${A.plain[a]}`, a);
      for (const p of new Set((t.files ?? []).map((f) => f.path))) push(byFile, p, a);
      if (A.sigs) for (const s of A.sigs[a]!) push(bySig, s, a);
      let last = -1;
      for (let k = A.nbStart[a]!, end = A.nbStart[a + 1]!; k < end; k++) {
        const row = A.nb[k]! >>> 1;
        if (row === last || this.a2b[row]! < 0) continue;
        last = row;
        push(byRelated, row, a);
      }
    }
    const out: Scored[] = [];
    for (let b = 0; b < B.types.length; b++) {
      if (this.b2a[b]! >= 0) continue;
      const t = B.types[b]!;
      const seen = new Set<number>();
      const add = (list: number[] | undefined, cap = CANDIDATE_CAP) => {
        if (list && list.length <= cap) for (const a of list) seen.add(a);
      };
      add(byFull.get(t.qualifiedName));
      add(byName.get(`${kindGroup(t.kind)}|${B.plain[b]}`));
      for (const f of t.files ?? []) add(byFile.get(f.path));
      if (B.sigs && A.sigs) for (const s of B.sigs[b]!) add(bySig.get(s), SIGNATURE_CAP);
      for (let k = B.nbStart[b]!, end = B.nbStart[b + 1]!; k < end; k++) {
        const m = this.b2a[B.nb[k]! >>> 1]!;
        if (m >= 0) add(byRelated.get(m));
      }
      for (const a of seen) {
        const s = this.scorePair(b, a);
        if (s) out.push(s);
      }
    }
    return out;
  }

  /**
   * Takes mutual best pairs with a clear lead, in rounds; returns the pairs left undecided. With `only`, just the pairs
   * of those old types are taken; the others still compete, so such a pair needs the same lead over all of them.
   */
  settle(pairs: Scored[], only?: ReadonlySet<number>): Scored[] {
    let live = pairs;
    for (let round = 0; round < MAX_ROUNDS && live.length > 0; round++) {
      const bestB = new Map<number, number>();
      const secondB = new Map<number, number>();
      const bestA = new Map<number, number>();
      const secondA = new Map<number, number>();
      for (const c of live) {
        rank(bestB, secondB, c.b, c.score);
        rank(bestA, secondA, c.a, c.score);
      }
      const lead = (best: Map<number, number>, second: Map<number, number>, key: number, score: number) => score === best.get(key) && (second.get(key) ?? -Infinity) <= score - MATCH_MARGIN;
      const taken = live.filter((c) => (!only || only.has(c.b)) && lead(bestB, secondB, c.b, c.score) && lead(bestA, secondA, c.a, c.score));
      if (taken.length === 0) break;
      for (const c of taken) this.pair(c.b, c.a, matchOfScore(c));
      this.related.clear();
      live = live.filter((c) => this.b2a[c.b]! < 0 && this.a2b[c.a]! < 0);
    }
    return live;
  }

  matchByEvidence(): void {
    this.settle(this.candidates());
    // Once more: the pairs just found make the relations of their neighbours comparable.
    this.ambiguous = this.settle(this.candidates());
  }

  /**
   * Matching step 4 (module comment): an unmatched top-level old type and the one unmatched top-level new type of the
   * same simple name and kind at the same place inside the district its own district followed (`successorOf`).
   * Everything is scored before anything is paired, so the row order plays no part. Where either side has more than
   * one type of that name and kind there, or where a type takes part in an undecided pair of step 3, nobody is paired
   * and the old types are listed under `ambiguous`. Returns the old types paired.
   */
  matchInDistricts(follow: DistrictFollow): number[] {
    const { B, A } = this;
    if (follow.moved.size === 0) return [];
    const undecidedB = new Set<number>();
    const contestedA = new Set<number>();
    for (const s of this.ambiguous) {
      undecidedB.add(s.b);
      contestedA.add(s.a);
    }
    const fromB = new Map<string, number[]>();
    const sureOf = new Map<number, boolean>();
    for (let b = 0; b < B.types.length; b++) {
      if (this.b2a[b]! >= 0) continue;
      const t = B.types[b]!;
      if (t.outer) continue;
      const to = successorOf(follow, B.projects[B.typeProject[b]!]!.id, t.ns);
      if (!to) continue;
      push(fromB, `${to.pa}|${to.ns}|${t.kind}|${B.plain[b]}`, b);
      sureOf.set(b, to.sure);
    }
    if (fromB.size === 0) return [];
    const toA = new Map<string, number[]>();
    for (let a = 0; a < A.types.length; a++) {
      if (this.a2b[a]! >= 0) continue;
      const t = A.types[a]!;
      if (t.outer) continue;
      const key = `${A.typeProject[a]!}|${t.ns}|${t.kind}|${A.plain[a]}`;
      if (fromB.has(key)) push(toA, key, a);
    }
    this.related.clear();
    const score = (b: number, a: number): Scored | null => {
      const e = this.evaluate(b, a);
      if (!e) return null;
      e.ev.add("district");
      const s = round2(e.score + DISTRICT_PLACE_SCORE);
      return s < MATCH_MIN_SCORE ? null : { b, a, score: s, evidence: MATCH_EVIDENCE.filter((x) => e.ev.has(x)), doubts: e.doubts };
    };
    const taken: Scored[] = [];
    for (const [key, bs] of fromB) {
      const as = toA.get(key);
      if (!as) continue;
      if (bs.length === 1 && as.length === 1 && !undecidedB.has(bs[0]!) && !contestedA.has(as[0]!)) {
        const s = score(bs[0]!, as[0]!);
        if (s) taken.push(s);
        continue;
      }
      for (const b of bs) {
        if (undecidedB.has(b)) continue;
        for (const a of as) {
          const s = score(b, a);
          if (s) this.ambiguous.push(s);
        }
      }
    }
    for (const s of taken) {
      // Only a district whose majority holds with sure matches makes the type sure: that is what zoning follows.
      const m: TypeMatch = { by: "evidence", confidence: sureOf.get(s.b) && s.doubts.length === 0 ? "high" : "low", score: s.score, evidence: s.evidence };
      if (s.doubts.length > 0) m.doubts = s.doubts;
      this.pair(s.b, s.a, m);
    }
    this.related.clear();
    return taken.map((s) => s.b);
  }

  /**
   * Matching step 4, nested types: the evidence step once more for the unmatched nested types of
   * the old types `outers` (those step 4 paired). Their outer type is matched now, so the same simple name inside the
   * outer type it was matched with counts (`evaluate`, signal `outer`), with the same scores, bar and lead as in step 3.
   * Every unmatched type competes, but only these nested types are taken; a nested type of one taken is tried in the
   * next round. A nested type still undecided is listed under `ambiguous` with its new candidates. Returns the number
   * of pairs taken.
   */
  matchNestedBelow(outers: readonly number[]): number {
    const { B } = this;
    const inner = new Map<number, number[]>();
    for (let b = 0; b < B.types.length; b++) {
      const outer = B.types[b]!.outer;
      const row = outer ? B.typeRow.get(outer) : undefined;
      if (row !== undefined) push(inner, row, b);
    }
    let total = 0;
    let fresh = outers;
    while (fresh.length > 0 && inner.size > 0) {
      const only = new Set<number>();
      for (const o of fresh) for (const b of inner.get(o) ?? []) if (this.b2a[b]! < 0) only.add(b);
      if (only.size === 0) break;
      const live = this.settle(this.candidates(), only);
      const taken = [...only].filter((b) => this.b2a[b]! >= 0);
      const undecided = live.filter((s) => only.has(s.b));
      if (undecided.length > 0) {
        const again = new Set(undecided.map((s) => s.b));
        this.ambiguous = [...this.ambiguous.filter((s) => !again.has(s.b)), ...undecided];
      }
      total += taken.length;
      fresh = taken;
    }
    return total;
  }

  /**
   * The same place inside a sure district: a `low` pair found by evidence becomes `high` (signal
   * `district`) when it has no doubts, the new type has the same simple name and the same place inside the district its
   * old district followed (`successorOf`: the rest of the namespace kept; top-level on both sides, or nested in the
   * outer type its old outer type was matched with), and that district is `sure`. Score and pairing stay as they are.
   * Runs after the last count of the districts and changes nothing they were counted with, so a district is never made
   * sure by the pairs it raises. Returns the number of pairs raised.
   */
  raiseInDistricts(follow: DistrictFollow): number {
    const { B, A } = this;
    if (follow.moved.size === 0) return 0;
    let raised = 0;
    for (let b = 0; b < B.types.length; b++) {
      const a = this.b2a[b]!;
      const m = this.matchOf[b];
      if (a < 0 || !m || m.by !== "evidence" || m.confidence !== "low" || (m.doubts?.length ?? 0) > 0) continue;
      const tb = B.types[b]!;
      const ta = A.types[a]!;
      if (B.plain[b] !== A.plain[a]) continue;
      const outerB = tb.outer ? B.typeRow.get(tb.outer) : undefined;
      const outerA = ta.outer ? A.typeRow.get(ta.outer) : undefined;
      const sameLevel = tb.outer ? outerB !== undefined && outerA !== undefined && this.b2a[outerB] === outerA : !ta.outer;
      if (!sameLevel) continue;
      const to = successorOf(follow, B.projects[B.typeProject[b]!]!.id, tb.ns);
      if (!to || !to.sure || to.pa !== A.typeProject[a] || to.ns !== ta.ns) continue;
      const evidence = MATCH_EVIDENCE.filter((x) => x === "district" || m.evidence.includes(x));
      this.matchOf[b] = { ...m, confidence: "high", evidence };
      raised++;
    }
    return raised;
  }
}

/** Where the old districts went: the pairs of `ModelComparison.districts`, and what matching step 4 needs of them. */
export interface DistrictFollow {
  pairs: DistrictPair[];
  /** Old district key of every pair → the new project row and namespace it went to, and `DistrictPair.sure`. */
  moved: Map<string, { pa: number; ns: string; sure: boolean }>;
  /** Old district keys some of whose counted types were matched: whether they stayed, went or split, they know it. */
  informed: Set<string>;
}

/** What the same place inside a followed district adds to the score (matching step 4). */
const DISTRICT_PLACE_SCORE = 2;

/**
 * Where an old namespace went, for matching step 4: the district it followed (`DistrictFollow.moved`), or, for a
 * district none of whose counted types was matched, the district the nearest district above it followed, with the
 * part of the namespace below that district kept (`Shop.Billing.Enums` when `Shop.Billing` became `Shop.Invoicing`:
 * `Shop.Invoicing.Enums`). Null when the district stayed, split or follows nobody, or when a district above it on the
 * way did.
 */
function successorOf(follow: DistrictFollow, projectId: string, ns: string): { pa: number; ns: string; sure: boolean } | null {
  const chain = ns === "" ? [""] : namespaceChain(ns);
  for (let i = chain.length - 1; i >= 0; i--) {
    const prefix = chain[i]!;
    const key = namespaceId(projectId, prefix);
    const m = follow.moved.get(key);
    if (m) {
      const rest = ns.slice(prefix.length);
      return { pa: m.pa, ns: m.ns === "" ? rest.slice(1) : m.ns + rest, sure: m.sure };
    }
    if (follow.informed.has(key)) return null;
  }
  return null;
}

function matchOfScore(s: Scored): TypeMatch {
  const m: TypeMatch = { by: "evidence", confidence: (s.score >= MATCH_HIGH_SCORE || s.sure === true) && s.doubts.length === 0 ? "high" : "low", score: s.score, evidence: s.evidence };
  if (s.doubts.length > 0) m.doubts = s.doubts;
  return m;
}

function rank(best: Map<number, number>, second: Map<number, number>, key: number, score: number): void {
  const b = best.get(key);
  if (b === undefined) best.set(key, score);
  else if (score > b) {
    second.set(key, b);
    best.set(key, score);
  } else {
    const s = second.get(key);
    if (s === undefined || score > s) second.set(key, score);
  }
}

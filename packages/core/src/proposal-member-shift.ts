/**
 * What member moves do to one relation of two types, step by step: the working copy of a preview keeps one
 * `PairShift` per pair of types and kind that a member move touched, and asks `pairAfter` what the relation is now.
 *
 * The rule is the one the comparison of before and after uses (`memberShift` in `proposal-effect.ts`), so the steps
 * and the comparison agree on the state after the last step:
 *
 * - A relation of the model goes only when every one of its places went with a member and none came: places of its
 *   member relations whose members are no longer both where they were, as many as the model's relation has. What no
 *   member makes (inheritance, a declaration, places beyond those of the member relations) stays. When the member
 *   relations have more places than the relation of the types, the data do not add up and nothing of it is taken.
 * - A relation that stays is certain when a certain member relation came to it, or when a part of it that stayed is
 *   certain: a certain member relation still in place, or places no member makes beside a certain relation.
 * - A pair of types without a relation of the kind in the model has one as long as member relations came to it;
 *   certain when one of them is.
 *
 * Places are counted, not member relations: a member that moves away and back, or a relation that leaves a pair and
 * another that comes to it, are counted for what they are. No DOM, no model access: the working copy brings the numbers.
 */

/** One pair of types and one kind, as member moves left it. Rows are type rows of the working copy. */
export interface PairShift {
  readonly a: number;
  readonly b: number;
  readonly kind: string;
  /** Edges of the model from a to b of this kind, and their places. */
  readonly edges: readonly number[];
  readonly places: number;
  /** True when one of those edges is certain. */
  readonly anyCertain: boolean;
  /** Places of the member relations of the model on this pair (members where the model has them). */
  readonly members: number;
  /** Of those, the places whose two members are still where the model has them; and the certain ones of those. */
  homeAll: number;
  homeCertain: number;
  /** Places of member relations of another pair of the model that are on this pair now; and the certain ones. */
  inAll: number;
  inCertain: number;
  /** Index of the edge the working copy made for a pair without one in the model; -1 until it needs one. */
  made: number;
}

/** What the relation of a pair is now. */
export type PairAfter =
  /** The model's edges, each as the model has it (nothing moved, or all that moved came back). */
  | { readonly is: "asModel" }
  /** The model's edges, all of them of this certainty. */
  | { readonly is: "kept"; readonly certain: boolean }
  /** The model's edges are gone. */
  | { readonly is: "gone" }
  /** No edge in the model: one made of the places that came, or none. */
  | { readonly is: "made"; readonly places: number; readonly certain: boolean }
  | { readonly is: "none" };

/** A fresh record: every member relation of the pair still where the model has it. */
export function pairShift(a: number, b: number, kind: string, edges: readonly number[], places: number, anyCertain: boolean, members: number, membersCertain: number): PairShift {
  return { a, b, kind, edges, places, anyCertain, members, homeAll: members, homeCertain: membersCertain, inAll: 0, inCertain: 0, made: -1 };
}

/** The relation of a pair as the places that left and came make it. */
export function pairAfter(p: PairShift): PairAfter {
  const out = p.members - p.homeAll;
  if (p.edges.length === 0) return p.inAll > 0 ? { is: "made", places: p.inAll, certain: p.inCertain > 0 } : { is: "none" };
  if (out === 0 && p.inAll === 0) return { is: "asModel" };
  // More places went than the relation of the types has: the data do not add up, nothing of it is taken.
  const left = out > p.places ? p.places : p.places - out;
  if (left === 0 && p.inAll === 0) return { is: "gone" };
  let certain = p.inCertain > 0;
  // Certain when a certain member relation stays, nothing went, or places stay that no member makes.
  if (!certain && left > 0 && p.anyCertain) certain = out === 0 || p.homeCertain > 0 || left > p.homeAll;
  return { is: "kept", certain };
}

/**
 * Member search with words: "Issue InvoiceService" and "InvoiceService Issue" find what "InvoiceService.Issue" finds.
 * The words are put to the member search of the store as qualified names, both ways round,
 * because nobody says which of the two is the member. More than two words: the first or the last one is the member,
 * the words between narrow nothing and the query finds nothing more than before.
 */

import type { MemberHit } from "@codecivitas/core";

export type FindMembers = (query: string, limit: number) => MemberHit[];

/** The same separators the palette uses between words. */
const SEPARATORS = /[\s›>/]+/;

export function searchMembers(find: FindMembers, query: string, limit: number): MemberHit[] {
  // What the store finds for the text as typed comes first, unchanged: a single word, or "Type.Member".
  const direct = find(query, limit);
  const words = query.split(SEPARATORS).filter((w) => w !== "");
  if (words.length !== 2 || direct.length >= limit) return direct;
  const [a, b] = words as [string, string];
  const found: { hit: MemberHit; score: number; order: number }[] = [];
  const seen = new Set(direct.map((h) => h.id));
  for (const [member, owner] of [
    [a, b],
    [b, a],
  ] as const) {
    // A member name with a dot would move the split between owner and member.
    if (member.includes(".")) continue;
    for (const hit of find(`${owner}.${member}`, limit)) {
      if (seen.has(hit.id)) continue;
      seen.add(hit.id);
      found.push({ hit, score: nameScore(hit.name, member), order: found.length });
    }
  }
  // The member named most exactly first, whichever way round it was typed.
  found.sort((x, y) => x.score - y.score || x.order - y.order);
  return [...direct, ...found.map((f) => f.hit)].slice(0, limit);
}

/** Exact, prefix, anything else. */
function nameScore(name: string, typed: string): number {
  const n = name.toLowerCase();
  const t = typed.toLowerCase();
  return n === t ? 0 : n.startsWith(t) ? 1 : 2;
}

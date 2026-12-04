/**
 * The acceptance against random work with a known truth: on a generated solution, a proposal of renames, moves and
 * removals; an "agent" carries out each step as planned, not at all, as a copy beside the old type, or differently;
 * the "user" edits other code meanwhile. Every step must come out as the truth says, and exactly the user's edits
 * must be outside the order.
 */
import { describe, expect, it } from "vitest";
import { previewProposal, type Model, type ProposalStep, type TypeNode } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { acceptProposal, type DeviationReason } from "../src/acceptance.js";
import { expectGerman } from "./acceptance-german.js";
import { copyType, moveType, proposal, removeType, renameType, touchType } from "./proposal-helpers.js";

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]! };
}

type Work = "planned" | "notDone" | "copied" | "otherwise";
const EXPECTED: Record<"rename" | "move" | "remove", Record<Work, DeviationReason | null>> = {
  rename: { planned: null, notDone: "notDone", copied: "copied", otherwise: "otherName" },
  move: { planned: null, notDone: "notDone", copied: "copied", otherwise: "otherPlace" },
  remove: { planned: null, notDone: "stillThere", copied: "stillThere", otherwise: "stillThere" },
};

describe("acceptance against random work", () => {
  const base = generateModel({ types: 1000, seed: 11 });
  // Not read by the comparison; leaving them out keeps the copies of the edits cheap.
  delete base.memberEdges;
  const hasNested = new Set(base.types.filter((t) => t.outer).map((t) => t.outer!));
  // Generic types are left out: the helpers append to the display name.
  const candidates = base.types.filter((t) => !t.outer && !t.generated && !hasNested.has(t.id) && !t.name.includes("<"));

  it("judges every step as the truth says, over 12 runs of 8 steps", () => {
    const tally: Record<string, number> = {};
    for (let seed = 1; seed <= 12; seed++) {
      const r = rng(seed);
      const picked = new Map<string, TypeNode>();
      while (picked.size < 8) {
        const t = r.pick(candidates);
        picked.set(t.id, t);
      }
      const plan: { t: TypeNode; op: "rename" | "move" | "remove"; work: Work }[] = [...picked.values()].map((t) => {
        const op = r.pick(["rename", "move", "remove"] as const);
        const x = r.next();
        const work: Work = x < 0.55 ? "planned" : x < 0.7 ? "notDone" : x < 0.85 && op !== "remove" ? "copied" : "otherwise";
        return { t, op, work };
      });
      const steps: ProposalStep[] = plan.map(({ t, op }) =>
        op === "rename" ? { op, target: t.qualifiedName, name: `${t.name}Next` } : op === "move" ? { op, target: t.qualifiedName, to: `${t.ns}.Moved` } : { op, target: t.qualifiedName },
      );
      const preview = previewProposal(base, proposal(steps));
      expect(preview.valid, JSON.stringify(preview.problems)).toBe(true);

      let after: Model = base;
      for (const { t, op, work } of plan) {
        if (work === "notDone") continue;
        if (op === "rename") after = work === "planned" ? renameType(after, t.qualifiedName, `${t.name}Next`) : work === "copied" ? copyType(after, t.qualifiedName, `${t.name}Next`) : renameType(after, t.qualifiedName, `${t.name}Other`);
        if (op === "move") {
          if (work === "planned") after = moveType(after, t.qualifiedName, `${t.ns}.Moved`);
          else if (work === "otherwise") after = moveType(after, t.qualifiedName, `${t.ns}.Elsewhere`);
          else {
            const copy = moveType(after, t.qualifiedName, `${t.ns}.Moved`).types.find((x) => x.qualifiedName === `${t.ns}.Moved.${t.name}`)!;
            after = structuredClone(after);
            after.types.push(copy);
          }
        }
        if (op === "remove") after = work === "planned" ? removeType(after, t.qualifiedName) : renameType(after, t.qualifiedName, `${t.name}Kept`);
      }
      // The user edits three other types by hand.
      const inScope = new Set([...preview.scope.types, ...preview.scope.referrers]);
      const others = candidates.filter((t) => !inScope.has(t.id));
      const touched = new Set<string>();
      while (touched.size < 3) touched.add(r.pick(others).qualifiedName);
      for (const name of touched) after = touchType(after, name);

      const { acceptance } = acceptProposal(preview, base, after);
      expectGerman(acceptance);
      plan.forEach(({ op, work }, i) => {
        const s = acceptance.steps[i]!;
        const want = EXPECTED[op][work];
        tally[`${op}/${work}/${s.outcome}`] = (tally[`${op}/${work}/${s.outcome}`] ?? 0) + 1;
        expect({ seed, step: i, op, work, outcome: s.outcome, reason: s.reason ?? null }).toEqual({ seed, step: i, op, work, outcome: want === null ? "asPlanned" : "deviates", reason: want });
      });
      expect(acceptance.outside.types.map((t) => t.name).sort()).toEqual([...touched].sort());
      const allPlanned = plan.every((p) => p.work === "planned");
      const allUntouched = plan.every((p) => p.work === "notDone");
      expect(acceptance.verdict).toBe(allPlanned ? "asPlanned" : allUntouched ? "notStarted" : "deviates");
    }
    // Every kind of work came up.
    for (const op of ["rename", "move", "remove"]) expect(Object.keys(tally).some((k) => k.startsWith(`${op}/planned/`))).toBe(true);
  }, 60_000);
});

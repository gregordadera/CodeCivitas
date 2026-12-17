# Verification of intent

*Status: an architecture proposal. It describes what CodeCivitas does today in this direction, and what a public,
general form of it could be. Nothing beyond the first section is implemented or decided.*

The question: someone wanted a change (a proposal), someone made it (an agent, a developer), and now the code is
different. **Did the change do what was meant?**

```
model A  +  proposal  ──▶  implementation (outside)  ──▶  model B
   └──────────────── compare, and judge against the proposal ────────────────┘
```

The idea is simple, and its limits must be said first:

> A comparison of two models shows what changed in the **structure** of the code. It can show that a type was renamed,
> moved or removed, and what else changed with it. It can never show that the code still **works**. Agreement of the
> structure with a proposal is not proof of correctness, and no result of this kind may be worded as if it were.

**Contents**

- [What exists today](#what-exists-today)
- [What a general form needs](#what-a-general-form-needs)
- [The verdicts](#the-verdicts)
- [Expected effects](#expected-effects)
- [A report format](#a-report-format)
- [What it must not become](#what-it-must-not-become)
- [Alternatives](#alternatives)
- [Steps](#steps)

---

## What exists today

CodeCivitas already does a first form of this, for its own orders *(implemented, internal)*:

1. A person orders a proposal. CodeCivitas keeps a snapshot of the model the order was made from.
2. An agent changes the code. CodeCivitas takes no part in that.
3. After the next analysis, CodeCivitas compares the snapshot with the new model. The comparison pairs old and new
   types by ID, by hints from the proposal, and by evidence (name, file, members, relations), and says for each pair
   how it was found and how sure it is.
4. Each step of the proposal is judged against that pairing: **as planned**, **deviating** with a reason (not done,
   copied instead of renamed, another name, another place, still there, note missing, …) or **not checked** (a split;
   a model without members for a step on a member).
5. The whole gets a verdict: as planned, deviates, not started, or not checked. Beside it stands what changed
   **outside the order**: types the proposal did not name whose signatures, members or relations changed. That list
   never makes a step deviate, and does not say who made the change.
6. New cycles and new dependencies against the layering come from the comparison.

What this is, in the terms of this proposal: a verification of the **structural** part of five operations, by one
tool, with its result as sentences for an agent and marks in a window. It works, and it is honest about what it does
not check.

What it is not: public (the comparison, the snapshot and the acceptance are internal data); general (it is tied to
CodeCivitas' store of orders); or able to check anything a proposal did not state as a step.

## What a general form needs

Four things, of which the formats have two:

| Need | State |
|---|---|
| A statement of intent as data | the proposal format *(binding)* |
| Two models of comparable identity | models with stable IDs, and fingerprints where the provider has them *(binding)* |
| A defined comparison of two models | CodeCivitas' comparison *(implemented, internal)*; not a contract |
| A defined judgement of a proposal against a comparison, with its result as data | CodeCivitas' acceptance *(implemented, internal)*; not a contract |

So the step to a general form is not new machinery. It is deciding which parts of the comparison and the acceptance
are settled enough to be written down as contracts.

Two preconditions have to hold for any verification, and a report must state them rather than assume them:

- **Model B describes the implementation of this proposal.** Nothing in a model says which change produced it. The
  link is made outside (an order, a branch, a commit) and is an input to the verification.
- **Models A and B come from the same provider, in comparable versions.** IDs, fingerprints and metrics of two
  providers are not comparable.

## The verdicts

The acceptance today has three per step. A general form needs one more distinction: how sure the pairing is that
the judgement rests on. Four verdicts, each with what may be said in words:

| Verdict | When | May be worded as | Must not be worded as |
|---|---|---|---|
| **confirmed** | the step's effect is visible in model B, and every pairing it rests on is certain (the same ID, or a hint the proposal itself gives, or a match of high confidence without doubts) | "The model shows the rename." | "The rename is correct." |
| **probably fulfilled** | the effect is visible, and a pairing rests on evidence of low confidence, or the model lacks a part needed for a full check (no members, no fingerprints) | "It looks done; the match is uncertain because …" | "Done." |
| **deviates** | model B contradicts the step, with a reason from a fixed list (not done, copied, other name, other place, still there, …) | "The type was copied, not renamed." | — |
| **not verifiable** | this kind of step cannot be judged from structure (a split), or the models do not hold what is needed | "Not checked: …" | "No problems found." |

For the whole proposal: **confirmed** only if every step is; **deviates** if any step does; **not started** if no step
shows any work; otherwise the weakest of the others.

The third column is the point. "Not verifiable" and "confirmed" must be as far apart in the data as they are in
meaning, and "no deviation found" must never be the default for what was not looked at. This is the same rule the
model follows for unknown versus zero.

## Expected effects

A proposal states steps. What its author *expects* beyond them (the cycle between Billing and Tax is gone; nothing
outside Billing changes; no new project dependency) is in the author's head, or in the preview they looked at.

Three ways to bring expectations into the verification, from least to most:

| Option | How | For | Against |
|---|---|---|---|
| **A. Derive them from the preview** | the preview computed from model A and the proposal lists what should happen (relations that move, cycles that open or close, the scope of files). Verification compares model B with the preview | no new input; the preview exists | the preview is an estimate, marked as such; a deviation from an estimate is not a deviation from intent |
| **B. State them in the proposal** | optional `expects` in a later version: a short, closed list of checkable statements about the model after the change (`noRelation`, `noCycleBetween`, `unchangedOutside`) | intent is explicit, and checkable against any model B | every statement kind needs a definition and a check; a small rule language grows |
| **C. State them outside**, as rules a team keeps | architecture rules, independent of any proposal | reusable; the right place for standing rules | not about this change |

**Recommendation:** A as information ("the preview expected the cycle to close; it did not"), never as a verdict on a
step. B only when a real use asks for one statement kind, and then one at a time, in the closed and flat style of the
proposal format. C is another format and out of scope.

What stays out in every option: postconditions about behaviour ("the invoice total is unchanged"). A model cannot
check them, and a format that lets someone write them invites reading "verified" where nothing was.

## A report format

If the result of a verification becomes public data, it should be a format of its own, not part of the proposal: a
proposal is what someone wants, a report is what a tool found. A sketch, to show the size of it, not a design:

```json
{
  "schema": "codecivitas.verification/0.1",
  "proposal": { "title": "Move tax types to Tax" },
  "before": { "provider": "aicb", "revision": "…" },
  "after": { "provider": "aicb", "revision": "…" },
  "basis": { "members": true, "fingerprints": true },
  "verdict": "deviates",
  "steps": [
    { "step": 0, "verdict": "confirmed", "match": { "by": "id" } },
    { "step": 1, "verdict": "deviates", "reason": "copied", "found": ["t:Shop.Core|Shop.Tax.RateProvider"] },
    { "step": 2, "verdict": "notVerifiable", "reason": "split" }
  ],
  "outside": { "types": 3, "linesOnly": 12 },
  "limits": ["Structure only: nothing here says the code behaves as before."]
}
```

Properties it should have, following the other formats: a field `schema`; both revisions named, so the report cannot
be read against other models; `basis` saying which parts of the models the judgement could use; every verdict with a
reason from a fixed, growing list; `limits` in words; no texts that are executed or trusted.

It builds on a format for the comparison of two models (pairs with how they were found, added, removed, ambiguous),
which would be public first.

## What it must not become

- **Not a test.** It reads two descriptions of structure. It runs nothing.
- **Not a gate by itself.** "Confirmed" says the model shows the steps. Whether that is enough to merge is a
  person's decision, with tests and review beside it.
- **Not a refactoring engine.** It judges results; it never produces or repairs them.
- **Not a judgement of people or agents.** What changed outside the order is listed without saying who did it,
  because the models do not know.
- **Not silent.** A step it cannot judge is listed as such. A missing part of the model is named.

## Alternatives

| Alternative | For | Against |
|---|---|---|
| **Leave it internal** (today) | free to improve; no contract to keep | other tools cannot take part in review; every tool invents its own |
| **Publish the comparison only** | the settled half; useful on its own (what changed between two analyses) for CI, reports, agents | the judgement against a proposal stays CodeCivitas' |
| **Publish comparison and report** (this proposal) | planning and review become possible across tools | two more formats to keep stable; the pairing by evidence has thresholds that are still tuned |
| **Verify on source diffs instead of models** | independent of any provider | loses meaning: a diff does not know that a type was renamed rather than deleted and added |

**Recommendation:** publish the comparison first, as data with its own schema, when its fields have been stable over
a few releases. Decide on the report when a second tool wants to read one.

## Steps

| Step | Content | Effort | Depends on |
|---|---|---|---|
| 1 | `basedOn` in proposals (the revision a proposal was made for), with proposal 0.2 | small | — |
| 2 | Tell "confirmed" from "probably fulfilled" in today's acceptance, using the confidence of the pairing it has already | small | — |
| 3 | A public schema for the comparison of two models | medium | stable fields over some releases |
| 4 | A public schema for the report | medium | step 3, and a second reader |
| 5 | `expects`: one statement kind, if a real use asks for it | medium | steps 1 and 4 |

Each step is useful without the next. None changes what a proposal is today.

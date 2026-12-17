# Interface architecture

This page describes the ideas behind the formats of CodeCivitas: what each format is for, where its borders are, what
is binding today, and where the formats could go. It is written for people who read or write these formats in tools
of their own, and for whoever changes them.

It makes no claim that these formats are a standard. They are the open formats of one project, kept stable because
files of them live in other people's repositories. Whether they are useful beyond that is for others to find out;
this page tries to say honestly how ready they are for it.

Every statement on this page has one of four states:

| Mark | Meaning |
|---|---|
| **binding** | part of a public format, defined by a schema in [`schema/`](../schema), kept stable within the version |
| **implemented, internal** | works in CodeCivitas today, but is not a public contract and may change in any release |
| **convention** | written down and followed, not enforced by a schema |
| **proposal** | an idea with a recommendation; nothing is implemented or decided |

**Contents**

1. [Design principles](#1-design-principles)
2. [Data model philosophy](#2-data-model-philosophy)
3. [Knowledge representation](#3-knowledge-representation)
4. [Declarative exploration](#4-declarative-exploration)
5. [Semantic change intent](#5-semantic-change-intent)
6. [How the formats work together](#6-how-the-formats-work-together)
7. [Separation of responsibilities](#7-separation-of-responsibilities)
8. [Provider independence](#8-provider-independence)
9. [Extensibility](#9-extensibility)
10. [Compatibility](#10-compatibility)
11. [Readiness for use by others](#11-readiness-for-use-by-others)
12. [Current limitations](#12-current-limitations)
13. [Possible future directions](#13-possible-future-directions)

---

## 1. Design principles

Three formats carry three different things, and they are kept apart on purpose:

| Format | Carries | Answers |
|---|---|---|
| **Model** | knowledge about code as it is | What is there? What is known about it, and how surely? |
| **Scene** | attention: a question put to a model | What should be looked at, and in which respect? |
| **Proposal** | intent: a change someone wants | What should become different? |

Two more build on them: a **tour** is knowledge passed on (scenes in an order, each with an explanation), and
`export_model` is how a model is asked for.

The principles the formats follow, all **binding** unless marked:

1. **The file is the contract.** A provider and a reader share nothing but the file. No reader needs the provider's
   code, and no provider needs to know who reads.
2. **Data, never instructions.** Nothing in any format is executed. Texts are plain text. A file from a repository is
   foreign data and is read as such.
3. **Say what is not known.** Absent means unknown, never zero and never "fine". Where that is too coarse, the format
   has words for it (section 3).
4. **Facts and estimates stay apart.** A classification says where it comes from. A relation says whether the code
   proves it. A finding about unused code is a candidate with reasons and doubts.
5. **Meaning before presentation.** A scene names what must be in view, never coordinates. A model has no colours, no
   positions, no buildings.
6. **Only a person decides.** A proposal changes nothing. It becomes an order through a person's click, and the
   change is made by someone else (an agent, a developer), never by CodeCivitas. *(implemented, internal)*
7. **Additions only, within a version.** Readers ignore what they do not know in a model; a change an existing reader
   would notice gets a new version.
8. **Flat where agents read.** Tool schemas and the proposal format avoid `anyOf`, `$ref` and `null`, because some
   agent hosts drop them before a model sees the schema.

## 2. Data model philosophy

The model describes code as a graph with three levels (projects, types, members), relations counted per kind, and
optional layers of analysis on top. It is meant as the **state of knowledge about a code base at one revision**.

**What is deliberately not in it:**

| Not in the model | Where it is instead |
|---|---|
| positions, sizes, colours, building forms | computed by a reader (in CodeCivitas: the city package, internal) |
| districts, cities, lands | derived by a reader from namespaces and projects |
| a team's own decisions about the picture | the city plan of the repository (`codecivitas.zoning/0.1`) |
| what a user selected or saw | scenes, bookmarks |
| the source code itself | never; the model carries names, places and figures |

**How far the model is independent of CodeCivitas** (assessment of the current state):

| Dependence on | State |
|---|---|
| the city metaphor, 3D, rendering, layout | none. No field of the model refers to them. |
| CodeCivitas' internal structures | one trace: IDs starting with `~` are reserved for IDs a reader derives. |
| AICB as the provider | none in the structure. The descriptions of many optional fields name the AICB version that first wrote them; that is history, not a requirement. |
| Roslyn | none. |
| C# and .NET | in the vocabulary: the closed lists of kinds and access levels, and the words of some optional analyses. See [language-neutrality.md](language-neutrality.md). |
| MCP as transport | none. A model is a file. `export_model` is one way to ask for it. |

So another tool can use a model without CodeCivitas today: an agent reading relations and candidates, a check in CI
comparing two models, a report, another visualisation. What such a tool needs to know is in
[`schema/README.md`](../schema/README.md).

## 3. Knowledge representation

A model is only as useful as its readers' ability to tell what it knows from what it does not. The format has several
small mechanisms for this instead of one general one. They are listed here together, because that is how a reader has
to think about them.

### 3.1 States of knowledge

| State | How the model says it | Status |
|---|---|---|
| known | the field is there | binding |
| unknown, not examined, not supported | the field is **absent**; the part is not in `source.parts`; there is no `analyses.<name>` | binding |
| examined and empty | an empty list; a count of 0 | binding |
| not applicable | absent (a field has no complexity). There is no separate word; see the gap below | binding |
| examined incompletely | `verdict: "partial"` or `"inconclusive"` on an analysis; `notJudged` (projects an analysis left out); `analyzed: false` on a project; `limits` (sentences on what an analysis cannot see); the full number beside a capped list (`testedByTotal`) | binding |
| not run | `verdict: "notRun"`, which is not "nothing found" | binding |
| tooling failed in part | `warnings` on the model; `degradedProducers` on the insights | binding |
| read directly from the code | `source: "fact"` on a classified value; a relation without `uncertain` | binding |
| stated by a developer | `source: "explicit"`; `…ExplicitlyNone` for "stated on purpose that there is none" | binding |
| derived by a rule | `source: "rule"`, with the rule where the provider names it (`layerRule`, `rules`) | binding |
| guessed by a heuristic | `source: "inferred"`; `uncertain: true` with `uncertainReason` on a relation | binding |
| presumed, with a degree | `confidence` (`likely`, `possible`), `reasons`, `doubts` on a candidate | binding |
| why something counts as used or reached | `reachedVia`, `effectsVia`: the step towards the cause, so a reader can follow the chain | binding |
| external | `external` on a file outside the analysed tree; `publicApi: external` on a project; packages and outside projects | binding |
| stale | `source.revision` and `source.buildInputs` name the analysed state; `inStaleRestore` marks compiler findings that come from an outdated package restore | binding |

**The design rule behind it:** knowledge about knowledge is stated once, at the level of the analysis, and repeated on
a node only where the node differs. A model of 100,000 types does not carry a certainty on every field. It carries
one `limits` list per analysis, one `notJudged` list, and a `confidence` only on the few hundred candidates.

**How wrong readings are prevented** (binding rules for readers, stated in the schema and in
[contracts.md](contracts.md)): no `usage` on a type means used *or not judged*; no `authorization` means unknown,
never open; no `complexity` means not measured, never 0; a `diagnostics` analysis that did not run says nothing about
errors. `codecivitas validate` warns a provider that writes facts of an analysis without the analysis, or names a
part in `source.parts` without its data.

**Gaps:**

- "Not applicable" and "not known" are both *absent*. A reader cannot tell "this field has no complexity because it
  is a field" from "the provider did not measure it" except by the kind of the member. In practice the kind decides.
- There is no single place that says which fields an analysis fills. A reader learns it from the schema's
  descriptions.
- `limits` are sentences for people. A program cannot ask "does this analysis see reflection?".

### 3.2 Identity and comparability

Several different things are called "the same" in practice. The format keeps them apart:

| Question | Answered by | Guarantee |
|---|---|---|
| Is this the same node within one model? | `id` | unique within its list |
| Is this the same node in the next analysis of unchanged code? | `id` | the same, by the provider's promise (stable IDs) |
| What do I call it when I talk to the provider's tools? | `qualifiedName` | accepted by the provider's tools |
| What did a person or an agent mean by this name? | a reference in a scene or proposal, resolved against a model | one symbol, or an error with candidates; never a guess |
| Did its content change? | `hash` and `bodyHash` (part `fingerprints`) | comparable only within the same `analyses.fingerprints.version` of one provider |
| Is this the same analysed state? | `source.revision` | opaque; equal means equal state, for one provider |
| Who says so? | `source.provider`, `source.providerVersion` | informational |

What the format does **not** promise, and no reader should assume:

- An ID does not survive a rename or a move. A reader that follows a type across such a change pairs old and new by
  evidence (name, file, members, relations) and states how sure it is. CodeCivitas does that when it compares two
  models *(implemented, internal)*.
- IDs of two providers for the same code are not comparable. Neither are their revisions or fingerprints.
- Overloads, generic types, partial types and several target frameworks are each **one decision of the provider**,
  stated in its IDs: one type per definition with all its files; one project per build unit with its targets merged;
  one member per overload, told apart by its parameters. `analyses.members` has fields for a provider to describe its
  ID forms in words (`ids`, `idForms`, `stable`).

**Metrics** are comparable within one provider only. The format names them (`loc`, `complexity`, `cognitive`,
`members`, fan-in and fan-out derived by the reader) and leaves the exact definition to the provider; a provider can
state its definition in a sentence (`analyses.members.complexity`). Thresholds and tiers in CodeCivitas are relative to
the model at hand for that reason. *Gap:* there is no machine-readable definition of a metric, so a tool that merges
models of two providers cannot know whether their numbers mean the same.

## 4. Declarative exploration

A scene describes **what to look at**, not how to draw it. Its fields fall into three groups:

| Group | Fields | Meaning for a reader that is not a 3D city |
|---|---|---|
| **Subject** | `select`, `open`, `marks` | the symbols the scene is about; the code to show; notes pinned to symbols |
| **Question** | `lens`, `metric`, `path`, `healthView`, `focus` (`direction`, `depth`, `kinds`) | which aspect of the model is asked about, and which relations around the subject are followed |
| **Presentation** | `camera` (`frame`, `distance`, `transition`), `focus.rest` | what must be in view and how the rest is treated; a hint, never part of the question |

The first two groups are meaningful for any reader: a graph view, an IDE panel, a text answer, a document. The third
is for views with a camera. The exact semantics of each field are in the schema's descriptions (**binding**): the
direction of a focus, what depth counts, that `both` is two searches and not an undirected one, that `frame` is
independent of `select`.

**The city words in the format.** `camera.distance` has the values `land`, `city`, `district`, `building`, `close`.
They are words of the metaphor for levels of the model's own containment: everything, project, namespace, type, type
with members. The schema says so. Renaming them would break existing files and gain nothing; a reader maps them.
Symbols in a scene are named by model IDs, by names, or by derived IDs of districts; only the last are specific to
CodeCivitas' way of grouping.

**Semantic scopes** (workspace, solution, project, namespace, type, member) as an explicit vocabulary would add a
neutral way to say "at the level of the project". Today the level is implied by what is referred to: a reference to a
project *is* the scope "project". That is enough for every case CodeCivitas has, and an explicit scope field would be
a second way to say the same. **Recommendation:** not needed now *(proposal: revisit when a second reader exists)*.

### 4.1 What a reader that supports less should do

A scene must never mean something else because a reader could not draw part of it. The rules, as a **convention**
that CodeCivitas follows and other readers should:

| The reader… | does |
|---|---|
| does not know a field | refuses the scene (the schema is closed), so that a misspelling is noticed |
| knows a lens but does not draw it | says so and shows the plain view; it does not pick a similar lens |
| lacks the data for a lens (the model has no such analysis) | says so; the selection and focus still apply |
| has no camera | ignores `camera` and `focus.rest`; everything else applies |
| cannot find a symbol | refuses the scene and names the symbol, with candidates where there are any |
| finds a name ambiguous | refuses and lists the candidates; it does not choose |
| shows fewer relations than the focus reaches (a cap) | says how many there are and that the list is cut |

In CodeCivitas, the answer of `codecivitas_show` tells the agent what is visible and whether the view confirmed, and a
view states which lenses it draws *(implemented, internal)*. *Gap:* that answer is text for an agent. There is no
public, machine-readable "result of applying a scene" (applied in full, in part, with a substitute, not at all), so a
program cannot test what a reader did with a scene.

### 4.2 Open questions of meaning

- A scene is partial: missing fields stay as they are. A scene in a tour station is complete: what it leaves out is
  reset. The same data means two things depending on where it stands. This is documented and deliberate (a tour must
  play the same from any state), and it is the one place where a reader must know the context.
- `metric`, `path` and `healthView` are kept when the lens changes, and have no effect under another lens.
  `codecivitas validate` names such combinations as information.
- What "what depends on the selection" follows in the lens `impact` is defined by CodeCivitas' implementation (incoming
  relations by distance, tests apart), not by the format. A second reader would need that written down as a contract.
  The same holds for the other lenses: **the names of the lenses are binding, their exact computation is
  implemented, internal.**

## 5. Semantic change intent

A proposal says what should change, in terms of the model: note this, remove that, rename, move, split. It does not
say how to edit files, and it is no refactoring engine's input.

### 5.1 The levels of a change

| Level | What it is | Where it lives today | Status |
|---|---|---|---|
| **Intent** | why something should change | `title`, `reason` of a proposal | binding |
| **Proposal** | which steps, on which targets | the proposal format | binding |
| **Impact** | what the steps would touch and break, facts and estimates apart | the preview CodeCivitas computes from a model and a proposal | implemented, internal |
| **Decision** | a person orders it, or withdraws it | the state of a proposal in the CodeCivitas home; an order is a fixed text for an agent | implemented, internal |
| **Implementation** | the change to the code | outside CodeCivitas: an agent, a developer, a refactoring tool | not CodeCivitas' |
| **Verification** | did the next analysis show what was ordered | the acceptance CodeCivitas makes after a new analysis: per step as planned, deviating with a reason, or not checked | implemented, internal |

The format covers the first two levels and nothing else, and that should stay so. The others are results *about* a
proposal; putting them into the proposal would mix what someone wants with what a tool computed.

### 5.2 What the format cannot say yet

Each line is a candidate extension, with a recommendation. None is implemented.

| Concept | Today | Recommendation |
|---|---|---|
| the model revision a proposal was made for | not in the file; CodeCivitas keeps it beside an order *(internal)* | **add** as an optional field in the next version (see 5.3) |
| an identity of the proposal, of a step | none; a file is its own identity | add an optional `id` with the revision; steps are identified by position |
| steps that refer to what earlier steps create | not possible: targets name the code as it is now | keep. It makes every step checkable against one model, which is worth more than chaining |
| new operations (`extractMethod`, `extractInterface`, `changeSignature`, `changeVisibility`, `inline`, `merge`, `createType`, …) | five operations | add one at a time, each only together with a preview and a check, and only when a real use asks for it. `changeVisibility` and `extractInterface` fit the model best: their effect is visible in it |
| rationale per step | `reason` for the whole proposal; `note` steps carry a text | enough |
| preconditions, postconditions, constraints, allowed and excluded scope | none in the format; the preview derives a scope *(internal)* | do not add to the format now; see [verification-of-intent.md](verification-of-intent.md) for how expected effects could be stated |
| alternatives, partial acceptance, "superseded by" | none | outside the format: they are states of a workflow, not part of an intent |
| requirements for verification (tests to run) | none | outside the format |

The proposal schema is closed and flat on purpose: a proposal becomes an order to change code, so a reader must
understand all of it or refuse it. Every extension above therefore needs a **new version** (`codecivitas.proposal/0.2`):
a reader of 0.1 refuses a file with a field it does not know, and it is right to.

### 5.3 Proposals that have gone stale

A proposal is written against a model at revision A. By the time it is looked at, the code may be at revision B.

*Today (implemented):* targets are looked up in the model at hand when a proposal is checked, and the preview is
computed again when it is ordered. A target that is gone or ambiguous is an error that names it. So a stale proposal
is caught where its **targets** no longer resolve. What is not caught: a target that still exists and means something
else now, or a preview the author saw that no longer holds.

*Proposal:* an optional `basedOn: { revision, provider }` in the next version. A reader then tells four cases apart
with what it has already:

| Case | Sign | What a reader does |
|---|---|---|
| still valid | same revision | proceeds |
| needs a new look | another revision, every target resolves to a type or member whose fingerprint is unchanged | proceeds, says that the code moved on |
| partly stale | some targets changed or are gone | names the steps, asks for a decision |
| no longer applicable | no target resolves | refuses |

This needs the fingerprints part in both models for the second case; without it, another revision means "look again".

### 5.4 Comparing intent and result

Whether a change did what was meant is the subject of its own document:
[verification-of-intent.md](verification-of-intent.md).

## 6. How the formats work together

| Use | What exists | What is missing | Smallest useful extension | Belongs outside the formats |
|---|---|---|---|---|
| **Understanding software** (model → scene → tour) | all three formats; symbols of scenes and tours are checked against a model | a tour does not name the model revision it was written for | optional revision in a tour *(proposal)* | how a tour is narrated or drawn |
| **Planning a change** (model → proposal → impact → scene) | proposal format; preview and its picture in the city *(internal)* | the impact as public data | a public format for the preview *(proposal, large)* | the layout of the preview |
| **Reviewing a change** (model A → proposal → model B) | comparison of two models and acceptance of orders *(internal)* | a public format for the comparison and its verdict | see verification-of-intent.md | running tests, reading diffs |
| **Governing architecture** (rules → model → violations) | layers with their rules, cycles, relations against the layering, as analyses in the model and lenses on it | rules a team states independently of a provider ("no relation from A to B") | none in the formats: a rule file is a separate format, if ever | CI integration, exemptions, ownership |
| **Passing on knowledge** (model → scene → tour → person or agent) | tours with levels, languages, origin and review state; export as Markdown and PDF | nothing essential | — | the text-to-speech, the pictures |

The pattern in the gaps: what a person or agent **writes** (scene, tour, proposal) is public; what CodeCivitas
**computes** from it (preview, comparison, acceptance) is internal. That is the main limit for other tools that want
to take part in planning and review, and the main candidate for future public contracts.

## 7. Separation of responsibilities

| Party | Does | Never does |
|---|---|---|
| **Provider** | analyses code, writes a model, says what it could not see | lay out, draw, decide what is dead |
| **Model** | carries knowledge at one revision | carry opinions about presentation |
| **Reader** (CodeCivitas or another) | derives views, comparisons, previews from models | change a model, or read code to correct one |
| **Scene, tour** | direct attention | change code or models |
| **Proposal** | states an intent | change anything |
| **Person** | decides: orders, reviews, withdraws | — |
| **Agent or developer** | implements an order in the code | — (CodeCivitas only describes the order) |

## 8. Provider independence

*Binding:* a model can come from any program. The schema has no field that only one provider could fill, and readers
ignore fields they do not know. A model is a file; no transport is required. `export_model` is defined independently
of who offers it, and its schema is in [`schema/`](../schema).

*Implemented:* the repository contains a provider that has nothing to do with AICB or .NET
([`examples/reference-provider`](../examples/reference-provider)), and its output is part of the tests.

*Not yet:* CodeCivitas the program starts only AICB by itself, and opens only solution files or model files. Other
providers are used through a model file or through an agent. See
[language-neutrality.md](language-neutrality.md#question-5-the-way-in-for-other-providers).

**How a provider says what it can do** uses what is there, and nothing new:

| Question | Answer |
|---|---|
| Which optional parts can you deliver? | the allowed values of `include` in the provider's own tool schema |
| Which parts does this file hold? | `source.parts` |
| Which version of an analysis, with which blind spots? | `analyses.<name>.version`, `limits` |
| Which language? | `project.language` |
| Did something fail? | `warnings`, a `verdict` |

A separate "capabilities" object would be a second source for the same facts, and the two would drift apart.

## 9. Extensibility

The model can be extended in five ways, by five kinds of authors. All are available today:

| Extension | Mechanism | Who | Machine-readable? |
|---|---|---|---|
| **Core** (new fields of the format) | a field added to the schema within the version | the format's maintainers | the schema |
| **Analysis** (a new layer of findings) | a new name under `analyses`, a new name in `source.parts`, optional fields on nodes | a provider | `source.parts` names it; its content is the provider's |
| **Language** | `language`, `nativeKind`; words in open lists | a provider | partly: the fields are in the schema, the words are free |
| **Provider** (anything of its own) | fields named `x-…`; further numbers in `metrics` | a provider | `validate` recognises `x-` |
| **Visualisation** | nothing in the model: the reader's own data (in CodeCivitas the city plan of a repository) | a reader | — |

Open lists, where a provider may add words and a reader must cope with unknown ones: relation kinds, roles, layers,
entry kinds, root kinds, doubts, reasons, effect tokens, lifetimes, note kinds, parts, analyses. Closed lists: kinds
of types and members, access levels, output kinds of projects, origins of a classification, the levels of confidence.

## 10. Compatibility

The rules are in [`schema/README.md`](../schema/README.md#14-compatibility-and-versioning) and
[formats.md](formats.md#versions). In short: a model is open and its readers lenient, because providers differ; scenes,
tours and proposals are closed, because they are instructions and a misunderstanding costs more than a refusal.

One consequence deserves to be said plainly. "Only additions within a version" protects **old files with new
readers** in every format. It protects **new files with old readers** only for the model. A new field in a scene or a
proposal makes the file unreadable for a strict reader of the same version that does not know the field. For the
closed formats, an addition is therefore a decision of the same weight as a new version, and should come with one
unless the field is truly optional for every reader.

Compatibility is tested, not only stated: the schemas are compared field by field with the TypeScript types the
readers are written against; every example is validated and read; a model with unknown fields, kinds, parts and
analyses must give the same result as without them; a model in the oldest form of the version must stay valid.

## 11. Readiness for use by others

An honest reading of where the formats stand, by the usual marks of an independent format:

| Criterion | State | Evidence, or what is missing |
|---|---|---|
| Independent of one vendor | yes | open formats, Apache-2.0 schemas, no permission needed |
| Independent of one provider | yes, in the format | reference provider without AICB in the tests; one real provider exists |
| Independent of one language | partly | vocabulary from C#; a mapping exists, see language-neutrality.md |
| Independent of one renderer | model: yes; scene: mostly | scenes carry city words for levels and one presentation part |
| Independent of platform and implementation language | yes | JSON, JSON Schema 2020-12 |
| Independent of transport | yes | a file; MCP is one way among others |
| Deterministic meaning | model and proposal: largely; scene: for the fields, not for what a lens computes | lens computations are internal |
| Extensible | yes | section 9 |
| Versioned | yes | `schema` field; rules for additions |
| Testable | yes | schemas, `codecivitas validate`, examples, conformance checks |
| Readable by people and machines | yes | JSON; schema descriptions in plain sentences |
| Fit for large code | yes | compact member relations; readers tested at 100,000 types and millions of relations |
| Fit for agents (tokens) | by design | the model is a file an agent does not read whole; tool answers are short; scenes and proposals are small |
| More than one independent implementation | **no** | one provider in use, one reader. This is the mark that matters most, and it cannot be met by documentation |

**Maintaining the formats contract-first.** What exists: a schema directory that stands on its own; a validator that
runs without a clone (`npx codecivitas validate`); a reference provider; examples that are checked and partly
generated; a test that compares schemas and types; conformance checks beyond the schemas. What a format maintained for
others would add, none of which exists yet *(proposals, section 13)*: a conformance kit that a provider author can run
as one command against a set of expected findings; a compatibility table of provider and reader versions; schemas
published under a stable address per version; profiles per language.

## 12. Current limitations

1. One real provider, one reader. Everything on this page about other implementations is reasoned, not experienced.
2. The vocabulary of types, members and access is C#'s, and closed.
3. What a lens computes is not a contract. Two readers would show different things for the same scene and model.
4. Previews, comparisons and acceptances are internal. Other tools cannot take part in planning and review through
   public data.
5. Proposals do not name the revision they were made for. Tours do not either.
6. Metrics have no machine-readable definition. Models of two providers are not comparable in numbers.
7. `limits` and `warnings` are sentences. A program cannot reason about the blind spots of an analysis.
8. CodeCivitas the program opens solution files and starts AICB; other providers come in through a file or an agent.
9. Many schema descriptions name AICB versions. They read as requirements to a newcomer and are only history.
10. The city plan and the bookmarks of a repository are formats of CodeCivitas' own view. They are public and
    checked, and they are not meant for other readers.

## 13. Possible future directions

Sorted by how much they would change. Nothing here is decided.

### A. Done with this review *(implemented)*

Schema and types brought into agreement and kept so by a test; the checks of compact member relations and the
conformance checks extended; one validator for all formats as a command; schemas for the tool `export_model`, the
city plan and the bookmarks; `language` and `nativeKind`; the meaning of every scene field written into the schema;
a provider guide, examples and a reference provider.

### B. Prepared: small, additive, each needs one decision

| Direction | Recommendation | Alternative | Effort | Risk | Depends on |
|---|---|---|---|---|---|
| Revision in proposals and tours (`basedOn`) | add with proposal 0.2; for tours within 0.1 only if every reader in use ignores unknown fields | keep it beside the file, as today | small | a new proposal version | — |
| Open the kinds of types, members and access | wait for two providers of other languages, then open with a fallback | a neutral closed list | medium (every reader) | readers that assumed the list | other providers |
| `language` on a type | add when a provider needs it | files carry the language | small | none | a mixed-language provider |
| Result of applying a scene as data (applied, partly, substitute, refused, with reasons) | define as a small public format when a second view exists | keep the text answer | medium | freezing behaviour too early | a second reader |
| Machine-readable metric definitions (`analyses.metrics`: name, unit, definition, version) | add as an optional analysis | sentences, as today | small | none | a second provider |
| A way to start another provider (`--provider`) | build with one real provider at hand | file and agent only | medium | support burden | another provider |
| Profiles per language (a page: "a model of a Go module") | write with the first provider for each language | none | small each | none | other providers |
| A conformance kit (models with expected findings, runnable by one command) | grow from the tests that exist | the validator alone | small | none | — |
| Plain history out of schema descriptions (AICB versions) | move to contracts.md over time | leave | small | none | — |

### C. Strategic: each is a project of its own

| Direction | What it would be | Recommendation | Risk |
|---|---|---|---|
| Public formats for preview, comparison and acceptance | the computed results as data, so other tools can plan and review | the most valuable step for interoperability; start with the comparison, which is the most settled | freezing results that are still being improved |
| Lens semantics as contracts | each lens defined independently of CodeCivitas' code | only for lenses another reader wants to implement | large; ties the hands of the implementation |
| A next major version of the model with a neutral vocabulary | kinds, access and members rethought for many languages | not before several independent providers exist; design it with them | a standard written by one implementer |
| A verification engine for intent | see verification-of-intent.md | grow from the acceptance that exists | claiming more than structure can prove |
| Architecture rules as a format | rules a team states, checked against any model | out of scope of these formats; a separate one if ever | scope |
| A specification and governance of its own | the formats as a project apart from CodeCivitas | only if independent implementations appear and ask for it | effort without users |

The order that follows from this: keep what is binding small and tested; make the next additions the ones that need
no new reader (B); and let anything in C wait for the one thing documentation cannot produce: a second implementation
that needs it.

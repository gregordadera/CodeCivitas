# Formats and interfaces

This page is for people who want to build on CodeCivitas: write a model of their own code, keep tours in their
repository, drive the city from an agent, or read the formats in another tool. It says which interfaces are meant for
that, where their exact definition lies, and which parts are internal.

The full, detailed description of every contract is [contracts.md](contracts.md). This page is the way in.

To write a provider, read [`schema/README.md`](../schema/README.md): it explains the model from the smallest valid
file to the optional analyses, and needs no knowledge of CodeCivitas' code or of AICB. The ideas behind the formats,
and what is binding and what is not, are in [interface-architecture.md](interface-architecture.md).

**Contents**

- [What is meant for you, and what is internal](#what-is-meant-for-you-and-what-is-internal)
- [Versions](#versions)
- [The model: your code as data](#the-model-your-code-as-data)
- [Writing a provider](#writing-a-provider)
- [Files in your repository: tours and the city plan](#files-in-your-repository-tours-and-the-city-plan)
- [Scenes](#scenes)
- [Proposals](#proposals)
- [For agents: MCP tools and recipes](#for-agents-mcp-tools-and-recipes)
- [Checking a file](#checking-a-file)
- [Background and proposals](#background-and-proposals)
- [License](#license)

---

## What is meant for you, and what is internal

| Interface | What it is for | Definition | Status |
|---|---|---|---|
| Model `codecivitas.model/0.1` | the analysed code: projects, types, members, relations, analyses | [schema](../schema/model-0.1.schema.json), [contracts: Model](contracts.md#model) | open format |
| `export_model` | the MCP tool a provider offers, so that an agent or CodeCivitas can ask it for a model | [schema](../schema/export-model-0.1.schema.json), [contracts: export_model](contracts.md#export_model) | open interface |
| Scene `codecivitas.scene/0.1` | what the city shows: selection, lens, camera, marks | [schema](../schema/scene-0.1.schema.json), [contracts: Scene](contracts.md#scene) | open format |
| Tour `codecivitas.tour/0.1` | a guided walk through the city, kept as a file in the repository | [schema](../schema/tour-0.1.schema.json), [contracts: Tour](contracts.md#tour) | open format |
| Proposal `codecivitas.proposal/0.1` | a planned change to the code (remove, rename, move, …) as data | [schema](../schema/proposal-0.1.schema.json), [contracts: Proposal](contracts.md#proposal) | open format |
| City plan `codecivitas.zoning/0.1` | the planned city, kept as a file in the repository | [schema](../schema/zoning-0.1.schema.json), [contracts: Zoning from the repository](contracts.md#zoning-from-the-repository) | open format |
| Bookmarks `codecivitas.bookmarks/0.1` | saved views of the city, kept as a file in the repository | [schema](../schema/bookmarks-0.1.schema.json), [contracts: Bookmarks from the repository](contracts.md#bookmarks-from-the-repository) | open format |
| MCP tools `codecivitas_*`, recipes | what an agent calls | described by the server itself; [contracts: Agent recipes](contracts.md#agent-recipes-mcp-prompts-resources-skills) | for agents |
| View protocol, city package, renderer, internal packages | how the server, the window and the 3D view talk to each other | [contracts.md](contracts.md#view-protocol) | **internal** |

**Internal** means: it is described so that the code can be understood and changed, but it may change in any release
without notice. Do not build on it. The packages under `packages/` are not published on their own; the npm package
`codecivitas` is the command line program only.

## Versions

Every file names its format and version in the field `schema`, for example `"schema": "codecivitas.model/0.1"`.

- Within a version, fields are only **added**. No field changes its meaning, none is removed, no closed list loses a
  value.
- A change that an existing reader would notice gets a **new version** in the `schema` field, and the release notes
  name it. A reader refuses a version it does not know.
- How strict a format is depends on what a mistake costs:

  | Format | A field the format does not name | Why |
  |---|---|---|
  | Model, answer of `export_model` | allowed; readers ignore it, and so should yours | providers differ and grow; a reader must survive a newer provider |
  | Scene | refused | a scene is an instruction: a misspelled field must not silently do nothing |
  | Tour, city plan, bookmarks | refused by the schema; CodeCivitas' reader drops what it does not know and says so | the files live in repositories for years: the reader is lenient, the check is exact |
  | Proposal | refused, also by the reader | a proposal becomes an order to change code: nothing in it may be half understood |

  So "only additions" keeps old files readable by new readers in every format; new files stay readable by old readers
  only for the model. A new field in a scene, tour or proposal is weighed like a new version.
- In a model, give fields of your own a name that starts with `x-` (`"x-owner": "billing"`): the check then knows they
  are meant, and the format will never take the name.
- The city plan in your CodeCivitas home (`plans/`, where every building stands) is internal. A version that lays out
  cities by other rules lays your city out anew once: zoning, bookmarks, tours, the to-do list and notes stay, the
  buildings keep their order in each district, and the old plan is kept beside the new one
  (`<name>.before-new-rules.<time>.plan.json`, the last three). The window says so once.
- Open lists (kinds of relations, kinds of notes, reasons, roots) may grow. A reader treats an unknown value as the
  description says (for example, an unknown relation kind is read like `use`) or skips it.

CodeCivitas is a preview (0.x). The formats are kept stable on purpose, because files of them live in other people's
repositories, but a new version may come before 1.0 when it has to.

## The model: your code as data

The model is one JSON file that describes a solution: its projects, its types, optionally its members, and the
relations between them (calls, inheritance, use, injection, events), together with key figures and optional analyses
such as which code is used. CodeCivitas builds the city from it and never looks at the code itself for that.

Main rules (the details are in [contracts: Model](contracts.md#model)):

- One project per assembly (or, in another language, per unit the build system builds on its own); one type per
  definition, with all its files (partial classes are merged).
- IDs are strings chosen by the provider and stay the same across analyses. Recommended: `p:<Project>`,
  `t:<Project>|<TypeKey>`, `m:<Project>|<MemberKey>`. IDs starting with `~` are reserved for CodeCivitas.
- `qualifiedName` is the name the provider's own tools accept, so that an agent can ask about what the user selected.
- Relations are aggregated per (from, to, kind). `uncertain` marks a relation found by reflection or dynamic
  resolution.
- Paths are relative to the solution folder, with forward slashes.
- Absent means not known: never write `0` or an empty list for something that was not measured or not looked at.
- The kinds of types and members and the access levels are closed lists. Code in another language takes the nearest
  value and says its own word in `nativeKind`; a project names its `language`. See
  [language-neutrality.md](language-neutrality.md).

Examples: [`schema/examples/`](../schema/examples), for example
[`shop.model.json`](../schema/examples/shop.model.json). To look at a model of your own:

```sh
npx codecivitas path/to/App.model.json
npx codecivitas path/to/shop.model.json --source path/to/shop   # with the code, when the model names no .sln
```

## Writing a provider

A provider analyses code and writes a model. For C# / .NET that is **AICB**; a provider for another language or
another analyser can be written by anyone. [`schema/README.md`](../schema/README.md) is the guide, and
[`examples/reference-provider`](../examples/reference-provider) is a small one to read: one file, no dependencies, no
AICB. There are three ways to connect a provider:

1. **A model file.** Write the file and open it with `npx codecivitas App.model.json`. Nothing else is needed; the
   window reloads the file when it changes.
2. **An MCP server with `export_model`, called by an agent.** The agent calls the tool with what to analyse and an
   output path, and opens the file with `codecivitas_open`. The call, its parts (`include`), the answer and the
   progress messages are defined in [`export-model-0.1.schema.json`](../schema/export-model-0.1.schema.json) and
   described in [contracts: export_model](contracts.md#export_model).
3. **Started by CodeCivitas.** CodeCivitas starts the provider itself, calls `export_model`, shows the progress and
   reads the file. In this version that way is built for AICB only (it checks AICB's versions and tool sets); a
   provider of your own uses way 1 or 2.

Which parts a provider delivers is up to it: the city needs projects, types and relations; members, member relations,
notes, the analysis of use and the other parts each light up more of the window. What is missing is simply not shown.
A provider that judges which code is used must never call code dead: it names candidates, with reasons and doubts.

## Files in your repository: tours and the city plan

A team can keep three kinds of files in the repository, in a folder `.codecivitas` beside the solution:

- **Tours:** `.codecivitas/tours/<name>.tour.json`. A tour is a list of stations; each station is a scene, a short
  text and the symbols it rests on. A person writes one in the window, or an agent drafts one and a person checks it
  (`origin`: `agent`, `reviewed`, `generated`). Example:
  [`shop-onboarding.tour.json`](../schema/examples/shop-onboarding.tour.json).
  `npx codecivitas tours check` checks them, also in a CI job (see the
  [package page](https://www.npmjs.com/package/codecivitas)).
  A tour can also be read without CodeCivitas: `npx codecivitas tours markdown` writes it as a Markdown document
  (stations, texts, the view in words, the symbols with their files and lines from the last analysis), for a wiki, a
  pull request or an onboarding folder. With pictures (`--pictures`) every station section starts, below its heading,
  with one line `![<station title, escaped>](<document>-pictures/<tour>-NN.png)` and an empty line; the address is
  relative to the document, percent-encoded, never absolute and never outside the document's folder. Picture files:
  PNG, 1600 × 900, only the image chunks (no text, no time). Names: the tour's file name reduced to `a–z 0–9 . _ -`,
  lower case, with `-2`, `-3` where two tours would share a name, and a two-digit station number. `npx codecivitas
  tours pdf` prints the same document as a PDF, the pictures as JPEG inside the file.
- **City plan:** `.codecivitas/zoning.json`, written by `npx codecivitas zoning export` or by "Share with the team" in
  the build mode of the window (the same file). It holds names, never paths, so that a clone opens with the city
  already planned. After a pull the window asks before it lays the city out with a changed plan; the user's own plan
  is set aside first (the CodeCivitas home keeps the last five, each with its date).
- **Bookmarks:** `.codecivitas/bookmarks.json`, written by `npx codecivitas bookmarks export` or by "Share with the
  team" in the panel Places (the same file). Saved views of the city (selection, lens, focus, what is framed) for the
  whole team; everyone who opens the solution finds them beside their own, read-only, also right after a pull. It
  holds names and IDs, never paths.

Neither the commands nor the window run Git: they write the file, and you commit it.

CodeCivitas reads them as foreign data: unknown fields are dropped, sizes are limited, links are not followed, and
what it could not use is reported (by `tours check` for tours, in the log for the city plan and the bookmarks). Files are written with a fixed field order, so that
diffs in pull requests stay small.

## A city to share

`npx codecivitas city export` writes the city as one HTML file for readers without CodeCivitas. It carries names from
the code and the analysis, never source code or comments, and no path of the machine that wrote it. It is not meant
for the repository; nothing in it is read back. For a model file opened with the folder of its code, name that folder
again, so its tours and the zoning it shares go along as in the window:
`npx codecivitas city export shop.model.json --source path/to/shop`.

## Scenes

A scene says what the city shows: which types are selected, which lens is on, what the camera must have in view and
which marks stand where. Scenes are partial: present fields change, a missing field stays as it is, `null` clears it.
The camera is described by what must be in view (`frame`, `distance`), never by coordinates, and symbols may be named
by ID or by name. Scenes are what tour stations and agents use. Examples:
[`overview.scene.json`](../schema/examples/overview.scene.json),
[`relations.scene.json`](../schema/examples/relations.scene.json),
[`impact.scene.json`](../schema/examples/impact.scene.json). What each field means exactly (the direction and depth
of a focus, what `frame` and `distance` say) is in the descriptions of the [schema](../schema/scene-0.1.schema.json).

## Proposals

A proposal is a planned change to the code as data, made by a click in the window or suggested by an agent. Steps are
`note`, `remove`, `rename`, `move` and `split`, on types or members. CodeCivitas previews what a proposal would touch
and break, keeps facts and estimates apart, and turns it into an order for the agent. **CodeCivitas itself never
changes code.** Examples: [`rename.proposal.json`](../schema/examples/rename.proposal.json),
[`move.proposal.json`](../schema/examples/move.proposal.json),
[`split.proposal.json`](../schema/examples/split.proposal.json),
[`refactoring.proposal.json`](../schema/examples/refactoring.proposal.json).

## For agents: MCP tools and recipes

The MCP server (`npx codecivitas mcp`) offers seven tools:

| Tool | What it does |
|---|---|
| `codecivitas_open` | opens a solution or model file as a city in a local window |
| `codecivitas_show` | changes what the city shows (a scene) |
| `codecivitas_look` | reads what the user sees, selected and asked for |
| `codecivitas_tour` | plays, extends and saves a guided tour |
| `codecivitas_propose` | suggests a refactoring the user can preview and order |
| `codecivitas_survey`, `codecivitas_zone` | plan the city together with the user, after the user agreed |

The tools describe themselves to the agent; their exact input is in the tool list the server sends. Each tool carries
MCP annotations, so that hosts know which tools only read. Beside the tools, three recipes (`onboarding`,
`what-breaks`, `can-it-go`) are offered as MCP prompts, as resources `codecivitas://recipes/<name>` and as skills
(`npx codecivitas recipes install`). Names of recipes only grow.

## Checking a file

The schemas are JSON Schema, draft 2020-12, and work with any validator for it, also in strict mode. Some rules a
schema cannot express (unique IDs, references that lead somewhere, spans inside their files, counts that match, parts
that are really there). One command checks both, for every format on this page:

```sh
npx codecivitas validate App.model.json
npx codecivitas validate onboarding.tour.json --model App.model.json
npx codecivitas validate *.json --strict --json
```

It names every finding with a level (`error`, `warning`, `info`), a code, the place in the file, and what was expected
and found. The exit code is 1 when a file has errors (with `--strict`: or warnings), 2 when the call itself lacks
something, else 0. `--model` gives a scene, tour or proposal the model it speaks about, so that its symbols are
looked up; `--result` compares a model with the saved answer of the `export_model` call that wrote it. The format of
a file is taken from its `schema` field, and from its name (`*.model.json`, `*.scene.json`, `*.tour.json`,
`*.proposal.json`, `zoning.json`, `bookmarks.json`) only where it has none; a name that says another format than the
field is an error. Details: [`schema/README.md`](../schema/README.md#13-validation).

In a clone of this repository, `pnpm validate [files]` runs the same check after `pnpm build`; without files it checks
every example and test fixture. For the tours of a solution, `npx codecivitas tours check` uses the same reader as the
window and compares with the last analysis.

## Background and proposals

- [interface-architecture.md](interface-architecture.md): what each format is for, what is binding, what is internal,
  how ready the formats are for use by other tools, and where they could go.
- [language-neutrality.md](language-neutrality.md): code in languages other than C#: where the format speaks C#, a
  mapping table, and a proposal for a later version.
- [verification-of-intent.md](verification-of-intent.md): a proposal: comparing what a change was meant to do with
  what the next analysis shows.

## License

The formats are open. Anyone may implement them in any software, open source or closed, commercial or not: write a
provider, read the files in another tool, exchange tours and scenes. No permission and no attribution are needed for
that. The schema files themselves are under the Apache License 2.0 like the rest of the repository.

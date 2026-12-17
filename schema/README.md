# The CodeCivitas formats

This folder holds the public formats of CodeCivitas as JSON Schema, with examples. This page explains them for someone
who wants to **write a provider**: a program that analyses code in any language and writes a model CodeCivitas, or any
other tool, can read. You need nothing but this folder for that: no knowledge of CodeCivitas' code, of AICB or of
.NET.

**Contents**

1. [Purpose and architecture](#1-purpose-and-architecture)
2. [Public formats](#2-public-formats)
3. [Minimum viable model](#3-minimum-viable-model)
4. [First working example](#4-first-working-example)
5. [Projects, types and members](#5-projects-types-and-members)
6. [Relationships](#6-relationships)
7. [Stable identifiers](#7-stable-identifiers)
8. [Source locations](#8-source-locations)
9. [Optional analyses](#9-optional-analyses)
10. [Unknown versus empty versus zero](#10-unknown-versus-empty-versus-zero)
11. [Provider implementation](#11-provider-implementation)
12. [MCP integration](#12-mcp-integration)
13. [Validation](#13-validation)
14. [Compatibility and versioning](#14-compatibility-and-versioning)
15. [Common mistakes](#15-common-mistakes)
16. [Links to the detailed specifications](#16-links-to-the-detailed-specifications)

---

## 1. Purpose and architecture

CodeCivitas shows code as a city. It never reads the code for that. It reads a **model**: one JSON file that says which
projects, types and members there are, how they relate, and what an analysis found out about them.

```
your code ──▶ provider ──▶ model file ──▶ CodeCivitas (city, lenses, tours, proposals)
              (any language,              any other reader: an agent, an IDE,
               any analyser)              a report, a check in CI
```

Three more formats speak *about* a model:

- a **scene** says what a view of the model shows: what is selected, which question is asked, what is in view;
- a **tour** is a list of scenes with a text each, kept as a file in a repository;
- a **proposal** is a planned change to the code as data: rename this, move that.

All four are plain JSON, name their format in a field `schema`, and are defined here. Who writes a model is the
provider's business; who reads it is the reader's. The file is the whole contract between them.

For C# the provider is AICB. For any other language, or another analyser, it is yours to write.

## 2. Public formats

| Format | Field `schema` | Schema file | Who writes it | Who reads it |
|---|---|---|---|---|
| Model | `codecivitas.model/0.1` | [`model-0.1.schema.json`](model-0.1.schema.json) | a provider | CodeCivitas, any tool |
| `export_model` (arguments and answer of the tool) | the answer carries the model's | [`export-model-0.1.schema.json`](export-model-0.1.schema.json) | caller, provider | provider, caller |
| Scene | `codecivitas.scene/0.1` (may be left out) | [`scene-0.1.schema.json`](scene-0.1.schema.json) | an agent, a person, a tour | a view |
| Tour | `codecivitas.tour/0.1` | [`tour-0.1.schema.json`](tour-0.1.schema.json) | a person, an agent | CodeCivitas |
| Proposal | `codecivitas.proposal/0.1` | [`proposal-0.1.schema.json`](proposal-0.1.schema.json) | a person, an agent | CodeCivitas, an agent |
| City plan of a repository | `codecivitas.zoning/0.1` | [`zoning-0.1.schema.json`](zoning-0.1.schema.json) | CodeCivitas | CodeCivitas |
| Bookmarks of a repository | `codecivitas.bookmarks/0.1` | [`bookmarks-0.1.schema.json`](bookmarks-0.1.schema.json) | CodeCivitas | CodeCivitas |

The schemas are JSON Schema, draft 2020-12, and work with any validator for it, also in strict mode.

The last two belong to CodeCivitas' own view of a model (building forms, saved views). They are public so that the
files a team commits can be checked, not because a provider needs them.

Everything else in the repository is internal and may change in any release: the city package, the city plan in the
CodeCivitas home, the protocol between the server and the window, the packages under `packages/`.

## 3. Minimum viable model

A model needs five things: the format name, where it comes from, the projects, the types, and the relations between
types. This is a complete, valid model ([`examples/minimal.model.json`](examples/minimal.model.json) is the same with
three types):

```json
{
  "schema": "codecivitas.model/0.1",
  "source": { "provider": "my-provider", "solution": "orders" },
  "projects": [
    { "id": "p:orders", "name": "orders", "path": "orders/pom.xml", "folder": null, "isTest": false, "analyzed": true }
  ],
  "types": [
    {
      "id": "t:orders|shop.orders.OrderService",
      "project": "p:orders",
      "ns": "shop.orders",
      "name": "OrderService",
      "qualifiedName": "shop.orders.OrderService",
      "kind": "class",
      "access": "public",
      "outer": null,
      "generated": false,
      "files": [{ "path": "orders/src/main/java/shop/orders/OrderService.java", "start": 1, "end": 64 }],
      "metrics": { "loc": 60, "members": 5 }
    },
    {
      "id": "t:orders|shop.orders.Order",
      "project": "p:orders",
      "ns": "shop.orders",
      "name": "Order",
      "qualifiedName": "shop.orders.Order",
      "kind": "record",
      "access": "public",
      "outer": null,
      "generated": false,
      "files": [{ "path": "orders/src/main/java/shop/orders/Order.java", "start": 1, "end": 9 }],
      "metrics": { "loc": 5, "members": 2 }
    }
  ],
  "edges": [
    { "from": "t:orders|shop.orders.OrderService", "to": "t:orders|shop.orders.Order", "kind": "use", "count": 4 }
  ]
}
```

That gives a city with one project, one district (the namespace `shop.orders`), two buildings and one relation.
Everything else is optional and lights up more: members, relations between members, analyses.

## 4. First working example

```sh
# 1. Write a model (here: with the reference provider of this repository, which needs nothing but Node)
node examples/reference-provider/provider.mjs examples/reference-provider/sample --out library.model.json --include members,memberEdges

# 2. Check it
npx codecivitas validate library.model.json

# 3. Look at it
npx codecivitas library.model.json
```

The window reloads the file when it changes, so you can keep it open while you work on your provider.

To see the code of a type in the window too, name the folder the paths of the model start from:

```sh
npx codecivitas library.model.json --source examples/reference-provider/sample
```

So `source.solution` need not hold a path of your computer, and a model you pass on does not tell one: whoever opens it
names their own folder.

Examples to start from, all checked by the tests of this repository:

| File | Shows |
|---|---|
| [`minimal.model.json`](examples/minimal.model.json) | only what the schema requires |
| [`basic-relations.model.json`](examples/basic-relations.model.json) | two projects (one of tests), the kinds of relations, an uncertain relation, `source.counts` |
| [`members.model.json`](examples/members.model.json) | members and the relations between them |
| [`compact-edges.model.json`](examples/compact-edges.model.json) | the same member relations as rows of numbers |
| [`custom-provider.model.json`](examples/custom-provider.model.json) | another language (JavaScript) laid onto the model: `language`, `nativeKind`, and one optional analysis (`httpCalls`); written by the [reference provider](../examples/reference-provider) |
| [`http-backend.model.json`](examples/http-backend.model.json), [`http-frontend.model.json`](examples/http-frontend.model.json) | a service with `analyses.routes` and a user interface with `analyses.httpCalls`: two models a reader can link (section 9) |
| [`shop.model.json`](examples/shop.model.json), [`facts.model.json`](examples/facts.model.json), [`cycles.model.json`](examples/cycles.model.json), [`wiring.model.json`](examples/wiring.model.json), [`references.model.json`](examples/references.model.json) | the optional analyses |
| [`overview.scene.json`](examples/overview.scene.json), [`relations.scene.json`](examples/relations.scene.json), [`impact.scene.json`](examples/impact.scene.json), [`focus-invoice.scene.json`](examples/focus-invoice.scene.json), [`open-code.scene.json`](examples/open-code.scene.json) | scenes |
| [`shop-onboarding.tour.json`](examples/shop-onboarding.tour.json) | a tour |
| [`rename.proposal.json`](examples/rename.proposal.json), [`move.proposal.json`](examples/move.proposal.json), [`split.proposal.json`](examples/split.proposal.json), [`refactoring.proposal.json`](examples/refactoring.proposal.json) | proposals (for `shop.model.json`) |

## 5. Projects, types and members

The model has three levels. Names in brackets are what CodeCivitas draws; they are not part of the format.

**Project** (a city): a unit that is built on its own. An assembly, a Maven module, an npm package, a crate, a Go
module.

| Field | Meaning |
|---|---|
| `id`, `name` | see [Stable identifiers](#7-stable-identifiers) |
| `path` | the project file, relative (see [Source locations](#8-source-locations)) |
| `folder` | a grouping above projects (a solution folder, a workspace folder), nested ones joined with `/`; `null` for none |
| `isTest` | the project holds tests. Readers keep test code apart: a test that uses a type does not make it used |
| `analyzed` | `false`: the provider lists the project and could not analyse it. It has no types, and that says nothing about its code |
| `language` *(optional)* | one lower-case word: `csharp`, `java`, `typescript`, `python`, `go`, `rust`, … |

**Type** (a building): a named definition that holds members. A class, an interface, a struct, an enum, a record, a
trait, an object, a module of functions.

| Field | Meaning |
|---|---|
| `project` | the ID of its project |
| `ns` | the namespace or package, `""` for none. Its segments are separated by **dots**, whatever your language writes (`shop.orders`, not `shop::orders`): readers nest by them. One namespace of one project is one district |
| `name` | the short name, with type parameters in angle brackets: `Repository<T>` |
| `qualifiedName` | the full name **as your own tools accept it**. A user selects a building, an agent asks your tool about it by this name |
| `kind` | one of `class`, `struct`, `interface`, `enum`, `record`, `recordStruct`, `delegate`. A closed list: choose the nearest |
| `nativeKind` *(optional)* | what your language calls it, where `kind` is only the nearest: `trait`, `object`, `module`, `union` |
| `access` | one of `public`, `internal`, `protected`, `protectedInternal`, `privateProtected`, `private`. A closed list: choose the nearest |
| `modifiers` *(optional)* | free words: `abstract`, `sealed`, `static`, … |
| `outer` | the ID of the containing type for a nested type, else `null` |
| `generated` | the whole type is machine-written |
| `files` | where it is written; several entries for a type in several files |
| `metrics` | `loc` and `members` are required; `methods`, `complexity`, `cognitive` and numbers of your own are optional |

**Member** (a floor): a method, constructor, property, indexer, field, event, operator or destructor of a type. The
list `members` is optional as a whole: leave it out when you do not deliver members, do not write `[]`.

| Field | Meaning |
|---|---|
| `type` | the ID of the declaring type |
| `kind` | one of `method`, `constructor`, `property`, `indexer`, `field`, `event`, `operator`, `destructor`; `nativeKind` as for types |
| `file`, `start`, `end`, `loc` | where it is written: `file` is a position in the `files` of its type, `null` when not known |
| `complexity`, `cognitive` *(optional)* | measured values; **leave them out** for a member without code |
| `signature` *(optional)* | the declaration as written |

Code that belongs to no type in your language (free functions, top-level statements) needs a home, because the model
has no members outside types. Give each file or module one type and say so with `nativeKind` (the reference provider
does this for JavaScript). How other languages fit is the subject of
[`docs/language-neutrality.md`](../docs/language-neutrality.md).

Such a file type (`kind: "class"`, `nativeKind: "module"`, `static`) also hosts the types of its file that are pure
data: an interface, an enum or a namespace (`nativeKind: "namespace"`) without code, that is without `complexity` and
without a member that has one. CodeCivitas folds them into the building of their file unless the user turns it off,
so a city is not covered with small houses without code. It needs nothing more from you than the module type in the
same project and namespace, with the data type's file among its `files`. [Data types](../docs/contracts.md) in the
contracts says exactly what counts.

## 6. Relationships

`edges` are relations **between types**, one entry per `(from, to, kind)`:

```json
{ "from": "t:orders|shop.orders.OrderService", "to": "t:orders|shop.orders.OrderRepository", "kind": "call", "count": 3 }
```

- **Direction:** from the one that depends to the one it depends on. `from` calls, extends, uses, is given `to`.
- **`count`:** in how many places the code says so, at least 1. Ten calls are one entry with `count: 10`, never ten
  entries.
- **`kind`:** `call` (calls a method or constructor of it), `inherit` (extends or implements it), `use` (names it:
  a field type, a parameter, a cast), `inject` (is given an instance of it from outside, through a constructor or a
  container), `event` (subscribes to an event of it). The list is open: you may write a kind of your own (letters,
  starting lower-case). A reader that does not know it treats it like `use`.
- **`uncertain: true`:** the relation was not read from the code directly: reflection, a name in a string, dynamic
  dispatch you resolved by a guess. Readers draw it differently and never build a firm statement on it.
- A type has no relation to itself; a relation whose two ends are the same type is left out.

`memberEdges` are the same between **members** (`from` and `to` are member IDs), with the kinds `call`, `use` and
`event`. They need `members`. A relation between members of two types refines a relation between those types: write
the type relation too. Relations between members of one type are welcome (who reads this field?).

For large code, write `memberEdgesCompact` instead: the same relations as rows of numbers.

```json
"memberEdgesCompact": {
  "kinds": ["call", "use"],
  "rows": [[5, 0, 0, 1], [5, 3, 1, 2]]
}
```

A row is `[from, to, kind, count]` or `[from, to, kind, count, generatedCount]`: `from` and `to` are positions in
`members` (counted from 0), `kind` is a position in `kinds`. Each `(from, to, kind)` once; `kinds` without repeats; at
most 10,000,000 rows and 1,000 kinds. Either form is enough; if you write both they must say the same.

## 7. Stable identifiers

An ID is a string you choose. Readers never take it apart. Four rules:

1. **Unique across projects, types and members together.** No two of them share an ID, also not a type and a member,
   or a project and a type: a reference names one thing without saying which list it is in. A prefix per list (`p:`,
   `t:`, `m:`) is the easiest way to keep that.
2. **Stable.** The same code gives the same ID in every run, on every machine. Build it from names, never from a
   counter, a memory address or a path of your disk. Bookmarks, tours, zoning and the comparison of two analyses hang
   on it.
3. **Not starting with `~`.** That prefix is reserved for IDs a reader derives (a district, for example).
4. **Complete.** Two overloads need two IDs: put the parameter types into a member's ID. Two types of one name in two
   projects need two IDs: put the project in.

Recommended, and what the examples use:

```
p:<project name>
t:<project name>|<qualified type name with type parameters>
m:<project name>|<qualified type name>.<member name>(<parameter types>)
```

For a language of files and modules, a path in the ID is as good as a dotted name, and readers take it as it is: a dot
or a parenthesis in a file or folder name (`order.service`, `app/(shop)/page`) stays part of it. The form EcmaScope
writes for TypeScript and JavaScript:

```
t:<package>|<module path without extension>               the module of a file
t:<package>|<module path>#<Type>                          a type in it
m:<package>|<module path>#<name>                          a function or constant of the module
m:<package>|<module path>#<Type>.<name>(static)           a member of a type
```

The first `|` ends the package and the first `#` the module. CodeCivitas reads the owner of a member from
`member.type` and its short name from `name`; where it has only a written name (a scene, a tour), it splits a name
with `#` there and at the last dot after it, never inside the path.

What an ID is not:

- It is not a promise across changes. When a type is renamed or moved its ID changes; a reader that compares two
  models pairs such types by other signs (the fingerprints, the name, the file) and says how sure it is.
- It is not the name for tools. That is `qualifiedName`.
- It is not the state of the code. That is `source.revision`: an opaque text that is the same for the same analysed
  state and different after any change. Write one if you can; readers use it to tell whether a model is current.

**The version of your mapping.** If you publish the rules by which your provider maps code to projects, types, members
and IDs, give their version in `source.mappingVersion`: an integer from 1. Raise it exactly when the same code would
get other IDs or be split into projects, types and members otherwise; a new optional field or analysis does not raise
it. Let it go into `source.revision`, so a model of an older mapping is never "unchanged". Without published rules,
leave the field out: absent means "not said", not 1. A reader that sees the version change between two analyses of one
project knows that IDs may differ because of the mapping, not because of the code. Do not keep a field of your own for
this beside it (`x-mappingVersion`); readers never interpret `x-` fields.

One definition is one type, however your build sees it: a type written in several files is one entry with several
`files`; a project built for several targets is one project.

## 8. Source locations

- Paths are **relative to the folder that holds the analysed whole** (the solution folder, the workspace root), with
  forward slashes. They may start with `../` for a file outside it. Never absolute: a model is shared, and names no
  machine. (`source.solution` is the one exception: informational, as your provider saw it.)
- Lines count **from 1**; `start` and `end` are both inside the definition (`end` is its last line).
- A type's `files` lists every file it is written in, each with the lines of the type in that file. A file may carry
  `generated: true`.
- A member names its file as a position in that list (`file: 0`) and its own lines, which lie inside the type's lines
  in that file. `loc` is at most the number of lines from `start` to `end`.

## 9. Optional analyses

Beside the structure a model can carry what an analysis found: which code is used, how tests reach it, side effects,
compiler findings, and more. Each such part is optional and independent. A model without any is complete.

A part shows in three places, and all three must agree:

1. `source.parts` lists the parts the file holds, by name;
2. `analyses.<name>` describes the analysis: its `version`, its totals, its `limits` (what it cannot know);
3. the fields on projects, types and members carry its results.

The parts this version of the format describes: `members`, `memberEdges`, `memberEdgesCompact`, `notes`, `usage`,
`fingerprints`, `references`, `tests`, `summaries`, `semantics`, `cycles`, `returnsSemantic`, `attributes`, `testedBy`,
`refactorPriority`, `diagnostics`, `packageAudit`, `effects`, `effectsVia`, `lifecycle`, `injection`, `insights`,
`routes`, `layerRules`, `httpCalls`. Each is described in the schema and, at length, in
[`docs/contracts.md`](../docs/contracts.md).

A provider delivers the parts it can stand behind and no others. You may also add an analysis of your own under a
name of your own; readers that do not know it ignore it.

One list takes two forms. `analyses.references.audit.narrowed` names each project whose package audit was narrowed
(a level above low, or only direct packages) either by its ID, `"p:Shop.Web"`, or as an object with the settings
read, `{ "project": "p:Shop.Web", "level": "moderate", "mode": "direct" }`, where `level` or `mode` is left out when it
was not recorded. Both forms may stand in one list; `project` must name a project of the model.

### Routes and outgoing HTTP calls

Two parts are made to meet across models. A service says which addresses it offers: `analyses.routes` (part
`routes`). Code that talks to a service says which addresses it calls: `analyses.httpCalls` (part `httpCalls`).
**No provider needs to know the other side.** A reader that holds both models derives which call reaches which route.

```json
"analyses": {
  "httpCalls": {
    "version": 1,
    "total": 2,
    "items": [
      { "client": "generated", "verb": "GET", "path": "${this.baseUrl}/api/orders/${id}", "operationId": "Orders_GetById",
        "member": "m:shop-web|app.api.OrdersClient.getById(number)", "type": "t:shop-web|app.api.OrdersClient",
        "file": "shop-web/src/app/api/orders.client.ts", "line": 16 },
      { "client": "fetch", "verb": "GET", "pathExpression": "link", "file": "shop-web/src/app/reports/report.service.ts", "line": 9 }
    ],
    "limits": ["Addresses read from configuration at run time are not followed."]
  }
}
```

What a provider writes, on either side:

- **What the code says.** A constant goes to `verb` and `path` (a call) or `verbs` and `template` (a route). What
  is not constant goes to `verbExpression`, `pathExpression` or `templateExpression` as source text. Never both
  forms for one thing. The default of an interface counts as constant: `fetch(address)` sends `GET`.
- **Placeholders as the code writes them**: `{id}`, `{id:int}`, `:id`, `[id]`, `${id}`. Do not rewrite them to the
  notation of another framework; the reader compares in a normal form of its own.
- **`client`** is an open word for the way the request is sent: `fetch`, `xhr`, `httpClient` (a client object of
  the platform or framework), `axios`, `generated` (the call stands in a generated client), `other`, or your own.
- **`operationId`** on a call of a generated client and on a route is the identifier of the operation in the API
  description (OpenAPI), exactly as written there. Write it only when it was read, never guessed from a method name.
  A route may also carry `name`, the route name as the framework knows it; a name is shown, never compared.
- **`baseKnown: false`** (a call) and **`prefixKnown: false`** (a route) say that something may stand in front of
  the path that the analysis did not follow: a base address from configuration, an outer group.

How a reader links them (`deriveHttpLinks` in `packages/core`): the same `operationId` on exactly one route is a
link of grade `fact`; the same verb and a path that fits exactly one route is a link of grade `derived`, drawn as
uncertain; a call that fits several routes equally is ambiguous and gives no link; the same route name alone gives
none. As long as one of the two analyses is missing, the answer is "not examined", never "no connection".

These additions came with CodeCivitas 0.3.0, the first version with `validate`; an older reader passes them over.

## 10. Unknown versus empty versus zero

This is the rule providers break most often, and it matters most: **a reader must be able to tell "nothing was found"
from "nobody looked".** A model that blurs the two makes its readers say false things with confidence.

| You write | It means |
|---|---|
| the field is **absent** | not known: not asked for, not supported, or not measurable here |
| an **empty list** `[]` | looked, and there are none |
| the number **`0`** | measured, and the result is zero |

So: a field without code has no `complexity` (absent), an interface of abstract methods has `complexity: 0`. A model
without `members` says nothing about members; `"members": []` says the code has none.

Where "absent" is not precise enough, the format has words for it. Use them rather than inventing a convention:

| What you want to say | How |
|---|---|
| this part of the code was not judged | `analyses.usage.notJudged` (projects), `analyzed: false` on a project |
| the analysis did not run, or ran partly | a `verdict` on the analysis: `notRun`, `partial`, `inconclusive`. `notRun` is not "0 errors" |
| the analysis has known blind spots | `limits`: sentences on `analyses.<name>` |
| a value is certain, or stated by a developer, or derived by a rule, or guessed | `source` on a classified value: `fact`, `explicit`, `rule`, `inferred` |
| a developer stated on purpose that there is none | `roleExplicitlyNone` and its siblings, never together with a value |
| a relation is not proven by the code | `uncertain: true`, with `uncertainReason` |
| a finding is a candidate, and how good | `confidence` (`likely`, `possible`), `reasons`, `doubts` |
| a list is cut off | the full number beside it (`testedByTotal`, `insightsTotal`, `itemsTotal`) |
| part of the tooling failed | `warnings` on the model; `degradedProducers` on the insights |

Two consequences for what a provider may claim:

- **Never call code dead.** An analysis of use names *candidates*, with reasons and doubts. Reflection, serialization
  and code outside the analysed whole can use what no reference shows.
- **Absent is never good news.** No `authorization` on an entrance means unknown, not open. No `usage` on a type means
  used *or not judged*. Readers follow this rule; do not rely on them reading absence your way.

## 11. Provider implementation

A provider that does these things is correct:

1. **Decide the mapping** of your language onto projects, types and members, and keep it
   ([`docs/language-neutrality.md`](../docs/language-neutrality.md) has a table for common languages).
2. **Build IDs from names** ([Stable identifiers](#7-stable-identifiers)).
3. **Write projects, types and relations.** Aggregate relations per `(from, to, kind)`. Drop relations of a type to
   itself. Keep a deterministic order (sorted by ID), so that two runs give the same file.
4. **Add what you can stand behind:** members, member relations, analyses, each named in `source.parts`.
5. **Say what you did not look at** ([Unknown versus empty versus zero](#10-unknown-versus-empty-versus-zero)).
6. **Fill `source`:** `provider`, `providerVersion`, `revision`, `analyzedAt`, `counts` (how many projects, types,
   members, relations and member relations the file holds), `parts`.
7. **Write the file whole:** to a temporary name beside the target, then rename. A reader never sees half a file.
8. **Check it** with `codecivitas validate --strict` in your own tests.

There are three ways to bring a model to CodeCivitas:

| Way | How | Works for |
|---|---|---|
| A file | write the file, open it: `npx codecivitas App.model.json`. The window reloads it when it changes | every provider |
| Through an agent | offer the MCP tool `export_model`; the agent calls it and opens the file with `codecivitas_open` | every provider that is an MCP server |
| Started by CodeCivitas | CodeCivitas starts the provider itself and asks it for the model | AICB only, in this version |

The third way is built for AICB today (it checks AICB's version numbers and tool sets). A provider of your own uses
the first or the second.

Sizes: readers are built for models of 100,000 types and millions of member relations. Past some hundred thousand
member relations, write the compact form.

## 12. MCP integration

A provider that is an MCP server offers one tool, `export_model`. Its arguments and its answer are defined in
[`export-model-0.1.schema.json`](export-model-0.1.schema.json).

```json
{ "sessionId": "/work/orders", "outputPath": "/home/me/.codecivitas/models/orders.model.json", "include": ["members", "memberEdgesCompact"] }
```

- `sessionId` names what to analyse: for AICB the path of the solution file; for your provider whatever names a
  whole (a folder, a workspace file). The name is historical. A caller passes back what the user gave it.
- `outputPath` is absolute. Create missing folders. Replace an existing file as a whole.
- `include` lists the optional parts. Deliver exactly these (a part may bring another with it: member relations bring
  the members). **A part you do not know: refuse the call** with a message that contains
  `Unknown include value(s): a, b`. The caller reads the names after the colon and asks again without them. Do not
  ignore an unknown part silently: the caller would take the model for one that holds it.
- `unlessRevision` *(optional)*: the revision of the file the caller has. If the code still has it, write nothing and
  answer `{ "outputPath": …, "schema": …, "revision": …, "unchanged": true }`.

The answer is one JSON object as the text of the tool result. Keep it short: an agent reads it.

```json
{ "outputPath": "/home/me/.codecivitas/models/orders.model.json", "schema": "codecivitas.model/0.1", "revision": "r1:275bcc56684cc886",
  "counts": { "projects": 2, "types": 8, "members": 29, "edges": 13, "memberEdges": 28 }, "warnings": [], "parts": ["members", "memberEdges"] }
```

`counts` must be the numbers of the file: a caller may compare them and refuse a model that differs, and
`codecivitas validate --result` does. `counts.members` and `counts.memberEdges` are 0 for a file without them. An
answer with `unchanged: true` may leave `counts` out; nothing is compared then.

Three things make a provider pleasant to call:

- **Say what you can do in the tool's own schema:** list the parts you know as the allowed values of `include`. That
  list is the statement of your capabilities; there is no second one to keep in step. What a model holds is said by
  `source.parts`; how good an analysis is by `analyses.<name>.version` and `limits`.
- **Report progress** with MCP progress notifications when the caller sent a progress token. An export of a large
  solution takes minutes; a caller that hears nothing for a long time gives up.
- **Keep tool schemas flat.** Some agent hosts drop `anyOf`, `oneOf`, `$ref` and `null` from tool schemas before the
  model sees them. Plain types and lists of allowed values survive everywhere. `export-model-0.1.schema.json` is not
  flat itself: `include.items` points with `$ref` to an `anyOf` of the known parts and any other text. Do not copy it
  into your tool. Declare `include` as a list of texts (with your parts as `enum` if you like), and check the values
  in your code, refusing an unknown one as said above.

## 13. Validation

```sh
npx codecivitas validate App.model.json                       # a model
npx codecivitas validate tour.tour.json --model App.model.json # a tour, with the symbols looked up in its model
npx codecivitas validate App.model.json --strict --json        # for CI
```

It checks each file against its schema and then against the rules a schema cannot express: unique IDs, references
that lead somewhere, lines inside their files, relations that are not duplicated, counts that match, parts that are
really there, analyses that do not contradict the structure.

| Option | Effect |
|---|---|
| `--strict` | warnings fail too, and fields the format does not name are warnings |
| `--json` | one JSON object on stdout: per file its `format`, `ok`, and every finding |
| `--model <file>` | for a scene, tour or proposal: the model it speaks about; names and IDs are looked up in it |
| `--result <file>` | for one model: the saved answer of the `export_model` call that wrote it; the two are compared |

The format of a file is taken from its `schema` field; a file without one (a scene may leave it out) from its name:
`*.model.json`, `*.scene.json`, `*.tour.json`, `*.proposal.json`, `zoning.json`, `bookmarks.json`. A name that says
another format than the field is an error.

Every finding has a level, a code, the place as a JSON pointer, a sentence, and where it helps what was expected and
what was found:

```
FAIL orders.model.json (model: 2 projects, 6 types, 14 members, 10 relations; 0.0 MB, 12 ms)
  error   schema-enum at /types/0/kind: Must be equal to one of the allowed values (expected: one of ["class","struct",…]; found: "trait")
  warning part-without-data at /source/parts/1: source.parts names "memberEdges", but the file does not hold what it adds
  info    field-outside-schema at /types/0/owner: The format does not name the field "owner" here (6 places): readers ignore it. …
```

| Level | Meaning | Exit code |
|---|---|---|
| `error` | the file breaks the format; a reader may refuse it or read it wrongly | 1 |
| `warning` | the file is readable and says something doubtful or contradictory | 0, with `--strict` 1 |
| `info` | worth knowing; nothing is wrong | 0 |

Exit code 2 means the call itself lacked something (no file named, `--model` not found).

A model that is deliberately small gets no findings for that: missing parts, missing analyses and missing optional
fields are never an error or a warning.

**In the tests of a provider.** Add CodeCivitas with its exact version (0.3.0 or later; it needs Node.js 24 or later,
and brings no other package):

```sh
npm install --save-dev --save-exact codecivitas
```

and let a test check what your provider wrote, here `App.model.json` with the saved answer of its `export_model` call
(`node --test` runs this file, `node` alone too):

```js
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const cli = fileURLToPath(import.meta.resolve("codecivitas/bin/codecivitas.mjs"));
const run = spawnSync(process.execPath, [cli, "validate", "App.model.json", "--strict", "--json", "--result", "answer.json"], { encoding: "utf8" });
assert.equal(run.status, 0, run.stdout || run.stderr);
```

What you may rely on from version to version is in
[`docs/contracts.md`](../docs/contracts.md#checking-files-codecivitas-validate) ("What a provider may rely on").

In a clone of the repository, `pnpm validate [files]` runs the same check; without files it checks every example and
test fixture.

## 14. Compatibility and versioning

Every file names its format and version: `"schema": "codecivitas.model/0.1"`. A reader checks the whole text and
refuses a version it does not know.

**Within a version, fields are only added.** No field changes its meaning, none is removed, no closed list loses a
value. A change an existing reader would notice gets a new version.

How strict each format is follows from who writes it and what a mistake costs:

| Format | Unknown fields | Why |
|---|---|---|
| Model | **allowed** and ignored by readers | providers differ and grow; a reader must survive a newer provider |
| Answer of `export_model` | allowed and ignored | the same |
| Scene | **refused** by the schema | a scene is an instruction; a misspelled field must not silently do nothing |
| Tour | refused by the schema; CodeCivitas' reader drops them and says so | files live in repositories for years: the reader is lenient, `validate` is exact |
| Proposal | refused, also by the reader | a proposal becomes an order to change code; nothing in it may be half understood |
| City plan, bookmarks | refused by the schema; the reader skips what it cannot use | as tours |

For the model this means:

- **Your own fields are fine.** Start their names with `x-` (`"x-owner": "team-billing"`): `validate` then knows they
  are meant, and a later version of the format will never take the name.
- **Open lists grow:** relation kinds, roles, layers, reasons, doubts, parts, analyses. A reader treats an unknown
  value as the schema says (an unknown relation kind is read like `use`) or skips it.
- **Closed lists do not grow within a version:** the kinds of types and members, the access levels, the output kinds
  of projects. A model with another value is invalid. Use the nearest value and `nativeKind`.
- **A known analysis keeps its required fields** in a newer `version` of that analysis. Add fields; do not drop them.
- **Readers must not depend on order, on unknown fields being absent, or on a list being complete** beyond what the
  format states.

CodeCivitas is a preview (0.x). The formats are kept stable on purpose, because files of them live in other people's
repositories; a new version may still come before 1.0 when it has to, and the release notes will name it.

## 15. Common mistakes

| Mistake | Instead |
|---|---|
| `0` or `[]` for something that was not measured or not looked at | leave the field out |
| absolute paths, backslashes | relative paths with forward slashes |
| lines counted from 0 | lines count from 1 |
| one entry per call site | one entry per `(from, to, kind)` with `count` |
| a relation of a type to itself | leave it out |
| IDs from a counter or a hash of something that changes | IDs from names |
| the same ID for two overloads | parameter types in the ID |
| an ID starting with `~` | reserved for readers |
| a kind the list does not have (`trait`, `function`) | the nearest kind, and `nativeKind` |
| `memberEdges` without `members` | member relations need the members |
| a relation between members of two types without a relation between the types | write both |
| `source.parts` or `counts` that do not match the file | describe the file as it is |
| an unknown `include` value ignored | refuse the call with `Unknown include value(s): …` |
| "dead code" | candidates, with `confidence`, `reasons` and `doubts` |
| a value together with its `…ExplicitlyNone` | one of the two |
| writing into the target file directly | write beside it and rename |
| a new field with a plain name | a name starting with `x-` |

## 16. Links to the detailed specifications

- [`docs/formats.md`](../docs/formats.md): the way in: which interfaces are public, which are internal.
- [`docs/contracts.md`](../docs/contracts.md): every contract at length, every optional part of the model with the
  rules readers follow.
- [`docs/interface-architecture.md`](../docs/interface-architecture.md): the ideas behind the formats, what is binding
  and what is not, and where they may go.
- [`docs/language-neutrality.md`](../docs/language-neutrality.md): languages other than C#: a mapping table and a
  proposal for the next version.
- [`docs/verification-of-intent.md`](../docs/verification-of-intent.md): a proposal: comparing what a change was meant
  to do with what it did.
- [`examples/reference-provider`](../examples/reference-provider): a provider in one file.
- The TypeScript types the schemas are checked against: `packages/core/src/model.ts`, `scene.ts`, `tour.ts`,
  `proposal.ts`, `provider.ts`.

The formats are open: anyone may implement them in any software, open or closed, without permission or attribution.
The schema files are under the Apache License 2.0.

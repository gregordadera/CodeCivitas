# Languages other than C#

The model format was built together with a provider for C#, and it shows. This page says where, how code in other
languages can be laid onto the model **today**, and what a later version of the format could change. The first two
parts describe what is; the third is a proposal and binds nobody.

**Contents**

- [Where the format speaks C#](#where-the-format-speaks-c)
- [Laying another language onto the model today](#laying-another-language-onto-the-model-today)
- [Mapping table](#mapping-table)
- [What does not fit](#what-does-not-fit)
- [Proposal for a later version](#proposal-for-a-later-version)

---

## Where the format speaks C#

The **core** of the model is language-neutral in its structure: projects that hold types that hold members, relations
between them counted per kind, source locations, metrics. Nothing in it needs a compiler of a particular language.

The coupling is in the vocabulary. Sorted by how much it matters to a provider for another language:

| Where | What is C# about it | Effect on another language |
|---|---|---|
| `type.kind`: `class`, `struct`, `interface`, `enum`, `record`, `recordStruct`, `delegate` | the list is C#'s, and it is **closed** in the schema | a trait, an object, a union, a module of functions must take the nearest kind |
| `member.kind`: `method`, `constructor`, `property`, `indexer`, `field`, `event`, `operator`, `destructor` | C#'s members; closed | a free function is a `method` of a module type |
| `access`: `public`, `internal`, `protected`, `protectedInternal`, `privateProtected`, `private` | C#'s levels; closed | package-private, `pub(crate)`, exported and unexported must take the nearest |
| `ns` | segments are separated by dots, and readers nest districts by them | `a::b` and `a/b` must be written `a.b` |
| `name` | type parameters in angle brackets (`Repository<T>`); readers leave them out when a name is looked up | other notations (`Repository[T]`) are not recognised as parameters |
| `project.outputKind`: `exe`, `library`, `test` | closed, three values | fits most build systems |
| `project.targetFrameworks`, `friends`, `packages[].central` | .NET build concepts | optional: left out |
| `source.solution`, `source.filter` | a solution file | informational: any name for the analysed whole |
| relation kinds `inject`, `event` | constructor injection and events as C# has them | optional kinds: a language without them never writes them |
| analyses `notes`, `attributes`, `injection`, `lifecycle`, `diagnostics`, `references` | words from .NET: attributes without the `Attribute` suffix, lifetimes of the Microsoft container, NuGet restore, entry kinds such as `pageHandler` and `hubMethod` | optional parts: a provider that cannot fill one honestly leaves it out |
| analyses `routes`, `httpCalls` | the counters `controller`, `minimalApi` and `conventionalActions` of `routes` are ASP.NET's; the entries themselves are neutral (verbs, an address, a handler; a verb, an address, a client) | any framework can fill them: `routes.bySource` counts by the provider's own `source` words (`routeHandler` for a file-based router is known), placeholders are written as the framework writes them |
| the word lists of the analysis of use (`friendAssembly`, `mefPart`, …) | names of .NET mechanisms | open lists: a provider adds its own words, readers keep them as written |

Outside the format, three places in CodeCivitas itself assume .NET. They concern a user of another provider, not the
provider's author:

- `codecivitas <path>` opens a solution file (`.sln`, `.slnx`, `.slnf`) or a model file. Code in another language is
  opened as a model file.
- CodeCivitas can start a provider itself and ask it for a model. That path is built for AICB: it checks AICB's
  version numbers and tool sets. Another provider is used through a model file or through an agent.
- The argument of `export_model` that names what to analyse is called `sessionId`.

And CodeCivitas reads some optional analyses with .NET knowledge: the lens Security finds entrances by the names of
ASP.NET attributes when the provider did not name them as entries. A provider for another framework names its
entrances itself (`usage.entry`), and the lens works without that knowledge.

## Laying another language onto the model today

Four decisions make a mapping. Take them once, write them into your provider's documentation, and keep them: IDs,
bookmarks and tours depend on them.

1. **What is a project?** The unit your build system builds and tests on its own: a Maven or Gradle module, an npm
   package or a workspace member, a Python distribution or top-level package, a Go module, a crate, a CMake target.
   Where tests live inside the unit (Maven's `src/test`, Rust's `#[cfg(test)]`, Go's `_test.go`), write the tests as
   a second project (`orders.test`, `isTest: true`). Readers keep test code apart by project, and by nothing else.
2. **What is a namespace?** The package or module path, with dots between its segments. Where the language has none,
   use the folder path below the source root.
3. **What is a type?** Every named definition that holds members: classes, interfaces, traits, structs, enums,
   objects. Code outside any of them (free functions, module-level variables, top-level statements) gets one type per
   file or module, with `nativeKind: "module"`. Choose `kind` by what a reader should understand at a glance, and say
   the language's own word in `nativeKind`.
4. **What is a relation?** `call` and `inherit` mean the same in every language. `use` is every other mention of a
   type. Write `inject` only where a dependency is handed in from outside by a visible mechanism (a constructor
   parameter of a service type, a container registration), and `event` only for a subscription to something a type
   announces. When in doubt, `use` is always right.

**Markup files and templates.** A component whose view stands in a file of its own (an Angular component with its
`.html` template, a Vue component, a XAML or Razor page with code behind) is **one type with two `files`**: the code
file and the markup file. The template gets no type of its own. What the template does (a click calls a method, the
view uses another component) is a relation of the component's type, and of its member where the template names one.
A member says in which of the type's files it stands (`file`). A component that a routing table names as a view
carries `role: { "value": "page", "source": "fact" }`, the same word as a page of a file-based router; a handler of
a request is `endpoint`.

In a dynamically typed language many relations cannot be read from the code. Do not guess silently. Either leave a
relation out and say so (a sentence in `warnings`, a `limits` entry of an analysis), or write it with
`uncertain: true`. A model with fewer, certain relations is worth more than one with many invented ones.

## Mapping table

How well the common languages fit, with the decisions that suggest themselves. "Fit" rates the format, not a
provider: how much of the language can be said without bending a word.

| Language | Project | Namespace | Types, with `kind` (and `nativeKind`) | Access | Fit | Loses or bends |
|---|---|---|---|---|---|---|
| **C#** | assembly | namespace | as named | as named | full | nothing |
| **VB.NET** | assembly | namespace | `Module` → `class` (`module`), `Structure` → `struct` | `Friend` → `internal` | full | nothing of note |
| **F#** | assembly | namespace, module path | module → `class` (`module`), union → `enum` (`union`), record → `record`, function → `method` (`function`) | as C# | good | signature files, computation expressions; type abbreviations have no kind |
| **Java** | module, source set | package | class, interface, enum, record as named; annotation type → `interface` (`annotation`) | package-private → `internal` | good | no events (`event` unused); listeners are `use` or `call` |
| **Kotlin** | module, source set | package | object → `class` (`object`), data class → `record`, sealed interface → `interface`, top-level functions → `class` (`file`) | `internal` as named | good | extension functions belong to their file's type, not the extended type |
| **TypeScript / JavaScript** | package | folder path | class, interface, enum as named; type alias → `interface` (`type alias`); a file's functions → `class` (`module`) | exported → `public`, not exported → `internal`, `#x`/`private` → `private` | medium | structural typing: who "implements" an interface is often not written; many relations are uncertain without type information |
| **Python** | distribution, top-level package | package path | class as named; a module's functions → `class` (`module`); `Protocol` → `interface` (`protocol`) | by convention: `_x` → `internal`, `__x` → `private` | medium | no static types by default: relations through values are unknown; access is a convention |
| **Go** | module | package path | struct → `struct`, interface → `interface`, named func type → `delegate`; a package's functions → `class` (`package`) | exported → `public`, unexported → `internal` | good | methods are declared outside the struct (fits: they are its members); interfaces are satisfied implicitly, so `inherit` needs the type checker |
| **Rust** | crate | module path | struct, enum, trait → `interface` (`trait`), a module's functions → `class` (`module`) | `pub` → `public`, `pub(crate)` → `internal`, none → `private` | good | `impl` blocks: the members of a type come from several places (fits: one type, several `files`); enums with data are `enum` (`enum`) though they are more than a list |
| **C++** | target (library, executable) | namespace | class, struct, enum; free functions → `class` (`namespace`); a template is one type | `public`, `protected`, `private` as named | medium | declaration and definition in two files (fits: two `files`); the preprocessor: what is compiled depends on the configuration, as with C#'s target frameworks |

For every language the same four things stay unsaid by the format, and go into `nativeKind`, `modifiers`,
`signature` or fields of your own (`x-…`): the language's own kind, its own access level, type-system detail (variance,
bounds, lifetimes), and anything about the language's module system beyond a dotted path.

## What does not fit

Honest limits of version 0.1, in the order they will be met:

1. **The closed lists.** `nativeKind` says what a thing really is, and a reader that knows nothing of the language
   still shows a class where there is a trait. There is no `nativeAccess`.
2. **One language per project.** `language` stands on the project. A package that mixes TypeScript and JavaScript, or
   a project with C# and F# files, can only name one.
3. **Members need a type.** Free functions are bent into a module type. That works, and it is a convention each
   provider has to choose.
4. **One home per type.** A type belongs to exactly one project and one namespace. Members added to a type from
   another package (open classes, extension members) have no place but the type that declares them.
5. **Relations are between named things.** A closure, a lambda, an anonymous class has no node; its relations belong
   to the member that holds it.
6. **Vocabulary of the optional analyses.** Entry kinds, lifetimes and note forms carry .NET names. The lists are open,
   but a reader gives meaning only to the words it knows.

None of these stops a correct, useful model. They limit how exactly a model can speak.

## Proposal for a later version

*Status: proposal. Nothing of this is implemented or decided, except where it says "done".*

### Done in 0.1, additively

- `project.language`: one lower-case word. Optional; nothing is derived from it.
- `type.nativeKind`, `member.nativeKind`: the language's own word, shown as written (on the card and in the member
  titles of the window). A type with `nativeKind: "module"` is drawn by its role, name and project, not as the shed of
  a static helper.
- The rules for `ns` (dots) and `name` (angle brackets) are written into the schema.

They cost existing providers and readers nothing: a model without them is read exactly as before.

### Question 1: opening the closed lists

| Option | What changes | For | Against |
|---|---|---|---|
| **A. Keep the lists closed, grow `nativeKind`** (today) | nothing | every reader understands every model; no reader meets a kind it cannot draw | models speak C# with footnotes; a tool for another language reads `nativeKind` as the real kind anyway |
| **B. Open `kind` in a new version**: known values plus any word, unknown read as `class` (types) or `method` (members) | schema of 0.2; readers map unknown kinds | honest models; the pattern already works for relation kinds | every reader needs a fallback; statistics by kind become provider-dependent |
| **C. A neutral core list** (`class`, `interface`, `struct`, `enum`, `record`, `function-container`, `alias`, …) with `nativeKind` beside it | new list in 0.2, mapping for old values | one vocabulary for all languages | a new closed list repeats the problem one level up; needs agreement between independent providers that do not exist yet |

**Recommendation:** stay with A until at least two independent providers for other languages exist, then B. C is the
kind of standard that should be written by several implementers, not before them. The same holds for `access`
(option B: known values plus words such as `package`, `crate`, `file`).

### Question 2: language below the project

| Option | For | Against |
|---|---|---|
| **A. `language` on the project only** (today) | simple, enough for most builds | mixed projects name one language |
| **B. `language` also on a type**, overriding the project's | exact; additive in 0.1 | one more field on every type of a mixed project |
| **C. `source.files[].language`** | exact for files | only present with the fingerprints part; types in several files of two languages do not exist in practice |

**Recommendation:** B, when a provider needs it. It is additive and can be added to 0.1 without a new version.

### Question 3: code outside types

| Option | For | Against |
|---|---|---|
| **A. A module type per file** (today's convention) | no change; cities stay readable (a building per file of functions) | a convention each provider chooses; two providers for one language may differ |
| **B. Members that belong to a namespace** (`member.type` optional, `member.ns` instead) | says what is the case | a breaking change for every reader: members without a building |
| **C. Write the convention down per language** as a profile (a short document: "a model of a Go module looks like this") | two providers for one language agree; no format change | documents to maintain |

**Recommendation:** A with C. A profile is cheap, and it is where the agreement between providers belongs.

### Question 4: the vocabulary of the analyses

The open lists (entry kinds, lifetimes, doubts, roots) should stay open and grow by use. What would help without a new
version: for each list, a note in the contract which words are general (`main`, `test`, `singleton`) and which belong
to one platform (`pageHandler`, `mefPart`), so that a provider for another platform knows which to reuse and where
to add its own. That is documentation work, and it should follow the first real provider for another platform.

### Question 5: the way in for other providers

Opening a folder of another language and starting a provider for it needs a way to tell CodeCivitas which program
that is (an option such as `--provider <command>`, or an entry in a configuration file), and a start that does not
assume AICB's version numbers. This is a feature of the program, not of the formats, and the formats are ready for
it: `export_model` is neutral, and a provider states what it can do in its tool schema. It is the one change that
would make another language a first-class citizen for a user, and it should be designed with one real provider at
hand.

### What should not be done

- No language-specific fields in the core (`rustLifetimes`, `pythonDecorators`): they belong under `x-…` or in an
  analysis of the provider's own.
- No second model format per language. The value of the format is that one reader reads them all.
- No renaming of existing fields for neutrality's sake (`ns`, `sessionId`): files and tools that use them exist.

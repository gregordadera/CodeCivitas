# Reference provider

A provider is a program that analyses code and writes a CodeCivitas model. This folder holds a small one, written to
be read: one file, no dependencies, no AICB, no Roslyn, no .NET. It analyses a small subset of JavaScript and writes a
valid `codecivitas.model/0.1` file.

It is an example of the format, not a JavaScript analyser. Use it to see what a provider has to get right, then write
your own for your language with a real parser.

```sh
node provider.mjs sample --out library.model.json --include members,memberEdges,httpCalls
npx codecivitas validate library.model.json --strict
npx codecivitas library.model.json
```

The first line analyses the folder `sample` and prints the short answer of `export_model`. The second checks the file.
The third opens it as a city.

## What it shows

| Rule of the format | Where in `provider.mjs` |
|---|---|
| IDs are chosen by the provider and are the same in every run (`p:`, `t:`, `m:`), never starting with `~` | "Projects, types and members" |
| Paths are relative to the analysed folder, with forward slashes; a model names no machine | `rel` |
| One type per definition, with its files and lines (lines count from 1) | `addType` |
| A metric that was not measured is left out, never written as 0 | `addMembers` (`complexity` of a field) |
| Relations are counted per (from, to, kind); a type has no relation to itself | `Relations`, `relate` |
| Relations between members refine a relation between their types | `relate` |
| The two forms of member relations say the same | `compact` |
| What the analysis could not know is said, not guessed | `warnings` (calls on values) |
| An optional analysis is written only when asked for, with its count, its meaning and its limits | `httpCalls` |
| A constant goes to `verb` and `path`, anything else to `verbExpression` or `pathExpression`; placeholders stay as the code writes them | `httpCalls` |
| `source.counts`, `source.parts` and `source.revision` describe the file | "The model" |
| The file is written beside the target and renamed | the last lines |
| A part the provider does not know is refused with `Unknown include value(s): a, b` | "The call" |
| The answer is short: `outputPath`, `schema`, `revision`, `counts`, `warnings`, `parts` | the last line |

## How another language is laid onto the model

JavaScript has no assemblies, no namespaces and code outside classes. The provider decides:

| JavaScript | Model |
|---|---|
| a package (`package.json`) | a project, `language: "javascript"` |
| the folders below `src/` | the namespace, below the package's name |
| a class | a type of kind `class` |
| the functions and constants of a file | one type of kind `class` with `nativeKind: "module"`; its members are static, with `nativeKind` `function` or `constant` |
| `new X()`, `X.f()`, `f()` | a `call` relation |
| `extends X` | an `inherit` relation |
| `@param {X}` on a constructor | an `inject` relation |
| any other mention of `X` | a `use` relation |
| a private name (`#x`) | `access: "private"` |
| `fetch(address, options)` | an entry of `analyses.httpCalls` (part `httpCalls`), `client: "fetch"` |

The general rules for such decisions are in [`docs/language-neutrality.md`](../../docs/language-neutrality.md).

## Its output is an example of the repository

[`schema/examples/custom-provider.model.json`](../../schema/examples/custom-provider.model.json) is what this provider
writes for `sample` (with `--include members,memberEdges,httpCalls --at 2026-12-13T12:00:00Z`). A test compares the two byte
for byte, so the example cannot go stale.

## Offering it as `export_model`

CodeCivitas and agents ask a provider for a model through one MCP tool, `export_model`. To offer this program that way,
wrap it in an MCP server of your choice whose tool `export_model` takes `sessionId` (what to analyse), `outputPath` and
`include`, runs the analysis, and answers with the JSON line this program prints as text. The arguments and the answer
are defined in [`schema/export-model-0.1.schema.json`](../../schema/export-model-0.1.schema.json).

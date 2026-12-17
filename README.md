<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/codecivitas-logo-square-on-dark.png">
    <img src="docs/logo/codecivitas-logo-square-light.png" alt="CodeCivitas" width="320">
  </picture>
</p>

**Explore your codebase as a city, together with your AI agent.**

> **Version 0.3.0 is out, with a security fix for Windows: please update.** See [what is new](#new-in-030) and
> [Get started](#get-started).

English · [Deutsch](README.de.md)

https://github.com/user-attachments/assets/0ed725cf-7ea1-43be-bd3d-28f9a3d4b807

---

## What is CodeCivitas?

Every codebase has a shape, but you rarely get to see it. You open files one by one, jump between tabs and slowly
build a map in your head. CodeCivitas draws that map for you.

CodeCivitas turns a codebase into a land of cities you can walk through:

- **Projects become cities, namespaces become districts, types become buildings.** Where something stands tells you
  where it belongs. Big things look big, small things look small.
- **Lenses answer questions.** Instead of switching layers on and off, you ask a question, such as *"Where is it
  complicated?"*, *"What is no longer used?"* or *"What is affected if I change this?"*, and the city shows the answer.
- **Your AI agent is your guide.** It can take you on a tour, point at the places that matter and explain how they fit
  together. You and the agent look at the same city at the same time, and you always keep the wheel.
- **Facts come from the code, words come from the AI.** The structure you see is measured, not guessed. The agent adds
  explanations, and you can always tell the two apart.
- **Every path ends at the real line of code.** The city is a way in, not a replacement. One click and you are in the
  source.

## See where your agent is looking

![The whole city at dusk from above: a warm light in the centre with beams running to many buildings that glow faintly](docs/images/agent-light-cone-dusk.jpg)

An AI agent reads code all the time, and usually you cannot see where. In CodeCivitas it leaves a trail: what it has
just read lights up, together with the code it is likely to read next. You see at a glance which part of the system
your agent is working with, and which parts it has not touched.

The timeline in the panel Agent tells the same story in order: what your agent is doing right now, and every call
before it, with what it read or changed and how long it took. A click on a row flies to the building.

![An airport outside the city: a small plane labelled with the agent's name stands at the terminal](docs/images/agent-arrives-airport.jpg)

When an agent connects, its plane lands.

## A closer look

![A selected building split into floors next to the real C# code, with one method highlighted and a card with facts about the class](docs/images/city-and-code.jpg)

**Straight to the code.** Pick a building and read the real source beside the city. Each floor is a member, and the
card tells you what the class is, who uses it and what it uses.

![The city at dusk from above with glowing arcs between the projects](docs/images/system-connections.jpg)

**See the whole system.** The main connections between projects at a glance.

![A darkened city where a few buildings glow red; a card explains why the selected class is likely unused](docs/images/lens-unused.jpg)

**Ask a question.** *"What is no longer used?"* The city shows the candidates and says why, and what speaks against it.

![The city with a tour bar showing station 2 of 4, its explanation and a field to ask a question](docs/images/guided-tour.jpg)

**Take a tour.** Your agent walks you through the code station by station, and you can ask about any of them.

![An evening view of tall buildings with lit windows, trees and a river](docs/images/evening-street.jpg)

**Day and night.** After dark, lit windows show which classes other code refers to.

<sub>Screenshots showing a generated sample system.</sub>

## More in the first preview

- **Learn it by doing.** A short guided practice in the sample city shows you the controls one at a time: moving
  around, finding a type, asking a question, reading the code. A first flight over your city gives you the lay of the
  land, with subtitles and an optional voice.
- **Find your way.** A compass, a mini map and a flat 2D map for large systems. Parks, squares and a few landmarks
  give districts a face you can remember. From close by, streets get paving, crossings, lamps, benches and trees.
- **Read and change code in place.** The source opens next to the city with C# colours. Small edits can be made
  right there, and your own editor (VS Code or Visual Studio) is one click away.
- **Ask your agent about what you see.** Select a building, a few buildings or the whole city, and CodeCivitas
  drafts a question for your agent. You read it, change it if you like, and send it yourself.
- **Make your own tours.** Ask your agent to write one, or put one together from the views you visit. Tours are
  saved next to your solution, so your team can take them too.
- **See what changed.** When you come back, the city tells you what is new, what grew, what was renamed and what is
  no longer used since your last visit.
- **Keep notes.** Mark what you keep on purpose, and the city and your agent will remember it.
- **In English and German.**

## New in 0.3.0

- **A security fix for Windows: please update.** CodeCivitas 0.1.0 to 0.2.2 started Git by its bare name, and
  Windows looks for such a program in the folder of the solution first. A file named `git.exe` in that folder, for
  example from a download or a repository you do not trust, ran as soon as the city opened. CodeCivitas now starts
  Git, AICB and the browser by their full path.
- **Check the files your own tool writes.** `npx codecivitas validate App.model.json --strict` says whether a model, a
  scene, a tour or a proposal keeps its format, and names each fault with its place in the file. It works in your tests
  and in CI, and what it promises stays stable from version to version. It needs no AICB and no window.
- **Connect your own language.** The [guide for providers](schema/README.md) explains the open model format step by
  step, and a [small provider](examples/reference-provider) without any dependency shows it at work.
- **TypeScript and JavaScript models open on their own.** [EcmaScope](https://github.com/gregordadera/EcmaScope)
  writes the model of a TypeScript or JavaScript project; open it with the folder of its code:
  `npx codecivitas shop.model.json --source path/to/shop`. The window shows the code, the HTML template of an
  Angular component as the second file of its type, and the language's own words (a function, a type alias). Your
  bookmarks, zoning and tours go into the repository as they do for a solution, and
  `npx codecivitas city export shop.model.json --source path/to/shop` takes them into the shared page.
- **Fewer buildings, and the code stands out.** In a TypeScript or JavaScript city, interfaces, type aliases and enums
  without code fold into the building of their file. The card of that building lists them: a click selects one and
  opens its code. Search finds them by name. Under Settings › Data types each gets a building of its own again.
- **Outgoing HTTP calls in the model.** A model can now say which addresses a user interface calls, so a service and
  its user interface can later be linked call by call. The window does not draw these links yet.
- **Calls and uses told apart.** Above the code, the member being read shows what it calls apart from what it only
  uses, such as a field: "Calls 5 | Uses 21" instead of "Calls 26". Lists and chips name a member by the
  language's own word, such as function or constant, where the model has one.

For a C# solution, the city looks and works as in 0.2.2, except that the code panel tells calls and uses apart.

## New in 0.2.2

- **Impact names every test class.** With AICB 0.5.610.1 or later the lens Impact names each test class that reaches
  the selected type, with how many of its test methods do, for example "5 test methods of MixerTests", not only the
  first few tests. The card of the lens Tests names them too.
- **The city stays where it is.** A district that grows no longer squeezes a building too close to its neighbour, so
  nothing moves at the next start.
- **Your view survives a short drop of the connection**, the list and the to-do pins follow every new analysis, and a
  new analysis you ask for while one runs is no longer lost. "Who uses it?" says when AICB does not know a renamed
  name, instead of "nobody".
- **Share with the team from the window.** Your bookmarks and your zoning go into the repository file a clone opens
  with, and after a `git pull` the window reads shared bookmarks again and asks before it follows a changed zoning.

## New in 0.2.1

- **Your own change wins over a late confirmation.** When you switch the lens or move the camera while a scene of your
  agent is still flying in, its confirmation that arrives later no longer switches back what your agent reads. The
  parts of the scene you did not touch still count.
- **Impact with a filter on the kinds of relations** keeps the test classes the analysis maps to the selected type
  apart from the types the chosen kinds reach, and names every mapped class, also when several share an inherited test
  method. A capped list says that it names only some of the tests.
- **Tour documents name the right overload**, and the model comparison shows a new restored NuGet version also when
  the declared range stays the same.

## New in 0.2.0

- **Impact tells a sure dependency from a possible one.** Some relations the analyzer cannot be sure of, such as a
  type found by reflection. When such a relation brings a type nearer than any certain way, the lens Impact now says
  both, for example: "Direct use possible (through an uncertain relation). A dependency is established in 2 steps
  (via B)." The card, the list, the legend and what your agent reads say the same, and hiding the uncertain ones keeps
  these types.
- **Types in test projects are called what they are.** Impact counts them as "9 types in test projects" instead of
  calling them tests. Where the analysis maps test methods to the selected type, their classes are named apart; an
  older model says that it does not tell.
- **The city export leaves out more.** `npx codecivitas city export` now leaves out the responsibility and context
  written in `<ai>` tags, like the other comments; role, layer and domain stay. Exporting a solution filter (`.slnf`)
  works and uses the filter's name.
- **Fixes.** The head of the code panel names the line you opened, not a line further down in a short file, and
  so does the link to VS Code. With several windows open, a window takes the lead only after something you did in it,
  and the agent's scenes no longer reset when an older confirmation arrives late.

## New in 0.1.2

- **From your editor into the city.** `npx codecivitas show src/Shop/Cart.cs:42` flies the open city to the building
  of that file and line. Bind it to a key in VS Code, Visual Studio or Rider (see the
  [CLI README](packages/cli/README.md)), and the city follows the code you are reading.
- **Watch the new buildings grow.** The tab Chronicle and the search offer "Let the new buildings grow": the buildings
  that are new since your last visit or since the previous analysis sink into the ground and grow once more, and the
  others stand. In the 3D city you see them grow from afar too, and their scaffolds, signs and names grow with them.
  With reduced motion they light up instead.
- **Tours with pictures, and as a PDF.** `npx codecivitas tours markdown --output docs/onboarding.md --pictures` adds
  a picture of the city at each station, and `npx codecivitas tours pdf` writes a tour as a PDF to hand on. Both use
  the Chrome or Edge on your machine.
- **Fixed: no paths in tour documents.** A tour written with `--output` outside the solution's repository linked its
  files by a way up to the drive, which spelled the folders of your machine into the document. Links are now made only
  from inside the repository; elsewhere the files are named without a link.

## New in 0.1.1

- **Landscapes.** The land between the cities comes in three looks: Woodland (the default), Winter and South. You
  are asked once when you open a solution, and Settings → Landscape changes it any time. Every landscape means the
  same: a belt of trees around each city, water around each solution folder, mountains at the border of the
  solution, the coast with the harbour for foreign code. The city itself and its layout stay exactly as they are.
- **Share views with your team.** `npx codecivitas bookmarks export` puts your bookmarks into
  `.codecivitas/bookmarks.json` beside the solution. Commit it, and everyone who opens the solution finds them under
  "Shared in the repository".
- **Share the city with people who do not have CodeCivitas.** `npx codecivitas city export` writes your city as one
  HTML file that any browser opens, also straight from disk. It carries the names from the code, never the source
  code or its comments.
- **Tours and diagrams for your docs.** `npx codecivitas tours markdown` writes a tour as a Markdown document for a
  wiki or a pull request, and "Copy as diagram" puts the selection, a way or the projects on the clipboard as a
  Mermaid diagram.
- **The city plan of the repository.** The build mode says whether the plan of the districts comes from the
  repository. If you changed it, you can adopt the repository's plan again; yours is kept, and one click brings it
  back.
- **Fixes.** What your agent reads about the selection is shorter and to the point, tours of a model without member
  data no longer call members outdated, and changes you make while a new analysis loads are no longer lost.

## Who is it for?

The first preview is made for developers who **find their way into code they do not know yet**: a new job, a new
team, an inherited project, an open-source project you want to contribute to.

It helps with everyday work on familiar code too, and architects and tech leads can look for weak spots: the
architecture, the hotspots and the state of the code each have a lens. Later versions will do more for them, and for
people who are learning how real software is put together.

## Where do the facts come from?

CodeCivitas does not guess how your code fits together. It is shown what is really there by an analyzer that reads
the code the way the compiler does.

Today there are two such analyzers: **[AICB](https://github.com/gregordadera/aicb-roslyn-mcp)** (AIContextBuilder), which reads **C# / .NET**
solutions, and **[EcmaScope](https://github.com/gregordadera/EcmaScope)**, which reads **TypeScript and JavaScript**
projects. A sample city that needs nothing else comes with CodeCivitas, so you can look around right away.

More analyzers are being built. Each is a local MCP server of its own and writes the same open model, so the city
can show more languages:

| Analyzer | Languages | Source code | Status |
|---|---|---|---|
| [AICB for C#](https://github.com/gregordadera/aicb-roslyn-mcp) | C# / .NET | closed | available |
| [EcmaScope](https://github.com/gregordadera/EcmaScope) | TypeScript, JavaScript | open (Apache-2.0) | available |
| [SerpentScope](https://github.com/gregordadera/SerpentScope) | Python | open (Apache-2.0) | in development |
| [AICB for Java and Kotlin](https://github.com/gregordadera/aicb-jvm-mcp) | Java, Kotlin | closed | in development |
| [AICB for C and C++](https://github.com/gregordadera/aicb-cpp-mcp) | C, C++ | closed | in development |
| [GobanScope](https://github.com/gregordadera/GobanScope) | Go | open (Apache-2.0) | in development |
| [ElephantScope](https://github.com/gregordadera/ElephantScope) | PHP | open (Apache-2.0) | in development |
| [HermitScope](https://github.com/gregordadera/HermitScope) | Rust | open (Apache-2.0) | in development |

The city itself does not care which language it shows. **You are welcome to fork CodeCivitas** and connect an
analyzer for any other language. We would love to see it. The model it reads is an open
format, and so are tours and scenes: see [Formats and interfaces](docs/formats.md). The guide for writing such an
analyzer is [schema/README.md](schema/README.md); a small one to read, without AICB, is in
[examples/reference-provider](examples/reference-provider); `npx codecivitas validate` checks what it writes.

## Try it on the example

Besides the sample city, this repository holds a small C# solution to try CodeCivitas on:
[`examples/ColorMixer.SelectionLab`](examples/ColorMixer.SelectionLab). It is ready to open: AICB is set up for Codex,
Claude Code and OpenCode, the city is planned (layers, business areas and the buildings of every district), and a
short tour explains the code. Its [README](examples/ColorMixer.SelectionLab/README.md) says what you need and how to
open it.

## Which agents?

CodeCivitas works with AI coding agents, not just one vendor's. Your agent connects to the city through the
[Model Context Protocol (MCP)](https://modelcontextprotocol.io). We have tried it with **Codex**, **Claude Code** and
**OpenCode**; other agents that speak MCP should work too. You do not need an agent to look around: the city, the
lenses and the code work on their own.

## What is version 0.1?

A first preview. It is meant to be tried, questioned and improved. Expect rough edges, and expect things to change.
Your feedback will shape what comes next.

What you need:

- [Node.js](https://nodejs.org) 24 or later.
- A current browser. A graphics card helps; without one, CodeCivitas shows a flat map instead of the 3D city.
- For your own code: a C# / .NET solution and the AICB analyzer, or a TypeScript or JavaScript project and the
  EcmaScope analyzer. For the sample city: nothing else.

## Get started

**Look around first.** The sample city needs nothing else:

    npx codecivitas --sample

**Open your own C# / .NET solution.** Install the analyzer [AICB](https://github.com/gregordadera/aicb-roslyn-mcp) once, then start CodeCivitas in the folder of your
solution:

    dotnet tool install -g aicb-roslyn-mcp
    npx codecivitas

**Open your own TypeScript or JavaScript project.** Install the analyzer [EcmaScope](https://github.com/gregordadera/EcmaScope)
once, let it write the model of your project, then open the model with the folder of its code:

    npm install -g ecmascope
    ecmascope export path/to/shop --out shop.model.json
    npx codecivitas shop.model.json --source path/to/shop

`ecmascope export` takes a folder, a `package.json` or a `tsconfig.json`. Run the installed `ecmascope`, not
`npx ecmascope` in the folder of the project: there npm follows the project's `.npmrc`. Export again when the code has
changed.

**Connect your agent.** CodeCivitas speaks the Model Context Protocol (MCP):

| Agent | Set up with |
|---|---|
| Claude Code | `claude mcp add codecivitas -- npx -y codecivitas mcp` |
| Codex | `codex mcp add codecivitas -- npx -y codecivitas mcp` |
| OpenCode | in `opencode.json`: `"mcp": { "codecivitas": { "type": "local", "command": ["npx", "-y", "codecivitas", "mcp"] } }` |

On Windows, put `cmd /c` in front of `npx`. `npx codecivitas --help` prints the lines for your system. The
[package page](https://www.npmjs.com/package/codecivitas) explains the options, the agent recipes and how to let
your agent use AICB too. If something does not work, see [Troubleshooting](docs/troubleshooting.md).

## Free, and staying free

CodeCivitas is free and open source under the [Apache License 2.0](LICENSE). There are no paid features and none are
planned.

## Feedback, issues and contributions

- **Watch** this repository to hear about new versions.
- **Something does not work?** See [Troubleshooting](docs/troubleshooting.md) first.
- **Found a problem or have an idea?** Open an [issue](../../issues/new/choose). The forms ask for what we need to
  help you. Please read [how we handle issues and contributions](CONTRIBUTING.md) first.
- **Questions and showing what you built** belong in [Discussions](../../discussions).
- **Security problems** are reported privately, never in a public issue: see [SECURITY.md](SECURITY.md).
- Everyone taking part follows our [code of conduct](CODE_OF_CONDUCT.md).

CodeCivitas is maintained by a single person. Every report is read, but an answer can take a few days.

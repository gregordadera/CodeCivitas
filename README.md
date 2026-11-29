# CodeCivitas

**Explore your codebase as a city, together with your AI agent.**

> **Coming soon:** the first preview, **version 0.1**, will be released on **Friday, December 4, 2026**.
> Watch this repository (or star it) to be notified when it is out.

![A software system as a city in daylight: groups of towers in different colours, canals, roads and bridges between them, mountains on the horizon](docs/images/hero-city-day.jpg)

---

## What is CodeCivitas?

Every codebase has a shape, but you rarely get to see it. You open files one by one, jump between tabs and slowly
build a map in your head. CodeCivitas draws that map for you.

CodeCivitas turns a codebase into a city you can walk through:

- **Projects become towns, namespaces become districts, types become buildings.** Where something stands tells you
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

![An airport outside the city: a small plane labelled with the agent's name stands at the terminal](docs/images/agent-arrives-airport.jpg)

When an agent connects, its plane lands.

## A closer look

![A selected building split into floors next to the real C# code, with one method highlighted and a card with facts about the class](docs/images/city-and-code.jpg)

**Straight to the code.** Pick a building and read the real source beside the city. Each floor is a member, and the
card tells you what the class is, who uses it and what it uses.

<table>
  <tr>
    <td width="50%"><img src="docs/images/system-connections.jpg" alt="The city at dusk from above with glowing arcs between the projects"></td>
    <td width="50%"><img src="docs/images/lens-unused.jpg" alt="A darkened city where a few buildings glow red; a card explains why the selected class is likely unused"></td>
  </tr>
  <tr>
    <td><b>See the whole system.</b> The main connections between projects at a glance.</td>
    <td><b>Ask a question.</b> <i>"What is no longer used?"</i> The city shows the candidates and says why, and what
      speaks against it.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/guided-tour.jpg" alt="The city with a tour bar showing station 2 of 4, its explanation and a field to ask a question"></td>
    <td width="50%"><img src="docs/images/evening-street.jpg" alt="An evening view of tall buildings with lit windows, trees and a river"></td>
  </tr>
  <tr>
    <td><b>Take a tour.</b> Your agent walks you through the code station by station, and you can ask about any of
      them.</td>
    <td><b>Day and night.</b> After dark, lit windows show which classes other code refers to.</td>
  </tr>
</table>

<sub>Screenshots of a work-in-progress build, showing a generated sample system. The release may look different.</sub>

## Who is it for?

The first preview is made for developers who **find their way into code they do not know yet**: a new job, a new
team, an inherited project, an open-source project you want to contribute to.

Later versions will also serve everyday work on familiar code, architects and tech leads who look for weak spots, and
people who are learning how real software is put together.

## Where do the facts come from?

CodeCivitas does not guess how your code fits together. It is shown what is really there by an analyzer that reads
the code the way the compiler does.

Today there is one such analyzer: **AICB**, which reads **C# / .NET** solutions. So for now, CodeCivitas shows C#
code. A sample city that needs nothing else comes with it, so you can look around right away.

The city itself does not care which language it shows. **You are welcome to fork CodeCivitas** and connect an
analyzer for Java, TypeScript, Python or any other language. We would love to see it.

## What will version 0.1 be?

A first preview. It is meant to be tried, questioned and improved. Expect rough edges, and expect things to change.
Your feedback will shape what comes next.

It works with AI coding agents, not just one vendor's.

## Free, and staying free

CodeCivitas is free and open source under the [Apache License 2.0](LICENSE). There are no paid features and none are
planned.

## Stay in touch

- **Watch** this repository to hear about the release.
- After the release, ideas and problems are welcome as [issues](../../issues).

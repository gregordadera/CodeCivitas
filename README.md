# CodeCivitas

**Explore your codebase as a city, together with your AI agent.**

> **Coming soon:** the first preview, **version 0.1**, will be released on **Friday, December 4, 2026**.
> Watch this repository (or star it) to be notified when it is out.

![Standing in the middle of the city: classes rise as buildings on both sides of the square, the other parts of the system line the skyline](docs/images/street-level-day.jpg)

---

## What is CodeCivitas?

Every codebase has a shape, but you rarely get to see it. You open files one by one, jump between tabs and slowly
build a map in your head. CodeCivitas draws that map for you.

CodeCivitas turns a codebase into a city you can walk through:

- **Projects become towns, namespaces become districts, types become buildings.** Where something stands tells you
  where it belongs. Big things look big, small things look small.
- **Lenses answer questions.** Instead of switching layers on and off, you ask a question, such as *"What is
  important here?"*, *"What is never used?"* or *"What is affected if I change this?"*, and the city shows the answer.
- **Your AI agent is your guide.** It can take you on a tour, point at the places that matter and explain how they fit
  together. You and the agent look at the same city at the same time, and you always keep the wheel.
- **Facts come from the code, words come from the AI.** The structure you see is measured, not guessed. The agent adds
  explanations, and you can always tell the two apart.
- **Every path ends at the real line of code.** The city is a way in, not a replacement. One click and you are in the
  source.

## A first look

<table>
  <tr>
    <td width="50%"><img src="docs/images/city-overview.jpg" alt="A whole software system seen from above: every project a town, every coloured block a district, the arcs show how the parts depend on each other"></td>
    <td width="50%"><img src="docs/images/street-level-night.jpg" alt="The same street at night: lit windows mark the code that other code relies on"></td>
  </tr>
  <tr>
    <td><b>See the whole system.</b> From above, the parts of your software and the ties between them at one glance.</td>
    <td><b>Day and night.</b> At night the lit windows show which code the rest of the system relies on.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/city-street.jpg" alt="Close to a building: a panel tells what it is, who uses it and what it uses"></td>
    <td width="50%"><img src="docs/images/lens-complexity.jpg" alt="The lens 'Where is it complicated?' lights up the heaviest parts of a large system with 100,000 types"></td>
  </tr>
  <tr>
    <td><b>Walk the streets.</b> Every building is a piece of your code. Click it and you learn what it is, who uses it
      and what it depends on.</td>
    <td><b>Ask a question.</b> <i>"Where is it complicated?"</i> The city lights up the answer, even for very large
      systems.</td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/images/city-and-code.jpg" alt="The city next to the real source code: the selected building opens at the matching lines"></td>
  </tr>
  <tr>
    <td colspan="2"><b>Straight to the code.</b> Pick a building, and the real source opens right beside the city.</td>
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

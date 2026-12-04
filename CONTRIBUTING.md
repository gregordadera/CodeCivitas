# Contributing to CodeCivitas

Thank you for taking the time. CodeCivitas is a young project, maintained by a single person. This page says what
helps most and what you can expect in return.

## Ways to help

- **Try it and tell us what happened.** Especially on code you did not write yourself: where did the city help you,
  where did it get in the way?
- **Report bugs** with the [bug form](../../issues/new?template=bug_report.yml).
- **Suggest ideas** with the [idea form](../../issues/new?template=idea.yml). Tell us the question you wanted the city
  to answer, not only the feature you have in mind.
- **Ask questions** and **show what you built** in [Discussions](../../discussions).
- **Connect another language.** The city does not care which language it shows. An analyzer that writes the model
  format can bring Java, TypeScript, Python or any other language into CodeCivitas. Forks are welcome; tell us about
  yours in Discussions.

## Language

Please write in **English** if you can, so everyone can follow. German is fine too.

## How issues are handled

1. **New.** Every new issue gets the label `needs triage`.
2. **Triage.** The issue is read, usually within a week. It gets a type (`bug`, `idea`, `question`, `documentation`)
   and, where it fits, an area such as `lens`, `agent`, `analyzer` or `accessibility`.
3. **Next step.** One of these labels says where it stands:
   - `confirmed`: the bug can be reproduced, or the idea fits the direction of the project.
   - `needs info`: we need something from you. Without an answer for 14 days, the issue is closed. You can reopen
     it any time.
   - `good first issue` / `help wanted`: a good place to start if you want to contribute.
4. **Closed.** When it is fixed or answered, as `duplicate` of another issue, or when it does not fit the project.
   A closed idea is not a judgement of you: CodeCivitas tries hard to stay simple, so many good ideas are left out.

There are no promised dates. Bugs that lose work or show wrong facts come first.

### What makes a good bug report

- The version of CodeCivitas, your operating system, browser and Node.js version.
- Whether you used the sample city or your own solution, and which agent (if any).
- The steps, what you expected and what happened instead. A screenshot often says more than a paragraph.
- The output of the command line, started with `--verbose`.

**Do not post code, names or screenshots you are not allowed to share.** If a problem only shows with private code,
describe its shape (how many projects and types, what is special about it) or reproduce it with the sample city.

Your AI agent can write the report for you with the skill [`codecivitas-issue`](skills/codecivitas-issue/SKILL.md): it
gathers all of the above, leaves out your code, names and paths, and creates the issue only after you said yes. How to
install it: [Troubleshooting](docs/troubleshooting.md#let-your-agent-write-the-report).

### Security problems

Never in a public issue. See [SECURITY.md](SECURITY.md).

## Pull requests

- **Small fixes** (typos, clear bugs with an obvious fix): open a pull request directly.
- **Anything larger** (new lenses, new behaviour, changes to the model format or to what the agent sees): open an
  issue first, so we can agree on the direction before you spend time on it. What is an open format and what is
  internal: [Formats and interfaces](docs/formats.md).
- Keep a pull request to one topic. Run `pnpm typecheck` and `pnpm test` before you open it, and add tests for what
  you change.
- Code, comments, the schema and documentation are in English.
- Changes to what you see in the window should keep working in light and dark mode, in English and German, and with
  the keyboard.

Contributions made with the help of AI tools are welcome. You are responsible for them as if you had written every
line yourself: please read, run and understand what you submit.

## License

CodeCivitas is licensed under the [Apache License 2.0](LICENSE). By opening a pull request, you agree that your
contribution is licensed under the same terms (section 5 of the license). There is no separate contributor agreement
to sign.

## Code of conduct

Everyone taking part follows our [code of conduct](CODE_OF_CONDUCT.md).

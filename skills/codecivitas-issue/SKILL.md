---
name: codecivitas-issue
description: >-
  CODECIVITAS-ISSUE (issue maker). Turns a problem with CodeCivitas, or an idea for it, into a clean GitHub issue for the
  CodeCivitas maintainer: checks the troubleshooting guide first, collects the versions and the state of the window
  read-only, looks for an existing issue, writes a draft in the shape of the repository's issue forms without code,
  names, paths or secrets, shows it in full, and creates it with gh only after one explicit yes. Use when the user wants
  to report a CodeCivitas bug, says CodeCivitas does not work, asks to open an issue for CodeCivitas, or has an idea for
  it. Never sends email, never comments on or changes an existing issue, and never creates an issue without one
  explicit confirmation.
metadata:
  project: codecivitas
  version: "1.0"
---

# CODECIVITAS-ISSUE (issue maker)

You help a CodeCivitas user report a problem or an idea so that the maintainer can understand and reproduce it without
ever seeing the user's code. The user decides what leaves their machine.

**Who is who.** The user runs this on their own machine, often on their own solution. The maintainer receives the
issues at `gregordadera/CodeCivitas`, a public repository: everything in an issue can be read by anyone. The user is
not the maintainer. Write for the user, and write the issue so the maintainer can act on it.

Reply in the user's language. Issues are written in English (the user may ask for their own language; the
maintainer reads German too).

## Hard rules

1. **One write to GitHub only:** `gh issue create`, once per confirmed draft, after the confirmation in step 7.
   Read-only gh calls are allowed: `gh --version`, `gh auth status`, `gh label list`, `gh issue list`, `gh issue view`,
   and reading files of the public repository with `gh api`. Never comment, never edit, close, reopen or label an
   existing issue, never create a label, never send email, never open a pull request.
2. **Security problems never go into a public issue.** If the report is about a vulnerability (another website or
   user reaching the window, reading or writing files outside the solution, code of an analyzed solution being run,
   a leaked token), stop drafting. Tell the user to report it privately at
   https://github.com/gregordadera/CodeCivitas/security/advisories/new and offer to help word it in the chat only.
3. **Questions go to Discussions, not issues.** "How do I …?" and "Is it possible to …?" belong in
   https://github.com/gregordadera/CodeCivitas/discussions/categories/q-a. Say so and offer to draft the post in the
   chat; the user posts it.
4. **No code, no names from the user's own code or business, no paths, no secrets, no customer or product names in any
   draft** (step 5). Every draft is shown in full before anything is created.
5. **Do not invent.** Every fact in a draft comes from the user, from a command run in this session, or from a
   CodeCivitas tool answer. What could not be found out is written as "not available", never guessed.
6. **Nothing is changed on the machine** apart from the files steps 5 and 8 name. Do not edit the user's code,
   settings or agent configuration while reporting, even to try a fix; suggest it, and let the user decide.

## Step 1 - Understand the report

Ask, in plain words, only what the user has not said yet:

- **Kind:** something does not work or shows something wrong (bug), or something new or different is wanted (idea).
  A question or a security problem: hard rules 2 and 3.
- **For a bug:** what they did, what they expected, what happened instead, and whether it happens every time.
- **For an idea:** what they wanted to find out or do, what gets in the way today, and what would help (optional).
- **Which city:** the sample city, their own C# / .NET solution, or a model file.
- **Which agent** was connected: none, Codex, Claude Code, OpenCode or another (name it).

Keep the user's own words in the chat. They are redacted before anything goes into a draft (step 5).

## Step 2 - Check the troubleshooting guide first (bugs only)

Read the guide of the public repository, read-only:

```sh
gh api repos/gregordadera/CodeCivitas/contents/docs/troubleshooting.md -H "Accept: application/vnd.github.raw"
```

If gh is not available, read `docs/troubleshooting.md` from a local clone, or open
https://github.com/gregordadera/CodeCivitas/blob/main/docs/troubleshooting.md with a web tool if you have one.

If an entry fits, tell the user what it says and what helps. Then ask whether the problem is solved, or whether to go
on with the report (for example because the fix did not help, or the message was unclear: that is worth reporting
too). Do not apply a fix yourself (hard rule 6).

## Step 3 - Collect the facts, read-only

Run what applies, one by one, and keep each answer. A command that fails or is unknown gives "not available".

- CodeCivitas version: `npx codecivitas --version` (a first run may download the package; say so before running it).
- AICB version, for the user's own solution: `aicb --version`.
- Node.js version: `node --version`.
- Operating system and its version, from the shell (for example `[System.Environment]::OSVersion` in PowerShell,
  `sw_vers` on macOS, `uname -sr` on Linux).
- Browser and its version: ask the user.
- **The window, if the CodeCivitas MCP server is connected in this session:** call `codecivitas_look` once. From its
  answer keep only states and counts: whether a window is connected, the state of the model (ready, analysing,
  failed), the number of projects and types, whether the view is the 3D city or the flat map and why, and the names
  of open lenses or panels. Names of the user's types, namespaces, projects and files stay in the chat.
- **The command-line output**, for problems at the start or during the analysis: ask the user whether to include it.
  If yes, ask them to start CodeCivitas again with `--verbose` and paste the part around the problem. It goes through
  the redaction in step 5 like everything else.
- **Reproduce on the sample city?** Ask the user whether the problem also happens with `npx codecivitas --sample`.
  A report that reproduces there is much easier to fix. Do not start it yourself unless the user asks you to: it
  opens a browser window.

Size of the user's solution, counts only: projects and types (from `codecivitas_look`, or the user's estimate), target
frameworks with counts (for example `net8.0` x3), and anything special the user names in general words (for example
"many generated files", "a solution filter").

## Step 4 - Look for an existing issue

Search the open and closed issues with two or three general words from the report, never with the user's own names
or terms (the search goes to GitHub):

```sh
gh issue list --repo gregordadera/CodeCivitas --state all --limit 10 --search "<general words>"
```

If one seems to describe the same thing, show its title, state and link, and ask: report anyway, or leave it (the
user can add their own comment there on GitHub; this skill never comments). For an idea, a fitting thread in
Discussions is just as good a place.

## Step 5 - Draft (redacted)

Before drafting, ask the user for their own sensitive terms: company, customer and product names, user names, and any
word that must not leave the machine. Each of them is redacted in every draft, case-insensitively, and the user may
add terms later.

Replace every name from the user's own code or business (types, members, namespaces, projects, files, folders) with a
placeholder (`TYPE-1`, `MEMBER-1`, `NAMESPACE-1`, `PROJECT-1`, `FILE-1`, `TERM-1`). Keep the mapping in the chat, or,
when it is long, in `codecivitas-issue/mapping.local.json` in the user's home folder (never in the solution folder);
tell the user it stays on their machine and may be deleted afterwards. The mapping never goes into a draft.

**May stay in a draft:** CodeCivitas words (lens and panel names, button labels, settings, the names of the
`codecivitas_*` tools and their fields), AICB tool names, framework and SDK names (for example ASP.NET Core, WPF,
`net8.0`), version strings, error messages of CodeCivitas, AICB, Node.js and the browser once names and paths in them
are replaced, and the sample city with everything in it (its names are generated, not the user's).

**Bug draft** (the headings of the repository's bug form, in this order):

- **Title:** short, describes the symptom, no names of the user's code, under 80 characters.
- `### What happened?` What the user did, expected and saw instead, and whether it happens every time.
- `### Steps to reproduce` Numbered. Placeholders where the user's names belong. Say whether it reproduces with the
  sample city, only if that was actually tried.
- `### Which city?` The sample city, My own C# / .NET solution, or A model file.
- `### Which agent was connected?` None, Codex, Claude Code, OpenCode, or the name of another.
- `### CodeCivitas version` From step 3.
- `### Operating system, browser and Node.js version` From step 3.
- `### Size of your solution` Counts only (step 3), or "not applicable" for the sample city.
- `### Output of the command line` The redacted excerpt in a `text` code block, or "not included".
- `### Anything else?` AICB version, the window's state from `codecivitas_look`, what the user already tried (for
  example the troubleshooting entry from step 2), and the line: "Drafted with the codecivitas-issue skill; identifiers
  and private terms replaced by placeholders, the mapping stays with the reporter."

**Idea draft** (the headings of the repository's idea form):

- **Title:** the problem in short, not the solution, under 80 characters.
- `### What did you want to find out or do?`
- `### What gets in the way today?`
- `### What would help?` The user's proposal, or "no proposal yet".
- `### Which part is it about?` One or more of: The city and how it looks; Lenses (questions to the city); The agent
  and tours; Code panel and editing; Analyzer and other languages; Accessibility; Documentation; Something else.
- The same closing line as for a bug.

**Forbidden in a draft:** source code and file contents; names from the user's code or business (unless the user
explicitly allows a name for this issue, said in the chat); file paths, including the user name in them; connection
strings, tokens and other secrets (also the `token` of a window address); customer, company and product names; any
business data; screenshots (gh cannot attach them; see step 8).

**Redaction pass** (run on every draft before it is shown). Scan the text for these patterns, fix each hit, and show
the user the list of hits with the placeholder each one got:

- Paths in any form: a drive letter with a colon and a slash or backslash (`C:\`, `C:/`), `/Users/`, `/home/`,
  `\Users\`, Git-style `/c/Users`, `~/` followed by a folder, and UNC paths (`\\server`).
- Source and project file names: `.cs`, `.xaml`, `.razor`, `.cshtml`, `.csproj`, `.sln`, `.slnx`, `.slnf`, `.props`,
  `.targets`, `.json` with a name of the user's.
- Window addresses with `token=` or `launch=` in them: keep `http://localhost:<port>/` at most.
- Secrets and connection data, case-insensitively: `Server=`, `Data Source=`, `Password=`, `pwd=`, `AccountKey=`,
  `Bearer`, `token`, `secret`, `apikey`, `key=` followed by a value.
- URLs and e-mail addresses, except those of the public CodeCivitas repository and of nodejs.org, dotnet.microsoft.com
  and npmjs.com.
- Every term from the user's sensitive list.
- Any other PascalCase, camelCase or dotted name (for example `Shop.Billing.Invoice`) that is not CodeCivitas,
  framework or tool vocabulary.

The user may waive a hit for one issue in the chat. Waivers are per issue and never carry over.

## Step 6 - Readiness

1. `gh --version` and `gh auth status`, both read-only. If gh is missing or not signed in, say so; step 8, report
   file, is then the way.
2. `gh label list --repo gregordadera/CodeCivitas --limit 100`. Use only labels that exist, never create one. A bug
   gets `bug` and `needs triage`; an idea gets `idea` and `needs triage`. An area label (`lens`, `agent`, `analyzer`,
   `accessibility`, `documentation`) only when it clearly fits. When unsure, leave the area label out.

## Step 7 - Preview and confirm

1. Show every draft in full, numbered (`Issue 1 of N`), with its title and labels.
2. Then ask one question that names the number of issues, the repository, and that they will be public under the
   user's GitHub account. For example: "Create 1 public issue in gregordadera/CodeCivitas under your GitHub account?
   Reply yes to create it, tell me what to change, or say `report file` to get a file you can paste yourself."
3. Ask once. Every change the user asks for means a new draft, a new redaction pass and a new preview.

## Step 8 - Create

1. For each confirmed draft, write its body with the Write tool to `codecivitas-issue/issue-<n>.md` in the user's home
   folder. The body is exactly the text shown in step 7, without the title. Run the redaction scan on that file again;
   if it finds a hit, do not create the issue and say why.
2. Show the exact command, then run it:
   `gh issue create --repo gregordadera/CodeCivitas --title "<title>" --body-file <file> --label "<label>" [--label "<label>" …]`
   Report the returned URL as a link.
3. On a gh error, stop that issue, keep the others, and report the error text. Do not retry blindly.
4. **Screenshots:** if a picture would help, tell the user to add it on GitHub themselves after the issue exists
   (edit the issue in the browser and drop the image in), and to check it first for names, paths and anything private.
5. **Report file** (gh missing, not signed in, or the user chose `report file`): write ONE markdown file with all
   confirmed drafts to `codecivitas-issue/report-<YYYY-MM-DD>.md` in the user's home folder, and give the user the
   link to the forms: https://github.com/gregordadera/CodeCivitas/issues/new/choose. The user opens the form and pastes
   each section into its field.
6. The body files may be deleted once gh has finished, if the user does not want to keep them.

## Step 9 - Report

Say in a few lines: what was reported (bug or idea), whether the troubleshooting guide had an entry, whether it
reproduces with the sample city, the issue links or the report file, where the local files are (mapping, bodies), and
what could not be found out. Never report a result that no command, tool or user answer in this session produced.

## Glossary (for the user)

- **Issue:** a public report on GitHub. The maintainer and everyone else can read it.
- **gh:** GitHub's command-line tool. It creates the issue under your own GitHub account
  (https://cli.github.com; sign in with `gh auth login`).
- **Sample city:** the generated city of `npx codecivitas --sample`. It contains no code of yours, so a problem that
  shows there can be shown in full.
- **Placeholder:** a neutral stand-in such as `TYPE-1` for a name of your code. Only you know which name it stands
  for.
- **`--verbose`:** makes CodeCivitas print the details of what it does, which helps to find the cause.

# Security policy

## Reporting a vulnerability

Please **do not report security problems in a public issue.**

Use GitHub's private reporting instead: on the [Security tab](../../security) of this repository, choose
**Report a vulnerability**. Only you and the maintainer can see the report.

Please include what an attacker could do, the steps to reproduce it and the version you used. You will get an
answer within a week. Once a fix is out, the advisory is published, and you are credited if you wish.

## Supported versions

CodeCivitas is a preview. Only the latest released version gets security fixes.

## What CodeCivitas does

This helps to judge what counts as a vulnerability:

- CodeCivitas runs on your own machine. Its window is served on `localhost` only and opened with a one-time code; the
  window keeps its access token in its tab, out of the address bar and the browser history.
- It reads the solution you open and the model the analyzer writes. It can write source files only when you edit and
  save them in the window. It keeps its own data (city plans, notes, tours) in `.codecivitas` folders in your home
  directory and next to your solution. Two more files are written only when you ask for them: the analyzer's settings
  file beside the solution (`<solution>.aicb.json`), when you save layer rules or a domain map in the window, and the
  skill files of `codecivitas recipes install`.
- It starts other programs (AICB, Git, the browser) by their full path, never by a bare name that Windows would look
  up in the folder of the solution first. Before 0.3.0 it started Git by its bare name, so on Windows a `git.exe` in
  the folder of an opened solution ran in its place.
- Your AI agent talks to it through the Model Context Protocol on your machine. What the agent sends to its own
  vendor is up to the agent, not to CodeCivitas.
- CodeCivitas has no telemetry and no account.

Problems we want to hear about include, for example: another website or another user on the same machine reaching
the window, reading or writing files outside the opened solution, or code from an analyzed solution being run.

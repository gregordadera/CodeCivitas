#!/usr/bin/env node
// Entry of the `codecivitas` command. Kept to syntax every Node version parses, so that an old Node gets a clear
// message instead of a syntax error from the bundle.
var NEEDED = 24;
var found = process.versions.node;
if (Number(found.split(".")[0]) < NEEDED) {
  process.stderr.write(
    "CodeCivitas needs Node.js " + NEEDED + " or later; this is " + found + ".\n" +
      "  Get the current LTS from https://nodejs.org (or with your version manager, e.g. nvm install --lts).\n",
  );
  process.exit(1);
}
import("../dist/cli.js");

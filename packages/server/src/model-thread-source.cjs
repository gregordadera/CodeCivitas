// The model thread from the TypeScript source, for the tests (see `startThread` in model-worker.ts): Node strips the
// types of a `.ts` file but neither finds a `./x.ts` imported as `./x.js` nor transforms what stripping cannot
// (parameter properties). These hooks do both, and take `core` from its source as the tests do, so the thread runs
// the code under test and no build of `core` is needed. Never part of the build: the built server starts
// `model-thread.js` beside it.
const { registerHooks, stripTypeScriptTypes } = require("node:module");
const { existsSync, readFileSync } = require("node:fs");
const { fileURLToPath } = require("node:url");
const [entry, core] = process.argv.slice(-2);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@codecivitas/core") return { url: core, shortCircuit: true };
    if (/^\.\.?\//.test(specifier) && specifier.endsWith(".js") && context.parentURL && context.parentURL.endsWith(".ts")) {
      const url = new URL(specifier.slice(0, -3) + ".ts", context.parentURL);
      if (existsSync(url)) return { url: url.href, shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith("file:") || !url.endsWith(".ts")) return next(url, context);
    const source = stripTypeScriptTypes(readFileSync(fileURLToPath(url), "utf8"), { mode: "transform", sourceUrl: url });
    return { format: "module", source, shortCircuit: true };
  },
});
import(entry);

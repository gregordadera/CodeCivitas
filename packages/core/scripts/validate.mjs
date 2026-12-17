#!/usr/bin/env node
/**
 * Checks files of the public formats against their JSON Schemas and the checks the schemas cannot express. The same
 * code as `codecivitas validate` (`packages/cli/src/validate.ts`, on core's `validate-data.ts`); this script only adds
 * the default of the repository: without a file it checks every example and test fixture.
 *
 *   node packages/core/scripts/validate.mjs                        the examples in schema/examples/ and every model,
 *                                                                  scene, tour and proposal file under
 *                                                                  packages/<pkg>/test/fixtures/
 *   node packages/core/scripts/validate.mjs path/to/x.model.json   any file of a public format
 *   node packages/core/scripts/validate.mjs x.model.json --result r.json
 *                                                                  also compares the answer of export_model (the JSON
 *                                                                  the tool returned) with the model file
 *   --strict   warnings fail too      --json   one JSON object      --model <file>   the model a scene, tour or
 *                                                                  proposal speaks about
 *
 * The format of a file is what its `schema` field says, else what its name says (`.model.json`, `.scene.json`,
 * `.tour.json`, `.proposal.json`). Needs `tsc -b` (uses the compiled core and command). Exit code 1 if any file
 * fails, 2 if the call lacks something.
 */

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
let cli;
try {
  cli = await import("../../cli/build/validate.js");
} catch (e) {
  console.error(`validate: the compiled command is missing (packages/cli/build/validate.js): run "pnpm exec tsc -b" or "pnpm build" first.\n  ${e.message}`);
  process.exit(2);
}
const { dataFilesBelow, validateFiles, validationJson, validationText, ValidateUsageError, VALIDATE_EXIT } = cli;

const args = process.argv.slice(2);
const options = { schemaDir: join(root, "schema"), cwd: process.cwd() };
const files = [];
let json = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--strict") options.strict = true;
  else if (a === "--json") json = true;
  else if (a === "--model" || a === "--result") {
    const value = args[++i];
    if (!value) {
      console.error(`${a} needs a file`);
      process.exit(VALIDATE_EXIT.usage);
    }
    options[a.slice(2)] = value;
  } else if (a.startsWith("--")) {
    console.error(`Unknown option ${a} (there are --strict, --json, --model <file>, --result <file>)`);
    process.exit(VALIDATE_EXIT.usage);
  } else files.push(a);
}

/** The examples and the test fixtures of every package. */
function defaultFiles() {
  const out = dataFilesBelow(join(root, "schema", "examples"));
  for (const pkg of readdirSync(join(root, "packages"))) out.push(...dataFilesBelow(join(root, "packages", pkg, "test", "fixtures")));
  return out;
}

try {
  if (files.length === 0) options.cwd = root;
  const run = await validateFiles(files.length > 0 ? files : defaultFiles(), options);
  console.log(json ? validationJson(run) : validationText(run));
  // Not process.exit: a long answer into a pipe would be cut off.
  process.exitCode = run.ok ? VALIDATE_EXIT.ok : VALIDATE_EXIT.failed;
} catch (e) {
  if (!(e instanceof ValidateUsageError)) throw e;
  console.error(e.message);
  process.exit(VALIDATE_EXIT.usage);
}

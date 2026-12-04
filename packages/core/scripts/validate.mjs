#!/usr/bin/env node
/**
 * Validates model, scene and tour files against the JSON Schemas and, for models, the conformance checks the schema
 * cannot express (`checkConformance`: unique IDs, resolvable references, consistent counts).
 *
 *   node packages/core/scripts/validate.mjs                        the examples in schema/examples/ and every model,
 *                                                                  scene and tour file under packages/<pkg>/test/fixtures/
 *   node packages/core/scripts/validate.mjs path/to/x.model.json   any model, scene or tour file
 *   node packages/core/scripts/validate.mjs x.model.json --result r.json
 *                                                                  also compares the `counts` of an export_model result
 *                                                                  (the JSON the tool returned) with the model file
 *
 * A file is a scene if its name ends in `.scene.json`, a tour if it ends in `.tour.json`, otherwise a model. Needs `pnpm build` (uses core from dist).
 * Exit code 1 if any file has errors; warnings are printed but do not fail.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { checkConformance, parseExportResult } from "../dist/index.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, ""));

const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
addFormats(ajv);
const validateModel = ajv.compile(readJson(join(root, "schema/model-0.1.schema.json")));
const validateScene = ajv.compile(readJson(join(root, "schema/scene-0.1.schema.json")));
// The tour refers to the scene schema by its $id, registered by compiling it above.
const validateTour = ajv.compile(readJson(join(root, "schema/tour-0.1.schema.json")));

const DATA = /\.(model|scene|tour)\.json$/;

/** Model, scene and tour files below `dir`, recursively; [] when it does not exist. */
function dataFiles(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory() && e.name !== "node_modules") out.push(...dataFiles(full));
    else if (e.isFile() && DATA.test(e.name)) out.push(full);
  }
  return out.sort();
}

function defaultFiles() {
  const examples = join(root, "schema/examples");
  const files = readdirSync(examples).filter((f) => f.endsWith(".json")).map((f) => join(examples, f));
  for (const pkg of readdirSync(join(root, "packages"))) files.push(...dataFiles(join(root, "packages", pkg, "test", "fixtures")));
  return files;
}

const args = process.argv.slice(2);
let counts;
const resultAt = args.indexOf("--result");
if (resultAt >= 0) {
  const resultFile = args[resultAt + 1];
  if (!resultFile) {
    console.error("--result needs the file with the JSON export_model returned");
    process.exit(2);
  }
  counts = parseExportResult(readFileSync(resolve(resultFile), "utf8")).counts;
  args.splice(resultAt, 2);
}
const files = args.length > 0 ? args.map((f) => resolve(f)) : defaultFiles();

let failed = false;
for (const file of files) {
  const isTour = file.endsWith(".tour.json");
  const isScene = file.endsWith(".scene.json") || isTour;
  const t0 = performance.now();
  const data = readJson(file);
  const validate = isTour ? validateTour : isScene ? validateScene : validateModel;
  const lines = [];
  if (!validate(data)) {
    failed = true;
    for (const e of (validate.errors ?? []).slice(0, 30)) lines.push(`  schema  ${e.instancePath || "/"} ${e.message}${e.params ? " " + JSON.stringify(e.params) : ""}`);
    if ((validate.errors?.length ?? 0) > 30) lines.push(`  … ${validate.errors.length - 30} more schema errors`);
  } else if (!isScene) {
    const issues = checkConformance(data, { counts });
    const errors = issues.filter((i) => i.level === "error");
    if (errors.length > 0) failed = true;
    // Errors first, so a long list of warnings cannot hide them.
    const shown = [...errors, ...issues.filter((i) => i.level !== "error")];
    for (const i of shown.slice(0, 30)) lines.push(`  ${i.level.padEnd(7)} ${i.code} at ${i.at}: ${i.message}`);
    if (issues.length > 30) lines.push(`  … ${issues.length - 30} more issues`);
  }
  const size = (statSync(file).size / 1e6).toFixed(1);
  const what = isTour ? `tour, ${data.stations?.length ?? 0} stations` : isScene ? "scene" : `${data.projects?.length ?? 0} projects, ${data.types?.length ?? 0} types, ${data.members?.length ?? 0} members, ${data.edges?.length ?? 0} edges`;
  const ok = lines.every((l) => !l.startsWith("  schema") && !l.startsWith("  error"));
  const name = file.startsWith(root) ? relative(root, file).replaceAll("\\", "/") : basename(file);
  console.log(`${ok ? "ok  " : "FAIL"} ${name} (${size} MB, ${what}, ${Math.round(performance.now() - t0)} ms)`);
  for (const l of lines) console.log(l);
}
process.exit(failed ? 1 : 0);

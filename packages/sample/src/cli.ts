#!/usr/bin/env node
/**
 * Writes a synthetic model file.
 *
 *   codecivitas-sample --preset S --seed 7 --out sample.model.json
 *   codecivitas-sample --types 5000 --no-members --out big.model.json
 *   codecivitas-sample --preset S --no-usage --out plain.model.json   without the simulated analysis of use
 *   codecivitas-sample --preset L --shape layered --out layered.model.json   relations in layers, small cycles
 *   codecivitas-sample --preset S --wiring --out wiring.model.json   with effects, lifecycles, registrations, insights, routes
 *   codecivitas-sample --preset S --special --out special.model.json   with a shared kernel, a benchmark, a demo and an integration-test project
 *   codecivitas-sample --preset S --workspace ./sample   .slnx, C#-like sources and Sample.model.json in one folder
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  generateModel,
  MODEL_SHAPES,
  PRESETS,
  type GenerateOptions,
  type ModelShape,
  type PresetName,
} from "./generator.js";
import { sampleSolution, sampleSources } from "./sources.js";

function main(argv: string[]): void {
  const args = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      args.set(a.slice(2), next);
      i++;
    } else args.set(a.slice(2), true);
  }
  if (args.has("help")) {
    console.log(`Usage: codecivitas-sample [--preset tiny|S|M|L] [--types N] [--seed N] [--shape ${MODEL_SHAPES.join("|")}] [--no-members] [--no-usage] [--wiring] [--special] [--name Sample] [--out file | --workspace dir]`);
    return;
  }
  const preset = (args.get("preset") as PresetName | undefined) ?? "S";
  if (!(preset in PRESETS)) throw new Error(`Unknown preset "${preset}". Use one of: ${Object.keys(PRESETS).join(", ")}`);
  const options: GenerateOptions = { ...PRESETS[preset] };
  const types = args.get("types");
  if (typeof types === "string") options.types = Number(types);
  const seed = args.get("seed");
  if (typeof seed === "string") options.seed = Number(seed);
  const name = args.get("name");
  if (typeof name === "string") options.name = name;
  if (args.has("no-members")) options.members = false;
  if (args.has("no-usage")) options.usage = false;
  if (args.has("wiring")) options.wiring = true;
  if (args.has("special")) options.special = true;
  const shape = args.get("shape");
  if (shape !== undefined) {
    if (typeof shape !== "string" || !MODEL_SHAPES.includes(shape as ModelShape)) throw new Error(`Unknown shape "${String(shape)}". Use one of: ${MODEL_SHAPES.join(", ")}`);
    options.shape = shape as ModelShape;
  }

  const model = generateModel(options);
  const workspace = args.get("workspace");
  if (typeof workspace === "string") {
    // A folder that opens like a real solution: .slnx, source files, and the model next to them. The model names
    // the .slnx as its solution, so the server finds the sources for the code panel.
    const root = resolve(workspace);
    const base = options.name ?? "Sample";
    const sln = join(root, `${base}.slnx`);
    model.source.solution = sln;
    mkdirSync(root, { recursive: true });
    writeFileSync(sln, sampleSolution(model));
    const sources = sampleSources(model);
    for (const [path, text] of sources) {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    const modelPath = join(root, `${base}.model.json`);
    writeFileSync(modelPath, JSON.stringify(model));
    console.error(`${modelPath}: ${model.projects.length} projects, ${model.types.length} types, ${model.members?.length ?? 0} members; ${sources.size} source files`);
    return;
  }
  const json = JSON.stringify(model, null, options.types <= 2000 ? 1 : undefined);
  const out = args.get("out");
  if (typeof out === "string") {
    const path = resolve(out);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, json);
    console.error(`${path}: ${model.projects.length} projects, ${model.types.length} types, ${model.members?.length ?? 0} members, ${model.edges.length} edges`);
  } else {
    process.stdout.write(json);
  }
}

main(process.argv.slice(2));

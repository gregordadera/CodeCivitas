import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const root = fileURLToPath(new URL("../../../", import.meta.url));

export function readJson<T = unknown>(relative: string): T {
  return JSON.parse(readFileSync(root + relative, "utf8")) as T;
}

export function validators() {
  const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  (addFormats as unknown as (a: Ajv2020) => void)(ajv);
  const scene = ajv.compile(readJson("schema/scene-0.1.schema.json") as object);
  return {
    model: ajv.compile(readJson("schema/model-0.1.schema.json") as object),
    scene,
    // The tour refers to the scene schema by its $id, which compiling it above registered.
    tour: ajv.compile(readJson("schema/tour-0.1.schema.json") as object),
    proposal: ajv.compile(readJson("schema/proposal-0.1.schema.json") as object),
    zoning: ajv.compile(readJson("schema/zoning-0.1.schema.json") as object),
    bookmarks: ajv.compile(readJson("schema/bookmarks-0.1.schema.json") as object),
    exportResult: ajv.compile(readJson("schema/export-model-0.1.schema.json") as object),
  };
}

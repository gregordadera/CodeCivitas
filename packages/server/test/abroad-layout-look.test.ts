import { describe, expect, it } from "vitest";
import { buildCity, decodeCity, encodeCity } from "@codecivitas/core";
import { generateModel, PRESETS } from "@codecivitas/sample";
import { abroadLayoutLook } from "../src/abroad-layout-look.js";

describe("look about abroad on the map", () => {
  it("names the harbour, the neighbour countries and the closed crossings with their reason", () => {
    const { city } = buildCity(generateModel({ ...PRESETS.S, members: false }));
    const lines = abroadLayoutLook(decodeCity(JSON.parse(JSON.stringify(encodeCity(city)))));
    expect(lines).toEqual([
      "Abroad on the map: harbour in the south with 26 packages (24 warehouses, 2 container stacks; 1 in more than one version); 3 neighbour countries behind the mountains: vendor (north, 1 project), Platform.Auth (north, 1), Shared (west, 2); 6 border crossings, 3 closed.",
      "Closed border crossings: Platform.Auth.Client (project, north: file missing), Legacy.Interop (assembly, north: file missing), Acme.Barcode (package, north: not found: Package Acme.Barcode 2.1.0 is not on any configured feed.).",
    ]);
  });

  it("says nothing without the land abroad, and says when there is no harbour", () => {
    expect(abroadLayoutLook(null)).toEqual([]);
    expect(abroadLayoutLook(buildCity(generateModel({ ...PRESETS.tiny, references: false })).city)).toEqual([]);
    const model = generateModel({ ...PRESETS.tiny, members: false });
    for (const p of model.projects) delete p.packages;
    expect(abroadLayoutLook(buildCity(model).city)[0]).toMatch(/^Abroad on the map: no harbour \(no packages\); /);
  });
});

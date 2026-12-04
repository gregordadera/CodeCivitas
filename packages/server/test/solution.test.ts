import { describe, expect, it } from "vitest";
import { parseSln, parseSlnx } from "../src/solution.js";

const SLN = [
  "Microsoft Visual Studio Solution File, Format Version 12.00",
  'Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "src", "src", "{11111111-0000-0000-0000-000000000001}"',
  "EndProject",
  'Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "Domain", "Domain", "{11111111-0000-0000-0000-000000000002}"',
  "EndProject",
  'Project("{9A19103F-16F7-4668-BE54-9A1E7A4F7556}") = "Shop.Core", "src\\Shop.Core\\Shop.Core.csproj", "{22222222-0000-0000-0000-000000000001}"',
  "EndProject",
  'Project("{9A19103F-16F7-4668-BE54-9A1E7A4F7556}") = "Shop.Core.Tests", "tests\\Shop.Core.Tests\\Shop.Core.Tests.csproj", "{22222222-0000-0000-0000-000000000002}"',
  "EndProject",
  'Project("{F184B08F-C81C-45F6-A57F-5ABD9991F28F}") = "Shop.Reports", "src\\Shop.Reports\\Shop.Reports.vbproj", "{22222222-0000-0000-0000-000000000003}"',
  "EndProject",
  "Global",
  "\tGlobalSection(NestedProjects) = preSolution",
  "\t\t{11111111-0000-0000-0000-000000000002} = {11111111-0000-0000-0000-000000000001}",
  "\t\t{22222222-0000-0000-0000-000000000001} = {11111111-0000-0000-0000-000000000002}",
  "\t\t{22222222-0000-0000-0000-000000000003} = {11111111-0000-0000-0000-000000000001}",
  "\tEndGlobalSection",
  "EndGlobal",
].join("\r\n");

const SLNX = `<Solution>
  <Folder Name="/src/">
    <Project Path="src/Shop.Web/Shop.Web.csproj" />
  </Folder>
  <Folder Name="/src/Domain/">
    <Project Path="src\\Shop.Core\\Shop.Core.csproj" />
  </Folder>
  <Folder Name="/tests/">
    <Project Path="tests/Shop.Core.Tests/Shop.Core.Tests.csproj" />
  </Folder>
  <Project Path="tools/Build.fsproj" />
  <Folder Name="/Solution Items/">
    <File Path="README.md" />
  </Folder>
</Solution>`;

describe("solution files", () => {
  it("reads projects and nested solution folders from .sln", () => {
    const projects = parseSln(SLN);
    expect(projects).toEqual([
      { name: "Shop.Core", path: "src/Shop.Core/Shop.Core.csproj", folder: "src/Domain", isTest: false, analyzable: true },
      { name: "Shop.Core.Tests", path: "tests/Shop.Core.Tests/Shop.Core.Tests.csproj", folder: null, isTest: true, analyzable: true },
      { name: "Shop.Reports", path: "src/Shop.Reports/Shop.Reports.vbproj", folder: "src", isTest: false, analyzable: false },
    ]);
  });

  it("reads projects and folders from .slnx", () => {
    const projects = parseSlnx(SLNX);
    expect(projects.map((p) => [p.name, p.folder, p.isTest, p.analyzable])).toEqual([
      ["Shop.Web", "src", false, true],
      ["Shop.Core", "src/Domain", false, true],
      ["Shop.Core.Tests", "tests", true, true],
      ["Build", null, false, false],
    ]);
    expect(projects[1]!.path).toBe("src/Shop.Core/Shop.Core.csproj");
  });
});

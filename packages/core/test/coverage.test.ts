import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  classKey,
  CoverageError,
  CoverageParser,
  coverageBand,
  coveragePercent,
  decodeXmlText,
  isGeneratedPath,
  mapCoverage,
  mapCoverageSteps,
  memberKey,
  mergeCoverage,
  mergeCoverageSteps,
  parseCoverage,
  pathKey,
  type Model,
} from "../src/index.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const shop = () => JSON.parse(readFileSync(`${root}schema/examples/shop.model.json`, "utf8")) as Model;
const cobertura = () => readFileSync(`${root}packages/core/test/fixtures/shop.coverage.cobertura.xml`, "utf8");

const T = {
  service: "t:Shop.Core|Shop.Billing.InvoiceService",
  line: "t:Shop.Core|Shop.Billing.InvoiceService.Line",
  invoice: "t:Shop.Core|Shop.Billing.Invoice",
  rates: "t:Shop.Core|Shop.Tax.RateProvider<TRegion>",
  controller: "t:Shop.Web|Shop.Web.Controllers.InvoiceController",
  program: "t:Shop.Web|Shop.Web.Program",
  tests: "t:Shop.Core.Tests|Shop.Core.Tests.InvoiceServiceTests",
};
const M = {
  issue: "m:Shop.Core|Shop.Billing.InvoiceService.Issue(Shop.Billing.Invoice)",
  export: "m:Shop.Core|Shop.Billing.InvoiceService.Export(System.IO.Stream)",
  post: "m:Shop.Web|Shop.Web.Controllers.InvoiceController.Post(Shop.Billing.Invoice)",
};

/** An OpenCover report of the shop, written on another machine (absolute paths under `root`). */
function openCover(rootDir: string): string {
  const f = (p: string) => `${rootDir}\\${p.replace(/\//g, "\\")}`;
  return `<?xml version="1.0" encoding="utf-8"?>
<CoverageSession>
  <Summary numSequencePoints="9" visitedSequencePoints="5" />
  <Modules>
    <Module hash="X">
      <ModuleName>Shop.Core</ModuleName>
      <Files>
        <File uid="1" fullPath="${f("src/Shop.Core/Billing/InvoiceService.cs")}" />
        <File uid="2" fullPath="${f("src/Shop.Core/Billing/Invoice.cs")}" />
      </Files>
      <Classes>
        <Class>
          <FullName>Shop.Billing.InvoiceService</FullName>
          <Methods>
            <Method visited="true" isConstructor="False">
              <Name>System.Void Shop.Billing.InvoiceService::Issue(Shop.Billing.Invoice)</Name>
              <FileRef uid="1" />
              <SequencePoints>
                <SequencePoint vc="3" uspid="1" ordinal="0" sl="90" sc="9" el="91" ec="10" bec="2" bev="1" fileid="1" />
                <SequencePoint vc="0" uspid="2" ordinal="1" sl="92" sc="9" el="92" ec="10" bec="0" bev="0" fileid="1" />
              </SequencePoints>
              <BranchPoints>
                <BranchPoint vc="3" uspid="3" ordinal="0" path="0" offset="1" offsetend="2" sl="91" fileid="1" />
                <BranchPoint vc="0" uspid="4" ordinal="1" path="1" offset="1" offsetend="3" sl="91" fileid="1" />
              </BranchPoints>
            </Method>
          </Methods>
        </Class>
        <Class>
          <FullName>Shop.Billing.InvoiceService/&lt;IssueAsync&gt;d__4</FullName>
          <Methods>
            <Method visited="true">
              <Name>System.Void Shop.Billing.InvoiceService/&lt;IssueAsync&gt;d__4::MoveNext()</Name>
              <FileRef uid="1" />
              <SequencePoints>
                <SequencePoint vc="1" sl="140" el="140" fileid="1" />
              </SequencePoints>
            </Method>
          </Methods>
        </Class>
        <Class>
          <FullName>Shop.Billing.Invoice</FullName>
          <Methods>
            <Method visited="true">
              <Name>System.String Shop.Billing.Invoice::get_Number()</Name>
              <FileRef uid="2" />
              <SequencePoints>
                <SequencePoint vc="4" sl="5" el="5" fileid="2" />
              </SequencePoints>
            </Method>
          </Methods>
        </Class>
      </Classes>
    </Module>
    <Module hash="Y" skippedDueTo="MissingPdb">
      <ModuleName>System.Runtime</ModuleName>
    </Module>
  </Modules>
</CoverageSession>`;
}

describe("reading coverage files", () => {
  it("reads Cobertura: sources, files, classes with methods, hits and branches", () => {
    const r = parseCoverage(cobertura());
    expect(r.format).toBe("cobertura");
    expect(r.sources).toEqual(["/build/shop/"]);
    expect(r.timestamp).toBe(1795870000 * 1000);
    const service = r.files.get("src/Shop.Core/Billing/InvoiceService.cs")!;
    expect(service.get(91)).toEqual({ hits: 3, branches: 2, branchesCovered: 1 });
    expect(service.get(95)!.hits).toBe(6);
    // Names are decoded: compiler names keep their angle brackets.
    expect(r.classes.map((c) => c.name)).toContain("Shop.Billing.InvoiceService/<IssueAsync>d__4");
    expect(r.classes.find((c) => c.name === "Program")!.methods[0]!.name).toBe("<Main>$");
  });

  it("reads OpenCover: sequence points over several lines, branch points, files by uid per module", () => {
    const r = parseCoverage(openCover("D:\\agent\\_work\\7\\s"));
    expect(r.format).toBe("opencover");
    const service = r.files.get("D:\\agent\\_work\\7\\s\\src\\Shop.Core\\Billing\\InvoiceService.cs")!;
    expect(service.get(90)!.hits).toBe(3);
    expect(service.get(91)).toEqual({ hits: 3, branches: 2, branchesCovered: 1 });
    expect(service.get(92)!.hits).toBe(0);
    expect(r.classes[0]!.methods[0]!.name).toBe("Issue");
    expect(r.classes[2]!.methods[0]!.name).toBe("get_Number");
  });

  it("gives the same report whatever the chunks", () => {
    const text = cobertura();
    const whole = parseCoverage(text);
    for (const size of [1, 7, 64, 1000]) {
      const p = new CoverageParser();
      for (let i = 0; i < text.length; i += size) p.write(text.slice(i, i + size));
      const r = p.end();
      expect([...r.files.keys()]).toEqual([...whole.files.keys()]);
      expect(r.classes).toEqual(whole.classes);
      expect([...r.files.get("src/Shop.Core/Tax/RateProvider.cs")!]).toEqual([...whole.files.get("src/Shop.Core/Tax/RateProvider.cs")!]);
    }
  });

  it("refuses a file that is no coverage report", () => {
    expect(() => parseCoverage(`<?xml version="1.0"?><Project Sdk="Microsoft.NET.Sdk"></Project>`)).toThrow(CoverageError);
    expect(() => parseCoverage("just text")).toThrow(/no coverage root/);
    expect(() => parseCoverage("<coverage><packages></coverage>")).toThrow(/nest/);
  });
});

describe("the file is untrusted", () => {
  it("never expands an entity: a DOCTYPE with an internal subset is skipped, its entities stay as written", () => {
    const xml = `<?xml version="1.0"?>
<!DOCTYPE coverage [
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY xxe SYSTEM "file:///etc/passwd">
]>
<coverage timestamp="1">
  <sources><source>&xxe;</source></sources>
  <packages><package name="p"><classes>
    <class name="&lol2;" filename="a.cs"><methods/><lines><line number="1" hits="1"/></lines></class>
  </classes></package></packages>
</coverage>`;
    const r = parseCoverage(xml);
    expect(r.sources).toEqual(["&xxe;"]);
    expect(r.classes[0]!.name).toBe("&lol2;");
  });

  it("decodes only the five entities of XML and numeric references", () => {
    expect(decodeXmlText("&lt;M&gt;d__3 &amp; &quot;x&quot; &apos; &#65;&#x42; &nbsp; &#0; &#xD800;")).toBe(`<M>d__3 & "x" ' AB &nbsp; &#0; &#xD800;`);
  });

  it("ends the reading at nesting deeper than a coverage file has", () => {
    const deep = `<coverage>${"<a>".repeat(100)}${"</a>".repeat(100)}</coverage>`;
    expect(() => parseCoverage(deep)).toThrow(/deeper/);
  });

  it("ends the reading at a tag longer than 1 MB, also when it never closes", () => {
    const p = new CoverageParser();
    p.write("<coverage>");
    expect(() => {
      for (let i = 0; i < 20; i++) p.write(`<line x="${"9".repeat(100_000)}`);
    }).toThrow(/longer/);
  });

  it("ignores numbers that are no whole numbers and lines out of range", () => {
    const r = parseCoverage(`<coverage><packages><package><classes><class name="C" filename="c.cs"><lines>
      <line number="-1" hits="1"/><line number="2" hits="x"/><line number="99999999999" hits="1"/><line number="3" hits="2"/>
    </lines></class></classes></package></packages></coverage>`);
    expect([...r.files.get("c.cs")!.keys()]).toEqual([3]);
  });
});

describe("laying coverage onto the model", () => {
  it("counts by file and line: lambdas and state machines to their owner, a nested type apart, partial files together", () => {
    const map = mapCoverage(parseCoverage(cobertura()), shop(), { solutionDir: "/work/shop" });
    // InvoiceService: 14, 90-93, 95 (lambda), 140-141 (state machine) and 21-24 of the partial file.
    expect(map.byType[T.service]).toEqual({ covered: 8, lines: 12, branchesCovered: 1, branches: 2 });
    expect(map.byType[T.line]).toEqual({ covered: 0, lines: 2, branchesCovered: 0, branches: 0 });
    expect(map.byType[T.invoice]).toMatchObject({ covered: 2, lines: 2 });
    expect(map.byType[T.rates]).toEqual({ covered: 1, lines: 4, branchesCovered: 2, branches: 4 });
    expect(map.byType[T.controller]).toMatchObject({ covered: 0, lines: 3 });
    expect(map.byType[T.program]).toMatchObject({ covered: 0, lines: 2 });
    // The lambda's line 95 is inside Issue (88-131); the state machine's lines lie in no member.
    expect(map.byMember[M.issue]).toEqual({ covered: 4, lines: 5, branchesCovered: 1, branches: 2 });
    expect(map.byMember[M.export]).toMatchObject({ covered: 2, lines: 4 });
    expect(map.byMember[M.post]).toMatchObject({ covered: 0, lines: 3 });
    // Test types are not in the report: not measured, which is not 0 %.
    expect(map.byType[T.tests]).toBeUndefined();
    expect(map.files["src/Shop.Core/Billing/InvoiceService.cs"]).toEqual([T.service, T.line]);
  });

  it("says what it could not map: a file the model lacks, a generated file", () => {
    const map = mapCoverage(parseCoverage(cobertura()), shop(), { solutionDir: "/work/shop" });
    expect(map.mapping).toMatchObject({ lines: 28, mapped: 25, byPath: 25, unmatchedFiles: 1, unmatchedLines: 1, generatedFiles: 1, generatedLines: 2, outside: 0 });
    expect(map.mapping.examples).toEqual(["…/Shop.Core/Legacy/OldPricing.cs"]);
    expect(map.totals.lines).toBe(25);
  });

  it("matches a report written elsewhere by the tail of its paths", () => {
    const map = mapCoverage(parseCoverage(openCover("D:\\agent\\_work\\7\\s")), shop(), { solutionDir: "C:\\src\\shop" });
    expect(map.mapping).toMatchObject({ lines: 5, mapped: 5, bySuffix: 5, byPath: 0 });
    expect(map.byType[T.service]).toEqual({ covered: 3, lines: 4, branchesCovered: 1, branches: 2 });
    expect(map.byMember[M.issue]).toEqual({ covered: 2, lines: 3, branchesCovered: 1, branches: 2 });
  });

  it("matches the same paths in another case and with backslashes", () => {
    const map = mapCoverage(parseCoverage(openCover("C:\\SRC\\Shop")), shop(), { solutionDir: "c:/src/shop" });
    expect(map.mapping.byPath).toBe(5);
  });

  it("falls back to the class name when no file of the model has the name of the report's file", () => {
    const xml = `<coverage><packages><package><classes>
      <class name="Shop.Tax.RateProvider\`1" filename="gen/RatesPart.cs"><methods><method name="Rate"><lines><line number="10" hits="1"/></lines></method></methods><lines><line number="10" hits="1"/></lines></class>
      <class name="Shop.Billing.InvoiceService/&lt;Issue&gt;d__3" filename="elsewhere/InvoiceService.Other.cs"><methods><method name="MoveNext"><lines><line number="5" hits="0"/></lines></method></methods></class>
    </classes></package></packages></coverage>`;
    const map = mapCoverage(parseCoverage(xml), shop());
    // RateProvider has one file: its line goes there by line. InvoiceService has two files, neither of that name: the type as a whole, Issue by name.
    expect(map.mapping).toMatchObject({ byName: 2, unmatchedFiles: 0 });
    expect(map.byType[T.rates]).toMatchObject({ covered: 1, lines: 1 });
    expect(map.byType[T.service]).toMatchObject({ covered: 0, lines: 1 });
    expect(map.byMember[M.issue]).toMatchObject({ covered: 0, lines: 1 });
  });

  it("does not guess between two files of the same tail", () => {
    const model = shop();
    model.types.push({ ...model.types[2]!, id: "t:Shop.Web|Shop.Web.Billing.Invoice", qualifiedName: "Shop.Web.Billing.Invoice", files: [{ path: "src/Shop.Web/Billing/Invoice.cs", start: 1, end: 20 }] });
    const xml = `<coverage><packages><package><classes><class name="X" filename="/ci/other/Billing/Invoice.cs"><lines><line number="5" hits="1"/></lines></class></classes></package></packages></coverage>`;
    const map = mapCoverage(parseCoverage(xml), model);
    expect(map.mapping).toMatchObject({ mapped: 0, unmatchedFiles: 1, ambiguous: 1 });
  });

  it("counts lines of top-level statements apart when the model has no type for them", () => {
    const model = shop();
    model.types = model.types.filter((t) => t.id !== T.program);
    const map = mapCoverage(parseCoverage(cobertura()), model, { solutionDir: "/work/shop" });
    expect(map.mapping).toMatchObject({ topLevelFiles: 1, topLevelLines: 2, unmatchedFiles: 1 });
  });

  it("counts lines outside any type of a known file", () => {
    const xml = `<coverage><packages><package><classes><class name="Shop.Billing.Invoice" filename="src/Shop.Core/Billing/Invoice.cs"><lines><line number="1" hits="1"/><line number="5" hits="1"/></lines></class></classes></package></packages></coverage>`;
    const map = mapCoverage(parseCoverage(xml), shop());
    expect(map.mapping).toMatchObject({ mapped: 1, outside: 1 });
    expect(map.mapping.outsideExamples).toEqual(["src/Shop.Core/Billing/Invoice.cs:1"]);
  });

  it("merges the reports of several test projects: the most hits per line", () => {
    const a = parseCoverage(`<coverage><sources><source>/a/</source></sources><packages><package><classes><class name="C" filename="src/Shop.Core/Billing/Invoice.cs"><lines><line number="5" hits="0"/><line number="6" hits="2"/></lines></class></classes></package></packages></coverage>`);
    const b = parseCoverage(`<coverage><sources><source>/a</source></sources><packages><package><classes><class name="C" filename="src/Shop.Core/Billing/Invoice.cs"><lines><line number="5" hits="1"/><line number="7" hits="0"/></lines></class></classes></package></packages></coverage>`);
    const map = mapCoverage(mergeCoverage([a, b]), shop(), { solutionDir: "/a" });
    expect(map.byType[T.invoice]).toMatchObject({ covered: 2, lines: 3 });
  });
});

describe("words and keys", () => {
  it("turns compiler names into their owner", () => {
    expect(classKey("Ns.Outer/Inner`1/<M>d__3")).toBe("ns.outer.inner");
    expect(classKey("Ns.C+<>c")).toBe("ns.c");
    expect(classKey("<PrivateImplementationDetails>")).toBeNull();
    expect(memberKey("MoveNext", "Ns.C/<IssueAsync>d__4")).toBe("issueasync");
    expect(memberKey("<Issue>b__3_0", "Ns.C/<>c")).toBe("issue");
    expect(memberKey("<Main>g__Local|0_0", "Program")).toBe("main");
    expect(memberKey("get_Number", "Ns.C")).toBe("number");
    expect(memberKey(".ctor", "Ns.Repo`1")).toBe("repo");
  });

  it("keys paths without regard to case, slashes and dots; knows generated files", () => {
    expect(pathKey("C:\\Src\\.\\a\\..\\B.cs")).toBe("c:/src/b.cs");
    expect(pathKey("/build/x//y.cs")).toBe("/build/x/y.cs");
    expect(isGeneratedPath("src/Web/obj/Debug/net8.0/X.g.cs")).toBe(true);
    expect(isGeneratedPath("src/Web/Form1.Designer.cs")).toBe(true);
    expect(isGeneratedPath("src/Web/Program.cs")).toBe(false);
  });

  it("says a share as a percent that is never 0 % once a line ran, nor 100 % before all did", () => {
    expect(coveragePercent({ covered: 1, lines: 1000 })).toBe("1 %");
    expect(coveragePercent({ covered: 999, lines: 1000 })).toBe("99 %");
    expect(coveragePercent({ covered: 0, lines: 4 })).toBe("0 %");
    expect(coveragePercent({ covered: 0, lines: 0 })).toBe("–");
    expect([0, 1, 2, 3].map((covered) => coverageBand({ covered, lines: 4 }))).toEqual([0, 1, 2, 2]);
    expect(coverageBand({ covered: 4, lines: 5 })).toBe(3);
    expect(coverageBand({ covered: 0, lines: 0 })).toBeNull();
  });
});

describe("a large report in steps", () => {
  const types = 300;
  const lines = 120;
  const model = {
    types: Array.from({ length: types }, (_, i) => ({ id: `t${i}`, name: `C${i}`, ns: "N", qualifiedName: `N.C${i}`, files: [{ path: `src/C${i}.cs`, start: 1, end: lines + 2 }] })),
    members: Array.from({ length: types }, (_, i) => ({ id: `m${i}`, type: `t${i}`, name: "Run", kind: "method", file: 0, start: 2, end: lines + 1 })),
  } as unknown as Model;
  const report = (every: number, sources: string) =>
    parseCoverage(
      `<coverage><sources><source>${sources}</source></sources><packages><package><classes>` +
        Array.from({ length: types }, (_, i) => {
          const hits = Array.from({ length: lines }, (_, l) => `<line number="${l + 2}" hits="${(l + i) % every === 0 ? 1 : 0}"/>`).join("");
          return `<class name="N.C${i}" filename="src/C${i}.cs"><methods><method name="Run"><lines>${hits}</lines></method></methods><lines>${hits}</lines></class>`;
        }).join("") +
        `</classes></package></packages></coverage>`,
    );

  it("yields on the way and gives what the plain functions give", () => {
    const reports = [report(2, "/a/"), report(3, "/a/")];
    let yields = 0;
    const steps = (function* () {
      return yield* mapCoverageSteps(yield* mergeCoverageSteps(reports), model);
    })();
    let r = steps.next();
    while (!r.done) {
      yields++;
      r = steps.next();
    }
    expect(r.value).toEqual(mapCoverage(mergeCoverage(reports), model));
    expect(r.value.totals.lines).toBe(types * lines);
    expect(r.value.byMember["m0"]!.lines).toBe(lines);
    // 72,000 lines to merge and 36,000 to lay down: a few thousand per step.
    expect(yields).toBeGreaterThan(15);
  });
});

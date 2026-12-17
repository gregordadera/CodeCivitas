import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadSourceDraft, saveSourceDraft } from "../src/local-source.js";

const folders: string[] = [];

function source(text: string, path = "Example.cs") {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "codecivitas-source-")));
  folders.push(root);
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  return { root, path };
}

afterEach(() => {
  for (const root of folders.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("local source editing", () => {
  it.each(["\n", "\r\n"])("writes the entire file with its original line ending %j and BOM", (eol) => {
    const file = source("\ufeff" + ["using System;", "class Old {}", ""].join(eol));
    const draft = loadSourceDraft(file);
    expect(draft.text).toBe("using System;\nclass Old {}\n");
    saveSourceDraft(file, draft.revision, draft.text.replace("Old", "New"));
    expect(readFileSync(join(file.root, file.path), "utf8")).toBe("\ufeff" + ["using System;", "class New {}", ""].join(eol));
  });

  it("keeps the external version and requires a fresh draft", () => {
    const file = source("class Old {}");
    const draft = loadSourceDraft(file);
    writeFileSync(join(file.root, file.path), "class External {}");
    expect(() => saveSourceDraft(file, draft.revision, "class New {}")).toThrow(expect.objectContaining({ code: "source-conflict" }));
    expect(readFileSync(join(file.root, file.path), "utf8")).toBe("class External {}");
  });

  it("refuses oversized drafts, mixed line endings, and non-source files", () => {
    const file = source("class Old {}");
    const draft = loadSourceDraft(file);
    expect(() => saveSourceDraft(file, draft.revision, "x".repeat(128 * 1024 + 1))).toThrow(expect.objectContaining({ code: "too-large" }));
    expect(() => loadSourceDraft(source("one\r\ntwo\n"))).toThrow(expect.objectContaining({ code: "unsupported-source" }));
    expect(() => loadSourceDraft(source("hello", "sample.txt"))).toThrow(expect.objectContaining({ code: "unsupported-source" }));
  });

  it("opens and saves the template of a component: .html, .htm and .svg", () => {
    for (const path of ["src/app/orders/order-list.component.html", "legacy/index.htm", "src/app/chart.component.svg"]) {
      const file = source("<ul>\n  <li>{{ order.number }}</li>\n</ul>\n", path);
      const draft = loadSourceDraft(file);
      saveSourceDraft(file, draft.revision, draft.text.replace("ul>", "ol>"));
      expect(readFileSync(join(file.root, file.path), "utf8"), path).toBe("<ol>\n  <li>{{ order.number }}</li>\n</ul>\n");
    }
  });

  it("never opens a file in installed packages or in the cache of a framework", () => {
    for (const path of ["node_modules/@angular/core/index.ts", "packages/ui/node_modules/lib/x.component.html", "apps/web/.next/server/page.js", "app/.svelte-kit/types/x.ts", "Node_Modules/x.ts"]) {
      expect(() => loadSourceDraft(source("export {};\n", path)), path).toThrow(expect.objectContaining({ code: "unsupported-source" }));
    }
  });

  it("opens TypeScript in dist, build and coverage, as EcmaScope reads it there", () => {
    for (const path of ["dist/scripts/release.ts", "build/rollup.config.ts", "src/routes/coverage/page.tsx"]) {
      expect(loadSourceDraft(source("export {};\n", path)).text, path).toBe("export {};\n");
    }
  });

  it("keeps the folders of .NET out, as before", () => {
    for (const path of ["bin/Debug/Gen.cs", "Shop/obj/Debug/Shop.AssemblyInfo.cs", ".vs/x.cs", ".git/x.cs"]) {
      expect(() => loadSourceDraft(source("class A {}\n", path)), path).toThrow(expect.objectContaining({ code: "unsupported-source" }));
    }
    expect(loadSourceDraft(source("class A {}\n", "Shop/Billing/Invoice.cs")).text).toBe("class A {}\n");
  });

  it("keeps a .NET file to the folders of .NET: one in node_modules or a cache opens as before", () => {
    for (const path of ["node_modules/Tools/Gen.cs", "Shop/.cache/Shop.xaml", "web/.next/Page.razor"]) {
      expect(loadSourceDraft(source("class A {}\n", path)).text, path).toBe("class A {}\n");
    }
  });

  it("opens the scripts Node keeps in bin, as EcmaScope reads them there", () => {
    for (const path of ["bin/www.js", "packages/cli/bin/cli.ts", "tools/obj/x.mjs"]) {
      expect(loadSourceDraft(source("export {};\n", path)).text, path).toBe("export {};\n");
    }
    for (const path of [".git/x.js", ".vs/x.ts", ".svn/x.ts"]) {
      expect(() => loadSourceDraft(source("export {};\n", path)), path).toThrow(expect.objectContaining({ code: "unsupported-source" }));
    }
  });
});

// Vite plugin: writes THIRD_PARTY_LICENSES.txt next to the window bundle.
//
// The bundle inlines third-party code, and the minifier drops its license comments. This plugin collects every
// npm package that ends up in a chunk, with name, version, license and the package's own license file, and adds the
// upstream sources Shiki ships inside its grammar and theme packages. The build fails if a package has a license
// outside the allow list or no license at all, so nothing slips in unnoticed.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

const ALLOWED = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD"]);

const MIT_BODY = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/**
 * Upstream sources inside Shiki's grammar and theme packages (from the tables of shikijs/textmate-grammars-themes).
 * Key: package name and file name under `dist/`. A bundled grammar or theme without an entry fails the build.
 */
interface Upstream {
  repo: string;
  license: "MIT";
  copyright: string;
}

const VSCODE: Upstream = { repo: "https://github.com/microsoft/vscode", license: "MIT", copyright: "Copyright (c) 2015 - present Microsoft Corporation" };
const VUE: Upstream = { repo: "https://github.com/vuejs/language-tools", license: "MIT", copyright: "Copyright (c) 2021-present Johnson Chu" };
const PRIMER: Upstream = { repo: "https://github.com/primer/github-vscode-theme", license: "MIT", copyright: "Copyright (c) 2020 Primer" };

const UPSTREAM: Record<string, { what: string; from: Upstream }> = {
  "@shikijs/langs/csharp": { what: "C# grammar (extensions/csharp)", from: VSCODE },
  "@shikijs/langs/fsharp": { what: "F# grammar (extensions/fsharp)", from: VSCODE },
  "@shikijs/langs/java": { what: "Java grammar (extensions/java)", from: VSCODE },
  "@shikijs/langs/json": { what: "JSON grammar (extensions/json)", from: VSCODE },
  "@shikijs/langs/markdown": { what: "Markdown grammar (extensions/markdown-basics)", from: VSCODE },
  "@shikijs/langs/vb": { what: "Visual Basic grammar (extensions/vb)", from: VSCODE },
  "@shikijs/langs/xml": { what: "XML grammar (extensions/xml)", from: VSCODE },
  "@shikijs/langs/typescript": { what: "TypeScript grammar (extensions/typescript-basics)", from: VSCODE },
  "@shikijs/langs/tsx": { what: "TypeScript React grammar (extensions/typescript-basics)", from: VSCODE },
  "@shikijs/langs/javascript": { what: "JavaScript grammar (extensions/javascript)", from: VSCODE },
  "@shikijs/langs/jsx": { what: "JavaScript React grammar (extensions/javascript)", from: VSCODE },
  "@shikijs/langs/css": { what: "CSS grammar (extensions/css)", from: VSCODE },
  "@shikijs/langs/html": { what: "HTML grammar (extensions/html)", from: VSCODE },
  "@shikijs/langs/html-derivative": { what: "HTML derivative grammar (extensions/html)", from: VSCODE },
  "@shikijs/langs/vue": { what: "Vue grammar (extensions/vscode/syntaxes)", from: VUE },
  "@shikijs/langs/vue-directives": { what: "Vue directives grammar (extensions/vscode/syntaxes)", from: VUE },
  "@shikijs/langs/vue-interpolations": { what: "Vue interpolations grammar (extensions/vscode/syntaxes)", from: VUE },
  "@shikijs/langs/vue-sfc-style-variable-injection": { what: "Vue style variable injection grammar (extensions/vscode/syntaxes)", from: VUE },
  "@shikijs/langs/markdown-vue": { what: "Markdown in Vue grammar (extensions/vscode/syntaxes)", from: VUE },
  "@shikijs/themes/github-light": { what: "GitHub Light theme", from: PRIMER },
  "@shikijs/themes/github-dark": { what: "GitHub Dark theme", from: PRIMER },
};

interface PackageInfo {
  name: string;
  version: string;
  license: string;
  homepage?: string;
  text: string;
}

/** The package directory of a module path inside `node_modules`, or null for workspace sources. */
function packageDir(id: string): string | null {
  const path = id.replace(/^\0/, "").split("?")[0]!.replace(/\\/g, "/");
  const at = path.lastIndexOf("/node_modules/");
  if (at < 0) return null;
  const rest = path.slice(at + "/node_modules/".length).split("/");
  const depth = rest[0]!.startsWith("@") ? 2 : 1;
  return path.slice(0, at + "/node_modules/".length) + rest.slice(0, depth).join("/");
}

function readPackage(dir: string): PackageInfo {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
  const license = typeof pkg.license === "string" ? pkg.license : "";
  const file = readdirSync(dir).find((f) => /^licen[cs]e(\.(md|txt))?$/i.test(f));
  const text = file ? readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n").trim() : "";
  if (!ALLOWED.has(license)) throw new Error(`third-party-licenses: ${pkg.name} has license "${license || "none"}", not in the allow list`);
  if (!text) throw new Error(`third-party-licenses: ${pkg.name} ships no license file`);
  const homepage = typeof pkg.homepage === "string" ? pkg.homepage : undefined;
  return { name: String(pkg.name), version: String(pkg.version), license, homepage, text };
}

export function thirdPartyLicenses(fileName = "THIRD_PARTY_LICENSES.txt"): Plugin {
  return {
    name: "codecivitas-third-party-licenses",
    apply: "build",
    generateBundle(_options, bundle) {
      const dirs = new Set<string>();
      const upstream = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") continue;
        const ids = output.moduleIds ?? Object.keys(output.modules);
        for (const id of ids) {
          const dir = packageDir(id);
          if (!dir) continue;
          dirs.add(dir);
          const m = id.replace(/\\/g, "/").match(/\/node_modules\/(@shikijs\/(?:langs|themes))\/dist\/([^/.]+)\.mjs$/);
          if (m && m[2] !== "index") upstream.add(`${m[1]}/${m[2]}`);
        }
      }
      if (dirs.size === 0) throw new Error("third-party-licenses: no npm package found in the bundle");

      const packages = [...dirs].filter((d) => existsSync(join(d, "package.json"))).map(readPackage);
      const unique = new Map(packages.map((p) => [`${p.name}@${p.version}`, p]));
      const sorted = [...unique.values()].sort((a, b) => a.name.localeCompare(b.name));

      const parts: string[] = [
        "Third-party software in the CodeCivitas window",
        "",
        "The window bundle contains code from the packages below. Each is listed with its license text as shipped",
        "in the package. This file is generated at build time (packages/view/third-party-licenses.ts).",
        "",
        "Packages:",
        ...sorted.map((p) => `  ${p.name} ${p.version} (${p.license})`),
      ];
      const missing = [...upstream].filter((key) => !UPSTREAM[key]).sort();
      if (missing.length) throw new Error(`third-party-licenses: no upstream entry for ${missing.join(", ")}; add them to UPSTREAM`);
      const notes = [...upstream].sort().map((key) => UPSTREAM[key]!);
      if (notes.length) {
        parts.push("", "Upstream sources inside the Shiki packages:", ...notes.map((u) => `  ${u.what}: ${u.from.repo} (${u.from.license})`));
      }
      const sources = [...new Set(notes.map((u) => u.from))];
      const rule = "-".repeat(78);
      for (const p of sorted) {
        parts.push("", rule, `${p.name} ${p.version}`, `License: ${p.license}`);
        if (p.homepage) parts.push(`Homepage: ${p.homepage}`);
        parts.push("", p.text);
      }
      for (const s of sources) {
        const what = notes.filter((u) => u.from === s).map((u) => u.what).join(", ");
        parts.push("", rule, s.repo, `Used for: ${what}`, `License: ${s.license}`, "", "MIT License", "", s.copyright, "", MIT_BODY);
      }
      this.emitFile({ type: "asset", fileName, source: parts.join("\n") + "\n" });
    },
  };
}

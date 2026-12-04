/**
 * The whole catalog of the window: every text in English and German, with the same placeholders; the page names only
 * keys that exist; and no visible text of the interface is written outside a table (a scan of the sources).
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { allMessages, placeholders, type Text } from "../src/i18n/i18n.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "src");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith(".ts") && !name.endsWith(".d.ts") ? [path] : [];
  });
}

// Every module with a table registers it when it is loaded; the worker runs only in a worker.
const files = sources(src).filter((f) => !f.endsWith("-worker.ts"));
/** The German builders of the sentences core writes in English: German code by design, tested on their own. */
const scanned = files.filter((f) => !/[\\/]i18n[\\/]core[\\/]/.test(f));

/** A template without its `${…}` parts, nested ones too. */
function literalPart(template: string): string {
  let out = "";
  let depth = 0;
  for (let k = 0; k < template.length; k++) {
    if (depth === 0 && template[k] === "$" && template[k + 1] === "{") {
      depth = 1;
      k++;
    } else if (depth > 0) {
      if (template[k] === "{") depth++;
      else if (template[k] === "}") depth--;
    } else out += template[k];
  }
  return out;
}
// One after the other: parallel dynamic imports of a shared module could evaluate it twice under load (a table
// registered twice), seen in full runs on Windows.
for (const f of files) await import(/* @vite-ignore */ `../src/${relative(src, f).replace(/\\/g, "/").replace(/\.ts$/, ".js")}`);

const forms = (t: Text) => (typeof t === "string" ? [t] : [t.one, t.other]);

describe("the catalog", () => {
  const tables = [...allMessages()];

  it("has the tables of the window, the panels, the lenses and the postcard", () => {
    const areas = tables.map(([area]) => area);
    for (const area of ["window", "page", "postcard", "postcard.panel", "app"]) expect(areas).toContain(area);
    expect(tables.reduce((n, [, t]) => n + Object.keys(t).length, 0)).toBeGreaterThan(1000);
  });

  it("says every text in both languages, none of them empty", () => {
    const empty: string[] = [];
    for (const [area, table] of tables) {
      for (const [key, entry] of Object.entries(table)) {
        for (const l of ["en", "de"] as const) {
          const text = entry[l];
          if (text === undefined || forms(text).some((f) => typeof f !== "string" || f.trim() === "")) empty.push(`${area}.${key}.${l}`);
        }
      }
    }
    expect(empty).toEqual([]);
  });

  it("has the same placeholders in English and German", () => {
    const wrong: string[] = [];
    for (const [area, table] of tables) {
      for (const [key, entry] of Object.entries(table)) {
        const en = placeholders(entry.en).join(",");
        const de = placeholders(entry.de).join(",");
        if (en !== de) wrong.push(`${area}.${key}: {${en}} / {${de}}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("writes German with German quotes and keys", () => {
    const wrong: string[] = [];
    for (const [area, table] of tables) {
      for (const [key, entry] of Object.entries(table)) {
        for (const f of forms(entry.de)) {
          // A command in backticks keeps the quotes its shell needs (`dotnet test --collect:"XPlat Code Coverage"`).
          const prose = f.replace(/`[^`]*`/g, "");
          if (/[“"][A-Za-zÄÖÜäöü]/.test(prose) && !/„/.test(prose)) wrong.push(`${area}.${key}: quotes`);
          if (/\bCtrl\b|\bShift\b|\bPgUp\b|\bPgDn\b/.test(f)) wrong.push(`${area}.${key}: keys`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("the page", () => {
  const html = readFileSync(join(root, "window", "index.html"), "utf8");
  const body = html.slice(html.indexOf("<body"));
  const page = allMessages().get("page")!;

  it("names only keys of its table", () => {
    const used = [...body.matchAll(/data-i18n(?:-title|-aria-label|-placeholder)?="([^"]+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(40);
    expect(used.filter((k) => !(k in page))).toEqual([]);
  });

  it("carries no visible words of its own", () => {
    // Text between tags, without scripts; what remains are keys (kbd), symbols and names.
    const visible = body
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<kbd>[^<]*<\/kbd>/g, "")
      .split(/<[^>]+>/)
      .map((t) => t.trim())
      .filter((t) => /[A-Za-zÄÖÜäöü]{2,}/.test(t) && t !== "CodeCivitas");
    expect(visible).toEqual([]);
    // Nor in attributes a person reads.
    const attributes = [...body.matchAll(/\s(title|aria-label|placeholder|alt)="([^"]*)"/g)].filter((m) => /[A-Za-z]{2,}/.test(m[2]!)).map((m) => m[0].trim());
    expect(attributes).toEqual([]);
  });
});

describe("the sources", () => {
  /**
   * A visible text written straight into the code: as text, title, label or placeholder of an element, as the text
   * of a button or of the toast. Tables (`{ en: …, de: … }`) and comments are left out; names that are the same in
   * every language are allowed.
   */
  const SAME_IN_EVERY_LANGUAGE = new Set(["CodeCivitas", "VS Code", "OK", "PNG", "Esc", "WebGL", "C#"]);
  const PATTERNS = [
    /\b(?:text|title|placeholder|label|hint|"aria-label"):\s*"([^"]*)"/g,
    /\b(?:text|title|placeholder|label|hint|"aria-label"):\s*`((?:[^`$]|\$(?!\{)|\$\{(?:[^{}`]|\{[^{}]*\}|`[^`]*`)*\})*)`/g,
    /\.(?:textContent|title|placeholder)\s*=\s*"([^"]*)"/g,
    /setAttribute\("(?:aria-label|title|placeholder)",\s*"([^"]*)"\)/g,
    /\bbutton\(\s*(?:doc|this\.doc|d),\s*"([^"]*)"/g,
    /\bsay\(\s*"([^"]*)"/g,
    /\bcreateTextNode\(\s*"([^"]*)"\)/g,
    /\b(?:section|para)\(\s*(?:body,\s*)?"([^"]*)"/g,
  ];

  it("write no visible text outside the tables", () => {
    const found: string[] = [];
    for (const file of scanned) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, k) => {
        const code = line.replace(/\/\/.*$/, "");
        if (/^\s*(\*|\/\*)/.test(line) || /\ben:\s*["`{]/.test(code)) return;
        for (const pattern of PATTERNS) {
          for (const m of code.matchAll(pattern)) {
            // A type ("replay" | null) is no text.
            if (/^\s*\|/.test(code.slice(m.index! + m[0].length))) continue;
            // Words, not symbols or placeholders only: two letters in a row outside `${…}`.
            const words = literalPart(m[1]!).trim();
            if (!/[A-Za-z]{2,}/.test(words) || SAME_IN_EVERY_LANGUAGE.has(words)) continue;
            found.push(`${relative(src, file).replace(/\\/g, "/")}:${k + 1}: ${words}`);
          }
        }
      });
    }
    expect(found).toEqual([]);
  });
});

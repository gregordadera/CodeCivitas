import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { thirdPartyLicenses } from "./third-party-licenses.ts";

// The static online demo: the window page with the entry `demo/main.ts`, every path relative, so the folder runs
// under any sub-path of any static file server. `pnpm build:demo` builds it and writes the data files beside it
// (`scripts/demo.mjs`) to `dist/demo/`.
const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * Nothing from outside: scripts and data only from the folder, inline scripts by their hash. A `meta` element is all a
 * static server leaves us; `frame-ancestors` cannot be said there.
 */
export function demoPolicy(html: string): string {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/i.test(match[1]!)) continue;
    // Hashed as the browser parses it: line ends as LF.
    hashes.push(`'sha256-${createHash("sha256").update(match[2]!.replace(/\r\n?/g, "\n"), "utf8").digest("base64")}'`);
  }
  return [
    "default-src 'none'",
    `script-src 'self' ${hashes.join(" ")}`,
    "worker-src 'self'",
    // The page sets style attributes; CSS cannot load anything the policy does not allow.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

// What a visitor reads who opens `index.html` from disk: a browser runs no module scripts and reads no data there.
// A classic script, so it runs where the module does not.
const FROM_DISK = `
      if (location.protocol === "file:") {
        var de = document.documentElement.lang === "de";
        var box = document.createElement("div");
        box.id = "from-disk";
        box.setAttribute("role", "alert");
        box.style.cssText = "position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;padding:16px;background:var(--bg);color:var(--fg)";
        var text = document.createElement("div");
        text.style.cssText = "max-width:34em;line-height:1.5";
        var lines = de
          ? ["Diese Demo läuft nicht, wenn man die Datei direkt öffnet.", "Browser laden von der Festplatte weder das Programm noch die Daten. Liefere den Ordner mit einem einfachen Webserver aus, zum Beispiel im Ordner: npx http-server", "Dann die Adresse öffnen, die der Server nennt."]
          : ["This demo does not run when the file is opened directly.", "Browsers load neither the program nor the data from disk. Serve the folder with a plain web server, for example inside it: npx http-server", "Then open the address the server names."];
        for (var i = 0; i < lines.length; i++) {
          var p = document.createElement(i === 0 ? "h1" : "p");
          if (i === 0) p.style.fontSize = "18px";
          p.textContent = lines[i];
          text.appendChild(p);
        }
        box.appendChild(text);
        document.body.appendChild(box);
      }
    `;

function demoPage(): Plugin[] {
  return [
    {
      name: "codecivitas-demo-entry",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          const entry = '<script type="module" src="./main.ts"></script>';
          if (!html.includes(entry)) throw new Error("demo: the window page has no entry to replace");
          return html.replace(entry, '<script type="module" src="../demo/main.ts"></script>');
        },
      },
    },
    {
      name: "codecivitas-demo-page",
      transformIndexHtml: {
        order: "post",
        handler(html) {
          const page = html
            .replace(/<\/body>/, () => `  <noscript><p style="position:fixed;inset:16px;z-index:100">This demo needs JavaScript. Diese Demo braucht JavaScript.</p></noscript>\n    <script>${FROM_DISK}</script>\n  </body>`);
          // The policy stands before the first script; an empty icon keeps the browser from asking the server's root.
          const head = `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${demoPolicy(page)}" />\n    <meta name="referrer" content="no-referrer" />\n    <link rel="icon" href="data:," />`;
          if (!/<meta charset="utf-8"\s*\/?>/i.test(page)) throw new Error("demo: the window page has no charset to stand after");
          return page.replace(/<meta charset="utf-8"\s*\/?>/i, () => head);
        },
      },
    },
  ];
}

export default defineConfig({
  root: source("./window"),
  base: "./",
  publicDir: false,
  plugins: [thirdPartyLicenses(), ...demoPage()],
  resolve: {
    alias: {
      "@codecivitas/core": source("../core/src/index.ts"),
    },
  },
  build: {
    outDir: source("./dist/demo"),
    emptyOutDir: true,
    target: "es2022",
    // No source maps: they would carry the paths of the build machine and three times the size.
    sourcemap: false,
    chunkSizeWarningLimit: 4000,
  },
});

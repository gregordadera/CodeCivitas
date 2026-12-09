/**
 * Pictures of tour stations and tours as PDF, the parts without a browser: arguments, names, the browser to use, and
 * the print page. The traps: a name that differs from run to run (the document's bytes change), two tours whose
 * pictures overwrite each other, a picture folder that sweeps away files it did not write, and a print page in which
 * data from a tour becomes markup, runs a script or loads something.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readTour, tourMarkdown, tourSymbolLookup, TOUR_SCHEMA, type Model, type Tour } from "@codecivitas/core";
import { parseArgs } from "../src/args.js";
import { browserArguments, browserCandidates, findBrowser, type BrowserLookup } from "../src/browser.js";
import { helpText } from "../src/text.js";
import { defaultPdfFile, fileStem, isPdf, isPdfName, noBrowserText, pdfWrittenText, pictureNames, picturesFolderName, picturesWrittenText, stalePictures } from "../src/tour-pictures.js";
import { escapeHtml, markdownBodyHtml, tourPrintPage } from "../src/tour-print.js";
import { toursMarkdownDocument } from "../src/tours-markdown.js";

const repo = join(fileURLToPath(new URL("..", import.meta.url)), "..", "..");
const EXAMPLE = readTour(JSON.parse(readFileSync(join(repo, "schema", "examples", "shop-onboarding.tour.json"), "utf8"))).tour as Tour;
const MODEL = JSON.parse(readFileSync(join(repo, "schema", "examples", "shop.model.json"), "utf8")) as Model;

describe("arguments", () => {
  it("takes --pictures with --output, and --map and --browser only with --pictures", () => {
    expect(parseArgs(["tours", "markdown", "--output", "t.md", "--pictures"])).toEqual({ kind: "tours-markdown", target: null, output: "t.md", pictures: true });
    expect(parseArgs(["tours", "markdown", "S.sln", "--output", "t.md", "--pictures", "--map", "--browser", "/opt/chrome"])).toEqual({ kind: "tours-markdown", target: "S.sln", output: "t.md", pictures: true, map: true, browser: "/opt/chrome" });
    expect(parseArgs(["tours", "markdown", "--pictures"])).toMatchObject({ kind: "error", message: expect.stringContaining("--pictures needs --output <file.md>") });
    expect(parseArgs(["tours", "markdown", "--output", "t.md", "--map"])).toMatchObject({ kind: "error", message: expect.stringContaining("--map goes with --pictures") });
    expect(parseArgs(["tours", "markdown", "--output", "t.md", "--browser", "x"])).toMatchObject({ kind: "error", message: expect.stringContaining("--browser goes with --pictures") });
    expect(parseArgs(["tours", "markdown", "--browser"])).toMatchObject({ kind: "error", message: "--browser needs a value." });
  });

  it("takes tours pdf with the options of the document and of the pictures, not --pictures itself", () => {
    expect(parseArgs(["tours", "pdf"])).toEqual({ kind: "tours-pdf", target: null });
    expect(parseArgs(["tours", "pdf", "S.sln", "--tour", "a", "--model", "m.json", "--lang", "de", "--output", "a.pdf", "--map", "--browser", "edge"])).toEqual({ kind: "tours-pdf", target: "S.sln", tour: "a", model: "m.json", lang: "de", output: "a.pdf", map: true, browser: "edge" });
    expect(parseArgs(["tours", "pdf", "--pictures"])).toMatchObject({ kind: "error", message: expect.stringContaining("the PDF has the pictures whenever there is an analysis") });
    expect(parseArgs(["tours", "pdf", "--json"])).toMatchObject({ kind: "error", message: expect.stringContaining('--json does not go with "codecivitas tours pdf"') });
    expect(parseArgs(["tours", "pdf", "a", "b"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["tours", "pdf", "--lang", "<x>"])).toMatchObject({ kind: "error", message: expect.stringContaining("--lang takes a language tag") });
  });

  it("refuses the picture options elsewhere, rather than ignoring them", () => {
    expect(parseArgs(["tours", "check", "--map"])).toMatchObject({ kind: "error", message: '--map goes with "codecivitas tours markdown --pictures" and "codecivitas tours pdf".' });
    expect(parseArgs(["Shop.sln", "--pictures"])).toMatchObject({ kind: "error", message: '--pictures goes with "codecivitas tours markdown --pictures" and "codecivitas tours pdf".' });
    expect(parseArgs(["--sample", "--browser", "x"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["city", "export", "--map"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["tours", "nope"])).toMatchObject({ kind: "error", message: expect.stringContaining("codecivitas tours pdf [solution]") });
  });

  it("is in the help", () => {
    const help = helpText("0.0.0", { platform: "linux", viaNpx: false });
    expect(help).toContain("--pictures");
    expect(help).toContain("codecivitas tours pdf [solution|file]");
  });
});

describe("names of the pictures", () => {
  it("makes a stem of letters, digits, '.', '_' and '-', lower case, from any name", () => {
    expect(fileStem("How a Color is Mixed")).toBe("how-a-color-is-mixed");
    expect(fileStem("Übersicht: Café/Bäckerei")).toBe("ubersicht-cafe-backerei");
    expect(fileStem("../../etc/passwd")).toBe("etc-passwd");
    expect(fileStem("C:\\Users\\ann\\tour")).toBe("c-users-ann-tour");
    expect(fileStem("日本語")).toBe("");
    expect(fileStem("x".repeat(200))).toHaveLength(60);
  });

  it("names the folder after the document, beside it", () => {
    expect(picturesFolderName("docs/Onboarding.md")).toBe("onboarding-pictures");
    expect(picturesFolderName("C:\\docs\\tour.markdown")).toBe("tour-pictures");
    expect(picturesFolderName("C:\\docs\\Onboarding.MD")).toBe("onboarding-pictures");
    expect(picturesFolderName("\\\\server\\share\\guide.md")).toBe("guide-pictures");
    expect(picturesFolderName("/home/ann/docs/tour.markdown")).toBe("tour-pictures");
    expect(picturesFolderName("docs\\sub/Mixed.md")).toBe("mixed-pictures");
    expect(picturesFolderName("tour.md")).toBe("tour-pictures");
    expect(picturesFolderName("日本.md")).toBe("tour-pictures");
  });

  it("gives every station a stable, unique name, also where two tour names come out the same", () => {
    const names = pictureNames([
      { name: "Shop", stations: 2 },
      { name: "shop", stations: 1 },
      { name: "shop-2", stations: 1 },
      { name: "日本", stations: 1 },
    ]);
    expect(names).toEqual([["shop-01.png", "shop-02.png"], ["shop-2-01.png"], ["shop-2-2-01.png"], ["tour-01.png"]]);
    expect(new Set(names.flat()).size).toBe(names.flat().length);
    expect(pictureNames([{ name: "Shop", stations: 2 }])).toEqual(pictureNames([{ name: "Shop", stations: 2 }]));
    expect(pictureNames([{ name: "a", stations: 1 }], "jpg")).toEqual([["a-01.jpg"]]);
  });

  it("removes only the pictures of these tours an earlier run wrote and this one does not", () => {
    const written = [["shop-01.png", "shop-02.png"]];
    expect(stalePictures(["shop-01.png", "shop-02.png", "shop-03.png", "shop-14.png", "other-01.png", "shop.png", "shop-03.jpg", "notes.md", "shop-2024-01.png", "shop-1.png"], written)).toEqual(["shop-03.png", "shop-14.png"]);
    expect(stalePictures(["a-01.png"], [])).toEqual([]);
  });

  it("names the PDF after the tour, or after the solution for several", () => {
    expect(defaultPdfFile([{ name: "How a color is mixed" }], "ColorMixer")).toBe("how-a-color-is-mixed.pdf");
    expect(defaultPdfFile([{ name: "a" }, { name: "b" }], "Shop")).toBe("shop-tours.pdf");
    expect(defaultPdfFile([{ name: "a" }, { name: "b" }], undefined)).toBe("tours.pdf");
    expect(isPdfName("x.PDF") && !isPdfName("x.md")).toBe(true);
    expect(isPdf(Buffer.from("%PDF-1.4\n"))).toBe(true);
    expect(isPdf(Buffer.from("# notes"))).toBe(false);
  });

  it("says what it wrote, and why there is no browser", () => {
    expect(picturesWrittenText({ folder: "tour-pictures", pictures: 8, view: "3d", missing: 0, removed: 0 })).toBe("  8 pictures of the 3D city in tour-pictures/ (1600 × 900).");
    expect(picturesWrittenText({ folder: "p", pictures: 1, view: "2d", missing: 1, removed: 2 })).toContain("1 picture of the 2D map in p/ (1600 × 900); 1 station without a picture");
    expect(pdfWrittenText({ file: "t.pdf", bytes: 1_700_000, tours: [{ tour: EXAMPLE }], model: true, pictures: 5, view: "3d" })).toBe('Wrote t.pdf (1.6 MB): "Shop in five stops" (5 stations), with files and lines of the analysis, 5 pictures of the 3D city.');
    expect(pdfWrittenText({ file: "t.pdf", bytes: 20_000, tours: [{ tour: EXAMPLE }], model: false, pictures: 0, view: null })).toContain("(20 kB)");
    expect(noBrowserText("pictures", null)).toContain("--browser <path> (or CODECIVITAS_BROWSER)");
    expect(noBrowserText("pdf", "/opt/none")).toContain("/opt/none was named for it");
  });
});

describe("the browser", () => {
  const lookup = (files: string[], path: Record<string, string> = {}, platform: NodeJS.Platform = "win32", env: Record<string, string> = {}): BrowserLookup => ({
    platform,
    env,
    isFile: (p) => files.includes(p),
    onPath: (c) => path[c] ?? null,
  });

  it("looks where Chrome, Edge and Chromium are installed, Chrome first", () => {
    const win = browserCandidates("win32", { PROGRAMFILES: "C:\\Program Files", LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" });
    expect(win.paths[0]).toBe("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");
    expect(win.paths).toContain("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");
    expect(win.paths).toContain("C:\\Users\\a\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe");
    expect(browserCandidates("darwin", { HOME: "/Users/a" }).paths).toContain("/Users/a/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
    expect(browserCandidates("linux", {}).commands).toEqual(["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable"]);
  });

  it("takes the one named first, by path or command, and says so when it is not there", () => {
    const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
    expect(findBrowser(undefined, lookup([edge]))).toEqual({ path: edge });
    expect(findBrowser("D:\\chrome.exe", lookup([edge, "D:\\chrome.exe"]))).toEqual({ path: "D:\\chrome.exe" });
    expect(findBrowser("D:\\none.exe", lookup([edge]))).toEqual({ path: null, named: "D:\\none.exe" });
    expect(findBrowser("chromium", lookup([], { chromium: "/usr/bin/chromium" }, "linux"))).toEqual({ path: "/usr/bin/chromium" });
    expect(findBrowser(undefined, lookup([], { chromium: "/usr/bin/chromium" }, "linux", { CODECIVITAS_BROWSER: "/opt/x" }))).toEqual({ path: null, named: "/opt/x" });
    expect(findBrowser(undefined, lookup([], { "chromium-browser": "/usr/bin/chromium-browser" }, "linux"))).toEqual({ path: "/usr/bin/chromium-browser" });
    expect(findBrowser(undefined, lookup([], {}, "linux"))).toEqual({ path: null, named: null });
  });

  it("starts without a window, with a profile of its own, on a port it picks, without the network of its own", () => {
    const args = browserArguments("/tmp/p", "linux", false);
    expect(args).toContain("--headless=new");
    expect(args).toContain("--remote-debugging-port=0");
    expect(args).toContain("--user-data-dir=/tmp/p");
    expect(args).toContain("--disable-background-networking");
    expect(args).not.toContain("--no-sandbox");
    expect(browserArguments("/tmp/p", "linux", true)).toContain("--no-sandbox");
    expect(browserArguments("C:\\p", "win32", true)).not.toContain("--no-sandbox");
    // The name it gives itself, also as the creator of a PDF.
    expect(browserArguments("/tmp/p", "linux", false, "CodeCivitas 1.2.3")).toContain("--user-agent=CodeCivitas 1.2.3");
    expect(args.some((a) => a.startsWith("--user-agent"))).toBe(false);
  });
});

/** Every element and attribute of a page, as `<name attr=...>` (a small reader, enough for the page this module writes). */
function tags(html: string): string[] {
  return [...html.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z-]+(?:="[^"]*")?)*)\s*\/?>/g)].map((m) => `${m[1]!.toLowerCase()}${[...m[2]!.matchAll(/\s+([a-zA-Z-]+)(?:="[^"]*")?/g)].map((a) => ` ${a[1]}`).join("")}`);
}

const ALLOWED = new Set(["html", "html lang", "head", "meta charset", "meta http-equiv content", "meta name content", "title", "style", "body", "h1", "h2", "h3", "p", "ul", "ol", "ol start", "li", "code", "strong", "em", "hr", "figure", "img src alt"]);

describe("the print page", () => {
  const PNG = "data:image/png;base64,iVBORw0KGgo=";

  it("reads the document back: headings, lists, code of any fence, emphasis, links as their text, pictures", () => {
    const md = [
      "# Shop \\<b\\>",
      "",
      "A line `code` and **bold** and *it*.",
      "Second line.",
      "",
      "1. One",
      "2. Two \\* star",
      "",
      "![Title \\[x\\]](p/a-01.png)",
      "",
      "- ``a`b`` · [`src/A.cs:3`](../src/A.cs#L3)",
      "- `` `x` ``",
      "",
      "---",
      "",
      "\\- not a list",
    ].join("\n");
    const html = markdownBodyHtml(md, new Map([["p/a-01.png", PNG]]));
    expect(html).toBe(
      [
        "<h1>Shop &#60;b&#62;</h1>",
        "<p>A line <code>code</code> and <strong>bold</strong> and <em>it</em>.\nSecond line.</p>",
        "<ol><li>One</li><li>Two * star</li></ol>",
        `<figure><img src="${PNG}" alt="Title [x]"></figure>`,
        "<ul><li><code>a`b</code> · <code>src/A.cs:3</code></li><li><code>`x`</code></li></ul>",
        "<hr>",
        "<p>- not a list</p>",
      ].join("\n"),
    );
  });

  it("leaves out a picture it was not handed, or one that is no PNG or JPEG data", () => {
    expect(markdownBodyHtml("![a](p/x.png)", new Map())).toBe("");
    expect(markdownBodyHtml("![a](p/x.png)", new Map([["p/x.png", "file:///C:/x.png"]]))).toBe("");
    expect(markdownBodyHtml("![a](p/x.png)", new Map([["p/x.png", 'data:image/svg+xml;base64,PHN2Zz4="']]))).toBe("");
    expect(markdownBodyHtml("![a](p/x.png)", new Map([["p/x.png", 'data:image/png;base64,AAAA" onerror="x']]))).toBe("");
  });

  it("allows no script, nothing from outside, and only its own style; the title is text", () => {
    const page = tourPrintPage({ markdown: "# T", title: "</title><script>alert(1)</script>", lang: "de-CH" });
    const policy = /content="([^"]*)"/.exec(page)![1]!;
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("img-src data:");
    expect(policy).toMatch(/style-src 'sha256-[A-Za-z0-9+/]+=*'/);
    expect(policy).not.toContain("script-src");
    expect(policy).not.toContain("unsafe");
    expect(page).toContain("<title>&#60;/title&#62;&#60;script&#62;alert(1)&#60;/script&#62;</title>");
    expect(page).toContain('<html lang="de-CH">');
    expect(tourPrintPage({ markdown: "", title: "", lang: '"><x' })).toContain('<html lang="en">');
    expect(page).not.toMatch(/https?:|file:|\/\//);
  });

  it("turns no text of a hostile tour into markup: only its own elements, every character of the data as text", () => {
    const hostile = [
      "<script>alert(1)</script>",
      '<img src=x onerror="alert(1)">',
      "[link](javascript:alert(1)) and ![p](http://evil/x.png)",
      "**bold** `code` *it* __u__ ~~s~~ $m$ &amp; &#60; | a | b |",
      "```\nfence\n```",
      "\\`not code\\` \\\\ \\*",
      "<!-- comment --> <style>*{}</style> <a href=x>a</a>",
      "line\nbreak\r\n- item\n1. item\n# heading\n> quote\n    indented",
      "`` ` `` ``` `` ``` ` unclosed",
      "https://example.com/a_b*c and mail@example.com",
      "\u2028\u2029\u0000\u0007\u001b[31m",
      "</style></head><body onload=alert(1)>",
    ];
    for (let k = 0; k < 400; k++) {
      // Pieces of the hostile texts, cut and mixed, in every place a tour has text.
      const pick = (n: number) => hostile[(k * 7 + n * 13) % hostile.length]!.slice((k + n) % 5);
      const tour: Tour = {
        schema: TOUR_SCHEMA,
        title: pick(1),
        lang: "en",
        level: "developer",
        origin: "agent",
        author: pick(2),
        stations: [
          { title: pick(3), text: `${pick(4)} \`${pick(5)}\` **${pick(6)}**\n\n${pick(7)}`, symbols: [pick(8), "Shop.Billing.InvoiceService"], scene: { select: [pick(9)], marks: [{ at: pick(10), text: pick(11) }], lens: "relations" } },
        ],
      };
      const md = tourMarkdown(tour, { lookup: tourSymbolLookup(MODEL), solution: pick(12), pictures: ["p/a-01.png"] });
      const page = tourPrintPage({ markdown: md, title: tour.title, pictures: new Map([["p/a-01.png", PNG]]) });
      const body = page.slice(page.indexOf("<body>"));
      for (const t of tags(body)) expect(ALLOWED.has(t), `${t} in ${JSON.stringify(tour)}`).toBe(true);
      expect(body).not.toMatch(/<(?!\/?(?:body|html|h1|h2|p|ul|ol|li|code|strong|em|hr|figure|img)\b)/);
      // Such words stand in the page as text or in a picture's alternative text, never as an address.
      for (const m of body.matchAll(/\ssrc="([^"]*)"/g)) expect(m[1]).toBe(PNG);
      expect(body.match(/<img /g)).toHaveLength(1);
    }
  });

  it("prints the example tour with every station, its files named and not linked", () => {
    const md = toursMarkdownDocument([{ name: "shop", tour: EXAMPLE }], { lookup: tourSymbolLookup(MODEL) }, [["p/1.jpg", null, null, null, null]]);
    const page = tourPrintPage({ markdown: md, title: EXAMPLE.title, pictures: new Map([["p/1.jpg", "data:image/jpeg;base64,/9j/4AAQ"]]) });
    expect(page.match(/<h2>\d+\. /g)).toHaveLength(EXAMPLE.stations.length);
    expect(page).toContain("<code>src/Shop.Core/Billing/InvoiceService.cs:12</code>");
    expect(page).not.toContain("<a ");
    expect(page.match(/<figure><img src="data:image\/jpeg;base64,\/9j\/4AAQ" alt="[^"]*"><\/figure>/g)).toHaveLength(1);
    expect(escapeHtml(`<&>"'`)).toBe("&#60;&#38;&#62;&#34;&#39;");
  });
});

/**
 * The pictures of tour stations and the PDF of tours, taken in a browser without a window (`browser.ts`).
 *
 * - **Pictures**: the city is the page `codecivitas city export` writes (the template beside the command, with a city
 *   collected from the analysis and the user's city plan, `city-data.ts`), opened from a temporary folder. Its driver
 *   (`packages/view/demo/city-pictures.ts`) plays each station of a tour, as the tour bar would, waits until the window
 *   confirms the station (the camera has arrived, the arcs are there) and draws the city alone at the size of a
 *   picture (`CityRenderer.capture`): no panel, no address, no name of this machine in it. Motion is reduced, so a
 *   station is there without a flight; the colours are those of light mode.
 * - **PDF**: the print page (`tour-print.ts`) is set as the content of an empty page, so the PDF names no file and
 *   no address, and printed without the browser's head and foot lines (which would show an address and a date).
 */

import { pathToFileURL } from "node:url";
import { BrowserError, type Browser, type BrowserPage } from "./browser.js";

/** What the driver of the page says (`city-pictures.ts`). */
interface Ready {
  ready: boolean;
  view: "3d" | "2d" | null;
}
interface Station {
  arrived: boolean;
  fallback: boolean;
}

export interface PictureRequest {
  /** The city page, in a temporary folder. */
  page: string;
  /** The tours by their name in the page, with their number of stations. */
  tours: readonly { name: string; stations: number }[];
  width: number;
  height: number;
  format: "png" | "jpeg";
  /** JPEG quality (0 to 1). */
  quality?: number;
  /** The 2D map instead of the 3D city. */
  map: boolean;
  /** The window's language ("en" or "de"): the few words the city itself shows. */
  lang: string;
  /** Called before each station (for a line of progress). */
  progress?(done: number, total: number): void;
  /** Longest wait for the city to stand, and for each station. */
  cityTimeoutMs?: number;
  stationTimeoutMs?: number;
}

export interface Pictures {
  /** The view the city was drawn in. */
  view: "3d" | "2d";
  /** Per tour, per station: the picture, or null where the station did not arrive in time. */
  pictures: (Buffer | null)[][];
  /** Pictures of stations the window confirmed only after its own time limit: they may show less than the station. */
  uncertain: number;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The page's own errors, for a message that says why. */
function pageErrors(page: BrowserPage): string {
  const last = page.errors[page.errors.length - 1];
  return last ? `; the page said: ${last.split("\n")[0]}` : "";
}

/** Takes a picture of every station of the tours. Throws `BrowserError` when the city cannot be drawn at all. */
export async function takePictures(browser: Browser, request: PictureRequest): Promise<Pictures> {
  const page = await browser.newPage();
  try {
    // The size of a window the city is laid out for; the pictures are drawn at a size of their own.
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "light" }] });
    // A page in the background draws no frames in some browsers: this one counts as in front.
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
    const url = new URL(pathToFileURL(request.page).href);
    url.searchParams.set("lang", request.lang === "de" ? "de" : "en");
    if (request.map) url.searchParams.set("view", "2d");
    await page.send("Page.navigate", { url: url.href });

    const end = Date.now() + (request.cityTimeoutMs ?? 120_000);
    let ready: Ready = { ready: false, view: null };
    for (;;) {
      ready = (await page.evaluate<Ready | null>("globalThis.__codecivitasPictures ? globalThis.__codecivitasPictures.ready() : null").catch(() => null)) ?? { ready: false, view: null };
      if (ready.ready && ready.view !== null) break;
      if (Date.now() > end) throw new BrowserError(`the city did not stand within ${Math.round((request.cityTimeoutMs ?? 120_000) / 1000)} s${pageErrors(page)}`);
      await sleep(100);
    }

    const total = request.tours.reduce((n, t) => n + t.stations, 0);
    let done = 0;
    let uncertain = 0;
    const pictures: (Buffer | null)[][] = [];
    const type = request.format === "png" ? "image/png" : "image/jpeg";
    for (const tour of request.tours) {
      const list: (Buffer | null)[] = [];
      for (let i = 0; i < tour.stations; i++) {
        request.progress?.(done, total);
        let station: Station | null = null;
        // Once more where the window did not confirm the station, or confirmed it only after its own time limit.
        for (let attempt = 0; attempt < 2 && (!station?.arrived || station.fallback); attempt++) {
          station = await page.evaluate<Station>(`globalThis.__codecivitasPictures.station(${JSON.stringify(tour.name)}, ${i}, ${request.stationTimeoutMs ?? 20_000})`);
        }
        if (station?.arrived && station.fallback) uncertain++;
        let picture: Buffer | null = null;
        if (station?.arrived) {
          const data = await page.evaluate<string | null>(`globalThis.__codecivitasPictures.picture(${request.width}, ${request.height}, ${JSON.stringify(type)}, ${request.quality ?? 0.92})`);
          const base64 = data !== null ? /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data)?.[1] : undefined;
          if (base64 === undefined) throw new BrowserError(`the city could not be drawn as a picture${pageErrors(page)}`);
          picture = Buffer.from(base64, "base64");
        }
        list.push(picture);
        done++;
      }
      pictures.push(list);
    }
    return { view: ready.view!, pictures, uncertain };
  } finally {
    await page.close();
  }
}

/** Prints the page (`tourPrintPage`) as a PDF: A4 as the page asks, backgrounds, no head and foot lines of the browser. */
export async function printPdf(browser: Browser, html: string): Promise<Buffer> {
  const page = await browser.newPage();
  try {
    const tree = await page.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
    await page.send("Page.setDocumentContent", { frameId: tree.frameTree.frame.id, html });
    // The pictures are data URLs: decoded before the page is printed.
    await page.evaluate("Promise.all(Array.from(document.images, (img) => img.decode().catch(() => undefined))).then(() => document.images.length)");
    const options = { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false, transferMode: "ReturnAsStream" };
    const printed = await page
      .send<{ stream?: string; data?: string }>("Page.printToPDF", { ...options, generateTaggedPDF: true, generateDocumentOutline: true })
      // An older browser that does not know the outline or the tags.
      .catch(() => page.send<{ stream?: string; data?: string }>("Page.printToPDF", options));
    if (printed.data) return Buffer.from(printed.data, "base64");
    if (!printed.stream) throw new BrowserError("the browser printed nothing");
    const chunks: Buffer[] = [];
    for (;;) {
      const r = await page.send<{ data: string; eof: boolean; base64Encoded?: boolean }>("IO.read", { handle: printed.stream, size: 1 << 20 });
      chunks.push(Buffer.from(r.data, r.base64Encoded ? "base64" : "latin1"));
      if (r.eof) break;
    }
    await page.send("IO.close", { handle: printed.stream }).catch(() => {});
    return Buffer.concat(chunks);
  } finally {
    await page.close();
  }
}

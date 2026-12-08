// Pictures of tour stations from an exported city page, for `codecivitas tours markdown --pictures` and
// `codecivitas tours pdf`. The command opens the page (`codecivitas city export`'s template with a city of its own) in a
// browser without a window and calls this driver over the DevTools protocol: wait until the city stands, play one
// station of a tour, draw the city as it stands there (`CityRenderer.capture`: the city alone, without the panels of
// the window). Nothing of it runs unless the command calls it; a page a user opens is not changed by it.
//
// It reads the handles the window puts on `globalThis.__codecivitas` (`window.ts`), typed here, so a change of their
// shape breaks the build instead of the pictures.
import type { CityRenderer } from "../src/render/types.js";
import type { SwitchingRenderer } from "../src/render/switch-renderer.js";
import type { TourPlayback } from "../src/app/tour-player.js";
import type { ViewApp } from "../src/app/view-app.js";

/** The handles of the window that the driver uses. */
interface WindowHandles {
  app: ViewApp;
  view: SwitchingRenderer;
  tour: TourPlayback;
  /** The renderer that draws now: the 3D city or the 2D map. */
  readonly renderer: CityRenderer;
}

/** What `ready` says of the page. */
export interface PicturesReady {
  /** The city stands and the first flight is over: stations can be played. */
  ready: boolean;
  /** The view that draws: the 3D city, or the 2D map (asked for, or where the browser has no WebGL). */
  view: "3d" | "2d" | null;
}

/** What `station` says of a station it played. */
export interface PicturesStation {
  /** The window confirmed the station's scene: the camera has arrived and the arcs are there. */
  arrived: boolean;
  /** It confirmed it only after its own time limit: the picture may show less than the station. */
  fallback: boolean;
}

/** The driver, as `globalThis.__codecivitasPictures`. */
export interface CityPictures {
  ready(): PicturesReady;
  station(tour: string, index: number, timeoutMs: number): Promise<PicturesStation>;
  picture(width: number, height: number, type: "image/png" | "image/jpeg", quality: number): string | null;
}

const handles = (): WindowHandles | null => (globalThis as { __codecivitas?: WindowHandles }).__codecivitas ?? null;

/** The next frame, or a moment where the page draws none. */
const frame = () => new Promise<void>((done) => {
  requestAnimationFrame(() => done());
  setTimeout(done, 250);
});
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The tour the driver started last, by its name in the page. */
let playing: string | null = null;

const pictures: CityPictures = {
  ready() {
    const h = handles();
    if (!h) return { ready: false, view: null };
    const view = h.view.mode.mode;
    if (h.app.cityPackage?.stage !== "full") return { ready: false, view };
    // The first flight and the welcome are for a person: a step of the user ends the one, a dismissal the other.
    if (h.app.firstStart.phase !== "done" && h.app.firstStart.phase !== "idle") h.app.userInput();
    h.app.firstStart.dismissWelcome();
    return { ready: h.app.firstStart.phase === "done" || h.app.firstStart.phase === "idle", view };
  },

  async station(tour, index, timeoutMs) {
    const h = handles();
    if (!h) return { arrived: false, fallback: false };
    const end = performance.now() + timeoutMs;
    const last = h.tour.arrivals[h.tour.arrivals.length - 1];
    const info = h.tour.snapshot.tour;
    if (playing !== tour || !info || info.state === "ended") {
      // A start plays the first station; another one follows once the tour is there.
      playing = tour;
      h.app.sendTour({ type: "tour.control", action: "start", file: tour });
      if (index > 0) {
        while (h.tour.snapshot.tour?.state !== "playing") {
          if (performance.now() > end) return { arrived: false, fallback: false };
          await sleep(20);
        }
        h.app.sendTour({ type: "tour.control", action: "go", at: h.tour.snapshot.tour.index, index });
      }
    } else if (info.index !== index || info.state !== "playing") {
      h.app.sendTour({ type: "tour.control", action: "go", at: info.index, index });
    }
    for (;;) {
      const now = h.tour.arrivals[h.tour.arrivals.length - 1];
      const shown = h.tour.snapshot.tour;
      if (now && now !== last && now.index === index && shown?.index === index && now.id === shown.id && !h.renderer.flying) {
        // Paused, so the station stays while it is drawn: the tour would step on after its text.
        h.app.sendTour({ type: "tour.control", action: "pause", at: index });
        await frame();
        await frame();
        return { arrived: true, fallback: now.fallback };
      }
      if (performance.now() > end) return { arrived: false, fallback: false };
      await sleep(50);
    }
  },

  picture(width, height, type, quality) {
    const shot = handles()?.renderer.capture?.({ width, height, view: "current" });
    return shot ? shot.canvas.toDataURL(type, quality) : null;
  },
};

Object.assign(globalThis, { __codecivitasPictures: pictures });

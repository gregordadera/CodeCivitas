/**
 * CityBridge: the bridge of a city exported as one page (`codecivitas city export`). It is the bridge of the online
 * demo (`demo.ts`), answering from the files made of the page's data block (`city-file.ts`), with two differences:
 * the page carries no source text, so the code panel says so instead of showing a file, and its words speak of this
 * page, not of the demo.
 *
 * No DOM, tested in Node.
 */

import type { ViewMessage } from "@codecivitas/core";
import { messages } from "../i18n/i18n.js";
import { DemoBridge, type DemoBridgeOptions } from "./demo.js";
import type { HostLimits, HostTopic } from "./types.js";

const m = messages("city.bridge", {
  agent: {
    en: "Not in this page: no AI assistant is connected here. Installed, CodeCivitas lets your assistant see and steer the same city.",
    de: "Nicht auf dieser Seite: Hier ist kein KI-Assistent verbunden. Installiert lässt CodeCivitas deinen Assistenten dieselbe Stadt sehen und steuern.",
  },
  save: {
    en: "Not in this page: nothing is saved here. Installed, CodeCivitas keeps what you mark, and your tours, for each solution.",
    de: "Nicht auf dieser Seite: Hier wird nichts gespeichert. Installiert merkt sich CodeCivitas je Solution, was du markierst, und deine Touren.",
  },
  analyse: {
    en: "Not in this page: nothing is analysed here. The city was exported from an analysis made beforehand.",
    de: "Nicht auf dieser Seite: Hier wird nichts analysiert. Die Stadt wurde aus einer vorher gemachten Analyse exportiert.",
  },
  noSource: {
    en: "This page carries the city without its source code, so there is no code to show here. Open the solution in CodeCivitas to read it.",
    de: "Diese Seite trägt die Stadt ohne ihren Quelltext, darum gibt es hier keinen Code zu sehen. Öffne die Solution in CodeCivitas, um ihn zu lesen.",
  },
});

/** The words of the code panel when it asks for the source text in an exported city. */
export const noSourceText = (): string => m("noSource");

export class CityBridge extends DemoBridge {
  override readonly limits: HostLimits = { lacks: new Set<HostTopic>(["agent", "save", "analyse"]), note: (topic) => m(topic) };

  constructor(options: DemoBridgeOptions) {
    super(options);
  }

  override send(message: ViewMessage): void {
    if (message.type === "source.request") {
      // No source text: the window shows the words of a `no-source` error as they are.
      return this.emit({ type: "error", requestId: message.requestId, code: "no-source", message: m("noSource") });
    }
    super.send(message);
  }
}

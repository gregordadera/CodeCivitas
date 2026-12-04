/**
 * The tours CodeCivitas makes itself are made after the symbol index of a new model, not in the
 * turn that shows the city (over a large model their making held the main thread 45 ms, twice).
 */
import { describe, expect, it } from "vitest";
import type { ServerMessage, Tour } from "@codecivitas/core";
import { TourPlayer } from "../src/tours.js";

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("the built-in tours of a new model", () => {
  it("are made once its index is built, also when the coverage asks before", async () => {
    let built: () => void = () => {};
    const warming = new Promise<void>((resolve) => (built = resolve));
    let made = 0;
    const published: ServerMessage[] = [];
    const player = new TourPlayer({
      hub: { modelStore: {}, publish: (m: ServerMessage) => published.push(m) } as never,
      solutionDir: () => null,
      report: () => "",
      windowStarting: async () => {},
      agent: () => null,
      whenIndexed: () => warming,
      builtinTours: () => [
        {
          name: "builtin:x",
          make: () => {
            made++;
            return { title: "X", stations: [{}], level: "brief", lang: "en", origin: "agent" } as unknown as Tour;
          },
        },
      ],
    });
    player.builtinsChanged();
    await nextTurn();
    await nextTurn();
    expect(made).toBe(0);
    expect(published).toEqual([]);
    built();
    await warming;
    await nextTurn();
    expect(made).toBe(1);
    expect(published).toEqual([expect.objectContaining({ type: "tours", builtins: [expect.objectContaining({ name: "builtin:x", stations: 1 })] })]);
    player.close();
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { linkChange, LIVE_DELAY_MS, liveSayer, type LinkState } from "../src/ui/live-say.js";
import { readWindowSource } from "./window-source.js";

/** A clock that runs what was scheduled when asked. */
function fakeClock() {
  let next = 1;
  const due = new Map<number, { f: () => void; ms: number }>();
  return {
    schedule: (f: () => void, ms: number) => {
      due.set(next, { f, ms });
      return next++;
    },
    cancel: (t: unknown) => due.delete(t as number),
    run: () => {
      for (const [k, { f }] of [...due]) {
        due.delete(k);
        f();
      }
    },
    delays: () => [...due.values()].map((d) => d.ms),
  };
}

describe("saying in a live region", () => {
  it("empties the region first and gives it the text a moment later", () => {
    const region = { textContent: "before" as string | null };
    const clock = fakeClock();
    const say = liveSayer(region, clock.schedule, clock.cancel);
    say("Saved.");
    expect(region.textContent).toBe("");
    expect(clock.delays()).toEqual([LIVE_DELAY_MS]);
    clock.run();
    expect(region.textContent).toBe("Saved.");
  });

  it("says the same sentence again as a change, and the last of two quick ones only", () => {
    const region = { textContent: "" as string | null };
    const clock = fakeClock();
    const say = liveSayer(region, clock.schedule, clock.cancel);
    say("Saved.");
    clock.run();
    say("Saved.");
    expect(region.textContent).toBe("");
    clock.run();
    expect(region.textContent).toBe("Saved.");
    say("One");
    say("Two");
    expect(clock.delays()).toHaveLength(1);
    clock.run();
    expect(region.textContent).toBe("Two");
  });
});

describe("what is said when the connection changes", () => {
  const walk = (steps: boolean[]) => {
    let state: LinkState = "never";
    return steps.map((connected) => {
      const change = linkChange(state, connected);
      state = change.state;
      return change.say;
    });
  };

  it("says nothing for the first connection and for attempts that fail before it", () => {
    expect(walk([false, false, true])).toEqual([null, null, null]);
  });

  it("says a break once, however many attempts fail, and when it is back", () => {
    expect(walk([true, false, false, false, true, false, true])).toEqual([null, "lost", null, null, "back", "lost", "back"]);
  });

  it("is in the page from the start, hidden only to the eye, and the dot has a sign that is not only a colour", () => {
    const html = readFileSync(new URL("../window/index.html", import.meta.url), "utf8");
    expect(html).toContain('<div id="link-say" class="sr-only" role="status" aria-live="polite"></div>');
    expect(html).toMatch(/#data\[data-link="lost"\] \.dot \{[^}]*border:[^}]*linear-gradient/);
    const windowTs = readWindowSource();
    expect(windowTs).toContain('dataBox.dataset.link = app.connected ? "on" : "lost"');
    expect(windowTs).toContain('liveSayer($("link-say"))');
  });
});

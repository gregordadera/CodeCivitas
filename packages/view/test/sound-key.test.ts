// The key V of the window: one key for the sound of whatever runs, the first flight, a tour, the guide.
import { describe, expect, it } from "vitest";
import { isSoundKey, soundOwner } from "../src/app/sound-key.js";

const key = (k: string, mods: { ctrl?: boolean; meta?: boolean; alt?: boolean } = {}) => ({ key: k, ctrlKey: mods.ctrl ?? false, metaKey: mods.meta ?? false, altKey: mods.alt ?? false });
const off = { running: true, on: false };
const on = { running: true, on: true };
const idle = { running: false, on: false };

describe("the key V", () => {
  it("is v or V (Shift), never with Ctrl, Alt or the system key", () => {
    expect(isSoundKey(key("v"))).toBe(true);
    expect(isSoundKey(key("V"))).toBe(true);
    expect(isSoundKey(key("v", { ctrl: true }))).toBe(false); // Ctrl+V pastes
    expect(isSoundKey(key("v", { meta: true }))).toBe(false);
    expect(isSoundKey(key("v", { alt: true }))).toBe(false);
    expect(isSoundKey(key("b"))).toBe(false);
  });

  it("switches nothing when nothing with sound runs", () => {
    expect(soundOwner({})).toBeNull();
    expect(soundOwner({ flight: idle, guide: idle, tour: idle })).toBeNull();
  });

  it("switches the one thing that runs: the flight, the guide or a tour", () => {
    expect(soundOwner({ flight: off, guide: idle, tour: idle })).toBe("flight");
    expect(soundOwner({ flight: idle, guide: off, tour: idle })).toBe("guide");
    expect(soundOwner({ flight: idle, guide: idle, tour: off })).toBe("tour");
    // A source the window did not connect counts as not running.
    expect(soundOwner({ tour: off })).toBe("tour");
  });

  it("quiets the voice that is heard first, wherever it is", () => {
    expect(soundOwner({ guide: off, tour: on })).toBe("tour");
    expect(soundOwner({ flight: off, tour: on })).toBe("tour");
    expect(soundOwner({ flight: on, guide: on })).toBe("flight");
  });

  it("else switches on the one in front: the flight, then the guide, then a tour", () => {
    expect(soundOwner({ flight: off, guide: off, tour: off })).toBe("flight");
    expect(soundOwner({ guide: off, tour: off })).toBe("guide");
  });
});

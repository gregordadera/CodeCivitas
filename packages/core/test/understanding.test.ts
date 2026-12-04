import { describe, expect, it } from "vitest";
import { typeFingerprint, understandingOf } from "../src/understanding.js";

const v = (hash: string, version = 2) => ({ hash, version });

describe("understanding", () => {
  it("holds only for the very same fingerprint of the same version", () => {
    expect(understandingOf(v("aaaaaaaaaaaaaaaa"), v("aaaaaaaaaaaaaaaa"))).toEqual({ state: "understood" });
    expect(understandingOf(v("aaaaaaaaaaaaaaaa"), v("bbbbbbbbbbbbbbbb"))).toEqual({ state: "changed" });
  });

  it("never claims unchanged where nothing can be compared", () => {
    expect(understandingOf(null, v("aaaaaaaaaaaaaaaa"))).toEqual({ state: "unchecked", why: "no-hash-then" });
    expect(understandingOf(null, null)).toEqual({ state: "unchecked", why: "no-hash-then" });
    expect(understandingOf(v("aaaaaaaaaaaaaaaa"), null)).toEqual({ state: "unchecked", why: "no-hash-now" });
    // Another version is not "changed", even when the hashes differ, nor "understood" when they happen to agree.
    expect(understandingOf(v("aaaaaaaaaaaaaaaa", 1), v("bbbbbbbbbbbbbbbb", 2))).toEqual({ state: "unchecked", why: "version" });
    expect(understandingOf(v("aaaaaaaaaaaaaaaa", 1), v("aaaaaaaaaaaaaaaa", 2))).toEqual({ state: "unchecked", why: "version" });
  });

  it("reads a fingerprint only from a model that says its version and a well-formed hash", () => {
    const model = { analyses: { fingerprints: { version: 2 } } };
    expect(typeFingerprint(model, { hash: "0123456789abcdef" })).toEqual({ hash: "0123456789abcdef", version: 2 });
    expect(typeFingerprint(model, { hash: "NOT A HASH" })).toBeNull();
    expect(typeFingerprint(model, {})).toBeNull();
    expect(typeFingerprint(model, undefined)).toBeNull();
    expect(typeFingerprint({ analyses: {} }, { hash: "0123456789abcdef" })).toBeNull();
    expect(typeFingerprint({}, { hash: "0123456789abcdef" })).toBeNull();
  });
});

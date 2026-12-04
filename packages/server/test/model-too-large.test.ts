/**
 * Large solutions: a model file longer than the longest string V8 holds (2^29 - 24
 * characters, about 537 MB of text) was refused; now every model is read from its bytes, in pieces beyond
 * 64 MB (`modelJsonOf`), so such a file loads. `model-too-large` stays for the real limits: the memory of the thread
 * (`checkModelHeap`, with an estimate of what the model needs) and a file larger than Node.js reads at once (2 GiB).
 * Under an agent (way 1) the status stays this error and does not ask for the same export again (`open`).
 */
import { constants } from "node:buffer";
import { describe, expect, it } from "vitest";
import { JSON_WHOLE_BYTES } from "../src/model-text.js";
import {
  checkModelHeap,
  MODEL_HEAP_PER_BYTE,
  MODEL_TOO_LARGE,
  modelOfBytes,
  modelTooLargeText,
  StoreError,
  unreadableModel,
} from "../src/store.js";

const HEAD = '{"schema":"codecivitas.model/0.1","source":{"provider":"test","solution":"x.sln"},"projects":[],"types":[{"id":"t:A","name":"A"}],';
const TAIL = '"edges":[]}';

/** A small model with `pad` bytes of space between two of its members, so the file is as long as wanted. */
function padded(pad: number, tail = TAIL): Buffer {
  const head = Buffer.from(HEAD);
  const end = Buffer.from(tail);
  const bytes = Buffer.alloc(head.length + pad + end.length, 0x20);
  head.copy(bytes, 0);
  end.copy(bytes, head.length + pad);
  return bytes;
}

function errorOf(f: () => unknown): unknown {
  try {
    f();
  } catch (e) {
    return e;
  }
  return null;
}

describe("a model file longer than one JSON text", () => {
  it("is read from its bytes, without a string of its length", () => {
    const bytes = padded(constants.MAX_STRING_LENGTH + 1);
    expect(() => bytes.toString("utf8")).toThrow();
    const model = modelOfBytes(bytes);
    expect(model.types.map((t) => t.id)).toEqual(["t:A"]);
    expect(model.edges).toEqual([]);
  }, 60_000);

  it("beyond 64 MB tells the line where its JSON broke, as a small file does", () => {
    const bytes = padded(JSON_WHOLE_BYTES + 10, '\n\n"edges":[1,}');
    const error = errorOf(() => modelOfBytes(bytes));
    expect(error).toBeInstanceOf(StoreError);
    expect((error as StoreError).code).toBe("unreadable-model");
    expect((error as StoreError).message).toMatch(/^The model file is not valid JSON at line 3, column \d+$/);
    const early = errorOf(() => modelOfBytes(padded(JSON_WHOLE_BYTES + 10, '"edges":[')));
    expect((early as StoreError).message).toBe("The model file is not valid JSON (it ends early: still being written?)");
  }, 60_000);
});

describe("a model file too large for this process", () => {
  it("is refused before it is read when the thread lacks the memory, with the estimate and the ways out", () => {
    const error = errorOf(() => checkModelHeap(1_000_000_000, { limit: 1_500_000_000, used: 200_000_000 }));
    expect(error).toBeInstanceOf(StoreError);
    expect((error as StoreError).code).toBe("model-too-large");
    const text = (error as StoreError).message;
    expect(text.startsWith(MODEL_TOO_LARGE)).toBe(true);
    expect(text).toContain(`1000 MB; reading it needs about ${Math.round(1000 * MODEL_HEAP_PER_BYTE)} MB of memory, this process has 1300 MB left of its 1500 MB`);
    expect(text).toContain("memberEdges");
    expect(text).toContain(".slnf");
    // Enough for the limit as it is plus what is missing (1500 + 1500 - 1300 MB), in whole gigabytes.
    expect(text).toContain("--max-old-space-size=2048");
    expect(() => checkModelHeap(100_000_000, { limit: 1_500_000_000, used: 200_000_000 })).not.toThrow();
  });

  it("names a file larger than Node.js reads at once", () => {
    const e = Object.assign(new RangeError("File size (3000000000) is greater than 2 GiB"), { code: "ERR_FS_FILE_TOO_LARGE" });
    const error = unreadableModel(e, 3_000_000_000);
    expect(error.code).toBe("model-too-large");
    expect(error.message).toContain("3000 MB; Node.js reads at most 2 GB from one file");
    expect(modelTooLargeText(588_013_595, "file")).toContain("588 MB");
  });
});

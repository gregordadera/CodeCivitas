import { describe, expect, it, vi } from "vitest";
import { requestQuestionAnnotation } from "../src/app/browser-annotation.js";

const target = {} as Element;

function documentWith(request?: (target: Element, options: { initialComment: string; metadata: { selection: string } }) => { accepted: boolean }): Document {
  return (request ? { oai: { annotation: { request } } } : {}) as Document;
}

describe("browser annotation question draft", () => {
  it("opens an editable annotation with the current selection", () => {
    const request = vi.fn(() => ({ accepted: true }));
    const question = "In CodeCivitas I selected the type Shop.InvoiceService. ";
    expect(requestQuestionAnnotation(documentWith(request), target, question)).toBe(true);
    expect(request).toHaveBeenCalledWith(target, { initialComment: question, metadata: { selection: question.trim() } });
  });

  it.each([
    ["missing", documentWith()],
    ["disabled or busy", documentWith(() => ({ accepted: false }))],
    ["rejected target", documentWith(() => { throw new Error("target"); })],
  ])("lets the caller show its question dialog when annotation is %s", (_case, doc) => {
    expect(requestQuestionAnnotation(doc, target, "current selection")).toBe(false);
  });

  it("declines an overlong multi-selection instead of shortening it", () => {
    const request = vi.fn(() => ({ accepted: true }));
    const question = "x".repeat(241);
    expect(requestQuestionAnnotation(documentWith(request), target, question)).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
});

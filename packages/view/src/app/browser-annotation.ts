/**
 * The ChatGPT desktop browser installs the annotation API on eligible top-level pages.
 */

const INITIAL_COMMENT_MAX = 240;

interface AnnotationRequestResult {
  accepted: boolean;
}

interface AnnotationRequestOptions {
  initialComment: string;
  metadata: { selection: string };
}

interface BrowserAnnotationApi {
  request(target: Element, options: AnnotationRequestOptions): AnnotationRequestResult;
}

type AnnotationDocument = Document & {
  oai?: { annotation?: Partial<BrowserAnnotationApi> };
};

/** Requests an editable annotation draft without sending it or truncating the question. */
export function requestQuestionAnnotation(doc: Document, target: Element, question: string): boolean {
  const annotation = (doc as AnnotationDocument).oai?.annotation;
  if (question.length > INITIAL_COMMENT_MAX || typeof annotation?.request !== "function") return false;
  try {
    return annotation.request(target, { initialComment: question, metadata: { selection: question.trim() } }).accepted;
  } catch {
    return false;
  }
}

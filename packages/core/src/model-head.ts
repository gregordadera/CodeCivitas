/**
 * The head of a model file: `schema` and the scalar fields of `source` (revision, parts, refactorLimit, buildInputs,
 * mappingVersion, ...), read from the start of the text in pieces without parsing the file. A provider uses it
 * after a restart to ask whether the file is still current (`unlessRevision`) without reading a file of a large
 * solution (hundreds of MB) whole.
 *
 * The reader scans the JSON text character by character and keeps only what it needs: values it does not want
 * (`source.files`, which lists every source file, or any other array or object) are stepped over without being kept.
 * It stops when `source` ends. Anything that is no JSON object with an object `source` yields null; so does a head
 * longer than `MODEL_HEAD_CHARS_MAX` (the provider then simply does not skip). Pure: no file access (`provider-aicb`
 * feeds it).
 */

/** The head of a model file as far as a reader of it needs. */
export interface ModelHead {
  schema?: string;
  source: {
    provider?: string;
    providerVersion?: string;
    solution?: string;
    /** The solution filter the analysis was made through (AICB 0.5.530.219). */
    filter?: string;
    revision?: string;
    analyzedAt?: string;
    parts?: string[];
    refactorLimit?: number;
    buildInputs?: string;
    /** The version of the provider's mapping rules (`ModelSource.mappingVersion`). */
    mappingVersion?: number;
  };
}

/** Characters a head may take before the reader gives up: `source.files` of AICB itself is about 0.34 MB. */
export const MODEL_HEAD_CHARS_MAX = 16 * 1024 * 1024;
/** The longest value the reader keeps (a string or the list of parts). */
const KEPT_CHARS_MAX = 64 * 1024;

const SOURCE_STRINGS = ["provider", "providerVersion", "solution", "filter", "revision", "analyzedAt", "buildInputs"] as const;

type Where = "root" | "source";

/**
 * Reads the head from pieces of the text (`write`), in order. `done` turns true once `source` ended or the text cannot
 * be a model; `head()` is the result then (null when it is none).
 */
export class ModelHeadReader {
  private state: "start" | "key" | "keyText" | "colon" | "value" | "scalar" | "string" | "nested" | "afterValue" | "end" = "start";
  private where: Where = "root";
  private key = "";
  private keyText = "";
  private escape = false;
  /** Inside a value being read: the text kept (null: skipped), the depth of brackets, inside a string. */
  private kept: string | null = null;
  private depth = 0;
  private inString = false;
  private chars = 0;
  private result: ModelHead | null = null;
  private schema: string | undefined;
  private readonly source: ModelHead["source"] = {};
  private sawSource = false;
  done = false;

  write(piece: string): boolean {
    for (let i = 0; i < piece.length && !this.done; i++) this.step(piece.charCodeAt(i), piece[i]!);
    this.chars += piece.length;
    if (!this.done && this.chars > MODEL_HEAD_CHARS_MAX) this.fail();
    return this.done;
  }

  /** The head once `done`; null when the text is no model with a `source` object (or ended early). */
  head(): ModelHead | null {
    return this.done ? this.result : null;
  }

  /** The text ended: a head not complete by now is none. */
  end(): ModelHead | null {
    if (!this.done) this.fail();
    return this.result;
  }

  private fail(): void {
    this.done = true;
    this.result = null;
  }

  private finish(): void {
    this.done = true;
    this.result = this.sawSource ? { ...(this.schema !== undefined ? { schema: this.schema } : {}), source: this.source } : null;
  }

  private step(code: number, ch: string): void {
    const ws = code === 0x20 || code === 0x0a || code === 0x0d || code === 0x09 || code === 0xfeff;
    switch (this.state) {
      case "start":
        if (ws) return;
        if (ch === "{") this.state = "key";
        else this.fail();
        return;
      case "key":
        if (ws) return;
        if (ch === '"') {
          this.state = "keyText";
          this.keyText = '"';
          this.escape = false;
        } else if (ch === "}") this.closeObject();
        else this.fail();
        return;
      case "keyText":
        this.keyText += ch;
        if (this.keyText.length > KEPT_CHARS_MAX) return this.fail();
        if (this.escape) this.escape = false;
        else if (ch === "\\") this.escape = true;
        else if (ch === '"') {
          try {
            this.key = JSON.parse(this.keyText) as string;
          } catch {
            return this.fail();
          }
          this.state = "colon";
        }
        return;
      case "colon":
        if (ws) return;
        if (ch === ":") this.state = "value";
        else this.fail();
        return;
      case "value":
        if (ws) return;
        if (this.where === "root" && this.key === "source") {
          if (ch !== "{") return this.fail();
          this.where = "source";
          this.sawSource = true;
          this.state = "key";
          return;
        }
        this.kept = this.wanted() ? ch : null;
        if (ch === '"') {
          this.state = "string";
          this.escape = false;
        } else if (ch === "{" || ch === "[") {
          this.state = "nested";
          this.depth = 1;
          this.inString = false;
          this.escape = false;
        } else this.state = "scalar";
        return;
      case "string":
        this.keep(ch);
        if (this.escape) this.escape = false;
        else if (ch === "\\") this.escape = true;
        else if (ch === '"') this.valueEnded();
        return;
      case "scalar":
        if (ws || ch === "," || ch === "}") {
          this.valueEnded();
          this.step(code, ch);
          return;
        }
        this.keep(ch);
        return;
      case "nested":
        this.keep(ch);
        if (this.inString) {
          if (this.escape) this.escape = false;
          else if (ch === "\\") this.escape = true;
          else if (ch === '"') this.inString = false;
        } else if (ch === '"') this.inString = true;
        else if (ch === "{" || ch === "[") this.depth++;
        else if (ch === "}" || ch === "]") {
          this.depth--;
          if (this.depth === 0) this.valueEnded();
        }
        return;
      case "afterValue":
        if (ws) return;
        if (ch === ",") this.state = "key";
        else if (ch === "}") this.closeObject();
        else this.fail();
        return;
      case "end":
        return;
    }
  }

  /** Whether the value of the current key is kept. */
  private wanted(): boolean {
    if (this.where === "root") return this.key === "schema";
    return (SOURCE_STRINGS as readonly string[]).includes(this.key) || this.key === "parts" || this.key === "refactorLimit" || this.key === "mappingVersion";
  }

  private keep(ch: string): void {
    if (this.kept === null) return;
    this.kept += ch;
    // A value this long is none the head needs: it is stepped over instead.
    if (this.kept.length > KEPT_CHARS_MAX) this.kept = null;
  }

  private valueEnded(): void {
    this.state = "afterValue";
    const text = this.kept;
    this.kept = null;
    if (text === null) return;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return;
    }
    if (this.where === "root") {
      if (this.key === "schema" && typeof value === "string") this.schema = value;
      return;
    }
    if ((SOURCE_STRINGS as readonly string[]).includes(this.key)) {
      if (typeof value === "string" && value !== "") this.source[this.key as (typeof SOURCE_STRINGS)[number]] = value;
    } else if (this.key === "parts") {
      if (Array.isArray(value) && value.every((p) => typeof p === "string" && p !== "")) this.source.parts = value as string[];
    } else if (this.key === "refactorLimit") {
      if (typeof value === "number" && Number.isInteger(value) && value >= 0) this.source.refactorLimit = value;
    } else if (this.key === "mappingVersion") {
      if (typeof value === "number" && Number.isInteger(value) && value >= 1) this.source.mappingVersion = value;
    }
  }

  private closeObject(): void {
    if (this.where === "source") {
      this.finish();
      return;
    }
    // The root ended without a source object.
    this.finish();
  }
}

/** The head of a model text (or of its start); null when it is none or the start does not reach the end of `source`. */
export function readModelHead(text: string): ModelHead | null {
  const r = new ModelHeadReader();
  r.write(text);
  return r.end();
}

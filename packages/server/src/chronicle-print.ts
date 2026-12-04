/**
 * The print of a model (`core/chronicle.ts`, the city chronicle) as the server keeps it in the home directory: JSON,
 * gzipped, named by a hash of its content. Used by the main thread and by the model worker's thread, so it imports
 * nothing of the server.
 *
 * Read back it is foreign data (anyone who can write the home directory can change it): the size is bounded before and
 * after unpacking, and `checkPrint` checks every field before the print is rebuilt into a model.
 */

import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { checkPrint, type ModelPrint } from "@codecivitas/core";

/**
 * A print file larger than this is not read (and not written): at L (100,000 types, 534,000 members) a print is about
 * 19 MB of JSON and 4.8 MB on disk, so this leaves room for solutions several times that size.
 */
export const PRINT_FILE_MAX = 64 * 1024 * 1024;
/** At most this much JSON is unpacked from a print file (a small file can unpack to a great deal). */
export const PRINT_JSON_MAX = 512 * 1024 * 1024;

export interface EncodedPrint {
  /** The gzipped JSON. */
  bytes: Uint8Array;
  /** sha256 of the JSON, 16 hex digits: the same print gives the same name. */
  hash: string;
}

const hashOf = (json: string) => createHash("sha256").update(json).digest("hex").slice(0, 16);

/** Packs a print (synchronously: the model worker's thread, or a small print). */
export function encodePrint(print: ModelPrint): EncodedPrint {
  const json = JSON.stringify(print);
  return { bytes: new Uint8Array(gzipSync(json, { level: 6 })), hash: hashOf(json) };
}

/** Unpacks and checks a print; null when it is too large (packed, or unpacked beyond `max`), broken or not a print. */
export function decodePrint(bytes: Uint8Array, max: number = PRINT_JSON_MAX): ModelPrint | null {
  if (bytes.byteLength > PRINT_FILE_MAX) return null;
  try {
    return checkPrint(JSON.parse(gunzipSync(bytes, { maxOutputLength: max }).toString("utf8")));
  } catch {
    return null;
  }
}

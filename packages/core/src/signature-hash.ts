/** Base64url digits of `signatureHash`. */
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * A short hash of a member signature: 24 bits of FNV-1a in four base64url characters. The print of the chronicle keeps
 * members as these hashes (`chronicle.ts`), and a view finds a member of such a comparison by hashing its signature.
 */
export function signatureHash(sig: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < sig.length; i++) {
    h ^= sig.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h = (h ^ (h >>> 24)) & 0xffffff;
  return B64[(h >>> 18) & 63]! + B64[(h >>> 12) & 63]! + B64[(h >>> 6) & 63]! + B64[h & 63]!;
}

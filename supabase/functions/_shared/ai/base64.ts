/**
 * Base64 for bytes the AI functions hold in memory (spec #250, tickets
 * #382 and #414): an uploaded image read back from private storage travels
 * to the model as a data URL, and the builder's document and image reads
 * needed the same conversion. Split out of `builder/documents.ts` (ticket
 * #414) so the builder and the GM assistant share one copy rather than two.
 *
 * Built in chunks so a multi-megabyte image never goes through one giant
 * string spread: the Edge Runtime and Node both offer `btoa` over Latin-1
 * strings, so each chunk converts byte by byte.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

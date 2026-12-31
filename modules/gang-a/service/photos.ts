/** Photos on disk, by the digest of their bytes. They are pictures of pupils' sheets: this account only, no address. */
import { createHash } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const DIGEST = /^[0-9a-f]{64}$/;
/** The same place that `keep_photo` writes into the store. */
export const photoPath = (dir: string, digest: string): string => join(dir, digest.slice(0, 2), digest);

/** By its first bytes; what a header or a name says about a file is only a claim. Null: no picture that is known here. */
export function pictureType(b: Uint8Array): string | null {
  const at = (from: number, to: number): string => Buffer.from(b.subarray(from, to)).toString("latin1"), box = at(4, 8) === "ftyp" ? at(8, 12) : "";
  if (at(0, 3) === "\xff\xd8\xff") return "image/jpeg";
  if (at(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (at(0, 4) === "RIFF" && at(8, 12) === "WEBP") return "image/webp";
  if (at(0, 4) === "GIF8") return "image/gif";
  return box === "avif" ? "image/avif" : /^(heic|heix|mif1)$/.test(box) ? "image/heic" : null;
}
export function keepPhoto(dir: string, digest: string, bytes: Buffer): "kept" | "input_invalid" {
  if (!DIGEST.test(digest) || createHash("sha256").update(bytes).digest("hex") !== digest || pictureType(bytes) === null) return "input_invalid";
  const path = photoPath(dir, digest);
  if (existsSync(path)) return "kept";
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(`${path}.next`, bytes, { mode: 0o600, flush: true });
  renameSync(`${path}.next`, path);
  // The name too, before he hears that it is kept.
  const at = openSync(dirname(path), "r");
  try { fsyncSync(at); } finally { closeSync(at); }
  return "kept";
}
/** A photo of his, back to a page of his. Null: nobody took it. */
export const photoOf = (dir: string, digest: string): Buffer | null => (DIGEST.test(digest) && existsSync(photoPath(dir, digest)) ? readFileSync(photoPath(dir, digest)) : null);

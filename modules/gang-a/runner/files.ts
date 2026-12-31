/** Directories for `edu-ops`, one for each attempt, and the files he approved, by digest. */
import { chmodSync, closeSync, constants, fchmodSync, fchownSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { dirname, join } from "node:path";

/** An approved file is kept this long after it was made: a print may ask for its rest. */
const KEEP_MS = 30 * 86_400_000;
const digestOfBytes = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
/** Reads only a regular file without following symlinks; `O_NONBLOCK` stops a FIFO from hanging the open. */
function readRegular(path: string): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new Error("not a regular file");
    return readFileSync(fd);
  } finally { closeSync(fd); }
}
const isRegular = (path: string): boolean => { try { return lstatSync(path).isFile(); } catch { return false; } };
export const digestOf = (path: string): string => digestOfBytes(readRegular(path));
export const digestOfText = (text: string): string => createHash("sha256").update(text).digest("hex");

export class Files {
  #n = 0;
  readonly #started = Date.now().toString(36);
  constructor(readonly plans: string, readonly kept: string, readonly worker?: { uid: number; gid: number }) {
    mkdirSync(kept, { recursive: true, mode: 0o700 });
    mkdirSync(plans, { recursive: true, mode: 0o711 });
    // Below /tmp somebody else could have made it first.
    const s = lstatSync(plans), k = lstatSync(kept);
    if (!s.isDirectory() || s.uid !== process.getuid!()) throw new Error("plans: this directory is not ours");
    if (!k.isDirectory() || k.uid !== process.getuid!()) throw new Error("kept: this directory is not ours");
    chmodSync(plans, 0o711);
    if (worker) for (let d = dirname(plans); d !== "/"; d = dirname(d)) if (!(statSync(d).mode & 0o001)) throw new Error("plans: the worker of edu-ops cannot come in");
  }
  #give(path: string): void { if (this.worker) { const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); try { fchownSync(fd, this.worker.uid, this.worker.gid); } finally { closeSync(fd); } } }
  /** Writes to a fresh name with `O_CREAT|O_EXCL|O_NOFOLLOW`, sets mode (and owner) on the open fd, then renames. */
  #writeAtomic(path: string, data: string | Uint8Array, give: boolean): void {
    const tmp = `${path}.${randomBytes(8).toString("hex")}.next`, buf = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    let closed = false;
    try {
      for (let off = 0; off < buf.byteLength;) off += writeSync(fd, buf, off, buf.byteLength - off);
      fchmodSync(fd, 0o600);
      if (give && this.worker) fchownSync(fd, this.worker.uid, this.worker.gid);
      const kept = fstatSync(fd);
      renameSync(tmp, path);
      const placed = lstatSync(path);
      if (kept.dev !== placed.dev || kept.ino !== placed.ino) throw new Error("target replaced during write");
      closeSync(fd); closed = true;
    } catch (e) {
      if (!closed) closeSync(fd);
      rmSync(tmp, { force: true });
      throw e;
    }
  }
  /** New and empty; `of` is the effect or the view it is for. */
  dir(of: string): string {
    const d = join(this.plans, `${of}.${this.#started}-${++this.#n}`);
    mkdirSync(d, { mode: 0o700 });
    this.#give(d);
    return d;
  }
  write(path: string, text: string): void { this.#writeAtomic(path, text, true); }
  read(path: string): string { return readRegular(path).toString("utf8"); }
  /** Puts the approved file there. No, when it is gone, no regular file, or no longer the same. */
  place(sha256: string, to: string): boolean {
    if (!/^[0-9a-f]{64}$/.test(sha256)) return false;
    let bytes: Buffer;
    try { bytes = readRegular(join(this.kept, sha256)); } catch { return false; }
    if (digestOfBytes(bytes) !== sha256) return false;
    this.#writeAtomic(to, bytes, true);
    // Compared where it will be read, not where it came from.
    try { return digestOf(to) === sha256; } catch { return false; }
  }
  /** Keeps a rendered file, so that what he approves is still there when its turn comes. */
  keep(path: string): string {
    const bytes = readRegular(path), sha = digestOfBytes(bytes), to = join(this.kept, sha);
    if (!isRegular(to)) this.#writeAtomic(to, bytes, false);
    return sha;
  }
  has(sha256: string): boolean { return /^[0-9a-f]{64}$/.test(sha256) && isRegular(join(this.kept, sha256)); }
  path(sha256: string): string { return join(this.kept, sha256); }
  remove(dir: string): void { if (dirname(dir) === this.plans) rmSync(dir, { recursive: true, force: true }); }
  /** All directories of an effect. */
  drop(of: string): void { for (const d of this.#dirs()) if (d.slice(0, d.lastIndexOf(".")) === of) this.remove(join(this.plans, d)); }
  /** What earlier runs left behind: directories of nothing that is still open, and approved files that are old. */
  sweep(open: (of: string) => boolean, now: number): void {
    for (const d of this.#dirs()) if (!open(d.slice(0, d.lastIndexOf(".")))) this.remove(join(this.plans, d));
    for (const f of readdirSync(this.kept)) if (now - lstatSync(join(this.kept, f)).mtimeMs > KEEP_MS) rmSync(join(this.kept, f), { force: true });
  }
  #dirs(): string[] { return readdirSync(this.plans).filter((d) => d.includes(".")); }
}

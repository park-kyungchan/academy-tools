/**
 * Where this command may read and write. The copy reads and writes real records, and beside them on the same host lie the live ones: a
 * path is therefore looked at by its name and through its links, before anything is opened.
 */
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, writeSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export class CopyRefusal extends Error { constructor(readonly code: string, readonly detail = "") { super(`${code}${detail ? `: ${detail}` : ""}`); } }

/**
 * Stores, files and settings of running programs. Opening a WAL file there, even to read, leaves files beside it. The place of the
 * installation, `/var/lib/gang-a/install`, is not among them: its copies and the new store lie there.
 */
export const LIVE = ["/var/lib/ontology-platform", "/var/lib/academy-read", "/var/lib/gang-a/service", "/var/lib/gang-a/runner", "/etc", "/opt"] as const;
const REPOSITORY = resolve(import.meta.dir, "../../..");

/** The real path, also of what is not there yet. A link to nowhere is refused, for what is made through it would lie elsewhere. */
export function really(path: string): string {
  const at = resolve(path);
  try { return realpathSync(at); } catch { /* not there, or a link to nowhere */ }
  if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) throw new CopyRefusal("link_broken", at);
  return at === dirname(at) ? at : join(really(dirname(at)), basename(at));
}
const within = (path: string, dir: string): boolean => path === dir || path.startsWith(dir === "/" ? "/" : `${dir}/`);
/** A place of the host under each name it has. `GANG_A_ROOT` adds the places below a scratch root, for tests, and takes none away. */
function names(place: string): string[] {
  const root = process.env["GANG_A_ROOT"];
  return [place, ...(root ? [join(resolve(root), place)] : [])].flatMap((p) => { try { return [p, realpathSync(p)]; } catch { return [p]; } });
}
/** By its name first: who may not look into the place is refused as everybody is. */
export const below = (path: string, place: string): boolean => [resolve, really].some((of) => { const p = of(path); return names(place).some((d) => within(p, d)); });
const live = (path: string): boolean => LIVE.some((d) => below(path, d));

/** A source: it is there and is no live one. */
export function notLive(path: string): string {
  if (live(path)) throw new CopyRefusal("live_store_refused", "copy it first with SQLite's own backup");
  if (!existsSync(path)) throw new CopyRefusal("source_missing", resolve(path));
  return really(path);
}
/** A store that says it lies elsewhere now, in PostgreSQL, or that is shut: the file beside that word is an old one. */
export function notMoved(dir: string): string {
  const mark = join(dir, "backend.json");
  if (!existsSync(mark)) return dir;
  let to: unknown;
  try { to = (JSON.parse(readFileSync(mark, "utf8")) as { backend?: unknown }).backend; } catch { /* unreadable: it says nothing that could be trusted */ }
  if (to !== "sqlite") throw new CopyRefusal("store_lies_elsewhere", `${mark}: export it first, and name the directory of the export`);
  return dir;
}
/** An output. Real names and keys must never lie where a commit could take them, nor a store beside or above a live one. */
export function mayWrite(path: string): string {
  const real = really(path);
  if (live(path) || LIVE.some((d) => names(d).some((l) => within(l, real)))) throw new CopyRefusal("live_store_refused", "the output lies in a directory of its own");
  if (within(real, realpathSync(REPOSITORY))) throw new CopyRefusal("inside_repository", "the repository is public; name another directory");
  return resolve(path);
}
export function outside(path: string): string {
  const dir = mayWrite(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function synced(path: string): void { const fd = openSync(path, "r"); try { fsyncSync(fd); } finally { closeSync(fd); } }
export const syncFile = (path: string): void => { synced(path); synced(dirname(path)); };
/** Whole or not at all: the old content stands until the new one is on the disk under its name. */
export function writeWhole(path: string, text: string, rename: (from: string, to: string) => void = renameSync): void {
  const next = `${path}.new`, fd = openSync(next, "w", 0o600);
  // A disk that is nearly full may take only a part at a time.
  try { const all = Buffer.from(text); for (let at = 0; at < all.length;) at += writeSync(fd, all, at); fsyncSync(fd); } finally { closeSync(fd); }
  rename(next, path); synced(dirname(path));
}

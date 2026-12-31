/**
 * The file `presses` (contract R52): one line for every press that the store kept, on the disk before the page hears of it. No dump and no
 * restore touches it, so it shows what a store that came back does not know. The runner reads it, and nobody but this file writes it.
 * It holds names, keys and times, and no word of his.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { dirname } from "node:path";
import type { KeptLine, PressLine } from "../contract/effect/restore.ts";

/** `by`: the teacher, without whom the store cannot be asked for the press; readers of the contract's form pass over it. */
export type Line = (KeptLine & { by: string }) | Extract<PressLine, { is: "new" }>;
/** No dump is as old as this. The file is only made shorter at a start. */
const KEEP_MS = 120 * 86_400_000, SHORTEN_FROM = 1024 * 1024;

export class Kept {
  /** Presses that have their line. */
  readonly #taps = new Map<string, string>();
  #last: Promise<unknown> = Promise.resolve();
  private constructor(readonly path: string, readonly now: () => Date, private file: FileHandle, private size: number) {}

  static async open(path: string, now: () => Date): Promise<Kept> {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const there = existsSync(path), text = there ? readFileSync(path, "utf8") : "", whole = text.slice(0, text.lastIndexOf("\n") + 1);
    // A line that a crash cut off was announced to nobody; its press has no answer yet and gets a new one.
    let lines = whole.split("\n").filter((l) => l !== "");
    if (whole.length > SHORTEN_FROM) { const oldest = now().getTime() - KEEP_MS; lines = lines.filter((l) => { const at = Date.parse(read(l)?.at ?? ""); return !(at < oldest); }); }
    // One that begins here says so: what was before it nobody knows any more.
    if (!there || lines.length === 0) lines = [JSON.stringify({ at: now().toISOString(), is: "new" } satisfies Line)];
    const next = `${path}.next`, fd = openSync(next, "w", 0o600);
    try { writeFileSync(fd, lines.map((l) => `${l}\n`).join("")); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(next, path);
    const dir = openSync(dirname(path), "r");
    try { fsyncSync(dir); } finally { closeSync(dir); }
    const k = new Kept(path, now, await open(path, "a", 0o600), Buffer.byteLength(lines.map((l) => `${l}\n`).join("")));
    for (const l of lines) { const x = read(l); if (x?.is === "kept" && x.tap !== undefined) k.#taps.set(x.tap, x.by ?? ""); }
    return k;
  }
  /** On the disk when this returns. A press that is kept a second time has its line already. */
  add(l: Omit<Extract<Line, { is: "kept" }>, "at" | "is">): Promise<void> {
    if (this.#taps.has(l.tap)) return Promise.resolve();
    const next = this.#last.then(async () => {
      // Half a line of a write that failed would hide what it said, and look like a file that was lost.
      if (this.#torn) { await this.file.truncate(this.size); this.#torn = false; }
      const line = `${JSON.stringify({ at: this.now().toISOString(), is: "kept", ...l } satisfies Line)}\n`;
      try { await this.file.appendFile(line); await this.file.datasync(); } catch (e) { this.#torn = true; throw e; }
      this.size += Buffer.byteLength(line);
      this.#taps.set(l.tap, l.by);
    });
    this.#last = next.catch(() => {});
    return next;
  }
  #torn = false;
  /** Who pressed it; "" when that is not known. */
  by(tap: string): string { return this.#taps.get(tap) ?? ""; }
  async close(): Promise<void> { await this.#last; await this.file.close(); }
}
const read = (line: string): (Partial<Extract<Line, { is: "kept" }>> & { at: string; is: string }) | null => { try { return JSON.parse(line) as never; } catch { return null; } };

/**
 * What the runner knows by itself: a file of lines that no dump of the store touches. A line is on the disk when `add` returns, because
 * `begun` must be there before the call goes out. It holds keys, digests and numbers of the LMS, and no text of a pupil.
 */
import { closeSync, existsSync, fdatasyncSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import type { CallLine, JournalLine } from "../contract/effect/restore.ts";
import type { Trace } from "../contract/effect/states.ts";

export type Line =
  | JournalLine
  /** The call has answered `done` with this, and the store has perhaps not heard of it yet. */
  | { at: string; is: "answered"; effect: string; trace: Trace }
  /** The store came back, and from `since` on something may be missing; until `restored` nothing goes out. */
  | { at: string; is: "restoring"; since: string };

const OVER = ["confirmed", "refused", "replaced", "cancelled"];
/** Ended effects are forgotten after this time, when the file is written anew. */
const KEEP_MS = 120 * 86_400_000, REWRITE_FROM = 1024 * 1024;
export const isCall = (l: Line): l is CallLine => l.is === "begun" || l.is === "ended";
const OURS = ["answered", "restoring"];
const isShared = (l: Line): l is JournalLine => !OURS.includes(l.is);

export class Journal {
  readonly lines: Line[] = [];
  #fd = -1;
  /** At the installation, once: nothing went out from here yet. */
  static first(path: string, now: () => number): void {
    if (existsSync(path)) throw new Error(`${path} is there already`);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const at = new Date(now()).toISOString(), lines: Line[] = [{ at, is: "new" }, { at, is: "restored", since: "", restore: "" }];
    writeFileSync(path, lines.map((l) => `${JSON.stringify(l)}\n`).join(""), { mode: 0o600 });
  }
  /** A journal that was not there is not empty but lost, as far as anybody can tell: it says when it began, and what is older nobody knows any more. */
  constructor(readonly path: string, now: () => number) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const at = new Date(now()).toISOString(), text = existsSync(path) ? readFileSync(path, "utf8") : "";
    const all = text.split("\n");
    for (const [i, line] of all.entries()) {
      if (line === "") continue;
      // Only the last line can be cut off by a crash, and what it was to announce has then not begun.
      let l: Line;
      try { l = JSON.parse(line) as Line; } catch { if (i < all.length - 1) throw new Error(`${path}:${i + 1} is damaged`); continue; }
      // One without `restore` is that of an installation: no restore was dealt with there that a store could have forgotten (contract R52).
      this.lines.push(l.is === "restored" ? { ...l, restore: l.restore ?? "" } : l);
    }
    if (this.lines.length === 0) this.lines.push({ at, is: "new" });
    if (text.length > REWRITE_FROM) {
      const oldest = new Date(now() - KEEP_MS).toISOString(), ended = new Set([...this.last()].filter(([, l]) => OVER.includes(l.state) && l.at < oldest).map(([k]) => k));
      // Up to which press the store was asked: only the last such line counts.
      const asked = this.lines.findLast((l) => l.is === "asked");
      this.lines.splice(0, this.lines.length, ...this.lines.filter((l) => (l.is === "asked" ? l === asked : !("effect" in l) || !ended.has(l.effect))));
    }
    this.#rewrite();
  }
  add(l: Line): void {
    // A nearly full disk may take a part of it: the rest follows, or it throws.
    const line = Buffer.from(`${JSON.stringify(l)}\n`);
    for (let at = 0; at < line.length;) at += writeSync(this.#fd, line, at);
    fdatasyncSync(this.#fd);
    this.lines.push(l);
  }
  get calls(): CallLine[] { return this.lines.filter(isCall); }
  /** The lines that effect/restore.ts knows; the others are our own affair. */
  get shared(): JournalLine[] { return this.lines.filter(isShared); }
  /** The last call line of each effect, in the order of these lines. */
  last(from: readonly Line[] = this.lines): Map<string, CallLine> {
    const m = new Map<string, CallLine>();
    for (const l of from) if (isCall(l)) { m.delete(l.effect); m.set(l.effect, l); }
    return m;
  }
  /** What stands after the last restore: only there can the store be older than we are without our knowing. */
  sinceRestored(): Line[] { return this.lines.slice(this.lines.findLastIndex((l) => l.is === "restored") + 1); }
  /** A restore that was begun and not ended. */
  get restoring(): Extract<Line, { is: "restoring" }> | null { return this.sinceRestored().findLast((l) => l.is === "restoring") ?? null; }
  /** Called for this effect and not known to be over. */
  get unsettled(): CallLine[] { return [...this.last().values()].filter((l) => l.is === "begun" || l.state === "uncertain"); }
  of(effect: string): CallLine | null { return this.calls.findLast((l) => l.effect === effect) ?? null; }
  /** What the last call of this effect gave back, when it said that it was done. */
  answered(effect: string): Trace | null {
    const l = this.lines.findLast((x) => "effect" in x && x.effect === effect && x.is !== "ended");
    return l?.is === "answered" ? l.trace : null;
  }
  close(): void { if (this.#fd >= 0) closeSync(this.#fd); this.#fd = -1; }

  #rewrite(): void {
    const next = `${this.path}.next`, fd = openSync(next, "w", 0o600);
    try { writeFileSync(fd, this.lines.map((l) => `${JSON.stringify(l)}\n`).join("")); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(next, this.path);
    const dir = openSync(dirname(this.path), "r");
    try { fsyncSync(dir); } finally { closeSync(dir); }
    this.#fd = openSync(this.path, "a", 0o600);
  }
}

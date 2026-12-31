/**
 * The taps on disk. A tap gets here before the store hears of it, with the very batch that will be sent, because
 * the same press made into a batch a second time is another batch: a time or a count in it has moved on, and the
 * store would call it another request. So whoever sends again, after a crash or a timeout, sends these bytes.
 *
 * One line for each change, the last line of a tap counts. Once a tap has its answer only its digest and the
 * answer are kept; the words are taken out at the next rewriting.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { dirname } from "node:path";
import type { PressAnswer } from "../contract/messages/api.ts";
import type { Press } from "../contract/messages/press.ts";
import type { Batch } from "../contract/store/memory.ts";

export interface Tap {
  tap: string;
  /** Digest of the press: the same tap id with other content is not the same tap. */
  sha: string;
  teacher: string;
  /** When the service got it, UTC to the second. */
  at: string;
  press?: Press;
  /** It came by an outbox: a later press of the same device was made after it, whatever that one says it saw (contract R23). */
  box?: true;
  /** The place among all that were kept, and what `afterKept` asks of a press: device and revisions, no word of his. */
  kept?: number; said?: Pick<Press, "device" | "saw">;
  /** Made once. While it stands here without an answer, it may or may not be in the store. */
  batch?: Batch;
  answer?: PressAnswer;
  /** Put aside: the store took others and never this one. The press stays here, whole, until he has settled it. */
  aside?: { code: string; /** Nothing has gone into the store since, so it may be the store that is at fault. */ unproven: boolean };
}

/** A phone that comes back later than this gets the store's own answer: refused as used, never done twice. */
const KEEP_ANSWERS_MS = 90 * 86_400_000;
const REWRITE_AFTER_BYTES = 256 * 1024;

export class Journal {
  readonly taps = new Map<string, Tap>();
  #file!: FileHandle;
  #grown = 0;
  /** Bytes of whole lines, and whether something stands behind them that a failed write left. */
  #size = 0; #torn = false;
  /** Appends stand in line, so that two of them never mix and a rewriting loses none. */
  #last: Promise<unknown> = Promise.resolve();
  private constructor(readonly path: string, readonly now: () => Date) {}

  static async open(path: string, now: () => Date = () => new Date()): Promise<Journal> {
    const j = new Journal(path, now);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (existsSync(path)) {
      const lines = readFileSync(path, "utf8").split("\n");
      for (const [i, line] of lines.entries()) {
        if (line === "") continue;
        let t: Tap;
        // Only the last line can be cut off by a crash, and then nobody was told that it is kept.
        try { t = JSON.parse(line) as Tap; } catch (e) { if (i === lines.length - 1) continue; throw new Error(`${path}:${i + 1} is damaged`, { cause: e }); }
        j.taps.set(t.tap, t);
      }
    }
    await j.#rewrite();
    return j;
  }
  /** All of them, as long as their answers are kept. */
  get all(): Tap[] { return [...this.taps.values()]; }
  /** In the order in which they came. */
  get open(): Tap[] { return [...this.taps.values()].filter((t) => !t.answer && !t.aside); }
  get aside(): Tap[] { return [...this.taps.values()].filter((t) => !t.answer && t.aside); }

  /** On the disk when this returns. Throws when it could not be written. */
  keep(t: Tap): Promise<void> { return this.#append(t, true); }
  /** Sync when `sync` is true: a refused or questioned tap is not in the store, so its end must stand on disk before the answer. */
  async end(t: Tap, sync = false): Promise<void> {
    if (t.press && t.answer?.is === "kept") t.said = { device: t.press.device, saw: t.press.saw };
    delete t.press; delete t.batch; delete t.aside;
    await this.#append(t, sync);
    if (this.#grown > REWRITE_AFTER_BYTES && this.open.length === 0) await this.#in(() => this.#rewrite());
  }
  async close(): Promise<void> { await this.#in(() => this.#file.close()); }

  #in<T>(what: () => Promise<T>): Promise<T> {
    const next = this.#last.then(what);
    this.#last = next.catch(() => {});
    return next;
  }
  #append(t: Tap, sync: boolean): Promise<void> {
    const line = `${JSON.stringify(t)}\n`;
    return this.#in(async () => {
      // A write that broke off in the middle must not run into the next line, or the next start finds a damaged file.
      if (this.#torn) { await this.#file.truncate(this.#size); this.#torn = false; }
      try { await this.#file.appendFile(line); if (sync) await this.#file.datasync(); } catch (e) { this.#torn = true; throw e; }
      this.#grown += Buffer.byteLength(line); this.#size += Buffer.byteLength(line);
    });
  }
  async #rewrite(): Promise<void> {
    const oldest = this.now().getTime() - KEEP_ANSWERS_MS;
    for (const [k, t] of this.taps) if (t.answer && Date.parse(t.at) < oldest) this.taps.delete(k);
    const next = `${this.path}.next`, fd = openSync(next, "w", 0o600), text = [...this.taps.values()].map((t) => `${JSON.stringify(t)}\n`).join("");
    try { writeFileSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(next, this.path);
    const dir = openSync(dirname(this.path), "r");
    try { fsyncSync(dir); } finally { closeSync(dir); }
    await this.#file?.close();
    this.#file = await open(this.path, "a", 0o600);
    this.#grown = 0; this.#size = Buffer.byteLength(text); this.#torn = false;
  }
}

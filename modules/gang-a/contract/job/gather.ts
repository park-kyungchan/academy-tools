/** The facts of a draft, read as its job says: the same for the service, a rehearsal and a real day. It reads, and nothing else. */
import { canonical } from "../canonical.ts";
import type { StoredObject } from "../store/memory.ts";
import type { JobKindId } from "../vocabulary.ts";
import { describeOp, type Outcome } from "../ops/table.ts";
import { call, type Run } from "./carry-out.ts";
import { READ_FAILED, type Call, type Facts, type JobKind } from "./kind.ts";

/** A process that may call edu-ops gives `run`; the service, which may not, gives whoever answers for it. */
export type Sources = ({ run: Run; readFile: (path: string) => string } | { ask: (c: Call) => Promise<Outcome> }) & {
  writeFile: (path: string, text: string) => void;
  object: (type: string, key: string) => StoredObject | null | Promise<StoredObject | null>;
  /** `ont fn`: rows, or the one number of a counting function; also a promise of them. */
  fn: (name: string, args: Record<string, unknown>) => unknown;
  /** Optional non-blocking evidence lookup; when absent the fact is left unset. */
  evidence?: (facts: Facts, input: unknown) => unknown | Promise<unknown>;
};
export type Gathered =
  | { is: "facts"; facts: Facts }
  /** The other side is held or gives no answer. That is no fact, so there is no draft. */
  | { is: "busy" | "away"; name: string; code: string };

/** An operation whose answer may stand on the screen only (R61, R81). `others` is no operation of edu-ops: the service asks for it. */
export const screenOnly = (c: Call): boolean => (c.op as string) !== "others" && describeOp(c.op).screenOnly;
/** The reads of a job whose answers may be kept nowhere. */
export const screenOnlyReads = (j: JobKind, input: unknown, dir: string, edits: unknown, facts: Facts): string[] => j.reads(input, dir, edits).flatMap((r) => {
  const c = r.from === "op" ? (typeof r.call === "function" ? r.call(facts) : r.call) : null;
  return c && screenOnly(c) ? [r.name] : [];
});

/** `more`: facts that no read of the job gives, such as rendered files and printers. `dir` is new and empty. */
export async function gather(j: JobKind, input: unknown, edits: unknown, dir: string, s: Sources, more: Facts = {}): Promise<Gathered> {
  const facts: Record<string, unknown> = { ...more };
  for (const r of j.reads(input, dir, edits)) {
    if (r.from === "object") { facts[r.name] = await s.object(r.type, r.key); continue; }
    if (r.from === "object_of") {
      try {
        const key = r.key(facts);
        facts[r.name] = key === null ? null : await s.object(r.type, key);
      } catch (e) {
        if (!r.may_fail) throw e;
        facts[r.name] = READ_FAILED;
      }
      continue;
    }
    if (r.from === "store") {
      try {
        facts[r.name] = await s.fn(r.fn, typeof r.args === "function" ? r.args(facts) : r.args);
      } catch (e) {
        if (!r.may_fail) throw e;
        facts[r.name] = READ_FAILED;
      }
      continue;
    }
    if (r.from === "evidence") { if (s.evidence) facts[r.name] = await s.evidence(facts, input); continue; }
    for (const [name, text] of Object.entries((typeof r.files === "function" ? r.files(facts) : r.files) ?? {})) s.writeFile(`${dir}/${name}`, text);
    const c = typeof r.call === "function" ? r.call(facts) : r.call;
    if (!c) { facts[r.name] = null; continue; }
    const o = "ask" in s ? await s.ask(c) : await call(c, { run: s.run, readFile: s.readFile, unlocked: new Set() });
    if (o.is === "busy" || (o.is === "refused" && o.away)) return { is: o.is === "busy" ? "busy" : "away", name: r.name, code: o.code };
    facts[r.name] = o.is === "ok" ? o.data : { ...(o.is === "refused" ? o.data : {}), refused: o.code, ...(o.is === "refused" && o.items ? { items: o.items } : {}) };
  }
  return { is: "facts", facts };
}

/** The facts that store and page give without waiting for anybody: with them a job is answered while its reading goes on (R58). */
async function atOnce(j: JobKind, input: unknown, edits: unknown, dir: string, s: Sources, more: Facts): Promise<Facts> {
  const facts: Record<string, unknown> = { ...more };
  for (const r of j.reads(input, dir, edits)) {
    if (r.from === "object") facts[r.name] = await s.object(r.type, r.key);
    // One that is asked by what the other side said or by earlier facts cannot be asked yet.
    else if (r.from === "store" && typeof r.args !== "function") {
      try {
        facts[r.name] = await s.fn(r.fn, r.args);
      } catch (e) {
        if (!r.may_fail) throw e;
        facts[r.name] = READ_FAILED;
      }
    }
  }
  return facts;
}
export type Asked = Gathered
  /** On its way. `facts` is what is known without it; the draft of it is no draft to press. */
  | { is: "reading"; facts: Facts };
/** What was read and not fetched is good for so long; after that the other side may be another one. */
export const KEPT_MS = 5 * 60_000;
/**
 * Readings that last longer than a page waits (R58). One of a kind runs at a time, whoever asks and however often; it goes on when the
 * page is closed, and the next ask gets its answer. An answer is given once: whoever asks after that wants to know how it is now.
 */
export class Readings {
  readonly #all = new Map<string, { done: { at: number; got: Gathered } | null }>();
  /** `ready` is the event `job`. `dir` makes the new, empty directory of one reading. */
  constructor(private readonly o: { ready: (job: JobKindId, input: unknown) => void; now: () => number; dir: () => string }) {}

  async ask(j: JobKind, input: unknown, edits: unknown, s: Sources, more: Facts = {}): Promise<Asked> {
    const dir = this.o.dir();
    if (!j.reads(input, dir, edits).some((r) => r.from === "op")) return gather(j, input, edits, dir, s, more);
    const id = canonical([j.id, input, edits]), there = this.#all.get(id);
    if (there?.done) {
      this.#all.delete(id);
      // Facts of the page come with each ask, such as a printer that he found since.
      if (this.o.now() - there.done.at <= KEPT_MS) return there.done.got.is === "facts" ? { is: "facts", facts: { ...there.done.got.facts, ...more } } : there.done.got;
    }
    if (!this.#all.get(id)) {
      const one: { done: { at: number; got: Gathered } | null } = { done: null };
      this.#all.set(id, one);
      // A reading that breaks is no fact either; it must not stay "on its way" for ever.
      void gather(j, input, edits, dir, s, more).catch((): Gathered => ({ is: "away", name: "", code: "read_failed" })).then((got) => {
        one.done = { at: this.o.now(), got };
        this.o.ready(j.id, input);
        // `ready` takes it at once. What nobody took is not left lying where it holds what may be kept nowhere.
        if (got.is === "facts" && screenOnlyReads(j, input, dir, edits, got.facts).length && this.#all.get(id) === one) this.#all.delete(id);
      });
    }
    return { is: "reading", facts: await atOnce(j, input, edits, dir, s, more) };
  }
}

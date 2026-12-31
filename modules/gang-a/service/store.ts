/**
 * What the service needs of the store, and `ont` behind it. Every call is a process of its own, so the store
 * can be stopped, restored or replaced below a running service. Nothing here knows a job or a pupil.
 */
import { createHash } from "node:crypto";
import { setPriority } from "node:os";
import { canonical } from "../contract/canonical.ts";
import { NAMESPACE, type StoreRef } from "../contract/keys.ts";
import type { Batch, BatchAnswer, StoredObject } from "../contract/store/memory.ts";
import { CLINIC_SOURCES, clinicSources } from "./clinic-sources.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- answers of another program

/** The store gave no answer. `nothingHappened` only when it certainly did not begin; else the batch may stand in it. */
export class StoreAway extends Error {
  constructor(readonly code: string, readonly nothingHappened: boolean) { super(code); }
}
/** The store answered and said no to a question: an error of ours, not an absence. */
export class StoreRefused extends Error {}

export type StoreRead =
  | { op: "get"; type: string; key: string }
  | { op: "fn"; name: string; parameters: Record<string, unknown> };
export type StoreReadAnswer = { ok: true; value: unknown } | { ok: false; error: unknown };

export interface Store {
  batch(b: Batch): Promise<BatchAnswer>;
  /** Whether the batch of this tap stands in the store. A batch is whole or not at all, so its first action tells. `agent`: as the batch names it, for the store counts it to the id. */
  applied(tap: string, agent: string): Promise<boolean>;
  /** `press`: his press waits for it, so it stands behind no reading of the board. */
  fn(name: string, parameters: Record<string, unknown>, press?: boolean): Promise<unknown>;
  get(type: string, key: string): Promise<StoredObject | null>;
  /** Reads several objects in the order asked; optional so existing test doubles stand. */
  gets?(ids: readonly { type: string; key: string }[]): Promise<readonly (StoredObject | null)[]>;
  /** Reads several objects and functions in one snapshot; each answer is settled by itself. Optional so existing test doubles stand. */
  read?(reads: readonly StoreRead[], press?: boolean): Promise<readonly StoreReadAnswer[]>;
  /** The object as it stood at an earlier revision; null when the store does not say (it answers with the newest 100). */
  was(type: string, key: string, revision: string): Promise<StoredObject | null>;
  /** Is there any object of this type at all? */
  any(type: string): Promise<boolean>;
  /** The objects whose member names this one: for the few members that no function of the store gives. */
  naming(type: string, member: string, to: StoreRef): Promise<StoredObject[]>;
  /** All objects whose member names this one, `limit` in an answer; `whole: false` only when more than PAGES answers would be needed. */
  namingWhole?(type: string, member: string, to: StoreRef, limit?: number): Promise<{ objects: StoredObject[]; whole: boolean }>;
  /** Grows with every action anybody takes in the store. */
  lastSeq(): Promise<number>;
}

/**
 * The engine is there, but not set up for us: no role, no schema, an older one. That is nobody's press done wrong, and a
 * final "no" would throw away the tap; so it counts as away until somebody has put it right.
 */
const NOT_SET_UP = new Set(["role_not_admitted", "not_granted", "action_forbidden", "unknown_domain", "unknown_action", "unknown_function"]);

/** How many answers of a search are put together: 10,000 objects of one pupil. */
const PAGES = 10;
const DOMAIN = "academy_memory", CLIENT = "cli";
const READ_MAX = 32, READ_AT_ONCE = 4;
/** A list of reads has five seconds: what stands behind that in it was not asked at all, which is no answer (engine, read_list.rs). */
const notAsked = (item: Any): boolean => item?.answer?.status === "refused" && item.answer.code === "read_list_timeout";
/** Length-prefixed so no type/key pair collides; `key` is already checked for NUL before lookup. */
const idKey = (type: string, key: string): string => `${type.length}:${type}:${key}`;
const readKey = (r: StoreRead): string =>
  r.op === "get" ? `get:${idKey(r.type, r.key)}` : `fn:${r.name.length}:${r.name}:${canonical(r.parameters)}`;
/** The engine's own derivation (engine/specs/ont/action.md R9): client, agent and request id, each after its length. */
export function actionId(tap: string, item = "1", agent = ""): string {
  const h = createHash("sha256");
  for (const s of [CLIENT, agent, `${tap}/${item}`]) h.update(`${Buffer.byteLength(s)}:${s}`);
  return `act-rq-${h.digest("hex").slice(0, 32)}`;
}

export interface OntOptions {
  /** Path of the engine and directory of the store. */
  ont: string; dir: string;
  timeoutMs?: number;
  /** Tests only: the time the engine shall write. Without it the engine reads its own clock. */
  now?: () => Date;
}

/** One observation: the head itself in the answer of a search, one of a list in that of `get`. */
const objectOf = (key: string, x: Any): StoredObject => ({ key, revision: x.revision, props: Object.fromEntries(Object.entries<Any>(x.fields).filter(([, f]) => f.kind === "value").map(([k, f]) => [k, f.value])) });

export class OntStore implements Store {
  /** Reads for the board stand back, so that a press never waits behind more than two of them on a small host. */
  #free = 2;
  readonly #queue: (() => void)[] = [];
  /** Invalidated when `authorization_revision` changes on any ok response. */
  #authRev: number | null = null;
  #readable: Promise<Set<string>> | null = null;
  /** The last answer that was put together in parts; good until somebody writes. `waits`: it stands back for others as long as it is being read. */
  #inParts: { of: string; rows: Promise<unknown>; waits: boolean } | null = null;
  constructor(readonly o: OntOptions) {}

  async #call(argv: string[], request: unknown, standsBack = false): Promise<Any> {
    const now = this.o.now ? ["--now", String(Math.floor(this.o.now().getTime() / 1000))] : [];
    let p;
    try {
      p = Bun.spawn([this.o.ont, "--sql-store", this.o.dir, ...now, ...argv], {
        stdin: Buffer.from(JSON.stringify(request)), stdout: "pipe", stderr: "ignore", timeout: this.o.timeoutMs ?? 10_000, killSignal: "SIGKILL",
        // The whole environment of the engine: nothing of this process leaks into it, and it holds no credential.
        env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", ONT_ROLE: "academy" },
      });
    } catch { throw new StoreAway("store_not_found", true); }
    // On a small host a reading for the board would take the processor from the next press.
    if (standsBack) try { setPriority(p.pid, 10); } catch { /* it has ended already */ }
    const [text, exit] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    let answer: Any;
    try { answer = JSON.parse(text); } catch { throw new StoreAway(exit === null || p.signalCode ? "killed_or_timed_out" : "store_failure", false); }
    return this.#checkAnswer(answer, exit);
  }
  #noteAuthRev(answer: Any): void {
    if (answer?.status === "ok" && typeof answer.authorization_revision === "number") {
      if (this.#authRev !== null && answer.authorization_revision !== this.#authRev) this.#readable = null;
      this.#authRev = answer.authorization_revision;
    }
  }
  #checkAnswer(answer: Any, exit: number | null): Any {
    if (exit !== 0 && exit !== 2) throw new StoreAway("store_failure", false);
    const code = String(answer?.code ?? "");
    if (code.startsWith("store_")) throw new StoreAway(code, code === "store_busy" || code === "store_not_found");
    if (NOT_SET_UP.has(code)) throw new StoreAway(code, true);
    // A function that ran out of its time: the store is slow, which is no "no" to the question.
    if (code === "function_timeout") throw new StoreAway(code, false);
    if (answer?.status === "internal") throw new StoreAway(code || "internal", false);
    this.#noteAuthRev(answer);
    return answer;
  }
  #readableTypes(): Promise<Set<string>> {
    if (this.#readable) return this.#readable;
    const p = this.#call(["describe"], { domain: DOMAIN, names: true }).then((r) => {
      if (r.status !== "ok" || !Array.isArray(r.result?.object_types)) throw new StoreRefused(`describe: ${r.code ?? r.status}`);
      return new Set<string>(r.result.object_types.map((t: Any) => String(t.name)));
    });
    this.#readable = p;
    void p.catch(() => { if (this.#readable === p) this.#readable = null; });
    return p;
  }
  async #read(argv: string[], request: unknown): Promise<Any> {
    if (this.#free > 0) this.#free--; else await new Promise<void>((go) => this.#queue.push(go));
    try { return await this.#call(argv, request, true); } finally { const next = this.#queue.shift(); if (next) next(); else this.#free++; }
  }

  async batch(b: Batch): Promise<BatchAnswer> {
    const r = await this.#call(["action", "batch"], { domain: DOMAIN, ...b });
    if (r.status === "ok") return { ok: true, again: r.result.outcome === "already_applied", edits: r.result.items.flatMap((i: Any) => i.edits.map((e: Any) => ({ type: e.id.object_type, key: e.id.native_key, revision: e.revision }))) };
    if (r.status !== "refused") throw new StoreRefused(`batch: ${r.code ?? r.status}`);
    return { ok: false, item: Number(r.item ?? 0), code: String(r.code), failed: r.failed ?? [], ...(r.parameter ? { field: r.parameter } : {}) };
  }
  async applied(tap: string, agent: string): Promise<boolean> {
    const r = await this.#call(["log"], { domain: DOMAIN, action_id: actionId(tap, "1", agent) });
    if (r.status !== "ok" || !Array.isArray(r.result?.rows)) throw new StoreRefused(`log: ${r.code ?? r.status}`);
    // A row that this role may not see is a row all the same.
    return r.result.rows.length + Number(r.result.withheld ?? 0) > 0;
  }
  #readFn(name: string, r: Any): unknown {
    // The line of a call that holds has no status (engine/specs/ont/fn.md R13); that of a refusal has.
    if ((r.status !== undefined && r.status !== "ok") || !("answer" in r)) throw new StoreRefused(`${name}: ${r.code ?? r.status}`);
    return r.answer;
  }
  /** As `#readFn`; the wrong answers of a pupil who has too many of them for one answer come in parts. */
  async #answerOf(name: string, parameters: Record<string, unknown>, r: Any, press: boolean): Promise<unknown> {
    if (r.code !== "function_answer_too_large" || name !== CLINIC_SOURCES) return this.#readFn(name, r);
    const student = String(parameters["student"]), of = `${await this.lastSeq(press)}|${student}`;
    // His press joins no reading that stands back: it would wait behind the board with it.
    if (this.#inParts?.of !== of || (press && this.#inParts.waits)) {
      const mine = { of, waits: !press, rows: clinicSources({
        namingWhole: (type, member, to) => this.namingWhole(type, member, to, 1000, press),
        gets: async (ids) => (await this.read(ids.map(({ type, key }) => ({ op: "get" as const, type, key })), press)).map((a) => { if (!a.ok) throw a.error; return a.value as StoredObject | null; }),
      }, student) };
      this.#inParts = mine;
      mine.rows.then(() => { mine.waits = false; }, () => { if (this.#inParts === mine) this.#inParts = null; });
    }
    return (await this.#inParts.rows) ?? this.#readFn(name, r);
  }
  async fn(name: string, parameters: Record<string, unknown>, press = false): Promise<unknown> {
    const r = await (press ? this.#call(["fn", name], { parameters }) : this.#read(["fn", name], { parameters }));
    return this.#answerOf(name, parameters, r, press);
  }
  async read(reads: readonly StoreRead[], press = false): Promise<readonly StoreReadAnswer[]> {
    if (reads.length === 0) return [];
    const found = new Map<string, StoreReadAnswer>();
    const unique = new Map<string, StoreRead>();
    for (const r of reads) {
      const k = readKey(r);
      if (r.op === "get" && r.key === "") { found.set(k, { ok: true, value: null }); continue; }
      if (r.op === "get" && r.key.includes("\0")) { found.set(k, { ok: false, error: new StoreRefused("get: invalid_request") }); continue; }
      if (!unique.has(k)) unique.set(k, r);
    }
    const all = [...unique.values()];
    const chunks: (readonly StoreRead[])[] = [];
    for (let i = 0; i < all.length; i += READ_MAX) chunks.push(all.slice(i, i + READ_MAX));
    if (press) {
      let next = 0, failed = false;
      const worker = async (): Promise<void> => {
        while (!failed) {
          const chunk = chunks[next++];
          if (!chunk) return;
          try { await this.#readChunk(chunk, found, true); } catch (e) { failed = true; throw e; }
        }
      };
      await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, chunks.length) }, worker));
    } else {
      // Background reads run one bundle at a time through `#read` so a press never waits behind more than two.
      for (const chunk of chunks) await this.#readChunk(chunk, found, false);
    }
    return reads.map((r) => found.get(readKey(r))!);
  }
  async #singleSettled(one: StoreRead, press: boolean): Promise<StoreReadAnswer> {
    try {
      const value = one.op === "get"
        ? await this.#at(one.type, one.key, undefined, press)
        : await this.fn(one.name, one.parameters, press);
      return { ok: true, value };
    } catch (error) {
      return { ok: false, error };
    }
  }
  /** Each by itself, after a list that brought nothing: `why` when the first two bring nothing either, for then it is the store. */
  async #oneByOne(chunk: readonly StoreRead[], into: Map<string, StoreReadAnswer>, press: boolean, why: StoreAway): Promise<void> {
    let ok = 0, killed = 0;
    for (const one of chunk) {
      if (ok === 0 && killed >= 2) throw why;
      const ans = await this.#singleSettled(one, press);
      if (ans.ok) ok++;
      else if (ans.error instanceof StoreAway && ans.error.code === "killed_or_timed_out") killed++;
      into.set(readKey(one), ans);
    }
  }
  async #readChunk(chunk: readonly StoreRead[], into: Map<string, StoreReadAnswer>, press: boolean): Promise<void> {
    if (chunk.length === 1) {
      const one = chunk[0]!;
      into.set(readKey(one), await this.#singleSettled(one, press));
      return;
    }
    const wire = chunk.map((r) =>
      r.op === "get"
        ? { op: "get", request: { id: { object_type: r.type, namespace: NAMESPACE, native_key: r.key }, history: 1 } }
        : { op: "fn", name: r.name, request: { parameters: r.parameters } },
    );
    let r: Any;
    try {
      r = await (press ? this.#call(["read"], { domain: DOMAIN, reads: wire }) : this.#read(["read"], { domain: DOMAIN, reads: wire }));
    } catch (e) {
      if (e instanceof StoreAway && e.code === "killed_or_timed_out") {
        // One slow function must not lose the rest of the bundle.
        await this.#oneByOne(chunk, into, press, e);
        return;
      }
      throw e;
    }
    if (r.status === "refused") {
      const mid = chunk.length >> 1;
      await this.#readChunk(chunk.slice(0, mid), into, press);
      await this.#readChunk(chunk.slice(mid), into, press);
      return;
    }
    if (r.status !== "ok" || !Array.isArray(r.answers) || r.answers.length !== chunk.length) throw new StoreAway("store_failure", false);
    for (const item of r.answers) this.#noteAuthRev(item?.answer);
    for (let i = 0; i < chunk.length; i++) {
      const one = chunk[i]!, item = r.answers[i];
      if (notAsked(item)) continue;
      try {
        const checked = this.#checkAnswer(item?.answer, typeof item?.exit === "number" ? item.exit : null);
        const value = one.op === "get" ? await this.#readObject(one.type, one.key, checked) : await this.#answerOf(one.name, one.parameters, checked, press);
        into.set(readKey(one), { ok: true, value });
      } catch (error) {
        into.set(readKey(one), { ok: false, error });
      }
    }
    // Asked again as a shorter list, which brings at least one more each time; a list that brought none is asked one by one.
    const rest = chunk.filter((_, i) => notAsked(r.answers[i]));
    if (rest.length === chunk.length) await this.#oneByOne(rest, into, press, new StoreAway("killed_or_timed_out", false));
    else if (rest.length > 0) await this.#readChunk(rest, into, press);
  }
  get(type: string, key: string): Promise<StoredObject | null> { return this.#at(type, key); }
  async gets(ids: readonly { type: string; key: string }[]): Promise<readonly (StoredObject | null)[]> {
    const unique = new Map<string, { type: string; key: string }>();
    for (const { type, key } of ids) {
      if (key === "") continue;
      if (key.includes("\0")) throw new StoreRefused("get: invalid_request");
      const id = idKey(type, key);
      if (!unique.has(id)) unique.set(id, { type, key });
    }
    const all = [...unique.values()];
    const chunks: (readonly { type: string; key: string }[])[] = [];
    for (let i = 0; i < all.length; i += READ_MAX) chunks.push(all.slice(i, i + READ_MAX));
    const found = new Map<string, StoredObject | null>();
    let next = 0, failed = false;
    const worker = async (): Promise<void> => {
      while (!failed) {
        const chunk = chunks[next++];
        if (!chunk) return;
        try { await this.#getsChunk(chunk, found); } catch (e) { failed = true; throw e; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, chunks.length) }, worker));
    return ids.map(({ type, key }) => (key === "" ? null : (found.get(idKey(type, key)) ?? null)));
  }
  was(type: string, key: string, revision: string): Promise<StoredObject | null> { return this.#at(type, key, revision); }
  async any(type: string): Promise<boolean> {
    const r = await this.#call(["search"], { object_type: type, limit: 1 });
    if (r.status !== "ok") throw new StoreRefused(`search: ${r.code ?? r.status}`);
    return r.result.objects.length > 0;
  }
  async #readObject(type: string, key: string, r: Any, revision?: string): Promise<StoredObject | null> {
    if (r?.status === "refused" && r.code === "unavailable") {
      // `ont get` collapses absent key, unknown type and missing read grant into `unavailable`.
      // Return null only when this role can read the object type in this domain. Else our own set-up is wrong, as with the codes of NOT_SET_UP.
      if ((await this.#readableTypes()).has(type)) return null;
      throw new StoreAway("not_granted", true);
    }
    if (r?.status !== "ok" || !Array.isArray(r.result?.objects)) throw new StoreRefused(`get: ${r?.code ?? r?.status}`);
    const o = r.result.objects[0], x = o?.observations?.find((x: Any) => x.revision === (revision ?? o.head));
    return x ? objectOf(key, x) : null;
  }
  async #getsChunk(chunk: readonly { type: string; key: string }[], into: Map<string, StoredObject | null>): Promise<void> {
    const r = await this.#call(["read"], {
      domain: DOMAIN,
      reads: chunk.map(({ type, key }) => ({ op: "get", request: { id: { object_type: type, namespace: NAMESPACE, native_key: key }, history: 1 } })),
    });
    if (r.status === "refused") {
      // Whole request refused (e.g. engine stdin or item-count bound): halve sequentially down to one, where `get` decides as today.
      if (chunk.length > 1) {
        const mid = chunk.length >> 1;
        await this.#getsChunk(chunk.slice(0, mid), into);
        await this.#getsChunk(chunk.slice(mid), into);
        return;
      }
      const one = chunk[0]!;
      into.set(idKey(one.type, one.key), await this.#at(one.type, one.key));
      return;
    }
    if (r.status !== "ok" || !Array.isArray(r.answers) || r.answers.length !== chunk.length) throw new StoreAway("store_failure", false);
    // Check every inner envelope before reading any object, so a refused/internal item or auth_rev change applies to the whole chunk.
    const checked = r.answers.map((item: Any) => this.#checkAnswer(item?.answer, typeof item?.exit === "number" ? item.exit : null));
    const read: (StoredObject | null)[] = [];
    const asked = chunk.filter((_, i) => !notAsked(r.answers[i])), rest = chunk.filter((_, i) => notAsked(r.answers[i])), answers = checked.filter((_: Any, i: number) => !notAsked(r.answers[i]));
    for (let i = 0; i < asked.length; i++) read.push(await this.#readObject(asked[i]!.type, asked[i]!.key, answers[i]));
    for (let i = 0; i < asked.length; i++) into.set(idKey(asked[i]!.type, asked[i]!.key), read[i]!);
    // As in `#readChunk`: the rest as a shorter list, and one by one when the list brought none.
    if (asked.length > 0 && rest.length > 0) await this.#getsChunk(rest, into);
    else for (const one of rest) into.set(idKey(one.type, one.key), await this.#at(one.type, one.key));
  }
  async #at(type: string, key: string, revision?: string, press = true): Promise<StoredObject | null> {
    if (key === "") return null;
    if (key.includes("\0")) throw new StoreRefused("get: invalid_request");
    const req = { id: { object_type: type, namespace: NAMESPACE, native_key: key }, ...(revision === undefined ? { history: 1 } : {}) };
    const r = await (press ? this.#call(["get"], req) : this.#read(["get"], req));
    return this.#readObject(type, key, r, revision);
  }
  async naming(type: string, member: string, to: StoreRef): Promise<StoredObject[]> {
    const r = await this.#read(["search"], { object_type: type, where: { eq: [member, to] }, limit: 200 });
    if (r.status !== "ok") throw new StoreRefused(`search: ${r.code ?? r.status}`);
    return r.result.objects.map((o: Any) => objectOf(o.id.native_key, o.head));
  }
  async namingWhole(type: string, member: string, to: StoreRef, limit = 1000, press = false): Promise<{ objects: StoredObject[]; whole: boolean }> {
    const objects: StoredObject[] = [];
    // One answer holds 1000 at most: the rest is asked for, so that a pupil who worked much is not the one of whom something is missing.
    for (let page = 0, continuation: string | undefined; ; ) {
      const ask = { object_type: type, where: { eq: [member, to] }, limit, ...(continuation ? { continuation } : {}) };
      const r = await (press ? this.#call(["search"], ask) : this.#read(["search"], ask));
      if (r.status !== "ok") throw new StoreRefused(`search: ${r.code ?? r.status}`);
      objects.push(...r.result.objects.map((o: Any) => objectOf(o.id.native_key, o.head)));
      continuation = r.result.continuation ?? undefined;
      if (!continuation || ++page === PAGES) return { objects, whole: !continuation };
    }
  }
  async lastSeq(press = true): Promise<number> {
    const ask = { domain: DOMAIN, head_seq: true, limit: 1 }, r = await (press ? this.#call(["log"], ask) : this.#read(["log"], ask));
    if (r.status !== "ok" || typeof r.result?.head_seq !== "number") throw new StoreRefused(`log: ${r.code ?? "no head_seq for this role"}`);
    return r.result.head_seq;
  }
}

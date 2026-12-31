/**
 * What the runner needs of the store, and `ont` behind it. Every call is a process of its own and waited for, so the lanes of the
 * runner never write at the same moment. Its role can not press, approve or say yes (contract R8).
 */
import { createHash } from "node:crypto";
import { NAMESPACE, storeRef } from "../contract/keys.ts";
import type { Batch, BatchAnswer, StoredObject } from "../contract/store/memory.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- answers of another program

/** The store gave no answer; a batch may stand in it all the same, so the same bytes are sent again. */
export class StoreAway extends Error { constructor(readonly code: string) { super(code); } }

export type StoreRead =
  | { op: "get"; type: string; key: string }
  | { op: "fn"; name: string; parameters: Record<string, unknown> };
export type StoreReadAnswer = { ok: true; value: unknown } | { ok: false; error: Error };

export interface RunnerStore {
  batch(b: Batch): BatchAnswer;
  get(type: string, key: string): StoredObject | null;
  fn(name: string, args: Record<string, unknown>): unknown;
  read(reads: readonly StoreRead[]): StoreReadAnswer[];
  /** Has this decision been corrected since? */
  corrected(decision: string): boolean;
  /** Does it hold what this press did? `teacher`: as the batch names its agent. */
  knows(tap: string, teacher: string): boolean;
  /** Is there any object of this type at all? */
  any(type: string): boolean;
}

/** Not a rule that says no but our own set-up: nobody's press is to blame, so nothing is refused for it. */
const NOT_SET_UP = new Set(["role_not_admitted", "not_granted", "action_forbidden", "unknown_domain", "unknown_action", "unknown_function"]);
const DOMAIN = "academy_memory";
const READ_CHUNK = 32;
const objectFromGet = (key: string, o: Any): StoredObject | null => {
  const last = o?.observations?.find((x: Any) => x.revision === o.head);
  return last ? { key, revision: o.head, props: Object.fromEntries(Object.entries<Any>(last.fields).filter(([, f]) => f.kind === "value").map(([k, f]) => [k, f.value])) } : null;
};
const answerOf = (name: string, r: Any): unknown => { if (!("answer" in r)) throw new Error(`${name}: ${r.code}`); return r.answer; };
/** The engine's own derivation (engine/specs/ont/action.md R9): client, agent and request id, each after its length. A batch is whole or not at all, so its first action tells. */
function actionId(tap: string, agent: string): string {
  const h = createHash("sha256");
  for (const s of ["cli", agent, `${tap}/1`]) h.update(`${Buffer.byteLength(s)}:${s}`);
  return `act-rq-${h.digest("hex").slice(0, 32)}`;
}

export class OntStore implements RunnerStore {
  constructor(readonly o: { ont: string; dir: string; timeoutMs?: number; /** Tests only. */ now?: () => number }) {}

  #call(argv: string[], request: unknown): Any {
    let p;
    try {
      p = Bun.spawnSync([this.o.ont, "--sql-store", this.o.dir, ...(this.o.now ? ["--now", String(Math.floor(this.o.now() / 1000))] : []), ...argv], {
        stdin: Buffer.from(JSON.stringify(request)), stdout: "pipe", stderr: "ignore", timeout: this.o.timeoutMs ?? 10_000, killSignal: "SIGKILL",
        env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", ONT_ROLE: "academy_runner" },
      });
    } catch { throw new StoreAway("store_not_found"); }
    let answer: Any;
    try { answer = JSON.parse(p.stdout.toString()); } catch { throw new StoreAway("store_failure"); }
    return this.#checked(answer, p.exitCode);
  }
  #checked(answer: Any, exit: unknown): Any {
    const code = String(answer?.code ?? "");
    if ((exit !== 0 && exit !== 2) || code.startsWith("store_") || NOT_SET_UP.has(code)) throw new StoreAway(code || "store_failure");
    return answer;
  }
  batch(b: Batch): BatchAnswer {
    const r = this.#call(["action", "batch"], { domain: DOMAIN, ...b });
    if (r.status === "ok") return { ok: true, again: r.result.outcome === "already_applied", edits: r.result.items.flatMap((i: Any) => i.edits.map((e: Any) => ({ type: e.id.object_type, key: e.id.native_key, revision: e.revision }))) };
    return { ok: false, item: Number(r.item ?? 0), code: String(r.code), failed: r.failed ?? [], ...(r.parameter ? { field: r.parameter } : {}) };
  }
  get(type: string, key: string): StoredObject | null {
    return objectFromGet(key, this.#call(["get"], { id: { object_type: type, namespace: NAMESPACE, native_key: key } }).result?.objects?.[0]);
  }
  fn(name: string, parameters: Record<string, unknown>): unknown { return answerOf(name, this.#call(["fn", name], { parameters })); }
  read(reads: readonly StoreRead[]): StoreReadAnswer[] {
    const out: StoreReadAnswer[] = [];
    for (let i = 0; i < reads.length; i += READ_CHUNK) out.push(...this.#readChunk(reads.slice(i, i + READ_CHUNK)));
    return out;
  }
  #readChunk(chunk: readonly StoreRead[]): StoreReadAnswer[] {
    if (chunk.length === 1) return this.#oneByOne(chunk);
    let r: Any;
    try {
      r = this.#call(["read"], {
        domain: DOMAIN,
        reads: chunk.map((x) => (x.op === "get"
          ? { op: "get", request: { id: { object_type: x.type, namespace: NAMESPACE, native_key: x.key }, history: 1 } }
          : { op: "fn", name: x.name, request: { parameters: x.parameters } })),
      });
    } catch { return this.#oneByOne(chunk); }
    if (r.status !== "ok" || !Array.isArray(r.answers) || r.answers.length !== chunk.length) return this.#oneByOne(chunk);
    // A list has five seconds: what stands behind that was not asked at all, which is no answer (engine, read_list.rs).
    const left = chunk.filter((_, i) => r.answers[i]?.answer?.code === "read_list_timeout"), late = this.#oneByOne(left);
    return chunk.map((x, i) => {
      const at = left.indexOf(x);
      if (at >= 0) return late[at]!;
      try {
        const a = this.#checked(r.answers[i]?.answer, r.answers[i]?.exit);
        return { ok: true, value: x.op === "get" ? objectFromGet(x.key, a.result?.objects?.[0]) : answerOf(x.name, a) };
      } catch (e) { return { ok: false, error: e as Error }; }
    });
  }
  /** Once the store is away, nobody waits ten seconds for each of the others. */
  #oneByOne(reads: readonly StoreRead[]): StoreReadAnswer[] {
    let away: StoreAway | null = null;
    return reads.map((r) => {
      if (away) return { ok: false, error: away };
      try { return { ok: true, value: r.op === "get" ? this.get(r.type, r.key) : this.fn(r.name, r.parameters) }; }
      catch (e) { if (e instanceof StoreAway) away = e; return { ok: false, error: e as Error }; }
    });
  }
  corrected(decision: string): boolean {
    const r = this.#call(["search"], { object_type: "lesson_decision", where: { eq: ["supersedes", storeRef("lesson_decision", decision)] }, limit: 1 });
    if (r.status !== "ok") throw new Error(`search: ${r.code}`);
    return r.result.objects.length > 0;
  }
  knows(tap: string, teacher: string): boolean {
    const r = this.#call(["log"], { domain: DOMAIN, action_id: actionId(tap, teacher) });
    if (!Array.isArray(r.result?.rows)) throw new Error(`log: ${r.code}`);
    // A row that this role may not see is a row all the same.
    return r.result.rows.length + Number(r.result.withheld ?? 0) > 0;
  }
  any(type: string): boolean {
    const r = this.#call(["search"], { object_type: type, limit: 1 });
    if (r.status !== "ok") throw new Error(`search: ${r.code}`);
    return r.result.objects.length > 0;
  }
}

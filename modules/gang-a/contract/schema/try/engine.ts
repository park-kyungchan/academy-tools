/**
 * The real engine on a scratch directory below the system's temporary one, and nowhere else: this file can not
 * be pointed at a live store, because it makes its own directory and takes no path. With `postgres`, the socket
 * directory of a throw-away PostgreSQL, each engine makes a schema of its own there. The engine keeps `academy*` and what is
 * `restricted` in a database named `academy` only (store-pg.md R49), so the server must be another one than the host's.
 */
import { chmodSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PlayStore } from "../../invented/play.ts";
import { scratch } from "../../job/scratch.ts";
import { NAMESPACE } from "../../keys.ts";
import type { StoreAction } from "../../effect/store.ts";
import type { Batch, BatchAnswer, StoredObject } from "../../store/memory.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- answers of another program
export const engineIsHere = (): boolean => Bun.which("ont") !== null;

let schemas = 0;
export class ScratchEngine implements PlayStore {
  readonly dir = scratch("try");
  constructor(schemaPath: string, postgres?: string) {
    chmodSync(this.dir, 0o700);
    const uid = `uid:${process.getuid?.() ?? 0}`;
    writeFileSync(join(this.dir, "roles.json"), JSON.stringify({ principals: { [uid]: ["academy", "academy_runner", "academy_card"] } }), { mode: 0o600 });
    if (postgres) {
      // The PostgreSQL of this host listens below /run; a trial never goes there.
      if (/^\/(var\/)?run\//.test(`${realpathSync(postgres)}/`)) throw new Error("not a throw-away server");
      writeFileSync(join(this.dir, "backend.json"), JSON.stringify({ backend: "postgresql", socket_dir: postgres, port: 5432, database: "academy", user: "postgres", scratch: true, domains: [{ name: "academy_memory", pg_schema: `academy_try_${process.pid}_${++schemas}` }] }), { mode: 0o600 });
    }
    const r = this.call(["schema", "install", schemaPath], undefined);
    if (r.status !== "ok") throw new Error(`install: ${JSON.stringify(r).slice(0, 500)}`);
  }
  call(argv: string[], stdin: unknown, o: { now?: string; role?: string } = {}): Any {
    const p = Bun.spawnSync(["ont", "--sql-store", this.dir, ...(o.now ? ["--now", String(Date.parse(o.now) / 1000)] : []), ...argv], {
      stdin: stdin === undefined ? null : Buffer.from(JSON.stringify(stdin)), env: { PATH: process.env["PATH"] ?? "", ONT_ROLE: o.role ?? "academy" },
    });
    try { return JSON.parse(p.stdout.toString() || p.stderr.toString()); } catch { throw new Error(`${argv.join(" ")}: exit ${p.exitCode}`); }
  }
  batch(b: Batch, now: string, role = "academy"): BatchAnswer {
    const r = this.call(["action", "batch"], { domain: "academy_memory", ...b }, { now, role });
    if (r.status === "ok") return { ok: true, again: r.result.outcome === "already_applied", edits: r.result.items.flatMap((i: Any) => i.edits.map((e: Any) => ({ type: e.id.object_type, key: e.id.native_key, revision: e.revision }))) };
    return { ok: false, item: Number(r.item ?? r.step ?? 0), code: r.code, failed: r.failed ?? [], ...(r.parameter ? { field: r.parameter } : {}) };
  }
  scenario(steps: readonly StoreAction[], now: string): { ok: boolean; code: string; failed: string[] }[] {
    const r = this.call(["scenario"], { domain: "academy_memory", steps }, { now });
    if (r.status !== "ok") throw new Error(JSON.stringify(r).slice(0, 600));
    return r.steps.map((s: Any) => ({ ok: s.outcome === "applied", code: s.refusal?.code ?? "", failed: s.refusal?.failed ?? [] }));
  }
  /** The code with which a role is refused a question, or "" when it gets its answer. */
  asked(name: string, parameters: Record<string, unknown>, role: string): string {
    const r = this.call(["fn", name], { parameters }, { role });
    return "answer" in r ? "" : String(r.code);
  }
  fn(name: string, parameters: Record<string, unknown>): unknown {
    const r = this.call(["fn", name], { parameters });
    if (!("answer" in r)) throw new Error(`${name}: ${JSON.stringify(r).slice(0, 400)}`);
    return r.answer;
  }
  get(type: string, key: string): StoredObject | null { return this.#at(type, key); }
  /** Out of the newest 100 observations that `ont get` answers with (engine/specs/ont/read.md R11). */
  was(type: string, key: string, revision: string): StoredObject | null { return this.#at(type, key, revision); }
  #at(type: string, key: string, revision?: string): StoredObject | null {
    const r = this.call(["get"], { id: { object_type: type, namespace: NAMESPACE, native_key: key } });
    const o = r.result?.objects?.[0];
    if (!o) return null;
    const last = o.observations.find((x: Any) => x.revision === (revision ?? o.head));
    if (!last) return null;
    return { key, revision: last.revision, props: Object.fromEntries(Object.entries<Any>(last.fields).filter(([, f]) => f.kind === "value").map(([k, f]) => [k, f.value])) };
  }
  corrected(decision: string): boolean {
    const r = this.call(["search"], { object_type: "lesson_decision", where: { eq: ["supersedes", { object_type: "lesson_decision", namespace: NAMESPACE, native_key: decision }] }, limit: 1 });
    if (r.status !== "ok") throw new Error(JSON.stringify(r).slice(0, 400));
    return r.result.objects.length > 0;
  }
}

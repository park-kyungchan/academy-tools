/** The stores this command writes to: the engine on SQLite or PostgreSQL in a directory of its own, or in memory. And a store file it only reads. */
import { Database } from "bun:sqlite";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { canonical } from "../contract/effect/approval.ts";
import type { StoreAction } from "../contract/effect/store.ts";
import { MemoryStore, type Batch, type BatchAnswer, type StoredObject } from "../contract/store/memory.ts";
import { V7_PATH } from "../contract/schema/build.ts";
import { DEVICE, keyIn, TEACHER, TOOL, type Step } from "./derive.ts";
import { below, CopyRefusal, mayWrite, notLive, notMoved, syncFile, writeWhole } from "./places.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- answers of another program
export const DOMAIN = "academy_memory", FILE = `${DOMAIN}.sqlite`;

/** For whom a batch is written: the log of the store keeps it beside each action. */
export interface By { agent: string; session: string }
export interface Reader {
  all(type: string): StoredObject[];
  fn(name: string, args: Record<string, unknown>): unknown;
}
export interface Target extends Reader {
  batch(b: Batch, now: string, by?: By): BatchAnswer;
}
export class InMemory implements Target {
  readonly store: MemoryStore;
  constructor(schema: Any) { this.store = new MemoryStore(schema); }
  batch(b: Batch, now: string): BatchAnswer { return this.store.batch(b, now); }
  all(type: string): StoredObject[] { return this.store.keys(type).map((k) => this.store.get(type, k)!); }
  fn(name: string, args: Record<string, unknown>): unknown { return this.store.fn(name, args); }
}

/** The decision that accepted the schema, and the commit it came from; the store names both in its installs. */
export interface Provenance { key: string; commit: string }
const SOURCE_REPOSITORY = "park-kyungchan/academy-tools";
export interface Postgres { socket: string; database: string; schema: string; user: string }
/** A throw-away server only: the engine keeps the Academy in a database named `academy`, and the live one of this host has that very name. */
export function throwAway(socket: string): Postgres {
  if (["/run", "/var/run"].some((d) => below(socket, d))) throw new CopyRefusal("live_store_refused", "the PostgreSQL of this host is no target");
  return { socket, database: "academy", schema: `${DOMAIN}_copy`, user: "postgres" };
}

const alive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};
/** Removes staging directories named `<at>.new-<digits>-<8 hex>` whose process no longer lives; leaves all others alone. */
export function cleanNew(at: string): void {
  const parent = dirname(at), esc = basename(at).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), re = new RegExp(`^${esc}\\.new-(\\d+)-[0-9a-f]{8}$`);
  if (!existsSync(parent)) return;
  for (const entry of readdirSync(parent)) {
    const m = re.exec(entry);
    if (!m || alive(Number(m[1]))) continue;
    const full = join(parent, entry);
    try { if (lstatSync(full).isDirectory()) rmSync(full, { recursive: true, force: true }); } catch { /* still exiting */ }
  }
}
/** Of an answer that refuses, its code alone: the rest can repeat what was asked, and that holds keys and texts of pupils. */
const codeOf = (r: Any): string => (/^[a-z_]{1,60}$/.test(String(r?.code)) ? String(r.code) : "no code");
export class Engine implements Target {
  constructor(readonly dir: string, readonly domain = DOMAIN) {
    mayWrite(dir);
    if (!existsSync(join(dir, "roles.json"))) throw new CopyRefusal("store_not_made", dir);
  }
  static here(): boolean { return Bun.which("ont") !== null; }
  /**
   * Makes the store once; the second time it is there. Each run builds into a staging directory of its own beside `dir` and renames it when
   * its schema is in it: a killed run's engine cannot collide with the next run, and `dir` only ever holds a whole store.
   */
  static open(dir: string, schemaPath: string, o: { postgres?: Postgres | undefined; provenance?: Provenance | undefined } = {}): Engine {
    const at = mayWrite(dir), made = { schema: createHash("sha256").update(readFileSync(schemaPath)).digest("hex"), provenance: o.provenance ?? null };
    cleanNew(at);
    if (existsSync(join(at, "roles.json"))) {
      const mark = join(at, "made.json"), was = existsSync(mark) ? JSON.parse(readFileSync(mark, "utf8")) as typeof made : null;
      // The engine erases nothing and lays no candidate over another.
      if (was?.schema !== made.schema) throw new CopyRefusal("store_of_other_schema", `${at}: name another --out`);
      if (made.provenance && canonical(was.provenance) !== canonical(made.provenance)) throw new CopyRefusal("provenance_differs", `${at}: name another --out`);
      return new Engine(at);
    }
    const next = `${at}.new-${process.pid}-${randomBytes(4).toString("hex")}`;
    try {
      mkdirSync(next, { recursive: true, mode: 0o700 }); chmodSync(next, 0o700);
      if (o.postgres) writeFileSync(join(next, "backend.json"), JSON.stringify({ backend: "postgresql", socket_dir: o.postgres.socket, port: 5432, database: o.postgres.database, user: o.postgres.user, scratch: true, domains: [{ name: DOMAIN, pg_schema: o.postgres.schema }] }), { mode: 0o600 });
      writeFileSync(join(next, "roles.json"), JSON.stringify({ principals: { [`uid:${process.getuid?.() ?? 0}`]: ["academy", "academy_runner", "academy_card"] } }), { mode: 0o600 });
      const r = new Engine(next).call(["schema", "install", schemaPath, ...(o.provenance ? ["--accepted-by", o.provenance.key, "--source-commit", o.provenance.commit, "--source-repository", SOURCE_REPOSITORY] : [])]);
      if (r.status !== "ok") throw new CopyRefusal("schema_refused", codeOf(r));
      writeWhole(join(next, "made.json"), JSON.stringify(made));
      try { renameSync(next, at); } catch { throw new CopyRefusal("output_not_empty", at); }
    } catch (e) {
      rmSync(next, { recursive: true, force: true });
      throw e;
    }
    cleanNew(at);
    return new Engine(at);
  }
  call(argv: string[], stdin?: unknown): Any {
    const p = Bun.spawnSync(["ont", "--sql-store", this.dir, ...argv], { stdin: stdin === undefined ? null : Buffer.from(JSON.stringify(stdin)), env: { PATH: process.env["PATH"] ?? "", ONT_ROLE: "academy" } });
    try { return JSON.parse(p.stdout.toString() || p.stderr.toString()); } catch { throw new CopyRefusal("engine_unreadable", `${argv.slice(0, 2).join(" ")}: exit ${p.exitCode}`); }
  }
  /** The clock is the engine's own: a copy must not pretend to be older than it is. */
  batch(b: Batch, _now?: string, by?: By): BatchAnswer {
    const r = this.call(["action", "batch"], { domain: this.domain, ...by, ...b });
    if (r.status === "ok") return { ok: true, again: r.result.outcome === "already_applied", edits: r.result.items.flatMap((i: Any) => i.edits.map((e: Any) => ({ type: e.id.object_type, key: e.id.native_key, revision: e.revision }))) };
    return { ok: false, item: Number(r.item ?? r.step ?? 0), code: r.code, failed: r.failed ?? [], ...(r.parameter ? { field: r.parameter } : {}) };
  }
  all(type: string): StoredObject[] {
    const out: StoredObject[] = [];
    let continuation: unknown;
    do {
      const r = this.call(["search"], { object_type: type, limit: 200, ...(continuation ? { continuation } : {}) });
      if (r.status !== "ok") throw new CopyRefusal("store_unreadable", `${type}: ${codeOf(r)}`);
      for (const o of r.result.objects) out.push({ key: o.id.native_key, revision: String(o.head.revision ?? o.head), props: valuesOf(o.head.fields) });
      continuation = r.result.continuation;
    } while (continuation);
    return out;
  }
  fn(name: string, parameters: Record<string, unknown>): unknown {
    const r = this.call(["fn", name], { parameters });
    if (!("answer" in r)) throw new CopyRefusal("question_refused", `${name}: ${codeOf(r)}`);
    return r.answer;
  }
}
const valuesOf = (fields: Record<string, Any>): Record<string, unknown> => Object.fromEntries(Object.entries<Any>(fields).filter(([, f]) => f.kind === "value" && f.value !== null).map(([k, f]) => [k, f.value]));

/** Everything in one file and on the disk, and no side file beside it: only then may the file be taken away by its name. */
export function settle(dir: string): void {
  const file = join(dir, FILE), db = new Database(file, { readwrite: true });
  const r = db.query("PRAGMA wal_checkpoint(TRUNCATE)").get() as { busy: number };
  db.close();
  if (r.busy || ["-wal", "-shm", "-journal"].some((x) => existsSync(file + x))) throw new CopyRefusal("side_files_left", file);
  syncFile(file);
}

export interface Edit { type: string; key: string; revision: string; /** Written by this command. */ copied: boolean }
export interface Ledger { edits: Edit[]; heads: Map<string, { revision: string; retracted: boolean; fields: Record<string, unknown> }>; /** What the history says each object holds. */ told: Map<string, Record<string, unknown>> }
export const idOf = (o: { type: string; key: string }): string => `${o.type}\n${o.key}`;
const toCell = (v: unknown): string | number | null =>
  v === undefined || v === null ? null : typeof v === "boolean" ? (v ? 1 : 0) : typeof v === "object" ? canonical(v) : (v as string | number);
type SchemaView = {
  object_types: Record<string, { properties: Record<string, unknown> }>;
  link_types: Record<string, { from: string; via: string; cardinality: string }>;
  functions: Record<string, { parameters: Record<string, unknown>; sql: string; returns: { array?: unknown } }>;
};
/**
 * The file of a store of version 7, whoever wrote in it since. It is read from a copy of its own and not through the engine: the given
 * file stays byte for byte as it is, and one that lies there without its WAL mode, which the engine does not open, is read too.
 */
export class StoreFile implements Reader {
  readonly #db: Database;
  #view: Database | null = null;
  #schema: SchemaView | null = null;
  constructor(from: string, scratch: string) {
    const file = notLive(join(notMoved(from), FILE)), to = join(scratch, FILE);
    for (const x of ["", "-wal", "-journal"]) if (existsSync(file + x)) copyFileSync(file + x, to + x);
    this.#db = new Database(to, { readwrite: true });
    let version: unknown;
    try { version = (this.#db.query("SELECT max(version) AS v FROM schema_installs").get() as { v: number }).v; } catch { throw new CopyRefusal("store_unreadable", file); }
    if (version !== 7) throw new CopyRefusal("store_not_version_7", file);
  }
  all(type: string): StoredObject[] {
    return (this.#db.query("SELECT key, revision, fields FROM heads WHERE type = ? AND retracted = 0 ORDER BY key").all(type) as { key: string; revision: string; fields: string }[])
      .map((o) => ({ key: o.key, revision: o.revision, props: valuesOf(JSON.parse(o.fields) as Record<string, Any>) }));
  }
  /** Runs a schema SQL function over the live rows loaded into an in-memory SQLite view with the same object tables and link views. */
  #sql(): { db: Database; schema: SchemaView } {
    if (this.#view && this.#schema) return { db: this.#view, schema: this.#schema };
    const schema = JSON.parse(readFileSync(V7_PATH, "utf8")) as SchemaView;
    const db = new Database(":memory:");
    for (const [name, t] of Object.entries(schema.object_types)) {
      const cols = Object.keys(t.properties);
      db.run(`CREATE TABLE object_${name} (_key TEXT PRIMARY KEY, _revision TEXT, _sequence INTEGER${cols.map((c) => `, "${c}"`).join("")})`);
      const stmt = db.query(`INSERT INTO object_${name} (_key, _revision, _sequence${cols.map((c) => `, "${c}"`).join("")}) VALUES (?, ?, ?${", ?".repeat(cols.length)})`);
      for (const [i, o] of this.all(name).entries()) stmt.run(o.key, o.revision, i + 1, ...cols.map((c) => toCell(o.props[c])));
    }
    for (const [name, l] of Object.entries(schema.link_types)) {
      const key = (x: string): string => `json_extract(${x},'$.object_type') AS _to_type, json_extract(${x},'$.native_key') AS _to_key`;
      db.run(l.cardinality === "many_to_many"
        ? `CREATE VIEW link_${name} AS SELECT o._key AS _from_key, ${key("j.value")} FROM object_${l.from} AS o JOIN json_each(o."${l.via}") AS j`
        : `CREATE VIEW link_${name} AS SELECT o._key AS _from_key, ${key(`o."${l.via}"`)} FROM object_${l.from} AS o WHERE o."${l.via}" IS NOT NULL`);
    }
    this.#view = db; this.#schema = schema;
    return { db, schema };
  }
  fn(name: string, args: Record<string, unknown>): unknown {
    const { db, schema } = this.#sql(), def = schema.functions[name];
    if (!def) throw new CopyRefusal("question_refused", name);
    const bind: Record<string, string | number | null> = {};
    for (const p of Object.keys(def.parameters)) if (new RegExp(`:${p}\\b`).test(def.sql)) bind[`:${p}`] = toCell(args[p]);
    const found = db.query(def.sql).all(bind) as Record<string, unknown>[];
    return def.returns.array ? found : found.length === 1 ? Object.values(found[0]!)[0] : undefined;
  }
  /** What was done in it, action by action, beside what now stands there. */
  ledger(): Ledger {
    const edits = (this.#db.query("SELECT request_id, edits FROM action_log WHERE outcome = 'applied' ORDER BY seq").all() as { request_id: string | null; edits: string }[])
      .flatMap((a) => (JSON.parse(a.edits) as Any[]).map((e): Edit => ({ type: e.id.object_type, key: e.id.native_key, revision: e.revision, copied: OURS.test(a.request_id ?? "") })));
    const heads = new Map((this.#db.query("SELECT type, key, revision, retracted, fields FROM heads").all() as Any[]).map((h) => [idOf(h), { revision: h.revision as string, retracted: h.retracted === 1, fields: JSON.parse(h.fields) as Record<string, unknown> }]));
    const told: Ledger["told"] = new Map();
    // Each row says what it changed: a member that is null is gone, and after a retraction all begins anew.
    for (const h of this.#db.query("SELECT type, key, change, fields FROM history ORDER BY sequence").all() as Any[]) {
      const next = { ...told.get(idOf(h)), ...JSON.parse(h.fields) as Record<string, unknown> };
      told.set(idOf(h), h.change === "retraction" ? {} : Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null)));
    }
    return { edits, heads, told };
  }
  close(): void { this.#view?.close(); this.#db.close(); }
}

// ---- Writing by difference -----------------------------------------------------------------------------------
export interface Drift { type: string; key: string; fields: string[] }
export interface Written { actions: number; batches: number; steps: number; there: number; drift: Drift[] }
/** The request ids of this command, and nobody else's: by them its own actions are told from later ones. */
const OURS = /^copy-[0-9a-f]{40}\/\d+$/;
/**
 * R56. What version 6 holds he said in the terminal, and an object that has no place for that (a reminder, a talk) has it in the log. What
 * the copy put together itself is never his word.
 */
const BY: Record<Step["of"], By> = { "version 6": { agent: TEACHER, session: DEVICE }, sources: { agent: TOOL.replace("/", "."), session: DEVICE } };
/** Only these may be written over: the store takes a later reading of the same thing in place of the earlier. */
const REPLACEABLE = new Set(["student", "textbook_binding", "observation", "lesson_note", "teacher", "item", "item_type", "calendar_day"]);
const same = (a: unknown, b: unknown): boolean => canonical(a ?? null) === canonical(b ?? null);
export const differing = (want: Record<string, unknown>, have: Record<string, unknown>, not: readonly string[] = []): string[] =>
  [...new Set([...Object.keys(want), ...Object.keys(have)])].filter((k) => !not.includes(k) && !same(want[k], have[k])).sort();

/**
 * Once more when the store refuses: a run that was killed leaves its last call of the engine behind, and what that one wrote after this
 * run had looked is refused here as a thing that is there. The second look finds it. What is truly wrong is refused again.
 */
export function write(t: Target, steps: readonly Step[], clocked: Readonly<Record<string, readonly string[]>>, now: string): Written {
  try { return writeOnce(t, steps, clocked, now); } catch (e) {
    if (!(e instanceof CopyRefusal && e.code === "store_refused")) throw e;
    return writeOnce(t, steps, clocked, now);
  }
}
function writeOnce(t: Target, steps: readonly Step[], clocked: Readonly<Record<string, readonly string[]>>, now: string): Written {
  const have = new Map<string, Map<string, StoredObject>>();
  for (const type of new Set(steps.flatMap((s) => s.makes.map((m) => m.type)))) have.set(type, new Map(t.all(type).map((o) => [keyIn(type, o), o])));
  const out: Written = { actions: 0, batches: 0, steps: 0, there: 0, drift: [] };
  let now64: StoreAction[] = [], saw: string[] = [], bytes = 0, of: Step["of"] = "version 6";
  const send = (): void => {
    if (!now64.length) return;
    const actions = now64.map((a, i) => ({ ...a, request_id: String(i + 1) }));
    // With the revisions it lays its content over: the same content a second time, after another came between, is a new request.
    const id = `copy-${createHash("sha256").update(canonical({ actions, saw })).digest("hex").slice(0, 40)}`;
    const r = t.batch({ request_id: id, actions }, now, BY[of]);
    if (!r.ok) {
      const at = now64[r.item] ?? now64[0]!;
      // The key can hold an LMS number and stays out of the message.
      throw new CopyRefusal("store_refused", `${at.action_type}: ${r.code}${r.failed.length ? ` (${r.failed.join(", ")})` : ""}${r.field ? ` ${r.field}` : ""}`);
    }
    out.actions += now64.length; out.batches++; now64 = []; saw = []; bytes = 0;
  };
  for (const s of steps) {
    const found = s.makes.map((m) => have.get(m.type)!.get(m.key)), wrong = s.makes.flatMap((m, i) => { const h = found[i]; const f = h ? differing(m.props, h.props, clocked[m.type]) : []; return f.length ? [{ type: m.type, key: m.key, fields: f }] : []; });
    if (found.every(Boolean) && !wrong.length) { out.there++; continue; }
    if (found.some(Boolean) && !s.makes.every((m) => REPLACEABLE.has(m.type))) { out.drift.push(...wrong); continue; }
    const size = Buffer.byteLength(JSON.stringify(s.actions)) + 200 * s.actions.length;
    // The engine makes the key of a verdict out of the request id, and that out of what is sent: alone in its batch it gets the same key
    // wherever an earlier run was cut.
    const alone = s.makes.some((m) => /^(item|section)_verdict$/.test(m.type));
    if (alone || now64.length + s.actions.length > 64 || bytes + size > 48_000 || s.of !== of) send();
    of = s.of;
    now64.push(...s.actions); saw.push(...found.flatMap((o) => (o ? [o.revision] : []))); bytes += size; out.steps++;
    if (alone) send();
  }
  send();
  return out;
}

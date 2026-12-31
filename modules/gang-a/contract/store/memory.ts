/**
 * A store in memory that runs the schema file itself: its criteria, its rules and its SQL texts, over Bun's
 * SQLite. It holds no rule of its own, so it cannot disagree with the schema; `schema/try/rules.ts` runs the
 * same batches here and on the real engine and compares every answer.
 * For tests, rehearsal and work without `ont`, and for the one question whose answer is too long for the engine (`service/clinic-sources.ts`).
 * It keeps nothing and knows no roles.
 */
import { Database, type SQLQueryBindings, type Statement } from "bun:sqlite";
import { canonical } from "../effect/approval.ts";
import type { StoreAction } from "../effect/store.ts";
import type { StoreRef } from "../keys.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- the schema file is data, checked by `ont schema check`
export interface Batch { request_id: string; actions: (StoreAction & { request_id: string; expected?: { id: StoreRef; revision: string }[] })[] }
export type BatchAnswer =
  | { ok: true; again: boolean; edits: { type: string; key: string; revision: string }[] }
  /** `failed` lists the codes of the criteria that said no; `code` is then `submission_criteria`. */
  | { ok: false; item: number; code: string; failed: string[]; field?: string };
export interface StoredObject { key: string; revision: string; props: Record<string, unknown> }

class Refusal extends Error {
  constructor(readonly code: string, readonly failed: string[] = [], readonly field?: string) { super(code); }
}
/** A comparison with nothing on one side is neither true nor false; the engine refuses it (action.md R85). */
class Unevaluable extends Error {}

export class MemoryStore {
  readonly #db: Database;
  /** Each text is prepared once: `Database.query` keeps only twenty of them, and the schema has hundreds. */
  readonly #prepared = new Map<string, Statement>();
  #done: Map<string, { said: string; answer: BatchAnswer }> = new Map();
  #acts = 0;
  #sequence = 0;
  /** What a function answered since the last batch: it reads the store and what it is asked with, nothing else. */
  readonly #answers = new Map<string, unknown>();

  /** With `like`: a store of its own that holds what that one holds now, without building the tables and pressing it all again. */
  constructor(readonly schema: Any, like?: MemoryStore) {
    if (like) {
      this.#db = Database.deserialize(like.#db.serialize());
      this.#done = new Map(like.#done); this.#acts = like.#acts; this.#sequence = like.#sequence;
      return;
    }
    this.#db = new Database(":memory:");
    // Each object at each revision, for `was`. In the database, so that a batch that is rolled back leaves none.
    this.#db.run("CREATE TABLE was (id TEXT, revision TEXT, props TEXT, PRIMARY KEY (id, revision))");
    for (const [name, t] of Object.entries<Any>(schema.object_types))
      this.#db.run(`CREATE TABLE object_${name} (_key TEXT PRIMARY KEY, _revision TEXT, _sequence INTEGER, ${Object.keys(t.properties).map((c) => `"${c}"`).join(", ")})`);
    for (const [name, l] of Object.entries<Any>(schema.link_types)) {
      const key = (x: string) => `json_extract(${x},'$.object_type') AS _to_type, json_extract(${x},'$.native_key') AS _to_key`;
      this.#db.run(l.cardinality === "many_to_many"
        ? `CREATE VIEW link_${name} AS SELECT o._key AS _from_key, ${key("j.value")} FROM object_${l.from} AS o JOIN json_each(o."${l.via}") AS j`
        : `CREATE VIEW link_${name} AS SELECT o._key AS _from_key, ${key(`o."${l.via}"`)} FROM object_${l.from} AS o WHERE o."${l.via}" IS NOT NULL`);
    }
  }

  copy(): MemoryStore { return new MemoryStore(this.schema, this); }
  #query(sql: string): Statement {
    let s = this.#prepared.get(sql);
    if (!s) this.#prepared.set(sql, s = this.#db.prepare(sql));
    return s;
  }

  /** All or nothing, as `ont action batch`. The same request id with the same content answers as before. */
  batch(b: Batch, now: string): BatchAnswer {
    const said = canonical(b.actions.map((a) => ({ ...a, parameters: clean(a.parameters) })));
    const before = this.#done.get(b.request_id);
    if (before) return before.said === said && before.answer.ok ? { ...before.answer, again: true } : { ok: false, item: 0, code: "request_id_reused", failed: [] };
    if (b.actions.length < 1 || b.actions.length > 64) return { ok: false, item: 0, code: "invalid_request", failed: [], field: "/actions" };
    const edits: { type: string; key: string; revision: string }[] = [];
    const acts = this.#acts;
    this.#answers.clear();
    this.#db.run("BEGIN");
    for (const [item, a] of b.actions.entries()) {
      try {
        edits.push(...this.#apply(a, a.expected ?? [], now));
      } catch (e) {
        this.#db.run("ROLLBACK");
        this.#acts = acts;
        if (e instanceof Unevaluable) return { ok: false, item, code: "criterion_not_evaluable", failed: [] };
        if (!(e instanceof Refusal)) throw e;
        return { ok: false, item, code: e.code, failed: e.failed, ...(e.field ? { field: e.field } : {}) };
      }
    }
    this.#db.run("COMMIT");
    const answer: BatchAnswer = { ok: true, again: false, edits };
    this.#done.set(b.request_id, { said, answer });
    return answer;
  }

  /** `ont scenario`: each step sees the ones before it, a refused step does not stop the next, nothing is kept. */
  scenario(steps: readonly StoreAction[], now: string): { ok: boolean; code: string; failed: string[] }[] {
    const acts = this.#acts;
    this.#db.run("BEGIN");
    const answers = steps.map((a) => {
      this.#db.run("SAVEPOINT step");
      try {
        this.#apply(a, [], now);
        return { ok: true, code: "", failed: [] };
      } catch (e) {
        this.#db.run("ROLLBACK TO step");
        if (e instanceof Unevaluable) return { ok: false, code: "criterion_not_evaluable", failed: [] };
        if (!(e instanceof Refusal)) throw e;
        return { ok: false, code: e.code, failed: e.failed };
      } finally {
        this.#db.run("RELEASE step");
      }
    });
    this.#db.run("ROLLBACK");
    this.#acts = acts;
    return answers;
  }

  /** `ont fn <name>`. The service asks the same of an unchanged store at each beat; inside a batch every question is asked anew. */
  fn(name: string, args: Record<string, unknown> = {}): Any {
    if (this.#db.inTransaction) return this.#fn(name, args);
    const asked = `${name} ${canonical(args)}`;
    if (!this.#answers.has(asked)) this.#answers.set(asked, this.#fn(name, args));
    return structuredClone(this.#answers.get(asked));
  }
  #fn(name: string, args: Record<string, unknown>): Any {
    const def = this.schema.functions[name];
    if (!def) throw new Refusal("unknown_function");
    // The engine looks at the types of what a function is asked with, also inside a criterion.
    for (const [p, d] of Object.entries<Any>(def.parameters)) if (args[p] === undefined || args[p] === null ? d.required : !this.#valid(d.type, args[p])) throw new Refusal("invalid_parameter", [], p);
    const bind: Record<string, string | number | null> = {};
    for (const p of Object.keys(def.parameters)) if (new RegExp(`:${p}\\b`).test(def.sql)) bind[`:${p}`] = toCell(args[p]) as string | number | null;
    const found = this.#query(def.sql).all(bind) as Record<string, unknown>[];
    // The engine takes an answer only with every member that is declared, each of its type: an empty cell is an error of the function (fn.md R30).
    const answer = def.returns.array ? found : found.length === 1 ? Object.values(found[0]!)[0] : undefined;
    if (!this.#valid(def.returns, answer)) throw new Refusal("function_answer_invalid", [], name);
    return answer;
  }

  /** How SQLite would run a function; the test looks for a look-up made for each row. */
  explain(name: string): string[] {
    return (this.#query(`EXPLAIN QUERY PLAN ${this.schema.functions[name].sql}`).all() as { detail: string }[]).map((r) => r.detail);
  }

  /** Objects as another store holds them, for a question that is put here in its place. No rule is asked: they stand there already. */
  take(type: string, objects: readonly StoredObject[]): void {
    const cols = Object.keys(this.schema.object_types[type].properties);
    const put = this.#query(`INSERT OR REPLACE INTO object_${type} (_key, _revision, _sequence, ${cols.map((c) => `"${c}"`).join(", ")}) VALUES (?, ?, ?${", ?".repeat(cols.length)})`);
    for (const o of objects) put.run(o.key, o.revision, ++this.#sequence, ...cols.map((c) => toCell(o.props[c])));
    this.#answers.clear();
  }

  get(type: string, key: string): StoredObject | null {
    const r = this.#query(`SELECT * FROM object_${type} WHERE _key = ?`).get(key) as Record<string, unknown> | null;
    if (!r) return null;
    const defs = this.schema.object_types[type].properties;
    const props = Object.entries(r).filter(([k, v]) => !k.startsWith("_") && v !== null).map(([k, v]) => [k, this.#fromCell(defs[k].type, v)]);
    return { key, revision: r["_revision"] as string, props: Object.fromEntries(props) };
  }
  was(type: string, key: string, revision: string): StoredObject | null {
    const r = this.#query("SELECT props FROM was WHERE id = ? AND revision = ?").get(`${type}:${key}`, revision) as { props: string } | null;
    return r && { key, revision, props: JSON.parse(r.props) as Record<string, unknown> };
  }
  corrected(decision: string): boolean {
    return this.#query("SELECT 1 FROM link_lesson_decision_supersedes WHERE _to_key = ? LIMIT 1").get(decision) !== null;
  }
  keys(type: string): string[] {
    return (this.#query(`SELECT _key FROM object_${type} ORDER BY _key`).all() as { _key: string }[]).map((r) => r._key);
  }

  #fromCell(type: Any, v: unknown): unknown {
    if (this.#base(type) === "boolean") return v === 1;
    return typeof type === "object" && !type.value_type ? JSON.parse(v as string) : v;
  }
  #base(type: Any): string { return typeof type === "string" ? type : type.value_type ? this.schema.value_types[type.value_type].base : "json"; }

  #valid(type: Any, v: unknown, max?: number): boolean {
    if (typeof type === "object") {
      if (type.array) return Array.isArray(v) && v.every((x) => this.#valid(type.array, x));
      if (type.struct) return typeof v === "object" && v !== null && Object.keys(v).length === Object.keys(type.struct).length && Object.entries(v).every(([k, x]) => k in type.struct && this.#valid(type.struct[k], x));
      if (type.ref) return typeof v === "object" && v !== null && (v as Any).object_type === type.ref && typeof (v as Any).native_key === "string" && (v as Any).native_key.length > 0;
      const d = this.schema.value_types[type.value_type];
      return this.#valid(d.base, v, max) && (!d.enum || d.enum.includes(v)) && (!d.pattern || new RegExp(d.pattern).test(String(v)));
    }
    if (type === "integer") return Number.isSafeInteger(v);
    if (type === "boolean") return typeof v === "boolean";
    if (typeof v !== "string" || (max !== undefined && Buffer.byteLength(v) > max)) return false;
    if (type === "decimal") return /^-?[0-9]+(\.[0-9]+)?$/.test(v);
    if (type === "date") return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
    return true;
  }

  #apply(a: StoreAction, expected: readonly { id: StoreRef; revision: string }[], now: string) {
    const def = this.schema.action_types[a.action_type];
    if (!def) throw new Refusal("unknown_action");
    const given = clean(a.parameters);
    for (const n of Object.keys(given)) if (!def.parameters[n]) throw new Refusal("invalid_parameter", [], n);
    for (const [n, d] of Object.entries<Any>(def.parameters)) {
      if (given[n] === undefined) { if (d.required) throw new Refusal("invalid_parameter", [], n); continue; }
      if (!this.#valid(d.type, given[n], d.max_bytes)) throw new Refusal("invalid_parameter", [], n);
    }
    for (const e of expected) {
      const o = this.get(e.id.object_type, e.id.native_key);
      if (!o) throw new Refusal("rule_reference_unavailable");
      if (o.revision !== e.revision) throw new Refusal("revision_conflict", [], `${e.id.object_type}:${e.id.native_key}`);
    }
    const failed = def.submission_criteria.filter((c: Any) => !this.#holds(c, given, now)).map((c: Any) => c.code);
    if (failed.length) throw new Refusal("submission_criteria", failed);

    const id = `act-${String(++this.#acts).padStart(6, "0")}`;
    const edits: { type: string; key: string; revision: string }[] = [];
    // Values come from the state before the action, whatever an earlier rule of it changed (action.md R47).
    const planned = def.rules.map((rule: Any) => {
      const set = Object.entries(rule.set).map(([k, v]) => {
        const x = this.#value(v, given, now);
        // An optional parameter that was left out leaves the property as it is; a property that is not there is refused (action.md R50).
        if (x === undefined && typeof v === "string" && v.includes(".")) throw new Refusal("rule_value_unavailable");
        return [k, x] as const;
      }).filter(([, v]) => v !== undefined);
      return { rule, set };
    });
    for (const { rule, set } of planned) {
      const type = rule.create_object ?? rule.create_or_modify_object ?? rule.modify_object;
      const t = this.schema.object_types[type];
      const named = Object.entries<Any>(def.parameters).filter(([, d]) => d.type?.ref === type && (rule.modify_object || d.required));
      const target = rule.modify_object ? this.#target(type, named, given, def) : t.primary_key.from === "$action_id" ? id : (given[named[0]![0]] as StoreRef).native_key;
      const there = this.get(type, target);
      if (rule.modify_object && !there) throw new Refusal("rule_reference_unavailable");
      if (rule.create_object && there) throw new Refusal("revision_conflict");
      for (const [k, v] of set) if (!this.#valid(t.properties[k].type, v, t.properties[k].max_bytes)) throw new Refusal("schema_violation", [], k);
      if (!there) for (const [k, d] of Object.entries<Any>(t.properties)) if (d.required && !set.some(([s]: readonly [string, unknown]) => s === k)) throw new Refusal("schema_violation", [], k);
      if (set.length === 0) continue;
      const revision = `${id}#${edits.length}`;
      const next: Record<string, unknown> = { ...there?.props, ...Object.fromEntries(set) };
      const cols = Object.keys(next);
      this.#query(`INSERT OR REPLACE INTO object_${type} (_key,_revision,_sequence${cols.map((c) => `,"${c}"`).join("")}) VALUES (?,?,?${",?".repeat(cols.length)})`)
        .run(target, revision, ++this.#sequence, ...cols.map((c) => toCell(next[c])));
      this.#query("INSERT INTO was VALUES (?,?,?)").run(`${type}:${target}`, revision, JSON.stringify(next));
      edits.push({ type, key: target, revision });
    }
    return edits;
  }

  /** The object a modify rule means: the one parameter of that type, `this` when there are several. */
  #target(type: string, named: [string, Any][], given: Record<string, unknown>, def: Any): string {
    const one = named.length === 1 ? named[0]! : named.find(([n]) => n === "this") ?? named.find(([n]) => n === type) ?? named[0]!;
    if (!one || !def.parameters[one[0]]) throw new Refusal("rule_reference_unavailable");
    return (given[one[0]] as StoreRef).native_key;
  }

  #value(v: unknown, given: Record<string, unknown>, now: string): unknown {
    if (v === "$now") return now;
    if (typeof v === "string" && v.startsWith("$")) {
      const [name, prop] = v.slice(1).split(".") as [string, string?];
      const x = given[name];
      if (!prop || x === undefined) return x;
      const o = this.get((x as StoreRef).object_type, (x as StoreRef).native_key);
      if (!o) throw new Refusal("rule_reference_unavailable");
      return o.props[prop];
    }
    if (typeof v === "object" && v !== null && "fn" in v) {
      const call = v as { fn: string; args?: Record<string, unknown> };
      const args = Object.entries(call.args ?? {}).map(([k, x]) => [k, this.#value(x, given, now)] as const);
      if (args.some(([, x]) => x === undefined)) throw new Unevaluable();
      return this.fn(call.fn, Object.fromEntries(args));
    }
    return v;
  }

  #holds(c: Any, given: Record<string, unknown>, now: string): boolean {
    if (c.all) { for (const x of c.all) if (!this.#is(x, given, now)) return false; return true; }
    // `any` and `none` look at every operand, so one that cannot be decided is never hidden (action.md R72).
    if (c.any) return (c.any as Any[]).map((x) => this.#is(x, given, now)).includes(true);
    return !(c.none as Any[]).map((x) => this.#is(x, given, now)).includes(true);
  }
  #is(c: Any, given: Record<string, unknown>, now: string): boolean {
    if (c.all || c.any || c.none) return this.#holds(c, given, now);
    if (c.present) return this.#value(c.present, given, now) !== undefined;
    if (c.exists) {
      const x = this.#value(c.exists, given, now) as StoreRef | undefined;
      return x !== undefined && (x.object_type === undefined || this.get(x.object_type, x.native_key) !== null);
    }
    if (c.linked) {
      const x = this.#value(c.linked.from, given, now) as StoreRef;
      const [name] = Object.entries<Any>(this.schema.link_types).find(([, l]) => l.names.reverse === c.linked.link)!;
      return this.#query(`SELECT 1 FROM link_${name} WHERE _to_key = ? AND _to_type = ? LIMIT 1`).get(x.native_key, x.object_type) !== null;
    }
    const [name, [l, r]] = Object.entries<Any>(c)[0]!;
    const a = this.#value(l, given, now);
    const b = Array.isArray(r) ? r : this.#value(r, given, now);
    if (a === undefined || b === undefined) throw new Unevaluable();
    if (name === "in") return (b as unknown[]).includes(a);
    if (name === "eq" || name === "ne") return (canonical(a) === canonical(b)) === (name === "eq");
    const less = (a as number) < (b as number), same = a === b;
    return name === "lt" ? less : name === "le" ? less || same : name === "gt" ? !less && !same : !less;
  }
}

const clean = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
function toCell(v: unknown): SQLQueryBindings {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  // As the engine keeps it, members in order: a function that hands on a list or an object as text gives the same text in both.
  return typeof v === "object" ? canonical(v) : (v as string | number);
}

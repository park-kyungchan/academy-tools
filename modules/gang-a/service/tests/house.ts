/** A whole service for a test: an invented class, a store that can be stopped, and pages that know only what they are told. */
import { appendFileSync, chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "../../contract/canonical.ts";
import { scratch } from "../../contract/job/scratch.ts";
import { OPENED, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { DAY, timeAt } from "../../contract/invented/day.ts";
import { draftOf, seed, type PlayStore } from "../../contract/invented/play.ts";
import { event, type Board, type EffectLine, type PressAnswer, type ServerEvent } from "../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../contract/messages/press.ts";
import type { JournalLine } from "../../contract/effect/restore.ts";
import type { StoreRef } from "../../contract/keys.ts";
import { engineIsHere, ScratchEngine } from "../../contract/schema/try/engine.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import type { Batch, BatchAnswer, StoredObject } from "../../contract/store/memory.ts";
import { startService, type Parts, type Service } from "../service.ts";
import { serviceSettings, type ServiceSettings } from "../settings.ts";
import { OntStore, StoreAway, type Store } from "../store.ts";

export { engineIsHere };
type Row = Board["rows"][number];
export const LOGIN = "teacher@tailnet.invalid", ORIGIN = "https://gang-a.invalid";

/** The draft behind a press of the day, as the day says it, without a view that was opened for it. */
export const dayDraft: NonNullable<Parts["draft"]> = (p) => draftOf(DAY.find((s): s is ReturnType<typeof stepOf> => s.by === "teacher" && s.press.tap === p.tap) ?? stepOf("tap-save-altair"), p);
/** What stands on the LMS at the press that keeps it. */
const dayThere: NonNullable<Parts["there"]> = (what, object) => DAY.flatMap((s) => (s.by === "teacher" && s.there && s.press.do === "keep_there" && s.press.what === what && s.press.object === object ? [s.there] : []))[0] ?? null;
/** `gone`: it does not begin. `deaf`: it takes a batch, and the answer is lost; reading goes on. */
export type Mood = "here" | "gone" | "deaf";
export interface Behind { store: Store; /** Each beat of the real engine is a process. */ beatMs: number; play: PlayStore & { fn(name: string, args: Record<string, unknown>): unknown }; mood(m: Mood): void; calls: string[]; end(): void; /** Only of the store in memory. */ breaksAt?: Set<string> }

export class MemoryOnt implements Store {
  now: Mood = "here"; seq = 100;
  readonly calls: string[] = [];
  /** Batches it breaks off at, as an engine with a fault would: `all`, or those of these taps. */
  readonly breaksAt = new Set<string>();
  constructor(public m: ReturnType<typeof memoryStore>, readonly clock: () => Date, readonly slow: () => Promise<void>) {}
  async #ask<T>(name: string, what: () => T): Promise<T> {
    this.calls.push(name);
    await this.slow();
    if (this.now === "gone") throw new StoreAway("store_not_found", true);
    const r = what();
    if (this.now === "deaf" && name.startsWith("batch")) throw new StoreAway("killed_or_timed_out", false);
    return r;
  }
  write(b: Batch, now: string): BatchAnswer { const a = this.m.batch(b, now); if (a.ok && !a.again) this.seq += b.actions.length; return a; }
  batch(b: Batch): Promise<BatchAnswer> { if (this.now !== "gone" && (this.breaksAt.has("all") || this.breaksAt.has(b.request_id))) { this.calls.push(`broke ${b.request_id}`); return Promise.reject(new StoreAway("store_failure", false)); } return this.#ask(`batch ${b.request_id}`, () => this.write(b, this.clock().toISOString().replace(/\.\d+Z/, "Z"))); }
  applied(tap: string): Promise<boolean> {
    // The store in memory has no log to ask; an unknown action under the same id tells: used, or not known.
    return this.#ask("applied", () => { const a = this.m.batch({ request_id: tap, actions: [{ request_id: "1", action_type: "no such action", parameters: {} }] }, "2027-01-01T00:00:00Z"); return !a.ok && a.code === "request_id_reused"; });
  }
  fn(name: string, p: Record<string, unknown>): Promise<unknown> { return this.#ask(name, () => this.m.fn(name, p) as unknown); }
  get(type: string, key: string): Promise<StoredObject | null> { return this.#ask(`get ${type}`, () => this.m.get(type, key)); }
  was(type: string, key: string, revision: string): Promise<StoredObject | null> { return this.#ask(`was ${type}`, () => this.m.was(type, key, revision)); }
  any(type: string): Promise<boolean> { return this.#ask(`any ${type}`, () => this.m.keys(type).length > 0); }
  naming(type: string, member: string, to: StoreRef): Promise<StoredObject[]> { return this.#ask(`naming ${type}`, () => this.m.keys(type).map((k) => this.m.get(type, k)!).filter((o) => canonical(o.props[member]) === canonical(to))); }
  namingWhole(type: string, member: string, to: StoreRef, limit = 1000): Promise<{ objects: StoredObject[]; whole: boolean }> {
    return this.#ask(`naming ${type}`, () => {
      const all = this.m.keys(type).map((k) => this.m.get(type, k)!).filter((o) => canonical(o.props[member]) === canonical(to));
      return { objects: all.slice(0, limit), whole: all.length <= limit };
    });
  }
  lastSeq(): Promise<number> { return this.#ask("lastSeq", () => this.seq); }
}

/** A store begins with every kind of effect locked (contract R17). The day opens them itself; every other test comes after that. */
const opened = (): Batch => ({ request_id: OPENED.name, actions: OPENED.actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) });
export function memory(clock: () => Date, slow: () => Promise<void> = () => Promise.resolve(), locked = false): Behind {
  const m = memoryStore();
  if (!locked) m.batch(opened(), SEED_TIME);
  const s = new MemoryOnt(m, clock, slow);
  return { store: s, beatMs: 50, calls: s.calls, breaksAt: s.breaksAt, mood: (x) => { s.now = x; }, end: () => {}, play: { batch: (b, now) => s.write(b, now), get: (t, k) => s.m.get(t, k), was: (t, k, r) => s.m.was(t, k, r), corrected: (d) => s.m.corrected(d), fn: (n, a) => s.m.fn(n, a) as unknown } };
}
/** The real engine on a scratch store. It goes away as it would on the host: its directory is not there, or its process dies. */
export function real(clock: (() => Date) | undefined, dir: string, postgres?: string, locked = false): Behind {
  const e = new ScratchEngine(V7_PATH, postgres), lost = join(dir, "deaf"), ont = join(dir, "ont");
  seed(e);
  if (!locked) e.batch(opened(), SEED_TIME);
  writeFileSync(ont, `#!/bin/sh\ncase "$*" in *batch*) if [ -e ${lost} ]; then ${Bun.which("ont")} "$@" >/dev/null; kill -9 $$; fi;; esac\nexec ${Bun.which("ont")} "$@"\n`);
  chmodSync(ont, 0o700);
  let away = false;
  const store = new OntStore({ ont, dir: e.dir, ...(clock ? { now: clock } : {}) }), calls: string[] = [];
  return {
    store, beatMs: 1500, calls, play: e, end: () => rmSync(e.dir, { recursive: true, force: true }),
    mood: (m) => {
      if ((m === "gone") !== away) { renameSync(away ? `${e.dir}.away` : e.dir, away ? e.dir : `${e.dir}.away`); away = !away; }
      if (m === "deaf") writeFileSync(lost, ""); else rmSync(lost, { force: true });
    },
  };
}

export class House {
  /** Minutes of the invented day. */
  min = 0;
  service!: Service;
  readonly dir = scratch("house");
  readonly clock = (): Date => new Date(timeAt(this.min));
  readonly settings: ServiceSettings = serviceSettings.parse({ socket: join(this.dir, "s"), store: join(this.dir, "none"), state: join(this.dir, "state"), origin: ORIGIN, logins: { [LOGIN]: TEACHER }, effects: "on", journal: join(this.dir, "runner", "journal") });
  behind: Behind;
  readonly #pages: Page[] = [];
  constructor(make: (h: House) => Behind = (h) => memory(h.clock)) {
    this.behind = make(this);
    mkdirSync(join(this.dir, "runner"));
    this.runner({ at: timeAt(0), is: "new" }, { at: timeAt(0), is: "restored", since: "", restore: "" });
  }
  /** Lines that the runner writes into its own file. */
  runner(...lines: JournalLine[]): void { for (const l of lines) appendFileSync(this.settings.journal, `${JSON.stringify(l)}\n`); }
  async open(parts: Parts = {}): Promise<this> { this.service = await startService(this.settings, { store: this.behind.store, now: this.clock, beatMs: this.behind.beatMs, draft: dayDraft, there: dayThere, ...parts }); return this; }
  /** Stops it and begins again on the same files. */
  async again(parts: Parts = {}): Promise<void> { await this.service.stop(); await this.open(parts); }
  async close(): Promise<void> { for (const p of this.#pages) p.leave(); await this.service.stop(); this.behind.end(); rmSync(this.dir, { recursive: true, force: true }); }

  ask(path: string, o: { method?: string; body?: unknown; headers?: Record<string, string | null> } = {}): Promise<Response> {
    const headers = Object.entries({ "tailscale-user-login": LOGIN, origin: ORIGIN, ...o.headers }).filter((h): h is [string, string] => h[1] !== null);
    return fetch(`http://gang-a${path}`, { unix: this.settings.socket, method: o.method ?? (o.body === undefined ? "GET" : "POST"), headers, ...(o.body === undefined ? {} : { body: o.body instanceof Uint8Array || typeof o.body === "string" ? o.body : JSON.stringify(o.body) }) } as RequestInit);
  }
  async press(p: Press): Promise<PressAnswer> { return (await (await this.ask("/api/press", { body: p })).json()) as PressAnswer; }
  async board(part: 1 | 2 = 1): Promise<Board> { return (await (await this.ask(`/api/board?day=${TODAY}&part=${part}`)).json()) as Board; }
  page(part: 1 | 2 = 1): Page { const p = new Page(this, part); this.#pages.push(p); return p; }
  revision(id: string): string { return this.behind.play.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""; }
}

/** A page: it has a board only from what the events told it. */
export class Page {
  readonly rows = new Map<string, Row>(); readonly effects = new Map<string, EffectLine>(); readonly got: ServerEvent[] = [];
  last = 0; store = ""; strays: string[] = []; aside: string[] = [];
  #line: AbortController | null = null; #reads: Promise<void> = Promise.resolve();
  constructor(readonly house: House, readonly part: 1 | 2, readonly day: string | null = TODAY) {}
  async come(after: number | null = this.last || null): Promise<this> {
    this.#line = new AbortController();
    const r = await fetch(`http://gang-a/api/events?part=${this.part}${this.day === null ? "" : `&day=${this.day}`}`, { unix: this.house.settings.socket, signal: this.#line.signal, headers: { "tailscale-user-login": LOGIN, ...(after === null ? {} : { "last-event-id": String(after) }) } } as RequestInit);
    if (r.status !== 200) throw new Error(`events: ${r.status}`);
    this.#reads = this.#read(r.body!).catch(() => {});
    return this;
  }
  async leave(): Promise<void> { this.#line?.abort(); await this.#reads; }
  async #read(body: ReadableStream<Uint8Array>): Promise<void> {
    const text = new TextDecoder();
    let held = "";
    for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
      held += text.decode(part, { stream: true });
      for (let end = held.indexOf("\n\n"); end >= 0; end = held.indexOf("\n\n")) {
        const data = held.slice(0, end).split("\n").find((l) => l.startsWith("data: "));
        held = held.slice(end + 2);
        if (data) this.#hear(event.parse(JSON.parse(data.slice(6))));
      }
    }
  }
  #hear(e: ServerEvent): void {
    this.got.push(e);
    this.last = e.seq;
    if (e.is === "board") { this.rows.clear(); for (const r of e.board.rows) this.rows.set(`${r.part}|${r.key}`, r); this.store = e.board.store; this.#beside(e.board); }
    if (e.is === "beside") this.#beside(e);
    if (e.is === "rows") { for (const r of e.put) this.rows.set(`${r.part}|${r.key}`, r); for (const g of e.gone) this.rows.delete(`${g.part}|${g.key}`); }
    if (e.is === "effect") this.effects.set(e.line.effect, e.line);
    if (e.is === "health") this.store = e.store;
  }
  #beside(b: Pick<Board, "strays" | "aside">): void { this.strays = b.strays.map((x) => x.key); this.aside = b.aside.map((x) => x.tap); }
  /** What it shows, for comparing with a board that was just read. */
  get shown(): string { return shownOf([...this.rows.values()]); }
}
/** Without `copied`: the board row of the contract does not have that member yet (messages/api.ts:9), so a page never sees it. */
export const shownOf = (rows: readonly Row[]): string => canonical(rows.map((r) => canonical({ ...r, copied: undefined })).sort());

export async function until(what: string, is: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const end = performance.now() + ms;
  while (!(await is())) { if (performance.now() > end) throw new Error(`not within ${ms} ms: ${what}`); await Bun.sleep(10); }
}

let n = 0;
/** A note is the smallest tap: it needs nothing that is there before. */
export const note = (text = "a thought", tap = `tap-note-${String(++n).padStart(4, "0")}`): Press => pressSchema.parse({ do: "keep_note", tap, at: timeAt(1), device: "phone", saw: {}, kind: "thought", way: "typed", text });
export const stepOf = (tap: string): Extract<(typeof DAY)[number], { by: "teacher" }> => DAY.find((s): s is Extract<(typeof DAY)[number], { by: "teacher" }> => s.by === "teacher" && s.press.tap === tap)!;

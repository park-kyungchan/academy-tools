/**
 * The runner in a house of its own: the store in memory, the false edu-ops, real files, and a clock that only moves when somebody waits.
 * `dieAt` kills it at one of its steps, as SIGKILL would: whatever its code still does after that reaches nobody.
 */
import { copyFileSync, truncateSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { answer, modes, type Answer } from "../../contract/fake/edu-ops.ts";
import { effectKey } from "../../contract/keys.ts";
import type { Run } from "../../contract/job/carry-out.ts";
import { scratch } from "../../contract/job/scratch.ts";
import { NUMBER_SEEN } from "../../contract/effect/rules.ts";
import type { Effect } from "../../contract/effect/states.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import type { Batch, MemoryStore } from "../../contract/store/memory.ts";
import { fromResults, type TestRow } from "../../contract/store/from-results.ts";
import { OPENED, PUPILS, TEACHER } from "../../contract/invented/class.ts";
import type { PlannedPress } from "../../contract/invented/day.ts";
import { ended, recorded, recordings } from "../../contract/recordings/read.ts";
import type { EffectKind } from "../../contract/vocabulary.ts";
import { Rig } from "../../contract/tests/rig.ts";
import { Files } from "../files.ts";
import { Journal, type Line } from "../journal.ts";
import { line } from "../log.ts";
import { Turns } from "../resources.ts";
import { Runner } from "../runner.ts";
import { Says } from "../says.ts";
import { StoreAway, type RunnerStore } from "../store.ts";
import { pressEach, type Who } from "./presses.ts";

export class Killed extends Error {}
const S = 1000;
/** Every command says it in these words. */
const HELD = ended(recorded(recordings(), "dailyrecord.get", "busy"));

export class House {
  readonly rig = new Rig();
  readonly state = scratch("state"); readonly plans = scratch("plans");
  /** The setting of the host. Which kinds are open stands in the store: `opened` opens them all, `opens` leaves one of them to one pupil. */
  effects: "on" | "off" = "on";
  addresses: Record<string, string> = { ...this.rig.settings };
  /** Presses that the runner has not come to yet: they stand in the store, and its queue does not show them. */
  readonly hides = new Set<string>();
  /** Every line of the log, and every command with the time it was asked. */
  readonly log: string[] = []; readonly asked: { at: number; argv: readonly string[] }[] = [];
  runner!: Runner; journal!: Journal; files!: Files;
  /** Steps so far, and the one that kills. */
  steps = 0; dieAt = 0; dead = false; where = "";
  /** Killed while it waits for the store, at this time. */
  diesBy = Infinity;
  /** The store gives no answer from the first to the second time. `kept`: it keeps what it was sent all the same. */
  away: { from: number; to: number; kept?: boolean } | null = null;
  /** Something else holds the account until then. */
  heldUntil = 0;
  /** Between two runners that look at one world. */
  before: ((argv: readonly string[]) => Promise<void> | void) | null = null;

  /** Every batch that was kept since the seed: `restore` plays the first of them again. */
  readonly kept: [Batch, string][] = [];

  /** `lost`: there is no journal at the start. */
  /** For days in which nothing happens: each wait is so many times longer. */
  pace = 1;
  /** Another answer than that of the false program, for one call. */
  instead: ((argv: readonly string[]) => { exit: number | null; stdout: string } | null) | null = null;
  /** The tests that the LMS has of whoever is asked about, in the envelope of a recorded answer. Null: those of the recording. */
  tests: readonly TestRow[] | null = null;
  constructor(readonly lost = false, /** False: every kind is locked, as in a new store; whoever plays the day opens them himself. */ readonly opened = true) {
    if (!opened) this.rig.store = memoryStore();
    // Its files began before the first press, as the installation leaves them.
    if (!lost) Journal.first(join(this.state, "journal"), () => this.now - 60 * S);
    this.#keepAll();
  }
  #keepAll(): void {
    const s = this.rig.store, batch = s.batch.bind(s);
    s.batch = (b, now) => { const a = batch(b, now); if (a.ok && !a.again) this.kept.push([structuredClone(b), now]); return a; };
  }
  /** The store as it was after so many batches; the world outside, the journal and the files stay as they are. */
  restore(to: number): void {
    const old = this.kept.splice(0).slice(0, to);
    this.rig.store = memoryStore();
    if (this.opened) this.rig.keep(...OPENED.actions);
    this.#keepAll();
    for (const [b, now] of old) { const a = this.rig.store.batch(b, now); if (!a.ok) throw new Error(`replay: ${a.code} ${a.failed.join(" ")}`); }
  }
  get store(): MemoryStore { return this.rig.store; }
  get now(): number { return this.rig.now; }

  #step(where: string): void { if (this.dead) throw new Killed(); if (++this.steps === this.dieAt) { this.dead = true; this.where = where; throw new Killed(where); } }
  #port(): RunnerStore {
    const h = this;
    const here = (): void => { if (h.dead) throw new Killed(); if (h.away && h.now >= h.away.from && h.now < h.away.to) throw new StoreAway("store_busy"); };
    return {
      batch(b) {
        h.#step(`before ${b.actions[0]!.action_type}`);
        const away = h.away && h.now >= h.away.from && h.now < h.away.to;
        if (away && !h.away!.kept) throw new StoreAway("store_busy");
        const a = h.store.batch(b, new Date(h.now).toISOString().replace(/\.\d+Z$/, "Z"));
        if (away) throw new StoreAway("store_failure");
        h.#step(`after ${b.actions[0]!.action_type}`);
        return a;
      },
      get(type, key) { here(); return h.store.get(type, key); },
      fn(name, args) { here(); const a = h.store.fn(name, args); return name === "sql_effects_open" ? (a as { key: string }[]).filter((e) => ![...h.hides].some((t) => effectKey(t) === e.key)) : a; },
      read(reads) {
        return reads.map((r) => {
          try {
            return { ok: true, value: r.op === "get" ? this.get(r.type, r.key) : this.fn(r.name, r.parameters) };
          } catch (e) {
            return { ok: false, error: e instanceof Error ? e : new Error(String(e)) };
          }
        });
      },
      corrected(d) { here(); return h.store.corrected(d); },
      knows(tap) { here(); return h.kept.some(([b]) => b.request_id === tap); },
      any(type) { here(); return h.store.keys(type).length > 0; },
    };
  }
  readonly #run: Run = async (_program, argv) => {
    const name = argv.slice(0, 2).join(" ");
    this.#step(`before ${name}`);
    this.asked.push({ at: this.now, argv });
    await this.before?.(argv);
    // Edu-ops waits 45 seconds for the account and then says so.
    if (this.now < this.heldUntil && !/^(print|pdf)$/.test(argv[0]!)) { this.rig.now += 45 * S; return HELD; }
    const a = this.instead?.(argv) ?? this.#withTests(argv, answer(argv, this.rig.world, modes(this.rig.mode)));
    this.rig.now += S;
    this.#step(`after ${name}`);
    return { ...a, stderr: "" };
  };
  #withTests(argv: readonly string[], a: Answer): Answer {
    if (this.tests === null || argv[0] !== "assessments") return a;
    const body = JSON.parse(a.stdout) as { data: Record<string, unknown> };
    return { ...a, stdout: JSON.stringify({ ...body, data: { ...body.data, results: this.tests } }) };
  }
  /** Our store reads what the LMS has of this pupil, as the service keeps it (contract R57). */
  reads(who: Who, tests: readonly TestRow[]): void {
    const s = this.store, day = new Date(this.now + 9 * 3600 * S).toISOString().slice(0, 10), now = this.rig.time();
    const { batches } = fromResults({ student: PUPILS[who].key, now, day, tests, editions: [], daysWithoutGap: false }, { find: (t, k) => s.get(t, k), ask: (fn, args) => s.fn(fn, args) });
    for (const b of batches) this.rig.keep(...b.actions);
  }
  /** A new process on what the last one left behind. */
  start(): void {
    const h = this;
    this.dead = false;
    class Mine extends Journal {
      override add(l: Line): void {
        h.#step(`before the journal's ${l.is}`);
        super.add(l);
        // The power goes while the line is written: a part of it is there.
        if (h.steps + 1 === h.dieAt && l.is === "begun") { const all = readFileSync(this.path, "utf8"); truncateSync(this.path, Buffer.byteLength(all) - 20); }
        h.#step(`after the journal's ${l.is}`);
      }
    }
    class Dir extends Files { override remove(d: string): void { if (!h.dead) super.remove(d); } }
    this.journal = new Mine(join(this.state, "journal"), () => this.now);
    this.files = new Dir(this.plans, join(this.state, "files"));
    for (const [sha, from] of this.rig.files) if (!this.files.has(sha)) copyFileSync(from, this.files.path(sha));
    this.runner = new Runner({
      store: this.#port(), journal: this.journal, presses: { read: () => this.rig.presses, by: () => TEACHER }, files: this.files, run: this.#run, turns: new Turns(), says: new Says(join(this.state, "says")),
      log: (what, said) => { this.log.push(line(this.rig.time(), what, said)); }, now: () => this.now,
      pause: (ms) => { if (this.now > this.diesBy) this.dead = true; if (this.dead) return Promise.reject(new Killed()); this.rig.now += ms; return Promise.resolve(); },
      settings: { effects: this.effects, addresses: this.addresses, row_every_s: 900 }, announced: join(this.state, "restored"),
    });
  }
  /** Until so many seconds have gone by, or until `until`. A runner that spins without waiting is an error. */
  async live(seconds: number, until: () => boolean = () => false): Promise<void> {
    const end = this.now + seconds * S;
    for (let busy = 0; this.now < end && !until() && !this.runner.stopping;) {
      let wait;
      try { wait = await this.runner.round(); } catch (e) { if (this.dead) return; if (!(e instanceof StoreAway)) throw e; wait = 3 * S; }
      if (this.dead) return;
      busy = wait > 0 ? 0 : busy + 1;
      if (busy > 60) throw new Error(`it spins: ${this.log.slice(-4).join(" / ")}`);
      this.rig.now = Math.min(this.now + wait * this.pace, end);
    }
  }
  /** Killed at the n-th step and started again at once, then lives on. False when it never came to that step. */
  async killedAt(n: number, seconds: number, after: () => void = () => {}): Promise<boolean> {
    this.dieAt = this.steps + n;
    if (!this.runner) this.start();
    await this.live(seconds);
    if (!this.dead) return false;
    this.dieAt = 0;
    after();
    this.start();
    await this.live(seconds);
    return true;
  }

  async press(kind: EffectKind, tap: string, who: Who = "vega"): Promise<void> {
    const a = await pressEach(this.rig, kind, tap, who);
    if (a.is !== "kept") throw new Error(`${kind}: ${JSON.stringify(a)}`);
    for (const [sha, from] of this.rig.files) if (this.files && !this.files.has(sha)) copyFileSync(from, this.files.path(sha));
  }
  /** At a whole second, as the service says it to the store: the store takes no other time. */
  send(p: Record<string, unknown>, sees: readonly string[] = []): string { this.rig.now = Math.ceil(this.now / S) * S; const a = this.rig.send({ device: "pc", ...p } as unknown as PlannedPress, sees); return "code" in a ? a.code : a.is; }
  /** From now on this kind goes out for this one alone, until he opens it again (contract R17). */
  first(kind: EffectKind, subject: string): void { this.#gate(`name-${kind}-${subject}`, { do: "name_first", kind, subject }); }
  open(kind: EffectKind): string { return this.#gate(`open-${kind}`, { do: "open_kind", kind }, false); }
  #gates = 0;
  #gate(tap: string, p: Record<string, unknown>, must = true): string {
    const a = this.send({ ...p, tap: `tap-${tap.replaceAll(/[^a-z0-9]/g, "-")}-${++this.#gates}` });
    if (must && a !== "kept") throw new Error(`${tap}: ${a}`);
    return a;
  }
  /** What he saw on the LMS has a number there, which he types where the kind asks for it (contract R35). */
  word(tap: string, happened: boolean): string { return this.send({ do: "his_word", tap: `${tap}-word`, effect: effectKey(tap), happened, ...(happened && this.effect(tap).kind in NUMBER_SEEN ? { number: "940000000077" } : {}) }); }
  /** He counts, after he switched the printer off. */
  count(tap: string, sheets: number): string { return this.send({ do: "count_sheets", tap: `${tap}-n`, effect: effectKey(tap), sheets, printer_stopped: true }); }
  effect(tap: string): Effect { return this.rig.effect(tap); }
  state_(tap: string): string { return this.effect(tap).state; }
  /** How often it was called; the dry run of an exam has the same words and is none. */
  ran(command: string): number { return this.asked.filter(({ argv }) => (command === "academy-gdrive-upload" ? argv.some((x) => x.startsWith("--version=")) : argv.join(" ").startsWith(command) && argv.some((x) => x.startsWith("--approve=")))).length; }
  /** How often the thing itself took place. */
  get happened(): number { return this.rig.world.done.length; }
}

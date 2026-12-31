/**
 * Page, service and runner in one, over the store in memory and the false edu-ops: the way of one press from the reads of its draft to
 * the end of its effect. For tests, and the shortest text of what the runner does.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { approvalDigest } from "../effect/approval.ts";
import { EFFECT_RULES } from "../effect/rules.ts";
import { askedLine, lostPresses, neverBegan, noteRestore, noteStray, restoreEvent, restoreKey, sinceOf, strays, wasRestored, type CallLine, type JournalLine, type PressLine } from "../effect/restore.ts";
import { atStart, type Effect, type EffectEvent } from "../effect/states.ts";
import { batchOf, effectFromStore, move, revisionsNow, type StoreAction } from "../effect/store.ts";
import { answer, emptyWorld, modes, type World } from "../fake/edu-ops.ts";
import { OPENED, TEACHER } from "../invented/class.ts";
import { complete, jobWith, NOTHING_READ } from "../invented/play.ts";
import type { PlannedPress } from "../invented/day.ts";
import { carryOut, eventOf, lookAgain, tellLedger, type Looking, type Told, type Tools } from "../job/carry-out.ts";
import { fakeTools, SETTINGS } from "../job/conform.ts";
import { draftOf, drawn } from "../job/drawn.ts";
import { gather } from "../job/gather.ts";
import type { Draft, Facts, JobEffect, Sending } from "../job/kind.ts";
import { effectOf, jobOf } from "../job/registry.ts";
import { effectKey } from "../keys.ts";
import type { PressAnswer } from "../messages/api.ts";
import type { Press } from "../messages/press.ts";
import { afterKept, type KeptPress } from "../messages/saw.ts";
import { memoryStore } from "../schema/try/rules.ts";
import type { Batch, BatchAnswer } from "../store/memory.ts";
import { contentNow } from "../store/content.ts";
import { answerTo, fromPress, whatIsFirst, whatStandsThere, type Drawn } from "../store/from-press.ts";
import type { EffectKind, JobKindId } from "../vocabulary.ts";
import { scratch } from "../job/scratch.ts";
import { fillOf, type Filled } from "./fill.ts";

export class Crash extends Error {}
const DECIDED = { proposal_by: "nobody" as const, seen: [], options: ["save"], blind: false, on_paper_first: false };

export class Rig {
  store = memoryStore();
  world: World = emptyWorld();
  /** 21:00 in Seoul on the lesson day. */
  now = Date.parse("2027-01-11T12:00:00Z");
  mode = "ok";
  settings: Record<string, string> = { ...SETTINGS };
  /** The two files that no dump touches (R52). Null: lost. */
  journal: JournalLine[] | null = [{ at: "2027-01-01T00:00:00Z", is: "new" }];
  presses: PressLine[] | null = [{ at: "2027-01-01T00:00:00Z", is: "new" }];
  /** All that the store kept, so that it can be brought back to an earlier moment. */
  #log: { batch: Batch; now: string }[] = [];
  /** The commands that ran, in order. */
  readonly ran: string[] = [];
  /** The runner dies when it is about to keep this. */
  dies: Told["name"] | null = null;
  readonly files = new Map<string, string>();
  #n = 0;

  constructor() {
    this.journal!.push({ at: "2027-01-01T00:00:01Z", is: "restored", since: "", restore: "" });
    // A store begins with every kind locked (R17); what is tested here comes after the first real use.
    this.keep(...OPENED.actions);
  }

  dir(): string { return scratch("rig"); }
  time(): string { return new Date(this.now).toISOString().replace(".000Z", "Z"); }
  effect(tap: string): Effect { return effectFromStore(effectKey(tap), this.store.get("effect", effectKey(tap))!.props); }
  #batch(batch: Batch): BatchAnswer {
    const a = this.store.batch(batch, this.time());
    if (a.ok && !a.again) this.#log.push({ batch, now: this.time() });
    return a;
  }
  /** What the store keeps without a press of his. */
  keep(...actions: StoreAction[]): void {
    const a = this.#batch({ request_id: `rig-${++this.#n}`, actions: actions.map((x, i) => ({ ...x, request_id: String(i + 1) })) });
    if (!a.ok) throw new Error(`${actions[a.item]?.action_type}: ${a.failed[0] ?? a.code}`);
  }
  #calls(): CallLine[] { return (this.journal ?? []).filter((l): l is CallLine => l.is === "begun" || l.is === "ended"); }
  #approve(effect: string): string { return this.#calls().findLast((l) => l.effect === effect)?.approve ?? ""; }

  // ---- Dump and restore ----------------------------------------------------------------------------------------------
  /** The newest batch that the store took. */
  newest(): Batch { return this.#log.at(-1)!.batch; }
  /** A dump is how much the store held; `back` brings that back and nothing later. */
  dump(): number { return this.#log.length; }
  back(dump: number): void {
    this.store = memoryStore();
    this.#log = this.#log.slice(0, dump);
    for (const l of this.#log) this.store.batch(l.batch, l.now);
  }
  #now() { return { find: (t: string, k: string) => this.store.get(t, k), knows: (tap: string) => this.#log.some((l) => l.batch.request_id === tap), anyEffect: this.#log.some((l) => l.batch.actions.some((a) => ["request_effect", "approve_text"].includes(a.action_type))) }; }
  isRestored(announced = false): boolean { return wasRestored(announced, this.journal, this.presses, this.#now()); }
  /** Step 1 of the loop, at a start and in every round: true when the store came back from a dump, and then all of it is dealt with. */
  step1(lists: { prints?: unknown; sends?: unknown; dump?: string } = {}): boolean {
    const { find, knows } = this.#now();
    if (!this.isRestored(lists.dump !== undefined)) {
      const line = askedLine(this.time(), this.journal!, this.presses!);
      if (line) this.journal!.push(line);
      return false;
    }
    for (const e of this.store.fn("sql_effects_open") as { key: string }[]) this.#event(e.key, restoreEvent(e.key, this.journal, String(this.store.get("effect", e.key)!.props["requested_at"])), "restore");
    const lost = lostPresses(this.journal, this.presses, { find, knows }), newest: unknown = this.store.fn("sql_newest_time");
    if (typeof newest !== "string") throw new Error("sql_newest_time gives no time");
    const since = sinceOf(newest, lost, lists.dump ?? "");
    const found = strays(since, this.journal, find, lists.prints ?? { batches: [] }, lists.sends ?? { attempts: [] });
    this.keep(noteRestore(this.time(), since, lost));
    for (const s of found) this.keep(noteStray(s, this.time()));
    this.presses ??= [{ at: this.time(), is: "new" }];
    this.journal ??= [{ at: this.time(), is: "new" }];
    this.journal.push({ at: this.time(), is: "restored", since, restore: restoreKey(this.time()) });
    return true;
  }
  #tools(told: (t: Told) => boolean): Tools {
    const t = fakeTools(this.world, "ok", [], this.files);
    return { ...t, tell: told, run: (_p, argv) => { this.ran.push(argv.slice(0, 2).join(" ")); return Promise.resolve({ ...answer(argv, this.world, modes(this.mode)), stderr: "" }); } };
  }

  // ---- Page and service ----------------------------------------------------------------------------------------------
  async draft(id: JobKindId, input: unknown, edits: unknown, more: Facts = {}): Promise<{ d: Draft<unknown>; again: () => Drawn; press: PlannedPress; sees: readonly string[] }> {
    const j = jobOf(id)!, i = j.input.parse(input), e = j.edits.parse(edits), t = this.#tools(() => true);
    const g = await gather(j, i, e, this.dir(), { ...t, object: (type, key) => this.store.get(type, key), fn: (name, args) => this.store.fn(name, args) }, more);
    if (g.is !== "facts") throw new Error(`${g.name} ${g.code}`);
    const f = j.facts.parse(g.facts), d = draftOf(j, i, f, e), { sees, ...press } = j.press(i, d, f);
    return { d, again: () => drawn(j, i, f, e), press: press as unknown as PlannedPress, sees };
  }
  /** Keeps what the draft of a record filled in, as the page does before [Save]. False: nothing was to be kept. */
  fill(d: Draft<unknown>, tap: string): boolean {
    const p = fillOf((d.beside as { toKeep: Filled }).toKeep, tap, d.subject, d.day);
    if (p) { const a = this.send(p); if (a.is !== "kept") throw new Error(JSON.stringify(a)); }
    return p !== null;
  }
  /** Draft and press in one, as when he reads all of it and presses at once. */
  async press(id: JobKindId, tap: string, input: unknown, edits: unknown, more: Facts = {}): Promise<PressAnswer> {
    let x = await this.draft(id, input, edits, more);
    const { baseDigest } = await import("../effect/approval.ts");
    if (id === "daily_record" && this.fill(x.d, tap)) x = await this.draft(id, input, edits, more);
    return this.send({ ...x.press, ...("recipient" in x.press ? { pages_shown: x.again().pages } : {}), base: baseDigest(x.d.base), tap, device: "pc", ...((x.press as { do: string }).do === "approve_text" ? { decided: DECIDED } : {}) } as unknown as PlannedPress, x.sees, x.again);
  }
  /** `saw`: what a page saw that slept, or that forgot to say it; else it saw all as it stands. */
  send(planned: PlannedPress, sees: readonly string[] = [], draft: () => Drawn | null = () => null, saw?: Record<string, string>): PressAnswer {
    const p: Press = { ...complete({ by: "teacher", min: 0, why: "", gives: { is: "kept" }, press: planned, sees }, (id) => this.store.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""), at: this.time(), ...(saw ? { saw } : {}) };
    return this.#answer(p, draft);
  }
  /** What came by an outbox and was kept, as it was sent: the service holds it for the presses that come after, in this call or a later one (R23). */
  #kept: KeptPress[] = [];
  outbox(taps: readonly Press[]): PressAnswer[] {
    return taps.map((p) => {
      const known = this.#kept.find((k) => k.press.tap === p.tap), a = this.#answer(afterKept(p, known ? this.#kept.slice(0, this.#kept.indexOf(known)) : this.#kept));
      if (a.is === "kept" && !known) this.#kept.push({ press: p, revisions: a.revisions });
      return a;
    });
  }
  #answer(p: Press, draft: () => Drawn | null = () => null): PressAnswer {
    const made = fromPress(p, { teacher: TEACHER, now: this.time(), find: (t, k) => this.store.get(t, k), ...NOTHING_READ, was: (t, k, r) => this.store.was(t, k, r), ask: (fn, args) => this.store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as EffectKind], draft });
    const c = { teacher: TEACHER, find: (t: string, k: string) => this.store.get(t, k), ask: (fn: string, args: Readonly<Record<string, unknown>>): unknown => this.store.fn(fn, args) };
    const a = answerTo(p.tap, made.ok ? this.#batch(made.batch) : made, ++this.#n, whatStandsThere(p, c, null), () => whatIsFirst(p, c));
    // One line for every press that was kept, before the page hears of it.
    if (a.is === "kept" && !a.again) this.presses?.push({ at: this.time(), is: "kept", tap: p.tap, do: p.do, object: Object.keys(p.saw)[0] ?? "", student: "student" in p && typeof p.student === "string" ? p.student : "", effect: a.effect ?? "" });
    return a;
  }

  // ---- Runner --------------------------------------------------------------------------------------------------------
  /** One event through the machine into the store: the code of a refusal, or null. */
  move(tap: string, event: EffectEvent, by: "runner" | "restore" = "runner"): string | null { return this.#event(effectKey(tap), event, by); }
  #event(key: string, event: EffectEvent, by: "runner" | "restore"): string | null {
    const e = effectFromStore(key, this.store.get("effect", key)!.props), m = move(e, event, by, EFFECT_RULES[e.kind as EffectKind], this.now, (t, k) => this.store.get(t, k));
    if (!m.ok) return m.code;
    const b = batchOf(m, `rig-${++this.#n}`);
    if (!b) return null;
    const a = this.#batch(b);
    return a.ok ? null : a.failed[0] ?? a.code;
  }
  #tell(tap: string): (t: Told) => boolean {
    return (t) => {
      if (t.name === this.dies) { this.dies = null; throw new Crash(t.name); }
      const e = this.effect(tap), o = this.store.get("effect", e.id)!, find = (type: string, key: string) => this.store.get(type, key);
      const event = eventOf(t, e, { digest: approvalDigest({ ...e, content: contentNow({ ...e, content: JSON.parse(String(o.props["content"])) as unknown }, find) }), revisions: revisionsNow(e, (type, key) => find(type, key)?.revision ?? null, (d) => this.store.corrected(d)) });
      if (!event) return true;
      const no = this.move(tap, event);
      if (no && t.name === "begin") {
        // His yes has aged, or he can still take it back: then it stays in the queue. Anything else ends it, and he sees both texts.
        if (no === "he_must_say_again" || no === "still_cancellable") return false;
        const bad = this.move(tap, { name: "refuse", code: no, ...(no === "plan_differs" ? { there: t.there } : {}) });
        if (bad) throw new Error(`refuse ${no}: ${bad}`);
        return false;
      }
      if (no) throw new Error(`${t.name}: ${no}`);
      const line = (is: "begun" | "ended", approve: string, state: Effect["state"] | ""): void => { this.journal?.push({ at: this.time(), is, effect: e.id, kind: e.kind as EffectKind, subject: e.subject, day: e.day, thing: e.thing, approve, dir: this.effect(tap).planDir, state }); };
      if (t.name === "begin") line("begun", t.approve, ""); else if (e.state === "sending") line("ended", this.#approve(e.id), this.effect(tap).state);
      return true;
    };
  }
  /** An effect of the store of today names no job yet; then its kind has only one. */
  #how(tap: string): JobEffect<never> { const e = this.effect(tap), kind = e.kind as EffectKind; return effectOf((e.job || jobWith(kind)) as JobKindId, kind); }
  #sending(tap: string, lms: string): Sending<never> {
    const e = this.effect(tap), content = this.#how(tap).content.parse(JSON.parse(String(this.store.get("effect", e.id)!.props["content"]))) as never, dir = this.dir();
    return { subject: e.subject, thing: e.thing, day: e.day, recipient: e.recipient, content, base: e.base, lms, dir, plan: e.planDir, approve: this.#approve(e.id), settings: this.settings, graded: (s) => this.store.get("sitting", s)?.props["grading"] === "graded" };
  }
  #lms(tap: string): string { return String(this.store.get("student", this.effect(tap).subject)?.props["student_id"] ?? ""); }
  /** Its turn, the seconds in which he may take it back, and the call. */
  async round(tap: string): Promise<Effect> {
    const no = this.move(tap, { name: "turn" });
    if (no) throw new Error(no);
    this.now += EFFECT_RULES[this.effect(tap).kind as EffectKind].cancelSeconds * 1000;
    const s = this.#sending(tap, this.#lms(tap));
    await carryOut(this.#how(tap), { ...s, plan: s.dir }, this.#tools(this.#tell(tap)));
    return this.effect(tap);
  }
  async look(tap: string, how: Partial<Looking> = {}): Promise<Effect> {
    const e = this.effect(tap), ended = this.#calls().findLast((l) => l.effect === e.id)?.at;
    await lookAgain(this.#how(tap), this.#sending(tap, this.#lms(tap)), this.#tools(this.#tell(tap)), {
      last: false, sinceCallMs: ended === undefined ? Infinity : this.now - Date.parse(ended),
      neverBegan: e.held && neverBegan(e.id, String(this.store.get("effect", e.id)!.props["requested_at"]), this.journal), ...how,
    });
    return this.effect(tap);
  }
  async tellLedger(tap: string, happened: boolean): Promise<boolean> {
    return await tellLedger(this.#how(tap), this.#sending(tap, this.#lms(tap)), happened, this.#tools(() => true));
  }
  /** The first act of the runner at every start. */
  start(taps: readonly string[]): void { for (const t of taps) { const e = atStart(this.effect(t)); if (e) this.move(t, e); } }
  losePlan(tap: string): void { rmSync(this.effect(tap).planDir, { recursive: true }); }
  textIn(path: string): string { return readFileSync(path, "utf8"); }
  write(path: string, text: string): void { writeFileSync(path, text); }
}

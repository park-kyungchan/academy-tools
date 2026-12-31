/**
 * The loop: takes what he approved from the store and carries it out, once (contract.md, "One round of the runner").
 * LMS calls run one at a time in the loop; printer and drive calls run in lanes beside it. What is decided is decided by the
 * machine (`move`) and kept by the store before anything follows from it; this file only says whose turn it is, how long to wait,
 * and what to do when something was lost. It names no kind of work.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { z } from "zod";
import { approvalDigest, sha256 } from "../contract/effect/approval.ts";
import { askedLine, lostPresses, neverBegan, noteRestore, noteStray, restoreEvent, restoreKey, sinceOf, strays, wasRestored, type CallLine, type PressLine, type StoreNow } from "../contract/effect/restore.ts";
import { EFFECT_RULES } from "../contract/effect/rules.ts";
import { ASK_AGAIN_AFTER_MS, atStart, cancelSecondsLeft, needsHisWord, SECOND_LOOK_AFTER_MS, slotOf, type Actor, type Effect, type EffectEvent } from "../contract/effect/states.ts";
import { batchOf, effectFromStore, move, revisionsNow, type StoreAction } from "../contract/effect/store.ts";
import { call, carryOut, eventOf, lookAgain, tellLedger, type Run, type Tell, type Told, type Tools } from "../contract/job/carry-out.ts";
import type { Call, JobEffect, Sending } from "../contract/job/kind.ts";
import { effectOf } from "../contract/job/registry.ts";
import { unlockedFor } from "../contract/job/unbuilt.ts";
import { storeRef } from "../contract/keys.ts";
import { buildArgv, judge, type OpId, type Outcome } from "../contract/ops/table.ts";
import { contentNow } from "../contract/store/content.ts";
import type { StoredObject } from "../contract/store/memory.ts";
import type { EffectKind, JobKindId } from "../contract/vocabulary.ts";
import { lastLook } from "./before.ts";
import type { Files } from "./files.ts";
import type { Journal } from "./journal.ts";
import { placeOf, type Log } from "./log.ts";
import type { KeptPresses } from "./presses.ts";
import { resourceOf, type Resource, type Turns } from "./resources.ts";
import type { Says } from "./says.ts";
import type { RunnerSettings } from "./settings.ts";
import { StoreAway, type RunnerStore } from "./store.ts";

export interface Parts {
  store: RunnerStore; journal: Journal; presses: KeptPresses; files: Files; run: Run; turns: Turns; says: Says; log: Log;
  now: () => number; pause: (ms: number) => Promise<void>;
  settings: Pick<RunnerSettings, "effects" | "addresses" | "row_every_s">;
  /** A file whose being there says that the store came back from a dump; its first line is the time of the dump, if known. */
  announced: string;
  /** Ends the pause between two looks at the queue: somebody waits for the next one. */
  soon?: () => void;
}
interface Open { key: string; revision: string }
/** One act that goes on while the loop does others. `done` never rejects. */
interface Lane { id: string; to: string; done: Promise<void> }
/** The loop does not wait for these. The LMS stays in the loop: one act, then the next. */
const IN_LANES: ReadonlySet<Resource> = new Set(["printer", "drive"]);
interface Gate { kind: string; state: string }
type Lookup = (type: string, key: string) => StoredObject | null;

const S = 1000;
/** How often the queue is looked at while an effect is open, a cancel window runs, or something it began has no end yet. */
export const BEAT_MS = 2 * S;
/** How often the queue is looked at while nothing is open or on its way. */
export const REST_MS = 20 * S;
/** `busy`: edu-ops has waited 45 seconds for the account by itself already. */
const LATER = { busy: 5 * S, away: 30 * S, look: 20 * S, told: 60 * S, quiet: 15 * S, failed: 600 * S } as const;
/** An approval must not go out on a plan that has waited for a store: then it is planned anew. */
const BEGIN_WITHIN_MS = 60 * S;
/** What a stop waits for the store to hear of an outcome. After that the journal has it. */
const STOP_WITHIN_MS = 10 * S;
/** A dump loses the newest first, so the newest calls and presses show it. `known`: after so many that are there, one behind the other, all that are older are there too. */
const LOOK_BACK = { atStart: 20, always: 1, known: 200 } as const;
/** Why a `begin` can be too early or too late without anything being wrong. Another code is a fault of ours, and not tried every few seconds. */
const NOT_OUR_TURN: ReadonlySet<string> = new Set(["not_allowed_here", "revision_conflict", "he_must_say_again", "still_cancellable", "held_after_restore", "its_turn_first", "stray_unseen", "kind_locked", "kind_first_only", "restore_unseen"]);
const OVER: readonly unknown[] = ["confirmed", "refused", "replaced", "cancelled"];
const nothing = { digest: "", revisions: {} };

export class Runner {
  /** An effect, a resource or a ledger is not looked at before this time. */
  readonly #notBefore = new Map<string, number>();
  readonly #known = new Map<string, StoredObject>();
  readonly #doubtSince = new Map<string, number>();
  /** The place of each open press in the line, as it was first seen here, and the line as it was last walked. */
  readonly #place = new Map<string, number>(); #lastPlace = 0; #walked: readonly Open[] = [];
  /** How often the ledger could not be told his word. */
  readonly #untold = new Map<string, number>();
  /** Calls whose `begun` stands in the journal and that this process has not seen the end of. */
  readonly #mine = new Set<string>();
  /** The directory of the last attempt to begin, by effect. */
  readonly #tried = new Map<string, string>();
  readonly #lanes = new Map<Resource, Lane>();
  #broken: { error: unknown } | null = null;
  #ready = false; #stopBy = Infinity; #unreadSince = 0; #anyEffect = false; #blind = false;
  constructor(readonly p: Parts) {}

  #inAir(id: string): boolean { return [...this.#lanes.values()].some((l) => l.id === id); }
  /** All acts in the air have ended. Throws what broke one of them. */
  async landed(): Promise<void> {
    await Promise.all([...this.#lanes.values()].map((l) => l.done));
    if (this.#broken) throw this.#broken.error;
  }
  #fly(e: Effect, resource: Resource, what: () => Promise<void>): void {
    const lane: Lane = { id: e.id, to: e.recipient, done: Promise.resolve() };
    this.#lanes.set(resource, lane); // before anything of it runs
    lane.done = this.#safely(e, what).catch((error: unknown) => {
      // Queued, or `sending` with our directory: the next round knows both.
      if (error instanceof StoreAway) this.p.log("store_away", { effect: e.id, code: error.code });
      else this.#broken ??= { error };
    }).finally(() => { this.#lanes.delete(resource); this.p.soon?.(); });
  }

  /** Whom or what a call of ours is with right now, such as `printer:bench`. */
  get prints(): ReadonlySet<string> {
    return new Set([
      ...[...this.#mine].map((id) => this.p.store.get("effect", id)?.props["recipient"]).filter((x) => typeof x === "string"),
      ...[...this.#lanes.values()].map((l) => l.to),
    ]);
  }
  get stopping(): boolean { return this.#stopBy < Infinity; }
  /** What is on its way is brought to its end; nothing new begins. */
  stop(): void { if (!this.stopping) this.#stopBy = this.p.now() + STOP_WITHIN_MS; }

  readonly #waiting: (() => void)[] = [];
  /** Resolves after a look at the queue that found nothing to do, so that what nobody waits for never stands before his press (contract R57). */
  quiet(): Promise<void> { return new Promise((done) => { this.#waiting.push(done); this.p.soon?.(); }); }
  /** One look at the queue, and at most one thing done. Gives the time until the next. Throws `StoreAway`: then nothing was begun. */
  async round(): Promise<number> {
    const asked = this.#waiting.length, wait = await this.#round();
    // Whoever asked while this look went on gets the next one: his press may have come in between.
    if (wait > 0) for (const done of this.#waiting.splice(0, asked)) done();
    return wait;
  }
  async #round(): Promise<number> {
    if (this.#broken) throw this.#broken.error;
    const { store, journal, log } = this.p, presses = this.p.presses.read();
    // Without the file of the service nobody knows whether the store has lost a press of his: nothing goes out until it is there.
    if ((presses === null) !== this.#blind) { this.#blind = !this.#blind; log(this.#blind ? "presses_missing" : "presses_here"); }
    if (presses === null) return LATER.quiet;
    let open: Open[] | undefined;
    const getOpen = (): Open[] => (open ??= store.fn("sql_effects_open", {}) as Open[]);
    if (this.#isOlder(presses, getOpen)) {
      if (this.#lanes.size > 0) return BEAT_MS;
      for (const k of this.#known.keys()) this.p.says.works(k, null);
      this.#known.clear(); this.#doubtSince.clear();
      if (!(await this.#restore(presses))) return LATER.quiet;
      open = undefined;
    }
    const rows = getOpen(), ids = new Set(rows.map((o) => o.key));
    if (!this.#ready) {
      for (const o of rows) { const e = this.#effect(o), event = atStart(e); if (event?.name === "unclear") { log("found_on_its_way", { effect: e.id, kind: e.kind }); await this.#outcome(e.id, event); } }
      // A directory is kept while its effect is open, or while the ledger of edu-ops still has to hear his word.
      const kept = new Set([...ids, ...journal.unsettled.map((l) => l.effect)]);
      this.p.files.sweep((of) => kept.has(of), this.p.now());
      this.#ready = true;
      return 0;
    }
    // Over: settled by us, by him, or taken back. Its files go, unless the ledger still has to be told with them.
    for (const k of this.#known.keys()) if (!ids.has(k) && !this.#inAir(k)) { this.#known.delete(k); this.#doubtSince.delete(k); this.#notBefore.delete(k); this.p.says.works(k, null); if (!journal.unsettled.some((l) => l.effect === k)) this.p.files.drop(k); }
    const untold = await this.#hearHisWord(ids);
    return await this.#queue(rows, untold);
  }

  // ---- The queue -------------------------------------------------------------------------------------------------------
  async #queue(open: readonly Open[], untold: ReadonlySet<string>): Promise<number> {
    const { store, now, says, log, journal } = this.p, locked: { job: string; word: string }[] = [];
    /** Pupil-days that nobody behind may overtake in this round. */
    const taken = new Set<string>();
    const active = open.length > 0 || this.#mine.size > 0 || this.p.journal.unsettled.length > 0;
    let next = active ? BEAT_MS : REST_MS, gates: Gate[] | undefined;
    const wake = (at: number): void => { next = Math.min(next, Math.max(0, at - now())); };
    for (const row of this.#inTurn(open)) {
      if (this.stopping) return 0;
      if (this.#inAir(row.key)) continue;
      const e = this.#effect(row);
      if (OVER.includes(e.state)) continue;
      const rule = EFFECT_RULES[e.kind as EffectKind], due = this.#notBefore.get(e.id) ?? 0;
      const before = e.state === "queued" || e.state === "waiting", shut = before && !e.held ? this.#shut(e, () => (gates ??= store.fn("sql_gates", {}) as Gate[])) : null;
      if (shut) locked.push({ job: e.id, word: shut });
      let ready;
      try { ready = this.#sending(e); } catch (error) {
        if (error instanceof StoreAway) throw error;
        if (shut || due > now()) continue;
        const why = describeInputError(error);
        log("unreadable", { effect: e.id, kind: e.kind, code: placeOf(error) });
        this.#later(e.id, LATER.failed);
        if (before && !e.held) { await this.#move(e.id, () => ({ name: "refuse", code: "input_invalid", there: why })); return 0; }
        continue;
      }
      const { resource } = ready, day = `${resource}|${e.subject}|${e.day}`;
      const waits = (at?: number): void => { taken.add(day); if (at !== undefined) wake(at); };
      // What is locked calls nothing, and what he pressed after it for the same day of this pupil does not overtake it.
      if (shut) { waits(); continue; }
      if (this.#lanes.has(resource)) { waits(); continue; }
      const later = this.#notBefore.get(resource) ?? 0, free = Math.max(due, later);
      const go = async (what: () => Promise<void>): Promise<number> => {
        says.waits(locked);
        if (IN_LANES.has(resource)) this.#fly(e, resource, what); else await this.#safely(e, what);
        return 0;
      };

      // Effects in a lane are skipped by `#inAir` above, so any `sending` seen here is not running in this process. Begun with our directory
      // and never written into the journal: the store answered too late, and nothing went out. Anything else may have happened.
      if (e.state === "sending") return await go(() => this.#outcome(e.id, !this.#mine.has(e.id) && this.#tried.get(e.id) === e.planDir ? { name: "not_begun", code: "store_away" } : { name: "unclear", code: "runner_crashed" }));
      if (e.held || e.state === "uncertain") {
        // He need not look when the call had said that it was done; sheets he counts all the same (contract R51).
        // After `printer_may_still_print`, keep looking until the printer ends (`how_many_sheets`), unless nothing can be asked (R39, R51).
        const keepLooking = rule.sheets && e.askWhy === "printer_may_still_print" && ready.x.look(ready.sending).length > 0;
        if (e.askHim && !keepLooking && (e.held || rule.sheets || !journal.answered(e.id))) { waits(); continue; }
        if (free > now()) { waits(free); continue; }
        return await go(() => this.#look(e, ready));
      }
      if (needsHisWord(e, rule, now()) || untold.has(slotOf(e)) || Number(store.fn("sql_strays_open", { kind: e.kind })) > 0) { waits(); continue; }
      if (e.state === "waiting") {
        if (free > now()) { wake(free); continue; }
        return await go(() => this.#row(e, ready));
      }
      if (taken.has(day) || free > now()) { waits(free > now() ? free : undefined); continue; }
      if (e.turnAt === null) {
        const no = await this.#move(e.id, () => ({ name: "turn" }));
        if (no) { waits(); continue; }
      }
      const left = cancelSecondsLeft({ ...e, turnAt: e.turnAt ?? now() }, rule, now());
      // While he can take a message back, only this pupil's day waits for it.
      if (left > 0) { waits(now() + left * S); continue; }
      return await go(() => this.#send(e, ready));
    }
    says.waits(locked);
    return next;
  }
  /** The line: in his order, but for the days that `#noAnswer` has sent to its end. What he presses afterwards comes behind them. */
  #inTurn(open: readonly Open[]): readonly Open[] {
    const keys = new Set(open.map((o) => o.key)), place = this.#place;
    for (const k of place.keys()) if (!keys.has(k)) place.delete(k);
    for (const o of open) if (!place.has(o.key)) place.set(o.key, ++this.#lastPlace);
    return (this.#walked = [...open].sort((a, b) => place.get(a.key)! - place.get(b.key)!));
  }
  /** Why it may not go out, or null: the setting of this host, a job that is not built, or the store (contract R17), which is asked for this very effect while its kind is open for one pupil only. */
  #shut(e: Effect, gates: () => readonly Gate[]): string | null {
    if (this.p.settings.effects !== "on" || !unlockedFor([e.kind as EffectKind]).has(e.kind as EffectKind)) return "kind_locked";
    const gate = gates().find((g) => g.kind === e.kind);
    if (!gate) return "kind_locked";
    const no = gate.state === "open" ? 0 : Number(this.p.store.fn("sql_gate_again", { effect: storeRef("effect", e.id) }));
    return no === 0 ? null : no === 2 ? "kind_first_only" : "kind_locked";
  }
  /** A journal that cannot be written breaks the runner at once so no lane starts new work, and none writes behind a line that may be cut. */
  #record(l: Parameters<Journal["add"]>[0]): void {
    if (this.#broken) throw this.#broken.error;
    try { this.p.journal.add(l); } catch (error) {
      this.#broken ??= { error };
      throw error;
    }
  }
  /** What went wrong with one must not stop those behind it. */
  async #safely(e: Effect, what: () => Promise<void>): Promise<void> {
    try { await what(); } catch (error) {
      if (error instanceof StoreAway || this.#broken) throw error;
      this.p.log("failed", { effect: e.id, kind: e.kind, code: placeOf(error) });
      this.#later(e.id, LATER.failed);
      if (this.#mine.has(e.id)) await this.#outcome(e.id, { name: "unclear", code: "runner_crashed" });
    }
  }

  // ---- One effect ------------------------------------------------------------------------------------------------------
  /** Its turn has come: plan, compare, begin, call. */
  async #send(e: Effect, r: Ready): Promise<void> {
    const { files, turns } = this.p, dir = files.dir(e.id), watch = new Watch(r.x, this.p.run, this.#heard);
    const tell: Tell = async (t) => {
      if (t.name === "busy") { this.#later(r.resource, LATER.busy); return true; }
      // The LMS or the PC gave no answer to a reading: nothing is known and nothing has happened, so his press is not thrown away.
      if (t.name === "refuse" && !this.#mine.has(e.id) && watch.away) { this.#noAnswer(e, r.resource); return true; }
      if (t.name === "begin") return (await this.#mayGo(e, r)) && (await this.#begin(e.id, t));
      if (t.name === "not_begun") this.#later(r.resource, LATER.busy);
      await this.#outcome(e.id, t);
      return true;
    };
    this.#later(e.id, LATER.quiet);
    try { await turns.take(r.resource, () => carryOut(watch.effect, { ...r.sending, dir, plan: dir }, this.#tools(watch.run, tell, unlockedFor([r.x.kind])))); }
    finally { if (this.#planOf(e.id) !== dir) files.remove(dir); }
    // Back in the queue it goes on as soon as what it needs is free; only what was stopped without a word waits a little.
    if ((this.#notBefore.get(r.resource) ?? 0) > this.p.now()) this.#notBefore.delete(e.id);
  }
  /** The last question, on the account that this call holds already. */
  async #mayGo(e: Effect, r: Ready): Promise<boolean> {
    if (this.stopping || this.#broken || !this.#freshStore()) return false;
    const { store, run, files, log } = this.p;
    const no = await lastLook({
      effect: e, content: r.sending.content, lms: r.sending.lms, requestedAt: String(store.get("effect", e.id)?.props["requested_at"]), graded: r.sending.graded,
      sitting: (key) => store.get("sitting", key), fn: (name, args) => store.fn(name, args),
      ask: async (c) => { const from = performance.now(), o = await call(c, { run, unlocked: new Set(), readFile: (p) => files.read(p) }); this.#heard(c.op, o, performance.now() - from); return o; },
    });
    if (no?.is === "refuse") await this.#outcome(e.id, { name: "refuse", code: no.code, there: no.there });
    if (no?.is === "later") { log("look_waits", { effect: e.id, kind: e.kind, code: no.why }); if (no.why === "away") this.#noAnswer(e, r.resource); else this.#later(r.resource, LATER[no.why]); }
    return no === null;
  }
  async #begin(id: string, t: Extract<Told, { name: "begin" }>): Promise<boolean> {
    if (this.stopping || this.#broken || !this.#freshStore()) return false;
    const { store, log, says } = this.p;
    let same = false;
    this.#tried.set(id, t.dir);
    const no = await this.#move(id, (e, o, find) => {
      const plan = { digest: approvalDigest({ ...e, content: contentNow({ ...e, content: JSON.parse(String(o.props["content"])) as unknown }, find) }), revisions: revisionsNow(e, (type, key) => find(type, key)?.revision ?? null, (d) => store.corrected(d)) };
      same = plan.digest === e.digest && t.base === e.base;
      return eventOf(t, e, plan)!;
    }, "runner", BEGIN_WITHIN_MS, () => this.#freshStore());
    if (no === null) {
      const e = this.#fresh(id);
      // From here on a second call is impossible: the store has `sending`, the journal has `begun`.
      this.#record(this.#line(e, "begun", t.approve, t.dir, ""));
      this.#mine.add(id); this.#tried.delete(id);
      says.works(id, { word: "sending", n: 0, of: 1 });
      log("begun", { effect: id, kind: e.kind });
      return true;
    }
    if (no === "plan_differs" || no === "decision_changed") await this.#outcome(id, same || no === "decision_changed" ? { name: "refuse", code: "decision_changed" } : { name: "refuse", code: no, there: t.there });
    // Anything else means that it is not our turn any more: he took it back, replaced it, or has to look at a stray first.
    else { log("not_now", { effect: id, code: no }); if (!NOT_OUR_TURN.has(no)) this.#later(id, LATER.failed); }
    return false;
  }
  /** Something is known about a call or a look: first the store, then what follows here. */
  async #outcome(id: string, said: Told): Promise<void> {
    const t: Told = said.name === "refuse" && said.code === "print_earlier_unclear" && said.there ? { ...said, there: this.#byEffect(said.there) } : said;
    const { journal, files, log, now } = this.p, last = journal.of(id), called = this.#mine.has(id);
    // Said before it is kept: should the store be away until we are gone, the next runner has it from here.
    if (called && t.name === "confirm") this.#record({ at: this.#at(), is: "answered", effect: id, trace: t.trace });
    // The other way round for a call that never began: a crash between the two must not look like a restored store.
    if (called && t.name === "not_begun") this.#record({ ...last!, at: this.#at(), is: "ended", state: "queued" });
    let no = await this.#move(id, (e) => eventOf(t, e, nothing));
    if (no && no !== "too_soon") {
      log("refused_by_store", { effect: id, code: no });
      const e = this.#fresh(id);
      // It must not stay as it is for ever: a call becomes a doubt, a doubt becomes a question to him, a plan that cannot be kept ends.
      const instead: EffectEvent | null = e.state === "sending" ? { name: "unclear", code: no } : t.name === "confirm" && (e.held || e.state === "uncertain") ? { name: "cannot_tell", why: no } : t.name === "there_already" && e.state === "queued" ? { name: "refuse", code: no } : null;
      if (instead) no = await this.#move(id, () => instead);
    }
    this.#mine.delete(id);
    this.p.says.works(id, null);
    const e = this.#fresh(id), over = OVER.includes(e.state);
    // Refused altogether, the store is another than the one that began it, or he has said it himself. Then the journal keeps what it knows: with
    // `ended` and the state of an older store a call that went out would look like one that never began (R14, R52).
    const kept = no === null || no === "too_soon";
    if (kept && last && t.name !== "not_begun" && !(last.is === "ended" && last.state === e.state)) this.#record({ ...last, at: this.#at(), is: "ended", state: e.state });
    if (e.state === "uncertain" && !this.#doubtSince.has(id)) this.#doubtSince.set(id, now());
    if (over && kept) files.drop(id);
    log(e.state, { effect: id, kind: e.kind, code: "code" in t ? t.code : t.name === "cannot_tell" ? t.why : "" });
  }
  /**
   * `edu-ops` names an earlier print by its batch, the first twelve digits of the plan; only this journal knows of which press that was. Behind
   * each line stands our effect, so that he can be told what, when and on which printer before he counts (R42). One that never went out from here stays bare.
   */
  #byEffect(there: string): string {
    return there.split("\n").map((l) => { const batch = /^([0-9a-f]{12})-/.exec(l)?.[1], c = batch && this.p.journal.calls.findLast((x) => x.kind === "print" && x.approve.startsWith(batch)); return c ? `${l} ${c.effect}` : l; }).join("\n");
  }
  /** What may have happened is only looked at. */
  async #look(e: Effect, r: Ready): Promise<void> {
    const { files, turns, now, journal, store } = this.p, known = e.held || EFFECT_RULES[e.kind as EffectKind].sheets ? null : journal.answered(e.id);
    this.#later(e.id, LATER.look);
    // The call had said that it was done, and only our store did not hear it.
    if (known) { await this.#outcome(e.id, { name: "confirm", trace: known }); return; }
    const line = journal.of(e.id), since = this.#doubtSince.get(e.id) ?? (line?.state === "uncertain" ? Date.parse(line.at) : now());
    this.#doubtSince.set(e.id, since);
    const dir = files.dir(e.id), watch = new Watch(r.x, this.#ledger(e.id, line?.state === "uncertain" ? Date.parse(line.at) : Infinity), this.#heard);
    const tell: Tell = async (t) => {
      if (t.name === "busy") {
        if (t.code === "still_printing" || t.code === "printer_not_reachable") this.p.says.works(e.id, { word: t.code, n: 0, of: 1 });
        return true;
      }
      await this.#outcome(e.id, t);
      if (t.name === "not_there" && !e.held) this.#later(e.id, SECOND_LOOK_AFTER_MS + S);
      return true;
    };
    try { await turns.take(r.resource, () => lookAgain(watch.effect, { ...r.sending, dir }, this.#tools(watch.run, tell), {
      last: now() - since > ASK_AGAIN_AFTER_MS, sinceCallMs: now() - since,
      neverBegan: e.held && neverBegan(e.id, String(store.get("effect", e.id)?.props["requested_at"] ?? ""), journal.shared),
    })); }
    finally { files.remove(dir); }
  }
  /** A record that waits for its row: planned as if it went out, and stopped at the point of going out. */
  async #row(e: Effect, r: Ready): Promise<void> {
    const { files, turns } = this.p, dir = files.dir(e.id), watch = new Watch(r.x, this.p.run, this.#heard), got: Told[] = [];
    this.#later(e.id, this.p.settings.row_every_s * S);
    try { await turns.take(r.resource, () => carryOut(watch.effect, { ...r.sending, dir, plan: dir }, this.#tools(watch.run, (t) => { got.push(t); return false; }))); }
    finally { files.remove(dir); }
    const t = got[0];
    if (t?.name === "busy" || (t?.name === "refuse" && watch.away)) { this.#later(e.id, LATER.told); return; }
    if (!t || t.name === "no_row") return;
    // The row is there. Empty as he knew it, his text goes out by itself; anything else in it stops it, and he sees what it is.
    const event: EffectEvent = t.name === "there_already" || (t.name === "begin" && t.base === e.base) ? { name: "row_empty" } : { name: "refuse", code: t.name === "refuse" ? t.code : "plan_differs", ...("there" in t && t.there ? { there: t.there } : {}) };
    const no = await this.#move(e.id, () => event);
    if (!no) this.#notBefore.delete(e.id);
    this.p.log(no ?? event.name, { effect: e.id, kind: e.kind });
  }
  /**
   * What he settled himself: the ledger of edu-ops hears it, or it refuses the next save of the same thing. Gives the things of which
   * it has not heard yet.
   */
  /**
   * A ledger closes what it finds and lists afterwards only what is open and the newest that it closed, so one answer of it serves everybody
   * whose call had ended before it was asked (R14 d). Each effect hears an answer once; its next look asks anew.
   */
  readonly #told = new Map<string, { at: number; ended: Awaited<ReturnType<Run>>; heard: Set<string> }>();
  #ledger(id: string, callEnded: number): Run {
    const { run, now } = this.p;
    return async (program, argv, timeoutS) => {
      if (argv[1] !== "reconcile") return await run(program, argv, timeoutS);
      const key = JSON.stringify(argv), had = this.#told.get(key);
      if (had && callEnded < had.at && !had.heard.has(id) && now() - had.at < ASK_AGAIN_AFTER_MS) { had.heard.add(id); return had.ended; }
      const at = now(), ended = await run(program, argv, timeoutS);
      if (ended.exit === 0) this.#told.set(key, { at, ended, heard: new Set([id]) }); else this.#told.delete(key);
      return ended;
    };
  }
  async #hearHisWord(open: ReadonlySet<string>): Promise<Set<string>> {
    const { journal, store, now, turns, files, log } = this.p, untold = new Set<string>();
    for (const l of journal.unsettled) {
      if (open.has(l.effect) || this.stopping || this.#inAir(l.effect)) continue;
      const told = `told:${l.effect}`, thing = slotOf(l);
      if ((this.#notBefore.get(told) ?? 0) > now()) { untold.add(thing); continue; }
      const o = store.get("effect", l.effect);
      // An effect that this store does not have is a stray, and he has been shown it.
      if (!o) this.#later(told, LATER.failed);
      if (!o || !OVER.includes(o.props["state"])) continue;
      const e = effectFromStore(l.effect, o.props);
      if (e.reason === "his_word") {
        const { x, sending, resource } = this.#sending(e);
        // Without `tell` there is no ledger to tell, so no turn is taken and no lane waited for.
        if (x.tell) {
          if (this.#lanes.has(resource)) { untold.add(thing); continue; }
          const dir = files.dir(e.id), watch = new Watch(x, this.p.run, this.#heard);
          const heard = await turns.take(resource, () => tellLedger(watch.effect, { ...sending, dir }, e.state === "confirmed", this.#tools(watch.run, () => true))).finally(() => files.remove(dir));
          log(heard ? "ledger_told" : "ledger_not_told", { effect: e.id, kind: e.kind });
          if (!heard) { const n = (this.#untold.get(l.effect) ?? 0) + 1; this.#untold.set(l.effect, n); this.#later(told, Math.min(LATER.told * n, LATER.failed)); untold.add(thing); continue; }
        }
      }
      this.#record({ ...l, at: this.#at(), is: "ended", state: e.state });
      files.drop(l.effect);
    }
    return untold;
  }

  // ---- A store older than the world ------------------------------------------------------------------------------------
  #freshStore(): boolean {
    const presses = this.p.presses.read();
    return presses !== null && !this.#isOlder(presses);
  }
  #isOlder(presses: readonly PressLine[], open?: () => readonly Open[]): boolean {
    const { journal, announced, store } = this.p;
    if (journal.restoring || existsSync(announced)) return true;
    const last = [...journal.last(journal.sinceRestored()).values()];
    const openIds = new Set((open ? open() : (store.fn("sql_effects_open", {}) as Open[])).map((o) => o.key));
    const newest = new Set([
      ...last.slice(-(this.#ready ? LOOK_BACK.always : LOOK_BACK.atStart)).map((l) => l.effect),
      // Any effect open in the store that already appears in the journal since the last restore must be checked,
      // so neither a trailing `not_begun` nor a settled `tellLedger` line can hide an earlier call that ran after a dump.
      ...last.filter((l) => openIds.has(l.effect)).map((l) => l.effect),
    ]);
    const moved = last.findLast((l) => l.is === "begun" || (l.state !== "queued" && l.state !== "waiting"));
    if (moved) newest.add(moved.effect);
    if (wasRestored(false, journal.shared.filter((l) => !("effect" in l) || newest.has(l.effect)), newestOf(presses), this.#storeNow())) return true;
    const asked = askedLine(this.#at(), journal.shared, presses);
    if (asked) this.#record(asked);
    return false;
  }
  /** What stood there once is asked for again only where the answer can have changed. */
  #storeNow(): StoreNow {
    const { store, presses } = this.p, found = new Map<string, StoredObject | null>(), any = (): boolean => (this.#anyEffect ||= store.any("effect"));
    return {
      find: (type, key) => { const k = `${type}:${key}`; if (!found.has(k)) found.set(k, store.get(type, key)); return found.get(k)!; },
      knows: (tap) => store.knows(tap, presses.by(tap)), get anyEffect() { return any(); },
    };
  }
  /** Everything open is held until it was looked for, and what the store does not know is shown to him. True when that is done. */
  async #restore(presses: readonly PressLine[]): Promise<boolean> {
    const { store, journal, announced, log, now } = this.p, open = store.fn("sql_effects_open", {}) as Open[], lines = journal.shared, lost = this.#lost(presses);
    // Worked out before anything is written: what is held now makes the store look newer than its dump.
    if (!journal.restoring) {
      const said = existsSync(announced) ? Date.parse(readFileSync(announced, "utf8").split("\n")[0]!) : NaN;
      this.#record({ at: this.#at(), is: "restoring", since: sinceOf(String(store.fn("sql_newest_time", {})), lost, Number.isNaN(said) ? "" : new Date(said).toISOString()) });
    }
    const { since } = journal.restoring!;
    if (!this.#unreadSince) for (const o of open) await this.#move(o.key, (_e, kept) => restoreEvent(o.key, lines, String(kept.props["requested_at"])), "restore");
    const [prints, sends] = await this.#ledgers();
    this.#unreadSince ||= now();
    if ([prints, sends].some((l) => !l.read && l.later) && now() - this.#unreadSince < ASK_AGAIN_AFTER_MS) { log("restore_waits"); return false; }
    // What could not be read is no list, and `strays` makes a line of that too: it may hide a call.
    const found = strays(since, lines, this.#find, prints.data, sends.data);
    const note = async (key: string, action: StoreAction): Promise<void> => {
      const b = { request_id: this.#request(key, since, action.action_type), actions: [{ ...action, request_id: "1" }] }, a = await this.#patient(() => store.batch(b));
      if (!a.ok) throw new Error(`${action.action_type}: ${a.failed[0] ?? a.code}`);
    };
    // Named by the moment it was found, which stands in the journal: whoever is killed here and begins again names the same one.
    const foundAt = second(journal.restoring!.at), restore = restoreKey(foundAt);
    if (!store.get("store_restore", restore)) await note(restore, noteRestore(foundAt, since, lost));
    for (const s of found) if (!store.get("stray_effect", s.key)) await note(s.key, noteStray(s, this.#time()));
    // The word of the restore goes first: until the line stands the journal still says `restoring`, and after it that word would mean another restore.
    rmSync(announced, { force: true });
    // Last: with this line all is dealt with, and the store that does not know `restore` is an older one (R52).
    this.#record({ at: this.#at(), is: "restored", since, restore });
    this.#unreadSince = 0;
    log("restored", { n: open.length }); log("strays", { n: found.length }); log("lost", { n: lost.length });
    return true;
  }
  /** The presses that the store does not have (contract R53). From the newest back: a term of them, each asked for, would take minutes. */
  #lost(presses: readonly PressLine[]): ReturnType<typeof lostPresses> {
    const { store, journal } = this.p, gone = new Set<string>();
    let there = 0;
    for (let i = presses.length - 1; i >= 0 && there < LOOK_BACK.known; i--) { const l = presses[i]!; if (l.is !== "kept") continue; if (store.knows(l.tap, this.p.presses.by(l.tap))) there++; else { gone.add(l.tap); there = 0; } }
    return lostPresses(journal.shared, presses, { find: this.#find, knows: (tap) => !gone.has(tap) });
  }
  async #ledgers(): Promise<[Ledger, Ledger]> {
    const { settings, turns, run, files } = this.p, printer = Object.entries(settings.addresses).find(([n]) => n.startsWith("printer:"))?.[1] ?? "127.0.0.1";
    const ask = async (c: Call): Promise<Ledger> => {
      const o = await turns.take(resourceOf(c.op), () => call(c, { run, unlocked: new Set(), readFile: (p) => files.read(p) }));
      return { read: o.is === "ok", later: o.is === "busy" || (o.is === "refused" && o.away === true), data: o.is === "ok" ? o.data : null };
    };
    // Prints can go to a found printer with no configured address (R39); `print.status` reads this host's queue alone.
    return [await ask({ op: "print.status", input: { printer } }), await ask({ op: "exam.reconcile", input: {} })];
  }

  // ---- The store -------------------------------------------------------------------------------------------------------
  readonly #find: Lookup = (type, key) => this.p.store.get(type, key);
  /** One event through the machine into the store. Null when it is kept, else the code of the refusal. */
  async #move(id: string, event: (e: Effect, o: StoredObject, find: Lookup) => EffectEvent | null, by: Exclude<Actor, "teacher"> = "runner", withinMs = Infinity, beforeBatch?: () => boolean): Promise<string | null> {
    const { store, now } = this.p;
    for (let n = 0; ; n++) {
      const made = await this.#patient(() => {
        if (beforeBatch && !beforeBatch()) return "held_after_restore";
        const o = store.get("effect", id);
        if (!o) return "effect_missing";
        const seen = new Map([[`effect:${id}`, { id: storeRef("effect", id), revision: o.revision }]]);
        // Whatever was read for this step must still stand as it was read when the step is kept.
        const find: Lookup = (type, key) => { const x = store.get(type, key); if (x) seen.set(`${type}:${key}`, { id: storeRef(type, key), revision: x.revision }); return x; };
        const e = effectFromStore(id, o.props), ev = event(e, o, find);
        if (!ev) return null;
        const m = move(e, ev, by, EFFECT_RULES[e.kind as EffectKind], now(), find);
        if (!m.ok) return m.code;
        const b = batchOf(m, this.#request(id, o.revision, ev.name));
        return b && { ...b, actions: b.actions.map((a, i) => (i === 0 ? { ...a, expected: [...seen.values()] } : a)) };
      }, withinMs);
      if (made === null || typeof made === "string") return made;
      const a = await this.#patient(() => (beforeBatch && !beforeBatch() ? { ok: false as const, item: 0, code: "held_after_restore", failed: ["held_after_restore"] } : store.batch(made)), withinMs);
      this.#known.delete(id);
      if (a.ok) return null;
      if (a.code !== "revision_conflict" || n >= 5) return a.failed[0] ?? a.code;
    }
  }
  /** Again and again until the store answers: the same bytes, so what was kept the first time is not kept twice. */
  async #patient<T>(what: () => T, withinMs = Infinity): Promise<T> {
    const { now, pause } = this.p, end = now() + withinMs;
    for (let wait = 250; ; wait = Math.min(wait * 2, 5 * S)) {
      try { return what(); } catch (e) { if (!(e instanceof StoreAway) || now() >= Math.min(end, this.#stopBy)) throw e; }
      await pause(wait);
    }
  }
  /** Made from what it answers to, so that the same step is the same request, and a step on another state another one. */
  #request(...of: string[]): string { return `run-${sha256(of.join("\n")).slice(0, 40)}`; }
  #effect(o: Open): Effect {
    let x = this.#known.get(o.key);
    if (x?.revision !== o.revision) { x = this.p.store.get("effect", o.key) ?? undefined; if (!x) throw new StoreAway("store_failure"); this.#known.set(o.key, x); }
    return effectFromStore(o.key, x!.props);
  }
  #fresh(id: string): Effect { const o = this.p.store.get("effect", id); if (!o) throw new StoreAway("store_failure"); return effectFromStore(id, o.props); }
  #planOf(id: string): string { try { const e = this.#fresh(id); return OVER.includes(e.state) ? "" : e.planDir; } catch { return this.p.journal.of(id)?.dir ?? ""; } }

  // ---- Small things ----------------------------------------------------------------------------------------------------
  #sending(e: Effect): Ready {
    const { store, journal, settings } = this.p, x = effectOf(e.job as JobKindId, e.kind as EffectKind), last = journal.of(e.id), o = this.#known.get(e.id) ?? store.get("effect", e.id)!;
    const content = x.content.parse(JSON.parse(String(o.props["content"]))) as never;
    const sending: Sending<never> = {
      subject: e.subject, thing: e.thing, day: e.day, recipient: e.recipient, content, base: e.base, lms: String(store.get("student", e.subject)?.props["student_id"] ?? ""), dir: "",
      // A restored store may not know the directory; the journal does.
      plan: e.planDir || last?.dir || "", approve: last?.approve ?? "", settings: settings.addresses,
      graded: (sitting) => store.get("sitting", sitting)?.props["grading"] === "graded" && Number(store.fn("sql_unmarked_in_sitting", { sitting: storeRef("sitting", sitting) })) === 0,
    };
    return { x, sending, resource: resourceOf(x.act({ ...sending, dir: "/plan" }, "").op) };
  }
  readonly #heard = (op: OpId, o: Outcome, ms: number): void => {
    if (resourceOf(op) === "lms") this.p.says.heard(o);
    this.p.log("asked", { op, code: "code" in o ? o.code : o.is, ms });
  };
  #tools(run: Run, tell: Tell, unlocked: ReadonlySet<EffectKind> = new Set()): Tools {
    const { files } = this.p;
    return { run, tell, unlocked, writeFile: (p, t) => files.write(p, t), readFile: (p) => files.read(p), place: (sha, to) => files.place(sha, to) };
  }
  /**
   * Nobody answered a reading. The LMS may be away, or this one record may never be readable, and that would hold up the whole class: so what
   * he pressed for the LMS on this day of this pupil goes to the end of the line, in the order it had. The sheets keep his order always.
   */
  #noAnswer(e: Effect, resource: Resource): void {
    this.#later(resource, LATER.away);
    if (resource !== "lms") return;
    for (const o of this.#walked) {
      const x = this.#effect(o);
      if (x.subject === e.subject && x.day === e.day && x.kind !== "print" && x.kind !== "drive") this.#place.set(o.key, ++this.#lastPlace);
    }
  }
  #later(what: string, ms: number): void { this.#notBefore.set(what, this.p.now() + ms); }
  #at(): string { return new Date(this.p.now()).toISOString(); }
  #time(): string { return second(this.#at()); }
  #line(e: Effect, is: CallLine["is"], approve: string, dir: string, state: CallLine["state"]): CallLine {
    return { at: this.#at(), is, effect: e.id, kind: e.kind as EffectKind, subject: e.subject, day: e.day, thing: e.thing, approve, dir, state };
  }
}

/** So many of the presses as can show a dump, and each line that says where the file began. */
function newestOf(presses: readonly PressLine[]): PressLine[] {
  let n = 0;
  return presses.toReversed().filter((l) => l.is === "new" || n++ < LOOK_BACK.known).toReversed();
}
/** The store takes no part of a second. */
const second = (at: string): string => at.replace(/\.\d+Z$/, "Z");
interface Ready { x: JobEffect<never>; sending: Sending<never>; resource: Resource }
interface Ledger { read: boolean; later: boolean; data: unknown }

/** Stands between a job and `edu-ops` and knows which operation each argument list was made for: for the log, the LMS, and what `away` means. */
class Watch {
  readonly #asked: Call[] = [];
  /** The last answer was none: the other side is not there. */
  away = false;
  readonly effect: JobEffect<never>;
  constructor(x: JobEffect<never>, readonly program: Run, readonly heard: (op: OpId, o: Outcome, ms: number) => void) {
    const note = <T extends Call | null>(c: T): T => { if (c) this.#asked.push(c); return c; };
    this.effect = {
      ...x, prepare: (e) => x.prepare(e).map((p) => (answers: readonly unknown[]) => note(typeof p === "function" ? p(answers) : p)), act: (e, approve) => note(x.act(e, approve)), look: (e) => x.look(e).map(note),
      ...(x.tell ? { tell: (seen, happened, e) => x.tell!(seen, happened, e)?.map(note) ?? null } : {}),
    } as JobEffect<never>;
  }
  readonly run: Run = async (program, argv, timeoutS) => {
    // Any kind may be named here: this makes no call, it finds the one that was let through.
    const same = (c: Call): boolean => { const b = buildArgv(c.op, c.input, ALL); return b.ok && b.argv.length === argv.length && b.argv.every((a, i) => a === argv[i]); };
    const op = this.#asked.findLast(same)?.op, from = performance.now(), ended = await this.program(program, argv, timeoutS);
    if (!op) throw new Error("an argument list that no job asked for");
    const o = judge(op, ended);
    this.away = o.is === "refused" && o.away === true;
    this.heard(op, o, performance.now() - from);
    return ended;
  };
}
/** Formats an effect-content parse error into a short, PII-free line naming the 1-based item/pupil number and reason. */
function describeInputError(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues.slice(0, 6).map((issue) => {
      const path = issue.path;
      const head = path[0];
      const idx = path[1];
      let where = "";
      if ((head === "items" || head === "targets") && typeof idx === "number") {
        const rest = path.slice(2).map(String).join(".");
        where = `${head === "items" ? "item" : "pupil"} ${idx + 1}${rest ? ` (${rest})` : ""}`;
      } else if (path.length > 0) {
        where = path.map((p) => (typeof p === "number" ? String(p + 1) : String(p))).join(".");
      }
      return where ? `${where}: ${issue.message}` : issue.message;
    }).join("; ");
  }
  return error instanceof Error ? error.message.slice(0, 200) : "invalid input";
}
const ALL: ReadonlySet<EffectKind> = new Set(Object.keys(EFFECT_RULES) as EffectKind[]);

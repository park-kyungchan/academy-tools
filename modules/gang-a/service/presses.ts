/**
 * The way of a press into the store: one after the other, in the order in which they came, each once.
 *
 *   here: made into a batch -> on the disk -> the store -> its line in `presses` -> the answer
 *   away: a tap goes to the disk and waits, the page hears "not kept yet"; save, print and send are refused
 *
 * One tap that the store fails at again and again, while it reads and while it takes others, is put aside in sight, whole, and those behind
 * it go on. Whether it is the tap or the store is found by trying: after three failures at one tap the next one is tried
 * too. If that one goes in, the first is at fault. If it fails as well, the store is, and all wait in their order.
 *
 *   restored: the store came back from a dump and is being compared (contract R52): no press is taken, and none is called refused
 *
 * A save, a print or a send whose answer was lost is never sent again by itself: later the service asks the store
 * whether it stands there. His word for something that leaves the house holds for that moment only.
 */
import { canonical, sha256 } from "../contract/effect/approval.ts";
import { EFFECT_RULES } from "../contract/effect/rules.ts";
import { slotOf } from "../contract/effect/states.ts";
import type { AsideTap, PressAnswer } from "../contract/messages/api.ts";
import { OFFLINE, type Press } from "../contract/messages/press.ts";
import { afterKept, type KeptPress } from "../contract/messages/saw.ts";
import { answerTo, fromPress, inRecordToday, whatIsFirst, whatStandsThere, type Made, type PressBatch, type PressContext } from "../contract/store/from-press.ts";
import { isDiffedText, textDiffRows, textLinesOf, uncountedRows, type SeenRow } from "../contract/rules/kept.ts";
import { ruleName } from "../contract/rules/propose.ts";
import { effectKey } from "../contract/keys.ts";
import type { EffectKind } from "../contract/vocabulary.ts";
import type { Journal, Tap } from "./journal.ts";
import type { Kept } from "./kept.ts";
import { known } from "./known.ts";
import { StoreAway, type Store } from "./store.ts";

interface Asked { promise: Promise<PressAnswer>; resolve: (a: PressAnswer) => void }
export interface PressesOptions {
  store: Store; journal: Journal; kept: Kept; now: () => Date; seq: () => number;
  /** The draft behind an approval, derived anew from the view he was shown and from what the store says now. */
  draft: (p: Press) => ReturnType<PressContext["draft"]> | Promise<ReturnType<PressContext["draft"]>>;
  /** What was read of a row or week on the LMS (contract, `keep_there`), and the items that he was shown and the store lacks (R63). */
  there: PressContext["there"]; shown: PressContext["shown"];
  /** What the service kept today for a rule proposal (Q6 of loop.md). */
  offered?: PressContext["offered"];
  /** The store has it: which types changed, and how many actions it took. */
  onKept: (types: ReadonlySet<string>, actions: number, p: Press, objects?: readonly string[]) => void;
  onAnswer?: (p: Press, a: PressAnswer, ms: number) => void;
  onAway: (code: string) => void;
  /** A press was put aside, or settled. */
  onAside?: () => void;
  /** Q9: `rule.silent` rows for stopped rules matching this decision press. */
  silent?: (p: Press, at: string) => readonly SeenRow[];
  /** Q8: derive draft content with `edits: {}` for `approve_text` diffing. */
  draftEmpty?: (p: Press) => Promise<unknown | null>;
  /** Optional override for replayable rule lookup when verifying `adopt_standard.settles` (Q13). */
  replayable?: PressContext["replayable"];
  /** Rules that still emit lists but are not counted as rule cases and stop nothing. */
  uncounted?: ReadonlySet<string>;
}
/** The store is not there at all, or not ours: no tap is to blame, however often it is tried. */
const OF_THE_STORE: ReadonlySet<string> = new Set(["store_busy", "store_not_found", "role_not_admitted", "unknown_domain"]);
const TRIES = 3;
/** What a page needs to say which press it was. */
export function asideLine(t: Tap): AsideTap {
  const p = t.press as Press & Record<string, unknown>, s = (k: string): string => (typeof p[k] === "string" ? p[k] : "");
  return { tap: t.tap, do: p.do, object: Object.keys(p.saw)[0] ?? "", student: s("student") || s("subject"), choice: s("verdict") || s("kind"), at: p.at, device: p.device, code: t.aside?.code ?? "" };
}
/** The engine reads no request above 64 KiB; the frame around the batch needs a little of it. */
const REQUEST_BYTES = 64 * 1024 - 256;
const notKept = (tap: string): PressAnswer => ({ is: "not_kept", tap, retry_after_s: 3 });
const refused = (tap: string, code: string): PressAnswer => ({ is: "refused", tap, code });
const again = (a: PressAnswer): PressAnswer => (a.is === "kept" ? { ...a, again: true } : a);
export const utcSecond = (d: Date): string => `${d.toISOString().slice(0, 19)}Z`;

/** Our own disk took nothing: the store has not heard of the press. */
class KeepFailed extends Error {}
/** The store has the press and `presses` has no line of it. Nobody may hear that it is kept, or a restore would lose it without a trace. */
class LineFailed extends Error {}
/** The store went away, or came back from a dump, while the press was being made: nothing is sent, and it waits. */
class NotNow extends Error {}

export class Presses {
  /** Taps without an answer, oldest first. */
  readonly #waiting: Tap[];
  readonly #asked = new Map<string, Asked>();
  /** Batches that were sent and not answered, by this process or the one before it. */
  readonly #unsure = new Set<string>();
  /** How often the store failed at a tap although it could be read. */
  readonly #tries = new Map<string, number>();
  #aside: Tap[];
  #away = true;
  #restored = false;
  /** How many were kept so far: the order in which one saw what the other left. */
  #n: number;
  /** The tap whose batch is with the store at this moment: only the store's answer says what became of it. */
  #flying = "";
  #pumping: Promise<void> | null = null;
  #stopped = false;

  constructor(readonly o: PressesOptions) {
    this.#waiting = o.journal.open;
    this.#aside = o.journal.aside;
    this.#n = Math.max(0, ...o.journal.all.map((t) => t.kept ?? 0));
    for (const t of [...this.#waiting, ...this.#aside]) if (t.batch) this.#unsure.add(t.tap);
  }
  get away(): boolean { return this.#away; }
  /** Set while the store is compared with what we know: it answers, and takes nothing. */
  get restored(): boolean { return this.#restored; }
  /** How many taps the store does not have yet. */
  get waiting(): number { return this.#waiting.length; }

  get aside(): AsideTap[] { return this.#aside.map(asideLine); }
  /** His word on one that was put aside. False when it is not there any more. */
  async settle(tap: string, then: "again" | "let_go"): Promise<boolean> {
    const t = this.#aside.find((x) => x.tap === tap);
    if (!t) return false;
    this.#aside = this.#aside.filter((x) => x !== t);
    if (then === "again") await this.#bringBack([t], "last");
    else { t.answer = refused(t.tap, "let_go"); this.#unsure.delete(t.tap); await this.o.journal.end(t, true); }
    this.o.onAside?.();
    return true;
  }

  /** The store answered: what waits goes in now. */
  here(): void { this.#away = this.#restored = false; this.#pump(); }
  gone(code: string, restored = false): void {
    const was = this.#away;
    this.#away = true; this.#restored = restored;
    if (!was) this.o.onAway(code);
    this.#hold();
  }
  /** Ends the batch that is on its way and begins no other. */
  async stop(): Promise<void> { this.#stopped = true; await this.#pumping; this.#hold(); }

  /** `box`: it came by an outbox. */
  submit(p: Press, teacher: string, box = false): Promise<PressAnswer> {
    const { taps } = this.o.journal, sha = sha256(canonical(p)), known = taps.get(p.tap);
    if (known) {
      if (known.sha !== sha) return Promise.resolve(refused(p.tap, "request_id_reused"));
      const wrote = box && !known.box ? this.#boxed(known) : Promise.resolve();
      if (known.answer) return wrote.then(() => again(known.answer!));
      if (known.aside) return Promise.resolve({ is: "aside", tap: p.tap, code: known.aside.code });
      if (this.#away || this.#stopped) return wrote.then(() => notKept(p.tap));
      // It came before a restart, or while the store was away, and is on its way in now: the page waits with it.
      const waits = this.#asked.get(p.tap) ?? Promise.withResolvers<PressAnswer>();
      this.#asked.set(p.tap, waits);
      return waits.promise.then(again);
    }
    if ((this.#away || this.#stopped) && !OFFLINE.has(p.do)) return Promise.resolve(refused(p.tap, this.#restored ? "store_restored" : "store_away"));
    const t: Tap = { tap: p.tap, sha, teacher, at: utcSecond(this.o.now()), press: p, ...(box ? { box } : {}) }, asked = Promise.withResolvers<PressAnswer>(), from = performance.now();
    taps.set(t.tap, t);
    this.#waiting.push(t);
    this.#asked.set(t.tap, asked);
    if (this.#away || this.#stopped) this.#hold(); else this.#pump();
    return asked.promise.then((a) => { this.o.onAnswer?.(p, a, performance.now() - from); return a; });
  }
  /** Sent alone first, and again with those behind it: also after a restart those know that they came after it. */
  async #boxed(t: Tap): Promise<void> {
    t.box = true;
    await this.o.journal.keep(t).catch((e: unknown) => console.error(`journal: ${String(e)}`));
  }
  /**
   * The press for making the batch and the question: all presses that one device made offline name what stood there before the first of
   * them, so each saw what the earlier ones left, in this call or a former one (contract R23). What he sent stays as he sent it.
   */
  #rests(t: Tap): Press {
    const p = t.press!;
    if (!t.box || !OFFLINE.has(p.do)) return p;
    const left = (x: Tap): Readonly<Record<string, string>> => (x.answer?.is === "kept" ? x.answer.revisions : {});
    const own = this.o.journal.all.filter((x) => x.box && x.said?.device === p.device && x.teacher === t.teacher && Object.keys(left(x)).some((id) => p.saw[id] !== undefined));
    return afterKept(p, own.sort((a, b) => a.kept! - b.kept!).map((x): KeptPress => ({ press: x.said as Press, revisions: left(x) })));
  }

  #pump(): void {
    if (this.#pumping) return;
    this.#pumping = this.#run().finally(() => { this.#pumping = null; if (this.#away) this.#hold(); if (!this.#away && !this.#stopped && this.#waiting.length) this.#pump(); });
  }
  async #run(): Promise<void> {
    let next: Tap | undefined, suspect: Tap | undefined;
    while (!this.#away && !this.#stopped && this.#waiting.length) {
      const t = next ?? this.#waiting[0]!;
      next = undefined;
      let a: PressAnswer;
      try { a = await this.#one(t); } catch (e) {
        // Refused meanwhile (`#hold`): whoever pressed was told that nothing is sent, so nothing follows.
        if (!this.#waiting.includes(t)) continue;
        if (e instanceof NotNow) return;
        const go = await this.#failed(t, e);
        if (go === "away") return;
        // Only one that failed directly before another went in is at fault for certain: the store may have come back between.
        if (go !== "on") { next = go; suspect = t; }
        continue;
      }
      const i = this.#waiting.indexOf(t);
      if (i < 0) continue;
      this.#waiting.splice(i, 1);
      this.#unsure.delete(t.tap); this.#tries.delete(t.tap);
      // The store takes taps. So it was never the store that failed at those that are aside, nor at those that were tried before this one.
      const proven = a.is === "kept" && !a.again;
      if (proven) for (const x of this.#aside) if (x.aside!.unproven) { x.aside!.unproven = false; await this.o.journal.keep(x).catch(() => {}); }
      if (a.is === "kept") t.kept = ++this.#n;
      t.answer = a;
      if (a.is === "kept") this.o.journal.end(t).catch((e: unknown) => console.error(`journal: ${String(e)}`));
      else await this.o.journal.end(t, true).catch((e: unknown) => console.error(`journal: ${String(e)}`));
      this.#tell(t, a);
      if (proven && suspect) await this.#putAside(suspect, this.#why.get(suspect.tap)!, false);
      if (proven) for (const x of this.#waiting) if ((this.#tries.get(x.tap) ?? 0) >= TRIES) this.#tries.set(x.tap, TRIES - 1);
      suspect = undefined;
    }
  }
  readonly #why = new Map<string, string>();
  /** What follows when no answer came: the store is away, or this tap is, or the next one is tried to find out which. */
  async #failed(t: Tap, e: unknown): Promise<"away" | "on" | Tap> {
    if (e instanceof KeepFailed) {
      // The disk is full: it is not kept here, and the page still has it.
      console.error(`press ${t.tap}: ${e.message}`);
      this.#forget(t);
      this.#tell(t, OFFLINE.has(t.press!.do) ? notKept(t.tap) : refused(t.tap, "store_away"));
      return "on";
    }
    if (e instanceof LineFailed) {
      // The same batch goes again until its line stands: the store changes nothing by it a second time.
      console.error(`presses ${t.tap}: ${e.message}`);
      this.gone("service_failure");
      return "away";
    }
    if (!(e instanceof StoreAway)) {
      // We are wrong ourselves, and would be so each time.
      console.error(`press ${t.tap}: ${e instanceof Error ? e.message : String(e)}`);
      return (await this.#putAside(t, "service_failure", false)) ? "on" : "away";
    }
    console.error(`store: ${e.code} at ${t.tap}`);
    if (OF_THE_STORE.has(e.code)) { this.gone(e.code); return "away"; }
    const tries = (this.#tries.get(t.tap) ?? 0) + 1;
    this.#tries.set(t.tap, tries); this.#why.set(t.tap, e.code);
    // One stood aside on trial, and now the store fails at another too: then it is the store, and that one was first.
    const onTrial = this.#aside.filter((x) => x.aside!.unproven);
    if (onTrial.length) {
      this.#aside = this.#aside.filter((x) => !x.aside!.unproven);
      await this.#bringBack(onTrial, "first");
      this.o.onAside?.();
    } else if (tries >= TRIES && t === this.#waiting[0]) {
      const other = this.#waiting.slice(1).reduce<Tap | undefined>((least, x) => (!least || (this.#tries.get(x.tap) ?? 0) < (this.#tries.get(least.tap) ?? 0) ? x : least), undefined);
      if (other) return other;
      if (await this.#putAside(t, e.code, true)) return "on";
    }
    this.gone(e.code);
    return "away";
  }
  /** False when even that could not be written down: then it goes on waiting. */
  async #putAside(t: Tap, code: string, unproven: boolean): Promise<boolean> {
    // It may stand in the store after all, and only the answer never came.
    if (this.#unsure.has(t.tap)) try {
      if (await this.#stands(t)) {
        const p = this.#rests(t), sends = p.do === "approve_text" || p.do === "request_effect";
        // What his press sends off is known without the store; without revisions a later press of his is asked about, never let through.
        let a: Extract<PressAnswer, { is: "kept" }> = { is: "kept", tap: t.tap, again: true, seq: this.o.seq(), revisions: {}, ...(sends ? { effect: effectKey(t.tap) } : {}) }, edits: { type: string; key: string }[] = [];
        try {
          // Sent once more it changes nothing, and the engine says what the lost answer said: which rows, at which revisions.
          const said = await this.o.store.batch(t.batch!), whole = await this.#answer(p, t.teacher, said);
          if (said.ok && whole.is === "kept") { a = whole; edits = said.edits; }
        } catch { /* It stays deaf to this one. */ }
        await this.#line(t, a.effect ?? "");
        this.o.onKept(new Set(edits.map((e) => e.type)), 0, p, edits.map((e) => `${e.type}:${e.key}`));
        this.#leave(t);
        this.#unsure.delete(t.tap);
        t.kept = ++this.#n;
        t.answer = a;
        await this.o.journal.end(t);
        this.#tell(t, a);
        return true;
      }
    } catch { return false; }
    t.aside = { code, unproven };
    try { await this.o.journal.keep(t); } catch (e) { console.error(`journal: ${String(e)}`); delete t.aside; return false; }
    this.#leave(t);
    this.#aside.push(t);
    this.#tell(t, { is: "aside", tap: t.tap, code });
    this.o.onAside?.();
    return true;
  }
  #leave(t: Tap): void {
    const i = this.#waiting.indexOf(t);
    if (i >= 0) this.#waiting.splice(i, 1);
    this.#tries.delete(t.tap); this.#why.delete(t.tap);
  }
  async #bringBack(taps: readonly Tap[], where: "first" | "last"): Promise<void> {
    for (const t of taps) { delete t.aside; await this.o.journal.keep(t).catch((e: unknown) => console.error(`journal: ${String(e)}`)); }
    if (where === "last") this.#waiting.push(...taps); else { this.#waiting.unshift(...taps); for (const t of taps) this.#tries.set(t.tap, TRIES); }
    if (!this.#away && !this.#stopped) this.#pump();
  }
  /** A batch that was made before the press named its teacher has no agent, and stands in the store without one. */
  #stands(t: Tap): Promise<boolean> { return this.o.store.applied(t.tap, (t.batch as Partial<PressBatch> | undefined)?.agent ?? ""); }
  /** The line of `presses`, on the disk before anybody hears that the press is kept. */
  async #line(t: Tap, effect: string): Promise<void> {
    const p = t.press as Press & Record<string, unknown>;
    try { await this.o.kept.add({ tap: t.tap, do: p.do, object: Object.keys(p.saw)[0] ?? "", student: typeof p["student"] === "string" ? p["student"] : "", effect, by: (t.batch as Partial<PressBatch> | undefined)?.agent ?? "" }); } catch (e) { throw new LineFailed(e instanceof Error ? e.message : String(e)); }
  }
  async #one(t: Tap): Promise<PressAnswer> {
    const p = this.#rests(t);
    if (!t.batch) {
      const made = await this.#make(p, t);
      this.#still(t);
      if (!made.ok) return this.#answer(p, t.teacher, made);
      if (Buffer.byteLength(JSON.stringify(made.batch)) > REQUEST_BYTES) return refused(t.tap, "too_many_at_once");
      t.batch = made.batch;
      try { await this.o.journal.keep(t); } catch (e) { throw new KeepFailed(e instanceof Error ? e.message : String(e)); }
    } else if (this.#unsure.has(t.tap) && !OFFLINE.has(p.do) && !(await this.#stands(t))) return refused(t.tap, "store_away");
    this.#still(t);
    // From here on it may stand in the store, and `#hold` refuses it no more.
    this.#unsure.add(t.tap);
    const { batch } = t;
    let said;
    this.#flying = t.tap;
    try { said = await this.o.store.batch(batch); } catch (e) {
      if (e instanceof StoreAway && e.nothingHappened) this.#unsure.delete(t.tap);
      throw e;
    } finally { this.#flying = ""; }
    const a = await this.#answer(p, t.teacher, said);
    if (said.ok && a.is === "kept") {
      await this.#line(t, a.effect ?? "");
      this.o.onKept(new Set(said.edits.map((e) => e.type)), said.again ? 0 : batch.actions.length, p, said.edits.map((e) => `${e.type}:${e.key}`));
    }
    return a;
  }
  /** Asked after each wait before the store hears of it: a beat runs beside this and may have answered for it. */
  #still(t: Tap): void { if (this.#away || !this.#waiting.includes(t)) throw new NotNow(t.tap); }
  async #make(p: Press, t: Tap): Promise<Made> {
    const pressForStore = this.#stripUncounted(p);
    const { store, shown, there } = this.o, d = pressForStore.do === "approve_text" || pressForStore.do === "request_effect" ? await this.o.draft(pressForStore) : null, draft = (): typeof d => d;
    const silent = this.o.silent?.(pressForStore, t.at);
    let textDiff: readonly SeenRow[] | undefined;
    if (pressForStore.do === "approve_text" && isDiffedText(pressForStore.kind)) {
      // What he changed is worth keeping, never worth a lost press: without the bare draft nothing is kept.
      const baseContent = await Promise.resolve(this.o.draftEmpty?.(pressForStore)).catch((e: unknown) => { console.error(`text diff ${t.tap}: ${e instanceof Error ? e.name : "failed"}`); return null; });
      if (baseContent !== null && baseContent !== undefined) {
        textDiff = textDiffRows(textLinesOf(pressForStore.kind, baseContent), textLinesOf(pressForStore.kind, pressForStore.content), `${pressForStore.kind}|${pressForStore.subject}|${pressForStore.day}`, t.at);
      }
    }
    return await known(store, ({ find, was, ask }) => fromPress(pressForStore, {
      teacher: t.teacher, now: t.at, ruleOf: (k) => EFFECT_RULES[k as EffectKind], find, was, ask, draft, shown, there, offered: this.o.offered ?? (() => null),
      ...(silent?.length ? { silent } : {}),
      ...(textDiff?.length ? { textDiff } : {}),
      ...(this.o.replayable ? { replayable: this.o.replayable } : {}),
    }));
  }
  /** Clear rule attribution on presses naming an uncounted rule (so `sql_rules` does not count it as a rule's case), while remembering what was shown in `seen` under `shown.uncounted` and leaving `blind` as pressed. */
  #stripUncounted(p: Press): Press {
    if (!this.o.uncounted?.size || !("decided" in p)) return p;
    const rule = p.decided.rule;
    if (rule === undefined || !this.o.uncounted.has(ruleName(rule))) return p;
    const { proposal, proposal_version, rule: _r, proposed, ...rest } = p.decided;
    const shown = {
      proposal_by: p.decided.proposal_by,
      ...(proposal !== undefined ? { proposal } : {}),
      ...(proposal_version !== undefined ? { proposal_version } : {}),
      ...(proposed !== undefined ? { proposed } : {}),
    };
    return { ...p, decided: { ...rest, proposal_by: "nobody", seen: [...rest.seen, ...uncountedRows(rule, shown, p.at)] } };
  }
  async #answer(p: Press, teacher: string, said: Parameters<typeof answerTo>[1]): Promise<PressAnswer> {
    const { store } = this.o;
    const note = said.ok && p.do === "uncheck_homework" ? (await known(store, ({ find }) => inRecordToday(p, find, this.o.now().toISOString())).catch(() => false) ? "in_record_today" : undefined) : undefined;
    const a = answerTo(p.tap, said, this.o.seq(), [], () => undefined, note);
    if (a.is === "refused" && a.code === "kind_first_only") {
      const first = await known(store, ({ ask }) => whatIsFirst(p, { ask })).catch(() => undefined);
      return answerTo(p.tap, said, this.o.seq(), [], () => first);
    }
    if (a.is !== "question" || a.code === "text_not_shown") return a;
    // The question stands without this; it only says what is there now.
    const now = await this.#openEffect(p, a.code).then((open) => known(store, ({ find, ask }) => whatStandsThere(p, { teacher, find, ask }, open))).catch(() => []);
    return answerTo(p.tap, said, this.o.seq(), now);
  }
  /** What takes the place he wants: by the contract's own slot, in which the day counts for some things only (R11). */
  async #openEffect(p: Press, code: string): Promise<string | null> {
    if (code !== "slot_taken" || (p.do !== "approve_text" && p.do !== "request_effect")) return null;
    const thing = p.do === "request_effect" ? p.thing : "", open = (await this.o.store.fn("sql_effects_open", {})) as { key: string; kind: string; subject: string; thing: string; day: string }[];
    const slot = (e: { kind: string; subject: string; thing: string; day: string }): string => slotOf({ ...e, kind: e.kind as EffectKind });
    return open.find((e) => slot(e) === slot({ kind: p.kind, subject: p.subject, thing, day: p.day }))?.key ?? null;
  }

  /** The store is away: whoever waits for an answer gets the one that is true now. */
  #hold(): void {
    for (const t of [...this.#waiting]) {
      if (!this.#asked.has(t.tap)) continue;
      // It may go out in the next moment, so nobody hears "not kept" of it; it is answered when its batch is.
      if (t.tap === this.#flying && !OFFLINE.has(t.press!.do)) continue;
      if (!OFFLINE.has(t.press!.do) && !this.#unsure.has(t.tap)) {
        this.#forget(t);
        this.#tell(t, refused(t.tap, this.#restored ? "store_restored" : "store_away"));
        continue;
      }
      const tell = (): void => this.#tell(t, notKept(t.tap));
      // With a batch it is on the disk already; without one it must be there before the page hears of it.
      if (t.batch) tell();
      else this.o.journal.keep(t).then(tell, (e: unknown) => { console.error(`journal: ${String(e)}`); if (!this.#unsure.has(t.tap)) this.#forget(t); tell(); });
    }
  }
  #forget(t: Tap): void {
    const i = this.#waiting.indexOf(t);
    if (i >= 0) this.#waiting.splice(i, 1);
    this.o.journal.taps.delete(t.tap);
    this.#unsure.delete(t.tap); this.#tries.delete(t.tap); this.#why.delete(t.tap);
  }
  #tell(t: Tap, a: PressAnswer): void {
    const asked = this.#asked.get(t.tap);
    this.#asked.delete(t.tap);
    asked?.resolve(a);
  }
}

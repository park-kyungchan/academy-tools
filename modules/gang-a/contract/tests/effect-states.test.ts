import { describe, expect, test } from "bun:test";
import { firstNumbers } from "../job/print-item.ts";
import { storeRef } from "../keys.ts";
import type { StoredObject } from "../store/memory.ts";
import { TODAY } from "../invented/class.ts";
import { EFFECT_RULES } from "../effect/rules.ts";
import { cutThere, effectFromStore, move, type StoreAction } from "../effect/store.ts";
import type { EffectKind } from "../vocabulary.ts";
import {
  ASK_AGAIN_AFTER_MS, EFFECT_EVENTS, EFFECT_STATES, OPEN_STATES, ROW_WAIT_MS, SECOND_LOOK_AFTER_MS, TRANSITIONS,
  BEGIN_WITHIN_MS, atStart, cancelSecondsLeft, isOpen, needsHisWord, newEffect, enqueue, slotOf, step,
  type Actor, type Effect, type EffectEvent, type EffectEventName, type EffectRule, type EffectState,
} from "../effect/states.ts";

const T0 = 1_800_000_000_000;
const ACTORS: Actor[] = ["teacher", "runner", "restore"];
const text: EffectRule = { cancelSeconds: 0, waitsForRow: true, sheets: false, ledger: false };
const message: EffectRule = { cancelSeconds: 60, waitsForRow: false, sheets: false, ledger: true };
const paper: EffectRule = { cancelSeconds: 0, waitsForRow: false, sheets: true, ledger: false };
const RULES = { text, message, paper };
const fresh = (over: Partial<Effect> = {}): Effect => ({
  ...newEffect({ id: "e1", kind: "k", job: "j", subject: "p1", thing: "", day: "2027-01-11", recipient: "r", digest: "d", base: "b", revisions: { x: "1", y: "2" }, sheetsTotal: 5 }, T0),
  ...over,
});
const PLAN = { digest: "d", base: "b", revisions: { y: "2", x: "1" } };
const eventsOf = (name: EffectEventName): EffectEvent[] => {
  switch (name) {
    case "begin": return [{ name, plan: PLAN, dir: "/d" }, { name, plan: { ...PLAN, base: "other" }, dir: "/d" }];
    case "confirm": case "there_already": return [{ name, trace: {} }];
    case "restore": return [{ name, begun: false }, { name, begun: true }];
    case "refuse": case "unclear": case "not_begun": return [{ name, code: "c" }];
    case "replace": return [{ name, by: "e2" }];
    case "his_word": return [{ name, happened: true }, { name, happened: false }];
    case "sheets_counted": return [0, 3, 5, 6, 1.5].flatMap((sheets) => [false, true].map((printer_stopped) => ({ name, sheets, printer_stopped })));
    case "not_there": return [{ name, ledger: false }, { name, ledger: true }];
    case "cannot_tell": return [{ name, why: "not_known_there" }];
    default: return [{ name } as EffectEvent];
  }
};
/** Every combination of the fields a decision of the machine reads. */
function* configurations(): Generator<Effect> {
  for (const state of EFFECT_STATES)
    for (const held of [false, true])
      for (const yesAt of [T0, T0 - ASK_AGAIN_AFTER_MS - 1, T0 - ROW_WAIT_MS - 1])
        for (const turnAt of [null, T0 - 30_000, T0 - 60_000, T0 - ASK_AGAIN_AFTER_MS - 1])
          for (const notThereAt of [null, T0 - 1, T0 - SECOND_LOOK_AFTER_MS])
            for (const askHim of [false, true]) yield fresh({ state, held, yesAt, turnAt, notThereAt, askHim });
}

describe("E1 the table is the machine", () => {
  test("E1 every pair of state and event, by every actor, moves only as the table says", () => {
    const reached = new Set<string>();
    const wrong: string[] = [];
    let pairs = 0;
    const approved = (e: Effect) => [e.id, e.digest, e.base, e.recipient, e.day, e.subject, e.kind, e.thing, JSON.stringify(e.revisions)].join("|");
    for (const e of configurations()) for (const name of EFFECT_EVENTS) for (const event of eventsOf(name))
      for (const by of ACTORS) for (const rule of Object.values(RULES)) {
        pairs++;
        const t = TRANSITIONS.find((x) => x.event === name)!;
        const s = step(e, event, by, rule, T0);
        const expected = !t.by.includes(by) ? "not_yours" : !t.from.includes(e.state) ? "not_allowed_here" : null;
        const at = `${name} by ${by} from ${e.state}`;
        if (expected) { if (s.ok || s.code !== expected) wrong.push(at); continue; }
        if (!s.ok) continue;
        // What he approved never changes on the way.
        if (!t.to.includes(s.effect.state) || approved(s.effect) !== approved(e)) wrong.push(`${at} to ${s.effect.state}`);
        // A question is answered by the end: no ended effect waits for him (R15). `replace` and `cancel` end one that nobody asked about.
        if (!isOpen(s.effect.state) && !["replace", "cancel", "there_already"].includes(name) && (s.effect.askHim || s.effect.askWhy !== "")) wrong.push(`${at} still asks`);
        reached.add(`${name}:${e.state}>${s.effect.state}`);
      }
    expect(wrong).toEqual([]);
    expect(pairs).toBeGreaterThan(50_000);
    // No dead row: each from-state and each to-state of the table really occurs.
    const all = [...reached];
    for (const t of TRANSITIONS) {
      for (const from of t.from) if (!all.some((r) => r.startsWith(`${t.event}:${from}>`))) wrong.push(`${t.event} never from ${from}`);
      for (const to of t.to) if (!all.some((r) => r.startsWith(`${t.event}:`) && r.endsWith(`>${to}`))) wrong.push(`${t.event} never to ${to}`);
    }
    expect(wrong).toEqual([]);
  });
  test("E1 one row for each event, and an ended effect never moves again", () => {
    expect(TRANSITIONS.map((t) => t.event).sort()).toEqual([...EFFECT_EVENTS].sort());
    const ended = EFFECT_STATES.filter((s) => !isOpen(s));
    expect(ended).toEqual(["confirmed", "refused", "replaced", "cancelled"]);
    for (const t of TRANSITIONS) for (const s of ended) expect(t.from).not.toContain(s);
  });
});

describe("E2 no second send without his press", () => {
  test("E2 no path of any length calls twice", () => {
    // Walk everything reachable from one press. An age matters only by the limits it has passed, so ages are
    // kept as the largest limit passed; every step may also let any of the limits pass.
    const LIMITS = [0, SECOND_LOOK_AFTER_MS, ASK_AGAIN_AFTER_MS + 1, ROW_WAIT_MS + 1];
    const age = (x: number | null) => x === null ? null : LIMITS.findLast((l) => T0 - x >= l)!;
    for (const rule of Object.values(RULES)) {
      const seen = new Set<string>();
      const todo: Effect[] = [fresh()];
      let begins = 0;
      const wrong: string[] = [];
      while (todo.length) {
        const e = todo.pop()!;
        for (const dt of LIMITS) for (const name of EFFECT_EVENTS) for (const event of eventsOf(name)) for (const by of ACTORS) {
          const s = step(e, event, by, rule, T0 + dt);
          if (!s.ok) continue;
          if (name === "begin") begins++;
          const n = s.effect;
          if (n.calls > 1 || (n.calls === 1 && (n.state === "queued" || n.state === "waiting"))) wrong.push(`${name} to ${n.state} with ${n.calls} calls`);
          const [yes, turn, none] = [age(n.yesAt - dt)!, age(n.turnAt === null ? null : n.turnAt - dt), age(n.notThereAt === null ? null : n.notThereAt - dt)];
          const key = [n.state, n.held, n.askHim, yes, turn, none, n.calls].join();
          if (seen.has(key)) continue;
          seen.add(key);
          todo.push({ ...n, yesAt: T0 - yes, turnAt: turn === null ? null : T0 - turn, notThereAt: none === null ? null : T0 - none });
        }
      }
      expect(wrong).toEqual([]);
      expect(begins).toBeGreaterThan(0);
      expect(seen.size).toBeGreaterThan(20);
    }
  });
  test("E2 while one may have happened, its slot takes no new press", () => {
    const next = fresh({ id: "e2" });
    for (const state of OPEN_STATES) for (const held of [false, true]) {
      const p = enqueue([fresh({ state, held })], next, "e1", text, T0);
      const free = !held && (state === "queued" || state === "waiting");
      expect(p.ok).toBe(free);
    }
  });
});

describe("E3 one open effect for each pupil, day and kind", () => {
  test("E3 a second press must name the first, then takes its place", () => {
    const one = enqueue([], fresh(), null, text, T0);
    if (!one.ok) throw new Error("first press refused");
    expect(enqueue(one.effects, fresh({ id: "e2" }), null, text, T0)).toMatchObject({ ok: false, code: "slot_taken" });
    expect(enqueue(one.effects, fresh({ id: "e2" }), "e9", text, T0)).toMatchObject({ ok: false, code: "replaces_other" });
    const two = enqueue(one.effects, fresh({ id: "e2" }), "e1", text, T0);
    if (!two.ok) throw new Error("replacing press refused");
    expect(two.effects.map((e) => [e.id, e.state, e.replacedBy])).toEqual([["e1", "replaced", "e2"], ["e2", "queued", ""]]);
    expect(two.effects.filter((e) => isOpen(e.state) && slotOf(e) === slotOf(fresh()))).toHaveLength(1);
  });
  test("E3 a press that names one which has ended since is refused: what he meant to change may have gone out (R11)", () => {
    const next = fresh({ id: "e2" });
    for (const state of EFFECT_STATES.filter((s) => !isOpen(s))) expect(enqueue([fresh({ state })], next, "e1", text, T0)).toEqual({ ok: false, code: "replaces_other", open: null });
    expect(enqueue([fresh({ state: "confirmed" })], next, null, text, T0).ok).toBe(true);
  });
  test("E3 another pupil, kind or paper is another slot, and for a text another day", () => {
    for (const other of [{ subject: "p2" }, { day: "2027-01-12" }, { kind: "k2" }, { thing: "paper-2" }])
      expect(enqueue([fresh()], fresh({ id: "e2", ...other }), null, text, T0).ok).toBe(true);
  });
  test("E3 a paper, a pool, an assignment, a print or a report on Drive is the same thing on every day; a file on Drive is not (R11)", () => {
    const next = (kind: string, thing: string, state: Effect["state"] = "uncertain") => { const e = enqueue([fresh({ kind, thing, state })], fresh({ id: "e2", kind, thing, day: "2027-01-12" }), null, text, T0); return e.ok ? "goes" : e.code; };
    expect([next("clinic", "c-1"), next("exam_paper", "c-1"), next("exam_assign", "c-1"), next("print", "report:p1|ZZ02"), next("print", "set"), next("drive", "p1|ZZ02"), next("clinic", "c-1", "queued")])
      .toEqual(["slot_uncertain", "slot_uncertain", "slot_uncertain", "slot_uncertain", "slot_uncertain", "slot_uncertain", "slot_taken"]);
    expect([next("daily_record", ""), next("study_report", ""), next("alimtalk", ""), next("cism", ""), next("drive", "file:class notes"), next("clinic", "c-1", "refused")]).toEqual(["goes", "goes", "goes", "goes", "goes", "goes"]);
  });
  test("E3 a print is in the way of every other print that holds one of its papers, whatever paper it is named by", () => {
    const both = fresh({ thing: "a", papers: ["a", "b"] }), alone = fresh({ id: "e2", thing: "b", papers: ["b"] });
    expect(enqueue([both], alone, null, paper, T0)).toMatchObject({ ok: false, code: "slot_taken", open: { id: "e1" } });
    expect(enqueue([{ ...both, state: "uncertain" }], alone, "e1", paper, T0)).toMatchObject({ ok: false, code: "slot_uncertain" });
    const named = enqueue([both], alone, "e1", paper, T0);
    expect(named.ok && named.effects.map((e) => e.state)).toEqual(["replaced", "queued"]);
    // A third paper goes on, and so does another kind that names the same paper: only sheets lie in one tray.
    expect(enqueue([both], fresh({ id: "e3", thing: "c", papers: ["c"] }), null, paper, T0).ok).toBe(true);
    expect(enqueue([both], alone, null, text, T0).ok).toBe(true);
  });
  test("E3 a press that meets two open prints names one of them, and the other is still in its way", () => {
    const next = fresh({ id: "e3", thing: "a", papers: ["a", "b"] }), open = [fresh({ thing: "a", papers: ["a"] }), fresh({ id: "e2", thing: "b", papers: ["b"] })];
    for (const [named, left] of [["e1", "e2"], ["e2", "e1"]] as const) expect(enqueue(open, next, named, paper, T0)).toMatchObject({ ok: false, code: "slot_taken", open: { id: left } });
  });
});

describe("E4 time", () => {
  test("E4 that its turn came is no yes: pressed at 0:00, turn at 9:00, it asks at 10:00 and not at 19:00", () => {
    const turn = step(fresh(), { name: "turn" }, "runner", text, T0 + 9 * 60_000);
    if (!turn.ok) throw new Error(turn.code);
    const begin = (at: number) => step(turn.effect, { name: "begin", plan: PLAN, dir: "/d" }, "runner", text, T0 + at);
    expect(begin(ASK_AGAIN_AFTER_MS).ok).toBe(true);
    expect(begin(ASK_AGAIN_AFTER_MS + 1)).toEqual({ ok: false, code: "he_must_say_again" });
    expect(needsHisWord(turn.effect, text, T0 + ASK_AGAIN_AFTER_MS + 1)).toBe(true);
  });
  test("E4 a message whose turn came at 9:59 runs its 60 seconds out and goes without a second question (R13)", () => {
    const at = T0 + ASK_AGAIN_AFTER_MS - 1000, turn = step(fresh(), { name: "turn" }, "runner", message, at);
    if (!turn.ok) throw new Error(turn.code);
    const begin = (t: number) => step(turn.effect, { name: "begin", plan: PLAN, dir: "/d" }, "runner", message, t);
    expect(begin(at + 59_000)).toEqual({ ok: false, code: "still_cancellable" });
    expect([begin(at + 60_000).ok, begin(at + 60_000 + BEGIN_WITHIN_MS).ok]).toEqual([true, true]);
    // A runner that stood still meanwhile asks: nobody sees these seconds run any more.
    expect(begin(at + 60_000 + BEGIN_WITHIN_MS + 1)).toEqual({ ok: false, code: "he_must_say_again" });
    // Its turn itself is judged by the ten minutes, for a message as for all.
    expect(step(fresh(), { name: "turn" }, "runner", message, T0 + ASK_AGAIN_AFTER_MS + 1)).toEqual({ ok: false, code: "he_must_say_again" });
  });
  test("E4 after ten minutes in the queue it asks again", () => {
    const e = fresh();
    expect(step(e, { name: "turn" }, "runner", text, T0 + ASK_AGAIN_AFTER_MS).ok).toBe(true);
    const late = T0 + ASK_AGAIN_AFTER_MS + 1;
    expect(needsHisWord(e, text, late)).toBe(true);
    expect(step(e, { name: "turn" }, "runner", text, late)).toEqual({ ok: false, code: "he_must_say_again" });
    const yes = step(e, { name: "still_yes" }, "teacher", text, late);
    expect(yes.ok && step(yes.effect, { name: "turn" }, "runner", text, late).ok).toBe(true);
  });
  test("E4 the 60 seconds of a message start at its turn, not at the press", () => {
    const turn = step(fresh(), { name: "turn" }, "runner", message, T0 + 300_000);
    if (!turn.ok) throw new Error(turn.code);
    expect(cancelSecondsLeft(turn.effect, message, T0 + 300_000)).toBe(60);
    expect(step(turn.effect, { name: "begin", plan: PLAN, dir: "/d" }, "runner", message, T0 + 359_999)).toEqual({ ok: false, code: "still_cancellable" });
    expect(step(turn.effect, { name: "cancel" }, "teacher", message, T0 + 359_999).ok).toBe(true);
    // A second `turn` does not give or take time.
    const again = step(turn.effect, { name: "turn" }, "runner", message, T0 + 330_000);
    expect(again.ok && again.effect.turnAt).toBe(T0 + 300_000);
    expect(step(turn.effect, { name: "begin", plan: PLAN, dir: "/d" }, "runner", message, T0 + 360_000).ok).toBe(true);
  });
  test("E4 a waiting record goes out by itself for two weeks, then only when he says so", () => {
    const waiting = step(fresh(), { name: "no_row" }, "runner", text, T0);
    if (!waiting.ok) throw new Error(waiting.code);
    expect(step(waiting.effect, { name: "row_empty" }, "runner", text, T0 + ROW_WAIT_MS).ok).toBe(true);
    const late = T0 + ROW_WAIT_MS + 1;
    expect(step(waiting.effect, { name: "row_empty" }, "runner", text, late)).toEqual({ ok: false, code: "he_must_say_again" });
    const yes = step(waiting.effect, { name: "still_yes" }, "teacher", text, late);
    expect(yes.ok && step(yes.effect, { name: "row_empty" }, "runner", text, late).ok).toBe(true);
  });
  test("E4 not there: only the second look, a minute later, gives the button back", () => {
    const u = fresh({ state: "uncertain", calls: 1 });
    const one = step(u, { name: "not_there", ledger: false }, "runner", text, T0);
    if (!one.ok) throw new Error(one.code);
    expect(one.effect.state).toBe("uncertain");
    expect(step(one.effect, { name: "not_there", ledger: false }, "runner", text, T0 + SECOND_LOOK_AFTER_MS - 1)).toEqual({ ok: false, code: "too_soon" });
    const two = step(one.effect, { name: "not_there", ledger: false }, "runner", text, T0 + SECOND_LOOK_AFTER_MS);
    expect(two.ok && [two.effect.state, two.effect.reason]).toEqual(["refused", "not_there_twice"]);
  });
  test("E4 for a kind with a ledger of sends no look without it says \"not there\", however often; and no other kind can lean on one (R14)", () => {
    const u = fresh({ state: "uncertain", calls: 1, notThereAt: T0 - SECOND_LOOK_AFTER_MS });
    expect(step(u, { name: "not_there", ledger: false }, "runner", message, T0)).toEqual({ ok: false, code: "ledger_decides" });
    expect(step(u, { name: "not_there", ledger: true }, "runner", message, T0)).toMatchObject({ ok: true, effect: { state: "refused", reason: "not_there_in_ledger" } });
    expect(step(u, { name: "not_there", ledger: true }, "runner", text, T0)).toEqual({ ok: false, code: "ledger_decides" });
  });
});

describe("E8 what no reading can settle", () => {
  test("E8 his word counts only after the runner said it cannot tell, and never brings a second call", () => {
    const u = fresh({ state: "uncertain", calls: 1 });
    expect(step(u, { name: "his_word", happened: false }, "teacher", text, T0)).toEqual({ ok: false, code: "keep_reading" });
    const ask = step(u, { name: "cannot_tell", why: "not_known_there" }, "runner", text, T0);
    if (!ask.ok) throw new Error(ask.code);
    expect(step(ask.effect, { name: "his_word", happened: true }, "teacher", text, T0)).toMatchObject({ ok: true, effect: { state: "confirmed" } });
    expect(step(ask.effect, { name: "his_word", happened: false }, "teacher", text, T0)).toMatchObject({ ok: true, effect: { state: "refused", calls: 1 } });
    expect(step({ ...ask.effect }, { name: "his_word", happened: true }, "teacher", paper, T0)).toEqual({ ok: false, code: "sheets_need_his_count" });
  });
});

describe("E5 the runner sends only what he saw", () => {
  test("E5 another text, base or decision stops it", () => {
    const e = fresh({ turnAt: T0 });
    const plans = [
      { ...PLAN, digest: "z" }, { ...PLAN, base: "z" }, { ...PLAN, revisions: { x: "1", y: "3" } },
      { ...PLAN, revisions: { x: "1" } }, { ...PLAN, revisions: { x: "1", y: "2", z: "1" } },
    ];
    for (const plan of plans) expect(step(e, { name: "begin", plan, dir: "/d" }, "runner", text, T0)).toEqual({ ok: false, code: "plan_differs" });
    expect(step(e, { name: "begin", plan: PLAN, dir: "/d" }, "runner", text, T0).ok).toBe(true);
  });
  test("E5 only a kind with a row may wait for one", () => {
    expect(step(fresh(), { name: "no_row" }, "runner", message, T0)).toEqual({ ok: false, code: "kind_does_not_wait" });
  });
});

describe("E6 after a restore", () => {
  const restored = (state: EffectState, rule: EffectRule) => {
    const s = step(fresh({ state }), { name: "restore", begun: false }, "restore", rule, T0);
    if (!s.ok) throw new Error(s.code);
    return s.effect;
  };
  test("E6 nothing goes out, is cancelled or replaced before the look", () => {
    const e = restored("queued", text);
    for (const ev of [{ name: "turn" }, { name: "still_yes" }, { name: "cancel" }, { name: "replace", by: "e2" }] as EffectEvent[])
      for (const by of ACTORS) expect(step(e, ev, by, text, T0).ok).toBe(false);
    expect(enqueue([e], fresh({ id: "e2" }), "e1", text, T0)).toMatchObject({ ok: false, code: "slot_unchecked" });
  });
  test("E6 found on the LMS: confirmed; not found: refused for every kind, and only a new press sends anything", () => {
    expect(step(restored("queued", message), { name: "confirm", trace: {} }, "runner", message, T0)).toMatchObject({ ok: true, effect: { state: "confirmed", held: false } });
    for (const rule of Object.values(RULES)) for (const state of ["queued", "waiting"] as const) {
      const gone = step(restored(state, rule), { name: "checked_absent" }, "runner", rule, T0);
      expect(gone).toMatchObject({ ok: true, effect: { state: "refused", reason: "restored", held: false, calls: 0 } });
      // (a) of R15: the row of the waiting record appears, empty. Its old yes sends nothing any more.
      if (gone.ok) for (const event of [{ name: "row_empty" }, { name: "turn" }, { name: "still_yes" }, { name: "begin", plan: PLAN, dir: "/d" }] as EffectEvent[])
        for (const by of ACTORS) expect(step(gone.effect, event, by, rule, T0).ok).toBe(false);
    }
  });
  test("E6 one that was sending may have happened", () => {
    expect(restored("sending", message).state).toBe("uncertain");
    expect(step(fresh(), { name: "confirm", trace: {} }, "runner", text, T0)).toEqual({ ok: false, code: "not_allowed_here" });
  });
  test("E6 an old question goes with the restore: first the look, then it is asked anew (R15)", () => {
    for (const state of OPEN_STATES) for (const begun of [false, true]) {
      const s = step(fresh({ state, askHim: true, askWhy: "not_known_there" }), { name: "restore", begun }, "restore", text, T0);
      expect(s).toMatchObject({ ok: true, effect: { askHim: false, askWhy: "" } });
      expect(s.ok && step(s.effect, { name: "his_word", happened: true }, "teacher", text, T0)).toEqual({ ok: false, code: "keep_reading" });
    }
  });
  test("E6 one that the journal knows as begun may have happened, whatever the old store says", () => {
    for (const state of ["queued", "waiting"] as const) expect(step(fresh({ state }), { name: "restore", begun: true }, "restore", text, T0)).toMatchObject({ ok: true, effect: { state: "uncertain", reason: "restored", held: false } });
  });
  test("E6 a held print that may have begun is asked about, and counted only after the question", () => {
    const e = restored("queued", paper);
    expect(step(e, { name: "sheets_counted", sheets: 0, printer_stopped: false }, "teacher", paper, T0)).toEqual({ ok: false, code: "keep_reading" });
    const asked = step(e, { name: "cannot_tell", why: "how_many_sheets" }, "runner", paper, T0);
    if (!asked.ok) throw new Error(asked.code);
    expect(step(e, { name: "confirm", trace: {} }, "runner", paper, T0)).toEqual({ ok: false, code: "sheets_need_his_count" });
    expect(step(asked.effect, { name: "sheets_counted", sheets: 5, printer_stopped: false }, "teacher", paper, T0)).toMatchObject({ ok: true, effect: { state: "confirmed", sheetsOut: 5, held: false } });
  });
  test("E6 without a restore nobody asks about an effect whose call never went out", () => {
    for (const event of [{ name: "cannot_tell", why: "not_known_there" }, { name: "his_word", happened: true }, { name: "sheets_counted", sheets: 5, printer_stopped: false }] as EffectEvent[])
      for (const by of ACTORS) for (const rule of [text, paper]) expect(step(fresh({ askHim: true }), event, by, rule, T0).ok).toBe(false);
  });
});

describe("E9 the runner itself", () => {
  test("E9 a call that was on its way when the runner died is uncertain at the next start, whatever its kind", () => {
    for (const rule of Object.values(RULES)) {
      const e = fresh({ state: "sending", calls: 1 }), event = atStart(e)!;
      expect(step(e, event, "runner", rule, T0)).toMatchObject({ ok: true, effect: { state: "uncertain", reason: "runner_crashed" } });
    }
    expect(EFFECT_STATES.filter((state) => atStart(fresh({ state })) !== null)).toEqual(["sending"]);
  });
  test("E9 a call that never began goes back to the queue with his press, its time and no call behind it", () => {
    const s = step(fresh({ state: "sending", calls: 1, turnAt: T0, planDir: "/d" }), { name: "not_begun", code: "owner_account_busy" }, "runner", text, T0 + 1000);
    expect(s).toMatchObject({ ok: true, effect: { state: "queued", calls: 0, planDir: "", turnAt: T0, yesAt: T0 } });
    expect(s.ok && step(s.effect, { name: "cancel" }, "teacher", text, T0 + 2000).ok).toBe(true);
    expect(s.ok && step(s.effect, { name: "begin", plan: PLAN, dir: "/d" }, "runner", text, T0 + ASK_AGAIN_AFTER_MS + 1)).toEqual({ ok: false, code: "he_must_say_again" });
  });
});

describe("E7 paper", () => {
  const unclear = (): Effect => { const s = step(fresh({ state: "sending", calls: 1 }), { name: "unclear", code: "killed_or_timed_out" }, "runner", paper, T0); if (!s.ok) throw new Error(s.code); return s.effect; };
  const count = (e: Effect, sheets: number, printer_stopped: boolean) => step(e, { name: "sheets_counted", sheets, printer_stopped }, "teacher", paper, T0);
  const asked = (e: Effect, why: string): Effect => { const s = step(e, { name: "cannot_tell", why }, "runner", paper, T0); if (!s.ok) throw new Error(s.code); return s.effect; };
  test("E7 an unclear print asks nothing until the printer has ended; then he counts", () => {
    const u = unclear();
    expect([u.askHim, u.askWhy]).toEqual([false, ""]);
    for (const n of [0, 3, 5]) for (const stopped of [false, true]) expect(count(u, n, stopped)).toEqual({ ok: false, code: "keep_reading" });
    expect(step(u, { name: "not_there", ledger: false }, "runner", paper, T0)).toEqual({ ok: false, code: "sheets_need_his_count" });
    const ended = asked(u, "how_many_sheets");
    expect(count(ended, 6, false)).toEqual({ ok: false, code: "sheets_wrong" });
    expect(count(ended, 5, false)).toMatchObject({ ok: true, effect: { state: "confirmed", sheetsOut: 5 } });
    expect(count(ended, 3, false)).toMatchObject({ ok: true, effect: { state: "refused", sheetsOut: 3, reason: "sheets_missing" } });
    expect(step(ended, { name: "sheets_counted", sheets: 3, printer_stopped: false }, "teacher", text, T0)).toEqual({ ok: false, code: "kind_has_no_sheets" });
  });
  test("E7 no reading ends a print: neither a look nor a found one, only the answer of its own call (R51)", () => {
    const trace = { batch: "a".repeat(64) };
    expect(step(fresh({ state: "sending", calls: 1 }), { name: "confirm", trace }, "runner", paper, T0)).toMatchObject({ ok: true, effect: { state: "confirmed", sheetsOut: 5 } });
    for (const e of [unclear(), asked(unclear(), "how_many_sheets")]) expect(step(e, { name: "confirm", trace }, "runner", paper, T0)).toEqual({ ok: false, code: "sheets_need_his_count" });
    expect(step(fresh(), { name: "there_already", trace }, "runner", paper, T0)).toEqual({ ok: false, code: "sheets_need_his_count" });
  });
  test("E7 whatever the question says, he first stops the printer unless it has ended (R51)", () => {
    for (const why of ["printer_may_still_print", "not_known_there", "look_failed"]) {
      expect(count(asked(unclear(), why), 5, false)).toEqual({ ok: false, code: "printer_may_still_print" });
      expect(count(asked(unclear(), why), 5, true)).toMatchObject({ ok: true, effect: { state: "confirmed", reason: "sheets_counted" } });
    }
  });
  test("E7 while the printer may still print he first stops it; once it has ended the plain question takes that one's place", () => {
    const open = asked(unclear(), "printer_may_still_print");
    for (const n of [0, 3, 5]) expect(count(open, n, false)).toEqual({ ok: false, code: "printer_may_still_print" });
    expect(count(open, 3, true)).toMatchObject({ ok: true, effect: { state: "refused", sheetsOut: 3 } });
    const ended = asked(open, "how_many_sheets");
    expect(ended.askWhy).toBe("how_many_sheets");
    expect(count(ended, 3, false).ok).toBe(true);
  });
});

/** The store as a list of objects, and what `move` would keep there: tested as data, because the store takes the new forms only with its new schema. */
const have = (o: Record<string, Record<string, unknown>>) => (type: string, key: string): StoredObject | null => { const props = o[`${type}:${key}`]; return props ? { key, revision: "r", props } : null; };
const at = "2027-01-15T08:00:00Z", NOW = Date.parse(at);
const kept = (kind: EffectKind, over: Partial<Effect>, event: EffectEvent, by: Actor, store: Record<string, Record<string, unknown>> = {}): { of: Record<string, unknown>; also: [string, Record<string, unknown>][] } | string => {
  const m = move(fresh({ kind, day: TODAY, state: "sending", calls: 1, yesAt: NOW, ...over }), event, by, EFFECT_RULES[kind], NOW, have(store));
  if (!m.ok) return m.code;
  const plain = (a: StoreAction): [string, Record<string, unknown>] => [a.action_type, Object.fromEntries(Object.entries(a.parameters).map(([k, v]) => [k, typeof v === "object" && v !== null && "native_key" in v ? (v as { native_key: string }).native_key : Array.isArray(v) ? v.map((x: unknown) => (x as { native_key?: string }).native_key ?? x) : v]))];
  return { of: { action: m.action!.action_type, ...plain(m.action!)[1] }, also: m.also.map(plain) };
};
const items = (...n: number[]) => n.map((x) => storeRef("item", String(x)));

describe("E10 what is kept of an event, in one batch", () => {
  test("E10 a refusal keeps the other text, cut where the store ends, between two letters and with a mark", () => {
    expect(kept("daily_record", { state: "queued" }, { name: "refuse", code: "plan_differs", there: "What stands there" }, "runner")).toEqual({ of: { action: "refuse_effect", effect: "e1", reason: "plan_differs", there: "What stands there" }, also: [] });
    expect(kept("daily_record", {}, { name: "refuse", code: "drift" }, "runner")).toEqual({ of: { action: "refuse_effect", effect: "e1", reason: "drift" }, also: [] });
    const long = cutThere("가".repeat(4000)), whole = kept("daily_record", {}, { name: "refuse", code: "drift", there: "가".repeat(4000) }, "runner");
    expect(whole).toMatchObject({ of: { there: long } });
    expect([Buffer.byteLength(long) <= 8000, Buffer.byteLength(long) > 7980, long.endsWith("가 [...]"), cutThere("가".repeat(2666)).length]).toEqual([true, true, true, 2666]);
  });
  test("E10 one look at a ledger gives the button back, and the store hears which of the two ways it was", () => {
    expect(kept("alimtalk", { state: "uncertain" }, { name: "not_there", ledger: true }, "runner")).toEqual({ of: { action: "give_back", effect: "e1", ledger: true, reason: "not_there_in_ledger" }, also: [] });
    expect(kept("daily_record", { state: "uncertain" }, { name: "not_there", ledger: false }, "runner")).toEqual({ of: { action: "note_not_there", effect: "e1" }, also: [] });
    expect(kept("daily_record", { state: "uncertain", notThereAt: NOW - SECOND_LOOK_AFTER_MS }, { name: "not_there", ledger: false }, "runner")).toEqual({ of: { action: "give_back", effect: "e1", ledger: false, reason: "not_there_twice" }, also: [] });
  });
  test("E10 the question keeps why, the count keeps that he stopped the printer, and a held effect that is not found is refused", () => {
    expect(kept("print", { state: "uncertain", sheetsTotal: 5 }, { name: "cannot_tell", why: "printer_may_still_print" }, "runner")).toEqual({ of: { action: "ask_him", effect: "e1", why: "printer_may_still_print" }, also: [] });
    expect(kept("print", { state: "uncertain", askHim: true, askWhy: "printer_may_still_print" }, { name: "sheets_counted", sheets: 0, printer_stopped: true }, "teacher")).toEqual({ of: { action: "count_sheets", effect: "e1", sheets_out: 0, result: "refused", printer_stopped: true }, also: [] });
    for (const kind of ["daily_record", "print", "alimtalk"] as const) expect(kept(kind, { state: "queued", held: true, calls: 0 }, { name: "checked_absent" }, "runner")).toEqual({ of: { action: "refuse_effect", effect: "e1", reason: "restored" }, also: [] });
  });
  test("E10 an effect read from the store asks only when the store says so, and a print of before holds its one paper", () => {
    const e = effectFromStore("e1", { kind: "print", state: "uncertain", paper: storeRef("paper", "a"), sheets_total: 5 });
    expect([e.askHim, e.papers]).toEqual([false, ["a"]]);
    expect(effectFromStore("e1", { kind: "print", state: "uncertain", ask_him: true, ask_why: "how_many_sheets", papers: ["a", "b"].map((k) => storeRef("paper", k)) })).toMatchObject({ askHim: true, askWhy: "how_many_sheets", papers: ["a", "b"] });
    // The job is what the view behind the digest said (R10); one from before that has none.
    expect([effectFromStore("e1", { kind: "drive", job: "book_report", state: "queued" }).job, e.job]).toEqual(["book_report", ""]);
    expect(effectFromStore("e1", { kind: "clinic", state: "queued", paper: storeRef("paper", "a") })).toMatchObject({ paper: "a", papers: [] });
  });
});

describe("E11 what follows from a confirmed effect", () => {
  const paperIs = (kind: string, state: string, more = {}): Record<string, unknown> => ({ kind, state, title: `Paper ${kind}`, items: [], ...more });
  test("E11 three numbers go into three properties, and a printed exam stays printed when its pool is made", () => {
    const confirm = (kind: EffectKind, trace: Record<string, unknown>, store: Record<string, Record<string, unknown>>) => (kept(kind, { paper: "a" }, { name: "confirm", trace }, "runner", store) as { also: unknown }).also;
    expect(confirm("clinic", { attempt: "attempt-1" }, { "paper:a": paperIs("similar_items", "chosen") })).toEqual([["move_paper", { this: "a", state: "on_lms", clinic_attempt: "attempt-1" }]]);
    expect(confirm("exam_paper", { paper: "950000000001" }, { "paper:a": paperIs("exam", "chosen") })).toEqual([["move_paper", { this: "a", state: "on_lms", lms_paper_no: "950000000001" }]]);
    expect(confirm("exam_paper", { pool: "950000000001" }, { "paper:a": paperIs("exam", "printed") })).toEqual([["move_paper", { this: "a", lms_pool_no: "950000000001" }]]);
  });
  test("E11 his word that a clinic, a paper or a pool is there needs the number; only a clinic may show none", () => {
    const store = { "paper:a": paperIs("similar_items", "chosen"), "effect:e1": { content: JSON.stringify({ as: "pool" }) } }, asked = { state: "uncertain" as const, askHim: true, paper: "a" };
    const says = (kind: EffectKind, more: object) => kept(kind, asked, { name: "his_word", happened: true, ...more }, "teacher", store);
    for (const kind of ["clinic", "exam_paper"] as const) expect(says(kind, {})).toBe("number_missing");
    expect(says("exam_paper", { no_number: true })).toBe("number_missing");
    expect(says("clinic", { number: "960000000001" })).toMatchObject({ of: { action: "take_his_word", result: "confirmed" }, also: [["move_paper", { this: "a", state: "on_lms", lms_paper_no: "960000000001" }]] });
    expect(says("clinic", { no_number: true })).toMatchObject({ also: [["move_paper", { this: "a", state: "on_lms" }]] });
    expect(says("exam_paper", { number: "960000000001" })).toMatchObject({ also: [["move_paper", { this: "a", state: "on_lms", lms_pool_no: "960000000001" }]] });
    // "It is not there" needs none, nor does any other kind.
    expect(kept("clinic", asked, { name: "his_word", happened: false }, "teacher", store)).toMatchObject({ of: { result: "refused" }, also: [] });
    expect(says("study_report", {})).toMatchObject({ of: { result: "confirmed" }, also: [] });
    // Before the runner asked, the missing number is not what stops him.
    expect(kept("clinic", { ...asked, askHim: false }, { name: "his_word", happened: true }, "teacher", store)).toBe("keep_reading");
  });
  test("E11 the numbers of papers printed together run on; a daily test, an exam and a paper without items begin at 1", () => {
    const p = (kind: string, n: number) => ({ kind, items: Array.from({ length: n }, (_, i) => String(i)) });
    expect(firstNumbers([p("wrong_items", 5), p("similar_items", 4), p("similar_items", 6)])).toEqual([1, 6, 10]);
    expect(firstNumbers([p("daily_test", 10), p("similar_items", 4), p("daily_test", 8), p("similar_items", 0), p("retest", 3), p("exam", 24)])).toEqual([1, 1, 1, 1, 5, 1]);
  });
  test("E11 a print that came out whole moves all its papers and fixes their first numbers; one that broke off moves none", () => {
    const papers = ["a", "b", "c"], store = { "paper:a": paperIs("similar_items", "chosen", { items: items(1, 2, 3, 4, 5) }), "paper:b": paperIs("similar_items", "on_lms", { items: items(6, 7, 8, 9) }), "paper:c": paperIs("retest", "marked", { items: items(10) }) };
    const whole = kept("print", { papers, thing: "a", recipient: "printer:bench", sheetsTotal: 5 }, { name: "confirm", trace: { batch: "a".repeat(64) } }, "runner", store);
    expect(whole).toMatchObject({ of: { action: "confirm_effect", sheets_out: 5 }, also: [
      ["record_print", { this: "e1", papers, title: "Paper similar_items, Paper similar_items, Paper retest", printer: "bench", sheets_total: 5, sheets_out: 5 }],
      ["move_paper", { this: "a", state: "printed", first_no: 1 }], ["move_paper", { this: "b", state: "printed", first_no: 6 }],
      // He marked it already: it keeps that, and still learns under which numbers it was printed.
      ["move_paper", { this: "c", first_no: 10 }],
    ] });
    const again = kept("print", { papers: ["a"], thing: "a", sheetsTotal: 2 }, { name: "confirm", trace: { batch: "a".repeat(64) } }, "runner", { "paper:a": { ...store["paper:a"], state: "printed", first_no: 1 } });
    expect((again as { also: unknown[] }).also).toHaveLength(1);
    const broke = kept("print", { papers, thing: "a", state: "uncertain", askHim: true, askWhy: "how_many_sheets", sheetsTotal: 5 }, { name: "sheets_counted", sheets: 3, printer_stopped: false }, "teacher", store);
    expect((broke as { also: [string, unknown][] }).also.map(([n]) => n)).toEqual(["record_print"]);
  });
  test("E11 the print of a book report makes it printed, once all sheets are out and unless he handed it in already", () => {
    const go = (state: string, sheets: number) => (kept("print", { thing: "report:p1|ZZ02", state: "uncertain", askHim: true, askWhy: "how_many_sheets" }, { name: "sheets_counted", sheets, printer_stopped: false }, "teacher", { "book_report:p1|ZZ02": { state } }) as { also: [string, unknown][] }).also.slice(1);
    for (const state of ["draft", "held_back", "on_drive"]) expect(go(state, 5)).toEqual([["move_book_report", { this: "p1|ZZ02", state: "printed" }]]);
    expect([go("on_drive", 4), go("submitted", 5), go("printed", 5)]).toEqual([[], [], []]);
  });
  test("E11 an upload of papers gives each its file and its first number and leaves its state; a report keeps a later state", () => {
    const store = { "paper:a": paperIs("similar_items", "chosen", { items: items(1, 2) }), "paper:b": paperIs("similar_items", "printed", { items: items(3), first_no: 3 }), "book_report:r": { state: "draft" }, "book_report:s": { state: "printed" }, "book_report:t": { state: "submitted" } };
    const go = (over: Partial<Effect>) => (kept("drive", over, { name: "confirm", trace: { file: "drive-1" } }, "runner", store) as { also: unknown }).also;
    expect(go({ papers: ["a", "b"], thing: "a" })).toEqual([["move_paper", { this: "a", drive_file: "drive-1", first_no: 1 }], ["move_paper", { this: "b", drive_file: "drive-1" }]]);
    expect([go({ thing: "r" }), go({ thing: "s" }), go({ thing: "t" })]).toEqual([[["move_book_report", { this: "r", state: "on_drive", drive_file: "drive-1" }]], [["move_book_report", { this: "s", state: "printed", drive_file: "drive-1" }]], []]);
  });
  test("E11 a notice for the parent that the record told ends with it; one he did not take stays open", () => {
    const notice = (more = {}) => ({ status: "open", kind: "parent_notice", student: storeRef("student", "p1"), ...more });
    const store = { [`lesson_record:p1|${TODAY}`]: { state: "approved" }, "reminder:n1": notice(), "reminder:n2": notice(), "reminder:n3": notice({ status: "closed" }), "reminder:n4": notice({ kind: "follow_up" }), "reminder:n5": notice({ student: storeRef("student", "p2") }) };
    const revisions = Object.fromEntries(["n1", "n3", "n4", "n5", "gone"].map((n) => [`reminder:${n}`, "r"])), trace = { fields: ["progress"] };
    const also = (event: EffectEvent, by: Actor, over: Partial<Effect> = {}) => (kept("daily_record", { revisions, ...over }, event, by, store) as { also: unknown }).also;
    const both = [["settle_record", { this: `p1|${TODAY}`, state: "on_lms" }], ["tell_notice", { this: "n1", effect: "e1", updated_at: at }]];
    expect(also({ name: "confirm", trace }, "runner")).toEqual(both);
    expect(also({ name: "his_word", happened: true }, "teacher", { state: "uncertain", askHim: true })).toEqual(both);
    expect(also({ name: "his_word", happened: false }, "teacher", { state: "uncertain", askHim: true })).toEqual([["settle_record", { this: `p1|${TODAY}`, state: "draft" }]]);
    expect((kept("study_report", { revisions }, { name: "confirm", trace: { report: "1" } }, "runner", store) as { also: unknown }).also).toEqual([]);
  });
});

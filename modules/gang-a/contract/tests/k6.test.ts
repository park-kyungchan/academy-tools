/**
 * Order K6 contract tests: taking back a homework check (`give_homework_back`, `uncheck_homework`)
 * and taking back a lesson step (`keep_step` with `takes_back`).
 */
import { expect, test } from "bun:test";
import { EFFECT_RULES } from "../effect/rules.ts";
import { HOMEWORK, PUPILS, SEED_TIME, TEACHER, TODAY } from "../invented/class.ts";
import { NOTHING_READ } from "../invented/play.ts";
import { checkKey, recordKey, stepKey, storeRef as ref } from "../keys.ts";
import { press as pressSchema, type Press } from "../messages/press.ts";
import { writesOver } from "../messages/saw.ts";
import { ruleId, rulesToRegister } from "../rules/propose.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { answerTo, fromPress } from "../store/from-press.ts";
import type { EffectKind } from "../vocabulary.ts";

const NOW = "2027-01-11T09:30:00Z";
const V = PUPILS.vega.key;
const A = PUPILS.altair.key;
const H = HOMEWORK.altair;
const HW_OBJ = `homework:${H}`;

function setup() {
  const store = memoryStore();
  store.batch({ request_id: "rules", actions: rulesToRegister(() => null).map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
  const send = (p: Record<string, unknown>, saw?: Record<string, string>) => {
    const parsed = pressSchema.parse({
      at: NOW,
      device: "pc",
      saw: saw ?? { [HW_OBJ]: store.get("homework", H)?.revision ?? "" },
      ...p,
    }) as Press;
    const made = fromPress(parsed, {
      teacher: TEACHER,
      now: NOW,
      find: (t, k) => store.get(t, k),
      ...NOTHING_READ,
      ask: (fn, args) => store.fn(fn, args),
      ruleOf: (k) => EFFECT_RULES[k as EffectKind],
      draft: () => null,
    });
    const res = made.ok ? store.batch(made.batch, NOW) : made;
    return answerTo(parsed.tap, res, 1, [], () => undefined, made.ok ? made.note : undefined);
  };
  const boardHw = () => (store.fn("sql_board", { students: [A], today: TODAY, recent: TODAY }) as { part: string; key: string; state: string }[]).filter((r) => r.part === "homework");
  return { store, send, boardHw };
}

test("K6 checked homework taken back by uncheck_homework: old check stays readable, board returns to given, next check needs no reason", () => {
  const { store, send, boardHw } = setup();
  expect(send({ do: "check_homework", tap: "t-k6-hw-1", homework: H, all_done: false, not_done: ["7", "8"], done_percent: 75, grade: "3", blind: false })).toMatchObject({ is: "kept" });
  expect(boardHw()).toMatchObject([{ key: H, state: "checked" }]);

  const uncheck = pressSchema.parse({ do: "uncheck_homework", tap: "t-k6-hw-2", at: NOW, device: "pc", homework: H, saw: { [HW_OBJ]: store.get("homework", H)!.revision } });
  expect(writesOver(uncheck, TEACHER)).toEqual([HW_OBJ]);
  expect(send({ do: "uncheck_homework", tap: "t-k6-hw-2", homework: H })).toMatchObject({ is: "kept" });

  // Board is back to `given`, and no check shows in past/day_told/talk_facts.
  expect(boardHw()).toMatchObject([{ key: H, state: "given" }]);
  expect(store.get("homework", H)?.props).toMatchObject({ state: "given", done_percent: -1, not_done: [], grade: "", absent_reason: "" });
  expect(store.fn("sql_homework_past", { student: A })).toEqual([]);
  expect(store.fn("sql_day_told", { student: A, day: TODAY })).toEqual([]);

  // Old check stays readable; undo entry writes correction: "typo".
  expect(store.get("homework_check", checkKey("t-k6-hw-1"))?.props).toMatchObject({ state: "checked", done_percent: 75, grade: "3", not_done: ["7", "8"] });
  expect(store.get("homework_check", checkKey("t-k6-hw-2"))?.props).toMatchObject({ state: "given", correction: "typo", corrects: ref("homework_check", checkKey("t-k6-hw-1")) });

  // Taking it back a second time is refused with `not_checked_yet`.
  expect(send({ do: "uncheck_homework", tap: "t-k6-hw-3", homework: H })).toMatchObject({ is: "refused", code: "not_checked_yet" });

  // Next check needs no correction reason.
  expect(send({ do: "check_homework", tap: "t-k6-hw-4", homework: H, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false })).toMatchObject({ is: "kept" });
  expect(store.get("homework_check", checkKey("t-k6-hw-4"))?.props["correction"]).toBeUndefined();
});

test("K6 excused homework can be taken back by uncheck_homework", () => {
  const { store, send, boardHw } = setup();
  expect(send({ do: "check_homework", tap: "t-k6-ex-1", homework: H, all_done: false, not_done: [], done_percent: 0, absent_reason: "ill", blind: false })).toMatchObject({ is: "kept" });
  expect(boardHw()).toMatchObject([{ key: H, state: "excused" }]);
  expect(send({ do: "uncheck_homework", tap: "t-k6-ex-2", homework: H })).toMatchObject({ is: "kept" });
  expect(boardHw()).toMatchObject([{ key: H, state: "given" }]);
  expect(store.get("homework_check", checkKey("t-k6-ex-1"))?.props).toMatchObject({ state: "excused", absent_reason: "ill" });
  expect(store.get("homework_check", checkKey("t-k6-ex-2"))?.props).toMatchObject({ state: "given", correction: "typo" });
});

test("K6 two devices: an older saw on uncheck_homework returns a question", () => {
  const { store, send } = setup();
  const initialRev = store.get("homework", H)!.revision;
  expect(send({ do: "check_homework", tap: "t-k6-dv-1", homework: H, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false })).toMatchObject({ is: "kept" });
  expect(send({ do: "uncheck_homework", tap: "t-k6-dv-2", homework: H }, { [HW_OBJ]: initialRev })).toMatchObject({ is: "question", code: "changed_since" });
  expect(send({ do: "uncheck_homework", tap: "t-k6-dv-3", homework: H }, {})).toMatchObject({ is: "question", code: "judged_since" });
});

test("K6 uncheck_homework clears previous_homework on a draft record, leaves approved/saved record unchanged and says so", () => {
  // Draft record cleared.
  const d = setup();
  expect(d.send({ do: "check_homework", tap: "t-k6-rc-1", homework: H, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false })).toMatchObject({ is: "kept" });
  d.store.batch({
    request_id: "draft-rec",
    actions: [{ request_id: "1", action_type: "write_record", parameters: { this: ref("lesson_record", recordKey(A, TODAY)), student: ref("student", A), lesson_on: TODAY, progress: "Step 1", previous_homework: "4", version: 1, written_at: NOW } }],
  }, NOW);
  expect(d.send({ do: "uncheck_homework", tap: "t-k6-rc-2", homework: H })).toMatchObject({ is: "kept" });
  expect(d.store.get("lesson_record", recordKey(A, TODAY))?.props).toMatchObject({ state: "draft", progress: "Step 1", previous_homework: "-1" });

  // Approved and saved (on_lms) records unchanged, press kept, note = "in_record_today".
  for (const state of ["approved", "on_lms"] as const) {
    const x = setup();
    expect(x.send({ do: "check_homework", tap: `t-k6-${state}-1`, homework: H, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false })).toMatchObject({ is: "kept" });
    x.store.batch({
      request_id: `rec-${state}`,
      actions: [
        { request_id: "1", action_type: "write_record", parameters: { this: ref("lesson_record", recordKey(A, TODAY)), student: ref("student", A), lesson_on: TODAY, progress: "Step 1", previous_homework: "4", version: 1, written_at: NOW } },
        { request_id: "2", action_type: state === "approved" ? "approve_record" : "settle_record", parameters: state === "approved" ? { this: ref("lesson_record", recordKey(A, TODAY)) } : { this: ref("lesson_record", recordKey(A, TODAY)), state: "on_lms" } },
      ],
    }, NOW);
    const ans = x.send({ do: "uncheck_homework", tap: `t-k6-${state}-2`, homework: H });
    expect(ans).toMatchObject({ is: "kept", note: "in_record_today" });
    expect(x.store.get("lesson_record", recordKey(A, TODAY))?.props).toMatchObject({ state, progress: "Step 1", previous_homework: "4" });
  }
});

test("K6 proposing rule count ignores a taken-back check (neither for nor against)", () => {
  const { store, send } = setup();
  const count = () => (store.fn("sql_rules", {}) as { key: string; cases: number; blind_differ: number }[]).find((r) => r.key === "all_done_a")!;
  // Blind disagreements are still counted in sql_rules, but no longer trigger sql_rule_failing (results only).
  expect(send({ do: "check_homework", tap: "t-k6-pr-1", homework: H, all_done: false, not_done: ["1"], done_percent: 50, grade: "2", blind: true, rule: ruleId("all_done_a"), proposed: { all_done: true, grade: "4" } })).toMatchObject({ is: "kept" });
  const h2 = HOMEWORK.vega;
  expect(send({ do: "check_homework", tap: "t-k6-pr-2", homework: h2, all_done: false, not_done: ["1"], done_percent: 50, grade: "2", blind: true, rule: ruleId("all_done_a"), proposed: { all_done: true, grade: "4" } }, { [`homework:${h2}`]: store.get("homework", h2)!.revision })).toMatchObject({ is: "kept" });
  expect(count()).toMatchObject({ cases: 2, blind_differ: 2 });
  expect(store.fn("sql_rule_failing", { rule: ref("proposing_rule", "all_done_a") })).toBe(0);

  expect(send({ do: "uncheck_homework", tap: "t-k6-pr-3", homework: H })).toMatchObject({ is: "kept" });
  expect(count()).toMatchObject({ cases: 1, blind_differ: 1 });
  expect(store.fn("sql_rule_failing", { rule: ref("proposing_rule", "all_done_a") })).toBe(0);
});

test("K6 keep_step takes_back restores prior step (including nothing said) across STEPS and STEPS_SETTLED, and refuses bad targets", () => {
  const { store, send } = setup();
  const openCount = () => (store.fn("sql_board", { students: [V], today: TODAY, recent: TODAY }) as { part: string; n: number }[]).filter((r) => r.part === "book")[0]!.n;
  const steps = () => store.fn("sql_steps", { student: V, edition: "ZZ01" });
  const daySteps = () => (store.fn("sql_day_told", { student: V, day: TODAY }) as { what: string; unit: string; text: string; state: string }[]).filter((r) => r.what === "step");

  expect(openCount()).toBe(2);
  expect(steps()).toEqual([]);

  // First step on ZZ01|12 preview -> openCount drops to 1.
  expect(send({ do: "keep_step", tap: "t-k6-st-1", student: V, unit: "ZZ01|12", step: "preview", done: true, on: TODAY, at: "2027-01-11T09:00:00Z" }, {})).toMatchObject({ is: "kept" });
  expect(openCount()).toBe(1);
  expect(steps()).toMatchObject([{ unit: "ZZ01|12", step: "preview", done: 1 }]);

  // Take it back -> nothing said again!
  expect(send({ do: "keep_step", tap: "t-k6-st-2", student: V, unit: "ZZ01|12", step: "preview", done: false, on: TODAY, at: "2027-01-11T09:01:00Z", takes_back: stepKey("t-k6-st-1") }, {})).toMatchObject({ is: "kept" });
  expect(openCount()).toBe(2);
  expect(steps()).toEqual([]);
  expect(daySteps()).toEqual([]);

  // Two steps where taking back the second restores the first.
  expect(send({ do: "keep_step", tap: "t-k6-st-3", student: V, unit: "ZZ01|12", step: "preview", done: false, on: "2027-01-04", at: "2027-01-04T09:00:00Z" }, {})).toMatchObject({ is: "kept" });
  expect(send({ do: "keep_step", tap: "t-k6-st-4", student: V, unit: "ZZ01|12", step: "preview", done: true, on: TODAY, at: "2027-01-11T09:02:00Z" }, {})).toMatchObject({ is: "kept" });
  expect(openCount()).toBe(1);
  expect(send({ do: "keep_step", tap: "t-k6-st-5", student: V, unit: "ZZ01|12", step: "preview", done: false, on: TODAY, at: "2027-01-11T09:03:00Z", takes_back: stepKey("t-k6-st-4") }, {})).toMatchObject({ is: "kept" });
  expect(openCount()).toBe(2);
  expect(steps()).toMatchObject([{ unit: "ZZ01|12", step: "preview", on_day: "2027-01-04", done: 0 }]);

  // Refusals.
  expect(send({ do: "keep_step", tap: "t-k6-bad-pupil", student: A, unit: "ZZ01|12", step: "preview", done: false, on: TODAY, at: "2027-01-11T09:04:00Z", takes_back: stepKey("t-k6-st-3") }, {})).toMatchObject({ is: "refused", code: "other_pupil" });
  expect(send({ do: "keep_step", tap: "t-k6-bad-unit", student: V, unit: "ZZ01|11", step: "preview", done: false, on: TODAY, at: "2027-01-11T09:04:00Z", takes_back: stepKey("t-k6-st-3") }, {})).toMatchObject({ is: "refused", code: "other_unit" });
  expect(send({ do: "keep_step", tap: "t-k6-bad-step", student: V, unit: "ZZ01|12", step: "blank_test", done: false, on: TODAY, at: "2027-01-11T09:04:00Z", takes_back: stepKey("t-k6-st-3") }, {})).toMatchObject({ is: "refused", code: "other_step" });
  expect(send({ do: "keep_step", tap: "t-k6-bad-twice", student: V, unit: "ZZ01|12", step: "preview", done: false, on: TODAY, at: "2027-01-11T09:04:00Z", takes_back: stepKey("t-k6-st-4") }, {})).toMatchObject({ is: "refused", code: "taken_back_already" });
  expect(send({ do: "keep_step", tap: "t-k6-undo-undo", student: V, unit: "ZZ01|12", step: "preview", done: false, on: TODAY, at: "2027-01-11T09:04:00Z", takes_back: stepKey("t-k6-st-5") }, {})).toMatchObject({ is: "refused", code: "is_a_take_back" });
});

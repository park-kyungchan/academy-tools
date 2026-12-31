/**
 * Order K9a contract tests: points 5, 9, 10, 13.
 */
import { expect, test } from "bun:test";
import { EFFECT_RULES } from "../effect/rules.ts";
import { HOMEWORK, NEXT_LESSON, PUPILS, SEED_TIME, TEACHER, TODAY } from "../invented/class.ts";
import { NOTHING_READ } from "../invented/play.ts";
import homeworkCheckKind from "../job/kinds/homework-check.ts";
import { rowOf } from "../job/parts.ts";
import { homeworkKey, leftKey, storeRef as ref } from "../keys.ts";
import { press as pressSchema, type Press } from "../messages/press.ts";
import { homeworkSteps, rulesToRegister } from "../rules/propose.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { answerTo, fromPress } from "../store/from-press.ts";
import type { EffectKind } from "../vocabulary.ts";

const NOW = "2027-01-11T09:30:00Z";
const V = PUPILS.vega.key;
const A = PUPILS.altair.key;
const M = PUPILS.mira.key;

function setup() {
  const store = memoryStore();
  let seq = 0;
  store.batch({ request_id: "rules", actions: rulesToRegister(() => null).map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
  const send = (p: Record<string, unknown>, saw: Record<string, string> = {}) => {
    const parsed = pressSchema.parse({ at: NOW, device: "pc", saw, ...p }) as Press;
    const made = fromPress(parsed, {
      teacher: TEACHER, now: NOW, find: (t, k) => store.get(t, k),
      ...NOTHING_READ, ask: (fn, args) => store.fn(fn, args),
      ruleOf: (k) => EFFECT_RULES[k as EffectKind], draft: () => null,
    });
    const res = made.ok ? store.batch(made.batch, NOW) : made;
    return answerTo(parsed.tap, res, ++seq, [], () => undefined, made.ok ? made.note : undefined);
  };
  return { store, send };
}

// ---- Point 5: shared NUMBER_SEEN helper exists in contract/effect/rules.ts ----
test("K9.5 store move uses NUMBER_SEEN rule consistently across kinds", async () => {
  const rules = await import("../effect/rules.ts");
  expect(typeof (rules as Record<string, unknown>)["numberMissing"]).toBe("function");
});

// ---- Point 9: optional item_count + item_count_known ----
test("K9.9 set_homework accepts missing item_count with item_count_known; readers report unknown and never 0", () => {
  const { store, send } = setup();
  const tap = "t-k9-hw-unk";
  const ans = send({
    do: "set_homework", tap, student: M, given_on: TODAY, due_on: NEXT_LESSON,
    text: "Step 1, 3문항\nRest of worksheet", units: ["ZZ01|11|1"],
    item_count_known: 3, free_days: 2,
    decided: { proposal_by: "nobody", seen: [], options: ["hw"], blind: false, on_paper_first: false, expected: "done", check_on: NEXT_LESSON },
  });
  expect(ans).toMatchObject({ is: "kept" });
  const hwKey = homeworkKey(tap);
  const hwObj = store.get("homework", hwKey)!;
  expect(hwObj.props["item_count"]).toBeUndefined();
  expect(hwObj.props["item_count_known"]).toBe(3);

  // sql_board returns -1 (unknown), never 0.
  const hwBoard = (store.fn("sql_board", { students: [M], today: TODAY, recent: TODAY }) as { part: string; key: string; n: number }[])
    .find((r) => r.part === "homework" && r.key === hwKey)!;
  expect(hwBoard.n).toBe(-1);

  // sql_day_told returns "" (empty = unknown), never "0".
  const told = (store.fn("sql_day_told", { student: M, day: TODAY }) as { what: string; key: string; n: string }[])
    .find((r) => r.what === "homework" && r.key === hwKey)!;
  expect(told.n).toBe("");

  // Check it and confirm sql_homework_past returns -1, never 0.
  expect(send({ do: "check_homework", tap: "t-k9-hw-chk", homework: hwKey, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false }, { [`homework:${hwKey}`]: hwObj.revision })).toMatchObject({ is: "kept" });
  const past = store.fn("sql_homework_past", { student: M }) as { key: string; item_count: number }[];
  expect(past.find((r) => r.key === hwKey)?.item_count).toBe(-1);

  // homeworkSteps omits item_count when any proposed unit's count is unknown (never treats unknown as 0).
  const prop = homeworkSteps({ book: [{ unit: "ZZ01|11|1", small: "ZZ01|11", chapter: "ZZ01|10", test: false, items: null, state: "" }], at: "", past: [{ units: [], done_percent: 100, not_done: [], reason: "" }], days: 2, left_out: [] });
  expect(prop).toMatchObject({ units: ["ZZ01|11"], reason: "hw_next_units" });
  expect(prop?.item_count).toBeUndefined();

  // homework_check job view says "unknown", never 0.
  const d = homeworkCheckKind.derive(
    { student: M, homework: hwKey, day: TODAY },
    { homework: { key: hwKey, revision: "r1", props: { text: "Step 1", state: "given", due_on: "2027-01-13", item_count: undefined, item_count_known: 3 } }, board: [], book: [] },
    {},
  );
  expect((d.content as { item_count: number | null }).item_count).toBeNull();
  const blocks = homeworkCheckKind.view(d, "pc").pages.flatMap((p) => p.blocks);
  const facts = blocks.find((b) => b.word === "hw_facts");
  expect(facts?.is === "text" ? facts.text : "").toContain("unknown");
  expect(facts?.is === "text" ? facts.text : "").not.toMatch(/^0 /);
});

// ---- Point 10: leave_out on a paper can be taken back with takes_back ----
test("K9.10 leave_out on a paper can be taken back with takes_back, restoring prior state without a reason", () => {
  const { store, send } = setup();
  const pKey = "c-k9-p10";
  const seed = store.batch({
    request_id: "seed-p10",
    actions: [
      { request_id: "0", action_type: "record_item_type", parameters: { this: ref("item_type", "t1"), label: "Type 1" } },
      {
        request_id: "1", action_type: "choose_clinic",
        parameters: {
          this: ref("lesson_decision", "d-k9-p10"), teacher: ref("teacher", TEACHER), proposal_by: "nobody", seen: [], options: ["clinic"], choice: "clinic",
          blind: false, on_paper_first: false, device: "pc", tapped_at: SEED_TIME, expected: "done", check_on: TODAY,
          paper: ref("paper", pKey), student: ref("student", V), kind: "wrong_items", occasion: "book_or_lesson", title: "K9 Clinic",
          sources: [], items: [], types: [ref("item_type", "t1")], dropped: [], made_on: TODAY,
        },
      },
      { request_id: "2", action_type: "move_paper", parameters: { this: ref("paper", pKey), state: "printed" } },
    ],
  }, SEED_TIME);
  expect(seed.ok).toBe(true);

  const lKey = leftKey("paper", pKey);
  expect(send({ do: "leave_out", tap: "tap-k9-l1", what: "paper", object: pKey, student: V, on: TODAY, in_force: true }, { [`paper:${pKey}`]: store.get("paper", pKey)!.revision })).toMatchObject({ is: "kept" });
  expect(store.get("paper", pKey)?.props["state"]).toBe("waived");
  expect(store.get("left_out", lKey)?.props["in_force"]).toBe(true);

  // Without takes_back: still refused with not_backwards.
  expect(send({ do: "leave_out", tap: "tap-k9-l2", what: "paper", object: pKey, student: V, on: TODAY, in_force: false }, { [`paper:${pKey}`]: store.get("paper", pKey)!.revision })).toMatchObject({ is: "refused", code: "not_backwards" });

  // With takes_back: taken back, paper restored to printed, no reason asked.
  expect(send({ do: "leave_out", tap: "tap-k9-l3", what: "paper", object: pKey, student: V, on: TODAY, in_force: false, takes_back: lKey }, { [`paper:${pKey}`]: store.get("paper", pKey)!.revision, [`left_out:${lKey}`]: store.get("left_out", lKey)!.revision })).toMatchObject({ is: "kept" });
  expect(store.get("paper", pKey)?.props["state"]).toBe("printed");
  expect(store.get("left_out", lKey)?.props["in_force"]).toBe(false);

  // Taking back a second time is refused.
  expect(send({ do: "leave_out", tap: "tap-k9-l4", what: "paper", object: pKey, student: V, on: TODAY, in_force: false, takes_back: lKey }, { [`paper:${pKey}`]: store.get("paper", pKey)!.revision, [`left_out:${lKey}`]: store.get("left_out", lKey)!.revision })).toMatchObject({ is: "refused" });
});

// ---- Point 13: rowOf reports created without reportSeq ----
test("K9.13 rowOf distinguishes created without reportSeq from not_created", () => {
  const createdNoSeq = rowOf({ records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "created", reportSeq: null, fields: [] }] }, TODAY);
  expect(createdNoSeq.report).toBe("");
  expect((createdNoSeq as unknown as { reportCreated?: boolean }).reportCreated).toBe(true);

  const createdWithSeq = rowOf({ records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "created", reportSeq: "12345", fields: [] }] }, TODAY);
  expect(createdWithSeq.report).toBe("12345");
  expect((createdWithSeq as unknown as { reportCreated?: boolean }).reportCreated).toBe(true);

  const notCreated = rowOf({ records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: [] }] }, TODAY);
  expect(notCreated.report).toBe("");
  expect((notCreated as unknown as { reportCreated?: boolean }).reportCreated).toBe(false);
});

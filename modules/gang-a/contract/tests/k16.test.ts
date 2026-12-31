/** K16 contract tests: R19 (not_done carry-over in sql_homework_past and homeworkAmount), R79 (fill_paper on printed daily_test + fill_answer_item), R90 (no take_out on daily_test). */
import { describe, expect, test } from "bun:test";
import { HOMEWORK, itemKey, NEXT_LESSON, PUPILS, SEED_TIME, TEACHER, TODAY } from "../invented/class.ts";
import { timeAt } from "../invented/day.ts";
import { answerKey, ownKey, storeRef as ref } from "../keys.ts";
import { buildArgv } from "../ops/table.ts";
import { press as pressSchema } from "../messages/press.ts";
import { homeworkSteps, type HomeworkBookSection, type PastHomework } from "../rules.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { fromPress, type PressContext } from "../store/from-press.ts";
import { EFFECT_RULES } from "../effect/rules.ts";
import { answer, emptyWorld, modes } from "../fake/edu-ops.ts";

const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: timeAt(1) } as const;
const { vega, altair } = PUPILS;

function ctxOf(store: ReturnType<typeof memoryStore>): PressContext {
  return {
    teacher: TEACHER,
    now: timeAt(1),
    find: (t, k) => store.get(t, k),
    was: (t, k, r) => store.was(t, k, r),
    ask: (fn, args) => store.fn(fn, args),
    draft: () => null,
    there: () => null,
    shown: () => null,
    ruleOf: (k) => EFFECT_RULES[k as "print"],
  };
}

describe("K16 R79 daily test paper ops, fill_paper after print, and backfill", () => {
  test("paper.show uses cache first (no --fresh unless fresh: true)", () => {
    const cached = buildArgv("paper.show", { paper: "920000000101" }, new Set());
    expect(cached.ok && cached.argv).toEqual(["paper", "920000000101"]);
    const fresh = buildArgv("paper.show", { paper: "920000000101", fresh: true }, new Set());
    expect(fresh.ok && fresh.argv).toEqual(["paper", "920000000101", "--fresh"]);
  });

  test("fake edu-ops paper.show returns 5 items matching real recording shape", () => {
    const out = answer(["paper", "920000000101"], emptyWorld(), modes("ok"));
    expect(out.exit).toBe(0);
    const body = JSON.parse(out.stdout) as { data: { examList: { lecture_key: number }[]; totalCount: number } };
    expect(body.data.examList.length).toBe(5);
    expect(body.data.totalCount).toBe(5);
    expect(new Set(body.data.examList.map((r) => r.lecture_key)).size).toBe(5);
  });

  test("printed daily_test with empty items accepts fill_paper (dropped: []) and refuses take_out (R90)", () => {
    const s = memoryStore();
    const p = ref("paper", "c-k16-dt");
    const items = [11, 12, 13, 14, 15].map((n) => ref("item", itemKey(n)));
    expect(s.batch({
      request_id: "k16-reg-dt",
      actions: [
        { request_id: "1", action_type: "register_paper", parameters: { this: p, title: "DT", student: ref("student", vega.key), section: ref("book_unit", "ZZ01|12"), level: "basic", lms_paper_no: "920000000101", made_on: TODAY, ...WHO } },
        { request_id: "2", action_type: "move_paper", parameters: { this: p, state: "printed" } },
      ],
    }, SEED_TIME)).toMatchObject({ ok: true });

    // Filling empty daily_test items after print succeeds (it prints whole by LMS number).
    expect(s.batch({
      request_id: "k16-fill-dt",
      actions: [{ request_id: "1", action_type: "fill_paper", parameters: { this: p, items, dropped: [] } }],
    }, timeAt(1))).toMatchObject({ ok: true });

    // Once items are set, filling again while printed is refused.
    expect(s.batch({
      request_id: "k16-fill-dt-2",
      actions: [{ request_id: "1", action_type: "fill_paper", parameters: { this: p, items: items.slice(0, 4), dropped: [items[4]!] } }],
    }, timeAt(2))).toMatchObject({ ok: false });

    // R90: teacher cannot take an item out of a daily_test.
    const out = fromPress(pressSchema.parse({
      do: "take_out",
      tap: "k16-take-out",
      at: timeAt(3),
      device: "pc",
      saw: {},
      paper: "c-k16-dt",
      items: items.map((x) => x.native_key),
      dropped: [items[0]!.native_key],
    }), ctxOf(s));
    expect(out).toEqual({ ok: false, code: "not_a_clinic" });
  });

  test("fill_answer_item attaches an item to an answer marked by number, and refuses once set", () => {
    const s = memoryStore();
    const p = ref("paper", "c-k16-dt2");
    const sit = ref("sitting", ownKey("k16-mark"));
    const ans = ref("attempt_item", answerKey("own:k16-mark", 1));
    expect(s.batch({
      request_id: "k16-mark-no-item",
      actions: [
        { request_id: "1", action_type: "register_paper", parameters: { this: p, title: "DT", student: ref("student", vega.key), section: ref("book_unit", "ZZ01|12"), level: "basic", lms_paper_no: "920000000102", made_on: TODAY, ...WHO } },
        { request_id: "2", action_type: "record_sitting", parameters: { this: sit, student: ref("student", vega.key), label: "DT", kind: "daily_test", source: "paper", paper: p, section: ref("book_unit", "ZZ01|12"), date_state: "known", taken_on: TODAY, read_at: timeAt(1), try_state: "first", items_total: 5, items_wrong: 1, grading: "graded", ...WHO } },
        { request_id: "3", action_type: "mark_new_answer", parameters: { this: ans, student: ref("student", vega.key), sitting: sit, section: ref("book_unit", "ZZ01|12"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", opened_on: TODAY, mark: ref("answer_mark", "m-k16.1"), ...WHO } },
      ],
    }, timeAt(1))).toMatchObject({ ok: true });

    expect(s.batch({
      request_id: "k16-attach",
      actions: [{ request_id: "1", action_type: "fill_answer_item", parameters: { this: ans, item: ref("item", itemKey(11)) } }],
    }, timeAt(2))).toMatchObject({ ok: true });
    expect((s.get("attempt_item", ans.native_key)?.props["item"] as { native_key: string } | undefined)?.native_key).toBe(itemKey(11));

    // Refuses overwriting an answer that already names an item.
    expect(s.batch({
      request_id: "k16-attach-again",
      actions: [{ request_id: "1", action_type: "fill_answer_item", parameters: { this: ans, item: ref("item", itemKey(12)) } }],
    }, timeAt(3))).toMatchObject({ ok: false });
  });
  test("R23 R79 items that the service wrote behind him are no question when he marks by number; a paper that moved is one", () => {
    const s = memoryStore(), key = "c-k16-seen", p = ref("paper", key);
    expect(s.batch({
      request_id: "k16-seen-reg",
      actions: [
        { request_id: "1", action_type: "register_paper", parameters: { this: p, title: "DT", student: ref("student", vega.key), section: ref("book_unit", "ZZ01|12"), level: "basic", lms_paper_no: "920000000101", made_on: TODAY, ...WHO } },
        { request_id: "2", action_type: "move_paper", parameters: { this: p, state: "printed" } },
      ],
    }, SEED_TIME)).toMatchObject({ ok: true });
    const seen = s.get("paper", key)!.revision, marks = (tap: string) => fromPress(pressSchema.parse({ do: "mark_paper", tap, at: timeAt(3), device: "pc", saw: { [`paper:${key}`]: seen }, papers: [key], on: TODAY, items_total: 5, wrong: [{ number: 2, blank: false }] }), ctxOf(s));
    expect(s.batch({ request_id: "k16-seen-fill", actions: [{ request_id: "1", action_type: "fill_paper", parameters: { this: p, items: [11, 12, 13, 14, 15].map((n) => ref("item", itemKey(n))), dropped: [] } }] }, timeAt(1))).toMatchObject({ ok: true });
    const made = marks("k16-seen-mark-1");
    if (!made.ok) throw new Error(made.code);
    expect(s.batch(made.batch, timeAt(3))).toMatchObject({ ok: true });
    // Now it is marked: the old look is a question, not a second set of marks.
    const again = marks("k16-seen-mark-2");
    expect(again.ok ? s.batch(again.batch, timeAt(4)).ok : false).toBe(false);
  });
});

describe("K16 R15/R19 torn-off not_done homework section carries over until done", () => {
  test("sql_homework_past returns not_done from the standing check", () => {
    const s = memoryStore();
    expect(s.batch({
      request_id: "k16-hw-check",
      actions: [{
        request_id: "1",
        action_type: "check_homework",
        parameters: {
          this: ref("homework", HOMEWORK.vega),
          check: ref("homework_check", "q-k16-hw"),
          state: "checked",
          done_percent: 0,
          not_done: ["Common divisors, step 2, items 1 to 8"],
          grade: "2",
          blind: false,
          ...WHO,
        },
      }],
    }, timeAt(1))).toMatchObject({ ok: true });

    const past = s.fn("sql_homework_past", { student: vega.key }) as (PastHomework & { not_done?: string })[];
    expect(past.length).toBe(1);
    expect(JSON.parse(past[0]!.not_done ?? "[]")).toEqual(["Common divisors, step 2, items 1 to 8"]);
  });

  test("homeworkSteps carries still-open not_done sections first, and skips ones finished meanwhile", () => {
    const book: HomeworkBookSection[] = [
      { unit: "ZZ01|12|1", small: "ZZ01|12", chapter: "ZZ01|10", test: false, items: 6, state: "" },
      { unit: "ZZ01|12|2", small: "ZZ01|12", chapter: "ZZ01|10", test: false, items: 10, state: "" },
    ];
    const carried = homeworkSteps({ book, at: "", past: [{ units: ["ZZ01|12|2"], done_percent: 0, not_done: ["ZZ01|12|2"], reason: "" }], days: 6, left_out: [] });
    expect(carried?.units).toEqual(["ZZ01|12|2"]);
    expect(carried?.reason).toBe("hw_undone");

    // When ZZ01|12|2 was finished meanwhile, it is not proposed again.
    const doneBook = book.map((s) => (s.unit === "ZZ01|12|2" ? { ...s, state: "done" as const } : s));
    const afterDone = homeworkSteps({ book: doneBook, at: "", past: [{ units: ["ZZ01|12|2"], done_percent: 0, not_done: ["ZZ01|12|2"], reason: "" }], days: 6, left_out: [] });
    expect(afterDone).toBeNull();

    // Multi-unit homework with only tab 2 torn off carries only unit 2.
    const multi = homeworkSteps({ book, at: "", past: [{ units: ["ZZ01|12|1", "ZZ01|12|2"], done_percent: 50, not_done: ["ZZ01|12|2"], reason: "" }], days: 4, left_out: [] });
    expect(multi?.units).toEqual(["ZZ01|12|2"]);
    expect(multi?.reason).toBe("hw_undone");
    void altair;
  });
});

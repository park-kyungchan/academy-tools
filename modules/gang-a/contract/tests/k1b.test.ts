/** Order K1b: what a reader of the other family found in the shared parts of order K2. Each on rows of the invented class. */
import { expect, test } from "bun:test";
import { EFFECT_RULES } from "../effect/rules.ts";
import { PUPILS, SEED_TIME, TEACHER, TODAY } from "../invented/class.ts";
import { NOTHING_READ } from "../invented/play.ts";
import { paperKey, storeRef as ref, studentBookKey, enrollmentKey } from "../keys.ts";
import { press as pressSchema } from "../messages/press.ts";
import { dailyTestCode, type PastHomework } from "../rules.ts";
import { MARKED_WHYS } from "../vocabulary.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { fromPress } from "../store/from-press.ts";
import type { MemoryStore } from "../store/memory.ts";

const { vega, mira } = PUPILS, WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: SEED_TIME };
let n = 0;
const keep = (s: MemoryStore, action_type: string, parameters: Record<string, unknown>): void => expect(s.batch({ request_id: `k1b-${++n}`, actions: [{ request_id: "1", action_type, parameters }] }, SEED_TIME)).toMatchObject({ ok: true });
/** A press as the service makes it, on what the store holds. Answers the names of its actions, or the code. */
function send(s: MemoryStore, more: Record<string, unknown>, tap = `tap-k1b-${++n}`): string {
  const p = pressSchema.parse({ tap, at: SEED_TIME, device: "pc", saw: {}, ...more });
  const made = fromPress(p, { teacher: TEACHER, now: `${TODAY}T01:00:00Z`, find: (t, k) => s.get(t, k), ...NOTHING_READ, ask: (fn, a) => s.fn(fn, a), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null });
  if (!made.ok) return made.code;
  const a = s.batch(made.batch, `${TODAY}T01:00:00Z`);
  return a.ok ? "kept" : a.failed[0] ?? a.code;
}
const daily = (number: string, unit = "ZZ01|11") => ({ do: "take_test", student: vega.key, unit, level: "basic", number, title: "DailyTest", on: TODAY });

test("R35 a DailyTest marked on paper, 10 items and 1 wrong, gives 9: a mark on paper is no written answer", () => {
  const s = memoryStore();
  expect(send(s, daily("940000000055"), "tap-k1b-daily")).toBe("kept");
  expect(send(s, { do: "mark_paper", papers: [paperKey("tap-k1b-daily")], on: TODAY, items_total: 10, wrong: [{ number: 3, blank: false }] })).toBe("kept");
  const [r] = s.fn("sql_tests_of_day", { student: vega.key, day: TODAY }) as { key: string; paper_no: string; ungraded: number; points: string; lms_points: string; marked_wrong: number; items: number; wrong: number; paper_only: number }[];
  expect([r!.marked_wrong, r!.paper_only]).toEqual([0, 1]);
  const t = { key: r!.key, paper: r!.paper_no, taken_on: TODAY, marked: r!.ungraded === 0, written_wrong: r!.marked_wrong === 1, ...(r!.paper_only ? { on_paper: { items: r!.items, wrong: r!.wrong } } : {}) };
  expect(dailyTestCode(TODAY, [t], [])).toBe("9");
});

test("R87 the same name is asked about also when that pupil has left and sits in no lesson part", () => {
  const s = memoryStore();
  keep(s, "end_enrollment", { this: ref("enrollment", enrollmentKey(vega.key, TEACHER, vega.from)), until_on: "2027-01-08" });
  const again = { do: "take_in", name: ` ${vega.name} `, class_label: "A", part: 1, weekdays: ["mon"], from_on: TODAY };
  expect(send(s, again)).toBe("student_known_already");
  expect(send(s, { ...again, another: true })).toBe("kept");
});

test("a daily test whose paper is marked without a result is done, by unit and by number", () => {
  const s = memoryStore();
  expect(send(s, daily("940000000055"), "tap-k1b-marked")).toBe("kept");
  expect(send(s, { do: "call_marked", paper: paperKey("tap-k1b-marked"), why: MARKED_WHYS[0], saw: { [`paper:${paperKey("tap-k1b-marked")}`]: s.get("paper", paperKey("tap-k1b-marked"))!.revision } })).toBe("kept");
  expect([send(s, daily("940000000066")), send(s, daily("940000000055", "ZZ01|12"))]).toEqual(["test_open_already", "test_open_already"]);
});

test("a daily test of the LMS without a section is found by the number that its unit names", () => {
  const s = memoryStore();
  keep(s, "note_daily_papers", { this: ref("book_unit", "ZZ01|11"), daily_basic: "940000000011" });
  keep(s, "read_sitting", { this: ref("sitting", "lms:910000000099"), student: ref("student", vega.key), label: "DailyTest", kind: "daily_test", date_state: "known", taken_on: "2027-01-08", read_at: SEED_TIME, try_state: "first", items_total: 10, items_wrong: 0, grading: "graded", lms_paper_no: "940000000011" });
  expect((s.fn("sql_daily_tests", { student: vega.key, edition: "ZZ01" }) as { what: string; unit: string; level: string; key: string }[]).filter((r) => r.what === "sitting").map((r) => [r.unit, r.level, r.key])).toEqual([["ZZ01|11", "basic", "lms:910000000099"]]);
  expect(send(s, daily("940000000066"))).toBe("test_open_already");
});

test("R19 excused homeworks do not push the checked ones out of what the amount is made of", () => {
  const s = memoryStore(), day = (i: number): string => `2027-02-${String(i + 1).padStart(2, "0")}`;
  for (let i = 0; i < 16; i++) {
    const h = ref("homework", `h-k1b-${i}`), excused = i >= 5;
    keep(s, "set_homework", { this: ref("lesson_decision", `d-k1b-${i}`), ...WHO, proposal_by: "nobody", seen: [], options: ["a"], choice: "a", blind: false, on_paper_first: false, expected: "done", check_on: "2027-03-30", homework: h, student: ref("student", mira.key), given_on: day(i), due_on: day(i + 1), text: "Step 1", units: [ref("book_unit", "ZZ01|21|1")], item_count: 6, free_days: 1 });
    keep(s, "check_homework", { this: h, check: ref("homework_check", `q-k1b-${i}`), ...(excused ? { state: "excused", absent_reason: "ill" } : { state: "checked", done_percent: 100 }), blind: false, ...WHO });
  }
  const past = s.fn("sql_homework_past", { student: mira.key }) as PastHomework[];
  expect([past.filter((p) => p.done_percent === 100).length, past.length, past[0]!.done_percent]).toEqual([5, 15, -1]);
});

test("a book that stands at no unit does not say that none of its steps is open", () => {
  const s = memoryStore();
  keep(s, "give_book", { this: ref("student_book", studentBookKey(vega.key, "ZZ02")), student: ref("student", vega.key), edition: ref("book_edition", "ZZ02"), role: "extra", from_on: TODAY });
  const books = (s.fn("sql_board", { students: [vega.key], today: TODAY, recent: TODAY }) as { part: string; about: string; n: number }[]).filter((r) => r.part === "book" && r.about === "ZZ02");
  expect(books.map((r) => r.n)).toEqual([-1]);
});

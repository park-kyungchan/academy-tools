/** The last question before a text goes out (contract R34, R48): what the LMS has got and what he guessed since he pressed. */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { PUPILS, SITTINGS, TODAY } from "../../contract/invented/class.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { answerKey } from "../../contract/keys.ts";
import type { ItemRow, TestRow } from "../../contract/store/from-results.ts";
import { ended, recorded, recordings } from "../../contract/recordings/read.ts";
import { House } from "./house.ts";
import { of, SECRET } from "./presses.ts";

setDefaultTimeout(60_000);
afterAll(sweep);
const TAP = "tap-before-1", NO = "930000000001", DAY = 86_400_000;
const said = { proposal_by: "nobody" as const, seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "first tries right later", check_on: "2027-02-22" };
const item = (ordinal: number, more: Partial<ItemRow> = {}): ItemRow => ({ ordinal, lectureKey: `95000000${1000 + ordinal}`, patNo: "", type: "obj", maxScore: 10, result: "O", ...more });
/** `des`: the LMS counts it as right, marked or not. */
const written = item(2, { type: "des" });
const daily = (more: Partial<TestRow> = {}): TestRow => ({ ass_no: "1005", testing_no: NO, paper_no: "940000000001", paper_title: "[기본] 1-1. Prime factors - Someone", taken_date: TODAY, score: 100, correct_count: 2, item_count: 2, wrong_ordinals: "", items: [item(1), written], ...more });
const old = (n: number, more: Partial<TestRow> = {}): TestRow => daily({ ass_no: "1002", testing_no: String(930000001000 + n), paper_no: String(940000001000 + n), paper_title: `Section ${n}`, taken_date: null, items: [item(1)], item_count: 1, correct_count: 1, ...more });
const end = (h: House): unknown => { const e = h.effect(TAP); return [e.state, e.reason, e.there]; };
const looks = (h: House): number => h.asked.filter((a) => a.argv[0] === "assessments").length;
const OUT = { study_report: "studyreport save", alimtalk: "alimtalk send", daily_record: "dailyrecord apply" } as const;

describe.each(["study_report", "alimtalk"] as const)("R48 the parent reads a score: %s", (kind) => {
  const going = async (h: House, seconds = 200): Promise<void> => { h.start(); await h.live(seconds); };
  test("(b) (c) a written answer stands only on the LMS: nothing goes out, and the test is named", async () => {
    const h = new House(); h.tests = [daily()];
    await h.press(kind, TAP); await going(h);
    expect([end(h), h.ran(OUT[kind]), h.happened]).toEqual([["refused", "score_not_marked", "[기본] 1-1. Prime factors"], 0, 0]);
    expect(h.asked.findLast((a) => a.argv[0] === "assessments")!.argv).toEqual(expect.arrayContaining([PUPILS.vega.lms, `--since=${TODAY}`, "--fresh"]));
  });
  test("(d) he has marked it: it goes out, and the look stands directly before the call", async () => {
    const h = new House(); h.tests = [daily()]; h.reads("vega", h.tests);
    expect(h.send({ do: "mark_answers", tap: "tap-mark-1", sitting: `lms:${NO}`, answers: [{ attempt_item: answerKey(`lms:${NO}`, 2), result: "right" }], final_points: "100" }, [`sitting:lms:${NO}`, `attempt_item:${answerKey(`lms:${NO}`, 2)}`])).toBe("kept");
    await h.press(kind, TAP); await going(h);
    expect([h.state_(TAP), h.happened]).toEqual(["confirmed", 1]);
    expect(h.asked.at(h.asked.findIndex((a) => a.argv.some((x) => x.startsWith("--approve="))) - 1)!.argv[0]).toBe("assessments");
  });
  test("a test of the next day is judged, one of the day before is not", async () => {
    for (const [taken_date, state] of [["2027-01-12", "refused"], ["2027-01-10", "confirmed"]] as const) {
      const h = new House(); h.tests = [daily({ taken_date })];
      await h.press(kind, TAP); await going(h);
      expect(h.state_(TAP)).toBe(state);
    }
  });
  test("(g) a test without a day only on the LMS: nothing goes out", async () => {
    const h = new House(); h.tests = [daily({ taken_date: null })];
    await h.press(kind, TAP); await going(h);
    expect([end(h), h.happened]).toEqual([["refused", "score_not_marked", "[기본] 1-1. Prime factors"], 0]);
  });
  test("(h) sixty tests without a day that our store has read a week ago, one unmarked and one without items: it goes out", async () => {
    const h = new House(), tests = Array.from({ length: 60 }, (_, i) => old(i, i === 7 ? { items: [item(1), written], item_count: 2, correct_count: 2 } : {}));
    h.rig.now -= 7 * DAY; h.reads("vega", tests); h.rig.now += 7 * DAY;
    h.tests = tests.map((t, i) => (i === 9 ? { ...t, items: [] } : t));
    await h.press(kind, TAP); await going(h);
    expect([h.state_(TAP), h.happened]).toEqual(["confirmed", 1]);
  });
  test("a judged test without its items says nothing about a written answer: it does not go out", async () => {
    const h = new House(); h.tests = [daily({ items: [] })];
    await h.press(kind, TAP); await going(h);
    expect([end(h), h.happened]).toEqual([["refused", "read_failed", "[기본] 1-1. Prime factors"], 0]);
  });
  test("the LMS is held or away at the look: his press waits, and goes out once afterwards", async () => {
    for (const no of [recorded(recordings(), "dailyrecord.get", "busy"), recorded(recordings(), "dailyrecord.get", "refused", "the LMS does not answer")]) {
      const h = new House(); let n = 0;
      h.instead = (argv) => (argv[0] === "assessments" && ++n <= 2 ? ended(no) : null);
      await h.press(kind, TAP); h.start(); await h.live(400);
      expect([h.state_(TAP), h.happened, looks(h)]).toEqual(["confirmed", 1, 3]);
    }
  });
  test("a test on paper that waits for his mark stops it out of our own store", async () => {
    // Already known in our store: refused immediately at the press.
    const already = new House(); already.tests = [];
    already.reads("vega", [daily({ testing_no: "930000000009" })]);
    await expect(already.press(kind, TAP)).rejects.toThrow("score_not_marked");
    // Known only after the press: the runner's look directly before the call still stops it.
    const h = new House(); h.tests = [];
    await h.press(kind, TAP);
    h.reads("vega", [daily({ testing_no: "930000000009" })]);
    await going(h);
    expect([end(h), h.happened]).toEqual([["refused", "score_not_marked", "[기본] 1-1. Prime factors"], 0]);
  });
});

describe("R48 the code of the daily test", () => {
  /** `own`: he chose the code himself; else the draft counts it anew from the store (R25) and his press is a question. */
  const record = async (daily_test: string, tests: readonly TestRow[], known: readonly TestRow[] = [], own = false): Promise<House> => {
    const h = new House(); h.tests = tests; h.reads("vega", known);
    h.send({ do: "write_record", tap: `${TAP}-w`, student: PUPILS.vega.key, day: TODAY, text: { progress: SECRET, homework: "- step 2", lesson_memo: "", attendance: "Y", ...(daily_test ? { daily_test } : {}) } });
    const a = await h.rig.press("daily_record", TAP, { ...of("vega"), first_day: false }, own ? { touched: ["dailyTestAssessment"] } : {});
    if (a.is !== "kept") throw new Error(JSON.stringify(a));
    h.start(); await h.live(120);
    return h;
  };
  const basic = daily({ items: [item(1), item(2)], score: 90 }), advanced = daily({ testing_no: "930000000002", paper_no: "940000000002", paper_title: "[발전] 1-1. Prime factors - Someone", items: [item(1), item(2)], score: 40 });
  test("a second DailyTest was handed in after the reading: no save", async () => {
    const h = await record("9", [basic, advanced], [basic]);
    expect([end(h), h.happened]).toEqual([["refused", "decision_changed", "[발전] 1-1. Prime factors"], 0]);
  });
  test("the code 0 with no DailyTest known, and there is one", async () => {
    const h = await record("0", [advanced]);
    expect([end(h), h.happened]).toEqual([["refused", "decision_changed", "[발전] 1-1. Prime factors"], 0]);
  });
  test("one without a day counts, one of another day and a section do not", async () => {
    expect((await record("9", [{ ...advanced, taken_date: null }], [], true)).happened).toBe(0);
    expect((await record("9", [basic, { ...advanced, taken_date: "2027-01-12" }, old(1)], [basic])).happened).toBe(1);
  });
  test("without a code the tests are not asked for", async () => {
    // Left empty by himself; else the draft counts one (R25).
    const h = await record("", [advanced], [], true);
    expect([h.state_(TAP), looks(h)]).toEqual(["confirmed", 0]);
  });
});

test.each(["daily_record", "study_report", "alimtalk"] as const)("R34 a guess of the lesson day that arrives after the press stops the text: %s", async (kind) => {
  const guess = (h: House, tap: string): string => { const attempt_item = answerKey(SITTINGS.vega_after, 2); return h.send({ do: "judge_item", tap, decided: said, attempt_item, verdict: "assumed", solved_again: false }, [`attempt_item:${attempt_item}`]); };
  const h = new House(); h.tests = [];
  await h.press(kind, TAP);
  h.rig.now += 1000;
  expect(guess(h, "tap-guess-1")).toBe("kept");
  h.start(); await h.live(200);
  expect([end(h), h.ran(OUT[kind])]).toEqual([["refused", "decision_changed", "judge_item: assumed"], 0]);
  // While the look asks the LMS the phone empties its outbox.
  const late = new House(); late.tests = [];
  await late.press(kind, TAP);
  late.before = (argv) => { if (argv.join(" ").startsWith(kind === "daily_record" ? "dailyrecord draft" : "assessments")) guess(late, "tap-guess-2"); };
  late.start(); await late.live(200);
  expect([late.state_(TAP), late.ran(OUT[kind])]).toEqual(["refused", 0]);
});

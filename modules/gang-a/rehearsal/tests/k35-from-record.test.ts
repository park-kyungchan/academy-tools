/**
 * K35 attack 4: a homework saved in the terminal in the middle of the evening (`from-record/run.ts`),
 * then a press on the screen for the same pupil and day: the press stands, the read-back never
 * replaces it, and the next proposal rests on the right one.
 * Also attacks post-midnight `set_homework` decision vs `from-record` `hasDecision` (from-record/derive.ts:318-324).
 */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { NEXT_LESSON, PUPILS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { decisionKey, homeworkKey, storeRef as ref } from "../../contract/keys.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import type { Target } from "../../copy/store.ts";
import { fromRecordTap, homeworkStepsFromRecords, runFromRecord, type SavedRecord } from "../../from-record/derive.ts";
import { House, memory, until } from "../../service/tests/house.ts";

setDefaultTimeout(60_000);
const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });
afterAll(sweep);

/** Adapter so `from-record` runs straight against the same MemoryStore backing a live `House`. */
async function targetOf(h: House): Promise<Target> {
  return {
    batch: (b, now) => h.behind.play.batch(b, now),
    fn: (name, args) => h.behind.play.fn(name, args),
    all: (type) => {
      const m = (h.behind.store as unknown as { m: { keys(t: string): string[]; get(t: string, k: string): ReturnType<typeof h.behind.play.get> } }).m;
      return m.keys(type).map((k) => m.get(type, k)!);
    },
  };
}

test("K35-4 terminal homework saved mid-evening, then replaced by screen press: screen press stands after read-back and drives next proposal", async () => {
  const h = await new House((x) => memory(x.clock)).open();
  houses.push(h);
  const vega = PUPILS.vega;
  const termRec: SavedRecord = {
    student: vega.key,
    lesson_on: TODAY,
    homework: `- ${NEXT_LESSON}까지\n- Orrery 1-1, Common divisors, Step 1, 5문항`,
    progress: "Common divisors",
    lesson_memo: "",
    attendance: "Y",
    daily_test: "-1",
    previous_homework: "-1",
    read_at: timeAt(10),
  };

  // 1) Terminal homework arrives mid-evening via from-record (--way=terminal).
  const t = await targetOf(h);
  const first = runFromRecord(t, { day: TODAY, student: vega.key, way: "terminal", records: [termRec], now: timeAt(10) });
  expect(first.written.steps).toBe(1);
  const frTap = fromRecordTap(vega.key, TODAY, "set_homework");
  const frHwKey = homeworkKey(frTap), frDecKey = decisionKey(frTap);
  expect(h.behind.play.get("homework", frHwKey)?.props["state"]).toBe("given");

  // 2) Teacher presses on the screen to replace today's homework with their own choice.
  const screenTap = "k35-fr-screen-hw";
  const screenText = `- ${NEXT_LESSON}까지\n- Orrery 1-1, Common divisors, Step 2, 3문항`;
  expect(await h.press(pressSchema.parse({
    do: "set_homework", tap: screenTap, at: timeAt(20), device: "pc",
    saw: { [`homework:${frHwKey}`]: h.revision(`homework:${frHwKey}`) },
    decided: {
      proposal_by: "nobody", seen: [], options: ["give_homework"], blind: false, on_paper_first: false,
      expected: "all done", check_on: NEXT_LESSON, supersedes: frDecKey, correction: "changed_mind",
    },
    student: vega.key, given_on: TODAY, due_on: NEXT_LESSON, text: screenText,
    units: ["ZZ01|12|2"], item_count: 3, free_days: 4,
  }))).toMatchObject({ is: "kept" });

  // 3) Read-back runs again with the stale terminal text -> MUST skip and leave screen press standing.
  const second = runFromRecord(t, { day: TODAY, student: vega.key, way: "read_back", records: [termRec], now: timeAt(30) });
  expect(second.written.steps).toBe(0);
  expect(second.homework.skipped).toEqual([{ student: vega.key, day: TODAY, reason: "there" }]);
  const screenHwKey = homeworkKey(screenTap);
  expect(h.behind.play.get("homework", screenHwKey)?.props["text"]).toBe(screenText);

  // 4) On the board, ONLY the screen press homework is active (the superseded terminal homework is gone).
  await until("board reflects replacement homework", async () => {
    const hws = (await h.board(1)).rows.filter((r) => r.part === "homework" && r.student === vega.key && r.day === NEXT_LESSON);
    return hws.length === 1 && hws[0]!.key === screenHwKey;
  });

  // 5) Check the screen homework on NEXT_LESSON and confirm next_time proposes from it (not the superseded terminal homework).
  expect(await h.press(pressSchema.parse({
    do: "check_homework", tap: "k35-fr-check-screen", at: "2027-01-18T10:00:00Z", device: "pc",
    saw: { [`homework:${screenHwKey}`]: h.revision(`homework:${screenHwKey}`) },
    homework: screenHwKey, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false,
  }))).toMatchObject({ is: "kept" });
  const past = h.behind.play.fn("sql_homework_past", { student: vega.key }) as { key: string; text: string }[];
  expect(past[0]?.key).toBe(screenHwKey);
  expect(past.some((p) => p.key === frHwKey)).toBe(false);
});

test("K35-4 FAULT: screen set_homework pressed after midnight in Seoul for day-1 silently blocks from-record for day (from-record/derive.ts:318-324)", async () => {
  const h = await new House((x) => memory(x.clock)).open();
  houses.push(h);
  const vega = PUPILS.vega;
  const day1 = "2027-01-11";
  const day2 = "2027-01-12";
  const afterMidnightUtc = "2027-01-11T15:05:00Z"; // 2027-01-12 00:05 KST

  // Teacher presses set_homework for lesson day 2027-01-11 just past midnight in Seoul.
  expect(h.behind.play.batch({
    request_id: "k35-fr-midnight-press",
    actions: [{
      request_id: "1",
      action_type: "set_homework",
      parameters: {
        this: ref("lesson_decision", "d-k35-fr-mid-1"),
        homework: ref("homework", "h-k35-fr-mid-1"),
        teacher: ref("teacher", TEACHER),
        proposal_by: "nobody",
        seen: [],
        options: ["give_homework"],
        choice: "day1 homework",
        expected: "all done",
        check_on: NEXT_LESSON,
        blind: false,
        on_paper_first: false,
        device: "pc",
        tapped_at: afterMidnightUtc,
        student: ref("student", vega.key),
        given_on: day1,
        due_on: NEXT_LESSON,
        text: `- ${NEXT_LESSON}까지\n- day 1 homework 4문항`,
        units: [ref("book_unit", "ZZ01|12|2")],
        item_count: 4,
        free_days: 4,
      },
    }],
  }, afterMidnightUtc).ok).toBe(true);

  // Now from-record tries to read back a REAL terminal homework given on day2 (2027-01-12).
  // No homework exists with given_on = day2, yet hasDecision checks seoulDay(tapped_at) === day2!
  const t = await targetOf(h);
  const res = homeworkStepsFromRecords(t, [{
    student: vega.key,
    lesson_on: day2,
    homework: `- ${NEXT_LESSON}까지\n- day 2 terminal homework 6문항`,
    progress: "Day 2",
    lesson_memo: "",
    attendance: "Y",
    daily_test: "-1",
    previous_homework: "-1",
    read_at: `${day2}T10:00:00Z`,
  }], { day: day2 });

  // FAULT: res.steps is empty and skipped says "explained" even though no homework was given on 2027-01-12.
  expect(res.skipped).toEqual([]);
  expect(res.steps).toHaveLength(1);
});

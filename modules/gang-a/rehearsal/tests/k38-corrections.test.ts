/**
 * K38: a message or report never goes out over a correction (homework check, uncheck, attendance),
 * and a pupil enrolled in both lesson parts on one day gets each proposal once.
 * Invented pupils only.
 */
import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { HOMEWORK, PUPILS, SITTINGS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { reportForm } from "../../contract/invented/report.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { answerKey, sectionStateKey, storeRef } from "../../contract/keys.ts";
import type { Board } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { decidedBetween } from "../../contract/job/parts.ts";
import { House } from "../../runner/tests/house.ts";
import { of, row as baseRow, SECRET } from "../../runner/tests/presses.ts";
import { House as ServiceHouse, memory, until } from "../../service/tests/house.ts";

setDefaultTimeout(60_000);
afterAll(sweep);

const TAP = "tap-k38-1", S = 1000, NEXT_DAY = "2027-01-12";
const JUDGED = {
  proposal_by: "nobody" as const, seen: [], options: ["done", "open"],
  blind: false, on_paper_first: false, expected: "first tries right later", check_on: "2027-02-22",
};
const OUT = {
  study_report: "studyreport save",
  alimtalk: "alimtalk send",
  daily_record: "dailyrecord apply",
} as const;
const end = (h: House): unknown => { const e = h.effect(TAP); return [e.state, e.reason]; };

function checkHw(h: House, tap: string, homework: string = HOMEWORK.vega, more: Record<string, unknown> = {}): string {
  return h.send({
    do: "check_homework", tap, homework, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, ...more,
  }, [`homework:${homework}`]);
}

function correctHw(h: House, tap: string, homework = HOMEWORK.vega, grade = "2"): string {
  return checkHw(h, tap, homework, { grade, all_done: false, not_done: ["step 2"], done_percent: 50, correction: "new_fact" });
}

function uncheckHw(h: House, tap: string, homework = HOMEWORK.vega): string {
  return h.send({ do: "uncheck_homework", tap, homework }, [`homework:${homework}`]);
}

function notHere(h: House, tap: string, who: keyof typeof PUPILS = "vega", day = TODAY, here = false, homework?: string): string {
  const sees = [`lesson_record:${PUPILS[who].key}|${day}`, ...(homework ? [`homework:${homework}`] : [])];
  return h.send({
    do: "not_here", tap, student: PUPILS[who].key, day, here, ...(here ? {} : { reason: "ill" }), ...(homework ? { homework } : {}),
  }, sees);
}

/** Saves a `daily_record` through the real runner and (for alimtalk) leaves the report on the fake LMS. */
async function withSavedRecord(
  kind: "study_report" | "alimtalk",
  opts: { attendance?: "Y" | "N"; checkBefore?: boolean; at?: number } = {},
): Promise<House> {
  const h = new House();
  h.tests = [];
  if (opts.at !== undefined) h.rig.now = opts.at;
  if (opts.checkBefore) expect(checkHw(h, "tap-k38-hw-0")).toBe("kept");
  const att = opts.attendance ?? "Y";
  h.send({
    do: "write_record", tap: "tap-k38-rec-w", student: PUPILS.vega.key, day: TODAY,
    text: { progress: SECRET, homework: "- step 2", lesson_memo: "", attendance: att, previous_homework: opts.checkBefore ? "4" : undefined },
  });
  const pressed = await h.rig.press("daily_record", "tap-k38-rec", { ...of("vega"), first_day: false }, {});
  if (pressed.is !== "kept") throw new Error(JSON.stringify(pressed));
  h.start();
  await h.live(120, () => h.state_("tap-k38-rec") === "confirmed");
  expect(h.state_("tap-k38-rec")).toBe("confirmed");
  if (kind === "alimtalk") {
    const at = `${PUPILS.vega.lms}|${TODAY}`;
    h.rig.world.rows[at] = { ...baseRow, attendance: att };
    h.rig.world.reports[at] = reportForm(PUPILS.vega.lms, h.rig.world.rows[at]!, "A");
  }
  h.rig.now += S;
  return h;
}

describe.each(["study_report", "alimtalk"] as const)("K38.1 queued %s refuses over corrections", (kind) => {
  test("check_homework correction stops it with decision_changed", async () => {
    const h = await withSavedRecord(kind, { checkBefore: true });
    await h.press(kind, TAP);
    h.rig.now += S;
    expect(correctHw(h, "tap-k38-fix")).toBe("kept");
    await h.live(200);
    expect([end(h), h.ran(OUT[kind])]).toEqual([["refused", "decision_changed"], 0]);
  });

  test("uncheck_homework stops it with decision_changed", async () => {
    const h = await withSavedRecord(kind, { checkBefore: true });
    await h.press(kind, TAP);
    h.rig.now += S;
    expect(uncheckHw(h, "tap-k38-uncheck")).toBe("kept");
    await h.live(200);
    expect([end(h), h.ran(OUT[kind])]).toEqual([["refused", "decision_changed"], 0]);
  });

  test("not_here (with homework) stops it with decision_changed", async () => {
    const h = await withSavedRecord(kind);
    await h.press(kind, TAP);
    h.rig.now += S;
    expect(notHere(h, "tap-k38-nh", "vega", TODAY, false, HOMEWORK.vega)).toBe("kept");
    await h.live(200);
    expect([end(h), h.ran(OUT[kind])]).toEqual([["refused", "decision_changed"], 0]);
  });

  test("not_here (without homework) stops it with decision_changed", async () => {
    const h = await withSavedRecord(kind);
    await h.press(kind, TAP);
    h.rig.now += S;
    expect(notHere(h, "tap-k38-nh-only")).toBe("kept");
    await h.live(200);
    expect([end(h), h.ran(OUT[kind])]).toEqual([["refused", "decision_changed"], 0]);
  });

  test("not_here flipping absent back to here stops it with decision_changed", async () => {
    const h = await withSavedRecord(kind, { attendance: "N" });
    await h.press(kind, TAP);
    h.rig.now += S;
    expect(notHere(h, "tap-k38-here", "vega", TODAY, true)).toBe("kept");
    await h.live(200);
    expect([end(h), h.ran(OUT[kind])]).toEqual([["refused", "decision_changed"], 0]);
  });

  test("homework check of TODAY corrected on the next day still stops it", async () => {
    const h = await withSavedRecord(kind, { checkBefore: true, at: Date.parse("2027-01-11T14:58:00Z") });
    await h.press(kind, TAP);
    // Cross midnight in Seoul (2027-01-12 00:00:30 KST) within the same 10-minute window.
    h.rig.now = Date.parse("2027-01-11T15:00:30Z");
    expect(correctHw(h, "tap-k38-fix-next")).toBe("kept");
    await h.live(200);
    expect([end(h), h.ran(OUT[kind])]).toEqual([["refused", "decision_changed"], 0]);
  });

  test("check and attendance from before the press refuse nothing", async () => {
    const h = await withSavedRecord(kind, { checkBefore: true, attendance: "Y" });
    await h.press(kind, TAP);
    await h.live(200);
    expect([h.state_(TAP), h.ran(OUT[kind])]).toEqual(["confirmed", 1]);
  });

  test("unrelated press: reminder refuses nothing", async () => {
    const h = await withSavedRecord(kind, { checkBefore: true });
    await h.press(kind, TAP);
    h.rig.now += S;
    expect(h.send({ do: "remind", tap: "tap-k38-rem", student: PUPILS.vega.key, kind: "follow_up", due: NEXT_DAY, text: "Check book" })).toBe("kept");
    await h.live(200);
    expect([h.state_(TAP), h.ran(OUT[kind])]).toEqual(["confirmed", 1]);
  });

  test("unrelated press: photo refuses nothing", async () => {
    const h = await withSavedRecord(kind, { checkBefore: true });
    await h.press(kind, TAP);
    h.rig.now += S;
    expect(h.send({ do: "keep_photo", tap: "tap-k38-ph", student: PUPILS.vega.key, kind: "marked_sheet", digest: "b".repeat(64) })).toBe("kept");
    await h.live(200);
    expect([h.state_(TAP), h.ran(OUT[kind])]).toEqual(["confirmed", 1]);
  });

  test("unrelated press: another pupil refuses nothing", async () => {
    const h = await withSavedRecord(kind, { checkBefore: true });
    await h.press(kind, TAP);
    h.rig.now += S;
    expect(checkHw(h, "tap-k38-other-hw", HOMEWORK.altair)).toBe("kept");
    expect(notHere(h, "tap-k38-other-nh", "mira")).toBe("kept");
    await h.live(200);
    expect([h.state_(TAP), h.ran(OUT[kind])]).toEqual(["confirmed", 1]);
  });

  test("unrelated press: another day refuses nothing", async () => {
    const h = await withSavedRecord(kind, { checkBefore: true, at: Date.parse("2027-01-11T14:58:00Z") });
    await h.press(kind, TAP);
    h.rig.now += S;
    expect(notHere(h, "tap-k38-day-nh", "vega", NEXT_DAY)).toBe("kept");
    // Homework check pressed just after midnight KST (2027-01-12) belongs to the next day.
    h.rig.now = Date.parse("2027-01-11T15:00:30Z");
    expect(checkHw(h, "tap-k38-day-hw", HOMEWORK.altair)).toBe("kept");
    await h.live(200);
    expect([h.state_(TAP), h.ran(OUT[kind])]).toEqual(["confirmed", 1]);
  });
});

test("K38.1 homework check and attendance do not add rows to sql_decisions_of_day", () => {
  const h = new House();
  const before = (h.store.fn("sql_decisions_of_day", { student: PUPILS.vega.key, ...decidedBetween(TODAY) }) as unknown[]).length;
  expect(checkHw(h, "tap-k38-nd-1")).toBe("kept");
  expect(correctHw(h, "tap-k38-nd-2")).toBe("kept");
  expect(uncheckHw(h, "tap-k38-nd-3")).toBe("kept");
  expect(notHere(h, "tap-k38-nd-4")).toBe("kept");
  const after = (h.store.fn("sql_decisions_of_day", { student: PUPILS.vega.key, ...decidedBetween(TODAY) }) as unknown[]).length;
  expect(after).toBe(before);
});

describe("K38.1 waiting daily_record", () => {
  const waitRecord = async (daily_test: string): Promise<House> => {
    const h = new House();
    h.tests = [];
    expect(checkHw(h, "tap-k38-dr-hw")).toBe("kept");
    h.rig.now += S;
    h.send({
      do: "write_record", tap: "tap-k38-dr-w", student: PUPILS.vega.key, day: TODAY,
      text: { progress: SECRET, homework: "- step 2", lesson_memo: "", attendance: "Y", previous_homework: "4", ...(daily_test ? { daily_test } : {}) },
    });
    const a = await h.rig.press("daily_record", TAP, { ...of("vega"), first_day: false }, daily_test ? { touched: ["dailyTestAssessment"] } : {});
    if (a.is !== "kept") throw new Error(JSON.stringify(a));
    return h;
  };

  test("stopped by its own digest/revision for not_here", async () => {
    const h = await waitRecord("");
    h.rig.now += S;
    expect(notHere(h, "tap-k38-dr-nh")).toBe("kept");
    h.start();
    await h.live(120);
    expect([h.state_(TAP), h.ran(OUT.daily_record)]).toEqual(["refused", 0]);
  });

  test("stopped by lastLook for corrected homework check (without daily test code)", async () => {
    const h = await waitRecord("");
    h.rig.now += S;
    expect(correctHw(h, "tap-k38-dr-fix")).toBe("kept");
    h.start();
    await h.live(120);
    expect([end(h), h.ran(OUT.daily_record)]).toEqual([["refused", "decision_changed"], 0]);
  });

  test("stopped by lastLook for uncheck_homework (with daily test code)", async () => {
    const h = await waitRecord("9");
    h.rig.now += S;
    expect(uncheckHw(h, "tap-k38-dr-uncheck")).toBe("kept");
    h.start();
    await h.live(120);
    expect([end(h), h.ran(OUT.daily_record)]).toEqual([["refused", "decision_changed"], 0]);
  });
});

describe("K38.2 pre-press stops for study_report and alimtalk", () => {
  test("alimtalk refuses before the press when a score behind the saved daily_record was corrected", async () => {
    const h = new House();
    h.tests = [];
    const sit = SITTINGS.vega_after;
    const ans = answerKey(sit, 2);
    // Record a saved daily_record effect whose uses name the sitting.
    const rev = h.store.get("sitting", sit)!.revision;
    const eKey = "e-tap-k38-stale-rec";
    const reqAt = "2027-01-11T09:00:00Z";
    const ok = h.store.batch({
      request_id: "seed-k38-stale-rec",
      actions: [
        {
          request_id: "1", action_type: "approve_text",
          parameters: {
            this: storeRef("lesson_decision", "d-k38-stale-rec"),
            kind: "daily_record", job: "daily_record", subject: PUPILS.vega.key, student: storeRef("student", PUPILS.vega.key),
            day: TODAY, recipient: "lms:record", digest: "c".repeat(64), base: "", content: "{}",
            uses: [{ type: "sitting", key: sit, revision: rev }],
            text: storeRef("text_version", "x-k38-stale-rec"), effect: storeRef("effect", eKey),
            decisions: [], sittings: [storeRef("sitting", sit)],
            teacher: storeRef("teacher", TEACHER), device: "pc", tapped_at: reqAt,
            proposal_by: "nobody", seen: [], options: ["save"], choice: "daily_record", blind: false, on_paper_first: false,
          },
        },
        { request_id: "2", action_type: "take_turn", parameters: { effect: storeRef("effect", eKey) } },
        { request_id: "3", action_type: "begin_effect", parameters: { effect: storeRef("effect", eKey), digest: "c".repeat(64), base: "", plan_dir: "/invented/plan" } },
        { request_id: "4", action_type: "confirm_effect", parameters: { effect: storeRef("effect", eKey), readback: "{}" } },
      ],
    }, reqAt);
    expect(ok.ok).toBe(true);
    // Put report on LMS so alimtalk would otherwise be ready.
    const at = `${PUPILS.vega.lms}|${TODAY}`;
    h.rig.world.rows[at] = baseRow;
    h.rig.world.reports[at] = reportForm(PUPILS.vega.lms, baseRow, "A");
    // Correct a mark on the sitting after the record was saved.
    h.rig.now = Date.parse("2027-01-11T10:00:00Z");
    expect(h.send({
      do: "mark_answers", tap: "tap-k38-remk", sitting: sit,
      answers: [{ attempt_item: ans, result: "right" }], correction: "typo",
    }, [`sitting:${sit}`, `attempt_item:${ans}`])).toBe("kept");

    await expect(h.press("alimtalk", "tap-k38-alim-stale")).rejects.toThrow("decision_changed");
  });

  test.each(["study_report", "alimtalk"] as const)("%s refuses before the press when homework check was corrected after daily_record was saved", async (kind) => {
    const h = await withSavedRecord(kind, { checkBefore: true });
    expect(correctHw(h, "tap-k38-post-fix")).toBe("kept");
    await expect(h.press(kind, `tap-k38-${kind}-hw-stale`)).rejects.toThrow("decision_changed");
  });

  test.each(["study_report", "alimtalk"] as const)("%s refuses before the press when homework check was unchecked after daily_record was saved", async (kind) => {
    const h = await withSavedRecord(kind, { checkBefore: true });
    expect(uncheckHw(h, "tap-k38-post-uncheck")).toBe("kept");
    await expect(h.press(kind, `tap-k38-${kind}-hw-uncheck`)).rejects.toThrow("decision_changed");
  });
});

describe("K38.3 one proposal for a pupil enrolled in both part 1 and part 2", () => {
  const houses: ServiceHouse[] = [];
  afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });

  test("each proposal appears once on today's board", async () => {
    const h = new ServiceHouse((x) => memory(x.clock));
    houses.push(h);
    h.settings.by_hand = false; // By hand the guess of the homework is hidden, and here it must be seen once.
    await h.open();
    // Also enroll mira (already in part 1/2) in the other part on the same day.
    const mira = PUPILS.mira;
    const enrollments = h.behind.play.fn("sql_enrollments", { student: mira.key }) as { part: number; weekdays: string }[];
    const otherPart = enrollments[0]!.part === 1 ? 2 : 1;
    const enrolled = h.behind.play.batch({
      request_id: "k38-dual-part",
      actions: [{
        request_id: "1", action_type: "enroll_student",
        parameters: {
          this: storeRef("enrollment", `${mira.key}|${TEACHER}|2027-01-11-p${otherPart}`),
          student: storeRef("student", mira.key), teacher: storeRef("teacher", TEACHER),
          class_label: `Dual part ${otherPart}`, part: otherPart, weekdays: enrollments[0]!.weekdays.split(" "), from_on: TODAY,
        },
      }],
    }, `${TODAY}T00:00:00Z`);
    expect(enrolled.ok).toBe(true);

    // Give mira a due homework (for all_done_a) and settle a section (for done_all_solved).
    const hw = h.press(pressSchema.parse({
      tap: "tap-k38-p3-hw", at: `${TODAY}T01:00:00Z`, device: "pc", saw: {},
      do: "set_homework", decided: { ...JUDGED, options: ["5 items"] },
      student: mira.key, given_on: TODAY, due_on: "2027-01-18", text: "Items 1-5", units: ["ZZ01|12|2"], item_count: 5, free_days: 5,
    }));
    expect(await hw).toMatchObject({ is: "kept" });
    for (const [i, ans] of [answerKey(SITTINGS.mira_mid, 5), answerKey(SITTINGS.mira_new, 1)].entries()) {
      const id = `attempt_item:${ans}`;
      const r = await h.press(pressSchema.parse({
        tap: `tap-k38-p3-j-${i}`, at: `${TODAY}T01:0${i + 1}:00Z`, device: "pc",
        saw: { [id]: h.revision(id) },
        do: "judge_item", decided: JUDGED, attempt_item: ans, verdict: "done", solved_again: true,
      }));
      expect(r).toMatchObject({ is: "kept" });
    }

    // Load both part 1 and part 2 boards for TODAY so Boards.rowsOn(TODAY) returns mira twice.
    await h.board(1);
    await h.board(2);
    let b1: Board = await h.board(1);
    await until("proposals for dual-part pupil", async () => {
      b1 = await h.board(1);
      return b1.proposals.some((p) => p.object === `section_state:${sectionStateKey(mira.key, "ZZ01|12|1")}`)
        && b1.proposals.some((p) => p.rule.startsWith("homework_amount@") && p.object === `student:${mira.key}`)
        && b1.proposals.some((p) => p.rule.startsWith("clinic_from_wrong@") && p.object === `student:${mira.key}`);
    });
    const keys = b1.proposals.map((p) => `${p.rule}|${p.object}`);
    expect(keys.length).toBe(new Set(keys).size);
  });
});

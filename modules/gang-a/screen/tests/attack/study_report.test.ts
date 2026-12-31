/**
 * Independent attack tests for `study_report` (jobs.md R45-R49, R4, R8, R12; contract.md R10-R15, R17, R23, R24, R34, R35, R48, R49, R54, R59, R67).
 * Built strictly over real Service/Jobs, MemoryStore, Runner, fake edu-ops, and Desk.
 */
import { afterEach, expect, test } from "bun:test";
import { PUPILS, SITTINGS, TODAY } from "../../../contract/invented/class.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { reportForm } from "../../../contract/invented/report.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { answerKey, effectKey, recordKey, storeRef } from "../../../contract/keys.ts";
import { jobAnswer } from "../../../contract/messages/api.ts";
import { OFFLINE, press as pressSchema } from "../../../contract/messages/press.ts";
import { Both, SAID } from "../../../runner/tests/both.ts";
import { House, memory } from "../../../service/tests/house.ts";

const active: Both[] = [];
const houses: House[] = [];
afterEach(async () => {
  for (const b of active.splice(0)) await b.close();
  for (const h of houses.splice(0)) await h.close();
  sweep();
});

const ROW_OK = {
  progress: "- Prime factors step 2",
  homework: "- Common divisors step 2",
  lessonMemo: "- Good concentration",
  attendance: "Y",
  dailyTestAssessment: "0",
  previousHomeworkAssessment: "4",
};

async function openHouse(): Promise<Both> {
  const b = new Both();
  active.push(b);
  await b.open();
  return b;
}

test("R45 (no grade pre-selected): study_report leaves overall grade unchosen and refuses sending without total (total_missing), 0 calls", async () => {
  const b = await openHouse();
  b.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = ROW_OK;

  const v = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, {});
  expect(v.code).toBeUndefined();
  // Main button MUST be off with total_missing when teacher has not picked a grade.
  expect(v.view.presses.some((p) => p.off === "total_missing")).toBe(true);
  // Content must not silently default total to A/B/C/A+.
  expect((v.content as { total?: string }).total ?? "").toBe("");

  // Even if a buggy client sends approve_text anyway, service refuses total_missing and 0 calls go out!
  if (v.press) {
    const res = await b.send(v, "att-sr-nograde-1");
    expect(res).toMatchObject({ is: "refused", code: "total_missing" });
  }
  await b.live(10);
  expect(b.ran("studyreport save")).toBe(0);
});

test("R46+R48 (report_field_needs_teacher): non-default record row without teacher field word stops report instead of sending blank/unconfirmed field", async () => {
  const b = await openHouse();
  // Simulate edu-ops studyreport.plan refusing with report_field_needs_teacher (missing teacher word for daily_test / branch).
  // In fake edu-ops, no row in world.rows triggers the recorded refusal ("name of the branch") OR a custom plan answer with report_field_needs_teacher.
  b.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = {
    ...ROW_OK,
    dailyTestAssessment: "9",
  };
  b.instead = (argv) => {
    if (argv[0] === "studyreport" && argv[1] === "plan") {
      return {
        exit: 2,
        stdout: JSON.stringify({
          ok: false,
          status: "refused",
          command: "studyreport plan",
          reasonCode: "report_field_needs_teacher",
          data: { missingFields: ["daily_test"] },
        }),
      };
    }
    return null;
  };

  const v = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A" });
  expect(v.code).toBeUndefined();
  expect(v.view.presses[0]?.off).toBe("report_field_needs_teacher");
  // R46: suggested word ("90점") for dailyTestAssessment "9" must be offered to him. It is a proposal for the teacher, so it stands beside the
  // draft and not on the pages that he approves for the parent.
  expect(JSON.stringify(v.beside)).toContain("90점");
  expect(JSON.stringify(v.view)).not.toContain("90점");
  if (v.press) {
    expect(await b.send(v, "att-sr-fld-01")).toMatchObject({ is: "refused", code: "report_field_needs_teacher" });
  }
  expect(b.ran("studyreport save")).toBe(0);
});

test("R48+contract R48 (parent reads false 100-point score): unmarked written answer in store OR live on LMS stops study_report with score_not_marked, 0 calls", async () => {
  const b = await openHouse();
  b.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = ROW_OK;
  b.world.rows[`${PUPILS.mira.lms}|${TODAY}`] = ROW_OK;

  // Case A: unmarked written sitting already in store for Vega today -> draft & service refuse score_not_marked.
  b.store.m.batch(
    {
      request_id: "att-sr-unmarked-1",
      actions: [
        {
          request_id: "1",
          action_type: "read_sitting",
          parameters: {
            this: storeRef("sitting", "lms:930000880001"),
            student: storeRef("student", PUPILS.vega.key),
            label: "DailyTest basic",
            kind: "daily_test",
            date_state: "known",
            taken_on: TODAY,
            read_at: b.utc,
            try_state: "first",
            items_total: 4,
            items_wrong: 0,
            grading: "ungraded",
          },
        },
      ],
    },
    b.utc,
  );

  const vegaView = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A" });
  expect(vegaView.view.presses.find((p) => p.off)?.off).toBe("score_not_marked");
  const vegaSend = await b.send(vegaView, "att-sr-unm-01");
  expect(vegaSend).toMatchObject({ is: "refused", code: "score_not_marked" });

  // Case B: unmarked written test appears ONLY on LMS right before runner's `begin` (live look R48) -> runner refuses score_not_marked, 0 studyreport saves!
  const miraView = await b.view("study_report", { student: PUPILS.mira.key, day: TODAY }, { total: "A" });
  expect(miraView.view.presses.every((p) => !p.off)).toBe(true);
  expect(await b.send(miraView, "att-sr-unm-02")).toMatchObject({ is: "kept" });

  b.tests = [
    {
      testing_no: "930000880002",
      paper_title: "DailyTest written",
      taken_date: TODAY,
      items: [{ type: "des" }],
    } as never,
  ];
  await b.live(20);
  expect(b.end("att-sr-unm-02")[0]).toBe("refused");
  expect(b.end("att-sr-unm-02")[1]).toBe("score_not_marked");
  expect(b.ran("studyreport save")).toBe(0);
});

test("R48 (no record on LMS, or report already created elsewhere): study_report stops cleanly with record_not_on_lms / study_report_already_created, 0 calls", async () => {
  const b = await openHouse();

  // Case A: Spica has no row on LMS today (`world.no_row` includes Spica|TODAY) -> stopped, cannot send.
  const spicaView = await b.view("study_report", { student: PUPILS.spica.key, day: TODAY }, { total: "A" });
  expect(
    spicaView.view.presses.some((p) => p.off === "record_not_on_lms") || spicaView.code === "record_not_on_lms",
  ).toBe(true);

  // Case B: Vega already has a StudyReport created on the LMS (e.g. from terminal) -> study_report_already_created, 0 saves!
  b.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = ROW_OK;
  b.world.reports[`${PUPILS.vega.lms}|${TODAY}`] = reportForm(PUPILS.vega.lms, ROW_OK, "A");
  const vegaView = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A" });
  expect(
    vegaView.view.presses.some((p) => p.off === "study_report_already_created") || vegaView.code === "study_report_already_created",
  ).toBe(true);
  if (vegaView.press) {
    expect(await b.send(vegaView, "att-sr-alr-01")).toMatchObject({ is: "refused", code: "study_report_already_created" });
  }
  await b.live(10);
  expect(b.ran("studyreport save")).toBe(0);
});

test("R48+contract R34 & R54 (stale decision or newer saved record): correcting a decision or re-saving record stops study_report before send so parent never reads outdated facts", async () => {
  const b = await openHouse();
  b.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = ROW_OK;

  const v = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A" });
  expect(v.view.presses.every((p) => !p.off)).toBe(true);
  expect(await b.send(v, "att-sr-chg-01")).toMatchObject({ is: "kept" });

  // Before runner sends the report, teacher makes a new assumed guess on Vega's open item today -> runner R34 check stops report!
  const item = answerKey(SITTINGS.vega_after, 2);
  expect(
    await b.press(
      {
        do: "judge_item",
        tap: "att-sr-chg-02",
        attempt_item: item,
        verdict: "assumed",
        solved_again: false,
        decided: { ...SAID, options: ["done", "open"], expected: "check next", check_on: "2027-02-22" },
      },
      [`attempt_item:${item}`],
    ),
  ).toMatchObject({ is: "kept" });

  await b.live(20);
  expect(b.end("att-sr-chg-01")[0]).toBe("refused");
  expect(b.end("att-sr-chg-01")[1]).toBe("decision_changed");
  expect(b.ran("studyreport save")).toBe(0);
});

test("R4+R10+contract R49 (phone ready_for_pc & PC page_not_shown): phone send is refused ready_for_pc, and PC approval with fewer pages_shown than view has is refused page_not_shown", async () => {
  const b = await openHouse();
  b.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = ROW_OK;

  // Phone cannot send StudyReport (R10 / onlyOnPc).
  const phoneView = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A" }, "phone");
  expect(phoneView.code).toBeUndefined();
  expect(phoneView.view.pages.length).toBeGreaterThan(1);
  expect(await b.send(phoneView, "att-sr-pg-00", { device: "phone", pages_shown: phoneView.view.pages.length })).toMatchObject({
    is: "refused",
    code: "ready_for_pc",
  });

  // Add a decision so PC view has >10 blocks (2 pages on PC) and test page_not_shown on PC.
  const item = answerKey(SITTINGS.vega_after, 2);
  expect(
    await b.press(
      {
        do: "judge_item",
        tap: "att-sr-pg-dec",
        attempt_item: item,
        verdict: "done",
        solved_again: true,
        decided: { ...SAID, options: ["done", "open"], expected: "solved", check_on: "2027-02-22" },
      },
      [`attempt_item:${item}`],
    ),
  ).toMatchObject({ is: "kept" });

  const pcView = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A", words: { homework_rate: "A", daily_test: "-" } }, "pc");
  expect(pcView.code).toBeUndefined();
  expect(pcView.view.pages.length).toBeGreaterThan(1);

  // Sending on PC with pages_shown: 1 when PC view has >1 pages -> MUST be refused page_not_shown!
  const partial = await b.send(pcView, "att-sr-pg-01", { device: "pc", pages_shown: 1 });
  expect(partial).toMatchObject({ is: "refused", code: "page_not_shown" });

  // Sending on PC with all pages shown -> kept.
  const full = await b.send(pcView, "att-sr-pg-02", { device: "pc", pages_shown: pcView.view.pages.length });
  expect(full).toMatchObject({ is: "kept" });
});

test("R8+contract R17 (gate enforcement): study_report refuses kind_locked when locked, kind_first_only for another pupil when first, and first_not_confirmed before readback", async () => {
  // Part A: locked store -> kind_locked.
  const h = new House((x) => memory(x.clock, undefined, true));
  houses.push(h);
  await h.open({
    ops: {
      ask: async (c) => {
        if (c.op === "dailyrecord.get") {
          return {
            is: "ok",
            data: {
              records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: Object.entries(ROW_OK).map(([field, value]) => ({ field, value })) }],
            },
          };
        }
        if (c.op === "studyreport.plan") {
          return { is: "ok", data: { form: reportForm(PUPILS.vega.lms, ROW_OK, "A"), warnings: [] } };
        }
        return { is: "refused", code: "read_failed" };
      },
      others: async () => ({}),
    },
    draft: undefined,
    there: undefined,
  });

  const lockedView = jobAnswer.parse(
    await (await h.ask("/api/job/study_report", { body: { input: { student: PUPILS.vega.key, day: TODAY }, edits: { total: "A" }, size: "pc" } })).json(),
  );
  const lockedPress = await h.press(
    pressSchema.parse({
      ...lockedView.press,
      pages_shown: lockedView.view.pages.length,
      saw: lockedView.saw,
      tap: "att-sr-gt-01",
      at: timeAt(1),
      device: "pc",
      decided: SAID,
    }),
  );
  expect(lockedPress).toMatchObject({ is: "refused", code: "kind_locked" });

  // Part B: narrow gate to Vega only -> Mira gets kind_first_only, open_kind before Vega confirms gets first_not_confirmed.
  const b = await openHouse();
  b.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = ROW_OK;
  b.world.rows[`${PUPILS.mira.lms}|${TODAY}`] = ROW_OK;

  expect(
    await b.press(
      { do: "name_first", tap: "att-sr-gt-02", kind: "study_report", subject: PUPILS.vega.key },
      ["effect_gate:study_report"],
    ),
  ).toMatchObject({ is: "kept" });

  const miraView = await b.view("study_report", { student: PUPILS.mira.key, day: TODAY }, { total: "A" });
  expect(await b.send(miraView, "att-sr-gt-03")).toMatchObject({ is: "refused", code: "kind_first_only" });

  expect(
    await b.press({ do: "open_kind", tap: "att-sr-gt-04", kind: "study_report" }, ["effect_gate:study_report"]),
  ).toMatchObject({ is: "refused", code: "first_not_confirmed" });

  // Vega's report goes out and confirms -> then open_kind succeeds -> Mira's report goes out!
  const vegaView = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A" });
  expect(await b.send(vegaView, "att-sr-gt-05")).toMatchObject({ is: "kept" });
  await b.live(20);
  expect(b.effect("att-sr-gt-05").state).toBe("confirmed");

  expect(
    await b.press({ do: "open_kind", tap: "att-sr-gt-06", kind: "study_report" }, ["effect_gate:study_report"]),
  ).toMatchObject({ is: "kept" });
  expect(await b.send(miraView, "att-sr-gt-07")).toMatchObject({ is: "kept" });
});

test("R8+contract R11 & R22 (double press & pupil isolation): second distinct press while first is open gets slot_taken, same tap is idempotent, only 1 report created", async () => {
  const b = await openHouse();
  b.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = ROW_OK;
  b.world.rows[`${PUPILS.mira.lms}|${TODAY}`] = { ...ROW_OK, progress: "- Mira unique progress" };

  const v = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A" });
  const first = await b.send(v, "att-sr-dp-01");
  const replay = await b.send(v, "att-sr-dp-01");
  const second = await b.send(v, "att-sr-dp-02");

  expect(first).toMatchObject({ is: "kept", again: false });
  expect(replay).toMatchObject({ is: "kept", again: true });
  expect(second).toMatchObject({ is: "question", code: "slot_taken" });

  await b.live(20);
  expect(b.ran("studyreport save")).toBe(1);
  // Vega's report on LMS must NOT contain Mira's text.
  expect(b.world.reports[`${PUPILS.vega.lms}|${TODAY}`]?.["progress_class"]).not.toContain("Mira unique progress");
});

test("R8+contract R14 & R15 (line breaks mid-send & store restore): dead call becomes uncertain and reconciles without duplicate send; restored queued report never auto-sends", async () => {
  const b = await openHouse();
  b.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = ROW_OK;
  b.world.rows[`${PUPILS.mira.lms}|${TODAY}`] = ROW_OK;

  // Case A: line dies AFTER studyreport.save succeeded on LMS -> becomes uncertain -> reconcile finds it -> confirmed, 0 second calls!
  const vegaView = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A" });
  expect(await b.send(vegaView, "att-sr-cut-01")).toMatchObject({ is: "kept" });
  b.mode = "studyreport save=die";
  await b.live(10, () => b.effect("att-sr-cut-01").state === "uncertain");
  expect(b.effect("att-sr-cut-01").state).toBe("uncertain");
  b.mode = "ok";
  await b.live(120, () => b.effect("att-sr-cut-01").state === "confirmed");
  expect(b.effect("att-sr-cut-01").state).toBe("confirmed");
  expect(b.ran("studyreport save")).toBe(1);

  // Case B: store restore while Mira's report is queued -> held -> proven absent -> refused (restored), 0 saves!
  const miraView = await b.view("study_report", { student: PUPILS.mira.key, day: TODAY }, { total: "B" });
  expect(await b.send(miraView, "att-sr-cut-02")).toMatchObject({ is: "kept" });
  const dumpPoint = b.dump();
  // Press something after dump so wasRestored detects lost press.
  expect(await b.press({ do: "keep_note", tap: "att-sr-cut-03", kind: "thought", way: "typed", text: "after dump" })).toMatchObject({ is: "kept" });
  b.restore(dumpPoint);
  await b.live(60);
  expect(b.effect("att-sr-cut-02").state).toBe("refused");
  expect(b.effect("att-sr-cut-02").reason).toBe("restored");
  expect(b.world.reports[`${PUPILS.mira.lms}|${TODAY}`]).toBeUndefined();
});

test("R10+R12+contract R24 & R59 (no offline & yesterday's unfinished record survives midnight): approve_text cannot wait offline, and yesterday's saved record without report hangs in sql_unfinished", async () => {
  expect(OFFLINE.has("approve_text")).toBe(false);

  const b = await openHouse();
  const yesterday = "2027-01-10";
  b.world.rows[`${PUPILS.vega.lms}|${yesterday}`] = ROW_OK;

  // Put a saved (on_lms) record for Vega on yesterday (2027-01-10) with no StudyReport.
  const recKey = recordKey(PUPILS.vega.key, yesterday);
  expect(
    await b.press(
      {
        do: "write_record",
        tap: "att-sr-yest-00",
        student: PUPILS.vega.key,
        day: yesterday,
        text: { progress: "- Yesterday progress", homework: "", lesson_memo: "", attendance: "Y" },
      },
      [`lesson_record:${recKey}`],
    ),
  ).toMatchObject({ is: "kept" });
  const res = b.store.m.batch(
    {
      request_id: "att-sr-yest-01",
      actions: [
        {
          request_id: "1",
          action_type: "settle_record",
          parameters: {
            this: storeRef("lesson_record", recKey),
            state: "on_lms",
          },
        },
      ],
    },
    "2027-01-10T10:00:00Z",
  );
  expect(res.ok).toBe(true);

  // Today (2027-01-11), sql_unfinished with since <= yesterday MUST surface Vega's missing report from yesterday!
  const unfinished = b.store.m.fn("sql_unfinished", { students: [PUPILS.vega.key], since: "2027-01-01" }) as { what: string; student: string; day: string }[];
  expect(unfinished.some((u) => u.what === "report" && u.student === PUPILS.vega.key && u.day === yesterday)).toBe(true);

  // And creating yesterday's report does NOT collide with today's slot (R11: StudyReport slot includes day).
  b.world.rows[`${PUPILS.vega.lms}|${TODAY}`] = ROW_OK;
  const yView = await b.view("study_report", { student: PUPILS.vega.key, day: yesterday }, { total: "A" });
  const tView = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "B" });
  expect(await b.send(yView, "att-sr-yest-02")).toMatchObject({ is: "kept" });
  expect(await b.send(tView, "att-sr-yest-03")).toMatchObject({ is: "kept" });

  // R54+R67: Korean content exceeding 40,000 bytes stops draft and press with content_too_long!
  const hugeKorean = "가".repeat(14_000); // 42,000 UTF-8 bytes
  b.world.rows[`${PUPILS.mira.lms}|${TODAY}`] = { ...ROW_OK, progress: hugeKorean };
  const bigView = await b.view("study_report", { student: PUPILS.mira.key, day: TODAY }, { total: "A" });
  expect(bigView.view.presses[0]?.off).toBe("content_too_long");
  if (bigView.press) {
    expect(await b.send(bigView, "att-sr-yest-04")).toMatchObject({ is: "refused", code: "content_too_long" });
  }
});

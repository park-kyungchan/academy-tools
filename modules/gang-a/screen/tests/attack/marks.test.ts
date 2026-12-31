/**
 * Attack d — marks (R35, R81 to R83, R85).
 * Ten real-lesson harm scenarios over the real Service + Jobs + Runner + MemoryStore + fake edu-ops.
 */
import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { EXAM, itemKey, PUPILS, SEED_TIME, SITTINGS, TODAY } from "../../../contract/invented/class.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { answerKey, paperKey, recordKey, storeRef as ref } from "../../../contract/keys.ts";
import { Both, JUDGED, SAID } from "../../../runner/tests/both.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

const houses: Both[] = [];

afterEach(async () => {
  for (const h of houses.splice(0)) await h.close();
  sweep();
});

async function openHouse(): Promise<Both> {
  const b = new Both();
  houses.push(b);
  return await b.open();
}

async function makeClinicPaper(b: Both, tap: string, student: string, items: string[], firstNo?: number): Promise<string> {
  const chosen = await b.press({
    do: "choose_clinic",
    tap,
    decided: JUDGED,
    student,
    kind: "similar_items",
    occasion: "book_or_lesson",
    title: `Clinic ${tap}`,
    sources: [],
    section: "ZZ01|12|1",
    items,
    types: [],
    dropped: [],
    on: TODAY,
  });
  if (chosen.is !== "kept") throw new Error(`choose_clinic failed: ${JSON.stringify(chosen)}`);
  const pKey = paperKey(tap);
  const r = b.store.write({
    request_id: `print-${tap}`,
    actions: [{
      request_id: "1",
      action_type: "move_paper",
      parameters: {
        this: ref("paper", pKey),
        state: "printed",
        ...(firstNo !== undefined ? { first_no: firstNo } : {}),
      },
    }],
  }, b.utc);
  if (!r.ok) throw new Error(`move_paper failed: ${r.code} ${r.failed.join(" ")}`);
  return pKey;
}

async function prepareSeededExam(b: Both, prefix: string): Promise<void> {
  // Seeded EXAM leaves slot 3 without purpose intentionally; fill slot 3 then choose items & mark printed.
  expect(await b.press({
    do: "set_exam_slot",
    tap: `${prefix}-slot3`,
    paper: EXAM,
    number: 3,
    candidates: [itemKey(23), itemKey(26)],
    item: itemKey(23),
    meant_to_catch: "Sign error on linear equation",
    expected_percent: 65,
  }, [`paper:${EXAM}`, `exam_slot:${EXAM}|3`])).toMatchObject({ is: "kept" });

  expect(await b.press({
    do: "choose_exam_items",
    tap: `${prefix}-chose`,
    decided: JUDGED,
    paper: EXAM,
    items: [itemKey(21), itemKey(22), itemKey(23)],
  }, [`paper:${EXAM}`])).toMatchObject({ is: "kept" });

  const r = b.store.write({
    request_id: `${prefix}-prt`,
    actions: [{ request_id: "1", action_type: "move_paper", parameters: { this: ref("paper", EXAM), state: "printed" } }],
  }, b.utc);
  expect(r.ok).toBe(true);
}

test("R35 R90 multi-paper sheet splits wrong numbers by first_no onto exact paper and local number without shifting", async () => {
  const b = await openHouse();
  const p1 = await makeClinicPaper(b, "atk-m1-p1-0001", PUPILS.mira.key, [11, 12, 13, 14, 15].map(itemKey), 1);
  const p2 = await makeClinicPaper(b, "atk-m1-p2-0002", PUPILS.mira.key, [16, 17, 18, 19].map(itemKey), 6);
  const p3 = await makeClinicPaper(b, "atk-m1-p3-0003", PUPILS.mira.key, [20, 21, 22, 23, 24, 25].map(itemKey), 10);

  const res = await b.press({
    do: "mark_paper",
    tap: "atk-m1-mark-0001",
    papers: [p1, p2, p3],
    on: TODAY,
    items_total: 15,
    wrong: [
      { number: 3, item: itemKey(13), blank: false },
      { number: 7, item: itemKey(17), blank: true },
      { number: 14, item: itemKey(24), blank: false },
    ],
  }, [`paper:${p1}`, `paper:${p2}`, `paper:${p3}`]);
  expect(res).toMatchObject({ is: "kept" });

  for (const [paper, expectedTotal, expectedLocal, expectedResult] of [
    [p1, 5, 3, "wrong"],
    [p2, 4, 2, "blank"],
    [p3, 6, 5, "wrong"],
  ] as const) {
    expect(b.store.m.get("paper", paper)?.props["state"]).toBe("marked");
    const sittings = b.store.m.fn("sql_sittings_of_paper", { paper, student: PUPILS.mira.key }) as { key: string }[];
    expect(sittings).toHaveLength(1);
    const sit = b.store.m.get("sitting", sittings[0]!.key)!;
    expect(sit.props["items_total"]).toBe(expectedTotal);
    expect(sit.props["items_wrong"]).toBe(1);
    const ans = b.store.m.fn("sql_answers_of_sitting", { sitting: sittings[0]!.key }) as { number: number; result: string }[];
    expect(ans).toHaveLength(1);
    expect([ans[0]!.number, ans[0]!.result]).toEqual([expectedLocal, expectedResult]);
  }
});

test("R35 R42 correcting a marked paper requires a reason, keeps one sitting, sets removed wrong to right and new wrong to open", async () => {
  const b = await openHouse();
  const p = await makeClinicPaper(b, "atk-m2-p1-0001", PUPILS.mira.key, [11, 12, 13, 14, 15, 16, 17, 18].map(itemKey), 1);

  expect(await b.press({
    do: "mark_paper",
    tap: "atk-m2-mark-0001",
    papers: [p],
    on: TODAY,
    items_total: 8,
    wrong: [
      { number: 2, item: itemKey(12), blank: false },
      { number: 5, item: itemKey(15), blank: false },
    ],
  }, [`paper:${p}`])).toMatchObject({ is: "kept" });

  const sittings = b.store.m.fn("sql_sittings_of_paper", { paper: p, student: PUPILS.mira.key }) as { key: string }[];
  expect(sittings).toHaveLength(1);
  const sitKey = sittings[0]!.key;

  expect(await b.press({
    do: "mark_paper",
    tap: "atk-m2-corr-nore",
    papers: [p],
    on: TODAY,
    items_total: 8,
    wrong: [
      { number: 2, item: itemKey(12), blank: false },
      { number: 7, item: itemKey(17), blank: false },
    ],
  }, [`paper:${p}`, `sitting:${sitKey}`, `attempt_item:${answerKey(sitKey, 5)}`])).toMatchObject({ is: "refused", code: "marked_already" });

  expect(await b.press({
    do: "mark_paper",
    tap: "atk-m2-corr-ok01",
    papers: [p],
    on: TODAY,
    items_total: 8,
    wrong: [
      { number: 2, item: itemKey(12), blank: false },
      { number: 7, item: itemKey(17), blank: false },
    ],
    correction: "typo",
  }, [`paper:${p}`, `sitting:${sitKey}`, `attempt_item:${answerKey(sitKey, 5)}`])).toMatchObject({ is: "kept" });

  const sittingsAfter = b.store.m.fn("sql_sittings_of_paper", { paper: p, student: PUPILS.mira.key }) as { key: string }[];
  expect(sittingsAfter).toHaveLength(1);
  expect(b.store.m.get("sitting", sitKey)?.props["items_wrong"]).toBe(2);
  expect(b.store.m.get("attempt_item", answerKey(sitKey, 5))?.props["result"]).toBe("right");
  expect(b.store.m.get("attempt_item", answerKey(sitKey, 7))?.props["result"]).toBe("wrong");
  expect(b.store.m.get("attempt_item", answerKey(sitKey, 7))?.props["state"]).toBe("open");
});

test("R82 R42 marking LMS written answers refuses incomplete marking, updates items_wrong, and requires final_points on correction", async () => {
  const b = await openHouse();
  const sit = SITTINGS.rigel;
  const a7 = answerKey(sit, 7);
  const a8 = answerKey(sit, 8);
  b.store.write({
    request_id: "atk-m3-add-a8",
    actions: [{
      request_id: "1",
      action_type: "read_answer",
      parameters: {
        this: ref("attempt_item", a8),
        student: ref("student", PUPILS.rigel.key),
        sitting: ref("sitting", sit),
        item: ref("item", itemKey(7)),
        section: ref("book_unit", "ZZ01|12|1"),
        number: 8,
        label: "8",
        result: "unread",
        try_state: "first",
        help: "alone",
        grading: "ungraded",
        opened_on: "2027-01-06",
      },
    }],
  }, b.utc);

  expect(await b.press({
    do: "mark_answers",
    tap: "atk-m3-partial-1",
    sitting: sit,
    answers: [{ attempt_item: a7, result: "wrong" }],
    final_points: "80",
  }, [`sitting:${sit}`, `attempt_item:${a7}`])).toMatchObject({ is: "refused", code: "answers_unmarked" });

  expect(await b.press({
    do: "mark_answers",
    tap: "atk-m3-all-0001",
    sitting: sit,
    answers: [
      { attempt_item: a7, result: "wrong" },
      { attempt_item: a8, result: "right" },
    ],
    final_points: "85",
  }, [`sitting:${sit}`, `attempt_item:${a7}`, `attempt_item:${a8}`])).toMatchObject({ is: "kept" });

  expect(b.store.m.get("sitting", sit)?.props["grading"]).toBe("graded");
  expect(b.store.m.get("sitting", sit)?.props["items_wrong"]).toBe(2);
  expect(b.store.m.get("sitting", sit)?.props["final_points"]).toBe("85");

  expect(await b.press({
    do: "mark_answers",
    tap: "atk-m3-nopts-01",
    sitting: sit,
    answers: [{ attempt_item: a7, result: "right" }],
    correction: "changed_mind",
  }, [`sitting:${sit}`, `attempt_item:${a7}`])).toMatchObject({ is: "refused", code: "points_missing" });

  expect(await b.press({
    do: "mark_answers",
    tap: "atk-m3-corr-ok1",
    sitting: sit,
    answers: [{ attempt_item: a7, result: "right" }],
    final_points: "95",
    correction: "changed_mind",
  }, [`sitting:${sit}`, `attempt_item:${a7}`])).toMatchObject({ is: "kept" });

  expect(b.store.m.get("sitting", sit)?.props["items_wrong"]).toBe(1);
  expect(b.store.m.get("sitting", sit)?.props["final_points"]).toBe("95");
});

test("R82 R48 marking a written answer wrong reopens open work even in a done section and unblocks StudyReport from score_not_marked", async () => {
  const b = await openHouse();
  // First put Vega's daily_record on the LMS so StudyReport is past record_not_on_lms.
  expect(await b.press({ do: "write_record", tap: "atk-m4-wrec-001", student: PUPILS.vega.key, day: TODAY, text: { progress: "- Prime factors", homework: "- Step 2", lesson_memo: "- Focused", attendance: "Y" } }, [`lesson_record:${recordKey(PUPILS.vega.key, TODAY)}`])).toMatchObject({ is: "kept" });
  // As the page does it: what the draft filled in is kept before the approval (contract/tests/fill.ts).
  const recDraft = await b.record({ student: PUPILS.vega.key, day: TODAY }, "atk-m4-rec-001");
  expect(await b.send(recDraft, "atk-m4-srec-001", { decided: SAID })).toMatchObject({ is: "kept" });
  await b.live(10, () => b.effect("atk-m4-srec-001").state === "confirmed");
  // Said here, or a record that did not get through in time looks like a fault of the marks below.
  expect(b.end("atk-m4-srec-001")[0]).toBe("confirmed");

  const sit = "lms:993000000001";
  const a1 = answerKey(sit, 1);
  b.store.write({
    request_id: "atk-m4-vega-ungr",
    actions: [
      {
        request_id: "1",
        action_type: "read_sitting",
        parameters: {
          this: ref("sitting", sit),
          student: ref("student", PUPILS.vega.key),
          label: "Written check",
          kind: "daily_test",
          section: ref("book_unit", "ZZ01|11|1"),
          date_state: "known",
          taken_on: TODAY,
          read_at: SEED_TIME,
          try_state: "first",
          items_total: 5,
          items_wrong: 0,
          lms_points: "100",
          grading: "ungraded",
        },
      },
      {
        request_id: "2",
        action_type: "read_answer",
        parameters: {
          this: ref("attempt_item", a1),
          student: ref("student", PUPILS.vega.key),
          sitting: ref("sitting", sit),
          item: ref("item", itemKey(7)),
          section: ref("book_unit", "ZZ01|11|1"),
          number: 1,
          label: "1",
          result: "unread",
          try_state: "first",
          help: "alone",
          grading: "ungraded",
          opened_on: TODAY,
        },
      },
    ],
  }, b.utc);

  // The service hears by its beat that the record got through; until then it shows the LMS as it read it for the draft.
  await b.until("the record is on the LMS for the report as well", async () => (await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A" })).view.presses.every((p) => p.off !== "record_not_on_lms"));
  const srBefore = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A" });
  expect(srBefore.view.presses.map((p) => p.off)).toContain("score_not_marked");

  expect(await b.press({
    do: "mark_answers",
    tap: "atk-m4-mark-wr1",
    sitting: sit,
    answers: [{ attempt_item: a1, result: "wrong" }],
    final_points: "80",
  }, [`sitting:${sit}`, `attempt_item:${a1}`])).toMatchObject({ is: "kept" });

  expect(b.store.m.get("attempt_item", a1)?.props["state"]).toBe("open");
  expect(b.store.m.get("sitting", sit)?.props["grading"]).toBe("graded");

  const srAfter = await b.view("study_report", { student: PUPILS.vega.key, day: TODAY }, { total: "A" });
  expect(srAfter.view.presses.some((p) => p.off === "score_not_marked")).toBe(false);
});

test("R81 R61 Answers table is screen_only and never leaks planted answer into store, files, work log, or service cache", async () => {
  const b = await openHouse();
  const p = await makeClinicPaper(b, "atk-m5-p1-0001", PUPILS.mira.key, [itemKey(1), itemKey(2)], 1);
  const SECRET = "SECRET-ANS-99417";
  let itemCalls = 0;

  b.instead = (argv) => {
    if (argv[0] === "items") {
      itemCalls++;
      return {
        exit: 0,
        stdout: JSON.stringify({
          ok: true,
          status: "ok",
          command: "items",
          data: {
            answers: [{ label: itemKey(1), lectureKey: itemKey(1), answerLiteral: SECRET }],
            notFoundLabels: [itemKey(2)],
            totalCount: 1,
          },
        }),
      };
    }
    return null;
  };

  const v1 = await b.view("marks", { student: PUPILS.mira.key, day: TODAY, paper: p }, { answers_for: p });
  expect(v1.screen_only).toBe(true);
  expect(JSON.stringify({ view: v1.view, content: v1.content })).toContain(SECRET);
  const entries = (v1.content as { answers_table: { entries: { number: number; answer: string | null; status: string }[] } }).answers_table.entries;
  expect(entries).toEqual([
    { number: 1, answer: SECRET, status: "found" },
    { number: 2, answer: null, status: "missing" },
  ]);

  await b.view("marks", { student: PUPILS.mira.key, day: TODAY, paper: p }, { answers_for: p });
  expect(itemCalls).toBeGreaterThanOrEqual(2);

  for (const type of ["sitting", "attempt_item", "paper", "field_note", "lesson_record", "effect"]) {
    for (const k of b.store.m.keys(type)) {
      expect(JSON.stringify(b.store.m.get(type, k))).not.toContain(SECRET);
    }
  }
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const full = join(dir, f);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
  for (const f of walk(b.root)) {
    if (statSync(f).isFile()) expect(readFileSync(f, "utf8")).not.toContain(SECRET);
  }
});

test("R83 exam stays open until ALL pupils are marked or absent, gathers common unsolved by type, and taking back last absence reopens exam", async () => {
  const b = await openHouse();
  await prepareSeededExam(b, "atk-m6");

  // 1. Mark Vega -> exam stays open (printed).
  expect(await b.press({
    do: "mark_paper",
    tap: "atk-m6-vega-001",
    papers: [EXAM],
    student: PUPILS.vega.key,
    on: TODAY,
    items_total: 3,
    wrong: [
      { number: 1, item: itemKey(21), blank: false, unsolved: true },
      { number: 2, item: itemKey(22), blank: false, unsolved: true },
    ],
  }, [`paper:${EXAM}`])).toMatchObject({ is: "kept" });
  expect(b.store.m.get("paper", EXAM)?.props["state"]).not.toBe("marked");

  // 2. Mark Rigel -> still Mira left -> exam stays open.
  expect(await b.press({
    do: "mark_paper",
    tap: "atk-m6-rigel-01",
    papers: [EXAM],
    student: PUPILS.rigel.key,
    on: TODAY,
    items_total: 3,
    wrong: [{ number: 2, item: itemKey(22), blank: false, unsolved: true }],
  }, [`paper:${EXAM}`])).toMatchObject({ is: "kept" });
  expect(b.store.m.get("paper", EXAM)?.props["state"]).not.toBe("marked");

  // 3. Mira marked "Did not sit it" -> last pupil done -> exam becomes marked.
  expect(await b.press({
    do: "leave_out",
    tap: "atk-m6-mira-abs",
    what: "exam_marks",
    object: `${EXAM}|${PUPILS.mira.key}`,
    student: PUPILS.mira.key,
    on: TODAY,
    in_force: true,
  }, [`paper:${EXAM}`, `left_out:exam_marks|${EXAM}|${PUPILS.mira.key}`])).toMatchObject({ is: "kept" });
  expect(b.store.m.get("paper", EXAM)?.props["state"]).toBe("marked");

  const marks = b.store.m.fn("sql_exam_marks", { paper: EXAM }) as { student: string; number: number; unsolved: number }[];
  expect(marks.filter((m) => m.number === 2 && m.unsolved === 1).map((m) => m.student).sort())
    .toEqual([PUPILS.vega.key, PUPILS.rigel.key].sort());
  expect(marks.some((m) => m.student === PUPILS.mira.key)).toBe(false);

  // 4. Teacher realizes Mira DID sit the exam after all and takes back her absence (in_force: false) -> exam must reopen in sql_exams_open!
  expect(await b.press({
    do: "leave_out",
    tap: "atk-m6-mira-bak",
    what: "exam_marks",
    object: `${EXAM}|${PUPILS.mira.key}`,
    student: PUPILS.mira.key,
    on: TODAY,
    in_force: false,
  }, [`left_out:exam_marks|${EXAM}|${PUPILS.mira.key}`])).toMatchObject({ is: "kept" });

  const openExams = b.store.m.fn("sql_exams_open", {}) as { key: string }[];
  expect(openExams.some((e) => e.key === EXAM)).toBe(true);
});

test("R35 marking a blind paper (unknown items) and 'All right' succeed, while marking a waived paper must be refused", async () => {
  const b = await openHouse();
  // Blind paper (LMS picked by type, items: [])
  expect(await b.press({
    do: "choose_clinic",
    tap: "atk-m7-unk-0001",
    decided: JUDGED,
    student: PUPILS.mira.key,
    kind: "similar_items",
    occasion: "book_or_lesson",
    title: "LMS picked clinic",
    sources: [],
    section: "ZZ01|12|1",
    items: [],
    types: ["900000003001"],
    per_type: 2,
    dropped: [],
    on: TODAY,
  })).toMatchObject({ is: "kept" });
  const pUnknown = paperKey("atk-m7-unk-0001");
  b.store.write({
    request_id: "atk-m7-unk-prt",
    actions: [{ request_id: "1", action_type: "move_paper", parameters: { this: ref("paper", pUnknown), state: "printed", clinic_attempt: "att-999" } }],
  }, b.utc);

  expect(await b.press({
    do: "mark_paper",
    tap: "atk-m7-mark-unk",
    papers: [pUnknown],
    on: TODAY,
    items_total: 6,
    wrong: [
      { number: 2, blank: false },
      { number: 4, blank: true },
    ],
  }, [`paper:${pUnknown}`])).toMatchObject({ is: "kept" });

  const sitUnk = (b.store.m.fn("sql_sittings_of_paper", { paper: pUnknown, student: PUPILS.mira.key }) as { key: string }[])[0]!.key;
  expect(b.store.m.get("attempt_item", answerKey(sitUnk, 2))?.props["item"]).toBeUndefined();
  expect(b.store.m.get("attempt_item", answerKey(sitUnk, 4))?.props["result"]).toBe("blank");

  // All right (wrong: [])
  const pAllRight = await makeClinicPaper(b, "atk-m7-allr-001", PUPILS.vega.key, [itemKey(11), itemKey(12), itemKey(13)], 1);
  expect(await b.press({
    do: "mark_paper",
    tap: "atk-m7-mark-ok1",
    papers: [pAllRight],
    on: TODAY,
    items_total: 3,
    wrong: [],
  }, [`paper:${pAllRight}`])).toMatchObject({ is: "kept" });
  expect(b.store.m.get("paper", pAllRight)?.props["state"]).toBe("marked");

  // Waived paper ("Will not be done") must NOT accept mark_paper!
  const pWaived = await makeClinicPaper(b, "atk-m7-waiv-001", PUPILS.vega.key, [itemKey(14), itemKey(15)], 1);
  expect(await b.press({
    do: "leave_out",
    tap: "atk-m7-waive-01",
    what: "paper",
    object: pWaived,
    student: PUPILS.vega.key,
    on: TODAY,
    in_force: true,
  }, [`paper:${pWaived}`, `left_out:paper|${pWaived}`])).toMatchObject({ is: "kept" });
  expect(b.store.m.get("paper", pWaived)?.props["state"]).toBe("waived");

  const markWaived = await b.press({
    do: "mark_paper",
    tap: "atk-m7-mark-wav",
    papers: [pWaived],
    on: TODAY,
    items_total: 2,
    wrong: [{ number: 1, item: itemKey(14), blank: false }],
  }, [`paper:${pWaived}`]);
  expect(markWaived.is).toBe("refused");
});

test("R35 R23 concurrent marking from phone vs stale PC returns a question instead of overwriting, and same tap is idempotent", async () => {
  const b = await openHouse();
  const p = await makeClinicPaper(b, "atk-m8-p1-0001", PUPILS.mira.key, [itemKey(11), itemKey(12), itemKey(13), itemKey(14)], 1);
  const oldRev = b.revision(`paper:${p}`);

  const phonePress = {
    do: "mark_paper",
    tap: "atk-m8-phone-01",
    device: "phone",
    saw: { [`paper:${p}`]: oldRev },
    papers: [p],
    on: TODAY,
    items_total: 4,
    wrong: [{ number: 1, item: itemKey(11), blank: false }],
  };
  const [r1, r2] = await Promise.all([b.press(phonePress), b.press(phonePress)]);
  expect([r1.is, r2.is]).toEqual(["kept", "kept"]);
  expect(b.store.m.fn("sql_sittings_of_paper", { paper: p, student: PUPILS.mira.key })).toHaveLength(1);

  const stalePc = await b.press({
    do: "mark_paper",
    tap: "atk-m8-pc-stale",
    device: "pc",
    saw: { [`paper:${p}`]: oldRev },
    papers: [p],
    on: TODAY,
    items_total: 4,
    wrong: [{ number: 3, item: itemKey(13), blank: false }],
  });
  expect(stalePc.is).toBe("question");

  const sitKey = (b.store.m.fn("sql_sittings_of_paper", { paper: p, student: PUPILS.mira.key }) as { key: string }[])[0]!.key;
  const answers = b.store.m.fn("sql_answers_of_sitting", { sitting: sitKey }) as { number: number; result: string }[];
  expect(answers.map((a) => [a.number, a.result])).toEqual([[1, "wrong"]]);
});

test("R35 R86 DailyTest marked on paper then entered on LMS by pupil prefills teacher marks on R82 pad and counts once", async () => {
  const b = await openHouse();
  expect(await b.press({
    do: "take_test",
    tap: "atk-m9-dt-00001",
    student: PUPILS.vega.key,
    unit: "ZZ01|12|1",
    level: "basic",
    number: "940000001111",
    title: "Common divisors DailyTest basic",
    on: TODAY,
  })).toMatchObject({ is: "kept" });
  const dtPaper = paperKey("atk-m9-dt-00001");
  b.store.write({
    request_id: "atk-m9-dt-print",
    actions: [{ request_id: "1", action_type: "move_paper", parameters: { this: ref("paper", dtPaper), state: "printed" } }],
  }, b.utc);
  // The service reads the items of a printed DailyTest behind him (R79); only a press in that very moment is asked (contract/tests/k16.test.ts).
  for (let i = 0; i < 100 && !((b.store.m.get("paper", dtPaper)?.props["items"] as unknown[] | undefined) ?? []).length; i++) await Bun.sleep(20);

  expect(await b.press({
    do: "mark_paper",
    tap: "atk-m9-mark-ppr",
    papers: [dtPaper],
    on: TODAY,
    items_total: 5,
    wrong: [{ number: 2, blank: false }],
  }, [`paper:${dtPaper}`])).toMatchObject({ is: "kept" });

  const lmsSit = "lms:994000001111";
  b.store.write({
    request_id: "atk-m9-lms-dt",
    actions: [
      {
        request_id: "1",
        action_type: "read_sitting",
        parameters: {
          this: ref("sitting", lmsSit),
          student: ref("student", PUPILS.vega.key),
          label: "Common divisors DailyTest basic",
          kind: "daily_test",
          section: ref("book_unit", "ZZ01|12|1"),
          date_state: "known",
          taken_on: TODAY,
          read_at: b.utc,
          try_state: "first",
          items_total: 5,
          items_wrong: 0,
          lms_points: "100",
          lms_paper_no: "940000001111",
          grading: "ungraded",
        },
      },
      {
        request_id: "2",
        action_type: "read_answer",
        parameters: {
          this: ref("attempt_item", answerKey(lmsSit, 2)),
          student: ref("student", PUPILS.vega.key),
          sitting: ref("sitting", lmsSit),
          section: ref("book_unit", "ZZ01|12|1"),
          number: 2,
          label: "2",
          result: "unread",
          try_state: "first",
          help: "alone",
          grading: "ungraded",
          opened_on: TODAY,
        },
      },
    ],
  }, b.utc);

  const v = await b.view("marks", { student: PUPILS.vega.key, day: TODAY, sitting: lmsSit });
  expect(v.code).toBeUndefined();
  const written = (v.content as { written: { prefilled_from_paper: boolean; answers: { number: number; choice: string | null }[] } }).written;
  expect(written.prefilled_from_paper).toBe(true);
  expect(written.answers.find((a) => a.number === 2)?.choice).toBe("wrong");
});

test("R35 R83 R7 midnight in Seoul (15:30 UTC) places mark in Seoul day, and rejects out-of-range wrong number or non-exam pupil", async () => {
  const b = await openHouse();
  b.now = Date.parse("2027-01-11T15:30:00Z");

  const p = await makeClinicPaper(b, "atk-m10-p1-0001", PUPILS.mira.key, [itemKey(1), itemKey(2), itemKey(3)], 1);

  const badNum = await b.press({
    do: "mark_paper",
    tap: "atk-m10-badnum1",
    papers: [p],
    on: "2027-01-12",
    items_total: 3,
    wrong: [{ number: 9, blank: false }],
  }, [`paper:${p}`]);
  expect(badNum.is).toBe("refused");

  expect(await b.press({
    do: "mark_paper",
    tap: "atk-m10-mid-ok1",
    papers: [p],
    on: "2027-01-12",
    items_total: 3,
    wrong: [{ number: 2, item: itemKey(2), blank: false }],
  }, [`paper:${p}`])).toMatchObject({ is: "kept" });

  const marked11 = b.store.m.fn("sql_papers_marked_on", { students: [PUPILS.mira.key], day: "2027-01-11" }) as { paper: string }[];
  const marked12 = b.store.m.fn("sql_papers_marked_on", { students: [PUPILS.mira.key], day: "2027-01-12" }) as { paper: string }[];
  expect(marked11.some((r) => r.paper === p)).toBe(false);
  expect(marked12.some((r) => r.paper === p)).toBe(true);

  await prepareSeededExam(b, "atk-m10");
  const wrongPupil = await b.press({
    do: "mark_paper",
    tap: "atk-m10-ex-alt1",
    papers: [EXAM],
    student: PUPILS.altair.key,
    on: "2027-01-12",
    items_total: 3,
    wrong: [{ number: 1, item: itemKey(21), blank: false }],
  }, [`paper:${EXAM}`]);
  expect(wrongPupil.is).toBe("refused");
});

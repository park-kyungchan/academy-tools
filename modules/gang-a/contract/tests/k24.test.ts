import { expect, test } from "bun:test";
import { follows } from "../effect/trace.ts";
import { PUPILS, SEED_TIME, TEACHER, TODAY } from "../invented/class.ts";
import dailyRecord, { composeRecord, dueNoticesOf } from "../job/kinds/daily-record.ts";
import { effectKey, recordKey, reminderKey, storeRef as ref } from "../keys.ts";
import type { PressContext } from "../messages/context.ts";
import { press, type Press } from "../messages/press.ts";
import { addDays } from "../rules.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { answerTo, fromPress } from "../store/from-press.ts";
import type { MemoryStore } from "../store/memory.ts";

const VEGA = PUPILS.vega.key;
const MIRA = PUPILS.mira.key;

function send(store: MemoryStore, raw: Record<string, unknown>, now = SEED_TIME) {
  const p = press.parse({ tap: "t-k24-1", at: now, device: "pc", saw: {}, ...raw }) as Press;
  const ctx: PressContext = {
    teacher: TEACHER,
    now,
    find: (t, k) => store.get(t, k),
    was: (t, k, r) => store.was(t, k, r),
    ask: (fn, args) => store.fn(fn, args),
    ruleOf: () => { throw new Error("unused"); },
    shown: () => null,
    there: () => null,
    draft: () => null,
  };
  const made = fromPress(p, ctx);
  if (!made.ok) return answerTo(p.tap, made, 1);
  return answerTo(p.tap, store.batch(made.batch, now), 1);
}

test("K24-1a class parent_notice without pupil is kept with due (today allowed) and until_on (default 14 days), and sql_reminders_due stays within bounds", () => {
  const store = memoryStore();
  // With explicit until_on
  const r1 = send(store, { tap: "t-k24-cls-1", do: "remind", text: "1/20 휴원합니다.", kind: "parent_notice", due: TODAY, until_on: addDays(TODAY, 5) });
  expect(r1.is).toBe("kept");
  const k1 = reminderKey("t-k24-cls-1");
  expect(store.get("reminder", k1)?.props).toMatchObject({ kind: "parent_notice", due: TODAY, until_on: addDays(TODAY, 5), status: "open" });

  // Without until_on: defaults to 14 days after due in sql_reminders_due
  const r2 = send(store, { tap: "t-k24-cls-2", do: "remind", text: "월말평가 안내", kind: "parent_notice", due: TODAY });
  expect(r2.is).toBe("kept");
  const k2 = reminderKey("t-k24-cls-2");

  // until_on before due is refused
  const bad = send(store, { tap: "t-k24-cls-bad", do: "remind", text: "Bad dates", kind: "parent_notice", due: addDays(TODAY, 5), until_on: TODAY });
  expect(bad).toMatchObject({ is: "refused", code: "until_before_due" });

  const dueKeys = (day: string) => (store.fn("sql_reminders_due", { students: [VEGA], day }) as { key: string }[]).map((x) => x.key);
  // Before due: neither
  expect(dueKeys(addDays(TODAY, -1))).not.toContain(k1);
  expect(dueKeys(addDays(TODAY, -1))).not.toContain(k2);
  // On due (today allowed): both
  expect(dueKeys(TODAY)).toContain(k1);
  expect(dueKeys(TODAY)).toContain(k2);
  // On explicit until_on (+5): both
  expect(dueKeys(addDays(TODAY, 5))).toContain(k1);
  expect(dueKeys(addDays(TODAY, 5))).toContain(k2);
  // After explicit until_on (+6): k1 gone, k2 stays
  expect(dueKeys(addDays(TODAY, 6))).not.toContain(k1);
  expect(dueKeys(addDays(TODAY, 6))).toContain(k2);
  // On default 14th day (+14): k2 stays
  expect(dueKeys(addDays(TODAY, 14))).toContain(k2);
  // On +15: k2 gone
  expect(dueKeys(addDays(TODAY, 15))).not.toContain(k2);
});

test("K24-1b class notice stands pale for every pupil, readback never closes it for others, already-told pupil skips it, and mending keeps old saved words", () => {
  const store = memoryStore();
  expect(send(store, { tap: "t-k24-cls-3", do: "remind", text: "겨울방학 휴원 안내", kind: "parent_notice", due: TODAY, until_on: addDays(TODAY, 10) }).is).toBe("kept");
  const k = reminderKey("t-k24-cls-3");

  // Both Vega and Mira see it pale
  const dueVega = store.fn("sql_reminders_due", { students: [VEGA], day: TODAY }) as never[];
  const dueMira = store.fn("sql_reminders_due", { students: [MIRA], day: TODAY }) as never[];
  expect(composeRecord({ student: VEGA, lms: PUPILS.vega.lms, day: TODAY, first_day: false }, { record: null, decided: [], reminders: dueVega }).notices.map((n) => n.key)).toContain(k);
  expect(composeRecord({ student: MIRA, lms: PUPILS.mira.lms, day: TODAY, first_day: false }, { record: null, decided: [], reminders: dueMira }).notices.map((n) => n.key)).toContain(k);

  // Vega writes & saves today's record telling k
  const recKey = recordKey(VEGA, TODAY);
  expect(store.batch({
    request_id: "k24-save-vega",
    actions: [
      { request_id: "1", action_type: "write_record", parameters: { this: ref("lesson_record", recKey), student: ref("student", VEGA), lesson_on: TODAY, lesson_memo: "- 겨울방학 휴원 안내", own_fields: ["lesson_memo"], told_notices: JSON.stringify({ [k]: ["- 겨울방학 휴원 안내"] }), version: 1, written_at: SEED_TIME } },
      { request_id: "2", action_type: "approve_record", parameters: { this: ref("lesson_record", recKey) } },
      { request_id: "3", action_type: "settle_record", parameters: { this: ref("lesson_record", recKey), state: "on_lms" } },
    ],
  }, SEED_TIME).ok).toBe(true);

  // Readback of Vega's record never emits tell_notice for a class notice
  const eff = {
    id: effectKey("t-k24-eff"), kind: "daily_record", subject: VEGA, thing: "", day: TODAY, state: "sending",
    revisions: { [`lesson_record:${recKey}`]: store.get("lesson_record", recKey)!.revision, [`reminder:${k}`]: store.get("reminder", k)!.revision },
    sheetsTotal: 0, papers: [],
  } as unknown as Parameters<typeof follows>[0];
  const after = follows(eff, { fields: ["lessonMemo"] }, null, SEED_TIME, (t, key) => store.get(t, key), ref);
  expect(after.some((a) => a.action_type === "tell_notice")).toBe(false);
  expect(store.get("reminder", k)?.props["status"]).toBe("open");

  // On a later day in the window: Vega's earlier saved record already told k -> NOT offered to Vega; still offered to Mira
  const laterDay = addDays(TODAY, 2);
  const vegaPast = store.fn("sql_records_past", { student: VEGA, before_day: laterDay }) as never[];
  const miraPast = store.fn("sql_records_past", { student: MIRA, before_day: laterDay }) as never[];
  const vegaComposed = composeRecord({ student: VEGA, lms: PUPILS.vega.lms, day: laterDay, first_day: false }, { record: null, decided: [], reminders: dueVega, records_past: vegaPast } as never);
  const miraComposed = composeRecord({ student: MIRA, lms: PUPILS.mira.lms, day: laterDay, first_day: false }, { record: null, decided: [], reminders: dueMira, records_past: miraPast } as never);
  expect(vegaComposed.notices.map((n) => n.key)).not.toContain(k);
  expect(dueNoticesOf({ student: VEGA, day: laterDay }, dueVega, vegaPast as never).map((n) => n.id)).not.toContain(k);
  expect(miraComposed.notices.map((n) => n.key)).toContain(k);

  // Mend the class notice text: Mira sees new text, Vega's saved record keeps the old words
  const rev = store.get("reminder", k)!.revision;
  expect(send(store, { tap: "t-k24-mend", do: "remind", reminder: k, text: "겨울방학 휴원 일정 변경 안내", kind: "parent_notice", due: TODAY, until_on: addDays(TODAY, 10), saw: { [`reminder:${k}`]: rev } }).is).toBe("kept");
  expect(store.get("reminder", k)?.props["text"]).toBe("겨울방학 휴원 일정 변경 안내");
  expect(store.get("lesson_record", recKey)?.props["lesson_memo"]).toBe("- 겨울방학 휴원 안내");
  const dueMira2 = store.fn("sql_reminders_due", { students: [MIRA], day: laterDay }) as never[];
  expect(composeRecord({ student: MIRA, lms: PUPILS.mira.lms, day: laterDay, first_day: false }, { record: null, decided: [], reminders: dueMira2, records_past: miraPast } as never).notices.find((n) => n.key === k)?.text).toBe("겨울방학 휴원 일정 변경 안내");

  // "Done" (reminded) closes the class notice
  const rev2 = store.get("reminder", k)!.revision;
  expect(send(store, { tap: "t-k24-done", do: "reminded", reminder: k, saw: { [`reminder:${k}`]: rev2 } }).is).toBe("kept");
  expect(store.get("reminder", k)?.props["status"]).toBe("closed");
  expect(dailyRecord.reads({ student: VEGA, lms: PUPILS.vega.lms, day: TODAY, first_day: false }, "/tmp", {}).find((r) => r.name === "calendar")).toMatchObject({ args: { from_on: TODAY, until_on: addDays(TODAY, 28) } });
});

test("K24-1c calendar days produce pale notices 14 days ahead in his Korean form, respecting particles, overrides, days told already but for the exam, and class notices naming the same day", () => {
  const day = "2026-12-20";
  const cal = [
    // Consecutive closed days: 2026-12-24..26
    { key: "2026-12-24|all", revision: "1", day: "2026-12-24", kind: "closed", label: "방학", student: "" },
    { key: "2026-12-25|all", revision: "1", day: "2026-12-25", kind: "closed", label: "방학", student: "" },
    { key: "2026-12-26|all", revision: "1", day: "2026-12-26", kind: "closed", label: "방학", student: "" },
    // Exam: 2026-12-28 (+8)
    { key: "2026-12-28|all", revision: "1", day: "2026-12-28", kind: "exam", label: "월말평가", student: "" },
    // Extra lesson for Vega only: 2026-12-30 (+10)
    { key: "2026-12-30|vega", revision: "1", day: "2026-12-30", kind: "extra_lesson", label: "", student: VEGA },
    // Too far ahead (+15 = 2027-01-04): must NOT be offered
    { key: "2027-01-04|all", revision: "1", day: "2027-01-04", kind: "closed", label: "점검", student: "" },
  ];
  const vega = composeRecord({ student: VEGA, lms: PUPILS.vega.lms, day, first_day: false }, { record: null, decided: [], calendar: cal } as never);
  expect(vega.notices.map((n) => n.text)).toEqual([
    "목요일(2026-12-24)부터 토요일(2026-12-26)까지 방학으로 휴원합니다.",
    "월요일(2026-12-28)에 월말평가가 진행될 예정입니다.",
    "수요일(2026-12-30) 보강 예정입니다.",
  ]);
  // Mira does NOT get Vega's extra_lesson
  const mira = composeRecord({ student: MIRA, lms: PUPILS.mira.lms, day, first_day: false }, { record: null, decided: [], calendar: cal } as never);
  expect(mira.notices.map((n) => n.text)).toEqual([
    "목요일(2026-12-24)부터 토요일(2026-12-26)까지 방학으로 휴원합니다.",
    "월요일(2026-12-28)에 월말평가가 진행될 예정입니다.",
  ]);

  // Single closed day with various particles & without label
  const single = (label: string) => composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day: "2026-12-25", first_day: false },
    { record: null, decided: [], calendar: [{ key: "2027-01-01|all", revision: "1", day: "2027-01-01", kind: "closed", label, student: "" }] } as never,
  ).notices[0]!.text;
  expect(single("신정")).toBe("금요일(2027-01-01)은 신정으로 휴원합니다.");
  expect(single("휴가")).toBe("금요일(2027-01-01)은 휴가로 휴원합니다.");
  expect(single("설날")).toBe("금요일(2027-01-01)은 설날로 휴원합니다.");
  expect(single("")).toBe("금요일(2027-01-01)은 휴원합니다.");

  // Pupil `as_usual` overrides class `closed`
  const overridden = composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day: "2026-12-25", first_day: false },
    { record: null, decided: [], calendar: [
      { key: "2027-01-01|all", revision: "1", day: "2027-01-01", kind: "closed", label: "신정", student: "" },
      { key: `2027-01-01|${VEGA}`, revision: "1", day: "2027-01-01", kind: "as_usual", label: "", student: VEGA },
    ] } as never,
  );
  expect(overridden.notices).toEqual([]);

  // The exam is offered again until its day: his saved records say it in each of them. A closed day told once is not.
  const alreadyTold = composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day, first_day: false },
    { record: null, decided: [], calendar: cal, records_past: [{ key: `${VEGA}|2026-12-18`, lesson_on: "2026-12-18", progress: "", lesson_memo: "- 월요일(2026-12-28)에 월말평가가 진행될 예정입니다.", told_notices: JSON.stringify({ "cal:exam:2026-12-28": ["- 월요일(2026-12-28)에 월말평가가 진행될 예정입니다."] }) }] } as never,
  );
  expect(alreadyTold.notices.map((n) => n.text)).toContain("월요일(2026-12-28)에 월말평가가 진행될 예정입니다.");
  const closedTold = composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day, first_day: false },
    { record: null, decided: [], calendar: cal, records_past: [{ key: `${VEGA}|2026-12-18`, lesson_on: "2026-12-18", progress: "", lesson_memo: "- 목요일(2026-12-24)부터 토요일(2026-12-26)까지 방학으로 휴원합니다.", told_notices: "{}" }] } as never,
  );
  expect(closedTold.notices.map((n) => n.key)).toEqual(["cal:exam:2026-12-28", "cal:extra_lesson:2026-12-30"]);

  // Not offered beside a class notice naming the same day
  const withClassNotice = composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day, first_day: false },
    { record: null, decided: [], calendar: cal, reminders: [{ key: "r-cls-exam", revision: "1", student: "", text: "2026-12-28 월말평가 준비물 지참", kind: "parent_notice", due: day, lesson_date: day }] } as never,
  );
  expect(withClassNotice.notices.map((n) => n.text)).toContain("2026-12-28 월말평가 준비물 지참");
  expect(withClassNotice.notices.map((n) => n.text)).not.toContain("월요일(2026-12-28)에 월말평가가 진행될 예정입니다.");
});

test("K24-2a lines under way or carried over from LAST saved record stand pale, never by itself, never when today tells that section or test", () => {
  const past = [
    {
      key: `${VEGA}|2027-01-08`,
      lesson_on: "2027-01-08",
      progress: [
        "- 쎈 1-1, 1-1 거듭제곱 완료",
        "- 쎈 1-1, 1-2 소인수분해 진행 중",
        "- 쎈 1-1, 1-3 최대공약수 25쪽까지 진행",
        "- 쎈 1-1, 오답클리닉 8문항 이월",
      ].join("\n"),
      lesson_memo: "",
      told_notices: "{}",
    },
    {
      key: `${VEGA}|2027-01-06`,
      lesson_on: "2027-01-06",
      progress: "- 쎈 1-1, 0-1 기초 진행 중",
      lesson_memo: "",
      told_notices: "{}",
    },
  ];
  const emptyToday = composeRecord({ student: VEGA, lms: PUPILS.vega.lms, day: TODAY, first_day: false }, { record: null, decided: [], records_past: past });
  // Never goes into progress proposal by itself
  expect(emptyToday.proposalLines.find((l) => l.key === "progress")).toBeUndefined();
  // Only LAST saved record's matching lines stand pale
  expect(emptyToday.carryover.map((l) => l.text)).toEqual([
    "- 쎈 1-1, 1-2 소인수분해 진행 중",
    "- 쎈 1-1, 1-3 최대공약수 25쪽까지 진행",
    "- 쎈 1-1, 오답클리닉 8문항 이월",
  ]);

  // When today's lines tell 1-2 소인수분해 and 오답클리닉 already, only 1-3 remains
  const withToday = composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day: TODAY, first_day: false },
    {
      record: null,
      decided: [],
      records_past: past,
      proposal: {
        composed: {
          progress: [
            { text: "- 쎈 1-1, 1-2 소인수분해 완료", sources: [] },
            { text: "- 쎈 1-1, 오답클리닉 8문항 완료", sources: [] },
          ],
        },
      },
    },
  );
  expect(withToday.carryover.map((l) => l.text)).toEqual([
    "- 쎈 1-1, 1-3 최대공약수 25쪽까지 진행",
  ]);

  // DailyTest levels stay distinct: basic today does NOT suppress advanced under way; advanced today DOES suppress it
  const dtPast = [{ key: `${VEGA}|2027-01-08`, lesson_on: "2027-01-08", progress: "- 쎈 1-1, 1-2 소인수분해 DailyTest 발전 진행 중", lesson_memo: "", told_notices: "{}" }];
  const withBasic = composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day: TODAY, first_day: false },
    { record: null, decided: [], records_past: dtPast, proposal: { composed: { progress: [{ text: "- 쎈 1-1, 1-2 소인수분해 DailyTest 기본 90점", sources: [] }] } } },
  );
  expect(withBasic.carryover.map((l) => l.text)).toEqual(["- 쎈 1-1, 1-2 소인수분해 DailyTest 발전 진행 중"]);
  const withAdv = composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day: TODAY, first_day: false },
    { record: null, decided: [], records_past: dtPast, proposal: { composed: { progress: [{ text: "- 쎈 1-1, 1-2 소인수분해 DailyTest 발전 80점", sources: [] }] } } },
  );
  expect(withAdv.carryover).toEqual([]);
});

test("K24-2b the newer lesson day wins: a day saved past the store (terminal, LMS) is the last lesson, an older, undated or later one is not", () => {
  const saved = [{ key: `${VEGA}|2027-01-06`, lesson_on: "2027-01-06", progress: "- 쎈 1-1, 1-1 거듭제곱 진행 중", lesson_memo: "", told_notices: "{}" }];
  const under = (date: string | undefined): string[] => composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day: TODAY, first_day: false },
    { record: null, decided: [], records_past: saved, proposal: { previousLesson: { ...(date ? { date } : {}), progress: "- 쎈 1-1, 1-2 소인수분해 진행 중" } } },
  ).carryover.map((l) => l.text);
  expect(under("2027-01-08")).toEqual(["- 쎈 1-1, 1-2 소인수분해 진행 중"]);
  for (const d of ["2027-01-06", "2027-01-04", undefined, TODAY, "2031-03-01"]) expect(under(d)).toEqual(["- 쎈 1-1, 1-1 거듭제곱 진행 중"]);
});

test("K24-2c carryover walks back past exam-only or empty records (at most 5 records, 31 days), stops at work even on calendar exam days, and drops monthly-exam lines after an exam-only record", () => {
  const row = (day: string, progress: string) => ({ key: `${VEGA}|${day}`, lesson_on: day, progress, lesson_memo: "", told_notices: "{}" });
  const cal = (day: string, kind: string, student = "") => ({ key: `${day}|${student || "all"}`, revision: "1", day, kind, label: kind === "exam" ? "월말평가" : "", student });
  const run = (past: ReturnType<typeof row>[], extra: Record<string, unknown> = {}, day = TODAY) =>
    composeRecord({ student: VEGA, lms: PUPILS.vega.lms, day, first_day: false }, { record: null, decided: [], records_past: past, ...extra } as never);

  // Lesson with open line -> exam day without work -> offered, with carryoverDay from the lesson
  const oneExam = run([row("2027-01-08", "- 월말평가 응시"), row("2027-01-06", "- 쎈 1-1, 1-2 소인수분해 진행 중")]);
  expect(oneExam.carryover.map((l) => l.text)).toEqual(["- 쎈 1-1, 1-2 소인수분해 진행 중"]);
  expect(oneExam.carryoverDay).toBe("2027-01-06");

  // Same with the work finished in between (exam day record names book work as 완료) -> not offered
  const finished = run(
    [row("2027-01-08", "- 쎈 1-1, 1-2 소인수분해 완료"), row("2027-01-06", "- 쎈 1-1, 1-2 소인수분해 진행 중")],
    { calendar: [cal("2027-01-08", "exam")] },
  );
  expect(finished.carryover).toEqual([]);
  expect(finished.carryoverDay).toBe("");

  // Two exam days in a row without work -> offered
  const twoExams = run([row("2027-01-09", ""), row("2027-01-08", "- 월말평가 응시"), row("2027-01-06", "- 쎈 1-1, 1-2 소인수분해 진행 중")]);
  expect(twoExams.carryover.map((l) => l.text)).toEqual(["- 쎈 1-1, 1-2 소인수분해 진행 중"]);
  expect(twoExams.carryoverDay).toBe("2027-01-06");

  // Ordinary last record with book work and without that line -> not offered
  const ordinary = run([row("2027-01-08", "- 쎈 1-1, 1-3 최대공약수 완료"), row("2027-01-06", "- 쎈 1-1, 1-2 소인수분해 진행 중")]);
  expect(ordinary.carryover).toEqual([]);

  // Ordinary line without a book title, book test, mixed line, or non-exam-only monthly exam line -> walk stops
  for (const progress of [
    "- 1-3 최대공약수 완료",
    "- 단원평가 완료",
    "- 쎈 1-1, 단원평가 완료",
    "- 월말평가 대비 소인수분해 복습",
    "- 월말평가 응시 후 소인수분해 복습",
    "- 월말평가, 소인수분해 개념정복",
    "- 월말평가 오답풀이 완료",
    "- 월말평가, 1-2 소인수분해",
    "- 월말평가 응시\n- 1-3 최대공약수 완료",
  ]) {
    expect(run([row("2027-01-08", progress), row("2027-01-06", "- 쎈 1-1, 1-2 소인수분해 진행 중")]).carryover).toEqual([]);
  }

  // An exam still under way is itself a line under way: it is offered, and the walk stops there
  expect(run([row("2027-01-08", "- 월말평가 진행 중"), row("2027-01-06", "- 쎈 1-1, 1-2 소인수분해 진행 중")]).carryover.map((l) => l.text)).toEqual(["- 월말평가 진행 중"]);

  // Monthly-exam-only lines (whole line matches after optional dash) and empty progress -> walked past
  for (const progress of [
    "월말평가 응시",
    "- 월말평가, 수학 응시",
    "- 월말평가 완료",
    "- 월말평가 85점",
    "- 1월 월말평가 진행",
    "- 월말평가(선행) 응시 90점",
    "",
  ]) {
    const walked = run([row("2027-01-08", progress), row("2027-01-06", "- 쎈 1-1, 1-2 소인수분해 진행 중")]);
    expect(walked.carryover.map((l) => l.text)).toEqual(["- 쎈 1-1, 1-2 소인수분해 진행 중"]);
    expect(walked.carryoverDay).toBe("2027-01-06");
  }

  // Previous lesson known to the LMS only and being the exam day -> store's older line is offered
  const lmsExam = run(
    [row("2027-01-06", "- 쎈 1-1, 1-2 소인수분해 진행 중")],
    { proposal: { previousLesson: { date: "2027-01-08", progress: "- 월말평가 진행" } } },
  );
  expect(lmsExam.carryover.map((l) => l.text)).toEqual(["- 쎈 1-1, 1-2 소인수분해 진행 중"]);
  expect(lmsExam.carryoverDay).toBe("2027-01-06");

  // Exam-day record with grouped finished work stops the walk: nothing offered
  const groupedFinished = run(
    [row("2027-01-08", "- 쎈 1-1, 필수예제·유형다지기 풀이 완료"), row("2027-01-06", "- 쎈 1-1, 유형다지기 진행 중")],
    { calendar: [cal("2027-01-08", "exam")] },
  );
  expect(groupedFinished.carryover).toEqual([]);
  expect(groupedFinished.carryoverDay).toBe("");

  // After passing an exam-only record, a line speaking of the monthly exam is dropped while the other open line stays
  for (const examLine of ["- 월말평가 진행 중", "- 월말평가, 수학 진행 중"]) {
    const afterExam = run([row("2027-01-08", "- 월말평가 응시 90점"), row("2027-01-06", `${examLine}\n- 쎈 1-1, 1-2 소인수분해 진행 중`)]);
    expect(afterExam.carryover.map((l) => l.text)).toEqual(["- 쎈 1-1, 1-2 소인수분해 진행 중"]);
    expect(afterExam.carryoverDay).toBe("2027-01-06");
  }

  // Exam-day record holding work ends the walk: its own open lines are offered, older ones not
  const examWithWork = run(
    [row("2027-01-08", "- 쎈 1-1, 1-3 최대공약수 진행 중\n- 보강 과제 이월"), row("2027-01-06", "- 보강 과제 이월\n- 쎈 1-1, 1-2 소인수분해 진행 중")],
    { calendar: [cal("2027-01-08", "exam")] },
  );
  expect(examWithWork.carryover.map((l) => l.text)).toEqual(["- 쎈 1-1, 1-3 최대공약수 진행 중", "- 보강 과제 이월"]);
  expect(examWithWork.carryoverDay).toBe("2027-01-08");

  // Bounds: at most 5 records and never older than 31 days
  const overFive = run([row("2027-01-09", ""), row("2027-01-08", ""), row("2027-01-07", ""), row("2027-01-06", ""), row("2027-01-05", ""), row("2027-01-04", "- 쎈 1-1, 1-2 소인수분해 진행 중")], {}, "2027-01-10");
  expect(overFive.carryover).toEqual([]);
  const overAge = run([row("2027-01-09", "- 월말평가 응시"), row("2026-12-09", "- 쎈 1-1, 1-2 소인수분해 진행 중")], {}, "2027-01-10");
  expect(overAge.carryover).toEqual([]);
});

test("K24-2d exam notice is offered only for days after the record's day", () => {
  const onExam = composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day: "2026-12-28", first_day: false },
    { record: null, decided: [], calendar: [{ key: "2026-12-28|all", revision: "1", day: "2026-12-28", kind: "exam", label: "월말평가", student: "" }] } as never,
  );
  expect(onExam.notices).toEqual([]);

  const dayBefore = composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day: "2026-12-27", first_day: false },
    { record: null, decided: [], calendar: [{ key: "2026-12-28|all", revision: "1", day: "2026-12-28", kind: "exam", label: "월말평가", student: "" }] } as never,
  );
  expect(dayBefore.notices.map((n) => n.text)).toEqual(["월요일(2026-12-28)에 월말평가가 진행될 예정입니다."]);

  // Pupil's own exam on today still overrides a class closed day without emitting either notice
  const overridesClosed = composeRecord(
    { student: VEGA, lms: PUPILS.vega.lms, day: "2026-12-28", first_day: false },
    { record: null, decided: [], calendar: [
      { key: "2026-12-28|all", revision: "1", day: "2026-12-28", kind: "closed", label: "휴원", student: "" },
      { key: `2026-12-28|${VEGA}`, revision: "1", day: "2026-12-28", kind: "exam", label: "월말평가", student: VEGA },
    ] } as never,
  );
  expect(overridesClosed.notices).toEqual([]);
});

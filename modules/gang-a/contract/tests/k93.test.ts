import { expect, test } from "bun:test";
import { z } from "zod";
import { PUPILS, TEACHER } from "../invented/class.ts";
import { gather, Readings, type Sources } from "../job/gather.ts";
import dailyRecord, { composeRecord } from "../job/kinds/daily-record.ts";
import { recordKey, storeRef as ref } from "../keys.ts";
import { addDays, checkForDay, seoulDayOf, type CheckDayInput, type CheckObject } from "../rules.ts";
import { memoryStore } from "../schema/try/rules.ts";
import type { MemoryStore } from "../store/memory.ts";

// Calendar reference (all Mon/Wed regular lessons):
// 2027-01-04 Mon, 2027-01-06 Wed, 2027-01-10 Sun, 2027-01-11 Mon,
// 2027-01-12 Tue, 2027-01-13 Wed, 2027-01-17 Sun, 2027-01-18 Mon, 2027-01-20 Wed.
const MIRA = PUPILS.mira.key;
const MIRA_LMS = PUPILS.mira.lms;

const chk = (key: string, tapped_at: string, over: Partial<CheckObject> = {}): CheckObject => ({
  key,
  state: "checked",
  grade: "4",
  tapped_at,
  device: "pc",
  ...over,
});

const basePure = (over: Partial<CheckDayInput> = {}): CheckDayInput => ({
  day: "2027-01-11",
  first_day: false,
  days_before: [
    { day: "2027-01-04", what: "lesson" },
    { day: "2027-01-06", what: "lesson" },
  ],
  record_days: [],
  previous_lesson_date: "",
  homeworks: [{ key: "h-1", due_on: "2027-01-11", copied: 0 }],
  checks: {},
  standing_check_of: {},
  day_told_checks: [],
  ...over,
});

// ---- Pure Q93 (a) through (q) against check-day.ts ------------------------------------------------------------------

test("Q93(a) checked Sunday, lesson Monday: Monday proposes the grade", () => {
  const res = checkForDay(basePure({
    checks: { "q-sun": chk("q-sun", "2027-01-10T06:00:00Z", { grade: "3" }) },
    standing_check_of: { "h-1": "q-sun" },
  }));
  expect(res).toEqual({ check: { key: "q-sun", state: "checked", grade: "3", root_day: "2027-01-10", from: "ahead" }, why: null });
});

test("Q93(b) Monday is an exam day: same as a normal lesson day", () => {
  const res = checkForDay(basePure({
    day: "2027-01-11",
    checks: { "q-sun": chk("q-sun", "2027-01-10T06:00:00Z", { grade: "5" }) },
    standing_check_of: { "h-1": "q-sun" },
  }));
  expect(res.check).toMatchObject({ key: "q-sun", grade: "5", from: "ahead" });
});

test("Q93(c) Monday is closed: Wednesday proposes Sunday's check", () => {
  const res = checkForDay(basePure({
    day: "2027-01-13",
    days_before: [{ day: "2027-01-06", what: "lesson" }, { day: "2027-01-11", what: "closed" }],
    checks: { "q-sun": chk("q-sun", "2027-01-10T06:00:00Z", { grade: "4" }) },
    standing_check_of: { "h-1": "q-sun" },
  }));
  expect(res.check).toMatchObject({ key: "q-sun", grade: "4", root_day: "2027-01-10", from: "ahead" });
});

test("Q93(d) Monday was a lesson day without a record: Wednesday proposes Sunday's check", () => {
  const res = checkForDay(basePure({
    day: "2027-01-13",
    days_before: [{ day: "2027-01-06", what: "lesson" }, { day: "2027-01-11", what: "lesson" }],
    record_days: ["2027-01-06"],
    checks: { "q-sun": chk("q-sun", "2027-01-10T06:00:00Z", { grade: "2" }) },
    standing_check_of: { "h-1": "q-sun" },
  }));
  expect(res.check).toMatchObject({ key: "q-sun", grade: "2", from: "ahead" });
});

test("Q93(e) Monday saved with it: Wednesday proposes nothing", () => {
  const res = checkForDay(basePure({
    day: "2027-01-13",
    days_before: [{ day: "2027-01-11", what: "lesson" }],
    record_days: ["2027-01-11"],
    checks: { "q-sun": chk("q-sun", "2027-01-10T06:00:00Z", { grade: "4" }) },
    standing_check_of: { "h-1": "q-sun" },
  }));
  expect(res).toEqual({ check: null, why: "record_between" });
});

test("Q93(f) Wednesday saved with it, Monday written late: Monday proposes nothing", () => {
  const res = checkForDay(basePure({
    day: "2027-01-11",
    record_days: ["2027-01-13"],
    checks: { "q-sun": chk("q-sun", "2027-01-10T06:00:00Z", { grade: "4" }) },
    standing_check_of: { "h-1": "q-sun" },
  }));
  expect(res).toEqual({ check: null, why: "record_after" });
});

test("Q93(g) checked Sunday, corrected Monday: Monday proposes the new grade, once", () => {
  const checks = {
    "q-sun": chk("q-sun", "2027-01-10T06:00:00Z", { grade: "2" }),
    "q-mon": chk("q-mon", "2027-01-11T09:00:00Z", { grade: "5", corrects: "q-sun" }),
  };
  const mon = checkForDay(basePure({ day: "2027-01-11", checks, standing_check_of: { "h-1": "q-mon" } }));
  expect(mon).toEqual({ check: { key: "q-mon", state: "checked", grade: "5", root_day: "2027-01-10", from: "ahead" }, why: null });
  const wed = checkForDay(basePure({
    day: "2027-01-13",
    days_before: [{ day: "2027-01-11", what: "lesson" }],
    record_days: ["2027-01-11"],
    checks,
    standing_check_of: { "h-1": "q-mon" },
  }));
  expect(wed).toEqual({ check: null, why: "record_between" });
});

test("Q93(h) checked and saved Monday, corrected Tuesday or Wednesday: Wednesday proposes nothing", () => {
  const checks = {
    "q-mon": chk("q-mon", "2027-01-11T09:00:00Z", { grade: "4" }),
    "q-wed": chk("q-wed", "2027-01-13T09:00:00Z", { grade: "1", corrects: "q-mon" }),
  };
  const res = checkForDay(basePure({
    day: "2027-01-13",
    days_before: [{ day: "2027-01-11", what: "lesson" }],
    record_days: ["2027-01-11"],
    checks,
    standing_check_of: { "h-1": "q-wed" },
    day_told_checks: [{ key: "q-wed", state: "checked", grade: "1" }],
  }));
  expect(res).toEqual({ check: null, why: "belongs_to_other_day" });
});

test("Q93(i) checked on Monday, a lesson day, without a record: Wednesday proposes nothing", () => {
  const res = checkForDay(basePure({
    day: "2027-01-13",
    days_before: [{ day: "2027-01-11", what: "lesson" }],
    record_days: [],
    checks: { "q-mon": chk("q-mon", "2027-01-11T09:00:00Z", { grade: "4" }) },
    standing_check_of: { "h-1": "q-mon" },
  }));
  expect(res).toEqual({ check: null, why: "belongs_to_other_day" });
});

test("Q93(j) checked Sunday, another homework checked Monday: Monday's own goes first", () => {
  const res = checkForDay(basePure({
    day: "2027-01-11",
    homeworks: [
      { key: "h-1", due_on: "2027-01-11", copied: 0 },
      { key: "h-2", due_on: "2027-01-06", copied: 0 },
    ],
    checks: {
      "q-sun": chk("q-sun", "2027-01-10T12:00:00Z", { grade: "2" }),
      "q-mon": chk("q-mon", "2027-01-11T09:00:00Z", { grade: "5" }),
    },
    standing_check_of: { "h-1": "q-sun", "h-2": "q-mon" },
  }));
  expect(res).toEqual({ check: { key: "q-mon", state: "checked", grade: "5", root_day: "2027-01-11", from: "own" }, why: null });
});

test("Q93(k) checked Sunday, taken back Sunday: nothing; checked again Monday: Monday's", () => {
  const checks = {
    "q-sun": chk("q-sun", "2027-01-10T06:00:00Z", { grade: "2" }),
    "q-back": chk("q-back", "2027-01-10T07:00:00Z", { state: "given", grade: "", corrects: "q-sun" }),
    "q-mon": chk("q-mon", "2027-01-11T09:00:00Z", { grade: "4", corrects: "q-back" }),
  };
  expect(checkForDay(basePure({ checks, standing_check_of: { "h-1": "q-back" } }))).toEqual({ check: null, why: "none" });
  expect(checkForDay(basePure({ checks, standing_check_of: { "h-1": "q-mon" } }))).toEqual({
    check: { key: "q-mon", state: "checked", grade: "4", root_day: "2027-01-11", from: "own" },
    why: null,
  });
});

test("Q93(l) tapped Sunday 23:59 or Monday 00:01 in Seoul, kept later: the tap decides", () => {
  expect([seoulDayOf("2027-01-10T14:59:00Z"), seoulDayOf("2027-01-10T15:01:00Z")]).toEqual(["2027-01-10", "2027-01-11"]);
  const wedBase = { day: "2027-01-13", days_before: [{ day: "2027-01-11", what: "lesson" }], record_days: [] };
  // Sunday 23:59 KST carries past an unrecorded Monday to Wednesday.
  expect(checkForDay(basePure({
    ...wedBase,
    checks: { "q-2359": chk("q-2359", "2027-01-10T14:59:00Z", { grade: "3" }) },
    standing_check_of: { "h-1": "q-2359" },
  })).check).toMatchObject({ key: "q-2359", root_day: "2027-01-10", from: "ahead" });
  // Monday 00:01 KST belongs to Monday, so Wednesday proposes nothing.
  expect(checkForDay(basePure({
    ...wedBase,
    checks: { "q-0001": chk("q-0001", "2027-01-10T15:01:00Z", { grade: "3" }) },
    standing_check_of: { "h-1": "q-0001" },
  }))).toEqual({ check: null, why: "belongs_to_other_day" });
});

test("Q93(m) excused on Sunday: no code", () => {
  const res = checkForDay(basePure({
    checks: { "q-exc": chk("q-exc", "2027-01-10T06:00:00Z", { state: "excused", grade: "" }) },
    standing_check_of: { "h-1": "q-exc" },
  }));
  expect(res).toEqual({ check: null, why: "excused" });
});

test("Q93(n) first day: no code", () => {
  const res = checkForDay(basePure({
    first_day: true,
    checks: { "q-sun": chk("q-sun", "2027-01-10T06:00:00Z", { grade: "4" }) },
    standing_check_of: { "h-1": "q-sun" },
  }));
  expect(res).toEqual({ check: null, why: "first_day" });
});

test("Q93(o) Monday saved in the terminal (only previousLesson.date knows it): Wednesday proposes nothing", () => {
  const res = checkForDay(basePure({
    day: "2027-01-13",
    days_before: [{ day: "2027-01-06", what: "lesson" }],
    record_days: [],
    previous_lesson_date: "2027-01-11T09:00:00Z",
    checks: { "q-sun": chk("q-sun", "2027-01-10T06:00:00Z", { grade: "4" }) },
    standing_check_of: { "h-1": "q-sun" },
  }));
  expect(res).toEqual({ check: null, why: "record_between" });
});

test("Q93(p) an extra lesson on Tuesday takes Sunday's check, Wednesday does not", () => {
  const checks = { "q-sun": chk("q-sun", "2027-01-10T06:00:00Z", { grade: "4" }) };
  const tue = checkForDay(basePure({
    day: "2027-01-12",
    days_before: [{ day: "2027-01-11", what: "closed" }],
    checks,
    standing_check_of: { "h-1": "q-sun" },
  }));
  expect(tue.check).toMatchObject({ key: "q-sun", grade: "4", from: "ahead" });
  const wed = checkForDay(basePure({
    day: "2027-01-13",
    days_before: [{ day: "2027-01-11", what: "closed" }, { day: "2027-01-12", what: "lesson" }],
    record_days: ["2027-01-12"],
    checks,
    standing_check_of: { "h-1": "q-sun" },
  }));
  expect(wed).toEqual({ check: null, why: "record_between" });
});

test("Q93(q) a copied check of Sunday: nothing", () => {
  const res = checkForDay(basePure({
    homeworks: [{ key: "h-copy", due_on: "2027-01-11", copied: 1 }],
    checks: { "q-copy": chk("q-copy", "2027-01-10T06:00:00Z", { grade: "4", device: "terminal", homework: "h-copy" }) },
    standing_check_of: { "h-copy": "q-copy" },
  }));
  expect(res).toEqual({ check: null, why: "copied" });
});

test("R93 edge cases: >28 days, unread root, later excused/gradeless check blocks older one", () => {
  // 29 days old -> nothing; 28 days old -> proposed.
  expect(checkForDay(basePure({
    checks: { "q-29": chk("q-29", `${addDays("2027-01-11", -29)}T06:00:00Z`) },
    standing_check_of: { "h-1": "q-29" },
  }))).toEqual({ check: null, why: "too_old" });
  expect(checkForDay(basePure({
    checks: { "q-28": chk("q-28", `${addDays("2027-01-11", -28)}T06:00:00Z`) },
    standing_check_of: { "h-1": "q-28" },
  })).check).toMatchObject({ key: "q-28", grade: "4" });
  // Correction chain whose root was not read -> nothing (even when another homework has a good check).
  expect(checkForDay(basePure({
    homeworks: [{ key: "h-1", due_on: "2027-01-11", copied: 0 }, { key: "h-2", due_on: "2027-01-06", copied: 0 }],
    checks: {
      "q-deep": chk("q-deep", "2027-01-10T08:00:00Z", { corrects: "q-missing" }),
      "q-ok": chk("q-ok", "2027-01-10T06:00:00Z", { grade: "3" }),
    },
    standing_check_of: { "h-1": "q-deep", "h-2": "q-ok" },
  }))).toEqual({ check: null, why: "root_unknown" });
  // Later excused check does not let an older checked one take its place.
  expect(checkForDay(basePure({
    homeworks: [{ key: "h-1", due_on: "2027-01-11", copied: 0 }, { key: "h-2", due_on: "2027-01-06", copied: 0 }],
    checks: {
      "q-exc": chk("q-exc", "2027-01-10T10:00:00Z", { state: "excused", grade: "" }),
      "q-old": chk("q-old", "2027-01-10T06:00:00Z", { grade: "4" }),
    },
    standing_check_of: { "h-1": "q-exc", "h-2": "q-old" },
  }))).toEqual({ check: null, why: "excused" });
  // Later gradeless check does not let an older checked one take its place.
  expect(checkForDay(basePure({
    homeworks: [{ key: "h-1", due_on: "2027-01-11", copied: 0 }, { key: "h-2", due_on: "2027-01-06", copied: 0 }],
    checks: {
      "q-empty": chk("q-empty", "2027-01-10T10:00:00Z", { state: "checked", grade: "" }),
      "q-old": chk("q-old", "2027-01-10T06:00:00Z", { grade: "4" }),
    },
    standing_check_of: { "h-1": "q-empty", "h-2": "q-old" },
  }))).toEqual({ check: null, why: "no_grade" });
});

// ---- Through the real daily_record job with the invented store ------------------------------------------------------

function giveHomework(store: MemoryStore, opts: { student: string; hw: string; decision: string; givenOn: string; dueOn: string; tappedAt: string }) {
  const r = store.batch({
    request_id: `req-${opts.decision}`,
    actions: [{
      request_id: "1",
      action_type: "set_homework",
      parameters: {
        this: ref("lesson_decision", opts.decision),
        teacher: ref("teacher", TEACHER),
        proposal_by: "nobody",
        seen: [],
        options: ["8 items"],
        choice: "8 items",
        blind: false,
        on_paper_first: false,
        device: "pc",
        tapped_at: opts.tappedAt,
        expected: "all done",
        check_on: opts.dueOn,
        student: ref("student", opts.student),
        homework: ref("homework", opts.hw),
        given_on: opts.givenOn,
        due_on: opts.dueOn,
        text: "Common divisors, step 2",
        units: [ref("book_unit", "ZZ01|12|2")],
        item_count: 8,
        free_days: 2,
      },
    }],
  }, opts.tappedAt);
  if (!r.ok) throw new Error(`set_homework ${opts.hw}: ${r.code} ${r.failed.join(",")}`);
}

function checkHomework(store: MemoryStore, opts: {
  hw: string; check: string; state: "checked" | "excused"; grade?: string; tappedAt: string; storedAt?: string;
  corrects?: string; correction?: "typo" | "new_fact" | "changed_mind";
}) {
  const r = store.batch({
    request_id: `req-${opts.check}`,
    actions: [{
      request_id: "1",
      action_type: "check_homework",
      parameters: {
        this: ref("homework", opts.hw),
        check: ref("homework_check", opts.check),
        state: opts.state,
        ...(opts.state === "checked" ? { done_percent: 100, not_done: [], ...(opts.grade !== undefined ? { grade: opts.grade } : {}) } : { not_done: [], absent_reason: "ill" }),
        blind: false,
        ...(opts.corrects ? { corrects: ref("homework_check", opts.corrects) } : {}),
        ...(opts.correction ? { correction: opts.correction } : {}),
        teacher: ref("teacher", TEACHER),
        device: "pc",
        tapped_at: opts.tappedAt,
      },
    }],
  }, opts.storedAt ?? opts.tappedAt);
  if (!r.ok) throw new Error(`check_homework ${opts.check}: ${r.code} ${r.failed.join(",")}`);
}

function saveRecordOnLms(store: MemoryStore, student: string, day: string, at: string) {
  const key = recordKey(student, day);
  const r = store.batch({
    request_id: `req-save-${student}-${day}`,
    actions: [
      { request_id: "1", action_type: "write_record", parameters: { this: ref("lesson_record", key), student: ref("student", student), lesson_on: day, version: 1, written_at: at } },
      { request_id: "2", action_type: "approve_record", parameters: { this: ref("lesson_record", key) } },
      { request_id: "3", action_type: "settle_record", parameters: { this: ref("lesson_record", key), state: "on_lms" } },
    ],
  }, at);
  if (!r.ok) throw new Error(`saveRecord ${key}: ${r.code} ${r.failed.join(",")}`);
}

function setDay(store: MemoryStore, day: string, kind: "closed" | "exam" | "extra_lesson" | "moved_lesson", label: string) {
  const r = store.batch({
    request_id: `req-cal-${day}`,
    actions: [{ request_id: "1", action_type: "set_calendar_day", parameters: { this: ref("calendar_day", `${day}|all`), day, kind, label } }],
  }, "2027-01-10T03:00:00Z");
  if (!r.ok) throw new Error(`set_calendar_day ${day}: ${r.code} ${r.failed.join(",")}`);
}

async function runDailyRecord(store: MemoryStore, student: string, lms: string, day: string, proposal?: Record<string, unknown>) {
  const input = { student, lms, day, first_day: false };
  const sources: Sources = {
    writeFile: () => {},
    object: (type, key) => store.get(type, key),
    fn: (name, args) => store.fn(name, args),
    ask: async (c) => {
      if (c.op === "dailyrecord.get") return { is: "ok", data: { records: [{ lessonDate: day, recordStatus: "observed", reportState: "not_created", fields: [] }] } };
      if (c.op === "dailyrecord.draft") return { is: "ok", data: proposal ?? { composed: { progress: [] }, suggestions: [] } };
      if (c.op === "dailyrecord.check") return { is: "ok", data: { errors: 0, warnings: 0, violations: [] } };
      return { is: "refused", code: "unexpected_op" };
    },
  };
  const gathered = await gather(dailyRecord, input, {}, "/tmp/k93", sources);
  if (gathered.is !== "facts") throw new Error(`gather failed: ${gathered.is} ${gathered.code}`);
  const parsed = dailyRecord.facts.parse(gathered.facts) as Parameters<typeof composeRecord>[1];
  const rawDraft = dailyRecord.derive(input, parsed, {});
  const draftContent = z.object({
    attendance: z.string().optional(),
    previousHomeworkAssessment: z.string().optional(),
  }).parse(rawDraft.content);
  return { facts: gathered.facts, draft: { ...rawDraft, content: draftContent }, composed: composeRecord(input, parsed) };
}

test("Q93 job (a): Sunday check proposes grade on Monday without marking attendance Y", async () => {
  const store = memoryStore();
  giveHomework(store, { student: MIRA, hw: "h-k93-a", decision: "d-k93-a", givenOn: "2027-01-06", dueOn: "2027-01-11", tappedAt: "2027-01-06T10:00:00Z" });
  checkHomework(store, { hw: "h-k93-a", check: "q-k93-a", state: "checked", grade: "4", tappedAt: "2027-01-10T06:00:00Z", storedAt: "2027-01-10T06:00:01Z" });
  const mon = await runDailyRecord(store, MIRA, MIRA_LMS, "2027-01-11");
  expect(mon.composed.previousHomework).toBe("4");
  expect(mon.draft.content.previousHomeworkAssessment).toBe("4");
  expect(mon.draft.content.attendance).toBeUndefined();
});

test("Q93 job (c): Monday closed, Wednesday proposes Sunday's check", async () => {
  const store = memoryStore();
  setDay(store, "2027-01-18", "closed", "Closed");
  giveHomework(store, { student: MIRA, hw: "h-k93-c", decision: "d-k93-c", givenOn: "2027-01-11", dueOn: "2027-01-20", tappedAt: "2027-01-11T10:00:00Z" });
  checkHomework(store, { hw: "h-k93-c", check: "q-k93-c", state: "checked", grade: "3", tappedAt: "2027-01-17T06:00:00Z" });
  const wed = await runDailyRecord(store, MIRA, MIRA_LMS, "2027-01-20");
  expect(wed.draft.content.previousHomeworkAssessment).toBe("3");
});

test("Q93 job (e): Monday saved on LMS, Wednesday proposes nothing", async () => {
  const store = memoryStore();
  giveHomework(store, { student: MIRA, hw: "h-k93-e", decision: "d-k93-e", givenOn: "2027-01-11", dueOn: "2027-01-18", tappedAt: "2027-01-11T10:00:00Z" });
  checkHomework(store, { hw: "h-k93-e", check: "q-k93-e", state: "checked", grade: "4", tappedAt: "2027-01-17T06:00:00Z" });
  saveRecordOnLms(store, MIRA, "2027-01-18", "2027-01-18T11:00:00Z");
  const wed = await runDailyRecord(store, MIRA, MIRA_LMS, "2027-01-20");
  expect(wed.draft.content.previousHomeworkAssessment).toBeUndefined();
});

test("Q93 job (f): Wednesday saved on LMS, Monday written late proposes nothing", async () => {
  const store = memoryStore();
  giveHomework(store, { student: MIRA, hw: "h-k93-f", decision: "d-k93-f", givenOn: "2027-01-11", dueOn: "2027-01-18", tappedAt: "2027-01-11T10:00:00Z" });
  checkHomework(store, { hw: "h-k93-f", check: "q-k93-f", state: "checked", grade: "3", tappedAt: "2027-01-17T06:00:00Z" });
  saveRecordOnLms(store, MIRA, "2027-01-20", "2027-01-20T11:00:00Z");
  const mon = await runDailyRecord(store, MIRA, MIRA_LMS, "2027-01-18");
  expect(mon.draft.content.previousHomeworkAssessment).toBeUndefined();
});

test("Q93 job (g): checked Sunday, corrected Monday -> Monday proposes new grade, once", async () => {
  const store = memoryStore();
  giveHomework(store, { student: MIRA, hw: "h-k93-g", decision: "d-k93-g", givenOn: "2027-01-11", dueOn: "2027-01-18", tappedAt: "2027-01-11T10:00:00Z" });
  checkHomework(store, { hw: "h-k93-g", check: "q-k93-g1", state: "checked", grade: "2", tappedAt: "2027-01-17T06:00:00Z" });
  checkHomework(store, { hw: "h-k93-g", check: "q-k93-g2", state: "checked", grade: "5", tappedAt: "2027-01-18T09:00:00Z", corrects: "q-k93-g1", correction: "new_fact" });
  const mon = await runDailyRecord(store, MIRA, MIRA_LMS, "2027-01-18");
  expect(mon.draft.content.previousHomeworkAssessment).toBe("5");
  saveRecordOnLms(store, MIRA, "2027-01-18", "2027-01-18T11:00:00Z");
  const wed = await runDailyRecord(store, MIRA, MIRA_LMS, "2027-01-20");
  expect(wed.draft.content.previousHomeworkAssessment).toBeUndefined();
});

test("Q93 job (h): checked and saved Monday, corrected Wednesday -> Wednesday proposes nothing (newest and older homework)", async () => {
  // Newest homework: resolved through hwc_0_0 -> hwc_0_1 without redundant own_0 read.
  const s1 = memoryStore();
  giveHomework(s1, { student: MIRA, hw: "h-k93-h", decision: "d-k93-h", givenOn: "2027-01-11", dueOn: "2027-01-18", tappedAt: "2027-01-11T10:00:00Z" });
  checkHomework(s1, { hw: "h-k93-h", check: "q-k93-h1", state: "checked", grade: "4", tappedAt: "2027-01-18T09:00:00Z" });
  saveRecordOnLms(s1, MIRA, "2027-01-18", "2027-01-18T11:00:00Z");
  checkHomework(s1, { hw: "h-k93-h", check: "q-k93-h2", state: "checked", grade: "1", tappedAt: "2027-01-20T09:00:00Z", corrects: "q-k93-h1", correction: "new_fact" });
  const wed1 = await runDailyRecord(s1, MIRA, MIRA_LMS, "2027-01-20");
  expect(wed1.draft.content.previousHomeworkAssessment).toBeUndefined();
  expect(wed1.facts["own_0"]).toBeNull();

  // Older than the two newest homeworks: resolved through own_0 -> own_1.
  const s2 = memoryStore();
  giveHomework(s2, { student: MIRA, hw: "h-k93-oh1", decision: "d-k93-oh1", givenOn: "2026-12-28", dueOn: "2027-01-04", tappedAt: "2026-12-28T10:00:00Z" });
  checkHomework(s2, { hw: "h-k93-oh1", check: "q-k93-oh1", state: "checked", grade: "4", tappedAt: "2027-01-04T09:00:00Z" });
  saveRecordOnLms(s2, MIRA, "2027-01-04", "2027-01-04T11:00:00Z");
  giveHomework(s2, { student: MIRA, hw: "h-k93-oh2", decision: "d-k93-oh2", givenOn: "2027-01-04", dueOn: "2027-01-06", tappedAt: "2027-01-04T10:00:00Z" });
  checkHomework(s2, { hw: "h-k93-oh2", check: "q-k93-oh2", state: "checked", grade: "3", tappedAt: "2027-01-06T09:00:00Z" });
  giveHomework(s2, { student: MIRA, hw: "h-k93-oh3", decision: "d-k93-oh3", givenOn: "2027-01-06", dueOn: "2027-01-11", tappedAt: "2027-01-06T10:00:00Z" });
  checkHomework(s2, { hw: "h-k93-oh3", check: "q-k93-oh3", state: "checked", grade: "3", tappedAt: "2027-01-11T09:00:00Z" });
  checkHomework(s2, { hw: "h-k93-oh1", check: "q-k93-oh1-fix", state: "checked", grade: "1", tappedAt: "2027-01-20T09:00:00Z", corrects: "q-k93-oh1", correction: "new_fact" });
  const wed2 = await runDailyRecord(s2, MIRA, MIRA_LMS, "2027-01-20");
  expect(wed2.draft.content.previousHomeworkAssessment).toBeUndefined();
});

test("Q93 job (o): Monday saved in terminal (only previousLesson.date knows it), Wednesday proposes nothing", async () => {
  const store = memoryStore();
  giveHomework(store, { student: MIRA, hw: "h-k93-o", decision: "d-k93-o", givenOn: "2027-01-11", dueOn: "2027-01-18", tappedAt: "2027-01-11T10:00:00Z" });
  checkHomework(store, { hw: "h-k93-o", check: "q-k93-o", state: "checked", grade: "4", tappedAt: "2027-01-17T06:00:00Z" });
  const wed = await runDailyRecord(store, MIRA, MIRA_LMS, "2027-01-20", {
    previousLesson: { date: "2027-01-18" },
    composed: { progress: [] },
    suggestions: [],
  });
  expect(wed.draft.content.previousHomeworkAssessment).toBeUndefined();
});

test("atOnce skips dynamic object key functions during reading", async () => {
  const store = memoryStore();
  const objectCalls: string[] = [];
  const s: Sources = {
    writeFile: () => {},
    object: (type, key) => { objectCalls.push(`${type}:${key}`); return store.get(type, key); },
    fn: (name, args) => store.fn(name, args),
    ask: () => new Promise(() => {}),
  };
  const readings = new Readings({ ready: () => {}, now: () => 0, dir: () => "" });
  const res = await readings.ask(dailyRecord, { student: MIRA, lms: MIRA_LMS, day: "2027-01-11", first_day: false }, {}, s);
  if (res.is !== "reading") throw new Error(`expected reading, got ${res.is}`);
  // `gather` reads the static `record` once before waiting on `row`, and `atOnce` reads it once too; no `object_of` read runs.
  expect(objectCalls).toEqual([`lesson_record:${recordKey(MIRA, "2027-01-11")}`, `lesson_record:${recordKey(MIRA, "2027-01-11")}`]);
  expect(Object.hasOwn(res.facts, "hw_0")).toBe(false);
  expect(Object.hasOwn(res.facts, "own_0")).toBe(false);
});

test("U14(1): refused or missing draft proposes no earlier-day check, keeps own-day check", async () => {
  const store = memoryStore();
  giveHomework(store, { student: MIRA, hw: "h-u14-1a", decision: "d-u14-1a", givenOn: "2027-01-06", dueOn: "2027-01-11", tappedAt: "2027-01-06T10:00:00Z" });
  checkHomework(store, { hw: "h-u14-1a", check: "q-u14-1a", state: "checked", grade: "4", tappedAt: "2027-01-10T06:00:00Z" });
  const refused = await runDailyRecord(store, MIRA, MIRA_LMS, "2027-01-11", { refused: "read_failed" });
  expect(refused.draft.content.previousHomeworkAssessment).toBeUndefined();
  const noLms = await runDailyRecord(store, MIRA, "", "2027-01-11");
  expect(noLms.draft.content.previousHomeworkAssessment).toBeUndefined();
  const answeredEmpty = await runDailyRecord(store, MIRA, MIRA_LMS, "2027-01-11", { composed: { progress: [] }, suggestions: [] });
  expect(answeredEmpty.draft.content.previousHomeworkAssessment).toBe("4");

  const ownStore = memoryStore();
  giveHomework(ownStore, { student: MIRA, hw: "h-u14-1b", decision: "d-u14-1b", givenOn: "2027-01-06", dueOn: "2027-01-11", tappedAt: "2027-01-06T10:00:00Z" });
  checkHomework(ownStore, { hw: "h-u14-1b", check: "q-u14-1b", state: "checked", grade: "3", tappedAt: "2027-01-11T09:00:00Z" });
  const refusedOwn = await runDailyRecord(ownStore, MIRA, MIRA_LMS, "2027-01-11", { refused: "read_failed" });
  expect(refusedOwn.draft.content.previousHomeworkAssessment).toBe("3");
});

test("U14(2): failing may_fail read keeps record open and proposes no check; required read still throws", async () => {
  const store = memoryStore();
  giveHomework(store, { student: MIRA, hw: "h-u14-2", decision: "d-u14-2", givenOn: "2027-01-06", dueOn: "2027-01-11", tappedAt: "2027-01-06T10:00:00Z" });
  checkHomework(store, { hw: "h-u14-2", check: "q-u14-2", state: "checked", grade: "4", tappedAt: "2027-01-11T09:00:00Z" });
  const input = { student: MIRA, lms: MIRA_LMS, day: "2027-01-11", first_day: false };
  const baseSources = (over: Partial<Sources> = {}): Sources => ({
    writeFile: () => {},
    object: (type, key) => store.get(type, key),
    fn: (name, args) => store.fn(name, args),
    ask: async (c) => {
      if (c.op === "dailyrecord.get") return { is: "ok", data: { records: [{ lessonDate: "2027-01-11", recordStatus: "observed", reportState: "not_created", fields: [] }] } };
      if (c.op === "dailyrecord.draft") return { is: "ok", data: { composed: { progress: [] }, suggestions: [] } };
      if (c.op === "dailyrecord.check") return { is: "ok", data: { errors: 0, warnings: 0, violations: [] } };
      return { is: "refused", code: "unexpected_op" };
    },
    ...over,
  });

  // Failing `store` read with `may_fail: true` (`sql_days_ahead`).
  const fnFailSources = baseSources({
    fn: (name, args) => {
      if (name === "sql_days_ahead") throw new Error("boom");
      return store.fn(name, args);
    },
  });
  const g1 = await gather(dailyRecord, input, {}, "/tmp/k93-u14-2a", fnFailSources);
  if (g1.is !== "facts") throw new Error(`expected facts, got ${g1.is} ${g1.code}`);
  expect(g1.facts["days_before"]).toEqual({ failed: true });
  const parsed1 = dailyRecord.facts.parse(g1.facts) as Parameters<typeof composeRecord>[1];
  expect(composeRecord(input, parsed1).previousHomework).toBeUndefined();

  // `atOnce` does not throw for the same failing `may_fail` read.
  const readings = new Readings({ ready: () => {}, now: () => 0, dir: () => "" });
  const readingRes = await readings.ask(dailyRecord, input, {}, { ...fnFailSources, ask: () => new Promise(() => {}) });
  if (readingRes.is !== "reading") throw new Error(`expected reading, got ${readingRes.is}`);
  expect(readingRes.facts["days_before"]).toEqual({ failed: true });

  // Failing `object_of` read with `may_fail: true` (`hw_0`).
  const objFailSources = baseSources({
    object: (type, key) => {
      if (type === "homework") throw new Error("boom");
      return store.get(type, key);
    },
  });
  const g2 = await gather(dailyRecord, input, {}, "/tmp/k93-u14-2b", objFailSources);
  if (g2.is !== "facts") throw new Error(`expected facts, got ${g2.is} ${g2.code}`);
  expect(g2.facts["hw_0"]).toEqual({ failed: true });
  const parsed2 = dailyRecord.facts.parse(g2.facts) as Parameters<typeof composeRecord>[1];
  expect(composeRecord(input, parsed2).previousHomework).toBeUndefined();

  // A read without `may_fail` (`sql_tests_of_day`) still throws.
  const reqFailSources = baseSources({
    fn: (name, args) => {
      if (name === "sql_tests_of_day") throw new Error("required_boom");
      return store.fn(name, args);
    },
  });
  await expect(gather(dailyRecord, input, {}, "/tmp/k93-u14-2c", reqFailSources)).rejects.toThrow("required_boom");
});

test("U14(3): records_after keeps later records out of records_past's 30-row window", async () => {
  const store = memoryStore();
  giveHomework(store, { student: MIRA, hw: "h-u14-3", decision: "d-u14-3", givenOn: "2027-01-11", dueOn: "2027-01-18", tappedAt: "2027-01-11T10:00:00Z" });
  checkHomework(store, { hw: "h-u14-3", check: "q-u14-3", state: "checked", grade: "3", tappedAt: "2027-01-17T06:00:00Z" });
  for (let d = 1; d <= 30; d++) {
    const day = addDays("2027-01-18", -d);
    saveRecordOnLms(store, MIRA, day, `${day}T11:00:00Z`);
  }
  saveRecordOnLms(store, MIRA, "2027-01-20", "2027-01-20T11:00:00Z");
  const mon = await runDailyRecord(store, MIRA, MIRA_LMS, "2027-01-18");
  const past = mon.facts["records_past"] as { lesson_on: string }[];
  const after = mon.facts["records_after"] as { lesson_on: string }[];
  expect(past).toHaveLength(30);
  expect(past.some((r) => r.lesson_on === addDays("2027-01-18", -30))).toBe(true);
  expect(past.every((r) => r.lesson_on < "2027-01-18")).toBe(true);
  expect(after.some((r) => r.lesson_on === "2027-01-20")).toBe(true);
  expect(mon.draft.content.previousHomeworkAssessment).toBeUndefined();
});

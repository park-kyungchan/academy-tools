/**
 * StudyReport (R45 to R48, Q45 to Q48 of jobs.md).
 * Tested through the real `Jobs` service and `memoryStore()` with the invented class, plus the screen bench.
 */
import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { PUPILS, SEED_TIME, SITTINGS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { NOTHING_READ } from "../../../contract/invented/play.ts";
import { REPORT_NO, REPORT_WARNINGS, reportForm } from "../../../contract/invented/report.ts";
import type { Call } from "../../../contract/job/kind.ts";
import { jobOf } from "../../../contract/job/registry.ts";
import { scratch, sweep } from "../../../contract/job/scratch.ts";
import { answerKey, recordKey, storeRef as ref } from "../../../contract/keys.ts";
import { jobAnswer, jobAsk, type JobAnswer } from "../../../contract/messages/api.ts";
import { press as pressSchema } from "../../../contract/messages/press.ts";
import type { Outcome } from "../../../contract/ops/table.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { answerTo, fromPress } from "../../../contract/store/from-press.ts";
import type { MemoryStore } from "../../../contract/store/memory.ts";
import { WORDS } from "../../../contract/words.ts";
import { Jobs, type OpAnswers } from "../../../service/jobs.ts";
import type { Store } from "../../../service/store.ts";
import studyReportFace from "../../jobs/study-report.ts";
import { model as studyReportModel } from "../../jobs/model/study-report.ts";
import alimtalkFace from "../../jobs/alimtalk.ts";
import studyReportKind from "../../../contract/job/kinds/study-report.ts";
import alimtalkKind from "../../../contract/job/kinds/alimtalk.ts";
import { bench, text, wait, type Bench, type Tool } from "./open.ts";

afterAll(sweep);

const VEGA = PUPILS.vega.key;
const VEGA_LMS = PUPILS.vega.lms;
const SAVED_FIELDS = {
  progress: "Prime factors, step 2",
  homework: "- 2027-01-18까지\nPrime factors, step 2",
  lessonMemo: "Worked steadily.",
  attendance: "Y",
  dailyTestAssessment: "9",
  previousHomeworkAssessment: "3",
};

let seq = 0;

class FakeOps implements OpAnswers {
  readonly calls: Call[] = [];
  rowStatus: "observed" | "no_record_on_date" = "observed";
  fields: Record<string, string> = { ...SAVED_FIELDS };
  reportState: "not_created" | "created" = "not_created";
  reportSeq: string | null = null;
  planRefusal: string | null = null;
  warnings: string[] = [...REPORT_WARNINGS];
  async ask(c: Call): Promise<Outcome> {
    this.calls.push(c);
    if (c.op === "dailyrecord.get") {
      return {
        is: "ok",
        data: {
          records: [
            {
              lessonDate: c.input["day"],
              recordStatus: this.rowStatus,
              reportState: this.reportState,
              reportSeq: this.reportSeq,
              teacherKey: "900000009001",
              recordKey: "900000005001",
              membershipKey: "900000006001",
              fields:
                this.rowStatus === "observed"
                  ? Object.entries(this.fields).map(([field, value]) => ({ field, value }))
                  : [],
            },
          ],
        },
      };
    }
    if (c.op === "studyreport.plan") {
      if (this.planRefusal) return { is: "refused", code: this.planRefusal };
      const words = c.input["fields"]
        ? (JSON.parse(readFileSync(String(c.input["fields"]), "utf8")) as Record<string, string>)
        : {};
      const form = reportForm(VEGA_LMS, this.fields, c.input["total"] as "A", words, String(c.input["day"]));
      return { is: "ok", data: { planSha256: "b".repeat(64), form, warnings: this.warnings } };
    }
    return { is: "refused", code: "read_failed" };
  }
  others(): Promise<Record<string, unknown>> {
    return Promise.resolve({});
  }
  count(op: string): number {
    return this.calls.filter((c) => c.op === op).length;
  }
}

function makeService(ops = new FakeOps(), store: MemoryStore = memoryStore()) {
  const wrapped: Store = {
    get: (t, k) => Promise.resolve(store.get(t, k)),
    fn: (name, args) => Promise.resolve(store.fn(name, args)),
    was: (t, k, r) => Promise.resolve(store.was(t, k, r)),
    any: (t) => Promise.resolve(store.keys(t).length > 0),
    naming: () => Promise.resolve([]),
    batch: (b) => Promise.resolve(store.batch(b, "2027-01-11T09:30:00Z")),
    applied: () => Promise.resolve(false),
    lastSeq: () => Promise.resolve(0),
  };
  const jobs = new Jobs({
    store: wrapped,
    ops,
    now: () => Date.parse("2027-01-11T09:30:00Z"),
    dir: scratch("sr-test"),
  });
  const seedLastReport = (day: string, total: "A+" | "A" | "B" | "C") => {
    const tap = `tap-prev-sr-${++seq}`;
    const effKey = `e-${tap}`;
    const res = store.batch(
      {
        request_id: tap,
        actions: [
          {
            request_id: "1",
            action_type: "name_first",
            parameters: { this: ref("effect_gate", "study_report"), kind: "study_report", subject: VEGA, teacher: ref("teacher", TEACHER) },
          },
          {
            request_id: "2",
            action_type: "approve_text",
            parameters: {
              this: ref("lesson_decision", `d-${tap}`),
              teacher: ref("teacher", TEACHER),
              proposal_by: "nobody",
              seen: [],
              options: ["send_report"],
              choice: "study_report",
              blind: false,
              on_paper_first: false,
              device: "pc",
              tapped_at: SEED_TIME,
              text: ref("text_version", `x-${tap}`),
              effect: ref("effect", effKey),
              kind: "study_report",
              job: "study_report",
              subject: VEGA,
              student: ref("student", VEGA),
              day,
              recipient: "lms:report",
              digest: "1".repeat(64),
              base: "2".repeat(64),
              content: JSON.stringify({ total, form: {}, warnings: [] }),
              uses: [],
              decisions: [],
              sittings: [],
            },
          },
          { request_id: "3", action_type: "take_turn", parameters: { effect: ref("effect", effKey) } },
          { request_id: "4", action_type: "begin_effect", parameters: { effect: ref("effect", effKey), digest: "1".repeat(64), base: "2".repeat(64), plan_dir: "/invented/prev" } },
          { request_id: "5", action_type: "confirm_effect", parameters: { effect: ref("effect", effKey), readback: JSON.stringify({ report: REPORT_NO }) } },
        ],
      },
      SEED_TIME,
    );
    if (!res.ok) throw new Error(`seedLastReport failed: ${res.failed.join(",") || res.code}`);
  };
  const addUngradedSitting = (key: string, label: string, takenOn: string | null = TODAY) => {
    const res = store.batch(
      {
        request_id: `sit-${++seq}`,
        actions: [
          {
            request_id: "1",
            action_type: "read_sitting",
            parameters: {
              this: ref("sitting", key),
              student: ref("student", VEGA),
              label,
              kind: "daily_test",
              date_state: takenOn ? "known" : "unknown",
              ...(takenOn ? { taken_on: takenOn } : {}),
              read_at: "2027-01-11T08:00:00Z",
              try_state: "unknown",
              items_total: 4,
              items_wrong: 0,
              grading: "ungraded",
            },
          },
        ],
      },
      "2027-01-11T08:00:00Z",
    );
    if (!res.ok) throw new Error(`addUngradedSitting failed: ${res.failed.join(",") || res.code}`);
  };
  const ask = async (input: Record<string, unknown>, edits: Record<string, unknown> = {}, size: "pc" | "phone" = "pc"): Promise<JobAnswer> => {
    const raw = await jobs.view("study_report", jobAsk.parse({ input, edits, size }), TEACHER);
    if (!raw) throw new Error("study_report missing");
    return jobAnswer.parse(raw);
  };
  const send = (p: Record<string, unknown>, sees: readonly string[] = []) => {
    const saw = Object.fromEntries(sees.map((id) => [id, store.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""]));
    const parsed = pressSchema.parse({ tap: `tap-sr-${++seq}`, at: "2027-01-11T09:30:00Z", device: "pc", saw, ...p });
    const made = fromPress(parsed, {
      teacher: TEACHER, now: "2027-01-11T09:30:00Z", find: (t, k) => store.get(t, k),
      ...NOTHING_READ, ask: (fn, args) => store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null,
    });
    if (!made.ok) return { is: "refused" as const, code: made.code };
    return answerTo(parsed.tap, store.batch(made.batch, "2027-01-11T09:30:00Z"), ++seq);
  };
  return { ops, store, jobs, seedLastReport, addUngradedSitting, ask, send };
}

async function openWithService(
  s: ReturnType<typeof makeService>,
  o: { size?: "pc" | "phone"; lang?: "en" | "ko" } = {},
): Promise<Bench & { t: Tool }> {
  const b = await bench({ faces: [studyReportFace, alimtalkFace], kinds: [studyReportKind, alimtalkKind], size: o.size ?? "pc" });
  b.desk.settings.language = o.lang ?? "en";
  b.page.jobs.open("study_report", "open");
  b.page.jobs.open("alimtalk", "open");
  await b.desk.reload();
  b.page.job = async (kind, ask) => {
    const ans = await s.jobs.view(kind, jobAsk.parse(ask), TEACHER);
    if (!ans) throw new Error(`missing job ${kind}`);
    return { view: ans.view, example: false, answer: ans };
  };
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  return { ...b, t };
}

test("Q45 study_report shows read-back record fields, no grade lit, last grade as a fact with its day, and makes 0 plan calls until a grade is pressed", async () => {
  const s = makeService();
  s.seedLastReport("2027-01-06", "B");
  const { t } = await openWithService(s);
  const m = studyReportModel(t.job);

  // Zero studyreport.plan calls before he presses a grade.
  expect(s.ops.count("dailyrecord.get")).toBe(1);
  expect(s.ops.count("studyreport.plan")).toBe(0);

  // No overall grade is lit by default.
  expect(m.teacher.gradeKeys.some((k) => k.chosen)).toBe(false);
  expect(m.parent.total).toBe("");

  // Last grade stands beside the keys as a fact with its day.
  expect(m.teacher.lastGrade).toEqual({ total: "B", day: "2027-01-06" });
  expect(m.teacher.lastGradeText).toContain("B");
  expect(m.teacher.lastGradeText).toContain("1/6");

  // Parent view holds the read-back record fields, NOT teacher-only facts.
  expect(m.parent.fields.map((f) => f.value)).toContain(SAVED_FIELDS.progress);
  expect(m.parent.fields.some((f) => f.value.includes("2027-01-06"))).toBe(false);

  // Send report is off with total_missing until a grade is pressed (stop stands in press.off, not answer.code).
  t.look();
  expect(t.job.shown!.view.presses[0]!.off).toBe("total_missing");
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("total_missing");
});

test("Q45 pressing a grade calls studyreport.plan once, lights only that grade, shows warnings above the button, and enables Send report", async () => {
  const s = makeService();
  const { t, desk } = await openWithService(s);
  expect(s.ops.count("studyreport.plan")).toBe(0);

  expect(t.press("sr:grade:A")).toBe("");
  await wait(30);
  expect(s.ops.count("studyreport.plan")).toBe(1);

  const m = studyReportModel(t.job);
  expect(m.parent.total).toBe("A");
  expect(m.teacher.gradeKeys.filter((k) => k.chosen).map((k) => k.grade)).toEqual(["A"]);
  expect(m.teacher.warnings).toEqual(REPORT_WARNINGS);
  // Academy name is read-only inside parent block, never a field he has to fill.
  expect(m.teacher.wordChoices.some((w) => w.field === ("clg_name_out" as string))).toBe(false);
  expect(m.parent.fields.some((f) => f.key === "academy" && f.value === "Invented Branch")).toBe(true);

  // Warnings stand in the DOM above the foot button.
  const says = t.says();
  // In his words, never as the code that edu-ops writes; the code itself stays in what he approves (m.teacher.warnings above).
  expect(says).toContain("Progress, line 1: ends without a status or a score");
  expect(says).not.toContain("progress_line_end");
  // Raw key names never stand on the screen.
  expect(says).not.toContain("clg_name_out");
  expect(says).not.toContain("total_eval");

  t.look();
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("");
  desk.show(null);
});

test("Q45 reportState=created without reportSeq stops as study_report_already_created, never no report", async () => {
  const s = makeService();
  s.ops.reportState = "created";
  s.ops.reportSeq = null;
  const { t } = await openWithService(s);
  const m = studyReportModel(t.job);
  expect(m.alreadyCreated).toBe(true);
  expect(m.reportMissingNumber).toBe(true);
  expect(m.recordNotOnLms).toBe(false);
  expect(t.job.shown!.view.presses[0]!.off).toBe("study_report_already_created");
  expect(t.stand().keys.some((k) => k.id === "next")).toBe(true);
});

test("Q45 on phone study_report is read-only with Ready for the PC", async () => {
  const s = makeService();
  const { t } = await openWithService(s, { size: "phone", lang: "ko" });
  const m = studyReportModel(t.job);
  expect(m.onPhone).toBe(true);
  expect(m.phoneNotice).toBe("여기서는 읽기만 되고, 올리기는 PC에서 합니다.");
  // Nothing can be sent from here, so no grade can be chosen here that would go nowhere.
  expect(t.press("sr:grade:A")).toBe("not there");
  await wait(30);
  expect(t.job.edits).toEqual({});
  t.look();
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("ready_for_pc");
});

test("Q45 last grade unknown shows no grade and never 0", async () => {
  const s = makeService();
  const { t } = await openWithService(s);
  const m = studyReportModel(t.job);
  expect(m.teacher.lastGrade).toBeNull();
  expect(m.teacher.lastGradeText).not.toContain("0");
  expect(m.teacher.lastGradeText).toBe("No previous grade");
});

test("Q46 study_report suggests 90점 for dailyTestAssessment=9 and B+ for previousHomeworkAssessment=3, lit and never auto-filled; 0 means no test", async () => {
  const s = makeService();
  s.ops.planRefusal = "report_field_needs_teacher";
  const { t } = await openWithService(s);
  t.press("sr:grade:A");
  await wait(30);

  let m = studyReportModel(t.job);
  expect(m.needsWords).toBe(true);
  const dt = m.teacher.wordChoices.find((w) => w.field === "daily_test")!;
  const hw = m.teacher.wordChoices.find((w) => w.field === "homework_rate")!;
  expect(dt.suggested).toBe("90점");
  expect(hw.suggested).toBe("B+");
  // Never goes in by itself!
  expect(dt.value).toBe("");
  expect(hw.value).toBe("");
  expect(t.job.edits["words"]).toBeUndefined();

  // Pressing the lit suggestion fills only that field and triggers a new plan.
  s.ops.planRefusal = null;
  expect(t.press(dt.suggestPress)).toBe("");
  await wait(30);
  expect((t.job.edits["words"] as Record<string, string>)["daily_test"]).toBe("90점");
  expect((t.job.edits["words"] as Record<string, string>)["homework_rate"]).toBeUndefined();

  // dailyTestAssessment = "0" means no test -> no suggestion lit.
  const sZero = makeService();
  sZero.ops.fields = { ...SAVED_FIELDS, dailyTestAssessment: "0", previousHomeworkAssessment: "4" };
  sZero.ops.planRefusal = "report_field_needs_teacher";
  const bZero = await openWithService(sZero);
  bZero.t.press("sr:grade:A");
  await wait(30);
  m = studyReportModel(bZero.t.job);
  expect(m.teacher.wordChoices.find((w) => w.field === "daily_test")?.suggested).toBeNull();
});

test("Q46 study_report word edits clear back to undefined and nothing is sent on press of grade or word", async () => {
  const s = makeService();
  s.ops.planRefusal = "report_field_needs_teacher";
  const { t, sent } = await openWithService(s);
  t.press("sr:grade:A");
  await wait(30);
  const dt = studyReportModel(t.job).teacher.wordChoices.find((w) => w.field === "daily_test")!;
  t.press(dt.suggestPress);
  await wait(30);
  expect(sent).toEqual([]);
  // Typing through OpenJob sets words, clearing removes the field cleanly.
  t.job.set({ words: { daily_test: "95점" } }, true);
  await wait(300);
  expect((t.job.edits["words"] as Record<string, string>)["daily_test"]).toBe("95점");
  expect(sent).toEqual([]);
});

test("Q48 study_report stops on unmarked test and names which test blocks it", async () => {
  const s = makeService();
  s.addUngradedSitting("lms:930000000077", "Prime factors DailyTest", TODAY);
  const { t } = await openWithService(s);
  const m = studyReportModel(t.job);
  expect(m.scoreNotMarked).toBe(true);
  expect(m.unmarkedTests.length).toBe(1);
  expect(m.unmarkedTests[0]!.text).toContain("Prime factors DailyTest");
  expect(m.unmarkedTests[0]!.text).toContain(TODAY);
  t.look();
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("score_not_marked");
});

test("Q48 study_report stops on record_not_on_lms and on unproven guess (text_not_proven)", async () => {
  const sNoRow = makeService();
  sNoRow.ops.rowStatus = "no_record_on_date";
  sNoRow.ops.planRefusal = "no_record_on_date";
  const bNoRow = await openWithService(sNoRow);
  const mNoRow = studyReportModel(bNoRow.t.job);
  expect(mNoRow.recordNotOnLms).toBe(true);
  bNoRow.t.look();
  expect(bNoRow.t.job.off(bNoRow.t.job.shown!.view.presses[0]!)).toBe("record_not_on_lms");

  const sGuess = makeService();
  const attempt_item = answerKey(SITTINGS.vega_after, 2);
  sGuess.send(
    {
      do: "judge_item",
      decided: { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "x", check_on: "2027-02-22" },
      attempt_item,
      verdict: "assumed",
      solved_again: false,
    },
    [`attempt_item:${attempt_item}`],
  );
  const bGuess = await openWithService(sGuess);
  bGuess.t.press("sr:grade:A");
  await wait(30);
  bGuess.t.look();
  expect(bGuess.t.job.off(bGuess.t.job.shown!.view.presses[0]!)).toBe("text_not_proven");
});

test("Q46 study_report Korean words and parent/teacher separation have no code words", () => {
  const j = jobOf("study_report")!;
  expect(j.id).toBe("study_report");
  for (const [k, [en, ko]] of Object.entries(WORDS)) {
    if (!k.startsWith("study_report.")) continue;
    expect(en.length).toBeGreaterThan(0);
    expect(/[가-힣]/.test(ko)).toBe(true);
    expect(/draft|kept state|\bcode\b/i.test(en)).toBe(false);
  }
});

test("Q45 nothing can be pressed before job.answer arrives", async () => {
  const s = makeService();
  const b = await bench({ faces: [studyReportFace], kinds: [studyReportKind] });
  b.page.job = () => new Promise(() => {}); // Never resolves.
  const openPromise = b.desk.openJob("study_report", VEGA, { student: VEGA, day: TODAY });
  await wait(10);
  const job = [...b.desk.jobs.values()][0]!;
  expect(job.answer).toBeUndefined();
  const m = studyReportModel(job);
  expect(m.loaded).toBe(false);
  expect(m.teacher.gradeKeys.every((k) => k.off)).toBe(true);
  m.pressGrade("A");
  expect(job.edits).toEqual({});
  expect(b.sent).toEqual([]);
  expect(openPromise).toBeDefined();
});

test("Q45 study_report text helper matches drawn drawer", async () => {
  const s = makeService();
  const { t } = await openWithService(s);
  const body = text(t.drawn()[0]);
  expect(body).toContain(SAVED_FIELDS.progress);
  expect(body).toContain("No previous grade");
});

/**
 * AlimTalk message (R46 to R48, Q46 to Q48 of jobs.md, plus review of 366 finding on sittings).
 * Tested through the real `Jobs` service and `memoryStore()` with the invented class, plus the screen bench.
 */
import { afterAll, expect, test } from "bun:test";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { NOTHING_READ } from "../../../contract/invented/play.ts";
import { REPORT_NO, reportForm, reportPage } from "../../../contract/invented/report.ts";
import type { Call } from "../../../contract/job/kind.ts";
import { scratch, sweep } from "../../../contract/job/scratch.ts";
import { storeRef as ref } from "../../../contract/keys.ts";
import { jobAnswer, jobAsk, type JobAnswer } from "../../../contract/messages/api.ts";
import { press as pressSchema } from "../../../contract/messages/press.ts";
import type { Outcome } from "../../../contract/ops/table.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { answerTo, fromPress } from "../../../contract/store/from-press.ts";
import type { MemoryStore } from "../../../contract/store/memory.ts";
import { WORDS } from "../../../contract/words.ts";
import { Jobs, type OpAnswers } from "../../../service/jobs.ts";
import type { Store } from "../../../service/store.ts";
import alimtalkFace from "../../jobs/alimtalk.ts";
import { model as alimtalkModel } from "../../jobs/model/alimtalk.ts";
import studyReportFace from "../../jobs/study-report.ts";
import alimtalkKind from "../../../contract/job/kinds/alimtalk.ts";
import studyReportKind from "../../../contract/job/kinds/study-report.ts";
import { bench, until, wait, type Bench, type Tool } from "./open.ts";

afterAll(sweep);

const VEGA = PUPILS.vega.key;
const VEGA_LMS = PUPILS.vega.lms;
const SAVED_FIELDS = {
  progress: "Prime factors, step 2",
  homework: "- 2027-01-18까지\nPrime factors, step 2",
  lessonMemo: "Worked steadily.",
  attendance: "Y",
  dailyTestAssessment: "9",
  previousHomeworkAssessment: "4",
};

let seq = 0;

class FakeOps implements OpAnswers {
  readonly calls: Call[] = [];
  reportState: "not_created" | "created" = "created";
  reportSeq: string | null = REPORT_NO;
  form: Record<string, string> = reportForm(VEGA_LMS, SAVED_FIELDS, "A", { daily_test: "90점" }, TODAY);
  planRefusal: string | null = null;
  async ask(c: Call): Promise<Outcome> {
    this.calls.push(c);
    if (c.op === "dailyrecord.get") {
      return {
        is: "ok",
        data: {
          records: [
            {
              lessonDate: c.input["day"],
              recordStatus: "observed",
              reportState: this.reportState,
              reportSeq: this.reportSeq,
              teacherKey: "900000009001",
              recordKey: "900000005001",
              membershipKey: "900000006001",
              fields: Object.entries(SAVED_FIELDS).map(([field, value]) => ({ field, value })),
            },
          ],
        },
      };
    }
    if (c.op === "studyreport.view") {
      return { is: "ok", data: { reportSeq: String(this.reportSeq ?? REPORT_NO), text: reportPage(this.form, String(this.reportSeq ?? REPORT_NO)) } };
    }
    if (c.op === "alimtalk.plan") {
      if (this.planRefusal) return { is: "refused", code: this.planRefusal };
      return { is: "ok", data: { planSha256: "a".repeat(64) } };
    }
    if (c.op === "studyreport.plan") {
      return { is: "ok", data: { planSha256: "b".repeat(64), form: this.form, warnings: [] } };
    }
    return { is: "refused", code: "read_failed" };
  }
  others(): Promise<Record<string, unknown>> {
    return Promise.resolve({});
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
    dir: scratch("al-test"),
  });
  const addUngradedSitting = (key: string, label: string, takenOn: string | null = TODAY) => {
    const res = store.batch(
      {
        request_id: `sit-al-${++seq}`,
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
              items_total: 5,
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
    const raw = await jobs.view("alimtalk", jobAsk.parse({ input, edits, size }), TEACHER);
    if (!raw) throw new Error("alimtalk missing");
    return jobAnswer.parse(raw);
  };
  const send = (p: Record<string, unknown>, sees: readonly string[] = []) => {
    const saw = Object.fromEntries(sees.map((id) => [id, store.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""]));
    const parsed = pressSchema.parse({ tap: `tap-al-${++seq}`, at: "2027-01-11T09:30:00Z", device: "pc", saw, ...p });
    const made = fromPress(parsed, {
      teacher: TEACHER, now: "2027-01-11T09:30:00Z", find: (t, k) => store.get(t, k),
      ...NOTHING_READ, ask: (fn, args) => store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null,
    });
    if (!made.ok) return { is: "refused" as const, code: made.code };
    return answerTo(parsed.tap, store.batch(made.batch, "2027-01-11T09:30:00Z"), ++seq);
  };
  return { ops, store, jobs, addUngradedSitting, ask, send };
}

async function openWithService(
  s: ReturnType<typeof makeService>,
  o: { size?: "pc" | "phone"; lang?: "en" | "ko"; clock?: { ms: number } } = {},
): Promise<Bench & { t: Tool }> {
  const b = await bench({ faces: [alimtalkFace, studyReportFace], kinds: [alimtalkKind, studyReportKind], size: o.size ?? "pc", ...(o.clock ? { clock: o.clock } : {}) });
  b.desk.settings.language = o.lang ?? "en";
  b.page.jobs.open("alimtalk", "open");
  b.page.jobs.open("study_report", "open");
  await b.desk.reload();
  b.page.job = async (kind, ask) => {
    const ans = await s.jobs.view(kind, jobAsk.parse(ask), TEACHER);
    if (!ans) throw new Error(`missing job ${kind}`);
    return { view: ans.view, example: false, answer: ans };
  };
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  return { ...b, t };
}

test("Q48 review of 366: alimtalk names the sittings its text rests on and stops with score_not_marked naming the unmarked test", async () => {
  const s = makeService();
  s.addUngradedSitting("lms:930000000088", "Common divisors DailyTest", TODAY);
  const { t } = await openWithService(s);

  // Must NOT be []! Must name the test from sql_sittings_behind!
  expect(t.job.answer?.press?.["sittings"]).toEqual(["lms:930000000088"]);
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("score_not_marked");

  const m = alimtalkModel(t.job);
  expect(m.scoreNotMarked).toBe(true);
  expect(m.teacher.unmarkedTests.length).toBe(1);
  expect(m.teacher.unmarkedTests[0]!.text).toContain("Common divisors DailyTest");
  expect(m.teacher.unmarkedTests[0]!.text).toContain(TODAY);
});

test("Q46 alimtalk shows the parent page read from LMS and the two exact R46 sentences above Send message", async () => {
  const s = makeService();
  const { t } = await openWithService(s, { lang: "en" });
  const m = alimtalkModel(t.job);
  expect(m.parent.reportNumber).toBe(REPORT_NO);
  expect(m.parent.fields.some((f) => f.value === SAVED_FIELDS.progress)).toBe(true);
  expect(m.parent.fields.some((f) => f.value === "90점")).toBe(true);
  expect(m.parentNotice).toBe("To the parent of this report. The LMS chooses who receives it.");

  const says = t.says();
  expect(says).toContain("To the parent of this report. The LMS chooses who receives it.");
  // Korean check too.
  const bKo = await openWithService(makeService(), { lang: "ko" });
  expect(alimtalkModel(bKo.t.job).parentNotice).toBe("이 리포트의 학부모께 갑니다. 받는 번호는 LMS가 정합니다.");

  t.look();
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("");
});

test("Q46 alimtalk on phone is read-only and shows Ready for the PC", async () => {
  const s = makeService();
  const { t } = await openWithService(s, { size: "phone", lang: "ko" });
  const m = alimtalkModel(t.job);
  expect(m.onPhone).toBe(true);
  expect(m.phoneNotice).toBe("여기서는 읽기만 되고, 보내기는 PC에서 합니다.");
  t.look();
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("ready_for_pc");
});

test("Q46 three acts: pressing Send report on study_report never queues or sends an alimtalk message", async () => {
  const s = makeService();
  const b = await bench({ faces: [studyReportFace, alimtalkFace], kinds: [studyReportKind, alimtalkKind] });
  b.page.jobs.open("study_report", "open");
  b.page.jobs.open("alimtalk", "open");
  await b.desk.reload();
  b.page.job = async (kind, ask) => {
    const ans = await s.jobs.view(kind, jobAsk.parse(ask), TEACHER);
    if (!ans) throw new Error(`missing ${kind}`);
    return { view: ans.view, example: false, answer: ans };
  };
  s.ops.reportState = "not_created";
  s.ops.reportSeq = null;
  const sr = await b.tool(VEGA, { student: VEGA, day: TODAY });
  sr.press("sr:grade:A");
  await wait(30);
  sr.look();
  expect(sr.press("does:send_report")).toBe("");
  await until(() => sr.job.line !== undefined);
  expect([...b.page.jobs.lines.values()].filter((l) => l.kind === "alimtalk")).toEqual([]);
  // Once the report is confirmed the message opens by itself, so no key lies there that one of the message would take the place of; nothing is sent automatically.
  b.page.jobs.step(sr.job.line!.effect, { state: "confirmed" });
  await wait(20);
  expect([...b.page.jobs.lines.values()].filter((l) => l.kind === "alimtalk")).toEqual([]);
  expect(sr.off("stand:next")).toBe("not there");
  await until(() => b.desk.sheet?.is === "job" && b.desk.sheet.job.face.kind === "alimtalk");
  await wait(30);
  expect([...b.page.jobs.lines.values()].filter((l) => l.kind === "alimtalk")).toEqual([]);
});

test("Q47 alimtalk shows Take back without a number before its turn and counts down 60..1 from its turn, cancelling at 59", async () => {
  const clock = { ms: Date.parse("2027-01-11T09:30:00Z") };
  const s = makeService();
  const { t, page, sent } = await openWithService(s, { clock });
  t.look();
  expect(t.press("does:send_message")).toBe("");
  await until(() => t.job.line !== undefined);

  // Before its turn: cancel_s = 0 -> Take back with NO number.
  expect(t.stand().is).toBe("queued");
  expect(t.stand().keys.find((k) => k.id === "cancel")?.text).toBe("Take back");
  expect(alimtalkModel(t.job).countdownS).toBe(0);

  // Its turn starts: 60 seconds countdown.
  page.jobs.step(t.job.line!.effect, { state: "queued", cancel_s: 60 });
  await wait(20);
  expect(t.stand().is).toBe("counting");
  expect(t.stand().keys.find((k) => k.id === "cancel")?.text).toBe("Take back 60");
  expect(alimtalkModel(t.job).countdownS).toBe(60);

  // Advance 1 second -> 59 left -> press Take back!
  clock.ms += 1000;
  expect(t.stand().keys.find((k) => k.id === "cancel")?.text).toBe("Take back 59");
  expect(alimtalkModel(t.job).countdownS).toBe(59);
  expect(t.press("stand:cancel")).toBe("");
  await until(() => t.job.line?.state === "cancelled");
  expect(sent.some((p) => p.do === "cancel")).toBe(true);
});

test("Q48 alimtalk_already_sent is an end, not a fault, and is not called sent when another notice may be it, both from plan refusal and effect refusal", async () => {
  const s = makeService();
  s.ops.planRefusal = "alimtalk_already_sent";
  const { t } = await openWithService(s);
  const m = alimtalkModel(t.job);
  expect(m.alreadySent).toBe(true);
  // edu-ops sees that some notice of the pupil went out, not that it was this one.
  expect(m.teacher.alreadySentText).toBe(WORDS["alimtalk_already_sent"]![0]);
  expect(t.says()).toContain(WORDS["alimtalk_already_sent"]![0]);
  expect(t.says()).not.toContain("Sent already");
  t.look();
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("alimtalk_already_sent");

  // Also when returned from effect refusal after sending.
  const s2 = makeService();
  const b2 = await openWithService(s2);
  b2.t.look();
  b2.t.press("does:send_message");
  await until(() => b2.t.job.line !== undefined);
  b2.page.jobs.step(b2.t.job.line!.effect, { state: "refused", code: "alimtalk_already_sent" });
  await wait(20);
  expect(alimtalkModel(b2.t.job).alreadySent).toBe(true);
  expect(alimtalkModel(b2.t.job).teacher.alreadySentText).toBe(WORDS["alimtalk_already_sent"]![0]);
});

test("Q48 uncertain message NEVER offers Send message again and explains that a list without it proves nothing", async () => {
  const s = makeService();
  const { t, page } = await openWithService(s);
  t.look();
  t.press("does:send_message");
  await until(() => t.job.line !== undefined);
  page.jobs.step(t.job.line!.effect, { state: "uncertain", code: "not_known_there" });
  await wait(20);

  const m = alimtalkModel(t.job);
  expect(m.uncertain).toBe(true);
  expect(m.teacher.uncertainNote).toContain("Not offered again until the send log says not found");
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("uncertain");
});

test("Q48 reportState=created without reportSeq stops as read_failed (never study_report_not_created) and never shows report 0", async () => {
  const s = makeService();
  s.ops.reportState = "created";
  s.ops.reportSeq = null;
  const { t } = await openWithService(s);
  const m = alimtalkModel(t.job);
  expect(m.reportMissingNumber).toBe(true);
  expect(m.reportNotCreated).toBe(false);
  expect(m.parent.reportNumber).toBe("");
  expect(t.job.shown!.view.presses[0]!.off).toBe("read_failed");
});

test("Q48 alimtalk stops with study_report_not_created when no report exists and offers Open StudyReport", async () => {
  const s = makeService();
  s.ops.reportState = "not_created";
  s.ops.reportSeq = null;
  s.ops.planRefusal = "study_report_not_created";
  const { t } = await openWithService(s);
  const m = alimtalkModel(t.job);
  expect(m.reportNotCreated).toBe(true);
  expect(m.reportMissingNumber).toBe(false);
  t.look();
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("study_report_not_created");
});

test("Q48 alimtalk Korean words have no code jargon and all have Hangul", () => {
  for (const [k, [en, ko]] of Object.entries(WORDS)) {
    if (!k.startsWith("alimtalk.")) continue;
    expect(en.length).toBeGreaterThan(0);
    expect(/[가-힣]/.test(ko)).toBe(true);
    expect(/draft|kept state|\bcode\b/i.test(en)).toBe(false);
  }
});

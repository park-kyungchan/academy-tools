/**
 * The two harms of the report and its message (R45 to R48 of jobs.md): a parent reads something false, and a message goes out twice.
 * Through the real service with an LMS that is late, silent, changed by another hand, or has two records for one day.
 */
import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { REPORT_NO, reportForm, reportPage } from "../../../contract/invented/report.ts";
import type { Call } from "../../../contract/job/kind.ts";
import { scratch, sweep } from "../../../contract/job/scratch.ts";
import { jobAsk, type JobAnswer } from "../../../contract/messages/api.ts";
import type { Outcome } from "../../../contract/ops/table.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { say, WORDS } from "../../../contract/words.ts";
import { Jobs } from "../../../service/jobs.ts";
import type { Store } from "../../../service/store.ts";
import alimtalkKind from "../../../contract/job/kinds/alimtalk.ts";
import studyReportKind from "../../../contract/job/kinds/study-report.ts";
import alimtalkFace from "../../jobs/alimtalk.ts";
import studyReportFace from "../../jobs/study-report.ts";
import type { Node0 } from "../../dom.ts";
import { layoutOf } from "../../layout.ts";
import { drawer } from "../../views/rest.ts";
import { goingOut, leaving } from "../../views/going.ts";
import { tagOf } from "../../views/lane.ts";
import { all, bench, text, until, wait } from "./open.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

afterAll(sweep);
const VEGA = PUPILS.vega.key, LMS = PUPILS.vega.lms, INPUT = { student: VEGA, day: TODAY };
const SAVED: Record<string, string> = { progress: "Prime factors, step 2", homework: "Step 3 until Monday", lessonMemo: "Worked steadily.", attendance: "Y", dailyTestAssessment: "9", previousHomeworkAssessment: "4" };
const AWAY: Outcome = { is: "refused", code: "lms_silent", away: true };

interface Row { fields: Record<string, string>; report?: string; number?: string }
/** The LMS as a test wants it: its rows, what it refuses, what it never answers, and what our own store says of the last message. */
class Lms {
  rows: Row[] = [{ fields: { ...SAVED } }];
  form = reportForm(LMS, SAVED, "A", { daily_test: "90점" }, TODAY);
  no: Partial<Record<Call["op"], string>> = {};
  silent = new Set<string>(); hangs = new Set<string>();
  last: Record<string, unknown>[] = [];
  readonly calls: Call[] = [];
  readonly #waiting: (() => void)[] = [];
  answer(): void { this.hangs.clear(); for (const go of this.#waiting.splice(0)) go(); }
  async ask(c: Call): Promise<Outcome> {
    this.calls.push(c);
    if (this.hangs.has(c.op)) await new Promise<void>((r) => this.#waiting.push(r));
    if (this.silent.has(c.op)) return AWAY;
    const no = this.no[c.op];
    if (no) return { is: "refused", code: no };
    if (c.op === "dailyrecord.get") return { is: "ok", data: { records: this.rows.map((r, i) => ({ lessonDate: c.input["day"], recordStatus: "observed", reportState: r.report ? "created" : "not_created", reportSeq: r.report ?? null, teacherKey: "900000009001", recordKey: r.number ?? `90000000500${i + 1}`, membershipKey: "900000006001", fields: Object.entries(r.fields).map(([field, value]) => ({ field, value })) })) } };
    if (c.op === "studyreport.plan") {
      const words = c.input["fields"] ? (JSON.parse(readFileSync(String(c.input["fields"]), "utf8")) as Record<string, string>) : {};
      return { is: "ok", data: { planSha256: "b".repeat(64), form: reportForm(LMS, this.rows[0]!.fields, c.input["total"] as "A", words, TODAY), warnings: [] } };
    }
    if (c.op === "studyreport.view") return { is: "ok", data: { text: reportPage(this.form, String(c.input["report"])) } };
    if (c.op === "alimtalk.plan") return { is: "ok", data: { planSha256: "a".repeat(64) } };
    return AWAY;
  }
}
function serve(lms: Lms): { jobs: Jobs; view: (kind: string, edits?: object) => Promise<JobAnswer> } {
  const s = memoryStore(), store: Store = {
    get: (t, k) => Promise.resolve(s.get(t, k)), fn: (name, args) => Promise.resolve(name === "sql_last_effect" && args["kind"] === "alimtalk" ? lms.last : s.fn(name, args)), was: (t, k, r) => Promise.resolve(s.was(t, k, r)),
    any: () => Promise.resolve(true), naming: () => Promise.resolve([]), batch: (b) => Promise.resolve(s.batch(b, "2027-01-11T09:30:00Z")), applied: () => Promise.resolve(false), lastSeq: () => Promise.resolve(0),
  };
  const jobs = new Jobs({ store, ops: { ask: (c) => lms.ask(c), others: () => Promise.resolve({}) }, now: () => Date.parse("2027-01-11T09:30:00Z"), dir: scratch("harms") });
  return { jobs, view: async (kind, edits = {}) => (await jobs.view(kind, jobAsk.parse({ input: INPUT, edits, size: "pc" }), TEACHER)) as JobAnswer };
}
async function open(kind: "study_report" | "alimtalk", lms: Lms, lang: "en" | "ko" = "ko") {
  const s = serve(lms), faces = kind === "alimtalk" ? [alimtalkFace, studyReportFace] : [studyReportFace, alimtalkFace];
  const b = await bench({ faces, kinds: [studyReportKind, alimtalkKind] });
  b.desk.settings.language = lang;
  b.page.jobs.open("study_report", "open"); b.page.jobs.open("alimtalk", "open");
  await b.desk.reload();
  b.page.job = async (k, a) => { const x = (await s.jobs.view(k, jobAsk.parse(a), TEACHER))!; return { view: x.view, example: false, answer: x }; };
  return { ...b, s, t: await b.tool(VEGA, INPUT) };
}
const created = (lms: Lms): Lms => { lms.rows[0]!.report = REPORT_NO; return lms; };

test("late: while the LMS prepares the plan, what he read stays on the page, another grade can be pressed, and nothing can be sent", async () => {
  const lms = new Lms(), { t } = await open("study_report", lms);
  lms.hangs.add("studyreport.plan");
  expect(t.press("sr:grade:A")).toBe("");
  await until(() => t.job.answer?.code === "reading");
  expect(t.says()).toContain(SAVED["lessonMemo"]!);
  expect(t.off("sr:grade:B")).toBeUndefined();
  if (t.job.shown!.view.presses[0]) expect(t.job.off(t.job.shown!.view.presses[0])).not.toBe("");
  lms.answer();
});

test("silent: an LMS that gives no answer shows no empty report, says so, and is asked again by one press", async () => {
  for (const kind of ["study_report", "alimtalk"] as const) {
    const lms = kind === "alimtalk" ? created(new Lms()) : new Lms();
    lms.silent.add("dailyrecord.get");
    const { t } = await open(kind, lms);
    await until(() => t.job.answer?.code !== "reading" && t.job.shown !== null);
    expect(t.says()).not.toContain(say("study_report.parent_view", "ko"));
    expect(t.drawn().some((n) => String(n.props["data-press"]).startsWith("sr:grade:") && !n.props["aria-disabled"])).toBe(false);
    lms.silent.clear();
    const asked = lms.calls.length;
    expect(t.press("report:again")).toBe("");
    await until(() => t.says().includes(SAVED["lessonMemo"]!));
    expect(lms.calls.length).toBeGreaterThan(asked);
  }
});

test("two records of one day: nobody guesses which is meant, and neither stands there as what the parent reads", async () => {
  const lms = new Lms();
  lms.rows = [{ fields: { ...SAVED, lessonMemo: "The first of two." } }, { fields: { ...SAVED, lessonMemo: "The second of two." } }];
  const a = await open("study_report", lms);
  expect(a.t.job.shown!.view.presses[0]!.off).toBe("report_target_ambiguous");
  expect(a.t.says()).not.toContain("of two.");
  // Two reports, or one record with a report and one without: a message could tell of the wrong one, and "make the report first" would be false.
  lms.rows = [{ fields: SAVED }, { fields: SAVED, report: REPORT_NO }];
  const b = await open("alimtalk", lms);
  expect(b.t.job.shown!.view.presses[0]!.off).toBe("report_target_ambiguous");
  expect(b.t.says()).toContain(say("report_target_ambiguous", "ko"));
});

test("a report that stands there already: the record of today is not shown as what the parent reads", async () => {
  const lms = created(new Lms());
  lms.rows[0]!.fields = { ...SAVED, lessonMemo: "Corrected after the report." };
  const { t } = await open("study_report", lms);
  expect(t.says()).not.toContain("Corrected after the report.");
  expect(t.stand().keys.some((k) => k.id === "next")).toBe(true);
});

test("record changed after the report: the message shows the report as it stands, and says which line the record has otherwise", async () => {
  const lms = created(new Lms());
  lms.rows[0]!.fields = { ...SAVED, lessonMemo: "Corrected after the report." };
  const { t } = await open("alimtalk", lms);
  const says = t.says();
  expect(says).toContain(SAVED["lessonMemo"]!);
  expect(says).toContain("Corrected after the report.");
  expect(says).toContain(say("alimtalk.record_differs", "ko"));
  // Nothing differs: not a word of it.
  expect((await open("alimtalk", created(new Lms()))).t.says()).not.toContain(say("alimtalk.record_differs", "ko"));
});

test("twice: our own store knows the message of this very report went out, so the draft stops, also when edu-ops would send", async () => {
  const lms = created(new Lms()), sent = (report: string, day: string) => [{ key: "e-1", day, recipient: "lms:parent-of-report", content: JSON.stringify({ report, mode: "immediate", shows: {} }), settled_at: "2027-01-11T09:20:00Z" }];
  lms.last = sent(REPORT_NO, TODAY);
  expect((await serve(lms).view("alimtalk")).view.presses[0]!.off).toBe("alimtalk_already_sent");
  // A report made anew has another number and its parent was not told of it; nor does the message of another day count.
  lms.last = sent("930000000099", TODAY);
  expect((await serve(lms).view("alimtalk")).view.presses[0]!.off).toBeUndefined();
  lms.last = sent(REPORT_NO, "2027-01-04");
  expect((await serve(lms).view("alimtalk")).view.presses[0]!.off).toBeUndefined();
});

test("twice: the page that has just seen its message confirmed gives no second press, before and after it reads anew", async () => {
  const lms = created(new Lms()), { t, page, sent } = await open("alimtalk", lms);
  t.look();
  await until(() => t.off("does:send_message") === undefined);
  expect(t.press("does:send_message")).toBe("");
  await until(() => t.job.line !== undefined);
  page.jobs.step(t.job.line!.effect, { state: "confirmed" });
  expect(t.off("does:send_message")).toBeDefined();
  await wait(60); t.look();
  expect(t.off("does:send_message")).toBeDefined();
  expect(sent.filter((p) => p.do === "approve_text").length).toBe(1);
});

test("sent from elsewhere: it is not said that the parent has it, for the LMS cannot tell this message from another one", async () => {
  const lms = created(new Lms());
  lms.no["alimtalk.plan"] = "alimtalk_already_sent";
  const { t } = await open("alimtalk", lms);
  expect(t.says()).not.toContain(say("alimtalk.already_sent_end", "ko"));
  expect(t.says()).toContain(say("alimtalk_already_sent", "ko"));
  expect(t.off("does:send_message")).toBeDefined();
});

test("twice: told that some message is there after he pressed, the drawer has no key that would send once more", async () => {
  const { t, page } = await open("alimtalk", created(new Lms()));
  t.look();
  await until(() => t.off("does:send_message") === undefined);
  t.press("does:send_message");
  await until(() => t.job.line !== undefined);
  page.jobs.step(t.job.line!.effect, { state: "refused", code: "alimtalk_already_sent" });
  await wait(60); t.look();
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("alimtalk_already_sent");
  expect(t.press("does:send_message")).toBe("not there");
});

test("taken back in time: the drawer does not go on saying that the message waits for its turn", async () => {
  const { t, page } = await open("alimtalk", created(new Lms()));
  t.look();
  await until(() => t.off("does:send_message") === undefined);
  t.press("does:send_message");
  await until(() => t.job.line !== undefined);
  page.jobs.step(t.job.line!.effect, { state: "queued", cancel_s: 60 });
  await until(() => t.stand().is === "counting");
  expect(t.press("stand:cancel")).toBe("");
  await until(() => t.job.line?.state === "cancelled");
  expect(t.stand().is).toBe("idle");
  expect(t.says()).toContain(say("alimtalk.taken_back", "ko"));
  expect(t.says()).not.toContain(say("queued", "ko"));
});

test("every block that he approves has its place on the drawer, and whom the message goes to stands on the door", async () => {
  for (const kind of ["study_report", "alimtalk"] as const) {
    const { t } = await open(kind, kind === "alimtalk" ? created(new Lms()) : new Lms());
    const all = t.job.shown!.view.pages.flatMap((p) => p.blocks), drawn = new Set([...JSON.stringify(t.drawn()).matchAll(/"data-n":"?(\d+)/g)].map((m) => Number(m[1])));
    expect([...drawn].sort((a, b) => a - b)).toEqual(all.map((_, n) => n));
  }
});

test("a word he took from the record does not go out any more when the record says another grade", async () => {
  const lms = new Lms();
  expect((await serve(lms).view("study_report", { total: "A", words: { daily_test: "90점" } })).view.presses[0]!.off).toBeUndefined();
  lms.rows[0]!.fields = { ...SAVED, dailyTestAssessment: "7" };
  expect((await serve(lms).view("study_report", { total: "A", words: { daily_test: "90점" } })).view.presses[0]!.off).toBe("report_field_needs_teacher");
  lms.rows[0]!.fields = { ...SAVED, dailyTestAssessment: "0" };
  expect((await serve(lms).view("study_report", { total: "A", words: { daily_test: "90점" } })).view.presses[0]!.off).toBe("report_field_needs_teacher");
  // Words of his own are his: the record has no finer one.
  lms.rows[0]!.fields = { ...SAVED, dailyTestAssessment: "7" };
  expect((await serve(lms).view("study_report", { total: "A", words: { daily_test: "7점 만점에 5점" } })).view.presses[0]!.off).toBeUndefined();
});

test("absent: the page says so, and no score or homework is proposed for a pupil who was not there", async () => {
  const lms = new Lms();
  lms.rows[0]!.fields = { ...SAVED, attendance: "N" };
  const { t } = await open("study_report", lms);
  expect(t.says()).toContain(say("study_report.absent", "ko"));
  expect(t.says()).not.toContain("90점");
});

test("facts of the teacher stand beside the draft, never on the pages that he approves", async () => {
  const x = await serve(new Lms()).view("study_report"), words = x.view.pages.flatMap((p) => p.blocks).map((b) => b.word);
  expect(words.filter((w) => /last_grade|suggested|unmarked|no_report_number/.test(w))).toEqual([]);
  expect(x.beside).toMatchObject({ suggestions: expect.arrayContaining([{ field: "daily_test", word: "90점" }]), needs: ["daily_test"], absent: false });
});

test("every refusal of edu-ops that can stop a report or a message has a word", () => {
  for (const code of ["report_target_ambiguous", "report_control_missing", "dailyrecord_not_saved", "prior_teacher_scope_forbidden", "report_target_student_mismatch"]) expect(Object.hasOwn(WORDS, code)).toBe(true);
});

/** The report is up by a press in this drawer, and the message comes by itself. */
async function arrived(lms = new Lms()) {
  const b = await open("study_report", lms), { t, desk, page } = b;
  t.press("sr:grade:A"); await until(() => t.job.ready); t.look();
  await until(() => t.off("does:send_report") === undefined);
  t.press("does:send_report");
  await until(() => t.job.line !== undefined);
  created(lms);
  // The real service reads the LMS anew after an effect; the invented page knows nothing of this one, so it gets one that has read nothing yet.
  const anew = serve(lms);
  page.job = async (k, a) => { const x = (await anew.jobs.view(k, jobAsk.parse(a), TEACHER))!; return { view: x.view, example: false, answer: x }; };
  page.jobs.step(t.job.line!.effect, { state: "confirmed" });
  await until(() => t.job.line?.state === "confirmed");
  return { ...b, sheet: () => (desk.sheet?.is === "job" ? desk.sheet.job : null), draw: () => all(drawer(desk, layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 }))) };
}
const keysOf = (n: Node0[]): Node0[] => all(n.find((x) => x.tag === "footer")).filter((x) => x.tag === "button" && x.props["data-press"] !== undefined);

test("the message comes by itself: no key lies there before it, and none of its own takes a press until he can have read", async () => {
  const b = await arrived();
  // Nothing in the foot that the message would take the place of.
  expect(keysOf(b.t.drawn())).toEqual([]);
  expect(b.t.says()).toContain("Vega");
  await until(() => b.sheet()?.face.kind === "alimtalk");
  await until(() => b.draw().some((n) => n.props["data-press"] === "does:send_message"));
  const rest = b.draw().filter((n) => /^(does|stand|rp|al):/.test(String(n.props["data-press"])));
  expect(rest.length).toBeGreaterThan(1);
  for (const k of rest) { expect(k.props["aria-disabled"]).toBe("true"); k.props.press!(); }
  await wait(30);
  expect(b.sent.filter((p) => p.do === "leave_out" || (p.do === "approve_text" && "kind" in p && p.kind === "alimtalk"))).toEqual([]);
  await until(() => b.draw().every((n) => n.props["data-press"] !== "rp:leave" || !n.props["aria-disabled"]));
}, 8000);

test("whoever hammers on the place of the key sends nothing: each press makes it rest anew", async () => {
  const b = await arrived(), message = (): number => b.sent.filter((p) => p.do === "approve_text" && "kind" in p && p.kind === "alimtalk").length;
  await until(() => b.draw().some((n) => n.props["data-press"] === "does:send_message"));
  b.sheet()!.saw(b.sheet()!.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i));
  for (let i = 0; i < 15; i++) { b.draw().find((n) => n.props["data-press"] === "does:send_message")?.props.press!(); await wait(100); }
  expect(message()).toBe(0);
  await wait(900);
  b.sheet()!.saw(b.sheet()!.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i));
  await until(() => b.draw().some((n) => n.props["data-press"] === "does:send_message" && !n.props["aria-disabled"]));
  b.draw().find((n) => n.props["data-press"] === "does:send_message")!.props.press!();
  await until(() => message() === 1);
}, 12000);

test("he has gone elsewhere before the message comes: nothing opens over his work, and the way there has its key again", async () => {
  const { t, desk } = await arrived();
  t.drawn(); desk.show(null);
  await wait(850);
  expect(desk.sheet).toBeNull();
  expect(t.stand().keys.map((k) => k.id)).toContain("next");
}, 8000);

test("left out: the drawer stays, says of whom, offers no key that sends, and the same place takes it back", async () => {
  for (const kind of ["study_report", "alimtalk"] as const) {
    const { t, desk } = await open(kind, kind === "alimtalk" ? created(new Lms()) : new Lms()), what = kind === "alimtalk" ? "message" : "report", main = kind === "alimtalk" ? "does:send_message" : "does:send_report";
    t.drawn();
    expect(t.stand().keys.some((k) => k.id === "leave_out")).toBe(false);
    expect(t.press("rp:leave")).toBe("");
    expect(desk.sheet).not.toBeNull();
    expect(desk.isLeft(what, `${VEGA}|${TODAY}`)).toBe(true);
    expect(t.says()).toContain(say(`${kind}.left_of`, "ko").replace("{pupil}", desk.nameOf(VEGA)));
    expect(t.off(main)).toBe("not there");
    expect(t.off("rp:leave")).toBe("not there");
    expect(t.press("rp:leave-back")).toBe("");
    expect(desk.isLeft(what, `${VEGA}|${TODAY}`)).toBe(false);
    expect(t.off("rp:leave")).toBeUndefined();
  }
});

test("while a message counts he goes on to the next pupil, and it stays by name and with its key in the open tool and on the bed", async () => {
  const { t, page, desk } = await open("alimtalk", created(new Lms())), mira = PUPILS.mira.key;
  page.jobs.beside.unfinished = [{ what: "report", object: `${mira}|${TODAY}`, student: mira, day: TODAY }];
  await desk.reload();
  t.look(); await until(() => t.off("does:send_message") === undefined); t.press("does:send_message");
  await until(() => t.job.line !== undefined);
  page.jobs.step(t.job.line!.effect, { state: "queued", cancel_s: 60 });
  await until(() => t.stand().is === "counting");
  expect(t.stand().keys.map((k) => [k.id, k.text])).toEqual([["cancel", expect.stringContaining("60")], ["next", expect.stringContaining("Mira")]]);
  t.press("stand:next");
  await until(() => desk.sheet?.is === "job" && desk.sheet.job.subject === mira);
  const effect = t.job.line!.effect, there = text(leaving(desk, goingOut(desk)));
  expect(there).toContain("Vega"); expect(there).toContain("60");
  const key = all(leaving(desk, goingOut(desk))).find((n) => n.props["data-press"] === `going-back:${effect}`)!;
  key.props.press!();
  await until(() => t.job.line?.state === "cancelled");
  expect(goingOut(desk)).toEqual([]);
  // Taken back it is not forgotten: the bed says that it did not go, and leads to it.
  page.jobs.beside.unfinished = [{ what: "message", object: `${VEGA}|${TODAY}`, student: VEGA, day: TODAY }];
  await desk.reload();
  expect(tagOf(desk, desk.pupils().find((p) => p.key === VEGA)!)).toMatchObject({ word: "alimtalk", left: "not_out" });
  desk.leave("message", `${VEGA}|${TODAY}`, VEGA, true);
  expect(tagOf(desk, desk.pupils().find((p) => p.key === VEGA)!)?.word).not.toBe("alimtalk");
});

test("a message that he left out beforehand does not come by itself after the report", async () => {
  const lms = new Lms(), { t, desk, page } = await open("study_report", lms);
  desk.leave("message", `${VEGA}|${TODAY}`, VEGA, true);
  t.press("sr:grade:A"); await until(() => t.job.ready); t.look();
  await until(() => t.off("does:send_report") === undefined);
  t.press("does:send_report"); await until(() => t.job.line !== undefined);
  created(lms); page.jobs.step(t.job.line!.effect, { state: "confirmed" });
  await until(() => t.job.line?.state === "confirmed"); t.drawn(); await wait(850);
  expect(desk.sheet?.is === "job" && desk.sheet.job.face.kind).toBe("study_report");
}, 8000);

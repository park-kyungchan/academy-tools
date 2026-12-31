/** A job over HTTP: what is read once and what anew, the bound of bytes, the pages he saw, and the draft derived again at the press. */
import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PUPILS, SITTINGS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { REPORT_WARNINGS, reportForm } from "../../contract/invented/report.ts";
import { BOUNDS, jobAnswer, type JobAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../contract/messages/press.ts";
import type { Call } from "../../contract/job/kind.ts";
import { answerKey, recordKey } from "../../contract/keys.ts";
import type { Outcome } from "../../contract/ops/table.ts";
import type { OpAnswers } from "../jobs.ts";
import { House, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });
const said = { proposal_by: "nobody", seen: [], options: ["save"], blind: false, on_paper_first: false };
const saved = { progress: "Prime factors, step 2", attendance: "Y" };
const VEGA = { student: PUPILS.vega.key, day: TODAY };

/** A runner whose LMS holds one row, and a report once it is made. */
class Reads implements OpAnswers {
  readonly calls: Call[] = []; report = ""; slowMs = 0; no: Outcome | null = null;
  async ask(c: Call): Promise<Outcome> {
    this.calls.push(c);
    if (this.slowMs) await Bun.sleep(this.slowMs);
    if (this.no) return this.no;
    if (c.op === "dailyrecord.get") return { is: "ok", data: { records: [{ lessonDate: c.input["day"], recordStatus: "observed", reportState: this.report ? "created" : "not_created", ...(this.report ? { reportSeq: this.report, teacherKey: "1", recordKey: "2", membershipKey: "3" } : {}), fields: Object.entries(saved).map(([field, value]) => ({ field, value })) }] } };
    if (c.op === "studyreport.plan") {
      const words = c.input["fields"] ? JSON.parse(readFileSync(String(c.input["fields"]), "utf8")) as Record<string, string> : {};
      return { is: "ok", data: { form: reportForm(PUPILS.vega.lms, saved, c.input["total"] as "A", words), warnings: REPORT_WARNINGS } };
    }
    if (c.op === "alimtalk.plan") return this.report ? { is: "ok", data: { planSha256: "a".repeat(64) } } : { is: "refused", code: "study_report_not_created" };
    return { is: "refused", code: "read_failed" };
  }
  others(): Promise<Record<string, unknown>> { return Promise.resolve({}); }
  n(op: string): number { return this.calls.filter((c) => c.op === op).length; }
}
async function house(): Promise<{ h: House; r: Reads; view: (kind: string, input: object, edits?: object, size?: string) => Promise<JobAnswer>; send: (v: JobAnswer, tap: string, more?: object) => Promise<unknown> }> {
  const h = new House(), r = new Reads();
  houses.push(h);
  await h.open({ ops: r, draft: undefined, there: undefined });
  return {
    h, r, view: async (kind, input, edits = {}, size = "pc") => jobAnswer.parse(await (await h.ask(`/api/job/${kind}`, { body: { input, edits, size } })).json()),
    send: (v, tap, more = {}) => h.press(pressSchema.parse({ ...v.press, pages_shown: v.view.pages.length, saw: v.saw, tap, at: timeAt(1), device: "pc", decided: said, ...more })),
  };
}
const press = (h: House, p: object, sees: readonly string[] = []) => h.press(pressSchema.parse({ at: timeAt(1), device: "pc", saw: Object.fromEntries(sees.map((id) => [id, h.revision(id)])), ...p }) as Press);
const wrote = (h: House, tap: string, text: object) => press(h, { do: "write_record", tap, student: PUPILS.vega.key, day: TODAY, text }, [`lesson_record:${recordKey(PUPILS.vega.key, TODAY)}`]);

test("G4 an edit asks only for what it changes: another word of the report is planned anew, the row is not read again", async () => {
  const { r, view } = await house();
  const one = await view("study_report", VEGA, { total: "A" });
  expect([one.code, r.n("dailyrecord.get"), r.n("studyreport.plan")]).toEqual([undefined, 1, 1]);
  const two = await view("study_report", VEGA, { total: "A", words: { homework_rate: "most" } }), three = await view("study_report", VEGA, { total: "A", words: { homework_rate: "all" } });
  expect([r.n("dailyrecord.get"), r.n("studyreport.plan")]).toEqual([1, 3]);
  expect([two, three].map((v) => (v.content["form"] as Record<string, string>)["homework_rate"])).toEqual(["most", "all"]);
  await view("study_report", VEGA, { total: "A", words: { homework_rate: "most" } });
  expect(r.n("studyreport.plan")).toBe(3);
});

test("G4 after something of the pupil has changed the LMS is asked again: the message no longer says that there is no report", async () => {
  const { h, r, view } = await house();
  const before = await view("alimtalk", VEGA);
  expect(before.view.presses.find((p) => p.off)?.off).toBe("study_report_not_created");
  r.report = "940000000001";
  expect((await view("alimtalk", VEGA)).view.presses[0]!.off).toBe("study_report_not_created");
  // His report was read back, as the effects of the service hear it; here any change of this pupil stands for it.
  h.service.jobs.changed({ subject: PUPILS.vega.key });
  expect((await view("alimtalk", VEGA)).view.presses[0]?.off).not.toBe("study_report_not_created");
  const n = r.n("dailyrecord.get");
  h.service.jobs.changed({ subject: PUPILS.mira.key });
  await view("alimtalk", VEGA);
  expect(r.n("dailyrecord.get")).toBe(n);
  // A press that only keeps what he types changes nothing that was read.
  await wrote(h, "tap-write-1", { progress: "x" });
  await view("alimtalk", VEGA);
  expect(r.n("dailyrecord.get")).toBe(n);
  expect(await press(h, { do: "keep_note", tap: "tap-note-1", kind: "thought", way: "typed", text: "a thought", student: PUPILS.vega.key })).toMatchObject({ is: "kept" });
  await view("alimtalk", VEGA);
  expect(r.n("dailyrecord.get")).toBe(n + 1);
});

test("R58 the page is closed while it reads: nothing is lost, and the next page gets the draft without a second reading", async () => {
  const { h, r, view } = await house();
  r.slowMs = 200;
  const page = new AbortController(), gone = fetch("http://gang-a/api/job/study_report", { unix: h.settings.socket, method: "POST", signal: page.signal, headers: { "tailscale-user-login": "teacher@tailnet.invalid", origin: "https://gang-a.invalid" }, body: JSON.stringify({ input: VEGA, edits: { total: "A" } }) } as RequestInit).catch(() => null);
  await Bun.sleep(20); page.abort(); await gone;
  // Two pages ask while it reads: it is the same reading.
  expect((await Promise.all([view("study_report", VEGA, { total: "A" }), view("study_report", VEGA, { total: "A" })])).map((v) => [v.code, v.press])).toEqual([["reading", undefined], ["reading", undefined]]);
  await until("it is read", async () => (await view("study_report", VEGA, { total: "A" })).code === undefined);
  expect([r.n("dailyrecord.get"), r.n("studyreport.plan")]).toEqual([1, 1]);
  expect(readdirSync(join(h.settings.state)).includes("views") ? readdirSync(join(h.settings.state, "views")) : []).toEqual([]);
});

test("R58 with a record he reads his own text while the LMS is asked, and can press nothing of it", async () => {
  const { h, r, view } = await house();
  await wrote(h, "tap-write-2", { progress: "Common divisors", homework: "- step 1", lesson_memo: "", attendance: "Y" });
  r.slowMs = 300;
  const v = await view("daily_record", VEGA);
  expect([v.code, v.digest, v.press, v.view.presses[0]!.off, (v.content as { progress: string }).progress]).toEqual(["reading", "", undefined, "reading", "- Common divisors"]);
});

test("R58 the LMS is away: he hears why, and the next opening asks again", async () => {
  const { r, view } = await house();
  r.no = { is: "refused", code: "academy_transport_failed", away: true };
  expect(await view("study_report", VEGA, { total: "A" })).toMatchObject({ code: "academy_transport_failed", view: { presses: [] } });
  r.no = null;
  expect((await view("study_report", VEGA, { total: "A" })).code).toBeUndefined();
});

test("the service adds what the page cannot know: the number, the first day, the tests behind the text", async () => {
  const { h, view, r } = await house();
  h.behind.play.batch({ request_id: "a-test", actions: [{ request_id: "1", action_type: "read_sitting", parameters: { this: { object_type: "sitting", namespace: "academy", native_key: "lms:930000000001" }, student: { object_type: "student", namespace: "academy", native_key: PUPILS.vega.key }, label: "A test", kind: "daily_test", date_state: "known", taken_on: TODAY, read_at: timeAt(0), try_state: "unknown", items_total: 2, items_wrong: 1, wrong_unlisted: 1, grading: "ungraded" } }] }, timeAt(1));
  expect(h.behind.play.get("sitting", "lms:930000000001")).not.toBeNull();
  const v = await view("study_report", VEGA, { total: "A" });
  expect(v.press?.["sittings"]).toEqual(["lms:930000000001"]);
  expect(v.view.presses.find((p) => p.off)?.off).toBe("score_not_marked");
  expect(r.calls.every((c) => c.input["student"] === PUPILS.vega.lms)).toBe(true);
  // Spica's first lesson lies on the day before; a record of that day has no homework to grade.
  await press(h, { do: "write_record", tap: "tap-first-day", student: PUPILS.spica.key, day: PUPILS.spica.from, text: { progress: "x", homework: "", lesson_memo: "", previous_homework: "4" } }, [`lesson_record:${recordKey(PUPILS.spica.key, PUPILS.spica.from)}`]);
  expect((await view("daily_record", { student: PUPILS.spica.key, day: PUPILS.spica.from })).view.presses[0]!.off).toBe("first_day_has_no_homework_grade");
});

test("R48 a test that came in after he opened the report is found at the press, though the page does not name it", async () => {
  const { h, view, send } = await house(), v = await view("study_report", VEGA, { total: "A" });
  expect(v.press?.["sittings"]).toEqual([]);
  h.behind.play.batch({ request_id: "a-test", actions: [{ request_id: "1", action_type: "read_sitting", parameters: { this: { object_type: "sitting", namespace: "academy", native_key: "lms:930000000002" }, student: { object_type: "student", namespace: "academy", native_key: PUPILS.vega.key }, label: "A test", kind: "daily_test", date_state: "known", taken_on: TODAY, read_at: timeAt(0), try_state: "unknown", items_total: 1, items_wrong: 0, grading: "graded" } }] }, timeAt(1));
  expect(await send(v, "tap-late-test")).toMatchObject({ is: "refused", code: "sittings_not_named" });
  expect(await send(await view("study_report", VEGA, { total: "A" }), "tap-named-test")).toMatchObject({ is: "kept" });
});

test("R34 a guess that reached the store after he opened the text stops it at the press", async () => {
  const { h, view, send } = await house(), v = await view("study_report", VEGA, { total: "A" }), attempt_item = answerKey(SITTINGS.vega_after, 2);
  expect(await press(h, { do: "judge_item", tap: "tap-guess-3", decided: { ...said, options: ["done", "open"], expected: "x", check_on: "2027-02-22" }, attempt_item, verdict: "assumed", solved_again: false }, [`attempt_item:${attempt_item}`])).toMatchObject({ is: "kept" });
  expect(await send(v, "tap-over-guess")).toMatchObject({ is: "refused", code: "text_not_proven" });
});

test("R49 he approves only what he has seen to its last page: fewer pages than the view of this size has are refused", async () => {
  const { h, view, send } = await house();
  await wrote(h, "tap-write-3", { progress: "Common divisors", homework: "- step 1", lesson_memo: "Quiet", attendance: "Y" });
  const pc = await view("daily_record", VEGA), phone = await view("daily_record", VEGA, {}, "phone");
  expect([pc.digest === phone.digest, phone.view.pages.length > pc.view.pages.length]).toEqual([true, true]);
  expect(await send(phone, "tap-pages-1", { device: "phone", pages_shown: 1 })).toMatchObject({ is: "refused", code: "page_not_shown" });
  // The same text lies open on both: the PC has shown all of its own pages.
  expect(await send(pc, "tap-pages-2")).toMatchObject({ is: "kept" });
});

test("R54 a text that the engine would not take turns the button off with the draft, and the service refuses it with the same code", async () => {
  const { h, view, send } = await house(), field = (n: number) => ({ field: (n + 1).toString(16).padStart(64, "0"), before: "", proposal: "", text: "x".repeat(1700), evidence: [recordKey(PUPILS.vega.key, TODAY)] });
  const week = async (n: number): Promise<JobAnswer> => {
    expect(await press(h, { do: "write_cism", tap: `tap-week-${n}`, week: TODAY, fields: Array.from({ length: n }, (_, i) => field(i)) }, [`cism_week:t-1|${TODAY}`])).toMatchObject({ is: "kept" });
    return await view("cism", { teacher: "t-1", week: TODAY }, { texts: {} });
  };
  const small = await week(5), large = await week(30);
  expect([small.bytes!.content < BOUNDS.content, large.bytes!.content > BOUNDS.content, large.bytes!.week! > 0]).toEqual([true, true, true]);
  expect([small.view.presses[0]!.off, large.view.presses[0]!.off]).toEqual([undefined, "content_too_long"]);
  expect(await send(large, "tap-week-large")).toMatchObject({ is: "refused", code: "content_too_long" });
});

test("keep_there: the text that stands on the LMS becomes his, as the service read it and no other", async () => {
  const { h, view } = await house(), v = await view("daily_record", VEGA), object = recordKey(PUPILS.vega.key, TODAY), keep = (tap: string, digest: string) => press(h, { do: "keep_there", tap, what: "lesson_record", object, digest }, [`lesson_record:${object}`]);
  expect(await keep("tap-there-0", "0".repeat(64))).toMatchObject({ is: "refused", code: "plan_differs" });
  expect(await keep("tap-there-1", v.base)).toMatchObject({ is: "kept" });
  expect(h.behind.play.get("lesson_record", object)?.props).toMatchObject({ state: "on_lms", progress: saved.progress, attendance: "Y" });
});

test("R61 what a reading told of an answer lies in no file of the service", async () => {
  const { h, view, r } = await house();
  r.report = "SECRET-ANSWER-77";
  await view("alimtalk", VEGA);
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
  for (const f of files(h.settings.state)) expect({ f, has: readFileSync(f, "utf8").includes("SECRET-ANSWER-77") }).toEqual({ f, has: false });
});

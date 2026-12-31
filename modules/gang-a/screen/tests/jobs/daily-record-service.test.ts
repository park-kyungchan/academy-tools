/**
 * The third version of the record (order record3), each on the service whole. Q23 is walked row by row in the two tables; the numbers in
 * the titles are those of the order.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { PUPILS, SITTINGS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import type { DraftFromLms } from "../../../contract/fake/edu-ops.ts";
import type { StoreAction } from "../../../contract/effect/store.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { answerKey, COPIED_DECISION, effectKey, storeRef as ref } from "../../../contract/keys.ts";
import { jobAsk, type JobAnswer, type ViewBlock } from "../../../contract/messages/api.ts";
import face from "../../jobs/daily-record.ts";
import { overdueBar } from "../../views/head.ts";
import { all, text, until, wait } from "./open.ts";
import { act, check, clinicOf, core, fromLms, homework, judged, markedWrong, onPaper, PAPERS, remind, Room, step, VEGA, type Tool } from "./daily-record-day.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

// Each change that is kept waits its second of rest.
setDefaultTimeout(30_000);
let room: Room;
afterEach(async () => { await room?.close(); });

const INPUT = { student: VEGA, day: TODAY };
/** The view as the service answers it, after the reading has come. */
async function view(edits: Record<string, unknown> = {}): Promise<JobAnswer> {
  let v: JobAnswer | null = null;
  await until(() => true);
  for (let i = 0; i < 200; i++) { v = await room.h.service.jobs.view("daily_record", jobAsk.parse({ input: INPUT, edits, size: "pc" })); if (v!.code !== "reading") return v!; await wait(10); }
  return v!;
}
const blocks = (v: JobAnswer): ViewBlock[] => v.view.pages.flatMap((p) => p.blocks);
const lines = (v: JobAnswer, word: string): { key?: string | undefined; text: string; mark?: string | undefined }[] => blocks(v).flatMap((b) => (b.is === "list" && b.word === word ? b.lines : []));
const proposal = (v: JobAnswer, key: string): string => lines(v, "daily_record.proposal_lines").find((l) => l.key === key)?.text ?? "";
const off = (v: JobAnswer): string | undefined => v.view.presses[0]?.off;

const BASIC = onPaper("own:dt-basic", "DailyTest", "ZZ01|11", { lms_paper_no: "940000000011", items_wrong: 1, final_points: "90" });
const BASIC_LMS = fromLms("920000000001", "ZZ01|11", "100", "940000000011");
const ADVANCED = fromLms("920000000002", "ZZ01|11", "80", "940000000012", { items_wrong: 2 });
const dtLine = (textOf: string, ...nos: string[]): DraftFromLms["progress"][number] => ({ text: textOf, kind: "dailytest", sources: nos.map((n) => `attempt:${n}`) });
const suggested = (value: string | null, ...sources: string[]): DraftFromLms["dailyTest"] => ({ value, sources: sources.map((s) => `attempt:${s}`) });

// ---- Q23: the progress and the code, row by row ------------------------------------------------------------------------
interface Case { is: string; facts: StoreAction[]; lms: DraftFromLms; progress: string[]; code: string }
const CASES: Case[] = [
  { is: "a score of the draft is replaced by his points, and no line of ours says the test again (2, 3)", facts: [PAPERS, BASIC, BASIC_LMS],
    lms: { progress: [dtLine("- Orrery, 1-1 DailyTest 기본 100점", "920000000001")], dailyTest: suggested("10", "920000000001=100") }, progress: ["- Orrery, 1-1 DailyTest 기본 90점"], code: "9" },
  { is: "two levels in one line are built anew from their tests (3)", facts: [PAPERS, BASIC, BASIC_LMS, ADVANCED],
    lms: { progress: [dtLine("- Orrery, 1-1 DailyTest 기본 100점·발전 75점", "920000000001", "920000000002")], dailyTest: suggested("9", "920000000001=100", "920000000002=75") }, progress: ["- Orrery, 1-1 DailyTest 기본 90점·발전 80점"], code: "9" },
  { is: "the LMS says 100 and he marked its written answer wrong: neither code nor line says 100", facts: [fromLms("920000000004", "ZZ01|21", "100", "940000000098"), markedWrong("920000000004", 4)],
    lms: { progress: [dtLine("- Orrery, 2-1 DailyTest 기본 100점", "920000000004")], dailyTest: suggested("10", "920000000004=100") }, progress: [], code: "" },
  { is: "a test without a day: its score leaves the line, and the code is empty, never 0 (3)", facts: [fromLms("920000000005", "ZZ01|20", "60", "940000000097", { date_state: "unknown", taken_on: undefined })],
    lms: { progress: [dtLine("- Orrery, 2-0 DailyTest 기본 60점", "920000000005")], dailyTest: suggested("0") }, progress: [], code: "" },
  { is: "one given today and not marked: the code is empty, never 0, and it is no line", facts: [act("register_paper", { this: ref("paper", "c-t-dt"), title: "DailyTest", student: ref("student", VEGA), section: ref("book_unit", "ZZ01|12"), level: "advanced", lms_paper_no: "940000000021", made_on: TODAY, teacher: ref("teacher", TEACHER), device: "pc", tapped_at: `${TODAY}T09:30:00Z` }), act("move_paper", { this: ref("paper", "c-t-dt"), state: "printed" })],
    lms: { progress: [], dailyTest: suggested("0") }, progress: [], code: "" },
  { is: "a DailyTest that only the draft knows: the code is empty, and its line stands as it is", facts: [],
    lms: { progress: [dtLine("- Orrery, 1-1 DailyTest 기본 70점", "920000000077")], dailyTest: suggested("7", "920000000077=70") }, progress: ["- Orrery, 1-1 DailyTest 기본 70점"], code: "" },
  { is: "handed in after the list behind the draft was read: neither 0 nor a mean without it", facts: [ADVANCED],
    lms: { progress: [], dailyTest: suggested("0") }, progress: ["- Orrery 1-1, Prime factors DailyTest 80점"], code: "8" },
  { is: "two readings of one paper count once, and it is named once (4)", facts: [PAPERS, BASIC, BASIC_LMS, ADVANCED],
    lms: { progress: [], dailyTest: suggested("9", "920000000001=100", "920000000002=80") }, progress: ["- Orrery 1-1, Prime factors DailyTest 기본 90점", "- Orrery 1-1, Prime factors DailyTest 발전 80점"], code: "9" },
  { is: "marked on paper only: the share right, from its items and wrong ones (4)", facts: [onPaper("own:dt-share", "DailyTest", "ZZ01|11", { items_total: 8, items_wrong: 2 })],
    lms: { progress: [], dailyTest: suggested("0") }, progress: ["- Orrery 1-1, Prime factors DailyTest 75점"], code: "8" },
  { is: "marked on paper only, and he typed other points: his, not the share right (R23)", facts: [onPaper("own:dt-share", "DailyTest", "ZZ01|11", { items_total: 5, items_wrong: 2, final_points: "75" })],
    lms: { progress: [], dailyTest: suggested("0") }, progress: ["- Orrery 1-1, Prime factors DailyTest 75점"], code: "8" },
  { is: "marked on paper only, and he gave his points back: the share right again (R23)", facts: [onPaper("own:dt-share", "DailyTest", "ZZ01|11", { items_total: 5, items_wrong: 2, wrong_unlisted: 2, final_points: "75" }), act("mark_sitting", { this: ref("sitting", "own:dt-share"), items_wrong: 2, share_counts: true, points_why: "typo" })],
    lms: { progress: [], dailyTest: suggested("0") }, progress: ["- Orrery 1-1, Prime factors DailyTest 60점"], code: "6" },
  { is: "a section is covered by a test of the day on it, whatever words the line has; another is not (2)", facts: [...judged("a", "ZZ01|12|1"), ...judged("b", "ZZ01|12|2"), fromLms("920000000010", "ZZ01|12|1", "70", "940000000099")],
    lms: { progress: [{ text: "- Orrery, 1-2 개념·유형 풀이 완료", kind: "book_section", sources: ["attempt:920000000010"] }], dailyTest: suggested("0") }, progress: ["- Orrery, 1-2 개념·유형 풀이 완료", "- Orrery 1-1, Common divisors Step 2 완료"], code: "7" },
  { is: "a clinic marked today and a blank test are lines of ours", facts: [clinicOf("a", "wrong_items", [11, 14], "ZZ01|11|1"), onPaper("own:clinic", "Clinic", null, { kind: "clinic", items_total: 2, paper: ref("paper", "c-t-a") }), act("move_paper", { this: ref("paper", "c-t-a"), state: "marked" }), step("bt", "ZZ01|11", "blank_test", true)],
    lms: { progress: [] }, progress: ["- Orrery 1-1, 오답클리닉 2문항 완료", "- Orrery 1-1, Prime factors 개념백지테스트 완료"], code: "0" },
];
describe("Q23 the composition, row by row", () => {
  for (const c of CASES) test(c.is, async () => {
    room = await new Room().open(...c.facts);
    room.lms(c.lms);
    const v = await view();
    expect({ progress: proposal(v, "progress").split("\n").filter(Boolean), code: proposal(v, "code:dailyTestAssessment") }).toEqual({ progress: c.progress, code: c.code });
  });
});

test("1 the proposal asks for the whole draft: no --out, so no plan file that could be applied", async () => {
  room = await new Room().open(); await view();
  const draft = room.calls.find((c) => c.op === "dailyrecord.draft")!;
  expect(Object.keys(draft.input).sort()).toEqual(["day", "notes", "student"]);
});

test("5 a word that the copy brought becomes no line and no code; it stands as evidence", async () => {
  room = await new Room().open(
    act("open_section", { this: ref("section_state", "s-copy"), student: ref("student", VEGA), section: ref("book_unit", "ZZ01|12|1"), since_on: TODAY }),
    act("judge_section", { ...core(`${COPIED_DECISION}s`), ...check, device: "terminal", copied_day: TODAY, section_state: ref("section_state", "s-copy"), verdict: "done", since_on: TODAY }),
    act("judge_item", { ...core(`${COPIED_DECISION}t`), ...check, device: "terminal", copied_day: TODAY, attempt_item: ref("attempt_item", answerKey(SITTINGS.vega_after, 2)), verdict: "checked_on_paper", solved_again: false }));
  const v = await view();
  expect([proposal(v, "progress"), proposal(v, "code:attendance")]).toEqual(["", ""]);
  expect(blocks(v).some((b) => b.word.startsWith("daily_record.evidence."))).toBe(true);
});

// ---- 6, 7: what comes into the fields ----------------------------------------------------------------------------------
test("6 while the draft is read the lines of our store stand and he can type; then untouched fields are replaced, others offered line by line", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"), homework("h-t", "2027-01-18까지\nStep 2, 1-8"), fromLms("920000000010", "ZZ01|12|1", "70", "940000000099"));
  room.lms({ progress: [{ text: "- Orrery, 1-2 개념 풀이 완료", kind: "book_section", sources: ["attempt:920000000010"] }] });
  const gate = Promise.withResolvers<void>(); room.hold = gate.promise;
  const t = await room.tool(false);
  await until(() => t.job.answer?.code === "reading" && t.value("progress") !== "", "the lines of our store");
  expect(t.value("progress")).toContain("Step 1 완료");
  t.type("homework", "- my own homework");
  gate.resolve();
  await until(() => t.job.answer?.code === undefined && !t.job.unkept, "the draft", 8000);
  await t.settled();
  // Replaced: the line of ours that the draft covers is gone.
  expect(t.value("progress")).toContain("1-2 개념 풀이 완료");
  expect(t.value("progress")).not.toContain("Step 1 완료");
  expect(t.value("homework")).toBe("- my own homework");
  expect(t.says()).toContain("- Step 2, 1-8");
  expect(t.press("proposal:homework:1")).toBe("");
  await t.settled();
  expect(t.value("homework")).toBe("- my own homework\n- Step 2, 1-8");
  expect(t.node("proposal:homework:1")).toBeUndefined();
  expect(room.drafted()).toBe(1);
});

test("7 a homework he corrected afterwards replaces the one in the text he has not touched", async () => {
  room = await new Room().open(homework("h-t", "2027-01-18까지\nStep 2, 1-8"));
  const t = await room.tool();
  expect(t.value("homework")).toContain("Step 2, 1-8");
  room.keep(act("set_homework", { ...core("d-t-h2"), ...check, supersedes: ref("lesson_decision", "d-t-h-t"), correction: "new_fact", homework: ref("homework", "h-2"), student: ref("student", VEGA), given_on: TODAY, due_on: "2027-01-18", text: "2027-01-18까지\nStep 3, 1-4", units: [ref("book_unit", "ZZ01|12|2")], item_count: 4, free_days: 5 }));
  await t.job.ask(); await t.settled();
  expect(t.value("homework")).toContain("Step 3, 1-4");
  // He did not touch it, so it is not kept: after a reload it is filled anew.
  await wait(1200);
  expect([writes(), room.record()]).toEqual([0, null]);
});

// ---- 8: kept typing ----------------------------------------------------------------------------------------------------
const approvals = (): number => room.sent.filter((p) => p.do === "approve_text").length;
const writes = (): number => room.sent.filter((p) => p.do === "write_record").length;

test("8 typing is kept after one second of rest; Save pressed before is off until it is kept, and approves once", async () => {
  room = await new Room().open();
  const t = await room.tool();
  const before = writes();
  t.type("progress", "- Common divisors");
  await until(() => t.job.ready, "the draft of the typing");
  expect(writes()).toBe(before);
  expect(room.save(t)).toBe("");
  const main = t.job.shown!.view.presses[0]!;
  expect(t.job.off(main)).toBe("pressed_now");
  t.job.press(main);
  await until(() => approvals() === 1, "the approval", 8000);
  await wait(200);
  const sent = writes();
  room.keep(...judged("late", "ZZ01|12|2"));
  await t.job.ask(); await wait(1300);
  // His save is on its way: nothing of ours is written over what he approved.
  expect(writes()).toBe(sent);
  expect([approvals(), writes() - before, room.record()?.["progress"], room.record()?.["state"]]).toEqual([1, 1, "- Common divisors", "approved"]);
});

test("8 a question on kept typing stands where those of any press do, and nothing is approved", async () => {
  room = await new Room().open();
  const t = await room.tool();
  t.type("progress", "- mine");
  await t.settled();
  await until(() => room.record()?.["progress"] === "- mine");
  // The page hears nothing of what another device does now.
  room.deaf = true;
  // Another device writes meanwhile.
  room.keep(act("write_record", { this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, progress: "- theirs", version: 2, written_at: `${TODAY}T09:40:00Z` }));
  t.type("progress", "- mine again");
  await until(() => t.job.keptSays?.how === "question", "the question", 8000);
  expect(t.node("stand:take_mine")).toBeDefined();
  expect(room.save(t)).toBe("pressed_now");
  expect(t.press("stand:take_mine")).toBe("");
  await until(() => room.record()?.["progress"] === "- mine again", "mine is kept", 8000);
  expect(approvals()).toBe(0);
});

test("8 the page goes: the typing of the last second goes into the outbox at once", async () => {
  room = await new Room().open();
  const t = await room.tool();
  const before = writes();
  t.type("lessonMemo", "- last words");
  dispatchEvent(new Event("pagehide"));
  await until(() => writes() === before + 1, "sent before the second is over", 500);
  await until(() => room.record()?.["lesson_memo"] === "- last words");
});

// ---- 9, 10 -------------------------------------------------------------------------------------------------------------
test("9 a reading that lasts is made once: typing while it runs starts none, and a new decision asks anew", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const gate = Promise.withResolvers<void>(); room.hold = gate.promise;
  const t = await room.tool(false);
  await until(() => room.drafted() === 1);
  await until(() => t.job.answer?.code === "reading");
  t.type("lessonMemo", "- a");
  await until(() => room.record()?.["lesson_memo"] === "- a", "kept while it reads", 5000);
  await t.job.ask();
  gate.resolve();
  await t.settled();
  t.type("lessonMemo", "- ab");
  await until(() => room.record()?.["lesson_memo"] === "- ab", "kept after it", 5000);
  await t.settled();
  expect(room.drafted()).toBe(1);
  room.keep(...judged("b", "ZZ01|12|2"));
  await t.job.ask(); await t.settled();
  expect(room.drafted()).toBe(2);
});

test("10 what a refused check says reaches the view: the field that breaks a rule is named, also for a text he did not edit (16)", async () => {
  room = await new Room().open(act("write_record", { this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, progress: "x".repeat(401), version: 1, written_at: `${TODAY}T09:00:00Z` }));
  const v = await view();
  expect(blocks(v).map((b) => b.word)).toContain("daily_record.breaks.progress");
});

// ---- 11, 12, 14 --------------------------------------------------------------------------------------------------------
test("11 'Leave empty' on attendance is taken by the service", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t = await room.tool();
  expect(t.job.answer?.content["attendance"]).toBe("Y");
  t.press("code:attendance"); t.press("choice:attendance:empty");
  await t.settled();
  await until(() => room.record()?.["attendance"] === "", "kept empty");
  expect(t.job.why).toBe("");
  expect(t.job.answer?.content["attendance"]).toBe("");
});

const UNMARKED = fromLms("920000000020", "ZZ01|12", "70", "940000000020", { grading: "ungraded" });
const waitingAnswer = act("add_attempt_item", { this: ref("attempt_item", answerKey("lms:920000000020", 1)), student: ref("student", VEGA), sitting: ref("sitting", "lms:920000000020"), number: 1, label: "1", result: "unread", state: "open", grading: "ungraded", try_state: "first", help: "alone", opened_on: TODAY });

test("12 14 score_not_marked: the line that tells the score can be left out, beside 'Mark it'", async () => {
  room = await new Room().open(UNMARKED);
  const desk = await room.page();
  // Marking is not built yet: its way out stands as soon as its tool hangs.
  desk.faces = [...desk.faces, { kind: "marks", waits: () => false, input: () => null }];
  const t = await room.tool();
  t.type("progress", "- Common divisors DailyTest 70점\n- Step 2 review");
  await t.settled();
  expect(t.job.shown!.view.presses[0]!.off).toBe("score_not_marked");
  expect(t.node("fix:mark_it")).toBeDefined();
  expect(t.press("fix:take_line:progress:0")).toBe("");
  await t.settled();
  expect(t.value("progress")).toBe("- Step 2 review");
  expect(t.job.shown!.view.presses[0]!.off).toBeUndefined();
});

test("14 the press names every test whose result the text tells, the marked ones too (R48)", async () => {
  room = await new Room().open(ADVANCED);
  room.lms({ progress: [dtLine("- Orrery, 1-1 DailyTest 발전 80점", "920000000002")], dailyTest: suggested("8", "920000000002=80") });
  const t = await room.tool();
  expect(t.job.answer?.press?.["sittings"]).toEqual(["lms:920000000002"]);
  expect(room.save(t)).toBe("");
  await until(() => approvals() === 1, "approved", 8000);
  await until(() => room.record()?.["state"] === "approved", "the service takes it");
});

test("12 an unproven decision stands with its key before he left anything out, and 'Check it' goes to its plate", async () => {
  room = await new Room().open(act("open_section", { this: ref("section_state", `${VEGA}|ZZ01|12|1`), student: ref("student", VEGA), section: ref("book_unit", "ZZ01|12|1"), since_on: TODAY }),
    act("judge_section", { ...core("d-t-assumed"), ...check, choice: "assumed", section_state: ref("section_state", `${VEGA}|ZZ01|12|1`), verdict: "assumed", since_on: TODAY }));
  const t = await room.tool();
  t.type("progress", "- Step 1");
  await t.settled();
  expect(t.job.shown!.view.presses[0]!.off).toBe("text_not_proven");
  expect(t.node("fix:leave_out:d-t-assumed")).toBeDefined();
  expect(t.press("fix:check_it:d-t-assumed")).toBe("");
  expect([room.desk.sheet, room.desk.hand]).toEqual([null, `section_state:${VEGA}|ZZ01|12|1`]);
});

test("12 a grade of the homework on a first day can be taken out, and then the record saves", async () => {
  room = await new Room().open(act("write_record", { this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, progress: "- first", previous_homework: "4", version: 1, written_at: `${TODAY}T09:00:00Z` }));
  room.h.behind.store.fn = ((real) => async (n, a) => (n === "sql_enrollments" && a["student"] === VEGA ? [{ from_on: TODAY }] : real(n, a)))(room.h.behind.store.fn.bind(room.h.behind.store));
  const t = await room.tool();
  expect(t.job.shown!.view.presses[0]!.off).toBe("first_day_has_no_homework_grade");
  expect(t.press("fix:clear_hw_grade")).toBe("");
  await t.settled();
  await until(() => room.record()?.["previous_homework"] === "");
  await t.settled();
  expect(t.job.shown!.view.presses[0]!.off).toBeUndefined();
  expect(t.job.answer?.content["previousHomeworkAssessment"]).toBeUndefined();
});

// ---- 13 ----------------------------------------------------------------------------------------------------------------
test("13 the notices he took close by their ids; one of the class is never closed by one record, and none is found by its text", async () => {
  room = await new Room().open(remind("n-own", "Bring the second book"), remind("n-class", "No lesson on Friday", false), remind("n-left", "Bring the ruler"));
  const t = await room.tool();
  expect(t.press("notice:n-own")).toBe("");
  await t.settled();
  t.press("notice:n-class");
  await t.settled();
  // Words of a notice that he did not take stand in the memo: that closes nothing.
  t.type("lessonMemo", `${t.value("lessonMemo")}\n- Bring the ruler`);
  await t.settled();
  const sees = Object.keys(t.job.answer!.saw!);
  expect(sees).toContain("reminder:n-own");
  expect(sees.filter((id) => id.startsWith("reminder:"))).toEqual(["reminder:n-own"]);
  // Taken by mistake: the same key gives it back, also after he removed the words by hand.
  expect(t.press("notice:n-left")).toBe("");
  await t.settled();
  // Its line is gone, so it is not told: it is offered again (order record4, 5).
  t.type("lessonMemo", "- Bring the second book");
  await t.settled();
  expect(Object.keys(t.job.answer!.saw!)).not.toContain("reminder:n-left");
  expect(t.node("notice:n-left")?.props["aria-pressed"]).toBe("false");
  expect(room.save(t)).toBe("");
  await until(() => room.h.behind.play.get("effect", effectKey(t.job.tap)) !== null, "the effect", 8000);
  expect(JSON.stringify(room.h.behind.play.get("effect", effectKey(t.job.tap))!.props["uses"])).toContain("n-own");
});

// ---- 15, 16, 17, 18 ----------------------------------------------------------------------------------------------------
test("15 no key, code or enum, and on an English page no Korean word of ours, also in a question; the daily test shows points", async () => {
  room = await new Room().open(ADVANCED);
  room.lms({ progress: [], dailyTest: suggested("8", "920000000002=80") });
  const t = await room.tool();
  t.type("progress", "- mine");
  await t.settled();
  await until(() => room.record()?.["progress"] === "- mine");
  room.deaf = true;
  t.press("code:previousHomeworkAssessment");
  expect(t.says()).toContain("Not done");
  t.press("code:dailyTestAssessment");
  expect(t.says()).toContain("80 points");
  expect(t.says()).not.toContain("미숙제");
  room.keep(act("write_record", { this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, lesson_memo: "- theirs", attendance: "Y", daily_test: "-1", version: 9, written_at: `${TODAY}T09:40:00Z` }));
  t.press("choice:dailyTestAssessment:7");
  t.press("code:attendance"); t.press("choice:attendance:L");
  t.type("lessonMemo", "- mine");
  await until(() => t.job.keptSays?.how === "question", "the question", 8000);
  const sheet = text(all(t.drawn()).find((n) => n.props.class === "sheet question"));
  expect(sheet).toContain("Late");
  expect(sheet).toContain("70 points");
  expect(sheet.match(/lesson_memo|daily_test|lessonMemo|Assessment|(^| )(Y|L|-1)( |$)/g)).toBeNull();
});

test("16 a refused read of the row is a reason on a view that stands", async () => {
  room = await new Room().open();
  room.h.service.jobs.o.ops.ask = ((real) => async (c) => (c.op === "dailyrecord.get" ? { is: "refused", code: "academy_transport_failed" } : real(c)))(room.ops.ask);
  const v = await view();
  expect([off(v), blocks(v).some((b) => b.word === "progress"), room.drafted()]).toEqual(["academy_transport_failed", true, 0]);
});

test("17 a pupil without a number: the page says that the record waits, from what the service says", async () => {
  room = await new Room().open();
  room.h.behind.store.get = ((real) => async (t, k) => { const o = await real(t, k); return t === "student" && k === VEGA && o ? { ...o, props: Object.fromEntries(Object.entries(o.props).filter(([p]) => p !== "student_id")) } : o; })(room.h.behind.store.get.bind(room.h.behind.store));
  const t = await room.tool();
  expect(t.says()).toContain("No LMS number yet");
});

test("18 lines that can be joined are those of one unit of one book, not all of one book", async () => {
  room = await new Room().open();
  const t = await room.tool();
  const long = "가".repeat(180);
  t.type("progress", `- Orrery 1-1, Prime factors 완료\n- Orrery 1-1, Prime factors DailyTest 기본 90점\n- Orrery 1-1, Common divisors 완료 ${long}`);
  await t.settled();
  const lit = t.drawn().filter((n) => n.props.class === "dr-joinable").map((n) => text(n));
  expect(lit).toEqual(["- Orrery 1-1, Prime factors 완료", "- Orrery 1-1, Prime factors DailyTest 기본 90점"]);
});

// ---- 19, 20 ------------------------------------------------------------------------------------------------------------
test("19 a record not saved stands on top of the first screen, and at 22:00 one notice without a name", async () => {
  room = await new Room().open(act("write_record", { this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, progress: "- not saved", version: 1, written_at: `${TODAY}T09:00:00Z` }));
  const desk = await room.page(), told: string[] = [];
  room.device.notice = (title, body) => { told.push(`${title} ${body}`); return Promise.resolve({ here: true }); };
  await until(() => desk.overdue().length === 1);
  expect(text(overdueBar(desk))).toContain(PUPILS.vega.name);
  // 30 ms before 22:00 of the academy.
  room.later = Date.parse(`${TODAY}T13:00:00Z`) - Date.parse(timeAt(0)) - 30;
  desk.change({ notice_at_22: true });
  await wait(300);
  expect(told).toHaveLength(1);
  expect(told[0]).not.toContain(PUPILS.vega.name);
});

test("20 drawing sends and keeps nothing", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t: Tool = await room.tool();
  const sent = room.sent.length, edits = JSON.stringify(t.job.edits);
  t.job.edits = {};
  for (let i = 0; i < 3; i++) face.draw!(t.job);
  await wait(1200);
  expect([room.sent.length, t.job.unkept]).toEqual([sent, false]);
  t.job.edits = JSON.parse(edits) as Record<string, unknown>;
});

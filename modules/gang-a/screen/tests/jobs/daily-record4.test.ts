/**
 * The fourth version of the record (order record4), on the service whole. The letters and numbers in the titles are those of the order.
 * Every expected line is written here by hand from the rule, never taken from the composition.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { PUPILS, TODAY } from "../../../contract/invented/class.ts";
import type { DraftFromLms } from "../../../contract/fake/edu-ops.ts";
import type { StoreAction } from "../../../contract/effect/store.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { COPIED_DECISION, storeRef as ref } from "../../../contract/keys.ts";
import { jobAsk, type JobAnswer } from "../../../contract/messages/api.ts";
import { act, check, core, fromLms, homework, judged, onPaper, PAPERS, remind, Room, VEGA, type Tool } from "./daily-record-day.ts";
import { layoutOf } from "../../layout.ts";
import { drawer } from "../../views/rest.ts";
import { text, until, wait } from "./open.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

setDefaultTimeout(30_000);
let room: Room;
afterEach(async () => { await room?.close(); });

const INPUT = { student: VEGA, day: TODAY };
async function view(): Promise<JobAnswer> {
  let v: JobAnswer | null = null;
  for (let i = 0; i < 200; i++) { v = await room.h.service.jobs.view("daily_record", jobAsk.parse({ input: INPUT, edits: {}, size: "pc" })); if (v!.code !== "reading") return v!; await wait(10); }
  return v!;
}
const lines = (v: JobAnswer, word: string): { key?: string | undefined; text: string }[] => v.view.pages.flatMap((p) => p.blocks).flatMap((b) => (b.is === "list" && b.word === word ? b.lines : []));
const proposal = (v: JobAnswer, key: string): string[] => (lines(v, "daily_record.proposal_lines").find((l) => l.key === key)?.text ?? "").split("\n").filter(Boolean);
const approvals = (): number => room.sent.filter((p) => p.do === "approve_text").length;
const writes = (): Record<string, unknown>[] => room.sent.flatMap((p) => (p.do === "write_record" ? [p.text as Record<string, unknown>] : []));

const lmsBasic = (no: string, points: string, more: Record<string, unknown> = {}): StoreAction => fromLms(no, "ZZ01|11", points, "940000000011", more);
const ADVANCED = fromLms("920000000002", "ZZ01|11", "80", "940000000012", { items_wrong: 2 });
const HIS = onPaper("own:dt-basic", "DailyTest", "ZZ01|11", { lms_paper_no: "940000000011", items_wrong: 1 });
const dt = (text: string, ...nos: string[]): DraftFromLms => ({ progress: [{ text, kind: "dailytest", sources: nos.map((n) => `attempt:${n}`) }], dailyTest: { value: "9", sources: nos.map((n) => `attempt:${n}`) } });
const NONE: DraftFromLms = { progress: [] };
const copied = [
  act("open_section", { this: ref("section_state", "s-copy"), student: ref("student", VEGA), section: ref("book_unit", "ZZ01|12|1"), since_on: TODAY }),
  act("judge_section", { ...core(`${COPIED_DECISION}s`), ...check, device: "terminal", copied_day: TODAY, section_state: ref("section_state", "s-copy"), verdict: "done", since_on: TODAY }),
];
const absent = act("write_record", { this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, attendance: "N", version: 1, written_at: `${TODAY}T09:00:00Z` });

interface Case { is: string; facts: StoreAction[]; lms: DraftFromLms; progress: string[]; maybe: string[]; code: string; attendance?: string }
const CASES: Case[] = [
  { is: "(a) marked by him on paper, its attempt not read yet: the draft's line stands, ours is offered", facts: [PAPERS, HIS],
    lms: dt("- Orrery, 1-1 DailyTest 기본 100점", "920000000001"), progress: ["- Orrery, 1-1 DailyTest 기본 100점"], maybe: ["- Orrery 1-1, Prime factors DailyTest 기본 90점"], code: "" },
  { is: "(b) the same after it was read: one line, with his points", facts: [PAPERS, HIS, lmsBasic("920000000001", "100")],
    lms: dt("- Orrery, 1-1 DailyTest 기본 100점", "920000000001"), progress: ["- Orrery, 1-1 DailyTest 기본 90점"], maybe: [], code: "9" },
  { is: "(c) two levels, the sources in the opposite order of the pieces: each by its level", facts: [PAPERS, lmsBasic("920000000001", "100"), ADVANCED],
    lms: dt("- Orrery, 1-1 DailyTest 기본 50점·발전 60점", "920000000002", "920000000001"), progress: ["- Orrery, 1-1 DailyTest 기본 100점·발전 80점"], maybe: [], code: "9" },
  { is: "(d) two levels and a section among the sources: the section is not counted", facts: [PAPERS, lmsBasic("920000000001", "100"), ADVANCED, fromLms("920000000010", "ZZ01|11", "70", "940000000077", { kind: "section" })],
    lms: { ...dt("- Orrery, 1-1 개념 풀이 완료, DailyTest 기본 50점·발전 60점", "920000000002", "920000000010", "920000000001"), dailyTest: { value: "9", sources: ["attempt:920000000002", "attempt:920000000001"] } }, progress: ["- Orrery, 1-1 개념 풀이 완료, DailyTest 기본 100점·발전 80점"], maybe: [], code: "9" },
  { is: "(e) one paper taken twice on the LMS: each tells its own points, and the code is empty", facts: [PAPERS, lmsBasic("920000000001", "100"), lmsBasic("920000000003", "60", { items_wrong: 4 })],
    lms: NONE, progress: ["- Orrery 1-1, Prime factors DailyTest 기본 100점", "- Orrery 1-1, Prime factors DailyTest 기본 60점"], maybe: [], code: "" },
  { is: "(e) the same in one line of the draft: both scores stand, none is lent", facts: [PAPERS, lmsBasic("920000000001", "100"), lmsBasic("920000000003", "60", { items_wrong: 4 })],
    lms: dt("- Orrery, 1-1 DailyTest 기본 100점·기본 60점", "920000000001", "920000000003"), progress: ["- Orrery, 1-1 DailyTest 기본 100점·기본 60점"], maybe: [], code: "" },
  { is: "(f) on the LMS 100, on paper one wrong of four: 75", facts: [PAPERS, onPaper("own:dt-basic", "DailyTest", "ZZ01|11", { lms_paper_no: "940000000011", items_total: 4, items_wrong: 1 }), lmsBasic("920000000001", "100")],
    lms: dt("- Orrery, 1-1 DailyTest 기본 100점", "920000000001"), progress: ["- Orrery, 1-1 DailyTest 기본 75점"], maybe: [], code: "8" },
  { is: "(g) an old copied row beside a new one: only the new one is a line", facts: [...copied, ...judged("b", "ZZ01|12|2")],
    lms: NONE, progress: ["- Orrery 1-1, Common divisors Step 2 완료"], maybe: [], code: "0", attendance: "Y" },
  { is: "(i) absent: nothing is told", facts: [absent], lms: NONE, progress: [], maybe: [], code: "0", attendance: "N" },
];
for (const c of CASES) test(c.is, async () => {
  room = await new Room().open(...c.facts);
  room.lms(c.lms);
  const v = await view();
  expect({ progress: proposal(v, "progress"), maybe: lines(v, "daily_record.maybe_told").map((l) => l.text), code: proposal(v, "code:dailyTestAssessment").join(""), attendance: proposal(v, "code:attendance").join("") })
    .toEqual({ progress: c.progress, maybe: c.maybe, code: c.code, attendance: c.attendance ?? "" });
});

test("1 what is perhaps told already stands beside under its own heading, and one press takes it", async () => {
  room = await new Room().open(PAPERS, HIS);
  room.lms(dt("- Orrery, 1-1 DailyTest 기본 100점", "920000000001"));
  const t = await room.tool();
  expect(t.says()).toContain("Perhaps told already");
  expect(t.value("progress")).toBe("- Orrery, 1-1 DailyTest 기본 100점");
  expect(t.press("maybe:own:dt-basic")).toBe("");
  await t.settled();
  expect(t.value("progress")).toBe("- Orrery, 1-1 DailyTest 기본 100점\n- Orrery 1-1, Prime factors DailyTest 기본 90점");
  expect(t.node("maybe:own:dt-basic")).toBeUndefined();
});

test("(h) 4 homework given, kept, reloaded, corrected in Next time: the new one stands, once", async () => {
  room = await new Room().open(homework("h-t", "2027-01-18까지\nStep 2, 1-8"));
  const first = await room.tool();
  expect(first.value("homework")).toContain("Step 2, 1-8");
  first.type("lessonMemo", "- kept by him");
  await first.settled();
  await until(() => room.record()?.["lesson_memo"] === "- kept by him", "kept", 5000);
  // What he did not touch is not kept.
  expect([writes().flatMap(Object.keys), room.record()?.["homework"]]).toEqual([["lesson_memo"], undefined]);
  room.desk.close();
  room.keep(act("set_homework", { ...core("d-t-h2"), ...check, supersedes: ref("lesson_decision", "d-t-h-t"), correction: "new_fact", homework: ref("homework", "h-2"), student: ref("student", VEGA), given_on: TODAY, due_on: "2027-01-18", text: "2027-01-18까지\nStep 3, 1-4", units: [ref("book_unit", "ZZ01|12|2")], item_count: 4, free_days: 5 }));
  await room.page();
  const again = await room.tool();
  expect(again.value("homework")).toBe("- 2027-01-18까지\n- Step 3, 1-4");
  expect(again.value("lessonMemo")).toBe("- kept by him");
});

test("4 Save keeps the whole text he sees, and then approves it once", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"), homework("h-t", "2027-01-18까지\nStep 2, 1-8"));
  const t = await room.tool();
  await wait(1300);
  expect([writes(), room.record()]).toEqual([[], null]);
  expect(room.save(t)).toBe("");
  await until(() => approvals() === 1, "approved", 8000);
  await until(() => room.record()?.["state"] === "approved", "taken");
  expect(room.record()).toMatchObject({ progress: "- Orrery 1-1, Common divisors Step 1 완료", homework: "- 2027-01-18까지\n- Step 2, 1-8", attendance: "Y", daily_test: "0" });
});

test("4 a word kept on another device is not written over by what the page only filled in", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t = await room.tool();
  expect(t.value("progress")).toBe("- Orrery 1-1, Common divisors Step 1 완료");
  room.keep(act("write_record", { this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, progress: "- typed on the phone", attendance: "L", version: 1, written_at: `${TODAY}T09:40:00Z` }));
  await t.job.ask(); await t.settled();
  expect([t.value("progress"), t.job.answer?.content["attendance"]]).toEqual(["- typed on the phone", "L"]);
});

test("5 a notice counts as told only while its line stands; 'It is in the text' takes its key without a line", async () => {
  room = await new Room().open(remind("n-own", "Bring the second book"));
  const t = await room.tool();
  const told = (): boolean => Object.keys(t.job.answer!.saw!).includes("reminder:n-own");
  expect(t.node("said:n-own")).toBeUndefined();
  t.press("notice:n-own"); await t.settled();
  expect([told(), t.value("lessonMemo")]).toEqual([true, "- Bring the second book"]);
  t.type("lessonMemo", "- Bring the second book please"); await t.settled();
  expect([told(), t.node("notice:n-own")?.props["aria-pressed"]]).toEqual([false, "false"]);
  expect(t.press("said:n-own")).toBe(""); await t.settled();
  expect([told(), t.value("lessonMemo")]).toEqual([true, "- Bring the second book please"]);
  // A line more keeps it; the line that stood for it, deleted, gives it back.
  t.type("lessonMemo", "- Bring the second book please\n- Works well"); await t.settled();
  expect(told()).toBe(true);
  t.type("lessonMemo", "- Works well"); await t.settled();
  expect(told()).toBe(false);
  // Taken back by its own key, his words stay.
  t.press("said:n-own"); await t.settled();
  t.press("notice:n-own"); await t.settled();
  expect([told(), t.value("lessonMemo")]).toEqual([false, "- Works well"]);
});

test("6 a press on the attendance starts no new reading of the draft", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t = await room.tool();
  t.press("code:attendance"); t.press("choice:attendance:L");
  await t.settled();
  await until(() => room.record()?.["attendance"] === "L", "kept", 5000);
  await t.settled();
  expect(room.drafted()).toBe(1);
});

for (const number of ["with", "without"] as const) test(`7 the writing rules run over what stands there, ${number} an LMS number: a short line that breaks one stops Save and is named`, async () => {
  room = await new Room().open();
  const jobs = room.h.service.jobs;
  // The rule of the invented edu-ops is the length alone; here the second line of the progress breaks another one.
  jobs.o.ops.ask = ((real) => async (c) => (c.op === "dailyrecord.check" ? { is: "ok", data: { errors: 1, violations: [{ rule: "line_prefix_missing", severity: "error", field: "progress", line: 2 }] } } : real(c)))(room.ops.ask);
  if (number === "without") room.h.behind.store.get = ((real) => async (t, k) => { const o = await real(t, k); return t === "student" && k === VEGA && o ? { ...o, props: Object.fromEntries(Object.entries(o.props).filter(([p]) => p !== "student_id")) } : o; })(room.h.behind.store.get.bind(room.h.behind.store));
  const t = await room.tool();
  t.type("progress", "- Step 1\n- 잘못 쓴 줄");
  await t.settled();
  expect(t.job.shown!.view.presses[0]!.off).toBe("dailyrecord_rules_failed");
  expect(room.save(t)).toBe("dailyrecord_rules_failed");
  const named = t.drawn().find((n) => String(n.props.class).includes("dr-rules"));
  expect(text(named)).toBe("Breaks a writing rule: progress - 잘못 쓴 줄");
  expect(t.says().includes("No LMS number yet")).toBe(number === "without");
  expect(approvals()).toBe(0);
});

test("9 the grade of a first day can be cleared while the text is empty, and it sends an empty value", async () => {
  room = await new Room().open(act("write_record", { this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, previous_homework: "4", version: 1, written_at: `${TODAY}T09:00:00Z` }));
  room.h.behind.store.fn = ((real) => async (n, a) => (n === "sql_enrollments" && a["student"] === VEGA ? [{ from_on: TODAY }] : real(n, a)))(room.h.behind.store.fn.bind(room.h.behind.store));
  const t = await room.tool();
  expect(t.job.shown!.view.presses[0]!.off).toBe("text_empty");
  expect(t.press("fix:clear_hw_grade")).toBe("");
  await t.settled();
  await until(() => room.record()?.["previous_homework"] === "", "kept", 5000);
  expect(writes().at(-1)).toEqual({ previous_homework: "" });
  expect(t.node("fix:clear_hw_grade")).toBeUndefined();
});

test("12 a code that became old since he looked stops Save; the new one is shown, and the next Save goes", async () => {
  room = await new Room().open(ADVANCED);
  room.lms({ progress: [], dailyTest: { value: "8", sources: ["attempt:920000000002"] } });
  const t = await room.tool();
  expect(t.job.answer?.content["dailyTestAssessment"]).toBe("8");
  room.deaf = true;
  room.keep(PAPERS, onPaper("own:dt-basic", "DailyTest", "ZZ01|11", { lms_paper_no: "940000000011", final_points: "100" }));
  expect(room.save(t)).toBe("");
  await until(() => t.job.stopped === "not_what_you_saw", "stopped", 8000);
  expect([approvals(), t.job.answer?.content["dailyTestAssessment"]]).toEqual([0, "9"]);
  await t.settled();
  expect(room.save(t)).toBe("");
  await until(() => approvals() === 1, "approved", 8000);
  await until(() => room.record()?.["state"] === "approved", "taken");
  expect(room.record()?.["daily_test"]).toBe("9");
});

test("12 the notice of 22:00 says that it needs the open page", async () => {
  room = await new Room().open(act("write_record", { this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, progress: "- not saved", version: 1, written_at: `${TODAY}T09:00:00Z` }));
  const desk = await room.page(), told: string[] = [];
  room.device.notice = (title, body) => { told.push(`${title} ${body}`); return Promise.resolve({ here: true }); };
  await until(() => desk.overdue().length === 1);
  room.later = Date.parse(`${TODAY}T13:00:00Z`) - Date.parse(timeAt(0)) - 30;
  desk.change({ notice_at_22: true });
  await wait(300);
  desk.sheet = { is: "look" };
  expect(text(drawer(desk, layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 })))).toContain("Only while this page is open");
  expect(told).toEqual(["Lesson record A lesson record is not saved yet. Open the page to save it."]);
  expect(told[0]).not.toContain(PUPILS.vega.name);
});

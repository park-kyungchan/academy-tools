/**
 * How a line of homework is to be done, and what stands ready beside the sections (R19 of jobs.md): corrections of a test, papers that are not
 * marked, a preview, the unit test of the chapter. Through the real `Jobs` on `MemoryStore`, and through the page of the invented class.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { NEXT_LESSON, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { NOTHING_READ, seed } from "../../../contract/invented/play.ts";
import homeworkCheck, { type Content as CheckContent } from "../../../contract/job/kinds/homework-check.ts";
import nextTime, { type NextTimeContent } from "../../../contract/job/kinds/next-time.ts";
import { answerKey, checkKey, homeworkKey, storeRef as ref, studentBookKey } from "../../../contract/keys.ts";
import type { JobAnswer, PressAnswer } from "../../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../../contract/messages/press.ts";
import { howText, lineAbout, homeworkLine, nextHow, partsIn, readLine, rulesToRegister } from "../../../contract/rules.ts";
import { memoryStore } from "../../../contract/schema/try/rules.ts";
import { fromPress } from "../../../contract/store/from-press.ts";
import { Jobs, nobodyAnswers } from "../../../service/jobs.ts";
import { MemoryOnt } from "../../../service/tests/house.ts";
import checkFace from "../../jobs/homework-check.ts";
import face from "../../jobs/next-time.ts";
import { bench, text, until, type Bench, type Tool } from "./open.ts";

type Homework = Extract<Press, { do: "set_homework" }>;
const VEGA = PUPILS.vega.key, dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const contentOf = (a: JobAnswer | undefined): NextTimeContent => a?.content as unknown as NextTimeContent;
const at = (t: Tool, id: string) => t.drawn().find((n) => n.props["data-press"] === id);
const slip = (t: Tool): string => t.drawn().filter((n) => n.props.class === "nt-text").map((n) => text(n)).join("\n");
const ready = (t: Tool): string[] => t.drawn().filter((n) => /\bnt-tag\b/.test(String(n.props.class))).map((n) => String(n.props["data-press"]));
const given = (b: Bench): Homework => b.sent.findLast((p): p is Homework => p.do === "set_homework")!;

/** Vega on the real store: one more chapter end with a unit test, and whatever the test records. */
function house() {
  const dir = mkdtempSync(join(tmpdir(), "gang-a-how-")), m = memoryStore();
  dirs.push(dir);
  seed(m);
  let n = 0;
  const did = (...actions: { action_type: string; parameters: Record<string, unknown> }[]): void => { const r = m.batch({ request_id: `tap-how-${++n}`, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, timeAt(0)); if (!r.ok) throw new Error(JSON.stringify(r)); };
  // As the service does when it starts: a press may name a rule only when the store knows it.
  did(...rulesToRegister(() => null));
  const jobs = new Jobs({ store: new MemoryOnt(m, () => new Date(timeAt(10)), () => Promise.resolve()), ops: nobodyAnswers, now: () => Date.parse(timeAt(10)), dir });
  const answer = (p: Press): PressAnswer => {
    const made = fromPress(p, { teacher: TEACHER, now: timeAt(10), find: (t, k) => m.get(t, k), ...NOTHING_READ, ask: (fn, args) => m.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null });
    if (!made.ok) return { is: "refused", tap: p.tap, code: made.code };
    const r = m.batch(made.batch, timeAt(10));
    if (!r.ok) return { is: "refused", tap: p.tap, code: r.failed[0] ?? r.code };
    jobs.changed(p);
    return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: Object.fromEntries(r.edits.flatMap((e) => { const o = m.get(e.type, e.key); return o ? [[`${e.type}:${e.key}`, o.revision]] : []; })) };
  };
  const view = async (kind: "next_time" | "homework_check", input: Record<string, unknown>, edits: Record<string, unknown> = {}): Promise<JobAnswer> => (await jobs.view(kind, { input, edits, size: "pc" }, TEACHER))!;
  const page = async (first = face): Promise<Bench> => {
    const b = await bench({ faces: first === face ? [face, checkFace] : [checkFace, face], kinds: [nextTime, homeworkCheck] }), before = b.page.answer.bind(b.page);
    b.page.job = async (kind, ask = { input: {}, edits: {}, size: "pc" }) => { const a = await view(kind as "next_time", ask.input, ask.edits); return { view: a.view, example: false, answer: a }; };
    b.page.answer = (p) => { const q = pressSchema.parse(p); b.sent.push(q); return q.do === "set_homework" ? answer(q) : before(p); };
    return b;
  };
  /** A test with its wrong answers. */
  const test_ = (key: string, label: string, kind: string, section: string, total: number, wrong: number, on = "2027-01-06"): void => did(
    { action_type: "record_sitting", parameters: { this: ref("sitting", key), student: ref("student", VEGA), label, kind, source: "lms", ...(section ? { section: ref("book_unit", section) } : {}), date_state: "known", taken_on: on, read_at: timeAt(0), try_state: "first", items_total: total, items_wrong: wrong, grading: "graded" } },
    ...Array.from({ length: wrong }, (_, i) => ({ action_type: "record_answer", parameters: { this: ref("attempt_item", answerKey(key, i + 1)), student: ref("student", VEGA), sitting: ref("sitting", key), ...(section ? { section: ref("book_unit", section) } : {}), number: i + 1, label: String(i + 1), result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: on } })));
  return { m, did, view, page, answer, test: test_ };
}

test("his wording is made and read again: every way, alone and beside another, with and without a number", () => {
  expect([["solve"], ["correct"], ["solve", "correct"], ["preview"], ["preview", "preview_video"], ["preview_video"]].map((h) => howText(h as never))).toEqual(["", "오답풀이", "풀이 및 오답", "예습", "예습 및 예습영상 업로드", "예습영상 업로드"]);
  expect(homeworkLine("Common divisors, Step 1", 8)).toBe("- Common divisors, Step 1 8문항");
  expect(homeworkLine("Common divisors, Step 1", 3, ["correct"])).toBe("- Common divisors, Step 1 오답풀이 3문항");
  // A preview has no items, and a number nobody knows is left out.
  expect(homeworkLine("Common divisors", 8, ["preview", "preview_video"])).toBe("- Common divisors 예습 및 예습영상 업로드");
  expect(homeworkLine("Common divisors", null, ["correct"])).toBe("- Common divisors 오답풀이");
  for (const hows of [["solve"], ["correct"], ["solve", "correct"], ["preview", "preview_video"], ["preview", "solve", "correct"]] as const)
    for (const n of [null, 7]) expect(lineAbout(homeworkLine("A, B", n, hows), "A, B")).toEqual({ label: "A, B", hows: [...hows], items: hows.some((h) => h === "solve" || h === "correct") ? n : null });
  // Words of his own are not read as a way to do it.
  for (const own of ["- A, B (홀수만)", "- A, B 오답풀이 다시", "- A, B, Step 3"]) expect(lineAbout(own, "A, B")).toBeNull();
  expect(readLine("- 유사클리닉 1/8 오답풀이 4문항")).toEqual({ label: "유사클리닉 1/8", hows: ["correct"], items: 4 });
  expect(partsIn("- 2027-01-18까지\n- A 풀이 및 오답 5문항\n- his own\n- Exam", [["u|1", "A"], ["paper:c-1", "Exam"]])).toEqual([{ line: 0, on: "book_unit", key: "u|1", how: "solve" }, { line: 0, on: "book_unit", key: "u|1", how: "correct" }, { line: 2, on: "paper", key: "c-1", how: "solve" }]);
  // One key goes round: the way he writes most often is the next one, and it always comes back to where it began.
  expect(nextHow("u|1", ["solve"])).toEqual(["correct"]);
  let hows = nextHow("u|1", ["solve"]), presses = 1;
  while (hows.join() !== "solve") { hows = nextHow("u|1", hows); presses++; }
  expect(presses).toBe(6);
});

test("one press on the key of a line turns how it is done, the text and the amount follow, and it is kept with the homework", async () => {
  const h = house(), b = await h.page();
  h.test("lms:940000000001", "[S] Step 1", "section", "ZZ01|12|1", 8, 0);
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.job.set({ units: ["ZZ01|12|1", "ZZ01|21|1"] });
  await until(() => t.job.ready);
  const before = slip(t);
  expect(before).toContain("- Orrery 1-1, Common divisors, Step 1 8문항");
  expect(contentOf(t.job.answer).parts.map((p) => p.how)).toEqual(["solve", "solve"]);
  // Seen at once, before the draft is back, and the draft says the same.
  expect(t.press("how:ZZ01|12|1")).toBe("");
  expect(slip(t)).toContain("- Orrery 1-1, Common divisors, Step 1 오답풀이");
  const early = slip(t);
  await until(() => t.job.ready);
  expect(slip(t)).toBe(early);
  t.press("how:ZZ01|12|1");
  await until(() => t.job.ready);
  expect(slip(t)).toContain("- Orrery 1-1, Common divisors, Step 1 예습 및 예습영상 업로드");
  expect(contentOf(t.job.answer).item_count).toBe(10);
  // A long press goes straight back to solving it.
  at(t, "how:ZZ01|12|1")!.props.hold!();
  await until(() => t.job.ready);
  expect(slip(t)).toBe(before);
  t.press("how:ZZ01|12|1"); await until(() => t.job.ready); t.press("how:ZZ01|12|1"); await until(() => t.job.ready); t.press("how:ZZ01|12|1"); await until(() => t.job.ready);
  expect(slip(t)).toContain("- Orrery 1-1, Common divisors, Step 1 풀이 및 오답 8문항");
  expect(t.press("does:give_homework")).toBe("");
  b.desk.because(); b.desk.flushMoments();
  await until(() => t.job.said?.how === "kept");
  const key = homeworkKey(given(b).tap), parts = [{ line: 0, on: "book_unit", key: "ZZ01|12|1", how: "solve" }, { line: 0, on: "book_unit", key: "ZZ01|12|1", how: "correct" }, { line: 1, on: "book_unit", key: "ZZ01|21|1", how: "solve" }];
  expect(given(b)).toMatchObject({ units: ["ZZ01|12|1", "ZZ01|21|1"], parts });
  expect(h.m.get("homework", key)!.props["parts"]).toEqual(parts);
  // Opened again it stands as it was given, and a turned key is a change of it.
  const u = await b.tool(VEGA, { student: VEGA, day: TODAY, homework: key });
  expect(contentOf(u.job.answer).hows).toEqual({ "ZZ01|12|1": ["solve", "correct"], "ZZ01|21|1": ["solve"] });
  u.press("how:ZZ01|21|1");
  await until(() => u.job.ready);
  expect(u.says()).toContain("Changed, not saved yet");
  expect(slip(u)).toContain("- Orrery 1-1, Common divisors, Step 1 풀이 및 오답 8문항");
  expect(slip(u)).toContain("- Orrery 1-1, Linear equations, Step 1 오답풀이");
  b.desk.close();
}, 15_000);

test("his own text keeps his words: only the line whose key is pressed is written anew", async () => {
  const h = house(), b = await h.page(), t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.job.set({ text: `- ${NEXT_LESSON}까지\n- Common divisors, Step 1 오답풀이\n- Common divisors, Step 2 6문항\n- 하루에 3문항씩` });
  await until(() => t.job.ready);
  t.press("how:ZZ01|12|2");
  await until(() => t.job.ready);
  expect(t.job.edits["text"]).toBe(`- ${NEXT_LESSON}까지\n- Common divisors, Step 1 오답풀이\n- Common divisors, Step 2 오답풀이\n- 하루에 3문항씩`);
  // What he typed himself is read as what it says.
  expect(contentOf(t.job.answer).parts).toEqual([{ line: 0, on: "book_unit", key: "ZZ01|12|1", how: "correct" }, { line: 1, on: "book_unit", key: "ZZ01|12|2", how: "correct" }]);
  b.desk.close();
});

test("a test with open wrong answers, a paper that is not marked and an exam stand ready below the sections; one press gives one", async () => {
  const h = house();
  h.test("lms:940000000011", "[S] Step 1", "section", "ZZ01|12|1", 8, 3, "2027-01-05");
  h.test("lms:940000000012", "[DT] 1-2", "daily_test", "ZZ01|11", 10, 2, "2027-01-06");
  h.test("lms:940000000013", "December exam", "certification", "", 20, 4, "2027-01-07");
  h.did({ action_type: "draft_exam", parameters: { this: ref("paper", "c-how-exam"), title: "January exam", grade: "M1", items: [], types: [], dropped: [], pupils: [ref("student", VEGA)], made_on: TODAY, teacher: ref("teacher", TEACHER), device: "pc", tapped_at: timeAt(0) } }, { action_type: "move_paper", parameters: { this: ref("paper", "c-how-exam"), state: "on_lms", lms_paper_no: "940000000099" } });
  const b = await h.page(), t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  await until(() => t.job.ready);
  const lines = contentOf(t.job.answer).lines.filter((l) => l.source !== "next" && l.source !== "existing");
  expect(lines.map((l) => [l.unit, l.label, l.items, l.how.join()])).toEqual([
    // The second one is open since the invented class began.
    ["ZZ01|12|1", "Orrery 1-1, Common divisors, Step 1", 3, "correct"], ["ZZ01|11|1", "Orrery 1-1, Prime factors, Step 1", 1, "correct"], ["ZZ01|11", "Orrery 1-1, Whole numbers, Prime factors DailyTest", 2, "correct"], ["sitting:lms:940000000013", "December exam", 4, "correct"],
    ["paper:c-how-exam", "January exam", null, "solve"],
    // The unit that is proposed whole: the draft names it, and the page shows it as its sections on the way.
    ["ZZ01|12", "Orrery 1-1, Whole numbers, Common divisors", 18, "solve"], ["ZZ01|21", "Orrery 1-1, Letters and equations, Linear equations", 0, "preview,preview_video"]]);
  // Four at most in sight, a paper among them; the rest one press away.
  expect(ready(t)).toEqual(["line:ZZ01|12|1", "line:ZZ01|11|1", "line:ZZ01|11", "line:paper:c-how-exam"]);
  t.press("more-ready");
  expect(ready(t)).toHaveLength(6);
  expect(at(t, "line:ZZ01|12|1")!.props["aria-label"]).toContain("3");
  t.job.set({ units: [] });
  await until(() => t.job.ready);
  for (const id of ready(t)) { expect(t.press(id)).toBe(""); await until(() => t.job.ready); }
  expect(slip(t)).toBe([`- ${NEXT_LESSON}까지`, "- Orrery 1-1, Common divisors, Step 1 오답풀이 3문항", "- Orrery 1-1, Prime factors, Step 1 오답풀이 1문항", "- Orrery 1-1, Whole numbers, Prime factors DailyTest 오답풀이 2문항", "- December exam 오답풀이 4문항", "- January exam", "- Orrery 1-1, Letters and equations, Linear equations 예습 및 예습영상 업로드"].join("\n"));
  // A press on a section takes nothing of these with it, and none of them is a stop on the way.
  t.press("line:ZZ01|12|2");
  await until(() => t.job.ready);
  expect(contentOf(t.job.answer).extra).toEqual(["sitting:lms:940000000013", "paper:c-how-exam"]);
  t.press("line:ZZ01|12|2");
  await until(() => t.job.ready);
  t.press("does:give_homework");
  b.desk.because(); b.desk.flushMoments();
  await until(() => t.job.said?.how === "kept");
  expect(given(b).units).toEqual(["ZZ01|12|1", "ZZ01|11|1", "ZZ01|11", "ZZ01|21"]);
  expect(h.m.get("homework", homeworkKey(given(b).tap))!.props["parts"]).toEqual([
    { line: 0, on: "book_unit", key: "ZZ01|12|1", how: "correct" }, { line: 1, on: "book_unit", key: "ZZ01|11|1", how: "correct" }, { line: 2, on: "book_unit", key: "ZZ01|11", how: "correct" }, { line: 3, on: "sitting", key: "lms:940000000013", how: "correct" },
    { line: 4, on: "paper", key: "c-how-exam", how: "solve" }, { line: 5, on: "book_unit", key: "ZZ01|21", how: "preview" }, { line: 5, on: "book_unit", key: "ZZ01|21", how: "preview_video" }]);
  // Read again, a test and a paper are still chosen.
  const again = contentOf(await h.view("next_time", { student: VEGA, day: TODAY, homework: homeworkKey(given(b).tap) }));
  expect(again.extra).toEqual(["sitting:lms:940000000013", "paper:c-how-exam"]);
  // The paper of another pupil is refused.
  expect(h.answer(pressSchema.parse({ ...given(b), tap: "tap-other", student: PUPILS.deneb.key, units: [], parts: [{ line: 0, on: "paper", key: "c-how-exam", how: "solve" }] }))).toMatchObject({ is: "refused", code: "other_pupil" });
  b.desk.close();
}, 15_000);

test("the check of the next lesson says of each line how it was to be done, and a line not done comes back in the same way", async () => {
  const h = house(), units = ["ZZ01|12|1", "ZZ01|12|2"], how = { "ZZ01|12|1": ["preview", "preview_video"] };
  const a = await h.view("next_time", { student: VEGA, day: TODAY }, { units, how });
  const p = pressSchema.parse({ ...a.press, tap: "tap-how-check", at: timeAt(10), device: "pc", saw: a.saw });
  expect(h.answer(p)).toMatchObject({ is: "kept" });
  const key = homeworkKey(p.tap), c = (await h.view("homework_check", { student: VEGA, homework: key, day: NEXT_LESSON })).content as unknown as CheckContent;
  expect(c.tabs.map((x) => [x.unit_key, x.hows])).toEqual([["ZZ01|12|1", ["preview", "preview_video"]], ["ZZ01|12|2", ["solve"]]]);
  const b = await h.page(checkFace), t = await b.tool(VEGA, { student: VEGA, homework: key, day: NEXT_LESSON });
  expect(t.drawn().filter((n) => n.props.class === "hw-how").map((n) => text(n))).toEqual(["Preview·Film"]);
  b.desk.close();
  // Excused: the same homework again, and the preview is still a preview.
  h.did({ action_type: "check_homework", parameters: { this: ref("homework", key), check: ref("homework_check", checkKey("tap-how-q")), state: "excused", absent_reason: "ill", blind: false, teacher: ref("teacher", TEACHER), device: "pc", tapped_at: timeAt(1) } });
  const next = contentOf(await h.view("next_time", { student: VEGA, day: NEXT_LESSON }));
  expect(next.units).toEqual(units);
  expect(next.hows).toEqual({ "ZZ01|12|1": ["preview", "preview_video"], "ZZ01|12|2": ["solve"] });
  expect(next.text).toContain("Step 1 예습 및 예습영상 업로드");
});

test("a torn line that was a preview is proposed again as a preview, costs no items, and is the one unit there is room for", async () => {
  const h = house(), how = { "ZZ01|21": ["preview", "preview_video"] };
  h.test("lms:940000000031", "[S] Step 1", "section", "ZZ01|12|1", 8, 0);
  const a = await h.view("next_time", { student: VEGA, day: TODAY }, { units: ["ZZ01|12|1", "ZZ01|21"], how });
  const p = pressSchema.parse({ ...a.press, tap: "tap-how-torn", at: timeAt(10), device: "pc", saw: a.saw }), key = homeworkKey(p.tap);
  expect(h.answer(p)).toMatchObject({ is: "kept" });
  const line = "- Orrery 1-1, Letters and equations, Linear equations 예습 및 예습영상 업로드";
  expect((p as Homework).text.split("\n").at(-1)).toBe(line);
  h.did({ action_type: "check_homework", parameters: { this: ref("homework", key), check: ref("homework_check", checkKey("tap-how-t")), state: "checked", done_percent: 50, not_done: [line], grade: "2", blind: false, teacher: ref("teacher", TEACHER), device: "pc", tapped_at: timeAt(1) } });
  const c = contentOf(await h.view("next_time", { student: VEGA, day: NEXT_LESSON }));
  expect(c.units).toContain("ZZ01|21");
  expect(c.hows["ZZ01|21"]).toEqual(["preview", "preview_video"]);
  expect(c.proposal!.reason).toBe("hw_undone");
  // Below 80 % done one small unit goes home in all, and a torn one counts as it (loop.md Q3).
  expect(c.units).toEqual(["ZZ01|21"]);
  expect(c.lines.find((l) => l.unit === "ZZ01|21")).toMatchObject({ again: true, items: 0, beside: true });
});

test("the unit test of the chapter can be chosen from any unit of it, alone, and goes by the name of the chapter", async () => {
  const h = house(), unit = (key: string, parent: string, level: string, title: string, position: number) => ({ action_type: "record_unit", parameters: { this: ref("book_unit", key), edition: ref("book_edition", "ZZ01"), parent: ref("book_unit", parent), level, title, printed_no: "1", position } });
  h.did(...Array.from({ length: 5 }, (_, i) => [unit(`ZZ01|3${i}`, "ZZ01|20", "small", `More ${i}`, 20 + 5 * i), ...[1, 2, 3].map((k) => unit(`ZZ01|3${i}|${k}`, `ZZ01|3${i}`, "section", `Step ${k}`, 20 + 5 * i + k))]).flat(), unit("ZZ01|34|9", "ZZ01|34", "section", "대단원총괄평가", 60));
  const his = studentBookKey(VEGA, "ZZ01");
  expect(h.answer(pressSchema.parse({ do: "choose_next", tap: "tap-how-next", at: timeAt(10), device: "pc", saw: { [`student_book:${his}`]: h.m.get("student_book", his)!.revision }, student_book: his, unit: "ZZ01|21", for_on: NEXT_LESSON, decided: { proposal_by: "nobody", seen: [], options: ["next"], blind: false, on_paper_first: false, expected: "next unit in book", check_on: NEXT_LESSON } }))).toMatchObject({ is: "kept" });
  const b = await h.page(), t = await b.tool(VEGA, { student: VEGA, day: TODAY }), test = "line:ZZ01|34|9";
  t.job.set({ units: ["ZZ01|21|1"] });
  await until(() => t.job.ready);
  expect(at(t, test)!.props["aria-label"]).toContain("Letters and equations, 대단원총괄평가");
  t.press(test);
  await until(() => t.job.ready);
  expect(contentOf(t.job.answer).units).toEqual(["ZZ01|21|1", "ZZ01|34|9"]);
  expect(slip(t)).toContain("- Orrery 1-1, Letters and equations, 대단원총괄평가");
  // The next section moves the stop and leaves the test where it is.
  t.press("line:ZZ01|21|2");
  await until(() => t.job.ready);
  expect(contentOf(t.job.answer).units).toEqual(["ZZ01|21|1", "ZZ01|21|2", "ZZ01|34|9"]);
  b.desk.close();
}, 15_000);

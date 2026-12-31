/**
 * The fifth version of the record (order record5), on the service whole. The numbers in the titles are those of the order.
 * Every expected line is written here by hand from the rule, never taken from the composition.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { SITTINGS, TODAY } from "../../../contract/invented/class.ts";
import type { StoreAction } from "../../../contract/effect/store.ts";
import { answerKey, recordKey, storeRef as ref } from "../../../contract/keys.ts";
import { jobAsk, type JobAnswer } from "../../../contract/messages/api.ts";
import type { Press } from "../../../contract/messages/press.ts";
import { act, check, core, fromLms, judged, onPaper, PAPERS, remind, Room, VEGA, type Tool } from "./daily-record-day.ts";
import { text, until, wait } from "./open.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

setDefaultTimeout(30_000);
let room: Room;
afterEach(async () => { await room?.close(); });

const OBJECT = `lesson_record:${recordKey(VEGA, TODAY)}`;
const approvals = (): number => room.sent.filter((p) => p.do === "approve_text").length;
const write = (more: Record<string, unknown>): StoreAction => act("write_record", { this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, version: 1, written_at: `${TODAY}T09:40:00Z`, ...more });
async function view(edits: Record<string, unknown> = {}): Promise<JobAnswer> {
  let v: JobAnswer | null = null;
  for (let i = 0; i < 200; i++) { v = await room.h.service.jobs.view("daily_record", jobAsk.parse({ input: { student: VEGA, day: TODAY }, edits, size: "pc" })); if (v!.code !== "reading") return v!; await wait(10); }
  return v!;
}
/** The page is closed and opened again: nothing of it is left but what the store holds. */
async function reload(): Promise<Tool> { room.desk.close(); await room.page(); return room.tool(); }
const kept = async (t: Tool, name: string, value: unknown): Promise<void> => { await until(() => room.record()?.[name] === value, `${name} kept`, 8000); await t.settled(); };

// ---- 1 ------------------------------------------------------------------------------------------------------------------
for (const line of ["with a line", "without a line"] as const) test(`1 the draft is read anew while kept typing is on its way, ${line}: no hold stays, and one approval goes`, async () => {
  room = await new Room().open(write({ lesson_memo: "- before" }));
  const t = await room.tool(), wire = room.desk.transport, real = wire.press.bind(wire), gate = Promise.withResolvers<void>();
  let tries = 0, open = false;
  wire.press = async (p: Press) => {
    if (p.do !== "write_record" || open) return real(p);
    tries++;
    if (line === "without a line") throw new Error("no line");
    await gate.promise;
    return real(p);
  };
  t.type("progress", "- Common divisors");
  await until(() => tries > 0, "on its way", 5000);
  await t.job.ask();
  open = true; gate.resolve(); room.desk.outbox.wake();
  await kept(t, "progress", "- Common divisors");
  await wait(200);
  expect(room.save(t)).toBe("");
  await until(() => approvals() === 1, "the approval", 8000);
  await wait(200);
  expect(approvals()).toBe(1);
});

// ---- 2 ------------------------------------------------------------------------------------------------------------------
for (const [is, before] of [["created", []], ["changed", [write({ progress: "- before" })]]] as const) test(`2 a record that another device ${is} while he typed: he is asked, with the events of the board alive`, async () => {
  room = await new Room().open(...before);
  const t = await room.tool(), was = room.desk.revisionOf(OBJECT);
  t.type("progress", "- mine");
  room.keep(write({ progress: "- theirs", version: 2 }));
  await until(() => room.desk.revisionOf(OBJECT) !== was, "the board has heard of it", 5000);
  await until(() => t.job.keptSays?.how === "question" || room.record()?.["progress"] === "- mine", "his press is answered", 8000);
  expect([t.job.keptSays?.how, room.record()?.["progress"]]).toEqual(["question", "- theirs"]);
  expect(t.press("stand:take_mine")).toBe("");
  await kept(t, "progress", "- mine");
  expect(t.job.keptSays).toBeUndefined();
});

test("2 his own words never ask him: one field after the other, and again", async () => {
  room = await new Room().open(write({ progress: "- before" }));
  const t = await room.tool();
  t.type("progress", "- mine");
  await kept(t, "progress", "- mine");
  t.type("lessonMemo", "- memo");
  await kept(t, "lesson_memo", "- memo");
  t.type("progress", "- mine again");
  await kept(t, "progress", "- mine again");
  expect(t.job.keptSays).toBeUndefined();
});

// ---- 3 ------------------------------------------------------------------------------------------------------------------
const ADVANCED = fromLms("920000000002", "ZZ01|11", "80", "940000000012", { items_wrong: 2 });

test("3 a code that he chose is not counted anew after a reload, and 'Take the draft's' gives it back", async () => {
  room = await new Room().open(ADVANCED);
  room.lms({ progress: [], dailyTest: { value: "8", sources: ["attempt:920000000002"] } });
  const t = await room.tool();
  expect(t.node("draft:dailyTestAssessment")).toBeUndefined();
  t.press("code:dailyTestAssessment"); t.press("choice:dailyTestAssessment:7");
  await kept(t, "daily_test", "7");
  const again = await reload();
  expect([again.job.answer?.content["dailyTestAssessment"], room.record()?.["own_fields"]]).toEqual(["7", ["daily_test"]]);
  expect(again.press("draft:dailyTestAssessment")).toBe("");
  await kept(again, "daily_test", "8");
  expect([room.record()?.["own_fields"], again.job.answer?.content["dailyTestAssessment"]]).toEqual([[], "8"]);
});

test("3 a field that he emptied stays empty after a reload; an untouched one is filled by the draft again", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t = await room.tool();
  expect(t.value("progress")).toBe("- Orrery 1-1, Common divisors Step 1 완료");
  t.type("progress", "");
  await kept(t, "progress", "");
  t.type("lessonMemo", "- memo");
  await kept(t, "lesson_memo", "- memo");
  room.desk.close();
  room.keep(...judged("b", "ZZ01|12|2"));
  await room.page();
  const again = await room.tool();
  expect([again.value("progress"), again.job.answer?.content["attendance"]]).toEqual(["", "Y"]);
});

test("3 what only Save kept is not his: after a reload the draft fills it anew", async () => {
  room = await new Room().open(write({ progress: "- Orrery 1-1, Step 1 완료", own_fields: [] }), ...judged("a", "ZZ01|12|1"), ...judged("b", "ZZ01|12|2"));
  const t = await room.tool();
  expect(t.value("progress")).toBe("- Orrery 1-1, Common divisors Step 1 완료\n- Orrery 1-1, Common divisors Step 2 완료");
});

test("3 'Take the draft's' stands beside a field of his where the proposal differs, and the field follows the draft again", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t = await room.tool();
  expect(t.node("draft:progress")).toBeUndefined();
  t.type("progress", "- mine");
  await kept(t, "progress", "- mine");
  expect(t.press("draft:progress")).toBe("");
  await kept(t, "progress", "- Orrery 1-1, Common divisors Step 1 완료");
  expect(room.record()?.["own_fields"]).toEqual([]);
  room.desk.close();
  room.keep(...judged("b", "ZZ01|12|2"));
  await room.page();
  const again = await room.tool();
  expect(again.value("progress")).toBe("- Orrery 1-1, Common divisors Step 1 완료\n- Orrery 1-1, Common divisors Step 2 완료");
});

test("3 an old record without the list: its text is his, and stays his when he types elsewhere", async () => {
  room = await new Room().open(write({ progress: "- old words" }), ...judged("a", "ZZ01|12|1"));
  const t = await room.tool();
  expect(t.value("progress")).toBe("- old words");
  t.type("lessonMemo", "- memo");
  await kept(t, "lesson_memo", "- memo");
  expect(room.record()?.["own_fields"]).toEqual(["progress", "lesson_memo"]);
  const again = await reload();
  expect(again.value("progress")).toBe("- old words");
});

// ---- 4 ------------------------------------------------------------------------------------------------------------------
test("4 a taken notice whose line is not in the memo that is saved is not closed, and is offered again", async () => {
  room = await new Room().open(remind("n-own", "Bring the second book"));
  const taken = { taken_notices: ["n-own"], notice_lines: { "n-own": ["- Bring the second book"] }, touched: ["lessonMemo"] };
  expect(Object.keys((await view({ ...taken, lessonMemo: "- Bring the second book" })).saw!)).toContain("reminder:n-own");
  expect(Object.keys((await view({ ...taken, lessonMemo: "- something else" })).saw!)).not.toContain("reminder:n-own");
});

test("4 'It is in the text' stands also while the memo is the draft's, and a reload does not forget what he said", async () => {
  room = await new Room().open(remind("n-own", "Bring the second book"));
  // Rule 1: an untouched field shows the present draft, so the draft supplies lessonMemo.
  room.h.service.jobs.o.ops.ask = ((real) => async (c) => {
    const o = await real(c);
    if (c.op === "dailyrecord.draft" && o?.is === "ok") {
      const data = o.data as { diff?: { field: string; changed?: boolean; before?: string; after?: string }[] };
      data.diff = [...(data.diff ?? []).filter((d) => d.field !== "lessonMemo"), { field: "lessonMemo", changed: true, before: "", after: "- Second book, please" }];
    }
    return o;
  })(room.ops.ask);
  const t = await room.tool();
  expect(t.press("said:n-own")).toBe("");
  await until(() => typeof room.record()?.["told_notices"] === "string", "kept with the record", 8000);
  await t.settled();
  const again = await reload();
  expect([again.node("notice:n-own")?.props["aria-pressed"], Object.keys(again.job.answer!.saw!).includes("reminder:n-own")]).toEqual(["true", true]);
  // Its line goes: it is offered again, and no record closes it.
  again.type("lessonMemo", "- other words"); await again.settled();
  await kept(again, "lesson_memo", "- other words");
  const third = await reload();
  expect([third.node("notice:n-own")?.props["aria-pressed"], Object.keys(third.job.answer!.saw!).includes("reminder:n-own")]).toEqual(["false", false]);
});

// ---- 5 ------------------------------------------------------------------------------------------------------------------
test("5 the line of a paper that he marked takes the level of that paper where the reading of the LMS has none", async () => {
  room = await new Room().open(PAPERS, onPaper("own:dt-basic", "DailyTest", "ZZ01|11", { lms_paper_no: "940000000011", final_points: "90" }), fromLms("920000000001", "ZZ01|12", "100", "940000000011"));
  const v = await view();
  const progress = v.view.pages.flatMap((p) => p.blocks).flatMap((b) => (b.is === "list" && b.word === "daily_record.proposal_lines" ? b.lines : [])).find((l) => l.key === "progress")?.text;
  expect(progress).toBe("- Orrery 1-1, Prime factors DailyTest 기본 90점");
});

// ---- 6 ------------------------------------------------------------------------------------------------------------------
test("6 'Check it' opens the plate of a guess on an answer, and the line shows what the guess is on", async () => {
  const object = `attempt_item:${answerKey(SITTINGS.vega_after, 2)}`;
  room = await new Room().open(act("judge_item", { ...core("d-t-guess"), ...check, choice: "assumed", attempt_item: ref("attempt_item", answerKey(SITTINGS.vega_after, 2)), verdict: "assumed", solved_again: false }));
  const label = String((await room.h.behind.play.fn("sql_decisions_of_day", { student: VEGA, from_at: `${TODAY}T00:00:00Z`, until_at: `${TODAY}T23:59:59Z` }) as { label: string }[])[0]!.label);
  const t = await room.tool();
  t.type("progress", "- Step 1");
  await t.settled();
  expect(label).not.toBe("");
  // The strip names it once, above its keys; the key says the whole to whoever hears the page.
  expect(text(t.drawn().find((n) => String(n.props.class).includes("dr-up-assumed")))).toBe(`${label} Left as assumed, not checked yet Leave out of the record Check it`);
  expect(String(t.node("fix:leave_out:d-t-guess")!.props["aria-label"])).toStartWith(`Leave out of the record: ${label}: `);
  expect(t.press("fix:check_it:d-t-guess")).toBe("");
  expect([room.desk.sheet, room.desk.hand]).toEqual([null, object]);
});

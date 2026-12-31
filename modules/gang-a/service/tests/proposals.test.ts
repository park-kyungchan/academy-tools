/** What the rules propose, over the real service (contract R33, R47; R5, R89 of jobs.md). Invented pupils only. */
import { afterEach, describe, expect, test } from "bun:test";
import { HOMEWORK, itemKey, NEXT_LESSON, PUPILS, SITTINGS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { answerKey, sectionStateKey, storeRef, studentBookKey } from "../../contract/keys.ts";
import type { Board } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { hideProposal, hidingSeed } from "../../contract/rules.ts";
import { House, memory, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });
const house = async (): Promise<House> => { const h = new House((x) => memory(x.clock)); h.settings.by_hand = false; houses.push(h); return await h.open(); };
const { vega, mira, altair } = PUPILS, JUDGED = { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "first tries right later", check_on: "2027-02-22" } as const;
let n = 0;
const press = (h: House, p: Record<string, unknown>, sees: readonly string[] = []) => h.press(pressSchema.parse({ tap: `tap-propose-${++n}`, at: timeAt(1), device: "pc", saw: Object.fromEntries(sees.map((id) => [id, h.revision(id)])), ...p }));
/** Every open item of a section of a pupil gets a verdict. */
async function settle(h: House, answers: readonly string[], verdict = "done"): Promise<void> { for (const attempt_item of answers) { const was = (h.behind.play.get("attempt_item", attempt_item)?.props["decision"] as { native_key: string } | undefined)?.native_key; expect(await press(h, { do: "judge_item", decided: { ...JUDGED, ...(was ? { supersedes: was, correction: "new_fact" } : {}) }, attempt_item, verdict, solved_again: true }, [`attempt_item:${attempt_item}`])).toMatchObject({ is: "kept" }); } }
const of = (b: Board, rule: string, object?: string) => b.proposals.filter((p) => (p.rule === `${rule}@1` || p.rule === `${rule}@2`) && (object === undefined || p.object === object));
/** The board once the rules have seen its rows. */
async function settled(h: House, is: (b: Board) => boolean, part: 1 | 2 = 1): Promise<Board> { let b = await h.board(part); await until("the proposals", async () => is((b = await h.board(part)))); return b; }
const check = (h: House, more: object = {}) => { const homework = HOMEWORK.vega; return press(h, { do: "check_homework", homework, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, ...more }, [`homework:${homework}`]); };

test("R15 of homework that is due only `all done, A` is proposed, on the first board already, always hidden, and it is gone with the check", async () => {
  const h = await house(), object = `homework:${HOMEWORK.vega}`, b = await h.board();
  expect(of(b, "all_done_a")).toEqual([{ object, rule: "all_done_a@1", value: { all_done: true, grade: "4" }, reason: "all_done_a", hidden: true }]);
  expect(await check(h)).toMatchObject({ is: "kept" });
  await settled(h, (x) => of(x, "all_done_a").length === 0);
});

test("K32.1 clinic_from_wrong and done_all_solved are never hidden; homework_amount uses the existing 1-in-4 seed", async () => {
  const h = await house(), state = sectionStateKey(mira.key, "ZZ01|12|1"), object = `section_state:${state}`;
  await settle(h, [answerKey(SITTINGS.mira_mid, 5), answerKey(SITTINGS.mira_new, 1)]);
  const b = await settled(h, (x) => of(x, "clinic_from_wrong", `student:${mira.key}`).length > 0 && of(x, "done_all_solved", object).length > 0 && of(x, "homework_amount", `student:${mira.key}`).length > 0);
  expect(of(b, "clinic_from_wrong").every((p) => p.hidden === false)).toBe(true);
  expect(of(b, "done_all_solved").every((p) => p.hidden === false)).toBe(true);
  const hw = of(b, "homework_amount", `student:${mira.key}`)[0]!;
  expect(hw.hidden).toBe(hideProposal(hidingSeed(hw.rule, { pupil: mira.key, day: TODAY }), false));
});

test("R33 what is hidden is the same on every device and after a new start", async () => {
  const h = await house(), first = await settled(h, (b) => of(b, "clinic_from_wrong").length > 0);
  await h.again();
  const second = await settled(h, (b) => b.proposals.length === first.proposals.length);
  expect(second.proposals).toEqual(first.proposals);
});

describe("R5 `done` is proposed on a section", () => {
  const state = sectionStateKey(mira.key, "ZZ01|12|1"), object = `section_state:${state}`, his = [answerKey(SITTINGS.mira_mid, 5), answerKey(SITTINGS.mira_new, 1)];
  test("when each wrong answer was solved, and not one press before", async () => {
    const h = await house();
    await settled(h, (b) => of(b, "clinic_from_wrong", `student:${mira.key}`).length > 0);
    await settle(h, [his[0]!]);
    await Bun.sleep(100);
    expect(of(await h.board(), "done_all_solved", object)).toEqual([]);
    await settle(h, [his[1]!]);
    expect(of(await settled(h, (b) => of(b, "done_all_solved", object).length > 0), "done_all_solved", object)).toMatchObject([{ value: { verdict: "done" }, reason: "done_all_solved" }]);
  });
  test("not while an answer is a guess, nobody has marked one, or a clinic from it waits for marks", async () => {
    const h = await house();
    await settle(h, his, "assumed");
    await settled(h, (b) => b.rows.filter((r) => r.part === "item" && r.state === "assumed").length === 2);
    await Bun.sleep(100);
    expect(of(await h.board(), "done_all_solved")).toEqual([]);
    await settle(h, his);
    await settled(h, (b) => of(b, "done_all_solved", object).length > 0);
    expect(await press(h, { do: "choose_clinic", decided: { ...JUDGED, options: ["1 item"] }, student: mira.key, kind: "similar_items", occasion: "book_or_lesson", title: "Clinic", sources: [SITTINGS.mira_mid], items: [itemKey(11)], types: [], dropped: [], on: TODAY })).toMatchObject({ is: "kept" });
    await settled(h, (b) => b.rows.some((r) => r.part === "paper") && of(b, "done_all_solved", object).length === 0);
    await Bun.sleep(100);
    expect(of(await h.board(), "done_all_solved", object)).toEqual([]);
  });
});

test("R19 homework_amount@2 proposes steps of the book even before the first homework comes back, then moves on after check", async () => {
  const h = await house();
  const [before] = of(await settled(h, (b) => of(b, "homework_amount", `student:${vega.key}`).length > 0), "homework_amount", `student:${vega.key}`);
  expect(before).toMatchObject({ object: `student:${vega.key}`, rule: "homework_amount@2", value: { units: ["ZZ01|12"] }, reason: "hw_next_units", facts: { days: 7, small_units: 1, last_done_percent: null } });
  expect(await check(h)).toMatchObject({ is: "kept" });
  const [after] = of(await settled(h, (b) => of(b, "homework_amount", `student:${vega.key}`).some((p) => (p.value["units"] as string[]).includes("ZZ01|21"))), "homework_amount", `student:${vega.key}`);
  expect(after).toMatchObject({ object: `student:${vega.key}`, rule: "homework_amount@2", value: { units: ["ZZ01|21"] }, reason: "hw_next_units", facts: { days: 7, small_units: 1, last_done_percent: 100 } });
});

test("R30 the tray of the wrong items holds each open one once, with its tests", async () => {
  const h = await house(), [one] = of(await settled(h, (b) => of(b, "clinic_from_wrong", `student:${mira.key}`).length > 0), "clinic_from_wrong", `student:${mira.key}`);
  expect(one!.value).toEqual({ kind: "wrong_items", sources: [SITTINGS.mira_new, SITTINGS.mira_mid, SITTINGS.mira_old], items: [8, 5, 4, 10].map(itemKey) });
});

describe("R47 a rule that fails", () => {
  const blind = async (h: House, homework: string, k: number) => press(h, { do: "check_homework", homework, all_done: false, not_done: ["x"], done_percent: 50, grade: "2", blind: true, rule: "all_done_a@1", proposed: { all_done: true, grade: "4" }, tap: `tap-blind-${k}-${++n}` }, [`homework:${homework}`]);
  test("K32.2 blind checks that differ do not stop it; a done that did not hold stops it with wrong_done, and he starts it again", async () => {
    const h = await house();
    expect(of(await h.board(), "all_done_a")).toHaveLength(1);
    expect(await blind(h, HOMEWORK.altair, 1)).toMatchObject({ is: "kept" });
    const homework = "h-propose-2", given = await press(h, { do: "set_homework", tap: "tap-propose-given", decided: { ...JUDGED, options: ["8 items"] }, student: altair.key, given_on: TODAY, due_on: NEXT_LESSON, text: "Items 1 to 8", units: ["ZZ01|12|2"], item_count: 8, free_days: 6 });
    expect(given).toMatchObject({ is: "kept" });
    const next = h.behind.play.fn("sql_board", { students: [altair.key], today: TODAY, recent: TODAY }) as { part: string; key: string; state: string }[];
    expect(await blind(h, next.find((r) => r.part === "homework" && r.state === "given")?.key ?? homework, 2)).toMatchObject({ is: "kept" });
    await Bun.sleep(100);
    const stillUp = await h.board();
    expect(stillUp.rules_stopped).toEqual([]);
    expect(of(stillUp, "all_done_a")).toHaveLength(1);
    expect(h.behind.play.fn("sql_rule_failing", { rule: storeRef("proposing_rule", "all_done_a") })).toBe(0);
    const counts = (h.behind.play.fn("sql_rules", {}) as { key: string; blind_differ: number }[]).find((r) => r.key === "all_done_a")!;
    expect(counts.blind_differ).toBe(2);

    // A done that followed `done_all_solved` and did not hold still stops it with `wrong_done`.
    const state = sectionStateKey(mira.key, "ZZ01|12|1"), object = `section_state:${state}`;
    await settle(h, [answerKey(SITTINGS.mira_mid, 5), answerKey(SITTINGS.mira_new, 1)]);
    const ready = await settled(h, (b) => of(b, "done_all_solved", object).length > 0);
    const prop = of(ready, "done_all_solved", object)[0]!;
    const doneTap = `tap-done-wrong-${++n}`;
    expect(await press(h, {
      tap: doneTap,
      do: "judge_section",
      section_state: state,
      verdict: "done",
      on: TODAY,
      with_items: [],
      decided: { ...JUDGED, proposal_by: "code", proposal: prop.reason, proposal_version: prop.rule, rule: prop.rule, proposed: prop.value, blind: false },
    }, [object])).toMatchObject({ is: "kept" });
    const dec = `d-${doneTap}`;
    expect(await press(h, { do: "record_outcome", decision: dec, verdict: "not_held", evidence: [], excused: false })).toMatchObject({ is: "kept" });
    const stopped = await settled(h, (b) => b.rules_stopped.length === 1);
    expect(stopped.rules_stopped[0]).toMatchObject({ rule: "done_all_solved", fault: "wrong_done" });
    await h.again();
    expect((await h.board()).rules_stopped.map((r) => r.rule)).toEqual(["done_all_solved"]);
    expect(await press(h, { do: "start_rule", rule: "done_all_solved" }, ["proposing_rule:done_all_solved"])).toMatchObject({ is: "kept" });
    await settled(h, (b) => b.rules_stopped.length === 0);
  });
});

test("R15 a homework that he excused today is on the board and nothing is proposed to it", async () => {
  const h = await house(), homework = HOMEWORK.vega, record = `lesson_record:${vega.key}|${TODAY}`;
  expect(await press(h, { do: "not_here", student: vega.key, day: TODAY, here: false, reason: "ill", homework }, [record, `homework:${homework}`])).toMatchObject({ is: "kept" });
  const b = await settled(h, (x) => x.rows.some((r) => r.key === homework && r.state === "excused"));
  expect(of(b, "all_done_a", `homework:${homework}`)).toEqual([]);
});

test("R18 a book that stands at a large unit: what is next begins at the first section below it", async () => {
  const h = await house();
  expect(h.behind.play.batch({ request_id: "at-large", actions: [{ request_id: "1", action_type: "choose_next", parameters: { this: storeRef("lesson_decision", "d-at-large"), teacher: storeRef("teacher", TEACHER), device: "pc", tapped_at: timeAt(0), proposal_by: "nobody", seen: [], options: ["a"], choice: "a", blind: false, on_paper_first: false, expected: JUDGED.expected, check_on: JUDGED.check_on, student_book: storeRef("student_book", studentBookKey(vega.key, "ZZ01")), unit: storeRef("book_unit", "ZZ01|20"), for_on: NEXT_LESSON } }] }, timeAt(0))).toMatchObject({ ok: true });
  // He said it today: the proposal then lists further small units, so it shows where "next" begins.
  expect(await press(h, { do: "not_here", student: vega.key, day: TODAY, here: false, reason: "said_today", homework: HOMEWORK.vega }, [`lesson_record:${vega.key}|${TODAY}`, `homework:${HOMEWORK.vega}`])).toMatchObject({ is: "kept" });
  const [one] = of(await settled(h, (b) => of(b, "homework_amount", `student:${vega.key}`).some((p) => p.reason === "hw_same_again")), "homework_amount", `student:${vega.key}`);
  expect(one!.value["units"]).toContain("ZZ01|21");
});

test("R16 after `said today` the proposal repeats the homework and adds the next small unit without `uncounted` in value", async () => {
  const h = await house(), homework = HOMEWORK.vega;
  expect(await press(h, { do: "not_here", student: vega.key, day: TODAY, here: false, reason: "said_today", homework }, [`lesson_record:${vega.key}|${TODAY}`, `homework:${homework}`])).toMatchObject({ is: "kept" });
  const [one] = of(await settled(h, (b) => of(b, "homework_amount", `student:${vega.key}`).some((p) => p.reason === "hw_same_again")), "homework_amount", `student:${vega.key}`);
  expect(one!.value["units"]).toEqual(["ZZ01|12|2", "ZZ01|21"]);
  expect("uncounted" in one!.value).toBe(false);
});

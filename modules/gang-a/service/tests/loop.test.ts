/**
 * K27: the first circle of the decision loop over the real service and memory store (specs/gang-a/loop.md Q1 to Q7).
 * Invented pupils only.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { HOMEWORK, itemKey, NEXT_LESSON, PUPILS, SITTINGS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import nextTimeKind, { type NextTimeContent } from "../../contract/job/kinds/next-time.ts";
import { copyTap, decisionKey, homeworkKey, sectionStateKey, storeRef as ref, studentBookKey } from "../../contract/keys.ts";
import type { Board } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { homeworkSteps, ruleOfRows, type HomeworkInput, type SeenRow } from "../../contract/rules.ts";
import { House, memory, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });

const { vega, mira } = PUPILS;
const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: timeAt(0) } as const;
const JUDGED = {
  proposal_by: "nobody",
  seen: [],
  options: ["give_homework", "leave_out"],
  blind: false,
  on_paper_first: false,
  expected: "all done",
  check_on: NEXT_LESSON,
} as const;

let seq = 0;
const makeTap = (tag: string): string => `loop-${tag}-${++seq}`;
const send = (h: House, p: Record<string, unknown>, sees: readonly string[] = [], at = timeAt(1)) =>
  h.press(pressSchema.parse({ tap: makeTap("p"), at, device: "pc", saw: Object.fromEntries(sees.map((id) => [id, h.revision(id)])), ...p }));
const ofRule = (b: Board, rule: string, object?: string) =>
  b.proposals.filter((p) => (p.rule === rule || p.rule.startsWith(`${rule}@`)) && (object === undefined || p.object === object));
async function settled(h: House, is: (b: Board) => boolean, part: 1 | 2 = 1): Promise<Board> {
  let b = await h.board(part);
  await until("proposals settled", async () => is((b = await h.board(part))));
  return b;
}

/** Seed a fresh pupil with a multi-chapter book (including unit test) so every step of the loop can be exercised. */
async function houseWithBook(opts: { at?: string; startDay?: string; dueDays?: "4" | "7" } = {}): Promise<{ h: House; pupil: string; edition: string; sb: string }> {
  const h = new House((x) => memory(x.clock));
  houses.push(h);
  const pupil = "p-loop-1", edition = "ZZL1", sb = studentBookKey(pupil, edition);
  const weekDays = opts.dueDays === "4" ? ["mon", "fri"] : ["mon"];
  const act = (action_type: string, parameters: Record<string, unknown>) => ({ action_type, parameters });
  const units = [
    ["10", "", "large", "Chapter 1", 1],
    ["11", "10", "small", "Unit 1", 2],
    ["11|1", "11", "section", "Step 1", 3],
    ["11|2", "11", "section", "Step 2", 4],
    ["12", "10", "small", "Unit 2", 5],
    ["12|1", "12", "section", "Step 1", 6],
    ["12|2", "12", "section", "Step 2", 7],
    ["13", "10", "small", "Unit 3", 8],
    ["13|1", "13", "section", "Step 1", 9],
    ["13|2", "13", "section", "Step 2", 10],
    ["19", "13", "section", "대단원총괄평가", 11],
    ["20", "", "large", "Chapter 2", 12],
    ["21", "20", "small", "Unit 4", 13],
    ["21|1", "21", "section", "Step 1", 14],
    ["21|2", "21", "section", "Step 2", 15],
  ] as const;
  const r = h.behind.play.batch({
    request_id: "seed-loop-book",
    actions: [
      act("register_student", { student: ref("student", pupil), slug: pupil, name: "Lyra 리라", status: "active" }),
      act("enroll_student", { this: ref("enrollment", `${pupil}|${TEACHER}|2026-09-01`), student: ref("student", pupil), teacher: ref("teacher", TEACHER), class_label: "Part 1", part: 1, weekdays: weekDays, from_on: opts.startDay ?? "2026-09-01" }),
      act("record_book", { this: ref("book", "b-loop"), title: "Loop Book", grade: "M1" }),
      act("record_edition", { this: ref("book_edition", edition), book: ref("book", "b-loop"), label: "Loop Book 1-1" }),
      ...units.map(([k, parent, level, title, position]) =>
        act("record_unit", {
          this: ref("book_unit", `${edition}|${k}`),
          edition: ref("book_edition", edition),
          ...(parent ? { parent: ref("book_unit", `${edition}|${parent}`) } : {}),
          level,
          title,
          position,
        })),
      act("give_book", {
        this: ref("student_book", sb),
        student: ref("student", pupil),
        edition: ref("book_edition", edition),
        role: "main",
        from_on: "2026-09-01",
        ...(opts.at ? { at_unit: ref("book_unit", `${edition}|${opts.at}`) } : {}),
      }),
    ].map((a, i) => ({ ...a, request_id: String(i + 1) })),
  }, timeAt(0));
  if (!r.ok) throw new Error(`seed failed: ${r.code} ${r.failed.join(" ")}`);
  await h.open();
  return { h, pupil, edition, sb };
}

describe("K27 decision loop over real service", () => {
  test("1. evening one: takes one small unit out, rule rows kept, agrees false; next evening 100% -> next unit proposed, left-out one pale, reason names days", async () => {
    const { h, pupil, edition } = await houseWithBook({ dueDays: "4" });
    const him = `student:${pupil}`;
    const b1 = await settled(h, (b) => ofRule(b, "homework_amount", him).length > 0);
    const [p1] = ofRule(b1, "homework_amount", him);
    expect(p1).toMatchObject({
      rule: "homework_amount@2",
      value: { units: [`${edition}|11`, `${edition}|12`] },
      reason: "hw_next_units",
      facts: { days: 4, small_units: 2, last_done_percent: null },
    });

    // Give only unit 11, leaving unit 12 out.
    const tap1 = makeTap("hw1");
    const r1 = await send(h, {
      tap: tap1,
      do: "set_homework",
      student: pupil,
      given_on: TODAY,
      due_on: "2027-01-15",
      text: `- 2027-01-15까지\n- Loop Book, Unit 1`,
      units: [`${edition}|11`],
      parts: [{ line: 0, on: "book_unit", key: `${edition}|11`, how: "solve" }],
      free_days: 3,
      decided: {
        ...JUDGED,
        proposal_by: "code",
        proposal: p1!.reason,
        proposal_version: p1!.rule,
        rule: p1!.rule,
        proposed: p1!.value,
        blind: false,
      },
    });
    expect(r1).toMatchObject({ is: "kept" });

    // Decision holds both rule.proposed and rule.basis, agrees = false.
    const d1 = h.behind.play.get("lesson_decision", decisionKey(tap1))!;
    expect(d1.props["agrees"]).toBe(false);
    const seen1 = d1.props["seen"] as SeenRow[];
    expect(seen1.some((r) => r.what === "rule.proposed")).toBe(true);
    expect(seen1.some((r) => r.what === "rule.basis")).toBe(true);
    const recovered1 = ruleOfRows(seen1);
    expect(recovered1).not.toBeNull();
    expect(homeworkSteps(recovered1!.basis as HomeworkInput)).toMatchObject({ units: p1!.value["units"], reason: p1!.reason });

    // Check homework 100%.
    const hwKey = homeworkKey(tap1);
    expect(await send(h, {
      do: "check_homework",
      homework: hwKey,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      blind: false,
    }, [`homework:${hwKey}`])).toMatchObject({ is: "kept" });

    // Verify next_time derive proposes unit 13 and puts unit 12 as pale + left_out_last: true (not chosen).
    const boardRows = h.behind.play.fn("sql_board", { students: [pupil], today: TODAY, recent: "2026-12-12" });
    const book = h.behind.play.fn("sql_book", { edition });
    const sections = h.behind.play.fn("sql_section_states", { student: pupil, edition });
    const past = h.behind.play.fn("sql_homework_past", { student: pupil });
    const days = h.behind.play.fn("sql_days_ahead", { student: pupil, today: TODAY });
    const d = nextTimeKind.derive(
      { student: pupil, day: TODAY },
      nextTimeKind.facts.parse({ board: boardRows, today_told: [], today_hw: null, book, sections, past, days, calendar: [] }),
      { due_on: "2027-01-15" },
    );
    const c = d.content as NextTimeContent;
    expect(c.proposal).toMatchObject({
      units: [`${edition}|13`],
      pale: [`${edition}|12`],
      reason: "hw_next_units",
      facts: { days: 4, small_units: 1, last_done_percent: 100 },
    });
    expect(c.pale).toEqual([`${edition}|12`]);
    expect(c.units).toEqual([`${edition}|13`]);
    const paleLine = c.lines.find((l) => l.unit === `${edition}|12`);
    const propIdx = c.lines.findIndex((l) => l.unit === `${edition}|13`);
    const paleIdx = c.lines.findIndex((l) => l.unit === `${edition}|12`);
    expect(paleLine?.left_out_last).toBe(true);
    expect(paleIdx).toBe(propIdx + 1);

    // Q19: the same evening with the guess hidden from him: he left nothing out, so the sheet proposes unit 12 as before and calls nothing pale.
    const hidden = nextTimeKind.derive(
      { student: pupil, day: TODAY },
      nextTimeKind.facts.parse({ board: boardRows, today_told: [], today_hw: null, book, sections, past: (past as Record<string, unknown>[]).map((r) => ({ ...r, blind: 1 })), days, calendar: [] }),
      { due_on: "2027-01-15" },
    ).content as NextTimeContent;
    expect(hidden.pale).toEqual([]);
    expect(hidden.units).toContain(`${edition}|12`);
  });

  test("2. half done with one line torn: torn one proposed first, less is new, reason hw_undone", async () => {
    const { h, pupil, edition } = await houseWithBook({ dueDays: "4" });
    const him = `student:${pupil}`;
    const tap1 = makeTap("hw2");
    expect(await send(h, {
      tap: tap1,
      do: "set_homework",
      student: pupil,
      given_on: TODAY,
      due_on: "2027-01-15",
      text: `- 2027-01-15까지\n- Unit 1\n- Unit 2`,
      units: [`${edition}|11`, `${edition}|12`],
      parts: [
        { line: 0, on: "book_unit", key: `${edition}|11`, how: "solve" },
        { line: 1, on: "book_unit", key: `${edition}|12`, how: "solve" },
      ],
      free_days: 3,
      decided: JUDGED,
    })).toMatchObject({ is: "kept" });
    const hwKey = homeworkKey(tap1);
    expect(await send(h, {
      do: "check_homework",
      homework: hwKey,
      all_done: false,
      not_done: ["Unit 2"],
      done_percent: 50,
      grade: "2",
      blind: false,
    }, [`homework:${hwKey}`])).toMatchObject({ is: "kept" });

    const b = await settled(h, (x) => ofRule(x, "homework_amount", him).some((p) => p.reason === "hw_undone"));
    const [p] = ofRule(b, "homework_amount", him);
    expect(p).toMatchObject({
      rule: "homework_amount@2",
      value: { units: [`${edition}|12`] },
      reason: "hw_undone",
      facts: { days: 4, small_units: 1, last_done_percent: 50 },
    });
  });

  test("3. giving then check taken back as typo: proposal returns to what it was before", async () => {
    const { h, pupil, edition } = await houseWithBook({ dueDays: "4" });
    const him = `student:${pupil}`;
    const b0 = await settled(h, (b) => ofRule(b, "homework_amount", him).length > 0);
    const before = ofRule(b0, "homework_amount", him)[0]!;

    const tap1 = makeTap("hw3");
    expect(await send(h, {
      tap: tap1,
      do: "set_homework",
      student: pupil,
      given_on: TODAY,
      due_on: "2027-01-15",
      text: `- 2027-01-15까지\n- Unit 1`,
      units: [`${edition}|11`],
      parts: [{ line: 0, on: "book_unit", key: `${edition}|11`, how: "solve" }],
      free_days: 3,
      decided: JUDGED,
    })).toMatchObject({ is: "kept" });
    const hwKey = homeworkKey(tap1);
    expect(await send(h, {
      do: "check_homework",
      homework: hwKey,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      blind: false,
    }, [`homework:${hwKey}`])).toMatchObject({ is: "kept" });

    // Proposal advances after check.
    await settled(h, (b) => ofRule(b, "homework_amount", him).some((p) => (p.value["units"] as string[]).includes(`${edition}|13`)));

    // Take back the check as typo.
    expect(await send(h, { do: "uncheck_homework", homework: hwKey }, [`homework:${hwKey}`])).toMatchObject({ is: "kept" });
    const bBack = await settled(h, (b) => ofRule(b, "homework_amount", him).some((p) => JSON.stringify(p.value) === JSON.stringify(before.value)));
    expect(ofRule(bBack, "homework_amount", him)[0]).toEqual(before);
  });

  test("4. end of chapter: unit test alone, then next chapter", async () => {
    const { h, pupil, edition } = await houseWithBook({ dueDays: "4" });
    const him = `student:${pupil}`;
    const finish = (sec: string, n: number) => {
      const sKey = sectionStateKey(pupil, `${edition}|${sec}`);
      return h.behind.play.batch({
        request_id: `fin-${sec}-${n}`,
        actions: [
          { request_id: "1", action_type: "open_section", parameters: { this: ref("section_state", sKey), student: ref("student", pupil), section: ref("book_unit", `${edition}|${sec}`), since_on: "2027-01-05" } },
          { request_id: "2", action_type: "judge_section", parameters: { this: ref("lesson_decision", `d-fin-${sec}-${n}`), ...WHO, proposal_by: "nobody", seen: [], options: ["done"], choice: "done", blind: false, on_paper_first: false, expected: "holds", check_on: "2027-02-22", section_state: ref("section_state", sKey), verdict: "done", since_on: "2027-01-05" } },
        ],
      }, timeAt(0));
    };
    for (const [i, sec] of ["11|1", "11|2", "12|1", "12|2", "13|1", "13|2"].entries()) expect(finish(sec, i).ok).toBe(true);
    const b1 = await settled(h, (b) => ofRule(b, "homework_amount", him).some((p) => p.reason === "hw_chapter_test"));
    expect(ofRule(b1, "homework_amount", him)[0]).toMatchObject({
      value: { units: [`${edition}|19`] },
      reason: "hw_chapter_test",
      facts: { days: 4, small_units: 0, last_done_percent: null },
    });

    // Finish unit test -> next chapter's small unit.
    expect(finish("19", 99).ok).toBe(true);
    const b2 = await settled(h, (b) => ofRule(b, "homework_amount", him).some((p) => p.reason === "hw_next_units" && (p.value["units"] as string[]).includes(`${edition}|21`)));
    expect(ofRule(b2, "homework_amount", him)[0]).toMatchObject({
      value: { units: [`${edition}|21`] },
      reason: "hw_next_units",
    });
  });

  test("5. first evening after switch: one homework from an old record checked by him produces a proposal", async () => {
    const { h, pupil, edition } = await houseWithBook({ dueDays: "4" });
    const him = `student:${pupil}`;
    const copiedHw = "h-copied-loop-1", copiedDec = decisionKey(copyTap("loop-1"));
    const seeded = h.behind.play.batch({
      request_id: "seed-copied-hw",
      actions: [{
        request_id: "1",
        action_type: "set_homework",
        parameters: {
          this: ref("lesson_decision", copiedDec),
          teacher: ref("teacher", TEACHER),
          device: "terminal",
          tapped_at: "2026-12-20T09:00:00Z",
          copied_day: "2026-12-20",
          proposal_by: "nobody",
          seen: [],
          options: ["Unit 1"],
          choice: "Unit 1",
          blind: false,
          on_paper_first: false,
          expected: "all done",
          check_on: TODAY,
          homework: ref("homework", copiedHw),
          student: ref("student", pupil),
          given_on: "2026-12-20",
          due_on: TODAY,
          text: "Unit 1",
          units: [ref("book_unit", `${edition}|11`)],
          free_days: 4,
        },
      }],
    }, timeAt(0));
    expect(seeded.ok).toBe(true);
    expect(await send(h, {
      do: "check_homework",
      homework: copiedHw,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      blind: false,
    }, [`homework:${copiedHw}`])).toMatchObject({ is: "kept" });

    const b = await settled(h, (x) => ofRule(x, "homework_amount", him).some((p) => p.facts?.["last_done_percent"] === 100));
    expect(ofRule(b, "homework_amount", him)[0]).toMatchObject({
      rule: "homework_amount@2",
      value: { units: [`${edition}|12`, `${edition}|13`] },
      reason: "hw_next_units",
      facts: { days: 4, small_units: 2, last_done_percent: 100 },
    });
  });

  test("6 & 7. homework and clinic both proposed and counted; store rows replay identical output; reserved seen refused; agrees normalizes small unit", async () => {
    const h = new House((x) => memory(x.clock));
    h.settings.clinic_from_wrong_counts = true;
    houses.push(h);
    await h.open();
    const him = `student:${mira.key}`;
    const b = await settled(h, (x) => ofRule(x, "homework_amount", him).length > 0 && ofRule(x, "clinic_from_wrong", him).length > 0);
    const hwProp = ofRule(b, "homework_amount", him)[0]!;
    const clProp = ofRule(b, "clinic_from_wrong", him)[0]!;

    // Reserved seen prefix refused (rule.* and text.*).
    for (const prefix of ["rule.proposed", "text.added"]) {
      const refRes = await send(h, {
        do: "set_homework",
        student: mira.key,
        given_on: TODAY,
        due_on: NEXT_LESSON,
        text: "Test",
        units: ["ZZ01|12"],
        free_days: 5,
        decided: { ...JUDGED, seen: [{ what: prefix, value: "x", key: "k", revision: "1/1", read_at: timeAt(1) }] },
      });
      expect(refRes).toMatchObject({ is: "refused", code: "seen_reserved" });
    }

    // Press homework using SECTIONS of the proposed small unit -> agrees MUST be true!
    const hwTap = makeTap("hw-agree");
    expect(await send(h, {
      tap: hwTap,
      do: "set_homework",
      student: mira.key,
      given_on: TODAY,
      due_on: NEXT_LESSON,
      text: `- ${NEXT_LESSON}까지\n- Common divisors, Step 1\n- Common divisors, Step 2`,
      units: ["ZZ01|12|1", "ZZ01|12|2"],
      ...(typeof hwProp.value["item_count"] === "number" ? { item_count: hwProp.value["item_count"] } : {}),
      free_days: 5,
      decided: {
        ...JUDGED,
        proposal_by: "code",
        proposal: hwProp.reason,
        proposal_version: hwProp.rule,
        rule: hwProp.rule,
        proposed: hwProp.value,
        blind: true,
      },
    })).toMatchObject({ is: "kept" });

    const hwDec = h.behind.play.get("lesson_decision", decisionKey(hwTap))!;
    expect(hwDec.props["agrees"]).toBe(true);
    const hwRecovered = ruleOfRows(hwDec.props["seen"] as SeenRow[]);
    expect(hwRecovered).not.toBeNull();
    expect(homeworkSteps(hwRecovered!.basis as HomeworkInput)).toMatchObject({
      units: hwProp.value["units"],
      reason: hwProp.reason,
    });

    // Press clinic disagreeing blindly with clinic proposal.
    const clTap = makeTap("cl-press");
    expect(await send(h, {
      tap: clTap,
      do: "choose_clinic",
      student: mira.key,
      kind: "similar_items",
      occasion: "book_or_lesson",
      title: "Clinic loop",
      sources: [SITTINGS.mira_new],
      items: [itemKey(11)],
      types: [],
      dropped: [],
      on: TODAY,
      decided: {
        ...JUDGED,
        options: ["1 item"],
        proposal_by: "code",
        proposal: clProp.reason,
        proposal_version: clProp.rule,
        rule: clProp.rule,
        proposed: clProp.value,
        blind: true,
      },
    })).toMatchObject({ is: "kept" });

    const clDec = h.behind.play.get("lesson_decision", decisionKey(clTap))!;
    expect(clDec.props["agrees"]).toBe(false);
    expect((clDec.props["seen"] as SeenRow[]).some((r) => r.what === "rule.proposed")).toBe(true);

    // Both rules are counted in sql_rules and sql_rule_failing sees them independently.
    const rules = h.behind.play.fn("sql_rules", {}) as { key: string; cases: number; same: number; blind: number; blind_differ: number }[];
    expect(rules.find((r) => r.key === "homework_amount")).toMatchObject({ cases: 1, same: 1, blind: 1, blind_differ: 0 });
    expect(rules.find((r) => r.key === "clinic_from_wrong")).toMatchObject({ cases: 1, same: 0, blind: 1, blind_differ: 1 });
    expect(h.behind.play.fn("sql_rule_failing", { rule: ref("proposing_rule", "homework_amount") })).toBe(0);
    expect(h.behind.play.fn("sql_rule_failing", { rule: ref("proposing_rule", "clinic_from_wrong") })).toBe(0);

    // Second blind disagree on clinic_from_wrong is counted in sql_rules but does not trigger sql_rule_failing (results only).
    const clTap2 = makeTap("cl-press2");
    expect(await send(h, {
      tap: clTap2,
      do: "choose_clinic",
      student: vega.key,
      kind: "similar_items",
      occasion: "book_or_lesson",
      title: "Clinic loop 2",
      sources: [SITTINGS.vega_after],
      items: [itemKey(12)],
      types: [],
      dropped: [],
      on: TODAY,
      decided: {
        ...JUDGED,
        options: ["1 item"],
        proposal_by: "code",
        proposal: clProp.reason,
        proposal_version: clProp.rule,
        rule: clProp.rule,
        proposed: clProp.value,
        blind: true,
      },
    })).toMatchObject({ is: "kept" });
    const rulesAfter = h.behind.play.fn("sql_rules", {}) as { key: string; cases: number; blind_differ: number }[];
    expect(rulesAfter.find((r) => r.key === "clinic_from_wrong")).toMatchObject({ cases: 2, blind_differ: 2 });
    expect(rulesAfter.find((r) => r.key === "homework_amount")).toMatchObject({ cases: 1, blind_differ: 0 });
    expect(h.behind.play.fn("sql_rule_failing", { rule: ref("proposing_rule", "clinic_from_wrong") })).toBe(0);
    expect(h.behind.play.fn("sql_rule_failing", { rule: ref("proposing_rule", "homework_amount") })).toBe(0);
    void HOMEWORK;
  });
});

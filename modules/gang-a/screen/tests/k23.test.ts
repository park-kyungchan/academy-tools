/**
 * K23: prove-then-mend tests for exam_paper's four claims:
 *   4. A pool with a multiple-choice (`obj`) item stops BEFORE the press and fake edu-ops refuses it.
 *   3. Searched items carry type names from cache or store (one read for all), never "유형 모름".
 *   2. `sql_items_met` carries the newest result, help, and its day, shown on A/B cuttings.
 *   1. `sql_type_wrong` counts wrong/tried pupils and last wrong day by type, shown on A/B cuttings.
 */
import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, emptyWorld, modes } from "../../contract/fake/edu-ops.ts";
import { itemKey, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { jobOf } from "../../contract/job/registry.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { storeRef } from "../../contract/keys.ts";
import { jobAnswer, type JobAnswer } from "../../contract/messages/api.ts";
import { buildArgv } from "../../contract/ops/table.ts";
import { EFFECT_KINDS } from "../../contract/vocabulary.ts";
import { say, WORDS } from "../../contract/words.ts";
import { Both, JUDGED } from "../../runner/tests/both.ts";
import { House } from "../../service/tests/house.ts";
import face from "../jobs/exam-paper.ts";
import { model } from "../jobs/model/exam-paper.ts";
import { bench, text } from "./jobs/open.ts";

const houses: (House | Both)[] = [];
afterEach(async () => {
  for (const h of houses.splice(0)) await h.close();
});
afterAll(sweep);

const examKind = jobOf("exam_paper")!;

async function bothHouse(): Promise<Both> {
  const h = new Both();
  houses.push(h);
  await h.open();
  return h;
}

function seedItems(h: Both, defs: readonly { n: number; form?: "obj" | "sbj" | "des"; written?: boolean; type?: string; outer?: boolean }[]): string[] {
  const actions = defs.map((d) => ({
    request_id: `k23-item-${d.n}`,
    action_type: "record_item",
    parameters: {
      this: storeRef("item", itemKey(d.n)),
      label: `ZZ k23 item ${d.n}`,
      unit: storeRef("book_unit", "ZZ01|11"),
      item_type: storeRef("item_type", d.type ?? "900000003001"),
      difficulty: 2,
      written: d.written ?? d.form === "des",
      ...(d.form ? { form: d.form } : {}),
      ...(d.outer === false ? {} : { outer_key: `92000000${String(d.n).padStart(4, "0")}` }),
    },
  }));
  const res = h.store.write({ request_id: `k23-seed-${defs.map((d) => `${d.n}${d.form ?? "x"}`).join("-")}`, actions }, h.utc);
  if (!res.ok) throw new Error(`seedItems failed: ${res.code} ${res.failed.join(",")}`);
  return defs.map((d) => itemKey(d.n));
}

async function buildExam(h: Both, paper: string, items: string[], points?: (string | undefined)[]): Promise<void> {
  const b = await h.press(
    {
      do: "begin_exam",
      tap: `tap-k23-begin-${paper}`,
      paper,
      title: `K23 ${paper}`,
      grade: "M1",
      on: TODAY,
      pupils: [PUPILS.vega.key, PUPILS.rigel.key],
    },
    [`paper:${paper}`],
  );
  expect(b.is).toBe("kept");
  for (let i = 0; i < items.length; i++) {
    const n = i + 1;
    const pts = points?.[i];
    const r = await h.press(
      {
        do: "set_exam_slot",
        tap: `tap-k23-slot-${paper}-${n}`,
        paper,
        number: n,
        candidates: [items[i]!],
        item: items[i]!,
        meant_to_catch: `Check ${n}`,
        expected_percent: 60,
        ...(pts !== undefined ? { points: pts } : {}),
      },
      [`paper:${paper}`, `exam_slot:${paper}|${n}`],
    );
    expect(r.is).toBe("kept");
  }
  const rc = await h.press(
    { do: "choose_exam_items", tap: `tap-k23-choose-${paper}`, decided: { ...JUDGED, options: [String(items.length)], expected: "60%", check_on: TODAY }, paper, items },
    [`paper:${paper}`],
  );
  expect(rc.is).toBe("kept");
}

test("Claim 4: pool with obj item stops before press naming item numbers (en+ko), paper with same items goes on, fake edu-ops refuses obj in pool", async () => {
  const h = await bothHouse();
  const keys = seedItems(h, [
    { n: 1, form: "obj" },
    { n: 2, form: "sbj" },
    { n: 3, form: "obj" },
    { n: 4, form: "des" },
  ]);
  const paper = "c-k23-pool-obj";
  await buildExam(h, paper, keys, ["25", "25", "25", "25"]);

  // 1) Pool draft MUST stop BEFORE the press with pool_choice_item, naming item numbers 1, 3, and keeping real `obj` (never turning obj into sbj).
  const vPool = await h.view("exam_paper", { paper, day: TODAY, group: "Part 1" }, { as: "pool" });
  expect(vPool.view.presses[0]?.off).toBe("pool_choice_item");
  const poolItems = (vPool.content["items"] as { type: string }[]) ?? [];
  expect(poolItems.map((x) => x.type)).toEqual(["obj", "sbj", "obj", "des"]);
  const meta = vPool.view.pages.flatMap((p) => p.blocks).find((b) => b.is === "list" && b.word === "ep_meta");
  expect(meta?.is === "list" && meta.lines.find((l) => l.key === "pool_choice_nos")?.text).toBe("1, 3");

  // Service refuses press before any LMS call.
  const refused = await h.send(vPool, "tap-k23-pool-obj-send");
  expect(refused).toMatchObject({ is: "refused", code: "pool_choice_item" });

  // English and Korean words exist and say a pool takes written answers only.
  expect(Object.hasOwn(WORDS, "pool_choice_item")).toBe(true);
  expect(say("pool_choice_item", "en").toLowerCase()).toContain("written");
  expect(say("pool_choice_item", "ko")).toContain("객관식");

  // Screen model & door show the refusal and item numbers "1, 3".
  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper, day: TODAY, group: "Part 1" });
  t.job.edits = { as: "pool" };
  t.job.shown = { view: vPool.view, example: false, answer: vPool };
  t.job.typed.set("tab", "lms");
  expect(model(t.job).lms.reason).toBe("pool_choice_item");
  const doorText = text(t.drawn().find((n) => n.props.class === "sheet ep-door"));
  expect(doorText).toContain("1, 3");
  expect(doorText.toLowerCase()).toContain("written");

  // 2) Paper with the SAME items goes on (no stop, confirms on LMS).
  const vPaper = await h.view("exam_paper", { paper, day: TODAY, group: "Part 1" }, { as: "paper" });
  expect(vPaper.view.presses[0]?.off).toBeUndefined();
  const keptPaper = await h.send(vPaper, "tap-k23-paper-ok");
  expect(keptPaper.is).toBe("kept");
  await h.live(30, () => h.effect("tap-k23-paper-ok").state === "confirmed");
  expect(h.effect("tap-k23-paper-ok").state).toBe("confirmed");

  // 3) Fake edu-ops refuses `obj` in a pool (both pool-plan and pool-save) as the real one does.
  const dir = mkdtempSync(join(scratch("k23-pool"), "obj-"));
  const draftPath = join(dir, "draft.json");
  const planPath = join(dir, "plan.json");
  writeFileSync(draftPath, JSON.stringify({
    name: "Bad pool",
    candidates: [
      { key: keys[0], outerLectureKey: "920000000001", type: "obj", unitName: "U1" },
      { key: keys[1], outerLectureKey: "920000000002", type: "sbj", unitName: "U2" },
    ],
  }));
  const all = new Set(EFFECT_KINDS);
  const planArgv = buildArgv("exam.pool_plan", { draft: draftPath, title: "Bad pool", out: planPath }, all);
  if (!planArgv.ok) throw new Error("planArgv failed");
  const fakeRes = answer(planArgv.argv, emptyWorld(), modes("ok"));
  expect(fakeRes.exit).toBe(2);
  expect(JSON.parse(fakeRes.stdout)).toMatchObject({ ok: false, status: "refused", reasonCode: "reusable_pool_input_invalid" });
});

test("Claim 3: searched items resolve type names from store (one read for all) or cache, never '유형 모름' when known", async () => {
  const h = new House();
  houses.push(h);
  await h.open({
    ops: {
      ask: (c) => {
        if (c.op === "item_bank.find") {
          return Promise.resolve({
            is: "ok" as const,
            data: {
              items: [
                // In store's object_item_type (900000003001 = "Number of divisors"), cache says "not known"
                { key: "900000099001", label: "not known", type: "900000003001", difficulty: "2", form: "obj" },
                // Not in store's object_item_type, cache carries its type name in label
                { key: "900000099002", label: "Cached New Type", type: "900000003999", difficulty: "3", form: "sbj" },
                // Neither in store nor in cache -> must remain genuinely unknown
                { key: "900000099003", label: "not known", type: "900000003888", difficulty: "1", form: "des" },
              ],
              totalCount: 3,
              missing: { nothing: true, types: [] },
            },
          });
        }
        return Promise.resolve(null);
      },
      others: () => Promise.resolve({}),
    },
  });

  // Begin a brand-new empty exam so NO items of type 900000003001 are already in candidate_items.
  const paper = "c-k23-search-types";
  const began = h.behind.play.batch({
    request_id: "k23-c3-begin",
    actions: [{
      request_id: "1",
      action_type: "draft_exam",
      parameters: {
        this: storeRef("paper", paper),
        title: "Search type names",
        grade: "M1",
        items: [],
        types: [],
        dropped: [],
        pupils: [storeRef("student", PUPILS.vega.key)],
        made_on: TODAY,
        teacher: storeRef("teacher", "t-1"),
        device: "pc",
        tapped_at: "2027-01-11T09:00:00Z",
      },
    }],
  }, "2027-01-11T09:00:00Z");
  expect(began.ok).toBe(true);

  const searchEdit = { search: { want: { by: "unit", unit: "11" }, count: 24 } };
  const ans: JobAnswer = jobAnswer.parse(await (await h.ask("/api/job/exam_paper", {
    body: { input: { paper, day: TODAY, group: "Part 1" }, edits: searchEdit, size: "pc" },
  })).json());
  expect(ans.code).toBeUndefined();

  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper, day: TODAY, group: "Part 1" });
  t.job.edits = searchEdit;
  t.job.shown = { view: ans.view, example: false, answer: ans };
  const m = model(t.job);
  const pair = m.activeSlot!.candidatePair;
  expect(pair.map((c) => c.key)).toEqual(["900000099001", "900000099002"]);
  expect(pair[0]!.itemTypeLabel).toBe("Number of divisors");
  expect(pair[1]!.itemTypeLabel).toBe("Cached New Type");
  // Reasons on cuttings A and B must name both types, NEVER "type not known" / "유형 모름".
  const comp = m.activeSlot!.compared!;
  expect(comp.own[0]!.join(" ")).toContain("Number of divisors");
  expect(comp.own[1]!.join(" ")).toContain("Cached New Type");
  expect(comp.own[0]!.join(" ")).not.toContain("type not known");
  expect(comp.own[1]!.join(" ")).not.toContain("type not known");
  // Third item (neither in store nor cache) stays genuinely unknown.
  const third = m.activeSlot!.candidates.find((c) => c.key === "900000099003")!;
  expect(third.itemTypeLabel).toBe("");
});

test("Claim 2: sql_items_met carries newest result, help, and result_day; shown on A/B cuttings and never in approved content", async () => {
  const h = new House();
  houses.push(h);
  await h.open();
  const s = h.behind.play;

  // Vega met item 21 twice: 2026-12-20 wrong+alone, then 2027-01-05 blank+helped (newest!).
  // Vega also sat an exam paper holding item 24 on 2027-01-07 with 0 wrong -> implicit right on 2027-01-07.
  // Vega also has item 29 only on an unmarked clinic paper on TODAY -> result "".
  const seeded = s.batch({
    request_id: "k23-c2-seed",
    actions: [
      {
        request_id: "1", action_type: "record_sitting",
        parameters: { this: storeRef("sitting", "lms:990000023001"), student: storeRef("student", PUPILS.vega.key), label: "Older quiz", kind: "section", source: "lms", section: storeRef("book_unit", "ZZ01|11|1"), date_state: "known", taken_on: "2026-12-20", read_at: "2026-12-20T09:00:00Z", try_state: "first", items_total: 5, items_wrong: 1, grading: "graded" },
      },
      {
        request_id: "2", action_type: "record_answer",
        parameters: { this: storeRef("attempt_item", "lms:990000023001|1"), student: storeRef("student", PUPILS.vega.key), sitting: storeRef("sitting", "lms:990000023001"), item: storeRef("item", itemKey(21)), section: storeRef("book_unit", "ZZ01|11|1"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2026-12-20" },
      },
      {
        request_id: "3", action_type: "record_sitting",
        parameters: { this: storeRef("sitting", "lms:990000023002"), student: storeRef("student", PUPILS.vega.key), label: "Newer quiz", kind: "section", source: "lms", section: storeRef("book_unit", "ZZ01|11|1"), date_state: "known", taken_on: "2027-01-05", read_at: "2027-01-05T09:00:00Z", try_state: "later", items_total: 5, items_wrong: 1, grading: "graded" },
      },
      {
        request_id: "4", action_type: "record_answer",
        parameters: { this: storeRef("attempt_item", "lms:990000023002|1"), student: storeRef("student", PUPILS.vega.key), sitting: storeRef("sitting", "lms:990000023002"), item: storeRef("item", itemKey(21)), section: storeRef("book_unit", "ZZ01|11|1"), number: 1, label: "1", result: "blank", try_state: "later", help: "helped", grading: "graded", opened_on: "2027-01-05" },
      },
      {
        request_id: "5", action_type: "draft_exam",
        parameters: { this: storeRef("paper", "c-k23-old-ex"), title: "Earlier exam", grade: "M1", items: [], types: [], dropped: [], pupils: [storeRef("student", PUPILS.vega.key)], made_on: "2027-01-07", teacher: storeRef("teacher", "t-1"), device: "pc", tapped_at: "2027-01-07T08:00:00Z" },
      },
      {
        request_id: "6", action_type: "set_exam_slot",
        parameters: { this: storeRef("exam_slot", "c-k23-old-ex|1"), paper: storeRef("paper", "c-k23-old-ex"), number: 1, candidates: [storeRef("item", itemKey(24))], item: storeRef("item", itemKey(24)), meant_to_catch: "check", expected_percent: 60 },
      },
      {
        request_id: "7", action_type: "choose_exam_items",
        parameters: { this: storeRef("lesson_decision", "d-k23-old-ex"), teacher: storeRef("teacher", "t-1"), proposal_by: "nobody", seen: [], options: ["1"], choice: "1", blind: false, on_paper_first: false, expected: "check", check_on: "2027-02-01", device: "pc", tapped_at: "2027-01-07T08:05:00Z", paper: storeRef("paper", "c-k23-old-ex"), items: [storeRef("item", itemKey(24))] },
      },
      {
        request_id: "8", action_type: "record_sitting",
        parameters: { this: storeRef("sitting", "own:k23-ex-right"), student: storeRef("student", PUPILS.vega.key), label: "Earlier exam", kind: "exam", source: "paper", paper: storeRef("paper", "c-k23-old-ex"), date_state: "known", taken_on: "2027-01-07", read_at: "2027-01-07T10:00:00Z", try_state: "first", items_total: 1, items_wrong: 0, grading: "graded", teacher: storeRef("teacher", "t-1"), device: "pc", tapped_at: "2027-01-07T10:00:00Z" },
      },
      {
        request_id: "9", action_type: "choose_clinic",
        parameters: { this: storeRef("lesson_decision", "d-k23-c2-cl"), teacher: storeRef("teacher", "t-1"), proposal_by: "nobody", seen: [], options: ["1"], choice: "1", blind: false, on_paper_first: false, expected: "met", check_on: "2027-02-01", device: "pc", tapped_at: "2027-01-11T08:00:00Z", paper: storeRef("paper", "c-k23-c2-cl"), student: storeRef("student", PUPILS.vega.key), kind: "similar_items", occasion: "book_or_lesson", title: "Unmarked", sources: [], items: [storeRef("item", itemKey(29))], types: [], dropped: [], made_on: TODAY },
      },
    ],
  }, "2027-01-11T08:00:00Z");
  expect(seeded).toMatchObject({ ok: true });

  const metRows = s.fn("sql_items_met", {
    students: [PUPILS.vega.key],
    items: [itemKey(21), itemKey(24), itemKey(29)],
  }) as { item: string; student: string; day: string; where: string; result?: string; help?: string; result_day?: string }[];

  const row21 = metRows.find((r) => r.item === itemKey(21) && r.day === "2027-01-05");
  expect(row21).toMatchObject({ result: "blank", help: "helped", result_day: "2027-01-05" });
  const row24 = metRows.find((r) => r.item === itemKey(24));
  expect(row24).toMatchObject({ result: "right", help: "", result_day: "2027-01-07" });
  const row29 = metRows.find((r) => r.item === itemKey(29));
  expect(row29).toMatchObject({ where: "paper", result: "", help: "", result_day: "" });

  // Draft of EXAM (slot 1 has candidates [21, 24]) carries met result beside candidates, NEVER in approved content.
  const ans: JobAnswer = jobAnswer.parse(await (await h.ask("/api/job/exam_paper", {
    body: { input: { paper: "c-invented-exam", day: TODAY, group: "Part 1" }, edits: {}, size: "pc" },
  })).json());
  expect(ans.code).toBeUndefined();
  expect(JSON.stringify(ans.content)).not.toContain("helped");
  expect(JSON.stringify(ans.content)).not.toContain("2027-01-05");

  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper: "c-invented-exam", day: TODAY, group: "Part 1" });
  t.job.shown = { view: ans.view, example: false, answer: ans };
  t.job.typed.set("active_slot", "1");
  const m = model(t.job);
  const comp = m.activeSlot!.compared!;
  // Candidate A (item 21): Vega Blank, Helped 01/05; Candidate B (item 24): Vega Right 01/07
  expect(comp.own[0]!.join(" ")).toContain("Blank");
  expect(comp.own[0]!.join(" ")).toContain("Helped");
  expect(comp.own[0]!.join(" ")).toContain("01/05");
  expect(comp.own[1]!.join(" ")).toContain("Right");
  expect(comp.own[1]!.join(" ")).toContain("01/07");
});

test("Claim 1: sql_type_wrong counts wrong/tried pupils and last wrong day by type (1 answer once, corrected as now, copied only with known day) and shows on A/B cuttings", async () => {
  const h = new House();
  houses.push(h);
  await h.open();
  const s = h.behind.play;

  // Type 1 = 900000003001 (items 1, 4, 7, 10, 22, 25); Type 2 = 900000003002 (items 2, 5, 8, 23, 26); Type 3 = 900000003003 (items 3, 6, 9, 21, 24).
  // Seed already has for exam pupils [vega, rigel, mira]:
  //   Type 1: vega wrong item 1 (2027-01-06), rigel ungraded item 7 (2027-01-06), mira wrong item 4 & blank item 10 (2026-11-30).
  //   Type 2: rigel wrong item 2 (2027-01-06), mira wrong item 5 (2026-12-21) & item 8 (2027-01-04).
  // Add:
  //   - Vega old sitting on 2026-10-01 (> 60 days before TODAY 2027-01-11) wrong on item 3 (Type 3) -> MUST be excluded by 60-day window.
  //   - Vega copied sitting with date_state "unknown" (no taken_on, opened_on TODAY) wrong on item 6 (Type 3) -> MUST be excluded (unknown day).
  //   - Mira sitting with known day 2027-01-08 wrong on item 9 (Type 3), closed by copied decision d-copy-k23 -> MUST count (known day!).
  //   - Correct Mira's two Type 1 answers (item 4 & item 10) to "right" via mark_answer -> Mira tried Type 1, NO LONGER wrong!
  //   - Rigel sits an exam paper with item 3 (Type 3) on 2027-01-09 with 0 wrong -> Rigel tried Type 3, not wrong!
  const setup = s.batch({
    request_id: "k23-c1-seed",
    actions: [
      {
        request_id: "1", action_type: "record_sitting",
        parameters: { this: storeRef("sitting", "lms:990000023101"), student: storeRef("student", PUPILS.vega.key), label: "Old >60d", kind: "section", source: "lms", section: storeRef("book_unit", "ZZ01|21|1"), date_state: "known", taken_on: "2026-10-01", read_at: "2026-10-01T09:00:00Z", try_state: "first", items_total: 5, items_wrong: 1, grading: "graded" },
      },
      {
        request_id: "2", action_type: "record_answer",
        parameters: { this: storeRef("attempt_item", "lms:990000023101|1"), student: storeRef("student", PUPILS.vega.key), sitting: storeRef("sitting", "lms:990000023101"), item: storeRef("item", itemKey(3)), section: storeRef("book_unit", "ZZ01|21|1"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2026-10-01" },
      },
      {
        request_id: "3", action_type: "record_sitting",
        parameters: { this: storeRef("sitting", "lms:990000023102"), student: storeRef("student", PUPILS.vega.key), label: "Copied unknown day", kind: "section", source: "lms", section: storeRef("book_unit", "ZZ01|21|1"), date_state: "unknown", read_at: "2027-01-10T09:00:00Z", try_state: "unknown", items_total: 5, items_wrong: 1, grading: "graded" },
      },
      {
        request_id: "4", action_type: "record_answer",
        parameters: { this: storeRef("attempt_item", "lms:990000023102|1"), student: storeRef("student", PUPILS.vega.key), sitting: storeRef("sitting", "lms:990000023102"), item: storeRef("item", itemKey(6)), section: storeRef("book_unit", "ZZ01|21|1"), number: 1, label: "1", result: "wrong", try_state: "unknown", help: "unknown", grading: "graded", opened_on: TODAY },
      },
      {
        request_id: "5", action_type: "record_sitting",
        parameters: { this: storeRef("sitting", "lms:990000023103"), student: storeRef("student", PUPILS.mira.key), label: "Copied known day", kind: "section", source: "lms", section: storeRef("book_unit", "ZZ01|21|1"), date_state: "known", taken_on: "2027-01-08", read_at: "2027-01-08T09:00:00Z", try_state: "first", items_total: 5, items_wrong: 1, grading: "graded" },
      },
      {
        request_id: "6", action_type: "record_answer",
        parameters: { this: storeRef("attempt_item", "lms:990000023103|1"), student: storeRef("student", PUPILS.mira.key), sitting: storeRef("sitting", "lms:990000023103"), item: storeRef("item", itemKey(9)), section: storeRef("book_unit", "ZZ01|21|1"), number: 1, label: "1", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2027-01-08" },
      },
      {
        request_id: "7", action_type: "judge_item",
        parameters: { this: storeRef("lesson_decision", "d-copy-k23-c1"), teacher: storeRef("teacher", "t-1"), proposal_by: "nobody", seen: [], options: ["done"], choice: "done", blind: false, on_paper_first: false, expected: "done", check_on: "2027-02-01", copied_day: "2027-01-09", device: "terminal", tapped_at: "2027-01-09T09:00:00Z", attempt_item: storeRef("attempt_item", "lms:990000023103|1"), verdict: "done", solved_again: true },
      },
      {
        request_id: "8", action_type: "mark_answer",
        parameters: { this: storeRef("attempt_item", "lms:910000000004|4"), mark: storeRef("answer_mark", "m-k23-c1.4"), result: "right", correction: "typo", teacher: storeRef("teacher", "t-1"), device: "pc", tapped_at: "2027-01-11T09:00:00Z" },
      },
      {
        request_id: "9", action_type: "mark_answer",
        parameters: { this: storeRef("attempt_item", "lms:910000000004|9"), mark: storeRef("answer_mark", "m-k23-c1.9"), result: "right", correction: "typo", teacher: storeRef("teacher", "t-1"), device: "pc", tapped_at: "2027-01-11T09:00:00Z" },
      },
      {
        request_id: "10", action_type: "draft_exam",
        parameters: { this: storeRef("paper", "c-k23-c1-p"), title: "Practice", grade: "M2", items: [], types: [], dropped: [], pupils: [storeRef("student", PUPILS.rigel.key)], made_on: "2027-01-09", teacher: storeRef("teacher", "t-1"), device: "pc", tapped_at: "2027-01-09T08:00:00Z" },
      },
      {
        request_id: "11", action_type: "set_exam_slot",
        parameters: { this: storeRef("exam_slot", "c-k23-c1-p|1"), paper: storeRef("paper", "c-k23-c1-p"), number: 1, candidates: [storeRef("item", itemKey(3))], item: storeRef("item", itemKey(3)), meant_to_catch: "check", expected_percent: 60 },
      },
      {
        request_id: "12", action_type: "choose_exam_items",
        parameters: { this: storeRef("lesson_decision", "d-k23-c1-p"), teacher: storeRef("teacher", "t-1"), proposal_by: "nobody", seen: [], options: ["1"], choice: "1", blind: false, on_paper_first: false, expected: "check", check_on: "2027-02-01", device: "pc", tapped_at: "2027-01-09T08:05:00Z", paper: storeRef("paper", "c-k23-c1-p"), items: [storeRef("item", itemKey(3))] },
      },
      {
        request_id: "13", action_type: "record_sitting",
        parameters: { this: storeRef("sitting", "own:k23-c1-right"), student: storeRef("student", PUPILS.rigel.key), label: "Practice", kind: "exam", source: "paper", paper: storeRef("paper", "c-k23-c1-p"), date_state: "known", taken_on: "2027-01-09", read_at: "2027-01-09T10:00:00Z", try_state: "first", items_total: 1, items_wrong: 0, grading: "graded", teacher: storeRef("teacher", "t-1"), device: "pc", tapped_at: "2027-01-09T10:00:00Z" },
      },
      // Put candidates of DIFFERENT types on slot 1 of EXAM: A = itemKey(21) (Type 3), B = itemKey(25) (Type 1, unused in any slot)
      {
        request_id: "14", action_type: "set_exam_slot",
        parameters: { this: storeRef("exam_slot", "c-invented-exam|1"), paper: storeRef("paper", "c-invented-exam"), number: 1, candidates: [storeRef("item", itemKey(21)), storeRef("item", itemKey(25))], item: storeRef("item", itemKey(21)), meant_to_catch: "check", expected_percent: 70 },
      },
    ],
  }, "2027-01-11T09:00:00Z");
  expect(setup).toMatchObject({ ok: true });

  // Query sql_type_wrong directly with 60-day window (2026-11-12):
  const rows = s.fn("sql_type_wrong", {
    students: [PUPILS.vega.key, PUPILS.rigel.key, PUPILS.mira.key],
    types: ["900000003001", "900000003002", "900000003003"],
    since: "2026-11-12",
  }) as { item_type: string; wrong_pupils: number; tried_pupils: number; wrong_answers: number; last_wrong_on: string }[];

  // Type 1: vega wrong (2027-01-06), rigel tried (ungraded -> not wrong), mira corrected to right (tried, not wrong) -> 1 of 3 wrong, 1 wrong answer, last 2027-01-06
  expect(rows.find((r) => r.item_type === "900000003001")).toEqual({
    item_type: "900000003001", wrong_pupils: 1, tried_pupils: 3, wrong_answers: 1, last_wrong_on: "2027-01-06",
  });
  // Type 2: rigel wrong (2027-01-06) + mira wrong twice (2026-12-21, 2027-01-04) -> 2 of 2 wrong, 3 wrong answers, last 2027-01-06
  expect(rows.find((r) => r.item_type === "900000003002")).toEqual({
    item_type: "900000003002", wrong_pupils: 2, tried_pupils: 2, wrong_answers: 3, last_wrong_on: "2027-01-06",
  });
  // Type 3: vega's >60d sitting & unknown-day sitting excluded; mira known-day copied-closed wrong (2027-01-08) + rigel right (2027-01-09) -> 1 of 2 wrong, 1 wrong answer, last 2027-01-08
  expect(rows.find((r) => r.item_type === "900000003003")).toEqual({
    item_type: "900000003003", wrong_pupils: 1, tried_pupils: 2, wrong_answers: 1, last_wrong_on: "2027-01-08",
  });

  // Draft of EXAM carries type_wrong beside each candidate (never in approved content) and shows it on A/B cuttings:
  const ans: JobAnswer = jobAnswer.parse(await (await h.ask("/api/job/exam_paper", {
    body: { input: { paper: "c-invented-exam", day: TODAY, group: "Part 1" }, edits: {}, size: "pc" },
  })).json());
  expect(ans.code).toBeUndefined();
  expect(JSON.stringify(ans.content)).not.toContain("2027-01-08");
  expect(JSON.stringify(ans.content)).not.toContain("wrong_pupils");

  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper: "c-invented-exam", day: TODAY, group: "Part 1" });
  t.job.shown = { view: ans.view, example: false, answer: ans };
  // Slot 1: EXAM (grade M1) has last_exam `c-invented-opened` on 2026-12-30, so Mira's 2026-11-30 Type 1 answers are before the last exam!
  // Since 2026-12-30: Type 3 = 1 of 2 wrong (last 01/08), Type 1 = 1 of 2 wrong (last 01/06) -> differs -> stands on each cutting!
  t.job.typed.set("active_slot", "1");
  const c1 = model(t.job).activeSlot!.compared!;
  expect(c1.own[0]!.join(" ")).toContain("1 of 2 wrong (last 01/08)");
  expect(c1.own[1]!.join(" ")).toContain("1 of 2 wrong (last 01/06)");
  // Slot 2: A is item 22 (Type 1) vs B is item 25 (Type 1) -> same type_wrong -> stands ONCE in `same` above, never on cuttings!
  t.job.typed.set("active_slot", "2");
  const c2 = model(t.job).activeSlot!.compared!;
  expect(c2.same.join(" ")).toContain("1 of 2 wrong (last 01/06)");
  expect(c2.own[0]!.join(" ")).not.toContain("1 of 2 wrong");
  expect(c2.own[1]!.join(" ")).not.toContain("1 of 2 wrong");

  // Exam for grade M3 (no earlier exam -> 60-day window 2026-11-12) includes Mira's 2026-11-30 Type 1 answers (1 of 3 wrong) and excludes Vega's 2026-10-01 Type 3 answer!
  const noLast = s.batch({
    request_id: "k23-c1-nolast",
    actions: [
      {
        request_id: "1", action_type: "draft_exam",
        parameters: { this: storeRef("paper", "c-k23-m3"), title: "M3 Exam", grade: "M3", items: [], types: [], dropped: [], pupils: [storeRef("student", PUPILS.vega.key), storeRef("student", PUPILS.rigel.key), storeRef("student", PUPILS.mira.key)], made_on: TODAY, teacher: storeRef("teacher", "t-1"), device: "pc", tapped_at: "2027-01-11T09:10:00Z" },
      },
      {
        request_id: "2", action_type: "set_exam_slot",
        parameters: { this: storeRef("exam_slot", "c-k23-m3|1"), paper: storeRef("paper", "c-k23-m3"), number: 1, candidates: [storeRef("item", itemKey(21)), storeRef("item", itemKey(25))], item: storeRef("item", itemKey(21)), meant_to_catch: "check", expected_percent: 70 },
      },
    ],
  }, "2027-01-11T09:10:00Z");
  expect(noLast).toMatchObject({ ok: true });
  const ansM3: JobAnswer = jobAnswer.parse(await (await h.ask("/api/job/exam_paper", {
    body: { input: { paper: "c-k23-m3", day: TODAY, group: "Part 1" }, edits: {}, size: "pc" },
  })).json());
  const t3 = await b.tool(b.desk.classSubject, { paper: "c-k23-m3", day: TODAY, group: "Part 1" });
  t3.job.shown = { view: ansM3.view, example: false, answer: ansM3 };
  t3.job.typed.set("active_slot", "1");
  const cM3 = model(t3.job).activeSlot!.compared!;
  expect(cM3.own[0]!.join(" ")).toContain("1 of 2 wrong (last 01/08)");
  expect(cM3.own[1]!.join(" ")).toContain("1 of 3 wrong (last 01/06)");
});

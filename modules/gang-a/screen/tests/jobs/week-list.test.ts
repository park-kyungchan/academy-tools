/** Tests for week_list (R50 to R52, Q50 to Q52 of jobs.md), through the model, the real service Jobs, and the invented class. */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EFFECT_RULES } from "../../../contract/effect/rules.ts";
import { OLD_DONE, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { NOTHING_READ } from "../../../contract/invented/play.ts";
import weekList from "../../../contract/job/kinds/week-list.ts";
import { sectionStateKey, storeRef } from "../../../contract/keys.ts";
import type { PressAnswer } from "../../../contract/messages/api.ts";
import type { Press } from "../../../contract/messages/press.ts";
import { DONE_ITEMS, RATE_ITEMS, doneMayBeWrong } from "../../../contract/rules.ts";
import { ruleId, rulesToRegister } from "../../../contract/rules/propose.ts";
import { answerTo, fromPress } from "../../../contract/store/from-press.ts";
import { MemoryStore } from "../../../contract/store/memory.ts";
import { WORDS } from "../../../contract/words.ts";
import { Jobs, nobodyAnswers } from "../../../service/jobs.ts";
import { Rules } from "../../../service/rules.ts";
import type { Store } from "../../../service/store.ts";
import { freshStore } from "../../invented/make.ts";
import weekListFace from "../../jobs/week-list.ts";
import { model } from "../../jobs/model/week-list.ts";
import { InventedClass } from "../../transport/invented.ts";
import { all, bench, text, until, wait } from "./open.ts";

const NOW = "2027-01-11T09:30:00Z";
const CHECK_DAY = "2027-02-01"; // When OLD_DONE in invented class becomes due.

function wrapStore(m: MemoryStore): Store {
  return {
    get: async (t: string, k: string) => m.get(t, k),
    fn: async (name: string, args: Record<string, unknown>) => m.fn(name, args),
    naming: async (t: string, field: string, ref: { native_key: string }) =>
      m.keys(t).map((k) => m.get(t, k)!).filter((o) => {
        const v = o.props[field] as { native_key?: string } | undefined;
        return v?.native_key === ref.native_key;
      }),
    batch: async (b: Parameters<MemoryStore["batch"]>[0]) => m.batch(b, NOW),
    raw: async (sql: string) => { throw new Error(`unexpected raw: ${sql}`); },
  } as unknown as Store;
}

function realSend(m: MemoryStore, rules: Rules, p: Press): Promise<PressAnswer> {
  const made = fromPress(p, {
    teacher: TEACHER,
    now: NOW,
    find: (t, k) => m.get(t, k),
    ...NOTHING_READ,
    ask: (fn, args) => m.fn(fn, args),
    ruleOf: (k) => EFFECT_RULES[k as keyof typeof EFFECT_RULES],
    draft: () => null,
  });
  const ans = answerTo(p.tap, made.ok ? m.batch(made.batch, NOW) : made, 1);
  if (ans.is === "kept") return rules.after(p).then(() => ans);
  return Promise.resolve(ans);
}

/** Seed a real MemoryStore with rules registered + a planted rule-proposed done that fails `doneMayBeWrong`. */
async function seedWithRuleDone() {
  const m = freshStore();
  // Register proposing_rule before planting the decision so `decided_at >= counts_from` (R47).
  m.batch({
    request_id: "rules-init",
    actions: rulesToRegister(() => null).map((a, i) => ({ ...a, request_id: String(i + 1) })),
  }, "2026-12-01T00:00:00Z");
  const store = wrapStore(m);
  const rules = new Rules(store, () => {});
  await rules.read();

  const decKey = "d-rule-done-vega";
  const secKey = sectionStateKey(PUPILS.vega.key, "ZZ01|12|1");
  const batch = m.batch({
    request_id: "plant-rule-done",
    actions: [
      { action_type: "open_section", request_id: "a1", parameters: { this: storeRef("section_state", secKey), student: storeRef("student", PUPILS.vega.key), section: storeRef("book_unit", "ZZ01|12|1"), since_on: "2026-12-01" } },
      {
        action_type: "judge_section",
        request_id: "a2",
        parameters: {
          this: storeRef("lesson_decision", decKey),
          teacher: storeRef("teacher", TEACHER),
          proposal_by: "code",
          proposal: "done_all_solved",
          proposal_version: ruleId("done_all_solved"),
          rule: storeRef("proposing_rule", "done_all_solved"),
          agrees: true,
          seen: [{ what: "section", value: "open, 7 days", key: secKey, revision: "r0", read_at: "2026-12-10T03:00:00Z" }, ...["rule.basis", "text.struck", "shown.uncounted"].map((what) => ({ what, value: "{}", key: secKey, revision: "", read_at: "2026-12-10T03:00:00Z" }))],
          options: ["done", "open", "assumed", "waived"],
          choice: "done",
          reason_code: "checked_on_paper",
          expected: "first tries right later",
          check_on: TODAY,
          blind: false,
          on_paper_first: false,
          device: "pc",
          tapped_at: "2026-12-10T03:00:00Z",
          section_state: storeRef("section_state", secKey),
          verdict: "done",
          since_on: "2026-12-10",
        },
      },
      {
        action_type: "record_sitting",
        request_id: "a3",
        parameters: {
          this: storeRef("sitting", "lms:910000000099"),
          student: storeRef("student", PUPILS.vega.key),
          label: "Common divisors, step 1",
          kind: "section",
          source: "lms",
          section: storeRef("book_unit", "ZZ01|12|1"),
          date_state: "known",
          taken_on: "2027-01-05",
          read_at: "2027-01-05T09:00:00Z",
          try_state: "first",
          items_total: 8,
          items_wrong: 5,
          wrong_unlisted: 5,
          grading: "graded",
        },
      },
    ],
  }, "2026-12-10T03:00:00Z");
  if (!batch.ok) throw new Error(`plant failed: ${JSON.stringify(batch)}`);
  await rules.read();
  return { m, store, rules, decKey, secKey };
}

/** A real Jobs-backed Transport for testing end-to-end against real service Jobs + MemoryStore. */
function makeServiceBench(m: MemoryStore, rules: Rules, day = TODAY) {
  const dir = mkdtempSync(join(tmpdir(), "wl-svc-"));
  const store = wrapStore(m);
  const jobs = new Jobs({ store, ops: nobodyAnswers, now: () => Date.parse(NOW), dir });
  const page = new InventedClass({ day, read_at: NOW, rows: { 1: [], 2: [] }, books: {} }, () => ({ view: { title: "week_list", pages: [{ blocks: [] }], presses: [] }, example: true }), () => NOW, [weekList]);
  page.job = async (kind, ask) => {
    const a = await jobs.view(kind, { input: ask?.input ?? {}, edits: ask?.edits ?? {}, size: ask?.size ?? "pc" }, TEACHER);
    if (!a) throw new Error(`no job ${kind}`);
    return { view: a.view, example: false, answer: a };
  };
  page.answer = (p) => {
    throw new Error(`use async press: ${p.do}`);
  };
  page.press = async (p) => realSend(m, rules, p);
  return { page, jobs, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const makeDueRow = (over: Record<string, unknown> = {}) => ({
  key: "d-1",
  student: PUPILS.vega.key,
  kind: "judge_section",
  choice: "done",
  expected: "first tries right later",
  check_on: TODAY,
  blind: 0,
  student_name: PUPILS.vega.name,
  decided_at: "2026-12-21T09:10:00Z",
  proposal: "",
  rule: "",
  agrees: "",
  unit_key: "ZZ01|11|1",
  unit_title: "Step 1",
  item_label: "",
  section_state_key: sectionStateKey(PUPILS.vega.key, "ZZ01|11|1"),
  section_state_revision: "rev-1",
  standing_decision: "d-1",
  homework_state: "",
  done_percent: "",
  grade: "",
  unit_position: 3,
  paper_key: "",
  paper_title: "",
  paper_state: "",
  items_total: "",
  items_wrong: "",
  ungraded: 0,
  ...over,
});

const baseFacts = (over: Record<string, unknown> = {}) => ({
  due: [],
  lesson: [{ student: PUPILS.vega.key, name: PUPILS.vega.name, part: 1, class_label: "Part 1", from_on: "2026-09-07", state: "here" }],
  tries: [],
  exams: [],
  rules: [],
  week: [],
  ...over,
});

describe("week_list (Q50 to Q52)", () => {
  test("Q50 glance orders lesson pupils first then newest section, translates templates, handles -1 excused, 0 wrong, unknown, and excludes copied", async () => {
    const facts = baseFacts({
      due: [
        makeDueRow({ key: "d-old-sec", student: PUPILS.vega.key, student_name: PUPILS.vega.name, unit_key: "ZZ01|11|1", unit_position: 3, choice: "done", decided_at: "2026-12-01T00:00:00Z" }),
        makeDueRow({ key: "d-nonlesson", student: PUPILS.altair.key, student_name: PUPILS.altair.name, unit_key: "ZZ01|21|2", unit_position: 11, choice: "ZZ01|21|2", kind: "choose_next", expected: "not missed later", section_state_key: "", section_state_revision: "", standing_decision: "" }),
        makeDueRow({ key: "d-new-sec", student: PUPILS.vega.key, student_name: PUPILS.vega.name, unit_key: "ZZ01|12|2", unit_position: 7, kind: "set_homework", choice: "8 items until 2027-01-18", expected: "all done", homework_state: "excused", done_percent: "-1", grade: "", section_state_key: "", section_state_revision: "", standing_decision: "" }),
        makeDueRow({ key: "d-zero-wrong", student: PUPILS.vega.key, student_name: PUPILS.vega.name, unit_key: "ZZ01|12|1", unit_position: 6, kind: "judge_section", choice: "done", standing_decision: "d-zero-wrong" }),
        makeDueRow({ key: "d-clinic-unknown", student: PUPILS.vega.key, student_name: PUPILS.vega.name, unit_key: "ZZ01|11|2", unit_position: 4, kind: "choose_clinic", choice: "wrong_items: 3", paper_key: "c-1", paper_title: "Clinic A", paper_state: "printed", items_total: "", items_wrong: "", ungraded: 0, section_state_key: "", section_state_revision: "", standing_decision: "" }),
      ],
      tries: [
        // Vega without a single wrong answer: one row with wrong 0.
        { student: PUPILS.vega.key, section: "ZZ01|12|1", decision: "d-zero-wrong", done_on: "2026-12-21", items: 10, wrong: 0, own_items: 50, own_wrong: 10 },
      ],
      week: [
        { key: "d-copy", student: PUPILS.vega.key, kind: "judge_section", proposal: "", choice: "done", reason: "too_hard", blind: 0, on_paper_first: 0, corrected: "", verdict: "held", outcome: "o-copy", rule: "", agrees: 0, copied: 1, decided_at: "2027-01-05", cause: "", excused: 0, outcome_text: "", expected: "", check_on: TODAY },
        { key: "d-mine", student: PUPILS.vega.key, kind: "judge_section", proposal: "", choice: "done", reason: "no_time", blind: 0, on_paper_first: 0, corrected: "", verdict: "held", outcome: "o-mine", rule: "", agrees: 0, copied: 0, decided_at: "2027-01-05", cause: "", excused: 0, outcome_text: "", expected: "", check_on: TODAY },
      ],
    });

    const d = weekList.derive({ day: TODAY }, facts, {}) as { content: any; stops: string[] };
    expect(d.stops).toEqual([]);
    // Lesson pupil Vega comes before non-lesson Altair; within Vega, unit_position 7 -> 6 -> 4 -> 3.
    expect(d.content.due.map((r: any) => r.key)).toEqual(["d-new-sec", "d-zero-wrong", "d-clinic-unknown", "d-old-sec", "d-nonlesson"]);
    // Monday flag set for 2027-01-11 (Monday).
    expect(d.content.monday).toBe(true);
    // Copied row excluded from his judged list.
    expect(d.content.judged.map((r: any) => r.key)).toEqual(["d-mine"]);
    // agrees: 0 without a rule means NO rule comparison (null, never false).
    expect(d.content.judged[0].agrees).toBeNull();
    // Excused homework (-1) has no percentage and no held/not_held guess.
    const hw = d.content.due.find((r: any) => r.key === "d-new-sec");
    expect(hw.excused).toBe(true);
    expect(hw.guess).toBeNull();
    expect(hw.done_percent).toBeNull();
    // Zero wrong answers is known (wrong: 0, items: 10), and holds against 10/50 baseline.
    const zw = d.content.due.find((r: any) => r.key === "d-zero-wrong");
    expect(zw.wrong).toBe(0);
    expect(zw.items).toBe(10);
    expect(zw.guess).toBe(doneMayBeWrong({ items: 10, wrong: 0 }, { items: 50, wrong: 10 }) === "may_be_wrong" ? "not_held" : "held");
    // Clinic with empty items_total is unknown (null, never 0).
    const cl = d.content.due.find((r: any) => r.key === "d-clinic-unknown");
    expect(cl.items_total).toBeNull();
    expect(cl.guess).toBeNull();

    // Check rendered screen text has NO raw English templates, NO raw keys, NO "-1 %", and translates reason codes.
    const b = await bench({ faces: [weekListFace], kinds: [weekList] });
    b.page.job = async (_kind, ask) => {
      const dd = weekList.derive({ day: TODAY }, facts, ask?.edits ?? {}) as { content: Record<string, unknown>; stops: string[] };
      return { view: weekList.view(dd as never, ask?.size ?? "pc"), example: false, answer: { job: "week_list", view: weekList.view(dd as never, ask?.size ?? "pc"), digest: "", base: "", content: dd.content, recipient: "", saw: {} } };
    };
    const t = await b.tool(b.desk.classSubject, { day: TODAY });
    const says = t.says();
    expect(says).not.toContain("8 items until");
    expect(says).not.toContain("wrong_items: 3");
    expect(says).not.toContain("ZZ01|21|2");
    expect(says).not.toContain("first tries right later");
    expect(says).not.toContain("-1 %");
    expect(says).not.toContain("-1%");
    expect(says).not.toContain("d-copy");
    expect(says).not.toContain("no_time");
    // Korean translations too.
    b.desk.settings.language = "ko";
    const ko = t.says();
    expect(ko).toMatch(/인정 결석/);
    expect(ko).toMatch(/시간 부족/);
    expect(ko).toMatch(/빗나감|맞았음/);
    expect(ko).not.toContain("8 items until");
    expect(ko).not.toContain("wrong_items: 3");
    b.desk.close();
  });

  test("Q50 two different sections with the same title 'Step 1' are matched by keys, never by title", () => {
    const facts = baseFacts({
      due: [
        makeDueRow({ key: "d-a", unit_key: "ZZ01|11|1", unit_title: "Step 1", standing_decision: "d-a", unit_position: 3 }),
        makeDueRow({ key: "d-b", unit_key: "ZZ01|12|1", unit_title: "Step 1", standing_decision: "d-b", unit_position: 6 }),
      ],
      tries: [
        { student: PUPILS.vega.key, section: "ZZ01|11|1", decision: "d-a", done_on: "2026-12-21", items: 8, wrong: 5, own_items: 48, own_wrong: 13 },
        { student: PUPILS.vega.key, section: "ZZ01|12|1", decision: "d-b", done_on: "2026-12-21", items: 10, wrong: 0, own_items: 48, own_wrong: 13 },
      ],
    });
    const d = weekList.derive({ day: TODAY }, facts, {}) as { content: { due: any[] } };
    const a = d.content.due.find((r) => r.key === "d-a");
    const b = d.content.due.find((r) => r.key === "d-b");
    expect([a.items, a.wrong, a.guess]).toEqual([8, 5, "not_held"]);
    expect([b.items, b.wrong, b.guess]).toEqual([10, 0, "held"]);
  });

  test("Q51 too few tries show no pale guess and tell how many tries are missing (uses doneMayBeWrong)", () => {
    const facts = baseFacts({
      due: [
        makeDueRow({ key: "d-few-after", unit_key: "ZZ01|11|1", standing_decision: "d-few-after" }),
        makeDueRow({ key: "d-few-own", unit_key: "ZZ01|11|2", standing_decision: "d-few-own", unit_position: 4 }),
      ],
      tries: [
        { student: PUPILS.vega.key, section: "ZZ01|11|1", decision: "d-few-after", done_on: "2026-12-21", items: 5, wrong: 4, own_items: 45, own_wrong: 12 },
        { student: PUPILS.vega.key, section: "ZZ01|11|2", decision: "d-few-own", done_on: "2026-12-21", items: 8, wrong: 5, own_items: 20, own_wrong: 7 },
      ],
    });
    const d = weekList.derive({ day: TODAY }, facts, {}) as { content: { due: any[] } };
    const fewAfter = d.content.due.find((r) => r.key === "d-few-after");
    const fewOwn = d.content.due.find((r) => r.key === "d-few-own");
    expect(fewAfter.guess).toBeNull();
    expect(fewAfter.guess_state).toBe("too_few_tries");
    expect(fewAfter.missing_tries).toBe(DONE_ITEMS - 5);
    expect(fewOwn.guess).toBeNull();
    expect(fewOwn.guess_state).toBe("not_known_yet");
    expect(fewOwn.missing_own).toBe(RATE_ITEMS - (20 - 8));
  });

  test("Q51 Did not hold on a rule-proposed done stops the rule, leaves the board unchanged, and offers Open the section again with required correction slip (real Jobs + MemoryStore)", async () => {
    const { m, rules, decKey, secKey } = await seedWithRuleDone();
    const svc = makeServiceBench(m, rules, TODAY);
    try {
      const b = await bench({ faces: [weekListFace], kinds: [weekList], page: svc.page });
      const t = await b.tool(b.desk.classSubject, { day: TODAY });
      await until(() => t.job.ready && t.job.answer !== undefined);

      // Rule is in_use before pressing.
      expect(m.get("proposing_rule", "done_all_solved")?.props["state"]).toBe("in_use");
      // Pale guess comes from doneMayBeWrong (5/8 vs baseline 8/40).
      const line = model(t.job).due.find((r) => r.key === decKey)!;
      expect(line.guess).toBe("not_held");
      // Told as what was right: 3 of 8, beside the usual.
      expect([line.lane.real, line.lane.real_text]).toEqual([38, "3 of 8 right"]);
      expect(line.lane.mark).toBeGreaterThan(line.lane.real!);
      // No duplicate main button in the foot.
      expect(t.job.shown!.view.presses).toEqual([]);
      // Uses outcome.not_held, never bare not_held.
      expect(line.keys.not_held.label).toBe(WORDS["outcome.not_held"]![0]);
      expect(line.keys.not_held.label).not.toBe(WORDS["not_held"]![0]);

      // Press "Did not hold".
      expect(t.press(`outcome:${decKey}:not_held`)).toBe("");
      b.desk.flushMoments();
      await until(() => t.job.said?.how === "kept");

      // Rule stopped with fault wrong_done!
      expect(m.get("proposing_rule", "done_all_solved")?.props["state"]).toBe("stopped");
      expect(m.get("proposing_rule", "done_all_solved")?.props["fault"]).toBe("wrong_done");
      // Board section_state is UNCHANGED (still done)!
      expect(m.get("section_state", secKey)?.props["state"]).toBe("done");

      // Wait for re-read after kept: the decision is now in judged with its outcome key, and "Open the section again" stands beside it.
      await until(() => t.job.ready && model(t.job).judged.some((r) => r.key === decKey));
      const judged = model(t.job).judged.find((r) => r.key === decKey)!;
      expect(judged.verdict).toBe("not_held");
      expect(judged.outcome_key).not.toBe("");
      expect(judged.reopen_key).not.toBeNull();
      // The section is still done, so nothing says that it was opened.
      expect(judged.reopen_note).toBe("");

      // Correcting in the same open drawer after kept brings the plate up again and asks for the required correction reason.
      expect(t.press(`take:${decKey}`)).toBe("");
      expect(t.press(`outcome:${decKey}:held`)).toBe("");
      expect(b.desk.why?.is).toBe("correction");
      expect(b.desk.why?.required).toBe(true);
      b.desk.cancelWhy();
      expect(t.job.stopped).toBe("nothing_changed_back");

      // Close and reopen drawer: judged decision still there and can be corrected, and "Open the section again" is still there!
      b.desk.show(null);
      const t2 = await b.tool(b.desk.classSubject, { day: TODAY });
      await until(() => t2.job.ready && model(t2.job).judged.some((r) => r.key === decKey));
      const reopened = model(t2.job).judged.find((r) => r.key === decKey)!;
      expect(reopened.reopen_key).not.toBeNull();

      // Press "Open the section again" on its plate: asks required correction slip, sends nothing until answered!
      const sentBefore = b.sent.length;
      expect(t2.press(`reopen:${decKey}`)).toBe("");
      expect(b.desk.why?.is).toBe("correction");
      expect(b.desk.why?.required).toBe(true);
      expect(b.sent.length).toBe(sentBefore);
      // Answer the correction slip.
      b.desk.because("new_fact");
      await until(() => t2.job.said?.how === "kept");
      expect(m.get("section_state", secKey)?.props["state"]).toBe("open");
      b.desk.close();
    } finally {
      svc.cleanup();
    }
  });

  test("Q51 Unknown asks its cause (2 presses), refuses cause_missing and judged_already", async () => {
    const { m, rules, decKey } = await seedWithRuleDone();
    // Direct store refusals.
    const noCause = await realSend(m, rules, {
      do: "record_outcome", tap: "tap-no-cause", at: NOW, device: "pc", saw: {},
      decision: decKey, verdict: "unknown", evidence: [], excused: false,
    });
    expect(noCause).toMatchObject({ is: "refused", code: "cause_missing" });

    const b = await bench({ faces: [weekListFace], kinds: [weekList], page: makeServiceBench(m, rules, TODAY).page });
    const sent: Press[] = [];
    const origPress = b.page.press.bind(b.page);
    b.page.press = async (p) => { sent.push(p); return origPress(p); };
    const t = await b.tool(b.desk.classSubject, { day: TODAY });
    await until(() => t.job.ready && model(t.job).due.some((r) => r.key === decKey));

    // Press 1: "Unknown" opens causes, sends nothing!
    const sentBefore = sent.length;
    expect(t.press(`outcome:${decKey}:unknown`)).toBe("");
    await wait(20);
    expect(sent.length).toBe(sentBefore);
    expect(model(t.job).due.find((r) => r.key === decKey)!.asking_cause).toBe(true);

    // Press 2: pick a cause -> sends record_outcome with cause!
    expect(t.press(`cause:${decKey}:not_graded`)).toBe("");
    b.desk.flushMoments();
    await until(() => t.job.said?.how === "kept");
    expect(sent.at(-1)).toMatchObject({ do: "record_outcome", decision: decKey, verdict: "unknown", cause: "not_graded" });

    // Second outcome without supersedes is refused judged_already by the store.
    const dup = await realSend(m, rules, {
      do: "record_outcome", tap: "tap-dup-outcome", at: NOW, device: "pc", saw: {},
      decision: decKey, verdict: "held", evidence: [], excused: false,
    });
    expect(dup.is === "refused" || dup.is === "question").toBe(true);
    if (dup.is === "refused") expect(dup.code).toBe("judged_already");
    b.desk.close();
  });

  test("Q51 exam is one decision with one word, showing expected beside real share per number", () => {
    const facts = baseFacts({
      due: [
        makeDueRow({
          key: "d-exam-1", student: "", student_name: "", kind: "choose_exam_items",
          choice: "3 items", paper_key: "c-exam-1", paper_title: "Winter exam", paper_state: "marked",
          unit_key: "", unit_title: "", section_state_key: "", section_state_revision: "", standing_decision: "",
        }),
      ],
      exams: [
        { paper: "c-exam-1", number: 1, expected_percent: "70", sat: 4, wrong: "1", unsolved: "0", ungraded: "0" },
        { paper: "c-exam-1", number: 2, expected_percent: "50", sat: 4, wrong: "3", unsolved: "1", ungraded: "0" },
        { paper: "c-exam-1", number: 3, expected_percent: "60", sat: 0, wrong: "", unsolved: "", ungraded: "" },
      ],
    });
    const d = weekList.derive({ day: TODAY }, facts, {}) as { content: { due: any[] } };
    expect(d.content.due.length).toBe(1);
    const ex = d.content.due[0];
    expect(ex.exam_rows).toEqual([
      { number: 1, expected_percent: 70, real_percent: 75, sat: 4, wrong: 1, unsolved: 0, ungraded: 0 },
      { number: 2, expected_percent: 50, real_percent: 25, sat: 4, wrong: 3, unsolved: 1, ungraded: 0 },
      { number: 3, expected_percent: 60, real_percent: null, sat: 0, wrong: null, unsolved: null, ungraded: null },
    ]);
    expect(ex.guess).toBeNull();
  });

  test("Q51 nothing can be pressed while reading or before job.answer arrives", async () => {
    const b = await bench({ faces: [weekListFace], kinds: [weekList] });
    b.page.job = async () => ({
      view: { title: "week_list", pages: [{ blocks: [] }], presses: [] },
      example: false,
      answer: { job: "week_list", view: { title: "week_list", pages: [{ blocks: [] }], presses: [] }, digest: "", base: "", content: {}, recipient: "", code: "reading" },
    });
    const t = await b.tool(b.desk.classSubject, { day: TODAY });
    const m = model(t.job);
    expect(m.state).toBe("reading");
    expect(m.due).toEqual([]);
    expect(b.sent).toEqual([]);
    b.desk.close();
  });

  test("Q52 rules beneath show agreement, hidden differences, stopped fault, and start_rule; That screen back then shows kept seen/options/proposal without inventing", async () => {
    const { m, rules, decKey } = await seedWithRuleDone();
    // Stop rule by recording not_held directly.
    await realSend(m, rules, {
      do: "record_outcome", tap: "tap-stop-rule", at: NOW, device: "pc", saw: {},
      decision: decKey, verdict: "not_held", evidence: [], excused: false,
    });
    expect(m.get("proposing_rule", "done_all_solved")?.props["state"]).toBe("stopped");

    const svc = makeServiceBench(m, rules, TODAY);
    try {
      const b = await bench({ faces: [weekListFace], kinds: [weekList], page: svc.page });
      const t = await b.tool(b.desk.classSubject, { day: TODAY });
      await until(() => t.job.ready && model(t.job).rules.length > 0);

      const mod = model(t.job);
      const r = mod.rules.find((x) => x.key === "done_all_solved")!;
      expect(r.stopped).toBe(true);
      expect(r.fault_word).toBe(WORDS["wrong_done"]![0]);
      expect(r.start_key).not.toBeNull();
      expect(r.same_text).toContain("1");
      expect(r.blind_text).toBe(WORDS["wl_rule_no_blind"]![0]);

      // Inspect "That screen back then" for decKey (which HAS kept seen/options/proposal).
      expect(t.press(`take:${decKey}`)).toBe("");
      expect(t.press(`inspect:${decKey}`)).toBe("");
      await until(() => t.job.ready && model(t.job).inspected !== null);
      const insp = model(t.job).inspected!;
      expect(insp.key).toBe(decKey);
      expect(insp.has_seen).toBe(true);
      expect(insp.seen.length).toBe(1);
      expect(insp.seen[0]!.value).toBe(`${WORDS["open"]![0]}, 7 days`);
      expect(insp.options.length).toBe(4);
      expect(insp.reason_label).toBe(WORDS["checked_on_paper"]![0]);

      // Close inspect and open at CHECK_DAY where OLD_DONE (which has seen: [] in seed) is due!
      expect(t.press("inspect:close")).toBe("");
      await until(() => t.job.ready && model(t.job).inspected === null);
      const tDue = await b.tool(b.desk.classSubject, { day: CHECK_DAY });
      await until(() => tDue.job.ready && model(tDue.job).due.some((r) => r.key === OLD_DONE));
      expect(tDue.press(`inspect:${OLD_DONE}`)).toBe("");
      await until(() => tDue.job.ready && model(tDue.job).inspected?.key === OLD_DONE);
      expect(model(tDue.job).inspected!.has_seen).toBe(false);
      expect(model(tDue.job).inspected!.nothing_kept_text).toMatch(/Nothing was kept/i);

      // Start the stopped rule again!
      expect(tDue.press("start_rule:done_all_solved")).toBe("");
      await until(() => tDue.job.said?.how === "kept");
      expect(m.get("proposing_rule", "done_all_solved")?.props["state"]).toBe("in_use");
      b.desk.close();
    } finally {
      svc.cleanup();
    }
  });

  test("Q52 invented class keeps record_outcome presses and updates revisions", async () => {
    const b = await bench({ faces: [weekListFace], kinds: [weekList] });
    const t = await b.tool(b.desk.classSubject, { day: CHECK_DAY });
    await until(() => t.job.ready && model(t.job).due.length >= 6);
    const first = model(t.job).due[0]!;
    expect(t.press(`outcome:${first.key}:held`)).toBe("");
    b.desk.flushMoments();
    await until(() => t.job.said?.how === "kept");
    await until(() => t.job.ready && model(t.job).judged.some((r) => r.key === first.key));
    expect(model(t.job).judged.find((r) => r.key === first.key)!.verdict).toBe("held");
    // Same press again is off (nothing_changed).
    expect(model(t.job).judged.find((r) => r.key === first.key)!.keys.held.off).toBe("nothing_changed");
    b.desk.close();
  });

  test("Q50 no word of code, key, or raw enum leaks on screen in English or Korean", async () => {
    const b = await bench({ faces: [weekListFace], kinds: [weekList] });
    const t = await b.tool(b.desk.classSubject, { day: CHECK_DAY });
    await until(() => t.job.ready && model(t.job).due.length > 0);
    for (const lang of ["en", "ko"] as const) {
      b.desk.settings.language = lang;
      const rendered = text(t.drawn());
      for (const bad of ["done_all_solved", "all_done_a", "homework_amount", "clinic_from_wrong", "d-invented-", "ZZ01|", "wrong_items:", "outcome.not_held", "not_held", "cause_missing", "judged_already", "record_outcome", "judge_section"]) {
        expect([lang, bad, rendered.includes(bad)]).toEqual([lang, bad, false]);
      }
      if (lang === "en") expect(rendered).not.toMatch(/first tries right later|not missed later|8 items until/);
    }
    b.desk.close();
  });
});

describe("week_list, attacked before its face was drawn", () => {
  type Row = Record<string, unknown>;
  const derive = (facts: Row, input: Row = {}): { content: any; stops: string[] } => weekList.derive({ day: TODAY, ...input }, facts as never, {}) as never;
  const reads = (day: string): { name: string; fn?: string; args?: unknown }[] => weekList.reads({ day, teacher: TEACHER } as never, "/view", {}) as never;
  const weekRow = (over: Row = {}): Row => ({ key: "d-w", student: PUPILS.altair.key, kind: "set_homework", proposal: "", choice: "8 items until 2027-01-11", reason: "", blind: 0, on_paper_first: 0, corrected: "", verdict: "held", outcome: "o-w", rule: "", agrees: 0, copied: 0, decided_at: "2027-01-06", cause: "", excused: 0, outcome_text: "", expected: "all done", check_on: TODAY, ...over });

  test("Q51 what no reading counts is not told as 'no tries since': an item, an assumed section, a section that stands by another decision", () => {
    const c = derive(baseFacts({ due: [
      makeDueRow({ key: "d-item", kind: "judge_item", item_label: "7", standing_decision: "d-section" }),
      makeDueRow({ key: "d-assumed", choice: "assumed", standing_decision: "d-assumed" }),
      makeDueRow({ key: "d-moved", standing_decision: "d-later" }),
      makeDueRow({ key: "d-none", standing_decision: "d-none" }),
    ] })).content, of = (key: string) => c.due.find((r: any) => r.key === key);
    for (const key of ["d-item", "d-assumed", "d-moved"]) expect([key, of(key).guess_state, of(key).items, of(key).guess, of(key).missing_tries]).toEqual([key, "not_counted", null, null, 0]);
    // Here it was looked for, and there is none.
    expect([of("d-none").guess_state, of("d-none").items]).toEqual(["too_few_tries", 0]);
  });

  test("Q51 homework that was to come back whole is never proposed as held while something is missing", () => {
    const hw = (key: string, pct: string, over: Row = {}): Row => makeDueRow({ key, kind: "set_homework", choice: "8 items until 2027-01-11", expected: "all done", homework_state: "checked", done_percent: pct, section_state_key: "", standing_decision: "", ...over });
    const c = derive(baseFacts({ due: [hw("d-100", "100"), hw("d-88", "88"), hw("d-50", "50"), hw("d-own", "88", { expected: "most of it" }), hw("d-exc", "", { homework_state: "excused" }), hw("d-open", "", { homework_state: "given" })] })).content;
    expect(Object.fromEntries(c.due.map((r: any) => [r.key, [r.guess, r.guess_state]]))).toEqual({ "d-100": ["held", "holds"], "d-88": [null, "almost"], "d-50": ["not_held", "may_be_wrong"], "d-own": ["held", "holds"], "d-exc": [null, "excused"], "d-open": [null, "unknown"] });
  });

  test("Q50 a clinic that he waived says so, and is no result that is still to come", () => {
    const c = derive(baseFacts({ due: [makeDueRow({ key: "d-c", kind: "choose_clinic", choice: "wrong_items: 3", paper_key: "c-1", paper_state: "waived", section_state_key: "", standing_decision: "" })] })).content;
    expect([c.due[0].guess, c.due[0].guess_state]).toEqual([null, "waived"]);
  });

  test("Q50 a judged homework of a pupil without a lesson today keeps its name, and is never 'the class exam'", async () => {
    const pupils = [{ student: PUPILS.altair.key, name: PUPILS.altair.name }];
    expect(derive(baseFacts({ week: [weekRow()], pupils })).content.judged[0].student_name).toBe(PUPILS.altair.name);
    // Also where nobody can say the name.
    const b = await bench({ faces: [weekListFace], kinds: [weekList] }), facts = baseFacts({ week: [weekRow({ student: "p-gone" })] });
    b.page.job = async (_k, ask) => { const d = weekList.derive({ day: TODAY } as never, facts as never, ask?.edits as never ?? {} as never), view = weekList.view(d as never, "pc"); return { view, example: false, answer: { job: "week_list", view, digest: "", base: "", content: (d as any).content, recipient: "", saw: {} } }; };
    const t = await b.tool(b.desk.classSubject, { day: TODAY });
    expect(t.says()).not.toContain(WORDS["wl_class_exam"]![0]);
    b.desk.close();
  });

  test("Q50 a pupil who left the class is told as such, and comes after those who are there", () => {
    const due = [makeDueRow({ key: "d-left", student: PUPILS.altair.key, student_name: PUPILS.altair.name, unit_position: 9 }), makeDueRow({ key: "d-here", student: PUPILS.mira.key, student_name: PUPILS.mira.name, unit_position: 1 })];
    const c = derive(baseFacts({ due, pupils: [{ student: PUPILS.mira.key, name: PUPILS.mira.name }] })).content;
    expect(c.due.map((r: any) => [r.key, r.left])).toEqual([["d-here", false], ["d-left", true]]);
    // A list that could not be read says nothing about anybody.
    expect(derive(baseFacts({ due })).content.due.map((r: any) => r.left)).toEqual([false, false]);
    expect(reads(TODAY).find((r) => r.name === "pupils")).toMatchObject({ fn: "sql_week_records", args: { teacher: TEACHER, from_on: TODAY, until_on: TODAY } });
  });

  test("Q50 a judged decision that he corrected since is told as corrected, and no longer opens its section", () => {
    const row = weekRow({ key: "d-old", student: PUPILS.vega.key, kind: "judge_section", choice: "done", verdict: "not_held", corrected: "new_fact", expected: "first tries right later" });
    const j = derive(baseFacts({ week: [row], board: [{ part: "section", student: PUPILS.vega.key, key: "s-1", revision: "r1", about: "", label: "Step 1", state: "open", text: "d-new" }] })).content.judged[0];
    expect([j.corrected, j.section_state_key]).toEqual(["new_fact", ""]);
  });

  test("Q50 the reads stay under the limit of the store through a whole term", () => {
    // The store refuses an answer of more than 1 MiB (engine, function_answer_too_large) and sql_week cuts after 5000 rows, the newest first.
    const weeks = reads(TODAY).filter((r) => r.fn === "sql_week").map((r) => r.args as { from_on: string; until_on: string }).sort((a, b) => (a.from_on < b.from_on ? -1 : 1));
    const days = (a: string, b: string): number => (Date.parse(b) - Date.parse(a)) / 86_400_000;
    for (const w of weeks) expect(days(w.from_on, w.until_on)).toBeLessThan(14);
    weeks.slice(1).forEach((w, i) => expect(days(weeks[i]!.until_on, w.from_on)).toBe(1));
    expect(weeks.at(-1)!.until_on).toBe(TODAY);
    // A done is looked at after 42 days: what he judges on its day, and a week late, can still be corrected.
    expect(days(weeks[0]!.from_on, TODAY)).toBeGreaterThanOrEqual(49);
    // The board is asked for a few pupils, and for no more days than their decisions need.
    const board = weekList.reads({ day: TODAY } as never, "/view", {}).find((r) => r.name === "board") as unknown as { args: (f: Row) => { students: string[]; recent: string } };
    const many = Array.from({ length: 60 }, (_, i) => weekRow({ key: "d-" + i, student: "p-" + (i % 30), kind: "judge_section", choice: "done", verdict: i === 0 ? "not_held" : "held", decided_at: "2027-01-0" + (1 + (i % 9)) })), asked = board.args({ week: many, due: [] });
    expect(asked.students.length).toBeLessThanOrEqual(8); expect(asked.students).toContain("p-0"); expect(asked.recent >= "2026-12-31").toBe(true);
  });

  test("R59 neither what is due nor what was judged is another teacher's: the list asks for the one who looks", () => {
    const m = freshStore(), days = { from_on: "2026-12-01", until_on: "2027-01-31" }, keys = (fn: string, args: Row): string[] => (m.fn(fn, args) as { key: string }[]).map((r) => r.key);
    expect(keys("sql_decisions_due", { today: "2027-03-01", teacher: TEACHER })).toContain(OLD_DONE); expect(keys("sql_decisions_due", { today: "2027-03-01", teacher: "t-2" })).toEqual([]);
    expect(keys("sql_week", { ...days, teacher: TEACHER })).toContain(OLD_DONE); expect(keys("sql_week", { ...days, teacher: "t-2" })).toEqual([]);
    // Whoever names nobody is answered as before.
    expect(keys("sql_decisions_due", { today: "2027-03-01" })).toContain(OLD_DONE); expect(keys("sql_week", days)).toContain(OLD_DONE);
    for (const r of reads(TODAY).filter((x) => x.fn === "sql_decisions_due" || x.fn === "sql_week")) expect(r.args).toMatchObject({ teacher: TEACHER });
  });

  test("Q50 forty decisions on a Monday raise no alarm about a save that this tool never makes", async () => {
    const due = Array.from({ length: 40 }, (_, i) => makeDueRow({ key: "d-" + i, student: i % 2 ? PUPILS.vega.key : PUPILS.altair.key, student_name: i % 2 ? PUPILS.vega.name : PUPILS.altair.name }));
    const b = await bench({ faces: [weekListFace], kinds: [weekList] });
    b.page.job = async () => { const d = weekList.derive({ day: TODAY } as never, baseFacts({ due }) as never, {} as never), view = weekList.view(d as never, "pc"), content = (d as any).content; return { view, example: false, answer: { job: "week_list", view, digest: "", base: "", content, recipient: "", saw: {}, bytes: { content: JSON.stringify(content).length, request: JSON.stringify(content).length } } }; };
    const t = await b.tool(b.desk.classSubject, { day: TODAY });
    expect(t.job.answer!.bytes!.content).toBeGreaterThan(24_000);
    expect(t.says()).not.toMatch(/too long|of one save/);
    b.desk.close();
  });
});

describe("week_list, as he handles it", () => {
  type Row = Record<string, unknown>;
  /** The tool over facts of our own, any day. */
  const over = async (facts: Row, day = TODAY, stub?: (desk: any) => void) => {
    const b = await bench({ faces: [weekListFace], kinds: [weekList] });
    stub?.(b.desk);
    b.page.job = async (_k, ask) => { const d = weekList.derive({ day } as never, facts as never, (ask?.edits ?? {}) as never), view = weekList.view(d as never, "pc"); return { view, example: false, answer: { job: "week_list", view, digest: "", base: "", content: (d as any).content, recipient: "", saw: {} } }; };
    const t = await b.tool(b.desk.classSubject, { day });
    return { b, t, m: () => model(t.job) };
  };
  const count = (key: string, items: number, wrong: number, section = "ZZ01|11|1"): Row => ({ student: PUPILS.vega.key, section, decision: key, done_on: "2026-12-21", items, wrong, own_items: 40 + items, own_wrong: 8 + wrong });
  const balls = (n: unknown): number => all(n).filter((x) => String(x.props.class ?? "").startsWith("wl-ball")).length;
  const plate = (t: { drawn: () => unknown[] }): unknown => t.drawn().find((x: any) => String(x.props.class).includes("wl-plate"));

  test("a second tap never judges the next pupil: his plate takes no press until it lies still and the hand has paused", async () => {
    const { b, t, m } = await over(baseFacts({ due: [makeDueRow({ key: "d-1" }), makeDueRow({ key: "d-2", unit_key: "ZZ01|11|2", unit_position: 2 })], tries: [count("d-1", 10, 1)] }));
    expect(m().current!.key).toBe("d-1");
    expect(t.press("outcome:d-1:held")).toBe("");
    expect(m().current!.key).toBe("d-2");
    const said = b.desk.said.size, tap = (): void => { t.drawn().find((x) => x.props["data-press"] === "outcome:d-2:held")!.props.press!(); };
    for (let i = 0; i < 6; i++) { b.clock.ms += 200; tap(); }
    expect([b.desk.said.size, m().due.find((x) => x.key === "d-2")!.is]).toEqual([said, "open"]);
    b.clock.ms += 400;
    expect(t.press("outcome:d-2:held")).toBe("");
    expect(m().due.find((x) => x.key === "d-2")!.is).toBe("hand");
    b.desk.close();
  });

  test("what he pressed lies in the foot in his hand, is not called stored, and one press takes it back with nothing sent", async () => {
    const { b, t, m } = await over(baseFacts({ due: [makeDueRow({ key: "d-1" }), makeDueRow({ key: "d-2", unit_key: "ZZ01|11|2", unit_position: 2 })], tries: [count("d-1", 10, 1)] }));
    t.press("outcome:d-1:not_held");
    expect([m().last!.key, m().last!.is, m().last!.verdict, m().open]).toEqual(["d-1", "hand", "not_held", 1]);
    expect(t.says()).toContain(WORDS["wl_soon"]![0]); expect(t.says()).not.toContain(WORDS["wl_stored"]![0]);
    expect(t.press("undo")).toBe("");
    expect([m().current!.key, m().current!.is, m().last, m().open, b.sent.length]).toEqual(["d-1", "open", null, 2, 0]);
    b.desk.close();
  });

  test("where nobody measured there is no ball and nothing leans to 'Held'", async () => {
    const other = { section_state_key: "", standing_decision: "" }, due = [
      makeDueRow({ key: "d-none", standing_decision: "d-none" }), makeDueRow({ key: "d-item", kind: "judge_item", item_label: "7", standing_decision: "x" }),
      makeDueRow({ key: "d-hw", kind: "set_homework", choice: "8 items", expected: "all done", homework_state: "given", ...other }), makeDueRow({ key: "d-exc", kind: "set_homework", choice: "8 items", expected: "all done", homework_state: "excused", done_percent: "-1", ...other }),
      makeDueRow({ key: "d-cl", kind: "choose_clinic", choice: "retest: 3", paper_key: "c-1", paper_state: "marked", items_total: "3", items_wrong: "0", ungraded: 2, ...other }), makeDueRow({ key: "d-wv", kind: "choose_clinic", choice: "retest: 3", paper_key: "c-2", paper_state: "waived", ...other }),
      makeDueRow({ key: "d-next", kind: "choose_next", choice: "ZZ01|21|2", ...other }), makeDueRow({ key: "d-ex", student: "", student_name: "", kind: "choose_exam_items", choice: "2 items", paper_key: "c-3", ...other }),
    ];
    const { b, t, m } = await over(baseFacts({ due, exams: [{ paper: "c-3", number: 1, expected_percent: "70", sat: 0, wrong: "", unsolved: "", ungraded: "" }] }));
    expect(m().due.length).toBe(due.length);
    for (const x of m().due) {
      expect([x.key, x.guess, x.lane.real, x.keys.held.pale, x.keys.not_held.pale]).toEqual([x.key, null, null, false, false]);
      expect(x.lane.real_text).not.toBe("");
      t.press("take:" + x.key);
      expect([x.key, m().current!.key, balls(plate(t))]).toEqual([x.key, x.key, 0]);
    }
    b.desk.close();
  });

  test("too few to say anything is an open ring, and leans to nothing", async () => {
    const { b, t, m } = await over(baseFacts({ due: [makeDueRow({ key: "d-1" })], tries: [count("d-1", 3, 0)] })), x = m().current!;
    expect([x.lane.real, x.lane.few, x.guess, x.keys.held.pale]).toEqual([100, true, null, false]);
    expect(all(plate(t)).filter((n) => n.props.class === "wl-ball is-few").length).toBe(1);
    b.desk.close();
  });

  test("R50 at a lesson those who sit here, the others by one press; on a Monday everybody", async () => {
    const due = [makeDueRow({ key: "d-altair", student: PUPILS.altair.key, student_name: PUPILS.altair.name }), makeDueRow({ key: "d-mira", student: PUPILS.mira.key, student_name: PUPILS.mira.name }), makeDueRow({ key: "d-vega" })];
    const only = (desk: any): void => { const here = [PUPILS.vega.key, PUPILS.mira.key].map((key) => ({ key, name: key, toCome: false, rest: [] })), real = desk.pupils.bind(desk); desk.pupils = () => here.length ? [...real().filter((p: any) => here.some((x) => x.key === p.key))] : []; desk.absenceOf = (k: string) => (k === PUPILS.mira.key ? { state: "not_here" } : null); };
    const tue = await over(baseFacts({ due }), "2027-01-12", only);
    expect([tue.m().monday, tue.m().scope, tue.m().open, tue.m().current!.key, tue.m().others]).toEqual([false, "lesson", 1, "d-vega", 2]);
    expect(tue.t.says()).not.toContain(PUPILS.altair.name);
    expect(tue.t.press("scope:all")).toBe("");
    expect([tue.m().open, tue.m().others]).toEqual([3, 0]);
    // Who is here comes first, then who is away today, then the rest.
    expect(tue.m().due.map((x) => x.key)).toEqual(["d-vega", "d-mira", "d-altair"]);
    expect(tue.m().due[1]!.note).toBe(WORDS["wl_not_here"]![0]);
    tue.b.desk.close();
    const mon = await over(baseFacts({ due }), TODAY, only);
    expect([mon.m().monday, mon.m().scope, mon.m().open]).toEqual([true, "all", 3]);
    mon.b.desk.close();
  });

  test("R51 'Unknown' is one press where the facts say why, and asks where they do not", async () => {
    const { b, t, m } = await over(baseFacts({ due: [makeDueRow({ key: "d-none", standing_decision: "d-none", unit_position: 9 }), makeDueRow({ key: "d-item", kind: "judge_item", item_label: "7", standing_decision: "x" })] }));
    expect(m().current!.keys.unknown).toMatchObject({ pale: true, small: WORDS["wl_cause.no_later_item"]![0] });
    t.press("outcome:d-none:unknown");
    expect(m().last).toMatchObject({ key: "d-none", verdict: "unknown", cause: "no_later_item", is: "hand" });
    b.clock.ms += 1000;
    t.press("outcome:d-item:unknown");
    expect(m().current).toMatchObject({ key: "d-item", is: "open", asking_cause: true });
    expect(t.press("cause_cancel:d-item")).toBe(""); expect(m().current!.asking_cause).toBe(false);
    // The three words come to lie where he has just pressed, so they rest.
    expect(m().current!.keys.held.off).toBe("wl_rests"); b.clock.ms += 500; expect(m().current!.keys.held.off).toBe("");
    b.desk.close();
  });

  test("R51 any done that did not hold can open its section again, also where no rule proposed it", async () => {
    const { b, t, m } = await over(baseFacts({ due: [makeDueRow({ key: "d-1" })], tries: [count("d-1", 10, 9)] }));
    expect(m().current!.reopen_key).toBeNull();
    t.press("outcome:d-1:not_held");
    expect(m().last!.reopen_key).not.toBeNull();
    expect(t.off("reopen:d-1")).toBeUndefined();
    b.desk.close();
  });

  test("the day of a press after midnight is the day in Seoul; what other tools write as expectation is told in his words", async () => {
    const other = { section_state_key: "", standing_decision: "" }, { b, t, m } = await over(baseFacts({ due: [
      makeDueRow({ key: "d-late", decided_at: "2026-12-21T16:10:00Z" }), makeDueRow({ key: "d-cl", kind: "choose_clinic", choice: "wrong_items: 3", expected: "solved right later", paper_key: "c-1", ...other }),
      makeDueRow({ key: "d-ex", student: "", student_name: "", kind: "choose_exam_items", choice: "28 items", expected: "28 items chosen", paper_key: "c-2", ...other }), makeDueRow({ key: "d-next", kind: "choose_next", choice: "ZZ01|21|2", expected: "next unit in book", ...other }), makeDueRow({ key: "d-own", student: PUPILS.altair.key, expected: "숙제 습관 잡기" }),
    ] })), of = (k: string) => m().due.find((x) => x.key === k)!;
    expect(of("d-late").chosen_on).toContain("12/22");
    b.desk.settings.language = "ko";
    for (const k of ["d-cl", "d-ex", "d-next"]) expect([k, /[a-z]/i.test(of(k).expected)]).toEqual([k, false]);
    expect(of("d-own").expected).toBe("숙제 습관 잡기");
    expect(t.says()).not.toMatch(/solved right|items chosen|next unit in book/);
    b.desk.close();
  });

  test("a stored word shows as stored, tells a correction since, and can be brought up again without its numbers being made up", async () => {
    const week = [{ key: "d-old", student: PUPILS.vega.key, kind: "judge_section", proposal: "", choice: "done", reason: "", blind: 0, on_paper_first: 0, corrected: "new_fact", verdict: "not_held", outcome: "o-1", rule: "", agrees: 0, copied: 0, decided_at: "2027-01-05", cause: "", excused: 0, outcome_text: "", expected: "first tries right later", check_on: TODAY }];
    const { b, t, m } = await over(baseFacts({ week }));
    expect(m().judged[0]).toMatchObject({ is: "stands", verdict: "not_held", corrected: WORDS["wl_corrected"]![0], reopen_key: null });
    expect(t.press("take:d-old")).toBe("");
    expect([m().current!.key, m().current!.lane.real, balls(plate(t)), m().current!.keys.not_held.off]).toEqual(["d-old", null, 0, "nothing_changed"]);
    b.desk.close();
  });

  test("while he is asked why, nothing wears the red of the store, and what stood there is still told as his last word", async () => {
    const week = [{ key: "d-old", student: PUPILS.vega.key, kind: "judge_section", proposal: "", choice: "done", reason: "", blind: 0, on_paper_first: 0, corrected: "", verdict: "not_held", outcome: "o-1", rule: "", agrees: 0, copied: 0, decided_at: "2027-01-05", cause: "", excused: 0, outcome_text: "", expected: "first tries right later", check_on: TODAY }];
    const { b, t, m } = await over(baseFacts({ week })), red = (): number => t.drawn().filter((x) => /wl-(key|word)\b.*is-stands/.test(String(x.props.class))).length;
    t.press("take:d-old"); expect(red()).toBeGreaterThan(0);
    t.press("outcome:d-old:held");
    expect([b.desk.why?.required, m().current!.is, red(), b.sent.length]).toEqual([true, "asks", 0, 0]);
    expect(t.says()).not.toContain(WORDS["wl_stored"]![0]);
    b.desk.cancelWhy();
    expect([m().current!.is, m().current!.verdict, m().last]).toEqual(["stands", "not_held", expect.objectContaining({ verdict: "not_held", is: "stands" })]);
    expect(m().nothing).toBe(WORDS["wl_all_judged"]![0]);
    b.desk.close();
  });

  /** His finger on a key, whether it takes the press or not. */
  const finger = (t: { drawn: () => any[] }, press: string): void => { t.drawn().find((x) => x.props["data-press"] === press)?.props.press?.(); };
  const three = (): Row[] => [1, 2, 3, 4, 5, 6].map((n) => makeDueRow({ key: "d-" + n, unit_key: "ZZ01|11|" + n, unit_title: "Step " + n, unit_position: 20 - n, section_state_key: sectionStateKey(PUPILS.vega.key, "ZZ01|11|" + n), standing_decision: "d-" + n }));
  const old = (key: string, over: Row = {}): Row => ({ key, student: PUPILS.vega.key, kind: "judge_section", proposal: "", choice: "done", reason: "", blind: 0, on_paper_first: 0, corrected: "", verdict: "not_held", outcome: "o-" + key, rule: "", agrees: 0, copied: 0, decided_at: "2027-01-05", cause: "", excused: 0, outcome_text: "", expected: "first tries right later", check_on: TODAY, ...over });

  test("whom a slip names is whom its press is for: a section by its own key, never the pupil's first line", async () => {
    const due = [makeDueRow({ key: "d-hw", kind: "set_homework", choice: "8 items until 2027-01-11", unit_title: "Step 9", unit_position: 30, section_state_key: "", standing_decision: "" }), ...three()], { b, t, m } = await over(baseFacts({ due }));
    const named = (): string => { const p = b.desk.said.get(b.desk.why!.tap)!.press as any, x = weekListFace.whom!(t.job, p)!; return x.name; };
    for (const k of ["d-2", "d-1", "d-3"]) {
      t.press("take:" + k); expect(t.press("outcome:" + k + ":not_held")).toBe(""); b.clock.ms += 1000;
      const x = m().due.find((l) => l.key === k)!;
      expect(t.press("reopen:" + k)).toBe("");
      const press = b.desk.said.get(b.desk.why!.tap)!.press as any;
      expect([press.do, press.decided.supersedes, press.section_state, named()]).toEqual(["judge_section", k, sectionStateKey(PUPILS.vega.key, "ZZ01|11|" + k.slice(2)), x.who + " · Step " + k.slice(2)]);
      b.desk.cancelWhy();
    }
    b.desk.close();
    // A corrected word asks too, and names its own decision among several of the pupil.
    const s = await over(baseFacts({ due, week: [old("d-4"), old("d-2")] }));
    for (const k of ["d-4", "d-2"]) {
      s.t.press("take:" + k); expect(s.t.press("outcome:" + k + ":held")).toBe("");
      const p = s.b.desk.said.get(s.b.desk.why!.tap)!.press as any;
      expect([p.do, p.decision, weekListFace.whom!(s.t.job, p)!.name.endsWith("Step " + k.slice(2))]).toEqual(["record_outcome", k, true]);
      s.b.desk.cancelWhy();
    }
    s.b.desk.close();
  });

  test("a second tap on 'Take back' never takes back another pupil's word", async () => {
    for (const ms of [120, 250, 400]) {
      const { b, t, m } = await over(baseFacts({ due: three() }));
      for (const k of ["d-1", "d-2", "d-3"]) { t.press("outcome:" + k + ":held"); b.clock.ms += 1000; }
      finger(t, "undo"); b.clock.ms += ms; finger(t, "undo"); finger(t, "take:d-2");
      expect([ms, m().open, m().last!.key, m().current!.key]).toEqual([ms, 4, "d-2", "d-3"]);
      b.clock.ms += 1000; finger(t, "undo");
      expect([ms, m().open, m().last!.key, m().current!.key]).toEqual([ms, 5, "d-1", "d-2"]);
      b.desk.close();
    }
  });

  test("a word every 0.7 seconds is a word each; two taps within 0.4 are one", async () => {
    const { b, t, m } = await over(baseFacts({ due: three() }));
    for (let i = 0; i < 6; i++) { finger(t, "outcome:" + m().current!.key + ":held"); b.clock.ms += 700; }
    expect([m().open, m().current]).toEqual([0, null]);
    b.desk.close();
    const two = await over(baseFacts({ due: three() }));
    for (const ms of [60, 200, 400]) { finger(two.t, "outcome:" + two.m().current!.key + ":held"); two.b.clock.ms += ms; finger(two.t, "outcome:" + two.m().current!.key + ":held"); two.b.clock.ms += 700; }
    expect(two.m().open).toBe(3);
    two.b.desk.close();
  });

  test("after a correction the plate comes back that lay there before", async () => {
    const { b, t, m } = await over(baseFacts({ due: three(), week: [old("d-old")] }));
    t.press("take:d-3"); t.press("take:d-old"); t.press("outcome:d-old:held");
    expect([m().current!.key, m().current!.is, b.desk.why?.required]).toEqual(["d-old", "asks", true]);
    // Never mind: nothing was corrected, so nothing goes.
    b.desk.cancelWhy(); expect(m().current!.key).toBe("d-old");
    t.press("outcome:d-old:held"); b.desk.because("new_fact");
    expect([m().current!.key, m().current!.is, m().current!.keys.held.off]).toEqual(["d-3", "open", "wl_rests"]);
    b.clock.ms += 1000;
    // Also with a word that is still in his hand, and over two corrections one after the other.
    t.press("outcome:d-3:held"); b.clock.ms += 1000; expect(m().current!.key).toBe("d-4");
    t.press("take:d-old"); t.press("take:d-3"); t.press("outcome:d-3:not_held");
    expect([m().current!.key, m().last!.key, m().last!.verdict]).toEqual(["d-4", "d-3", "not_held"]);
    b.clock.ms += 1000; t.press("outcome:d-4:held");
    expect(m().current!.key).toBe("d-5");
    b.desk.close();
  });

  test("homework says how many of how many, with a notch for each, and only what its lines tell; never a per cent of a few", async () => {
    const hw = (key: string, pct: string, text: string, missing: string[], choice = "8 items until 2027-01-11"): Row => makeDueRow({ key, kind: "set_homework", choice, expected: "all done", homework_state: "checked", done_percent: pct, homework_text: text, homework_missing: JSON.stringify(missing), section_state_key: "", standing_decision: "" });
    const A = "Step 1, 4문항", B = "Step 2, 4문항", C = "Step 3, 6문항", D = "Step 4, 2문항", E = "read page 12";
    const { b, m } = await over(baseFacts({ due: [
      hw("d-half", "50", "- 2027-01-11까지\n" + A + "\n" + B, [B]), hw("d-six", "50", C + "\n" + D, [D]), hw("d-lines", "50", A + "\n" + E, [E]),
      hw("d-all", "100", "", []), hw("d-none", "0", "", []), hw("d-odd", "50", A + "\n" + B, ["something else"]), hw("d-unknown", "50", "", [], "unknown items until 2027-01-11"),
    ] })), of = (k: string): unknown[] => { const l = m().due.find((x) => x.key === k)!.lane; return [l.real_text, l.items, l.real]; };
    b.desk.settings.language = "ko";
    expect(of("d-half")).toEqual(["8문항 중 4문항 해 옴", 8, 50]);
    // Half of the lines, and yet six of the eight: the lines count, not the per cent.
    expect(of("d-six")).toEqual(["8문항 중 6문항 해 옴", 8, 75]);
    expect(of("d-lines")).toEqual(["2줄 중 1줄 해 옴", 2, 50]);
    expect([of("d-all"), of("d-none")]).toEqual([["8문항 중 8문항 해 옴", 8, 100], ["8문항 중 0문항 해 옴", 8, 0]]);
    // Where the lines do not tell it, no number is made up.
    for (const k of ["d-odd", "d-unknown"]) expect(of(k)).toEqual(["50 % 해 옴", 0, 50]);
    b.desk.close();
  });

  test("the last three that he judged lie directly under the plate, the newest first, and nowhere twice", async () => {
    const { b, t, m } = await over(baseFacts({ due: three(), week: [old("d-old")] }));
    for (const k of ["d-1", "d-2", "d-3", "d-4"]) { t.press("outcome:" + k + ":held"); b.clock.ms += 1000; }
    expect((m() as any).recent.map((x: any) => x.key)).toEqual(["d-4", "d-3", "d-2"]);
    const drawn = t.drawn(), at = (is: (x: any) => boolean): number => drawn.findIndex(is), row = (k: string): number => at((x) => x.props["data-press"] === "take:" + k && String(x.props.class).includes("is-judged"));
    expect(row("d-4")).toBeGreaterThan(at((x) => String(x.props.class).includes("wl-plate")));
    expect(row("d-2")).toBeLessThan(at((x) => String(x.props.class).includes("wl-piles")));
    for (const k of ["d-1", "d-old"]) expect(row(k)).toBeGreaterThan(at((x) => String(x.props.class).includes("wl-piles")));
    for (const k of ["d-1", "d-2", "d-3", "d-4", "d-old"]) expect([k, drawn.filter((x: any) => x.props["data-press"] === "take:" + k && String(x.props.class).includes("is-judged")).length]).toEqual([k, 1]);
    b.desk.close();
  });

  test("a mere 'Did not hold' opens no section, also in the invented class; his own press does, and only then it is said", async () => {
    const b = await bench({ faces: [weekListFace], kinds: [weekList] }), t = await b.tool(b.desk.classSubject, { day: CHECK_DAY });
    await until(() => t.job.ready && model(t.job).due.length >= 6);
    for (const k of ["d-invented-done-1", "d-invented-done-2"]) {
      t.press("take:" + k); expect(t.press("outcome:" + k + ":not_held")).toBe(""); b.desk.flushMoments();
      await until(() => t.job.ready && model(t.job).judged.some((r) => r.key === k));
      const line = (): any => model(t.job).judged.find((r) => r.key === k)!;
      expect([k, line().reopen_note, line().reopen_key === null]).toEqual([k, "", false]);
      expect(t.says()).not.toContain(WORDS["wl_section_open"]![0]);
      b.clock.ms += 1000; if (model(t.job).last?.key !== k) t.press("take:" + k);
      expect(t.press("reopen:" + k)).toBe(""); b.desk.because("new_fact");
      await until(() => [...b.desk.said.values()].some((s: any) => s.how === "kept" && s.press.do === "judge_section" && s.press.decided.supersedes === k));
      await until(() => t.job.ready && line().reopen_key === null);
      expect([k, line().reopen_note]).toEqual([k, WORDS["wl_section_open"]![0]]);
    }
    b.desk.close();
  });

  test("forty decisions on a Monday: every one is one press, and the count goes down to nothing", async () => {
    const due = Array.from({ length: 40 }, (_, i) => makeDueRow({ key: "d-" + i, student: Object.values(PUPILS)[i % 3]!.key, student_name: Object.values(PUPILS)[i % 3]!.name, unit_key: "ZZ01|11|" + i, unit_position: i }));
    const { b, t, m } = await over(baseFacts({ due })), order: string[] = [];
    while (m().current) { const x = m().current!; order.push(x.key); expect(m().open).toBe(40 - order.length + 1); expect(t.press("outcome:" + x.key + ":held")).toBe(""); b.clock.ms += 1000; if (order.length > 40) break; }
    expect([order.length, new Set(order).size, m().open]).toEqual([40, 40, 0]);
    // One pupil after the other.
    const who = order.map((k) => Number(k.slice(2)) % 3); expect(who.filter((x, i) => i > 0 && x !== who[i - 1]).length).toBe(2);
    b.desk.close();
  });
});

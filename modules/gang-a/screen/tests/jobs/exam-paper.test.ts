/** Tests for exam_paper (R53–R58, R91, Q53–Q58, Q91, R59 data) through the real service Jobs and the invented class bench. */
import { afterEach, expect, test } from "bun:test";
import { EXAM, itemKey, PUPILS, SEED, SEED_TIME, TODAY } from "../../../contract/invented/class.ts";
import { timeAt } from "../../../contract/invented/day.ts";
import { jobOf } from "../../../contract/job/registry.ts";
import { storeRef } from "../../../contract/keys.ts";
import { jobAnswer, type JobAnswer } from "../../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../../contract/messages/press.ts";
import { MAX_EXAM_ITEMS, MAX_POOL_ITEMS } from "../../../contract/ops/table.ts";
import { WORDS } from "../../../contract/words.ts";
import { House } from "../../../service/tests/house.ts";
import face from "../../jobs/exam-paper.ts";
import {
  actions,
  comparePair,
  defaultMinutesForGrade,
  evenPoints,
  groupOfForm,
  model,
  parseSlotMeta,
  type ExamModel,
} from "../../jobs/model/exam-paper.ts";
import { InventedClass } from "../../transport/invented.ts";
import { inventedBoard } from "../../invented/make.ts";
import { exampleOf } from "../../faces.ts";
import { all, bench, text, until } from "./open.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });

const examKind = jobOf("exam_paper")!;

async function serviceHouse(ops?: NonNullable<Parameters<House["open"]>[0]>["ops"]) {
  const h = new House();
  houses.push(h);
  await h.open(ops ? { ops } : undefined);
  const askView = async (input: Record<string, unknown>, edits: Record<string, unknown> = {}, size: "pc" | "phone" = "pc"): Promise<JobAnswer> =>
    jobAnswer.parse(await (await h.ask("/api/job/exam_paper", { body: { input, edits, size } })).json());
  const send = async (p: Record<string, unknown>, saw: Record<string, string> = {}) =>
    h.press(pressSchema.parse({ at: timeAt(1), device: "pc", saw, ...p }) as Press);
  return { h, askView, send };
}

test("Q53 model parses sql_exam_slots candidates JSON, keeps difficulty screen-only, marks met items by who and when, and exposes first tries for R59", async () => {
  const { h, askView } = await serviceHouse();
  // Record a sitting where Vega met item 21 on TODAY so R54/R53 must flag it with who & when.
  h.behind.play.batch({
    request_id: "seed-met-21",
    actions: [
      {
        request_id: "1",
        action_type: "record_sitting",
        parameters: {
          this: storeRef("sitting", "lms:990000000099"),
          student: storeRef("student", PUPILS.vega.key),
          label: "Earlier quiz",
          kind: "section",
          source: "lms",
          section: storeRef("book_unit", "ZZ01|11|1"),
          date_state: "known",
          taken_on: TODAY,
          read_at: SEED_TIME,
          try_state: "first",
          items_total: 10,
          items_wrong: 2,
          grading: "graded",
        },
      },
      {
        request_id: "2",
        action_type: "record_answer",
        parameters: {
          this: storeRef("attempt_item", "lms:990000000099:1"),
          student: storeRef("student", PUPILS.vega.key),
          sitting: storeRef("sitting", "lms:990000000099"),
          item: storeRef("item", itemKey(21)),
          section: storeRef("book_unit", "ZZ01|11|1"),
          number: 1,
          label: "1",
          result: "wrong",
          try_state: "first",
          help: "alone",
          grading: "graded",
          opened_on: TODAY,
        },
      },
    ],
  }, timeAt(1));

  const ans = await askView({ paper: EXAM, day: TODAY, group: "Part 1" });
  expect(ans.code).toBeUndefined();

  // Verify the real Jobs service returned 3 slots with parsed candidates, met item flag, and first tries (R59).
  const slotsBlock = ans.view.pages.flatMap((p) => p.blocks).find((b) => b.is === "list" && b.word === "ep_slots_detail");
  expect(slotsBlock?.is).toBe("list");
  if (!slotsBlock || slotsBlock.is !== "list") throw new Error("missing ep_slots_detail block");
  const slot1 = parseSlotMeta(slotsBlock.lines[0]!.key!);
  expect(slot1.number).toBe(1);
  expect(slot1.candidates).toEqual([itemKey(21), itemKey(24)]);

  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper: EXAM, day: TODAY, group: "Part 1" });
  // Feed the real service answer into OpenJob and inspect the pure model.
  t.job.shown = { view: ans.view, example: false, answer: ans };
  const m: ExamModel = model(t.job);

  expect(m.slots.length).toBe(3);
  // He begins at the first number that still needs him (3 has no share), and goes to any other by its place on the sheet.
  expect(m.activeSlot?.number).toBe(3);
  t.job.typed.set("active_slot", "1");
  const at1 = model(t.job).activeSlot;
  expect(at1?.number).toBe(1);
  expect(at1?.candidatePair.map((c) => c.key)).toEqual([itemKey(21), itemKey(24)]);
  expect(at1?.candidatePair[0]?.met.length).toBeGreaterThan(0);
  expect(at1?.candidatePair[0]?.met[0]?.who).toBe(PUPILS.vega.name);
  expect(at1?.candidatePair[0]?.met[0]?.day).toBe(TODAY);
  // First tries for R59 must be present in the model (from real store, not empty).
  expect(m.firstTries.length).toBeGreaterThan(0);
  expect(m.firstTries.some((ft) => ft.student === PUPILS.vega.key && ft.items > 0)).toBe(true);
});

test("Q54 beginning a monthly exam uses grade (not input.group), lists pupils by name, toggles pupils in/out, and supports single-pupil exam", async () => {
  const { h, askView, send } = await serviceHouse();
  // input.group is a class label ("Part 1"), NOT a grade — grade pupils come from the chosen grade ("M1").
  const fresh = await askView({ paper: "c-new-m1", day: TODAY, group: "Part 1", grade: "M1" });
  expect(fresh.code).toBeUndefined();

  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper: "c-new-m1", day: TODAY, group: "Part 1", grade: "M1" });
  t.job.shown = { view: fresh.view, example: false, answer: fresh };
  const m = model(t.job);
  expect(m.hasExam).toBe(false);
  // Spica starts on 2027-01-18, so on TODAY (2027-01-11) exactly 5 M1 pupils are enrolled.
  expect(m.gradePupils.length).toBe(5);
  expect(m.gradePupils.some((p) => p.name === PUPILS.vega.name)).toBe(true);
  expect(m.gradePupils.some((p) => p.key === PUPILS.spica.key)).toBe(false);
  expect(m.itemCount).toBe(24);
  expect(m.units.length).toBeGreaterThan(0);

  // Send begin_exam through the real service press handler and verify pupils are kept in the store.
  const kept = await send({
    do: "begin_exam",
    tap: "t-begin-m1",
    paper: "c-new-m1",
    title: "February review M1",
    grade: "M1",
    on: TODAY,
    pupils: [PUPILS.vega.key, PUPILS.mira.key],
  });
  expect(kept.is).toBe("kept");
  const pupilsInExam = await h.behind.play.fn("sql_exam_pupils", { paper: "c-new-m1" }) as { student: string; name: string }[];
  expect(pupilsInExam.map((p) => p.student)).toEqual([PUPILS.mira.key, PUPILS.vega.key]);
});

test("Q55 rule-written purpose is marked by rule, absent expected_percent is never 0 (shows 20/40/60/80 tap keys), and Others brings two more", async () => {
  const { h, askView } = await serviceHouse();
  // Set slot 3 with NO expected_percent and NO meant_to_catch, and 4 candidates.
  h.behind.play.batch({
    request_id: "slot-3-empty-pct",
    actions: [{
      request_id: "1",
      action_type: "set_exam_slot",
      parameters: {
        this: storeRef("exam_slot", `${EXAM}|3`),
        paper: storeRef("paper", EXAM),
        number: 3,
        candidates: [itemKey(23), itemKey(26), itemKey(27), itemKey(28)].map((k) => storeRef("item", k)),
        item: storeRef("item", itemKey(23)),
      },
    }],
  }, timeAt(1));

  const ans = await askView({ paper: EXAM, day: TODAY, group: "Part 1" });
  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper: EXAM, day: TODAY, group: "Part 1" });
  t.job.shown = { view: ans.view, example: false, answer: ans };
  t.job.typed.set("active_slot", "3");
  const m = model(t.job);
  const s3 = m.activeSlot!;
  // Absent expected_percent is null, NEVER 0.
  expect(s3.expectedPercent).toBeNull();
  expect(s3.expectedTapOptions).toEqual([20, 40, 60, 80]);
  // Rule wording is marked as "by rule".
  expect(s3.ruleWording.by).toBe("code");
  expect(s3.ruleWording.meantToCatch.length).toBeGreaterThan(0);
  // Initially candidates A/B are [23, 26]; pressing "others" brings [27, 28].
  expect(s3.candidatePair.map((c) => c.key)).toEqual([itemKey(23), itemKey(26)]);
  t.job.typed.set("cand_offset:3", "2");
  expect(model(t.job).activeSlot!.candidatePair.map((c) => c.key)).toEqual([itemKey(27), itemKey(28)]);
});

test("Q55 explicit 0% expected_percent is shown as 0%, never Nobody said", async () => {
  const { h, askView } = await serviceHouse();
  h.behind.play.batch({
    request_id: "slot-3-zero-pct",
    actions: [{
      request_id: "1",
      action_type: "set_exam_slot",
      parameters: {
        this: storeRef("exam_slot", `${EXAM}|3`),
        paper: storeRef("paper", EXAM),
        number: 3,
        candidates: [storeRef("item", itemKey(23))],
        item: storeRef("item", itemKey(23)),
        meant_to_catch: "Sign flip",
        expected_percent: 0,
        purpose_by: "nobody",
      },
    }],
  }, timeAt(1));
  const ans = await askView({ paper: EXAM, day: TODAY, group: "Part 1" });
  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper: EXAM, day: TODAY, group: "Part 1" });
  t.job.shown = { view: ans.view, example: false, answer: ans };
  t.job.typed.set("active_slot", "3");
  expect(model(t.job).activeSlot?.expectedPercent).toBe(0);
});

test("Q56 groups are ordered choice/short-answer/written, 100 points spread evenly, no delete warning shown, and only one Make button stands", async () => {
  expect(groupOfForm("obj", 0)).toBe("obj");
  expect(groupOfForm("sbj", 0)).toBe("sbj");
  expect(groupOfForm("des", 0)).toBe("des");
  expect(groupOfForm("", 1)).toBe("des");
  // Even points across 24 items sum strictly to 100.
  const pts24 = Array.from({ length: 24 }, (_, idx) => evenPoints(24, idx));
  expect(Math.round(pts24.reduce((a, b) => a + b, 0) * 100)).toBe(10000);
  const pts3 = Array.from({ length: 3 }, (_, idx) => evenPoints(3, idx));
  expect(Math.round(pts3.reduce((a, b) => a + b, 0) * 100)).toBe(10000);

  // When a pool number exists, Make button is gone and Assign is hidden (R56).
  const { h, askView } = await serviceHouse();
  h.behind.play.batch({
    request_id: "fill-slot-3",
    actions: [
      {
        request_id: "1",
        action_type: "set_exam_slot",
        parameters: {
          this: storeRef("exam_slot", `${EXAM}|3`),
          paper: storeRef("paper", EXAM),
          number: 3,
          candidates: [storeRef("item", itemKey(23))],
          item: storeRef("item", itemKey(23)),
          meant_to_catch: "Sign flip",
          expected_percent: 60,
        },
      },
      {
        request_id: "2",
        action_type: "choose_exam_items",
        parameters: {
          this: storeRef("lesson_decision", "d-choose-pool"),
          teacher: storeRef("teacher", "t-1"),
          proposal_by: "nobody",
          seen: [],
          options: ["3"],
          choice: "3",
          blind: false,
          on_paper_first: false,
          expected: "check",
          check_on: "2027-02-01",
          device: "pc",
          tapped_at: timeAt(1),
          paper: storeRef("paper", EXAM),
          items: [21, 22, 23].map((n) => storeRef("item", itemKey(n))),
        },
      },
      {
        request_id: "3",
        action_type: "move_paper",
        parameters: { this: storeRef("paper", EXAM), state: "on_lms", lms_pool_no: "950000000009" },
      },
    ],
  }, timeAt(1));

  const poolAns = await askView({ paper: EXAM, day: TODAY, group: "Part 1" });
  expect(poolAns.view.presses).toEqual([]); // R56: button is GONE once pool number exists!
  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper: EXAM, day: TODAY, group: "Part 1" });
  t.job.shown = { view: poolAns.view, example: false, answer: poolAns };
  const m = model(t.job);
  expect(m.hasPoolNumber).toBe(true);
  expect(m.lms.canMakeOnLms).toBe(false);
  expect(m.canAssign).toBe(false);
  expect(m.lms.noDeleteNotice).toBe(true);
});

test("Q91 changing a slot after print puts exam back to draft, disables PDF/LMS with not_chosen_yet, warns printed_not_right, and restores on re-choose", async () => {
  const { h, askView, send } = await serviceHouse();
  // Complete slot 3, choose items, mark printed (no LMS number, no marks).
  h.behind.play.batch({
    request_id: "setup-printed-exam",
    actions: [
      {
        request_id: "1",
        action_type: "set_exam_slot",
        parameters: {
          this: storeRef("exam_slot", `${EXAM}|3`),
          paper: storeRef("paper", EXAM),
          number: 3,
          candidates: [itemKey(23), itemKey(26)].map((k) => storeRef("item", k)),
          item: storeRef("item", itemKey(23)),
          meant_to_catch: "Sign flip",
          expected_percent: 60,
        },
      },
      {
        request_id: "2",
        action_type: "choose_exam_items",
        parameters: {
          this: storeRef("lesson_decision", "d-choose-q91"),
          teacher: storeRef("teacher", "t-1"),
          proposal_by: "nobody",
          seen: [],
          options: ["3"],
          choice: "3",
          blind: false,
          on_paper_first: false,
          expected: "check",
          check_on: "2027-02-01",
          device: "pc",
          tapped_at: timeAt(1),
          paper: storeRef("paper", EXAM),
          items: [21, 22, 23].map((n) => storeRef("item", itemKey(n))),
        },
      },
      {
        request_id: "3",
        action_type: "move_paper",
        parameters: { this: storeRef("paper", EXAM), state: "printed" },
      },
    ],
  }, timeAt(1));

  // Change slot 2 AFTER print -> store must move paper back to draft.
  const paperBefore = (await h.behind.play.get("paper", EXAM))!;
  const slot2Before = (await h.behind.play.get("exam_slot", `${EXAM}|2`))!;
  const swap = await send({
    do: "set_exam_slot",
    tap: "t-swap-2",
    paper: EXAM,
    number: 2,
    candidates: [itemKey(22), itemKey(25)],
    item: itemKey(25),
    meant_to_catch: "Counts the number itself as no divisor",
    expected_percent: 70,
    points: "33.33",
  }, { [`paper:${EXAM}`]: paperBefore.revision, [`exam_slot:${EXAM}|2`]: slot2Before.revision });
  expect(swap.is).toBe("kept");

  const draftAns = await askView({ paper: EXAM, day: TODAY, group: "Part 1" });
  // R91: after a changed number puts the paper back to draft, making a pool/paper says "Choose again" (`not_chosen_yet`).
  expect(draftAns.view.presses[0]?.off).toBe("not_chosen_yet");
  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper: EXAM, day: TODAY, group: "Part 1" });
  t.job.typed.set(`was_printed:${EXAM}`, "yes");
  t.job.shown = { view: draftAns.view, example: false, answer: draftAns };
  const dm = model(t.job);
  expect([dm.pdf.ready, dm.pdf.reason, dm.pdf.printedNotRight, dm.lms.reason]).toEqual([false, "not_chosen_yet", true, "not_chosen_yet"]);

  // Re-choosing with same 3 items in the OLD/wrong order [21, 23, 25] MUST be refused with exam_items_differ.
  const paperDraft = (await h.behind.play.get("paper", EXAM))!;
  const badChoose = await send({
    do: "choose_exam_items",
    tap: "t-choose-old",
    paper: EXAM,
    items: [21, 23, 25].map(itemKey),
    decided: { proposal_by: "nobody", seen: [], options: ["3"], blind: false, on_paper_first: false, expected: "check", check_on: "2027-02-01" },
  }, { [`paper:${EXAM}`]: paperDraft.revision });
  expect(badChoose).toMatchObject({ is: "refused", code: "exam_items_differ" });

  // Re-choosing with NEW order [21, 25, 23] succeeds and restores chosen state.
  const goodChoose = await send({
    do: "choose_exam_items",
    tap: "t-choose-new",
    paper: EXAM,
    items: [21, 25, 23].map(itemKey),
    decided: { proposal_by: "nobody", seen: [], options: ["3"], blind: false, on_paper_first: false, expected: "check", check_on: "2027-02-01" },
  }, { [`paper:${EXAM}`]: paperDraft.revision });
  expect(goodChoose.is).toBe("kept");
  expect((await h.behind.play.get("paper", EXAM))?.props["state"]).toBe("chosen");
});

test("Q57 assign defaults minutes to 80 for grade 3, 100 for grades 4 and 5, null otherwise, and leaves out pupils without class numbers BY NAME", async () => {
  expect(defaultMinutesForGrade("3")).toBe(80);
  expect(defaultMinutesForGrade("E3")).toBe(80);
  expect(defaultMinutesForGrade("초3")).toBe(80);
  expect(defaultMinutesForGrade("4")).toBe(100);
  expect(defaultMinutesForGrade("E5")).toBe(100);
  expect(defaultMinutesForGrade("M1")).toBeNull();
  expect(defaultMinutesForGrade("")).toBeNull();

  // Roster returns class numbers for Vega only — Rigel and Mira must be left out BY NAME (never silently).
  const { h, askView } = await serviceHouse({
    ask: (c: { op: string }) => {
      if (c.op === "read.roster") {
        return Promise.resolve({
          is: "ok" as const,
          data: {
            students: [
              { studentKey: PUPILS.vega.lms, studentName: PUPILS.vega.name, gradeNo: "7", clsNo: "1" },
              { studentKey: PUPILS.rigel.lms, studentName: PUPILS.rigel.name },
            ],
          },
        });
      }
      return Promise.resolve(null);
    },
    others: () => Promise.resolve({}),
  });
  h.behind.play.batch({
    request_id: "make-lms-paper",
    actions: [{ request_id: "1", action_type: "move_paper", parameters: { this: storeRef("paper", EXAM), state: "on_lms", lms_paper_no: "950000000001" } }],
  }, timeAt(1));

  const ans = await askView({ paper: EXAM, day: TODAY, group: "Part 1" }, { as: "paper", want_assign: true });
  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper: EXAM, day: TODAY, group: "Part 1" });
  t.job.shown = { view: ans.view, example: false, answer: ans };
  t.job.typed.set("tab", "assign");
  const m = model(t.job);
  expect(m.canAssign).toBe(true);
  expect(m.assignTargets.map((x) => x.studentKey)).toEqual([PUPILS.vega.lms]);
  expect(m.leftOutPupils.map((x) => x.name)).toEqual([PUPILS.mira.name, PUPILS.rigel.name]);
  // R49: class and number of each pupil go to the LMS with it, so they stand beside the name.
  expect(t.drawn().filter((x) => String(x.props["data-press"]).startsWith("assign-pupil:")).map((x) => text(x)).filter((x) => x.includes("7-1"))).toEqual([`${PUPILS.vega.name} 7-1`]);
});

test("Q58 every refusal code in R58 exists in the word table, and MAX_POOL_ITEMS / MAX_EXAM_ITEMS come from ops/table.ts", () => {
  const codes = [
    "purpose_missing", "points_not_100", "pool_size", "lecture_missing", "exam_items_differ",
    "not_chosen_yet", "too_many_pupils", "not_an_exam_draft", "target_unknown",
    "paper_has_no_number", "is_a_pool", "item_row_missing", "paper_made_already",
  ];
  for (const c of codes) expect([c, Object.hasOwn(WORDS, c)]).toEqual([c, true]);
  expect(MAX_POOL_ITEMS).toBeGreaterThanOrEqual(24);
  expect(MAX_EXAM_ITEMS).toBeGreaterThanOrEqual(24);
});

test("Q58 invented class executes 24 A/B choices and choose_exam_items in 25 presses, updating revisions and state", async () => {
  const page = new InventedClass(inventedBoard(), exampleOf, undefined, [examKind]);
  const b = await bench({ kinds: [examKind], faces: [face], page });
  const t = await b.tool(b.desk.classSubject, { paper: EXAM, day: TODAY, group: "Part 1" });
  expect(model(t.job).slots.length).toBe(24);

  // Pick A on each of the 24 slots: auto-advances to the next slot each time.
  // The seed has a share for all but 24, so the tool opens there; he goes back to 1 by its place on the sheet.
  expect(model(t.job).activeSlot?.number).toBe(24);
  t.press("slot:1");
  for (let n = 1; n <= 24; n++) {
    expect(model(t.job).activeSlot?.number).toBe(n);
    const why = t.press(`pick:${n}:A`);
    expect(why).toBe("");
    await until(() => b.sent.length === n && t.job.heldForApproval(`paper:${EXAM}`) === "" && t.job.ready, `slot ${n} kept`);
  }
  expect(model(t.job).chosenCount).toBe(24);
  const chooseWhy = t.press("choose:all");
  expect(chooseWhy).toBe("");
  await until(() => model(t.job).paperState === "chosen", "exam chosen");
  expect(b.sent.length).toBe(25);
});

test("Q58 nothing is pressed before the job is read, and open making or marks lock slot edits and hide Make", async () => {
  // Reading state: presses must not send anything.
  const b = await bench({ kinds: [examKind], faces: [face] });
  const t = await b.tool(b.desk.classSubject, { paper: EXAM, day: TODAY, group: "Part 1" });
  t.job.shown = {
    view: { title: "exam_paper", pages: [{ blocks: [] }], presses: [] },
    example: false,
    answer: { job: "exam_paper", view: { title: "exam_paper", pages: [{ blocks: [] }], presses: [] }, digest: "", base: "", content: {}, recipient: "", code: "reading" },
  };
  expect(model(t.job).loaded).toBe(false);
  expect(b.sent).toEqual([]);

  // Open exam_paper effect in store locks editing and removes Make button from view.presses.
  const { h, askView } = await serviceHouse();
  const opened = h.behind.play.batch({
    request_id: "open-exam-effect",
    actions: [
      {
        request_id: "1",
        action_type: "set_exam_slot",
        parameters: {
          this: storeRef("exam_slot", `${EXAM}|3`),
          paper: storeRef("paper", EXAM),
          number: 3,
          candidates: [storeRef("item", itemKey(23))],
          item: storeRef("item", itemKey(23)),
          meant_to_catch: "Sign flip",
          expected_percent: 60,
        },
      },
      {
        request_id: "2",
        action_type: "choose_exam_items",
        parameters: {
          this: storeRef("lesson_decision", "d-choose-open"),
          teacher: storeRef("teacher", "t-1"),
          proposal_by: "nobody",
          seen: [],
          options: ["3"],
          choice: "3",
          blind: false,
          on_paper_first: false,
          expected: "check",
          check_on: "2027-02-01",
          device: "pc",
          tapped_at: timeAt(1),
          paper: storeRef("paper", EXAM),
          items: [21, 22, 23].map((n) => storeRef("item", itemKey(n))),
        },
      },
      {
        request_id: "3",
        action_type: "request_effect",
        parameters: {
          this: storeRef("effect", "e-open-exam-test"),
          kind: "exam_paper",
          job: "exam_paper",
          subject: "class:Part 1",
          thing: EXAM,
          paper: storeRef("paper", EXAM),
          papers: [],
          day: TODAY,
          recipient: "lms:exam",
          digest: "a".repeat(64),
          base: "",
          content: "{}",
          uses: [],
          sheets_total: 0,
          teacher: storeRef("teacher", "t-1"),
          device: "pc",
          tapped_at: timeAt(1),
        },
      },
    ],
  }, timeAt(1));
  expect(opened.ok).toBe(true);
  const openAns = await askView({ paper: EXAM, day: TODAY, group: "Part 1" });
  expect(openAns.view.presses).toEqual([]);
  t.job.shown = { view: openAns.view, example: false, answer: openAns };
  expect([model(t.job).hasOpenEffect, model(t.job).isLocked, model(t.job).lms.canMakeOnLms]).toEqual([true, true, false]);
});

// ---- Paste-up: what the face adds (K13's states are drawn, not decided here) ----------------------------------------------------

async function invented(size: "pc" | "phone" = "pc", input: Record<string, unknown> = { paper: EXAM, day: TODAY, group: "Part 1" }) {
  const page = new InventedClass(inventedBoard(), exampleOf, undefined, [examKind]);
  const b = await bench({ kinds: [examKind], faces: [face], page, size });
  const t = await b.tool(b.desk.classSubject, input);
  const still = () => until(() => t.job.ready && b.desk.outbox.count === 0 && t.job.heldForApproval(`paper:${EXAM}`) === "", "the store has all");
  return { page, b, t, still };
}
const slots = (sent: readonly Press[]) => sent.flatMap((p) => (p.do === "set_exam_slot" ? [p] : []));

test("a new exam has a name of its own, 24 empty places and two items of its unit to choose from; a second one is another exam", async () => {
  const { b, t } = await invented("pc", { paper: "c-new-exam", day: TODAY, group: "class", grade: "M1" });
  expect(model(t.job).tab).toBe("begin");
  expect(t.press("begin:submit")).toBe("");
  const job = (): typeof t.job => { const s = b.desk.sheet; if (s?.is !== "job") throw new Error("no tool"); return s.job; };
  const first = String(job().input["paper"]);
  expect(first).toMatch(/^c-exam-/);
  await until(() => job().ready && model(job()).hasExam, "the exam is there");
  actions(job()).lookIfBare();
  await until(() => job().ready && model(job()).activeSlot?.candidatePair.length === 2, "two items were found");
  const m = model(job());
  expect([m.slots.length, m.chosenCount, m.canChooseAll, m.chooseStop]).toEqual([24, 0, false, { code: "ep_stop_empty", number: 1 }]);
  actions(job()).pickCandidate("A");
  expect(model(job()).slots[0]!.lies).toBe("pinned");
  expect(model(job()).activeSlot?.number).toBe(2);
  await until(() => job().ready && model(job()).slots[0]!.lies === "glued", "stored");
  expect(slots(b.sent)[0]).toMatchObject({ paper: first, number: 1, purpose_by: "code" });
  // The item that was taken is not offered again at the next number.
  expect(model(job()).activeSlot!.candidates.map((c) => c.key)).not.toContain(model(job()).slots[0]!.item);
  expect(model(job()).mayEndAt).toBe(1);
  await new Promise((r) => setTimeout(r, 3));
  actions(job()).setTab("begin"); actions(job()).submitBegin();
  expect(String(job().input["paper"])).not.toBe(first);
});

test("a swap is two numbers, and neither item stands in the exam twice", async () => {
  const { b, t, still } = await invented();
  const [one, two] = model(t.job).slots.map((s) => s.item);
  t.press("slot:2"); t.press("move:prev"); await still();
  expect(slots(b.sent).map((p) => [p.number, p.item])).toEqual([[2, one], [1, two]]);
  expect(model(t.job).slots.slice(0, 2).map((s) => s.item)).toEqual([two, one] as string[]);
  // With a share missing in one of the two the store would silently keep the other's: no swap then.
  b.sent.length = 0; actions(t.job).moveSlot(24, -1);
  expect(b.sent).toEqual([]);
});

test("a sentence by rule stays one by rule and follows the item; what he typed himself stays his", async () => {
  const { b, t, still } = await invented();
  t.press("slot:1"); t.press("pick:1:B"); await still();
  t.press("slot:1"); t.press("pct:1:60"); await still();
  expect(slots(b.sent).map((p) => p.purpose_by)).toEqual(["code", "code"]);
  expect(slots(b.sent)[1]!.expected_percent).toBe(60);
  actions(t.job).savePurpose("Counts 1 as a prime", "60"); await still();
  // The sentence is about the number and stays; 60 was said of B, and A has its own share again.
  t.press("slot:1"); t.press("pick:1:A"); await still();
  expect(slots(b.sent).slice(2).map((p) => [p.meant_to_catch, p.purpose_by, p.expected_percent])).toEqual([["Counts 1 as a prime", "nobody", 60], ["Counts 1 as a prime", "nobody", 55]]);
});

test("what the store does not take hangs askew, is named in the foot and keeps the exam from being chosen", async () => {
  const { page, b, t } = await invented();
  const was = page.answer.bind(page);
  t.press("slot:24"); t.press("pct:24:40");
  await until(() => b.desk.outbox.count === 0 && t.job.ready && model(t.job).canChooseAll, "whole");
  page.answer = (p) => (p.do === "set_exam_slot" ? { is: "refused", tap: p.tap, code: "paper_made_already" } : was(p));
  t.press("slot:3"); t.press("pick:3:B");
  await until(() => model(t.job).slots[2]!.lies === "fell", "it fell");
  const m = model(t.job);
  expect([m.canChooseAll, m.chooseStop, m.activeSlot?.number]).toEqual([false, { code: "ep_stop_fell", number: 3 }, 4]);
  expect(t.press("jump:missing")).toBe("");
  expect(model(t.job).activeSlot?.number).toBe(3);
});

test("the key that makes something on the LMS is not on the page before he opens that door", async () => {
  for (const size of ["pc", "phone"] as const) {
    const { t, still } = await invented(size);
    expect(t.off("does:make_paper")).toBe("not there");
    t.press("slot:24"); t.press("pct:24:40"); await still();
    expect(t.press("choose:all")).toBe("");
    await until(() => t.job.ready && model(t.job).paperState === "chosen", "chosen");
    expect([model(t.job).tab, t.off("does:make_paper")]).toEqual(["pdf", "not there"]);
    expect(t.press("tab:lms")).toBe("");
    expect(t.off("does:make_paper")).not.toBe("not there");
    // Every block of what goes there has its place behind the door.
    const n = new Set(t.drawn().map((x) => x.props["data-n"]).filter((x) => x !== undefined)), all = t.job.shown!.view.pages.flatMap((p) => p.blocks);
    expect(all.map((_, i) => i).filter((i) => !n.has(i))).toEqual([]);
    expect(t.press("tab:pdf")).toBe("");
    expect(t.off("does:make_paper")).toBe("not there");
  }
});

test("R49 the door shows of each item its type, difficulty and points, and only that list counts as having seen them", async () => {
  for (const size of ["pc", "phone"] as const) {
    const { t, still } = await invented(size);
    t.press("slot:24"); t.press("pct:24:40"); await still(); t.press("choose:all");
    await until(() => t.job.ready && model(t.job).paperState === "chosen", "chosen");
    t.press("tab:lms"); await until(() => t.job.ready, "read");
    type Sent = { key: string; type: string; unitName: string; difficulty?: number; points?: number };
    const items = (t.job.answer!.content as { items: Sent[] }).items, lines = (): string[] => all(t.drawn().find((n) => n.props.class === "ep-lines")).filter((n) => n.tag === "li").map((n) => text(n));
    expect(lines().length).toBe(items.length);
    items.forEach((x, i) => { for (const part of [x.unitName, { obj: "Choice", sbj: "Short answer", des: "Written" }[x.type]!, x.difficulty === undefined ? "difficulty not known" : `Difficulty ${x.difficulty}`, `${x.points} points`]) expect(lines()[i]).toContain(part); });
    // The block of the items is seen where they stand, not at their number.
    const n = t.job.shown!.view.pages.flatMap((p) => p.blocks).findIndex((b) => b.word === "items"), at = t.drawn().filter((x) => x.props["data-n"] === n);
    expect(at.map((x) => all(x).filter((y) => y.tag === "li").length)).toEqual([items.length]);
    // The same sum and the same counts in another order are another exam, and read so.
    const with_ = (p: number[]): string[] => { t.job.shown = { ...t.job.shown!, answer: { ...t.job.answer!, content: { ...t.job.answer!.content, items: items.map((x, i) => ({ ...x, points: p[i % 3]!, difficulty: 1 + (i % 4) })) } } }; return lines(); };
    expect(with_([3, 4, 3])).not.toEqual(with_([3, 3, 4]));
  }
});

test("after a print a changed number is marked, and choosing again does not make the old sheets right", async () => {
  const { page, t, still } = await invented();
  t.press("slot:24"); t.press("pct:24:40"); await still(); t.press("choose:all");
  await until(() => t.job.ready && model(t.job).paperState === "chosen", "chosen");
  page.jobs.lines.set("e-print", { effect: "e-print", kind: "print", job: "print", subject: "class:Part 1", thing: EXAM, day: TODAY, state: "confirmed", code: "", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: 4, stop_printer_first: false, printer: "" });
  await t.job.ask();
  expect([model(t.job).paperState, model(t.job).oldPrintsWrong]).toEqual(["printed", false]);
  t.press("slot:5"); t.press("pick:5:B"); await still();
  let m = model(t.job);
  expect([m.paperState, m.oldPrintsWrong, m.slots.filter((s) => s.changed).map((s) => s.number), m.activeSlot?.number]).toEqual(["draft", true, [5], 5]);
  t.press("choose:all"); await until(() => t.job.ready && model(t.job).paperState === "chosen", "chosen again");
  m = model(t.job);
  expect([m.oldPrintsWrong, m.pdf.ready]).toEqual([true, true]);
});

test("a search that fails takes nothing away from the exam", async () => {
  const { t } = await invented();
  const item = model(t.job).slots[0]!.item;
  t.job.edits = { ...t.job.edits, search: { want: { by: "unit", unit: "11" }, count: 24 } };
  t.job.shown = { view: { title: "exam_paper", pages: [{ blocks: [] }], presses: [] }, example: false, answer: { ...t.job.answer!, view: { title: "exam_paper", pages: [{ blocks: [] }], presses: [] }, code: "lms_away" } };
  const m = model(t.job);
  expect([m.searchFailed, m.hasExam, m.tab, m.slots.length, m.slots[0]!.item]).toEqual([true, true, "choose", 24, item]);
  expect(t.off("search:again")).toBeUndefined();
});

test("numbers out of the order of the answer sheet are named, and one press puts them right", async () => {
  const { b, t, still } = await invented();
  t.press("slot:24"); t.press("pct:24:40"); await still();
  const written = model(t.job).slots[23]!, a = actions(t.job);
  // Number 2 gets a written item from another tool: the store has it, whatever this page would have offered.
  await b.page.press(pressSchema.parse({ do: "set_exam_slot", tap: "t-elsewhere", at: timeAt(1), device: "pc", saw: {}, paper: EXAM, number: 2, candidates: [written.candidates[1]!.key], item: written.candidates[1]!.key }) as Press);
  await t.job.ask();
  expect(model(t.job).chooseStop).toEqual({ code: "ep_stop_order", number: 3 });
  b.sent.length = 0; a.sortForms(); await still();
  expect(model(t.job).chooseStop).toBeNull();
  expect(new Set(model(t.job).slots.map((s) => s.item)).size).toBe(24);
});

test("an assignment whose end lies before its start is not offered", async () => {
  const { page, t, still } = await invented();
  t.press("slot:24"); t.press("pct:24:40"); await still(); t.press("choose:all");
  await until(() => t.job.ready && model(t.job).paperState === "chosen", "chosen");
  page.jobs.lines.set("e-made", { effect: "e-made", kind: "exam_paper", job: "exam_paper", subject: "class:Part 1", thing: EXAM, day: TODAY, state: "confirmed", code: "", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: 0, stop_printer_first: false, printer: "" });
  await t.job.ask();
  t.press("tab:assign"); actions(t.job).setAssignField("minutes", "60"); actions(t.job).setAssignField("start", "23:30");
  await until(() => t.job.ready, "read");
  expect([model(t.job).assignForm.ready, model(t.job).assignForm.reason]).toEqual([false, "ep_assign_end_bad"]);
  actions(t.job).setAssignField("start", "18:00");
  expect(model(t.job).assignForm.ready).toBe(true);
});

// ---- Last round: what the fresh reader found ------------------------------------------------------------------------------------

test("why A rather than B: what differs stands on each cutting in the same order, what is equal is said once, and only what was read is said", async () => {
  const { t } = await invented();
  t.press("slot:3");
  const c = model(t.job).activeSlot!.compared!;
  expect(c.own).toEqual([
    ["Difficulty 1 (23 other numbers)", "No record of any pupil"],
    ["Difficulty 2 (in no other number)", "Rigel 리겔: in a test 12/14"],
  ]);
  expect(c.same.length).toBe(2);
  expect(c.same[0]).toMatch(/\(7 other numbers\)$/);
  expect(c.same[1]).toBe("Choice");
  // Nothing that is equal stands on a cutting too.
  const cut = (x: string): string => text(t.drawn().find((n) => n.props["data-press"] === "pick:3:" + x));
  expect([cut("A").includes("Difficulty 1"), cut("A").includes("Choice"), cut("B").includes("Rigel")]).toEqual([true, false, true]);
  // No fact differs: that is said, and no reason is made up.
  expect(comparePair([{ about: "type", text: "x" }], [{ about: "type", text: "x" }])).toEqual({ same: ["x"], own: [[], []] });
});

test("words typed in what it catches go with the next press, whichever that is, and nothing is chosen without them", async () => {
  const { b, t, still } = await invented();
  t.press("slot:24"); t.press("pct:24:40"); await still();
  t.press("slot:9"); t.job.typed.set("catch:9", "Forgets the last divisor"); b.sent.length = 0;
  expect(t.says()).toContain("not kept yet");
  t.press("slot:10"); await still();
  expect(slots(b.sent).map((p) => [p.number, p.meant_to_catch, p.purpose_by])).toEqual([[9, "Forgets the last divisor", "nobody"]]);
  expect([t.job.typed.get("catch:9"), model(t.job).slots[8]!.meantToCatch]).toEqual([undefined, "Forgets the last divisor"]);
  // The very next press is "These 24": the words go first, and the choice after them, with one press of his.
  t.job.typed.set("catch:10", "Takes 1 for a prime");
  expect(t.press("choose:all")).toBe("");
  await until(() => t.job.ready && model(t.job).paperState === "chosen", "chosen");
  expect(model(t.job).slots[9]!.meantToCatch).toBe("Takes 1 for a prime");
});

test("words that the store did not take stand in the field again", async () => {
  const { page, b, t } = await invented();
  const was = page.answer.bind(page);
  t.press("slot:9"); t.job.typed.set("catch:9", "Forgets the last divisor");
  page.answer = (p) => (p.do === "set_exam_slot" ? { is: "refused", tap: p.tap, code: "paper_made_already" } : was(p));
  t.press("slot:10");
  await until(() => b.desk.outbox.count === 0 && model(t.job).slots[8]!.lies === "fell", "it fell");
  expect(t.job.typed.get("catch:9")).toBe("Forgets the last divisor");
});

test("a share belongs to its item: what he said for one never goes to another, and it is there again with its item", async () => {
  const { b, t, still } = await invented();
  t.press("slot:7"); t.press("pct:7:40"); await still(); b.sent.length = 0;
  t.press("slot:7"); t.press("pick:7:B"); await still();
  const rule = model(t.job).slots[6]!.ruleWording.expectedPercent;
  expect(rule).not.toBeNull(); expect(rule).not.toBe(40);
  expect(slots(b.sent).at(-1)).toMatchObject({ number: 7, expected_percent: rule! });
  expect(model(t.job).slots[6]!.shareBy).toBe("rule");
  t.press("slot:7"); t.press("pick:7:A"); await still();
  expect(slots(b.sent).at(-1)).toMatchObject({ number: 7, expected_percent: 40 });
});

test("where no rule knows a share, another item waits for his word: the store would keep the share of the old one", async () => {
  const { page, b, t, still } = await invented();
  const facts = page.jobs.examFacts.bind(page.jobs);
  page.jobs.examFacts = (k, a) => { const x = facts(k, a); return x && { ...x, facts: { ...x.facts, first_tries: [] } }; };
  await t.job.ask();
  t.press("slot:24"); t.press("pct:24:40"); await still(); b.sent.length = 0;
  t.press("slot:7"); t.press("pick:7:B"); await still();
  let m = model(t.job);
  expect([slots(b.sent).length, m.slots[6]!.lies, m.slots[6]!.expectedPercent, m.activeSlot?.number, m.canChooseAll]).toEqual([0, "loose", null, 7, false]);
  expect(m.chooseStop).toEqual({ code: "ep_stop_share", number: 7 });
  const item = m.slots[6]!.item;
  t.press("pct:7:60"); await still();
  expect(slots(b.sent).map((p) => [p.number, p.item, p.expected_percent])).toEqual([[7, item, 60]]);
  m = model(t.job);
  expect([m.slots[6]!.item, m.slots[6]!.lies, m.canChooseAll]).toEqual([item, "glued", true]);
});

test("a loose item keeps the paper of before from being printed or made", async () => {
  const { page, t, still } = await invented();
  const facts = page.jobs.examFacts.bind(page.jobs);
  page.jobs.examFacts = (k, a) => { const x = facts(k, a); return x && { ...x, facts: { ...x.facts, first_tries: [] } }; };
  await t.job.ask();
  t.press("slot:24"); t.press("pct:24:40"); await still(); t.press("choose:all");
  await until(() => t.job.ready && model(t.job).paperState === "chosen", "chosen");
  t.press("slot:7"); t.press("pick:7:B");
  for (const tab of ["pdf", "lms"] as const) { actions(t.job).setTab(tab); expect([model(t.job).tab, t.off("print:pupils"), t.off("does:make_paper")]).toEqual(["choose", "not there", "not there"]); }
  // Back to the item that the store has: nothing is loose any more.
  t.press("slot:7"); t.press("pick:7:A");
  expect(model(t.job).slots[6]!.lies).toBe("glued");
});

test("old sheets are wrong only when an item or the order differs from what was printed", async () => {
  const { page, t, still } = await invented();
  t.press("slot:24"); t.press("pct:24:40"); await still(); t.press("choose:all");
  await until(() => t.job.ready && model(t.job).paperState === "chosen", "chosen");
  page.jobs.lines.set("e-print", { effect: "e-print", kind: "print", job: "print", subject: "class:Part 1", thing: EXAM, day: TODAY, state: "confirmed", code: "", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: 4, stop_printer_first: false, printer: "" });
  await t.job.ask();
  const now = (): unknown[] => { const m = model(t.job); return [m.paperState, m.oldPrintsWrong, m.slots.filter((s) => s.changed).map((s) => s.number)]; };
  t.press("slot:3"); t.press("pct:3:20"); await still();
  expect(now()).toEqual(["draft", false, []]);
  t.press("slot:7"); t.press("pick:7:B"); await still();
  expect(now()).toEqual(["draft", true, [7]]);
  t.press("slot:7"); t.press("pick:7:A"); await still();
  expect(now()).toEqual(["draft", false, []]);
  t.press("slot:2"); t.press("move:prev"); await still();
  expect(now()).toEqual(["draft", true, [1, 2]]);
});

test("printed before this page was opened: it does not know what lies there, and says no more than that", async () => {
  const { page, t, still } = await invented();
  t.press("slot:3"); t.press("pct:3:20"); await still();
  const facts = page.jobs.examFacts.bind(page.jobs);
  page.jobs.examFacts = (k, a) => { const x = facts(k, a); return x && { ...x, facts: { ...x.facts, print_check: 1 } }; };
  await t.job.ask();
  const m = model(t.job);
  expect([m.paperState, m.oldPrintsWrong, m.oldPrintsMaybe]).toEqual(["draft", false, true]);
  expect(t.says()).toContain("may differ");
});

test("a new exam for another grade, begun beside an open one, takes none of the pupils of the open one by itself", async () => {
  const { t } = await invented();
  const own = model(t.job).beginForm;
  expect(own.selectedPupils.length).toBeGreaterThan(0);
  actions(t.job).setBeginField("grade", "ZZ9");
  expect(model(t.job).beginForm).toMatchObject({ grade: "ZZ9", selectedPupils: [], canBegin: false, beginReason: "ep_read_pupils_needed" });
  actions(t.job).setBeginField("grade", own.grade);
  expect(model(t.job).beginForm.selectedPupils).toEqual(own.selectedPupils);
});

test("a paper for one pupil bears the name, in this tool and in its print", async () => {
  const { page, b, t } = await invented("pc", { paper: "c-new-exam", day: TODAY, group: "class" });
  t.press("begin:pupil"); t.press("single:" + PUPILS.vega.key);
  expect(t.press("begin:submit")).toBe("");
  const s = b.desk.sheet; if (s?.is !== "job") throw new Error("no tool");
  const job = s.job; await until(() => job.ready && model(job).hasExam, "there");
  expect(face.whose!(job)).toBe(PUPILS.vega.name);
  // It is chosen elsewhere; only what the print is asked for counts here.
  const facts = page.jobs.examFacts.bind(page.jobs);
  page.jobs.examFacts = (k, a) => { const x = facts(k, a), p = x?.facts["paper"] as { props: Record<string, unknown> } | null | undefined; return x && p ? { ...x, facts: { ...x.facts, paper: { ...p, props: { ...p.props, state: "chosen" } }, slots: [{ key: "s1", revision: "r", number: 1, item: itemKey(21), outer_key: "", label: "x", item_type: "", difficulty: "1", written: 0, meant_to_catch: "y", expected_percent: "50", points: "100", candidates: "[]", unit: "", form: "obj", item_type_label: "", purpose_by: "code" }] } } : x; };
  await job.ask();
  const asked: unknown[] = []; b.desk.openJob = (async (...a: unknown[]) => { asked.push(a); return null; }) as never;
  actions(job).openPrint("pupils");
  expect(asked).toEqual([["print", PUPILS.vega.key, { subject: PUPILS.vega.key, student: PUPILS.vega.key, day: TODAY, thing: job.input["paper"], paper: job.input["paper"] }]]);
});

test("the door names the pool as the place when a pool is made", async () => {
  const { t, still } = await invented();
  t.press("slot:24"); t.press("pct:24:40"); await still(); t.press("choose:all");
  await until(() => t.job.ready && model(t.job).paperState === "chosen", "chosen");
  t.press("tab:lms");
  const to = (): string => text(t.drawn().find((n) => String(n.props.class ?? "") === "ep-to"));
  expect(to()).toBe("Goes to: the exam papers of the LMS");
  t.press("as:pool"); await until(() => t.job.ready, "read");
  expect(to()).toBe("Goes to: the item pools of the LMS");
});

test("six presses while the store is slow are six numbers", async () => {
  const { page, b, t } = await invented();
  t.press("slot:1"); page.setLine({ slow: 40 });
  for (let n = 1; n <= 6; n++) expect(t.press("pick:" + n + ":B")).toBe("");
  await until(() => b.desk.outbox.count === 0 && t.job.ready && model(t.job).slots.slice(0, 6).every((s) => s.lies === "glued"), "all kept");
  expect(slots(b.sent).map((p) => p.number)).toEqual([1, 2, 3, 4, 5, 6]);
});

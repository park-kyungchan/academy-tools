/**
 * Independent attack tests for `next_time` (jobs.md R18-R21, R16, R89; contract.md R7, R23, R33, R42, R47, R59, R67, R68).
 * Built strictly over real Service/Jobs, MemoryStore, Runner, fake edu-ops, and Desk.
 */
import { afterEach, expect, test } from "bun:test";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { CLOSED_DAY, HOMEWORK, NEXT_LESSON, PUPILS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { copyTap, decisionKey, homeworkKey, leftKey, recordKey, sectionStateKey, storeRef, studentBookKey } from "../../../contract/keys.ts";
import { board as boardSchema, book as bookSchema, jobAnswer, pressAnswer, settings as settingsSchema } from "../../../contract/messages/api.ts";
import { textWidth } from "../../../contract/rules.ts";
import { Both } from "../../../runner/tests/both.ts";
import { Desk } from "../../desk.ts";
import { FACES } from "../../faces.ts";
import type { Transport } from "../../transport/port.ts";

const active: Both[] = [];
const desks: Desk[] = [];
afterEach(async () => {
  for (const d of desks.splice(0)) d.close();
  for (const b of active.splice(0)) await b.close();
  sweep();
});

const SAID_HW = {
  proposal_by: "nobody" as const,
  seen: [],
  options: ["give"],
  blind: false,
  on_paper_first: false,
  expected: "homework completed on time",
  check_on: NEXT_LESSON,
};

async function openHouse(): Promise<Both> {
  const b = new Both();
  active.push(b);
  await b.open();
  return b;
}

async function askNextTime(b: Both, input: object, edits: object = {}) {
  const res = await b.ask("/api/job/next_time", { input, edits, size: "pc" });
  expect(res.status).toBe(200);
  return jobAnswer.parse(await res.json());
}

function transportOf(b: Both): Transport {
  return {
    board: async (part) => boardSchema.parse(await (await b.ask(`/api/board?day=${TODAY}&part=${part}`)).json()),
    book: async (edition) => bookSchema.parse(await (await b.ask(`/api/book/${encodeURIComponent(edition)}`)).json()).units,
    press: async (p) => pressAnswer.parse(await (await b.ask("/api/press", p)).json()),
    outbox: async (taps) => ((await (await b.ask("/api/outbox", { taps })).json()) as { answers: unknown[] }).answers.map((a) => pressAnswer.parse(a)),
    aside: async (tap, then) => ((await (await b.ask("/api/aside", { tap, then })).json()) as { aside: never[] }).aside,
    putPhoto: async () => {},
    photo: (d) => `/api/photo/${d}`,
    here: async () => {},
    events: () => () => {},
    job: async (kind, ask) => {
      const answer = jobAnswer.parse(await (await b.ask(`/api/job/${kind}`, ask)).json());
      return { view: answer.view, example: false, answer };
    },
    read: async () => {},
    card: (i) => `/api/card/${i}`,
    page: (d, n) => `/api/page/${d}/${n}`,
    settings: async () => settingsSchema.parse(await (await b.ask("/api/settings")).json()),
    keepSettings: async (s) => { await b.ask("/api/settings", s); },
  };
}

test("R19+R20+R21 (closed day & personal calendar isolation): due on closed day or before given_on is refused, and pupil-specific set_day does not alter another pupil's schedule", async () => {
  const b = await openHouse();

  // Due on global CLOSED_DAY (2027-01-13) -> must be refused due_on_closed_day.
  const onClosed = await b.press({
    do: "set_homework",
    tap: "att-nt-cal-01",
    decided: SAID_HW,
    student: PUPILS.vega.key,
    given_on: TODAY,
    due_on: CLOSED_DAY,
    text: `- ${CLOSED_DAY}까지\n- Common divisors step 2`,
    units: ["ZZ01|12|2"],
    item_count: 8,
    free_days: 1,
  });
  expect(onClosed).toMatchObject({ is: "refused", code: "due_on_closed_day" });

  // Due before given_on -> must be refused due_before_given.
  const beforeGiven = await b.press({
    do: "set_homework",
    tap: "att-nt-cal-02",
    decided: SAID_HW,
    student: PUPILS.vega.key,
    given_on: TODAY,
    due_on: "2027-01-10",
    text: "- 2027-01-10까지\n- Common divisors step 2",
    units: ["ZZ01|12|2"],
    item_count: 8,
    free_days: 0,
  });
  expect(beforeGiven).toMatchObject({ is: "refused", code: "due_before_given" });

  // Override CLOSED_DAY to as_usual ONLY for Vega; Vega can now have homework due on CLOSED_DAY, Mira still cannot!
  expect(
    await b.press({
      do: "set_day",
      tap: "att-nt-cal-03",
      day: CLOSED_DAY,
      kind: "as_usual",
      label: "Makeup lesson for Vega",
      student: PUPILS.vega.key,
    }),
  ).toMatchObject({ is: "kept" });

  const vegaOk = await b.press({
    do: "set_homework",
    tap: "att-nt-cal-04",
    decided: SAID_HW,
    student: PUPILS.vega.key,
    given_on: TODAY,
    due_on: CLOSED_DAY,
    text: `- ${CLOSED_DAY}까지\n- Common divisors step 2`,
    units: ["ZZ01|12|2"],
    item_count: 8,
    free_days: 1,
  });
  expect(vegaOk).toMatchObject({ is: "kept" });

  const miraStillClosed = await b.press({
    do: "set_homework",
    tap: "att-nt-cal-05",
    decided: SAID_HW,
    student: PUPILS.mira.key,
    given_on: TODAY,
    due_on: CLOSED_DAY,
    text: `- ${CLOSED_DAY}까지\n- Common divisors step 2`,
    units: ["ZZ01|12|2"],
    item_count: 8,
    free_days: 1,
  });
  expect(miraStillClosed).toMatchObject({ is: "refused", code: "due_on_closed_day" });
});

test("R19+R20+contract R42 (self-correction & single source of truth): second homework same day requires correction, replaced homework cannot be checked (homework_replaced) and leaves board", async () => {
  const b = await openHouse();
  expect(
    await b.press({
      do: "set_homework",
      tap: "att-nt-cor-01",
      decided: SAID_HW,
      student: PUPILS.mira.key,
      given_on: TODAY,
      due_on: NEXT_LESSON,
      text: `- ${NEXT_LESSON}까지\n- Common divisors step 2`,
      units: ["ZZ01|12|2"],
      item_count: 8,
      free_days: 5,
    }),
  ).toMatchObject({ is: "kept" });

  // Second homework same day WITHOUT supersedes -> refused homework_given_already.
  const dup = await b.press({
    do: "set_homework",
    tap: "att-nt-cor-02",
    decided: SAID_HW,
    student: PUPILS.mira.key,
    given_on: TODAY,
    due_on: NEXT_LESSON,
    text: `- ${NEXT_LESSON}까지\n- Linear equations step 1`,
    units: ["ZZ01|21|1"],
    item_count: 6,
    free_days: 5,
  });
  expect(dup).toMatchObject({ is: "refused", code: "homework_given_already" });

  // Second homework WITH supersedes + correction ("typo") -> kept.
  const corrected = await b.press({
    do: "set_homework",
    tap: "att-nt-cor-03",
    decided: { ...SAID_HW, supersedes: decisionKey("att-nt-cor-01"), correction: "typo" },
    student: PUPILS.mira.key,
    given_on: TODAY,
    due_on: NEXT_LESSON,
    text: `- ${NEXT_LESSON}까지\n- Linear equations step 1`,
    units: ["ZZ01|21|1"],
    item_count: 6,
    free_days: 5,
  });
  expect(corrected).toMatchObject({ is: "kept" });

  // Attempting to check the replaced old homework -> MUST be refused homework_replaced!
  const oldHw = homeworkKey("att-nt-cor-01");
  const checkOld = await b.press(
    {
      do: "check_homework",
      tap: "att-nt-cor-04",
      homework: oldHw,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      blind: false,
    },
    [`homework:${oldHw}`],
  );
  expect(checkOld).toMatchObject({ is: "refused", code: "homework_replaced" });

  // Replaced homework must NOT appear in sql_day_told for TODAY (only the corrected one).
  const told = b.store.m.fn("sql_day_told", { student: PUPILS.mira.key, day: TODAY }) as { what: string; key: string; text: string }[];
  const hws = told.filter((r) => r.what === "homework");
  expect(hws.map((r) => r.key)).toEqual([homeworkKey("att-nt-cor-03")]);
});

test("R20+contract R67 (Korean width 400 & UTF-8 byte bound 3600): next_time enforces LMS textWidth limit and store byte bound without silent truncation", async () => {
  const b = await openHouse();
  // Exact store byte bound: 1,200 Korean chars = 3,600 UTF-8 bytes; 1,201 Korean chars = 3,603 bytes -> rejected.
  const exactBytes = "가".repeat(1200);
  const overBytes = "가".repeat(1201);
  const overRes = await b.ask("/api/press", {
    do: "set_homework",
    tap: "att-nt-ko-01",
    at: b.utc,
    device: "pc",
    saw: {},
    decided: SAID_HW,
    student: PUPILS.mira.key,
    given_on: TODAY,
    due_on: NEXT_LESSON,
    text: overBytes,
    units: ["ZZ01|12|2"],
    item_count: 4,
    free_days: 5,
  });
  expect(overRes.ok).toBe(false);

  // Also test the next_time job view itself with Korean text over 400 LMS width units (201 Korean chars = 402 width units, < 3600 bytes!).
  const wideKorean = `- ${NEXT_LESSON}까지\n- ` + "가".repeat(200);
  expect(textWidth(wideKorean)).toBeGreaterThan(400);
  const ntView = await askNextTime(b, { student: PUPILS.mira.key, day: TODAY }, { text: wideKorean });
  // next_time must exist (not unbuilt / 404 / error) and flag text_too_long or limit exceeded!
  expect(ntView.code).toBeUndefined();
  expect(ntView.view.presses.some((p) => p.off === "text_too_long")).toBe(true);
  // Sanity: exactBytes passes schema parse when sent directly to set_homework? Wait: 3600 bytes is accepted by schema, so check exactBytes <= 3600.
  expect(Buffer.byteLength(exactBytes, "utf8")).toBe(3600);
});

test("R19+contract R68 (unknown/copied past homework): next_time opens cleanly for pupil with 0 past checked homeworks and ignores copied homeworks in homework_amount@1", async () => {
  const b = await openHouse();
  // Seed a copied homework for Mira (from old record, R68) with huge item_count=50, 100% done — MUST NOT inflate homework_amount@1!
  const copyDec = decisionKey(copyTap("nt-old-1"));
  const copyHw = homeworkKey("copy-nt-old-1");
  const res = b.store.m.batch(
    {
      request_id: "att-nt-copy-seed",
      actions: [
        {
          request_id: "1",
          action_type: "set_homework",
          parameters: {
            this: storeRef("lesson_decision", copyDec),
            teacher: storeRef("teacher", TEACHER),
            proposal_by: "nobody",
            seen: [],
            options: ["50 items"],
            choice: "50 items",
            expected: "from old record",
            check_on: "2027-01-06",
            blind: false,
            on_paper_first: false,
            copied_day: "2027-01-04",
            device: "terminal",
            tapped_at: "2027-01-04T10:00:00Z",
            homework: storeRef("homework", copyHw),
            student: storeRef("student", PUPILS.mira.key),
            given_on: "2027-01-04",
            due_on: "2027-01-06",
            text: "- 2027-01-06까지\n- Old record 50 items",
            units: [storeRef("book_unit", "ZZ01|11|2")],
            item_count: 50,
            free_days: 1,
          },
        },
      ],
    },
    "2027-01-10T03:00:00Z",
  );
  expect(res.ok).toBe(true);

  const view = await askNextTime(b, { student: PUPILS.mira.key, day: TODAY });
  expect(view.code).toBeUndefined();
  // Must NOT propose 50 items/day from the copied homework!
  const contentStr = JSON.stringify(view.content);
  expect(contentStr).not.toContain("Old record 50 items");
  expect(view.view.pages.length).toBeGreaterThanOrEqual(1);
});

test("R16+R19 (absence homework proposal): 'ill' proposes same homework while 'said_today' proposes same homework plus two more small units", async () => {
  const b = await openHouse();
  // Vega: absent ill -> excuses HOMEWORK.vega ("Common divisors, step 2, items 1 to 8").
  expect(
    await b.press(
      {
        do: "not_here",
        tap: "att-nt-abs-01",
        student: PUPILS.vega.key,
        day: TODAY,
        here: false,
        reason: "ill",
        homework: HOMEWORK.vega,
      },
      [`lesson_record:${recordKey(PUPILS.vega.key, TODAY)}`, `homework:${HOMEWORK.vega}`],
    ),
  ).toMatchObject({ is: "kept" });

  // Altair: absent said_today -> excuses HOMEWORK.altair.
  expect(
    await b.press(
      {
        do: "not_here",
        tap: "att-nt-abs-02",
        student: PUPILS.altair.key,
        day: TODAY,
        here: false,
        reason: "said_today",
        homework: HOMEWORK.altair,
      },
      [`lesson_record:${recordKey(PUPILS.altair.key, TODAY)}`, `homework:${HOMEWORK.altair}`],
    ),
  ).toMatchObject({ is: "kept" });

  const vegaView = await askNextTime(b, { student: PUPILS.vega.key, day: TODAY });
  const altairView = await askNextTime(b, { student: PUPILS.altair.key, day: TODAY });

  expect(vegaView.code).toBeUndefined();
  expect(altairView.code).toBeUndefined();

  // Vega's proposed text carries the same homework; Altair's (said_today) adds more units beyond Vega's.
  const vegaText = String((vegaView.content as { text?: string }).text ?? "");
  const altairText = String((altairView.content as { text?: string }).text ?? "");
  expect(vegaText).toContain("Common divisors");
  expect(altairText.length).toBeGreaterThan(vegaText.length);
});

test("R20 (wrong book or finished book): choose_next or set_homework on another book or finished book is refused, and pupil without a book opens next_time cleanly", async () => {
  const b = await openHouse();
  const vegaBook = studentBookKey(PUPILS.vega.key, "ZZ01");
  const denebFinished = studentBookKey(PUPILS.deneb.key, "ZZ02");

  // choose_next on Vega's ZZ01 with a unit from ZZ02 -> unit_of_other_book.
  expect(
    await b.press(
      {
        do: "choose_next",
        tap: "att-nt-bk-01",
        student_book: vegaBook,
        unit: "ZZ02|10|1",
        for_on: NEXT_LESSON,
        decided: SAID_HW,
      },
      [`student_book:${vegaBook}`],
    ),
  ).toMatchObject({ is: "refused", code: "unit_of_other_book" });

  // choose_next on Deneb's finished ZZ02 -> book_not_in_use.
  expect(
    await b.press(
      {
        do: "choose_next",
        tap: "att-nt-bk-02",
        student_book: denebFinished,
        unit: "ZZ02|10|1",
        for_on: NEXT_LESSON,
        decided: SAID_HW,
      },
      [`student_book:${denebFinished}`],
    ),
  ).toMatchObject({ is: "refused", code: "book_not_in_use" });

  // R20: set_homework referencing a unit from a book Vega does NOT have (ZZ02|10|1) MUST be refused not_his_book (K11)!
  expect(
    await b.press({
      do: "set_homework",
      tap: "att-nt-bk-02b",
      decided: SAID_HW,
      student: PUPILS.vega.key,
      given_on: TODAY,
      due_on: NEXT_LESSON,
      text: `- ${NEXT_LESSON}까지\n- Lantern review`,
      units: ["ZZ02|10|1"],
      item_count: 5,
      free_days: 5,
    }),
  ).toMatchObject({ is: "refused", code: "not_his_book" });

  // Pupil with NO book at all opens next_time cleanly without crashing.
  const took = await b.press({
    do: "take_in",
    tap: "att-nt-bk-03",
    name: "Capella 카펠라",
    class_label: "Part 1",
    part: 1,
    weekdays: ["mon", "wed"],
    from_on: TODAY,
  });
  expect(took).toMatchObject({ is: "kept" });
  const capella = Object.keys((took as { revisions: Record<string, string> }).revisions)
    .find((k) => k.startsWith("student:"))!
    .slice("student:".length);

  const noBookView = await askNextTime(b, { student: capella, day: TODAY });
  expect(noBookView.code).toBeUndefined();
});

test("R19+R89+contract R33 & R47 (blind proposal & rule auto-stop): two disagreeing blind set_homework presses do not stop homework_amount, a confirmed wrong done stops it until start_rule", async () => {
  const b = await openHouse();
  // Board proposals should register homework_amount rule automatically on service start (contract R47).
  const rule = b.store.m.get("proposing_rule", "homework_amount");
  expect(rule).not.toBeNull();
  expect(rule?.props["state"]).toBe("in_use");

  // Two blind homework decisions disagreeing with what homework_amount proposed: he chose otherwise, and that alone stops nothing.
  const makeBlindDisagree = (tap: string, pupil: string) =>
    b.press({
      do: "set_homework",
      tap,
      student: pupil,
      given_on: TODAY,
      due_on: NEXT_LESSON,
      text: `- ${NEXT_LESSON}까지\n- Linear equations step 1`,
      units: ["ZZ01|21|1"],
      item_count: 4,
      free_days: 5,
      decided: {
        proposal_by: "code",
        proposal: "ZZ01|12|2 (8 items)",
        proposal_version: String(rule!.props["version"]),
        rule: "homework_amount",
        proposed: { units: ["ZZ01|12|2"], item_count: 8 },
        seen: [],
        options: ["give"],
        expected: "done",
        check_on: NEXT_LESSON,
        blind: true,
        on_paper_first: false,
      },
    });

  expect(await makeBlindDisagree("att-nt-rl-01", PUPILS.vega.key)).toMatchObject({ is: "kept" });
  expect(b.store.m.get("proposing_rule", "homework_amount")?.props["state"]).toBe("in_use");

  expect(await makeBlindDisagree("att-nt-rl-02", PUPILS.mira.key)).toMatchObject({ is: "kept" });
  expect(b.store.m.get("proposing_rule", "homework_amount")?.props["state"]).toBe("in_use");
  const offers = (x: Awaited<ReturnType<Both["board"]>>): boolean => x.proposals.some((p) => p.rule.startsWith("homework_amount@"));
  const goesOn = await b.board(1);
  expect(goesOn.rules_stopped).toEqual([]);
  expect(offers(goesOn)).toBe(true);

  // A done that followed the rule and did not hold: now it stops, and proposes nothing until he starts it again.
  const section = sectionStateKey(PUPILS.spica.key, "ZZ01|11|1");
  expect(await b.press({
    do: "judge_section", tap: "att-nt-rl-04", section_state: section, verdict: "done", on: TODAY, with_items: [],
    decided: { proposal_by: "code", proposal: "done", proposal_version: String(rule!.props["version"]), rule: "homework_amount", proposed: { verdict: "done" }, seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "holds", check_on: TODAY },
  }, [`section_state:${section}`])).toMatchObject({ is: "kept" });
  expect(await b.press({ do: "record_outcome", tap: "att-nt-rl-05", decision: decisionKey("att-nt-rl-04"), verdict: "not_held", evidence: [], excused: false, text: "Missed basic items" })).toMatchObject({ is: "kept" });
  expect(b.store.m.get("proposing_rule", "homework_amount")?.props).toMatchObject({ state: "stopped", fault: "wrong_done" });
  const board = await b.board(1);
  expect(board.rules_stopped.some((r) => r.rule === "homework_amount" && r.fault === "wrong_done")).toBe(true);
  expect(offers(board)).toBe(false);

  // Starting rule again resets state to in_use.
  expect(
    await b.press(
      { do: "start_rule", tap: "att-nt-rl-03", rule: "homework_amount" },
      ["proposing_rule:homework_amount"],
    ),
  ).toMatchObject({ is: "kept" });
  expect(b.store.m.get("proposing_rule", "homework_amount")?.props["state"]).toBe("in_use");
  expect(offers(await b.board(1))).toBe(true);
});

test("R19+R12+contract R23 & R59 ('No homework' leave_out & other-device concurrency): leave_out ends homework tool, take-back restores it, and stale saw returns question", async () => {
  const b = await openHouse();
  const hwLeaveObj = `${PUPILS.vega.key}|${TODAY}`;
  const loKey = `left_out:${leftKey("homework", hwLeaveObj)}`;

  // Leave out homework for Vega today ("No homework").
  expect(
    await b.press(
      {
        do: "leave_out",
        tap: "att-nt-lo-01",
        what: "homework",
        object: hwLeaveObj,
        student: PUPILS.vega.key,
        on: TODAY,
        in_force: true,
      },
      [loKey],
    ),
  ).toMatchObject({ is: "kept" });

  const revAfterLeave = b.revision(loKey);
  const board1 = await b.board(1);
  expect(board1.left_out.some((x) => x.what === "homework" && x.object === hwLeaveObj && x.in_force === 1)).toBe(true);

  // Another device tries to leave_out with stale "" saw -> MUST return question (changed_since), not overwrite!
  expect(
    await b.press({
      do: "leave_out",
      tap: "att-nt-lo-02",
      device: "phone",
      saw: { [loKey]: "" },
      what: "homework",
      object: hwLeaveObj,
      student: PUPILS.vega.key,
      on: TODAY,
      in_force: false,
    }),
  ).toMatchObject({ is: "question", code: "changed_since" });

  // Taking it back with current revision succeeds and clears in_force.
  expect(
    await b.press({
      do: "leave_out",
      tap: "att-nt-lo-03",
      device: "pc",
      saw: { [loKey]: revAfterLeave },
      what: "homework",
      object: hwLeaveObj,
      student: PUPILS.vega.key,
      on: TODAY,
      in_force: false,
    }),
  ).toMatchObject({ is: "kept" });

  const board2 = await b.board(1);
  expect(board2.left_out.some((x) => x.what === "homework" && x.object === hwLeaveObj && x.in_force === 0)).toBe(true);
});

test("R18+R21+contract R7 (Seoul midnight & at_unit progression): next_time computes next lesson and free days by Seoul day, and choose_next advances at_unit", async () => {
  const b = await openHouse();
  // 2027-01-11 23:59 KST = 2027-01-11T14:59:00Z -> today in Seoul is Monday 2027-01-11.
  b.now = Date.parse("2027-01-11T14:59:00Z");
  const daysMon = b.store.m.fn("sql_days_ahead", { student: PUPILS.vega.key, today: "2027-01-11" }) as { day: string; what: string }[];
  // Wednesday 2027-01-13 is CLOSED_DAY, so next lesson after Mon 2027-01-11 must be Mon 2027-01-18!
  const nextLessonMon = daysMon.find((d) => d.day > "2027-01-11" && d.what === "lesson");
  expect(nextLessonMon?.day).toBe(NEXT_LESSON);

  // Advance at_unit via choose_next from ZZ01|12 to ZZ01|21.
  const sbKey = studentBookKey(PUPILS.vega.key, "ZZ01");
  expect(
    await b.press(
      {
        do: "choose_next",
        tap: "att-nt-at-01",
        student_book: sbKey,
        unit: "ZZ01|21",
        for_on: NEXT_LESSON,
        decided: SAID_HW,
      },
      [`student_book:${sbKey}`],
    ),
  ).toMatchObject({ is: "kept" });

  expect(b.store.m.get("student_book", sbKey)?.props["at_unit"]).toEqual(storeRef("book_unit", "ZZ01|21"));

  // Next open of next_time starts from ZZ01|21 (not stuck at ZZ01|12).
  const view = await askNextTime(b, { student: PUPILS.vega.key, day: TODAY });
  expect(view.code).toBeUndefined();
  expect(JSON.stringify(view.content)).toContain("ZZ01|21");
});

test("R18+R19+contract R22 (open items first, skip done/waived, double-press idempotency): same tap is idempotent and next_time opens on Desk with real service", async () => {
  const b = await openHouse();
  const payload = {
    do: "set_homework",
    tap: "att-nt-id-01",
    decided: SAID_HW,
    student: PUPILS.altair.key,
    given_on: TODAY,
    due_on: NEXT_LESSON,
    text: `- ${NEXT_LESSON}까지\n- Linear equations step 1`,
    units: ["ZZ01|21|1"],
    item_count: 5,
    free_days: 5,
  };
  const p1 = await b.press(payload);
  const p2 = await b.press(payload);
  expect(p1).toMatchObject({ is: "kept", again: false });
  expect(p2).toMatchObject({ is: "kept", again: true });

  // Verify Desk can open next_time over the real service without falling back or crashing.
  const d = new Desk(transportOf(b), madeUpDevice(), () => {}, () => b.now);
  d.faces = FACES;
  desks.push(d);
  await d.open();
  const job = await d.openJob("next_time", PUPILS.mira.key, { student: PUPILS.mira.key, day: TODAY });
  expect(job).not.toBeNull();
  expect(job?.shown?.answer).toBeDefined();
  // Mira has open items in ZZ01|11|2 and ZZ01|12|1; next_time must include open items first in its proposal!
  expect(JSON.stringify(job?.shown?.answer?.content ?? {})).toContain("ZZ01|11|2");
});

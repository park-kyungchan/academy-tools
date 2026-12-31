/**
 * Attack C — adversarial tests for `week_list` (R50–R52; contract R7, R23, R33, R47, R48, R55, R59, R67, R68).
 * Built over the real service (`Jobs`, `Presses`, `fromPress`, `Proposals`), `MemoryStore`, fake `edu-ops`, and `Desk`/`FACES`.
 */
import { afterAll, afterEach, expect, test } from "bun:test";
import { HOMEWORK, itemKey, OLD_DONE, OTHER_TEACHER, PUPILS, SITTINGS, TEACHER, TODAY } from "../../../contract/invented/class.ts";
import { sweep } from "../../../contract/job/scratch.ts";
import { answerKey, copyTap, decisionKey, sectionStateKey, storeRef } from "../../../contract/keys.ts";
import { press as pressSchema } from "../../../contract/messages/press.ts";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { Both, JUDGED, SAID } from "../../../runner/tests/both.ts";
import { Desk } from "../../desk.ts";
import { FACES } from "../../faces.ts";
import { bringWords } from "../../words.ts";
import { model as weekListModel } from "../../jobs/model/week-list.ts";
import type { Transport } from "../../transport/port.ts";

const houses: Both[] = [];
afterEach(async () => {
  for (const h of houses.splice(0)) await h.close();
});
afterAll(sweep);

async function house(): Promise<Both> {
  const h = new Both();
  houses.push(h);
  await h.open();
  return h;
}

function transportOf(h: Both, day = TODAY): Transport {
  return {
    board: async (part) => (await (await h.ask(`/api/board?day=${day}&part=${part}`)).json()),
    book: async (edition) => ((await (await h.ask(`/api/book/${encodeURIComponent(edition)}`)).json()) as { units: never[] }).units,
    press: async (p) => (await (await h.ask("/api/press", p)).json()),
    outbox: async (taps) => ((await (await h.ask("/api/outbox", { taps })).json()) as { answers: never[] }).answers,
    aside: async (tap, then) => ((await (await h.ask("/api/aside", { tap, then })).json()) as { aside: never[] }).aside,
    putPhoto: async () => {},
    photo: (d) => `/api/photo/${d}`,
    here: async () => {},
    events: () => () => {},
    job: async (kind, ask) => {
      const answer = await h.view(kind, ask.input, ask.edits, ask.size);
      return { view: answer.view, example: false, answer };
    },
    read: async () => {},
    card: (item) => `/api/card/${item}`,
    page: (digest, n) => `/api/page/${digest}/${n}`,
    settings: async () => (await (await h.ask("/api/settings")).json()),
    keepSettings: async () => {},
  };
}

/** Finds the outcome key recorded for a given decision in `MemoryStore`. */
function outcomeKeyOf(h: Both, decision: string): string {
  for (const k of h.store.m.keys("outcome")) {
    const o = h.store.m.get("outcome", k);
    if ((o?.props["decision"] as { native_key?: string } | undefined)?.native_key === decision) return k;
  }
  return "";
}

test("R51 / contract R47: not_held on rule-proposed done stops the rule, leaves section done on board, excused does not stop rule, and start_rule resets counting", async () => {
  const h = await house();
  // Both sections have 0 open wrong items (Deneb ZZ01|12|2, Spica ZZ01|11|1).
  const sec1 = sectionStateKey(PUPILS.deneb.key, "ZZ01|12|2");
  const sec2 = sectionStateKey(PUPILS.spica.key, "ZZ01|11|1");

  const d1 = await h.press(
    {
      do: "judge_section",
      tap: "tap-wl-done-1",
      decided: {
        proposal_by: "code",
        proposal: "done",
        proposal_version: "done_all_solved@1",
        rule: "done_all_solved",
        proposed: { verdict: "done" },
        seen: [{ what: "section", value: "open", key: sec1, revision: h.revision(`section_state:${sec1}`), read_at: h.utc }],
        options: ["done", "open"],
        blind: false,
        on_paper_first: false,
        expected: "first tries right later",
        check_on: TODAY,
      },
      section_state: sec1,
      verdict: "done",
      on: TODAY,
      with_items: [],
    },
    [`section_state:${sec1}`],
  );
  expect(d1.is).toBe("kept");

  const d2 = await h.press(
    {
      do: "judge_section",
      tap: "tap-wl-done-2",
      decided: {
        proposal_by: "code",
        proposal: "done",
        proposal_version: "done_all_solved@1",
        rule: "done_all_solved",
        proposed: { verdict: "done" },
        seen: [{ what: "section", value: "open", key: sec2, revision: h.revision(`section_state:${sec2}`), read_at: h.utc }],
        options: ["done", "open"],
        blind: false,
        on_paper_first: false,
        expected: "first tries right later",
        check_on: TODAY,
      },
      section_state: sec2,
      verdict: "done",
      on: TODAY,
      with_items: [],
    },
    [`section_state:${sec2}`],
  );
  expect(d2.is).toBe("kept");

  // 1) `not_held` with `excused: true` MUST NOT stop `done_all_solved`.
  const oExc = await h.press({
    do: "record_outcome",
    tap: "tap-wl-excused",
    decision: decisionKey("tap-wl-done-1"),
    verdict: "not_held",
    evidence: [],
    excused: true,
    text: "Long holiday break",
  });
  expect(oExc.is).toBe("kept");
  expect(h.store.m.get("proposing_rule", "done_all_solved")?.props["state"]).toBe("in_use");

  // 2) `not_held` with `excused: false` MUST stop `done_all_solved` with `wrong_done`,
  //    AND MUST NOT reopen `sec2` on the board (R51: separate key "Open the section again").
  const oFail = await h.press({
    do: "record_outcome",
    tap: "tap-wl-fail",
    decision: decisionKey("tap-wl-done-2"),
    verdict: "not_held",
    evidence: [],
    excused: false,
    text: "Missed basic items",
  });
  expect(oFail.is).toBe("kept");
  expect(h.store.m.get("proposing_rule", "done_all_solved")?.props).toMatchObject({ state: "stopped", fault: "wrong_done" });
  expect(h.store.m.get("section_state", sec2)?.props["state"]).toBe("done");

  const board = await h.board(2);
  expect(board.rules_stopped.some((r) => r.rule === "done_all_solved" && r.fault === "wrong_done")).toBe(true);
  expect(board.proposals.some((p) => p.rule.startsWith("done_all_solved"))).toBe(false);

  // 3) `start_rule` restarts it and old cases do NOT re-stop it.
  const rev = h.revision("proposing_rule:done_all_solved");
  const restarted = await h.press({ do: "start_rule", tap: "tap-wl-restart", rule: "done_all_solved", saw: { "proposing_rule:done_all_solved": rev } });
  expect(restarted.is).toBe("kept");
  expect(h.store.m.get("proposing_rule", "done_all_solved")?.props).toMatchObject({ state: "in_use", fault: "none" });
});

test("R51 / R52 / contract R55: unknown without cause is refused (cause_missing) and quick double-press on same decision returns question naming standing outcome", async () => {
  const h = await house();
  const noCause = await h.press({
    do: "record_outcome",
    tap: "tap-wl-no-cause",
    decision: OLD_DONE,
    verdict: "unknown",
    evidence: [],
    excused: false,
  });
  expect(noCause).toMatchObject({ is: "refused", code: "cause_missing" });

  const first = await h.press({
    do: "record_outcome",
    tap: "tap-wl-held-1",
    decision: OLD_DONE,
    verdict: "held",
    evidence: [],
    excused: false,
  });
  expect(first.is).toBe("kept");
  const dueAfter = h.store.m.fn("sql_decisions_due", { today: "2027-02-01" }) as { key: string }[];
  expect(dueAfter.some((d) => d.key === OLD_DONE)).toBe(false);

  const second = await h.press({
    do: "record_outcome",
    tap: "tap-wl-held-2",
    decision: OLD_DONE,
    verdict: "not_held",
    evidence: [],
    excused: false,
  });
  expect(second.is).toBe("question");
  if (second.is === "question") {
    expect(second.now.some((n) => n.object.startsWith("outcome:"))).toBe(true);
  }
});

test("R51 / R7 / contract R55: correcting an outcome requires correction reason, keeps old outcome readable, and keeps decision out of due list", async () => {
  const h = await house();
  const first = await h.press({
    do: "record_outcome",
    tap: "tap-corr-1",
    decision: OLD_DONE,
    verdict: "held",
    evidence: [],
    excused: false,
    text: "Initial read",
  });
  expect(first.is).toBe("kept");
  const oldKey = outcomeKeyOf(h, OLD_DONE);
  expect(oldKey.length).toBeGreaterThan(0);

  const noReason = await h.press(
    {
      do: "record_outcome",
      tap: "tap-corr-no-reason",
      decision: OLD_DONE,
      verdict: "not_held",
      evidence: [],
      excused: false,
      supersedes: oldKey,
    },
    [`outcome:${oldKey}`],
  );
  expect(noReason).toMatchObject({ is: "refused", code: "correction_missing" });

  const fixed = await h.press(
    {
      do: "record_outcome",
      tap: "tap-corr-2",
      decision: OLD_DONE,
      verdict: "not_held",
      evidence: [],
      excused: false,
      supersedes: oldKey,
      correction: "new_fact",
      text: "Saw test sheet later",
    },
    [`outcome:${oldKey}`],
  );
  expect(fixed.is).toBe("kept");
  expect(h.store.m.get("outcome", oldKey)?.props["verdict"]).toBe("held");

  const due = h.store.m.fn("sql_decisions_due", { today: "2027-02-01" }) as { key: string }[];
  expect(due.some((d) => d.key === OLD_DONE)).toBe(false);
  const v = await h.view("week_list", { day: "2027-02-01" });
  expect(JSON.stringify(v.content)).toContain("not_held");
});

test("R50 / R51 / contract R68: copied decisions (d-copy-...) never appear in week_list due list, never count in decisions_due, and show copied=1 on old record day only", async () => {
  const h = await house();
  const copiedKey = decisionKey(copyTap("old-sec-1"));
  const sec = sectionStateKey(PUPILS.spica.key, "ZZ01|11|1");
  const w = h.store.write(
    {
      request_id: "seed-copied-done",
      actions: [
        {
          request_id: "1",
          action_type: "judge_section",
          parameters: {
            this: storeRef("lesson_decision", copiedKey),
            teacher: storeRef("teacher", TEACHER),
            proposal_by: "nobody",
            seen: [],
            options: ["done", "open"],
            choice: "done",
            expected: "copied from old record",
            check_on: TODAY,
            blind: false,
            on_paper_first: false,
            copied_day: "2027-01-06",
            device: "terminal",
            tapped_at: "2027-01-06T09:00:00Z",
            section_state: storeRef("section_state", sec),
            verdict: "done",
            since_on: "2027-01-06",
          },
        },
      ],
    },
    h.utc,
  );
  expect(w.ok).toBe(true);

  const due = h.store.m.fn("sql_decisions_due", { today: TODAY }) as { key: string }[];
  expect(due.some((d) => d.key === copiedKey)).toBe(false);

  const v = await h.view("week_list", { day: TODAY });
  expect(JSON.stringify(v.content)).not.toContain(copiedKey);

  const onCopyDay = h.store.m.fn("sql_week", { from_on: TODAY, until_on: TODAY }) as { key: string }[];
  expect(onCopyDay.some((r) => r.key === copiedKey)).toBe(false);
  const onOldDay = h.store.m.fn("sql_week", { from_on: "2027-01-06", until_on: "2027-01-06" }) as { key: string; copied: number }[];
  expect(onOldDay.find((r) => r.key === copiedKey)?.copied).toBe(1);
});

test("R50 / R51 / contract R33, R48 (G19): pale guess ignores ungraded sittings and <8 tries, and counts clinics made from the section", async () => {
  const h = await house();
  const prior = h.store.write(
    {
      request_id: "seed-deneb-prior",
      actions: [
        {
          request_id: "1",
          action_type: "record_sitting",
          parameters: {
            this: storeRef("sitting", "lms:950000000001"),
            student: storeRef("student", PUPILS.deneb.key),
            label: "Prior baseline",
            kind: "section",
            source: "lms",
            section: storeRef("book_unit", "ZZ01|11|1"),
            date_state: "known",
            taken_on: "2026-12-01",
            read_at: "2026-12-01T09:00:00Z",
            try_state: "first",
            items_total: 30,
            items_wrong: 3,
            wrong_unlisted: 3,
            grading: "graded",
          },
        },
      ],
    },
    h.utc,
  );
  expect(prior.ok).toBe(true);

  const sec = sectionStateKey(PUPILS.deneb.key, "ZZ01|12|2");
  const doneDec = decisionKey("tap-g19-done");
  const d = await h.press(
    {
      do: "judge_section",
      tap: "tap-g19-done",
      decided: { ...JUDGED, options: ["done", "open"], expected: "first tries right later", check_on: TODAY },
      section_state: sec,
      verdict: "done",
      on: "2026-12-20",
      with_items: [],
    },
    [`section_state:${sec}`],
  );
  expect(d.is).toBe("kept");

  // Case A: An UNGRADED sitting of 8 items with 6 wrong MUST NOT count as graded (contract R48) -> no false `not_held` guess!
  const ungradedSit = h.store.write(
    {
      request_id: "seed-deneb-ungraded",
      actions: [
        {
          request_id: "1",
          action_type: "record_sitting",
          parameters: {
            this: storeRef("sitting", "lms:950000000002"),
            student: storeRef("student", PUPILS.deneb.key),
            label: "Ungraded test after done",
            kind: "section",
            source: "lms",
            section: storeRef("book_unit", "ZZ01|12|2"),
            date_state: "known",
            taken_on: "2027-01-05",
            read_at: "2027-01-05T09:00:00Z",
            try_state: "first",
            items_total: 8,
            items_wrong: 6,
            wrong_unlisted: 5,
            grading: "ungraded",
          },
        },
        {
          request_id: "2",
          action_type: "record_answer",
          parameters: {
            this: storeRef("attempt_item", answerKey("lms:950000000002", 1)),
            student: storeRef("student", PUPILS.deneb.key),
            sitting: storeRef("sitting", "lms:950000000002"),
            item: storeRef("item", itemKey(7)),
            section: storeRef("book_unit", "ZZ01|12|2"),
            number: 1,
            label: "1",
            result: "unread",
            try_state: "first",
            help: "alone",
            grading: "ungraded",
            opened_on: "2027-01-05",
          },
        },
      ],
    },
    h.utc,
  );
  expect(ungradedSit.ok).toBe(true);
  const vBefore = await h.view("week_list", { day: TODAY });
  const rowBefore = ((vBefore.content["due"] as { key: string; guess?: string }[]) ?? []).find((x) => x.key === doneDec);
  expect(rowBefore).toBeDefined();
  expect(rowBefore?.guess).not.toBe("not_held");

  // Case B (G19): A graded CLINIC whose paper's `section` is `ZZ01|12|2` with 8 first-try items, 5 wrong -> MUST count and guess `not_held`!
  const clPress = await h.press({
    do: "choose_clinic",
    tap: "tap-g19-clinic",
    decided: { ...JUDGED, options: ["clinic"], expected: "solved next lesson", check_on: "2027-01-20" },
    student: PUPILS.deneb.key,
    kind: "similar_items",
    occasion: "book_or_lesson",
    title: "Clinic G19",
    section: "ZZ01|12|2",
    sources: [SITTINGS.deneb],
    items: [itemKey(1), itemKey(2), itemKey(3), itemKey(4), itemKey(5), itemKey(6), itemKey(8), itemKey(9)],
    types: [],
    dropped: [],
    on: "2027-01-06",
  });
  expect(clPress.is).toBe("kept");
  const clinicSit = h.store.write(
    {
      request_id: "seed-deneb-clinic-g19-sit",
      actions: [
        {
          request_id: "1",
          action_type: "record_sitting",
          parameters: {
            this: storeRef("sitting", "own:g19-clinic-sit"),
            student: storeRef("student", PUPILS.deneb.key),
            label: "Clinic G19",
            kind: "clinic",
            source: "paper",
            paper: storeRef("paper", "c-tap-g19-clinic"),
            section: storeRef("book_unit", "ZZ01|12|2"),
            date_state: "known",
            taken_on: "2027-01-08",
            read_at: "2027-01-08T09:00:00Z",
            try_state: "first",
            items_total: 8,
            items_wrong: 5,
            wrong_unlisted: 5,
            grading: "graded",
            teacher: storeRef("teacher", TEACHER),
            device: "pc",
            tapped_at: "2027-01-08T09:00:00Z",
          },
        },
      ],
    },
    h.utc,
  );
  expect(clinicSit.ok).toBe(true);

  const vAfter = await h.view("week_list", { day: TODAY });
  const rowAfter = ((vAfter.content["due"] as { key: string; guess?: string }[]) ?? []).find((x) => x.key === doneDec);
  expect(rowAfter?.guess).toBe("not_held");
});

test("R51 / R59: exam is ONE due decision with per-number actual vs expected shares, excluding left-out pupils from denominator", async () => {
  const h = await house();
  const paper = "c-wl-exam";
  await h.press(
    { do: "begin_exam", tap: "tap-wle-begin", paper, title: "Monthly Exam WL", grade: "M1", on: "2027-01-08", pupils: [PUPILS.vega.key, PUPILS.rigel.key, PUPILS.mira.key] },
    [`paper:${paper}`],
  );
  const expected = [70, 50, 80];
  const items = [itemKey(21), itemKey(22), itemKey(23)];
  for (let i = 0; i < 3; i++) {
    await h.press(
      {
        do: "set_exam_slot",
        tap: `tap-wle-s${i + 1}`,
        paper,
        number: i + 1,
        candidates: [items[i]!],
        item: items[i]!,
        meant_to_catch: `Trap ${i + 1}`,
        expected_percent: expected[i]!,
      },
      [`paper:${paper}`, `exam_slot:${paper}|${i + 1}`],
    );
  }
  const ch = await h.press(
    {
      do: "choose_exam_items",
      tap: "tap-wle-choose",
      decided: { ...JUDGED, options: ["3 items"], expected: "70/50/80", check_on: TODAY },
      paper,
      items,
    },
    [`paper:${paper}`],
  );
  expect(ch.is).toBe("kept");

  // Vega wrong on #1; Rigel wrong on #1 and #2; Mira did NOT sit it (`leave_out`).
  await h.press(
    { do: "mark_paper", tap: "tap-wle-m1", papers: [paper], student: PUPILS.vega.key, on: TODAY, items_total: 3, wrong: [{ number: 1, item: items[0]!, blank: false }] },
    [`paper:${paper}`],
  );
  await h.press(
    {
      do: "mark_paper",
      tap: "tap-wle-m2",
      papers: [paper],
      student: PUPILS.rigel.key,
      on: TODAY,
      items_total: 3,
      wrong: [
        { number: 1, item: items[0]!, blank: false },
        { number: 2, item: items[1]!, blank: false },
      ],
    },
    [`paper:${paper}`],
  );
  await h.press(
    { do: "leave_out", tap: "tap-wle-m3", what: "exam_marks", object: `${paper}|${PUPILS.mira.key}`, student: PUPILS.mira.key, on: TODAY, in_force: true },
    [`left_out:exam_marks|${paper}|${PUPILS.mira.key}`],
  );

  // `week_list` MUST show ONE due entry for the exam (not 3!), and actual shares over the 2 who sat it: #1 = 0% (0/2), #2 = 50% (1/2), #3 = 100% (2/2).
  const v = await h.view("week_list", { day: TODAY });
  const examRows = ((v.content["due"] as { key: string; kind: string; exam_rows: { number: number; expected_percent: number; real_percent: number; sat: number }[] }[]) ?? []).filter((r) => r.kind === "choose_exam_items");
  expect(examRows.length).toBe(1);
  expect(examRows[0]!.key).toBe(decisionKey("tap-wle-choose"));
  expect(examRows[0]!.exam_rows.map((r) => [r.number, r.sat, r.expected_percent, r.real_percent])).toEqual([
    [1, 2, 70, 0],
    [2, 2, 50, 50],
    [3, 2, 80, 100],
  ]);
});

test("R50 / R52 / contract R7: Seoul midnight rollover (14:59Z vs 15:01Z) assigns week day, check_on, and 'That screen back then' date by KST, never UTC slice", async () => {
  const h = await house();
  const sec1 = sectionStateKey(PUPILS.deneb.key, "ZZ01|12|2");
  const sec2 = sectionStateKey(PUPILS.spica.key, "ZZ01|11|1");

  // 14:59Z on 2027-01-11 = 23:59 KST on 2027-01-11. check_on = 2027-01-12 (tomorrow).
  h.now = Date.parse("2027-01-11T14:59:00Z");
  const r1 = await h.press(
    {
      do: "judge_section",
      tap: "tap-kst-before",
      decided: { ...JUDGED, options: ["done", "open"], expected: "tomorrow", check_on: "2027-01-12" },
      section_state: sec1,
      verdict: "done",
      on: "2027-01-11",
      with_items: [],
    },
    [`section_state:${sec1}`],
  );
  expect(r1.is).toBe("kept");

  // 15:01Z on 2027-01-11 = 00:01 KST on 2027-01-12!
  h.now = Date.parse("2027-01-11T15:01:00Z");
  const r2 = await h.press(
    {
      do: "judge_section",
      tap: "tap-kst-after",
      decided: {
        ...JUDGED,
        seen: [{ what: "section", value: "open", key: sec2, revision: h.revision(`section_state:${sec2}`), read_at: "2027-01-11T15:01:00Z" }],
        options: ["done", "open"],
        expected: "same day",
        check_on: "2027-01-12",
      },
      section_state: sec2,
      verdict: "done",
      on: "2027-01-12",
      with_items: [],
    },
    [`section_state:${sec2}`],
  );
  expect(r2.is).toBe("kept");

  // Store-level Seoul day checks:
  const due11 = h.store.m.fn("sql_decisions_due", { today: "2027-01-11" }) as { key: string }[];
  const due12 = h.store.m.fn("sql_decisions_due", { today: "2027-01-12" }) as { key: string }[];
  expect(due11.some((d) => d.key === decisionKey("tap-kst-before"))).toBe(false);
  expect(due12.some((d) => d.key === decisionKey("tap-kst-before"))).toBe(true);

  const wk11 = h.store.m.fn("sql_week", { from_on: "2027-01-11", until_on: "2027-01-11" }) as { key: string }[];
  const wk12 = h.store.m.fn("sql_week", { from_on: "2027-01-12", until_on: "2027-01-12" }) as { key: string }[];
  expect(wk11.some((d) => d.key === decisionKey("tap-kst-before"))).toBe(true);
  expect(wk11.some((d) => d.key === decisionKey("tap-kst-after"))).toBe(false);
  expect(wk12.some((d) => d.key === decisionKey("tap-kst-after"))).toBe(true);

  // Page model ("That screen back then", R52 / contract R7): MUST display 00:01 KST decision as "2027-01-12", NEVER UTC slice "2027-01-11"!
  bringWords(FACES);
  const desk = new Desk(transportOf(h, "2027-01-12"), madeUpDevice(), () => {}, () => h.now);
  desk.faces = FACES;
  await desk.open();
  const open = await desk.openJob("week_list", "class:week", { day: "2027-01-12" });
  open!.set({ inspect: decisionKey("tap-kst-after") });
  await new Promise((r) => setTimeout(r, 80));
  const m = weekListModel(open!);
  expect(m.inspected).not.toBeNull();
  expect(m.inspected!.decided_date_label).toContain("2027-01-12");
  expect(m.inspected!.seen[0]?.read_at).toBe("2027-01-12");
});

test("R50 / contract R59: present pupils appear before absent/other-part pupils, newest section first, and another teacher's due decisions never leak in", async () => {
  const h = await house();
  // Sections with 0 open items:
  // - Deneb (part 2, NOT present in part 1) on ZZ01|12|2 (position 7)
  // - Vega (part 1, present) on ZZ01|11|2 (position 4) and ZZ01|12|2 (position 7)
  const mkDone = async (tap: string, student: string, unit: string) => {
    const sec = sectionStateKey(student, unit);
    const r = await h.press(
      {
        do: "judge_section",
        tap,
        decided: { ...JUDGED, options: ["done", "open"], expected: "ok", check_on: TODAY },
        section_state: sec,
        verdict: "done",
        on: TODAY,
        with_items: [],
      },
      [`section_state:${sec}`],
    );
    expect(r.is).toBe("kept");
  };
  await mkDone("tap-ord-deneb", PUPILS.deneb.key, "ZZ01|12|2");
  await mkDone("tap-ord-vega-old", PUPILS.vega.key, "ZZ01|11|2");
  await mkDone("tap-ord-vega-new", PUPILS.vega.key, "ZZ01|12|2");

  // Seed a due decision by OTHER_TEACHER (`t-2`) on Spica.
  const otherSec = sectionStateKey(PUPILS.spica.key, "ZZ01|11|1");
  const o = h.store.write(
    {
      request_id: "seed-other-teacher-due",
      actions: [
        {
          request_id: "1",
          action_type: "judge_section",
          parameters: {
            this: storeRef("lesson_decision", "d-other-teacher-1"),
            teacher: storeRef("teacher", OTHER_TEACHER),
            proposal_by: "nobody",
            seen: [],
            options: ["done", "open"],
            choice: "done",
            expected: "other teacher",
            check_on: TODAY,
            blind: false,
            on_paper_first: false,
            device: "pc",
            tapped_at: h.utc,
            section_state: storeRef("section_state", otherSec),
            verdict: "done",
            since_on: TODAY,
          },
        },
      ],
    },
    h.utc,
  );
  expect(o.ok).toBe(true);

  // `board.decisions_due` (via `sql_due_count`) counts ONLY teacher t-1's decisions; `week_list` MUST match and NEVER leak t-2's decision!
  const v = await h.view("week_list", { day: TODAY, present: [PUPILS.vega.key] });
  const dueKeys = ((v.content["due"] as { key: string; student: string }[]) ?? []).map((r) => r.key);
  expect(dueKeys).not.toContain("d-other-teacher-1");
  const idxVegaNew = dueKeys.indexOf(decisionKey("tap-ord-vega-new"));
  const idxVegaOld = dueKeys.indexOf(decisionKey("tap-ord-vega-old"));
  const idxDeneb = dueKeys.indexOf(decisionKey("tap-ord-deneb"));
  expect(idxVegaNew).toBeGreaterThanOrEqual(0);
  expect(idxVegaOld).toBeGreaterThan(idxVegaNew);
  expect(idxDeneb).toBeGreaterThan(idxVegaOld);
});

test("R52 / contract R47: two real blind disagreements are counted and stop no rule (typo-corrected blind check excluded), and 'That screen back then' preserves seen/options/proposal", async () => {
  const h = await house();
  const rHw = await h.press({
    do: "set_homework",
    tap: "tap-hw-mira",
    decided: { ...JUDGED, options: ["hw"], expected: "all done", check_on: TODAY },
    student: PUPILS.mira.key,
    given_on: "2027-01-06",
    due_on: TODAY,
    text: "- 2027-01-11까지\n- Step 1",
    units: ["ZZ01|12|1"],
    item_count: 5,
    free_days: 3,
  });
  expect(rHw.is).toBe("kept");

  // 1) Blind check #1 on Altair: disagrees with `all_done_a`, THEN corrected as typo to agree -> MUST NOT count as blind failure!
  const c1 = await h.press(
    {
      do: "check_homework",
      tap: "tap-bl-1",
      homework: HOMEWORK.altair,
      all_done: false,
      not_done: ["part 1"],
      done_percent: 50,
      grade: "2",
      rule: "all_done_a@1",
      proposed: { all_done: true, grade: "4" },
      blind: true,
    },
    [`homework:${HOMEWORK.altair}`],
  );
  expect(c1.is).toBe("kept");
  const c1Fix = await h.press(
    {
      do: "check_homework",
      tap: "tap-bl-1-fix",
      homework: HOMEWORK.altair,
      all_done: true,
      not_done: [],
      done_percent: 100,
      grade: "4",
      rule: "all_done_a@1",
      proposed: { all_done: true, grade: "4" },
      blind: true,
      correction: "typo",
    },
    [`homework:${HOMEWORK.altair}`],
  );
  expect(c1Fix.is).toBe("kept");
  expect(h.store.m.get("proposing_rule", "all_done_a")?.props["state"]).toBe("in_use");

  // 2) Blind check #2 on Vega: genuine disagreement #1 -> still `in_use`.
  const c2 = await h.press(
    {
      do: "check_homework",
      tap: "tap-bl-2",
      homework: HOMEWORK.vega,
      all_done: false,
      not_done: ["step 2"],
      done_percent: 50,
      grade: "2",
      rule: "all_done_a@1",
      proposed: { all_done: true, grade: "4" },
      blind: true,
    },
    [`homework:${HOMEWORK.vega}`],
  );
  expect(c2.is).toBe("kept");
  expect(h.store.m.get("proposing_rule", "all_done_a")?.props["state"]).toBe("in_use");

  // 3) Blind check #3 on Mira: genuine disagreement #2. He chose otherwise, and that alone stops nothing.
  const c3 = await h.press(
    {
      do: "check_homework",
      tap: "tap-bl-3",
      homework: "h-tap-hw-mira",
      all_done: false,
      not_done: ["step 1"],
      done_percent: 25,
      grade: "1",
      rule: "all_done_a@1",
      proposed: { all_done: true, grade: "4" },
      blind: true,
    },
    ["homework:h-tap-hw-mira"],
  );
  expect(c3.is).toBe("kept");
  expect((await h.board(1)).rules_stopped).toEqual([]);
  expect(h.store.m.get("proposing_rule", "all_done_a")?.props["state"]).toBe("in_use");
  // Two of three: the check that was corrected as a typo counts as what it was corrected to.
  expect((h.store.m.fn("sql_rules", {}) as { key: string }[]).find((r) => r.key === "all_done_a")).toMatchObject({ cases: 3, blind: 3, blind_differ: 2 });

  // "That screen back then" (`inspect`) shows kept `seen`, `options`, and `proposal`!
  const sec = sectionStateKey(PUPILS.deneb.key, "ZZ01|12|2");
  await h.press(
    {
      do: "judge_section",
      tap: "tap-seen-back",
      decided: {
        proposal_by: "code",
        proposal: "done",
        proposal_version: "done_all_solved@1",
        rule: "done_all_solved",
        proposed: { verdict: "done" },
        seen: [{ what: "items_open", value: "0 open", key: sec, revision: h.revision(`section_state:${sec}`), read_at: h.utc }],
        options: ["done", "open", "assumed"],
        blind: false,
        on_paper_first: false,
        expected: "stays solid",
        check_on: TODAY,
      },
      section_state: sec,
      verdict: "done",
      on: TODAY,
      with_items: [],
    },
    [`section_state:${sec}`],
  );
  const inspected = await h.view("week_list", { day: TODAY }, { inspect: decisionKey("tap-seen-back") });
  const dump = JSON.stringify({ view: inspected.view, beside: inspected.beside, content: inspected.content });
  expect(dump).toContain("0 open");
  expect(dump).toContain("assumed");
});

test("R51 / contract R67: Korean outcome text enforces 1800-byte UTF-8 limit, and unchecked homework / unmarked clinic are NOT falsely guessed as 0% or not_held", async () => {
  const h = await house();
  const exact = await h.press({
    do: "record_outcome",
    tap: "tap-ko-1800",
    decision: OLD_DONE,
    verdict: "held",
    evidence: [],
    excused: false,
    text: "가".repeat(600),
  });
  expect(exact.is).toBe("kept");

  expect(
    pressSchema.safeParse({
      do: "record_outcome",
      tap: "tap-ko-1803",
      at: h.utc,
      device: "pc",
      saw: {},
      decision: OLD_DONE,
      verdict: "held",
      evidence: [],
      excused: false,
      text: "가".repeat(601),
    }).success,
  ).toBe(false);

  await h.press({
    do: "choose_clinic",
    tap: "tap-unmarked-clinic",
    decided: { ...JUDGED, options: ["clinic"], expected: "solves wrong", check_on: TODAY },
    student: PUPILS.mira.key,
    kind: "similar_items",
    occasion: "weak_concept",
    title: "Unmarked clinic",
    sources: [SITTINGS.mira_mid],
    items: [itemKey(11), itemKey(12)],
    types: [],
    dropped: [],
    on: TODAY,
  });

  const v = await h.view("week_list", { day: TODAY });
  const due = (v.content["due"] as { key: string; guess?: string; actual?: string }[]) ?? [];
  const hwRow = due.find((r) => r.key === "d-invented-hw-altair");
  const clRow = due.find((r) => r.key === decisionKey("tap-unmarked-clinic"));
  expect(hwRow).toBeDefined();
  expect(clRow).toBeDefined();
  expect(hwRow?.guess).not.toBe("not_held");
  expect(clRow?.guess).not.toBe("not_held");
});

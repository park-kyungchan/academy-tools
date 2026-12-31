import { expect, test } from "bun:test";
import { answerKey, recordKey, storeRef as ref } from "../keys.ts";
import { NEXT_LESSON, OLD_DONE, PUPILS, SEED_TIME, SITTINGS, TEACHER, TODAY } from "../invented/class.ts";
import { memoryStore } from "../schema/try/rules.ts";
import type { StoreAction } from "../effect/store.ts";

const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: SEED_TIME } as const;
const core = (key: string) => ({
  this: ref("lesson_decision", key),
  ...WHO,
  proposal_by: "nobody",
  seen: [] as unknown[],
  options: ["done", "open"],
  choice: "done",
  blind: false,
  on_paper_first: false,
});
const check = { expected: "right later", check_on: "2027-02-22" } as const;
const act = (action_type: string, parameters: Record<string, unknown>): StoreAction => ({ action_type, parameters });
const onPaper = {
  student: ref("student", PUPILS.vega.key),
  label: "Repair test",
  kind: "daily_test",
  source: "paper",
  date_state: "known",
  taken_on: TODAY,
  read_at: SEED_TIME,
  try_state: "first",
  items_total: 10,
  items_wrong: 1,
  ...WHO,
};

function runner() {
  const store = memoryStore();
  let n = 0;
  const sendAt = (now: string, ...actions: StoreAction[]) =>
    store.batch(
      { request_id: `repair-${++n}`, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) },
      now,
    );
  const send = (...actions: StoreAction[]) => sendAt(SEED_TIME, ...actions);
  const code = (...actions: StoreAction[]): string => {
    const r = send(...actions);
    return r.ok ? "kept" : (r.failed[0] ?? r.code);
  };
  return { store, send, sendAt, code };
}

test("R48 judge_item refuses done and done_no_working on an unread answer after checked_on_paper", () => {
  const { store, code } = runner();
  const ans = ref("attempt_item", answerKey(SITTINGS.rigel, 7));
  expect(
    code(
      act("judge_item", {
        ...core("d-r48-cop"),
        ...check,
        attempt_item: ans,
        verdict: "checked_on_paper",
        solved_again: false,
      }),
    ),
  ).toBe("kept");
  expect(store.get("attempt_item", answerKey(SITTINGS.rigel, 7))?.props).toMatchObject({
    result: "unread",
    grading: "graded",
  });
  for (const verdict of ["done", "done_no_working"] as const) {
    expect(
      code(
        act("judge_item", {
          ...core(`d-r48-${verdict}`),
          ...check,
          attempt_item: ans,
          verdict,
          solved_again: true,
          supersedes: ref("lesson_decision", "d-r48-cop"),
          correction: "changed_mind",
        }),
      ),
    ).toBe("answer_unmarked");
  }
});

test("R68 mark_new_answer takes no grading parameter and always writes a graded answer", () => {
  const { store, code } = runner();
  const base = {
    this: ref("attempt_item", answerKey(SITTINGS.altair, 9)),
    student: ref("student", PUPILS.altair.key),
    sitting: ref("sitting", SITTINGS.altair),
    number: 9,
    label: "9",
    result: "wrong",
    was: "right",
    try_state: "first",
    help: "alone",
    opened_on: TODAY,
    mark: ref("answer_mark", "m-r68.1"),
    correction: "typo",
    ...WHO,
  };
  expect(code(act("mark_new_answer", { ...base, grading: "ungraded" }))).toBe("invalid_parameter");
  expect(code(act("mark_new_answer", base))).toBe("kept");
  expect(store.get("attempt_item", answerKey(SITTINGS.altair, 9))?.props["grading"]).toBe("graded");
});

test("R8 R57 open_section takes no decision parameter", () => {
  const { code } = runner();
  expect(
    code(
      act("open_section", {
        this: ref("section_state", "s-r8-no-dec"),
        student: ref("student", PUPILS.rigel.key),
        section: ref("book_unit", "ZZ01|21|2"),
        since_on: TODAY,
        decision: ref("lesson_decision", OLD_DONE),
      }),
    ),
  ).toBe("invalid_parameter");
});

test("R54 sql_decisions_told reads only the newest confirmed save of each record", () => {
  const { store, sendAt, code } = runner();
  const digest = "a".repeat(64);
  const rec = recordKey(PUPILS.vega.key, NEXT_LESSON);
  const gate = ref("effect_gate", "daily_record");
  const next = (key: string, supersedes?: string) =>
    act("choose_next", {
      ...core(key),
      ...check,
      student_book: ref("student_book", `${PUPILS.vega.key}|ZZ01`),
      unit: ref("book_unit", "ZZ01|21"),
      for_on: NEXT_LESSON,
      ...(supersedes ? { supersedes: ref("lesson_decision", supersedes), correction: "changed_mind" } : {}),
    });
  const save = (tag: string, decisionKey: string): StoreAction[] => {
    const effect = ref("effect", `e-${tag}`);
    return [
      act("approve_text", {
        ...core(`d-${tag}`),
        kind: "daily_record",
        job: "daily_record",
        subject: PUPILS.vega.key,
        student: ref("student", PUPILS.vega.key),
        day: NEXT_LESSON,
        recipient: "lms:record",
        digest,
        base: "",
        content: "{}",
        uses: [{ type: "lesson_decision", key: decisionKey, revision: "" }],
        text: ref("text_version", `x-${tag}`),
        effect,
        decisions: [],
        sittings: [],
      }),
      act("take_turn", { effect }),
      act("begin_effect", { effect, digest, base: "", plan_dir: "/invented/plan" }),
      act("confirm_effect", { effect, readback: "{}" }),
    ];
  };

  expect(
    code(
      act("name_first", { this: gate, kind: "daily_record", subject: "class:first", teacher: WHO.teacher }),
      act("approve_text", {
        ...core("d-first"),
        kind: "daily_record",
        job: "daily_record",
        subject: "class:first",
        day: "2026-12-30",
        recipient: "lms:record",
        digest,
        base: "",
        content: "{}",
        uses: [],
        text: ref("text_version", "x-first"),
        effect: ref("effect", "e-first"),
        decisions: [],
        sittings: [],
      }),
      act("take_turn", { effect: ref("effect", "e-first") }),
      act("begin_effect", { effect: ref("effect", "e-first"), digest, base: "", plan_dir: "/invented/plan" }),
      act("confirm_effect", { effect: ref("effect", "e-first"), readback: "{}" }),
      act("open_kind", { this: gate }),
      next("d-told-1"),
      next("d-told-2"),
    ),
  ).toBe("kept");

  const r1 = sendAt("2027-01-11T09:00:00Z", ...save("r1", "d-told-1"));
  expect(r1.ok).toBe(true);
  expect(code(next("d-told-1b", "d-told-1"))).toBe("kept");
  // Save the record anew with only d-told-2 (removing superseded d-told-1).
  const r2 = sendAt("2027-01-11T09:05:00Z", ...save("r2", "d-told-2"));
  expect(r2.ok).toBe(true);

  const told = store.fn("sql_decisions_told", { records: [rec] }) as { record: string; key: string; live: number }[];
  expect(told.map((r) => [r.key, r.live])).toEqual([["d-told-2", 1]]);
});

test("R48 after checked_on_paper is taken back, every grading query treats the sitting as ungraded and waived marks nothing", () => {
  const { store, code } = runner();
  const s = "own:r48-takeback";
  const ws = ref("sitting", s);
  const paper = ref("paper", "c-r48-paper");
  const sec = ref("book_unit", "ZZ01|11|1");
  const vega = ref("student", PUPILS.vega.key);
  const ans2 = ref("attempt_item", answerKey(s, 2));
  const word = (key: string, verdict: string, supersedes?: string) =>
    act("judge_item", {
      ...core(key),
      ...check,
      attempt_item: ans2,
      verdict,
      solved_again: false,
      ...(supersedes ? { supersedes: ref("lesson_decision", supersedes), correction: "changed_mind" } : {}),
    });

  expect(
    code(
      act("register_paper", {
        this: paper,
        title: "Daily",
        student: vega,
        section: sec,
        level: "basic",
        lms_paper_no: "940000000099",
        made_on: TODAY,
        ...WHO,
      }),
      act("record_sitting", {
        this: ws,
        ...onPaper,
        paper,
        section: sec,
        grading: "ungraded",
      }),
      act("record_answer", {
        this: ref("attempt_item", answerKey(s, 1)),
        student: vega,
        sitting: ws,
        section: sec,
        number: 1,
        label: "1",
        result: "wrong",
        try_state: "first",
        help: "alone",
        grading: "graded",
        opened_on: TODAY,
      }),
      act("record_answer", {
        this: ans2,
        student: vega,
        sitting: ws,
        section: sec,
        number: 2,
        label: "2",
        result: "unread",
        try_state: "first",
        help: "alone",
        grading: "ungraded",
        opened_on: TODAY,
      }),
      word("d-r48-1", "checked_on_paper"),
      act("mark_sitting", { this: ws, items_wrong: 1 }),
    ),
  ).toBe("kept");

  const snap = () => ({
    ungraded_sitting: store.fn("sql_ungraded_sittings", { list: [ws] }) as number,
    ungraded_in_section: store.fn("sql_ungraded_in_section", { student: vega, section: sec }) as number,
    graded_of_paper: store.fn("sql_graded_of_paper", { paper }) as number,
    first_tries: store.fn("sql_first_tries", { student: PUPILS.vega.key, since: TODAY }) as { items: number; wrong: number }[],
    first_tries_by_unit: store.fn("sql_first_tries_by_unit", { students: [PUPILS.vega.key], since: TODAY }) as { student: string; unit: string; items: number; wrong: number }[],
    tries_after_done: store.fn("sql_tries_after_done", { student: PUPILS.vega.key }) as { section: string; decision: string; done_on: string; items: number; wrong: number }[],
    by_number: (store.fn("sql_sittings_by_number", { student: PUPILS.vega.key, lms_paper_no: "940000000099" }) as { key: string; grading: string }[]).map((r) => [r.key, r.grading]),
  });

  expect(snap()).toEqual({
    ungraded_sitting: 0,
    ungraded_in_section: 0,
    graded_of_paper: 1,
    first_tries: [{ items: 10, wrong: 1 }],
    first_tries_by_unit: [{ student: PUPILS.vega.key, unit: "ZZ01|11", items: 10, wrong: 1 }],
    tries_after_done: [{ section: "ZZ01|11|1", decision: "d-invented-done-1", done_on: "2026-12-21", items: 18, wrong: 6 }],
    by_number: [[s, "graded"]],
  });

  let prev = "d-r48-1";
  for (const verdict of ["open", "assumed", "waived"] as const) {
    const nextKey = `d-r48-${verdict}`;
    expect(code(word(nextKey, verdict, prev))).toBe("kept");
    prev = nextKey;
    expect(store.get("sitting", s)?.props["grading"]).toBe("graded");
    expect(store.get("attempt_item", answerKey(s, 2))?.props["grading"]).toBe("ungraded");
    expect(snap()).toEqual({
      ungraded_sitting: 1,
      ungraded_in_section: 1,
      graded_of_paper: 0,
      first_tries: [{ items: 0, wrong: 0 }],
      first_tries_by_unit: [],
      tries_after_done: [{ section: "ZZ01|11|1", decision: "d-invented-done-1", done_on: "2026-12-21", items: 8, wrong: 5 }],
      by_number: [[s, "ungraded"]],
    });
  }
});

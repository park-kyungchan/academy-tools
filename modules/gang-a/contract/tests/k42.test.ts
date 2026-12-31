/**
 * K42 contract tests:
 * 1. Pressed homework grade reaches sql_homework_past and decides weakness alone when present (0..5; 4 = A).
 * 2. Reopened sections (state open after an earlier non-typo done/done_no_working/checked_on_paper verdict, old records included)
 *    are returned by sql_section_states, collected before cutting the book, proposed after undone (at most 2, newest unit first)
 *    with reason hw_reopened when leading, and skipped if given again after reopening and not torn.
 * 3. facts carries last_day (deciding homework given_on, "" when none) and last_grade (code or "").
 * Invented pupils only.
 */
import { describe, expect, test } from "bun:test";
import { PUPILS, SEED_TIME, TEACHER } from "../invented/class.ts";
import { COPIED_DECISION, sectionStateKey, storeRef as ref } from "../keys.ts";
import { homeworkInputFrom, homeworkSteps, type HomeworkBookSection, type HomeworkInput, type PastHomework } from "../rules/propose.ts";
import { memoryStore } from "../schema/try/rules.ts";

const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: SEED_TIME } as const;
const dec = (key: string, more: Record<string, unknown> = {}) => ({
  this: ref("lesson_decision", key),
  proposal_by: "nobody",
  seen: [],
  options: ["ok"],
  choice: "ok",
  expected: "ok",
  check_on: "2027-01-20",
  blind: false,
  on_paper_first: false,
  ...WHO,
  ...more,
});

const BOOK_ROWS = [
  { key: "ZZ01|10", parent: "", level: "large", title: "Whole numbers", position: 1 },
  { key: "ZZ01|11", parent: "ZZ01|10", level: "small", title: "Prime factors", position: 2 },
  { key: "ZZ01|11|1", parent: "ZZ01|11", level: "section", title: "Step 1", position: 3 },
  { key: "ZZ01|11|2", parent: "ZZ01|11", level: "section", title: "Step 2", position: 4 },
  { key: "ZZ01|12", parent: "ZZ01|10", level: "small", title: "Common divisors", position: 5 },
  { key: "ZZ01|12|1", parent: "ZZ01|12", level: "section", title: "Step 1", position: 6 },
  { key: "ZZ01|12|2", parent: "ZZ01|12", level: "section", title: "Step 2", position: 7 },
  { key: "ZZ01|20", parent: "", level: "large", title: "Integers", position: 8 },
  { key: "ZZ01|21", parent: "ZZ01|20", level: "small", title: "Signed numbers", position: 9 },
  { key: "ZZ01|21|1", parent: "ZZ01|21", level: "section", title: "Step 1", position: 10 },
  { key: "ZZ01|21|2", parent: "ZZ01|21", level: "section", title: "Step 2", position: 11 },
];

const BOOK_SECTIONS: HomeworkBookSection[] = [
  { unit: "ZZ01|11|1", small: "ZZ01|11", chapter: "ZZ01|10", test: false, items: 6, state: "" },
  { unit: "ZZ01|11|2", small: "ZZ01|11", chapter: "ZZ01|10", test: false, items: 6, state: "" },
  { unit: "ZZ01|12|1", small: "ZZ01|12", chapter: "ZZ01|10", test: false, items: 6, state: "" },
  { unit: "ZZ01|12|2", small: "ZZ01|12", chapter: "ZZ01|10", test: false, items: 6, state: "" },
  { unit: "ZZ01|21|1", small: "ZZ01|21", chapter: "ZZ01|20", test: false, items: 6, state: "" },
  { unit: "ZZ01|21|2", small: "ZZ01|21", chapter: "ZZ01|20", test: false, items: 6, state: "" },
];

const bookWithMore: HomeworkBookSection[] = [
  ...BOOK_SECTIONS,
  { unit: "ZZ01|22|1", small: "ZZ01|22", chapter: "ZZ01|20", test: false, items: 6, state: "" },
  { unit: "ZZ01|22|2", small: "ZZ01|22", chapter: "ZZ01|20", test: false, items: 6, state: "" },
];

function giveAndCheck(
  s: ReturnType<typeof memoryStore>,
  id: string,
  pupil: string,
  givenOn: string,
  dueOn: string,
  units: string[],
  check: { done_percent: number; grade?: string; not_done?: string[] },
): void {
  expect(s.batch({
    request_id: `k42-hw-${id}`,
    actions: [
      {
        request_id: "1",
        action_type: "set_homework",
        parameters: {
          ...dec(`d-k42-${id}`, { tapped_at: `${givenOn}T00:00:00Z` }),
          homework: ref("homework", id),
          student: ref("student", pupil),
          given_on: givenOn,
          due_on: dueOn,
          text: `- ${dueOn}까지\n- Work ${id}`,
          units: units.map((u) => ref("book_unit", u)),
          item_count: 6,
          free_days: 2,
        },
      },
      {
        request_id: "2",
        action_type: "check_homework",
        parameters: {
          this: ref("homework", id),
          check: ref("homework_check", `q-k42-${id}`),
          state: "checked",
          done_percent: check.done_percent,
          not_done: check.not_done ?? [],
          ...(check.grade === undefined ? {} : { grade: check.grade }),
          blind: false,
          ...WHO,
          tapped_at: `${dueOn}T09:00:00Z`,
        },
      },
    ],
  }, SEED_TIME).ok).toBe(true);
}

describe("K42.1 pressed grade decides weakness and travels through sql_homework_past", () => {
  test("sql_homework_past returns grade of check, empty when none", () => {
    const s = memoryStore();
    const rigel = PUPILS.rigel.key;
    giveAndCheck(s, "h-k42-c", rigel, "2027-01-04", "2027-01-06", ["ZZ01|11"], { done_percent: 100, grade: "1" });
    giveAndCheck(s, "h-k42-none", rigel, "2027-01-07", "2027-01-09", ["ZZ01|12"], { done_percent: 60 });

    const past = s.fn("sql_homework_past", { student: rigel }) as PastHomework[];
    expect(past.find((h) => h.key === "h-k42-c")?.grade).toBe("1");
    expect(past.find((h) => h.key === "h-k42-none")?.grade).toBe("");
  });

  test("pressed C and pressed A with nothing torn give different amounts", () => {
    const sC = memoryStore();
    const sA = memoryStore();
    const mira = PUPILS.mira.key;
    const addSmall13 = (s: ReturnType<typeof memoryStore>) => expect(s.batch({
      request_id: "k42-add-13",
      actions: [
        { request_id: "1", action_type: "record_unit", parameters: { this: ref("book_unit", "ZZ01|13"), edition: ref("book_edition", "ZZ01"), parent: ref("book_unit", "ZZ01|10"), level: "small", title: "Common multiples", position: 8 } },
        { request_id: "2", action_type: "record_unit", parameters: { this: ref("book_unit", "ZZ01|13|1"), edition: ref("book_edition", "ZZ01"), parent: ref("book_unit", "ZZ01|13"), level: "section", title: "Step 1", position: 9 } },
      ],
    }, SEED_TIME).ok).toBe(true);
    addSmall13(sC);
    addSmall13(sA);
    giveAndCheck(sC, "h-k42-pc", mira, "2027-01-04", "2027-01-06", ["ZZ01|11"], { done_percent: 100, grade: "1" });
    giveAndCheck(sA, "h-k42-pa", mira, "2027-01-04", "2027-01-06", ["ZZ01|11"], { done_percent: 100, grade: "4" });

    const propFrom = (s: ReturnType<typeof memoryStore>) => {
      const book = s.fn("sql_book", { edition: "ZZ01" }) as { key: string; parent: string; level: string; title: string; position: number }[];
      const sections = s.fn("sql_section_states", { student: mira, edition: "ZZ01" }) as { section: string; parent: string; state: string; items: string; since_on: string; reopened: number }[];
      const past = s.fn("sql_homework_past", { student: mira }) as PastHomework[];
      const input = homeworkInputFrom({ book, sections, at: "ZZ01|12", past, today: "2027-01-06", due: "2027-01-10" })!;
      return homeworkSteps(input)!;
    };

    const cProp = propFrom(sC);
    const aProp = propFrom(sA);
    expect(cProp.units).toEqual(["ZZ01|12"]);
    expect(cProp.reason).toBe("hw_less_after_undone");
    expect(cProp.facts).toMatchObject({ small_units: 1, last_day: "2027-01-04", last_grade: "1" });
    expect(aProp.units).toEqual(["ZZ01|12", "ZZ01|13"]);
    expect(aProp.reason).toBe("hw_next_units");
    expect(aProp.facts).toMatchObject({ small_units: 2, last_day: "2027-01-04", last_grade: "4" });
  });

  test("same grade pressed and read from a record gives the same proposal", () => {
    const base: HomeworkInput = { book: bookWithMore, at: "ZZ01|12", past: [], days: 4, left_out: [] };
    for (const grade of ["1", "3", "4", "5"]) {
      const pressed = homeworkSteps({
        ...base,
        past: [{ units: ["ZZ01|11"], done_percent: 100, not_done: [], reason: "", grade, given_on: "2027-01-04" }],
      })!;
      const fromRecord = homeworkSteps({
        ...base,
        past: [{ units: ["ZZ01|11"], done_percent: null, not_done: [], reason: "", grade, given_on: "2027-01-04" }],
      })!;
      expect(pressed.units).toEqual(fromRecord.units);
      expect(pressed.reason).toEqual(fromRecord.reason);
      expect(pressed.facts.small_units).toEqual(fromRecord.facts.small_units);
      expect(pressed.facts.last_day).toBe("2027-01-04");
      expect(pressed.facts.last_grade).toBe(grade);
    }
  });

  test("A with 60 percent done is not weak, and what was torn still comes first", () => {
    const prop = homeworkSteps({
      book: bookWithMore,
      at: "ZZ01|12",
      past: [{ units: ["ZZ01|11|1", "ZZ01|11|2"], done_percent: 60, not_done: ["ZZ01|11|2"], reason: "", grade: "4", given_on: "2027-01-04" }],
      days: 4,
      left_out: [],
    })!;
    expect(prop.units).toEqual(["ZZ01|11|2", "ZZ01|12"]);
    expect(prop.reason).toBe("hw_undone");
    expect(prop.facts).toMatchObject({ small_units: 2, last_done_percent: 60, last_day: "2027-01-04", last_grade: "4" });
  });

  test("no grade and 60 percent done is weak", () => {
    const prop = homeworkSteps({
      book: bookWithMore,
      at: "ZZ01|12",
      past: [{ units: ["ZZ01|11"], done_percent: 60, not_done: [], reason: "", given_on: "2027-01-04" }],
      days: 4,
      left_out: [],
    })!;
    expect(prop.units).toEqual(["ZZ01|12"]);
    expect(prop.reason).toBe("hw_less_after_undone");
    expect(prop.facts).toMatchObject({ small_units: 1, last_done_percent: 60, last_day: "2027-01-04", last_grade: "" });
  });
});

describe("K42.2 reopened sections are tracked and proposed ahead of new units", () => {
  function openSection(s: ReturnType<typeof memoryStore>, pupil: string, sec: string, sinceOn = "2026-12-01"): void {
    const sk = sectionStateKey(pupil, sec);
    expect(s.batch({
      request_id: `k42-open-${pupil}-${sec}`,
      actions: [{ request_id: "1", action_type: "open_section", parameters: { this: ref("section_state", sk), student: ref("student", pupil), section: ref("book_unit", sec), since_on: sinceOn } }],
    }, SEED_TIME).ok).toBe(true);
  }
  function judge(
    s: ReturnType<typeof memoryStore>,
    pupil: string,
    sec: string,
    decId: string,
    verdict: string,
    sinceOn: string,
    more: Record<string, unknown> = {},
  ): void {
    const sk = sectionStateKey(pupil, sec);
    expect(s.batch({
      request_id: `k42-j-${decId}`,
      actions: [{
        request_id: "1",
        action_type: "judge_section",
        parameters: {
          ...dec(decId, { choice: verdict, ...more }),
          section_state: ref("section_state", sk),
          verdict,
          since_on: sinceOn,
        },
      }],
    }, SEED_TIME).ok).toBe(true);
  }

  test("sql_section_states marks reopened 1 for non-typo reopens (including copied verdict), 0 for simply open or typo", () => {
    const s = memoryStore();
    const deneb = PUPILS.deneb.key;

    // done -> open (new_fact) => reopened 1
    openSection(s, deneb, "ZZ01|11|1");
    judge(s, deneb, "ZZ01|11|1", "d-k42-r1a", "done", "2026-12-05");
    judge(s, deneb, "ZZ01|11|1", "d-k42-r1b", "open", "2027-01-05", { supersedes: ref("lesson_decision", "d-k42-r1a"), correction: "new_fact" });

    // done_no_working -> open (changed_mind) => reopened 1
    openSection(s, deneb, "ZZ01|11|2");
    judge(s, deneb, "ZZ01|11|2", "d-k42-r2a", "done_no_working", "2026-12-05");
    judge(s, deneb, "ZZ01|11|2", "d-k42-r2b", "open", "2027-01-05", { supersedes: ref("lesson_decision", "d-k42-r2a"), correction: "changed_mind" });

    // checked_on_paper from an old record -> open (new_fact) => reopened 1
    openSection(s, deneb, "ZZ01|12|1");
    judge(s, deneb, "ZZ01|12|1", `${COPIED_DECISION}k42`, "checked_on_paper", "2026-12-05", { copied_day: "2026-12-05", device: "terminal" });
    judge(s, deneb, "ZZ01|12|1", "d-k42-r3b", "open", "2027-01-05", { supersedes: ref("lesson_decision", `${COPIED_DECISION}k42`), correction: "new_fact" });

    // done -> open (typo) => NOT reopened (deneb's ZZ01|12|2 is already open in seed data).
    judge(s, deneb, "ZZ01|12|2", "d-k42-r4a", "done", "2026-12-05");
    judge(s, deneb, "ZZ01|12|2", "d-k42-r4b", "open", "2027-01-05", { supersedes: ref("lesson_decision", "d-k42-r4a"), correction: "typo" });

    // simply open => NOT reopened
    openSection(s, deneb, "ZZ01|21|1");

    const rows = s.fn("sql_section_states", { student: deneb, edition: "ZZ01" }) as { section: string; reopened: number }[];
    const bySec = new Map(rows.map((r) => [r.section, r.reopened]));
    expect(bySec.get("ZZ01|11|1")).toBe(1);
    expect(bySec.get("ZZ01|11|2")).toBe(1);
    expect(bySec.get("ZZ01|12|1")).toBe(1);
    expect(bySec.get("ZZ01|12|2")).toBe(0);
    expect(bySec.get("ZZ01|21|1")).toBe(0);
    expect(bySec.get("ZZ01|21|2")).toBe(0);
  });

  test("one reopened section in the present chapter and one in an earlier chapter are proposed first, newest unit first", () => {
    const sections = [
      { section: "ZZ01|11|1", parent: "ZZ01|11", state: "open", items: "6", since_on: "2027-01-05", reopened: 1 },
      { section: "ZZ01|11|2", parent: "ZZ01|11", state: "done", items: "6", since_on: "2026-12-10", reopened: 0 },
      { section: "ZZ01|12|1", parent: "ZZ01|12", state: "done", items: "6", since_on: "2026-12-12", reopened: 0 },
      { section: "ZZ01|12|2", parent: "ZZ01|12", state: "done", items: "6", since_on: "2026-12-14", reopened: 0 },
      { section: "ZZ01|21|1", parent: "ZZ01|21", state: "open", items: "6", since_on: "2027-01-06", reopened: 1 },
      { section: "ZZ01|21|2", parent: "ZZ01|21", state: "done", items: "6", since_on: "2027-01-02", reopened: 0 },
    ];
    const input = homeworkInputFrom({ book: BOOK_ROWS, sections, at: "ZZ01|21", past: [], today: "2027-01-07", due: "2027-01-11" })!;
    expect(input.reopened).toEqual(["ZZ01|21|1", "ZZ01|11|1"]);

    const prop = homeworkSteps(input)!;
    expect(prop.units).toEqual(["ZZ01|21|1", "ZZ01|11|1"]);
    expect(prop.reason).toBe("hw_reopened");
    expect(prop.facts).toMatchObject({ days: 4, small_units: 2, last_day: "", last_grade: "" });
  });

  test("undone and reopened together propose undone first, then reopened, reason hw_undone", () => {
    const sections = [
      { section: "ZZ01|11|1", parent: "ZZ01|11", state: "open", items: "6", since_on: "2027-01-05", reopened: 1 },
      { section: "ZZ01|11|2", parent: "ZZ01|11", state: "done", items: "6", since_on: "2026-12-10", reopened: 0 },
      { section: "ZZ01|12|1", parent: "ZZ01|12", state: "done", items: "6", since_on: "2026-12-12", reopened: 0 },
      { section: "ZZ01|12|2", parent: "ZZ01|12", state: "done", items: "6", since_on: "2026-12-14", reopened: 0 },
      { section: "ZZ01|21|1", parent: "ZZ01|21", state: "open", items: "6", since_on: "2027-01-06", reopened: 0 },
      { section: "ZZ01|21|2", parent: "ZZ01|21", state: "", items: "6", since_on: "", reopened: 0 },
    ];
    const past: PastHomework[] = [{
      key: "h-u",
      given_on: "2027-01-04",
      due_on: "2027-01-06",
      item_count: 6,
      free_days: 2,
      done_percent: 80,
      copied: 0,
      units: JSON.stringify(["ZZ01|21|1"]),
      not_done: JSON.stringify(["ZZ01|21|1"]),
      grade: "4",
    }];
    const input = homeworkInputFrom({ book: BOOK_ROWS, sections, at: "ZZ01|21", past, today: "2027-01-07", due: "2027-01-11" })!;
    const prop = homeworkSteps(input)!;
    expect(prop.units).toEqual(["ZZ01|21|1", "ZZ01|11|1"]);
    expect(prop.reason).toBe("hw_undone");
    expect(prop.facts).toMatchObject({ last_day: "2027-01-04", last_grade: "4" });
  });

  test("reopened section given again after reopening and come back well is not proposed again; torn, excused or before-reopening stays", () => {
    const sections = [
      { section: "ZZ01|11|1", parent: "ZZ01|11", state: "open", items: "6", since_on: "2027-01-05", reopened: 1 },
      { section: "ZZ01|11|2", parent: "ZZ01|11", state: "done", items: "6", since_on: "2026-12-10", reopened: 0 },
      { section: "ZZ01|21|1", parent: "ZZ01|21", state: "", items: "6", since_on: "", reopened: 0 },
      { section: "ZZ01|21|2", parent: "ZZ01|21", state: "", items: "6", since_on: "", reopened: 0 },
    ];
    const hw = (patch: Partial<PastHomework>): PastHomework => ({
      key: "h-1",
      given_on: "2027-01-06",
      due_on: "2027-01-08",
      item_count: 6,
      free_days: 2,
      done_percent: 100,
      copied: 0,
      units: JSON.stringify(["ZZ01|11|1"]),
      not_done: "[]",
      grade: "4",
      ...patch,
    });

    // Given after reopening and not torn -> skipped.
    const well = homeworkInputFrom({ book: BOOK_ROWS, sections, at: "ZZ01|21", past: [hw({})], today: "2027-01-08", due: "2027-01-12" })!;
    expect(well.reopened).toEqual([]);
    expect(homeworkSteps(well)?.units).toEqual(["ZZ01|21"]);

    // Given on the same day it was reopened (covered by small unit) and not torn -> skipped.
    const sameDaySmall = homeworkInputFrom({ book: BOOK_ROWS, sections, at: "ZZ01|21", past: [hw({ given_on: "2027-01-05", units: JSON.stringify(["ZZ01|11"]) })], today: "2027-01-08", due: "2027-01-12" })!;
    expect(sameDaySmall.reopened).toEqual([]);

    // Given before reopening -> still reopened.
    const before = homeworkInputFrom({ book: BOOK_ROWS, sections, at: "ZZ01|21", past: [hw({ given_on: "2027-01-04" })], today: "2027-01-08", due: "2027-01-12" })!;
    expect(before.reopened).toEqual(["ZZ01|11|1"]);

    // Given after reopening, excused -> still reopened.
    const excused = homeworkInputFrom({ book: BOOK_ROWS, sections, at: "ZZ01|21", past: [hw({ done_percent: -1, absent_reason: "ill", grade: "" })], today: "2027-01-08", due: "2027-01-12" })!;
    expect(excused.reopened).toEqual(["ZZ01|11|1"]);

    // Given after reopening, torn -> still reopened.
    const torn = homeworkInputFrom({ book: BOOK_ROWS, sections, at: "ZZ01|21", past: [hw({ done_percent: 50, not_done: JSON.stringify(["ZZ01|11|1"]), grade: "2" })], today: "2027-01-08", due: "2027-01-12" })!;
    expect(torn.reopened).toEqual(["ZZ01|11|1"]);

    // Given after reopening, record grade 0 -> still reopened.
    const gradeZero = homeworkInputFrom({ book: BOOK_ROWS, sections, at: "ZZ01|21", past: [hw({ done_percent: null, grade: "0" })], today: "2027-01-08", due: "2027-01-12" })!;
    expect(gradeZero.reopened).toEqual(["ZZ01|11|1"]);
  });

  test("more than two reopened sections proposes at most two, newest unit first", () => {
    const prop = homeworkSteps({
      book: bookWithMore,
      at: "ZZ01|22",
      past: [],
      days: 4,
      left_out: [],
      reopened: ["ZZ01|21|2", "ZZ01|12|1", "ZZ01|11|1"],
    })!;
    expect(prop.units).toEqual(["ZZ01|21|2", "ZZ01|12|1"]);
    expect(prop.reason).toBe("hw_reopened");
  });

  test("a section that is simply open is not reopened", () => {
    const sections = [
      { section: "ZZ01|11|1", parent: "ZZ01|11", state: "open", items: "6", since_on: "2027-01-05", reopened: 0 },
      { section: "ZZ01|21|1", parent: "ZZ01|21", state: "", items: "6", since_on: "", reopened: 0 },
    ];
    const input = homeworkInputFrom({ book: BOOK_ROWS, sections, at: "ZZ01|21", past: [], today: "2027-01-07", due: "2027-01-11" })!;
    expect(input.reopened).toEqual([]);
    expect(homeworkSteps(input)?.reason).toBe("hw_next_units");
  });
});

import { expect, test } from "bun:test";
import nextTime, { type NextTimeContent } from "../job/kinds/next-time.ts";
import homeworkCheck, { type Content as CheckContent } from "../job/kinds/homework-check.ts";
import { NEXT_LESSON, PUPILS, TODAY } from "../invented/class.ts";
import { storeRef } from "../keys.ts";
import { partsOf, type HomeworkPartOf } from "../rules.ts";
import type { BookUnit } from "../messages/api.ts";

const U1 = "ZZ01|12|1";
const U2 = "ZZ01|12|2";
const U3 = "ZZ01|21|1";
const L1 = "Orrery 1-1, Common divisors, Step 1";
const L2 = "Orrery 1-1, Common divisors, Step 2";
const L3 = "Orrery 1-1, Linear equations, Step 1";
const OWN = "- 메모: 계산 과정 쓰기";
const OWN2 = "- 오답 노트 정리";
const SITTING = "lms:910000000099";
const PAPER = "c-inv-paper";

const extraUnits: BookUnit[] = [
  { key: "ZZ01|20", parent: "", level: "large", title: "Letters and equations", printed_no: "1", position: 8, page: 0, paper_no: "" },
  { key: "ZZ01|21", parent: "ZZ01|20", level: "small", title: "Linear equations", printed_no: "1", position: 9, page: 0, paper_no: "" },
  { key: U3, parent: "ZZ01|21", level: "section", title: "Step 1", printed_no: "1", position: 10, page: 0, paper_no: "" },
];

type Rows = Record<string, unknown>[];
const OK = nextTime.fixtures.ok.facts as Record<string, unknown> & { book: BookUnit[]; sections: Rows; board: Rows };
const baseFacts = () => ({
  ...OK,
  book: [...OK.book, ...extraUnits],
  sections: [
    ...OK.sections,
    { section: U3, parent: "ZZ01|21", position: 10, state: "", since_on: "", items: "6", copied: 0, reopened: 0 },
  ],
});

const run = (edits: Record<string, unknown>, facts: Record<string, unknown> = baseFacts(), input: unknown = nextTime.fixtures.ok.input) => {
  const draft = nextTime.derive(input, facts, edits);
  const content = draft.content as NextTimeContent;
  const press = nextTime.press(input, draft, facts) as Record<string, unknown>;
  return { content, press };
};

const part = (line: number, key: string, how: HomeworkPartOf["how"] = "solve", on: HomeworkPartOf["on"] = "book_unit"): HomeworkPartOf =>
  ({ line, on, key, how });

const withStored = (text: string, units: string[], itemCount: number, copied = 0, parts?: HomeworkPartOf[]) => {
  const hwKey = "h-line-keys";
  const facts = {
    ...baseFacts(),
    board: [
      ...baseFacts().board,
      { part: "homework", student: PUPILS.vega.key, key: hwKey, revision: "r1", about: "d-line-keys", label: text, state: "given", kind: "", day: NEXT_LESSON, n: itemCount, text: "", early: 0, copied, was: "" },
    ],
    today_told: [{ what: "homework", key: hwKey, unit: "", text, state: "given", n: String(itemCount), copied }],
    today_hw: {
      key: hwKey,
      revision: "r1",
      props: {
        student: storeRef("student", PUPILS.vega.key),
        decision: storeRef("lesson_decision", "d-line-keys"),
        given_on: TODAY,
        due_on: NEXT_LESSON,
        text,
        units: units.map((k) => storeRef("book_unit", k)),
        ...(parts ? { parts } : {}),
        item_count: itemCount,
        free_days: 4,
        state: "given",
      },
    },
  };
  return { facts, input: { student: PUPILS.vega.key, day: TODAY, homework: hwKey } };
};

test("R96 case table: an own line loses only its own key, never those of other lines", () => {
  const cases: Array<{
    name: string;
    body: string[];
    units: string[];
    extra?: string[];
    parts: HomeworkPartOf[];
    items: number;
    unparsed: boolean;
  }> = [
    { name: "one own among three known (last)", body: [`- ${L1} 8문항`, `- ${L2} 10문항`, `- ${L3} 6문항`, OWN], units: [U1, U2, U3], parts: [part(0, U1), part(1, U2), part(2, U3)], items: 24, unparsed: true },
    { name: "own line first", body: [OWN, `- ${L1} 8문항`, `- ${L2} 10문항`], units: [U1, U2], parts: [part(1, U1), part(2, U2)], items: 18, unparsed: true },
    { name: "own line in the middle", body: [`- ${L1} 8문항`, OWN, `- ${L2} 10문항`], units: [U1, U2], parts: [part(0, U1), part(2, U2)], items: 18, unparsed: true },
    { name: "own line last", body: [`- ${L1} 8문항`, `- ${L2} 10문항`, OWN], units: [U1, U2], parts: [part(0, U1), part(1, U2)], items: 18, unparsed: true },
    { name: "two own lines", body: [OWN, `- ${L1} 8문항`, OWN2, `- ${L3} 6문항`], units: [U1, U3], parts: [part(1, U1), part(3, U3)], items: 14, unparsed: true },
    { name: "all own", body: [OWN, OWN2], units: [], parts: [], items: 0, unparsed: true },
    { name: "own line beginning like a known label", body: [`- ${L1} (홀수만)`, `- ${L2} 10문항`], units: [U2], parts: [part(1, U2)], items: 10, unparsed: true },
    { name: "same unit in two lines", body: [`- ${L1} 8문항`, `- ${L1} 오답풀이 3문항`, OWN], units: [U1], parts: [part(0, U1, "solve"), part(1, U1, "correct")], items: 11, unparsed: true },
  ];
  for (const row of cases) {
    const { content, press } = run({ text: [`- ${NEXT_LESSON}까지`, ...row.body].join("\n") });
    expect(content.units, row.name).toEqual(row.units);
    expect(content.extra, row.name).toEqual(row.extra ?? []);
    expect(content.parts, row.name).toEqual(row.parts);
    expect(content.item_count, row.name).toBe(row.items);
    expect(content.unknown_items, row.name).toBe(row.unparsed);
    expect(content.text_unparsed, row.name).toBe(row.unparsed);
    expect(press["item_count_known"], row.name).toBe(row.unparsed ? row.items : undefined);
    expect(press["item_count"], row.name).toBe(row.unparsed ? undefined : row.items);
  }
});

test("R96 case table: sitting and paper lines beside an own line keep their keys and extras", () => {
  const facts = {
    ...baseFacts(),
    board: [
      ...baseFacts().board,
      { part: "item", student: PUPILS.vega.key, key: `${SITTING}|1`, revision: "r1", about: "", label: "1", state: "open", kind: "exam", day: "2027-01-05", n: 0, text: "", early: 0, copied: 0, was: "" },
    ],
    sources: [{ sitting: SITTING, label: "January quiz" }],
    papers: [{ key: PAPER, title: "Extra clinic", kind: "exam", state: "chosen", item_count: "5", made_on: "2027-01-08" }],
  };
  const text = [`- ${NEXT_LESSON}까지`, "- January quiz 오답풀이 1문항", "- Extra clinic 5문항", OWN].join("\n");
  const { content, press } = run({ text }, facts);
  expect(content.units).toEqual([]);
  expect(content.extra).toEqual([`sitting:${SITTING}`, `paper:${PAPER}`]);
  expect(content.parts).toEqual([part(0, SITTING, "correct", "sitting"), part(1, PAPER, "solve", "paper")]);
  expect(content.item_count).toBe(6);
  expect(content.unknown_items).toBe(true);
  expect(content.text_unparsed).toBe(true);
  expect(press["item_count_known"]).toBe(6);
});

test("R96 due date change keeps stored units and parts (including when stored text has no date line)", () => {
  const newDue = "2027-01-20";
  // Stored homework with units and parts (date on line 0)
  const storedParts = [part(0, U1, "solve"), part(1, U2, "correct")];
  const withDate = withStored(`- ${NEXT_LESSON}까지\n- ${L1} 8문항\n- ${L2} 오답풀이 10문항`, [U1, U2], 18, 0, storedParts);
  const r1 = run({ due_on: newDue }, withDate.facts, withDate.input);
  expect(r1.content.units).toEqual([U1, U2]);
  expect(r1.content.parts).toEqual(storedParts);
  expect(r1.content.item_count).toBe(18);
  expect(r1.content.unknown_items).toBe(false);
  expect(r1.content.text_unparsed).toBe(false);
  expect(partsOf(r1.content.text).parts.map((p) => p.text)).toEqual([`- ${L1} 8문항`, `- ${L2} 오답풀이 10문항`]);

  // Stored homework with NO date line: prepending keeps the same body part indices
  const noDate = withStored(`- ${L1} 8문항\n- ${L2} 오답풀이 10문항`, [U1, U2], 18, 0, storedParts);
  const r2 = run({ due_on: newDue }, noDate.facts, noDate.input);
  expect(r2.content.units).toEqual([U1, U2]);
  expect(r2.content.parts).toEqual(storedParts);
  expect(partsOf(r2.content.text).parts.map((p) => p.text)).toEqual([`- ${L1} 8문항`, `- ${L2} 오답풀이 10문항`]);

  // Stored homework with date on line 1 (not line 0): prepending shifts parts, so stored parts are NOT reused blindly
  const midDate = withStored(`- ${L1} 8문항\n- ${NEXT_LESSON}까지\n- ${L2} 오답풀이 10문항`, [U1, U2], 18, 0, storedParts);
  const rMid = run({ due_on: newDue }, midDate.facts, midDate.input);
  expect(partsOf(rMid.content.text).parts.length).toBe(3);
  expect(rMid.content.parts).toEqual([part(0, U1, "solve"), part(2, U2, "correct")]);

  // Stored homework with units and without parts
  const noParts = withStored(`- ${NEXT_LESSON}까지\n- ${L1} 8문항\n- ${L2} 10문항`, [U1, U2], 18, 0);
  const r3 = run({ due_on: newDue }, noParts.facts, noParts.input);
  expect(r3.content.units).toEqual([U1, U2]);
  expect(r3.content.parts).toEqual([part(0, U1), part(1, U2)]);
  expect(r3.content.item_count).toBe(18);
  expect(r3.content.text_unparsed).toBe(false);

  // Stored homework with copied = 1: existing is not reused; draft follows proposal
  const copied = withStored(`- ${NEXT_LESSON}까지\n- ${L1} 8문항`, [U1], 8, 1, [part(0, U1)]);
  const r4 = run({ due_on: newDue }, copied.facts, copied.input);
  expect(r4.content.units).not.toEqual([U1]);
  expect(r4.content.text_unparsed).toBe(false);

  // Due date changed AND one line changed: changed line loses only its own key
  const editedText = [`- ${newDue}까지`, OWN, `- ${L2} 오답풀이 10문항`].join("\n");
  const r5 = run({ due_on: newDue, text: editedText }, withDate.facts, withDate.input);
  expect(r5.content.units).toEqual([U2]);
  expect(r5.content.parts).toEqual([part(1, U2, "correct")]);
  expect(r5.content.item_count).toBe(10);
  expect(r5.content.unknown_items).toBe(true);
  expect(r5.content.text_unparsed).toBe(true);
  expect(r5.press["item_count_known"]).toBe(10);
});

test("R96 homework_check: with stored parts, an own-words tab never inherits the sole unit", () => {
  const base = homeworkCheck.fixtures.ok;
  const facts = {
    ...(base.facts as Record<string, unknown>),
    homework: {
      key: "h-sole-parts",
      revision: "r1",
      props: {
        text: `- ${NEXT_LESSON}까지\n- ${L1} 8문항\n${OWN}`,
        state: "given",
        item_count_known: 8,
        free_days: 4,
        due_on: NEXT_LESSON,
        units: [storeRef("book_unit", U1)],
        parts: [part(0, U1, "solve")],
      },
    },
    book: [{ key: U1, title: "Step 1" }],
  };
  const c = homeworkCheck.derive({ ...(base.input as Record<string, unknown>), homework: "h-sole-parts" }, facts, {}).content as CheckContent;
  expect(c.tabs.map((t) => [t.unit_key, t.unit_title])).toEqual([[U1, "Step 1"], [null, null]]);
});

/**
 * K44 contract tests:
 * - hidden homework decisions (`blind: 1`) never mark ungiven proposed units as left out, while still counting what he gave since;
 * - `sql_homework_past` returns `blind` (0 or 1, 0 when unknown);
 * - `snapshotRows` and `snapshotOfRows` handle all four `how` values (`proposed`, `silent`, `unasked`, `nothing`);
 * - `ruleOfRows` and `proposedOfRows` keep reading today's rows as before;
 * - bounds with a book of sixty sections stay within `RULE_MAX_BYTES` plus one `rule.read` row and end with `rule.cut` when over budget.
 */
import { describe, expect, test } from "bun:test";
import { bytesIn } from "../bounds.ts";
import { canonical } from "../canonical.ts";
import { NEXT_LESSON, PUPILS, TEACHER, TODAY } from "../invented/class.ts";
import { timeAt } from "../invented/day.ts";
import { seed } from "../invented/play.ts";
import { decisionKey, homeworkKey, storeRef as ref } from "../keys.ts";
import {
  homeworkInputFrom,
  homeworkSteps,
  leftOutFromPast,
  proposedOfRows,
  RULE_MAX_BYTES,
  ruleOfRows,
  ruleRows,
  snapshotOfRows,
  snapshotRows,
  type HomeworkBookSection,
  type HomeworkInput,
  type PastHomework,
  type SeenRow,
} from "../rules.ts";
import { memoryStore } from "../schema/try/rules.ts";

const makeBook = (count: number, unitPrefix = "ZZ60"): HomeworkBookSection[] =>
  Array.from({ length: count }, (_, i) => {
    const ch = Math.floor(i / 6) + 1;
    const sm = Math.floor(i / 2) + 1;
    return {
      unit: `${unitPrefix}|${ch}|${sm}|${i + 1}`,
      small: `${unitPrefix}|${ch}|${sm}`,
      chapter: `${unitPrefix}|${ch}`,
      test: false,
      items: 10 + (i % 5),
      state: "" as const,
    };
  });

const AT = "2027-01-11T09:00:00Z";
const READ_AT = "2027-01-11T08:59:00Z";

describe("K44.1 hidden homework is never left out", () => {
  test("leftOutFromPast ignores blind decisions when finding left-out units, while counting units given in them since", () => {
    const book = makeBook(6);
    const [s1, s2, s3, s4] = book.map((s) => s.unit) as [string, string, string, string];
    const shownOlder = {
      units: JSON.stringify([s1]),
      blind: 0,
      seen: JSON.stringify(ruleRows("homework_amount@2", { units: [s1, s2, s3] }, null, AT)),
    };
    const hiddenNewer = {
      units: JSON.stringify([s2]),
      blind: 1,
      seen: JSON.stringify(ruleRows("homework_amount@2", { units: [s2, s4] }, null, AT)),
    };

    // Only a hidden decision proposed s4 and didn't give it -> NOT left out.
    expect(leftOutFromPast([hiddenNewer], book)).toEqual([]);

    // Hidden newer decision is skipped as if it named no rule, so shownOlder is still consulted;
    // s2 was given in hiddenNewer so it counts as given since, leaving only s3 left out.
    expect(leftOutFromPast([hiddenNewer, shownOlder], book)).toEqual([s3]);

    // When blind is omitted/0, behavior matches before.
    const unknownBlind = {
      units: JSON.stringify([s1]),
      seen: JSON.stringify(ruleRows("homework_amount@2", { units: [s1, s2] }, null, AT)),
    };
    expect(leftOutFromPast([unknownBlind], book)).toEqual([s2]);
  });

  test("sql_homework_past carries blind (0 or 1) from lesson_decision", () => {
    const m = memoryStore();
    seed(m);
    const pupil = PUPILS.vega.key;
    const addChecked = (tag: string, given: string, due: string, blind: boolean) => {
      const dec = decisionKey(tag);
      const hw = homeworkKey(tag);
      const res = m.batch({
        request_id: `k44-past-${tag}`,
        actions: [
          {
            request_id: "1",
            action_type: "set_homework",
            parameters: {
              this: ref("lesson_decision", dec),
              teacher: ref("teacher", TEACHER),
              device: "pc",
              tapped_at: timeAt(0),
              proposal_by: "nobody",
              seen: [],
              options: ["1 unit"],
              choice: "1 unit",
              blind,
              on_paper_first: false,
              expected: "all done",
              check_on: due,
              homework: ref("homework", hw),
              student: ref("student", pupil),
              given_on: given,
              due_on: due,
              text: `HW ${tag}`,
              units: [ref("book_unit", "ZZ01|12|1")],
              free_days: 4,
            },
          },
          {
            request_id: "2",
            action_type: "check_homework",
            parameters: {
              this: ref("homework", hw),
              check: ref("homework_check", `q-${tag}`),
              state: "checked",
              done_percent: 100,
              not_done: [],
              grade: "4",
              blind: false,
              teacher: ref("teacher", TEACHER),
              device: "pc",
              tapped_at: timeAt(1),
            },
          },
        ],
      }, timeAt(1));
      expect(res).toMatchObject({ ok: true });
    };

    addChecked("k44-blind", "2027-01-10", "2027-01-20", true);
    addChecked("k44-shown", "2027-01-11", "2027-01-19", false);
    const past = m.fn("sql_homework_past", { student: pupil }) as (PastHomework & { blind?: number })[];
    expect(past.find((p) => p.key === homeworkKey("k44-blind"))?.blind).toBe(1);
    expect(past.find((p) => p.key === homeworkKey("k44-shown"))?.blind).toBe(0);
  });

  test("homeworkInputFrom passes blind through and drops no unit from a hidden decision", () => {
    const bookRows = [
      { key: "B|1", parent: "", level: "large", title: "Ch 1" },
      { key: "B|11", parent: "B|1", level: "small", title: "Sm 1" },
      { key: "B|11|1", parent: "B|11", level: "section", title: "S1" },
      { key: "B|12", parent: "B|1", level: "small", title: "Sm 2" },
      { key: "B|12|1", parent: "B|12", level: "section", title: "S2" },
    ];
    const sections = [
      { section: "B|11|1", parent: "B|11", state: "", items: "10" },
      { section: "B|12|1", parent: "B|12", state: "", items: "10" },
    ];
    const past: (PastHomework & { blind?: number })[] = [{
      key: "h-1",
      item_count: 10,
      free_days: 4,
      done_percent: 100,
      copied: 0,
      units: JSON.stringify(["B|11"]),
      not_done: "[]",
      blind: 1,
      seen: JSON.stringify(ruleRows("homework_amount@2", { units: ["B|11", "B|12"] }, null, AT)),
    }];
    const inp = homeworkInputFrom({ book: bookRows, sections, at: "B|11|1", past, today: TODAY, due: NEXT_LESSON })!;
    expect(inp.left_out).toEqual([]);
  });
});

describe("K44.2 snapshotRows and snapshotOfRows", () => {
  test("reads all four how values (proposed, unasked, silent, nothing) and keeps ruleOfRows/proposedOfRows compatible", () => {
    const hwInput: HomeworkInput = {
      book: makeBook(4),
      at: "ZZ60|1|1|1",
      past: [],
      days: 4,
      left_out: [],
    };
    const basis = canonical(hwInput);
    const val = { units: ["ZZ60|1|1", "ZZ60|1|2"] };
    const readRow: SeenRow = { what: "rule.read", key: "homework_amount@2", revision: "1/1", value: `${READ_AT}|fresh`, read_at: AT };

    // proposed: ruleRows + rule.read
    const proposedRows = [...ruleRows("homework_amount@2", val, basis, AT), readRow];
    expect(ruleOfRows(proposedRows)).toEqual({ rule: "homework_amount@2", proposed: val, basis: hwInput });
    expect(proposedOfRows(proposedRows, "homework_amount")).toEqual({ rule: "homework_amount@2", value: val });
    expect(snapshotOfRows(proposedRows)).toEqual({
      rule: "homework_amount@2",
      how: "proposed",
      value: val,
      basis: hwInput,
      read_at: READ_AT,
      stale: false,
      cut: false,
    });

    // unasked
    const unaskedRows = snapshotRows("unasked", "homework_amount@2", val, basis, readRow, AT);
    expect(ruleOfRows(unaskedRows)).toBeNull();
    expect(proposedOfRows(unaskedRows, "homework_amount")).toBeNull();
    expect(snapshotOfRows(unaskedRows)).toEqual({
      rule: "homework_amount@2",
      how: "unasked",
      value: val,
      basis: hwInput,
      read_at: READ_AT,
      stale: false,
      cut: false,
    });
    expect(homeworkSteps(snapshotOfRows(unaskedRows)!.basis as HomeworkInput)?.units).toEqual(val.units);

    // silent
    const staleRead: SeenRow = { ...readRow, value: `${READ_AT}|stale` };
    const silentRows = snapshotRows("silent", "homework_amount@2", val, basis, staleRead, AT);
    expect(snapshotOfRows(silentRows)).toEqual({
      rule: "homework_amount@2",
      how: "silent",
      value: val,
      basis: hwInput,
      read_at: READ_AT,
      stale: true,
      cut: false,
    });

    // nothing with no input (no_next_lesson)
    const nothingNoInput = snapshotRows("nothing", "homework_amount@2", "no_next_lesson", null, readRow, AT);
    expect(snapshotOfRows(nothingNoInput)).toEqual({
      rule: "homework_amount@2",
      how: "nothing",
      value: "no_next_lesson",
      basis: null,
      read_at: READ_AT,
      stale: false,
      cut: false,
    });

    // nothing with input (rule_says_nothing)
    const nothingWithInput = snapshotRows("nothing", "done_all_solved@1", "rule_says_nothing", canonical({ tests: 1, answers: [], clinics_waiting: 1 }), { ...readRow, key: "done_all_solved@1" }, AT);
    expect(snapshotOfRows(nothingWithInput)).toEqual({
      rule: "done_all_solved@1",
      how: "nothing",
      value: "rule_says_nothing",
      basis: { tests: 1, answers: [], clinics_waiting: 1 },
      read_at: READ_AT,
      stale: false,
      cut: false,
    });

    // no snapshot rows at all
    expect(snapshotOfRows([])).toBeNull();
    expect(snapshotOfRows([{ what: "rule.read", key: "homework_amount@2", revision: "1/1", value: "none", read_at: AT }])).toBeNull();
  });

  test("book of sixty sections packs as runs within RULE_MAX_BYTES plus rule.read, and cuts with rule.cut when too long", () => {
    const readRow: SeenRow = { what: "rule.read", key: "homework_amount@2", revision: "1/1", value: `${READ_AT}|fresh`, read_at: AT };
    const value = { units: ["ZZ60|1|1"] };

    // Normal 60-section book packs compactly and round-trips identically.
    const compactBook = makeBook(60, "ZZ60");
    const compactInput: HomeworkInput = { book: compactBook, at: compactBook[0]!.unit, past: [], days: 4, left_out: [] };
    const compactRows = snapshotRows("unasked", "homework_amount@2", value, canonical(compactInput), readRow, AT);
    const compactBytesWithoutRead = compactRows.filter((r) => r.what !== "rule.read").reduce((s, r) => s + bytesIn(r.value), 0);
    expect(compactBytesWithoutRead).toBeLessThanOrEqual(RULE_MAX_BYTES);
    const compactRead = snapshotOfRows(compactRows)!;
    expect(compactRead.cut).toBe(false);
    expect(compactRead.basis).toEqual(compactInput);

    // Oversized 60-section book (long unique chapter/small/unit keys) cuts cleanly and stays within RULE_MAX_BYTES + one rule.read row.
    const hugeBook: HomeworkBookSection[] = Array.from({ length: 60 }, (_, i) => ({
      unit: `LONG_EDITION_${"X".repeat(35)}|CH_${i}|SM_${i}|SEC_${i}`,
      small: `LONG_EDITION_${"X".repeat(35)}|CH_${i}|SM_${i}`,
      chapter: `LONG_EDITION_${"X".repeat(35)}|CH_${i}`,
      test: false,
      items: 12,
      state: "open",
    }));
    const hugeInput: HomeworkInput = { book: hugeBook, at: hugeBook[0]!.unit, past: [], days: 4, left_out: [] };
    const hugeRows = snapshotRows("unasked", "homework_amount@2", value, canonical(hugeInput), readRow, AT);
    const hugePayloadBytes = hugeRows.filter((r) => r.what !== "rule.read").reduce((s, r) => s + bytesIn(r.value), 0);
    expect(hugePayloadBytes).toBeLessThanOrEqual(RULE_MAX_BYTES);
    expect(hugeRows.at(-1)?.what).toBe("rule.cut");
    expect(hugeRows.filter((r) => r.what === "rule.read")).toHaveLength(1);
    const hugeSnap = snapshotOfRows(hugeRows)!;
    expect(hugeSnap).toMatchObject({ rule: "homework_amount@2", how: "unasked", value, basis: null, cut: true });
  });
});

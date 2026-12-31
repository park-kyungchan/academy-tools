/**
 * K36: promise-based tests for from-record (written before reading function bodies or from-record/tests/).
 * Sources used: specs/gang-a/loop.md, specs/gang-a/contract.md (R68, R84),
 * doc comments/exports of from-record/run.ts and from-record/derive.ts.
 * Note: design-decision-data.md and orders/COMMON.md were absent in this workspace.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PUPILS, SEED, SEED_TIME, TEACHER } from "../../contract/invented/class.ts";
import { isCopied, isFromRecord, storeRef as ref } from "../../contract/keys.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import type { Edition, Unit } from "../../contract/store/books.ts";
import { InMemory } from "../../copy/store.ts";
import {
  homeworkStepsFromRecords,
  placeHomeworkUnits,
  recordStepsFromSaved,
  resolvePupil,
  runFromRecord,
  type SavedRecord,
} from "../derive.ts";

const SCHEMA = JSON.parse(readFileSync(V7_PATH, "utf8"));
const NOW = "2027-01-12T03:00:00Z";

function makeStore(): InMemory {
  const mem = new InMemory(SCHEMA);
  let i = 0;
  for (const batch of SEED) {
    const res = mem.batch({
      request_id: `k36-fr-seed-${++i}`,
      actions: batch.actions.map((a, j) => ({ ...a, request_id: `k36-fr-seed-${i}-${j}` })),
    }, SEED_TIME);
    if (!res.ok) throw new Error(`seed failed ${batch.name}: ${res.code} ${res.failed.join(",")}`);
  }
  return mem;
}

const saved = (over: Partial<SavedRecord> = {}): SavedRecord => ({
  student: PUPILS.mira.key,
  lesson_on: "2027-01-06",
  homework: "2027-01-11까지\n- ZZ01 11-1",
  progress: "progress",
  lesson_memo: "memo",
  attendance: "Y",
  daily_test: "",
  previous_homework: "",
  read_at: "2027-01-06T12:00:00Z",
  ...over,
});

const mkUnit = (code: string, key: string, parent: string, level: Unit["level"], title: string, chapter: string, pos: number): Unit => ({
  key,
  parent,
  level,
  title,
  no: code,
  position: pos,
  chapter,
  code,
});

const bookGauss: Edition = {
  code: "SYNTH1",
  courseKey: "990000000001",
  label: "가우스 중1-1",
  name: "가우스 중학교 1학년 1학기",
  id: { brand: "가우스", grade: 1, middle: true, term: 1, volume: null },
  workbook: false,
  revision: "",
  curriculum: "",
  skipped: 0,
  units: [
    mkUnit("1", "SYNTH1|10", "", "large", "Ch1", "1", 1),
    mkUnit("1-1", "SYNTH1|10|1-1", "SYNTH1|10", "small", "Small 1-1", "1", 2),
    mkUnit("1-2", "SYNTH1|10|1-2", "SYNTH1|10", "small", "Small 1-2", "1", 3),
  ],
};

const bookGaussVol2: Edition = {
  ...bookGauss,
  code: "SYNTH1B",
  courseKey: "990000000002",
  label: "가우스 중1-1 2권",
  name: "가우스 중학교 1학년 1학기(시리즈 2)",
  id: { brand: "가우스", grade: 1, middle: true, term: 1, volume: 2 },
  units: [
    mkUnit("1", "SYNTH1B|10", "", "large", "Ch1", "1", 1),
    mkUnit("1-1", "SYNTH1B|10|1-1", "SYNTH1B|10", "small", "Small 1-1", "1", 2),
  ],
};

const bookEuler: Edition = {
  code: "SYNTH2",
  courseKey: "990000000003",
  label: "오일러 중1-1",
  name: "오일러 중학교 1학년 1학기",
  id: { brand: "오일러", grade: 1, middle: true, term: 1, volume: null },
  workbook: false,
  revision: "",
  curriculum: "",
  skipped: 0,
  units: [
    mkUnit("2", "SYNTH2|20", "", "large", "Ch2", "2", 1),
    mkUnit("2-1", "SYNTH2|20|2-1", "SYNTH2|20", "small", "Small 2-1", "2", 2),
  ],
};

describe("from-record: keys and identity", () => {
  test("decision produced from saved record is not copied (d-fr-, never d-copy-, empty copied_day)", () => {
    const mem = makeStore();
    const res = homeworkStepsFromRecords(mem, [saved({ lesson_on: "2027-01-06" })], {
      day: "2027-01-06",
      teacher: TEACHER,
    });
    expect(res.steps.length).toBe(1);
    const key = (res.steps[0]!.actions[0]!.parameters["this"] as { native_key: string }).native_key;
    expect(isFromRecord(key)).toBe(true);
    expect(isCopied(key)).toBe(false);
    expect(res.steps[0]!.actions[0]!.parameters["copied_day"]).toBeUndefined();
  });

  test("pupil whose key was changed is resolved by slug and by LMS student_id", () => {
    const mem = makeStore();
    const newKey = "p-k36renamed1";
    const oldSlug = "old-star-slug";
    const lmsId = "900000000099";
    const b = mem.batch({
      request_id: "k36-fr-rekey",
      actions: [
        {
          request_id: "k36-fr-rekey-1",
          action_type: "register_student",
          parameters: { student: ref("student", newKey), slug: oldSlug, name: "K36 Renamed", student_id: lmsId, status: "active", surface: "invented" },
        },
        {
          request_id: "k36-fr-rekey-2",
          action_type: "enroll_student",
          parameters: { this: ref("enrollment", `${newKey}|${TEACHER}|2026-09-07`), student: ref("student", newKey), teacher: ref("teacher", TEACHER), class_label: "Part 1", part: 1, weekdays: ["mon", "wed"], from_on: "2026-09-07" },
        },
      ],
    }, NOW);
    expect(b.ok).toBe(true);

    expect(resolvePupil(mem, newKey)).toBe(newKey);
    expect(resolvePupil(mem, oldSlug)).toBe(newKey);
    expect(resolvePupil(mem, lmsId)).toBe(newKey);

    const res = homeworkStepsFromRecords(mem, [saved({ student: oldSlug, lesson_on: "2027-01-06" })], {
      day: "2027-01-06",
      teacher: TEACHER,
    });
    expect(res.skipped).toEqual([]);
    expect(res.steps).toHaveLength(1);
    expect((res.steps[0]!.actions[0]!.parameters["student"] as { native_key: string }).native_key).toBe(newKey);
  });
});

describe("from-record: due day and book edge cases", () => {
  test("homework text with no due day is skipped with no_due_day", () => {
    const mem = makeStore();
    const res = homeworkStepsFromRecords(mem, [
      saved({ homework: "- 가우스 중1-1 1-1 풀이" }),
    ], { day: "2027-01-06", teacher: TEACHER });
    expect(res.steps).toEqual([]);
    expect(res.skipped).toHaveLength(1);
    expect(res.skipped[0]!.reason).toBe("no_due_day");
  });

  test("homework text with a due day in the past does not create an inverted homework", () => {
    const mem = makeStore();
    const res = homeworkStepsFromRecords(mem, [
      saved({ lesson_on: "2027-01-06", homework: "2027-01-04까지\n- ZZ01 11-1" }),
    ], { day: "2027-01-06", teacher: TEACHER });
    expect(res.steps).toEqual([]);
    expect(res.skipped).toHaveLength(1);
  });

  test("empty homework text is skipped with empty_homework", () => {
    const mem = makeStore();
    const res = homeworkStepsFromRecords(mem, [
      saved({ homework: "   \n  " }),
    ], { day: "2027-01-06", teacher: TEACHER });
    expect(res.steps).toEqual([]);
    expect(res.skipped[0]?.reason).toBe("empty_homework");
  });

  test("placeHomeworkUnits: ambiguous mention matching two owned editions places nothing", () => {
    const placed = placeHomeworkUnits("가우스 중1-1 1-1 풀이", [bookGauss, bookGaussVol2]);
    expect(placed).toEqual([]);
  });

  test("placeHomeworkUnits: line naming two distinct owned books places units from each book", () => {
    const placed = placeHomeworkUnits("가우스 중1-1 1-1 및 오일러 중1-1 2-1", [bookGauss, bookEuler]);
    expect(placed).toContain("SYNTH1|10|1-1");
    expect(placed).toContain("SYNTH2|20|2-1");
  });

  test("RED: placeHomeworkUnits leaks unit codes from a second book on the same line into the first book", () => {
    const bookEulerShared: Edition = {
      ...bookEuler,
      units: [
        mkUnit("1", "SYNTH2|10", "", "large", "Ch1", "1", 1),
        mkUnit("1-1", "SYNTH2|10|1-1", "SYNTH2|10", "small", "Small 1-1", "1", 2),
        mkUnit("1-2", "SYNTH2|10|1-2", "SYNTH2|10", "small", "Small 1-2", "1", 3),
      ],
    };
    const placed = placeHomeworkUnits("가우스 중1-1 1-1 및 오일러 중1-1 1-2", [bookGauss, bookEulerShared]);
    expect(placed).toContain("SYNTH1|10|1-1");
    expect(placed).toContain("SYNTH2|10|1-2");
    expect(placed).not.toContain("SYNTH1|10|1-2");
  });

  test("placeHomeworkUnits: book that the pupil does not own places nothing", () => {
    const placed = placeHomeworkUnits("오일러 중1-1 2-1 풀이", [bookGauss]);
    expect(placed).toEqual([]);
  });

  test("homeworkStepsFromRecords keeps LMS fact even when text names a book the pupil does not have (R84)", () => {
    const mem = makeStore();
    const res = homeworkStepsFromRecords(mem, [
      saved({ lesson_on: "2027-01-06", homework: "2027-01-11까지\n- 오일러 중1-1 2-1 풀이" }),
    ], { day: "2027-01-06", teacher: TEACHER });
    expect(res.steps).toHaveLength(1);
    expect(res.steps[0]!.actions[0]!.parameters["units"]).toEqual([]);
  });
});

describe("from-record: repeated reads, corrections, and two homeworks on one day", () => {
  test("same day read back twice with the same text is idempotent (skipped as there/explained)", () => {
    const mem = makeStore();
    const first = runFromRecord(mem, {
      day: "2027-01-06",
      student: PUPILS.mira.key,
      records: [saved({ lesson_on: "2027-01-06", homework: "2027-01-11까지\n- first text" })],
      now: NOW,
    });
    expect(first.homework.steps).toHaveLength(1);

    const second = runFromRecord(mem, {
      day: "2027-01-06",
      student: PUPILS.mira.key,
      records: [saved({ lesson_on: "2027-01-06", homework: "2027-01-11까지\n- first text" })],
      now: NOW,
    });
    expect(second.homework.steps).toEqual([]);
    expect(second.homework.skipped.some((s) => s.reason === "there" || s.reason === "explained")).toBe(true);
    expect(second.written.drift).toEqual([]);
  });

  test("same day read back twice with another text never silently overwrites existing row (reports drift or skips)", () => {
    const mem = makeStore();
    const first = runFromRecord(mem, {
      day: "2027-01-06",
      student: PUPILS.mira.key,
      records: [saved({ lesson_on: "2027-01-06", homework: "2027-01-11까지\n- original homework" })],
      rest: true,
      now: NOW,
    });
    expect(first.homework.steps).toHaveLength(1);

    const beforeRec = mem.all("lesson_record").find((o) => o.key === `${PUPILS.mira.key}|2027-01-06`);
    const beforeHw = mem.all("homework").find((o) => o.props["given_on"] === "2027-01-06" && (o.props["student"] as { native_key: string }).native_key === PUPILS.mira.key);
    expect(beforeHw?.props["text"]).toContain("original homework");

    const second = runFromRecord(mem, {
      day: "2027-01-06",
      student: PUPILS.mira.key,
      records: [saved({ lesson_on: "2027-01-06", homework: "2027-01-11까지\n- changed homework" })],
      rest: true,
      now: NOW,
    });
    const afterRec = mem.all("lesson_record").find((o) => o.key === `${PUPILS.mira.key}|2027-01-06`);
    const afterHw = mem.all("homework").find((o) => o.props["given_on"] === "2027-01-06" && (o.props["student"] as { native_key: string }).native_key === PUPILS.mira.key);

    expect(afterHw?.props["text"]).toBe(beforeHw?.props["text"]);
    expect(second.homework.drift).toEqual([{ type: "homework", key: beforeHw!.key, fields: ["text"] }]);
    expect(second.written.drift.some((d) => d.type === "homework" && d.key === beforeHw!.key)).toBe(true);
    if (beforeRec) {
      expect(afterRec?.props["homework"]).toBe(beforeRec.props["homework"]);
      expect(second.rest!.drift.length).toBeGreaterThan(0);
    }
  });

  test("K37: changed homework text after read-back reports drift even without --rest; a press of his is no drift", () => {
    const mem = makeStore();
    const first = runFromRecord(mem, {
      day: "2027-01-06",
      student: PUPILS.mira.key,
      records: [saved({ lesson_on: "2027-01-06", homework: "2027-01-11까지\n- original homework" })],
      now: NOW,
    });
    expect(first.written.steps).toBe(1);
    const hw = mem.all("homework").find((o) => o.props["given_on"] === "2027-01-06" && (o.props["student"] as { native_key: string }).native_key === PUPILS.mira.key)!;

    const second = runFromRecord(mem, {
      day: "2027-01-06",
      student: PUPILS.mira.key,
      records: [saved({ lesson_on: "2027-01-06", homework: "2027-01-11까지\n- changed homework" })],
      now: NOW,
    });
    expect(second.written.steps).toBe(0);
    expect(second.homework.skipped).toEqual([{ student: PUPILS.mira.key, day: "2027-01-06", reason: "there" }]);
    expect(second.homework.drift).toEqual([{ type: "homework", key: hw.key, fields: ["text"] }]);
    expect(second.written.drift).toEqual([{ type: "homework", key: hw.key, fields: ["text"] }]);

    // A teacher's own press on another pupil/day with different text is no drift.
    const pressedMem = makeStore();
    expect(pressedMem.batch({
      request_id: "k37-own-press",
      actions: [{
        request_id: "1",
        action_type: "set_homework",
        parameters: {
          this: ref("lesson_decision", "d-k37-own-press"),
          homework: ref("homework", "h-k37-own-press"),
          teacher: ref("teacher", TEACHER),
          proposal_by: "nobody",
          seen: [],
          options: ["his"],
          choice: "his text",
          expected: "all done",
          check_on: "2027-01-11",
          blind: false,
          on_paper_first: false,
          device: "pc",
          tapped_at: "2027-01-06T09:00:00Z",
          student: ref("student", PUPILS.mira.key),
          given_on: "2027-01-06",
          due_on: "2027-01-11",
          text: "2027-01-11까지\n- teacher press text",
          units: [],
          item_count: 1,
          free_days: 1,
        },
      }],
    }, NOW).ok).toBe(true);
    const overPress = runFromRecord(pressedMem, {
      day: "2027-01-06",
      student: PUPILS.mira.key,
      records: [saved({ lesson_on: "2027-01-06", homework: "2027-01-11까지\n- different record text" })],
      now: NOW,
    });
    expect(overPress.written.steps).toBe(0);
    expect(overPress.homework.skipped).toEqual([{ student: PUPILS.mira.key, day: "2027-01-06", reason: "explained" }]);
    expect(overPress.homework.drift).toEqual([]);
    expect(overPress.written.drift).toEqual([]);
  });

  test("record corrected after it was read back: runFromRecord with --rest reports drift instead of overwriting", () => {
    const mem = makeStore();
    const recSteps = recordStepsFromSaved(mem, [
      saved({ lesson_on: "2027-01-06", previous_homework: "2", homework: "2027-01-11까지\n- original" }),
    ], "2027-01-06", PUPILS.mira.key);
    if (recSteps.length > 0) {
      const b = mem.batch({
        request_id: "k36-fr-initial-rec",
        actions: recSteps.flatMap((s, i) => s.actions.map((a, j) => ({ ...a, request_id: `k36-fr-initial-rec-${i}-${j}` }))),
      }, NOW);
      expect(b.ok).toBe(true);
    }

    const res = runFromRecord(mem, {
      day: "2027-01-06",
      student: PUPILS.mira.key,
      records: [saved({ lesson_on: "2027-01-06", previous_homework: "5", homework: "2027-01-11까지\n- original" })],
      rest: true,
      now: NOW,
    });
    const rec = mem.all("lesson_record").find((o) => o.key === `${PUPILS.mira.key}|2027-01-06`);
    expect(rec?.props["previous_homework"]).toBe("2");
    expect(res.rest!.drift.length).toBeGreaterThan(0);
  });
});

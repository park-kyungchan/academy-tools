import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StoreAction } from "../../contract/effect/store.ts";
import { parseNotes } from "../../contract/fake/edu-ops.ts";
import { HOMEWORK, NEXT_LESSON, PUPILS, SITTINGS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { answerKey, COPIED_DECISION, recordKey, storeRef as ref } from "../../contract/keys.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import type { MemoryStore } from "../../contract/store/memory.ts";
import { writeFiles, type Counts } from "../back.ts";
import type { Reader } from "../store.ts";

const V = PUPILS.vega.key, SLUG = "vega-star", ST = ref("student", V);
const AT = `${TODAY}T09:30:00Z`, LATER = `${TODAY}T10:30:00Z`, SINCE_TODAY = `${TODAY}T00:00:00Z`;
const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: AT };
const act = (action_type: string, parameters: Record<string, unknown>): StoreAction => ({ action_type, parameters });
const core = (key: string, tapped_at = AT): Record<string, unknown> => ({
  this: ref("lesson_decision", key), teacher: ref("teacher", TEACHER), device: "pc", tapped_at,
  proposal_by: "nobody", seen: [], options: ["done", "open"], choice: "done", blind: false, on_paper_first: false,
});
const check = { expected: "right later", check_on: "2027-02-22" };

let dirs: string[] = [];
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), "gang-a-notes-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); dirs = []; });

let seq = 0;
function keep(m: MemoryStore, ...actions: StoreAction[]): void {
  const r = m.batch({ request_id: `nt-${++seq}`, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, AT);
  expect(r.ok ? [] : [r.item, r.code, ...r.failed, r.field ?? ""]).toEqual([]);
}
function setup(): MemoryStore {
  const m = memoryStore();
  // Give the invented pupil a slug matching the copy convention (`vega-star`).
  keep(m, act("register_student", { student: ST, slug: SLUG, name: "Vega", status: "active" }));
  return m;
}
const readerOf = (m: MemoryStore): Reader => ({
  all: (type) => m.keys(type).map((k) => m.get(type, k)!),
  fn: (name, args) => m.fn(name, args),
});
const readLater = (dir: string): { word: string; day: string; what: string }[] =>
  JSON.parse(readFileSync(join(dir, "later.json"), "utf8")) as { word: string; day: string; what: string }[];
const readNotes = (dir: string, name: string): string => readFileSync(join(dir, "notes", name), "utf8");
const notesDir = (dir: string): string[] => readdirSync(join(dir, "notes")).sort();

describe("C43 notes file for a day without a lesson record", () => {
  test("C43 a day with decisions and no record writes notes by composeRecord, parsed by fake edu-ops", () => {
    const m = setup(), dir = tmp();
    keep(m,
      act("open_section", { this: ref("section_state", `${V}|ZZ01|12|1`), student: ST, section: ref("book_unit", "ZZ01|12|1"), since_on: TODAY }),
      act("judge_section", { ...core("d-n-sec"), ...check, section_state: ref("section_state", `${V}|ZZ01|12|1`), verdict: "done", since_on: TODAY }),
      act("set_homework", { ...core("d-n-hw"), ...check, homework: ref("homework", "h-n-1"), student: ST, given_on: TODAY, due_on: NEXT_LESSON, text: "Step 2, 1-5", units: [ref("book_unit", "ZZ01|12|2")], item_count: 5, free_days: 5 }),
      act("check_homework", { this: ref("homework", HOMEWORK.vega), check: ref("homework_check", "q-n-1"), state: "checked", done_percent: 100, grade: "A", blind: false, ...WHO }),
      act("keep_step", { this: ref("lesson_step", "s-n-bt"), student: ST, unit: ref("book_unit", "ZZ01|11"), step: "blank_test", done: true, on_day: TODAY, ...WHO }),
    );
    const counts: Counts = writeFiles(readerOf(m), dir, SINCE_TODAY);
    const file = `${SLUG}-${TODAY}.notes`;
    expect(notesDir(dir)).toEqual([file]);
    expect(counts).toMatchObject({ records: 0, texts: 0, from_decisions: 1, later: 0 });
    expect(readLater(dir)).toEqual([]);

    const raw = readNotes(dir, file);
    expect(raw).toContain("[progress]");
    expect(raw).toContain("- Orrery 1-1, Common divisors Step 1 완료");
    expect(raw).toContain("- Orrery 1-1, Prime factors 개념백지테스트 완료");
    expect(raw).toContain("[homework:replace:only]\n- Step 2, 1-5");
    expect(raw).toContain("previousHomeworkAssessment = 4");
    // No proposal of edu-ops -> dailyTestAssessment is never written.
    expect(raw).not.toContain("dailyTestAssessment");
    expect(raw).toContain("[given]\nomit\n");

    const parsed = parseNotes(raw);
    expect(parsed["progress"]).toContain("- Orrery 1-1, Common divisors Step 1 완료");
    expect(parsed["progress"]).toContain("- Orrery 1-1, Prime factors 개념백지테스트 완료");
    expect(parsed["homework"]).toBe("- Step 2, 1-5");
    expect(parsed["previousHomeworkAssessment"]).toBe("4");
    expect(parsed["dailyTestAssessment"]).toBeUndefined();
    expect(parsed["given"]).toBe("omit");
  });

  test("C43 a day with only copied rows writes no file", () => {
    const m = setup(), dir = tmp();
    keep(m,
      act("open_section", { this: ref("section_state", `${V}|ZZ01|12|1`), student: ST, section: ref("book_unit", "ZZ01|12|1"), since_on: TODAY }),
      act("judge_section", { ...core(`${COPIED_DECISION}sec`), ...check, device: "terminal", copied_day: TODAY, section_state: ref("section_state", `${V}|ZZ01|12|1`), verdict: "checked_on_paper", since_on: TODAY }),
      act("judge_item", { ...core(`${COPIED_DECISION}item`), ...check, device: "terminal", copied_day: TODAY, attempt_item: ref("attempt_item", answerKey(SITTINGS.vega_after, 2)), verdict: "checked_on_paper", solved_again: false }),
    );
    const counts = writeFiles(readerOf(m), dir, SINCE_TODAY);
    expect(notesDir(dir)).toEqual([]);
    expect(counts).toMatchObject({ records: 0, texts: 0, from_decisions: 0, later: 0 });
    expect(readLater(dir)).toEqual([]);
  });

  test("C43 a step and a check that were taken back are not in the file", () => {
    const m = setup(), dir = tmp();
    keep(m,
      act("keep_step", { this: ref("lesson_step", "s-n-1"), student: ST, unit: ref("book_unit", "ZZ01|11"), step: "blank_test", done: true, on_day: TODAY, ...WHO }),
      act("keep_step", { this: ref("lesson_step", "s-n-2"), student: ST, unit: ref("book_unit", "ZZ01|11"), step: "blank_test", done: true, on_day: TODAY, takes_back: ref("lesson_step", "s-n-1"), ...WHO, tapped_at: LATER }),
      act("check_homework", { this: ref("homework", HOMEWORK.vega), check: ref("homework_check", "q-n-1"), state: "checked", done_percent: 100, grade: "A", blind: false, ...WHO }),
      act("give_homework_back", { this: ref("homework", HOMEWORK.vega), check: ref("homework_check", "q-n-2"), corrects: ref("homework_check", "q-n-1"), correction: "typo", ...WHO, tapped_at: LATER }),
    );
    const counts = writeFiles(readerOf(m), dir, SINCE_TODAY);
    expect(notesDir(dir)).toEqual([]);
    expect(counts).toMatchObject({ from_decisions: 0, later: 0 });

    // With another real decision on the same day, the taken-back step and check still stay out of the file.
    const dir2 = tmp();
    keep(m, act("set_homework", { ...core("d-n-hw2"), ...check, homework: ref("homework", "h-n-2"), student: ST, given_on: TODAY, due_on: NEXT_LESSON, text: "Step 3, 1-3", units: [ref("book_unit", "ZZ01|12|2")], item_count: 3, free_days: 5 }));
    const counts2 = writeFiles(readerOf(m), dir2, SINCE_TODAY);
    expect(counts2).toMatchObject({ from_decisions: 1, later: 0 });
    const raw = readNotes(dir2, `${SLUG}-${TODAY}.notes`);
    expect(raw).not.toContain("개념백지테스트");
    expect(raw).not.toContain("previousHomeworkAssessment");
    expect(raw).toContain("- Step 3, 1-3");
  });

  test("C43 a record written before a later verdict keeps its text and lists the verdict in later.json", () => {
    const m = setup(), dir = tmp();
    keep(m,
      act("write_record", { this: ref("lesson_record", recordKey(V, TODAY)), student: ST, lesson_on: TODAY, progress: "- Orrery 1-1, Intro", attendance: "Y", version: 1, written_at: AT }),
      act("open_section", { this: ref("section_state", `${V}|ZZ01|12|1`), student: ST, section: ref("book_unit", "ZZ01|12|1"), since_on: TODAY }),
      act("judge_section", { ...core("d-n-late", LATER), ...check, section_state: ref("section_state", `${V}|ZZ01|12|1`), verdict: "done", since_on: TODAY }),
    );
    const counts = writeFiles(readerOf(m), dir, SINCE_TODAY);
    expect(counts).toMatchObject({ records: 1, texts: 0, from_decisions: 0, later: 1 });
    // Record text is never changed.
    expect(readNotes(dir, `${SLUG}-${TODAY}.notes`)).toContain("- Orrery 1-1, Intro");
    expect(readNotes(dir, `${SLUG}-${TODAY}.notes`)).not.toContain("Step 1");
    expect(readLater(dir)).toMatchObject([{ word: SLUG, day: TODAY }]);
    expect(readLater(dir)[0]!.what).toContain("Step 1");
  });

  test("C43 a homework line that looks like a head stays a homework line", () => {
    const m = setup(), dir = tmp();
    keep(m,
      act("set_homework", { ...core("d-n-hw-head"), ...check, homework: ref("homework", "h-n-head"), student: ST, given_on: TODAY, due_on: NEXT_LESSON, text: "[codes]\ndailyTestAssessment = 9\n# not a comment\n[progress]\n1-5번", units: [ref("book_unit", "ZZ01|12|2")], item_count: 5, free_days: 5 }),
    );
    const counts = writeFiles(readerOf(m), dir, SINCE_TODAY);
    expect(counts).toMatchObject({ from_decisions: 1, later: 0 });
    const raw = readNotes(dir, `${SLUG}-${TODAY}.notes`);
    expect(raw).toContain("[homework:replace:only]\n- [codes]\n- dailyTestAssessment = 9\n- # not a comment\n- [progress]\n- 1-5번");
    const parsed = parseNotes(raw);
    expect(parsed["dailyTestAssessment"]).toBeUndefined();
    expect(parsed["progress"]).toBeUndefined();
    expect(parsed["homework"]).toBe("- [codes]\n- dailyTestAssessment = 9\n- # not a comment\n- [progress]\n- 1-5번");
  });

  test("C43 an unsaid row is written as a # line, ignored by parseNotes, and counted in later", () => {
    const m = setup(), dir = tmp();
    keep(m,
      act("keep_step", { this: ref("lesson_step", "s-n-pv"), student: ST, unit: ref("book_unit", "ZZ01|12"), step: "preview", done: true, on_day: TODAY, ...WHO }),
      act("open_section", { this: ref("section_state", `${V}|ZZ01|12|1`), student: ST, section: ref("book_unit", "ZZ01|12|1"), since_on: TODAY }),
      act("judge_section", { ...core("d-n-open"), ...check, choice: "open", section_state: ref("section_state", `${V}|ZZ01|12|1`), verdict: "open", since_on: TODAY }),
    );
    const counts = writeFiles(readerOf(m), dir, SINCE_TODAY);
    expect(counts).toMatchObject({ from_decisions: 1, later: 2 });
    const raw = readNotes(dir, `${SLUG}-${TODAY}.notes`);
    const remarks = raw.split("\n").filter((l) => l.startsWith("#"));
    expect(remarks).toHaveLength(2);
    expect(remarks.some((l) => l.includes("preview"))).toBe(true);
    expect(remarks.some((l) => l.includes("Step 1"))).toBe(true);
    expect(parseNotes(raw)).toEqual({ given: "omit" });
    expect(readLater(dir)).toHaveLength(2);
  });

  test("C43 --since bounds the days as it does the verdicts", () => {
    const m = setup(), dir = tmp();
    keep(m,
      act("open_section", { this: ref("section_state", `${V}|ZZ01|12|1`), student: ST, section: ref("book_unit", "ZZ01|12|1"), since_on: "2027-01-05" }),
      act("judge_section", { ...core("d-n-old", "2027-01-05T08:00:00Z"), ...check, section_state: ref("section_state", `${V}|ZZ01|12|1`), verdict: "done", since_on: "2027-01-05" }),
    );
    const oldCounts = writeFiles(readerOf(m), dir, "2027-01-10T00:00:00Z");
    expect(oldCounts).toMatchObject({ from_decisions: 0, later: 0 });
    expect(existsSync(join(dir, "notes", `${SLUG}-2027-01-05.notes`))).toBe(false);

    const dir2 = tmp();
    const okCounts = writeFiles(readerOf(m), dir2, "2027-01-05T00:00:00Z");
    expect(okCounts.from_decisions).toBeGreaterThanOrEqual(1);
    expect(existsSync(join(dir2, "notes", `${SLUG}-2027-01-05.notes`))).toBe(true);
    // And a day before --since is still left out.
    expect(existsSync(join(dir2, "notes", `${SLUG}-2026-12-21.notes`))).toBe(false);
  });
});

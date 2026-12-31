/**
 * K39: `sql_decisions_missing` names homework that stands in a saved record without a decision, and homework that came due and was
 * never looked at. A clinic and a verdict cannot be without one: their actions always write it.
 * One action for the test alone supersedes a decision without a new homework; the function runs as the schema file has it.
 */
import { describe, expect, test } from "bun:test";
import { OTHER_TEACHER, PUPIL_LIST, PUPILS, SEED_TIME, TEACHER } from "../invented/class.ts";
import { seed } from "../invented/play.ts";
import { recordKey, storeRef as ref, studentBookKey } from "../keys.ts";
import { V7_PATH } from "../schema/build.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { MemoryStore } from "../store/memory.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- the schema file is data
interface MissingRow { what: string; student: string; day: string; about: string; label: string }

const v7: Any = await Bun.file(V7_PATH).json();
const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: SEED_TIME } as const;
const COPIED_WHO = { teacher: ref("teacher", TEACHER), device: "terminal", tapped_at: SEED_TIME } as const;

const dec = (key: string, more: Record<string, unknown> = {}) => ({
  this: ref("lesson_decision", key),
  proposal_by: "nobody",
  seen: [],
  options: ["ok"],
  choice: "ok",
  expected: "ok",
  check_on: "2027-02-22",
  blind: false,
  on_paper_first: false,
  ...WHO,
  ...more,
});

/** Build a MemoryStore using the exact v7 schema SQL plus test-only writers for decision-less rows and bare superseding. */
function k39Store(): MemoryStore {
  const schema = structuredClone(v7);
  schema.action_types["_test_supersede"] = {
    description: "Test-only: supersede a decision without creating a replacement homework or paper.",
    parameters: {
      this: { type: { ref: "lesson_decision" }, required: true },
      supersedes: { type: { ref: "lesson_decision" }, required: true },
      kind: { type: { value_type: "decision_kind" }, required: true },
      teacher: { type: { ref: "teacher" }, required: true },
      student: { type: { ref: "student" }, required: true },
    },
    submission_criteria: [],
    rules: [{
      create_object: "lesson_decision",
      set: {
        kind: "$kind", teacher: "$teacher", student: "$student", proposal_by: "nobody", seen: [], options: ["x"], choice: "x",
        blind: false, on_paper_first: false, supersedes: "$supersedes", correction: "changed_mind", device: "pc", tapped_at: SEED_TIME, decided_at: SEED_TIME,
      },
    }],
  };
  const s = new MemoryStore(schema);
  seed(s);
  return s;
}

let seq = 0;
function apply(s: MemoryStore, action_type: string, parameters: Record<string, unknown>): void {
  const r = s.batch({ request_id: `k39-${++seq}`, actions: [{ request_id: "1", action_type, parameters }] }, SEED_TIME);
  expect(r.ok ? "ok" : `${action_type}: ${r.code} ${r.failed.join(",")}`).toBe("ok");
}

function saveRecord(s: MemoryStore, pupil: string, day: string, props: Record<string, unknown>, saved = true): void {
  const key = recordKey(pupil, day);
  apply(s, "write_record", { this: ref("lesson_record", key), student: ref("student", pupil), lesson_on: day, version: 1, written_at: SEED_TIME, ...props });
  if (saved) apply(s, "settle_record", { this: ref("lesson_record", key), state: "on_lms" });
}

function giveHw(s: MemoryStore, hwKey: string, decKey: string, pupil: string, givenOn: string, dueOn: string, more: Record<string, unknown> = {}): void {
  apply(s, "set_homework", {
    ...dec(decKey, more),
    homework: ref("homework", hwKey),
    student: ref("student", pupil),
    given_on: givenOn,
    due_on: dueOn,
    text: `Work ${hwKey}`,
    units: [ref("book_unit", "ZZ01|11|1")],
    item_count: 4,
    free_days: 2,
  });
}

function askMissing(s: MemoryStore, from_on: string, until_on: string, teacher = TEACHER): MissingRow[] {
  return s.fn("sql_decisions_missing", { from_on, until_on, teacher }) as MissingRow[];
}

describe("K39 sql_decisions_missing", () => {
  test("query plan has no correlated subquery", () => {
    const s = memoryStore();
    expect(s.explain("sql_decisions_missing").filter((d) => d.includes("CORRELATED"))).toEqual([]);
  });

  test("homework: saved record with non-empty text missing; empty, draft, kept, d-fr-, copied, left_out, replaced not missing; superseded without replacement missing", () => {
    const s = k39Store();
    const mira = PUPILS.mira.key;

    // Missing: saved with non-empty homework and no homework row.
    saveRecord(s, mira, "2027-01-02", { homework: "Step 1, items 1-4" });
    // Not missing: empty / whitespace homework text.
    saveRecord(s, mira, "2027-01-03", { homework: "   \t\n\u00a0" });
    // Not missing: draft record (not on_lms).
    saveRecord(s, mira, "2027-01-04", { homework: "Draft text" }, false);
    // Not missing: covered by a normal set_homework decision.
    saveRecord(s, mira, "2027-01-05", { homework: "Normal hw" });
    giveHw(s, "h-k39-norm", "d-k39-hw-norm", mira, "2027-01-05", "2027-01-07");
    // Not missing: covered by a from-record homework (d-fr-).
    saveRecord(s, mira, "2027-01-06", { homework: "From-record hw" });
    giveHw(s, "h-k39-fr", "d-fr-k39-hw01", mira, "2027-01-06", "2027-01-08", { device: "read_back" });
    // Not missing: covered by a copied homework (d-copy-).
    saveRecord(s, mira, "2027-01-07", { homework: "Copied hw" });
    giveHw(s, "h-k39-copy", "d-copy-k39hw1", mira, "2027-01-07", "2027-01-09", { ...COPIED_WHO, copied_day: "2027-01-07" });
    // Not missing: left out / waived.
    saveRecord(s, mira, "2027-01-08", { homework: "Left out hw" });
    apply(s, "leave_out", { this: ref("left_out", `homework|${recordKey(mira, "2027-01-08")}`), what: "homework", object: recordKey(mira, "2027-01-08"), student: ref("student", mira), on_day: "2027-01-08", in_force: true, ...WHO });
    // Missing: homework decision superseded without a replacement homework.
    saveRecord(s, mira, "2027-01-09", { homework: "Superseded orphan" });
    giveHw(s, "h-k39-sup", "d-k39-hw-sup", mira, "2027-01-09", "2027-01-12");
    apply(s, "_test_supersede", { this: ref("lesson_decision", "d-k39-hw-sup-2"), supersedes: ref("lesson_decision", "d-k39-hw-sup"), kind: "set_homework", teacher: ref("teacher", TEACHER), student: ref("student", mira) });
    // Not missing: homework decision superseded AND replaced by a new kept homework.
    saveRecord(s, mira, "2027-01-10", { homework: "Superseded replaced" });
    giveHw(s, "h-k39-rep1", "d-k39-hw-rep1", mira, "2027-01-10", "2027-01-12");
    giveHw(s, "h-k39-rep2", "d-k39-hw-rep2", mira, "2027-01-10", "2027-01-14", { supersedes: ref("lesson_decision", "d-k39-hw-rep1"), correction: "changed_mind" });
    // Outside window: before and after.
    saveRecord(s, mira, "2026-12-31", { homework: "Too early" });
    saveRecord(s, mira, "2027-01-20", { homework: "Too late" });

    const hwRows = askMissing(s, "2027-01-01", "2027-01-15").filter((r) => r.what === "homework");
    expect(hwRows).toEqual([
      { what: "homework", student: mira, day: "2027-01-02", about: `lesson_record:${recordKey(mira, "2027-01-02")}`, label: "Step 1, items 1-4" },
      { what: "homework", student: mira, day: "2027-01-09", about: `lesson_record:${recordKey(mira, "2027-01-09")}`, label: "Superseded orphan" },
    ]);
  });

  test("check: unchecked homework with later ungraded non-absent record missing; checked, excused, graded, absent, no next record, copied, superseded, left_out not missing; d-fr- unchecked missing", () => {
    const s = k39Store();
    const rigel = PUPILS.rigel.key;
    const mira = PUPILS.mira.key;
    const deneb = PUPILS.deneb.key;
    const spica = PUPILS.spica.key;
    const vega = PUPILS.vega.key;
    const altair = PUPILS.altair.key;

    // 1. Missing: unchecked, later record present and ungraded ('-1').
    giveHw(s, "h-k39-chk-miss", "d-k39-chk-miss", rigel, "2027-01-02", "2027-01-04");
    saveRecord(s, rigel, "2027-01-04", { attendance: "Y", previous_homework: "-1" });

    // 2. Missing: given back via give_homework_back, later record ungraded.
    giveHw(s, "h-k39-chk-back", "d-k39-chk-back", mira, "2027-01-02", "2027-01-05");
    saveRecord(s, mira, "2027-01-05", { attendance: "Y", previous_homework: "" });
    apply(s, "check_homework", { this: ref("homework", "h-k39-chk-back"), check: ref("homework_check", "q-k39-back-1"), state: "checked", done_percent: 100, not_done: [], blind: false, ...WHO });
    apply(s, "give_homework_back", { this: ref("homework", "h-k39-chk-back"), check: ref("homework_check", "q-k39-back-2"), corrects: ref("homework_check", "q-k39-back-1"), correction: "typo", ...WHO });

    // 3. Missing: from-record homework (d-fr-) unchecked with later ungraded record.
    giveHw(s, "h-k39-chk-fr", "d-fr-k39chk01", deneb, "2027-01-02", "2027-01-06", { device: "read_back" });
    saveRecord(s, deneb, "2027-01-06", { attendance: "Y", previous_homework: "-1" });

    // 4. Not missing: checked.
    giveHw(s, "h-k39-chk-ok", "d-k39-chk-ok", spica, "2027-01-02", "2027-01-04");
    saveRecord(s, spica, "2027-01-04", { attendance: "Y", previous_homework: "-1" });
    apply(s, "check_homework", { this: ref("homework", "h-k39-chk-ok"), check: ref("homework_check", "q-k39-ok"), state: "checked", done_percent: 80, not_done: ["4"], blind: false, ...WHO });

    // 5. Not missing: excused.
    giveHw(s, "h-k39-chk-exc", "d-k39-chk-exc", vega, "2027-01-02", "2027-01-04");
    saveRecord(s, vega, "2027-01-04", { attendance: "Y", previous_homework: "-1" });
    apply(s, "check_homework", { this: ref("homework", "h-k39-chk-exc"), check: ref("homework_check", "q-k39-exc"), state: "excused", absent_reason: "ill", blind: false, ...WHO });

    // 6. Not missing: later record gives grade.
    giveHw(s, "h-k39-chk-grd", "d-k39-chk-grd", altair, "2027-01-02", "2027-01-04");
    saveRecord(s, altair, "2027-01-04", { attendance: "Y", previous_homework: "4" });

    // 7. Not missing: later record absent.
    giveHw(s, "h-k39-chk-abs", "d-k39-chk-abs", rigel, "2027-01-05", "2027-01-07");
    saveRecord(s, rigel, "2027-01-07", { attendance: "N", previous_homework: "-1" });

    // 8. Not missing: no later record.
    giveHw(s, "h-k39-chk-none", "d-k39-chk-none", rigel, "2027-01-08", "2027-01-10");

    // 9. Not missing: copied homework (d-copy-).
    giveHw(s, "h-k39-chk-copy", "d-copy-k39c1", mira, "2027-01-06", "2027-01-08", { ...COPIED_WHO, copied_day: "2027-01-06" });
    saveRecord(s, mira, "2027-01-08", { attendance: "Y", previous_homework: "-1" });

    // 10. Not missing: superseded homework.
    giveHw(s, "h-k39-chk-sup", "d-k39-chk-sup", deneb, "2027-01-07", "2027-01-09");
    saveRecord(s, deneb, "2027-01-09", { attendance: "Y", previous_homework: "-1" });
    apply(s, "_test_supersede", { this: ref("lesson_decision", "d-k39-chk-sup-2"), supersedes: ref("lesson_decision", "d-k39-chk-sup"), kind: "set_homework", teacher: ref("teacher", TEACHER), student: ref("student", deneb) });

    // 11. Not missing: left_out homework (use spica to avoid triggering seeded altair/vega homework on 2027-01-11).
    giveHw(s, "h-k39-chk-left", "d-k39-chk-left", spica, "2027-01-07", "2027-01-09");
    saveRecord(s, spica, "2027-01-09", { attendance: "Y", previous_homework: "-1" });
    apply(s, "leave_out", { this: ref("left_out", `homework|${recordKey(spica, "2027-01-07")}`), what: "homework", object: recordKey(spica, "2027-01-07"), student: ref("student", spica), on_day: "2027-01-09", in_force: true, ...WHO });

    // 12. Outside window.
    giveHw(s, "h-k39-chk-out", "d-k39-chk-out", spica, "2027-01-12", "2027-01-20");
    saveRecord(s, spica, "2027-01-20", { attendance: "Y", previous_homework: "-1" });

    const checkRows = askMissing(s, "2027-01-01", "2027-01-15").filter((r) => r.what === "check");
    expect(checkRows).toEqual([
      { what: "check", student: rigel, day: "2027-01-04", about: "homework:h-k39-chk-miss", label: "Work h-k39-chk-miss" },
      { what: "check", student: mira, day: "2027-01-05", about: "homework:h-k39-chk-back", label: "Work h-k39-chk-back" },
      { what: "check", student: deneb, day: "2027-01-06", about: "homework:h-k39-chk-fr", label: "Work h-k39-chk-fr" },
    ]);
  });

  test("teacher isolation: another teacher's pupil is excluded from t-1 and shown for t-2", () => {
    const s = k39Store();
    const other = "p-invented-99";
    apply(s, "register_student", { student: ref("student", other), slug: other, name: "Lyra 리라", student_id: "900000000099", status: "active", surface: "other teacher" });
    apply(s, "enroll_student", { this: ref("enrollment", `${other}|${OTHER_TEACHER}|2026-09-07`), student: ref("student", other), teacher: ref("teacher", OTHER_TEACHER), class_label: "Other", part: 1, weekdays: ["mon"], from_on: "2026-09-07" });
    apply(s, "give_book", { this: ref("student_book", studentBookKey(other, "ZZ01")), student: ref("student", other), edition: ref("book_edition", "ZZ01"), role: "main", from_on: "2026-09-07", at_unit: ref("book_unit", "ZZ01|11") });
    saveRecord(s, other, "2027-01-04", { homework: "Other teacher hw" });
    giveHw(s, "h-k39-other", "d-k39-other", other, "2027-01-02", "2027-01-04");

    expect(askMissing(s, "2027-01-01", "2027-01-15", TEACHER)).toEqual([]);
    expect(askMissing(s, "2027-01-01", "2027-01-15", OTHER_TEACHER)).toEqual([
      { what: "check", student: other, day: "2027-01-04", about: "homework:h-k39-other", label: "Work h-k39-other" },
      { what: "homework", student: other, day: "2027-01-04", about: `lesson_record:${recordKey(other, "2027-01-04")}`, label: "Other teacher hw" },
    ]);
  });

  test("limit 200 and deterministic oldest-first order", () => {
    const s = k39Store();
    const pupils = PUPIL_LIST.slice(0, 5).map((p) => p.key);
    for (let d = 0; d < 45; d++) {
      const day = new Date(Date.parse("2026-10-01T00:00:00Z") + d * 86_400_000).toISOString().slice(0, 10);
      for (const p of pupils) saveRecord(s, p, day, { homework: `Hw ${day}` });
    }
    const first = askMissing(s, "2026-10-01", "2026-12-31");
    const second = askMissing(s, "2026-10-01", "2026-12-31");
    expect(first).toHaveLength(200);
    expect(first).toEqual(second);
    expect(first[0]!.day).toBe("2026-10-01");
    expect(first.at(-1)!.day).toBe("2026-11-09");
    const sorted = [...first].sort((a, b) => a.day.localeCompare(b.day) || a.student.localeCompare(b.student) || a.what.localeCompare(b.what) || a.about.localeCompare(b.about));
    expect(first).toEqual(sorted);
  });
});

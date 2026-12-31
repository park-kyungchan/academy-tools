/**
 * K43.2: a set_homework decision whose homework has a standing check (not 'given'), or whose result
 * can be read from the pupil's next lesson record as sql_homework_results does it, is not due.
 * Invented pupils only.
 */
import { describe, expect, test } from "bun:test";
import { PUPILS, SEED_TIME, TEACHER } from "../invented/class.ts";
import { recordKey, storeRef as ref } from "../keys.ts";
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

function giveHw(s: ReturnType<typeof memoryStore>, id: string, pupil: string, givenOn: string, dueOn: string, unit: string): void {
  const r = s.batch({
    request_id: `hw-${id}`,
    actions: [{
      request_id: "1",
      action_type: "set_homework",
      parameters: {
        ...dec(`d-${id}`, { tapped_at: `${givenOn}T08:00:00Z` }),
        homework: ref("homework", id),
        student: ref("student", pupil),
        given_on: givenOn,
        due_on: dueOn,
        text: `Work ${id}`,
        units: [ref("book_unit", unit)],
        item_count: 6,
        free_days: 2,
      },
    }],
  }, `${givenOn}T08:00:00Z`);
  expect(r.ok).toBe(true);
}

function writeRecord(s: ReturnType<typeof memoryStore>, pupil: string, day: string, props: Record<string, unknown>): void {
  const key = recordKey(pupil, day);
  const r = s.batch({
    request_id: `rec-${pupil}-${day}`,
    actions: [
      { request_id: "1", action_type: "write_record", parameters: { this: ref("lesson_record", key), student: ref("student", pupil), lesson_on: day, version: 1, written_at: SEED_TIME, ...props } },
      { request_id: "2", action_type: "settle_record", parameters: { this: ref("lesson_record", key), state: "on_lms" } },
    ],
  }, SEED_TIME);
  expect(r.ok).toBe(true);
}

function dueKeys(s: ReturnType<typeof memoryStore>, today: string, teacher = TEACHER): string[] {
  const rows = s.fn("sql_decisions_due", { today, teacher }) as { key: string }[];
  return rows.map((r) => r.key);
}

describe("K43.2 graded homework leaves the due list", () => {
  test("checked, excused, and graded in the next record are not due; neither stays due; count matches list", () => {
    const s = memoryStore();
    const altair = PUPILS.altair.key;
    const vega = PUPILS.vega.key;
    const mira = PUPILS.mira.key;
    const deneb = PUPILS.deneb.key;
    const today = "2027-02-01";

    // 1. Checked homework: not due.
    giveHw(s, "hw-checked", altair, "2027-01-11", "2027-01-18", "ZZ01|21|1");
    expect(s.batch({
      request_id: "chk-checked",
      actions: [{
        request_id: "1",
        action_type: "check_homework",
        parameters: { this: ref("homework", "hw-checked"), check: ref("homework_check", "q-checked"), state: "checked", done_percent: 90, grade: "4", blind: false, ...WHO },
      }],
    }, SEED_TIME).ok).toBe(true);

    // 2. Excused homework: not due.
    giveHw(s, "hw-excused", altair, "2027-01-12", "2027-01-18", "ZZ01|21|1");
    expect(s.batch({
      request_id: "chk-excused",
      actions: [{
        request_id: "1",
        action_type: "check_homework",
        parameters: { this: ref("homework", "hw-excused"), check: ref("homework_check", "q-excused"), state: "excused", absent_reason: "ill", blind: false, ...WHO },
      }],
    }, SEED_TIME).ok).toBe(true);

    // 3. Unchecked homework, graded in the pupil's next record: not due.
    giveHw(s, "hw-record", vega, "2027-01-11", "2027-01-18", "ZZ01|11|1");
    writeRecord(s, vega, "2027-01-18", { attendance: "Y", previous_homework: "3" });

    // 4. Unchecked homework, no next record: due.
    giveHw(s, "hw-open", mira, "2027-01-11", "2027-01-18", "ZZ01|11|1");

    // 5. Unchecked homework, next record absent ('N') even with a grade: due.
    giveHw(s, "hw-absent", deneb, "2027-01-11", "2027-01-18", "ZZ02|10|1");
    writeRecord(s, deneb, "2027-01-18", { attendance: "N", previous_homework: "4" });

    // 6. Unchecked homework, next record ungraded ('-1') even though a later one has a grade: due.
    const rigel = PUPILS.rigel.key;
    giveHw(s, "hw-minus-one", rigel, "2027-01-11", "2027-01-18", "ZZ01|21|1");
    writeRecord(s, rigel, "2027-01-18", { attendance: "Y", previous_homework: "-1" });
    writeRecord(s, rigel, "2027-01-20", { attendance: "Y", previous_homework: "4" });

    // 7. Checked then given back (state 'given'), no next record: due again.
    giveHw(s, "hw-given-back", altair, "2027-01-14", "2027-01-18", "ZZ01|21|1");
    expect(s.batch({
      request_id: "chk-gb",
      actions: [{
        request_id: "1",
        action_type: "check_homework",
        parameters: { this: ref("homework", "hw-given-back"), check: ref("homework_check", "q-gb1"), state: "checked", done_percent: 50, blind: false, ...WHO },
      }],
    }, SEED_TIME).ok).toBe(true);
    expect(s.batch({
      request_id: "give-back",
      actions: [{
        request_id: "1",
        action_type: "give_homework_back",
        parameters: { this: ref("homework", "hw-given-back"), check: ref("homework_check", "q-gb2"), corrects: ref("homework_check", "q-gb1"), correction: "typo", ...WHO },
      }],
    }, SEED_TIME).ok).toBe(true);

    const keys = dueKeys(s, today);
    expect(keys).not.toContain("d-hw-checked");
    expect(keys).not.toContain("d-hw-excused");
    expect(keys).not.toContain("d-hw-record");
    expect(keys).toContain("d-hw-open");
    expect(keys).toContain("d-hw-absent");
    expect(keys).toContain("d-hw-minus-one");
    expect(keys).toContain("d-hw-given-back");

    // Non-homework decisions remain unaffected (seeded judge_section decision d-invented-done-1).
    expect(keys).toContain("d-invented-done-1");

    // sql_due_count and sql_decisions_due agree.
    expect(s.fn("sql_due_count", { teacher: TEACHER, today })).toBe(keys.length);
  });
});

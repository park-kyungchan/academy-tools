/**
 * K51: the page has no act that clears a code on the LMS (R35).
 * An emptied dailyTestAssessment or previousHomeworkAssessment is left out of content so the LMS keeps what it has;
 * content never holds "-1", and `beside.codes_on_lms` reports only "stays" or "writes".
 * Invented pupils only.
 */
import { expect, test } from "bun:test";
import { EFFECT_RULES } from "../effect/rules.ts";
import { PUPILS, SEED_TIME, TEACHER, TODAY } from "../invented/class.ts";
import type { PlannedPress } from "../invented/day.ts";
import { NOTHING_READ } from "../invented/play.ts";
import { draftOf } from "../job/drawn.ts";
import type { Draft } from "../job/kind.ts";
import { effectOf, jobOf } from "../job/registry.ts";
import { recordKey, storeRef } from "../keys.ts";
import { recordContent } from "../store/content.ts";
import { fromPress } from "../store/from-press.ts";
import type { EffectKind } from "../vocabulary.ts";
import { Rig } from "./rig.ts";

type CodeField = "dailyTestAssessment" | "previousHomeworkAssessment";
type CodeProp = "daily_test" | "previous_homework";
type Codes = { dailyTestAssessment?: string; previousHomeworkAssessment?: string; attendance?: string };
type CodeOnLms = { field: CodeField; on_lms: string; this_save: "stays" | "writes"; text: string };
type RecordDraft = Draft<Codes> & { beside: { recounted: { key: string; text: string }[]; toKeep: { key: string; text: string }[]; codes_on_lms: CodeOnLms[] } };

const job = jobOf("daily_record")!;
const recordEffect = effectOf("daily_record", "daily_record");
const V = PUPILS.vega.key;
const LMS = PUPILS.vega.lms;
const REC_KEY = recordKey(V, TODAY);
const REC_REF = `lesson_record:${REC_KEY}`;
const ROW_KEY = `${LMS}|${TODAY}`;
const input = { student: V, lms: LMS, day: TODAY, first_day: false };

const row = (codes: Codes) => ({
  records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: Object.entries({ progress: "- a", attendance: "Y", ...codes }).map(([field, value]) => ({ field, value })) }],
});
const TEST = "lms:920000000701";
const testRow80 = { key: TEST, kind: "daily_test", section: "", paper_no: "701", day_known: 1, ungraded: 0, points: "", lms_points: "80", marked_wrong: 0, items: 4, wrong: 1, paper_only: 0 };
const toldRow80 = { what: "daily_test", key: TEST, unit: "", text: "80", state: "marked", n: "", copied: 0, title: "Prime factors", book: "Orrery 1-1", level: "basic", unit_title: "", paper_no: "701", wrong: "1", old: "0", corrected: "" };
const proposalWithSources = (sources: string[] = [TEST]) => ({
  suggestions: [{ field: "dailyTestAssessment", value: sources.length ? "8" : "0", sources, needsTeacher: false }],
  proposedNotices: [],
  diff: [],
});

/** The three K51 sentences as one pure function. */
function expectedCode(a: {
  field: CodeField;
  stored: string | undefined;
  own: boolean;
  givenBack: boolean;
  touched: boolean;
  lms: string;
  draft: string;
  edit: string | undefined;
}): string | undefined {
  const his = a.touched || (a.own && !a.givenBack);
  const kept = a.stored !== undefined && a.stored !== "" && a.stored !== "-1" ? a.stored : undefined;
  // 2. He emptied the field.
  if (a.edit === "" || a.edit === "-1") return undefined;
  // 1. He chose a value.
  if (a.edit !== undefined) return a.edit;
  if (his) return kept;
  // 3. He touched nothing: draft's value (daily test "0" is left out while the LMS has another code).
  if (a.draft !== "" && !(a.field === "dailyTestAssessment" && a.draft === "0" && a.lms !== "" && a.lms !== "0")) return a.draft;
  return undefined;
}

/** Writes a record via `fromPress` with `write_record`, just as `writeRecordPress` in the screen model sends it. */
function writeOne(rig: Rig, tap: string, text: Record<string, string>, own_fields: string[], given_back?: string[]): void {
  const sees = rig.store.get("lesson_record", REC_KEY) ? [REC_REF] : [];
  const a = rig.send({ do: "write_record", tap, device: "pc", student: V, day: TODAY, text, own_fields, ...(given_back ? { given_back } : {}) } as unknown as PlannedPress, sees);
  expect(a).toMatchObject({ is: "kept" });
}

/** Reads real facts straight from the rig's store. */
function realFacts(rig: Rig, lmsRow: Record<string, string>, more: Record<string, unknown> = {}) {
  return {
    record: rig.store.get("lesson_record", REC_KEY),
    row: { records: [{ lessonDate: TODAY, recordStatus: "observed", reportState: "not_created", fields: Object.entries(lmsRow).map(([field, value]) => ({ field, value })) }] },
    decided: rig.store.fn("sql_decisions_of_day", { student: V, from_at: "2027-01-10T15:00:00Z", until_at: "2027-01-11T15:00:00Z" }),
    day_told: rig.store.fn("sql_day_told", { student: V, day: TODAY }),
    tests: rig.store.fn("sql_tests_of_day", { student: V, day: TODAY }),
    reminders: [],
    calendar: [],
    records_past: rig.store.fn("sql_records_past", { student: V, before_day: TODAY }),
    proposal: proposalWithSources([]),
    ...more,
  };
}

/** Checks that `job.beside` (validated by `besideShape`) carries the same `codes_on_lms` as the draft. */
function look(rig: Rig, lmsRow: Record<string, string>, edits: Record<string, unknown> = {}, more: Record<string, unknown> = {}, first_day = false): RecordDraft {
  const f = realFacts(rig, lmsRow, more);
  const d = draftOf(job, { ...input, first_day }, f, edits) as RecordDraft;
  const parsed = job.besideShape!.parse(job.beside!(d, f)) as { codes_on_lms: CodeOnLms[] };
  expect(parsed.codes_on_lms).toEqual(d.beside.codes_on_lms);
  return d;
}

/** Keeps what `toKeep` says once, verifies the second look has empty `toKeep` and `recounted`, and approves through `fromPress` + fake `edu-ops`. */
async function agreeAndApprove(rig: Rig, tap: string, lmsRow: Record<string, string>, edits: Record<string, unknown> = {}, more: Record<string, unknown> = {}, first_day = false): Promise<Record<string, string>> {
  const d1 = look(rig, lmsRow, edits, more, first_day);
  if (d1.beside.toKeep.length > 0) {
    expect(rig.fill(d1, `${tap}-fill`)).toBe(true);
    const d2 = look(rig, lmsRow, edits, more, first_day);
    expect([d2.beside.toKeep, d2.beside.recounted]).toEqual([[], []]);
  }
  rig.world.rows[ROW_KEY] = { ...lmsRow };
  const p = await rig.press("daily_record", tap, { ...input, first_day }, edits);
  expect(p).toMatchObject({ is: "kept" });
  const end = await rig.round(tap);
  expect(end.state).toBe("confirmed");
  return (rig.world.rows[ROW_KEY] ?? {}) as Record<string, string>;
}

/** Seeds a 90-point daily test sitting on TODAY (no wrong-marked answers yet, so store gives "9"). */
function seedTest90(rig: Rig): void {
  rig.keep({
    action_type: "read_sitting",
    parameters: {
      this: storeRef("sitting", TEST), student: storeRef("student", V), label: "Prime factors",
      kind: "daily_test", date_state: "known", taken_on: TODAY, read_at: SEED_TIME,
      try_state: "first", items_total: 4, items_wrong: 1, grading: "graded", lms_points: "90", lms_paper_no: "701",
    },
  });
  rig.keep({
    action_type: "read_answer",
    parameters: {
      this: storeRef("attempt_item", `${TEST}|1`), student: storeRef("student", V), sitting: storeRef("sitting", TEST),
      number: 1, label: "1", result: "wrong", try_state: "first", help: "unknown", grading: "graded", opened_on: TODAY,
    },
  });
}

test("K51 content refuses -1 for dailyTestAssessment and previousHomeworkAssessment; recordContent drops -1 like empty", () => {
  const base = { progress: "- a", homework: "", lessonMemo: "" };
  expect(recordEffect.content.safeParse({ ...base, dailyTestAssessment: "-1" }).success).toBe(false);
  expect(recordEffect.content.safeParse({ ...base, previousHomeworkAssessment: "-1" }).success).toBe(false);
  expect(recordEffect.content.safeParse({ ...base, dailyTestAssessment: "0", previousHomeworkAssessment: "5" }).success).toBe(true);
  expect(job.edits.safeParse({ dailyTestAssessment: "", previousHomeworkAssessment: "" }).success).toBe(true);
  expect(job.edits.safeParse({ dailyTestAssessment: "-1", previousHomeworkAssessment: "-1" }).success).toBe(true);

  const empty = recordContent({ progress: "- a", homework: "", lesson_memo: "" });
  expect(recordContent({ progress: "- a", homework: "", lesson_memo: "", daily_test: "", previous_homework: "" })).toEqual(empty);
  expect(recordContent({ progress: "- a", homework: "", lesson_memo: "", daily_test: "-1", previous_homework: "-1" })).toEqual(empty);
});

test("K51 a: page writes 9, he empties it, saves -> LMS still 9, next look quiet, memo saves again", async () => {
  const rig = new Rig();
  seedTest90(rig);
  writeOne(rig, "tap-k51-a1", { progress: "- First lesson" }, ["progress"]);
  writeOne(rig, "tap-k51-a2", { attendance: "Y" }, ["attendance"]);
  writeOne(rig, "tap-k51-a3", { daily_test: "9" }, []);
  const saved = await agreeAndApprove(rig, "tap-k51-a4", { progress: "- First lesson", attendance: "Y", dailyTestAssessment: "9" });
  expect(saved.dailyTestAssessment).toBe("9");

  // Emptying via edit leaves content undefined and codes_on_lms says stays.
  const emptiedEdit = look(rig, saved, { dailyTestAssessment: "" });
  expect(emptiedEdit.content.dailyTestAssessment).toBeUndefined();
  expect(emptiedEdit.beside.codes_on_lms).toEqual([{ field: "dailyTestAssessment", on_lms: "9", this_save: "stays", text: "" }]);

  // Persisted as his emptied field: LMS still keeps 9 on save.
  writeOne(rig, "tap-k51-a5", { daily_test: "" }, ["daily_test"]);
  const afterEmpty = await agreeAndApprove(rig, "tap-k51-a6", saved);
  expect(afterEmpty.dailyTestAssessment).toBe("9");

  // Next look is quiet and memo can be saved again with 9 untouched.
  const quiet = look(rig, afterEmpty);
  expect([quiet.content.dailyTestAssessment, quiet.beside.toKeep, quiet.beside.recounted, quiet.stops]).toEqual([undefined, [], [], []]);
  expect(quiet.beside.codes_on_lms).toEqual([{ field: "dailyTestAssessment", on_lms: "9", this_save: "stays", text: "" }]);

  writeOne(rig, "tap-k51-a7", { lesson_memo: "- Follow-up memo" }, ["lesson_memo"]);
  const afterMemo = await agreeAndApprove(rig, "tap-k51-a8", afterEmpty);
  expect([afterMemo.lessonMemo, afterMemo.dailyTestAssessment]).toEqual(["- Follow-up memo", "9"]);
});

test("K51 b: terminal 9 and 4, he edits only the memo -> both stay", async () => {
  const rig = new Rig();
  rig.keep(
    { action_type: "write_record", parameters: { this: storeRef("lesson_record", REC_KEY), student: storeRef("student", V), lesson_on: TODAY, progress: "- From terminal", attendance: "Y", daily_test: "9", previous_homework: "4", version: 1, written_at: SEED_TIME } },
    { action_type: "settle_record", parameters: { this: storeRef("lesson_record", REC_KEY), state: "on_lms" } },
  );
  writeOne(rig, "tap-k51-b1", { lesson_memo: "- Memo only" }, ["lesson_memo"]);
  const lms = { progress: "- From terminal", attendance: "Y", dailyTestAssessment: "9", previousHomeworkAssessment: "4" };
  const d = look(rig, lms);
  expect([d.content.dailyTestAssessment, d.content.previousHomeworkAssessment]).toEqual([undefined, "4"]);
  expect(d.beside.codes_on_lms).toEqual([
    { field: "dailyTestAssessment", on_lms: "9", this_save: "stays", text: "" },
    { field: "previousHomeworkAssessment", on_lms: "4", this_save: "writes", text: "4" },
  ]);
  const after = await agreeAndApprove(rig, "tap-k51-b2", lms);
  expect([after.lessonMemo, after.dailyTestAssessment, after.previousHomeworkAssessment]).toEqual(["- Memo only", "9", "4"]);
});

test("K51 c: keep_there after a differing plan, then a colleague's 4 -> stays, and memo can be saved", async () => {
  const rig = new Rig();
  writeOne(rig, "tap-k51-c1", { progress: "- Ours" }, ["progress"]);
  writeOne(rig, "tap-k51-c2", { daily_test: "9" }, ["daily_test"]);
  writeOne(rig, "tap-k51-c3", { previous_homework: "3" }, ["previous_homework"]);

  const rec = rig.store.get("lesson_record", REC_KEY)!;
  const digest = "e".repeat(64);
  const made = fromPress(
    { do: "keep_there", tap: "tap-k51-c4", device: "pc", at: rig.time(), what: "lesson_record", object: REC_KEY, digest, saw: { [REC_REF]: rec.revision } },
    {
      teacher: TEACHER, now: rig.time(), find: (t, k) => rig.store.get(t, k), ...NOTHING_READ,
      there: (what, obj) => (what === "lesson_record" && obj === REC_KEY ? { digest, fields: { progress: "- On LMS" } } : null),
      was: (t, k, r) => rig.store.was(t, k, r), ask: (fn, args) => rig.store.fn(fn, args), ruleOf: (k) => EFFECT_RULES[k as EffectKind], draft: () => null,
    },
  );
  expect(made.ok).toBe(true);
  if (made.ok) rig.keep(...made.batch.actions.map(({ request_id: _r, ...a }) => a));
  expect(rig.store.get("lesson_record", REC_KEY)?.props["daily_test"]).toBe("-1");
  expect(rig.store.get("lesson_record", REC_KEY)?.props["previous_homework"]).toBe("-1");

  const colleague = { progress: "- On LMS", dailyTestAssessment: "4", previousHomeworkAssessment: "4" };
  const d = look(rig, colleague);
  expect([d.content.dailyTestAssessment, d.content.previousHomeworkAssessment, d.beside.toKeep, d.beside.recounted]).toEqual([undefined, undefined, [], []]);
  expect(d.beside.codes_on_lms).toEqual([
    { field: "dailyTestAssessment", on_lms: "4", this_save: "stays", text: "" },
    { field: "previousHomeworkAssessment", on_lms: "4", this_save: "stays", text: "" },
  ]);
  const after = await agreeAndApprove(rig, "tap-k51-c5", colleague);
  expect([after.dailyTestAssessment, after.previousHomeworkAssessment]).toEqual(["4", "4"]);

  writeOne(rig, "tap-k51-c6", { lesson_memo: "- After colleague" }, ["lesson_memo"]);
  const afterMemo = await agreeAndApprove(rig, "tap-k51-c7", after);
  expect([afterMemo.lessonMemo, afterMemo.dailyTestAssessment, afterMemo.previousHomeworkAssessment]).toEqual(["- After colleague", "4", "4"]);
});

test("K51 table: all combinations of stored, own, given_back, touched, LMS, draft, edit, first_day for both fields", () => {
  const fields: readonly [CodeField, CodeProp][] = [
    ["dailyTestAssessment", "daily_test"],
    ["previousHomeworkAssessment", "previous_homework"],
  ];
  const storedValues = [undefined, "", "-1", "9"] as const;
  const bools = [false, true] as const;
  const lmsValues = ["", "4", "9"] as const;
  const draftValues = ["", "0", "8"] as const;
  const editValues = [undefined, "", "-1", "7"] as const;

  let cases = 0;
  for (const [field, prop] of fields) {
    const firstDays = field === "previousHomeworkAssessment" ? bools : ([false] as const);
    for (const stored of storedValues) {
      for (const own of bools) {
        for (const givenBack of bools) {
          for (const touched of bools) {
            for (const lms of lmsValues) {
              for (const draft of draftValues) {
                for (const edit of editValues) {
                  for (const firstDay of firstDays) {
                    cases++;
                    const storedCode = field === "previousHomeworkAssessment" && stored === "9" ? "2" : stored;
                    const editCode = field === "previousHomeworkAssessment" && edit === "7" ? "5" : edit;
                    const props: Record<string, unknown> = {
                      progress: "- a", attendance: "Y",
                      own_fields: own ? ["progress", prop] : ["progress"],
                      ...(storedCode !== undefined ? { [prop]: storedCode } : {}),
                    };
                    const lmsCodes: Codes = lms !== "" ? { [field]: lms } : {};
                    const draftCode = field === "previousHomeworkAssessment" && draft === "8" ? "3" : draft;
                    const day_told = field === "dailyTestAssessment"
                      ? (draftCode === "8" ? [toldRow80] : [])
                      : (draftCode !== "" ? [{ what: "check", key: "hw-1", unit: "", text: draftCode, state: "done", n: "", copied: 0, title: "", book: "", level: "", unit_title: "", paper_no: "", wrong: "", old: "", corrected: "" }] : []);
                    const tests = field === "dailyTestAssessment" && draftCode === "8" ? [testRow80] : [];
                    const proposal = field === "dailyTestAssessment"
                      ? (draftCode === "" ? { refused: "dailyrecord_rules_failed" } : draftCode === "0" ? proposalWithSources([]) : proposalWithSources([TEST]))
                      : { suggestions: [], proposedNotices: [], diff: [] };
                    const f = {
                      record: { key: REC_KEY, revision: "r1", props },
                      row: row(lmsCodes),
                      decided: [], day_told, tests, reminders: [], calendar: [], records_past: [], proposal,
                    };
                    const e: Record<string, unknown> = {
                      ...(editCode !== undefined ? { [field]: editCode } : {}),
                      ...(givenBack ? { given_back: [field] } : {}),
                      ...(touched ? { touched: [field] } : {}),
                    };
                    const d = draftOf(job, { ...input, first_day: firstDay }, f, e) as RecordDraft;
                    const got = d.content[field];
                    const label = JSON.stringify({ field, stored: storedCode, own, givenBack, touched, lms, draft: draftCode, edit: editCode, firstDay });

                    // Content never holds "-1" and satisfies the effect content schema.
                    expect({ label, minusOne: got === "-1" }).toEqual({ label, minusOne: false });
                    expect({ label, ok: recordEffect.content.safeParse(d.content).success }).toEqual({ label, ok: true });

                    // Matches the three K51 sentences (first day leaves homework draft out; choosing one still stops).
                    const effectiveDraft = firstDay && field === "previousHomeworkAssessment" ? "" : draftCode;
                    const expected = expectedCode({ field, stored: storedCode, own, givenBack, touched, lms, draft: effectiveDraft, edit: editCode });
                    expect({ label, got }).toEqual({ label, got: expected });
                    if (firstDay && field === "previousHomeworkAssessment") {
                      expect({ label, stop: d.stops.includes("first_day_has_no_homework_grade") }).toEqual({ label, stop: expected !== undefined });
                    }

                    // `codes_on_lms` tells the truth and matches `besideShape`.
                    const expectedOnLms: CodeOnLms[] = lms === ""
                      ? []
                      : [{ field, on_lms: lms, this_save: got === undefined ? "stays" : "writes", text: got ?? "" }];
                    expect({ label, codes_on_lms: d.beside.codes_on_lms }).toEqual({ label, codes_on_lms: expectedOnLms });
                    const parsed = job.besideShape!.parse(job.beside!(d, f)) as { codes_on_lms: CodeOnLms[] };
                    expect({ label, parsed: parsed.codes_on_lms }).toEqual({ label, parsed: expectedOnLms });

                    // After keeping `toKeep` once, a second look is quiet (`toKeep` and `recounted` empty).
                    if (d.beside.toKeep.length > 0) {
                      const nextProps: Record<string, unknown> = { ...props };
                      for (const k of d.beside.toKeep) {
                        const kp: string = k.key === "dailyTestAssessment" ? "daily_test" : k.key === "previousHomeworkAssessment" ? "previous_homework" : k.key === "lessonMemo" ? "lesson_memo" : k.key;
                        nextProps[kp] = k.text;
                      }
                      const d2 = draftOf(job, { ...input, first_day: firstDay }, { ...f, record: { ...f.record, props: nextProps } }, e) as RecordDraft;
                      expect({ label, toKeep: d2.beside.toKeep, recounted: d2.beside.recounted }).toEqual({ label, toKeep: [], recounted: [] });
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  expect(cases).toBe(4 * 2 * 2 * 2 * 3 * 3 * 4 * (1 + 2));
});

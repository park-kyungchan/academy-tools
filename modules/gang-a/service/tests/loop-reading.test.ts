/**
 * Tests for the weekly reading of the decision loop (K41).
 * Invented pupils only; real SQLite store built via ScratchEngine; verifies read-only hash invariance.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HOMEWORK, PUPILS, TEACHER } from "../../contract/invented/class.ts";
import { seed } from "../../contract/invented/play.ts";
import { COPIED_DECISION, sectionStateKey, storeRef as ref } from "../../contract/keys.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import { engineIsHere, ScratchEngine } from "../../contract/schema/try/engine.ts";
import { formatPlain, readLoop } from "../try/loop-reading.ts";

const fileHash = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");
const act = (request_id: string, action_type: string, parameters: Record<string, unknown>) => ({ request_id, action_type, parameters });

const baseDec = (key: string, at: string, device: string, more: Record<string, unknown> = {}) => ({
  this: ref("lesson_decision", key),
  teacher: ref("teacher", TEACHER),
  proposal_by: "nobody",
  seen: [],
  options: ["done", "open"],
  choice: "done",
  blind: false,
  on_paper_first: false,
  expected: "holds later",
  check_on: "2027-02-22",
  device,
  tapped_at: at,
  ...more,
});

function makeEngine(now = "2027-01-12T03:00:00Z"): ScratchEngine {
  const e = new ScratchEngine(V7_PATH);
  seed(e);
  const rules = [
    act("1", "register_rule", { this: ref("proposing_rule", "all_done_a"), by: "code", version: "1" }),
    act("2", "register_rule", { this: ref("proposing_rule", "homework_amount"), by: "code", version: "2" }),
    act("3", "register_rule", { this: ref("proposing_rule", "clinic_from_wrong"), by: "code", version: "1" }),
    act("4", "register_rule", { this: ref("proposing_rule", "done_all_solved"), by: "code", version: "1" }),
  ];
  const r = e.batch({ request_id: "register-rules", actions: rules }, now);
  if (!r.ok) throw new Error(`register_rules failed: ${r.code} ${r.failed.join(",")}`);
  return e;
}

describe.skipIf(!engineIsHere())("K41 loop-reading over real read-only SQLite store", () => {
  test("rebuilt case passes, gone revision fails by name, store file hash & dir unchanged", () => {
    const e = makeEngine("2027-01-12T03:00:00Z");
    const deneb = PUPILS.deneb.key;
    const mira = PUPILS.mira.key;
    const vega = PUPILS.vega.key;
    const secGood = sectionStateKey(deneb, "ZZ01|12|2");
    const secRev = e.get("section_state", secGood)!.revision;
    const secGone = sectionStateKey(deneb, "ZZ01|21|1");

    const r = e.batch(
      {
        request_id: "k41-rebuild",
        actions: [
          act("0", "open_section", {
            this: ref("section_state", secGone),
            student: ref("student", deneb),
            section: ref("book_unit", "ZZ01|21|1"),
            since_on: "2027-01-12",
          }),
          // Good decision: real revision in seen, options, proposal_version, content, expected, check_on.
          act("1", "judge_section", {
            ...baseDec("d-k41-good", "2027-01-12T02:00:00Z", "pc", {
              proposal_by: "code",
              proposal: "done",
              proposal_version: "done_all_solved@1",
              rule: ref("proposing_rule", "done_all_solved"),
              agrees: true,
              seen: [{ what: "section", value: "open", key: secGood, revision: secRev, read_at: "2027-01-12T01:59:00Z" }],
            }),
            section_state: ref("section_state", secGood),
            verdict: "done",
            since_on: "2027-01-12",
          }),
          // Bad decision: revision in seen does not exist.
          act("2", "judge_section", {
            ...baseDec("d-k41-gone", "2027-01-12T02:10:00Z", "phone", {
              seen: [{ what: "section", value: "open", key: secGone, revision: "rev-gone-999", read_at: "2027-01-12T02:09:00Z" }],
            }),
            section_state: ref("section_state", secGone),
            verdict: "done",
            since_on: "2027-01-12",
          }),
          // Copied decision in same week must be excluded from draw and counts.
          act("3", "set_homework", {
            ...baseDec(`${COPIED_DECISION}k41-skip`, "2027-01-12T02:20:00Z", "terminal", { copied_day: "2027-01-12", options: ["8 items"], choice: "8 items" }),
            homework: ref("homework", "h-k41-copied"),
            student: ref("student", mira),
            given_on: "2027-01-12",
            due_on: "2027-01-18",
            text: "Copied secret pupil text",
            units: [ref("book_unit", "ZZ01|12")],
            free_days: 6,
          }),
          // Typo-corrected decision must be excluded.
          act("4", "set_homework", {
            ...baseDec("d-k41-typo", "2027-01-12T02:30:00Z", "pc", { options: ["8 items"], choice: "8 items" }),
            homework: ref("homework", "h-k41-typo"),
            student: ref("student", vega),
            given_on: "2027-01-12",
            due_on: "2027-01-18",
            text: "Typo secret pupil text",
            units: [ref("book_unit", "ZZ01|12")],
            free_days: 6,
          }),
          act("5", "set_homework", {
            ...baseDec("d-k41-typo-fix", "2027-01-12T02:35:00Z", "read_back", {
              options: ["8 items"],
              choice: "8 items",
              supersedes: ref("lesson_decision", "d-k41-typo"),
              correction: "typo",
            }),
            homework: ref("homework", "h-k41-typo-fix"),
            student: ref("student", vega),
            given_on: "2027-01-12",
            due_on: "2027-01-18",
            text: "Fixed homework",
            units: [ref("book_unit", "ZZ01|12")],
            free_days: 6,
          }),
        ],
      },
      "2027-01-12T03:00:00Z",
    );
    if (!r.ok) throw new Error(`batch failed: ${r.code} ${r.failed.join(",")}`);

    const storeFile = join(e.dir, "academy_memory.sqlite");
    const filesBefore = readdirSync(e.dir).sort();
    const hashBefore = fileHash(storeFile);
    const walExistsBefore = existsSync(`${storeFile}-wal`);

    const r1 = readLoop({ store: storeFile, from: "2027-01-12", until: "2027-01-12", teacher: TEACHER, seed: 42 });
    const r2 = readLoop({ store: storeFile, from: "2027-01-12", until: "2027-01-12", teacher: TEACHER, seed: 42 });

    // Byte-for-byte determinism.
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
    expect(formatPlain(r1)).toBe(formatPlain(r2));

    // Store untouched (hash and directory listing unchanged).
    expect(fileHash(storeFile)).toBe(hashBefore);
    expect(readdirSync(e.dir).sort()).toEqual(filesBefore);
    expect(existsSync(`${storeFile}-wal`)).toBe(walExistsBefore);

    // Exclusions and by_way_in counts.
    expect(r1.excluded.copied).toBe(1);
    expect(r1.excluded.typo).toBe(1);
    expect(r1.by_way_in.total).toBe(3);
    expect(r1.by_way_in.by_device).toEqual({ pc: 1, phone: 1, terminal: 0, read_back: 1 });

    // Rebuildable catches gone revision and passes good decision.
    const good = r1.rebuildable.cases.find((c) => c.decision === "d-k41-good")!;
    const gone = r1.rebuildable.cases.find((c) => c.decision === "d-k41-gone")!;
    expect(good).toMatchObject({ ok: true, failed: [] });
    expect(gone.ok).toBe(false);
    expect(gone.failed).toEqual(["seen"]);
    expect(gone.missing_seen).toEqual([{ key: secGone, revision: "rev-gone-999" }]);
    // A decision that kept nothing of what stood before him cannot be opened again.
    expect(r1.rebuildable.cases.find((c) => c.decision === "d-k41-typo-fix")!.failed).toEqual(["seen_empty"]);
    expect(r1.rebuildable.ok).toBe(false);

    // Privacy: no pupil name or homework text appears in output.
    const plain = formatPlain(r1);
    const json = JSON.stringify(r1);
    for (const secret of ["Vega", "Mira", "베가", "미라", "Copied secret", "Typo secret", "Fixed homework"]) {
      expect(plain).not.toContain(secret);
      expect(json).not.toContain(secret);
    }
  });

  test("empty week reports zero counts and too few to say", () => {
    const e = makeEngine("2027-01-12T03:00:00Z");
    const r = readLoop({ store: join(e.dir, "academy_memory.sqlite"), from: "2027-06-01", until: "2027-06-07", seed: 1 });
    expect(r.rebuildable).toMatchObject({ drawn: 0, passed: 0, ok: true, cases: [] });
    expect(r.by_way_in.total).toBe(0);
    expect(r.connected).toMatchObject({ total: 0, known: 0, unknown: 0, by_source: { check: 0, record: 0 }, unknown_reasons: {} });
    expect(r.edge_cases).toMatchObject({ total: 0, status: "too_few_to_say", hidden: 0, agreed: 0, differed: 0, differed_by_grade: [] });
    expect(r.edge_cases.message).toContain("too few to say");
    expect(r.hidden_share.homework_amount).toMatchObject({ total: 0, hidden: 0, share: null, target: 0.25 });
    expect(r.hidden_share.faults).toEqual([]);
  });

  test("differing check ranked by frequency first, connected sources check vs record, and too_few_to_say under 10", () => {
    const e = makeEngine("2027-01-13T03:00:00Z");
    const altair = PUPILS.altair.key;
    const vega = PUPILS.vega.key;
    const mira = PUPILS.mira.key;

    // Seed check on altair's homework (4->2), record on vega's homework (no check, next record grade "3"), and absent/no_grade/no_next_lesson cases.
    const batch1 = e.batch(
      {
        request_id: "k41-hw-edge",
        actions: [
          act("1", "check_homework", {
            this: ref("homework", HOMEWORK.altair),
            check: ref("homework_check", "q-k41-altair"),
            state: "checked",
            done_percent: 50,
            not_done: ["part"],
            grade: "2",
            rule: ref("proposing_rule", "all_done_a"),
            proposed: JSON.stringify({ all_done: true, grade: "4" }),
            proposal_version: "all_done_a@1",
            blind: true,
            agrees: false,
            teacher: ref("teacher", TEACHER),
            device: "pc",
            tapped_at: "2027-01-13T02:00:00Z",
          }),
          // Next lesson record for Vega gives previous_homework = "3" (source: record).
          act("2", "write_record", {
            this: ref("lesson_record", `${vega}|2027-01-11`),
            student: ref("student", vega),
            lesson_on: "2027-01-11",
            attendance: "Y",
            previous_homework: "3",
            version: 1,
            written_at: "2027-01-13T02:00:00Z",
          }),
          // Give Mira a homework with no next lesson yet (no_next_lesson).
          act("3", "set_homework", {
            ...baseDec("d-k41-hw-mira", "2027-01-06T10:00:00Z", "pc", { options: ["8 items"], choice: "8 items" }),
            homework: ref("homework", "h-k41-mira-1"),
            student: ref("student", mira),
            given_on: "2027-01-06",
            due_on: "2027-01-11",
            text: "Homework text",
            units: [ref("book_unit", "ZZ01|12")],
            free_days: 5,
          }),
          // Give 3 more homeworks + checks on distinct given_on days: two 4->3 and one 4->4 (agrees).
          ...[1, 2, 3].flatMap((n) => [
            act(`hw-${n}`, "set_homework", {
              ...baseDec(`d-k41-ec-${n}`, `2027-01-1${n - 1}T0${n}:00:00Z`, "pc", { options: ["8 items"], choice: "8 items" }),
              homework: ref("homework", `h-k41-ec-${n}`),
              student: ref("student", mira),
              given_on: `2027-01-1${n - 1}`,
              due_on: "2027-01-14",
              text: `Edge hw ${n}`,
              units: [ref("book_unit", "ZZ01|12")],
              free_days: 5 - n,
            }),
            act(`chk-${n}`, "check_homework", {
              this: ref("homework", `h-k41-ec-${n}`),
              check: ref("homework_check", `q-k41-ec-${n}`),
              state: "checked",
              done_percent: n === 3 ? 100 : 80,
              not_done: n === 3 ? [] : ["part"],
              grade: n === 3 ? "4" : "3",
              rule: ref("proposing_rule", "all_done_a"),
              proposed: JSON.stringify({ all_done: true, grade: "4" }),
              proposal_version: "all_done_a@1",
              blind: true,
              agrees: n === 3,
              teacher: ref("teacher", TEACHER),
              device: "pc",
              tapped_at: `2027-01-13T0${n}:00:00Z`,
            }),
          ]),
        ],
      },
      "2027-01-13T03:00:00Z",
    );
    if (!batch1.ok) throw new Error(`batch1 failed: ${batch1.code} ${batch1.failed.join(",")}`);

    const r = readLoop({ store: join(e.dir, "academy_memory.sqlite"), from: "2027-01-06", until: "2027-01-13", seed: 7 });
    // Connected: altair(check), vega(record), mira-1(no_next_lesson), ec-1/2/3(check) -> total 6, check 4, record 1, no_next_lesson 1.
    expect(r.connected).toMatchObject({
      total: 6,
      known: 5,
      unknown: 1,
      by_source: { check: 4, record: 1 },
      unknown_reasons: { no_next_lesson: 1 },
    });

    // Edge cases: 4 total (< 10 -> too few to say), all hidden, 1 agreed, 3 differed (4->3 appears twice, stands first before 4->2).
    expect(r.edge_cases).toMatchObject({
      total: 4,
      status: "too_few_to_say",
      hidden: 4,
      agreed: 1,
      differed: 3,
      differed_by_grade: [
        { guessed: "4", given: "3", count: 2 },
        { guessed: "4", given: "2", count: 1 },
      ],
    });
    expect(formatPlain(r)).toContain("too few to say (4)");
    expect(r.hidden_share.faults).toEqual([]);
  });

  test("wrongly hidden kind (anything other than homework_amount or all_done_a) is named as a fault", () => {
    const e = makeEngine("2027-01-12T03:00:00Z");
    const vega = PUPILS.vega.key;
    const mira = PUPILS.mira.key;

    const rBatch = e.batch(
      {
        request_id: "k41-hidden-fault",
        actions: [
          // homework_amount hidden (1) and shown (3) -> 1/4 = 0.25 (distinct given_on days).
          ...[1, 2, 3, 4].map((n) =>
            act(`hw-${n}`, "set_homework", {
              ...baseDec(`d-k41-hwa-${n}`, `2027-01-12T0${n}:00:00Z`, "pc", {
                options: ["1 unit"],
                choice: "1 unit",
                proposal_by: "code",
                proposal: "hw_next_units",
                proposal_version: "homework_amount@2",
                rule: ref("proposing_rule", "homework_amount"),
                agrees: true,
                blind: n === 1,
              }),
              homework: ref("homework", `h-k41-hwa-${n}`),
              student: ref("student", vega),
              given_on: `2027-01-${String(n + 6).padStart(2, "0")}`,
              due_on: "2027-01-16",
              text: `HW ${n}`,
              units: [ref("book_unit", "ZZ01|12")],
              free_days: 4,
            }),
          ),
          // Wrongly hidden clinic_from_wrong decision -> must be named as a fault!
          act("bad-clinic", "choose_clinic", {
            ...baseDec("d-k41-bad-blind", "2027-01-12T05:00:00Z", "pc", {
              options: ["1 item"],
              choice: "wrong_items: 1",
              proposal_by: "code",
              proposal: "clinic_from_wrong",
              proposal_version: "clinic_from_wrong@1",
              rule: ref("proposing_rule", "clinic_from_wrong"),
              agrees: false,
              blind: true,
            }),
            paper: ref("paper", "c-k41-bad-blind"),
            student: ref("student", mira),
            kind: "wrong_items",
            occasion: "book_or_lesson",
            title: "Clinic",
            sources: ["lms:910000000006"].map((s) => ref("sitting", s)),
            items: [ref("item", "900000004001")],
            types: [],
            dropped: [],
            made_on: "2027-01-12",
          }),
          // homework_amount hidden on paper first: counted separately, not in the 1/4 denominator.
          act("hw-paper", "set_homework", {
            ...baseDec("d-k41-hwa-paper", "2027-01-12T06:00:00Z", "pc", {
              options: ["1 unit"],
              choice: "1 unit",
              proposal_by: "code",
              proposal: "hw_next_units",
              proposal_version: "homework_amount@2",
              rule: ref("proposing_rule", "homework_amount"),
              agrees: true,
              blind: true,
              on_paper_first: true,
            }),
            homework: ref("homework", "h-k41-hwa-paper"),
            student: ref("student", vega),
            given_on: "2027-01-11",
            due_on: "2027-01-16",
            text: "HW paper",
            units: [ref("book_unit", "ZZ01|12")],
            free_days: 4,
          }),
        ],
      },
      "2027-01-12T07:00:00Z",
    );
    if (!rBatch.ok) throw new Error(`rBatch failed: ${rBatch.code} ${rBatch.failed.join(",")}`);

    const r = readLoop({ store: join(e.dir, "academy_memory.sqlite"), from: "2027-01-12", until: "2027-01-12", seed: 0 });
    expect(r.hidden_share.homework_amount).toEqual({
      total: 4,
      hidden: 1,
      share: 0.25,
      target: 0.25,
      on_paper_first_hidden: 1,
    });
    expect(r.hidden_share.faults).toEqual([
      { source: "decision", rule: "clinic_from_wrong", count: 1, keys: ["d-k41-bad-blind"] },
    ]);
    expect(formatPlain(r)).toContain("FAULT decision clinic_from_wrong: 1 [d-k41-bad-blind]");
  });
});

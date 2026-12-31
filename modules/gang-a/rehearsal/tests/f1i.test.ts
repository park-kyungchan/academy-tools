import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { recordKey, storeRef } from "../../contract/keys.ts";
import { addDays } from "../../contract/rules.ts";
import { House, memory } from "../../service/tests/house.ts";
import {
  joinDecisionsAndResolutions,
  parseResolutionsJsonl,
  R_EXAMPLES,
  RESOLUTION_PRESS_KINDS,
  type Decision,
} from "../decisions.ts";
import { judgeRuleDigest } from "../judge.ts";
import { runNeeds } from "../main.ts";
import { replayDayDecisions, type DayContext } from "../presses.ts";

const FROZEN_DIGEST = "15278130a50f02524cfbe4464d78574fb9dc02b01530c9c2c133479a9c17e5fb";

const withTmp = async (prefix: string, fn: (dir: string) => void | Promise<void>): Promise<void> => {
  const base = existsSync("/var/tmp") ? "/var/tmp" : tmpdir();
  const dir = mkdtempSync(join(base, `ga-f1i-${prefix}-`));
  try {
    chmodSync(dir, 0o711);
  } catch {
    // ignore on restricted fs
  }
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

function makeOps() {
  return {
    others: () => Promise.resolve({}),
    ask: (c: { op: string; input: Record<string, unknown> }) => {
      if (c.op === "dailyrecord.get") {
        return Promise.resolve({ is: "ok" as const, data: { records: [{ lessonDate: String(c.input["day"] ?? TODAY), recordStatus: "observed", fields: [] }] } });
      }
      if (c.op === "dailyrecord.draft") {
        return Promise.resolve({ is: "ok" as const, data: { composed: { progress: [] }, suggestions: [] } });
      }
      if (c.op === "dailyrecord.check") {
        return Promise.resolve({ is: "ok" as const, data: { errors: 0, warnings: 0, violations: [] } });
      }
      return Promise.resolve({ is: "refused" as const, code: "unavailable" });
    },
  };
}

function makeCtx(h: Awaited<ReturnType<House["open"]>>): DayContext {
  return {
    url: h.service.url,
    socket: h.settings.socket,
    login: "teacher@tailnet.invalid",
    origin: h.settings.origin,
    day: TODAY,
    pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key, [PUPILS.rigel.lms]: PUPILS.rigel.key },
    teacher: "t-1",
    now: h.clock,
  };
}

async function fetchStoredRecord(h: Awaited<ReturnType<House["open"]>>, studentKey: string, day = TODAY) {
  return (await h.behind.store.get("lesson_record", recordKey(studentKey, day)))?.props ?? {};
}

async function seedRecord(h: Awaited<ReturnType<House["open"]>>, studentKey: string, props: Record<string, unknown>, day = TODAY) {
  const r = await h.behind.store.batch({
    request_id: `seed-rec-${Math.random().toString(36).slice(2)}`,
    actions: [
      {
        request_id: "1",
        action_type: "write_record",
        parameters: {
          this: storeRef("lesson_record", recordKey(studentKey, day)),
          student: storeRef("student", studentKey),
          lesson_on: day,
          version: 1,
          written_at: `${day}T10:00:00Z`,
          ...props,
        },
      },
    ],
  });
  if (!r.ok) throw new Error(JSON.stringify(r));
}

function seedNeedsWorld(
  outDir: string,
  o: {
    day: string;
    decisions: Decision[];
  },
) {
  const fromDir = join(outDir, "from");
  const daysDir = join(fromDir, "days");
  const listsDir = join(outDir, "lists");
  mkdirSync(daysDir, { recursive: true, mode: 0o700 });
  mkdirSync(listsDir, { recursive: true, mode: 0o700 });

  const memDb = new Database(join(fromDir, "academy_memory.sqlite"), { create: true });
  memDb.run("PRAGMA synchronous = OFF");
  memDb.run("CREATE TABLE schema_installs (version INTEGER)");
  memDb.run("INSERT INTO schema_installs VALUES (6)");
  memDb.run("CREATE TABLE heads (type TEXT, key TEXT, fields TEXT, retracted INTEGER)");
  memDb.run("CREATE TABLE history (sequence INTEGER PRIMARY KEY, type TEXT, key TEXT, fields TEXT, change TEXT, ingested_at INTEGER)");
  const putMem = (type: string, key: string, props: Record<string, unknown>, at = "2027-01-02T00:00:00Z") => {
    const fields = JSON.stringify(Object.fromEntries(Object.entries(props).map(([k, value]) => [k, { kind: "value", value }])));
    memDb.query("INSERT INTO heads VALUES (?, ?, ?, 0)").run(type, key, fields);
    memDb.query("INSERT INTO history (type, key, fields, change, ingested_at) VALUES (?, ?, ?, 'initial', ?)").run(type, key, fields, Date.parse(at) / 1000);
  };
  putMem("student", PUPILS.vega.key, {
    slug: PUPILS.vega.key,
    name: PUPILS.vega.name,
    student_id: PUPILS.vega.lms,
    status: "active",
    class_slot: "Class 1 (Mon/Wed Session 1)",
  });
  memDb.close();

  const db = new Database(join(fromDir, "edu-ops-cache.sqlite"), { create: true });
  db.run("CREATE TABLE object_assessment_result (student_id, ass_no, testing_no, paper_no, paper_title, taken_date, score, item_count, correct_count, wrong_ordinals, observed_at)");
  db.run("CREATE TABLE object_attempt_item (student_id, testing_no, ordinal, lecture_key, pat_no, pat_name, item_type, difficulty, result, outer_lecture_key, max_score)");
  db.run("CREATE TABLE object_lesson_record (student_id, lesson_date, attendance, progress, homework, lesson_memo, daily_test_assessment, previous_homework_assessment, cut_fields, observed_at)");
  db.run("CREATE TABLE cache_payload_envelope (cache_key, entity_kind, payload_json, synced_at_ms)");
  db.close();

  const d1Path = join(listsDir, "d1.jsonl");
  writeFileSync(d1Path, o.decisions.map((d) => JSON.stringify(d)).join("\n") + "\n", { mode: 0o600 });
  const pupilsPath = join(outDir, "pupils.json");
  writeFileSync(pupilsPath, JSON.stringify({ [PUPILS.vega.key]: "p-abcdefghjk" }), { mode: 0o600 });
  return { fromDir, daysDir, d1Path, pupilsPath };
}

describe("F1i point 1 & 3: schema and R_EXAMPLES for line_ending and line_fix", () => {
  test("RESOLUTION_PRESS_KINDS and R_EXAMPLES include line_ending and line_fix; frozen digest unchanged", () => {
    expect((RESOLUTION_PRESS_KINDS as readonly string[]).includes("line_ending")).toBe(true);
    expect((RESOLUTION_PRESS_KINDS as readonly string[]).includes("line_fix")).toBe(true);
    expect(R_EXAMPLES["line_ending"]).toBeDefined();
    expect(R_EXAMPLES["line_fix"]).toBeDefined();
    expect(parseResolutionsJsonl(JSON.stringify(R_EXAMPLES["line_ending"])).length).toBe(1);
    expect(parseResolutionsJsonl(JSON.stringify(R_EXAMPLES["line_fix"])).length).toBe(1);

    const valid = [
      { of: "d1", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_ending", value: { ending: "havruta", count: 6 } },
      { of: "d2", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_ending", value: { ending: "havruta" } },
      { of: "d3", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_ending", value: { ending: "wrong", line: "- Orrery 1-1" } },
      { of: "d4", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_ending", value: { ending: "ongoing", line: "Orrery 1-1" } },
      { of: "d5", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_fix", value: { fix: "clear_hw_grade" } },
      { of: "d6", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_fix", value: { fix: "take_line", line: "- Orrery 1-1 DailyTest" } },
      { of: "d7", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_fix", value: { fix: "leave_out", line: "1-1" } },
    ];
    for (const row of valid) {
      expect(parseResolutionsJsonl(JSON.stringify(row)).length).toBe(1);
    }

    const invalid = [
      { of: "d1", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_ending", value: { ending: "havruta", line: "- x" } },
      { of: "d2", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_ending", value: { ending: "havruta", count: -1 } },
      { of: "d3", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_ending", value: { ending: "wrong" } },
      { of: "d4", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_ending", value: { ending: "bogus", line: "- x" } },
      { of: "d5", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_fix", value: { fix: "leave_out" } },
      { of: "d6", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_fix", value: { fix: "take_line" } },
      { of: "d7", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_fix", value: { fix: "bogus", line: "- x" } },
    ];
    for (const row of invalid) {
      expect(() => parseResolutionsJsonl(JSON.stringify(row))).toThrow(/invalid_resolution/);
    }

    expect(judgeRuleDigest()).toBe(FROZEN_DIGEST);
  });
});

describe("F1i point 1: line_ending replays through page's own endings rules without marking progress typed", () => {
  test("havruta with count 6, wrong on unique work line, ongoing on unique unit line; keeps other lines and sends ONE write_record", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      await seedRecord(h, PUPILS.vega.key, {
        attendance: "Y",
        progress: "- Orrery 1-1 DailyTest 80점\n- Orrery 1-2, Prime factors 완료\n- Keep me as is",
        own_fields: ["progress"],
      });
      const ctx = makeCtx(h);
      const sentWriteRecords: unknown[] = [];
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith("/api/press") && typeof init?.body === "string") {
          const parsed = JSON.parse(init.body) as { do?: string };
          if (parsed.do === "write_record") sentWriteRecords.push(parsed);
        }
        return origFetch(input, init);
      }) as typeof fetch;

      try {
        const res = await replayDayDecisions(
          ctx,
          [
            { id: "d-hav", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: { ending: "havruta", count: 6 }, source: "memory", after_save: false },
            { id: "d-wrg", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: { ending: "wrong", line: "- Orrery 1-1 DailyTest" }, source: "memory", after_save: false },
            { id: "d-ong", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: { ending: "ongoing", line: "Orrery 1-2" }, source: "memory", after_save: false },
          ],
          { tapPrefix: "tap-f1i-end" },
        );
        expect(sentWriteRecords.length).toBe(1);
        for (const r of res.results) {
          expect(r.outcome).toBe("kept");
          expect(r.pressName).toBe("write_record");
          expect(r.typedField).toBeUndefined();
        }
        expect(res.typedFields.get(PUPILS.vega.lms)?.has("progress") ?? false).toBe(false);

        const rec = await fetchStoredRecord(h, PUPILS.vega.key);
        expect(String(rec["progress"])).toBe(
          "- Orrery 1-1 DailyTest 80점, 오답풀이까지 완료\n- Orrery 1-2, Prime factors 진행 중\n- Keep me as is\n- 하브루타 6문항 완료",
        );
        expect(rec["own_fields"]).toContain("progress");
      } finally {
        globalThis.fetch = origFetch;
      }
    } finally {
      await h.close();
    }
  }, 20_000);

  test("refuses ending_not_offered when count > max, attendance is N, none matches, two match, or ongoing on non-unit line", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      await seedRecord(h, PUPILS.vega.key, {
        attendance: "Y",
        progress: "- Orrery 1-1 DailyTest 80점\n- Orrery 1-1 Quiz 90점",
        own_fields: ["progress"],
      });
      await seedRecord(h, PUPILS.rigel.key, {
        attendance: "N",
        progress: "- Orrery 1-1 DailyTest 80점",
        own_fields: ["attendance", "progress"],
      });
      const ctx = makeCtx(h);
      const res = await replayDayDecisions(
        ctx,
        [
          { id: "d-big", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: { ending: "havruta", count: 99 }, source: "memory", after_save: false },
          { id: "d-two", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: { ending: "wrong", line: "- Orrery 1-1" }, source: "memory", after_save: false },
          { id: "d-none", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: { ending: "wrong", line: "- Missing book" }, source: "memory", after_save: false },
          { id: "d-nonunit", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: { ending: "ongoing", line: "- Orrery 1-1 DailyTest" }, source: "memory", after_save: false },
          { id: "d-absent", day: TODAY, pupil: PUPILS.rigel.lms, field: "progress", kind: "line_ending", value: { ending: "havruta", count: 2 }, source: "memory", after_save: false },
        ],
        { tapPrefix: "tap-f1i-end-bad" },
      );
      for (const r of res.results) {
        expect(r.outcome).toBe("refused");
        expect(r.code).toBe("ending_not_offered");
      }
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1i point 2: line_fix replays page's fix buttons and removes left-out lines from record", () => {
  test("leave_out removes assumed decision line from progress; take_line removes unmarked line; non-offered -> fix_not_offered", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      // Seed an assumed section decision on TODAY (open fresh section ZZ01|21|1) and an unmarked sitting on TODAY for vega.
      const r = await h.behind.store.batch({
        request_id: "seed-f1i-fixes",
        actions: [
          {
            request_id: "0",
            action_type: "open_section",
            parameters: {
              this: storeRef("section_state", `${PUPILS.vega.key}|ZZ01|21|1`),
              student: storeRef("student", PUPILS.vega.key),
              section: storeRef("book_unit", "ZZ01|21|1"),
              since_on: TODAY,
            },
          },
          {
            request_id: "1",
            action_type: "judge_section",
            parameters: {
              this: storeRef("lesson_decision", "dec-f1i-assumed"),
              teacher: storeRef("teacher", "t-1"),
              section_state: storeRef("section_state", `${PUPILS.vega.key}|ZZ01|21|1`),
              verdict: "assumed",
              since_on: TODAY,
              choice: "assumed",
              device: "terminal",
              tapped_at: `${TODAY}T08:00:00Z`,
              proposal_by: "nobody",
              seen: [],
              options: ["assumed"],
              blind: false,
              on_paper_first: false,
              expected: "checked at the next lesson",
              check_on: addDays(TODAY, 7),
            },
          },
          {
            request_id: "2",
            action_type: "record_sitting",
            parameters: {
              this: storeRef("sitting", "sit-f1i-unmarked"),
              student: storeRef("student", PUPILS.vega.key),
              section: storeRef("book_unit", "ZZ01|11|2"),
              source: "lms",
              date_state: "known",
              try_state: "first",
              taken_on: TODAY,
              read_at: `${TODAY}T08:00:00Z`,
              kind: "daily_test",
              label: "Unmarked DT 1-2",
              items_total: 10,
              items_wrong: 0,
              grading: "ungraded",
              final_points: "80",
            },
          },
          {
            request_id: "3",
            action_type: "write_record",
            parameters: {
              this: storeRef("lesson_record", recordKey(PUPILS.vega.key, TODAY)),
              student: storeRef("student", PUPILS.vega.key),
              lesson_on: TODAY,
              attendance: "Y",
              progress: "- Orrery 2-1, Linear equations, step 1 완료\n- Unmarked DT 1-2 80점\n- Safe line 완료",
              own_fields: ["progress"],
              version: 1,
              written_at: `${TODAY}T09:00:00Z`,
            },
          },
        ],
      });
      if (!r.ok) throw new Error(JSON.stringify(r));

      const ctx = makeCtx(h);
      // Confirm via the service view which assumed decision text and unmarked line exist.
      const resBad = await replayDayDecisions(
        ctx,
        [
          { id: "d-lo-bad", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_fix", value: { fix: "leave_out", line: "Does not exist" }, source: "memory", after_save: false },
          { id: "d-tl-bad", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_fix", value: { fix: "take_line", line: "Safe line" }, source: "memory", after_save: false },
          { id: "d-chw-bad", day: TODAY, pupil: PUPILS.vega.lms, field: "previous_homework", kind: "line_fix", value: { fix: "clear_hw_grade" }, source: "memory", after_save: false },
        ],
        { tapPrefix: "tap-f1i-fix-bad" },
      );
      for (const rr of resBad.results) {
        expect(rr.outcome).toBe("refused");
        expect(rr.code).toBe("fix_not_offered");
      }

      const resOk = await replayDayDecisions(
        ctx,
        [
          { id: "d-lo", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_fix", value: { fix: "leave_out", line: "- Orrery 2-1" }, source: "memory", after_save: false },
          { id: "d-tl", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_fix", value: { fix: "take_line", line: "- Unmarked DT 1-2" }, source: "memory", after_save: false },
        ],
        { tapPrefix: "tap-f1i-fix-ok" },
      );
      expect(resOk.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "d-lo", outcome: "kept", pressName: "write_record" }),
          expect.objectContaining({ id: "d-tl", outcome: "kept", pressName: "write_record" }),
        ]),
      );
      for (const rr of resOk.results) {
        expect(rr.typedField).toBeUndefined();
      }
      const rec = await fetchStoredRecord(h, PUPILS.vega.key);
      expect(String(rec["progress"])).toBe("- Safe line 완료");
    } finally {
      await h.close();
    }
  }, 20_000);

  test("clear_hw_grade clears previous_homework on first_day and marks it own", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      const enrs = (await h.behind.store.fn("sql_enrollments", { student: PUPILS.vega.key })) as { key?: string }[];
      const firstDay = TODAY;
      if (enrs.length === 0) {
        await h.behind.store.batch({
          request_id: "seed-first-enr",
          actions: [
            {
              request_id: "1",
              action_type: "join_class",
              parameters: {
                this: storeRef("enrollment", `enr-f1i-${PUPILS.vega.key}`),
                student: storeRef("student", PUPILS.vega.key),
                class_slot: "Class 1",
                from_on: firstDay,
                weekdays: ["mon"],
              },
            },
          ],
        });
      }
      // Make vega's enrollment start TODAY by checking firstDay directly against the service's enrollment.
      const enrRows = (await h.behind.store.fn("sql_enrollments", { student: PUPILS.vega.key })) as { from_on?: string }[];
      const day = enrRows.map((x) => String(x.from_on ?? "")).filter(Boolean).sort()[0] ?? TODAY;
      await seedRecord(h, PUPILS.vega.key, {
        attendance: "Y",
        previous_homework: "4",
        progress: "- First day line",
        own_fields: ["previous_homework", "progress"],
      }, day);

      const ctx = { ...makeCtx(h), day };
      const res = await replayDayDecisions(
        ctx,
        [
          { id: "d-chw", day, pupil: PUPILS.vega.lms, field: "previous_homework", kind: "line_fix", value: { fix: "clear_hw_grade" }, source: "memory", after_save: false },
        ],
        { tapPrefix: "tap-f1i-chw", firstDayFor: (_p, d) => d === day },
      );
      expect(res.results[0]?.outcome).toBe("kept");
      const rec = await fetchStoredRecord(h, PUPILS.vega.key, day);
      expect(String(rec["previous_homework"] ?? "")).toBe("");
      expect(rec["own_fields"]).toContain("previous_homework");
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1i order within one record and needs record_offers", () => {
  test("take_line -> line_fix -> line_ending -> memo/take_notice sends ONE write_record", async () => {
    const prevDay = addDays(TODAY, -2);
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      await h.behind.store.batch({
        request_id: "seed-f1i-order",
        actions: [
          {
            request_id: "1",
            action_type: "write_record",
            parameters: {
              this: storeRef("lesson_record", recordKey(PUPILS.vega.key, prevDay)),
              student: storeRef("student", PUPILS.vega.key),
              lesson_on: prevDay,
              attendance: "Y",
              progress: "- Orrery 1-9, Carried unit 진행 중",
              homework: "- Prev hw",
              lesson_memo: "",
              version: 1,
              written_at: `${prevDay}T12:00:00Z`,
            },
          },
          {
            request_id: "2",
            action_type: "approve_record",
            parameters: { this: storeRef("lesson_record", recordKey(PUPILS.vega.key, prevDay)) },
          },
          {
            request_id: "3",
            action_type: "settle_record",
            parameters: { this: storeRef("lesson_record", recordKey(PUPILS.vega.key, prevDay)), state: "on_lms" },
          },
          {
            request_id: "4",
            action_type: "write_record",
            parameters: {
              this: storeRef("lesson_record", recordKey(PUPILS.vega.key, TODAY)),
              student: storeRef("student", PUPILS.vega.key),
              lesson_on: TODAY,
              attendance: "Y",
              progress: "- Orrery 1-1 DailyTest 90점",
              own_fields: ["progress"],
              version: 1,
              written_at: `${TODAY}T09:00:00Z`,
            },
          },
        ],
      });

      const ctx = makeCtx(h);
      const sentWriteRecords: Record<string, unknown>[] = [];
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith("/api/press") && typeof init?.body === "string") {
          const parsed = JSON.parse(init.body) as Record<string, unknown>;
          if (parsed["do"] === "write_record") sentWriteRecords.push(parsed);
        }
        return origFetch(input, init);
      }) as typeof fetch;

      try {
        // Put line_ending and memo BEFORE take_line in input order to prove the replay enforces record phase order.
        const rLines = [
          JSON.stringify({ of: "d-hav", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_ending", value: { ending: "havruta", count: 3 } }),
          JSON.stringify({ of: "d-ong", day: TODAY, pupil: PUPILS.vega.lms, kind: "line_ending", value: { ending: "ongoing", line: "- Orrery 1-9" } }),
          JSON.stringify({ of: "d-memo", day: TODAY, pupil: PUPILS.vega.lms, kind: "memo", value: "- Parent note" }),
          JSON.stringify({ of: "d-tl", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_line", value: { key: "carry:0", as_done: true } }),
        ].join("\n");
        const parsedR = parseResolutionsJsonl(rLines);
        const joined = joinDecisionsAndResolutions(
          [
            { id: "d-hav", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: "havruta 3", source: "memory", after_save: false },
            { id: "d-ong", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "line_ending", value: "ongoing", source: "memory", after_save: false },
            { id: "d-memo", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "memo", value: "- Parent note", source: "memory", after_save: false },
            { id: "d-tl", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "take_line", value: "carry done", source: "memory", after_save: false },
          ],
          parsedR,
        );
        expect(joined.ok).toBe(true);
        if (!joined.ok) return;

        const res = await replayDayDecisions(ctx, joined.presses, { tapPrefix: "tap-f1i-ord" });
        expect(sentWriteRecords.length).toBe(1);
        for (const r of res.results) {
          expect(r.outcome).toBe("kept");
        }
        const rec = await fetchStoredRecord(h, PUPILS.vega.key);
        expect(String(rec["progress"])).toBe(
          "- Orrery 1-1 DailyTest 90점\n- Orrery 1-9, Carried unit 진행 중\n- 하브루타 3문항 완료",
        );
        expect(String(rec["lesson_memo"])).toBe("- Parent note");
        expect(res.typedFields.get(PUPILS.vega.lms)?.has("progress") ?? false).toBe(false);
        expect(res.typedFields.get(PUPILS.vega.lms)?.has("memo") ?? false).toBe(true);
      } finally {
        globalThis.fetch = origFetch;
      }
    } finally {
      await h.close();
    }
  }, 20_000);

  test("needs record_offers carries endings and fixes with lines before any press", async () => {
    await withTmp("needs-f1i", (dir) => {
      const env = seedNeedsWorld(dir, {
        day: TODAY,
        decisions: [{ id: "d1", day: TODAY, pupil: PUPILS.vega.lms, field: "attendance", kind: "attendance", value: "Y", source: "memory", after_save: false }],
      });
      const out = join(dir, "needs-out");
      mkdirSync(out, { recursive: true, mode: 0o700 });
      const code = runNeeds({
        dPath: env.d1Path,
        from: env.fromDir,
        daysDir: env.daysDir,
        on: TODAY,
        out,
        pupilsPath: env.pupilsPath,
        onStore: (store) => {
          const anonKey = store.all("student")[0]!.key;
          const r = store.batch({
            request_id: "seed-needs-f1i",
            actions: [
              {
                request_id: "1",
                action_type: "record_sitting",
                parameters: {
                  this: storeRef("sitting", "sit-needs-f1i"),
                  student: storeRef("student", anonKey),
                  source: "lms",
                  date_state: "known",
                  try_state: "first",
                  taken_on: TODAY,
                  read_at: `${TODAY}T00:00:00Z`,
                  kind: "daily_test",
                  label: "Needs DT 1-1",
                  items_total: 10,
                  items_wrong: 2,
                  grading: "graded",
                  final_points: "80",
                },
              },
            ],
          }, `${TODAY}T00:00:00Z`);
          if (!r.ok) throw new Error(JSON.stringify(r));
        },
      });
      expect(code).toBe(0);

      const board = JSON.parse(readFileSync(join(out, `board-${TODAY}.json`), "utf8")) as {
        r_examples: Record<string, Record<string, unknown>>;
        pupils: {
          record_offers: {
            endings: {
              havruta: { max_count: number; text: string };
              wrong: { line: string; text: string }[];
              ongoing: { line: string; text: string }[];
            } | null;
            fixes: {
              leave_out: { about: string; lines: string[]; press: string }[];
              take_line: { id: string; line: string; press: string }[];
              clear_hw_grade: boolean;
            };
          };
        }[];
      };
      expect(board.r_examples["line_ending"]).toBeDefined();
      expect(board.r_examples["line_fix"]).toBeDefined();
      expect(parseResolutionsJsonl(JSON.stringify(board.r_examples["line_ending"])).length).toBe(1);
      expect(parseResolutionsJsonl(JSON.stringify(board.r_examples["line_fix"])).length).toBe(1);

      const ro = board.pupils[0]!.record_offers;
      expect(ro.endings).not.toBeNull();
      expect(ro.endings!.havruta.max_count).toBeGreaterThan(0);
      expect(Array.isArray(ro.endings!.wrong)).toBe(true);
      expect(Array.isArray(ro.endings!.ongoing)).toBe(true);
      expect(ro.endings!.wrong.length).toBeGreaterThan(0);
      expect(ro.fixes).toBeDefined();
      expect(Array.isArray(ro.fixes.leave_out)).toBe(true);
      expect(Array.isArray(ro.fixes.take_line)).toBe(true);
      expect(typeof ro.fixes.clear_hw_grade).toBe("boolean");
    });
  });
});

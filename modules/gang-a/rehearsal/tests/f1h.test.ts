import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLOSED_DAY, NEXT_LESSON, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { homeworkKey, paperKey, recordKey, storeRef } from "../../contract/keys.ts";
import { addDays } from "../../contract/rules.ts";
import { DAY_LABELS } from "../../contract/vocabulary.ts";
import { House, memory, real } from "../../service/tests/house.ts";
import {
  joinDecisionsAndResolutions,
  parseResolutionsJsonl,
  R_EXAMPLES,
  RESOLUTION_PRESS_KINDS,
  type Decision,
} from "../decisions.ts";
import { judgeRuleDigest } from "../judge.ts";
import { runNeeds } from "../main.ts";
import { replayDayDecisions } from "../presses.ts";

const FROZEN_DIGEST = "15278130a50f02524cfbe4464d78574fb9dc02b01530c9c2c133479a9c17e5fb";

const withTmp = async (prefix: string, fn: (dir: string) => void | Promise<void>): Promise<void> => {
  const base = existsSync("/var/tmp") ? "/var/tmp" : tmpdir();
  const dir = mkdtempSync(join(base, `ga-f1h-${prefix}-`));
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

function seedMinimalWorld(
  outDir: string,
  o: {
    day: string;
    prevDay?: string;
    prevProgress?: string;
    plantedSavedMarker?: string;
    extraMemory?: { type: string; key: string; props: Record<string, unknown> }[];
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
  if (o.prevDay) {
    putMem("lesson_record", recordKey(PUPILS.vega.key, o.prevDay), {
      student: { type: "student", native_key: PUPILS.vega.key },
      lesson_on: o.prevDay,
      attendance: "Y",
      progress: o.prevProgress ?? "- Orrery 1-1, Prime factors 진행 중",
      homework: "- Prev hw",
      lesson_memo: "",
      state: "on_lms",
    });
  }
  for (const m of o.extraMemory ?? []) putMem(m.type, m.key, m.props);
  memDb.close();

  const db = new Database(join(fromDir, "edu-ops-cache.sqlite"), { create: true });
  db.run("CREATE TABLE object_assessment_result (student_id, ass_no, testing_no, paper_no, paper_title, taken_date, score, item_count, correct_count, wrong_ordinals, observed_at)");
  db.run("CREATE TABLE object_attempt_item (student_id, testing_no, ordinal, lecture_key, pat_no, pat_name, item_type, difficulty, result, outer_lecture_key, max_score)");
  db.run("CREATE TABLE object_lesson_record (student_id, lesson_date, attendance, progress, homework, lesson_memo, daily_test_assessment, previous_homework_assessment, cut_fields, observed_at)");
  db.run("CREATE TABLE cache_payload_envelope (cache_key, entity_kind, payload_json, synced_at_ms)");
  if (o.plantedSavedMarker) {
    // Plant a marker in the saved row of `day` inside the cache — must NEVER leak into board-<day>.json.
    db.query("INSERT INTO object_lesson_record VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      PUPILS.vega.lms,
      o.day,
      "Y",
      `- ${o.plantedSavedMarker}`,
      `- ${o.plantedSavedMarker}`,
      `- ${o.plantedSavedMarker}`,
      "9",
      "4",
      "[]",
      `${o.day}T21:00:00Z`,
    );
  }
  db.close();

  const pupilsPath = join(outDir, "pupils.json");
  writeFileSync(pupilsPath, JSON.stringify({ [PUPILS.vega.key]: "p-abcdefghjk" }), { mode: 0o600 });
  const d1Path = join(listsDir, "d1.jsonl");
  writeFileSync(d1Path, `${o.decisions.map((d) => JSON.stringify(d)).join("\n")}\n`, { mode: 0o600 });
  return { fromDir, daysDir, pupilsPath, d1Path };
}

describe("F1h Rule 1: class_notice sends one remind without student when whole-class, per pupil when subset", () => {
  test("whole-class class_notice sends 1 remind without student with until_on; both pupils take it from opened record view", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      const ctx = {
        url: h.service.url,
        socket: h.settings.socket,
        login: "teacher@tailnet.invalid",
        origin: h.settings.origin,
        day: TODAY,
        pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key, [PUPILS.rigel.lms]: PUPILS.rigel.key },
        teacher: "t-1",
        now: h.clock,
      };
      const rs = parseResolutionsJsonl([
        JSON.stringify({ of: "d-cn", day: TODAY, pupil: "class", kind: "class_notice", value: { text: "Holiday class notice", due_on: TODAY } }),
        JSON.stringify({ of: "d-take-v", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_notice", value: { notice: "d-cn" } }),
        JSON.stringify({ of: "d-take-r", day: TODAY, pupil: PUPILS.rigel.lms, kind: "take_notice", value: { notice: "d-cn" } }),
      ].join("\n"));
      const ds: Decision[] = [
        { id: "d-cn", day: TODAY, pupil: "class", field: "none", kind: "class_notice", value: "Holiday class notice", source: "memory", after_save: false },
        { id: "d-take-v", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "take_notice", value: "Holiday class notice", source: "memory", after_save: false },
        { id: "d-take-r", day: TODAY, pupil: PUPILS.rigel.lms, field: "memo", kind: "take_notice", value: "Holiday class notice", source: "memory", after_save: false },
      ];
      const joined = joinDecisionsAndResolutions(ds, rs);
      expect(joined.ok).toBe(true);
      if (!joined.ok) return;

      const out = await replayDayDecisions(ctx, joined.presses);
      const byId = new Map(out.results.map((r) => [r.id, r]));
      expect(byId.get("d-cn")).toMatchObject({ outcome: "kept", pressName: "remind" });
      expect(byId.get("d-take-v")).toMatchObject({ outcome: "kept", pressName: "write_record" });
      expect(byId.get("d-take-r")).toMatchObject({ outcome: "kept", pressName: "write_record" });

      // Exactly ONE reminder created, with NO student and with until_on = due_on + 14 days.
      const remKeys = Object.keys(byId.get("d-cn")?.revisions ?? {}).filter((k) => k.startsWith("reminder:"));
      expect(remKeys.length).toBe(1);
      const rem = h.behind.play.get("reminder", remKeys[0]!.slice("reminder:".length));
      expect(rem?.props["student"]).toBeUndefined();
      expect(rem?.props["kind"]).toBe("parent_notice");
      expect(rem?.props["due"]).toBe(TODAY);
      expect(rem?.props["until_on"]).toBe(addDays(TODAY, 14));

      // Both pupils' memos hold the taken notice text, and neither marks memo as typed.
      expect(String(h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, TODAY))?.props["lesson_memo"] ?? "")).toContain("Holiday class notice");
      expect(String(h.behind.play.get("lesson_record", recordKey(PUPILS.rigel.key, TODAY))?.props["lesson_memo"] ?? "")).toContain("Holiday class notice");
      expect(out.typedFields.get(PUPILS.vega.lms)?.has("memo") ?? false).toBe(false);
      expect(out.typedFields.get(PUPILS.rigel.lms)?.has("memo") ?? false).toBe(false);
      expect(out.results.length).toBe(3);
    } finally {
      await h.close();
    }
  }, 20_000);

  test("whole-class class_notice due in the future is not offered today -> take_notice refused with notice_not_offered", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      const ctx = {
        url: h.service.url,
        socket: h.settings.socket,
        login: "teacher@tailnet.invalid",
        origin: h.settings.origin,
        day: TODAY,
        pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key },
        teacher: "t-1",
        now: h.clock,
      };
      const rs = parseResolutionsJsonl([
        JSON.stringify({ of: "d-cn", day: TODAY, kind: "class_notice", value: { text: "Future notice", due_on: NEXT_LESSON } }),
        JSON.stringify({ of: "d-take-v", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_notice", value: { notice: "d-cn" } }),
      ].join("\n"));
      const ds: Decision[] = [
        { id: "d-cn", day: TODAY, pupil: "class", field: "none", kind: "class_notice", value: "Future notice", source: "memory", after_save: false },
        { id: "d-take-v", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "take_notice", value: "Future notice", source: "memory", after_save: false },
      ];
      const joined = joinDecisionsAndResolutions(ds, rs);
      expect(joined.ok).toBe(true);
      if (!joined.ok) return;
      const out = await replayDayDecisions(ctx, joined.presses);
      const byId = new Map(out.results.map((r) => [r.id, r]));
      expect(byId.get("d-cn")).toMatchObject({ outcome: "kept", pressName: "remind" });
      expect(byId.get("d-take-v")).toMatchObject({ outcome: "refused", code: "notice_not_offered" });
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1h Rule 2: set_day and take_notice by calendar day", () => {
  test("set_day pressed before record opened; take_notice {calendar: day} takes single-day and existing calendar notices; missing -> notice_not_offered", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      const examDay = addDays(TODAY, 6);
      const absentDay = addDays(TODAY, 9);
      const ctx = {
        url: h.service.url,
        socket: h.settings.socket,
        login: "teacher@tailnet.invalid",
        origin: h.settings.origin,
        day: TODAY,
        pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key, [PUPILS.rigel.lms]: PUPILS.rigel.key },
        teacher: "t-1",
        now: h.clock,
      };
      const rs = parseResolutionsJsonl([
        // Take order reversed on purpose: take_notice appears before set_day in R!
        JSON.stringify({ of: "d-cal-exam", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_notice", value: { calendar: examDay } }),
        JSON.stringify({ of: "d-cal-existing", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_notice", value: { calendar: CLOSED_DAY } }),
        JSON.stringify({ of: "d-cal-missing", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_notice", value: { calendar: absentDay } }),
        JSON.stringify({ of: "d-set-exam", day: TODAY, pupil: "class", kind: "set_day", value: { day: examDay, kind: "exam", label: "1월 월말평가" } }),
        // Pupil-specific extra lesson for Rigel only
        JSON.stringify({ of: "d-set-rigel", day: TODAY, pupil: PUPILS.rigel.lms, kind: "set_day", value: { day: addDays(TODAY, 4), kind: "extra_lesson", label: DAY_LABELS.extra_lesson } }),
        JSON.stringify({ of: "d-cal-rigel", day: TODAY, pupil: PUPILS.rigel.lms, kind: "take_notice", value: { calendar: addDays(TODAY, 4) } }),
      ].join("\n"));
      const ds: Decision[] = [
        { id: "d-cal-exam", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "take_notice", value: "exam notice", source: "memory", after_save: false },
        { id: "d-cal-existing", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "take_notice", value: "closed notice", source: "memory", after_save: false },
        { id: "d-cal-missing", day: TODAY, pupil: PUPILS.vega.lms, field: "memo", kind: "take_notice", value: "no notice", source: "memory", after_save: false },
        { id: "d-set-exam", day: TODAY, pupil: "class", field: "none", kind: "set_day", value: "exam day", source: "memory", after_save: false },
        { id: "d-set-rigel", day: TODAY, pupil: PUPILS.rigel.lms, field: "none", kind: "set_day", value: "extra", source: "memory", after_save: false },
        { id: "d-cal-rigel", day: TODAY, pupil: PUPILS.rigel.lms, field: "memo", kind: "take_notice", value: "extra notice", source: "memory", after_save: false },
      ];
      const joined = joinDecisionsAndResolutions(ds, rs);
      expect(joined.ok).toBe(true);
      if (!joined.ok) return;

      const out = await replayDayDecisions(ctx, joined.presses);
      const byId = new Map(out.results.map((r) => [r.id, r]));
      expect(byId.get("d-set-exam")).toMatchObject({ outcome: "kept", pressName: "set_day" });
      expect(byId.get("d-set-rigel")).toMatchObject({ outcome: "kept", pressName: "set_day" });
      expect(byId.get("d-cal-exam")).toMatchObject({ outcome: "kept", pressName: "write_record" });
      expect(byId.get("d-cal-existing")).toMatchObject({ outcome: "kept", pressName: "write_record" });
      expect(byId.get("d-cal-missing")).toMatchObject({ outcome: "refused", code: "notice_not_offered" });
      expect(byId.get("d-cal-rigel")).toMatchObject({ outcome: "kept", pressName: "write_record" });

      const vegaMemo = String(h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, TODAY))?.props["lesson_memo"] ?? "");
      expect(vegaMemo).toContain("1월 월말평가");
      expect(vegaMemo).toContain("휴원합니다");
      expect(vegaMemo).not.toContain("보강");
      const rigelMemo = String(h.behind.play.get("lesson_record", recordKey(PUPILS.rigel.key, TODAY))?.props["lesson_memo"] ?? "");
      expect(rigelMemo).toContain("보강");
      expect(h.behind.play.get("calendar_day", `${examDay}|all`)?.props["kind"]).toBe("exam");
      expect(h.behind.play.get("calendar_day", `${addDays(TODAY, 4)}|${PUPILS.rigel.key}`)?.props["kind"]).toBe("extra_lesson");
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1h Rule 3: homework_given carries every how through next_time view and refuses unoffered parts", () => {
  test("passes how (correct, preview_video, clinic paper) through next_time view; view writes the text; unoffered part refused", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      // Seed an unmarked clinic paper for Vega via the real `choose_clinic` action so `paper:<key>` is offered by `next_time`.
      const clinicKey = "c-f1h-clinic";
      const seedItem = storeRef("item", "900000004002");
      const seedRes = h.behind.play.batch({
        request_id: "seed-clinic-f1h",
        actions: [
          {
            request_id: "1",
            action_type: "choose_clinic",
            parameters: {
              this: storeRef("lesson_decision", "d-seed-clinic-f1h"),
              choice: "wrong_items",
              proposal_by: "nobody",
              seen: [],
              options: ["wrong_items"],
              blind: false,
              on_paper_first: false,
              expected: "clinic done",
              check_on: NEXT_LESSON,
              teacher: storeRef("teacher", "t-1"),
              device: "pc",
              tapped_at: `${TODAY}T11:00:00Z`,
              paper: storeRef("paper", clinicKey),
              student: storeRef("student", PUPILS.vega.key),
              kind: "wrong_items",
              occasion: "book_or_lesson",
              title: "오답클리닉 F1h",
              sources: [],
              items: [seedItem],
              types: [],
              dropped: [],
              made_on: TODAY,
            },
          },
        ],
      }, `${TODAY}T11:00:00Z`);
      if (!seedRes.ok) throw new Error(JSON.stringify(seedRes));
      expect(seedRes.ok).toBe(true);

      const ctx = {
        url: h.service.url,
        socket: h.settings.socket,
        login: "teacher@tailnet.invalid",
        origin: h.settings.origin,
        day: TODAY,
        pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key, [PUPILS.rigel.lms]: PUPILS.rigel.key },
        teacher: "t-1",
        now: h.clock,
      };
      // First read next_time for Vega to discover real offered keys (section + preview + clinic paper).
      const ntResp = await fetch(`${ctx.url}/api/job/next_time`, {
        method: "POST",
        headers: { "tailscale-user-login": ctx.login, origin: ctx.origin, "content-type": "application/json" },
        body: JSON.stringify({ input: { student: PUPILS.vega.key, day: TODAY }, edits: {}, size: "pc" }),
        unix: ctx.socket,
      } as RequestInit);
      const nt = (await ntResp.json()) as { content: { lines: { unit: string; source: string; came: string[]; beside?: boolean }[] } };
      const nextSec = nt.content.lines.find((l) => l.source === "next" && !l.beside);
      const previewLine = nt.content.lines.find((l) => l.source === "preview" && !l.came.includes("solve"));
      const clinicLine = nt.content.lines.find((l) => l.unit === `paper:${clinicKey}`);
      expect(nextSec).toBeDefined();
      expect(previewLine).toBeDefined();
      expect(clinicLine).toBeDefined();

      const chosenUnits = [nextSec!.unit, ...(previewLine ? [previewLine.unit] : []), clinicLine!.unit];
      const chosenHow: Record<string, string[]> = {
        [nextSec!.unit]: ["solve", "correct"],
        ...(previewLine ? { [previewLine.unit]: ["preview", "preview_video"] } : {}),
        [clinicLine!.unit]: ["correct"],
      };

      const out = await replayDayDecisions(ctx, [
        {
          id: "d-hw-parts",
          day: TODAY,
          pupil: PUPILS.vega.lms,
          field: "homework",
          kind: "homework_given",
          value: { due_on: NEXT_LESSON, units: chosenUnits, how: chosenHow },
          source: "memory",
          after_save: false,
        },
        {
          id: "d-hw-unoffered",
          day: TODAY,
          pupil: PUPILS.rigel.lms,
          field: "homework",
          kind: "homework_given",
          value: { due_on: NEXT_LESSON, units: ["paper:does-not-exist"] },
          source: "memory",
          after_save: false,
        },
        {
          id: "d-hw-mixed-unoffered",
          day: TODAY,
          pupil: PUPILS.rigel.lms,
          field: "homework",
          kind: "homework_given",
          value: { due_on: NEXT_LESSON, units: [nextSec!.unit, "paper:does-not-exist"] },
          source: "memory",
          after_save: false,
        },
        ...(previewLine
          ? [{
            id: "d-hw-bad-how",
            day: TODAY,
            pupil: PUPILS.vega.lms,
            field: "homework" as const,
            kind: "homework_given",
            value: { due_on: NEXT_LESSON, units: [previewLine.unit], how: { [previewLine.unit]: ["solve"] }, correction: "new_fact" },
            source: "memory" as const,
            after_save: false,
          }]
          : []),
      ]);
      const byId = new Map(out.results.map((r) => [r.id, r]));
      expect(byId.get("d-hw-parts")).toMatchObject({ outcome: "kept", pressName: "set_homework" });
      expect(byId.get("d-hw-unoffered")?.outcome).toBe("refused");
      expect(byId.get("d-hw-unoffered")?.code).toBe("next_time.nothing_chosen");
      expect(byId.get("d-hw-mixed-unoffered")?.outcome).toBe("refused");
      if (previewLine) {
        expect(byId.get("d-hw-bad-how")).toMatchObject({ outcome: "refused", code: "how_not_offered" });
      }

      const hwRevs = Object.keys(byId.get("d-hw-parts")?.revisions ?? {}).filter((k) => k.startsWith("homework:"));
      expect(hwRevs.length).toBeGreaterThanOrEqual(1);
      const hwObj = await h.behind.store.get("homework", hwRevs[0]!.slice("homework:".length));
      const hwText = String(hwObj?.props["text"] ?? "");
      expect(hwText).toContain(`- ${NEXT_LESSON}까지`);
      expect(hwText).toContain("풀이 및 오답");
      expect(hwText).toContain("오답클리닉 F1h 오답풀이");
      if (previewLine) expect(hwText).toContain("예습 및 예습영상 업로드");
      void homeworkKey;
      void paperKey;
    } finally {
      await h.close();
    }
  }, 45_000);
});

describe("F1h Rule 4: take_line takes carryover/clinic/absent lines from opened daily_record view without marking typedFields", () => {
  test("take_line takes carryover (as_is and as_done) into progress and clinic into homework; missing -> line_not_offered", async () => {
    const h = await new House((x) => memory(x.clock)).open({ ops: makeOps() });
    try {
      const prevDay = addDays(TODAY, -2);
      // Seed a previous saved record with an ongoing certification test / unit line and an unmarked clinic today.
      const clinicKey = "c-f1h-pale";
      const seedRes = h.behind.play.batch({
        request_id: "seed-prev-rec",
        actions: [
          {
            request_id: "1",
            action_type: "write_record",
            parameters: {
              this: storeRef("lesson_record", recordKey(PUPILS.vega.key, prevDay)),
              student: storeRef("student", PUPILS.vega.key),
              lesson_on: prevDay,
              attendance: "Y",
              progress: "- Orrery 1-1, 1-2 소인수분해 진행 중\n- 인증시험 진행 중",
              homework: "- Prev hw",
              lesson_memo: "",
              version: 1,
              written_at: `${prevDay}T12:00:00Z`,
            },
          },
          {
            request_id: "2",
            action_type: "settle_record",
            parameters: {
              this: storeRef("lesson_record", recordKey(PUPILS.vega.key, prevDay)),
              state: "on_lms",
            },
          },
          {
            request_id: "3",
            action_type: "choose_clinic",
            parameters: {
              this: storeRef("lesson_decision", "d-seed-pale-clinic"),
              choice: "wrong_items",
              proposal_by: "nobody",
              seen: [],
              options: ["wrong_items"],
              blind: false,
              on_paper_first: false,
              expected: "clinic done",
              check_on: NEXT_LESSON,
              teacher: storeRef("teacher", "t-1"),
              device: "pc",
              tapped_at: `${TODAY}T11:00:00Z`,
              paper: storeRef("paper", clinicKey),
              student: storeRef("student", PUPILS.vega.key),
              kind: "wrong_items",
              occasion: "book_or_lesson",
              title: "Pale clinic F1h",
              sources: [],
              items: [storeRef("item", "900000004002")],
              types: [],
              dropped: [],
              made_on: TODAY,
            },
          },
          {
            request_id: "4",
            action_type: "move_paper",
            parameters: {
              this: storeRef("paper", clinicKey),
              state: "printed",
            },
          },
        ],
      }, `${prevDay}T12:00:00Z`);
      if (!seedRes.ok) throw new Error(JSON.stringify(seedRes));
      expect(seedRes.ok).toBe(true);

      const ctx = {
        url: h.service.url,
        socket: h.settings.socket,
        login: "teacher@tailnet.invalid",
        origin: h.settings.origin,
        day: TODAY,
        pupilMap: { [PUPILS.vega.lms]: PUPILS.vega.key },
        teacher: "t-1",
        now: h.clock,
      };
      const rs = parseResolutionsJsonl([
        JSON.stringify({ of: "d-carry-0", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_line", value: { key: "carry:0", as_done: true } }),
        JSON.stringify({ of: "d-carry-1", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_line", value: { key: "carry:1" } }),
        JSON.stringify({ of: "d-clinic-0", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_line", value: { key: clinicKey } }),
        JSON.stringify({ of: "d-carry-bad", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_line", value: { key: "carry:99" } }),
      ].join("\n"));
      const ds: Decision[] = [
        { id: "d-carry-0", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "take_line", value: "done", source: "memory", after_save: false },
        { id: "d-carry-1", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "take_line", value: "cert", source: "memory", after_save: false },
        { id: "d-clinic-0", day: TODAY, pupil: PUPILS.vega.lms, field: "homework", kind: "take_line", value: "clinic", source: "memory", after_save: false },
        { id: "d-carry-bad", day: TODAY, pupil: PUPILS.vega.lms, field: "progress", kind: "take_line", value: "missing", source: "memory", after_save: false },
      ];
      const joined = joinDecisionsAndResolutions(ds, rs);
      expect(joined.ok).toBe(true);
      if (!joined.ok) return;

      const out = await replayDayDecisions(ctx, joined.presses);
      const byId = new Map(out.results.map((r) => [r.id, r]));
      expect(byId.get("d-carry-0")).toMatchObject({ outcome: "kept", pressName: "write_record" });
      expect(byId.get("d-carry-1")).toMatchObject({ outcome: "kept", pressName: "write_record" });
      expect(byId.get("d-clinic-0")).toMatchObject({ outcome: "kept", pressName: "write_record" });
      expect(byId.get("d-carry-bad")).toMatchObject({ outcome: "refused", code: "line_not_offered" });

      const rec = h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, TODAY));
      const prog = String(rec?.props["progress"] ?? "");
      const hw = String(rec?.props["homework"] ?? "");
      expect(prog).toContain("Orrery 1-1, 1-2 소인수분해 완료");
      expect(prog).toContain("인증시험 진행 중");
      expect(hw).toContain("오답클리닉 1문항 풀이");
      expect(out.typedFields.get(PUPILS.vega.lms)?.has("progress") ?? false).toBe(false);
      expect(out.typedFields.get(PUPILS.vega.lms)?.has("homework") ?? false).toBe(false);
    } finally {
      await h.close();
    }
  }, 20_000);
});

describe("F1h Rule 5: needs prints next_time_parts, record_offers, calendar_days, r_examples, and never leaks saved row", () => {
  test("board-<day>.json holds r_examples, calendar_days, next_time_parts, record_offers and strips planted saved marker", async () => {
    await withTmp("needs-f1h", (dir) => {
      const marker = "PLANTED_SAVED_ROW_MARKER_F1H_98765";
      const prevDay = addDays(TODAY, -2);
      const closedAhead = addDays(TODAY, 5);
      const env = seedMinimalWorld(dir, {
        day: TODAY,
        plantedSavedMarker: marker,
        extraMemory: [
          { type: "reminder", key: "rem-cls-1", props: { text: "Class-wide notice", kind: "parent_notice", due: TODAY, status: "open" } },
        ],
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
            request_id: "seed-cal-f1h",
            actions: [
              {
                request_id: "1",
                action_type: "set_calendar_day",
                parameters: {
                  this: storeRef("calendar_day", `${closedAhead}|all`),
                  day: closedAhead,
                  kind: "closed",
                  label: "겨울방학",
                },
              },
              {
                request_id: "2",
                action_type: "write_record",
                parameters: {
                  this: storeRef("lesson_record", recordKey(anonKey, prevDay)),
                  student: storeRef("student", anonKey),
                  lesson_on: prevDay,
                  attendance: "Y",
                  progress: "- Orrery 1-1, Prime factors 진행 중",
                  homework: "- Prev hw",
                  lesson_memo: "",
                  version: 1,
                  written_at: `${prevDay}T12:00:00Z`,
                },
              },
              {
                request_id: "3",
                action_type: "approve_record",
                parameters: {
                  this: storeRef("lesson_record", recordKey(anonKey, prevDay)),
                },
              },
              {
                request_id: "4",
                action_type: "settle_record",
                parameters: {
                  this: storeRef("lesson_record", recordKey(anonKey, prevDay)),
                  state: "on_lms",
                },
              },
            ],
          }, `${TODAY}T00:00:00Z`);
          if (!r.ok) throw new Error(JSON.stringify(r));
          expect(r.ok).toBe(true);
        },
      });
      expect(code).toBe(0);

      const rawBoard = readFileSync(join(out, `board-${TODAY}.json`), "utf8");
      const rawTemplate = readFileSync(join(out, `r-${TODAY}.template.jsonl`), "utf8");
      expect(rawBoard).not.toContain(marker);
      expect(rawTemplate).not.toContain(marker);

      const board = JSON.parse(rawBoard) as {
        r_examples: Record<string, Record<string, unknown>>;
        calendar_days: { day: string; kind: string }[];
        class_notices: { key: string; text: string }[];
        pupils: {
          next_time_parts: { key: string; label: string; source: string; allowed_hows: string[][] }[];
          next_time_due_choices: unknown[];
          record_offers: {
            notices: { key: string; text: string }[];
            carryover: { key: string; text: string; as_done_text: string }[];
            clinics: { key: string; text: string }[];
            maybe_told: { key: string; text: string }[];
          };
        }[];
      };

      // Every R kind + outside has an example that passes parseResolutionsJsonl.
      for (const k of [...RESOLUTION_PRESS_KINDS, "outside"]) {
        expect(board.r_examples[k]).toBeDefined();
        const parsed = parseResolutionsJsonl(JSON.stringify(board.r_examples[k]));
        expect(parsed.length).toBe(1);
      }
      expect(board.calendar_days.some((d) => d.day === closedAhead && d.kind === "closed")).toBe(true);
      expect(board.class_notices.some((n) => n.key === "rem-cls-1")).toBe(true);

      const p = board.pupils[0]!;
      expect(Array.isArray(p.next_time_parts)).toBe(true);
      expect(Array.isArray(p.next_time_due_choices)).toBe(true);
      expect(p.record_offers.notices.some((n) => n.key === "rem-cls-1")).toBe(true);
      expect(p.record_offers.notices.some((n) => n.key.startsWith("cal:closed:"))).toBe(true);
      expect(p.record_offers.carryover.some((c) => c.key === "carry:0")).toBe(true);
      expect(p.record_offers.carryover[0]?.as_done_text).toContain("완료");
    });
  });
});

describe("F1h Rule 6: unknown kind or invalid form refused by name before run starts", () => {
  test("refuses moved_lesson, single-pupil exam, bad set_day/take_line/take_notice/how, and unknown kind", () => {
    const cases = [
      JSON.stringify({ of: "d1", day: TODAY, pupil: PUPILS.vega.lms, kind: "unknown_press_kind", value: {} }),
      JSON.stringify({ of: "d1", day: TODAY, pupil: "class", kind: "set_day", value: { day: addDays(TODAY, 3), kind: "moved_lesson", label: "수업 이동" } }),
      JSON.stringify({ of: "d1", day: TODAY, pupil: PUPILS.vega.lms, kind: "set_day", value: { day: addDays(TODAY, 3), kind: "exam", label: "월말평가" } }),
      JSON.stringify({ of: "d1", day: TODAY, pupil: "class", kind: "set_day", value: { kind: "closed", label: "휴원" } }),
      JSON.stringify({ of: "d1", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_line", value: {} }),
      JSON.stringify({ of: "d1", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_line", value: { key: "carry:0", kind: "carryover" } }),
      JSON.stringify({ of: "d1", day: TODAY, pupil: PUPILS.vega.lms, kind: "take_notice", value: {} }),
      JSON.stringify({ of: "d1", day: TODAY, pupil: PUPILS.vega.lms, kind: "homework_given", value: { due_on: NEXT_LESSON, units: ["ZZ01|12|2"], how: { "ZZ01|12|2": ["bogus_how"] } } }),
    ];
    for (const line of cases) {
      expect(() => parseResolutionsJsonl(line)).toThrow(/invalid_resolution/);
    }
    // Every R_EXAMPLES entry parses cleanly.
    for (const ex of Object.values(R_EXAMPLES)) {
      expect(parseResolutionsJsonl(JSON.stringify(ex)).length).toBe(1);
    }
    expect(judgeRuleDigest()).toBe(FROZEN_DIGEST);
  });
});

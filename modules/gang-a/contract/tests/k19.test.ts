/**
 * K19: the store: presses, refusals, marks, papers — prove, then mend.
 * One test for each claim (1..10), playing the exact sequence against the real code.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalDigest } from "../effect/approval.ts";
import { EFFECT_RULES } from "../effect/rules.ts";
import { effectFromStore } from "../effect/store.ts";
import { follows } from "../effect/trace.ts";
import { HOMEWORK, NEXT_LESSON, PUPILS, SEED_TIME, SITTINGS, TEACHER, TODAY, itemKey } from "../invented/class.ts";
import { NOTHING_READ } from "../invented/play.ts";
import { REPORT_NO, REPORT_WARNINGS, reportForm, reportPage } from "../invented/report.ts";
import { composeRecord, type DayToldRow, type TestRow as RecordTestRow } from "../job/kinds/daily-record.ts";
import marksKind, { type Content as MarksContent } from "../job/kinds/marks.ts";
import nextTimeKind, { type NextTimeContent } from "../job/kinds/next-time.ts";
import { answerKey, copyTap, decisionKey, effectKey, enrollmentKey, homeworkKey, leftKey, paperKey, recordKey, storeRef as ref } from "../keys.ts";
import { jobAsk } from "../messages/api.ts";
import { press as pressSchema, type Press } from "../messages/press.ts";
import { writesOver } from "../messages/saw.ts";
import { homeworkInputFrom, homeworkSteps, rulesToRegister } from "../rules/propose.ts";
import { toolsOut } from "../rules/tools.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { answerTo, fromPress } from "../store/from-press.ts";
import { fromResults } from "../store/from-results.ts";
import type { MemoryStore } from "../store/memory.ts";
import { sheetOf } from "../store/papers.ts";
import type { EffectKind } from "../vocabulary.ts";
import { Jobs, nobodyAnswers, type OpAnswers } from "../../service/jobs.ts";
import type { Store } from "../../service/store.ts";

const NOW = `${TODAY}T09:30:00Z`;
const VEGA = PUPILS.vega.key;
const ALTAIR = PUPILS.altair.key;
const MIRA = PUPILS.mira.key;
const RIGEL = PUPILS.rigel.key;
const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: NOW };
const DECIDED = { proposal_by: "nobody", seen: [], options: ["ok"], blind: false, on_paper_first: false, expected: "holds", check_on: NEXT_LESSON } as const;

function wrapStore(mem: MemoryStore, now = () => NOW): Store {
  return {
    get: async (type: string, key: string) => mem.get(type, key),
    fn: async (name: string, args: Record<string, unknown>) => mem.fn(name, args),
    naming: async () => [],
    batch: async (b: Parameters<MemoryStore["batch"]>[0]) => mem.batch(b, now()),
    was: async () => null,
  } as unknown as Store;
}

function makeRig(ops: OpAnswers = nobodyAnswers, initialNow = NOW) {
  const mem = memoryStore();
  let curNow = initialNow;
  mem.batch({ request_id: "seed-rules", actions: rulesToRegister(() => null).map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
  const dir = mkdtempSync(join(tmpdir(), "k19-"));
  const jobs = new Jobs({ store: wrapStore(mem, () => curNow), ops, now: () => Date.parse(curNow), dir });
  const setNow = (t: string) => { curNow = t; };
  const ctx = (teacher = TEACHER, draftOverride?: Parameters<typeof fromPress>[1]["draft"]) => ({
    teacher,
    now: curNow,
    find: (t: string, k: string) => mem.get(t, k),
    ...NOTHING_READ,
    ask: (fn: string, args: Record<string, unknown>) => mem.fn(fn, args),
    ruleOf: (k: string) => EFFECT_RULES[k as EffectKind],
    draft: draftOverride ?? (() => null),
  });
  const send = (p: Record<string, unknown>, opts?: { saw?: Record<string, string>; teacher?: string; draft?: Parameters<typeof fromPress>[1]["draft"]; at?: string; device?: string }) => {
    const teacher = opts?.teacher ?? TEACHER;
    const parsed = pressSchema.parse({ at: opts?.at ?? curNow, device: opts?.device ?? "pc", saw: opts?.saw ?? {}, ...p }) as Press;
    const autoSaw = opts?.saw ?? Object.fromEntries(writesOver(parsed, teacher).map((id) => {
      const cut = id.indexOf(":");
      return [id, mem.get(id.slice(0, cut), id.slice(cut + 1))?.revision ?? ""];
    }));
    const full = { ...parsed, saw: autoSaw } as Press;
    const made = fromPress(full, ctx(teacher, opts?.draft));
    const res = made.ok ? mem.batch(made.batch, curNow) : made;
    return answerTo(full.tap, res, 1, [], () => undefined, made.ok ? made.note : undefined);
  };
  const direct = (id: string, actions: { request_id: string; action_type: string; parameters: Record<string, unknown> }[], at = curNow) =>
    mem.batch({ request_id: id, actions: actions as never }, at);
  const mustDirect = (id: string, actions: { request_id: string; action_type: string; parameters: Record<string, unknown> }[], at = curNow) => {
    const res = direct(id, actions, at);
    if (!res.ok) throw new Error(`direct ${id} failed: ${res.code} ${JSON.stringify(res)}`);
    return res;
  };
  const close = () => rmSync(dir, { recursive: true, force: true });
  return { mem, jobs, ctx, send, direct, mustDirect, setNow, close };
}

describe("K19: presses, refusals, marks, papers", () => {
  // Claim 1: stale study_report / alimtalk admitted when newer daily_record save e2 is confirmed before approve_text
  test("Claim 1: study_report and alimtalk drawn from e1 are refused with text_not_proven after newer daily_record e2 is confirmed", async () => {
    const saved1 = { progress: "- Prime factors, step 1", attendance: "Y" };
    const form1 = reportForm(PUPILS.vega.lms, saved1, "A");
    const ops: OpAnswers = {
      ask: async (c) => {
        if (c.op === "dailyrecord.get") {
          return {
            is: "ok",
            data: {
              records: [{
                lessonDate: TODAY, recordStatus: "observed", reportState: "created", reportSeq: REPORT_NO,
                fields: Object.entries(saved1).map(([field, value]) => ({ field, value })),
              }],
            },
          };
        }
        if (c.op === "studyreport.plan") return { is: "ok", data: { form: form1, warnings: REPORT_WARNINGS } };
        if (c.op === "studyreport.view") return { is: "ok", data: { text: reportPage(form1) } };
        if (c.op === "alimtalk.plan") return { is: "ok", data: { planSha256: "a".repeat(64) } };
        return null;
      },
      others: async () => ({}),
    };
    const r = makeRig(ops);
    try {
      // Open gates for daily_record, study_report, and alimtalk before e1.
      r.mustDirect("open-gates", [
        { request_id: "1", action_type: "name_first", parameters: { this: ref("effect_gate", "daily_record"), kind: "daily_record", subject: VEGA, teacher: ref("teacher", TEACHER) } },
        { request_id: "2", action_type: "name_first", parameters: { this: ref("effect_gate", "study_report"), kind: "study_report", subject: VEGA, teacher: ref("teacher", TEACHER) } },
        { request_id: "3", action_type: "name_first", parameters: { this: ref("effect_gate", "alimtalk"), kind: "alimtalk", subject: VEGA, teacher: ref("teacher", TEACHER) } },
      ], `${TODAY}T08:50:00Z`);
      // Confirm first daily_record save e1 at 09:00Z.
      const e1 = "e-k19-rec-1";
      r.mustDirect("rec-e1", [
        { request_id: "1", action_type: "write_record", parameters: { this: ref("lesson_record", recordKey(VEGA, TODAY)), student: ref("student", VEGA), lesson_on: TODAY, progress: saved1.progress, attendance: "Y", version: 1, written_at: `${TODAY}T09:00:00Z` } },
        { request_id: "2", action_type: "approve_record", parameters: { this: ref("lesson_record", recordKey(VEGA, TODAY)) } },
        {
          request_id: "3", action_type: "approve_text",
          parameters: {
            this: ref("lesson_decision", "d-k19-rec-1"), text: ref("text_version", "x-k19-rec-1"), effect: ref("effect", e1),
            kind: "daily_record", job: "daily_record", subject: VEGA, student: ref("student", VEGA), day: TODAY, recipient: "lms:record",
            digest: "1".repeat(64), base: "", content: JSON.stringify(saved1), uses: [], decisions: [], sittings: [],
            proposal_by: "nobody", seen: [], options: ["save"], choice: "daily_record", blind: false, on_paper_first: false, ...WHO,
          },
        },
        { request_id: "4", action_type: "take_turn", parameters: { effect: ref("effect", e1) } },
        { request_id: "5", action_type: "begin_effect", parameters: { effect: ref("effect", e1), digest: "1".repeat(64), base: "", plan_dir: "/tmp/p1" } },
        { request_id: "6", action_type: "confirm_effect", parameters: { effect: ref("effect", e1), readback: "{}" } },
        { request_id: "7", action_type: "settle_record", parameters: { this: ref("lesson_record", recordKey(VEGA, TODAY)), state: "on_lms" } },
      ], `${TODAY}T09:00:00Z`);

      // Also test study_report when report is not created yet: view study_report and alimtalk while e1 is newest.
      const srOps: OpAnswers = {
        ...ops,
        ask: async (c) => {
          if (c.op === "dailyrecord.get") {
            return {
              is: "ok",
              data: {
                records: [{
                  lessonDate: TODAY, recordStatus: "observed", reportState: "not_created",
                  fields: Object.entries(saved1).map(([field, value]) => ({ field, value })),
                }],
              },
            };
          }
          return ops.ask(c);
        },
      };
      const srDir = mkdtempSync(join(tmpdir(), "k19-sr-"));
      const srJobs = new Jobs({ store: wrapStore(r.mem, () => NOW), ops: srOps, now: () => Date.parse(NOW), dir: srDir });
      try {
        const srView = await srJobs.view("study_report", jobAsk.parse({ input: { student: VEGA, day: TODAY }, edits: { total: "A" }, size: "pc" }), TEACHER);
        expect(srView?.press).toBeDefined();
        const atView = await r.jobs.view("alimtalk", jobAsk.parse({ input: { student: VEGA, day: TODAY }, edits: {}, size: "pc" }), TEACHER);
        expect(atView?.press).toBeDefined();

        // Now confirm a NEWER daily_record save e2 before the teacher presses approve_text!
        const e2 = "e-k19-rec-2";
        r.mustDirect("rec-e2", [
          { request_id: "1", action_type: "open_kind", parameters: { this: ref("effect_gate", "daily_record") } },
          { request_id: "2", action_type: "write_record", parameters: { this: ref("lesson_record", recordKey(VEGA, TODAY)), student: ref("student", VEGA), lesson_on: TODAY, progress: "- Prime factors, step 2", attendance: "Y", version: 2, written_at: `${TODAY}T09:20:00Z` } },
          { request_id: "3", action_type: "approve_record", parameters: { this: ref("lesson_record", recordKey(VEGA, TODAY)) } },
          {
            request_id: "4", action_type: "approve_text",
            parameters: {
              this: ref("lesson_decision", "d-k19-rec-2"), text: ref("text_version", "x-k19-rec-2"), effect: ref("effect", e2),
              kind: "daily_record", job: "daily_record", subject: VEGA, student: ref("student", VEGA), day: TODAY, recipient: "lms:record",
              digest: "2".repeat(64), base: "", content: JSON.stringify({ progress: "- Prime factors, step 2" }), uses: [], decisions: [], sittings: [],
              proposal_by: "nobody", seen: [], options: ["save"], choice: "daily_record", blind: false, on_paper_first: false, ...WHO,
            },
          },
          { request_id: "5", action_type: "take_turn", parameters: { effect: ref("effect", e2) } },
          { request_id: "6", action_type: "begin_effect", parameters: { effect: ref("effect", e2), digest: "2".repeat(64), base: "", plan_dir: "/tmp/p2" } },
          { request_id: "7", action_type: "confirm_effect", parameters: { effect: ref("effect", e2), readback: "{}" } },
          { request_id: "8", action_type: "settle_record", parameters: { this: ref("lesson_record", recordKey(VEGA, TODAY)), state: "on_lms" } },
        ], `${TODAY}T09:20:00Z`);

        // Press approve_text for study_report drawn from e1: must be refused with text_not_proven (R54).
        const srPress = pressSchema.parse({
          ...srView!.press, tap: "tap-k19-sr-stale", at: NOW, device: "pc", saw: srView!.saw ?? {},
          pages_shown: srView!.view.pages.length, decided: DECIDED,
        }) as Press;
        const srDraft = await srJobs.draft(srPress);
        const srAns = r.send(srPress, { saw: srView!.saw ?? {}, draft: () => srDraft });
        expect(srAns).toMatchObject({ is: "refused", code: "text_not_proven" });

        // Press approve_text for alimtalk drawn from e1: must also be refused with text_not_proven (R54).
        const atPress = pressSchema.parse({
          ...atView!.press, tap: "tap-k19-at-stale", at: NOW, device: "pc", saw: atView!.saw ?? {},
          pages_shown: atView!.view.pages.length, decided: DECIDED,
        }) as Press;
        const atDraft = await r.jobs.draft(atPress);
        const atAns = r.send(atPress, { saw: atView!.saw ?? {}, draft: () => atDraft });
        expect(atAns).toMatchObject({ is: "refused", code: "text_not_proven" });
      } finally {
        rmSync(srDir, { recursive: true, force: true });
      }
    } finally {
      r.close();
    }
  });

  // Claim 2: mark_paper on a waived paper or a draft exam
  test("Claim 2: mark_paper and move_paper refuse a waived paper and a draft exam", () => {
    const r = makeRig();
    try {
      // (a) Waived clinic paper
      const cTap = "tap-k19-c2-clinic";
      const cKey = paperKey(cTap);
      expect(r.send({
        do: "choose_clinic", tap: cTap, student: MIRA, kind: "similar_items", occasion: "book_or_lesson",
        title: "Clinic C2", sources: [], items: [itemKey(11), itemKey(14)], types: [], dropped: [], on: TODAY, decided: DECIDED,
      })).toMatchObject({ is: "kept" });
      expect(r.send({ do: "leave_out", tap: "tap-k19-c2-waive", what: "paper", object: cKey, student: MIRA, on: TODAY, in_force: true })).toMatchObject({ is: "kept" });
      expect(r.mem.get("paper", cKey)?.props["state"]).toBe("waived");

      const markWaived = r.send({ do: "mark_paper", tap: "tap-k19-c2-mark-w", papers: [cKey], on: TODAY, items_total: 2, wrong: [{ number: 1, blank: false }] });
      expect(markWaived.is).toBe("refused");
      expect(r.mem.fn("sql_sittings_of_paper", { paper: cKey, student: MIRA })).toEqual([]);

      // (b) Draft exam paper
      const exKey = "c-k19-draft-exam";
      expect(r.send({ do: "begin_exam", tap: "tap-k19-c2-ex", paper: exKey, title: "Draft Exam", grade: "M1", pupils: [VEGA], on: TODAY })).toMatchObject({ is: "kept" });
      expect(r.mem.get("paper", exKey)?.props["state"]).toBe("draft");

      const markDraft = r.send({ do: "mark_paper", tap: "tap-k19-c2-mark-d", papers: [exKey], student: VEGA, on: TODAY, items_total: 1, wrong: [{ number: 1, blank: false }] });
      expect(markDraft).toMatchObject({ is: "refused", code: "not_chosen_yet" });
      expect(r.mem.get("paper", exKey)?.props["state"]).toBe("draft");
      expect(r.mem.fn("sql_sittings_of_paper", { paper: exKey, student: VEGA })).toEqual([]);

      // Direct move_paper on draft exam to marked (even with a sitting) is refused with not_chosen_yet.
      r.mustDirect("sit-draft", [{
        request_id: "1", action_type: "record_sitting",
        parameters: {
          this: ref("sitting", "own:k19-draft-sit"), student: ref("student", VEGA), label: "Draft Exam", kind: "exam",
          source: "paper", paper: ref("paper", exKey), date_state: "known", taken_on: TODAY, read_at: NOW,
          try_state: "first", items_total: 1, items_wrong: 0, grading: "graded", ...WHO,
        },
      }]);
      const directMove = r.direct("move-draft", [{ request_id: "1", action_type: "move_paper", parameters: { this: ref("paper", exKey), state: "marked" } }]);
      expect(directMove.ok).toBe(false);
      if (!directMove.ok) expect(directMove.failed).toContain("not_chosen_yet");
    } finally {
      r.close();
    }
  });

  // Claim 3: concurrent mark_paper unsolved correction (proves claim; mend in marks.ts:74-126 left to parallel worker)
  test("Claim 3: a mark that nobody solved it, from one device, is not written over by another that has not seen it", () => {
    const r = makeRig();
    try {
      const exKey = "c-k19-c3-exam";
      expect(r.send({ do: "begin_exam", tap: "tap-k19-c3-ex", paper: exKey, title: "Exam C3", grade: "M1", pupils: [VEGA], on: TODAY })).toMatchObject({ is: "kept" });
      for (const n of [1, 2, 3, 4, 5]) {
        expect(r.send({
          do: "set_exam_slot", tap: `tap-k19-c3-s${n}`, paper: exKey, number: n,
          candidates: [itemKey(20 + n)], item: itemKey(20 + n), meant_to_catch: "catch", expected_percent: 60,
        })).toMatchObject({ is: "kept" });
      }
      expect(r.send({
        do: "choose_exam_items", tap: "tap-k19-c3-choose", paper: exKey,
        items: [1, 2, 3, 4, 5].map((n) => itemKey(20 + n)), decided: DECIDED,
      })).toMatchObject({ is: "kept" });

      // Mark exam for VEGA with wrong {2, 5}.
      const mark1 = r.send({
        do: "mark_paper", tap: "tap-k19-c3-m1", papers: [exKey], student: VEGA, on: TODAY, items_total: 5,
        wrong: [{ number: 2, blank: false, unsolved: false }, { number: 5, blank: false, unsolved: false }],
      });
      expect(mark1).toMatchObject({ is: "kept" });
      const sitKey = (r.mem.fn("sql_sittings_of_paper", { paper: exKey, student: VEGA }) as { key: string; revision: string }[])[0]!.key;
      const rev1 = r.mem.get("sitting", sitKey)!.revision;

      // Device A sets #2 unsolved: true.
      const devA = r.send({
        do: "mark_paper", tap: "tap-k19-c3-devA", papers: [exKey], student: VEGA, on: TODAY, items_total: 5,
        wrong: [{ number: 2, blank: false, unsolved: true }, { number: 5, blank: false, unsolved: false }],
        correction: "new_fact",
      }, { saw: { [`sitting:${sitKey}`]: rev1 }, device: "pc" });
      expect(devA).toMatchObject({ is: "kept" });
      expect(r.mem.get("attempt_item", answerKey(sitKey, 2))?.props["unsolved"]).toBe(true);

      // Device B submits stale saw:{sitting:rev1} with #2 unsolved: false.
      // The mark of A must not go without a word (mended by K17 in marks.ts: the sitting moves with each mark).
      const devB = r.send({
        do: "mark_paper", tap: "tap-k19-c3-devB", papers: [exKey], student: VEGA, on: TODAY, items_total: 5,
        wrong: [{ number: 2, blank: false, unsolved: false }, { number: 5, blank: false, unsolved: false }],
        correction: "new_fact",
      }, { saw: { [`sitting:${sitKey}`]: rev1 }, device: "phone" });
      expect(devB.is).toBe("question");
      expect(r.mem.get("attempt_item", answerKey(sitKey, 2))?.props["unsolved"]).toBe(true);
    } finally {
      r.close();
    }
  });

  // Claim 4: LMS-only itemless clinic P1 printed alongside cache clinic P2
  test("Claim 4: itemless clinic P1 and cache clinic P2 printed together stay separate sheets; each reprints and marks alone", async () => {
    const r = makeRig();
    try {
      const p1Tap = "tap-k19-c4-p1", p2Tap = "tap-k19-c4-p2";
      const p1 = paperKey(p1Tap), p2 = paperKey(p2Tap);
      // Seed itemless clinic P1 (types only, items: []) and cache clinic P2 (4 items).
      expect(r.send({
        do: "choose_clinic", tap: p1Tap, student: MIRA, kind: "similar_items", occasion: "book_or_lesson",
        title: "LMS Clinic P1", sources: [], items: [], types: ["900000003001"], per_type: 2, dropped: [], on: TODAY, decided: DECIDED,
      })).toMatchObject({ is: "kept" });
      r.mustDirect("p1-attempt", [{ request_id: "1", action_type: "move_paper", parameters: { this: ref("paper", p1), state: "on_lms", clinic_attempt: "att-k19-p1" } }]);
      expect(r.send({
        do: "choose_clinic", tap: p2Tap, student: MIRA, kind: "similar_items", occasion: "book_or_lesson",
        title: "Cache Clinic P2", sources: [], items: [itemKey(11), itemKey(14), itemKey(17), itemKey(18)], types: [], dropped: [], on: TODAY, decided: DECIDED,
      })).toMatchObject({ is: "kept" });

      // Print [P1, P2] in one print e1 and confirm via follows().
      r.mustDirect("gate-print", [
        { request_id: "1", action_type: "name_first", parameters: { this: ref("effect_gate", "print"), kind: "print", subject: MIRA, teacher: ref("teacher", TEACHER) } },
      ]);
      const e1Tap = "tap-k19-c4-pr1", e1Key = effectKey(e1Tap);
      const printReq = {
        do: "request_effect" as const, tap: e1Tap, kind: "print" as const, subject: MIRA, student: MIRA, thing: p1,
        papers: [p1, p2], day: TODAY, recipient: "printer:bench", base: "", content: { sheets: 2 }, sheets_total: 2, pages_shown: 1,
      };
      const prDigest = approvalDigest(printReq as never);
      expect(r.send({ ...printReq, digest: prDigest }, { draft: () => ({ digest: prDigest, stops: [], decisions: [], sittings: [], job: "print", pages: 1 }) })).toMatchObject({ is: "kept" });
      const e1Obj = effectFromStore(e1Key, r.mem.get("effect", e1Key)!.props);
      const afterPrint = follows(e1Obj, { batch: "a".repeat(64) }, 2, NOW, (t, k) => r.mem.get(t, k), ref);
      r.mustDirect("confirm-e1", [
        { request_id: "1", action_type: "take_turn", parameters: { effect: ref("effect", e1Key) } },
        { request_id: "2", action_type: "begin_effect", parameters: { effect: ref("effect", e1Key), digest: prDigest, base: "", plan_dir: "/tmp/pr1" } },
        { request_id: "3", action_type: "confirm_effect", parameters: { effect: ref("effect", e1Key), readback: "{}" } },
        ...afterPrint.map((a, i) => ({ request_id: String(i + 4), action_type: a.action_type, parameters: a.parameters })),
      ]);
      expect(r.mem.get("paper", p1)?.props["first_no"]).toBe(1);
      expect(r.mem.get("paper", p2)?.props["first_no"]).toBe(1);

      // sheetOf keeps them separate!
      expect(sheetOf(r.ctx(), r.mem.get("paper", p1)!)).toEqual([p1]);
      expect(sheetOf(r.ctx(), r.mem.get("paper", p2)!)).toEqual([p2]);

      // Reprinting P1 alone and P2 alone both pass wholeSheets!
      r.mustDirect("open-print", [{ request_id: "1", action_type: "open_kind", parameters: { this: ref("effect_gate", "print") } }]);
      for (const [tag, only] of [["p1", p1], ["p2", p2]] as const) {
        const req = {
          do: "request_effect" as const, tap: `tap-k19-c4-re-${tag}`, kind: "print" as const, subject: MIRA, student: MIRA, thing: only,
          papers: [only], day: TODAY, recipient: "printer:bench", base: "", content: { sheets: 1 }, sheets_total: 1, pages_shown: 1,
        };
        const dig = approvalDigest(req as never);
        expect(r.send({ ...req, digest: dig }, { draft: () => ({ digest: dig, stops: [], decisions: [], sittings: [], job: "print", pages: 1 }) })).toMatchObject({ is: "kept" });
      }

      // marks job groups P1 and P2 into separate runs (R60, R90).
      const mView = await r.jobs.view("marks", jobAsk.parse({ input: { student: MIRA, day: TODAY }, edits: {}, size: "pc" }), TEACHER);
      const runs = (mView?.content as unknown as MarksContent).runs;
      expect(runs.find((x) => x.parts.some((p) => p.key === p1))?.parts.map((p) => p.key)).toEqual([p1]);
      expect(runs.find((x) => x.parts.some((p) => p.key === p2))?.parts.map((p) => p.key)).toEqual([p2]);

      // Marking [P1, P2] together fails sheet_incomplete as R60 requires; marking each alone succeeds.
      expect(r.send({ do: "mark_paper", tap: "tap-k19-c4-both", papers: [p1, p2], on: TODAY, items_total: 6, wrong: [{ number: 1, blank: false }] })).toMatchObject({ is: "refused", code: "sheet_incomplete" });
      expect(r.send({ do: "mark_paper", tap: "tap-k19-c4-m1", papers: [p1], on: TODAY, items_total: 2, wrong: [{ number: 1, blank: false }] })).toMatchObject({ is: "kept" });
      expect(r.send({ do: "mark_paper", tap: "tap-k19-c4-m2", papers: [p2], on: TODAY, items_total: 4, wrong: [{ number: 2, blank: false }] })).toMatchObject({ is: "kept" });
    } finally {
      r.close();
    }
  });

  // Claim 5: unwaive_paper restores duplicate clinics / DailyTests or replaced papers; leave_out("exam_marks") take-back
  test("Claim 5: unwaive_paper refuses duplicate clinic, duplicate DailyTest, and superseded clinic", () => {
    const r = makeRig();
    try {
      // (a) Clinic C1 waived -> C2 created for same source -> unwaive C1 must be refused (clinic_chosen_already).
      const c1Tap = "tap-k19-c5-c1", c2Tap = "tap-k19-c5-c2";
      const c1 = paperKey(c1Tap);
      expect(r.send({
        do: "choose_clinic", tap: c1Tap, student: MIRA, kind: "similar_items", occasion: "weak_concept",
        title: "Clinic 1", sources: [SITTINGS.mira_mid], items: [itemKey(11)], types: [], dropped: [], on: TODAY, decided: DECIDED,
      })).toMatchObject({ is: "kept" });
      expect(r.send({ do: "leave_out", tap: "tap-k19-c5-w1", what: "paper", object: c1, student: MIRA, on: TODAY, in_force: true })).toMatchObject({ is: "kept" });
      expect(r.send({
        do: "choose_clinic", tap: c2Tap, student: MIRA, kind: "similar_items", occasion: "weak_concept",
        title: "Clinic 2", sources: [SITTINGS.mira_mid], items: [itemKey(14)], types: [], dropped: [], on: TODAY, decided: DECIDED,
      })).toMatchObject({ is: "kept" });
      const unwaiveC1 = r.send({
        do: "leave_out", tap: "tap-k19-c5-u1", what: "paper", object: c1, student: MIRA, on: TODAY, in_force: false, takes_back: leftKey("paper", c1),
      });
      expect(unwaiveC1).toMatchObject({ is: "refused", code: "clinic_chosen_already" });
      expect(r.mem.get("paper", c1)?.props["state"]).toBe("waived");

      // (b) DailyTest D1 waived -> D2 created for same unit/level -> unwaive D1 must be refused (test_open_already).
      const d1Tap = "tap-k19-c5-d1", d2Tap = "tap-k19-c5-d2";
      const d1 = paperKey(d1Tap);
      expect(r.send({ do: "take_test", tap: d1Tap, student: VEGA, unit: "ZZ01|11", level: "basic", number: "940000019051", title: "DT 1", on: TODAY })).toMatchObject({ is: "kept" });
      expect(r.send({ do: "leave_out", tap: "tap-k19-c5-wd1", what: "paper", object: d1, student: VEGA, on: TODAY, in_force: true })).toMatchObject({ is: "kept" });
      expect(r.send({ do: "take_test", tap: d2Tap, student: VEGA, unit: "ZZ01|11", level: "basic", number: "940000019051", title: "DT 2", on: TODAY })).toMatchObject({ is: "kept" });
      const unwaiveD1 = r.send({
        do: "leave_out", tap: "tap-k19-c5-ud1", what: "paper", object: d1, student: VEGA, on: TODAY, in_force: false, takes_back: leftKey("paper", d1),
      });
      expect(unwaiveD1).toMatchObject({ is: "refused", code: "test_open_already" });
      expect(r.mem.get("paper", d1)?.props["state"]).toBe("waived");

      // (c) Clinic C3 superseded by C4 -> leave_out(in_force: true) then takes_back must not resurrect C3.
      const c3Tap = "tap-k19-c5-c3", c4Tap = "tap-k19-c5-c4";
      const c3 = paperKey(c3Tap);
      expect(r.send({
        do: "choose_clinic", tap: c3Tap, student: VEGA, kind: "retest", occasion: "book_or_lesson",
        title: "Clinic 3", sources: [], items: [itemKey(11)], types: [], dropped: [], on: TODAY, decided: DECIDED,
      })).toMatchObject({ is: "kept" });
      expect(r.send({
        do: "choose_clinic", tap: c4Tap, student: VEGA, kind: "retest", occasion: "book_or_lesson",
        title: "Clinic 4", sources: [], items: [itemKey(14)], types: [], dropped: [], on: TODAY, replaces: c3,
        decided: { ...DECIDED, supersedes: decisionKey(c3Tap), correction: "changed_mind" },
      })).toMatchObject({ is: "kept" });
      expect(r.mem.get("paper", c3)?.props["state"]).toBe("waived");
      r.send({ do: "leave_out", tap: "tap-k19-c5-w3", what: "paper", object: c3, student: VEGA, on: TODAY, in_force: true });
      const unwaiveC3 = r.send({
        do: "leave_out", tap: "tap-k19-c5-u3", what: "paper", object: c3, student: VEGA, on: TODAY, in_force: false, takes_back: leftKey("paper", c3),
      });
      expect(unwaiveC3).toMatchObject({ is: "refused", code: "not_backwards" });
      expect(r.mem.get("paper", c3)?.props["state"]).toBe("waived");
      // (d) An exam that was waived only because everybody was absent waits again when an absence is taken back (K14, examReopened).
      const exKey = "c-k19-c5-exam";
      expect(r.send({ do: "begin_exam", tap: "tap-k19-c5-ex", paper: exKey, title: "Exam C5", grade: "M1", pupils: [VEGA], on: TODAY })).toMatchObject({ is: "kept" });
      expect(r.send({ do: "leave_out", tap: "tap-k19-c5-exl1", what: "exam_marks", object: `${exKey}|${VEGA}`, student: VEGA, on: TODAY, in_force: true })).toMatchObject({ is: "kept" });
      expect(r.mem.get("paper", exKey)?.props["state"]).toBe("waived");
      expect(r.send({
        do: "leave_out", tap: "tap-k19-c5-exl2", what: "exam_marks", object: `${exKey}|${VEGA}`, student: VEGA, on: TODAY,
        in_force: false, takes_back: leftKey("exam_marks", `${exKey}|${VEGA}`),
      })).toMatchObject({ is: "kept" });
      expect(r.mem.get("paper", exKey)?.props["state"]).not.toBe("waived");
    } finally {
      r.close();
    }
  });
  test("Claim 6: join_class checks ended enrollments, refuses future ends, end_enrollment enforces until_on >= from_on, end_class enforces not_yours", () => {
    const r = makeRig(nobodyAnswers, "2027-03-10T09:00:00Z");
    try {
      // (a) Ended enrollment E1 (..2027-03-05) on today 2027-03-10; backdated join_class(from_on: 2027-03-01) must fail in_class_already.
      const e1Key = enrollmentKey(VEGA, TEACHER, PUPILS.vega.from);
      expect(r.send({ do: "end_class", tap: "tap-k19-c6-end1", enrollment: e1Key, until_on: "2027-03-05" })).toMatchObject({ is: "kept" });
      const backdated = r.send({
        do: "join_class", tap: "tap-k19-c6-back", student: VEGA, class_label: "Part 2", part: 2, weekdays: ["tue"], from_on: "2027-03-01",
      });
      expect(backdated).toMatchObject({ is: "refused", code: "in_class_already" });

      // (b) Future enrollment E2 (from_on: 2027-04-01); join_class(ends: E2, from_on: 2027-03-20) must be refused (class_begins_later),
      // and direct end_enrollment with until_on < from_on must be refused (not_backwards).
      expect(r.send({
        do: "join_class", tap: "tap-k19-c6-fut", student: VEGA, class_label: "Future", part: 1, weekdays: ["mon"], from_on: "2027-04-01",
      })).toMatchObject({ is: "kept" });
      const e2Key = enrollmentKey(VEGA, TEACHER, "2027-04-01");
      const badEnds = r.send({
        do: "join_class", tap: "tap-k19-c6-badends", student: VEGA, ends: e2Key, class_label: "Earlier", part: 2, weekdays: ["wed"], from_on: "2027-03-20",
      });
      expect(badEnds).toMatchObject({ is: "refused", code: "class_begins_later" });
      const badEndAction = r.direct("bad-end", [{ request_id: "1", action_type: "end_enrollment", parameters: { this: ref("enrollment", e2Key), until_on: "2027-03-19" } }]);
      expect(badEndAction.ok).toBe(false);
      if (!badEndAction.ok) expect(badEndAction.failed).toContain("not_backwards");

      // (c) end_class by another teacher must be refused with not_yours.
      r.mustDirect("teacher-2", [{ request_id: "1", action_type: "record_teacher", parameters: { this: ref("teacher", "t-2"), name: "Teacher Two", active: true } }]);
      const notYours = r.send({ do: "end_class", tap: "tap-k19-c6-ny", enrollment: e2Key, until_on: "2027-04-10" }, { teacher: "t-2" });
      expect(notYours).toMatchObject({ is: "refused", code: "not_yours" });
    } finally {
      r.close();
    }
  });

  // Claim 7: paper printed Monday (D) and marked Wednesday (D+2) vanishes from sql_day_told(student, D)
  test("Claim 7: clinic and DailyTest printed Monday and marked Wednesday stay in Monday sql_day_told as printed, and dailyTestCode does not emit 0", () => {
    const r = makeRig();
    try {
      const mon = "2027-01-11", wed = "2027-01-13";
      const cTap = "tap-k19-c7-cl", dTap = "tap-k19-c7-dt";
      const cKey = paperKey(cTap), dKey = paperKey(dTap);
      expect(r.send({
        do: "choose_clinic", tap: cTap, student: MIRA, kind: "similar_items", occasion: "book_or_lesson",
        title: "Mon Clinic", sources: [], items: [itemKey(11), itemKey(14)], types: [], dropped: [], on: mon, decided: DECIDED,
      })).toMatchObject({ is: "kept" });
      expect(r.send({ do: "take_test", tap: dTap, student: MIRA, unit: "ZZ01|11", level: "basic", number: "940000019071", title: "Mon DT", on: mon })).toMatchObject({ is: "kept" });
      // Print both on Monday.
      r.mustDirect("print-mon", [
        { request_id: "1", action_type: "move_paper", parameters: { this: ref("paper", cKey), state: "printed" } },
        { request_id: "2", action_type: "move_paper", parameters: { this: ref("paper", dKey), state: "printed" } },
      ]);
      // Mark both on Wednesday (taken_on = D+2).
      r.setNow(`${wed}T09:00:00Z`);
      expect(r.send({ do: "mark_paper", tap: "tap-k19-c7-mc", papers: [cKey], on: wed, items_total: 2, wrong: [{ number: 1, blank: false }] })).toMatchObject({ is: "kept" });
      expect(r.send({ do: "mark_paper", tap: "tap-k19-c7-md", papers: [dKey], on: wed, items_total: 5, wrong: [{ number: 1, blank: false }] })).toMatchObject({ is: "kept" });

      // Monday's sql_day_told must still show both as given/unmarked on Monday (state: "printed").
      const monTold = r.mem.fn("sql_day_told", { student: MIRA, day: mon }) as DayToldRow[];
      const monClinic = monTold.find((x) => x.what === "clinic" && x.key === cKey);
      const monDt = monTold.find((x) => x.what === "daily_test" && x.key === dKey);
      expect(monClinic).toBeDefined();
      expect(monClinic?.state).toBe("printed");
      expect(monDt).toBeDefined();
      expect(monDt?.state).toBe("printed");

      // Composing Monday's record must NOT emit dailyTest = "0" and must NOT claim clinic 완료 on Monday.
      const monTests = r.mem.fn("sql_tests_of_day", { student: MIRA, day: mon }) as RecordTestRow[];
      const comp = composeRecord(
        { student: MIRA, lms: PUPILS.mira.lms, day: mon, first_day: false },
        { record: null, decided: [], day_told: monTold, tests: monTests, reminders: [], proposal: { suggestions: [{ field: "dailyTestAssessment", sources: [] }] } },
      );
      expect(comp.dailyTest).toBe("");
      expect(comp.done.some((d) => d.is === "clinic")).toBe(false);
      expect(comp.unmarkedClinics.some((u) => u.key === cKey)).toBe(true);

      // Wednesday's sql_day_told shows the marked sittings (not duplicates).
      const wedTold = r.mem.fn("sql_day_told", { student: MIRA, day: wed }) as DayToldRow[];
      expect(wedTold.filter((x) => x.what === "clinic" && x.state === "marked")).toHaveLength(1);
      expect(wedTold.filter((x) => x.what === "daily_test" && x.state === "marked")).toHaveLength(1);
    } finally {
      r.close();
    }
  });

  // Under homework_amount@2, a copied homework that he checked himself counts as any other (loop.md Q1).
  test("Claim 8: homeworkSteps and next_time count a checked homework from an old record", () => {
    const copiedExcused = { item_count: 12, free_days: 2, done_percent: -1, copied: 1, absent_reason: "ill", units: '["ZZ01|11|1"]' };
    const book = [
      { key: "ZZ01|10", parent: "", level: "large", title: "Whole numbers" },
      { key: "ZZ01|11", parent: "ZZ01|10", level: "small", title: "Prime factors" },
      { key: "ZZ01|11|1", parent: "ZZ01|11", level: "section", title: "Step 1" },
      { key: "ZZ01|12", parent: "ZZ01|10", level: "small", title: "Common divisors" },
      { key: "ZZ01|12|2", parent: "ZZ01|12", level: "section", title: "Step 2" },
    ];
    const sections = [
      { section: "ZZ01|11|1", parent: "ZZ01|11", state: "", items: "12" },
      { section: "ZZ01|12|2", parent: "ZZ01|12", state: "", items: "8" },
    ];
    const input = homeworkInputFrom({ book, sections, at: "", past: [copiedExcused], today: TODAY, due: "2027-01-13" })!;
    expect(homeworkSteps(input)).toMatchObject({ units: ["ZZ01|11|1"], item_count: 12, reason: "hw_same_again" });

    // Same in next_time job: after_excuse triggers from the newest checked row.
    const okFacts = nextTimeKind.facts.parse(nextTimeKind.fixtures.ok.facts) as { past: unknown[] } & Record<string, unknown>;
    const d = nextTimeKind.derive(
      { student: VEGA, day: TODAY },
      {
        ...okFacts,
        past: [
          { key: "h-copy-1", given_on: "2027-01-06", due_on: "2027-01-08", text: "Old", ...copiedExcused },
          ...okFacts.past,
        ],
      },
      {},
    );
    const content = d.content as NextTimeContent;
    expect(content.proposal?.after_excuse).toBe("same");
    expect(content.proposal?.units).toContain("ZZ01|11|1");
  });

  // Claim 9: offline check_homework tapped 23:55 KST (D) synced 00:05 KST (D+1); toolsOut ignores h.state
  test("Claim 9: sql_board matches tapped_at Seoul day for checked homework, and toolsOut omits checked/excused homework", () => {
    const r = makeRig(nobodyAnswers, "2027-01-11T15:05:00Z"); // 2027-01-12 00:05 KST
    try {
      const hw = HOMEWORK.altair;
      // Tapped at 2027-01-11 23:55 KST (= 2027-01-11T14:55:00Z), synced at 00:05 KST next day.
      expect(r.send(
        { do: "check_homework", tap: "tap-k19-c9-chk", homework: hw, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false },
        { at: "2027-01-11T14:55:00Z", device: "phone" },
      )).toMatchObject({ is: "kept" });

      const boardD = r.mem.fn("sql_board", { students: [ALTAIR], today: "2027-01-11", recent: "2027-01-11" }) as { part: string; key: string; state: string; kind: string; day: string }[];
      const boardD1 = r.mem.fn("sql_board", { students: [ALTAIR], today: "2027-01-12", recent: "2027-01-12" }) as { part: string; key: string; state: string; kind: string; day: string }[];
      const toldD = r.mem.fn("sql_day_told", { student: ALTAIR, day: "2027-01-11" }) as { what: string }[];
      expect(toldD.some((x) => x.what === "check")).toBe(true);
      expect(boardD.some((x) => x.part === "homework" && x.key === hw && x.state === "checked")).toBe(true);
      expect(boardD1.some((x) => x.part === "homework" && x.key === hw)).toBe(false);

      // toolsOut on day D must NOT hang out homework_check for a checked or excused homework.
      const outChecked = toolsOut({ today: "2027-01-11", rows: boardD, unfinished: [], steps_open: 0, no_homework: true });
      expect(outChecked.some((t) => t.job === "homework_check" && t.object === `homework:${hw}`)).toBe(false);
      const outExcused = toolsOut({
        today: "2027-01-11",
        rows: [{ part: "homework", key: "h-ex", state: "excused", kind: "", day: "2027-01-11" }],
        unfinished: [], steps_open: 0, no_homework: true,
      });
      expect(outExcused.some((t) => t.job === "homework_check")).toBe(false);
    } finally {
      r.close();
    }
  });

  // Claim 10: duplicate LMS attempts linking to same waiting paper + taking back checked_on_paper leaves sitting graded and paper marked
  test("Claim 10: fromResults links only one sitting to a waiting paper (and read_sitting refuses duplicates); unchecking checked_on_paper restores ungraded sitting and open paper", () => {
    const r = makeRig();
    try {
      // (a) Two LMS attempts of the same lms_paper_no in one fromResults reading.
      const dTap = "tap-k19-c10-dt", pKey = paperKey(dTap), paperNo = "940000019101";
      expect(r.send({ do: "take_test", tap: dTap, student: VEGA, unit: "ZZ01|11", level: "basic", number: paperNo, title: "DT C10", on: TODAY })).toMatchObject({ is: "kept" });
      const res = fromResults({
        student: VEGA, now: NOW, day: TODAY, editions: [], daysWithoutGap: true,
        tests: [
          { ass_no: "1005", testing_no: "910000019101", paper_no: paperNo, paper_title: "[DailyTest] 1-1. Prime factors", taken_date: TODAY, item_count: 2, correct_count: 2, score: 100, items: [{ ordinal: 1, result: "O" }, { ordinal: 2, result: "O" }] },
          { ass_no: "1005", testing_no: "910000019102", paper_no: paperNo, paper_title: "[DailyTest] 1-1. Prime factors", taken_date: TODAY, item_count: 2, correct_count: 1, score: 50, items: [{ ordinal: 1, result: "O" }, { ordinal: 2, result: "X" }] },
        ],
      }, { find: (t, k) => r.mem.get(t, k), ask: (fn, args) => r.mem.fn(fn, args) });
      for (const b of res.batches) {
        const out = r.mem.batch(b, NOW);
        expect(out.ok).toBe(true);
      }
      const linked = r.mem.fn("sql_sittings_of_paper", { paper: pKey, student: VEGA }) as { key: string }[];
      expect(linked).toHaveLength(1);
      // Direct read_sitting attempting to link a second sitting to the same paper must be refused with marked_already.
      const dupRead = r.direct("dup-read-sitting", [{
        request_id: "1", action_type: "read_sitting",
        parameters: {
          this: ref("sitting", "lms:910000019103"), student: ref("student", VEGA), label: "Dup", kind: "daily_test",
          paper: ref("paper", pKey), date_state: "known", taken_on: TODAY, read_at: NOW, try_state: "later",
          items_total: 2, items_wrong: 0, grading: "graded", lms_paper_no: paperNo,
        },
      }]);
      expect(dupRead.ok).toBe(false);
      if (!dupRead.ok) expect(dupRead.failed).toContain("marked_already");

      // (b) Taking back checked_on_paper reverts paper.state from marked back to printed (while sitting.grading stays graded per R48,
      // and SQL functions including sql_ungraded_sittings / sql_graded_of_paper / sql_clinic_sources report it ungraded).
      const p2Tap = "tap-k19-c10-p2", p2Key = paperKey(p2Tap), sit2 = "lms:910000019109";
      expect(r.send({ do: "take_test", tap: p2Tap, student: RIGEL, unit: "ZZ01|11", level: "advanced", number: "940000019109", title: "DT Written", on: TODAY })).toMatchObject({ is: "kept" });
      r.mustDirect("seed-c10-b", [
        { request_id: "1", action_type: "move_paper", parameters: { this: ref("paper", p2Key), state: "printed", first_no: 1 } },
        {
          request_id: "2", action_type: "read_sitting",
          parameters: {
            this: ref("sitting", sit2), student: ref("student", RIGEL), label: "DT Written", kind: "daily_test",
            paper: ref("paper", p2Key), date_state: "known", taken_on: TODAY, read_at: NOW, try_state: "first",
            items_total: 2, items_wrong: 1, grading: "ungraded", lms_paper_no: "940000019109",
          },
        },
        {
          request_id: "3", action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sit2, 1)), student: ref("student", RIGEL), sitting: ref("sitting", sit2),
            number: 1, label: "1", result: "wrong", try_state: "first", help: "unknown", grading: "graded", opened_on: TODAY,
          },
        },
        {
          request_id: "4", action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sit2, 2)), student: ref("student", RIGEL), sitting: ref("sitting", sit2),
            number: 2, label: "2", result: "unread", try_state: "first", help: "unknown", grading: "ungraded", opened_on: TODAY,
          },
        },
      ]);
      const ansKey = answerKey(sit2, 2);
      const j1Tap = "tap-k19-c10-cop";
      expect(r.send({ do: "judge_item", tap: j1Tap, attempt_item: ansKey, verdict: "checked_on_paper", solved_again: false, decided: DECIDED })).toMatchObject({ is: "kept" });
      expect(r.mem.get("attempt_item", ansKey)?.props["grading"]).toBe("graded");
      expect(r.mem.get("sitting", sit2)?.props["grading"]).toBe("graded");
      expect(r.mem.get("paper", p2Key)?.props["state"]).toBe("marked");

      // Take back checked_on_paper -> open!
      const j2Tap = "tap-k19-c10-open";
      expect(r.send({
        do: "judge_item", tap: j2Tap, attempt_item: ansKey, verdict: "open", solved_again: false,
        decided: { ...DECIDED, supersedes: decisionKey(j1Tap), correction: "typo" },
      })).toMatchObject({ is: "kept" });
      expect(r.mem.get("attempt_item", ansKey)?.props["grading"]).toBe("ungraded");
      expect(r.mem.get("sitting", sit2)?.props["grading"]).toBe("graded"); // kept as R48/K15-8 contract
      expect(r.mem.fn("sql_ungraded_sittings", { list: [ref("sitting", sit2)] })).toBe(1);
      expect(r.mem.fn("sql_graded_of_paper", { paper: ref("paper", p2Key) })).toBe(0);
      const sources = r.mem.fn("sql_clinic_sources", { student: RIGEL }) as { sitting: string; grading: string }[];
      expect(sources.find((s) => s.sitting === sit2)?.grading).toBe("ungraded");
      expect(r.mem.get("paper", p2Key)?.props["state"]).toBe("printed");

      // Checking on paper again moves the paper back to marked and clears ungraded status.
      expect(r.send({
        do: "judge_item", tap: "tap-k19-c10-cop2", attempt_item: ansKey, verdict: "checked_on_paper", solved_again: false,
        decided: { ...DECIDED, supersedes: decisionKey(j2Tap), correction: "new_fact" },
      })).toMatchObject({ is: "kept" });
      expect(r.mem.fn("sql_ungraded_sittings", { list: [ref("sitting", sit2)] })).toBe(0);
      expect(r.mem.get("paper", p2Key)?.props["state"]).toBe("marked");
    } finally {
      r.close();
    }
  });
});

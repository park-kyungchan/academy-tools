/**
 * K20: prove, then mend — jobs `marks`, `next_time`, and `clinic`.
 * One test for each claim (2, 3, 4, 6, 8, 9) playing the exact sequence against the real code.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EFFECT_RULES } from "../effect/rules.ts";
import { follows } from "../effect/trace.ts";
import { BOOKS, ITEMS, ITEM_TYPES, NEXT_LESSON, PUPILS, SITTINGS, TEACHER, TODAY, itemKey } from "../invented/class.ts";
import { NOTHING_READ } from "../invented/play.ts";
import { answerKey, decisionKey, effectKey, homeworkKey, markKey, storeRef as ref } from "../keys.ts";
import { jobAsk } from "../messages/api.ts";
import { press as pressSchema, type Press } from "../messages/press.ts";
import { writesOver } from "../messages/saw.ts";
import { homeworkSteps } from "../rules/propose.ts";
import { dailyTestCode, pointsOf } from "../rules/record.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { answerTo, fromPress } from "../store/from-press.ts";
import type { MemoryStore } from "../store/memory.ts";
import { wholeSheets } from "../store/papers.ts";
import type { EffectKind } from "../vocabulary.ts";
import { Jobs, nobodyAnswers, type OpAnswers } from "../../service/jobs.ts";
import type { Store } from "../../service/store.ts";
import { runsOf } from "../../screen/views/pad.ts";
import type { Content as MarksContent } from "../job/kinds/marks.ts";
import type { NextTimeContent } from "../job/kinds/next-time.ts";
import type { ClinicChooserContent } from "../job/kinds/clinic.ts";
import { WORDS } from "../words.ts";

const NOW = `${TODAY}T09:30:00Z`;
const VEGA = PUPILS.vega.key;
const RIGEL = PUPILS.rigel.key;
const MIRA = PUPILS.mira.key;
const WHO = { teacher: ref("teacher", TEACHER), device: "pc", tapped_at: NOW };

function wrapStore(mem: MemoryStore): Store {
  return {
    get: async (type: string, key: string) => mem.get(type, key),
    fn: async (name: string, args: Record<string, unknown>) => mem.fn(name, args),
    naming: async () => [],
    batch: async (b: Parameters<MemoryStore["batch"]>[0]) => mem.batch(b, NOW),
    was: async () => null,
  } as unknown as Store;
}

function makeRig(ops: OpAnswers = nobodyAnswers) {
  const mem = memoryStore();
  const dir = mkdtempSync(join(tmpdir(), "k20-"));
  const jobs = new Jobs({ store: wrapStore(mem), ops, now: () => Date.parse(NOW), dir });
  const view = async (kind: string, input: Record<string, unknown>, edits: Record<string, unknown> = {}) => {
    const ans = await jobs.view(kind, jobAsk.parse({ input, edits, size: "pc" }), TEACHER);
    if (!ans) throw new Error(`no job ${kind}`);
    return ans;
  };
  const send = (p: Record<string, unknown>, saw?: Record<string, string>) => {
    const parsed = pressSchema.parse({ at: NOW, device: "pc", saw: saw ?? {}, ...p }) as Press;
    const autoSaw = saw ?? Object.fromEntries(writesOver(parsed, TEACHER).map((id) => {
      const cut = id.indexOf(":");
      return [id, mem.get(id.slice(0, cut), id.slice(cut + 1))?.revision ?? ""];
    }));
    const full = { ...parsed, saw: autoSaw } as Press;
    const made = fromPress(full, {
      teacher: TEACHER,
      now: String(full.at),
      find: (t, k) => mem.get(t, k),
      ...NOTHING_READ,
      ask: (fn, args) => mem.fn(fn, args),
      ruleOf: (k) => EFFECT_RULES[k as EffectKind],
      draft: () => null,
    });
    const res = made.ok ? mem.batch(made.batch, String(full.at)) : made;
    return answerTo(full.tap, res, 1, [], () => undefined, made.ok ? made.note : undefined);
  };
  const direct = (id: string, actions: { request_id: string; action_type: string; parameters: Record<string, unknown> }[]) => {
    const res = mem.batch({ request_id: id, actions: actions as never }, NOW);
    if (!res.ok) throw new Error(`direct ${id} failed: ${res.code} ${JSON.stringify(res)}`);
    return res;
  };
  const close = () => rmSync(dir, { recursive: true, force: true });
  return { mem, jobs, view, send, direct, close };
}

describe("K20: marks, next_time, clinic", () => {
  // Claim 2: marks.ts auto-points on LMS sitting without final_points
  test("Claim 2: LMS sitting without final_points adds points for LMS-wrong->right and never double-deducts marked LMS-wrong items", async () => {
    const r = makeRig();
    try {
      // Case A: LMS sitting with lms_points = "90", no final_points; item 3 is LMS-wrong (10 pts, mark: ""), item 7 is unread (10 pts).
      const sitA = "lms:920000020001";
      r.direct("seed-c2-a", [
        {
          request_id: "1",
          action_type: "read_sitting",
          parameters: {
            this: ref("sitting", sitA), student: ref("student", RIGEL), label: "DT Claim 2A",
            kind: "daily_test", lms_paper_no: "950000020001", date_state: "known", taken_on: TODAY,
            read_at: NOW, try_state: "first", items_total: 10, items_wrong: 1, grading: "ungraded", lms_points: "90",
          },
        },
        {
          request_id: "2",
          action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sitA, 3)), student: ref("student", RIGEL), sitting: ref("sitting", sitA),
            number: 3, label: "3", result: "wrong", try_state: "first", help: "unknown", grading: "graded", opened_on: TODAY, points: "10",
          },
        },
        {
          request_id: "3",
          action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sitA, 7)), student: ref("student", RIGEL), sitting: ref("sitting", sitA),
            number: 7, label: "7", result: "unread", try_state: "first", help: "unknown", grading: "ungraded", opened_on: TODAY, points: "10",
          },
        },
      ]);

      // Teacher changes LMS-wrong item 3 -> "right" and marks unread item 7 -> "right".
      const ansA = await r.view("marks", { student: RIGEL, day: TODAY, sitting: sitA }, {
        mode: "written",
        written: { [answerKey(sitA, 3)]: "right", [answerKey(sitA, 7)]: "right" },
        correction: "new_fact",
      });
      const wA = (ansA.content as unknown as MarksContent).written!;
      expect(wA.auto_points).toBe("100");
      expect(wA.final_points).toBe("100");
      expect((ansA.press as Record<string, unknown>)["final_points"]).toBe("100");

      // Saving that press writes final_points "100", which feeds parent record code "10" (not "9").
      const keptA = r.send({ ...(ansA.press as Record<string, unknown>), tap: "tap-c2-a" }, ansA.saw);
      expect(keptA).toMatchObject({ is: "kept" });
      const savedPtsA = String(r.mem.get("sitting", sitA)!.props["final_points"]);
      expect(savedPtsA).toBe("100");
      expect(pointsOf({ key: sitA, paper: "950000020001", taken_on: TODAY, marked: true, final_points: savedPtsA, lms_points: "90", written_wrong: false })).toBe(100);
      expect(dailyTestCode(TODAY, [{ key: sitA, paper: "950000020001", taken_on: TODAY, marked: true, final_points: savedPtsA, lms_points: "90", written_wrong: false }], [sitA])).toBe("10");

      // Case A2: If the LMS-wrong item changed to "right" has no per-item points, auto_points must be null (not silently lms_points "90").
      const sitA2 = "lms:920000020002";
      r.direct("seed-c2-a2", [
        {
          request_id: "1",
          action_type: "read_sitting",
          parameters: {
            this: ref("sitting", sitA2), student: ref("student", RIGEL), label: "DT Claim 2A2",
            kind: "daily_test", lms_paper_no: "950000020002", date_state: "known", taken_on: TODAY,
            read_at: NOW, try_state: "first", items_total: 10, items_wrong: 1, grading: "ungraded", lms_points: "90",
          },
        },
        {
          request_id: "2",
          action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sitA2, 3)), student: ref("student", RIGEL), sitting: ref("sitting", sitA2),
            number: 3, label: "3", result: "wrong", try_state: "first", help: "unknown", grading: "graded", opened_on: TODAY,
          },
        },
        {
          request_id: "3",
          action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sitA2, 7)), student: ref("student", RIGEL), sitting: ref("sitting", sitA2),
            number: 7, label: "7", result: "unread", try_state: "first", help: "unknown", grading: "ungraded", opened_on: TODAY, points: "10",
          },
        },
      ]);
      const ansA2 = await r.view("marks", { student: RIGEL, day: TODAY, sitting: sitA2 }, {
        mode: "written",
        written: { [answerKey(sitA2, 3)]: "right", [answerKey(sitA2, 7)]: "right" },
        correction: "new_fact",
      });
      const wA2 = (ansA2.content as unknown as MarksContent).written!;
      expect(wA2.auto_points).toBeNull();
      expect(wA2.final_points).toBe("");

      // Case B: LMS-wrong item 3 (10 pts) was edited to "blank" without final_points (so mark !== ""), then teacher marks unread item 7 -> "right".
      const sitB = "lms:920000020003";
      r.direct("seed-c2-b", [
        {
          request_id: "1",
          action_type: "read_sitting",
          parameters: {
            this: ref("sitting", sitB), student: ref("student", RIGEL), label: "DT Claim 2B",
            kind: "daily_test", lms_paper_no: "950000020003", date_state: "known", taken_on: TODAY,
            read_at: NOW, try_state: "first", items_total: 10, items_wrong: 1, grading: "ungraded", lms_points: "90",
          },
        },
        {
          request_id: "2",
          action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sitB, 3)), student: ref("student", RIGEL), sitting: ref("sitting", sitB),
            number: 3, label: "3", result: "wrong", try_state: "first", help: "unknown", grading: "graded", opened_on: TODAY, points: "10",
          },
        },
        {
          request_id: "3",
          action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sitB, 7)), student: ref("student", RIGEL), sitting: ref("sitting", sitB),
            number: 7, label: "7", result: "unread", try_state: "first", help: "unknown", grading: "ungraded", opened_on: TODAY, points: "10",
          },
        },
        {
          request_id: "4",
          action_type: "mark_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sitB, 3)), result: "blank",
            mark: ref("answer_mark", markKey("tap-c2-b-prev", 1)), correction: "new_fact", ...WHO,
          },
        },
      ]);
      const ansB = await r.view("marks", { student: RIGEL, day: TODAY, sitting: sitB }, {
        mode: "written",
        written: { [answerKey(sitB, 7)]: "right" },
      });
      const wB = (ansB.content as unknown as MarksContent).written!;
      // Must NOT double-deduct item 3's 10 points from lms_points (90 -> 80).
      expect(wB.auto_points).not.toBe("80");
      expect(wB.final_points).not.toBe("80");
      expect(wB.auto_points).toBeNull();
      expect(wB.final_points).toBe("");
    } finally {
      r.close();
    }
  });

  // Claim 3: old paper sitting weeks ago must NOT pre-fill today's LMS retake
  test("Claim 3: weeks-old paper sitting of DailyTest N does not pre-fill today's LMS retake", async () => {
    const r = makeRig();
    try {
      const paperNo = "950000030001";
      const oldPaperSit = "own:c3-old-paper";
      const todayLmsSit = "lms:920000030002";
      r.direct("seed-c3", [
        {
          request_id: "1",
          action_type: "record_sitting",
          parameters: {
            this: ref("sitting", oldPaperSit), student: ref("student", RIGEL), label: "DT N (weeks ago on paper)",
            kind: "daily_test", source: "paper", lms_paper_no: paperNo, date_state: "known", taken_on: "2026-12-20",
            read_at: "2026-12-20T09:00:00Z", try_state: "first", items_total: 10, items_wrong: 1, grading: "graded", ...WHO,
          },
        },
        {
          request_id: "2",
          action_type: "record_answer",
          parameters: {
            this: ref("attempt_item", answerKey(oldPaperSit, 4)), student: ref("student", RIGEL), sitting: ref("sitting", oldPaperSit),
            number: 4, label: "4", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: "2026-12-20",
          },
        },
        {
          request_id: "3",
          action_type: "read_sitting",
          parameters: {
            this: ref("sitting", todayLmsSit), student: ref("student", RIGEL), label: "DT N (retake today on LMS)",
            kind: "daily_test", lms_paper_no: paperNo, date_state: "known", taken_on: TODAY,
            read_at: NOW, try_state: "later", items_total: 10, items_wrong: 0, grading: "ungraded", lms_points: "100",
          },
        },
        {
          request_id: "4",
          action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(todayLmsSit, 4)), student: ref("student", RIGEL), sitting: ref("sitting", todayLmsSit),
            number: 4, label: "4", result: "unread", try_state: "later", help: "unknown", grading: "ungraded", opened_on: TODAY,
          },
        },
        {
          request_id: "5",
          action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(todayLmsSit, 5)), student: ref("student", RIGEL), sitting: ref("sitting", todayLmsSit),
            number: 5, label: "5", result: "unread", try_state: "later", help: "unknown", grading: "ungraded", opened_on: TODAY,
          },
        },
      ]);

      const ans = await r.view("marks", { student: RIGEL, day: TODAY, sitting: todayLmsSit });
      const w = (ans.content as unknown as MarksContent).written!;
      expect(w.prefilled_from_paper).toBe(false);
      expect(w.answers.map((a) => [a.number, a.choice, a.prefilled])).toEqual([
        [4, null, false],
        [5, null, false],
      ]);

      // Guard: same-day paper sitting of the same DailyTest STILL pre-fills (R35).
      const sameDayPaper = "own:c3-today-paper";
      r.direct("seed-c3-same", [
        {
          request_id: "1",
          action_type: "record_sitting",
          parameters: {
            this: ref("sitting", sameDayPaper), student: ref("student", RIGEL), label: "DT N (today on paper)",
            kind: "daily_test", source: "paper", lms_paper_no: paperNo, date_state: "known", taken_on: TODAY,
            read_at: NOW, try_state: "later", items_total: 10, items_wrong: 1, grading: "graded", ...WHO,
          },
        },
        {
          request_id: "2",
          action_type: "record_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sameDayPaper, 5)), student: ref("student", RIGEL), sitting: ref("sitting", sameDayPaper),
            number: 5, label: "5", result: "blank", try_state: "later", help: "alone", grading: "graded", opened_on: TODAY,
          },
        },
      ]);
      const ansSame = await r.view("marks", { student: RIGEL, day: TODAY, sitting: todayLmsSit });
      const wSame = (ansSame.content as unknown as MarksContent).written!;
      expect(wSame.prefilled_from_paper).toBe(true);
      expect(wSame.answers.map((a) => [a.number, a.choice, a.prefilled])).toEqual([
        [4, "right", true],
        [5, "blank", true],
      ]);
    } finally {
      r.close();
    }
  });

  // Claim 4: mismatched student (A) and paper/sitting (B)
  test("Claim 4: mismatched student A with student B's paper or sitting is rejected and never cross-prefills", async () => {
    const r = makeRig();
    try {
      const paperB = "c-k20-rigel-paper";
      const paperNo = "950000040001";
      const sitA = "own:k20-vega-paper";
      const sitB = "lms:920000040002";
      r.direct("seed-c4", [
        {
          request_id: "1",
          action_type: "register_paper",
          parameters: {
            this: ref("paper", paperB), title: "Rigel DT", student: ref("student", RIGEL),
            section: ref("book_unit", "ZZ01|12"), level: "basic", lms_paper_no: "950000040099", made_on: TODAY, ...WHO,
          },
        },
        {
          request_id: "2",
          action_type: "move_paper",
          parameters: { this: ref("paper", paperB), state: "printed", first_no: 1 },
        },
        {
          request_id: "3",
          action_type: "record_sitting",
          parameters: {
            this: ref("sitting", sitA), student: ref("student", VEGA), label: "Vega paper DT",
            kind: "daily_test", source: "paper", lms_paper_no: paperNo, date_state: "known", taken_on: TODAY,
            read_at: NOW, try_state: "first", items_total: 5, items_wrong: 1, grading: "graded", ...WHO,
          },
        },
        {
          request_id: "4",
          action_type: "record_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sitA, 2)), student: ref("student", VEGA), sitting: ref("sitting", sitA),
            number: 2, label: "2", result: "wrong", try_state: "first", help: "alone", grading: "graded", opened_on: TODAY,
          },
        },
        {
          request_id: "5",
          action_type: "read_sitting",
          parameters: {
            this: ref("sitting", sitB), student: ref("student", RIGEL), label: "Rigel LMS DT",
            kind: "daily_test", lms_paper_no: paperNo, date_state: "known", taken_on: TODAY,
            read_at: NOW, try_state: "first", items_total: 5, items_wrong: 0, grading: "ungraded", lms_points: "100",
          },
        },
        {
          request_id: "6",
          action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sitB, 2)), student: ref("student", RIGEL), sitting: ref("sitting", sitB),
            number: 2, label: "2", result: "unread", try_state: "first", help: "unknown", grading: "ungraded", opened_on: TODAY,
          },
        },
      ]);

      // (a) Student A (VEGA) opening student B's (RIGEL) paper: must NOT include B's paper or allow marking B's paper.
      const ansPaper = await r.view("marks", { student: VEGA, day: TODAY, paper: paperB });
      const contentPaper = ansPaper.content as unknown as MarksContent;
      expect(contentPaper.runs.flatMap((run) => run.parts.map((p) => p.key))).not.toContain(paperB);
      expect((ansPaper.press as Record<string, unknown>)["student"]).toBe(VEGA);
      expect(r.mem.get("paper", paperB)!.props["state"]).toBe("printed");

      // (b) Student A (VEGA) opening student B's (RIGEL) sitting: must NOT show B's sitting or prefill from A's marks.
      const ansSit = await r.view("marks", { student: VEGA, day: TODAY, sitting: sitB });
      const contentSit = ansSit.content as unknown as MarksContent;
      expect(contentSit.written).toBeNull();
    } finally {
      r.close();
    }
  });

  // Claim 6: attempt-only clinic + item-known clinic printed together must NOT collide into one sheet run
  test("Claim 6: attempt-only clinic and item-known clinic printed in one print stay separate runs and mark cleanly", async () => {
    const r = makeRig();
    try {
      const pAttempt = "c-k20-attempt";
      const pKnown = "c-k20-known";
      const effId = effectKey("tap-c6-print");
      const itemsKnown = [itemKey(1), itemKey(2), itemKey(3)];
      r.direct("seed-c6", [
        { request_id: "1", action_type: "name_first", parameters: { this: ref("effect_gate", "print"), kind: "print", subject: VEGA, teacher: ref("teacher", TEACHER) } },
        {
          request_id: "2",
          action_type: "choose_clinic",
          parameters: {
            this: ref("lesson_decision", decisionKey("tap-c6-att")), proposal_by: "nobody",
            seen: [], options: ["similar_items"], choice: "similar_items: 1", blind: false, on_paper_first: false,
            expected: "later", check_on: NEXT_LESSON, ...WHO,
            paper: ref("paper", pAttempt), student: ref("student", VEGA), kind: "similar_items", occasion: "book_or_lesson",
            title: "Attempt Clinic", sources: [], items: [], types: [ref("item_type", ITEM_TYPES[0].key)], per_type: 1, dropped: [], made_on: TODAY,
          },
        },
        {
          request_id: "3",
          action_type: "move_paper",
          parameters: { this: ref("paper", pAttempt), state: "on_lms", clinic_attempt: "att-k20-1" },
        },
        {
          request_id: "4",
          action_type: "choose_clinic",
          parameters: {
            this: ref("lesson_decision", decisionKey("tap-c6-known")), proposal_by: "nobody",
            seen: [], options: ["wrong_items"], choice: "wrong_items: 3", blind: false, on_paper_first: false,
            expected: "later", check_on: NEXT_LESSON, ...WHO,
            paper: ref("paper", pKnown), student: ref("student", VEGA), kind: "wrong_items", occasion: "book_or_lesson",
            title: "Known Clinic", sources: [], items: itemsKnown.map((k) => ref("item", k)), types: [], dropped: [], made_on: TODAY,
          },
        },
        {
          request_id: "5",
          action_type: "request_effect",
          parameters: {
            this: ref("effect", effId), kind: "print", job: "print", subject: VEGA, student: ref("student", VEGA),
            thing: pAttempt, papers: [ref("paper", pAttempt), ref("paper", pKnown)], day: TODAY, recipient: "printer:bench",
            digest: "a".repeat(64), base: "", content: "{}", uses: [], sheets_total: 2, ...WHO,
          },
        },
        { request_id: "6", action_type: "take_turn", parameters: { effect: ref("effect", effId) } },
        { request_id: "7", action_type: "begin_effect", parameters: { effect: ref("effect", effId), digest: "a".repeat(64), base: "", plan_dir: "/tmp/p6" } },
        { request_id: "8", action_type: "confirm_effect", parameters: { effect: ref("effect", effId), readback: "{}", sheets_out: 2 } },
      ]);
      // Run real `follows` from effect/trace.ts so first_no and record_print come from the real code.
      const followActions = follows(
        { id: effId, kind: "print", job: "print", subject: VEGA, thing: pAttempt, papers: [pAttempt, pKnown], day: TODAY, recipient: "printer:bench", state: "confirmed", sheetsTotal: 2, held: false, revisions: {} } as never,
        { batch: "b".repeat(64) }, 2, NOW, (t, k) => r.mem.get(t, k), ref,
      );
      r.direct("seed-c6-follow", followActions.map((a, idx) => ({ request_id: String(idx + 1), ...a })));

      // Both papers got first_no = 1 (because attempt-only is its own file in print-item.ts).
      expect(r.mem.get("paper", pAttempt)!.props["first_no"]).toBe(1);
      expect(r.mem.get("paper", pKnown)!.props["first_no"]).toBe(1);

      // `marks` must NOT merge them into one colliding run!
      const ans = await r.view("marks", { student: VEGA, day: TODAY });
      const runs = (ans.content as unknown as MarksContent).runs;
      const runAttempt = runs.find((run) => run.parts.some((p) => p.key === pAttempt));
      const runKnown = runs.find((run) => run.parts.some((p) => p.key === pKnown));
      expect(runAttempt).toBeDefined();
      expect(runKnown).toBeDefined();
      expect(runAttempt!.id).not.toBe(runKnown!.id);
      expect(runAttempt!.parts.map((p) => p.key)).toEqual([pAttempt]);
      expect(runKnown!.parts.map((p) => p.key)).toEqual([pKnown]);

      // `pad.ts` runsOf must also keep them apart.
      const padRuns = runsOf([
        { key: pAttempt, title: "Attempt Clinic", daily: false, first: 1, count: 0, sheet: effId, days: 0 },
        { key: pKnown, title: "Known Clinic", daily: false, first: 1, count: 3, sheet: effId, days: 0 },
      ]);
      expect(padRuns.length).toBe(2);

      // `wholeSheets` allows reprinting each file alone (R90).
      const ctx = {
        teacher: TEACHER, now: NOW, find: (t: string, k: string) => r.mem.get(t, k),
        ...NOTHING_READ, ask: (fn: string, args: Record<string, unknown>) => r.mem.fn(fn, args),
        ruleOf: (k: string) => EFFECT_RULES[k as EffectKind], draft: () => null,
      };
      expect(() => wholeSheets(ctx, [pAttempt])).not.toThrow();
      expect(() => wholeSheets(ctx, [pKnown])).not.toThrow();

      // Marking both papers succeeds (no `sheet_incomplete`).
      expect(r.send({ do: "mark_paper", tap: "tap-c6-mark-att", papers: [pAttempt], on: TODAY, items_total: 5, wrong: [{ number: 2, blank: false }] })).toMatchObject({ is: "kept" });
      expect(r.send({ do: "mark_paper", tap: "tap-c6-mark-known", papers: [pKnown], on: TODAY, items_total: 3, wrong: [{ number: 1, blank: false }] })).toMatchObject({ is: "kept" });
    } finally {
      r.close();
    }
  });

  // Claim 8: next-time.ts fallback to todayHwRow with units_known: false must stop instead of writing units: []
  test("Claim 8: next_time stops when existing homework units are unread instead of writing units: []", async () => {
    const r = makeRig();
    try {
      // Give today's homework with real units.
      const first = r.send({
        do: "set_homework", tap: "tap-c8-first", student: VEGA, given_on: TODAY, due_on: NEXT_LESSON,
        text: `- ${NEXT_LESSON}까지\n- Common divisors, Step 1 8문항\n- Common divisors, Step 2 10문항`,
        units: ["ZZ01|12|1", "ZZ01|12|2"], item_count: 18, free_days: 3,
        decided: { proposal_by: "nobody", seen: [], options: ["give_homework"], blind: false, on_paper_first: false, expected: "all done", check_on: NEXT_LESSON },
      });
      expect(first).toMatchObject({ is: "kept" });
      const hk = homeworkKey("tap-c8-first");

      // Omit `homework` key (or when today's homework is no longer `given`), change due_on with a correction.
      const ans = await r.view("next_time", { student: VEGA, day: TODAY }, { due_on: "2027-01-20", correction: "changed_mind" });
      const c = ans.content as unknown as NextTimeContent;
      expect(c.existing?.key).toBe(hk);
      expect(c.existing?.units_known).toBe(false);
      // Must be stopped so a press cannot wipe `units` to `[]`!
      expect(ans.view.presses[0]?.off).toBe("next_time.homework_unread");
      expect(WORDS["next_time.homework_unread"]).toBeDefined();
      expect(WORDS["next_time.homework_unread"]![0].length).toBeGreaterThan(0);
      expect(WORDS["next_time.homework_unread"]![1]).toMatch(/[가-힣]/);

      // Verify the downstream harm if `units: []` were written: absence proposal would lose the homework units.
      const broken = homeworkSteps({
        book: [
          { unit: "ZZ01|12|1", small: "ZZ01|12", chapter: "ZZ01|10", test: false, items: 8, state: "" },
          { unit: "ZZ01|12|2", small: "ZZ01|12", chapter: "ZZ01|10", test: false, items: 10, state: "" },
        ],
        at: "",
        past: [{ units: [], done_percent: -1, not_done: [], reason: "ill" }],
        days: 3,
        left_out: [],
      });
      expect(broken).toBeNull();
    } finally {
      r.close();
    }
  });

  // Claim 9: clinic.ts — (A) multi-source wrong_items LMS testings, (B) same-day sitting met warning, (C) found.items vs sql_items_met
  test("Claim 9: clinic keeps all wrong_items testings, shows same-day sitting met warning, and guards found.items against sql_items_met", async () => {
    // 9A: multi-source wrong_items chosen_lms paper must pass ALL testing numbers, not only sources[0].
    const r = makeRig({
      ask: async (call) => {
        if (call.op === "item_bank.find") {
          return {
            is: "ok",
            data: {
              items: [
                { key: itemKey(11), label: ITEMS[10]!.label, type: ITEM_TYPES[1].key, difficulty: "2", form: "obj", met: "no" },
                { key: itemKey(14), label: ITEMS[13]!.label, type: ITEM_TYPES[1].key, difficulty: "2", form: "obj", met: "no" },
              ],
              totalCount: 2,
              missing: { nothing: true, types: [] },
            },
          };
        }
        return null;
      },
      others: async () => ({}),
    });
    try {
      const pWrong = "c-k20-wrong-multi";
      r.direct("seed-c9a", [
        {
          request_id: "0",
          action_type: "note_book_no",
          parameters: { this: ref("student_book", `${MIRA}|ZZ01`), book_no: BOOKS[0].no },
        },
        {
          request_id: "1",
          action_type: "choose_clinic",
          parameters: {
            this: ref("lesson_decision", decisionKey("tap-c9a")), proposal_by: "nobody",
            seen: [], options: ["wrong_items"], choice: "wrong_items: 2", blind: false, on_paper_first: false,
            expected: "later", check_on: NEXT_LESSON, ...WHO,
            paper: ref("paper", pWrong), student: ref("student", MIRA), kind: "wrong_items", occasion: "book_or_lesson",
            title: "Multi-source Wrong Clinic", sources: [ref("sitting", SITTINGS.mira_new), ref("sitting", SITTINGS.mira_mid)],
            items: [], types: [], dropped: [], made_on: TODAY,
          },
        },
      ]);
      const ans9a = await r.view("clinic", { student: MIRA, day: TODAY, paper: pWrong });
      expect(ans9a.recipient).toBe("lms:clinic");
      expect(ans9a.content).toEqual({
        by: "wrong",
        course: BOOKS[0].course,
        book: BOOKS[0].no,
        testings: [SITTINGS.mira_mid.slice(4), SITTINGS.mira_new.slice(4)],
      });

      // 9B: same-day sitting met warning must NOT be hidden by the paper's own sql_items_met row ("paper" < "sitting").
      const sitToday = "lms:920000090001";
      const pMade = "c-k20-made-met";
      const itemMetToday = itemKey(6);
      r.direct("seed-c9b", [
        {
          request_id: "1",
          action_type: "read_sitting",
          parameters: {
            this: ref("sitting", sitToday), student: ref("student", MIRA), label: "Today Section Test",
            kind: "section", date_state: "known", taken_on: TODAY, read_at: NOW, try_state: "first",
            items_total: 5, items_wrong: 1, grading: "graded",
          },
        },
        {
          request_id: "2",
          action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sitToday, 1)), student: ref("student", MIRA), sitting: ref("sitting", sitToday),
            item: ref("item", itemMetToday), number: 1, label: "1", result: "wrong", try_state: "first", help: "unknown", grading: "graded", opened_on: TODAY,
          },
        },
        {
          request_id: "3",
          action_type: "choose_clinic",
          parameters: {
            this: ref("lesson_decision", decisionKey("tap-c9b")), proposal_by: "nobody",
            seen: [], options: ["similar_items"], choice: "similar_items: 1", blind: false, on_paper_first: false,
            expected: "later", check_on: NEXT_LESSON, ...WHO,
            paper: ref("paper", pMade), student: ref("student", MIRA), kind: "similar_items", occasion: "book_or_lesson",
            title: "Made LMS Clinic", sources: [], items: [], types: [ref("item_type", ITEM_TYPES[0].key)], per_type: 1, dropped: [], made_on: TODAY,
          },
        },
        {
          request_id: "4",
          action_type: "move_paper",
          parameters: { this: ref("paper", pMade), state: "on_lms", clinic_attempt: "att-k20-9b" },
        },
        {
          request_id: "5",
          action_type: "fill_paper",
          parameters: { this: ref("paper", pMade), items: [ref("item", itemMetToday)], dropped: [] },
        },
      ]);
      const ans9b = await r.view("clinic", { student: MIRA, day: TODAY, paper: pMade });
      const c9b = ans9b.content as unknown as ClinicChooserContent;
      const itemView9b = c9b.focused_paper?.items.find((x) => x.key === itemMetToday);
      expect(itemView9b).toBeDefined();
      expect(itemView9b!.met).toBe(TODAY);

      // 9C: cache paper unknown to item_bank.find — verify found.items IS filtered by sql_items_met (already protected).
      const pCache = "c-k20-cache-met";
      r.direct("seed-c9c", [
        {
          request_id: "1",
          action_type: "choose_clinic",
          parameters: {
            this: ref("lesson_decision", decisionKey("tap-c9c")), proposal_by: "nobody",
            seen: [], options: ["retest"], choice: "retest: 1", blind: false, on_paper_first: false,
            expected: "later", check_on: NEXT_LESSON, ...WHO,
            paper: ref("paper", pCache), student: ref("student", MIRA), kind: "retest", occasion: "retest_ahead",
            title: "Prior Cache Clinic", sources: [], items: [ref("item", itemKey(11))], types: [], dropped: [], made_on: "2027-01-09",
          },
        },
      ]);
      // Search similar_items for Mira: itemKey(11) is on pCache (unknown to item_bank.find which returned met: "no"), itemKey(14) is unmet.
      const ans9c = await r.view("clinic", { student: MIRA, day: TODAY }, { tray: "similar_items", sources: [SITTINGS.mira_mid] });
      const c9c = ans9c.content as unknown as ClinicChooserContent;
      expect(c9c.items.map((x) => x.key)).not.toContain(itemKey(11));
      expect(c9c.items.map((x) => x.key)).toContain(itemKey(14));
      expect(c9c.met_left_out).toBeGreaterThanOrEqual(1);
    } finally {
      r.close();
    }
  });
});

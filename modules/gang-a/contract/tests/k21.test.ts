/**
 * K21: what came of it and the lesson steps, six doubts: prove, then mend.
 * One test for each claim, playing the exact sequence against the real code.
 */
import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { scratch } from "../job/scratch.ts";
import { EFFECT_RULES } from "../effect/rules.ts";
import { PUPILS, TEACHER, TODAY, itemKey } from "../invented/class.ts";
import { NOTHING_READ } from "../invented/play.ts";
import { answerKey, decisionKey, paperKey, stepKey, storeRef as ref, stuckKey } from "../keys.ts";
import { jobAsk } from "../messages/api.ts";
import { press as pressSchema, type Press } from "../messages/press.ts";
import { writesOver } from "../messages/saw.ts";
import { memoryStore } from "../schema/try/rules.ts";
import { answerTo, fromPress } from "../store/from-press.ts";
import { MemoryStore } from "../store/memory.ts";
import { seed } from "../invented/play.ts";
import { V7_PATH } from "../schema/build.ts";
import type { EffectKind } from "../vocabulary.ts";
import { Jobs, nobodyAnswers, type OpAnswers } from "../../service/jobs.ts";
import type { Store } from "../../service/store.ts";
import type { Content as WeekListContent } from "../job/kinds/week-list.ts";
import type { Content as LessonStepsContent } from "../job/kinds/lesson-steps.ts";
import type { BoardRow } from "../schema/functions.ts";
import { pupilsOf, rowsById } from "../../screen/model.ts";
import { waitingFor } from "../../screen/frame.ts";
import lessonStepsFace from "../../screen/jobs/lesson-steps.ts";
import type { Desk } from "../../screen/desk.ts";

const NOW = `${TODAY}T09:30:00Z`;
const VEGA = PUPILS.vega.key;
const RIGEL = PUPILS.rigel.key;

function wrapStore(mem: MemoryStore): Store {
  return {
    get: async (type: string, key: string) => mem.get(type, key),
    fn: async (name: string, args: Record<string, unknown>) => mem.fn(name, args),
    naming: async () => [],
    batch: async (b: Parameters<MemoryStore["batch"]>[0]) => mem.batch(b, NOW),
    was: async () => null,
  } as unknown as Store;
}

/** A store that an older version filled: it could hold two tests of one paper, which version 7 refuses to write (`marked_already`). */
async function olderStore(): Promise<MemoryStore> {
  const schema = await Bun.file(V7_PATH).json(), read = schema.action_types.read_sitting;
  read.submission_criteria = read.submission_criteria.filter((c: { code: string }) => c.code !== "marked_already");
  const m = new MemoryStore(schema);
  seed(m);
  return m;
}

function makeRig(ops: OpAnswers = nobodyAnswers, mem: MemoryStore = memoryStore()) {
  const dir = scratch("k21");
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

describe("K21: week_list and lesson_steps", () => {
  // Claim 1: sql_exam_outcomes with unlisted wrong answers must not count unlisted items as right.
  test("Claim 1: exam sitting with unlisted wrong answers does not report flattering right share", async () => {
    const r = makeRig();
    try {
      const paper = paperKey("tap-k21-c1-exam");
      const items = [itemKey(11), itemKey(12), itemKey(13)];
      const expected = [70, 50, 80];
      expect(r.send({
        do: "begin_exam", tap: "tap-k21-c1-exam", paper, title: "K21 Exam", grade: "M1", on: TODAY, pupils: [VEGA, RIGEL],
      })).toMatchObject({ is: "kept" });
      for (let i = 0; i < 3; i++) {
        expect(r.send({
          do: "set_exam_slot", tap: `tap-k21-c1-slot-${i}`, paper, number: i + 1,
          candidates: [items[i]!], item: items[i]!, meant_to_catch: `Trap ${i + 1}`, expected_percent: expected[i]!,
        })).toMatchObject({ is: "kept" });
      }
      expect(r.send({
        do: "choose_exam_items", tap: "tap-k21-c1-choose", paper, items,
        decided: { proposal_by: "nobody", seen: [], options: ["3 items"], blind: false, on_paper_first: false, expected: "70/50/80", check_on: TODAY },
      })).toMatchObject({ is: "kept" });

      // Vega has all wrong items listed: wrong on #1 only (1 of 3 wrong).
      expect(r.send({
        do: "mark_paper", tap: "tap-k21-c1-m1", papers: [paper], student: VEGA, on: TODAY,
        items_total: 3, wrong: [{ number: 1, item: items[0]!, blank: false }],
      })).toMatchObject({ is: "kept" });

      // Rigel has 2 wrong answers, 1 listed (#1) and 1 unlisted (`wrong_unlisted: 1`).
      const sitRigel = "lms:921000010001";
      r.direct("seed-c1-unlisted", [
        {
          request_id: "1",
          action_type: "read_sitting",
          parameters: {
            this: ref("sitting", sitRigel), student: ref("student", RIGEL), label: "K21 Exam",
            kind: "exam", paper: ref("paper", paper), date_state: "known", taken_on: TODAY,
            read_at: NOW, try_state: "first", items_total: 3, items_wrong: 2, wrong_unlisted: 1, grading: "graded",
          },
        },
        {
          request_id: "2",
          action_type: "read_answer",
          parameters: {
            this: ref("attempt_item", answerKey(sitRigel, 1)), student: ref("student", RIGEL), sitting: ref("sitting", sitRigel),
            number: 1, label: "1", result: "wrong", try_state: "first", help: "unknown", grading: "graded", opened_on: TODAY,
          },
        },
      ]);

      // sql_exam_outcomes must NOT count Rigel's unlisted wrong answer as right on #2 and #3 (which would give 100%!).
      const rawRows = r.mem.fn("sql_exam_outcomes", { papers: [paper] }) as { number: number; sat: number; wrong: string; unsolved: string; ungraded: string }[];
      expect(rawRows).toHaveLength(3);
      for (const row of rawRows) {
        expect(row.sat).toBe(2);
        expect(row.wrong).toBe("");
        expect(row.unsolved).toBe("");
        expect(row.ungraded).toBe("");
      }

      const v = await r.view("week_list", { day: TODAY });
      const content = v.content as unknown as WeekListContent;
      const ex = content.due.find((d) => d.key === decisionKey("tap-k21-c1-choose"))!;
      expect(ex).toBeDefined();
      expect(ex.exam_rows.map((x) => x.real_percent)).toEqual([null, null, null]);

      // Also when wrong_unlisted was omitted on a sitting whose items_wrong > listed wrong answers:
      const paper2 = paperKey("tap-k21-c1-exam2");
      expect(r.send({
        do: "begin_exam", tap: "tap-k21-c1-exam2", paper: paper2, title: "K21 Exam 2", grade: "M1", on: TODAY, pupils: [RIGEL],
      })).toMatchObject({ is: "kept" });
      expect(r.send({
        do: "set_exam_slot", tap: "tap-k21-c1-slot2", paper: paper2, number: 1,
        candidates: [items[0]!], item: items[0]!, meant_to_catch: "Trap", expected_percent: 60,
      })).toMatchObject({ is: "kept" });
      r.direct("seed-c1-unlisted-no-col", [
        {
          request_id: "1",
          action_type: "read_sitting",
          parameters: {
            this: ref("sitting", "lms:921000010002"), student: ref("student", RIGEL), label: "K21 Exam 2",
            kind: "exam", paper: ref("paper", paper2), date_state: "known", taken_on: TODAY,
            read_at: NOW, try_state: "first", items_total: 3, items_wrong: 2, grading: "graded",
          },
        },
      ]);
      const raw2 = r.mem.fn("sql_exam_outcomes", { papers: [paper2] });
      expect(raw2).toEqual([{ paper: paper2, number: 1, expected_percent: "60", sat: 1, wrong: "", unsolved: "", ungraded: "" }]);

      // Control: an exam whose sittings list all wrong answers still computes exact per-number shares.
      const paper3 = paperKey("tap-k21-c1-exam3");
      expect(r.send({
        do: "begin_exam", tap: "tap-k21-c1-exam3", paper: paper3, title: "K21 Exam 3", grade: "M1", on: TODAY, pupils: [VEGA, RIGEL],
      })).toMatchObject({ is: "kept" });
      for (let i = 0; i < 2; i++) {
        expect(r.send({
          do: "set_exam_slot", tap: `tap-k21-c1-s3-${i}`, paper: paper3, number: i + 1,
          candidates: [items[i]!], item: items[i]!, meant_to_catch: `Trap ${i + 1}`, expected_percent: expected[i]!,
        })).toMatchObject({ is: "kept" });
      }
      expect(r.send({
        do: "choose_exam_items", tap: "tap-k21-c1-choose3", paper: paper3, items: items.slice(0, 2),
        decided: { proposal_by: "nobody", seen: [], options: ["2 items"], blind: false, on_paper_first: false, expected: "70/50", check_on: TODAY },
      })).toMatchObject({ is: "kept" });
      expect(r.send({
        do: "mark_paper", tap: "tap-k21-c1-m3a", papers: [paper3], student: VEGA, on: TODAY,
        items_total: 2, wrong: [{ number: 1, item: items[0]!, blank: false }],
      })).toMatchObject({ is: "kept" });
      expect(r.send({
        do: "mark_paper", tap: "tap-k21-c1-m3b", papers: [paper3], student: RIGEL, on: TODAY,
        items_total: 2, wrong: [],
      })).toMatchObject({ is: "kept" });
      expect(r.mem.fn("sql_exam_outcomes", { papers: [paper3] })).toEqual([
        { paper: paper3, number: 1, expected_percent: "70", sat: 2, wrong: "1", unsolved: "0", ungraded: "0" },
        { paper: paper3, number: 2, expected_percent: "50", sat: 2, wrong: "0", unsolved: "0", ungraded: "0" },
      ]);
    } finally {
      r.close();
    }
  });

  // Claim 2: MARKS_OF_PAPER must not sum two solvings of the same clinic paper (40 items of 20).
  test("Claim 2: clinic solved twice uses newest solving, not sum of both", async () => {
    const r = makeRig(nobodyAnswers, await olderStore());
    try {
      const clinicPaper = paperKey("tap-k21-c2-clinic");
      const clinicDec = decisionKey("tap-k21-c2-clinic");
      expect(r.send({
        do: "choose_clinic",
        tap: "tap-k21-c2-clinic",
        student: VEGA,
        title: "K21 Clinic",
        kind: "wrong_items",
        occasion: "book_or_lesson",
        sources: [],
        items: [itemKey(11), itemKey(12)],
        types: [],
        dropped: [],
        on: "2027-01-06",
        decided: {
          proposal_by: "nobody", seen: [], options: ["wrong_items: 20"],
          blind: false, on_paper_first: false, expected: "solved right later", check_on: TODAY,
        },
      })).toMatchObject({ is: "kept" });

      // Two solvings of the same 20-item clinic paper:
      // Older solving (2027-01-08): 10 of 20 wrong (50% right, ungraded or graded).
      // Newer solving (2027-01-10): 2 of 20 wrong (90% right, graded).
      r.direct("seed-c2-two-solvings", [
        {
          request_id: "1",
          action_type: "read_sitting",
          parameters: {
            this: ref("sitting", "lms:921000020001"), student: ref("student", VEGA), label: "K21 Clinic try 1",
            kind: "clinic", paper: ref("paper", clinicPaper), date_state: "known", taken_on: "2027-01-08",
            read_at: "2027-01-08T10:00:00Z", try_state: "first", items_total: 20, items_wrong: 10, grading: "graded",
          },
        },
        {
          request_id: "2",
          action_type: "read_sitting",
          parameters: {
            this: ref("sitting", "lms:921000020002"), student: ref("student", VEGA), label: "K21 Clinic try 2",
            kind: "clinic", paper: ref("paper", clinicPaper), date_state: "known", taken_on: "2027-01-10",
            read_at: "2027-01-10T10:00:00Z", try_state: "later", items_total: 20, items_wrong: 2, grading: "graded",
          },
        },
      ]);

      const v = await r.view("week_list", { day: TODAY });
      const content = v.content as unknown as WeekListContent;
      const row = content.due.find((d) => d.key === clinicDec)!;
      expect(row).toBeDefined();
      // Must show 20 items and 2 wrong (the newest solving), never 40 items and 12 wrong!
      expect(row.items_total).toBe(20);
      expect(row.items_wrong).toBe(2);
      expect(row.guess).toBe("held");
      expect(row.guess_state).toBe("holds");
    } finally {
      r.close();
    }
  });

  // Claim 3: a stuck concept tied to ask_unit asked today must not stay due today.
  test("Claim 3: stuck concept tied to current unit moves out of stuck_due after ask_stuck today", async () => {
    const r = makeRig();
    try {
      const sk = stuckKey("tap-k21-c3-note");
      // Noted on an earlier lesson (2027-01-04), tied to ask_unit = ZZ01|12 (Vega's current unit on TODAY).
      expect(r.send({
        do: "note_stuck",
        tap: "tap-k21-c3-note",
        at: "2027-01-04T09:00:00Z",
        student: VEGA,
        concept: "Distributing a negative sign",
        level: "nothing",
        unit: "ZZ01|11",
        on: "2027-01-04",
        ask_on: TODAY,
        ask_unit: "ZZ01|12",
      })).toMatchObject({ is: "kept" });

      // Before asking today: due because ask_on <= TODAY and ask_unit === current unit (ZZ01|12).
      const before = (await r.view("lesson_steps", { student: VEGA, day: TODAY, unit: "ZZ01|12" })).content as unknown as LessonStepsContent;
      expect(before.stuck_due.some((k) => k.key === sk)).toBe(true);

      // Teacher asks it today and marks it still stuck ("partly") for next lesson (2027-01-18), keeping ask_unit.
      expect(r.send({
        do: "ask_stuck",
        tap: "tap-k21-c3-ask",
        at: NOW,
        stuck_point: sk,
        level: "partly",
        ask_on: "2027-01-18",
        ask_unit: "ZZ01|12",
      })).toMatchObject({ is: "kept" });

      // After asking today: must NOT stay in stuck_due on TODAY; must move to stuck_other.
      const after = (await r.view("lesson_steps", { student: VEGA, day: TODAY, unit: "ZZ01|12" })).content as unknown as LessonStepsContent;
      expect(after.stuck_due.some((k) => k.key === sk)).toBe(false);
      expect(after.stuck_other.some((k) => k.key === sk && k.due === false)).toBe(true);

      // The day after, still in the same unit: the day he chose has not come.
      const morrow = (await r.view("lesson_steps", { student: VEGA, day: "2027-01-12", unit: "ZZ01|12" })).content as unknown as LessonStepsContent;
      expect(morrow.stuck_due.some((k) => k.key === sk)).toBe(false);

      // At the next lesson (2027-01-18): it is due again.
      const next = (await r.view("lesson_steps", { student: VEGA, day: "2027-01-18", unit: "ZZ01|12" })).content as unknown as LessonStepsContent;
      expect(next.stuck_due.some((k) => k.key === sk && k.due === true)).toBe(true);
    } finally {
      r.close();
    }
  });

  // Claim 4: sql_steps and lesson_steps must expose the step row's key so a mark from before this opening can be taken back whole.
  test("Claim 4: sql_steps and lesson_steps expose step key so an earlier mark can be taken back whole", async () => {
    const r = makeRig();
    try {
      // Earlier opening marked preview done on ZZ01|12.
      expect(r.send({
        do: "keep_step", tap: "tap-k21-c4-prev", student: VEGA, unit: "ZZ01|12", step: "preview", done: true, on: TODAY,
      })).toMatchObject({ is: "kept" });
      const expectedKey = stepKey("tap-k21-c4-prev");

      // Fresh read (no in-memory tap from the earlier opening): sql_steps and lesson_steps must name the step row's key.
      const stepRows = r.mem.fn("sql_steps", { student: VEGA, edition: "ZZ01" });
      expect(stepRows).toEqual([{ key: expectedKey, unit: "ZZ01|12", step: "preview", on_day: TODAY, done: 1 }]);

      const v = (await r.view("lesson_steps", { student: VEGA, day: TODAY, unit: "ZZ01|12" })).content as unknown as LessonStepsContent;
      const u12 = v.units.find((u) => u.key === "ZZ01|12")! as LessonStepsContent["units"][number] & { preview_key?: string };
      expect(u12.preview).toBe("done");
      expect(u12.preview_key).toBe(expectedKey);

      // Using that key from the fresh read, taking it back restores preview to open whole.
      expect(r.send({
        do: "keep_step", tap: "tap-k21-c4-undo", student: VEGA, unit: "ZZ01|12", step: "preview", done: false, on: TODAY, takes_back: u12.preview_key!,
      })).toMatchObject({ is: "kept" });

      const after = (await r.view("lesson_steps", { student: VEGA, day: TODAY, unit: "ZZ01|12" })).content as unknown as LessonStepsContent;
      const u12After = after.units.find((u) => u.key === "ZZ01|12")! as LessonStepsContent["units"][number] & { preview_key?: string };
      expect(u12After.preview).toBe("open");
      expect(u12After.preview_key).toBe("");
    } finally {
      r.close();
    }
  });

  // Claim 5: a stuck concept noted by mistake is already closed by close_stuck / close_stuck_point (end: "closed_by_him") and never asked again.
  test("Claim 5: mistakenly noted stuck concept is closed by close_stuck and never surfaces in board, talks, or later weeks", async () => {
    const r = makeRig();
    try {
      const sk = stuckKey("tap-k21-c5-mistake");
      expect(r.send({
        do: "note_stuck",
        tap: "tap-k21-c5-mistake",
        student: VEGA,
        concept: "Wrong pupil mistake",
        level: "nothing",
        unit: "ZZ01|12",
        on: TODAY,
        ask_on: "2027-01-18",
        ask_unit: "ZZ01|21",
      })).toMatchObject({ is: "kept" });

      // It is immediately visible in lesson_steps (stuck_other) and produces a real close_stuck press via job edits.
      const before = await r.view("lesson_steps", { student: VEGA, day: TODAY }, {
        stuck_action: { do: "close_stuck", stuck_point: sk, end: "closed_by_him", reason: "Noted by mistake" },
      });
      const beforeContent = before.content as unknown as LessonStepsContent;
      expect(beforeContent.stuck_other.some((k) => k.key === sk)).toBe(true);
      expect(before.press).toMatchObject({
        do: "close_stuck", stuck_point: sk, end: "closed_by_him", reason: "Noted by mistake", on: TODAY,
      });

      // Sending that close_stuck press closes it (open: false) via existing close_stuck_point action.
      expect(r.send({ ...(before.press as Record<string, unknown>), tap: "tap-k21-c5-close" }, before.saw)).toMatchObject({ is: "kept" });
      expect(r.mem.get("stuck_point", sk)!.props).toMatchObject({ open: false, end: "closed_by_him", end_reason: "Noted by mistake", ended_on: TODAY });

      // Gone from sql_board and sql_talk_facts immediately.
      const board = r.mem.fn("sql_board", { students: [VEGA], today: TODAY, recent: TODAY }) as { part: string; key: string }[];
      expect(board.some((row) => row.part === "stuck" && row.key === sk)).toBe(false);
      const talks = r.mem.fn("sql_talk_facts", { student: VEGA, since: "2027-01-01" }) as { what: string; key: string }[];
      expect(talks.some((row) => row.what === "stuck" && row.key === sk)).toBe(false);

      // Never asked again today, next week, or weeks later (even at ask_unit ZZ01|21).
      for (const d of [TODAY, "2027-01-18", "2027-01-25", "2027-02-08"]) {
        const c = (await r.view("lesson_steps", { student: VEGA, day: d, unit: "ZZ01|21" })).content as unknown as LessonStepsContent;
        expect(c.stuck_due.some((k) => k.key === sk)).toBe(false);
        expect(c.stuck_other.some((k) => k.key === sk)).toBe(false);
        if (d !== TODAY) expect(c.stuck_closed_today.some((k) => k.key === sk)).toBe(false);
      }
    } finally {
      r.close();
    }
  });

  // Claim 6: screen/model.ts `rest` left out `part === "book"`, so open lesson steps never made `lesson_steps` hang out on the shelf.
  test("Claim 6: open steps on an in-use book make lesson_steps hang out on the shelf, and stop once settled", () => {
    const r = makeRig();
    try {
      const boardRows = () => r.mem.fn("sql_board", { students: [VEGA], today: TODAY, recent: TODAY }) as BoardRow[];
      const makePupil = (rows: BoardRow[]) => {
        const pupils = pupilsOf({ day: TODAY, part: 1 }, rowsById(rows), new Map(), new Map(), { other: "Other" });
        return pupils.find((p) => p.key === VEGA)!;
      };
      const fakeDesk = (p: ReturnType<typeof makePupil>) => ({
        board: { day: TODAY, part: 1, effects: [], unfinished: [] },
        pupils: () => [p],
        effects: new Map(),
        isLeft: () => false,
      }) as unknown as Desk;

      // Before marking steps: Vega's book row has n = 2 (preview + blank_test open).
      const rowsBefore = boardRows();
      const bookRowBefore = rowsBefore.find((x) => x.part === "book" && x.student === VEGA)!;
      expect(bookRowBefore).toMatchObject({ state: "in_use", n: 2 });
      const vegaBefore = makePupil(rowsBefore);
      const waitingBefore = waitingFor(fakeDesk(vegaBefore), lessonStepsFace, vegaBefore);
      expect(waitingBefore.some((x) => x.part === "book" && x.key === bookRowBefore.key)).toBe(true);

      // After settling both preview and blank_test on ZZ01|12: book row has n = 0, so lesson_steps no longer waits for it.
      expect(r.send({ do: "keep_step", tap: "tap-k21-c6-pv", student: VEGA, unit: "ZZ01|12", step: "preview", done: true, on: TODAY })).toMatchObject({ is: "kept" });
      expect(r.send({ do: "keep_step", tap: "tap-k21-c6-bt", student: VEGA, unit: "ZZ01|12", step: "blank_test", done: true, on: TODAY })).toMatchObject({ is: "kept" });

      const rowsAfter = boardRows();
      expect(rowsAfter.find((x) => x.part === "book" && x.student === VEGA)?.n).toBe(0);
      const vegaAfter = makePupil(rowsAfter);
      const waitingAfter = waitingFor(fakeDesk(vegaAfter), lessonStepsFace, vegaAfter);
      expect(waitingAfter.some((x) => x.part === "book")).toBe(false);
    } finally {
      r.close();
    }
  });
});

/**
 * Order homework-7 tests: a judgement is about one pupil, also where several pupils share one object (R92).
 * Points 1–6.
 */
import { afterAll, expect, test } from "bun:test";
import { z } from "zod";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { HOMEWORK, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { NOTHING_READ } from "../../contract/invented/play.ts";
import { job as makeJob, type Fixture } from "../../contract/job/kind.ts";
import homeworkKind from "../../contract/job/kinds/homework-check.ts";
import marksKind from "../../contract/job/kinds/marks.ts";
import { objectOf, show } from "../../contract/job/parts.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { storeRef as ref } from "../../contract/keys.ts";
import type { JobAnswer, PressAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../contract/messages/press.ts";
import { partsOf, rulesToRegister } from "../../contract/rules/propose.ts";
import { afterKept, type KeptPress } from "../../contract/messages/saw.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import { answerTo, fromPress } from "../../contract/store/from-press.ts";
import type { JobKindId } from "../../contract/vocabulary.ts";
import { Jobs, nobodyAnswers } from "../../service/jobs.ts";
import type { Store } from "../../service/store.ts";
import { exampleOf } from "../faces.ts";
import type { Face } from "../frame.ts";
import { inventedBoard } from "../invented/make.ts";
import homeworkFace from "../jobs/homework-check.ts";
import { MOMENT_MS } from "../outbox.ts";
import { InventedClass } from "../transport/invented.ts";
import { bench, until, wait } from "./jobs/open.ts";

afterAll(sweep);

const VEGA = PUPILS.vega.key;
const MIRA = PUPILS.mira.key;
const ALTAIR = PUPILS.altair.key;
const EXAM = "ex-hw7";
const EXAM_OBJ = `paper:${EXAM}`;
const MULTI_TEXT = "- 2027-01-11까지\nPrime factors, step 1, 3문항\nCommon divisors, step 1, 2문항\nCommon divisors, step 1, 2문항";

const examInput = z.object({ paper: z.string(), student: z.string().optional(), day: z.string() });
const examFacts = z.object({ paper: objectOf({ state: z.string() }) });
const examEdits = z.object({ note: z.string().optional() });
const fx: Fixture<z.infer<typeof examInput>, z.infer<typeof examFacts>, z.infer<typeof examEdits>> = {
  input: { paper: EXAM, day: TODAY },
  facts: { paper: { key: EXAM, revision: "r1", props: { state: "printed" } } },
  edits: {}, stops: [], ends: "kept",
};
const miniExamJob = makeJob({
  id: "mini_hw7_exam" as JobKindId, input: examInput, facts: examFacts, edits: examEdits,
  reads: () => [],
  derive: (i) => ({ subject: i.paper, student: i.student ?? "", thing: i.paper, day: i.day, recipient: "", base: "", decisions: [], sittings: [], content: {}, stops: [] }),
  effects: [],
  view: (_d, size) => show(size, "marks", [{ is: "text", word: "homework", text: "exam" }], []),
  press: (i) => ({ do: "mark_paper", papers: [i.paper], student: i.student, on: i.day, items_total: 5, wrong: [], sees: [`paper:${i.paper}`] }),
  fixtures: { ok: fx, refused: { ...fx, ends: "stopped" }, drift: { ...fx, ends: "question" }, unverified: { ...fx, ends: "not_kept" } },
});
const miniExamFace: Face = {
  kind: "mini_hw7_exam",
  waits: () => false,
  input: (_p, _r, day) => ({ paper: EXAM, day }),
};
const examDraft = (rev: string, more: Partial<JobAnswer> = {}): JobAnswer => ({
  job: "mini_hw7_exam",
  view: { title: "marks", pages: [{ blocks: [{ is: "text", word: "homework", text: `exam:${rev}` }] }], presses: [] },
  digest: "0".repeat(64), base: "", content: { state: "printed" }, recipient: "", saw: { [EXAM_OBJ]: rev },
  ...more,
});
const markExam = (student: string, rev: string, wrong: number[], more: Record<string, unknown> = {}): Record<string, unknown> => ({
  do: "mark_paper",
  papers: [EXAM],
  student,
  on: TODAY,
  items_total: 5,
  wrong: wrong.map((number) => ({ number, blank: false })),
  saw: { [EXAM_OBJ]: rev },
  ...more,
});

/** Fake clock holding MOMENT_MS timers in hand; all other timers run normally. */
function fakeMomentClock() {
  const origSet = globalThis.setTimeout;
  const origClear = globalThis.clearTimeout;
  const timers = new Map<number, { fn: () => void; at: number }>();
  let nextId = 1;
  let nowMs = 0;
  globalThis.setTimeout = ((fn: () => void, ms = 0) => {
    if (ms === MOMENT_MS) {
      const id = nextId++;
      timers.set(id, { fn, at: nowMs + ms });
      return id as unknown as ReturnType<typeof setTimeout>;
    }
    return origSet(fn, ms);
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    if (!timers.delete(id as unknown as number)) origClear(id);
  }) as typeof clearTimeout;
  return {
    get pendingCount() { return timers.size; },
    advance(ms: number) {
      nowMs += ms;
      for (const [id, x] of [...timers]) {
        if (x.at <= nowMs) { timers.delete(id); x.fn(); }
      }
    },
    restore() {
      globalThis.setTimeout = origSet;
      globalThis.clearTimeout = origClear;
    },
  };
}

function makeHwService(id: string, opts: { grade?: string; notDone?: string[]; donePercent?: number } = {}) {
  const store = memoryStore();
  let seq = 0;
  const reg = rulesToRegister((name) => { const r = store.get("proposing_rule", name); return r ? { version: String(r.props["version"]) } : null; });
  if (reg.length) store.batch({ request_id: `r-${++seq}`, actions: reg.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
  store.batch({
    request_id: `seed-${id}-${++seq}`,
    actions: [{
      request_id: "1", action_type: "set_homework",
      parameters: {
        this: ref("lesson_decision", `d-${id}-${seq}`), teacher: ref("teacher", TEACHER), proposal_by: "nobody", seen: [], options: ["hw"], choice: "hw",
        blind: false, on_paper_first: false, device: "pc", tapped_at: SEED_TIME, expected: "all done", check_on: TODAY,
        homework: ref("homework", id), student: ref("student", VEGA), given_on: "2027-01-05", due_on: TODAY,
        text: MULTI_TEXT, units: [], item_count: 7, free_days: 4,
      },
    }],
  }, SEED_TIME);
  const ctx = { teacher: TEACHER, now: "2027-01-11T09:30:00Z", find: (t: string, k: string) => store.get(t, k), ...NOTHING_READ, ask: (fn: string, args: Readonly<Record<string, unknown>>) => store.fn(fn, args), ruleOf: (k: string) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null };
  if (opts.grade !== undefined) {
    const notDone = opts.notDone ?? partsOf(MULTI_TEXT).parts.map((p) => p.text);
    const donePercent = opts.donePercent ?? 0;
    const seed = pressSchema.parse({
      tap: `tap-seed-${id}-${++seq}`, at: "2027-01-11T09:20:00Z", device: "pc",
      saw: { [`homework:${id}`]: store.get("homework", id)!.revision },
      do: "check_homework", homework: id, all_done: notDone.length === 0 && opts.grade !== "0", not_done: notDone, done_percent: donePercent, grade: opts.grade, blind: false,
    });
    const m = fromPress(seed, ctx);
    expect(m.ok).toBe(true);
    if (m.ok) expect(store.batch(m.batch, "2027-01-11T09:20:00Z").ok).toBe(true);
  }
  const wrapped: Store = {
    get: (t, k) => Promise.resolve(store.get(t, k)), fn: (name, args) => Promise.resolve(store.fn(name, args)), was: (t, k, r) => Promise.resolve(store.was(t, k, r)),
    any: (t) => Promise.resolve(store.keys(t).length > 0), naming: () => Promise.resolve([]), batch: (b) => Promise.resolve(store.batch(b, "2027-01-11T09:30:00Z")), applied: () => Promise.resolve(false), lastSeq: () => Promise.resolve(0),
  };
  const jobs = new Jobs({ store: wrapped, ops: nobodyAnswers, now: () => Date.parse("2027-01-11T09:30:00Z"), dir: scratch(`hw7-${id}`) });
  return { store, jobs, ctx, nextSeq: () => ++seq };
}

// ---- Point 1 ----
test("Point 1: subject is (kind, object, student); only same subject replaces; canReplace and held agree", async () => {
  const clock = fakeMomentClock();
  try {
    const sent: Press[] = [];
    const b = await bench({ faces: [miniExamFace], kinds: [miniExamJob] });
    b.page.job = async () => { const a = examDraft("r1"); return { view: a.view, example: false, answer: a }; };
    b.page.press = async (p) => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: sent.length, revisions: { [EXAM_OBJ]: `r${sent.length + 1}` } }; };

    const t = await b.tool(EXAM, { paper: EXAM, day: TODAY });
    const tap1 = t.job.give(markExam(VEGA, "r1", [1]), undefined, undefined, undefined, undefined, { moment: true });
    expect(tap1).not.toBe("");

    // Same pupil (same subject): held & replaceable.
    expect(t.job.held(EXAM_OBJ, "mark_paper", VEGA)).toBe("marked_moment");
    expect(t.job.canReplace(EXAM_OBJ, "mark_paper", VEGA)).toBe(true);
    // Different pupil (different subject): NOT held & NOT replaceable.
    expect(t.job.held(EXAM_OBJ, "mark_paper", MIRA)).toBe("");
    expect(t.job.canReplace(EXAM_OBJ, "mark_paper", MIRA)).toBe(false);

    // Same pupil pressed again replaces tap1.
    const tap1b = t.job.give(markExam(VEGA, "r1", [2]), undefined, undefined, undefined, undefined, { moment: true });
    expect(tap1b).not.toBe("");
    expect(tap1b).not.toBe(tap1);

    clock.advance(MOMENT_MS);
    await until(() => sent.length === 1);
    expect(sent[0]!.tap).toBe(tap1b);
    expect(sent[0]).toMatchObject({ do: "mark_paper", student: VEGA, wrong: [{ number: 2, blank: false }] });
    b.desk.close();
  } finally {
    clock.restore();
  }
});

// ---- Point 2 ----
test("Point 2: exam of 3 pupils within 2 s online ends earlier moment, queues next with own 6 s, chains saw; takeBack on second leaves first", async () => {
  const clock = fakeMomentClock();
  try {
    // Sub-case A: three pupils marked within two seconds online; all three kept with chained saw.
    {
      let rev = "r1";
      const sent: Press[] = [];
      const b = await bench({ faces: [miniExamFace], kinds: [miniExamJob] });
      // Intentionally return stale draft r1 during the burst to mimic a slow re-read.
      let draftRev = "r1";
      b.page.job = async () => { const a = examDraft(draftRev); return { view: a.view, example: false, answer: a }; };
      b.page.press = async (p) => {
        sent.push(p);
        if (p.saw[EXAM_OBJ] !== rev) {
          return { is: "question", tap: p.tap, code: "changed_since", now: [{ object: EXAM_OBJ, revision: rev, label: "", at: "2027-01-11T09:30:00Z", device: "pc" }], choices: ["keep_theirs", "take_mine", "look"] };
        }
        rev = `r${sent.length + 1}`;
        return { is: "kept", tap: p.tap, again: false, seq: sent.length, revisions: { [EXAM_OBJ]: rev } };
      };
      const t = await b.tool(EXAM, { paper: EXAM, day: TODAY });
      const tap1 = t.job.give(markExam(VEGA, "r1", [1]), undefined, undefined, undefined, undefined, { moment: true });
      expect(b.desk.outbox.inMoment(tap1)).toBe(true);
      clock.advance(700);
      const tap2 = t.job.give(markExam(MIRA, "r1", [2]), undefined, undefined, undefined, undefined, { moment: true });
      expect(tap2).not.toBe("");
      // Pupil 1's moment ended at once; pupil 2 has its own 6 s.
      expect(b.desk.outbox.inMoment(tap1)).toBe(false);
      expect(b.desk.outbox.inMoment(tap2)).toBe(true);
      await until(() => sent.length === 1);
      expect(sent[0]).toMatchObject({ tap: tap1, student: VEGA, saw: { [EXAM_OBJ]: "r1" } });

      clock.advance(700);
      const tap3 = t.job.give(markExam(ALTAIR, "r1", [3]), undefined, undefined, undefined, undefined, { moment: true });
      expect(tap3).not.toBe("");
      expect(b.desk.outbox.inMoment(tap2)).toBe(false);
      expect(b.desk.outbox.inMoment(tap3)).toBe(true);
      await until(() => sent.length === 2);
      expect(sent[1]).toMatchObject({ tap: tap2, student: MIRA, saw: { [EXAM_OBJ]: "r2" } });

      // Pupil 3 waits its own 6 s from when it was pressed.
      clock.advance(5_000);
      await wait(20);
      expect(sent).toHaveLength(2);
      clock.advance(1_000);
      await until(() => sent.length === 3);
      expect(sent[2]).toMatchObject({ tap: tap3, student: ALTAIR, saw: { [EXAM_OBJ]: "r3" } });
      draftRev = "r4";
      await until(() => b.desk.outbox.count === 0);
      b.desk.close();
    }

    // Sub-case B: taking the second one back never touches the first.
    {
      let rev = "r1";
      const sent: Press[] = [];
      const b = await bench({ faces: [miniExamFace], kinds: [miniExamJob] });
      b.page.job = async () => { const a = examDraft(rev); return { view: a.view, example: false, answer: a }; };
      b.page.press = async (p) => {
        sent.push(p);
        rev = `r${sent.length + 1}`;
        return { is: "kept", tap: p.tap, again: false, seq: sent.length, revisions: { [EXAM_OBJ]: rev } };
      };
      const t = await b.tool(EXAM, { paper: EXAM, day: TODAY });
      const tap1 = t.job.give(markExam(VEGA, "r1", [1]), undefined, undefined, undefined, undefined, { moment: true });
      const tap2 = t.job.give(markExam(MIRA, "r1", [2]), undefined, undefined, undefined, undefined, { moment: true });
      expect(b.desk.outbox.inMoment(tap1)).toBe(false);
      expect(b.desk.outbox.inMoment(tap2)).toBe(true);
      expect(t.job.takeBack()).toBe(true);
      await until(() => sent.length === 1);
      clock.advance(MOMENT_MS + 100);
      await wait(20);
      expect(sent.map((p) => p.tap)).toEqual([tap1]);
      expect(sent[0]).toMatchObject({ student: VEGA });
      b.desk.close();
    }
  } finally {
    clock.restore();
  }
});

test("Point 2b: different OpenJobs sharing paper:ex-1 release earlier pupil's moment and never cancel or refuse", async () => {
  const clock = fakeMomentClock();
  try {
    let rev = "r1";
    const sent: Press[] = [];
    const b = await bench({ faces: [miniExamFace], kinds: [miniExamJob] });
    b.page.job = async () => { const a = examDraft(rev); return { view: a.view, example: false, answer: a }; };
    b.page.press = async (p) => {
      sent.push(p);
      if (p.saw[EXAM_OBJ] !== rev) {
        return { is: "question", tap: p.tap, code: "changed_since", now: [{ object: EXAM_OBJ, revision: rev, label: "", at: "2027-01-11T09:30:00Z", device: "pc" }], choices: ["keep_theirs", "take_mine", "look"] };
      }
      rev = `r${sent.length + 1}`;
      return { is: "kept", tap: p.tap, again: false, seq: sent.length, revisions: { [EXAM_OBJ]: rev } };
    };
    const t1 = await b.tool(EXAM, { paper: EXAM, student: VEGA, day: TODAY });
    const tap1 = t1.job.give(markExam(VEGA, "r1", [1]), undefined, undefined, undefined, undefined, { moment: true });
    const t2 = await b.tool(EXAM, { paper: EXAM, student: MIRA, day: TODAY });
    const tap2 = t2.job.give(markExam(MIRA, "r1", [2]), undefined, undefined, undefined, undefined, { moment: true });
    expect(tap2).not.toBe("");
    await until(() => sent.length === 1);
    expect(sent[0]).toMatchObject({ tap: tap1, student: VEGA, saw: { [EXAM_OBJ]: "r1" } });
    clock.advance(MOMENT_MS);
    await until(() => sent.length === 2);
    expect(sent[1]).toMatchObject({ tap: tap2, student: MIRA, saw: { [EXAM_OBJ]: "r2" } });
    b.desk.close();
  } finally {
    clock.restore();
  }
});

// ---- Point 3 ----
test("Point 3: offline 3 pupils survive reload and go out in order with chained saw; if first is refused, second is judged by itself", async () => {
  const clock = fakeMomentClock();
  try {
    // Sub-case A: three pupils offline -> reload -> line back -> all 3 kept in order with chained saw.
    {
      const device = madeUpDevice();
      const page = new InventedClass(inventedBoard(), exampleOf, undefined, [miniExamJob]);
      let rev = "r1";
      const arrived: Press[] = [];
      page.job = async () => { const a = examDraft(rev); return { view: a.view, example: false, answer: a }; };
      const apply = (p: Press): PressAnswer => {
        if (page.line.away) throw new Error("away");
        arrived.push(p);
        if (p.saw[EXAM_OBJ] !== rev) {
          return { is: "question", tap: p.tap, code: "changed_since", now: [{ object: EXAM_OBJ, revision: rev, label: "", at: "2027-01-11T09:30:00Z", device: "pc" }], choices: ["keep_theirs", "take_mine", "look"] };
        }
        rev = `r${arrived.length + 1}`;
        return { is: "kept", tap: p.tap, again: false, seq: arrived.length, revisions: { [EXAM_OBJ]: rev } };
      };
      page.press = async (p) => apply(p);
      page.outbox = async (batch) => {
        const kept: KeptPress[] = [];
        return batch.map((raw) => {
          const p = afterKept(raw, kept);
          const a = apply(p);
          if (a.is === "kept") kept.push({ press: raw, revisions: a.revisions });
          return a;
        });
      };

      page.setLine({ away: true });
      const b1 = await bench({ faces: [miniExamFace], kinds: [miniExamJob], page, device });
      const t1 = await b1.tool(EXAM, { paper: EXAM, day: TODAY });
      const tap1 = t1.job.give(markExam(VEGA, "r1", [1]), undefined, undefined, undefined, undefined, { moment: true });
      clock.advance(500);
      const tap2 = t1.job.give(markExam(MIRA, "r1", [2]), undefined, undefined, undefined, undefined, { moment: true });
      clock.advance(500);
      const tap3 = t1.job.give(markExam(ALTAIR, "r1", [3]), undefined, undefined, undefined, undefined, { moment: true });
      await wait(20);
      const stored = ((await device.taps.all()) as { taps: Press[] }).taps;
      expect(stored.map((p) => p.tap)).toEqual([tap1, tap2, tap3]);
      b1.desk.close();

      // Reload while offline, then bring line back.
      const b2 = await bench({ faces: [miniExamFace], kinds: [miniExamJob], page, device });
      expect(b2.desk.outbox.waiting.map((p) => p.tap)).toEqual([tap1, tap2, tap3]);
      page.setLine({ away: false });
      b2.desk.outbox.wake();
      await until(() => b2.desk.outbox.count === 0);
      expect(arrived.map((p) => p.tap)).toEqual([tap1, tap2, tap3]);
      expect(arrived.map((p) => p.saw[EXAM_OBJ])).toEqual(["r1", "r2", "r3"]);
      b2.desk.close();
    }

    // Sub-case B: first refused -> second is judged by itself and kept (both online and offline+reload).
    for (const mode of ["online", "offline_reload"] as const) {
      const device = madeUpDevice();
      const page = new InventedClass(inventedBoard(), exampleOf, undefined, [miniExamJob]);
      let rev = "r1";
      const answers: PressAnswer[] = [];
      page.job = async () => { const a = examDraft(rev); return { view: a.view, example: false, answer: a }; };
      const handle = (p: Press): PressAnswer => {
        if (page.line.away) throw new Error("away");
        if (p.do === "mark_paper" && p.student === VEGA) {
          const a: PressAnswer = { is: "refused", tap: p.tap, code: "counts_wrong" };
          answers.push(a);
          return a;
        }
        if (p.saw[EXAM_OBJ] !== rev) {
          const q: PressAnswer = { is: "question", tap: p.tap, code: "changed_since", now: [{ object: EXAM_OBJ, revision: rev, label: "", at: "2027-01-11T09:30:00Z", device: "pc" }], choices: ["keep_theirs", "take_mine", "look"] };
          answers.push(q);
          return q;
        }
        rev = "r2";
        const k: PressAnswer = { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [EXAM_OBJ]: rev } };
        answers.push(k);
        return k;
      };
      page.press = async (p) => handle(p);
      page.outbox = async (batch) => {
        const kept: KeptPress[] = [];
        return batch.map((raw) => {
          const p = afterKept(raw, kept);
          const a = handle(p);
          if (a.is === "kept") kept.push({ press: raw, revisions: a.revisions });
          return a;
        });
      };

      if (mode === "offline_reload") page.setLine({ away: true });
      const b1 = await bench({ faces: [miniExamFace], kinds: [miniExamJob], page, device });
      const t1 = await b1.tool(EXAM, { paper: EXAM, day: TODAY });
      const tap1 = t1.job.give(markExam(VEGA, "r1", [1]), undefined, undefined, undefined, undefined, { moment: true });
      const tap2 = t1.job.give(markExam(MIRA, "r1", [2]), undefined, undefined, undefined, undefined, { moment: true });
      await wait(20);
      if (mode === "offline_reload") {
        b1.desk.close();
        page.setLine({ away: false });
        const b2 = await bench({ faces: [miniExamFace], kinds: [miniExamJob], page, device });
        b2.desk.outbox.wake();
        await until(() => answers.length === 2);
        expect(answers.map((a) => [a.tap, a.is])).toEqual([[tap1, "refused"], [tap2, "kept"]]);
        b2.desk.close();
      } else {
        await until(() => answers.length === 1);
        clock.advance(MOMENT_MS);
        await until(() => answers.length === 2);
        expect(answers.map((a) => [a.tap, a.is])).toEqual([[tap1, "refused"], [tap2, "kept"]]);
        b1.desk.close();
      }
    }
  } finally {
    clock.restore();
  }
});

// ---- Point 4 ----
test("Point 4: approval waits for every judgement on its object, whichever pupil it is about", async () => {
  const clock = fakeMomentClock();
  try {
    let rev = "r1";
    let draftRev = "r1";
    let releaseFirst!: () => void;
    const gate1 = new Promise<void>((r) => { releaseFirst = r; });
    let releaseSecond!: () => void;
    const gate2 = new Promise<void>((r) => { releaseSecond = r; });
    const b = await bench({ faces: [miniExamFace], kinds: [miniExamJob] });
    b.page.job = async () => { const a = examDraft(draftRev); return { view: a.view, example: false, answer: a }; };
    b.page.press = async (p) => {
      if (p.do === "mark_paper" && p.student === VEGA) await gate1;
      if (p.do === "mark_paper" && p.student === MIRA) await gate2;
      rev = p.do === "mark_paper" ? (p.student === VEGA ? "r2" : "r3") : rev;
      return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [EXAM_OBJ]: rev } };
    };

    const t = await b.tool(EXAM, { paper: EXAM, day: TODAY });
    t.job.give(markExam(VEGA, "r1", [1]), undefined, undefined, undefined, undefined, { moment: true });
    t.job.give(markExam(MIRA, "r1", [2]), undefined, undefined, undefined, undefined, { moment: true });

    // Both VEGA and MIRA are held -> approval MUST wait.
    expect(t.job.heldForApproval(EXAM_OBJ)).not.toBe("");
    const approval = { do: "request_effect", kind: "print", subject: EXAM, thing: EXAM, papers: [EXAM], day: TODAY, recipient: "desk", digest: "0".repeat(64), base: "", content: {}, sheets_total: 1, pages_shown: 1, saw: { [EXAM_OBJ]: "r1" } };
    expect(t.job.give(approval)).toBe("");

    // Let VEGA finish and reread while MIRA is still in flight on gate2.
    releaseFirst();
    draftRev = "r2";
    await until(() => t.job.held(EXAM_OBJ, "mark_paper", VEGA) === "");
    // MIRA is still on EXAM_OBJ -> approval MUST still wait!
    expect(t.job.heldForApproval(EXAM_OBJ)).not.toBe("");
    expect(t.job.give(approval)).toBe("");

    // Let MIRA finish and reread.
    releaseSecond();
    draftRev = "r3";
    await until(() => t.job.heldForApproval(EXAM_OBJ) === "");
    expect(t.job.give(approval)).not.toBe("");
    b.desk.close();
  } finally {
    clock.restore();
  }
});

// ---- Point 5 ----
test("Point 5: contract/job/kinds/marks.ts is unbuilt (no is_correction); store markAnswers treats changing a graded answer while another is ungraded as a correction", () => {
  // On branch gang-a/hw commit c1e91f41, contract/job/kinds/marks.ts is still an unbuilt stub.
  expect(marksKind.id).toBe("marks");
  expect("is_correction" in marksKind).toBe(false);

  // Verify the store rule itself (contract/store/marks.ts `markAnswers`):
  const s = memoryStore();
  let seq = 0;
  const send = (p: Record<string, unknown>, sees: readonly string[] = []) => {
    const saw = Object.fromEntries(sees.map((id) => [id, s.get(id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1))?.revision ?? ""]));
    const parsed = pressSchema.parse({ tap: `tap-m5-${++seq}`, at: "2027-01-11T09:30:00Z", device: "pc", saw, ...p });
    const ctx = { teacher: TEACHER, now: "2027-01-11T09:30:00Z", find: (t: string, k: string) => s.get(t, k), ...NOTHING_READ, ask: (fn: string, args: Readonly<Record<string, unknown>>) => s.fn(fn, args), ruleOf: (k: string) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null };
    const made = fromPress(parsed, ctx);
    if (!made.ok) return { is: "refused" as const, code: made.code };
    return answerTo(parsed.tap, s.batch(made.batch, "2027-01-11T09:30:00Z"), ++seq);
  };
  // Seed a sitting with two written answers: a1 graded (right), a2 ungraded (unread).
  const sit = "sit-hw7-m5";
  const a1 = "ai-hw7-1";
  const a2 = "ai-hw7-2";
  const seed = s.batch({
    request_id: "seed-hw7-m5",
    actions: [
      { request_id: "1", action_type: "record_sitting", parameters: { this: ref("sitting", sit), student: ref("student", VEGA), label: "T", kind: "exam", source: "paper", date_state: "known", taken_on: TODAY, read_at: SEED_TIME, try_state: "first", items_total: 2, items_wrong: 0, grading: "ungraded", teacher: ref("teacher", TEACHER), device: "pc", tapped_at: SEED_TIME } },
      { request_id: "2", action_type: "record_answer", parameters: { this: ref("attempt_item", a1), student: ref("student", VEGA), sitting: ref("sitting", sit), number: 1, label: "1", result: "right", try_state: "first", help: "alone", grading: "graded", opened_on: TODAY } },
      { request_id: "3", action_type: "record_answer", parameters: { this: ref("attempt_item", a2), student: ref("student", VEGA), sitting: ref("sitting", sit), number: 2, label: "2", result: "unread", try_state: "first", help: "alone", grading: "ungraded", opened_on: TODAY } },
    ],
  }, SEED_TIME);
  expect(seed, JSON.stringify(seed)).toMatchObject({ ok: true });
  // Make a2 explicitly ungraded if mark_new_answer set graded.
  const a2Obj = s.get("attempt_item", a2)!;
  expect(a2Obj.props["result"]).toBe("unread");

  // Only filling in the unread answer a2 (leaving graded a1 unchanged) is NOT a correction.
  const onlyFill = send(
    { do: "mark_answers", sitting: sit, answers: [{ attempt_item: a1, result: "right" }, { attempt_item: a2, result: "wrong" }], correction: "typo" },
    [`sitting:${sit}`, `attempt_item:${a1}`, `attempt_item:${a2}`],
  );
  expect(onlyFill).toMatchObject({ is: "refused", code: "correction_of_nothing" });

  // Changing graded a1 while a2 is still unread IS a correction.
  const changeGraded = send(
    { do: "mark_answers", sitting: sit, answers: [{ attempt_item: a1, result: "wrong" }, { attempt_item: a2, result: "wrong" }], correction: "typo" },
    [`sitting:${sit}`, `attempt_item:${a1}`, `attempt_item:${a2}`],
  );
  expect(changeGraded.is).toBe("kept");
  expect(s.get("attempt_item", a1)?.props["result"]).toBe("wrong");
  expect(s.get("attempt_item", a2)?.props["result"]).toBe("wrong");
});

// ---- Point 6 ----
test("Point 6: homework-check standing missing lines stay visible on All done and are restored after cancel/takeBack from resetFromNotDone", async () => {
  // 1. Standing check with unmatched missing lines: pressing All done keeps unmatched standing lines visible.
  {
    const s = makeHwService("h-hw7-p6a", { grade: "2", notDone: ["Old line A", "Old line B"], donePercent: 33 });
    const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
    b.page.job = async (_k, ask) => { const raw = await s.jobs.view("homework_check", { input: ask!.input, edits: ask!.edits, size: ask!.size }, TEACHER); return { view: raw!.view, example: false, answer: raw! }; };
    const t = await b.tool(VEGA, { student: VEGA, homework: "h-hw7-p6a", day: TODAY });
    expect(t.says()).toContain("Old line A");
    expect(t.says()).toContain("Old line B");
    expect(t.press("grade:4")).toBe("");
    expect(t.says()).toContain("Old line A");
    expect(t.says()).toContain("Old line B");
    b.desk.close();
  }

  // 2. Standing Not done with all lines missing: pressing A then cancelling or taking back restores all torn lines and 0 %.
  {
    const s = makeHwService("h-hw7-p6b", { grade: "0", donePercent: 0 });
    const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
    b.page.job = async (_k, ask) => { const raw = await s.jobs.view("homework_check", { input: ask!.input, edits: ask!.edits, size: ask!.size }, TEACHER); return { view: raw!.view, example: false, answer: raw! }; };
    const t = await b.tool(VEGA, { student: VEGA, homework: "h-hw7-p6b", day: TODAY });
    const tabsNow = () => t.drawn().filter((n) => /^tab:\d+$/.test(String(n.props["data-press"])));
    expect(tabsNow().map((n) => n.props["aria-pressed"])).toEqual(["true", "true", "true"]);
    expect(t.press("grade:4")).toBe("");
    expect(tabsNow().map((n) => n.props["aria-pressed"])).toEqual(["false", "false", "false"]);
    expect(t.press("why:cancel")).toBe("");
    expect(tabsNow().map((n) => n.props["aria-pressed"])).toEqual(["true", "true", "true"]);
    expect(t.says()).toContain("Tabs done: 0 %");

    // Also through give reason -> takeBack() in the 6 s moment.
    expect(t.press("grade:4")).toBe("");
    expect(t.press("why:changed_mind")).toBe("");
    expect(t.job.takeBack()).toBe(true);
    expect(tabsNow().map((n) => n.props["aria-pressed"])).toEqual(["true", "true", "true"]);
    expect(t.says()).toContain("Tabs done: 0 %");
    b.desk.close();
  }
});

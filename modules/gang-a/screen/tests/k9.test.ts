/**
 * Order K9a screen tests: points 1, 2, 3, 5, 7, 11, 12.
 */
import { afterAll, expect, test } from "bun:test";
import { z } from "zod";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { HOMEWORK, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { NOTHING_READ } from "../../contract/invented/play.ts";
import { job as makeJob, type Fixture } from "../../contract/job/kind.ts";
import homeworkKind from "../../contract/job/kinds/homework-check.ts";
import { objectOf, show } from "../../contract/job/parts.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { effectKey, storeRef as ref } from "../../contract/keys.ts";
import type { Board, EffectLine, JobAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { partsOf, rulesToRegister, shareDone } from "../../contract/rules/propose.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import { fromPress } from "../../contract/store/from-press.ts";
import type { JobKindId } from "../../contract/vocabulary.ts";
import { Jobs, nobodyAnswers } from "../../service/jobs.ts";
import type { Store } from "../../service/store.ts";
import { exampleOf } from "../faces.ts";
import { waitingFor, type Face } from "../frame.ts";
import { inventedBoard } from "../invented/make.ts";
import alimtalkFace from "../jobs/alimtalk.ts";
import homeworkFace from "../jobs/homework-check.ts";
import studyReportFace from "../jobs/study-report.ts";
import examPaperFace from "../jobs/exam-paper.ts";
import { standOf } from "../stand.ts";
import { InventedClass } from "../transport/invented.ts";
import { InventedJobs } from "../transport/invented-jobs.ts";
import { bench, until, wait } from "./jobs/open.ts";

afterAll(sweep);

const VEGA = PUPILS.vega.key;
const MULTI_TEXT = "- 2027-01-11까지\nPrime factors, step 1, 3문항\nCommon divisors, step 1, 2문항\nCommon divisors, step 1, 2문항";

const miniInput = z.object({ student: z.string(), day: z.string() });
const miniFacts = z.object({ note: objectOf({ text: z.string() }).optional() });
const miniEdits = z.object({ text: z.string().optional() });
const miniFx: Fixture<z.infer<typeof miniInput>, z.infer<typeof miniFacts>, z.infer<typeof miniEdits>> = {
  input: { student: VEGA, day: TODAY }, facts: {}, edits: {}, stops: [], ends: "confirmed",
};
const miniTextJob = makeJob({
  id: "mini_k9_text" as JobKindId, input: miniInput, facts: miniFacts, edits: miniEdits,
  reads: () => [],
  derive: (i, _f, e) => ({
    subject: i.student, student: i.student, thing: "", day: i.day, recipient: "lms:record",
    base: "", decisions: [], sittings: [], content: { text: e.text ?? "one" }, stops: [],
  }),
  effects: ["daily_record"] as never,
  view: (_d, size) => show(size, "daily_record", [
    { is: "text", word: "progress", text: "p0" },
    { is: "text", word: "homework", text: "p1" },
    { is: "text", word: "lessonMemo", text: "p2" },
    { is: "text", word: "attendance", text: "p3" },
  ], [{ word: "save", does: "approve_text" }]),
  press: (i, d) => ({
    do: "approve_text", kind: "daily_record", subject: i.student, student: i.student, day: i.day,
    recipient: "lms:record", content: d.content, base: "", decisions: [], sittings: [], sees: [],
  }),
  fixtures: { ok: miniFx, refused: { ...miniFx, ends: "refused" }, drift: { ...miniFx, ends: "refused" }, unverified: { ...miniFx, ends: "uncertain" } },
});
const miniTextFace: Face = {
  kind: "mini_k9_text",
  effects: ["daily_record"],
  saves: true,
  waits: () => false,
  input: (p, _r, day) => (p ? { student: p.key, day } : null),
};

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
    if (!m.ok) throw new Error(m.code);
    store.batch(m.batch, "2027-01-11T09:20:00Z");
  }
  const wrapped: Store = {
    get: (t, k) => Promise.resolve(store.get(t, k)), fn: (name, args) => Promise.resolve(store.fn(name, args)), was: (t, k, r) => Promise.resolve(store.was(t, k, r)),
    any: (t) => Promise.resolve(store.keys(t).length > 0), naming: () => Promise.resolve([]), batch: (b) => Promise.resolve(store.batch(b, "2027-01-11T09:30:00Z")), applied: () => Promise.resolve(false), lastSeq: () => Promise.resolve(0),
  };
  const jobs = new Jobs({ store: wrapped, ops: nobodyAnswers, now: () => Date.parse("2027-01-11T09:30:00Z"), dir: scratch(`k9-hw-${id}`) });
  return { store, jobs };
}

// ---- Point 1: seen means seen ----
test("K9.1 seen means seen: jump to end does not see middle; 300ms dwell; fits whole at once; changed draft keeps unchanged blocks", async () => {
  const b = await bench({ faces: [miniTextFace], kinds: [miniTextJob] });
  let clockMs = 1000;
  Object.defineProperty(b.desk, "clock", { value: () => clockMs, configurable: true });
  const makeDraft = (texts: string[]): JobAnswer => ({
    job: "mini_k9_text",
    view: { title: "daily_record", pages: [{ blocks: texts.map((text, i) => ({ is: "text" as const, word: `w${i}`, text })) }], presses: [{ word: "save", does: "approve_text" }] },
    digest: "1".repeat(64), base: "", content: {}, recipient: "lms:record", press: { do: "approve_text", kind: "daily_record" }, saw: {},
  });
  let draft = makeDraft(["a", "b", "c"]);
  b.page.job = async () => ({ view: draft.view, example: false, answer: draft });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });

  // Jump straight to last block: middle is NOT seen.
  t.job.saw([2]);
  expect(t.job.seenWhole).toBe(false);

  // Flick through 0 and 1 for only 100ms each: neither counts as seen.
  clockMs = 1100; t.job.saw([0]);
  clockMs = 1200; t.job.saw([1]);
  clockMs = 1300; t.job.saw([2]);
  expect(t.job.seenWhole).toBe(false);

  // Dwell >= 300ms on block 0, then block 1 (any order), then stand on block 2 now.
  clockMs = 2000; t.job.saw([1]);
  clockMs = 2300; t.job.saw([0]); // 1 dwelled 300ms -> confirmed
  clockMs = 2600; t.job.saw([2]); // 0 dwelled 300ms -> confirmed; 2 in sight now!
  expect(t.job.seenWhole).toBe(true);

  // Changed draft keeps unchanged blocks (a, c) and only requires re-seeing changed block (b2).
  draft = makeDraft(["a", "b2", "c"]);
  await t.job.ask();
  expect(t.job.seenWhole).toBe(false);
  clockMs = 3000; t.job.saw([1]);
  expect(t.job.seenWhole).toBe(true);

  // Draft that fits the window whole is seen at once (no 300ms wait).
  draft = makeDraft(["x", "y"]);
  await t.job.ask();
  expect(t.job.seenWhole).toBe(false);
  t.job.saw([0, 1]);
  expect(t.job.seenWhole).toBe(true);

  b.desk.close();
});

// ---- Point 2: unmatched stored missing lines stay missing ----
test("K9.2 unmatched stored missing lines show as torn under the others, count in share, go out in not_done until laid whole", async () => {
  const s = makeHwService("h-k9-p2", { grade: "2", notDone: ["Old line A", "Old line B"], donePercent: 33 });
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
  b.page.job = async (_k, ask) => { const raw = await s.jobs.view("homework_check", { input: ask!.input, edits: ask!.edits, size: ask!.size }, TEACHER); return { view: raw!.view, example: false, answer: raw! }; };
  const t = await b.tool(VEGA, { student: VEGA, homework: "h-k9-p2", day: TODAY });

  // Unmatched lines are rendered as torn buttons under current tabs.
  const buttons = t.drawn().filter((n) => /^(tab|unmatched):\d+$/.test(String(n.props["data-press"])));
  expect(buttons.map((n) => n.props["data-press"])).toEqual(["tab:0", "tab:1", "tab:2", "unmatched:0", "unmatched:1"]);
  expect(buttons.slice(3).map((n) => n.props["aria-pressed"])).toEqual(["true", "true"]);

  // Pressing A without laying them whole keeps both missing (3/5 = 60%, all_done: false).
  expect(t.press("grade:4")).toBe("");
  expect(t.says()).toContain("Old line A");
  expect(t.says()).toContain("Old line B");
  expect(t.press("why:new_fact")).toBe("");
  b.desk.flushMoments();
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({
    do: "check_homework",
    homework: "h-k9-p2",
    all_done: false,
    not_done: ["Old line A", "Old line B"],
    done_percent: shareDone(5, 2),
    grade: "4",
  });

  // Lay Old line A whole, then stamp A again -> only Old line B stays missing (4/5 = 80%).
  await until(() => t.job.held("homework:h-k9-p2") === "" && t.job.ready);
  expect(t.press("unmatched:0")).toBe("");
  expect(t.press("grade:4")).toBe("");
  expect(t.press("why:changed_mind")).toBe("");
  b.desk.flushMoments();
  await until(() => b.sent.length === 2);
  expect(b.sent[1]).toMatchObject({
    do: "check_homework",
    all_done: false,
    not_done: ["Old line B"],
    done_percent: shareDone(5, 1),
    grade: "4",
  });
  b.desk.close();
});

// ---- Point 3: closed confirmed record stays saved until draft differs ----
test("K9.3 closing a confirmed approve_text line keeps Save dark until the draft digest differs", async () => {
  const b = await bench({ faces: [miniTextFace], kinds: [miniTextJob] });
  let digest = "a".repeat(64);
  b.page.job = async () => {
    const a: JobAnswer = {
      job: "mini_k9_text",
      view: { title: "daily_record", pages: [{ blocks: [{ is: "text", word: "progress", text: digest === "a".repeat(64) ? "same" : "changed" }] }], presses: [{ word: "save", does: "approve_text" }] },
      digest, base: "", content: { text: digest === "a".repeat(64) ? "same" : "changed" }, recipient: "lms:record",
      press: { do: "approve_text", kind: "daily_record", subject: VEGA, student: VEGA, day: TODAY, recipient: "lms:record", content: { text: digest === "a".repeat(64) ? "same" : "changed" }, base: "", digest, decisions: [], sittings: [], pages_shown: 1 },
      saw: {},
    };
    return { view: a.view, example: false, answer: a };
  };
  b.page.jobs.open("daily_record");
  b.page.jobs.open("daily_record");
  await wait(10);
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  t.job.saw([0]);
  expect(t.press("does:save")).toBe("");
  await until(() => t.job.line !== undefined);
  b.page.jobs.step(t.job.line!.effect, { state: "confirmed" });
  await until(() => t.stand().is === "confirmed");

  // Close the confirmed line; draft still has the same digest -> stays confirmed/saved and key stays dark!
  expect(t.press("stand:close")).toBe("");
  await wait(30);
  expect(t.stand().is).toBe("confirmed");
  expect(t.off("save")).toBeDefined();

  // Change draft digest -> key lights up again!
  digest = "b".repeat(64);
  await t.job.ask();
  t.job.saw([0]);
  expect(t.stand().is).toBe("idle");
  expect(t.off("does:save")).toBeUndefined();
  b.desk.close();
});

// ---- Point 5: invented-jobs his_word uses same NUMBER_SEEN rule as real store ----
test("K9.5 invented-jobs his_word matches contract store NUMBER_SEEN rule", () => {
  const inv = new InventedJobs([miniTextJob], {
    event: () => {}, rows: () => {}, revision: () => "r1", day: TODAY, now: () => "2027-01-11T09:30:00Z",
  });
  const baseLine = (effect: string, kind: EffectLine["kind"]): EffectLine => ({
    effect, kind, job: "daily_record", subject: VEGA, thing: "t", day: TODAY, state: "uncertain", code: "", cancel_s: 0, ahead: 0, ask: "happened", sheets_total: 0, stop_printer_first: false, printer: "",
  });
  const ask = (effect: string, more: object = {}) =>
    inv.answer(pressSchema.parse({ do: "his_word", tap: `tap-k9-${effect}`, at: "2027-01-11T09:30:00Z", device: "pc", saw: {}, effect, happened: true, ...more }));

  // daily_record requires NO number.
  inv.lines.set("e-rec", baseLine("e-rec", "daily_record"));
  expect(ask("e-rec")).toMatchObject({ is: "kept" });

  // exam_paper requires a number and does NOT accept no_number.
  inv.lines.set("e-ex", baseLine("e-ex", "exam_paper"));
  expect(ask("e-ex")).toMatchObject({ is: "refused", code: "number_missing" });
  expect(ask("e-ex", { no_number: true })).toMatchObject({ is: "refused", code: "number_missing" });
  expect(ask("e-ex", { number: "940000000001" })).toMatchObject({ is: "kept" });

  // clinic requires a number OR no_number: true.
  inv.lines.set("e-cl", baseLine("e-cl", "clinic"));
  expect(ask("e-cl")).toMatchObject({ is: "refused", code: "number_missing" });
  expect(ask("e-cl", { no_number: true })).toMatchObject({ is: "kept" });
});

// ---- Point 7: OpenJob.whenReady(fn) ----
test("K9.7 OpenJob.whenReady fires once when draft for current edits arrives and drops on edit change or close", async () => {
  const b = await bench({ faces: [miniTextFace], kinds: [miniTextJob] });
  let release!: () => void;
  let gate = new Promise<void>((r) => { release = r; });
  let calls = 0;
  b.page.job = async (_k, ask) => {
    await gate;
    const text = String(ask?.edits["text"] ?? "init");
    const a: JobAnswer = {
      job: "mini_k9_text",
      view: { title: "daily_record", pages: [{ blocks: [{ is: "text", word: "w", text }] }], presses: [] },
      digest: "0".repeat(64), base: "", content: {}, recipient: "lms:record", saw: {},
    };
    return { view: a.view, example: false, answer: a };
  };
  void b.desk.openJob("mini_k9_text", VEGA, { student: VEGA, day: TODAY });
  const job = (b.desk.sheet as { is: "job"; job: import("../job.ts").OpenJob }).job;

  // Wait for draft; fires once.
  job.whenReady(() => { calls++; });
  expect(calls).toBe(0);
  release();
  await until(() => job.ready);
  expect(calls).toBe(1);

  // Already ready: fires once immediately.
  job.whenReady(() => { calls++; });
  expect(calls).toBe(2);

  // Dropped when edits change before draft arrives.
  gate = new Promise<void>((r) => { release = r; });
  let staleCalls = 0;
  job.set({ text: "first" });
  job.whenReady(() => { staleCalls++; });
  job.set({ text: "second" });
  release();
  await until(() => job.ready);
  expect(staleCalls).toBe(0);

  // Dropped when tool closes before draft arrives.
  gate = new Promise<void>((r) => { release = r; });
  let closedCalls = 0;
  job.set({ text: "third" });
  job.whenReady(() => { closedCalls++; });
  job.closed();
  release();
  await wait(30);
  expect(closedCalls).toBe(0);

  b.desk.close();
});

// ---- Point 11: alimtalk_already_sent stands calm and done ----
test("K9.11 alimtalk_already_sent stands calm and done (Sent already / 이미 보냈습니다) in standOf", async () => {
  const b = await bench({ faces: [alimtalkFace] });
  const t = await b.tool(VEGA, { student: VEGA, day: TODAY });
  const effect = effectKey("t-k9-alim");
  b.desk.hear({
    is: "effect", seq: 10,
    line: {
      effect, kind: "alimtalk", job: "alimtalk", subject: VEGA, thing: "", day: TODAY,
      state: "refused", code: "alimtalk_already_sent", cancel_s: 0, ahead: 0, ask: "nothing",
      sheets_total: 0, stop_printer_first: false, printer: "",
    },
  });
  Object.defineProperty(t.job, "line", { get: () => b.desk.effects.get(effect), configurable: true });

  const en = standOf(t.job);
  expect(en).toMatchObject({ is: "confirmed", at: 5, ball: "done", says: "Sent already" });
  b.desk.settings.language = "ko";
  const ko = standOf(t.job);
  expect(ko).toMatchObject({ is: "confirmed", at: 5, ball: "done", says: "이미 보냈습니다" });
  b.desk.close();
});

// ---- Point 12: waitingFor reads board.unfinished and class open effects once ----
test("K9.12 waitingFor surfaces board.unfinished (yesterday's report/message) and open class exam effects once", async () => {
  const page = new InventedClass(inventedBoard(), exampleOf);
  page.jobs.beside.unfinished = [
    { what: "report", object: `${VEGA}|2027-01-10`, student: VEGA, day: "2027-01-10" },
    { what: "message", object: `${VEGA}|2027-01-10`, student: VEGA, day: "2027-01-10" },
    { what: "report", object: `ghost|2027-01-09`, student: "ghost", day: "2027-01-09" },
  ];
  page.jobs.beside.effects = [
    {
      effect: "e-class-exam-1", kind: "exam_paper", job: "exam_paper", subject: "class:M1", thing: "ex-1", day: TODAY,
      state: "queued", code: "", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: 0, stop_printer_first: false, printer: "",
    },
  ];
  const b = await bench({ faces: [studyReportFace, alimtalkFace, examPaperFace], page });
  const vega = b.desk.pupils().find((p) => p.key === VEGA)!;

  const rep = waitingFor(b.desk, studyReportFace, vega);
  expect(rep.map((r) => r.day)).toContain("2027-01-10");
  expect(rep.filter((r) => r.day === "2027-01-10")).toHaveLength(1);

  const msg = waitingFor(b.desk, alimtalkFace, vega);
  expect(msg.map((r) => r.day)).toContain("2027-01-10");
  expect(msg.filter((r) => r.day === "2027-01-10")).toHaveLength(1);

  // Deduplicated when an effect row already exists for the same pupil/kind/day.
  b.desk.hear({
    is: "effect", seq: 20,
    line: {
      effect: "e-rep-yday", kind: "study_report", job: "study_report", subject: VEGA, thing: "", day: "2027-01-10",
      state: "refused", code: "read_failed", cancel_s: 0, ahead: 0, ask: "nothing", sheets_total: 0, stop_printer_first: false, printer: "",
    },
  });
  expect(waitingFor(b.desk, studyReportFace, vega).filter((r) => r.day === "2027-01-10")).toHaveLength(1);
  // Class bench sees open exam effect from board.effects, once.
  const exams = waitingFor(b.desk, examPaperFace, null);
  expect(exams.filter((r) => r.about === "ex-1")).toHaveLength(1);

  b.desk.close();
});

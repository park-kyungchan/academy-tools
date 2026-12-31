/**
 * Order homework-5 tests (Points 1–11, 13).
 * Point 5 is tested in service/tests/boards-race.test.ts; Point 7 in screen/tests/order-hw4.test.ts.
 */
import { afterAll, expect, test } from "bun:test";
import { z } from "zod";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { HOMEWORK, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { NOTHING_READ } from "../../contract/invented/play.ts";
import { job as makeJob, type Fixture } from "../../contract/job/kind.ts";
import homeworkKind from "../../contract/job/kinds/homework-check.ts";
import { objectOf, show } from "../../contract/job/parts.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { leftKey, recordKey, storeRef as ref } from "../../contract/keys.ts";
import type { Board, JobAnswer, PressAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../contract/messages/press.ts";
import { partsOf, rulesToRegister, shareDone } from "../../contract/rules/propose.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import { answerTo, fromPress, whatStandsThere } from "../../contract/store/from-press.ts";
import type { JobKindId } from "../../contract/vocabulary.ts";
import { Jobs, nobodyAnswers } from "../../service/jobs.ts";
import type { Store } from "../../service/store.ts";
import { exampleOf, FACES } from "../faces.ts";
import type { Face } from "../frame.ts";
import { inventedBoard } from "../invented/make.ts";
import starFace from "../invented/star-map/face.ts";
import { starMap } from "../invented/star-map/kind.ts";
import homeworkFace from "../jobs/homework-check.ts";
import { MOMENT_MS } from "../outbox.ts";
import { InventedClass } from "../transport/invented.ts";
import { bringWords } from "../words.ts";
import { bench, until, wait } from "./jobs/open.ts";

afterAll(sweep);

const VEGA = PUPILS.vega.key, MIRA = PUPILS.mira.key;
const OBJ_A = `homework:${HOMEWORK.vega}`, OBJ_B = `homework:${HOMEWORK.altair}`;
const MULTI_TEXT = "- 2027-01-11까지\nPrime factors, step 1, 3문항\nCommon divisors, step 1, 2문항\nCommon divisors, step 1, 2문항";

const hwInput = z.object({ student: z.string(), homework: z.string(), day: z.string() });
const hwFacts = z.object({ homework: objectOf({ state: z.string() }) });
const hwEdits = z.object({ note: z.string().optional() });
const fx: Fixture<z.infer<typeof hwInput>, z.infer<typeof hwFacts>, z.infer<typeof hwEdits>> = {
  input: { student: VEGA, homework: HOMEWORK.vega, day: TODAY },
  facts: { homework: { key: HOMEWORK.vega, revision: "r1", props: { state: "given" } } },
  edits: {}, stops: [], ends: "kept",
};
const miniJob = makeJob({
  id: "mini_hw5" as JobKindId, input: hwInput, facts: hwFacts, edits: hwEdits,
  reads: () => [],
  derive: (i) => ({ subject: i.student, student: i.student, thing: i.homework, day: i.day, recipient: "", base: "", decisions: [], sittings: [], content: {}, stops: [] }),
  effects: [],
  view: (_d, size) => show(size, "homework_check", [{ is: "text", word: "homework", text: "mini" }], []),
  press: (i) => ({ do: "check_homework", homework: i.homework, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, sees: [`homework:${i.homework}`] }),
  fixtures: { ok: fx, refused: { ...fx, ends: "stopped" }, drift: { ...fx, ends: "question" }, unverified: { ...fx, ends: "not_kept" } },
});
const miniFace: Face = {
  kind: "mini_hw5",
  waits: (r, day) => r.part === "homework" && r.state === "given" && (!r.day || r.day <= day),
  input: (p, row, day) => (p && row && (!row.day || row.day <= day) ? { student: p.key, homework: row.key, day } : null),
};
const draft = (obj: string, rev: string, state = "given"): JobAnswer => ({
  job: "mini_hw5",
  view: { title: "homework_check", pages: [{ blocks: [{ is: "text", word: "homework", text: `${state}:${rev}` }] }], presses: [] },
  digest: "0".repeat(64), base: "", content: { state }, recipient: "", saw: { [obj]: rev },
});
const pressHw = (hw: string, rev: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  do: "check_homework", homework: hw, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [`homework:${hw}`]: rev }, ...more,
});

function makeHwService(id: string) {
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
  const lines = partsOf(MULTI_TEXT).parts.map((p) => p.text);
  const seed = pressSchema.parse({ tap: `tap-nd-${id}-${++seq}`, at: "2027-01-11T09:20:00Z", device: "pc", saw: { [`homework:${id}`]: store.get("homework", id)!.revision }, do: "check_homework", homework: id, all_done: false, not_done: lines, done_percent: 0, grade: "0", blind: false });
  const m = fromPress(seed, ctx);
  if (m.ok) store.batch(m.batch, "2027-01-11T09:20:00Z");
  const wrapped: Store = {
    get: (t, k) => Promise.resolve(store.get(t, k)), fn: (name, args) => Promise.resolve(store.fn(name, args)), was: (t, k, r) => Promise.resolve(store.was(t, k, r)),
    any: (t) => Promise.resolve(store.keys(t).length > 0), naming: () => Promise.resolve([]), batch: (b) => Promise.resolve(store.batch(b, "2027-01-11T09:30:00Z")), applied: () => Promise.resolve(false), lastSeq: () => Promise.resolve(0),
  };
  const jobs = new Jobs({ store: wrapped, ops: nobodyAnswers, now: () => Date.parse("2027-01-11T09:30:00Z"), dir: scratch(`hw5-${id}`) });
  return { store, jobs, ctx, lines, nextSeq: () => ++seq };
}

test("Point 1: after changing Not done to A once, pressing B+ and tearing a line shows B+ in the slip (no stale pending_grade)", async () => {
  const s = makeHwService("h-pt1");
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
  b.page.job = async (_k, ask) => { const raw = await s.jobs.view("homework_check", { input: ask!.input, edits: ask!.edits, size: ask!.size }, TEACHER); return { view: raw!.view, example: false, answer: raw! }; };
  b.page.answer = (p) => {
    b.sent.push(pressSchema.parse(p));
    const made = fromPress(p, s.ctx);
    if (!made.ok) return { is: "refused", tap: p.tap, code: made.code };
    const res = s.store.batch(made.batch, "2027-01-11T09:30:00Z");
    return answerTo(p.tap, res, s.nextSeq());
  };
  const t = await b.tool(VEGA, { student: VEGA, homework: "h-pt1", day: TODAY });
  // First: change Not done -> A and cancel.
  expect(t.press("grade:4")).toBe("");
  expect(t.press("why:cancel")).toBe("");
  expect(t.job.typed.has("pending_grade")).toBe(false);
  // Second: press B+ and tear tab 1 while slip is open.
  expect(t.press("grade:3")).toBe("");
  expect(t.press("tab:1")).toBe("");
  expect(b.desk.why?.now).toBe("B+");
  expect(t.says()).toContain(`B+, ${shareDone(3, 1)} %`);
  expect(t.says()).not.toContain(`A, ${shareDone(3, 1)} %`);
  b.desk.close();
});

test("Point 2: pressing A on Not done then Never mind / close / another pupil restores torn lines and 0 %", async () => {
  for (const dismiss of ["cancel", "close", "pupil"] as const) {
    const s = makeHwService(`h-pt2-${dismiss}`);
    const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
    b.page.job = async (_k, ask) => { const raw = await s.jobs.view("homework_check", { input: ask!.input, edits: ask!.edits, size: ask!.size }, TEACHER); return { view: raw!.view, example: false, answer: raw! }; };
    const t = await b.tool(VEGA, { student: VEGA, homework: `h-pt2-${dismiss}`, day: TODAY });
    const tabsNow = () => t.drawn().filter((n) => /^tab:\d+$/.test(String(n.props["data-press"])));
    expect(tabsNow().map((n) => n.props["aria-pressed"])).toEqual(["true", "true", "true"]);
    expect(t.says()).toContain("Tabs done: 0 %");
    expect(t.press("grade:4")).toBe("");
    expect(tabsNow().map((n) => n.props["aria-pressed"])).toEqual(["false", "false", "false"]);
    expect(t.says()).toContain("Tabs done: 100 %");
    if (dismiss === "cancel") expect(t.press("why:cancel")).toBe("");
    else if (dismiss === "close") b.desk.show(null);
    else b.desk.goPupil(MIRA);
    expect(t.job.edits["torn"]).toBeUndefined();
    expect(tabsNow().map((n) => n.props["aria-pressed"])).toEqual(["true", "true", "true"]);
    expect(t.says()).toContain("Tabs done: 0 %");
    b.desk.close();
  }
});

test("Point 3: while a required correction slip is open, a second correction on another object is refused with Say why first", async () => {
  const device = madeUpDevice();
  const b = await bench({ faces: [miniFace], kinds: [miniJob], device });
  b.page.job = async () => { const a = draft(OBJ_A, "r2", "checked"); return { view: a.view, example: false, answer: a }; };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  expect(t.job.give(pressHw(HOMEWORK.vega, "r2"), { is: "correction", was: "checked", now: "hw_grade_4" })).not.toBe("");
  expect(b.desk.why?.required).toBe(true);
  // Second correction on another object must be refused, NOT queued or sent.
  const tap2 = t.job.give(pressHw(HOMEWORK.altair, "r2"), { is: "correction", was: "checked", now: "hw_grade_3" });
  expect(tap2).toBe("");
  expect(b.desk.line).not.toBeNull();
  expect(b.desk.word(b.desk.line!.word)).toBe("Say why first");
  b.desk.settings.language = "ko";
  expect(b.desk.word(b.desk.line!.word)).toBe("먼저 이유를 고르세요");
  b.desk.settings.language = "en";
  expect(b.desk.outbox.waiting).toHaveLength(1);
  expect(((await device.taps.all()) as { taps: Press[] }).taps).toHaveLength(0);
  // Also via desk.give directly.
  b.desk.give({ ...pressHw(HOMEWORK.altair, "r2"), tap: "t-direct-2", at: b.desk.now(), device: "pc" } as Press, { is: "correction", was: "checked", now: "hw_grade_2" });
  expect(b.desk.outbox.waiting).toHaveLength(1);
  expect(((await device.taps.all()) as { taps: Press[] }).taps).toHaveLength(0);
  expect(b.sent).toHaveLength(0);
  b.desk.close();
});

test("Point 4: reload while required slip is open shows The change was not kept: no reason given with tool name once; device stores only tool name", async () => {
  const device = madeUpDevice();
  const page = new InventedClass(inventedBoard(), exampleOf, undefined, [miniJob]);
  page.job = async () => { const a = draft(OBJ_A, "r2", "checked"); return { view: a.view, example: false, answer: a }; };
  const b1 = await bench({ faces: [miniFace], kinds: [miniJob], page, device });
  const t1 = await b1.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t1.job.give(pressHw(HOMEWORK.vega, "r2"), { is: "correction", was: "checked", now: "hw_grade_4" });
  await wait(20);
  // Press itself is NEVER stored in device.taps.
  expect(((await device.taps.all()) as { taps: Press[] }).taps).toHaveLength(0);
  // Page dies without closing or answering.
  b1.desk.close();

  // First reload: says once with tool name, sends nothing.
  const b2 = await bench({ faces: [miniFace], kinds: [miniJob], page, device });
  await wait(20);
  expect(b2.desk.line).not.toBeNull();
  const msg = b2.desk.word(b2.desk.line!.word, b2.desk.line!.fill);
  expect(msg).toContain("The change was not kept: no reason given");
  expect(msg).toContain(b2.desk.word("mini_hw5"));
  expect(b2.sent).toHaveLength(0);
  b2.desk.close();

  // Second reload: says nothing (shown only once).
  const b3 = await bench({ faces: [miniFace], kinds: [miniJob], page, device });
  await wait(20);
  expect(b3.desk.line).toBeNull();
  expect(b3.sent).toHaveLength(0);
  b3.desk.close();
});

test("Point 6: put-aside Not here and Leave out do not stand as kept and line says put aside", async () => {
  const b = await bench({ faces: [miniFace], kinds: [miniJob] });
  b.page.press = async (p): Promise<PressAnswer> => ({ is: "aside", tap: p.tap, code: "store_failure" });
  const vega = b.desk.pupils().find((p) => p.key === VEGA)!;
  expect(b.desk.absenceOf(VEGA)).toBeNull();
  b.desk.notHere(vega, "ill");
  await until(() => b.desk.outbox.count === 0);
  expect(b.desk.absenceOf(VEGA)).toBeNull();
  expect(b.desk.line).not.toBeNull();
  expect(b.desk.word(b.desk.line!.word)).toContain("could not take this press");

  b.desk.line = null;
  const lk = leftKey("homework", HOMEWORK.vega);
  void lk;
  expect(b.desk.isLeft("homework", HOMEWORK.vega)).toBe(false);
  b.desk.leave("homework", HOMEWORK.vega, VEGA, true);
  await until(() => b.desk.outbox.count === 0);
  expect(b.desk.isLeft("homework", HOMEWORK.vega)).toBe(false);
  expect(b.desk.line).not.toBeNull();
  expect(b.desk.word(b.desk.line!.word)).toContain("could not take this press");
  b.desk.close();
});

test("Point 8: offline write_record twice keeps both in order across reload; set_exam_slot 1 and 2 both kept with no question; approval waits", async () => {
  // 1. Offline write_record: type, rest, type on -> both kept on device and arrive in order after reload.
  const device = madeUpDevice();
  const page = new InventedClass(inventedBoard(), exampleOf, undefined, [miniJob]);
  const recObj = `lesson_record:${recordKey(VEGA, TODAY)}`;
  page.job = async () => { const a = draft(recObj, "r0"); return { view: a.view, example: false, answer: a }; };
  const arrived: Press[] = [];
  let rev = 0;
  page.press = async (p) => {
    arrived.push(p);
    rev++;
    return { is: "kept", tap: p.tap, again: false, seq: rev, revisions: { [recObj]: `r${rev}` } };
  };
  page.outbox = async (batch) => batch.map((p) => {
    arrived.push(p);
    rev++;
    return { is: "kept", tap: p.tap, again: false, seq: rev, revisions: { [recObj]: `r${rev}` } };
  });
  page.setLine({ away: true });
  const b1 = await bench({ faces: [miniFace], kinds: [miniJob], page, device });
  const t1 = await b1.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  const w1 = t1.job.give({ do: "write_record", student: VEGA, day: TODAY, text: { lesson_memo: "first" }, saw: { [recObj]: "r0" } });
  const w2 = t1.job.give({ do: "write_record", student: VEGA, day: TODAY, text: { lesson_memo: "first second" }, saw: { [recObj]: "r0" } });
  expect(w1).not.toBe("");
  expect(w2).not.toBe("");
  expect(t1.job.held(recObj)).toBe("");
  await wait(20);
  expect(((await device.taps.all()) as { taps: Press[] }).taps).toHaveLength(2);
  b1.desk.close();

  // Reload and come back online.
  page.setLine({ away: false });
  const b2 = await bench({ faces: [miniFace], kinds: [miniJob], page, device });
  await until(() => arrived.length === 2);
  expect(arrived.map((p) => p.tap)).toEqual([w1, w2]);
  b2.desk.close();

  // 2. set_exam_slot numbers 1 and 2 at once: both kept, no question; approval beside them waits.
  const paperObj = "paper:ex-1";
  const b3 = await bench({ faces: [miniFace], kinds: [miniJob] });
  b3.page.job = async () => { const a = draft(paperObj, "r0"); return { view: a.view, example: false, answer: a }; };
  let paperRev = "r0", nSlot = 0;
  let releaseFirst!: () => void;
  const gate = new Promise<void>((r) => { releaseFirst = r; });
  const slotAnswers: PressAnswer[] = [];
  b3.page.press = async (p) => {
    if (nSlot++ === 0) await gate;
    if (p.saw[paperObj] !== paperRev) {
      const q: PressAnswer = { is: "question", tap: p.tap, code: "changed_since", now: [{ object: paperObj, revision: paperRev, label: "", at: "2027-01-11T09:30:00Z", device: "pc" }], choices: ["keep_theirs", "take_mine", "look"] };
      slotAnswers.push(q);
      return q;
    }
    paperRev = `r${nSlot}`;
    const k: PressAnswer = { is: "kept", tap: p.tap, again: false, seq: nSlot, revisions: { [paperObj]: paperRev } };
    slotAnswers.push(k);
    return k;
  };
  b3.page.outbox = async (batch) => batch.map((p) => {
    const k: PressAnswer = { is: "kept", tap: p.tap, again: false, seq: ++nSlot, revisions: { [paperObj]: `r${nSlot}` } };
    paperRev = `r${nSlot}`;
    slotAnswers.push(k);
    return k;
  });
  const t3 = await b3.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  const s1 = t3.job.give({ do: "set_exam_slot", paper: "ex-1", number: 1, candidates: ["i1"], saw: { [paperObj]: "r0", "exam_slot:ex-1|1": "" } });
  const s2 = t3.job.give({ do: "set_exam_slot", paper: "ex-1", number: 2, candidates: ["i2"], saw: { [paperObj]: "r0", "exam_slot:ex-1|2": "" } });
  expect(s1).not.toBe("");
  expect(s2).not.toBe("");
  expect(t3.job.held(paperObj)).toBe("");
  // Approval on same object MUST wait while set_exam_slot presses are waiting / unread.
  const ap = t3.job.give({ do: "request_effect", kind: "print", subject: VEGA, thing: "ex-1", papers: ["ex-1"], day: TODAY, recipient: "desk", digest: "0".repeat(64), base: "", content: {}, sheets_total: 1, pages_shown: 1, saw: { [paperObj]: "r0" } });
  expect(ap).toBe("");
  releaseFirst();
  await until(() => slotAnswers.length === 2);
  expect(slotAnswers.map((a) => a.is)).toEqual(["kept", "kept"]);
  b3.desk.close();
});

test("Point 9: offline judgement B then A replaces B with A on device (same saw, no reason); perhaps-sent judgement stays held", async () => {
  // 1. Offline: B then A -> one press on device (A); line back -> A stored, no question, no reason.
  const device = madeUpDevice();
  const b1 = await bench({ faces: [miniFace], kinds: [miniJob], device });
  b1.page.job = async () => { const a = draft(OBJ_A, "r1"); return { view: a.view, example: false, answer: a }; };
  const sent: Press[] = [];
  b1.page.press = async (p) => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } }; };
  b1.page.setLine({ away: true });
  b1.desk.outbox.lost();
  const t1 = await b1.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  const tapB = t1.job.give(pressHw(HOMEWORK.vega, "r1", { grade: "2" }));
  expect(tapB).not.toBe("");
  const tapA = t1.job.give(pressHw(HOMEWORK.vega, "r1", { grade: "4" }), { is: "correction", was: "hw_grade_2", now: "hw_grade_4" });
  expect(tapA).not.toBe("");
  expect(tapA).not.toBe(tapB);
  await wait(20);
  const stored = ((await device.taps.all()) as { taps: Press[] }).taps;
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ do: "check_homework", grade: "4", saw: { [OBJ_A]: "r1" } });
  expect(b1.desk.why).toBeNull();
  // Line returns -> A stored once, no question.
  b1.page.setLine({ away: false });
  b1.desk.outbox.wake();
  await until(() => sent.length === 1);
  expect(sent[0]).toMatchObject({ do: "check_homework", grade: "4", saw: { [OBJ_A]: "r1" } });
  b1.desk.close();

  // 2. Perhaps sent: held with its word.
  const b2 = await bench({ faces: [miniFace], kinds: [miniJob] });
  b2.page.job = async () => { const a = draft(OBJ_A, "r1"); return { view: a.view, example: false, answer: a }; };
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  b2.page.press = async (p) => { await gate; return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } }; };
  const t2 = await b2.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  expect(t2.job.give(pressHw(HOMEWORK.vega, "r1", { grade: "2" }))).not.toBe("");
  await wait(10);
  expect(t2.job.give(pressHw(HOMEWORK.vega, "r1", { grade: "4" }))).toBe("");
  expect(t2.job.held(OBJ_A)).toBe("being_kept");
  release();
  b2.desk.close();
});

test("Point 10: after kept strip says Kept (never Being kept); draft answering reading > 10 s ends in not_read_again_yet", async () => {
  const clock = { ms: Date.parse("2027-01-11T09:30:00Z") };
  const b = await bench({ faces: [miniFace], kinds: [miniJob], clock });
  let mode: "given" | "reading" | "fresh" = "given";
  b.page.job = async () => {
    const a: JobAnswer = mode === "reading"
      ? { job: "mini_hw5", code: "reading", view: { title: "homework_check", pages: [], presses: [] }, digest: "0".repeat(64), base: "", content: {}, recipient: "", saw: {} }
      : draft(OBJ_A, mode === "fresh" ? "r2" : "r1", mode === "fresh" ? "checked" : "given");
    return { view: a.view, example: false, answer: a };
  };
  b.page.press = async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } });
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  mode = "reading";
  t.job.give(pressHw(HOMEWORK.vega, "r1"));
  await until(() => t.job.said?.how === "kept");
  // Strip says Kept, never Being kept.
  expect(t.says()).toContain("Kept");
  expect(t.says()).not.toContain("Being kept");
  b.desk.settings.language = "ko";
  expect(t.says()).toContain("저장됨");
  expect(t.says()).not.toContain("저장하는 중");
  b.desk.settings.language = "en";
  // Still under 10 s: stays held, not failed yet.
  clock.ms += 9_000;
  await t.job.ask();
  expect(t.job.heldWord()).toBe("kept");
  // Over 10 s: ends in not_read_again_yet with its Read again key.
  clock.ms += 2_000;
  await t.job.ask();
  expect(t.job.heldWord()).toBe("not_read_again_yet");
  expect(t.stand().keys.some((k) => k.id === "read_again")).toBe(true);
  // Fresh draft clears it.
  mode = "fresh";
  expect(t.press("stand:read_again")).toBe("");
  await until(() => t.job.held(OBJ_A) === "");
  b.desk.close();
});

test("Point 11: add-only press given twice with same content at 100 ms while waiting goes out once", async () => {
  const b = await bench({ faces: [miniFace], kinds: [miniJob] });
  const sent: Press[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  b.page.press = async (p) => { sent.push(p); await gate; return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: {} }; };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  const stuck = { do: "note_stuck", student: VEGA, concept: "Fractions", level: "nothing", on: TODAY, ask_on: "2027-01-13", saw: {} };
  t.job.give(stuck);
  await wait(100);
  t.job.give(stuck);
  release();
  await until(() => b.desk.outbox.count === 0);
  expect(sent).toHaveLength(1);
  b.desk.close();
});

test("Point 13: moment hold — takeBack at 5 s sends nothing; at 6 s goes once; 6 pupils in 10 s all sent in order; death at 3 s sends once on reopen", async () => {
  // 1. Taken back at 5 s: nothing left device; edits restored; strip says Marked, goes out in a moment.
  {
    const device = madeUpDevice();
    const sent: Press[] = [];
    const b = await bench({ faces: [miniFace], kinds: [miniJob], device });
    b.page.job = async () => { const a = draft(OBJ_A, "r1"); return { view: a.view, example: false, answer: a }; };
    b.page.press = async (p) => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } }; };
    const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
    t.job.edits = { note: "before" };
    const tap = t.job.give(pressHw(HOMEWORK.vega, "r1"), undefined, undefined, ["note"], undefined, { moment: true });
    expect(tap).not.toBe("");
    expect(t.says()).toContain("Marked, goes out in a moment");
    b.desk.settings.language = "ko";
    expect(t.says()).toContain("적었습니다. 곧 저장합니다");
    b.desk.settings.language = "en";
    expect(sent).toHaveLength(0);
    await wait(20);
    expect(t.job.takeBack()).toBe(true);
    expect(t.job.takeBack()).toBe(false);
    expect(t.job.edits["note"]).toBe("before");
    await wait(50);
    expect(sent).toHaveLength(0);
    expect(((await device.taps.all()) as { taps: Press[] }).taps).toHaveLength(0);
    b.desk.close();
  }

  // 2. Fires at MOMENT_MS (6 s) and goes once; takeBack after sent returns false.
  {
    expect(MOMENT_MS).toBe(6_000);
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;
    const timers = new Map<number, { fn: () => void; at: number }>();
    let nextId = 1, nowMs = 0;
    globalThis.setTimeout = ((fn: () => void, ms = 0) => {
      const id = nextId++;
      if (ms === MOMENT_MS) timers.set(id, { fn, at: nowMs + ms });
      else origSetTimeout(fn, ms);
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      if (!timers.delete(id as unknown as number)) origClearTimeout(id);
    }) as typeof clearTimeout;
    const fireDue = () => {
      for (const [id, x] of [...timers]) if (x.at <= nowMs) { timers.delete(id); x.fn(); }
    };
    try {
      const sent: Press[] = [];
      const b = await bench({ faces: [miniFace], kinds: [miniJob] });
      b.page.job = async () => { const a = draft(OBJ_A, "r1"); return { view: a.view, example: false, answer: a }; };
      b.page.press = async (p) => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } }; };
      const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
      t.job.give(pressHw(HOMEWORK.vega, "r1"), undefined, undefined, undefined, undefined, { moment: true });
      nowMs = 5_000; fireDue();
      await wait(15);
      expect(sent).toHaveLength(0);
      nowMs = 6_000; fireDue();
      await until(() => sent.length === 1);
      expect(t.job.takeBack()).toBe(false);
      b.desk.close();

      // 3. Six pupils within ten seconds: six presses, in order, none lost.
      timers.clear(); nowMs = 0;
      const sent6: Press[] = [];
      const b6 = await bench({ faces: [miniFace], kinds: [miniJob] });
      b6.page.job = async (_k, ask) => { const a = draft(`homework:${String(ask?.input["homework"])}`, "r1"); return { view: a.view, example: false, answer: a }; };
      b6.page.press = async (p) => { sent6.push(p); return { is: "kept", tap: p.tap, again: false, seq: sent6.length, revisions: Object.fromEntries(Object.keys(p.saw).map((k) => [k, "r2"])) }; };
      b6.page.outbox = async (batch) => batch.map((p) => { sent6.push(p); return { is: "kept", tap: p.tap, again: false, seq: sent6.length, revisions: Object.fromEntries(Object.keys(p.saw).map((k) => [k, "r2"])) }; });
      const expected: string[] = [];
      for (let i = 0; i < 6; i++) {
        nowMs = i * 1_600;
        const hw = `hw-p-${i}`;
        const tj = await b6.tool(VEGA, { student: VEGA, homework: hw, day: TODAY });
        expected.push(tj.job.give(pressHw(hw, "r1"), undefined, undefined, undefined, undefined, { moment: true }));
        fireDue();
      }
      nowMs = 20_000; fireDue();
      await until(() => sent6.length === 6);
      expect(sent6.map((p) => p.tap)).toEqual(expected);
      b6.desk.close();

      // 4. Page dies at 3 s: sent once after reopening.
      timers.clear(); nowMs = 0;
      const device4 = madeUpDevice();
      const sent4: Press[] = [];
      const page4 = new InventedClass(inventedBoard(), exampleOf, undefined, [miniJob]);
      page4.job = async () => { const a = draft(OBJ_A, "r1"); return { view: a.view, example: false, answer: a }; };
      page4.press = async (p) => { sent4.push(p); return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } }; };
      const b4 = await bench({ faces: [miniFace], kinds: [miniJob], page: page4, device: device4 });
      const t4 = await b4.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
      const tap4 = t4.job.give(pressHw(HOMEWORK.vega, "r1"), undefined, undefined, undefined, undefined, { moment: true });
      nowMs = 3_000; fireDue();
      await wait(15);
      expect(sent4).toHaveLength(0);
      b4.desk.close();
      const b4b = await bench({ faces: [miniFace], kinds: [miniJob], page: page4, device: device4 });
      await until(() => sent4.length === 1);
      expect(sent4[0]!.tap).toBe(tap4);
      b4b.desk.close();
    } finally {
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
    }
  }
});

test("Point 13b: opening another tool reading the same object or approving flushes moment; closing drawer does not", async () => {
  bringWords([...FACES, starFace]);
  const sent: Press[] = [];
  const b = await bench({ faces: [miniFace, starFace], kinds: [miniJob, starMap] });
  b.page.job = async () => { const a = draft(OBJ_A, "r1"); return { view: a.view, example: false, answer: a }; };
  b.page.press = async (p) => { sent.push(p); return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } }; };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t.job.give(pressHw(HOMEWORK.vega, "r1"), undefined, undefined, undefined, undefined, { moment: true });
  // Closing drawer and switching pupil do NOT hurry or drop it.
  b.desk.show(null);
  b.desk.goPupil(MIRA);
  await wait(20);
  expect(sent).toHaveLength(0);
  expect(b.desk.outbox.waiting).toHaveLength(1);
  // Opening another tool reading the same object flushes it at once.
  await b.desk.openJob("star_map", VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  await until(() => sent.length === 1);
  b.desk.close();
});

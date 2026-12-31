/**
 * Order homework-4 tests (Points 1–10, 12, 13).
 * Written against the real Desk, OpenJob, Outbox, Face, homework-check, and InventedClass.
 */
import { afterAll, expect, test } from "bun:test";
import { z } from "zod";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { HOMEWORK, PUPILS, SEED_TIME, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { NOTHING_READ } from "../../contract/invented/play.ts";
import { EFFECT_RULES } from "../../contract/effect/rules.ts";
import { job as makeJob, type Fixture } from "../../contract/job/kind.ts";
import homeworkKind from "../../contract/job/kinds/homework-check.ts";
import { objectOf, show } from "../../contract/job/parts.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import type { Board, JobAnswer, PressAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema, type Press } from "../../contract/messages/press.ts";
import { partsOf, rulesToRegister, shareDone } from "../../contract/rules/propose.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import { answerTo, fromPress, whatStandsThere } from "../../contract/store/from-press.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { storeRef as ref } from "../../contract/keys.ts";
import { JOB_KINDS, type JobKindId } from "../../contract/vocabulary.ts";
import { Jobs, nobodyAnswers } from "../../service/jobs.ts";
import type { Store } from "../../service/store.ts";
import { Desk } from "../desk.ts";
import { exampleOf, FACES } from "../faces.ts";
import { waitingFor, type Face } from "../frame.ts";
import { inventedBoard } from "../invented/make.ts";
import homeworkFace from "../jobs/homework-check.ts";
import { pupilsOf, rowsById } from "../model.ts";
import { InventedClass } from "../transport/invented.ts";
import { bench, text, until, wait } from "./jobs/open.ts";
import { bringWords } from "../words.ts";
import starFace from "../invented/star-map/face.ts";
import { starMap } from "../invented/star-map/kind.ts";
import { quickPauses } from "./quick.ts";

quickPauses();

afterAll(sweep);

const VEGA = PUPILS.vega.key, MIRA = PUPILS.mira.key;
const OBJ_A = `homework:${HOMEWORK.vega}`;
const MULTI_TEXT = "- 2027-01-11까지\nPrime factors, step 1, 3문항\nCommon divisors, step 1, 2문항\nCommon divisors, step 1, 2문항";

const hwInput = z.object({ student: z.string(), homework: z.string(), day: z.string() });
const hwFacts = z.object({ homework: objectOf({ state: z.string() }) });
const hwEdits = z.object({ note: z.string().optional() });
const fx: Fixture<z.infer<typeof hwInput>, z.infer<typeof hwFacts>, z.infer<typeof hwEdits>> = {
  input: { student: VEGA, homework: HOMEWORK.vega, day: TODAY },
  facts: { homework: { key: HOMEWORK.vega, revision: "r1", props: { state: "given" } } },
  edits: {},
  stops: [],
  ends: "kept",
};
const miniJob = makeJob({
  id: "mini_frame" as JobKindId,
  input: hwInput, facts: hwFacts, edits: hwEdits,
  reads: () => [],
  derive: (i) => ({ subject: i.student, student: i.student, thing: i.homework, day: i.day, recipient: "", base: "", decisions: [], sittings: [], content: {}, stops: [] }),
  effects: [],
  view: (_d, size) => show(size, "homework_check", [{ is: "text", word: "homework", text: "mini" }], []),
  press: (i) => ({ do: "check_homework", homework: i.homework, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, sees: [`homework:${i.homework}`] }),
  fixtures: { ok: fx, refused: { ...fx, ends: "stopped" }, drift: { ...fx, ends: "question" }, unverified: { ...fx, ends: "not_kept" } },
});
const miniFace: Face = {
  kind: "mini_frame",
  waits: (r, day) => r.part === "homework" && r.state === "given" && (!r.day || r.day <= day),
  input: (p, row, day) => (p && row && (!row.day || row.day <= day) ? { student: p.key, homework: row.key, day } : null),
};
const draft = (hw: string, rev: string, state = "given"): JobAnswer => ({
  job: "mini_frame",
  view: { title: "homework_check", pages: [{ blocks: [{ is: "text", word: "homework", text: `${state}:${rev}` }] }], presses: [] },
  digest: "0".repeat(64), base: "", content: { state }, recipient: "", saw: { [`homework:${hw}`]: rev },
});
const pressHw = (hw: string, rev: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  do: "check_homework", homework: hw, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: { [`homework:${hw}`]: rev }, ...more,
});

test("Point 1: hold ends only with a fresh draft; edits stay until then; Read again, line back, and reopen retry", async () => {
  const b = await bench({ faces: [miniFace], kinds: [miniJob] });
  let rev = "r1", failReads = false;
  b.page.job = async () => {
    if (failReads) throw new Error("line_away");
    const a = draft(HOMEWORK.vega, rev, rev === "r2" ? "checked" : "given");
    return { view: a.view, example: false, answer: a };
  };
  b.page.press = async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } });
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t.job.edits = { note: "kept-edit" };
  failReads = true;
  t.job.give(pressHw(HOMEWORK.vega, "r1"), undefined, undefined, ["note"]);
  await until(() => t.job.heldWord() === "not_read_again_yet", "reread failed keeps hold", 10_000);
  expect(t.job.held(OBJ_A)).toBe("not_read_again_yet");
  expect(t.says()).toContain("Not read again yet");
  expect(t.says()).toContain("Read again");
  b.desk.settings.language = "ko";
  expect(t.says()).toContain("아직 다시 읽지 못했습니다");
  expect(t.says()).toContain("다시 읽기");
  b.desk.settings.language = "en";
  // His edits stay on the page until the fresh reading is there.
  expect(t.job.edits["note"]).toBe("kept-edit");
  // Second press is still blocked while hold stands.
  expect(t.job.give(pressHw(HOMEWORK.vega, "r1", { grade: "3" }))).toBe("");
  // Manual Read again with fresh draft ends hold and removes carried edit.
  failReads = false;
  rev = "r2";
  expect(t.press("stand:read_again")).toBe("");
  await until(() => t.job.held(OBJ_A) === "", "manual Read again succeeds");
  expect(t.job.edits["note"]).toBeUndefined();
  b.desk.close();
}, 15_000);

test("Point 1b: failed reread retries automatically when line returns and when drawer reopens", () => Promise.all([(async () => {
  // Line returns
  const b1 = await bench({ faces: [miniFace], kinds: [miniJob] });
  let rev1 = "r1", stale1 = true;
  b1.page.job = async () => { const a = draft(HOMEWORK.vega, stale1 ? "r1" : rev1); return { view: a.view, example: false, answer: a }; };
  b1.page.press = async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } });
  const t1 = await b1.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t1.job.give(pressHw(HOMEWORK.vega, "r1"));
  await until(() => t1.job.heldWord() === "not_read_again_yet", "stale enters not_read_again_yet", 10_000);
  stale1 = false; rev1 = "r2";
  b1.page.setLine({ away: true });
  b1.page.setLine({ away: false });
  await until(() => t1.job.held(OBJ_A) === "", "line back auto-rereads and clears hold");
  b1.desk.close();
})(), (async () => {
  // Drawer reopens
  const b2 = await bench({ faces: [miniFace], kinds: [miniJob] });
  let rev2 = "r1", stale2 = true;
  b2.page.job = async () => { const a = draft(HOMEWORK.vega, stale2 ? "r1" : rev2); return { view: a.view, example: false, answer: a }; };
  b2.page.press = async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } });
  const t2 = await b2.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t2.job.give(pressHw(HOMEWORK.vega, "r1"));
  await until(() => t2.job.heldWord() === "not_read_again_yet", "stale enters not_read_again_yet", 10_000);
  b2.desk.show(null);
  stale2 = false; rev2 = "r2";
  await b2.desk.openJob("mini_frame", VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  await until(() => t2.job.held(OBJ_A) === "", "reopening drawer rereads and clears hold");
  b2.desk.close();
})()]).then(() => {}), 25_000);

test("Point 2: put aside frees the hold and says so", async () => {
  const b = await bench({ faces: [miniFace], kinds: [miniJob] });
  b.page.job = async () => { const a = draft(HOMEWORK.vega, "r1"); return { view: a.view, example: false, answer: a }; };
  b.page.press = async (p): Promise<PressAnswer> => ({ is: "aside", tap: p.tap, code: "store_failure" });
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  const tap = t.job.give(pressHw(HOMEWORK.vega, "r1"));
  expect(tap).not.toBe("");
  await until(() => t.job.held(OBJ_A) === "", "aside releases hold");
  expect(t.says()).toContain("The store could not take this press");
  expect(b.desk.said.has(tap)).toBe(false);
  b.desk.close();
});

test("Point 3: after a reload, holds are restored from presses still kept on this device", async () => {
  const device = madeUpDevice();
  const page = new InventedClass(inventedBoard(), exampleOf, undefined, [miniJob]);
  page.job = async () => { const a = draft(HOMEWORK.vega, "r1"); return { view: a.view, example: false, answer: a }; };
  page.setLine({ away: true });

  const b1 = await bench({ faces: [miniFace], kinds: [miniJob], page, device });
  const t1 = await b1.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  expect(t1.job.give(pressHw(HOMEWORK.vega, "r1"))).not.toBe("");
  await wait(20);
  expect(((await device.taps.all()) as { taps: Press[] }).taps).toHaveLength(1);
  b1.desk.close();

  // Reload: new Desk over same device, still offline.
  const b2 = await bench({ faces: [miniFace], kinds: [miniJob], page, device });
  const t2 = await b2.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  const tap1 = t2.job.tap;
  expect(t2.job.held(OBJ_A)).toBe("kept_offline_wait");
  // Assertions that fail without restoreHolds() (waitingOn alone does not populate #holds / heldWord / ownsTap / strip).
  expect(t2.job.heldWord()).toBe("kept_offline_wait");
  expect(t2.job.ownsTap(tap1)).toBe(true);
  expect(t2.says()).toContain("Kept on this device; it can be changed once the line is back");
  expect(t2.job.give(pressHw(HOMEWORK.vega, "r1", { grade: "3" }))).toBe("");
  expect(((await device.taps.all()) as { taps: Press[] }).taps).toHaveLength(1);
  // Hold after kept on a reloaded page: stays held while draft is still stale, clears once fresh.
  let rereadRev = "r1";
  page.job = async () => { const a = draft(HOMEWORK.vega, rereadRev); return { view: a.view, example: false, answer: a }; };
  page.press = async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } });
  page.setLine({ away: false });
  b2.desk.outbox.wake();
  await until(() => t2.job.said?.how === "kept");
  expect(t2.job.held(OBJ_A)).toBe("being_kept");
  rereadRev = "r2";
  await until(() => t2.job.held(OBJ_A) === "");
  b2.desk.close();
});

test("Point 4: press waiting for required reason is not sent and not kept on device; closing or changing pupil says why once", async () => {
  const device = madeUpDevice();
  const b = await bench({ faces: [miniFace], kinds: [miniJob], device });
  b.page.job = async () => { const a = draft(HOMEWORK.vega, "r2", "checked"); return { view: a.view, example: false, answer: a }; };
  b.page.setLine({ away: true });
  b.desk.outbox.lost();
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t.job.give(pressHw(HOMEWORK.vega, "r2"), { is: "correction", was: "checked", now: "hw_grade_4" });
  await wait(20);
  // Strip & foot say "Say why, then it is kept", never "Kept on this device".
  expect(t.says()).toContain("Say why, then it is kept");
  expect(t.says()).not.toContain("Kept on this device");
  b.desk.settings.language = "ko";
  expect(t.says()).toContain("이유를 고르면 저장합니다");
  expect(t.says()).not.toContain("이 기기에 저장해 두었습니다");
  b.desk.settings.language = "en";
  // Not persisted to device.taps and not sent.
  expect(((await device.taps.all()) as { taps: Press[] }).taps).toHaveLength(0);
  expect(b.desk.outbox.held).toBe(0);
  expect(b.sent).toHaveLength(0);

  // Closing the drawer drops it and sets desk.line with the tool name.
  b.desk.show(null);
  expect(b.desk.line).not.toBeNull();
  expect(b.desk.word(b.desk.line!.word, b.desk.line!.fill)).toContain(b.desk.word("mini_frame"));
  expect(b.desk.word(b.desk.line!.word, b.desk.line!.fill)).toContain("The change was not kept: no reason given");
  expect(((await device.taps.all()) as { taps: Press[] }).taps).toHaveLength(0);

  // Reloading after closing sends nothing to the service.
  b.page.setLine({ away: false });
  const b2 = await bench({ faces: [miniFace], kinds: [miniJob], page: b.page, device });
  await wait(30);
  expect(b2.sent).toHaveLength(0);
  b.desk.close();
  b2.desk.close();

  // Changing pupil also drops it and sets desk.line with the tool name in Korean too.
  const b3 = await bench({ faces: [miniFace], kinds: [miniJob] });
  b3.desk.settings.language = "ko";
  b3.page.job = async () => { const a = draft(HOMEWORK.vega, "r2", "checked"); return { view: a.view, example: false, answer: a }; };
  const t3 = await b3.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t3.job.give(pressHw(HOMEWORK.vega, "r2"), { is: "correction", was: "checked", now: "hw_grade_4" });
  b3.desk.goPupil(MIRA);
  expect(b3.desk.line).not.toBeNull();
  expect(b3.desk.word(b3.desk.line!.word, b3.desk.line!.fill)).toContain("이유를 고르지 않아 바꾸지 않았습니다");
  expect(b3.sent).toHaveLength(0);
  b3.desk.close();
});

test("Point 5: hold checks saw after writesOver adds missing objects", async () => {
  const b = await bench({ faces: [miniFace], kinds: [miniJob] });
  let draftRev = "r1";
  b.page.job = async () => { const a = draft(HOMEWORK.vega, draftRev); return { view: a.view, example: false, answer: a }; };
  b.desk.sawNow([{ object: OBJ_A, revision: "r1" }]);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  b.page.press = async (p) => { await gate; return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } }; };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  // First press passes empty `saw: {}`; whole() in give fills `before[OBJ_A] = "r1"`.
  expect(t.job.give({ do: "check_homework", homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false, saw: {} })).not.toBe("");
  await wait(10);
  // Second press passes empty `saw: {}`; writesOver adds `homework:${HOMEWORK.vega}`, which is held (already sent).
  expect(t.job.give({ do: "check_homework", homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "3", blind: false, saw: {} })).toBe("");
  expect(t.job.held(OBJ_A)).toBe("being_kept");
  // Draft returns "r3" (neither "r1" nor "r2"): clears ONLY because whole() filled before[OBJ_A] = "r1" in give.
  draftRev = "r3";
  release();
  await until(() => t.job.said?.how === "kept");
  await wait(60);
  expect(t.job.held(OBJ_A)).toBe("");
  b.desk.close();
});

test("Point 6: object without saw (keep_step: pupil, unit, step) is extracted by objectsOf; not held against its own kind (R92), approval waits", async () => {
  const b = await bench({ faces: [miniFace], kinds: [miniJob] });
  b.page.job = async () => { const a = draft(HOMEWORK.vega, "r1"); return { view: a.view, example: false, answer: a }; };
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  b.page.press = async (p) => { await gate; return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: {} }; };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  const stepObj = `step:${VEGA}|ZZ01|12|1|preview`;
  expect(t.job.give({ do: "keep_step", student: VEGA, unit: "ZZ01|12|1", step: "preview", done: true, on: TODAY, saw: {} })).not.toBe("");
  // R92 (hw5 Point 8): keep_step is neither a judgement nor an approval, so it does not hold its own kind.
  expect(t.job.held(stepObj)).toBe("");
  expect(t.job.heldForApproval(stepObj)).toBe("being_kept");
  expect(t.job.give({ do: "keep_step", student: VEGA, unit: "ZZ01|12|1", step: "preview", done: false, on: TODAY, saw: {} })).not.toBe("");
  release();
  await until(() => t.job.heldForApproval(stepObj) === "", "approval wait released after kept and reread");
  b.desk.close();
});

test("Point 7: two presses on one object with a standing clock never carry the same second", async () => {
  const clock = { ms: Date.parse("2027-01-11T09:30:00.123Z") };
  const b = await bench({ faces: [miniFace], kinds: [miniJob], clock });
  b.page.job = async () => { const a = draft(HOMEWORK.vega, "r1"); return { view: a.view, example: false, answer: a }; };
  b.page.press = async (p) => ({ is: "kept", tap: p.tap, again: false, seq: 1, revisions: { [OBJ_A]: "r2" } });
  const times: string[] = [];
  const origGive = b.desk.transport.press;
  b.page.press = async (p) => { times.push(p.at); return { is: "kept", tap: p.tap, again: false, seq: times.length, revisions: { [OBJ_A]: `r${times.length + 1}` } }; };
  void origGive;
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  t.job.give(pressHw(HOMEWORK.vega, "r1"));
  await until(() => times.length === 1);
  // Wait for hold to clear or test via desk.give directly on same object with standing clock.
  b.desk.give({ do: "check_homework", homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "3", blind: false, tap: "t-pt7-second", at: b.desk.now(), device: "pc", saw: { [OBJ_A]: "r2" } } as Press);
  await until(() => times.length === 2);
  expect(times[0]).toBe("2027-01-11T09:30:00Z");
  expect(Date.parse(times[1]!)).toBeGreaterThan(Date.parse(times[0]!));
  b.desk.close();
});

test("Point 8: save once — between kept of approve_text/request_effect and first effect line, key stays off with pressed_now; whole new board without it frees it", async () => {
  bringWords([...FACES, starFace]);
  const b = await bench({ faces: [starFace], kinds: [starMap] });
  b.page.jobs.open("cism");
  let emitEffect = false;
  const origAnswer = b.page.jobs.answer.bind(b.page.jobs);
  b.page.jobs.answer = (p) => {
    if (p.do === "approve_text" && !emitEffect) {
      return { is: "kept", tap: p.tap, again: false, seq: 1, revisions: {}, effect: `e-${p.tap}` };
    }
    return origAnswer(p);
  };
  const t = await b.tool(b.desk.classSubject, { week: "2027-01-11" });
  t.look();
  await until(() => t.job.ready);
  const mainPress = t.job.shown!.view.presses[0]!;
  expect(t.job.off(mainPress)).toBe("");
  t.job.press(mainPress);
  await until(() => t.job.said?.how === "kept", "approve_text kept");
  // No effect line arrived yet -> key MUST stay off with pressed_now.
  expect(t.job.line).toBeUndefined();
  expect(t.job.off(mainPress)).toBe("pressed_now");
  // A whole new board without that effect frees it.
  const emptyBoard: Board = { ...b.desk.board!, seq: 99, effects: [], rows: b.desk.board!.rows.filter((r) => r.part !== "effect") };
  b.desk.hear({ is: "board", seq: 99, board: emptyBoard }, b.desk.part);
  await wait(20);
  expect(t.job.off(mainPress)).toBe("");
  b.desk.close();
});

test("Point 9: Face.waits receives day; homework_check does not wait for a later day even when today's is checked", () => {
  const boardRows = memoryStore().fn("sql_board", { students: [VEGA], today: TODAY, recent: "2027-01-04" }) as BoardRow[];
  const vegaBase = pupilsOf({ day: TODAY, part: 1 }, rowsById(boardRows), new Map(), new Map(), { other: "Other" }).find((p) => p.key === VEGA)!;
  const futureRow: BoardRow = { part: "homework", student: VEGA, key: "h-future", revision: "r1", about: "", label: "Future", state: "given", kind: "", day: "2027-01-20", n: 5, text: "", early: 0, copied: 0, was: "" };
  const dueRow: BoardRow = { ...futureRow, key: "h-due", day: TODAY };
  expect(homeworkFace.waits(futureRow, TODAY)).toBe(false);
  expect(homeworkFace.waits(dueRow, TODAY)).toBe(true);
  const fakeDesk = { board: { day: TODAY }, isLeft: () => false } as unknown as Desk;
  const vegaChecked = { ...vegaBase, checked: "h-checked-today", rest: [futureRow] };
  expect(waitingFor(fakeDesk, homeworkFace, vegaChecked)).toEqual([]);
});

test("Point 10: Take mine after another device names the grade pressed, not Homework check", async () => {
  const store = memoryStore();
  let seq = 0;
  const reg = rulesToRegister((name) => { const r = store.get("proposing_rule", name); return r ? { version: String(r.props["version"]) } : null; });
  if (reg.length) store.batch({ request_id: `r-${++seq}`, actions: reg.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
  const wrapped: Store = {
    get: (t, k) => Promise.resolve(store.get(t, k)),
    fn: (name, args) => Promise.resolve(store.fn(name, args)),
    was: (t, k, r) => Promise.resolve(store.was(t, k, r)),
    any: (t) => Promise.resolve(store.keys(t).length > 0),
    naming: () => Promise.resolve([]),
    batch: (b) => Promise.resolve(store.batch(b, "2027-01-11T09:30:00Z")),
    applied: () => Promise.resolve(false),
    lastSeq: () => Promise.resolve(0),
  };
  const jobs = new Jobs({ store: wrapped, ops: nobodyAnswers, now: () => Date.parse("2027-01-11T09:30:00Z"), dir: scratch("pt10") });
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
  b.page.job = async (_k, ask) => {
    const raw = await jobs.view("homework_check", { input: ask!.input, edits: ask!.edits, size: ask!.size }, TEACHER);
    return { view: raw!.view, example: false, answer: raw! };
  };
  b.page.answer = (p) => {
    const ctx = { teacher: TEACHER, now: "2027-01-11T09:30:00Z", find: (t: string, k: string) => store.get(t, k), ...NOTHING_READ, ask: (fn: string, args: Readonly<Record<string, unknown>>) => store.fn(fn, args), ruleOf: (k: string) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null };
    const made = fromPress(p, ctx);
    if (!made.ok) return { is: "refused", tap: p.tap, code: made.code };
    const res = store.batch(made.batch, "2027-01-11T09:30:00Z");
    const a = answerTo(p.tap, res, ++seq);
    return a.is === "question" ? answerTo(p.tap, res, seq, whatStandsThere(p, ctx, null)) : a;
  };
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  // Another device checks it as A+ first.
  const other = pressSchema.parse({ tap: `tap-other-${++seq}`, at: "2027-01-11T09:29:00Z", device: "phone", saw: { [OBJ_A]: store.get("homework", HOMEWORK.vega)!.revision }, do: "check_homework", homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "5", blind: false });
  expect(b.page.answer(other).is).toBe("kept");
  t.press("grade:4");
  b.desk.flushMoments();
  await until(() => t.stand().is === "changed");
  t.job.settle("take_mine");
  await wait(20);
  expect(b.desk.why?.is).toBe("correction");
  expect(b.desk.word(b.desk.why!.now)).toBe("A");
  expect(t.says()).not.toContain("→ Homework check");
  b.desk.settings.language = "ko";
  expect(b.desk.word(b.desk.why!.now)).toBe("A등급");
  expect(t.says()).not.toContain("→ 숙제 확인");
  b.desk.close();
});

test("Point 12: standing Not done -> pressing A lays all lines whole, shows share, slip follows tearing single lines", async () => {
  const store = memoryStore();
  let seq = 0;
  const reg = rulesToRegister((name) => { const r = store.get("proposing_rule", name); return r ? { version: String(r.props["version"]) } : null; });
  if (reg.length) store.batch({ request_id: `r-${++seq}`, actions: reg.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, SEED_TIME);
  store.batch({
    request_id: `seed-hw-${++seq}`,
    actions: [{
      request_id: "1", action_type: "set_homework",
      parameters: {
        this: ref("lesson_decision", `d-pt12-${seq}`), teacher: ref("teacher", TEACHER), proposal_by: "nobody", seen: [], options: ["hw"], choice: "hw",
        blind: false, on_paper_first: false, device: "pc", tapped_at: SEED_TIME, expected: "all done", check_on: TODAY,
        homework: ref("homework", "h-pt12"), student: ref("student", VEGA), given_on: "2027-01-05", due_on: TODAY,
        text: MULTI_TEXT, units: [], item_count: 7, free_days: 4,
      },
    }],
  }, SEED_TIME);
  const ctx = { teacher: TEACHER, now: "2027-01-11T09:30:00Z", find: (t: string, k: string) => store.get(t, k), ...NOTHING_READ, ask: (fn: string, args: Readonly<Record<string, unknown>>) => store.fn(fn, args), ruleOf: (k: string) => EFFECT_RULES[k as keyof typeof EFFECT_RULES], draft: () => null };
  const lines = partsOf(MULTI_TEXT).parts.map((p) => p.text);
  const seed = pressSchema.parse({ tap: `tap-nd-${++seq}`, at: "2027-01-11T09:20:00Z", device: "pc", saw: { "homework:h-pt12": store.get("homework", "h-pt12")!.revision }, do: "check_homework", homework: "h-pt12", all_done: false, not_done: lines, done_percent: 0, grade: "0", blind: false });
  const m = fromPress(seed, ctx);
  expect(m.ok).toBe(true);
  if (m.ok) expect(store.batch(m.batch, "2027-01-11T09:20:00Z").ok).toBe(true);
  const wrapped: Store = {
    get: (t, k) => Promise.resolve(store.get(t, k)), fn: (name, args) => Promise.resolve(store.fn(name, args)), was: (t, k, r) => Promise.resolve(store.was(t, k, r)),
    any: (t) => Promise.resolve(store.keys(t).length > 0), naming: () => Promise.resolve([]), batch: (b) => Promise.resolve(store.batch(b, "2027-01-11T09:30:00Z")), applied: () => Promise.resolve(false), lastSeq: () => Promise.resolve(0),
  };
  const jobs = new Jobs({ store: wrapped, ops: nobodyAnswers, now: () => Date.parse("2027-01-11T09:30:00Z"), dir: scratch("pt12") });
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind] });
  b.page.job = async (_k, ask) => { const raw = await jobs.view("homework_check", { input: ask!.input, edits: ask!.edits, size: ask!.size }, TEACHER); return { view: raw!.view, example: false, answer: raw! }; };
  b.page.answer = (p) => {
    b.sent.push(pressSchema.parse(p));
    const made = fromPress(p, ctx);
    if (!made.ok) return { is: "refused", tap: p.tap, code: made.code };
    const res = store.batch(made.batch, "2027-01-11T09:30:00Z");
    return answerTo(p.tap, res, ++seq);
  };
  const t = await b.tool(VEGA, { student: VEGA, homework: "h-pt12", day: TODAY });
  // Initially drawn torn with 0 %.
  const tabsNow = () => t.drawn().filter((n) => /^tab:\d+$/.test(String(n.props["data-press"])));
  expect(tabsNow().map((n) => n.props["aria-pressed"])).toEqual(["true", "true", "true"]);
  expect(t.says()).toContain("Tabs done: 0 %");

  // Pressing A lays all lines whole, shows 100 %, and slip says "Not done, 0 %" -> "A, 100 %".
  expect(t.press("grade:4")).toBe("");
  expect(tabsNow().map((n) => n.props["aria-pressed"])).toEqual(["false", "false", "false"]);
  expect(t.says()).toContain("Tabs done: 100 %");
  expect(b.desk.why?.was).toBe("hw_grade_0");
  expect(b.desk.why?.wasShare).toBe(0);
  expect(b.desk.why?.now).toBe("A");
  expect(b.desk.why?.nowShare).toBe(100);
  expect(t.says()).toContain("Not done, 0 %");
  expect(t.says()).toContain("A, 100 %");
  b.desk.settings.language = "ko";
  expect(t.says()).toContain("미숙제, 0 % → A, 100 %");
  b.desk.settings.language = "en";

  // While the slip is open, he can still tear single lines and the slip follows.
  expect(t.press("tab:1")).toBe("");
  expect(tabsNow().map((n) => n.props["aria-pressed"])).toEqual(["false", "true", "false"]);
  expect(t.says()).toContain(`Tabs done: ${shareDone(3, 1)} %`);
  expect(t.says()).toContain(`A, ${shareDone(3, 1)} %`);
  expect(b.sent).toHaveLength(0);

  // Giving the reason sends the updated torn line, share, and grade.
  expect(t.press("why:changed_mind")).toBe("");
  b.desk.flushMoments();
  await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "check_homework", homework: "h-pt12", all_done: false, not_done: [lines[1]!], done_percent: shareDone(3, 1), grade: "4", correction: "changed_mind" });
  b.desk.close();
});

test("Point 13: real InventedClass page service handles homework_check from press to kept and keys on again", async () => {
  const page = new InventedClass(inventedBoard(), exampleOf, undefined, [homeworkKind]);
  page.jobs.beside.proposals = [{ object: `homework:${HOMEWORK.vega}`, rule: "all_done_a@1", value: { all_done: true, grade: "4" }, reason: "all_done_a", hidden: false }];
  page.jobs.tellBeside();
  const b = await bench({ faces: [homeworkFace], kinds: [homeworkKind], page });
  const t = await b.tool(VEGA, { student: VEGA, homework: HOMEWORK.vega, day: TODAY });
  await until(() => t.job.ready);
  expect(t.press("grade:4")).toBe("");
  b.desk.flushMoments();
  await until(() => t.job.said?.how === "kept", "said.how becomes kept on InventedClass", 4000);
  await until(() => t.job.held(OBJ_A) === "" && t.job.ready, "keys are on again after reread", 4000);
  expect(t.job.answer?.content["standing_state"]).toBe("checked");
  expect(t.job.answer?.content["standing_grade"]).toBe("4");
  expect(t.off("grade:3")).toBeUndefined();
  b.desk.close();
});

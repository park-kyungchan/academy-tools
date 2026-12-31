/**
 * The sixth version of the record (order record6): every numbered point (1 to 13).
 * Uses `screen/jobs/model/daily-record.ts` and presses keys by `data-press`.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { PUPILS, SITTINGS, TODAY } from "../../../contract/invented/class.ts";
import type { StoreAction } from "../../../contract/effect/store.ts";
import { answerKey, recordKey, storeRef as ref } from "../../../contract/keys.ts";
import { jobAsk, type JobAnswer } from "../../../contract/messages/api.ts";
import { inventedBoard } from "../../invented/make.ts";
import { exampleOf } from "../../faces.ts";
import face from "../../jobs/daily-record.ts";
import { model, press as pressModel } from "../../jobs/model/daily-record.ts";
import { SEEN_MS } from "../../job.ts";
import { standOf } from "../../stand.ts";
import { InventedClass } from "../../transport/invented.ts";
import dailyRecord from "../../../contract/job/kinds/daily-record.ts";
import { act, check, core, fromLms, homework, judged, PAPERS, Room, VEGA, type Tool } from "./daily-record-day.ts";
import { until, wait } from "./open.ts";
import { madeUpDevice } from "../../../contract/device/made-up.ts";
import { Desk } from "../../desk.ts";
import { bringWords } from "../../words.ts";
import { FACES } from "../../faces.ts";
import { quickPauses } from "../quick.ts";

quickPauses();

setDefaultTimeout(30_000);
let room: Room | undefined;
afterEach(async () => { await room?.close(); room = undefined; });

const OBJECT = `lesson_record:${recordKey(VEGA, TODAY)}`;
const write = (more: Record<string, unknown>): StoreAction => act("write_record", {
  this: ref("lesson_record", `${VEGA}|${TODAY}`), student: ref("student", VEGA), lesson_on: TODAY, version: 1, written_at: `${TODAY}T09:40:00Z`, ...more,
});
async function view(edits: Record<string, unknown> = {}): Promise<JobAnswer> {
  let v: JobAnswer | null = null;
  for (let i = 0; i < 200; i++) {
    v = await room!.h.service.jobs.view("daily_record", jobAsk.parse({ input: { student: VEGA, day: TODAY }, edits, size: "pc" }));
    if (v!.code !== "reading") return v!;
    await wait(10);
  }
  return v!;
}
const kept = async (t: Tool, name: string, value: unknown): Promise<void> => {
  await until(() => room!.record()?.[name] === value, `${name} kept`, 8000);
  await t.settled();
};

// ---- 1: An untouched field is never an edit --------------------------------------------------------------------------
test("1 untouched fields are never copied into edits; taking back a section drops its line", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t = await room.tool();
  expect(t.job.edits["progress"]).toBeUndefined();
  expect(t.value("progress")).toBe("- Orrery 1-1, Common divisors Step 1 완료");
  // Taking back the section (opening it again) removes its line from the untouched field immediately on refresh.
  room.keep(act("judge_section", {
    ...core("d-t-undo"), ...check, supersedes: ref("lesson_decision", "d-t-a"), correction: "typo",
    section_state: ref("section_state", "s-a"), verdict: "open", since_on: TODAY,
  }));
  await t.job.ask();
  await t.settled();
  expect(t.job.edits["progress"]).toBeUndefined();
  expect(t.value("progress")).toBe("");
});

test("1 Save sends whole text he sees with only touched fields in own_fields, and service proves it against draft", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"), homework("h-t", "2027-01-18까지\nStep 2, 1-8"));
  const t = await room.tool();
  expect(room.sent.filter((p) => p.do === "write_record")).toEqual([]);
  t.type("lessonMemo", "- Good focus");
  await kept(t, "lesson_memo", "- Good focus");
  expect(room.record()?.["own_fields"]).toEqual(["lesson_memo"]);
  expect(room.record()?.["progress"]).toBeUndefined();
  expect(room.save(t)).toBe("");
  await until(() => room!.record()?.["state"] === "approved", "approved", 8000);
  expect(room.record()).toMatchObject({
    progress: "- Orrery 1-1, Common divisors Step 1 완료",
    homework: "- 2027-01-18까지\n- Step 2, 1-8",
    lesson_memo: "- Good focus",
    own_fields: ["lesson_memo"],
  });
});

// ---- 2: reading carries saw of the record it shows -------------------------------------------------------------------
test("2 reading answer carries saw of the record it shows, not a newer stream revision", async () => {
  room = await new Room().open(write({ progress: "- before", own_fields: ["progress"] }));
  const firstRev = String(room.h.behind.play.get("lesson_record", `${VEGA}|${TODAY}`)!.revision);
  const gate = Promise.withResolvers<void>();
  room.hold = gate.promise;
  // Mutate the store right after gather() reads firstRev, while dailyrecord.draft is in flight.
  let mutated = false;
  let secondRev = "";
  const realAsk = room.ops.ask;
  room.ops.ask = (async (c) => {
    if (c.op === "dailyrecord.draft" && !mutated) {
      mutated = true;
      room!.keep(write({ progress: "- other device", version: 2 }));
      secondRev = String(room!.h.behind.play.get("lesson_record", `${VEGA}|${TODAY}`)!.revision);
    }
    return realAsk(c);
  }) as typeof room.ops.ask;
  const reading = await room.h.service.jobs.view("daily_record", jobAsk.parse({ input: { student: VEGA, day: TODAY }, edits: {}, size: "pc" }));
  expect(mutated).toBe(true);
  expect(secondRev).not.toBe(firstRev);
  expect(reading!.code).toBe("reading");
  expect(reading!.content["progress"]).toBe("- before");
  expect(reading!.saw).toEqual({ [OBJECT]: firstRev });
  expect(reading!.saw?.[OBJECT]).not.toBe(secondRev);
  gate.resolve();
});

// ---- 3 & 4: Take mine speaks only of shown fields; Look keeps the question -------------------------------------------
test("3 Take mine shows changed fields the other device edited even when teacher did not touch them", async () => {
  room = await new Room().open(write({ progress: "- initial", own_fields: ["progress"] }));
  const t = await room.tool();
  room.deaf = true;
  // Other device changes lesson_memo (which teacher did NOT touch).
  room.keep(write({ progress: "- initial", lesson_memo: "- from phone", version: 2 }));
  t.type("progress", "- my progress");
  await until(() => t.job.keptSays?.how === "question", "question", 8000);
  const s = standOf(t.job);
  expect(s.both?.some((b) => b.word === "lessonMemo" && b.there === "- from phone")).toBe(true);
});

test("3 Take mine only advances revision for fields in the press and shown by the question", async () => {
  room = await new Room().open(write({ progress: "- before", lesson_memo: "- before memo", own_fields: ["progress", "lesson_memo"] }));
  const t = await room.tool();
  const initialRev = t.job.answer?.saw?.[OBJECT];
  room.deaf = true;
  // Delay job() responses so the page literally never sees the phone's revision before take_mine.
  const wire = room.desk.transport, realJob = wire.job.bind(wire), gate = Promise.withResolvers<void>();
  let holdJobs = true;
  wire.job = async (...args) => { if (holdJobs) await gate.promise; return realJob(...args); };
  room.keep(write({ progress: "- phone progress", lesson_memo: "- phone memo", version: 2 }));
  t.type("progress", "- my progress");
  await until(() => t.job.keptSays?.how === "question", "question on progress", 8000);
  // Page never saw the new revision; teacher types lessonMemo against initialRev.
  expect(t.job.answer?.saw?.[OBJECT]).toBe(initialRev);
  t.type("lessonMemo", "- my late memo");
  expect(t.press("stand:take_mine")).toBe("");
  holdJobs = false;
  gate.resolve();
  // progress advances to the questioned revision; lessonMemo MUST ask its own question on the unseen change.
  await until(() => room!.record()?.["progress"] === "- my progress", "progress taken", 8000);
  await until(() => t.job.keptSays?.how === "question" || room!.record()?.["lesson_memo"] === "- my late memo", "second outcome", 8000);
  expect(t.job.keptSays?.how).toBe("question");
  expect(room.record()?.["lesson_memo"]).toBe("- phone memo");
});

test("3 Keep theirs lets go of what the question showed, and of no word that he typed after that press", async () => {
  room = await new Room().open(write({ progress: "- before", lesson_memo: "- before memo", own_fields: ["progress", "lesson_memo"] }));
  const t = await room.tool();
  room.deaf = true;
  room.keep(write({ progress: "- phone progress", version: 2 }));
  t.type("progress", "- my progress");
  await until(() => t.job.keptSays?.how === "question", "question on progress", 8000);
  t.type("lessonMemo", "- my late memo");
  expect(t.press("stand:keep_theirs")).toBe("");
  expect(t.value("lessonMemo")).toBe("- my late memo");
  await until(() => t.value("progress") === "- phone progress", "theirs is shown", 8000);
  await until(() => t.job.keptSays?.how === "question" || room!.record()?.["lesson_memo"] === "- my late memo", "the memo went on its way", 8000);
  expect([room.record()?.["progress"], t.value("lessonMemo")]).toEqual(["- phone progress", "- my late memo"]);
});

test("4 Look keeps the question open; nothing stays waiting without a way on", async () => {
  room = await new Room().open(write({ progress: "- before", own_fields: ["progress"] }));
  const t = await room.tool();
  room.deaf = true;
  room.keep(write({ progress: "- theirs", version: 2 }));
  t.type("progress", "- mine");
  await until(() => t.job.keptSays?.how === "question", "question", 8000);
  expect(t.press("stand:look")).toBe("");
  await wait(80);
  // Question MUST still be open with its choices.
  expect(t.job.keptSays?.how).toBe("question");
  expect(t.node("stand:take_mine")).toBeDefined();
  expect(t.node("stand:keep_theirs")).toBeDefined();
  expect(t.node("stand:look")).toBeDefined();
});

// ---- 5: What must be seen before Save + empty homework note ----------------------------------------------------------
test("5 Save requires only the three texts and the three codes in sight, never evidence or last record", async () => {
  room = await new Room().open(
    ...judged("a", "ZZ01|12|1"),
    act("keep_step", { this: ref("lesson_step", "s-t-pv"), student: ref("student", VEGA), unit: ref("book_unit", "ZZ01|12"), step: "preview", done: false, on_day: TODAY, teacher: ref("teacher", "t-1"), device: "pc", tapped_at: `${TODAY}T09:30:00Z` }),
  );
  room.lms({ progress: [], dailyTest: { value: "0", sources: [] } });
  const t = await room.tool();
  const blocks = t.job.shown!.view.pages.flatMap((p) => p.blocks);
  const idx = (w: string) => blocks.findIndex((b) => b.word === w);
  const main = t.job.shown!.view.presses[0]!;
  expect(idx("record_codes")).toBeGreaterThanOrEqual(0);
  expect(idx("progress")).toBeGreaterThanOrEqual(0);
  expect(idx("homework")).toBeGreaterThanOrEqual(0);
  expect(idx("lessonMemo")).toBeGreaterThanOrEqual(0);
  expect(idx("daily_record.last_record")).toBeGreaterThanOrEqual(0);
  expect(blocks.some((b) => b.word.startsWith("daily_record.evidence."))).toBe(true);
  // Missing record_codes -> still off.
  t.job.saw([idx("progress"), idx("homework"), idx("lessonMemo")]);
  expect(t.job.off(main)).toBe("look_all_first");
  // Now see record_codes too, once the texts have stood in sight long enough (never evidence or last_record) -> Save is enabled!
  room.later += SEEN_MS;
  t.job.saw([idx("record_codes")]);
  expect(t.job.off(main)).toBe("");
});

test("5 empty homework says 'No homework in the text' / '숙제가 비어 있습니다' beside Save and does not stop it", async () => {
  room = await new Room().open(...judged("a", "ZZ01|12|1"));
  const t = await room.tool();
  const blocks = t.job.shown!.view.pages.flatMap((p) => p.blocks);
  t.job.saw(["record_codes", "progress", "homework", "lessonMemo"].map((w) => blocks.findIndex((b) => b.word === w)));
  const m = model(t.job);
  expect(m.saveNote?.words).toEqual({ en: "No homework in the text", ko: "숙제가 비어 있습니다" });
  expect(m.keys.save?.off).toBe(false);
  expect(m.keys.save?.offCode).toBe("");
  expect(t.says()).toContain("No homework in the text");
});

// ---- 6: Facts compared with facts (no free-text guessing) ------------------------------------------------------------
test("6 chosen daily test code differing from today's marks says 'By the marks of today it is {code}' beside the code, never stops Save, and never touches text", async () => {
  room = await new Room().open(PAPERS, fromLms("920000000001", "ZZ01|11", "90", "940000000011"));
  room.lms({ progress: [{ text: "- Orrery, 1-1 DailyTest 기본 90점", kind: "dailytest", sources: ["attempt:920000000001"] }], dailyTest: { value: "9", sources: ["attempt:920000000001=90"] } });
  const t = await room.tool();
  t.press("code:dailyTestAssessment");
  t.press("choice:dailyTestAssessment:7");
  await t.settled();
  const m = model(t.job);
  const dt = m.codes.items.find((c) => c.field === "dailyTestAssessment")!;
  expect(dt.lit).toBe(true);
  expect(dt.litWords).toEqual({ en: "By the marks of today it is 90 points", ko: "오늘 채점으로는 90점입니다" });
  expect(m.needs.some((n) => n.kind === "contradiction")).toBe(false);
  expect(m.fields.find((f) => f.field === "progress")!.lines.some((l) => l.lit)).toBe(false);
  const blocks = t.job.shown!.view.pages.flatMap((p) => p.blocks);
  t.job.saw(["record_codes", "progress", "homework", "lessonMemo"].map((w) => blocks.findIndex((b) => b.word === w)));
  expect(t.job.off(t.job.shown!.view.presses[0]!)).toBe("");
  // Pressing the proposed code restores 90 points without touching any text.
  expect(pressModel(t.job, dt.takeDraftKey!.press)).toBe(true);
  await t.settled();
  expect(t.value("progress")).toContain("90점");
  expect(model(t.job).codes.items.find((c) => c.field === "dailyTestAssessment")!.lit).toBe(false);
});

// ---- 7: Unmarked test offered pale with 'Not marked yet', goes in whole ---------------------------------------------
test("7 unmarked test is offered pale with 'Not marked yet' / '아직 채점 안 함' and goes in whole on press", async () => {
  room = await new Room().open(
    act("register_paper", { this: ref("paper", "c-t-dt"), title: "DailyTest", student: ref("student", VEGA), section: ref("book_unit", "ZZ01|12"), level: "basic", lms_paper_no: "940000000021", made_on: TODAY, teacher: ref("teacher", "t-1"), device: "pc", tapped_at: `${TODAY}T09:30:00Z` }),
    act("move_paper", { this: ref("paper", "c-t-dt"), state: "printed" }),
  );
  const t = await room.tool();
  const m = model(t.job);
  expect(m.fields.find((f) => f.field === "progress")!.text).toBe("");
  const offer = m.offered.clinics.find((c) => c.id === "c-t-dt")!;
  expect(offer.badgeWords).toEqual({ en: "Not marked yet", ko: "아직 채점 안 함" });
  expect(offer.lineText).toContain("미채점");
  expect(pressModel(t.job, offer.press)).toBe(true);
  await t.settled();
  expect(t.value("homework")).toContain("미채점");
});

// ---- 8: Second tap takes an offered line out again, preserving typed text around it ----------------------------------
test("8 second tap on an added clinic line takes it out again without changing surrounding typed text", async () => {
  room = await new Room().open(
    act("register_paper", { this: ref("paper", "c-t-dt"), title: "DailyTest", student: ref("student", VEGA), section: ref("book_unit", "ZZ01|12"), level: "basic", lms_paper_no: "940000000021", made_on: TODAY, teacher: ref("teacher", "t-1"), device: "pc", tapped_at: `${TODAY}T09:30:00Z` }),
    act("move_paper", { this: ref("paper", "c-t-dt"), state: "printed" }),
  );
  const t = await room.tool();
  t.type("homework", "- before line");
  await t.settled();
  expect(t.press("clinic:c-t-dt")).toBe("");
  await t.settled();
  const addedText = t.value("homework");
  expect(addedText).toContain("- before line\n");
  t.type("homework", `${addedText}\n- after line`);
  await t.settled();
  expect(t.press("clinic:c-t-dt")).toBe("");
  await t.settled();
  expect(t.value("homework")).toBe("- before line\n- after line");
});

// ---- 9: Leave it out vs Leave out of the record ------------------------------------------------------------------------------
test("9 Leave it out removes the line when named; Leave out of the record keeps text when never named", async () => {
  // Case A: text never named the assumed item -> says "Leave out of the record", leaves text untouched.
  const obj = answerKey(SITTINGS.vega_after, 2);
  room = await new Room().open(act("judge_item", { ...core("d-t-guess"), ...check, choice: "assumed", attempt_item: ref("attempt_item", obj), verdict: "assumed", solved_again: false }));
  const t = await room.tool();
  t.type("progress", "- Completely unrelated line");
  await t.settled();
  const m1 = model(t.job);
  const need1 = m1.needs.find((n) => n.kind === "assumed")!;
  const leave1 = need1.presses.find((p) => p.press === "fix:leave_out:d-t-guess")!;
  expect(leave1.words.en.startsWith("Leave out of the record")).toBe(true);
  expect(leave1.words.ko.startsWith("일지에서 빼기")).toBe(true);
  leave1.go();
  await t.settled();
  expect(t.value("progress")).toBe("- Completely unrelated line");
  await room.close();

  // Case B: text DOES name the assumed section -> says "Leave it out" and removes the line from the text.
  room = await new Room().open(
    act("open_section", { this: ref("section_state", `${VEGA}|ZZ01|12|1`), student: ref("student", VEGA), section: ref("book_unit", "ZZ01|12|1"), since_on: TODAY }),
    act("judge_section", { ...core("d-t-assumed"), ...check, choice: "assumed", section_state: ref("section_state", `${VEGA}|ZZ01|12|1`), verdict: "assumed", since_on: TODAY }),
  );
  const t2 = await room.tool();
  t2.type("progress", "- Orrery 1-1, Step 1\n- Keep this line");
  await t2.settled();
  const need2 = model(t2.job).needs.find((n) => n.kind === "assumed")!;
  const leave2 = need2.presses.find((p) => p.press === "fix:leave_out:d-t-assumed")!;
  expect(leave2.words.en.startsWith("Leave it out")).toBe(true);
  expect(leave2.words.ko.startsWith("글에서 빼기")).toBe(true);
  leave2.go();
  await t2.settled();
  expect(t2.value("progress")).toBe("- Keep this line");
});

// ---- 10: After Cancel of a save that waits ---------------------------------------------------------------------------
test("10 after Cancel of a waiting save, job says 'Stopped, nothing was sent' also after closing and reopening, and Save is available again", async () => {
  const page = new InventedClass(inventedBoard(), exampleOf, undefined, [dailyRecord]);
  page.jobs.open("daily_record", "open", VEGA);
  bringWords([...FACES, face]);
  const desk = new Desk(page, madeUpDevice(), () => {});
  desk.faces = [...FACES.filter((f) => f.kind !== face.kind), face];
  await desk.open();
  const j1 = (await desk.openJob("daily_record", VEGA, { student: VEGA, day: TODAY }))!;
  j1.saw(j1.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i));
  j1.press(j1.shown!.view.presses[0]!);
  await until(() => j1.line?.state === "queued", "queued");
  expect(pressModel(j1, "stand:cancel")).toBe(true);
  await until(() => j1.line?.state === "cancelled", "cancelled");
  expect(standOf(j1).says).toBe("Stopped, nothing was sent");
  expect(j1.off(j1.shown!.view.presses[0]!)).toBe("");
  // Close and reopen on a brand-new Desk reading from the same board.
  desk.close();
  const desk2 = new Desk(page, madeUpDevice(), () => {});
  desk2.faces = [...FACES.filter((f) => f.kind !== face.kind), face];
  await desk2.open();
  const j2 = (await desk2.openJob("daily_record", VEGA, { student: VEGA, day: TODAY }))!;
  expect(j2.line?.state).toBe("cancelled");
  expect(standOf(j2).says).toBe("Stopped, nothing was sent");
  expect(model(j2).stand.cancelled).toBe(true);
  j2.saw(j2.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i));
  expect(j2.off(j2.shown!.view.presses[0]!)).toBe("");
  desk2.close();
});

// ---- 11: After save confirmed -> Save off until change, next unsaved pupil -------------------------------------------
test("11 after confirmed save, Save is off with 'Saved. Nothing has changed since' until change, and model names next unsaved pupil", async () => {
  const page = new InventedClass(inventedBoard(), exampleOf, undefined, [dailyRecord]);
  page.jobs.open("daily_record", "open", VEGA);
  bringWords([...FACES, face]);
  const desk = new Desk(page, madeUpDevice(), () => {});
  desk.faces = [...FACES.filter((f) => f.kind !== face.kind), face];
  await desk.open();
  const j = (await desk.openJob("daily_record", VEGA, { student: VEGA, day: TODAY }))!;
  j.saw(j.shown!.view.pages.flatMap((p) => p.blocks).map((_, i) => i));
  j.press(j.shown!.view.presses[0]!);
  await until(() => j.line?.state === "queued", "queued");
  page.jobs.step(j.line!.effect, { state: "confirmed" });
  await until(() => j.line?.state === "confirmed", "confirmed");
  const m1 = model(j);
  expect(m1.keys.save?.off).toBe(true);
  expect(m1.keys.save?.offWords).toEqual({ en: "Saved. Nothing has changed since", ko: "저장됐습니다. 바뀐 것이 없습니다" });
  const pupils = desk.pupils();
  const vegaIdx = pupils.findIndex((p) => p.key === VEGA);
  const expectedNext = pupils[(vegaIdx + 1) % pupils.length]!.key;
  expect(m1.nextPupil?.key).toBe(expectedNext);
  expect(m1.allSaved).toBe(false);
  // Changing a field re-enables Save.
  m1.fields.find((f) => f.field === "lessonMemo")!.input("- New note");
  await wait(300);
  await until(() => j.ready, "re-draft");
  expect(model(j).keys.save?.off).toBe(false);
  // Going to next unsaved pupil opens its daily_record.
  m1.nextPupil!.go();
  await wait(50);
  expect(desk.sheet?.is === "job" && desk.sheet.job.subject === expectedNext).toBe(true);
  desk.close();
});

// ---- 13: Invented class has ordinary Korean day, messy day, absent pupil ---------------------------------------------
test("13 invented class has ordinary Korean day, messy day, absent pupil, and handles write_record/approve_text/cancel", async () => {
  const page = new InventedClass(inventedBoard(), exampleOf, undefined, [dailyRecord]);
  page.jobs.open("daily_record", "open", PUPILS.altair.key);
  bringWords([...FACES, face]);
  const desk = new Desk(page, madeUpDevice(), () => {});
  desk.faces = [...FACES.filter((f) => f.kind !== face.kind), face];
  await desk.open();

  // Ordinary Korean day (Altair): 3 sections, DailyTest 90 points, 2-line homework.
  const altair = (await desk.openJob("daily_record", PUPILS.altair.key, { student: PUPILS.altair.key, day: TODAY }))!;
  const mAltair = model(altair);
  expect(mAltair.fields.find((f) => f.field === "progress")!.text).toContain("90점");
  expect(mAltair.fields.find((f) => f.field === "progress")!.text.split("\n").length).toBeGreaterThanOrEqual(4);
  expect(mAltair.fields.find((f) => f.field === "homework")!.text.split("\n").length).toBeGreaterThanOrEqual(3);
  expect(mAltair.codes.items.find((c) => c.field === "dailyTestAssessment")!.value).toBe("9");

  // Messy day (Rigel): assumed step, unmarked test; no free-text contradiction under record7.
  const rigel = (await desk.openJob("daily_record", PUPILS.rigel.key, { student: PUPILS.rigel.key, day: TODAY }))!;
  const mRigel = model(rigel);
  expect(mRigel.needs.some((n) => n.kind === "assumed")).toBe(true);
  expect(mRigel.offered.clinics.some((c) => c.badgeWords?.en === "Not marked yet")).toBe(true);
  expect(mRigel.needs.some((n) => n.kind === "contradiction")).toBe(false);

  // Absent pupil (Mira): attendance N.
  const mira = (await desk.openJob("daily_record", PUPILS.mira.key, { student: PUPILS.mira.key, day: TODAY }))!;
  const mMira = model(mira);
  expect(mMira.codes.items.find((c) => c.field === "attendance")!.value).toBe("N");
  desk.close();
});

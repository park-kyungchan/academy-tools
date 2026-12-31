/**
 * K35 attack 1: service dies and starts again after every single kind of press of the evening.
 * Verifies nothing kept is lost, nothing is done twice, `presses` records each tap once,
 * and what was under way is reported truthfully. Also attacks `#putAside` when an unsure press
 * actually stood in the store (service/presses.ts:227-232).
 */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { approvalDigest } from "../../contract/effect/approval.ts";
import { HOMEWORK, itemKey, NEXT_LESSON, PUPILS, SITTINGS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { checkKey, decisionKey, effectKey, homeworkKey, paperKey, recordKey, stepKey, stuckKey, textKey } from "../../contract/keys.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { Both, SAID } from "../../runner/tests/both.ts";
import { House, memory, until } from "../../service/tests/house.ts";
import { StoreAway } from "../../service/store.ts";

setDefaultTimeout(120_000);
const boths: Both[] = [];
const houses: House[] = [];
afterEach(async () => {
  for (const b of boths.splice(0)) await b.close();
  for (const h of houses.splice(0)) await h.close();
});
afterAll(sweep);

const JUDGED = { ...SAID, options: ["done", "open"], expected: "wrong items solved", check_on: NEXT_LESSON } as const;
const lineCountOf = (text: string, tap: string): number =>
  text.split("\n").filter((l) => l.includes(`"tap":"${tap}"`)).length;

test("K35-1 restart after every kind of evening press keeps everything once and reports open effects truthfully", async () => {
  const b = new Both();
  boths.push(b);
  const vegaKey = PUPILS.vega.key, miraKey = PUPILS.mira.key;
  const vegaAt = `${PUPILS.vega.lms}|${TODAY}`;
  b.tests = [];
  b.world.rows[vegaAt] = {};
  await b.open();

  const restartService = async (): Promise<void> => {
    await b.service.stop();
    await b.serve();
    await b.until("service ready", async () => (await b.board()).store === "here");
  };

  // 1) check_homework
  const hwTap = "k35-r1-check-hw";
  expect(await b.press({
    do: "check_homework", tap: hwTap, homework: HOMEWORK.vega,
    all_done: false, not_done: ["Common divisors, step 2, items 1 to 8"], done_percent: 0, grade: "1", blind: false,
  }, [`homework:${HOMEWORK.vega}`])).toMatchObject({ is: "kept" });
  await restartService();
  expect(b.store.m.get("homework", HOMEWORK.vega)?.props["state"]).toBe("checked");
  expect(b.store.m.get("homework_check", checkKey(hwTap))?.props["grade"]).toBe("1");
  expect(lineCountOf(b.read("presses"), hwTap)).toBe(1);

  // 2) keep_step
  const stepTap = "k35-r1-keep-step";
  expect(await b.press({
    do: "keep_step", tap: stepTap, student: vegaKey, unit: "ZZ01|12", step: "blank_test", done: true, on: TODAY,
  })).toMatchObject({ is: "kept" });
  await restartService();
  expect(b.store.m.get("lesson_step", stepKey(stepTap))?.props["done"]).toBe(true);
  expect(lineCountOf(b.read("presses"), stepTap)).toBe(1);

  // 3) note_stuck
  const stuckTap = "k35-r1-stuck";
  expect(await b.press({
    do: "note_stuck", tap: stuckTap, student: vegaKey, concept: "Difference divides GCD", level: "partly", unit: "ZZ01|12", on: TODAY, ask_on: NEXT_LESSON,
  })).toMatchObject({ is: "kept" });
  await restartService();
  expect(b.store.m.get("stuck_point", stuckKey(stuckTap))?.props["open"]).toBe(true);
  expect(lineCountOf(b.read("presses"), stuckTap)).toBe(1);

  // 4) choose_clinic
  const clinicTap = "k35-r1-clinic";
  expect(await b.press({
    do: "choose_clinic", tap: clinicTap, decided: JUDGED, student: miraKey, kind: "wrong_items",
    occasion: "book_or_lesson", title: "K35 Restart Clinic", sources: [SITTINGS.mira_mid],
    items: [itemKey(5)], types: [], dropped: [], on: TODAY,
  })).toMatchObject({ is: "kept" });
  await restartService();
  expect(b.store.m.get("paper", paperKey(clinicTap))?.props["state"]).toBe("chosen");
  expect(b.store.m.get("lesson_decision", decisionKey(clinicTap))).not.toBeNull();
  expect(lineCountOf(b.read("presses"), clinicTap)).toBe(1);

  // 5) request_effect(print) — kept queued across restart, then confirmed once
  const printDraft = await b.view("print", { subject: miraKey, student: miraKey, day: TODAY, thing: paperKey(clinicTap), paper: paperKey(clinicTap), papers: [paperKey(clinicTap)] }, { printer: "bench", copies: 1 });
  const printTap = "k35-r1-print";
  expect(await b.send(printDraft, printTap)).toMatchObject({ is: "kept", effect: effectKey(printTap) });
  await restartService();
  expect((await b.board()).rows.find((r) => r.part === "effect" && r.key === effectKey(printTap))?.state).toBe("queued");
  expect((await b.board()).effects_waiting).toBe(1);
  // Retrying the same tap after restart returns kept(again: true) without duplicating.
  expect(await b.send(printDraft, printTap)).toMatchObject({ is: "kept", again: true, effect: effectKey(printTap) });
  await b.live(60, () => b.effect(printTap).state === "confirmed");
  expect(b.ran("print apply")).toBe(1);
  expect(lineCountOf(b.read("presses"), printTap)).toBe(1);

  // 6) set_homework
  const nextHwTap = "k35-r1-set-hw";
  expect(await b.press({
    do: "set_homework", tap: nextHwTap, decided: JUDGED, student: vegaKey, given_on: TODAY, due_on: NEXT_LESSON,
    text: `- ${NEXT_LESSON}까지\n- Common divisors, step 2, 4문항`, units: ["ZZ01|12|2"], item_count: 4, free_days: 4,
  })).toMatchObject({ is: "kept" });
  await restartService();
  expect(b.store.m.get("homework", homeworkKey(nextHwTap))?.props["state"]).toBe("given");
  expect(lineCountOf(b.read("presses"), nextHwTap)).toBe(1);

  // 7) write_record
  const writeTap = "k35-r1-write-rec";
  const recId = `lesson_record:${recordKey(vegaKey, TODAY)}`;
  expect(await b.press({
    do: "write_record", tap: writeTap, student: vegaKey, day: TODAY,
    text: { progress: "Common divisors step 2", homework: `- ${NEXT_LESSON}까지\n- step 2`, lesson_memo: "Steady", attendance: "Y" },
    own_fields: ["progress", "homework", "lesson_memo", "attendance"],
  }, [recId])).toMatchObject({ is: "kept" });
  await restartService();
  expect(b.store.m.get("lesson_record", recordKey(vegaKey, TODAY))?.props["lesson_memo"]).toBe("Steady");
  expect(lineCountOf(b.read("presses"), writeTap)).toBe(1);

  // 8) approve_text(daily_record) — dies while queued, still truthfully queued after restart, saves once
  const drDraft = await b.record({ student: vegaKey, day: TODAY }, "k35-r1-dr-fill");
  const drTap = "k35-r1-save-dr";
  expect(await b.send(drDraft, drTap)).toMatchObject({ is: "kept", effect: effectKey(drTap) });
  await restartService();
  expect((await b.board()).rows.find((r) => r.part === "effect" && r.key === effectKey(drTap))?.state).toBe("queued");
  await b.live(60, () => b.effect(drTap).state === "confirmed");
  expect(b.ran("dailyrecord apply")).toBe(1);
  expect(lineCountOf(b.read("presses"), drTap)).toBe(1);

  // 9) approve_text(study_report) — dies while queued, confirms once
  const srDraft = await b.view("study_report", { student: vegaKey, day: TODAY }, { total: "A" });
  const srTap = "k35-r1-save-sr";
  expect(await b.send(srDraft, srTap)).toMatchObject({ is: "kept", effect: effectKey(srTap) });
  await restartService();
  expect((await b.board()).rows.find((r) => r.part === "effect" && r.key === effectKey(srTap))?.state).toBe("queued");
  await b.live(60, () => b.effect(srTap).state === "confirmed");
  expect(b.ran("studyreport save")).toBe(1);
  expect(lineCountOf(b.read("presses"), srTap)).toBe(1);

  // 10) approve_text(alimtalk) — dies during 60s window, still queued, confirms once
  const atDraft = await b.view("alimtalk", { student: vegaKey, day: TODAY });
  const atTap = "k35-r1-send-at";
  expect(await b.send(atDraft, atTap)).toMatchObject({ is: "kept", effect: effectKey(atTap) });
  await restartService();
  expect((await b.board()).rows.find((r) => r.part === "effect" && r.key === effectKey(atTap))?.state).toBe("queued");
  await b.live(120, () => b.effect(atTap).state === "confirmed");
  expect(b.ran("alimtalk send")).toBe(1);
  expect(lineCountOf(b.read("presses"), atTap)).toBe(1);
});

test("K35-1 restart before unawaited journal.end(t) flushes a kept press does not lose or double it", async () => {
  const b = new Both();
  boths.push(b);
  await b.open();
  const tapsPath = join(b.settings.state, "taps.jsonl");
  const journal = b.service.presses.o.journal;
  const realEnd = journal.end.bind(journal);
  let captured = "";
  const tap = "k35-r1-midflush";

  // Delay journal.end for the kept press to simulate SIGKILL before the unawaited append hits disk (service/presses.ts:185).
  let ended: Promise<void> | undefined;
  journal.end = (t, sync = false) => {
    const p = (async () => {
      if (t.tap === tap) {
        captured = readFileSync(tapsPath, "utf8");
        await Bun.sleep(50);
      }
      await realEnd(t, sync);
    })();
    if (t.tap === tap) ended = p;
    return p;
  };

  try {
    expect(await b.press({
      do: "note_stuck", tap, student: PUPILS.vega.key, concept: "Unflushed stuck note", level: "partly", unit: "ZZ01|12", on: TODAY, ask_on: NEXT_LESSON,
    })).toMatchObject({ is: "kept" });
    expect(captured).not.toBe("");
    expect(captured).not.toContain('"answer"');
  } finally {
    await ended;
  }

  await b.service.stop();
  writeFileSync(tapsPath, captured);
  await b.serve();
  await b.until("replayed after mid-flush kill", () => b.service.presses.waiting === 0);
  expect(b.store.m.get("stuck_point", stuckKey(tap))?.props["concept"]).toBe("Unflushed stuck note");
  expect(lineCountOf(b.read("presses"), tap)).toBe(1);
  // Retrying returns kept again.
  expect(await b.press({
    do: "note_stuck", tap, student: PUPILS.vega.key, concept: "Unflushed stuck note", level: "partly", unit: "ZZ01|12", on: TODAY, ask_on: NEXT_LESSON,
  })).toMatchObject({ is: "kept", again: true });
});

function readPressLine(h: House, tap: string): { tap?: string; effect?: string } | undefined {
  const pressesFile = readFileSync(join(h.settings.state, "presses"), "utf8");
  return pressesFile.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { tap?: string; effect?: string }).find((l) => l.tap === tap);
}

/** The batch goes in, and its answer is lost `times` times; the engine answers the next one. */
function makeDeafAfterApply(h: House, tap: string, times = 3): void {
  const ont = h.behind.store;
  const origBatch = ont.batch.bind(ont);
  let appliedOnce = false, lost = 0;
  ont.batch = async (batch) => {
    if (batch.request_id === tap && lost < times) {
      lost++;
      if (!appliedOnce) {
        appliedOnce = true;
        await origBatch(batch);
      }
      throw new StoreAway("store_failure", false);
    }
    return origBatch(batch);
  };
}

async function drivePutAside(h: House, tap: string): Promise<void> {
  await until(`putAside checks #stands and resolves ${tap}`, async () => {
    if (h.service.presses.waiting > 0 && h.service.presses.away) h.service.presses.here();
    return h.service.presses.waiting === 0;
  }, 5000);
}

test("K35-1 putAside finding an unsure daily_record save standing in store answers whole with effect id and revisions", async () => {
  const h = await new House((x) => memory(x.clock)).open();
  houses.push(h);
  const recId = `lesson_record:${recordKey(PUPILS.altair.key, TODAY)}`;
  expect(await h.press(pressSchema.parse({
    do: "write_record", tap: "k35-r1-pa-write", at: timeAt(1), device: "pc", saw: { [recId]: "" },
    student: PUPILS.altair.key, day: TODAY, text: { progress: "- Linear eq", homework: "- step 1", lesson_memo: "", attendance: "Y" },
  }))).toMatchObject({ is: "kept" });

  const saveTap = "k35-r1-pa-save";
  makeDeafAfterApply(h, saveTap);

  const baseSave = {
    do: "approve_text" as const, tap: saveTap, at: timeAt(2), device: "pc" as const, saw: { [recId]: h.revision(recId) },
    decided: SAID, kind: "daily_record" as const, subject: PUPILS.altair.key, student: PUPILS.altair.key, day: TODAY,
    recipient: "lms:record", base: "", content: { progress: "- Linear eq", homework: "- step 1", lessonMemo: "", attendance: "Y" },
    decisions: [], sittings: [], pages_shown: 1,
  };
  const digest = approvalDigest({ ...baseSave, thing: "" });
  const savePress = pressSchema.parse({ ...baseSave, digest });
  await h.again({
    draft: () => ({ job: "daily_record", digest, pages: 1, stops: [], decisions: [], sittings: [] }),
  });

  expect(await h.press(savePress)).toMatchObject({ is: "not_kept", tap: saveTap });
  await drivePutAside(h, saveTap);

  const eId = effectKey(saveTap);
  expect(readPressLine(h, saveTap)?.effect).toBe(eId);
  const retry = await h.press(savePress);
  expect(retry).toMatchObject({
    is: "kept", again: true, effect: eId,
    revisions: {
      [recId]: h.revision(recId),
      [`lesson_decision:${decisionKey(saveTap)}`]: h.revision(`lesson_decision:${decisionKey(saveTap)}`),
      [`text_version:${textKey(saveTap)}`]: h.revision(`text_version:${textKey(saveTap)}`),
      [`effect:${eId}`]: h.revision(`effect:${eId}`),
    },
  });
});

test("K35-1 putAside finding an unsure print request standing in store answers whole with effect id and revisions", async () => {
  const h = await new House((x) => memory(x.clock)).open();
  houses.push(h);
  const printTap = "k35-r1-pa-print";
  makeDeafAfterApply(h, printTap);

  const basePrint = {
    do: "request_effect" as const, tap: printTap, at: timeAt(2), device: "pc" as const, saw: {},
    kind: "print" as const, subject: PUPILS.altair.key, student: PUPILS.altair.key, thing: "x", papers: [],
    day: TODAY, recipient: "printer:bench", base: "", content: { printer: "bench", copies: 1 }, sheets_total: 1, pages_shown: 1,
  };
  const digest = approvalDigest(basePrint);
  const printPress = pressSchema.parse({ ...basePrint, digest });
  await h.again({
    draft: () => ({ job: "print", digest, pages: 1, stops: [], decisions: [], sittings: [] }),
  });

  expect(await h.press(printPress)).toMatchObject({ is: "not_kept", tap: printTap });
  await drivePutAside(h, printTap);

  const eId = effectKey(printTap);
  expect(readPressLine(h, printTap)?.effect).toBe(eId);
  expect(await h.press(printPress)).toMatchObject({
    is: "kept", again: true, effect: eId,
    revisions: { [`effect:${eId}`]: h.revision(`effect:${eId}`) },
  });
});

test("K35-1 putAside finding an unsure alimtalk message standing in store answers whole with effect id and revisions", async () => {
  const h = await new House((x) => memory(x.clock)).open();
  houses.push(h);
  const msgTap = "k35-r1-pa-msg";
  makeDeafAfterApply(h, msgTap);

  const baseMsg = {
    do: "approve_text" as const, tap: msgTap, at: timeAt(2), device: "pc" as const, saw: {},
    decided: SAID, kind: "alimtalk" as const, subject: PUPILS.altair.key, student: PUPILS.altair.key, day: TODAY,
    recipient: "alimtalk:parent", base: "", content: { body: "Lesson update" },
    decisions: [], sittings: [], pages_shown: 1,
  };
  const digest = approvalDigest({ ...baseMsg, thing: "" });
  const msgPress = pressSchema.parse({ ...baseMsg, digest });
  await h.again({
    draft: () => ({ job: "alimtalk", digest, pages: 1, stops: [], decisions: [], sittings: [] }),
  });

  expect(await h.press(msgPress)).toMatchObject({ is: "not_kept", tap: msgTap });
  await drivePutAside(h, msgTap);

  const eId = effectKey(msgTap);
  expect(readPressLine(h, msgTap)?.effect).toBe(eId);
  expect(await h.press(msgPress)).toMatchObject({
    is: "kept", again: true, effect: eId,
    revisions: {
      [`lesson_decision:${decisionKey(msgTap)}`]: h.revision(`lesson_decision:${decisionKey(msgTap)}`),
      [`text_version:${textKey(msgTap)}`]: h.revision(`text_version:${textKey(msgTap)}`),
      [`effect:${eId}`]: h.revision(`effect:${eId}`),
    },
  });
});

test("K35-1 putAside with an engine that never answers this press again: the message is named all the same, without revisions", async () => {
  const h = await new House((x) => memory(x.clock)).open();
  houses.push(h);
  const msgTap = "k35-r1-pa-deaf";
  makeDeafAfterApply(h, msgTap, Infinity);

  const baseMsg = {
    do: "approve_text" as const, tap: msgTap, at: timeAt(2), device: "pc" as const, saw: {},
    decided: SAID, kind: "alimtalk" as const, subject: PUPILS.altair.key, student: PUPILS.altair.key, day: TODAY,
    recipient: "alimtalk:parent", base: "", content: { body: "Deaf update" },
    decisions: [], sittings: [], pages_shown: 1,
  };
  const digest = approvalDigest({ ...baseMsg, thing: "" });
  const msgPress = pressSchema.parse({ ...baseMsg, digest });
  await h.again({
    draft: () => ({ job: "alimtalk", digest, pages: 1, stops: [], decisions: [], sittings: [] }),
  });

  expect(await h.press(msgPress)).toMatchObject({ is: "not_kept", tap: msgTap });
  await drivePutAside(h, msgTap);
  expect(h.service.presses.aside).toEqual([]);
  expect(readPressLine(h, msgTap)?.effect).toBe(effectKey(msgTap));
  const again = await h.press(msgPress);
  expect(again).toMatchObject({ is: "kept", again: true, effect: effectKey(msgTap) });
  expect(again).toHaveProperty("revisions", {});
});

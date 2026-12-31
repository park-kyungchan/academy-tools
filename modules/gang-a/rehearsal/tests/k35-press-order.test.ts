/**
 * K35 attack 2: duplicate, late, wrong-order, two-device presses, and a late press after the pupil moved
 * from Part 1 to Part 2 (`join_class`).
 */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { HOMEWORK, NEXT_LESSON, PUPILS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { enrollmentKey, recordKey, sectionStateKey } from "../../contract/keys.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import { House, until } from "../../service/tests/house.ts";

setDefaultTimeout(60_000);
const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });
afterAll(sweep);

const open = async (): Promise<House> => { const h = new House(); houses.push(h); return await h.open(); };
const SAID = { proposal_by: "nobody", seen: [], options: ["done", "open"], blind: false, on_paper_first: false, expected: "holds", check_on: NEXT_LESSON } as const;

test("K35-2 same tap arriving concurrently and late returns kept(again:true) once, and changed payload is refused", async () => {
  const h = await open();
  const hwId = `homework:${HOMEWORK.vega}`;
  const p = pressSchema.parse({
    do: "check_homework", tap: "k35-p2-dup-hw", at: timeAt(1), device: "pc", saw: { [hwId]: h.revision(hwId) },
    homework: HOMEWORK.vega, all_done: false, not_done: ["Step 2"], done_percent: 50, grade: "2", blind: false,
  });

  const concurrent = await Promise.all(Array.from({ length: 6 }, () => h.press(p)));
  expect(concurrent.every((a) => a.is === "kept")).toBe(true);
  expect(concurrent.filter((a) => a.is === "kept" && !a.again)).toHaveLength(1);

  // Arrives late (20 minutes later) with identical payload -> still kept(again:true).
  h.min += 20;
  expect(await h.press(p)).toMatchObject({ is: "kept", again: true });
  // Same tap id with different payload (different grade or device) -> refused request_id_reused.
  expect(await h.press(pressSchema.parse({ ...p, grade: "4" }))).toMatchObject({ is: "refused", code: "request_id_reused" });
  expect(await h.press({ ...p, device: "phone" })).toMatchObject({ is: "refused", code: "request_id_reused" });
});

test("K35-2 two devices pressing different taps on the same homework and record: second gets changed_since, never silently overwrites", async () => {
  const h = await open();
  const hwId = `homework:${HOMEWORK.altair}`;
  const r0 = h.revision(hwId);

  const pc = pressSchema.parse({
    do: "check_homework", tap: "k35-p2-hw-pc", at: timeAt(1), device: "pc", saw: { [hwId]: r0 },
    homework: HOMEWORK.altair, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false,
  });
  const phone = pressSchema.parse({
    do: "check_homework", tap: "k35-p2-hw-phone", at: timeAt(2), device: "phone", saw: { [hwId]: r0 },
    homework: HOMEWORK.altair, all_done: false, not_done: ["Step 2"], done_percent: 0, grade: "1", blind: false,
  });

  expect(await h.press(pc)).toMatchObject({ is: "kept" });
  expect(await h.press(phone)).toMatchObject({ is: "question", code: "changed_since" });
  expect(h.behind.play.get("homework", HOMEWORK.altair)?.props["grade"]).toBe("4");

  // Same race on lesson_record between PC and phone.
  const recKey = recordKey(PUPILS.altair.key, TODAY), recId = `lesson_record:${recKey}`;
  const rec0 = h.revision(recId);
  expect(await h.press(pressSchema.parse({
    do: "write_record", tap: "k35-p2-rec-pc", at: timeAt(3), device: "pc", saw: { [recId]: rec0 },
    student: PUPILS.altair.key, day: TODAY, text: { lesson_memo: "PC memo" }, own_fields: ["lesson_memo"],
  }))).toMatchObject({ is: "kept" });
  expect(await h.press(pressSchema.parse({
    do: "write_record", tap: "k35-p2-rec-ph", at: timeAt(4), device: "phone", saw: { [recId]: rec0 },
    student: PUPILS.altair.key, day: TODAY, text: { lesson_memo: "Phone memo" }, own_fields: ["lesson_memo"],
  }))).toMatchObject({ is: "question", code: "changed_since" });
  expect(h.behind.play.get("lesson_record", recKey)?.props["lesson_memo"]).toBe("PC memo");
});

test("K35-2 wrong-order correction arrives before the press it claims to supersede and is refused", async () => {
  const h = await open();
  const hwId = `homework:${HOMEWORK.vega}`;
  // Attempting correction on an unchecked homework is refused (`correction_of_nothing`).
  expect(await h.press(pressSchema.parse({
    do: "check_homework", tap: "k35-p2-early-corr", at: timeAt(1), device: "pc", saw: { [hwId]: h.revision(hwId) },
    homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "4", correction: "typo", blind: false,
  }))).toMatchObject({ is: "refused", code: "correction_of_nothing" });

  // Late uncheck arrives after the check was already sent from another device with stale saw.
  const secKey = sectionStateKey(PUPILS.mira.key, "ZZ01|12|1"), secId = `section_state:${secKey}`;
  const sec0 = h.revision(secId);
  expect(await h.press(pressSchema.parse({
    do: "judge_section", tap: "k35-p2-sec-1", at: timeAt(2), device: "pc", saw: { [secId]: sec0 },
    decided: SAID, section_state: secKey, verdict: "assumed", on: TODAY, with_items: [],
  }))).toMatchObject({ is: "kept" });
  // Outbox from offline phone still carrying sec0 receives a question, never overwrites.
  const late = pressSchema.parse({
    do: "judge_section", tap: "k35-p2-sec-2", at: timeAt(1), device: "phone", saw: { [secId]: sec0 },
    decided: SAID, section_state: secKey, verdict: "open", on: TODAY, with_items: [],
  });
  const res = (await (await h.ask("/api/outbox", { body: { taps: [late] } })).json()) as { answers: PressAnswer[] };
  expect(res.answers[0]).toMatchObject({ is: "question", code: "changed_since" });
  expect(h.behind.play.get("section_state", secKey)?.props["state"]).toBe("assumed");
});

test("K35-2 after pupil moves from Part 1 to Part 2 via join_class, board updates cleanly and late Part 1 press stays with the pupil", async () => {
  const h = await open();
  const vega = PUPILS.vega;
  const oldEnr = enrollmentKey(vega.key, TEACHER, vega.from);
  const p1 = await h.page(1).come(), p2 = await h.page(2).come();
  await until("both boards loaded", () => p1.rows.size > 0 && p2.rows.size > 0);
  expect(p1.rows.has(`pupil|${vega.key}`)).toBe(true);
  expect(p2.rows.has(`pupil|${vega.key}`)).toBe(false);

  // Move Vega from Part 1 -> Part 2 starting TODAY.
  expect(await h.press(pressSchema.parse({
    do: "join_class", tap: "k35-p2-move-vega", at: timeAt(1), device: "pc",
    saw: { [`student:${vega.key}`]: h.revision(`student:${vega.key}`), [`enrollment:${oldEnr}`]: h.revision(`enrollment:${oldEnr}`) },
    student: vega.key, ends: oldEnr, class_label: "Part 2", part: 2, weekdays: ["mon", "wed"], from_on: TODAY,
  }))).toMatchObject({ is: "kept" });

  await until("Vega moved from Part 1 board to Part 2 board", () => !p1.rows.has(`pupil|${vega.key}`) && p2.rows.has(`pupil|${vega.key}`));

  // Late offline phone press from before the move checks Vega's homework (revision unchanged).
  const hwId = `homework:${HOMEWORK.vega}`;
  expect(await h.press(pressSchema.parse({
    do: "check_homework", tap: "k35-p2-late-hw", at: timeAt(0), device: "phone", saw: { [hwId]: h.revision(hwId) },
    homework: HOMEWORK.vega, all_done: true, not_done: [], done_percent: 100, grade: "4", blind: false,
  }))).toMatchObject({ is: "kept" });

  // Must appear on Part 2 ONLY, never resurrect Vega on Part 1.
  await until("homework state appears on Part 2 board", () => p2.rows.get(`homework|${HOMEWORK.vega}`)?.state === "checked");
  expect(p1.rows.has(`pupil|${vega.key}`)).toBe(false);
  expect(p1.rows.has(`homework|${HOMEWORK.vega}`)).toBe(false);
  // Attempting a duplicate enrollment for the same teacher on the same day is refused.
  expect(await h.press(pressSchema.parse({
    do: "join_class", tap: "k35-p2-dup-enr", at: timeAt(2), device: "pc",
    saw: { [`student:${vega.key}`]: h.revision(`student:${vega.key}`) },
    student: vega.key, class_label: "Part 1", part: 1, weekdays: ["mon", "wed"], from_on: TODAY,
  }))).toMatchObject({ is: "refused", code: "in_class_already" });
});

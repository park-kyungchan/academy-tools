/**
 * K35 attack 3: LMS answers slowly, not at all, with a refusal, or saved although the answer was lost.
 * Verifies daily_record save, print, and alimtalk happen at most once or become `uncertain`,
 * never twice and never silently confirmed/refused.
 */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { itemKey, PUPILS, SITTINGS, TODAY } from "../../contract/invented/class.ts";
import { reportForm } from "../../contract/invented/report.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { paperKey, recordKey } from "../../contract/keys.ts";
import { Both, JUDGED } from "../../runner/tests/both.ts";
import { row } from "../../runner/tests/presses.ts";

setDefaultTimeout(120_000);
const boths: Both[] = [];
afterEach(async () => { for (const b of boths.splice(0)) await b.close(); });
afterAll(sweep);

const VEGA = { student: PUPILS.vega.key, day: TODAY };
const AT = `${PUPILS.vega.lms}|${TODAY}`;

async function prepareDailyRecord(b: Both, tap: string): Promise<void> {
  await b.press({
    do: "write_record", tap: `${tap}-w`, student: PUPILS.vega.key, day: TODAY,
    text: { progress: "Common divisors step 2", homework: "- step 2", lesson_memo: "Steady", attendance: "Y" },
    own_fields: ["progress", "homework", "lesson_memo", "attendance"],
  }, [`lesson_record:${recordKey(PUPILS.vega.key, TODAY)}`]);
  const v = await b.record(VEGA, tap);
  expect(await b.send(v, tap)).toMatchObject({ is: "kept" });
}

test("K35-3 daily_record when LMS is away, refuses, or saves with lost answer never writes twice or lies", async () => {
  // (a) Slow LMS read (does not lose or double press).
  const bSlow = new Both();
  boths.push(bSlow);
  bSlow.tests = [];
  bSlow.world.rows[AT] = {};
  bSlow.before = async (argv) => { if (argv[0] === "dailyrecord" && argv[1] === "get") await Bun.sleep(120); };
  await bSlow.open();
  await prepareDailyRecord(bSlow, "k35-l3-dr-slow");
  bSlow.before = null;
  await bSlow.live(60, () => bSlow.effect("k35-l3-dr-slow").state === "confirmed");
  expect([bSlow.end("k35-l3-dr-slow")[0], bSlow.ran("dailyrecord apply"), bSlow.happened]).toEqual(["confirmed", 1, 1]);

  // (b) LMS answers with refusal (e.g., busy/away during get) -> stays queued, never drops silently, succeeds once back.
  const bRef = new Both();
  boths.push(bRef);
  bRef.tests = [];
  bRef.world.rows[AT] = {};
  await bRef.open();
  await prepareDailyRecord(bRef, "k35-l3-dr-busy");
  bRef.mode = "dailyrecord get=busy";
  await bRef.live(20);
  expect([bRef.end("k35-l3-dr-busy")[0], bRef.ran("dailyrecord apply"), bRef.happened]).toEqual(["queued", 0, 0]);
  bRef.mode = "ok";
  await bRef.live(60, () => bRef.effect("k35-l3-dr-busy").state === "confirmed");
  expect([bRef.end("k35-l3-dr-busy")[0], bRef.ran("dailyrecord apply"), bRef.happened]).toEqual(["confirmed", 1, 1]);

  // (c) LMS saved although the answer was lost (unverified) -> called once, confirmed via readback or uncertain (never twice).
  const bLost = new Both();
  boths.push(bLost);
  bLost.tests = [];
  bLost.world.rows[AT] = {};
  await bLost.open();
  await prepareDailyRecord(bLost, "k35-l3-dr-lost");
  bLost.mode = "dailyrecord apply=unverified";
  await bLost.live(300, () => {
    const e = bLost.effect("k35-l3-dr-lost");
    return e.state === "confirmed" || (e.state === "uncertain" && e.askHim);
  });
  const state = bLost.effect("k35-l3-dr-lost").state;
  expect(bLost.ran("dailyrecord apply")).toBe(1);
  expect(bLost.happened).toBe(1);
  expect(state === "confirmed" || (state === "uncertain" && bLost.effect("k35-l3-dr-lost").askHim)).toBe(true);
});

test("K35-3 print when answer is lost never prints twice and waits for teacher sheet count instead of guessing", async () => {
  const b = new Both();
  boths.push(b);
  await b.open();
  const cTap = "k35-l3-c1";
  expect(await b.press({
    do: "choose_clinic", tap: cTap, decided: JUDGED, student: PUPILS.mira.key, kind: "wrong_items",
    occasion: "book_or_lesson", title: "K35 Print Fault Clinic", sources: [SITTINGS.mira_mid],
    items: [itemKey(5)], types: [], dropped: [], on: TODAY,
  })).toMatchObject({ is: "kept" });
  const pk = paperKey(cTap);
  const v = await b.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: pk, paper: pk, papers: [pk] }, { printer: "bench", copies: 1 });
  const pTap = "k35-l3-p1";
  b.mode = "print apply=unverified";
  expect(await b.send(v, pTap)).toMatchObject({ is: "kept" });
  await b.live(20, () => b.effect(pTap).state === "uncertain");
  // Printer still away -> never auto-retries or falsely confirms.
  b.world.printer = { away: true };
  await b.live(900, () => b.effect(pTap).askHim);
  expect(b.ran("print apply")).toBe(1);
  expect(b.effect(pTap).state).toBe("uncertain");
  expect(b.effect(pTap).askHim).toBe(true);
  // Attempting to print a second set while the first is uncertain is blocked (question without replaces, not_allowed_here with replaces).
  const second = await b.view("print", { subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: pk, paper: pk, papers: [pk] }, { printer: "bench", copies: 1 });
  expect(await b.send(second, "k35-l3-p2")).toMatchObject({ is: "question", code: "slot_taken" });
  expect(await b.send(second, "k35-l3-p3", { replaces: b.effect(pTap).id })).toMatchObject({ is: "refused", code: "not_allowed_here" });
  expect(b.ran("print apply")).toBe(1);
});

test("K35-3 alimtalk when send answer is lost never sends twice and refuses a second send while uncertain", async () => {
  const b = new Both();
  boths.push(b);
  b.tests = [];
  b.world.rows[AT] = { ...row };
  b.world.reports[AT] = reportForm(PUPILS.vega.lms, row, "A");
  await b.open();

  const v = await b.view("alimtalk", VEGA);
  const aTap = "k35-l3-at1";
  b.mode = "alimtalk send=unverified";
  expect(await b.send(v, aTap)).toMatchObject({ is: "kept" });
  await b.live(200, () => ["confirmed", "uncertain"].includes(b.effect(aTap).state));
  expect(b.ran("alimtalk send")).toBe(1);
  expect(b.happened).toBe(1);

  if (b.effect(aTap).state === "uncertain") {
    expect(await b.send(v, "k35-l3-at2")).toMatchObject({ is: "question", code: "slot_taken" });
    expect(await b.send(v, "k35-l3-at3", { replaces: b.effect(aTap).id })).toMatchObject({ is: "refused", code: "not_allowed_here" });
    expect(b.ran("alimtalk send")).toBe(1);
  } else {
    expect(b.effect(aTap).state).toBe("confirmed");
  }
});

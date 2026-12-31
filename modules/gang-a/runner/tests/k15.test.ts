/** K15: ten claims about the runner, restore, prints, lastLook, and results — each proved with the real runner over the memory store and false edu-ops. */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, modes } from "../../contract/fake/edu-ops.ts";
import { EXAM, itemKey, PUPILS, SITTINGS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import type { PlannedPress } from "../../contract/invented/day.ts";
import { jobOf } from "../../contract/job/registry.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { answerKey, decisionKey, effectKey, paperKey, storeRef } from "../../contract/keys.ts";
import { V7_PATH } from "../../contract/schema/build.ts";
import type { ItemRow, TestRow } from "../../contract/store/from-results.ts";
import { MemoryStore } from "../../contract/store/memory.ts";
import { Both } from "./both.ts";
import { House } from "./house.ts";
import { pdfs, row } from "./presses.ts";

setDefaultTimeout(120_000);
const open: Both[] = [];
afterEach(async () => { for (const b of open.splice(0)) await b.close(); });
afterAll(sweep);

const both = async (ready: (b: Both) => void = () => {}): Promise<Both> => { const b = new Both(); open.push(b); ready(b); return await b.open(); };
const says = (h: House): { lms: string; progress: { job: string; word: string }[] } => JSON.parse(readFileSync(join(h.state, "says"), "utf8")) as never;
const strays = (h: House) => h.store.keys("stray_effect").map((k) => h.store.get("stray_effect", k)!.props as { kind: string; source: string; what: string });
const item = (ordinal: number, result = "O", type = "obj"): ItemRow => ({ ordinal, lectureKey: `9100000000${ordinal}`, patNo: "920000000001", patName: "A type", type, difficulty: 2, maxScore: 10, result });
const SAID_JUDGED = { proposal_by: "nobody" as const, seen: [], options: ["checked_on_paper", "open"], blind: false, on_paper_first: false, expected: "first tries right later", check_on: "2027-02-22" };

test("K15-1 unannounced restore after A confirmed and B ended as not_begun (queued) must not send A a second time", async () => {
  const h = new House();
  await h.press("print", "tap-k15-1-a");
  h.rig.now += 1000;
  await h.press("print", "tap-k15-1-b");
  const dump = h.kept.length;

  h.start();
  // Let A finish confirmed, then make B's print apply return busy (`not_begun`) so B ends `queued` as the last journal entry.
  h.before = (argv) => {
    if (argv[0] === "print" && argv[1] === "apply" && h.state_("tap-k15-1-a") === "confirmed") {
      h.rig.mode = "print apply=busy";
    }
  };
  await h.live(60, () => {
    const lines = h.journal.calls;
    return h.state_("tap-k15-1-a") === "confirmed" && lines.at(-1)?.effect === effectKey("tap-k15-1-b") && lines.at(-1)?.is === "ended" && lines.at(-1)?.state === "queued";
  });
  expect(h.state_("tap-k15-1-a")).toBe("confirmed");
  expect(h.state_("tap-k15-1-b")).toBe("queued");
  expect(h.journal.calls.at(-1)).toMatchObject({ effect: effectKey("tap-k15-1-b"), is: "ended", state: "queued" });
  expect(h.happened).toBe(1);
  const appliesBefore = h.ran("print apply");

  // Unannounced restore back to the dump where both A and B are still `queued`.
  h.before = null;
  h.rig.mode = "ok";
  h.restore(dump);
  expect([h.state_("tap-k15-1-a"), h.state_("tap-k15-1-b")]).toEqual(["queued", "queued"]);

  await h.live(120);
  // Restore must be detected and A must NOT go out a second time.
  expect(h.store.keys("store_restore").length).toBe(1);
  expect(h.ran("print apply")).toBe(appliesBefore);
  expect(h.happened).toBe(1);
  expect(h.state_("tap-k15-1-a")).toBe("uncertain");
});

test("K15-2 effect cancelled and store restored between round's restore check and begin must not go out", async () => {
  const h = new House();
  await h.press("study_report", "tap-k15-2");
  h.start();
  let restored = false;
  // Between `#isOlder` at round start (after `take_turn`) and `#begin`, teacher cancels the effect and the store is restored to the pre-cancel dump.
  h.before = (argv) => {
    if (argv[0] === "studyreport" && argv[1] === "plan" && !restored) {
      restored = true;
      const dump = h.kept.length;
      expect(h.send({ do: "cancel", tap: "tap-k15-2-cancel", effect: effectKey("tap-k15-2") })).toBe("kept");
      h.restore(dump);
    }
  };
  await h.live(120);
  expect(restored).toBe(true);
  expect(h.ran("studyreport save")).toBe(0);
  expect(h.happened).toBe(0);
  expect(h.store.keys("store_restore").length).toBe(1);
  expect([h.state_("tap-k15-2"), h.effect("tap-k15-2").reason]).toEqual(["refused", "restored"]);
});

test("K15-3 print asked with printer_may_still_print keeps looking and moves to how_many_sheets once the printer ends", async () => {
  const h = new House();
  await h.press("print", "tap-k15-3");
  h.rig.mode = "print apply=unverified";
  h.rig.world.printer = { away: true };
  h.start();
  await h.live(900, () => h.effect("tap-k15-3").askHim);
  expect(h.effect("tap-k15-3")).toMatchObject({ state: "uncertain", askHim: true, askWhy: "printer_may_still_print" });
  expect(h.send({ do: "count_sheets", tap: "tap-k15-3-early", effect: effectKey("tap-k15-3"), sheets: 3, printer_stopped: false })).toBe("printer_may_still_print");

  // Printer answers again and has no open job: runner must look again and downgrade the question to `how_many_sheets`.
  h.rig.mode = "ok";
  h.rig.world.printer = { away: false, still: 0 };
  await h.live(120, () => h.effect("tap-k15-3").askWhy === "how_many_sheets");
  expect(h.effect("tap-k15-3").askWhy).toBe("how_many_sheets");
  expect(h.send({ do: "count_sheets", tap: "tap-k15-3-ok", effect: effectKey("tap-k15-3"), sheets: 3, printer_stopped: false })).toBe("kept");
  expect(h.state_("tap-k15-3")).toBe("confirmed");
});

test("K15-4 after midnight the same paper must not start while the ledger of edu-ops is still open", async () => {
  const h = new House();
  const { pressEach } = await import("./presses.ts");
  expect((await pressEach(h.rig, "exam_paper", "tap-k15-4-a", "vega", "pool")).is).toBe("kept");
  h.rig.mode = "exam pool-save=die_before";
  h.start();
  await h.live(10, () => h.state_("tap-k15-4-a") === "uncertain");
  Object.assign(h.rig.world.attempts[0]!, { acknowledged: true, looks: 1 });
  h.heldUntil = h.now + 900_000;
  await h.live(800, () => h.effect("tap-k15-4-a").askHim);
  expect(h.effect("tap-k15-4-a").askHim).toBe(true);
  expect(h.word("tap-k15-4-a", false)).toBe("kept");

  // Keep `exam reconcile` failing (busy) so the ledger cannot hear his word yet, while allowing other exam calls.
  h.heldUntil = 0;
  h.rig.mode = "ok";
  h.instead = (argv) => (argv[0] === "exam" && argv[1] === "reconcile" ? answer(["dailyrecord", "get", PUPILS.vega.lms, `--date=${TODAY}`, "--for-write"], h.rig.world, modes("dailyrecord get=busy")) : null);
  await h.live(30);
  expect(h.journal.unsettled.map((l) => l.effect)).toEqual([effectKey("tap-k15-4-a")]);

  // Cross midnight into the next Seoul day (`2027-01-12`) and press the SAME exam paper again.
  h.rig.now += 86_400_000;
  const nextDay = "2027-01-12";
  const j = jobOf("exam_paper")!, rawFacts = j.fixtures.ok.facts as { slots: Record<string, unknown>[] };
  const f = { ...j.fixtures.ok, input: { ...(j.fixtures.ok.input as object), day: nextDay }, facts: { ...rawFacts, slots: rawFacts.slots.map((s) => ({ ...s, form: "sbj" })) }, edits: { as: "pool" } };
  const { baseDigest } = await import("../../contract/effect/approval.ts"), { drawn } = await import("../../contract/job/drawn.ts");
  const d = j.derive(f.input, f.facts, f.edits), { sees: _, ...press } = j.press(f.input, d, f.facts);
  expect(h.rig.send({ ...press, base: baseDigest(d.base), tap: "tap-k15-4-b", device: "pc" } as unknown as PlannedPress, [], () => drawn(j, f.input, f.facts, f.edits)).is).toBe("kept");
  expect(h.effect("tap-k15-4-b").day).toBe(nextDay);
  expect(h.effect("tap-k15-4-b").thing).toBe(EXAM);

  // While the ledger is still untold, the next-day press for the same paper must stay queued and NOT start.
  await h.live(60);
  expect(h.state_("tap-k15-4-b")).toBe("queued");
  expect(h.ran("exam pool-save")).toBe(1);

  // Once the ledger can hear his word, it is told first and then the new press succeeds.
  h.instead = null;
  await h.live(400, () => h.state_("tap-k15-4-b") === "confirmed");
  expect([h.state_("tap-k15-4-b"), h.happened, h.journal.unsettled]).toEqual(["confirmed", 1, []]);
});

test("K15-5 restore to an empty dump (sql_newest_time empty) still looks for strays in the ledgers", async () => {
  const h = new House();
  // Build a fresh empty v7 store (no decisions, no effects) and confirm sql_newest_time is "".
  const schema = await Bun.file(V7_PATH).json();
  const empty = new MemoryStore(schema);
  expect(empty.fn("sql_newest_time", {})).toBe("");

  // First, print one paper so the edu-ops print queue holds a real batch.
  await h.press("print", "tap-k15-5");
  h.start();
  await h.live(60, () => h.state_("tap-k15-5") === "confirmed");
  expect(h.happened).toBe(1);

  // Restore to the empty dump (sql_newest_time === ""), lose the journal, and announce the restore.
  h.rig.store = empty;
  h.kept.splice(0);
  rmSync(join(h.state, "journal"));
  writeFileSync(join(h.state, "restored"), new Date(h.now - 120_000).toISOString());
  h.start();
  await h.live(60);

  expect(h.asked.some((a) => a.argv[0] === "print" && a.argv[1] === "status")).toBe(true);
  expect(strays(h).some((s) => s.kind === "print" && s.source === "print_queue")).toBe(true);
});

test("K15-6 with only found printers (none configured in settings.addresses), stray prints are still looked for", async () => {
  const h = new House();
  h.addresses = {};
  const dump = h.kept.length;

  // Print to a found printer (`p-0a1b2c3d`) with no configured printer in `settings.addresses`.
  const more = { ...pdfs(h.rig, 2), printers: [], found: [{ id: "p-0a1b2c3d", name: "Hall", state: "ready" as const }] };
  expect((await h.rig.press("print", "tap-k15-6", { subject: "class:one", day: TODAY, thing: "tap-k15-6" }, { printer: "p-0a1b2c3d" }, more)).is).toBe("kept");
  h.start();
  await h.live(60, () => h.state_("tap-k15-6") === "confirmed");
  expect(h.happened).toBe(1);

  // Restore to the dump and lose the journal: only `print.status` can discover the stray print.
  rmSync(join(h.state, "journal"));
  h.restore(dump);
  h.start();
  await h.live(60);

  expect(h.asked.some((a) => a.argv[0] === "print" && a.argv[1] === "status")).toBe(true);
  expect(strays(h).some((s) => s.kind === "print" && s.source === "print_queue")).toBe(true);
});

test("K15-7 still_printing and printer_not_reachable reach the service via runner_says", async () => {
  const h = new House();
  await h.press("print", "tap-k15-7");
  h.rig.mode = "print apply=unverified";
  h.rig.world.printer = { still: 5 };
  h.start();

  // During the 1-minute rest and while the printer still reports the open job, runner_says reports `still_printing`.
  await h.live(20, () => h.state_("tap-k15-7") === "uncertain");
  await h.live(30);
  expect(says(h).progress).toContainEqual(expect.objectContaining({ job: effectKey("tap-k15-7"), word: "still_printing" }));

  // After the 1-minute rest when the printer stops answering, runner_says reports `printer_not_reachable`.
  h.rig.world.printer = { away: true };
  await h.live(90);
  expect(says(h).progress).toContainEqual(expect.objectContaining({ job: effectKey("tap-k15-7"), word: "printer_not_reachable" }));

  // Once the printer finishes, askHim is set to `how_many_sheets` and progress clears.
  h.rig.world.printer = { away: false, still: 0 };
  await h.live(60, () => h.effect("tap-k15-7").askHim);
  expect(h.effect("tap-k15-7").askWhy).toBe("how_many_sheets");
  expect(says(h).progress.some((p) => p.job === effectKey("tap-k15-7"))).toBe(false);
});

test("K15-8 a written answer checked on paper then set back to open must not slip past lastLook before a report or message", async () => {
  const DAY = 86_400_000, NO = "930000000088", SITTING = `lms:${NO}`, ANSWER = answerKey(SITTING, 2);
  const testNoDay: TestRow = { ass_no: "1002", testing_no: NO, paper_no: "940000000088", paper_title: "Section 8 - Someone", taken_date: null, score: 100, correct_count: 2, item_count: 2, wrong_ordinals: "", items: [item(1, "O", "obj"), item(2, "O", "des")] };

  for (const kind of ["study_report", "alimtalk"] as const) {
    const h = new House();
    // Move to two days after the lesson (`2027-01-13`) when the teacher prepares a belated report/message for Monday (`2027-01-11`).
    h.rig.now += 2 * DAY;
    h.tests = [testNoDay];
    h.reads("vega", [testNoDay]);
    // Teacher marks the written answer `checked_on_paper`, which grades the sitting.
    expect(h.send({ do: "judge_item", tap: "tap-k15-8-chk", decided: SAID_JUDGED, attempt_item: ANSWER, verdict: "checked_on_paper", solved_again: false }, [`attempt_item:${ANSWER}`])).toBe("kept");
    expect(h.store.get("sitting", SITTING)?.props["grading"]).toBe("graded");

    await h.press(kind, "tap-k15-8");
    // Before `begin`, teacher sets the written answer back to `open`: `attempt_item.grading` becomes `ungraded` while `sitting.grading` stays `graded`.
    h.rig.now += 1000;
    expect(h.send({ do: "judge_item", tap: "tap-k15-8-open", decided: { ...SAID_JUDGED, supersedes: decisionKey("tap-k15-8-chk"), correction: "typo" }, attempt_item: ANSWER, verdict: "open", solved_again: false }, [`attempt_item:${ANSWER}`])).toBe("kept");
    expect(h.store.get("attempt_item", ANSWER)?.props["grading"]).toBe("ungraded");
    expect(h.store.get("sitting", SITTING)?.props["grading"]).toBe("graded");

    h.start();
    await h.live(200);
    expect([kind, h.state_("tap-k15-8"), h.effect("tap-k15-8").reason, h.happened]).toEqual([kind, "refused", "score_not_marked", 0]);
  }
});

test("K15-9 the one-minute rest before asking the printer is kept even when the journal is lost", async () => {
  const h = new House();
  await h.press("print", "tap-k15-9");
  h.rig.mode = "print apply=unverified";
  h.start();
  await h.live(10, () => h.state_("tap-k15-9") === "uncertain");

  // Lose the journal and restart right away.
  rmSync(join(h.state, "journal"));
  h.start();
  const atPrinterCalls = () => h.asked.filter((a) => a.argv[0] === "print" && a.argv[1] === "status" && a.argv.includes("--printer")).length;
  const before = atPrinterCalls();

  // Within the first 30 seconds (< 60s PRINTER_RESTS_MS), the runner must NOT ask the printer yet.
  await h.live(30);
  expect(atPrinterCalls() - before).toBe(0);
  expect(h.effect("tap-k15-9").askHim).toBe(false);

  // After the minute has passed, it asks the printer and asks how many sheets came out.
  await h.live(60, () => h.effect("tap-k15-9").askHim);
  expect(atPrinterCalls() - before).toBeGreaterThan(0);
  expect(h.effect("tap-k15-9").askWhy).toBe("how_many_sheets");
});

test("K15-10 after a change of class an old paper taken in the previous class counts as later, not first", async () => {
  const { altair } = PUPILS, PAPER_NO = "940000000077";
  const oldTest: TestRow = { ass_no: "1005", testing_no: "930000000071", paper_no: PAPER_NO, paper_title: `[DailyTest] 1-1. Prime factors - ${altair.name}`, taken_date: "2026-11-10", score: 80, correct_count: 4, item_count: 5, wrong_ordinals: "1", items: [item(1, "X"), item(2, "O"), item(3, "O"), item(4, "O"), item(5, "O")] };
  const newTest: TestRow = { ass_no: "1005", testing_no: "930000000072", paper_no: PAPER_NO, paper_title: `[DailyTest] 1-1. Prime factors - ${altair.name}`, taken_date: TODAY, score: 100, correct_count: 5, item_count: 5, wrong_ordinals: "", items: [item(1, "O"), item(2, "O"), item(3, "O"), item(4, "O"), item(5, "O")] };
  const allTests = [oldTest, newTest];

  const b = await both((x) => {
    x.results = true;
    // Simulate real `edu-ops assessments --since=<day>`: only return tests on or after `--since`.
    x.instead = (argv) => {
      if (argv[0] !== "assessments") return null;
      const since = argv.find((a) => a.startsWith("--since="))?.slice(8) ?? "";
      const a = answer(argv, x.world, modes(x.mode));
      const body = JSON.parse(a.stdout) as { data: object };
      const filtered = allTests.filter((t) => !t.taken_date || t.taken_date >= since);
      return { ...a, stdout: JSON.stringify({ ...body, data: { ...body.data, results: filtered } }) };
    };
  });

  // Change Altair's class on 2027-01-05 (ending the original 2026-09-07 enrollment on 2027-01-04) before Altair has ever been read.
  const oldEnr = `${altair.key}|${TEACHER}|${altair.from}`;
  expect(await b.press({ do: "join_class", tap: "tap-k15-10-join", student: altair.key, ends: oldEnr, class_label: "Part 2B", part: 2, weekdays: ["mon", "wed"], from_on: "2027-01-05" }, [`enrollment:${oldEnr}`, `student:${altair.key}`])).toMatchObject({ is: "kept" });

  // Read Altair's results for the first time after the class change.
  await b.ask("/api/read", { student: altair.key });
  for (let n = 0; n < 400; n++) {
    const r = (await b.board(2)).results.find((x) => x.student === altair.key);
    if (r && r.code === undefined && Date.parse(r.at) >= b.now - 60_000) break;
    await b.live(3);
    await Bun.sleep(2);
  }

  const sinceUsed = b.asked.filter((a) => a[0] === "assessments" && a[1] === altair.lms).map((a) => a.find((x) => x.startsWith("--since="))!.slice(8));
  expect(sinceUsed[0]).toBe(altair.from);
  expect(b.store.m.get("sitting", "lms:930000000071")).not.toBeNull();
  expect(b.store.m.get("sitting", "lms:930000000072")?.props["try_state"]).toBe("later");
});

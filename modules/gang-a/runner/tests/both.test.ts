/** Page, service and runner together. Each test here fails when one side no longer calls what the contract gives it (orders, E2P2). */
import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { answer, modes } from "../../contract/fake/edu-ops.ts";
import { z } from "zod";
import { ITEM_TYPES, itemKey, PUPILS, SITTINGS, TODAY } from "../../contract/invented/class.ts";
import { REPORT_NO, reportForm } from "../../contract/invented/report.ts";
import { jobOf } from "../../contract/job/registry.ts";
import { sweep } from "../../contract/job/scratch.ts";
import { answerKey, effectKey, paperKey, recordKey, storeRef } from "../../contract/keys.ts";
import type { TestRow } from "../../contract/store/from-results.ts";
import { runnerAnswers } from "../ask.ts";
import { Both, JUDGED } from "./both.ts";
import { row } from "./presses.ts";

setDefaultTimeout(60_000);
const open: Both[] = [];
afterEach(async () => { for (const b of open.splice(0)) await b.close(); });
afterAll(sweep);
const both = async (ready: (b: Both) => void = () => {}): Promise<Both> => { const b = new Both(); open.push(b); ready(b); return await b.open(); };
const VEGA = { student: PUPILS.vega.key, day: TODAY }, AT = `${PUPILS.vega.lms}|${TODAY}`, TAP = "tap-both-1";
const RECORD = `lesson_record:${recordKey(PUPILS.vega.key, TODAY)}`;
const written = (more: Partial<TestRow> = {}): TestRow => ({ ass_no: "1005", testing_no: "930000000001", paper_no: "940000000001", paper_title: "[기본] 1-1. Prime factors - Someone", taken_date: TODAY, score: 100, correct_count: 2, item_count: 2, wrong_ordinals: "", items: [{ ordinal: 1, type: "obj", result: "O" }, { ordinal: 2, type: "des", result: "O" }], ...more });
/** A report can be made, and for a message it is made already. */
const ready = (kind: "study_report" | "alimtalk") => (b: Both): void => { b.tests = []; b.world.rows[AT] = { ...row }; if (kind === "alimtalk") b.world.reports[AT] = reportForm(PUPILS.vega.lms, row, "A"); };
const edits = { study_report: { total: "A" }, alimtalk: {} } as const, OUT = { study_report: "studyreport save", alimtalk: "alimtalk send" } as const;
const writes = (b: Both, tap: string, text: object) => b.press({ do: "write_record", tap, student: PUPILS.vega.key, day: TODAY, text }, [RECORD]);
const guess = (b: Both, tap: string) => { const attempt_item = answerKey(SITTINGS.vega_after, 2); return b.press({ do: "judge_item", tap, decided: JUDGED, attempt_item, verdict: "assumed", solved_again: false }, [`attempt_item:${attempt_item}`]); };

test("a job over both: `reading`, then the draft, his press, one call, and its end on the board", async () => {
  const b = await both((x) => { ready("study_report")(x); x.before = () => Bun.sleep(80); });
  const first = await b.job("study_report", VEGA, { total: "A" });
  expect([first.code, first.press]).toEqual(["reading", undefined]);
  b.before = null;
  const v = await b.view("study_report", VEGA, { total: "A" }), reads = b.asked.length;
  expect([v.code, v.view.presses.some((p) => p.off), reads]).toEqual([undefined, false, 2]);
  expect(await b.send(v, TAP)).toMatchObject({ is: "kept", effect: effectKey(TAP) });
  // The effect has the name of its job from the view that the service made, and the runner carries out that job (R10).
  expect(b.effect(TAP).job).toBe("study_report");
  await b.live(60, () => b.effect(TAP).state === "confirmed");
  expect([b.end(TAP)[0], b.ran(OUT.study_report), b.happened]).toEqual(["confirmed", 1, 1]);
  expect(Object.keys(b.world.reports)).toEqual([AT]);
});

test("without a runner a fact is not known yet, and with one it is there at the next opening", async () => {
  const b = await both(ready("study_report"));
  await b.halt();
  expect(await b.view("study_report", VEGA, { total: "A" })).toMatchObject({ code: "not_known_yet", view: { presses: [] } });
  await b.run();
  expect((await b.view("study_report", VEGA, { total: "A" })).code).toBeUndefined();
});

test("G4 after the report was read back the message is offered: what the LMS said before is asked again", async () => {
  const b = await both(ready("study_report"));
  expect((await b.view("alimtalk", VEGA)).view.presses[0]!.off).toBe("study_report_not_created");
  await b.send(await b.view("study_report", VEGA, { total: "A" }), TAP);
  await b.live(60, () => b.effect(TAP).state === "confirmed");
  await b.until("the message knows the report", async () => (await b.view("alimtalk", VEGA)).view.presses[0]!.off === undefined);
  expect((await b.view("alimtalk", VEGA)).content).toMatchObject({ report: REPORT_NO });
});

describe.each(["study_report", "alimtalk"] as const)("before it goes out: %s", (kind) => {
  test("R48 a written answer that nobody marked stands only on the LMS: 0 calls, and he reads which test it is", async () => {
    const b = await both((x) => { ready(kind)(x); x.tests = [written()]; }), v = await b.view(kind, VEGA, edits[kind]);
    // Our store knows nothing of the test, so nothing is off here.
    expect(v.view.presses.some((p) => p.off)).toBe(false);
    expect(await b.send(v, TAP)).toMatchObject({ is: "kept" });
    await b.live(200);
    expect([b.end(TAP), b.ran(OUT[kind]), b.happened]).toEqual([["refused", "score_not_marked", "[기본] 1-1. Prime factors"], 0, 0]);
  });
  test("R34 a guess that he tapped on the lesson day arrives after the press: 0 calls", async () => {
    const b = await both(ready(kind));
    expect(await b.send(await b.view(kind, VEGA, edits[kind]), TAP)).toMatchObject({ is: "kept" });
    expect(await guess(b, "tap-both-guess")).toMatchObject({ is: "kept" });
    await b.live(200);
    expect([b.end(TAP), b.ran(OUT[kind]), b.happened]).toEqual([["refused", "decision_changed", "judge_item: assumed"], 0, 0]);
  });
  test("with nothing in the way it goes out once", async () => {
    const b = await both(ready(kind));
    await b.send(await b.view(kind, VEGA, edits[kind]), TAP);
    await b.live(200);
    expect([b.end(TAP)[0], b.ran(OUT[kind]), b.happened]).toEqual(["confirmed", 1, 1]);
  });
});

test("R48 the tests behind a report are named by the service, and a mark that he changes afterwards stops it", async () => {
  const b = await both(ready("study_report")), test_ = written({ items: [{ ordinal: 1, type: "obj", result: "X" }], item_count: 1, correct_count: 0, score: 0 });
  const { fromResults } = await import("../../contract/store/from-results.ts");
  for (const x of fromResults({ student: PUPILS.vega.key, now: b.utc, day: TODAY, tests: [test_], editions: [], daysWithoutGap: false }, { find: (t, k) => b.store.m.get(t, k), ask: (f, a) => b.store.m.fn(f, a) }).batches) expect(b.store.write(x, b.utc).ok).toBe(true);
  const v = await b.view("study_report", VEGA, { total: "A" }), sitting = "lms:930000000001", attempt_item = answerKey(sitting, 1);
  expect(v.press?.["sittings"]).toEqual([sitting]);
  // A page that leaves it out is refused.
  expect(await b.send(v, "tap-both-less", { sittings: [] })).toMatchObject({ is: "refused", code: "sittings_not_named" });
  expect(await b.send(v, TAP)).toMatchObject({ is: "kept" });
  expect(await b.press({ do: "mark_answers", tap: "tap-both-mark", sitting, answers: [{ attempt_item, result: "right" }], final_points: "100", correction: "typo" }, [`sitting:${sitting}`, `attempt_item:${attempt_item}`])).toMatchObject({ is: "kept" });
  await b.live(60);
  expect([b.end(TAP).slice(0, 2), b.ran(OUT.study_report)]).toEqual([["refused", "decision_changed"], 0]);
});

test("R49 a phone that has not shown the last page approves nothing, and nothing goes out", async () => {
  const b = await both((x) => { x.world.rows[AT] = {}; });
  await writes(b, "tap-both-write", { progress: "Common divisors", homework: "- step 1", lesson_memo: "Quiet", attendance: "Y" });
  const v = await b.record(VEGA, TAP, "phone");
  expect(v.view.pages.length).toBeGreaterThan(1);
  expect(await b.send(v, TAP, { device: "phone", pages_shown: v.view.pages.length - 1 })).toMatchObject({ is: "refused", code: "page_not_shown" });
  await b.live(30);
  expect(b.happened).toBe(0);
  expect(await b.send(v, "tap-both-2", { device: "phone" })).toMatchObject({ is: "kept" });
  await b.live(30);
  expect([b.end("tap-both-2")[0], b.happened]).toEqual(["confirmed", 1]);
});

test("R54 a week that the engine would not take is off on the page, refused by the service, and never comes to the runner", async () => {
  const b = await both(), fields = Array.from({ length: 30 }, (_, i) => ({ field: (i + 1).toString(16).padStart(64, "0"), before: "", proposal: "", text: "x".repeat(1700), evidence: [recordKey(PUPILS.vega.key, TODAY)] }));
  expect(await b.press({ do: "write_cism", tap: "tap-both-week", week: TODAY, fields }, [`cism_week:t-1|${TODAY}`])).toMatchObject({ is: "kept" });
  const v = await b.view("cism", { teacher: "t-1", week: TODAY }, { texts: {} });
  expect(v.view.presses[0]!.off).toBe("content_too_long");
  expect(await b.send(v, TAP)).toMatchObject({ is: "refused", code: "content_too_long" });
  await b.live(30);
  expect([b.store.m.get("effect", effectKey(TAP)), b.happened]).toEqual([null, 0]);
});

test("a kind whose job is not built is shut on both sides, whatever he opened in the store", async () => {
  const b = await both(ready("study_report")), v = await b.view("study_report", VEGA, { total: "A" });
  expect(await b.send(v, TAP)).toMatchObject({ is: "kept" });
  const j = jobOf("study_report") as unknown as { input: unknown }, input = j.input;
  try {
    j.input = z.never();
    await b.live(60);
    expect([b.end(TAP)[0], b.ran(OUT.study_report), JSON.parse(b.read("says")).progress]).toEqual(["queued", 0, [{ job: effectKey(TAP), word: "kind_locked", n: 0, of: 1 }]]);
    expect(await b.send(v, "tap-both-3")).toMatchObject({ is: "refused", code: "kind_locked" });
  } finally { j.input = input; }
  await b.live(60);
  expect(b.end(TAP)[0]).toBe("confirmed");
});

test("R17 with `effects` off nothing goes out, though the store has all open; the service takes no press for it", async () => {
  const b = await both((x) => { ready("study_report")(x); x.effects = "off"; });
  expect(await b.send(await b.view("study_report", VEGA, { total: "A" }), TAP)).toMatchObject({ is: "refused", code: "kind_locked" });
  await b.live(60);
  expect([b.happened, (await b.board()).gates]).toEqual([0, []]);
});

test("R52 (f) a waiting record is taken back after the dump, and the dump comes back unannounced while the runner reads: no press is taken, it ends `restored`, 0 saves", async () => {
  const b = await both((x) => { x.world.no_row.push(AT); });
  await writes(b, "tap-both-write", { progress: "Common divisors", homework: "- step 1", lesson_memo: "", attendance: "Y" });
  expect(await b.send(await b.record(VEGA, TAP), TAP)).toMatchObject({ is: "kept" });
  await b.live(30, () => b.effect(TAP).state === "waiting");
  const dump = b.dump();
  expect(await b.press({ do: "cancel", tap: "tap-both-cancel", effect: effectKey(TAP) })).toMatchObject({ is: "kept" });
  await b.live(5);
  // Restored while the runner is held in a long reading, and the service starts anew.
  const back = Promise.withResolvers<void>();
  b.before = async () => { b.before = null; b.restore(dump); b.world.no_row = []; await b.service.stop(); await b.serve(); back.resolve(); };
  await b.view("daily_record", { ...VEGA, student: PUPILS.mira.key }).catch(() => {});
  await back.promise;
  expect((await b.board()).store).toBe("restored");
  expect(await b.press({ do: "remind", tap: "tap-both-after", student: PUPILS.vega.key, text: "x", kind: "follow_up", due: "2027-01-18" })).toMatchObject({ is: "not_kept" });
  await b.live(1000);
  expect([b.end(TAP).slice(0, 2), b.ran("dailyrecord apply"), b.happened]).toEqual([["refused", "restored"], 0, 0]);
  // The runner has dealt with it: the page takes presses again, says what is gone, and nothing goes out before he has looked (R53).
  await b.until("the store is here", async () => (await b.board()).store === "here");
  const lost = (await b.board()).restores;
  expect(lost).toMatchObject([{ lost: 1, presses: [{ do: "cancel" }] }]);
  const v = await b.record(VEGA, "tap-both-4");
  expect(await b.send(v, "tap-both-4")).toMatchObject({ is: "refused", code: "restore_unseen" });
  expect(await b.press({ do: "see_restore", tap: "tap-both-seen", restore: lost[0]!.key }, [`store_restore:${lost[0]!.key}`])).toMatchObject({ is: "kept" });
  await b.until("the list is empty", async () => (await b.board()).restores.length === 0);
  expect(await b.send(await b.record(VEGA, "tap-both-5"), "tap-both-5")).toMatchObject({ is: "kept" });
  await b.live(60);
  expect([b.end("tap-both-5")[0], b.happened]).toEqual(["confirmed", 1]);
});

test("R52 every press that was kept stands in the file that the runner reads, and a runner without that file sends nothing", async () => {
  const b = await both(ready("study_report"));
  await b.send(await b.view("study_report", VEGA, { total: "A" }), TAP);
  expect(b.read("presses")).toContain(`"tap":"${TAP}"`);
  const { renameSync } = await import("node:fs");
  renameSync(b.path("presses"), b.path("gone"));
  await b.live(60);
  expect([b.end(TAP)[0], b.happened]).toEqual(["queued", 0]);
  renameSync(b.path("gone"), b.path("presses"));
  await b.live(60);
  expect([b.end(TAP)[0], b.happened]).toEqual(["confirmed", 1]);
});

test("R13 a record of a pupil without a number waits, and calls nothing", async () => {
  const b = await both();
  expect(await b.press({ do: "take_in", tap: "tap-both-new", name: "Invented Newcomer", class_label: "M1", part: 1, weekdays: ["mon"], from_on: TODAY })).toMatchObject({ is: "kept" });
  const { pupilKeyOf } = await import("../../contract/keys.ts"), student = pupilKeyOf("tap-both-new"), input = { student, day: TODAY };
  await b.press({ do: "write_record", tap: "tap-both-write", student, day: TODAY, text: { progress: "First lesson", homework: "- step 1", lesson_memo: "", attendance: "Y" } }, [`lesson_record:${recordKey(student, TODAY)}`]);
  const v = await b.view("daily_record", input);
  expect(v.code).toBeUndefined();
  expect(await b.send(v, TAP)).toMatchObject({ is: "kept" });
  await b.live(60);
  // The writing rules over our own text are the one call: nothing asks the LMS (R27).
  expect([b.end(TAP)[0], b.asked.map((a) => a.slice(0, 2).join(" "))]).toEqual(["waiting", ["dailyrecord check"]]);
  // Every other job on the LMS says that he is not known there.
  expect((await b.view("study_report", input, { total: "A" })).code).toBe("not_known_there");
});

describe("what is printed", () => {
  const SAID = { proposal_by: "nobody", seen: [], options: ["2 items"], blind: false, on_paper_first: false, expected: "x", check_on: "2027-02-22" } as const;
  const chooses = (b: Both, tap: string, items: number[], source: string = SITTINGS.mira_mid) => b.press({ do: "choose_clinic", tap, decided: SAID, student: PUPILS.mira.key, kind: "similar_items", occasion: "weak_concept", title: `Clinic ${tap.at(-1)}`, sources: [source], items: items.map(itemKey), types: [], dropped: [], on: TODAY });
  const print = (key: string) => ({ subject: PUPILS.mira.key, student: PUPILS.mira.key, day: TODAY, thing: key, paper: key }), to = { printer: "bench" };
  const lectures = (b: Both) => b.asked.filter((a) => a[1] === "lectures").map((a) => a.slice(2)), merges = (b: Both) => b.asked.filter((a) => a.join(" ").startsWith("pdf merge"));

  test("G25, R50 a clinic of our own items is rendered from exactly these, in their order, and printed once", async () => {
    const b = await both(), rows: unknown[] = [];
    expect(await chooses(b, "tap-both-a", [14, 11])).toMatchObject({ is: "kept" });
    b.before = (argv) => { const f = argv.find((a) => a.startsWith("--input=")); if (f) rows.push(...(JSON.parse(readFileSync(f.slice(8), "utf8")) as { examList: { lecture_key: string; exam_no: number }[] }).examList.map((x) => [x.exam_no, x.lecture_key])); };
    const v = await b.view("print", print(paperKey("tap-both-a")), to);
    expect([v.code, v.view.presses[0]!.off, lectures(b), rows]).toEqual([undefined, undefined, [[14, 11].map(itemKey)], [[1, itemKey(14)], [2, itemKey(11)]]]);
    // Looked at again, it is the same file and not a second one.
    await b.view("print", print(paperKey("tap-both-a")), { ...to, copies: 2 });
    expect(merges(b)).toHaveLength(1);
    expect(await b.send(v, TAP)).toMatchObject({ is: "kept" });
    await b.live(60, () => b.effect(TAP).state === "confirmed");
    expect([b.end(TAP)[0], b.ran("print apply")]).toEqual(["confirmed", 1]);
  });

  test("G14 the items that the LMS picked for a clinic are kept on its paper once it is made, and then it is printed from them", async () => {
    const b = await both(), sitting = SITTINGS.mira_mid, paper = paperKey("tap-both-lms");
    expect(await b.press({ do: "choose_clinic", tap: "tap-both-lms", decided: SAID, student: PUPILS.mira.key, kind: "similar_items", occasion: "book_or_lesson", title: "Clinic L", sources: [sitting], items: [], types: [ITEM_TYPES[0].key], per_type: 1, dropped: [], on: TODAY })).toMatchObject({ is: "kept" });
    const v = await b.view("clinic", { student: PUPILS.mira.key, day: TODAY, paper }, { make: { by: "similar", testing: "910000000005", mode: "multiply", count: 1 } });
    expect([v.code, await b.send(v, TAP)]).toMatchObject([undefined, { is: "kept" }]);
    await b.board();
    await b.live(60, () => b.effect(TAP).state === "confirmed");
    await b.until("the paper has them", () => ((b.store.m.get("paper", paper)!.props["items"] ?? []) as unknown[]).length > 0);
    const items = (b.store.m.get("paper", paper)!.props["items"] as { native_key: string }[]).map((x) => x.native_key);
    expect([items.length, items.every((k) => b.store.m.get("item", k) !== null)]).toEqual([5, true]);
    // His own copy holds the answers, as a print of its own (R43): those of the attempt, which has these very items. One of other items gets the answers of its own (R41).
    const roles = async (thing: string) => Promise.all(["class:one", "teacher:t-1"].map(async (subject) => ((await runnerAnswers(b.settings.runner!).others("print", { subject, day: TODAY, thing }))["files"] as { role: string }[]).map((f) => f.role)));
    b.instead = (argv) => (argv[1] === "lectures" ? { exit: 0, stdout: JSON.stringify({ ok: true, status: "ok", schemaVersion: "academy.edu-ops/4", command: "item-bank lectures", data: { items: items.map((k) => ({ lectureKey: k, lecture_key: k })), totalCount: 5 } }) } : null);
    expect(await roles(paper)).toEqual([["student"], ["answer"]]);
    b.instead = null;
    await chooses(b, "tap-both-a", [14, 11], SITTINGS.mira_old);
    // Asked while the rows bring no answers, and again when they do: what was made without them does not stay.
    b.instead = (argv) => (argv[1] === "lectures" ? { exit: 0, stdout: JSON.stringify({ ok: true, status: "ok", schemaVersion: "academy.edu-ops/4", command: "item-bank lectures", data: { items: [14, 11].map((n) => ({ lectureKey: itemKey(n), lecture_key: itemKey(n) })), totalCount: 2 } }) } : null);
    expect(await roles(paperKey("tap-both-a"))).toEqual([["student"], []]);
    b.instead = null;
    expect(await roles(paperKey("tap-both-a"))).toEqual([["student"], ["answer"]]);
  });

  test("R60 papers of one pupil are one file with numbers that run on; a class gets each for itself, and the answers of an exam only he", async () => {
    const b = await both();
    for (const [tap, items, source] of [["tap-both-a", [14, 11], SITTINGS.mira_mid], ["tap-both-b", [13], SITTINGS.mira_old]] as const) expect(await chooses(b, tap, [...items], source)).toMatchObject({ is: "kept" });
    const keys = ["tap-both-a", "tap-both-b"].map(paperKey), ask = runnerAnswers(b.settings.runner!), files = async (input: object) => (await ask.others("print", { day: TODAY, ...input }))["files"] as { name: string; role: string }[];
    expect(await files({ ...print(keys[0]!), papers: keys })).toHaveLength(1);
    expect(lectures(b)).toEqual([[14, 11, 13].map(itemKey)]);
    expect((await files({ subject: "class:one", thing: keys.join(",") })).map((f) => f.role)).toEqual(["student", "student"]);
    expect((await files({ subject: "teacher:t-1", thing: keys.join(",") })).map((f) => f.role)).toEqual(["answer", "answer"]);
    // One that the store does not have is said, and not left out of the pile.
    expect(await ask.others("print", { day: TODAY, subject: "class:one", thing: [...keys, "c-nobody"].join(",") })).toMatchObject({ files: [], code: "file_missing" });
    const exam = { do: "begin_exam", tap: "tap-both-exam", paper: "c-both-exam", title: "Month end", grade: "M1", on: TODAY, pupils: [] };
    expect(await b.press(exam)).toMatchObject({ is: "kept" });
    // Nothing of an exam is printed before he has chosen.
    expect((await b.view("print", { subject: "class:one", day: TODAY, thing: "c-both-exam" }, to)).code).toBe("not_chosen_yet");
  });

  test("R61 the answers of the items go into the sheets alone: no store, journal, log or file of either process holds one", async () => {
    const b = await both(), planted = "PLANTED-ANSWER-7", with_ = (o: { stdout: string; exit: number | null }) => ({ ...o, stdout: o.stdout.replaceAll('"answer":"1"', `"answer":"${planted}"`).replaceAll(/"answerLiteral":"[^"]*"/g, `"answerLiteral":"${planted}"`) });
    await chooses(b, "tap-both-a", [14, 11]);
    b.instead = (argv) => (argv[1] === "lectures" || argv[0] === "items" ? with_(answer(argv, b.world, modes("ok"))) : null);
    let rendered = "";
    b.before = (argv) => { const f = argv.find((a) => a.startsWith("--input=")); if (f) rendered = readFileSync(f.slice(8), "utf8"); };
    const v = await b.view("print", print(paperKey("tap-both-a")), to), ask = runnerAnswers(b.settings.runner!);
    await b.send(v, TAP); await b.live(60);
    expect(JSON.stringify(await ask.ask({ op: "item.answers", input: { items: [itemKey(11)] } }))).toContain(planted);
    // The renderer needs it, for the copy that is his; its file is gone with the rendering.
    expect(rendered).toContain(planted);
    const all = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => `${e.parentPath}/${e.name}`);
    expect([b.root, b.plans].flatMap(all).filter((f) => readFileSync(f, "latin1").includes(planted))).toEqual([]);
    expect([b.log.join("\n").includes(planted), JSON.stringify(b.stored()).includes(planted), JSON.stringify(v).includes(planted)]).toEqual([false, false, false]);
  });

  test("R50 an item without a row is named and nothing is rendered; when nobody answered, the next opening asks again", async () => {
    const b = await both(), one = print(paperKey("tap-both-a")), rows = (data: unknown) => ({ exit: 0, stdout: JSON.stringify({ ok: true, status: "ok", schemaVersion: "academy.edu-ops/4", command: "item-bank lectures", data }) });
    await chooses(b, "tap-both-a", [14, 11]);
    b.instead = (argv) => (argv[1] === "lectures" ? { exit: null, stdout: "" } : null);
    expect((await b.view("print", one, to)).code).toBe("killed_or_timed_out");
    b.instead = (argv) => (argv[1] === "lectures" ? rows({ items: [{ lectureKey: itemKey(11), lecture_key: itemKey(11) }], totalCount: 1 }) : null);
    expect((await b.view("print", one, to)).code).toBe("item_row_missing");
    expect(merges(b)).toEqual([]);
  });

  test("G25, R41 his copy holds the answers of our own items, from the very rows; a row without its answer gives none", async () => {
    const b = await both(), of = (with_: boolean) => ({ subject: "teacher:t-1", day: TODAY, thing: paperKey(with_ ? "tap-both-a" : "tap-both-b") });
    await chooses(b, "tap-both-a", [14, 11]); await chooses(b, "tap-both-b", [12, 13], SITTINGS.mira_old);
    const rowsOf = (keys: string[], answered: boolean) => ({ exit: 0, stdout: JSON.stringify({ ok: true, status: "ok", schemaVersion: "academy.edu-ops/4", command: "item-bank lectures", data: { items: keys.map((k, i) => ({ lectureKey: k, lecture_key: k, ...(answered || i ? { answer: "3" } : {}) })), totalCount: keys.length } }) });
    b.instead = (argv) => (argv[1] === "lectures" ? rowsOf(argv.slice(2), !argv.includes(itemKey(12))) : null);
    const v = await b.view("print", of(true), to), files = (v.content as { files: { name: string; role?: string }[] }).files;
    expect([v.view.presses[0]!.off, files.map((f) => f.role ?? "student"), merges(b).map((a) => a.includes("--variant=both"))]).toEqual([undefined, ["answer"], [true]]);
    expect(((await b.view("print", of(false), to)).content as { files: object[] }).files).toHaveLength(0);
    // The pupil's own packet is rendered without them.
    expect(((await b.view("print", print(paperKey("tap-both-a")), to)).content as { files: object[] }).files).toHaveLength(1);
    expect(merges(b).map((a) => a.includes("--variant=both"))).toEqual([true, false, false]);
  });

  test("R39 a print goes to a printer that was only found; a second one elsewhere names the unclear first, and goes out with his count of it", async () => {
    const b = await both(), key = paperKey("tap-both-a"), HALL = { printer: "p-0a1b2c3d" };
    await chooses(b, "tap-both-a", [14, 11]);
    const v = await b.view("print", print(key), HALL);
    expect([v.recipient, v.view.presses[0]!.off]).toEqual(["printer:p-0a1b2c3d", undefined]);
    b.mode = "print apply=unverified";
    expect(await b.send(v, "tap-both-hall")).toMatchObject({ is: "kept" });
    await b.live(900, () => b.effect("tap-both-hall").askHim);
    const printed = b.asked.filter((a) => a[0] === "print" && ["plan", "apply"].includes(a[1]!)).map((a) => [a[1], a.includes("--printer=p-0a1b2c3d"), a.some((x) => x.startsWith("--printer-host"))]);
    expect([b.effect("tap-both-hall").askHim, printed]).toEqual([true, [["plan", true, false], ["apply", false, false]]]);
    expect((await b.board()).rows.some((r) => r.part === "effect" && r.key === effectKey("tap-both-hall"))).toBe(true);
    expect(await b.press({ do: "count_sheets", tap: "tap-both-count", effect: effectKey("tap-both-hall"), sheets: 0, printer_stopped: true })).toMatchObject({ is: "kept" });
    b.mode = "ok";
    const again = await b.view("print", print(key), to);
    expect(await b.send(again, "tap-both-bench")).toMatchObject({ is: "kept" });
    await b.live(60, () => b.effect("tap-both-bench").state === "refused");
    const [, code, there] = b.end("tap-both-bench"), came_out = there.split("\n").map((l) => ({ print: l.slice(0, l.indexOf(":")), sheets: 0 }));
    expect([code, came_out.length]).toEqual(["print_earlier_unclear", 1]);
    const counted = await b.view("print", print(key), { ...to, came_out });
    expect(await b.send(counted, "tap-both-counted")).toMatchObject({ is: "kept" });
    await b.live(60, () => b.effect("tap-both-counted").state === "confirmed");
    expect(b.end("tap-both-counted")[0]).toBe("confirmed");
  });

  test("G15, R39 a printer that does not answer is away; one that was only found by the search is told apart", async () => {
    const b = await both((x) => { x.addresses = { "printer:bench": "192.0.2.10" }; }), list = (usable: boolean) => JSON.stringify({ ok: true, status: "ok", schemaVersion: "academy.edu-ops/4", command: "print printers", data: { status: "listed", printers: [{ id: null, name: null, default: true, usable, whyNot: usable ? null : { code: "away" }, twoSided: null, color: null }, { id: "p-0a1b2c3d", name: "Hall", default: false, usable: true, whyNot: null, twoSided: true, color: true }] } });
    await chooses(b, "tap-both-a", [14, 11]);
    b.instead = (argv) => (argv[1] === "printers" ? { exit: 0, stdout: list(false) } : null);
    expect((await b.view("print", print(paperKey("tap-both-a")), to)).view.presses[0]!.off).toBe("printer_away");
    expect((await runnerAnswers(b.settings.runner!).others("print", print(paperKey("tap-both-a"))))["found"]).toEqual([{ id: "p-0a1b2c3d", name: "Hall", state: "ready", twoSided: true, color: true }]);
    b.now += 11 * 60_000;
    b.instead = (argv) => (argv[1] === "printers" ? { exit: 0, stdout: list(true) } : null);
    expect((await b.view("print", print(paperKey("tap-both-a")), to)).view.presses[0]!.off).toBeUndefined();
  });

  test("G23 the report on a book that he put on Drive is printed from the very file", async () => {
    const b = await both(), deneb = PUPILS.deneb, report = `${deneb.key}|ZZ02`, at = `${b.root}/report.pdf`;
    writeFileSync(at, blankPdf(3));
    const sha256 = b.files.keep(at), content = { file: "report.pdf", sha256, name: deneb.name, title: "Lantern 1-1", version: "v1" }, ask = async () => (await runnerAnswers(b.settings.runner!).others("print", { subject: deneb.key, day: TODAY, thing: `report:${report}` }))["files"];
    expect(await ask()).toEqual([]);
    const effect = storeRef("effect", "e-both-drive"), digest = "1".repeat(64);
    for (const [i, a] of [
      { action_type: "request_effect", parameters: { this: effect, kind: "drive", job: "book_report", subject: deneb.key, thing: report, day: TODAY, recipient: "drive:reports", digest, base: "", content: JSON.stringify(content), uses: [], papers: [], sheets_total: 0, teacher: storeRef("teacher", "t-1"), device: "pc", tapped_at: b.utc } },
      { action_type: "take_turn", parameters: { effect } }, { action_type: "begin_effect", parameters: { effect, digest, base: "", plan_dir: "/invented/plan" } }, { action_type: "confirm_effect", parameters: { effect, readback: "{}" } },
    ].entries()) expect(b.store.write({ request_id: `drive-${i}`, actions: [{ request_id: "1", ...a }] }, b.utc)).toMatchObject({ ok: true });
    expect(await ask()).toEqual([{ name: "report.pdf", sha256, pages: 3, role: "student", title: "Lantern 1-1" }]);
  });
});
/** An empty PDF of so many pages, small and real. */
function blankPdf(pages: number): string {
  const kids = Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(" "), objects = ["<</Type/Catalog/Pages 2 0 R>>", `<</Type/Pages/Kids[${kids}]/Count ${pages}>>`, ...Array.from({ length: pages }, () => "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>")];
  return `%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj${o}endobj\n`).join("")}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\n%%EOF\n`;
}

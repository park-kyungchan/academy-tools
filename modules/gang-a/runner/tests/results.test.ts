/** Results of the LMS over page, service and runner together (contract R57, Q86 of jobs.md). */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, modes } from "../../contract/fake/edu-ops.ts";
import { BOOKS, PUPILS, TEACHER, TODAY, UNITS } from "../../contract/invented/class.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { recordKey, sectionStateKey, storeRef } from "../../contract/keys.ts";
import { memoryStore } from "../../contract/schema/try/rules.ts";
import type { Edition, Unit } from "../../contract/store/books.ts";
import { fromResults, type ItemRow, type TestRow } from "../../contract/store/from-results.ts";
import type { Batch } from "../../contract/store/memory.ts";
import { runnerAnswers } from "../ask.ts";
import { digestOf } from "../files.ts";
import { RANK, Turns } from "../resources.ts";
import { Results } from "../results.ts";
import { OntStore, type StoreRead, type StoreReadAnswer } from "../store.ts";
import { Both } from "./both.ts";
import { row } from "./presses.ts";

setDefaultTimeout(60_000);
const open: Both[] = [];
afterEach(async () => { for (const b of open.splice(0)) await b.close(); });
afterAll(sweep);
const both = async (ready: (b: Both) => void = () => {}): Promise<Both> => { const b = new Both(); open.push(b); b.results = true; b.tests = []; ready(b); return await b.open(); };
const { vega, rigel, mira } = PUPILS, S = 1000, MINUTE = 60 * S;
const item = (ordinal: number, result: string, type = "obj"): ItemRow => ({ ordinal, lectureKey: `9100000000${ordinal}`, patNo: "920000000001", patName: "A type", type, difficulty: 2, maxScore: 10, result });
/** Three wrong and a written answer that nobody has marked, which the LMS counts as right. */
const five = (more: Partial<TestRow> = {}): TestRow => ({ ass_no: "1005", testing_no: "930000000001", paper_no: "940000000001", paper_title: `[DailyTest] 1-1. Prime factors - ${vega.name}`, taken_date: TODAY, score: 40, correct_count: 2, item_count: 5, wrong_ordinals: "1,2,3", items: [item(1, "X"), item(2, "X"), item(3, "X"), item(4, "O", "des"), item(5, "O")], ...more });
const reads = async (b: Both, student?: string): Promise<{ results: { student: string }[] }> => (await (await b.ask("/api/read", student === undefined ? {} : { student })).json()) as { results: { student: string }[] };
const line = async (b: Both, student: string) => (await b.board()).results.find((r) => r.student === student);
/** The runner lives until the pupil was read in the last minute, or until it says this code. */
async function until(b: Both, student: string, code?: string): Promise<void> {
  for (let n = 0; n < 400; n++) { const r = await line(b, student); if (r && r.code === code && (code !== undefined || Date.parse(r.at) >= b.now - MINUTE)) return; await b.live(3); await Bun.sleep(2); }
  throw new Error("it was not read");
}
const since = (b: Both, who = vega): string[] => b.asked.filter((a) => a[0] === "assessments" && a[1] === who.lms).map((a) => a.find((x) => x.startsWith("--since="))!.slice(8));
const rowsOf = async (b: Both, sitting: string) => (await b.board()).rows.filter((r) => r.part === "item" && r.key.startsWith(`${sitting}|`)).map((r) => [r.n, r.state]).sort();
/** Orrery as the structure files would have it, with a paper number for its first section. */
const ORRERY: Edition = { code: "ZZ01", courseKey: BOOKS[0].course, label: BOOKS[0].title, name: BOOKS[0].title, id: null, workbook: false, revision: "", curriculum: "", skipped: 0,
  units: UNITS.filter((u) => u.edition === "ZZ01").map((u, i): Unit => ({ key: u.key, parent: u.parent, level: u.level, title: u.title, no: u.no, position: i + 1, chapter: "1", code: u.no, ...(u.key === "ZZ01|11|1" ? { paper: "940000000011" } : {}) })) };

test("Q86, R57 (a) three wrong and an unmarked one stand on the board after one opening, without a press; the same reading again writes nothing", async () => {
  const b = await both();
  await b.board(); await until(b, vega.key);
  b.tests = [five()]; b.now += 10 * MINUTE;
  const seq = b.dump();
  await reads(b, vega.key); await until(b, vega.key);
  await b.until("the board has them", async () => (await rowsOf(b, "lms:930000000001")).length === 4);
  expect(await rowsOf(b, "lms:930000000001")).toEqual([[1, "open"], [2, "open"], [3, "open"], [4, "ungraded"]]);
  const kept = b.dump();
  expect(kept).toBeGreaterThan(seq);
  b.now += 10 * MINUTE;
  await reads(b, vega.key); await until(b, vega.key);
  expect(b.dump()).toBe(kept);
  // Never read: since the first day with this teacher. Then since the day before the last whole reading.
  expect(since(b)).toEqual([vega.from, "2027-01-10", "2027-01-10"]);
  expect((await line(b, vega.key))?.code).toBeUndefined();
});

test("R86 the pupils of a lesson part are read one after the other when it begins, once; one opened again within five minutes is not read again", async () => {
  const b = await both();
  await b.board();
  for (const p of [vega, rigel, mira]) await until(b, p.key);
  const n = b.asked.length;
  await b.board(); await reads(b, vega.key); await b.live(60);
  expect([b.asked.length, new Set(since(b).concat(since(b, rigel), since(b, mira))).size]).toEqual([n, 2]);
  // The answer to "Read today" does not wait; what stands is told with its time, also after a new start of the service.
  const first = (await b.board()).results;
  b.now += 6 * MINUTE;
  const held: (() => void)[] = [];
  b.before = (argv) => (argv[0] === "assessments" ? new Promise<void>((r) => { held.push(r); }) : undefined);
  try {
    const told = (await reads(b)).results as typeof first;
    expect(told.filter((r) => r.at !== "")).toEqual(first.map((r) => ({ ...r, asked: told[0]!.asked!, by: "press" })));
    expect(told.every((r) => r.asked !== undefined && r.by === "press")).toBe(true);
  } finally {
    b.before = null;
    for (const r of held.splice(0)) r();
  }
  for (const p of [vega, rigel, mira]) await until(b, p.key);
  expect(since(b)).toHaveLength(2);
  // A reading that is still asked for or under way is begun anew by the next start (R94), so this waits until none is.
  const waits = async (): Promise<number> => (await b.board()).results.filter((r) => r.asked !== undefined || r.begun !== undefined || r.again !== undefined).length;
  for (let n = 0; n < 400 && (await waits()) > 0; n++) { await b.live(3); await Bun.sleep(2); }
  expect(await waits()).toBe(0);
  const was = (await b.board()).results;
  await b.service.stop(); await b.serve();
  expect((await b.board()).results).toEqual(was);
});

test("R57 (b) a wrong answer in a section that he called done: the section stays done, the answer is open work", async () => {
  const b = await both((x) => { x.books = { ofCourse: (c) => (c.courseKey === ORRERY.courseKey ? ORRERY : null), ofPaper: () => null }; x.tests = [five({ ass_no: "1002", paper_no: "940000000011" })]; }), state = sectionStateKey(vega.key, "ZZ01|11|1"), was = b.store.m.get("section_state", state)!.props;
  await reads(b, vega.key); await until(b, vega.key);
  expect(b.store.m.get("sitting", "lms:930000000001")?.props["section"]).toEqual(storeRef("book_unit", "ZZ01|11|1"));
  expect([was["state"], b.store.m.get("section_state", state)!.props["state"]]).toEqual(["done", "done"]);
  await b.until("open work", async () => (await rowsOf(b, "lms:930000000001")).filter(([, s]) => s === "open").length === 3);
});

test("R57 the sections of a book are read while it is in use, and of a finished one until its report is handed in or left out", async () => {
  const b = await both(), him = storeRef("student", vega.key), bound = (no: string): unknown => storeRef("textbook_binding", `${vega.key}|${no}`), act = (tap: string, action_type: string, parameters: Record<string, unknown>): void => expect(b.store.write({ request_id: tap, actions: [{ request_id: "1", action_type, parameters }] }, b.utc)).toMatchObject({ ok: true });
  const books = async (): Promise<string[]> => { const from = b.asked.length; b.now += 10 * MINUTE; await reads(b, vega.key); await until(b, vega.key); return b.asked.slice(from).map((a) => a.join(" ")).filter((c) => /(^|[ =])770( |$)/.test(c)); };
  // The pupils of the lesson part are read as it begins: those readings were asked for before anything here, so they end first.
  await b.board();
  for (const p of [vega, rigel, mira]) await until(b, p.key);
  act("bind-1", "bind_textbook", { binding: bound("770"), student: him, book_no: "770", course_key: ORRERY.courseKey, book_label: ORRERY.label, status: "active" });
  expect(await books()).toHaveLength(1);
  act("bind-2", "retire_binding", { student: him, binding: bound("770") });
  expect(await books()).toHaveLength(0);
  act("bind-3", "end_book", { this: storeRef("student_book", `${vega.key}|ZZ01`), state: "finished", until_on: TODAY });
  expect(await books()).toHaveLength(1);
});

test("R57 (c) two pupils are being read when he presses [Save]: his save is next, and the reading goes on behind it", async () => {
  const b = await both((x) => { x.world.rows[`${vega.lms}|${TODAY}`] = {}; });
  await b.press({ do: "write_record", tap: "tap-res-write", student: vega.key, day: TODAY, text: { progress: "Common divisors", homework: "- step 1", lesson_memo: "", attendance: "Y" } }, [`lesson_record:${recordKey(vega.key, TODAY)}`]);
  const v = await b.record({ student: vega.key, day: TODAY }, "tap-res-save"), from = b.asked.length;
  let pressed = "";
  b.before = async (argv) => { if (argv[0] !== "assessments" || pressed) return; pressed = "now"; const a = await b.send(v, "tap-res-save"); pressed = a.is === "kept" ? a.is : JSON.stringify(a); };
  await reads(b, rigel.key); await reads(b, mira.key);
  await b.live(60, () => pressed !== "");
  await b.until("his press is answered", () => pressed !== "now");
  await b.live(120);
  const calls = b.asked.slice(from).map((a) => a[0]!), held = calls.indexOf("assessments"), save = b.asked.slice(from).findIndex((a) => a.join(" ").startsWith("dailyrecord apply"));
  expect(pressed).toBe("kept");
  expect(b.effect("tap-res-save").state).toBe("confirmed");
  // From the reading that was on its way to his save there are only calls of his save.
  // The look at his DailyTest directly before the save is one of them, since the record has the code that was counted (R48).
  expect(b.asked.slice(from).slice(held + 1, save + 1).every((a) => a[0] === "dailyrecord" || (a[0] === "assessments" && a.join(" ").includes(vega.lms)))).toBe(true);
  expect(calls.slice(save + 1)).toContain("assessments");
  for (const p of [rigel, mira]) { await b.until("they are read", async () => ((await line(b, p.key))?.at ?? "") !== ""); expect((await line(b, p.key))!.code).toBeUndefined(); }
});

test("Q86 killed between any two batches, the next reading completes it", async () => {
  const tests = [five(), five({ testing_no: "930000000002", paper_no: "940000000002" })], whole = await both((x) => { x.tests = tests; });
  const keys = (b: Both): string[] => ["sitting", "attempt_item", "item", "item_type"].flatMap((t) => b.store.m.keys(t)).sort();
  await reads(whole, vega.key); await until(whole, vega.key);
  const all = keys(whole);
  for (let n = 1; ; n++) {
    const b = await both((x) => { x.tests = tests; }), write = b.store.write.bind(b.store);
    let kept = 0;
    b.store.write = (x, now) => { if (x.request_id.startsWith("read-") && ++kept > n) throw new Error("killed"); return write(x, now); };
    await reads(b, vega.key); await b.live(20);
    if (kept <= n) { expect(n).toBeGreaterThan(2); break; }
    await until(b, vega.key, "not_known_yet");
    expect(keys(b).length).toBeLessThan(all.length);
    b.store.write = write;
    await b.halt(); await b.run();
    b.now += MINUTE;
    await reads(b, vega.key); await b.live(60);
    expect({ n, keys: keys(b) }).toEqual({ n, keys: all });
  }
});

test("R48 a report that an unmarked answer stopped: the reading follows at once, and he finds the answer to mark", async () => {
  const b = await both((x) => { x.world.rows[`${vega.lms}|${TODAY}`] = { ...row }; });
  await reads(b, vega.key); await until(b, vega.key);
  const v = await b.view("study_report", { student: vega.key, day: TODAY }, { total: "A" });
  b.tests = [five()];
  await b.send(v, "tap-res-report");
  await b.live(60);
  expect(b.end("tap-res-report")).toEqual(["refused", "score_not_marked", "[DailyTest] 1-1. Prime factors"]);
  await b.until("it is read", async () => { await b.live(3); return (await rowsOf(b, "lms:930000000001")).length === 4; });
  expect(b.asked.filter((a) => a[0] === "assessments" && a[1] === vega.lms).at(-1)).toContain("--fresh");
});

test("R57 fifty tests or more, some without their items: he reads why, and the next reading begins at the oldest that lacks them", async () => {
  const b = await both((x) => { x.tests = Array.from({ length: 52 }, (_, i) => five({ testing_no: `9300000001${10 + i}`, paper_no: `9400000001${10 + i}`, taken_date: `2026-${i < 26 ? "10" : "11"}-${String(1 + (i % 26)).padStart(2, "0")}`, ...(i === 7 ? { items: [] } : {}) })); });
  await reads(b, vega.key); await until(b, vega.key, "too_many_at_once");
  await reads(b, vega.key); await b.live(900, () => since(b).length > 1);
  expect(since(b)).toEqual([vega.from, "2026-10-08"]);
});

test("R57 a store that came back from a dump has lost what was read: it is read from the first day again", async () => {
  const b = await both((x) => { x.tests = [five()]; }), dump = b.dump();
  await reads(b, vega.key); await until(b, vega.key);
  b.restore(dump);
  await b.live(60);
  await b.until("the store is here", async () => (await b.board()).store === "here");
  await reads(b, vega.key);
  await b.until("it is read again", async () => { await b.live(3); return b.store.m.get("sitting", "lms:930000000001") !== null; });
  expect(new Set(since(b))).toEqual(new Set([vega.from]));
});

test("R57 without a runner, and with an account that is busy, the results stay as old as they are and say why", async () => {
  const b = await both();
  await reads(b, vega.key); await until(b, vega.key);
  const at = (await line(b, vega.key))!.at;
  await b.halt(); b.now += 10 * MINUTE;
  await reads(b, vega.key);
  await b.until("it says why", async () => (await line(b, vega.key))?.code !== undefined);
  expect(await line(b, vega.key)).toMatchObject({ student: vega.key, at, code: "not_known_yet" });
  // The runner is back: what could not be read is read, without a press.
  await b.run(); await until(b, vega.key);
  // Gone and back before anybody saw that it was away: the same.
  const says = b.read("says");
  await b.halt(); writeFileSync(b.path("says"), says); b.now += 10 * MINUTE;
  await reads(b, vega.key);
  await b.until("it says why", async () => (await line(b, vega.key))?.code !== undefined);
  await b.run(); await until(b, vega.key);
});

test("G17 a page of a file comes as a picture, the card of an item is fetched once, and another file or address gives nothing", async () => {
  const b = await both(), at = join(scratch("pdf"), "x.pdf");
  let fetched = 0;
  b.web = () => { fetched++; return Promise.resolve(new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]))); };
  writeFileSync(at, "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 72 72]>>endobj\ntrailer<</Root 1 0 R>>\n");
  b.files.keep(at);
  const get = async (path: string) => { const r = await b.ask(path); return [r.status, r.headers.get("content-type")]; };
  expect(existsSync(at)).toBe(true);
  expect(await get(`/api/page/${digestOf(at)}/1`)).toEqual([200, "image/png"]);
  expect((await get(`/api/page/${digestOf(at)}/2`))[0]).toBe(404);
  expect((await get(`/api/page/${"0".repeat(64)}/1`))[0]).toBe(404);
  for (let n = 0; n < 2; n++) expect(await get("/api/card/900000004001")).toEqual([200, "image/png"]);
  expect([fetched, b.asked.filter((a) => a[0] === "item-bank").length]).toEqual([1, 1]);
  b.web = () => Promise.resolve(new Response("<svg/>"));
  expect((await get("/api/card/900000004002"))[0]).toBe(404);
});

test("what he pressed for goes first, then the reading he looks at, then what nobody waits for; what runs is not broken off", async () => {
  const t = new Turns(), done: string[] = [], as = (name: string) => async () => { await Bun.sleep(1); done.push(name); };
  const first = t.take("lms", as("running"), RANK.behind);
  await Bun.sleep(0);
  const all = [t.take("lms", as("behind"), RANK.behind), t.take("lms", as("looks 1"), RANK.awaited), t.take("lms", as("looks 2"), RANK.awaited), t.take("lms", as("his"))];
  const failed = t.take("lms", () => Promise.reject(new Error("no")), RANK.awaited).catch(() => done.push("failed"));
  await Promise.all([first, ...all, failed]);
  expect(done).toEqual(["running", "his", "looks 1", "looks 2", "failed", "behind"]);
});

test("R57 marks on the LMS that are not those of the store are told by the name of the test and its numbers; the store keeps its own, and a reading that fails does not take it back", async () => {
  const b = await both((x) => { x.tests = [five()]; });
  await b.board(); await until(b, vega.key);
  expect((await line(b, vega.key))?.differs).toBeUndefined();
  const rows = await rowsOf(b, "lms:930000000001");
  b.tests = [five({ wrong_ordinals: "1,2,3,5", correct_count: 1, items: [item(1, "X"), item(2, "X"), item(3, "X"), item(4, "O", "des"), item(5, "X")] })]; b.now += 10 * MINUTE;
  await reads(b, vega.key); await until(b, vega.key);
  const said = [{ sitting: "lms:930000000001", label: "[DailyTest] 1-1. Prime factors", numbers: [5] }];
  expect([(await line(b, vega.key))?.differs, await rowsOf(b, "lms:930000000001")]).toEqual([said, rows]);
  b.now += 10 * MINUTE; b.instead = (argv) => (argv[0] === "assessments" ? { exit: null, stdout: "" } : null);
  await reads(b, vega.key); await b.until("it says that it could not be read", async () => { await b.live(3); return (await line(b, vega.key))?.code !== undefined; });
  expect((await line(b, vega.key))?.differs).toEqual(said);
});

test("R94 (c) nothing new reports fresh_results 0; one new test with three answers and two new units of a book reports 1", async () => {
  const withTwoNewUnits: Edition = {
    ...ORRERY,
    units: [
      ...ORRERY.units,
      { key: "ZZ01|30", parent: "", level: "large", title: "Chapter 3", no: "3", position: ORRERY.units.length + 1, chapter: "3", code: "3" },
      { key: "ZZ01|31", parent: "ZZ01|30", level: "small", title: "Unit 3-1", no: "1", position: ORRERY.units.length + 2, chapter: "3", code: "3-1" },
    ],
  };
  let useBook = false;
  const b = await both((x) => {
    x.tests = [];
    x.books = { ofCourse: (c) => (useBook && c.courseKey === ORRERY.courseKey ? withTwoNewUnits : null), ofPaper: () => null };
  });
  // The part that begins reads all three, and the false LMS gives each of them the same tests: a new one must come after them.
  await b.board(); for (const p of [vega, rigel, mira]) await until(b, p.key);
  await reads(b, vega.key); await until(b, vega.key);
  expect((await line(b, vega.key))?.fresh_results).toBe(0);
  useBook = true;
  b.tests = [five({ testing_no: "930000000099", paper_no: "940000000099", items: [item(1, "X"), item(2, "X"), item(3, "X"), item(4, "O"), item(5, "O")] })];
  b.now += 10 * MINUTE;
  await reads(b, vega.key); await until(b, vega.key);
  expect((await line(b, vega.key))?.fresh_results).toBe(1);
  expect(b.store.m.keys("book_unit").filter((k) => k === "ZZ01|30" || k === "ZZ01|31")).toHaveLength(2);
  expect(b.store.m.keys("attempt_item").filter((k) => k.startsWith("lms:930000000099|"))).toHaveLength(3);
  b.now += 10 * MINUTE;
  await reads(b, vega.key); await until(b, vega.key);
  expect((await line(b, vega.key))?.fresh_results).toBe(0);
});

test("R94 (i) (j) (k) a press sends --fresh to tests and sections (not student); copy is told unless tests and sections both prove hit false and source lms_live (missing cache counts as copy)", async () => {
  const withHit = (b: Both, hits: { student?: boolean; tests?: boolean; sections?: boolean }) => (argv: readonly string[]) => {
    const hit = argv[0] === "student" ? hits.student : argv[0] === "assessments" ? hits.tests : argv[0] === "textbook-results" ? hits.sections : undefined;
    if (hit === undefined) return null;
    const a = answer(argv, b.world, modes(b.mode)), body = JSON.parse(a.stdout) as { data?: Record<string, unknown>; cache?: Record<string, unknown> };
    // The recording counts a section that it does not hold; here the list is whole.
    return { ...a, stdout: JSON.stringify({ ...body, ...(argv[0] === "textbook-results" ? { data: { ...body.data, sectionsTotal: 0 } } : {}), cache: { ...(body.cache ?? {}), hit } }) };
  };
  const withoutCache = (b: Both) => (argv: readonly string[]) => {
    if (argv[0] !== "assessments" && argv[0] !== "textbook-results") return null;
    const a = answer(argv, b.world, modes(b.mode)), body = JSON.parse(a.stdout) as Record<string, unknown>;
    delete body["cache"];
    return { ...a, stdout: JSON.stringify(body) };
  };
  const pressRead = async (b: Both): Promise<readonly string[][]> => {
    b.now += 10 * MINUTE;
    const from = b.asked.length, sentAt = b.now;
    await b.ask("/api/read", { student: vega.key, again: true });
    for (let n = 0; n < 400; n++) {
      const r = await line(b, vega.key);
      if (r?.ended !== undefined && Date.parse(r.ended) >= sentAt && r.begun === undefined && r.asked === undefined) return b.asked.slice(from);
      await b.live(3); await Bun.sleep(2);
    }
    throw new Error("it was not read");
  };

  const b = await both();
  await b.board();
  for (const p of [vega, rigel, mira]) await until(b, p.key);
  b.store.write({ request_id: "bind-fresh", actions: [{ request_id: "1", action_type: "bind_textbook", parameters: { binding: storeRef("textbook_binding", `${vega.key}|770`), student: storeRef("student", vega.key), book_no: "770", course_key: ORRERY.courseKey, book_label: ORRERY.label, status: "active" } }] }, b.utc);

  b.instead = withHit(b, { tests: true, sections: false });
  const asked = await pressRead(b);
  expect(asked.findLast((a) => a[0] === "student" && a[1] === "show")).not.toContain("--fresh");
  expect(asked.findLast((a) => a[0] === "assessments")).toContain("--fresh");
  expect(asked.findLast((a) => a[0] === "textbook-results")).toContain("--fresh");
  expect(await line(b, vega.key)).toMatchObject({ copy: true });
  expect((await line(b, vega.key))?.fresh_results).toBeUndefined();

  b.instead = withHit(b, { tests: false, sections: true });
  await pressRead(b);
  expect(await line(b, vega.key)).toMatchObject({ copy: true });
  expect((await line(b, vega.key))?.fresh_results).toBeUndefined();

  b.instead = withHit(b, { student: true, tests: false, sections: false });
  await pressRead(b);
  expect(await line(b, vega.key)).toMatchObject({ fresh_results: 0 });
  expect((await line(b, vega.key))?.copy).toBeUndefined();

  b.instead = withoutCache(b);
  await pressRead(b);
  expect(await line(b, vega.key)).toMatchObject({ copy: true });
  expect((await line(b, vega.key))?.fresh_results).toBeUndefined();
});

test("R94 a fresh read waits for a running non-fresh read and runs fresh after it; two fresh reads and a later non-fresh read join", async () => {
  const testsCalls: { fresh: boolean; release: () => void }[] = [];
  let active = 0, maxActive = 0, hold = true;
  let started!: () => void;
  const inFlight = new Promise<void>((res) => { started = res; });
  let started2!: () => void;
  const inFlight2 = new Promise<void>((res) => { started2 = res; });
  const r = new Results({
    store: {
      get: (t) => (t === "student" ? { key: vega.key, revision: "1/1", props: { student_id: vega.lms } } : null),
      fn: () => [],
      batch: () => ({ ok: true, again: true, edits: [] }),
      read: (reads) => reads.map((x) => ({ ok: true, value: x.op === "get" ? (x.type === "student" ? { key: vega.key, revision: "1/1", props: { student_id: vega.lms } } : null) : [] })),
    },
    now: () => Date.parse("2027-01-11T08:00:00Z"),
    log: () => {},
    file: join(scratch("results-fresh"), "read.json"),
    quiet: () => Promise.resolve(),
    ask: async (c) => {
      if (c.op === "read.student") return { is: "ok", data: { student: { studentName: vega.name }, courses: [] } };
      if (c.op === "read.tests") {
        active++;
        maxActive = Math.max(maxActive, active);
        const fresh = c.input["fresh"] === true;
        try {
          if (hold) {
            await new Promise<void>((release) => { testsCalls.push({ fresh, release }); started(); });
          } else {
            testsCalls.push({ fresh, release: () => {} });
          }
        } finally {
          active--;
        }
        return { is: "ok", data: { results: [] }, ...(fresh ? {} : { copy: true as const }) };
      }
      throw new Error(`unexpected op ${c.op}`);
    },
  });

  const open1 = r.read({ student: vega.key, books: [] });
  await inFlight;
  hold = false;
  const fresh1 = r.read({ student: vega.key, books: [], fresh: true });
  const fresh2 = r.read({ student: vega.key, books: [], fresh: true });
  const open2 = r.read({ student: vega.key, books: [] });
  expect([testsCalls.length, maxActive]).toEqual([1, 1]);
  testsCalls[0]!.release();
  const [a1, f1, f2, a2] = await Promise.all([open1, fresh1, fresh2, open2]);
  expect(testsCalls.map((c) => c.fresh)).toEqual([false, true]);
  expect(maxActive).toBe(1);
  expect(a1.copy).toBe(true);
  expect([f1.copy, f2.copy, a2.copy]).toEqual([undefined, undefined, undefined]);

  hold = true;
  started = started2;
  const f3 = r.read({ student: vega.key, books: [], fresh: true });
  await inFlight2;
  const o3 = r.read({ student: vega.key, books: [] });
  expect(testsCalls.map((c) => c.fresh)).toEqual([false, true, true]);
  testsCalls[2]!.release();
  const [a3, a4] = await Promise.all([f3, o3]);
  expect([testsCalls.length, maxActive, a3.copy, a4.copy]).toEqual([3, 1, undefined, undefined]);
});

test("R97 read never asks prestudy; films asks it apart with and without --fresh, answers none when unwanted or checked, refuses with { code }, and never throws", async () => {
  const givePrestudyHw = (b: Both, checked: boolean) => {
    const who = { teacher: storeRef("teacher", TEACHER), device: "pc", tapped_at: b.utc };
    const actions = [
      {
        request_id: "1",
        action_type: "set_homework",
        parameters: {
          this: storeRef("lesson_decision", "d-pre-hw"),
          ...who,
          proposal_by: "nobody",
          seen: [],
          options: ["preview_video"],
          choice: "preview_video",
          expected: "film uploaded",
          check_on: TODAY,
          blind: false,
          on_paper_first: false,
          homework: storeRef("homework", "h-pre-hw"),
          student: storeRef("student", vega.key),
          given_on: "2027-01-08",
          due_on: TODAY,
          text: "- 2027-01-11까지\nPrime factors 예습영상 업로드",
          units: [storeRef("book_unit", "ZZ01|11")],
          parts: [{ line: 0, on: "book_unit", key: "ZZ01|11", how: "preview_video" }],
          free_days: 3,
        },
      },
      ...(checked ? [{
        request_id: "2",
        action_type: "check_homework",
        parameters: {
          this: storeRef("homework", "h-pre-hw"),
          check: storeRef("homework_check", "q-pre-hw"),
          state: "checked",
          done_percent: 100,
          grade: "4",
          not_done: [],
          blind: false,
          ...who,
        },
      }] : []),
    ];
    expect(b.store.write({ request_id: "pre-hw", actions }, b.utc)).toMatchObject({ ok: true });
  };

  // Direct Results: read never asks read.prestudy; films handles none, fresh, refusal, missing id, and thrown errors.
  let hasLms = true, throwGet = false, throwAsk = false, refuseFilm = false;
  let hwRows: { given_on: string; source: string; state: string; parts: string }[] = [
    { given_on: "2027-01-08", source: "", state: "given", parts: JSON.stringify([{ line: 0, on: "book_unit", key: "ZZ01|11", how: "preview_video" }]) },
  ];
  const asked: { op: string; fresh: boolean | undefined }[] = [];
  const direct = new Results({
    store: {
      get: (t) => {
        if (throwGet) throw new Error("store boom");
        return t === "student" && hasLms ? { key: vega.key, revision: "1/1", props: { student_id: vega.lms } } : null;
      },
      fn: (name) => (name === "sql_homework_results" ? hwRows : []),
      read: (reads) => reads.map((x) => ({ ok: true, value: x.op === "get" ? (x.type === "student" && hasLms ? { key: vega.key, revision: "1/1", props: { student_id: vega.lms } } : null) : [] })),
      batch: () => ({ ok: true, again: true, edits: [] }),
    },
    now: () => Date.parse("2027-01-11T12:00:00Z"),
    log: () => {},
    file: join(scratch("results-films-direct"), "read.json"),
    quiet: () => Promise.resolve(),
    ask: async (c) => {
      asked.push({ op: c.op, fresh: c.input["fresh"] === true ? true : c.input["fresh"] === false ? false : undefined });
      if (throwAsk) throw new Error("ask boom");
      if (c.op === "read.student") return { is: "ok", data: { student: { studentName: vega.name }, courses: [] } };
      if (c.op === "read.tests") return { is: "ok", data: { results: [] } };
      if (c.op === "read.prestudy") {
        if (refuseFilm) return { is: "refused", code: "lms_down" };
        return { is: "ok", data: { at: "2027-01-11T12:00:00Z", films: [{ key: "500001", on: "2027-01-09", name: "Unit", looked_at: false }] } };
      }
      throw new Error(`unexpected op ${c.op}`);
    },
  });
  const readRes = await direct.read({ student: vega.key, books: [] });
  expect("prestudy" in readRes).toBe(false);
  expect(asked.some((a) => a.op === "read.prestudy")).toBe(false);
  expect(await direct.films({ student: vega.key })).toEqual({ at: "2027-01-11T12:00:00Z", films: [{ key: "500001", on: "2027-01-09", name: "Unit", looked_at: false }] });
  expect(asked.at(-1)).toEqual({ op: "read.prestudy", fresh: undefined });
  await direct.films({ student: vega.key, fresh: true });
  expect(asked.at(-1)).toEqual({ op: "read.prestudy", fresh: true });
  refuseFilm = true;
  expect(await direct.films({ student: vega.key })).toEqual({ code: "lms_down" });
  refuseFilm = false; throwAsk = true;
  expect(await direct.films({ student: vega.key })).toEqual({ code: "read_failed" });
  throwAsk = false; throwGet = true;
  expect(await direct.films({ student: vega.key })).toEqual({ code: "read_failed" });
  throwGet = false; hasLms = false;
  expect(await direct.films({ student: vega.key })).toEqual({ code: "not_known_there" });
  hasLms = true; hwRows = [];
  expect(await direct.films({ student: vega.key })).toEqual({ none: true });
  hwRows = [{ given_on: "2027-01-08", source: "", state: "checked", parts: JSON.stringify([{ line: 0, on: "book_unit", key: "ZZ01|11", how: "preview_video" }]) }];
  expect(await direct.films({ student: vega.key })).toEqual({ none: true });
  expect(asked.filter((a) => a.op === "read.prestudy")).toHaveLength(4);

  // Over the runner socket: results excludes prestudy and never calls prestudy; films passes --fresh and leaves R94 unchanged.
  const b = await both();
  b.now = Date.parse("2027-01-11T12:00:00Z");
  b.store.write({ request_id: "bind-pre", actions: [{ request_id: "1", action_type: "bind_textbook", parameters: { binding: storeRef("textbook_binding", `${vega.key}|770`), student: storeRef("student", vega.key), book_no: "770", course_key: ORRERY.courseKey, book_label: ORRERY.label, status: "active" } }] }, b.utc);
  givePrestudyHw(b, false);
  const client = runnerAnswers(b.settings.runner!);
  // The runner waits for a quiet moment by its own clock, so that clock has to go on.
  const drive = async <A>(p: Promise<A>): Promise<A> => { let done = false; void p.finally(() => { done = true; }).catch(() => {}); while (!done) { await b.live(3); await Bun.sleep(2); } return await p; };
  const timeless = (x: unknown): string => JSON.stringify(x).replace(/\d{4}-\d\d-\d\dT[0-9:.]+Z/g, "T");
  await drive(client.results({ student: vega.key, books: [{ course: ORRERY.courseKey, book: "770" }] }));
  const from = b.asked.length;
  const res1 = await drive(client.results({ student: vega.key, books: [{ course: ORRERY.courseKey, book: "770" }] }));
  expect(res1).not.toBeNull();
  expect("prestudy" in res1!).toBe(false);
  expect(b.asked.slice(from).some((a) => a[0] === "prestudy")).toBe(false);
  expect(await drive(client.films({ student: vega.key }))).toMatchObject({ films: expect.any(Array) });
  expect(b.asked.findLast((a) => a[0] === "prestudy")).not.toContain("--fresh");
  expect(await drive(client.films({ student: vega.key, fresh: true }))).toMatchObject({ films: expect.any(Array) });
  expect(b.asked.findLast((a) => a[0] === "prestudy")).toContain("--fresh");
  expect(timeless(await drive(client.results({ student: vega.key, books: [{ course: ORRERY.courseKey, book: "770" }] })))).toBe(timeless(res1));
  b.instead = (argv) => (argv[0] === "prestudy" ? { exit: 3, stdout: JSON.stringify({ ok: false, status: "unavailable", exitCode: 3, reasonCode: "lms_down" }) } : null);
  expect(await drive(client.films({ student: vega.key }))).toEqual({ code: "lms_down" });
  expect(timeless(await drive(client.results({ student: vega.key, books: [{ course: ORRERY.courseKey, book: "770" }] })))).toBe(timeless(res1));

  // Older runner refusing unknown ask { is: "refused", code } becomes null.
  const sock = join(scratch("old-runner"), "r.sock");
  let reply: unknown = { is: "refused", code: "input_invalid" };
  const srv = Bun.serve({ unix: sock, fetch: () => Response.json(reply) });
  try {
    const old = runnerAnswers(sock, 2000);
    expect(await old.films({ student: vega.key })).toBeNull();
    reply = { ok: true };
    expect(await old.films({ student: vega.key })).toBeNull();
    reply = { none: true };
    expect(await old.films({ student: vega.key })).toEqual({ none: true });
  } finally {
    await srv.stop(true);
  }
});

test("R94 (l) a list of sections that was cut off is whole only while the tests or the store have what did not come", async () => {
  // Without a day, so that no reading asks for it again: only its number tells that the store has it.
  const b = await both((x) => { x.tests = [five({ testing_no: "930000000077" })]; });
  await b.board();
  for (const p of [vega, rigel, mira]) await until(b, p.key);
  b.store.write({ request_id: "bind-cut", actions: [{ request_id: "1", action_type: "bind_textbook", parameters: { binding: storeRef("textbook_binding", `${vega.key}|770`), student: storeRef("student", vega.key), book_no: "770", course_key: ORRERY.courseKey, book_label: ORRERY.label, status: "active" } }] }, b.utc);
  expect(b.store.m.keys("sitting")).toContain("lms:930000000077");
  b.tests = [];
  const read = async (total: number, names: readonly string[] | null, sections: readonly Record<string, unknown>[] = []) => {
    b.instead = (argv) => {
      if (argv[0] !== "assessments" && argv[0] !== "textbook-results") return null;
      const a = answer(argv, b.world, modes(b.mode)), body = JSON.parse(a.stdout) as { data: Record<string, unknown>; cache?: Record<string, unknown> }, data = { ...body.data };
      if (argv[0] === "textbook-results") { data["sections"] = sections; data["sectionsTotal"] = total; delete data["wrongNoteRows"]; if (names) data["wrongNoteRows"] = names.map((testing_no) => ({ testing_no })); }
      return { ...a, stdout: JSON.stringify({ ...body, data, cache: { ...(body.cache ?? {}), hit: false, source: "lms_live" } }) };
    };
    b.now += 10 * MINUTE; const from = b.now;
    await b.ask("/api/read", { student: vega.key, again: true });
    for (let n = 0; n < 400; n++) { const r = await line(b, vega.key); if (r?.ended !== undefined && Date.parse(r.ended) >= from && r.begun === undefined && r.asked === undefined) return r; await b.live(3); await Bun.sleep(2); }
    throw new Error("it was not read");
  };
  const whole = await read(1, ["930000000077"]);
  expect([whole.code, whole.fresh_results, whole.part]).toEqual([undefined, 0, undefined]);
  const lacks = await read(2, ["930000000077", "930000000078"]);
  expect([lacks.code, lacks.fresh_results, lacks.part]).toEqual([undefined, undefined, true]);
  const counted = await read(2, null);
  expect([counted.code, counted.fresh_results, counted.part]).toEqual([undefined, undefined, true]);
  const again = await read(0, []);
  expect([again.fresh_results, again.part]).toEqual([0, undefined]);
  // A test of the days asked for tells by its number what is older than they are.
  b.tests = [five({ testing_no: "930000000077", taken_date: TODAY })];
  const older = await read(2, ["930000000077", "930000000076"]);
  expect(older.part).toBeUndefined();
  const within = await read(2, ["930000000077", "930000000078"]);
  expect([within.fresh_results, within.part]).toEqual([undefined, true]);
  // (m) As edu-ops sends a test whose items did not come: a score, and nothing of what was right.
  const bare = { correct_count: null, wrong_ordinals: null, items: [] };
  b.tests = [five({ ...bare, testing_no: "930000000090", score: 67 })];
  const scored = await read(0, []);
  expect([scored.fresh_results, scored.part]).toEqual([undefined, true]);
  b.tests = [five({ ...bare, testing_no: "930000000091", score: null })];
  const given = await read(0, []);
  expect([given.fresh_results, given.part]).toEqual([0, undefined]);
  b.tests = [];
  const listed = await read(1, ["930000000092"], [{ testingNo: "930000000092", sourceTitle: "1-2. Factors", score: null, correctCount: null, itemCount: null, items: [] }]);
  expect([listed.fresh_results, listed.part]).toEqual([undefined, true]);
});

test("R57 a sitting that comes only in outside is kept with its day", async () => {
  const b = await both();
  await b.board();
  for (const p of [vega, rigel, mira]) await until(b, p.key);
  b.instead = (argv) => {
    if (argv[0] !== "assessments" || argv[1] !== vega.lms) return null;
    const a = answer(argv, b.world, modes(b.mode)), body = JSON.parse(a.stdout) as { data: Record<string, unknown>; cache?: Record<string, unknown> };
    return { ...a, stdout: JSON.stringify({ ...body, data: { ...body.data, results: [], outside: [five({ testing_no: "930000000081", paper_no: "940000000081", taken_date: "2026-09-15" })] }, cache: { ...(body.cache ?? {}), hit: false, source: "lms_live" } }) };
  };
  b.now += 10 * MINUTE;
  await reads(b, vega.key); await until(b, vega.key);
  expect(b.store.m.get("sitting", "lms:930000000081")?.props).toMatchObject({ date_state: "known", taken_on: "2026-09-15" });
  expect(await rowsOf(b, "lms:930000000081")).toEqual([[1, "open"], [2, "open"], [3, "open"], [4, "ungraded"]]);
});

test("R57 an outside sitting without a result stays open without moving since back", async () => {
  const file = join(scratch("results-outside"), "read.json");
  const calls: { op: string; input: Record<string, unknown> }[] = [];
  const r = new Results({
    store: {
      get: (t) => (t === "student" ? { key: vega.key, revision: "1/1", props: { student_id: vega.lms } } : null),
      fn: () => [],
      batch: () => ({ ok: true, again: true, edits: [] }),
      read: (reads) => reads.map((x) => ({ ok: true, value: x.op === "get" ? (x.type === "student" ? { key: vega.key, revision: "1/1", props: { student_id: vega.lms } } : null) : [] })),
    },
    now: () => Date.parse("2027-01-11T08:00:00Z"),
    log: () => {},
    file,
    quiet: () => Promise.resolve(),
    ask: async (c) => {
      calls.push({ op: c.op, input: c.input });
      if (c.op === "read.student") return { is: "ok", data: { student: { studentName: vega.name }, courses: [] } };
      if (c.op === "read.tests") return { is: "ok", data: { results: [], outside: [{ ass_no: "1005", testing_no: "930000000082", paper_no: "940000000082", paper_title: "[DailyTest] 1-1. Old", taken_date: "2026-09-15", score: null, correct_count: null, item_count: null, wrong_ordinals: null, items: [] }] } };
      throw new Error(`unexpected op ${c.op}`);
    },
  });
  const a1 = await r.read({ student: vega.key, books: [] });
  expect([a1.code, a1.part, a1.kept, a1.tests]).toEqual([undefined, undefined, 0, 0]);
  expect((JSON.parse(readFileSync(file, "utf8")) as Record<string, { since: string }>)[vega.key]?.since).toBe("2027-01-10");
  expect(calls.map((c) => c.op)).toEqual(["read.student", "read.tests"]);
  const a2 = await r.read({ student: vega.key, books: [] });
  expect([a2.code, a2.part, a2.kept, a2.tests]).toEqual([undefined, undefined, 0, 0]);
  expect(calls.map((c) => c.op)).toEqual(["read.student", "read.tests", "read.student", "read.tests"]);
  expect(calls[3]).toEqual({ op: "read.tests", input: { student: vega.lms, since: "2027-01-10" } });
});

test("R57 an answer without outside is read as before", async () => {
  const b = await both((x) => { x.tests = [five({ testing_no: "930000000083", paper_no: "940000000083", taken_date: TODAY })]; });
  b.instead = (argv) => {
    if (argv[0] !== "assessments" || argv[1] !== vega.lms) return null;
    const a = answer(argv, b.world, modes(b.mode)), body = JSON.parse(a.stdout) as { data: Record<string, unknown>; cache?: Record<string, unknown> }, data = { ...body.data };
    delete data["outside"];
    return { ...a, stdout: JSON.stringify({ ...body, data, cache: { ...(body.cache ?? {}), hit: false, source: "lms_live" } }) };
  };
  await reads(b, vega.key); await until(b, vega.key);
  expect(b.store.m.get("sitting", "lms:930000000083")?.props).toMatchObject({ date_state: "known", taken_on: TODAY });
  expect((await line(b, vega.key))?.part).toBeUndefined();
});

const NOW_ISO = "2027-01-11T08:00:00Z";
function seededForty() {
  const m = memoryStore();
  const tests: TestRow[] = Array.from({ length: 40 }, (_, i) => {
    const testing_no = String(930000001000 + i), paper_no = String(940000001000 + i);
    const wrong = [1, 2, 3].map((o) => item(o, "X")).map((x, k) => ({ ...x, lectureKey: `9100${String(i).padStart(2, "0")}000${k + 1}` }));
    return five({ testing_no, paper_no, taken_date: "2027-01-06", item_count: 4, correct_count: 1, wrong_ordinals: "1,2,3", items: [...wrong, item(4, "O")] });
  });
  for (let i = 0; i < 8; i++) {
    const a = m.batch({
      request_id: `r99-paper-${i}`,
      actions: [{ request_id: "1", action_type: "register_paper", parameters: { this: storeRef("paper", `c-r99-${i}`), title: `Paper ${i}`, student: storeRef("student", vega.key), section: storeRef("book_unit", "ZZ01|11"), level: "basic", lms_paper_no: String(940000001000 + i), made_on: "2027-01-06", teacher: storeRef("teacher", "t-1"), device: "terminal", tapped_at: "2027-01-06T00:00:00Z" } }],
    }, NOW_ISO);
    expect(a.ok).toBe(true);
  }
  for (const b of fromResults({ student: vega.key, now: NOW_ISO, day: TODAY, tests: tests.slice(0, 16), editions: [], daysWithoutGap: true }, { find: (t, k) => m.get(t, k), ask: (fn, args) => m.fn(fn, args) }).batches) {
    const a = m.batch(b, NOW_ISO);
    expect(a.ok).toBe(true);
  }
  return { m, tests };
}
const readOnce = (store: ConstructorParameters<typeof Results>[0]["store"], tests: readonly TestRow[], outside: readonly TestRow[] = []) => new Results({
  store, now: () => Date.parse(NOW_ISO), log: () => {}, file: join(scratch("r99-res"), "read.json"), quiet: () => Promise.resolve(),
  ask: async (c) => (c.op === "read.student" ? { is: "ok", data: { student: { studentName: vega.name }, courses: [] } } : { is: "ok", data: { results: tests, outside } }),
}).read({ student: vega.key, books: [] });
const counted = (m: ReturnType<typeof memoryStore>, list: boolean) => {
  let processes = 0;
  const batches: string[] = [], singles: string[] = [];
  const one = (r: StoreRead): StoreReadAnswer => {
    try { return { ok: true, value: r.op === "get" ? m.get(r.type, r.key) : m.fn(r.name, r.parameters) }; }
    catch (e) { return { ok: false, error: e instanceof Error ? e : new Error(String(e)) }; }
  };
  return {
    get processes() { return processes; },
    batches,
    singles,
    store: {
      get: (t: string, k: string) => { processes++; singles.push(t); return m.get(t, k); },
      fn: (n: string, a: Record<string, unknown>) => { processes++; singles.push(n); return m.fn(n, a); },
      batch: (b: Batch) => { processes++; batches.push(JSON.stringify(b)); return m.batch(b, NOW_ISO); },
      read: (reads: readonly StoreRead[]): StoreReadAnswer[] => {
        // Without a list nothing is fetched beforehand: then each question goes singly, as before.
        if (!list) return [];
        processes += Math.ceil(reads.length / 32);
        return reads.map(one);
      },
    },
  };
};
function fakeOnt(mode: "refused" | "killed" | "partial" | "one_error", m: ReturnType<typeof memoryStore>): string {
  const dir = scratch("r99-ont"), script = join(dir, "ont.ts"), bin = join(dir, "ont");
  const snap = JSON.stringify({
    student: m.get("student", vega.key),
    enrollments: m.fn("sql_enrollments", { student: vega.key }),
  });
  writeFileSync(script, [
    `const cmd = process.argv[4], req = JSON.parse(await new Response(Bun.stdin.stream()).text());`,
    `const snap = ${snap};`,
    `const wrap = (o) => o ? [{ head: o.revision, observations: [{ revision: o.revision, fields: Object.fromEntries(Object.entries(o.props).map(([k, value]) => [k, { kind: "value", value }])) }] }] : [];`,
    `if (cmd === "get") { console.log(JSON.stringify({ status: "ok", result: { objects: req.id.object_type === "student" ? wrap(snap.student) : [] } })); }`,
    `else if (cmd === "fn") { const n = process.argv[5]; console.log(JSON.stringify(n === "sql_enrollments" ? { answer: snap.enrollments } : n === "sql_board" || n === "sql_sittings_by_number" || n === "sql_answers_of_sitting" || n === "sql_book" ? { answer: [] } : { status: "refused", code: "unknown_function" })); }`,
    `else if (cmd === "read") {`,
    `  const mode = ${JSON.stringify(mode)};`,
    `  if (mode === "refused") { console.log(JSON.stringify({ status: "refused", code: "invalid_request" })); process.exit(2); }`,
    `  if (mode === "killed") process.kill(process.pid, "SIGKILL");`,
    `  const answers = req.reads.map((r, i) => {`,
    `    if (mode === "partial" && i > 0) return { exit: 2, answer: { status: "refused", code: "read_list_timeout" } };`,
    `    if (mode === "one_error" && i === 1) return { exit: 2, answer: { status: "refused", code: "no_such" } };`,
    `    if (r.op === "get") return { exit: 0, answer: { status: "ok", result: { objects: r.request.id.object_type === "student" ? wrap(snap.student) : [] } } };`,
    `    return { exit: 0, answer: { answer: r.name === "sql_enrollments" ? snap.enrollments : [] } };`,
    `  });`,
    `  console.log(JSON.stringify({ status: "ok", answers }));`,
    `}`,
  ].join("\n"));
  writeFileSync(bin, `#!/bin/sh\nexec ${process.execPath} ${script} "$@"\n`);
  chmodSync(bin, 0o700);
  return bin;
}

test("R99 (a) (b) 40 tests and one from outside the days asked for give byte-for-byte identical batches with at most a quarter of the questions as processes, and none asked singly in a step", async () => {
  const { m, tests } = seededForty(), plain = counted(m.copy(), false), listed = counted(m.copy(), true);
  const outside = [five({ testing_no: "930000001900", paper_no: "940000001900", taken_date: "2026-09-15" })];
  const a = await readOnce(plain.store, tests, outside), b = await readOnce(listed.store, tests, outside);
  expect(listed.batches).toEqual(plain.batches);
  expect(listed.batches.filter((x) => x.includes('"lms:930000001900"')).length).toBeGreaterThan(0);
  expect(b).toEqual(a);
  // The batches stay as many as they were: only the questions go in lists.
  expect((listed.processes - listed.batches.length) * 4).toBeLessThanOrEqual(plain.processes - plain.batches.length);
  expect(listed.singles).toEqual(["student", "sql_enrollments"]);
});

test("R99 (b) with books and sections, one book new to the store and one section never worked, the batches are the same byte for byte", async () => {
  const papers: Record<string, string> = { "ZZ01|11|1": "940000000011", "ZZ01|12|1": "940000000012", "ZZ01|12|2": "940000000013" };
  const own: Edition = { ...ORRERY, units: ORRERY.units.map((u): Unit => ({ ...u, ...(papers[u.key] ? { paper: papers[u.key]! } : {}) })) };
  const fresh: Edition = { ...own, code: "ZZ03", courseKey: "900000001003", label: "Sextant 1-1", name: "Sextant 1-1", units: own.units.map(({ paper, ...u }): Unit => ({ ...u, key: u.key.replace("ZZ01", "ZZ03"), parent: u.parent.replace("ZZ01", "ZZ03"), ...(paper ? { paper: paper.replace("9400000000", "9400000030") } : {}) })) };
  // Six rows of a list are two steps; the last one has no result yet.
  const sections = [["2001", "940000000011"], ["2002", "940000000012"], ["2003", "940000000013"], ["2004", "940000003011"], ["2005", "940000003012"], ["2006", "940000003013"]].map(([n, paperNo], i) => ({
    testingNo: `93000000${n}`, paperNo, sourceTitle: `Step ${i + 1}`, ...(i === 5 ? { score: null, correctCount: null, itemCount: null, items: [] } : { score: 50, correctCount: 1, itemCount: 2, wrongOrdinals: [1], items: [item(1, "X"), item(2, "O")] }),
  }));
  const run = async (list: boolean) => {
    const c = counted(memoryStore(), list), results = new Results({
      store: c.store, now: () => Date.parse(NOW_ISO), log: () => {}, file: join(scratch("r99-books"), "read.json"), quiet: () => Promise.resolve(),
      books: { ofCourse: (x) => [own, fresh].find((e) => e.courseKey === x.courseKey) ?? null, ofPaper: () => null },
      ask: async (x) => ({ is: "ok", data: x.op === "read.student" ? { student: { studentName: vega.name }, courses: [own, fresh].map((e) => ({ course_key: e.courseKey, course_name: e.name })) }
        : x.op === "read.tests" ? { results: [five({ testing_no: "930000002000", paper_no: "940000002000" })] }
        : { sections: x.input["course"] === own.courseKey ? sections : [], sectionsTotal: x.input["course"] === own.courseKey ? sections.length : 0 } }),
    });
    const ask = { student: vega.key, books: [{ course: own.courseKey, book: "900000002009" }, { course: fresh.courseKey, book: "900000002003" }] };
    return { c, first: await results.read(ask), second: await results.read(ask) };
  };
  const plain = await run(false), listed = await run(true);
  expect(listed.c.batches).toEqual(plain.c.batches);
  expect([listed.first, listed.second]).toEqual([plain.first, plain.second]);
  expect([listed.first.code, listed.first.tests, listed.second.kept]).toEqual([undefined, 6, 0]);
  const kinds = new Set(listed.c.batches.flatMap((x) => (JSON.parse(x) as Batch).actions.map((a) => a.action_type)));
  for (const k of ["record_edition", "record_unit", "note_book_no", "open_section", "read_sitting", "read_answer"]) expect(kinds).toContain(k);
  expect((listed.c.processes - listed.c.batches.length) * 2).toBeLessThan(plain.c.processes - plain.c.batches.length);
});

test("R99 (c) a sitting changed between the list and the batch is refused once, read anew, and never overwritten", async () => {
  const m = memoryStore(), testRow = five({ testing_no: "930000002001", paper_no: "940000002001", items: [item(1, "X"), item(2, "O")], item_count: 2, correct_count: 1, wrong_ordinals: "1" });
  let mutated = false, refused = 0;
  const wrap = counted(m, true), read = wrap.store.read;
  wrap.store.read = (reads) => {
    const ans = read(reads);
    if (!mutated && reads.some((r) => r.op === "get" && r.type === "sitting" && r.key === "lms:930000002001")) {
      mutated = true;
      m.batch({ request_id: "other-writer", actions: [{ request_id: "1", action_type: "record_sitting", parameters: { this: storeRef("sitting", "lms:930000002001"), student: storeRef("student", vega.key), label: "Other", kind: "daily_test", source: "lms", date_state: "known", taken_on: TODAY, read_at: NOW_ISO, try_state: "unknown", items_total: 2, items_wrong: 0, grading: "graded", lms_paper_no: "940000002001" } }] }, NOW_ISO);
    }
    return ans;
  };
  const batch = wrap.store.batch;
  wrap.store.batch = (b) => { const a = batch(b); if (!a.ok) refused++; return a; };
  const res = await readOnce(wrap.store, [testRow]);
  expect([res.code, refused, m.get("sitting", "lms:930000002001")?.props["items_wrong"], res.differs]).toEqual([undefined, 1, 0, [{ sitting: "lms:930000002001", numbers: [1] }]]);
});

test("R99 (d) (e) refused, killed and partial lists match single reads, and one failing read does not fail the others", async () => {
  const t = five({ testing_no: "930000002002", paper_no: "", items: [item(1, "X"), item(2, "O")], item_count: 2, correct_count: 1, wrong_ordinals: "1" });
  const baseline = await readOnce(counted(memoryStore(), false).store, [t]);
  for (const mode of ["refused", "killed", "partial"] as const) {
    const ont = new OntStore({ ont: fakeOnt(mode, memoryStore()), dir: scratch("r99-dir") });
    const res = await readOnce({ get: (type, key) => ont.get(type, key), fn: (name, args) => ont.fn(name, args), read: (reads) => ont.read(reads), batch: () => ({ ok: true, again: false, edits: [] }) }, [t]);
    expect({ mode, code: res.code, differs: res.differs, kept: res.kept, tests: res.tests }).toEqual({ mode, code: baseline.code, differs: baseline.differs, kept: baseline.kept, tests: baseline.tests });
  }
  const ont = new OntStore({ ont: fakeOnt("one_error", memoryStore()), dir: scratch("r99-dir") });
  const ans = ont.read([{ op: "get", type: "student", key: vega.key }, { op: "fn", name: "no_such_fn", parameters: {} }, { op: "get", type: "sitting", key: "lms:missing" }]);
  expect(ans[0]).toMatchObject({ ok: true, value: { key: vega.key } });
  expect(ans[1]).toMatchObject({ ok: false, error: expect.any(Error) });
  expect(ans[2]).toEqual({ ok: true, value: null });
});

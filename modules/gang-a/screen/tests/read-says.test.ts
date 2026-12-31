/** R94: he sees that his press was taken, that the pupil is being read, and what came of it; from the row of the board, on each place that says it. */
import { expect, test } from "bun:test";
import clinic from "../../contract/job/kinds/clinic.ts";
import pupilCard from "../../contract/job/kinds/pupil-card.ts";
import { PUPILS } from "../../contract/invented/class.ts";
import type { Board } from "../../contract/messages/api.ts";
import { exampleOf } from "../faces.ts";
import type { Node0 } from "../dom.ts";
import { inventedBoard } from "../invented/make.ts";
import clinicFace from "../jobs/clinic.ts";
import pupilCardFace from "../jobs/pupil-card.ts";
import { LOW_BENCH, shortName } from "../kit/sizes.ts";
import { layoutOf } from "../layout.ts";
import { pupilNotes } from "../room/pupil.ts";
import { room } from "../room/room.ts";
import { InventedClass } from "../transport/invented.ts";
import { standOf } from "../stand.ts";
import { ServiceSaid } from "../transport/port.ts";
import { foot } from "../views/foot.ts";
import { results } from "../views/pupil.ts";
import { readingLine } from "../views/reading.ts";
import { all, bench, text as raw, until, wait } from "./jobs/open.ts";

const { vega: VEGA, mira: MIRA } = PUPILS;
const text = (n: unknown): string => raw(n).replace(/\s+/g, " ").trim();
const utc = (ms: number): string => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
/** 16:52 in Seoul. The clock of the class is that of the page, and each step of a reading waits for the test. */
async function open(o: { page?: InventedClass; clock?: { ms: number }; faces?: Parameters<typeof bench>[0] } = {}) {
  const clock = o.clock ?? { ms: Date.parse("2027-01-11T07:52:00Z") }, page = o.page ?? new InventedClass(inventedBoard(), exampleOf, () => utc(clock.ms), o.faces?.kinds ?? []);
  page.reading.held = true;
  const b = await bench({ ...o.faces, page, clock }), drawn = (key = VEGA.key) => all(results(b.desk, b.desk.pupils().find((p) => p.key === key)!));
  const key = (of = VEGA.key) => drawn(of).find((n) => n.props["data-press"] === `read-today:${of}`)!;
  return { ...b, clock, drawn, key, says: (of?: string) => text(drawn(of)[0]), is: (of?: string) => drawn(of).find((n) => n.props["data-is"] !== undefined)!.props["data-is"], row: (of = VEGA.key) => b.desk.board!.results.find((r) => r.student === of),
    at: (hhmm: string) => b.desk.clockAt(`2027-01-11T${hhmm}:00Z`), step: async () => { const seen = JSON.stringify(page.jobs.beside.results); page.readStep(); expect(JSON.stringify(page.jobs.beside.results)).not.toBe(seen); await until(() => JSON.stringify(b.desk.board!.results) === JSON.stringify(page.jobs.beside.results), "the page has heard it"); } };
}
const lays = async (b: Awaited<ReturnType<typeof open>>, row: Omit<Board["results"][number], "student">): Promise<void> => { b.page.jobs.beside.results = [{ student: VEGA.key, ...row }]; b.page.jobs.tellBeside(); await until(() => JSON.stringify(b.row()) === JSON.stringify({ student: VEGA.key, ...row })); };

test("R94.1 the press is taken in the same frame, before any answer; without a line it says why, waits, and goes when the line is back", async () => {
  const b = await open(); b.page.setLine({ slow: 40 });
  expect([b.key().props["aria-disabled"], text(b.key())]).toEqual([undefined, "Read today"]);
  b.key().props.press!();
  // Nothing was awaited: the service has not even heard of it.
  expect([b.page.reads.length, b.row(), b.is(), text(b.key()), b.key().props["aria-disabled"]]).toEqual([0, undefined, "waits", "Pressed", "true"]);
  expect(b.says()).toContain(`Since ${b.at("07:52")}`);
  // The answer to the press brings the row (contract R94); the page's own memory has done its work.
  await until(() => b.row()?.asked !== undefined); expect([b.desk.readPress(VEGA.key), b.row()?.by, b.is(), text(b.key())]).toEqual([null, "press", "waits", "Pressed"]);
  // A second press finds nothing to press.
  b.key().props.press!(); expect(b.page.reads.length).toBe(1); b.desk.close();

  const c = await open(); c.page.setLine({ slow: 0, away: true }); await until(() => !c.desk.outbox.line);
  c.key().props.press!();
  expect([c.is(), text(c.key()), c.says().includes("No line."), c.says().includes("Read once the line is back."), c.page.reads.length]).toEqual(["no_line", "Pressed", true, true, 0]);
  c.page.setLine({ away: false }); await until(() => c.row()?.by === "press", "sent when the line is back");
  expect([c.page.reads, c.is()]).toEqual([[VEGA.key], "waits"]); c.desk.close();

  // The line breaks unseen under the press itself, and a service that answers "no" is no broken line.
  const d = await open(), read = d.page.read.bind(d.page); d.page.read = () => Promise.reject(new Error("fetch failed"));
  d.key().props.press!(); await until(() => d.is() === "no_line"); d.page.read = read; await until(() => d.row()?.by === "press", "asked again"); d.desk.close();
  const e = await open(); e.page.read = () => Promise.reject(new ServiceSaid("read", 503));
  e.key().props.press!(); await until(() => e.is() === "not_taken"); expect([e.says().includes("Your press did not get through."), text(e.key()), e.desk.outbox.line]).toEqual([true, "Read today", true]); e.desk.close();
});

test("R94.1 a reading that failed answers his press, also when what still stands came from the copy: no second one is asked for, and the time that stands is still that of a copy", async () => {
  const row = { student: VEGA.key, at: "2027-01-11T07:40:00Z", copy: true as const };
  const b = await open(); await lays(b, { at: row.at, ended: row.at, copy: true });
  await answerLost(b, () => { b.page.jobs.beside.results = [{ ...row, ended: "2027-01-11T07:53:30Z", code: "lms_refused" }]; });
  expect([b.page.reads.length, b.is(), b.desk.readPress(VEGA.key)]).toEqual([1, "failed", null]);
  expect(b.says()).toMatch(/Results still as of [\d: APM]+\u{2013}[\d: APM]+/u); b.desk.close();
  // The invented class keeps the marks as the service does.
  const c = await open(); await lays(c, { at: row.at, ended: row.at, copy: true, part: true }); c.page.reading.code = "lms_refused";
  c.key().props.press!(); await until(() => c.row()?.asked !== undefined); await c.step(); await c.step(); await until(() => c.row()?.code === "lms_refused");
  expect(c.row()).toMatchObject({ at: row.at, code: "lms_refused", copy: true, part: true }); c.desk.close();
});

/** The service takes his press and its answer is lost with the line; `then` happens before the page has the line again. */
async function answerLost(b: Awaited<ReturnType<typeof open>>, then: () => void, reaches = true): Promise<void> {
  const read = b.page.read.bind(b.page), board = b.page.board.bind(b.page); let there = false;
  b.page.read = async (...a) => { if (reaches) await read(...a); b.page.setLine({ away: true }); there = true; throw new Error("fetch failed"); };
  b.key().props.press!(); await until(() => there && b.is() === "no_line", "the answer is lost");
  b.page.read = read; then(); const seen = JSON.stringify(b.page.jobs.beside.results); let boards = 0; b.page.board = async (part) => { const x = await board(part); boards++; return x; };
  b.page.setLine({ away: false }); await until(() => boards >= 2 && b.desk.readPress(VEGA.key) === null, "his press is settled"); if (!reaches) expect(JSON.stringify(b.page.jobs.beside.results)).not.toBe(seen);
}

test("R94.1 the reading that he pressed for has ended before the line is back: it is the answer, no second one is asked for, also when the clock of the phone is wrong", async () => {
  // The service is an hour behind the page, then an hour ahead of it.
  for (const off of [-3_600_000, 3_600_000]) {
    const b = await open(); b.page.reading.brings = 3; const say = b.page.now; Object.assign(b.page, { now: () => utc(Date.parse(say()) + off) });
    await answerLost(b, () => { b.clock.ms += 5_000; b.page.readStep(); b.clock.ms += 60_000; b.page.readStep(); });
    await until(() => b.is() === "new"); expect([b.page.reads, b.row()?.fresh_results]).toEqual([[VEGA.key], 3]); expect(b.says()).toContain("3 new results"); b.desk.close();
  }
  // He pressed while the pupil was being read: the reading that follows that one is his.
  const c = await open(); c.desk.goPupil(VEGA.key); await until(() => c.row()?.asked !== undefined); await c.step(); c.clock.ms += 30_000; c.page.reading.brings = 3;
  await answerLost(c, () => { c.page.readStep(); c.clock.ms += 60_000; c.page.readStep(); c.page.jobs.beside.results = [{ ...c.page.jobs.beside.results[0]!, at: "2027-01-11T07:52:30Z" }]; }); await until(() => c.is() === "new"); expect(c.page.reads.length).toBe(2); c.desk.close();
});

test("R94.1 what ended without his press is no answer to it: the reading that had begun before it, one from the copy, and one that he had seen; then his press goes", async () => {
  const begun = await open(); begun.desk.goPupil(VEGA.key); await until(() => begun.row()?.asked !== undefined); await begun.step(); begun.clock.ms += 30_000;
  // As the runner says it: `at` is when that reading began, a second after the service had it begin; the invented class would say when it ended.
  await answerLost(begun, () => { begun.clock.ms += 60_000; begun.page.readStep(); begun.page.jobs.beside.results = [{ student: VEGA.key, at: "2027-01-11T07:52:01Z", ended: "2027-01-11T07:53:30Z", fresh_results: 0 }]; }, false); expect([begun.page.reads.length, begun.row()?.by]).toEqual([2, "press"]); begun.desk.close();
  const copy = await open(); copy.page.reading.copy = true;
  await answerLost(copy, () => { copy.page.jobs.beside.results = [{ student: VEGA.key, at: "2027-01-11T07:53:00Z", ended: "2027-01-11T07:53:00Z", copy: true }]; }, false); expect([copy.page.reads.length, copy.row()?.by]).toEqual([1, "press"]); copy.desk.close();
  const old = await open(); await lays(old, { at: "2027-01-11T07:30:00Z", ended: "2027-01-11T07:30:00Z", fresh_results: 3 });
  await answerLost(old, () => {}, false); expect([old.page.reads.length, old.row()?.by]).toEqual([1, "press"]); old.desk.close();
});

test("R94.1 a press without a line holds ten minutes: until then it says that it goes when the line is back, after that it says that it did not get through and never goes", async () => {
  const b = await open(); b.page.setLine({ away: true }); await until(() => !b.desk.outbox.line);
  b.key().props.press!(); b.clock.ms += 10 * 60_000; expect([b.is(), b.says().includes("Read once the line is back.")]).toEqual(["no_line", true]);
  b.clock.ms += 1_000; expect([b.is(), text(b.key()), b.says()]).toEqual(["not_taken", "Read today", "! It could not be read. Your press did not get through. Press again. Read today"]);
  const board = b.page.board.bind(b.page); let boards = 0; b.page.board = async (part) => { const x = await board(part); boards++; return x; };
  b.page.setLine({ away: false }); await until(() => boards >= 2 && b.desk.outbox.line); await wait(30); expect([b.page.reads, b.is()]).toEqual([[], "not_taken"]);
  // The key is his again, with or without a line.
  b.page.setLine({ away: true }); await until(() => !b.desk.outbox.line); b.key().props.press!(); expect(b.is()).toBe("no_line");
  b.page.setLine({ away: false }); await until(() => b.row()?.by === "press"); expect(b.page.reads).toEqual([VEGA.key]); b.desk.close();
});

test("R94.1 a press that was not taken is told until a row answers it, whatever the clock of the phone says and whatever came from the copy", async () => {
  // The phone is five minutes slow: by its clock the reading that he has before him ended after his press.
  const slow = await open(); await lays(slow, { at: "2027-01-11T07:54:00Z", ended: "2027-01-11T07:54:00Z", fresh_results: 0 }); const read = slow.page.read.bind(slow.page);
  slow.page.read = () => Promise.reject(new ServiceSaid("read", 503)); slow.key().props.press!(); await until(() => slow.desk.readPress(VEGA.key)?.how === "not_taken");
  expect([slow.is(), slow.says().includes("Your press did not get through."), slow.says().includes("Nothing new"), text(slow.key())]).toEqual(["not_taken", true, false, "Read today"]);
  slow.page.read = read; slow.key().props.press!(); await until(() => slow.row()?.by === "press"); expect(slow.is()).toBe("waits"); slow.desk.close();

  // Pressed without a line; meanwhile the opening of another device was answered from the copy.
  const b = await open(); b.page.setLine({ away: true }); await until(() => !b.desk.outbox.line); b.key().props.press!(); b.clock.ms += 11 * 60_000;
  b.page.jobs.beside.results = [{ student: VEGA.key, at: "2027-01-11T07:55:00Z", ended: "2027-01-11T07:55:00Z", copy: true }];
  b.page.setLine({ away: false }); await until(() => b.row()?.copy === true && b.desk.outbox.line); await wait(30);
  expect([b.is(), b.says().includes("Your press did not get through."), b.page.reads]).toEqual(["not_taken", true, []]);
  // Another reading from the copy answers nothing; a whole one does, and then no later copy brings the message back.
  await lays(b, { at: "2027-01-11T08:04:00Z", ended: "2027-01-11T08:04:00Z", copy: true }); expect(b.is()).toBe("not_taken");
  await lays(b, { at: "2027-01-11T08:05:00Z", ended: "2027-01-11T08:05:00Z", fresh_results: 0 }); expect(b.is()).toBe("same");
  await lays(b, { at: "2027-01-11T08:11:00Z", ended: "2027-01-11T08:11:00Z", copy: true }); expect(b.is()).toBe("stands"); b.desk.close();
});

test("R94.2 it waits, then it is being read, each since when; the seconds go on, he may go on working, and after two minutes it says that it takes longer", async () => {
  const b = await open(); b.desk.goPupil(VEGA.key); await until(() => b.row()?.asked !== undefined);
  expect([b.is(), b.says().includes("Waiting its turn"), b.says().includes(`Since ${b.at("07:52")}`), b.says().includes("Go on working meanwhile."), text(b.key())]).toEqual(["waits", true, true, true, "Read today"]);
  b.clock.ms += 20_000; await b.step(); expect([b.is(), b.says().includes("Being read 0:00")]).toEqual(["runs", true]);
  b.clock.ms += 41_000; expect(b.says()).toContain("Being read 0:41"); expect(b.says()).toContain("Up to 2 minutes. Go on working meanwhile.");
  // The page moves face and figures where they stand, by this mark; whoever hears the page is not told each second.
  const moving = b.drawn().filter((n) => n.props["data-since"] !== undefined); expect(moving.map((n) => [n.props["data-since"], n.props["aria-hidden"]])).toEqual(Array(2).fill([String(Date.parse("2027-01-11T07:52:20Z")), "true"]));
  b.clock.ms += 80_000; expect(b.says()).toContain("Being read 2:01 Longer than usual, still reading. Go on working meanwhile.");
  // Without a line nobody knows whether it still goes on: then no clock runs.
  b.page.setLine({ away: true }); await until(() => !b.desk.outbox.line); expect([b.is(), b.drawn().some((n) => n.props["data-since"] !== undefined), b.says().includes("Not known whether it is read.")]).toEqual(["no_line", false, true]); b.desk.close();
});

test("R94.3 pressed while the pupil is being read: it counts at once, the page says that one more follows, and one more follows", async () => {
  const b = await open(); b.desk.goPupil(VEGA.key); await until(() => b.row()?.asked !== undefined); await b.step();
  expect(text(b.key())).toBe("Once more after this");
  b.clock.ms += 60_000; b.page.setLine({ slow: 30 }); b.key().props.press!();
  const told = (): unknown[] => [b.is(), text(b.key()), b.says().includes("Read once more after this."), text(b.drawn().find((n) => String(n.props.class).startsWith("k-watch")))];
  expect([b.row()?.again, ...told()]).toEqual([undefined, "runs", "Pressed", true, "+1"]);
  await until(() => b.row()?.again !== undefined); expect([b.desk.readPress(VEGA.key), ...told()]).toEqual([null, "runs", "Pressed", true, "+1"]);
  b.page.setLine({ slow: 0 }); b.clock.ms += 30_000; await b.step();
  expect([b.is(), b.says().includes("Being read 0:00"), b.says().includes("Read once more")]).toEqual(["runs", true, false]);
  await b.step(); expect(b.is()).toBe("same"); b.desk.close();
});

test("R94.4 what came of it stands there when he comes back: how many, nothing new, or that it failed and why, with the age of what he sees; nobody who is being read is called not read", async () => {
  const b = await open(); b.page.reading.brings = 3; expect(b.says()).toContain("Results not read yet");
  b.key().props.press!(); await until(() => b.row() !== undefined); expect(b.says()).not.toMatch(/not read|not be read/i);
  await b.step(); expect(b.says()).not.toMatch(/not read|not be read/i);
  // Meanwhile he works on another pupil.
  b.desk.goPupil(MIRA.key); b.clock.ms += 60_000; await b.step(); b.clock.ms += 300_000; b.desk.goPupil(VEGA.key); await until(() => b.page.reads.length === 3);
  await lays(b, { at: "2027-01-11T07:53:00Z", ended: "2027-01-11T07:53:00Z", fresh_results: 3 });
  expect([b.is(), b.says()]).toEqual(["new", `3 3 new results Results as of ${b.at("07:53")} Read today`]);
  await lays(b, { at: "2027-01-11T07:53:00Z", ended: "2027-01-11T07:53:00Z", fresh_results: 1 }); expect(b.says()).toContain("1 new result Results");
  await lays(b, { at: "2027-01-11T07:55:00Z", ended: "2027-01-11T07:55:00Z", fresh_results: 0 }); expect([b.is(), b.says()]).toEqual(["same", `Nothing new Results as of ${b.at("07:55")} Read today`]);
  await lays(b, { at: "2027-01-11T07:53:00Z", ended: "2027-01-11T07:57:00Z", code: "academy_transport_failed" });
  expect([b.is(), b.says()]).toEqual(["failed", `! It could not be read. The LMS does not answer. Tried at ${b.at("07:57")}. Results still as of ${b.at("07:53")} Read today`]);
  // Results of another day say the day: the hour alone would be taken for today's.
  await lays(b, { at: "2027-01-08T07:53:00Z" }); expect(b.says()).toMatch(/Results as of .*Jan 8/);
  // An old failure does not stand beside the reading that mends it.
  await lays(b, { at: "", code: "academy_transport_failed", ended: "2027-01-11T07:57:00Z", asked: "2027-01-11T07:58:00Z", by: "press" }); expect([b.is(), b.says().includes("does not answer")]).toEqual(["waits", false]); b.desk.close();
});

test("R94.4 (i, j, k) a part from the copy: it says from when to when the results may be and that a press reads all of it anew, never 'nothing new'; after the press that is gone", async () => {
  const b = await open(); b.page.reading.copy = true; b.desk.goPupil(VEGA.key); await until(() => b.row()?.asked !== undefined); await b.step(); b.clock.ms += 30_000; await b.step();
  expect(b.row()).toEqual({ student: VEGA.key, at: "2027-01-11T07:52:30Z", ended: "2027-01-11T07:52:30Z", copy: true });
  const span = `${b.at("07:42").replace(/ [AP]M$/, "")}\u2013${b.at("07:52")}`, face = () => b.drawn().find((n) => String(n.props.class).startsWith("k-watch"))!;
  expect([b.is(), b.says()]).toEqual(["stands", `Results as of ${span} Press to read all of it anew. Some of it was fetched earlier. Read today`]);
  // The face bears the ten minutes too, behind the hand.
  expect([String(face().props.class), (face().props.css as Record<string, string>)["--older"]]).toEqual(["k-watch is-stands is-older", "60deg"]);
  // On the phone the age stands below the word of the key; whoever hears the page is told all of it.
  expect(text(readingLine(b.desk, VEGA.key))).toBe(`Read today Results as of ${span}`); expect(String(readingLine(b.desk, VEGA.key).props["aria-label"])).toContain("Press to read all of it anew");
  b.desk.settings = { ...b.desk.settings, language: "ko" }; expect(b.says()).toContain("~"); expect(b.says()).toContain("누르면 모두 새로 읽습니다."); expect(b.says()).toContain("일부는 전에 받아 둔 결과입니다."); b.desk.settings = { ...b.desk.settings, language: "en" };
  // New results are told as well, and a 0 that should never stand beside a copy is not called "nothing new".
  await lays(b, { at: "2027-01-11T07:52:30Z", ended: "2027-01-11T07:52:30Z", fresh_results: 2, copy: true }); expect([b.is(), b.says().includes("2 new results"), b.says().includes(span)]).toEqual(["new", true, true]);
  await lays(b, { at: "2027-01-11T07:52:30Z", ended: "2027-01-11T07:52:30Z", fresh_results: 0, copy: true }); expect([b.is(), b.says().includes("Nothing new")]).toEqual(["stands", false]);
  // Over noon each time has its own half of the day.
  await lays(b, { at: "2027-01-11T03:05:00Z", copy: true }); if (b.at("03:05").startsWith("12")) expect(b.says()).toContain("11:55 AM\u201312:05 PM");
  b.key().props.press!(); await until(() => b.row()?.by === "press"); await b.step(); await b.step();
  expect([b.is(), b.row()?.copy, b.row()?.fresh_results, b.says().includes("10 minutes"), String(face().props.class)]).toEqual(["same", undefined, 0, false, "k-watch is-same"]); b.desk.close();
});

test("R94.4 (l) a part that did not come: it was read and some results did not come, never 'nothing new'; beside a count too; a whole reading clears it", async () => {
  const b = await open(); b.page.reading.part = true; b.key().props.press!(); await until(() => b.row()?.by === "press"); await b.step(); await b.step();
  expect(b.row()).toEqual({ student: VEGA.key, at: "2027-01-11T07:52:00Z", ended: "2027-01-11T07:52:00Z", part: true });
  // Nothing is asked of him: a second press reads the same.
  expect([b.is(), b.says(), text(readingLine(b.desk, VEGA.key))]).toEqual(["stands", `Read. Some results did not come Results as of ${b.at("07:52")} Read today`, "Read today Some results did not come."]);
  b.desk.settings = { ...b.desk.settings, language: "ko" }; expect(b.says()).toContain("읽음. 일부 결과는 오지 않음"); b.desk.settings = { ...b.desk.settings, language: "en" };
  b.page.reading.brings = 2; b.key().props.press!(); await until(() => b.row()?.by === "press"); await b.step(); await b.step();
  // On the phone the face bears how many are new, and the one line says what is missing.
  expect([b.is(), b.says(), text(readingLine(b.desk, VEGA.key))]).toEqual(["new", `2 2 new results Some results did not come. Results as of ${b.at("07:52")} Read today`, "Read today Some results did not come. 2"]);
  Object.assign(b.page.reading, { part: false, brings: 0 }); b.key().props.press!(); await until(() => b.row()?.by === "press"); await b.step(); await b.step();
  expect([b.is(), b.row()?.part, b.says().includes("did not come")]).toEqual(["same", undefined, false]); b.desk.close();
});

test("R94.5 a page that is loaded again, or another device, says the same, for it comes from the row of the board", async () => {
  const b = await open(); b.page.reading.brings = 2; b.key().props.press!(); await until(() => b.row() !== undefined);
  for (const then of ["waits", "runs", "runs", "new"]) {
    // The third time he has pressed while it is read, so another reading follows.
    if (b.is() === "runs" && b.row()?.again === undefined && b.page.reads.length === 1) { b.clock.ms += 5_000; b.key().props.press!(); await until(() => b.row()?.again !== undefined); }
    const c = await open({ page: b.page, clock: b.clock }); expect([c.is(), c.says(), c.desk.readPress(VEGA.key)]).toEqual([b.is(), b.says(), null]); expect(b.is()).toBe(then); c.desk.close();
    b.clock.ms += 30_000; if (then !== "new") await b.step();
  }
  b.desk.close();
});

test("R94 the pupil's card, the clinic and the phone say the same as the sheet, and nothing false meanwhile", async () => {
  const card = await open({ faces: { faces: [pupilCardFace], kinds: [pupilCard] } }), t = await card.tool(VEGA.key, { student: VEGA.key, day: "2027-01-11" }); await until(() => t.job.ready);
  expect(t.says()).toContain("Results not read yet"); expect(t.press("card:read-today")).toBe(""); expect(t.says()).toContain("Waiting its turn"); expect(t.says()).not.toContain("Results not read yet");
  await until(() => card.row() !== undefined); await card.step(); expect(t.says()).toContain("Being read 0:00"); card.desk.close();

  const c = await open({ faces: { faces: [clinicFace], kinds: [clinic] } }), k = await c.tool(VEGA.key, { student: VEGA.key }); await until(() => k.job.ready);
  await lays(c, { at: "", asked: "2027-01-11T07:52:00Z", by: "open" }); expect(k.says()).not.toContain("No wrong items to choose from.");
  c.desk.close();

  // Without a wrong item in the store nothing else on the sheet speaks of the reading (no key of the search either): what came of it is said there too.
  const e = await open({ faces: { faces: [clinicFace], kinds: [clinic] } }), ALTAIR = PUPILS.altair.key, x = await e.tool(ALTAIR, { student: ALTAIR }); await until(() => x.job.ready);
  const tell = async (row: object): Promise<void> => { e.page.jobs.beside.results = [{ student: ALTAIR, at: "", ...row }]; e.page.jobs.tellBeside(); await until(() => JSON.stringify(e.row(ALTAIR)) === JSON.stringify({ student: ALTAIR, at: "", ...row })); };
  expect([x.says().includes("No wrong items to choose from."), x.off("read-today")]).toEqual([true, "not there"]);
  await tell({ asked: "2027-01-11T07:52:00Z", by: "open" }); expect([x.says().includes("Waiting its turn"), x.says().includes("No wrong items")]).toEqual([true, false]);
  await tell({ code: "not_known_there", ended: "2027-01-11T07:52:00Z" }); expect(x.says()).toContain("No wrong items to choose from."); expect(x.says()).toContain("It could not be read. The LMS tool does not know it.");
  await tell({ at: "2027-01-11T07:52:00Z", ended: "2027-01-11T07:52:00Z", fresh_results: 0 }); expect(x.says()).toContain("Nothing new"); expect(x.off("read-today")).toBeUndefined(); e.desk.close();

  const p = await open(), line = () => readingLine(p.desk, VEGA.key); expect(text(line())).toBe("Read today Results not read yet");
  line().props.press!(); expect([text(line()), line().props["aria-disabled"]]).toEqual(["Pressed Waiting its turn", "true"]); p.desk.close();
});

// ---- What the look at the pictures of R94 found: at the place where he presses, at each of his sizes ----
type Opened = Awaited<ReturnType<typeof open>>;
/** The page of the pupil on a phone, as the room draws it. */
function phonePage(b: Opened, width: number, height: number, of = VEGA.key) {
  b.desk.kind = "phone"; if (b.desk.pupil()?.key !== of) b.desk.goPupil(of);
  const drawn = all(room(b.desk, layoutOf({ width, height, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 3 }), height, () => "#ffffff", new Map(), false).nodes), by = (press: string): Node0 | undefined => drawn.find((n) => n.props["data-press"] === press);
  const high = (cls: string): number => parseFloat(String((drawn.find((n) => String(n.props.class).split(" ").includes(cls))!.props.css as Record<string, string>)["height"]));
  return { key: by(`read-today:${of}`), shaft: high("r-one"), bench: high("r-rolls"), flags: drawn.filter((n) => String(n.props["data-press"]).startsWith("call:")).length };
}
/** The words of the key, line by line. */
const linesOf = (n: Node0): string[] => all(n).filter((x) => x.tag === "b" || x.tag === "small").map((x) => text(x)).filter((x) => !/^(\+1|!|\d*)$/.test(x));

test("R94.1 on the phone the key says its word before the press and another after it, also while the reading of the opening waits already or goes on", async () => {
  for (const [w, h] of [[360, 780], [412, 915]] as const) {
    const b = await open(); b.page.setLine({ slow: 30 }); const page = () => phonePage(b, w, h).key!;
    page(); await until(() => b.row()?.asked !== undefined);
    expect([linesOf(page()), page().props["aria-disabled"]]).toEqual([["Read today", "Waiting its turn"], undefined]);
    page().props.press!(); // Nothing was awaited.
    expect([b.row()?.by, linesOf(page()), page().props["aria-disabled"]]).toEqual(["open", ["Pressed", "Waiting its turn"], "true"]);
    await until(() => b.row()?.by === "press"); expect(linesOf(page())[0]).toBe("Pressed");
    await b.step(); expect(linesOf(page())).toEqual(["Once more after this", "Being read 0:00"]);
    page().props.press!(); expect(linesOf(page())).toEqual(["Pressed", "Being read 0:00"]); b.desk.close();
  }
});

test("R94.1 on the phone a press that did not get through says first to press again, and no line of the key is ever cut", async () => {
  const b = await open(), line = (width: number) => readingLine(b.desk, VEGA.key, width); b.desk.settings = { ...b.desk.settings, language: "ko" };
  b.page.setLine({ away: true }); await until(() => !b.desk.outbox.line); b.key().props.press!(); b.clock.ms += 11 * 60_000;
  expect([b.is(), linesOf(line(268)), linesOf(line(216))]).toEqual(["not_taken", ["다시 눌러 주세요", "누르신 것이 전해지지 않음"], ["다시 눌러 주세요", "읽지 못했습니다."]]);
  expect(String(line(216).props["aria-label"])).toContain("누르신 것이 전해지지 않음"); expect(b.is()).toBe("not_taken"); b.desk.close();
  // Whatever stands in the row: what does not fit whole is not shown, and is told to whoever hears the page.
  const c = await open(), at = "2027-01-11T07:30:00Z"; c.desk.settings = { ...c.desk.settings, language: "ko" };
  for (const row of [{ at }, { at, copy: true as const }, { at: "2027-01-08T07:30:00Z" }, { at, fresh_results: 0 }, { at, fresh_results: 12 }, { at, part: true as const }, { at, ended: at, code: "academy_transport_failed" }, { at, ended: at, code: "not_known_yet" }, { at, asked: at }]) {
    await lays(c, row); for (const width of [216, 268]) { const [word, goes] = linesOf(readingLine(c.desk, VEGA.key, width)); expect([word, goes === undefined ? "nothing" : shortName(goes, width - 62)]).toEqual(["오늘 것 읽기", goes ?? "nothing"]); }
  }
  c.desk.close();
});

test("R94 on both of his phones every pupil has the key: the bench gives the height that it needs, and keeps its own least", async () => {
  const b = await open();
  for (const [w, h] of [[360, 780], [412, 915]] as const) for (const p of b.desk.pupils()) { const x = phonePage(b, w, h, p.key); expect([w, p.key, x.key !== undefined]).toEqual([w, p.key, true]); expect(x.bench - Math.round(18 * 3.3)).toBeGreaterThanOrEqual(LOW_BENCH); }
  // Between the two sizes too, and what the bench gives the shaft gets: together they are as high as before.
  let was = 0; for (let h = 760; h <= 915; h += 5) { const x = phonePage(b, 360, h); expect([h, x.key !== undefined]).toEqual([h, true]); if (was) expect(Math.abs(x.shaft + x.bench - was - 5)).toBeLessThanOrEqual(12); was = x.shaft + x.bench; }
  b.desk.close();
});

test("R94 a foot without a key of its own does not say that nothing is pressed; one that has a key says it", async () => {
  for (const [face, kind, of] of [[pupilCardFace, pupilCard, VEGA.key], [clinicFace, clinic, PUPILS.altair.key]] as const) {
    const b = await open({ faces: { faces: [face], kinds: [kind] } }), t = await b.tool(of, { student: of, ...(kind === pupilCard ? { day: "2027-01-11" } : {}) }); await until(() => t.job.ready);
    expect([t.stand().is, t.says().includes("Nothing pressed yet")]).toEqual(["idle", false]);
    void b.desk.read(of, true); expect([t.says().includes("Pressed"), t.says().includes("Nothing pressed yet")]).toEqual([true, false]); b.desk.close();
  }
  const d = await open(), job = (await d.desk.openJob("daily_record", VEGA.key, { student: VEGA.key, day: "2027-01-11" }))!; await until(() => job.ready);
  expect([standOf(job).is, text(foot(job, standOf(job))).includes("Nothing pressed yet")]).toEqual(["idle", true]); d.desk.close();
});

test("R94 the key of the clinic without wrong items lies where it lay when he presses it: nothing above it comes or goes", async () => {
  const b = await open({ faces: { faces: [clinicFace], kinds: [clinic] } }), ALTAIR = PUPILS.altair.key, t = await b.tool(ALTAIR, { student: ALTAIR }); await until(() => t.job.ready);
  b.page.jobs.beside.results = [{ student: ALTAIR, at: "2027-01-11T07:30:00Z", ended: "2027-01-11T07:30:00Z", fresh_results: 0 }]; b.page.jobs.tellBeside(); await until(() => b.row(ALTAIR) !== undefined);
  // Everything on the sheet that comes before the reading, in the order of the page.
  const above = (): string[] => { const paper = t.drawn().find((n) => String(n.props.class).includes("clinic-paper"))!, inside = all(paper).slice(1), at = inside.findIndex((n) => n.props.class === "reading"); expect(at).toBeGreaterThan(0); return inside.slice(0, at).map((n) => `${n.tag}.${String(n.props.class)}:${text(n)}`); };
  const was = above(); expect(t.says()).toContain("No wrong items to choose from."); expect(t.press("read-today")).toBe("");
  expect([above(), t.says().includes("Pressed"), t.says().includes("No wrong items")]).toEqual([was, true, false]); b.desk.close();
});

test("R94 on the sheet of the pupil only what is as high for everybody stands above the reading", async () => {
  const b = await open(), of = (key: string): Node0[] => { const p = b.desk.pupils().find((x) => x.key === key)!; return all(pupilNotes(b.desk, p)); }, at = (n: Node0[]): number => n.findIndex((x) => x.props.class === "reading");
  const collected = b.desk.pupils().map((p) => of(p.key)).filter((n) => n.some((x) => x.tag === "ul")); expect(collected.length).toBeGreaterThan(0);
  for (const n of collected) { expect(at(n)).toBeGreaterThan(0); expect(n.findIndex((x) => x.tag === "ul")).toBeGreaterThan(at(n)); }
  b.desk.close();
});

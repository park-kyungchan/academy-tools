/** A day without a lesson, a part without pupils, and a board that does not come (specs/gang-a/screen.md, "A day without a lesson"). */
import { expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { WORDS as TABLE } from "../../contract/words.ts";
import { Desk } from "../desk.ts";
import { exampleOf, FACES } from "../faces.ts";
import { inventedBoard, type InventedBoard } from "../invented/make.ts";
import { layoutOf } from "../layout.ts";
import { ServiceSaid } from "../transport/port.ts";
import { InventedClass } from "../transport/invented.ts";
import * as invented from "../transport/invented.ts";
import { SCREEN_WORDS } from "../words.ts";
import { all, text, wait } from "./jobs/open.ts";

const WORDS: Readonly<Record<string, readonly [string, string]>> = { ...TABLE, ...SCREEN_WORDS };

const WIDE = layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 0 });
const day = (what: string): InventedBoard => ((invented as any).dayWithout as (b: InventedBoard, w: string) => InventedBoard)(inventedBoard(), what);
const deskOf = async (from: InventedBoard, clock = { ms: Date.parse("2027-01-10T03:00:00Z") }) => { const page = new InventedClass(from, exampleOf), d = new Desk(page, madeUpDevice(), () => {}, () => clock.ms) as any; d.faces = FACES; return { page, d, clock }; };
const drawn = async (d: any): Promise<unknown> => ((await import("../views/" + "opening.ts")) as any).opening(d, WIDE, () => "#bde3fb");
const press = (n: unknown, id: string): any => all(n).find((x) => x.props["data-press"] === id);

test("a board that came without a row on both parts is not waited for", async () => {
  const { d } = await deskOf({ ...inventedBoard(), day: "2027-01-10", rows: { 1: [], 2: [] } });
  expect(d.stands).toBe("waiting");
  await d.open();
  expect(d.stands).toBe("no_lesson");
  const says = text(await drawn(d));
  expect(says).toContain("Sunday"); expect(says).toContain("January 10"); expect(says).toContain(WORDS["no_lesson_today"]![0]);
  // Nobody said when the next one is: that is told as unknown, and no day is made up.
  expect(says).toContain(WORDS["next_unknown"]![0]);
  d.close();
});

test("on a Sunday it says the day, the next lesson with its parts and pupils, and each of them opens his own bench", async () => {
  const { d } = await deskOf(day("sunday"));
  await d.open();
  expect([d.stands, d.nextLesson().day]).toEqual(["no_lesson", "2027-01-11"]);
  const n = await drawn(d), says = text(n);
  for (const x of ["Sunday", "Monday", "January 11", WORDS["tomorrow"]![0], "Vega", "Altair", "Deneb", "Part 1", "Part 2"]) expect(says).toContain(x);
  const far = d.nextLesson().pupils.find((p: any) => p.part === 2);
  press(n, "pupil:" + far.student).props.press();
  expect([d.at.pupil, d.part, d.pupil()?.key]).toEqual([far.student, 2, far.student]);
  expect(d.pupil().units.length).toBeGreaterThan(0);
  d.out(); expect([d.at.pupil, d.stands]).toEqual(["", "no_lesson"]);
  d.close();
});

test("a closed day says its reason from the calendar, and how far the next lesson is", async () => {
  const { d } = await deskOf(day("closed"));
  await d.open();
  const says = text(await drawn(d));
  expect([d.stands, d.closedToday()]).toEqual(["no_lesson", "Founding day"]);
  for (const x of ["Wednesday", "Founding day", WORDS["closed"]![0], "Monday", "January 18"]) expect(says).toContain(x);
  d.settings.language = "ko";
  const ko = text(await drawn(d)); for (const x of ["수요일", "1월 18일", "월요일", WORDS["no_lesson_today"]![1]]) expect(ko).toContain(x);
  d.close();
});

test("what works without a class is one press away: the week list, the week report that is due, a record not saved, a card by name", async () => {
  const { d } = await deskOf(day("sunday"));
  await d.open();
  for (const id of ["open:week_list", "open:cism"]) { d.show(null); const k = press(await drawn(d), id); expect([id, k !== undefined]).toEqual([id, true]); k.props.press(); await wait(20); expect([id, d.sheet?.is, d.sheet?.job?.face.kind]).toEqual([id, "job", id.slice(5)]); }
  d.show(null);
  // A pupil of another day has a record that is not saved: it hangs out although nobody of that class comes next.
  expect(d.overdue().map((x: any) => [x.kind, x.input.day, x.name])).toContainEqual(["daily_record", "2027-01-08", "Lyra 라이라"]);
  const card = all(await drawn(d)).find((x) => String(x.props["data-press"]).startsWith("card:"))!; (card.props as any).press(); await wait(20);
  expect([d.sheet?.job?.face.kind, d.sheet?.job?.input.student]).toEqual(["pupil_card", String(card.props["data-press"]).slice(5)]);
  // Without a week that is due no report is held out to him.
  d.show(null); d.board.unfinished.length = 0; for (const n of [1, 2]) { d.goPart(n); d.board.unfinished.length = 0; }
  expect(press(await drawn(d), "open:cism")).toBeUndefined();
  d.close();
});

test("a word that he judges on such a day makes no record of that day", async () => {
  const { d } = await deskOf(day("sunday"));
  await d.open();
  expect(d.overdue().filter((x: any) => x.input.day === "2027-01-10")).toEqual([]);
  d.close();
});

test("one part empty and the other full: a lesson, and the empty part says so in one line", async () => {
  const { d } = await deskOf(day("half"));
  await d.open();
  expect(d.stands).toBe("lesson");
  d.goPart(2); expect([d.stands, d.pupils().length]).toEqual(["part_empty", 0]);
  d.close();
});

test("after ten seconds without a board it says what is missing, and trying again brings it", async () => {
  const { d, page, clock } = await deskOf(inventedBoard()), real = page.board.bind(page);
  page.board = () => new Promise(() => {});
  void d.open(); await wait(20);
  expect([d.stands, d.missing()]).toEqual(["waiting", ""]);
  clock.ms += 9_000; expect(d.missing()).toBe("");
  clock.ms += 1_500; expect(d.missing()).toBe(WORDS["no_answer_yet"]![0]);
  // Somebody is on the line and has no board: that is another thing, and no line is a third.
  page.board = () => Promise.reject(new ServiceSaid("board", 503)); void d.again(); await wait(20); clock.ms += 11_000;
  expect(d.missing()).toBe(WORDS["no_board_there"]![0]);
  page.board = () => Promise.reject(new Error("line_away")); void d.again(); await wait(20); clock.ms += 11_000;
  expect(d.missing()).toContain(WORDS["line_away"]![0]);
  page.board = real; await d.again();
  expect([d.stands, d.missing()]).toEqual(["lesson", ""]);
  d.close();
});

/** The days of the whole class (specs/gang-a/screen.md, "The days of the class"): what he sets is what parents read in the record. */
import { expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { calendarNoticesOf } from "../../contract/job/kinds/daily-record.ts";
import { WORDS as TABLE } from "../../contract/words.ts";
import { Desk } from "../desk.ts";
import { exampleOf, FACES } from "../faces.ts";
import { inventedBoard, type InventedBoard } from "../invented/make.ts";
import { layoutOf } from "../layout.ts";
import { dayWithout, InventedClass } from "../transport/invented.ts";
import { SCREEN_WORDS } from "../words.ts";
import { drawer } from "../views/rest.ts";
import { opening } from "../views/opening.ts";
import { all, text, until, wait } from "./jobs/open.ts";

const WORDS: Readonly<Record<string, readonly [string, string]>> = { ...TABLE, ...SCREEN_WORDS }, w = (x: string): string => WORDS[x]![0];
const WIDE = layoutOf({ width: 1280, height: 800, fold: "flat" }, { text_px: 18, parts_scale: 1, pupils: 0 });
const row = (day: string, kind: string, label: string, student = ""): any => ({ key: `${day}|${student || "all"}`, revision: `r-${day}`, day, kind, label, student });
const open = async (more: object = {}, from: InventedBoard = dayWithout(inventedBoard(), "sunday")) => {
  const page = new InventedClass({ ...from, beside: { ...from.beside, ...more } } as InventedBoard, exampleOf), sent: any[] = [], really = page.answer.bind(page);
  let no = "";
  // Several at once go over the line as one batch; each has an answer of its own.
  page.answer = (p) => { sent.push(p); return p.do === "set_day" && p.day === no ? { is: "refused", tap: p.tap, code: "text_empty" } : really(p); };
  const d = new Desk(page, madeUpDevice(), () => {}, () => Date.parse("2027-01-10T03:00:00Z")) as any; d.faces = FACES; await d.open(); d.kind = "pc";
  const view = (): unknown => opening(d, WIDE, () => "#bde3fb"), key = (id: string): any => all(view()).find((x) => x.props["data-press"] === id);
  return { d, page, sent, view, key, says: (): string => text(view()), refuse: (day: string) => { no = day; }, press: (id: string): void => { const k = key(id); if (!k || k.props["aria-disabled"]) throw new Error(`no key ${id}`); (k.props.press as () => void)(); }, sets: (): any[] => sent.filter((p) => p.do === "set_day") };
};

test("the next five weeks stand there with what the calendar says, and the days of lessons", async () => {
  const t = await open({ days: [row("2027-01-20", "closed", "방학"), row("2027-01-27", "exam", "월말평가"), row("2027-01-22", "moved_lesson", "보충", "p-invented-1")] });
  const cells = all(t.view()).filter((x) => String(x.props["data-press"]).startsWith("day:"));
  expect([cells.length, cells[0]!.props["data-press"], cells.at(-1)!.props["data-press"]]).toEqual([35, "day:2027-01-04", "day:2027-02-07"]);
  expect(String(t.key("day:2027-01-20").props["aria-label"])).toContain("방학"); expect(String(t.key("day:2027-01-27").props["aria-label"])).toContain(w("month_exam"));
  // A day that is over takes no press.
  expect(t.key("day:2027-01-08").props["aria-disabled"]).toBe("true");
  // What stands for one pupil alone is told with the day, and is not the day of the class.
  t.press("day:2027-01-22"); expect(t.says()).toContain("Vega"); expect(t.key("day-kind:moved_lesson")).toBeUndefined();
  t.d.close();
});

test("a first and a last day, closed for a reason used before: the sentence of the record at once, then one press for each day", async () => {
  const t = await open({ day_reasons: [{ kind: "closed", label: "방학" }, { kind: "exam", label: "2월 월말평가" }] });
  t.press("day:2027-01-14"); t.press("day:2027-01-15"); t.press("day-kind:closed");
  expect(t.key("day-reason:2월 월말평가")).toBeUndefined();
  t.press("day-reason:방학");
  const told = calendarNoticesOf("p-invented-1", "2027-01-11", [row("2027-01-14", "closed", "방학"), row("2027-01-15", "closed", "방학")])[0]!.text;
  expect(told).toContain("방학으로 휴원합니다"); expect(t.says()).toContain(told);
  // The lesson that stands on a day which he closes, before he presses.
  expect(t.says()).toContain("Vega"); expect(t.says()).toContain(w("days_lessons"));
  expect(t.sets()).toEqual([]);
  t.press("days-set"); await until(() => t.sets().length === 2);
  expect(t.sets().map((p) => [p.day, p.kind, p.label, p.student, Object.keys(p.saw)])).toEqual(["14", "15"].map((n) => [`2027-01-${n}`, "closed", "방학", undefined, [`calendar_day:2027-01-${n}|all`]]));
  await until(() => t.d.board.days.length === 2);
  expect(String(t.key("day:2027-01-15").props["aria-label"])).toContain("방학");
  t.d.close();
});

test("of several days one is refused: he sees which, and presses that one again", async () => {
  const t = await open(); t.refuse("2027-01-19");
  t.press("day:2027-01-18"); t.press("day:2027-01-20"); t.press("day-kind:closed"); t.press("days-set");
  await until(() => t.sets().length === 3); await wait(20);
  const cell = (n: number): string => String(t.key(`day:2027-01-${n}`).props["aria-label"]);
  expect([18, 19, 20].map((n) => cell(n).includes(w("not_done_now")))).toEqual([false, true, false]);
  expect(t.says()).toContain(w("text_empty"));
  // Only what is not there yet goes again.
  t.refuse(""); t.press("days-set"); await until(() => t.sets().length === 4); await wait(20);
  expect(t.sets().at(-1).day).toBe("2027-01-19"); expect(cell(19)).not.toContain(w("not_done_now"));
  t.d.close();
});

test("without a reason the label is Korean and tells the bare sentence; the word of the page never goes out", async () => {
  for (const [kind, says] of [["closed", "휴원합니다"], ["extra_lesson", "보강 예정입니다"], ["exam", "월말평가가 진행될 예정입니다"]] as const) {
    const t = await open(); t.press("day:2027-01-16"); t.press(`day-kind:${kind}`);
    const s = t.says(); expect(s).toContain(says);
    t.press("days-set"); await until(() => t.sets().length === 1);
    expect(t.sets()[0].label).toMatch(/^[가-힣 ]+$/);
    // What the store holds now tells the same sentence.
    expect(s).toContain(calendarNoticesOf("p", "2027-01-11", [row("2027-01-16", kind, t.sets()[0].label)])[0]!.text);
    t.d.close();
  }
});

test("a day is changed or taken back the same way", async () => {
  const t = await open({ days: [row("2027-01-20", "closed", "방학")] });
  t.press("day:2027-01-20");
  expect([t.key("day-kind:closed").props["aria-pressed"], t.key("days-set")?.props["aria-disabled"]]).toEqual(["true", "true"]);
  t.press("day-kind:as_usual"); expect(t.says()).not.toContain("휴원합니다"); expect(t.says()).toContain(w("days_not_told"));
  t.press("days-set"); await until(() => t.sets().length === 1);
  expect(t.sets()[0]).toMatchObject({ kind: "as_usual", saw: { "calendar_day:2027-01-20|all": "r-2027-01-20" } });
  t.d.close();
});

test("a holiday brings its own name as a key, and his own words are held to their length", async () => {
  const t = await open({}, { ...inventedBoard(), day: "2026-12-27", rows: { 1: [], 2: [] } });
  t.press("day:2027-01-01"); t.press("day-kind:closed"); t.press("day-reason:신정");
  expect(t.says()).toContain("금요일(2027-01-01)은 신정으로 휴원합니다.");
  const field = all(t.view()).find((x) => x.props["data-field"] === "day-reason")!;
  (field.props["input"] as (x: string) => void)("가".repeat(400));
  expect(t.key("days-set").props["aria-disabled"]).toBe("true"); expect(t.says()).toContain(w("text_too_long"));
  t.d.close();
});

test("it stands with the class too, on a day with a lesson", async () => {
  const t = await open({}, inventedBoard());
  t.d.show({ is: "class" });
  expect(all(drawer(t.d, WIDE)).filter((x) => String(x.props["data-press"]).startsWith("day:"))).toHaveLength(35);
  t.d.close();
});

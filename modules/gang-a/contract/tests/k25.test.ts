/** K25: what two replays on a copy of the real store found on the page, on 2026-12-25: a third book, a level nobody knows, a line without its unit. */
import { expect, test } from "bun:test";
import { PUPILS, TODAY } from "../invented/class.ts";
import { composeRecord, tellsSameWork } from "../job/kinds/daily-record.ts";
import nextTime from "../job/kinds/next-time.ts";

const VEGA = PUPILS.vega.key;

test("K25-1 a pupil with four books in use chooses homework out of each of them, and each line names its own book", () => {
  const { input, facts, edits } = nextTime.fixtures.ok as unknown as { input: object; facts: { board: Record<string, unknown>[] }; edits: object };
  const main = facts.board.find((r) => r["part"] === "book")!;
  const more = (n: number) => ({ ...main, key: `${VEGA}|ZY0${n}`, about: `ZY0${n}`, label: `Side book ${n}`, kind: "", text: "" });
  const units = (n: number) => [
    { key: `ZY0${n}|1`, parent: "", level: "small", title: `Chapter ${n}`, printed_no: "1", position: 1, page: 0, paper_no: "" },
    { key: `ZY0${n}|1|1`, parent: `ZY0${n}|1`, level: "section", title: "Examples", printed_no: "1", position: 2, page: 0, paper_no: "" },
  ];
  const four = { ...facts, board: [...facts.board, more(2), more(3), more(4)], book_extra: units(2), book_third: units(3), book_fourth: units(4) };
  const keys = ["ZY02|1|1", "ZY03|1|1", "ZY04|1|1"], d = nextTime.derive(input, four, { ...edits, units: keys });
  expect(d.stops).not.toContain("next_time.nothing_chosen");
  for (const n of [2, 3, 4]) expect(JSON.stringify(d.content)).toContain(`Side book ${n}, Chapter ${n}, Examples`);
  // The main book is named as well: he names it in nearly every line.
  expect(nextTime.derive(input, facts as never, { ...edits, units: ["ZZ01|12|1"] } as never)).toHaveProperty("content.text", expect.stringContaining("Orrery 1-1, Common divisors, Step 1"));
  // By the title that his records use; the long label of the edition stands only where the title would not tell two books apart.
  const titled = (titles: object[]): string => JSON.stringify((nextTime.derive(input, { ...four, titles } as never, { ...edits, units: ["ZZ01|12|1", ...keys] } as never) as { content: { text: string } }).content.text);
  const told = titled([{ edition: "ZZ01", title: "Orrery" }, { edition: "ZY02", title: "Side" }, { edition: "ZY03", title: "Side" }]);
  for (const name of ["Orrery, Common", "Side book 2, Chapter 2", "Side book 3, Chapter 3", "Side book 4, Chapter 4"]) expect(told).toContain(name);
  // Each book is asked for by its own edition; a book that is not there asks for none.
  const asked = (f: unknown) => nextTime.reads(input, "", edits).filter((r) => r.name.startsWith("book")).map((r) => (r as unknown as { args: (f: unknown) => { edition: string } }).args(f).edition);
  expect([asked(four), asked(facts)]).toEqual([["ZZ01", "ZY02", "ZY03", "ZY04"], ["ZZ01", "", "", ""]]);
});

const row = (what: string, key: string, more: object) => ({ what, key, unit: "", text: "", state: "marked", n: "", copied: 0, title: "", book: "Orrery 1-1", level: "", unit_title: "", paper_no: "", wrong: "0", old: "0", corrected: "", ...more });
const progressOf = (facts: object): string => composeRecord({ student: VEGA, lms: PUPILS.vega.lms, day: TODAY, first_day: false }, { record: null, decided: [], ...facts } as never).proposalLines.find((l) => l.key === "progress")?.text ?? "";

test("K25-2 a level that nobody knows is left out where the draft calls two tests of one line basic, and stays where the tests have it", () => {
  const no = (n: number) => `92000000070${n}`, points = ["100", "75"];
  const tests = [0, 1].map((n) => ({ key: `lms:${no(n)}`, label: "Prime factors", kind: "daily_test", section: "", taken_on: TODAY, day_known: 1, items_total: 4, wrong: 0, ungraded: 0, lms_points: points[n], final_points: "", paper_no: String(700 + n), written_wrong: 0 }));
  const proposal = { composed: { progress: [{ text: "- Orrery 1-1, Prime factors DailyTest 기본 100점·기본 75점", sources: [0, 1].map((n) => `attempt:${no(n)}`) }] } };
  const day = (levels: string[]) => [0, 1].map((n) => row("daily_test", `lms:${no(n)}`, { title: "Prime factors", level: levels[n], text: points[n], paper_no: String(700 + n) }));
  expect(progressOf({ proposal, tests, day_told: day(["", ""]) })).toBe("- Orrery 1-1, Prime factors DailyTest 100점·75점");
  expect(progressOf({ proposal, tests, day_told: day(["basic", "basic"]) })).toBe("- Orrery 1-1, Prime factors DailyTest 기본 100점·기본 75점");
});

test("K25-3 a finished section names its unit, so two units with a section of one name are two lines, and a unit is never said twice", () => {
  const done = (key: string, title: string, unit_title: string) => row("verdict", key, { unit: key, state: "done", title, unit_title });
  expect(progressOf({ day_told: [done("ZZ01|11|1", "필수예제", "소인수분해"), done("ZZ01|12|1", "필수예제", "최대공약수"), done("ZZ01|13|1", "정수 필수예제", "정수"), done("ZZ01|14", "문자와 식", "")] }).split("\n")).toEqual([
    "- Orrery 1-1, 소인수분해 필수예제 완료", "- Orrery 1-1, 최대공약수 필수예제 완료", "- Orrery 1-1, 정수 필수예제 완료", "- Orrery 1-1, 문자와 식 완료",
  ]);
});

test("K25-4 what was under way last time is not offered beside today's line of the same section, whether or not the old line names the unit", () => {
  const today = "- Orrery 1-1, 최대공약수 필수예제 완료", same = (old: string) => tellsSameWork(old, today);
  expect([same("- Orrery 1-1, 필수예제 진행 중"), same("- Orrery 1-1, 최대공약수 필수예제 진행 중"), same("- Orrery 1-1, 소인수분해 필수예제 진행 중"), same("- Orrery 1-1, 유형다지기 진행 중")]).toEqual([true, true, false, false]);
});

test("K25-5 a homework line that he types without the name of his main book is still known, with its unit, its amount and how it is done", () => {
  const { input, facts, edits } = nextTime.fixtures.ok as unknown as { input: object; facts: object; edits: object };
  const typed = (line: string) => (nextTime.derive(input, facts as never, { ...edits, text: `- 2027-01-18까지\n${line}` } as never) as { content: { units: string[]; text: string; text_unparsed: boolean; item_count: number; parts: { key: string; how: string }[] } }).content;
  for (const book of ["", "Orrery 1-1, "]) {
    const c = typed(`- ${book}Common divisors, Step 1 오답풀이 5문항`);
    expect([c.units, c.text_unparsed, c.item_count, c.parts.map((p) => [p.key, p.how])]).toEqual([["ZZ01|12|1"], false, 5, [["ZZ01|12|1", "correct"]]]);
    expect(c.text).toContain(`- ${book}Common divisors, Step 1 오답풀이 5문항`);
  }
  // Another book has to be named: its unit is never guessed for a line of the main one.
  expect(typed("- Side book, Common divisors, Step 1").text_unparsed).toBe(true);
});

import { expect, test } from "bun:test";
import { PUPILS } from "../../contract/invented/class.ts";
import { press as pressForm } from "../../contract/messages/press.ts";
import face, { PAPERS } from "../invented/sky-sheet/face.ts";
import { skySheet } from "../invented/sky-sheet/kind.ts";
import { counted, markedAs, numbersOf, ONE_NUMBER_MS, runsOf } from "../views/pad.ts";
import { bench, until, wait } from "./jobs/open.ts";

const SHEET = "sheet:print-1", VEGA = PUPILS.vega.key;
async function open() {
  const b = await bench({ kinds: [skySheet], faces: [face] }), t = await b.tool(VEGA, { student: VEGA, day: b.desk.board!.day });
  await until(() => t.job.ready);
  const at = (id: string) => t.drawn().find((n) => n.props["data-press"] === id)!, type = (...ks: string[]): void => { for (const k of ks) t.drawn().find((n) => n.props.keys)!.props.keys!(k, ""); };
  const marks = (id = SHEET): object => ((t.job.edits["marks"] as Record<string, object> | undefined)?.[id] ?? {});
  return { ...b, t, at, type, marks };
}

test("R90 the papers of a sheet run on in one row of numbers; a DailyTest begins at 1 and stands apart, also from the same print", () => {
  const [sheet, daily] = runsOf(PAPERS);
  expect([sheet!.id, sheet!.parts.map((p) => p.first), numbersOf(sheet!)]).toEqual([SHEET, [1, 5, 9], Array.from({ length: 14 }, (_, i) => i + 1)]);
  expect([daily!.id, daily!.daily, numbersOf(daily!)]).toEqual(["paper-4", true, [1, 2, 3, 4, 5, 6, 7, 8]]);
  // The oldest first, and two papers that were never on one sheet are two.
  expect(runsOf([{ key: "a", title: "A", daily: false, count: 3, sheet: "", days: 1 }, { key: "b", title: "B", daily: false, count: 2, sheet: "", days: 9 }]).map((r) => [r.id, numbersOf(r)])).toEqual([["b", [1, 2]], ["a", [1, 2, 3]]]);
});

test("R35 the press holds the whole list over the whole sheet, a blank one named as blank; none wrong is an empty list", () => {
  const [sheet, daily] = runsOf(PAPERS), p = markedAs(sheet!, new Map([[9, "wrong"], [2, "blank"]]), "2027-01-11", (n) => (n === 9 ? "item-9" : undefined));
  expect(p).toEqual({ do: "mark_paper", papers: ["paper-1", "paper-2", "paper-3"], on: "2027-01-11", items_total: 14, wrong: [{ number: 2, blank: true }, { number: 9, blank: false, item: "item-9" }] });
  expect(pressForm.safeParse({ ...p, tap: "tap-of-the-pad", at: "2027-01-11T09:00:00Z", device: "pc", saw: {} }).success).toBe(true);
  expect(markedAs(daily!, new Map(), "2027-01-11")).toMatchObject({ papers: ["paper-4"], items_total: 8, wrong: [] });
  // Of a paper that nobody has read he says himself how many it had.
  const [blind] = runsOf([{ key: "z", title: "Z", daily: false, count: 0, sheet: "" }]);
  expect([numbersOf(blind!), markedAs(counted(blind!, 5), new Map(), "2027-01-11")["items_total"]]).toEqual([[], 5]);
});

test("R35 he types the wrong numbers: one that can grow waits a moment or for the space bar, B makes the last one blank, Backspace takes it back", async () => {
  const b = await open();
  b.type("9"); expect(b.marks()).toEqual({ 9: "wrong" }); // no number of this sheet begins with 9 but 9
  b.type("1", "2"); expect(b.marks()).toEqual({ 9: "wrong", 12: "wrong" });
  b.type("B"); expect(b.marks()).toEqual({ 9: "wrong", 12: "blank" });
  b.type("1", " "); expect(b.marks()).toEqual({ 1: "wrong", 9: "wrong", 12: "blank" });
  b.type("Backspace"); expect(b.marks()).toEqual({ 9: "wrong", 12: "blank" });
  b.type("1"); await wait(ONE_NUMBER_MS + 60); expect(b.marks()).toEqual({ 1: "wrong", 9: "wrong", 12: "blank" });
  b.type("7", "7"); expect(b.marks()).toEqual({ 1: "wrong", 9: "wrong", 12: "blank" }); // twice the same: wrong and not
  b.type("1", "9"); expect([b.marks(), b.t.says().includes("There is no number 19")]).toEqual([{ 1: "wrong", 9: "wrong", 12: "blank" }, true]);
  await until(() => b.t.job.ready); b.desk.close();
});

test("R35 by finger: a tap is wrong, a long press blank, and each run has its own key; none wrong is one press", async () => {
  const b = await open();
  expect(b.t.says()).toContain("All right");
  b.t.press(`n:${SHEET}|3`); b.at(`n:${SHEET}|7`).props.hold!(); b.t.press("n:paper-4|3");
  expect([b.marks(), b.marks("paper-4")]).toEqual([{ 3: "wrong", 7: "blank" }, { 3: "wrong" }]);
  // Told in words and by a state, not by the hole alone.
  expect([b.at(`n:${SHEET}|3`).props["aria-label"], b.at(`n:${SHEET}|7`).props["aria-label"], b.at(`n:${SHEET}|3`).props["aria-pressed"]]).toEqual(["Item 3, Wrong", "Item 7, Blank", "true"]);
  await until(() => b.t.job.ready); b.t.press(`keep:${SHEET}`); await until(() => b.sent.length === 1);
  expect(b.sent[0]).toMatchObject({ do: "mark_paper", papers: ["paper-1", "paper-2", "paper-3"], items_total: 14, wrong: [{ number: 3, blank: false }, { number: 7, blank: true }] });
  b.t.press("n:paper-4|3"); b.t.press("keep:paper-4"); await until(() => b.sent.length === 2);
  expect(b.sent[1]).toMatchObject({ papers: ["paper-4"], items_total: 8, wrong: [] });
  b.desk.close();
});

test("R33 a card says why it lies there and what is against it, and is taken and laid back by one press", async () => {
  const b = await open();
  expect(b.t.says()).toContain("0 of 3 taken"); expect(b.t.says()).toContain("Wrong on Jan 5, 2 of 3");
  b.t.press("take:sky-101"); expect(b.t.says()).toContain("1 of 3 taken");
  expect(b.at("take:sky-101").props["aria-label"]).toBe("Item 7. Take out");
  b.t.press("take:sky-101"); expect(b.t.says()).toContain("0 of 3 taken");
  b.at("take:sky-103").props.press!(); expect(b.t.says()).toContain("0 of 3 taken"); expect(b.at("take:sky-103").props["aria-label"]).toContain("The pupil has met one of these items.");
  await until(() => b.t.job.ready); b.desk.close();
});

test("R35 what stands typed is never lost: the key that keeps takes it along, and Enter or a space while he types presses nothing else", async () => {
  const b = await open(), take = (k: string, focused = ""): boolean => b.t.drawn().find((n) => n.props.keys)!.props.keys!(k, focused) as boolean;
  b.type("1"); expect(b.marks()).toEqual({});
  b.t.press(`keep:${SHEET}`);
  expect(b.marks()).toEqual({ 1: "wrong" });
  // Enter ends a number as the space bar does; once more it still belongs to his typing, not to what has the keyboard.
  b.type("1", "2"); expect([take("Enter"), take("Enter"), take(" ")]).toEqual([true, true, true]);
  expect(b.marks()).toEqual({ 1: "wrong", 12: "wrong" });
  // A number that is not there is said, and marks nothing.
  b.type("0"); expect(b.marks()).toEqual({ 1: "wrong", 12: "wrong" });
  // Tab leads to the keys: from there on space and Enter are theirs.
  expect([take("Tab"), take("Enter"), take(" ")]).toEqual([false, false, false]);
  await until(() => b.t.job.ready); b.desk.close();
});

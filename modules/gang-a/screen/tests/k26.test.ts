/**
 * K26: losses on the page. 1 a press on what has just come is never lost and never given to another key, 2 a line that he typed without its
 * book answers to its unit.
 */
import { afterEach, expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import nextTime, { type NextTimeContent } from "../../contract/job/kinds/next-time.ts";
import type { JobAnswer } from "../../contract/messages/api.ts";
import { DOUBLE_MS, REST_MS } from "../aim.ts";
import { exampleOf, FACES } from "../faces.ts";
import { inventedBoard } from "../invented/make.ts";
import nextTimeFace from "../jobs/next-time.ts";
import { Page } from "../page.ts";
import { InventedClass } from "../transport/invented.ts";
import { bringWords, SCREEN_WORDS } from "../words.ts";
import { bench, text, until } from "./jobs/open.ts";
import { SmallPage, type Where } from "./small-dom.ts";

// ---- 1: the real page, pressed by finger, by a script and by a clock in the hand ---------------------------------------------

const box = (x: number, y: number, w: number, h: number): Where => ({ x, y, w, h });
/** Where the keys lay in a browser of 1440 x 900 on 2026-12-25: the board, and the page of one pupil. */
const BOARD: Record<string, Where> = {
  "pupil:p-invented-3": box(16, 68, 214, 236), "section_state:p-invented-3|ZZ01|11|2": box(264, 187, 110, 88), "tray:p-invented-3": box(1302, 68, 122, 236),
  "pupil:p-invented-2": box(16, 309, 214, 236), "tray:p-invented-2": box(1302, 309, 122, 236), "pupil:p-invented-1": box(16, 550, 214, 236), "tray:p-invented-1": box(1302, 550, 122, 236),
};
const ONE: Record<string, Where> = {
  "out": box(240, 4, 84, 48), "unit:p-invented-3/ZZ01|11": box(50, 182, 260, 88), "unit:p-invented-3/ZZ01|12": box(325, 182, 260, 88),
  "job:homework_check:p-invented-3": box(1084, 353, 165, 56), "job:clinic:p-invented-3": box(1084, 419, 165, 56), "job:print:p-invented-3": box(1259, 419, 165, 56), "job:marks:p-invented-3": box(1084, 683, 165, 56),
};
/** A phone: the pupils in one row, and the tools of the one he is at. */
const PHONE = (id: string): Where | undefined => { const i = ["tab:p-invented-3", "tab:p-invented-2", "tab:p-invented-1"].indexOf(id); return i >= 0 ? box(i * 90, 60, 88, 48) : id.startsWith("job:clinic:") ? box(16, 400, 160, 56) : undefined; };

let closing: (() => void)[] = [];
afterEach(() => { for (const f of closing.splice(0)) f(); });
async function opened(shape = { width: 1440, height: 900 }) {
  const dom = new SmallPage(), real = Object.getOwnPropertyDescriptor(performance, "now"), hand = { ms: 10_000 };
  Object.defineProperty(performance, "now", { value: () => hand.ms, configurable: true, writable: true });
  const service = new InventedClass(inventedBoard(), exampleOf);
  bringWords(FACES);
  const page = new Page({ root: dom.root as unknown as HTMLElement, transport: service, device: madeUpDevice({ shape: { ...shape, fold: "flat" } }), relief: () => Promise.reject(new Error("none")), look: "today" }), { desk } = page;
  closing.push(() => { desk.close(); if (real) Object.defineProperty(performance, "now", real); else delete (performance as { now?: unknown }).now; dom.close(); });
  dom.lies = (id) => (shape.width < 700 ? PHONE(id) : desk.at.pupil ? ONE[id] : BOARD[id]);
  await page.open(); dom.frame();
  const tools: string[] = [], open = desk.openJob.bind(desk);
  desk.openJob = (kind, subject, input) => { tools.push(`${kind}:${subject}`); return open(kind, subject, input); };
  hand.ms += 5_000;
  const middle = (id: string): [number, number] => { const b = dom.lies(id, dom.root)!; return [b.x + b.w / 2, b.y + b.h / 2]; };
  return {
    dom, desk, page, service, tools, middle, says: () => desk.line?.word ?? "",
    /** So much later, with all that came in meanwhile. */
    after: async (ms: number) => { await new Promise((r) => setTimeout(r, 1)); dom.frame(); hand.ms += ms; },
    press: (id: string, how: "finger" | "script" = "finger") => { if (how === "finger") dom.tap(...middle(id)); else dom.key(id)!.click(); },
    sheet: () => (desk.sheet?.is === "job" ? `${desk.sheet.job.face.kind}:${desk.sheet.job.subject}` : desk.sheet?.is ?? ""),
  };
}
const PUPIL = "pupil:p-invented-3", CLINIC = "job:clinic:p-invented-3";

for (const how of ["finger", "script"] as const) for (const ms of [0, 100, 250, 400, 650]) test(`K26-1 a tool pressed ${ms} ms after the pupil opens, once (${how})`, async () => {
  const t = await opened();
  t.press(PUPIL, how); expect(t.desk.at.pupil).toBe("p-invented-3");
  await t.after(ms); t.press(CLINIC, how); await t.after(1_000);
  expect([t.sheet(), t.tools]).toEqual(["clinic:p-invented-3", ["clinic:p-invented-3"]]);
});

test("K26-1 every key that has just come takes its press: the way out, a unit, another tool", async () => {
  for (const [id, is] of [["out", (d) => d.at.pupil === ""], ["unit:p-invented-3/ZZ01|12", (d) => d.at.unit === "ZZ01|12"], ["job:marks:p-invented-3", (d) => d.sheet?.is === "job"]] as [string, (d: Page["desk"]) => boolean][]) {
    const t = await opened(); t.press(PUPIL); await t.after(60); t.press(id);
    expect([id, is(t.desk)]).toEqual([id, true]);
    for (const f of closing.splice(0)) f();
  }
});

test("K26-1 a double press is one press: on the tool it opens once, on the pupil its other half does not open the unit that came to lie there", async () => {
  const t = await opened(), [x, y] = t.middle(PUPIL);
  t.dom.tap(x, y); await t.after(120); t.dom.tap(x, y);
  expect([t.desk.at, t.says()]).toEqual([{ pupil: "p-invented-3", unit: "", section: "" }, ""]);
  // Later than any double tap it is a press of its own, at the same place too.
  await t.after(DOUBLE_MS); t.dom.tap(x, y); expect(t.desk.at.unit).toBe("ZZ01|11");
  t.press(CLINIC); const at = t.middle(CLINIC);
  await t.after(120); t.dom.tap(...at); await t.after(1_000);
  expect([t.sheet(), t.tools]).toEqual(["clinic:p-invented-3", ["clinic:p-invented-3"]]);
});

test("K26-1 a press on another pupil meanwhile wins, and the tool that opens is that pupil's", async () => {
  const t = await opened({ width: 360, height: 760 });
  t.press("tab:p-invented-2"); await t.after(80); t.press("tab:p-invented-1"); await t.after(80);
  expect(t.desk.at.pupil).toBe("p-invented-1");
  t.press("job:clinic:p-invented-1"); await t.after(1_000);
  expect([t.sheet(), t.tools]).toEqual(["clinic:p-invented-1", ["clinic:p-invented-1"]]);
});

test("K26-1 a key that slid under his finger from outside is not pressed for the one that lay there, and he reads why", async () => {
  const t = await opened(), lay = t.dom.lies;
  // Another device moves the lanes: pupil 2 comes to lie where pupil 3 was.
  t.dom.lies = (id, e) => lay(id.replace("invented-3", "x").replace("invented-2", "invented-3").replace("x", "invented-2"), e);
  t.desk.touch(); t.dom.frame(); await t.after(200);
  t.dom.tap(100, 100);
  expect([t.desk.at.pupil, t.says()]).toEqual(["", "moved_press_again"]);
  expect(SCREEN_WORDS["moved_press_again"]).toHaveLength(2);
  await t.after(REST_MS); t.dom.tap(100, 100);
  expect([t.desk.at.pupil, t.says()]).toEqual(["p-invented-2", ""]);
});

test("K26-1 what lay under the finger when it came down is pressed, also when the page moved before it went up; what comes under a finger that lay on nothing is not pressed", async () => {
  const t = await opened(), lay = t.dom.lies, down = t.dom.down(100, 100), moved: typeof lay = (id, e) => { const b = lay(id, e); return b && { ...b, y: b.y + 241 }; };
  t.dom.lies = moved; t.desk.touch(); t.dom.frame();
  t.dom.up(100, 100, down); expect(t.desk.at.pupil).toBe("p-invented-3");
  t.desk.out(); await t.after(2_000); t.dom.lies = moved; t.desk.touch(); t.dom.frame(); await t.after(2_000);
  const empty = t.dom.down(100, 100); t.dom.lies = lay; t.desk.touch(); t.dom.frame();
  t.dom.up(100, 100, empty); expect([t.desk.at.pupil, t.says()]).toEqual(["", ""]);
});

// ---- 2: a line that he typed without the name of its book ------------------------------------------------------------------------

/** Next time for Vega out of the example of the contract, whose main book is "Orrery 1-1", with a side book that has a section of the same name. */
async function homework(typed: string) {
  const { input, facts } = nextTime.fixtures.ok as unknown as { input: Record<string, unknown>; facts: { board: Record<string, unknown>[] } };
  const main = facts.board.find((r) => r["part"] === "book")!, side = { ...main, key: `${PUPILS.vega.key}|ZY02`, about: "ZY02", label: "Side book", kind: "", text: "" };
  const unit = (key: string, parent: string, level: string, title: string, position: number) => ({ key, parent, level, title, printed_no: "1", position, page: 0, paper_no: "" });
  const all = { ...facts, board: [...facts.board, side], book_extra: [unit("ZY02|1", "", "small", "Common divisors", 1), unit("ZY02|1|1", "ZY02|1", "section", "Step 1", 2)] };
  const b = await bench({ faces: [nextTimeFace], kinds: [nextTime] });
  b.page.job = async (_kind, ask) => {
    const edits = ask!.edits as never, d = nextTime.derive(input as never, all as never, edits), view = nextTime.view(d as never, ask!.size);
    const answer = { job: "next_time", view, digest: "0".repeat(64), base: "", content: d.content, recipient: "", saw: {}, press: nextTime.press!(input as never, d as never, all as never) } as unknown as JobAnswer;
    return { view, example: false, answer };
  };
  const t = await b.tool(PUPILS.vega.key, { student: PUPILS.vega.key, day: TODAY });
  t.job.set({ text: `- 2027-01-18까지\n${typed}` }); await until(() => t.job.ready);
  const pressed = async (id: string): Promise<string[]> => { expect([id, t.press(id)]).toEqual([id, ""]); await until(() => t.job.ready); return String(t.job.edits["text"]).split("\n").slice(1); };
  return { t, pressed, content: () => t.job.answer!.content as unknown as NextTimeContent, close: () => b.desk.close() };
}
const HIS = "- 오늘 배운 곳 다시 읽기"; // read again what was learned today

test("K26-2 a press on the unit takes out the line that he typed without the book, and nothing else", async () => {
  for (const line of ["- Common divisors, Step 1 8문항", "- Orrery 1-1, Common divisors, Step 1 8문항"]) {
    const h = await homework(`${line}\n- Side book, Common divisors, Step 1\n${HIS}`);
    // Out by the plate, and in again: then it is a line that the page makes, with its book.
    expect([line, await h.pressed("line:ZZ01|12|1")]).toEqual([line, ["- Side book, Common divisors, Step 1", HIS]]);
    expect(h.t.says()).not.toContain("This text is yours now");
    expect(await h.pressed("line:ZZ01|12|1")).toContain("- Orrery 1-1, Common divisors, Step 1 8문항");
    h.close();
  }
});

test("K26-2 the key of the line turns how it is done, and the line keeps the name that he gave it", async () => {
  for (const book of ["", "Orrery 1-1, "]) {
    const h = await homework(`- ${book}Common divisors, Step 1 8문항\n${HIS}`);
    expect(await h.pressed("how:ZZ01|12|1")).toEqual([`- ${book}Common divisors, Step 1 오답풀이`, HIS]);
    h.t.job.set({ text: `- 2027-01-18까지\n- ${book}Common divisors, Step 1 오답풀이` }); await until(() => h.t.job.ready);
    // The draft reads the same line the same way.
    expect([h.content().units, h.content().hows]).toEqual([["ZZ01|12|1"], { "ZZ01|12|1": ["correct"] }]);
    h.close();
  }
});

test("K26-2 a line about it in words of his own is left as it is, and he is told; the book stands in the text and not on every plate", async () => {
  const his = "- Common divisors, Step 1 (홀수만)", h = await homework(his);
  expect(await h.pressed("line:ZZ01|12|1")).toEqual([his]);
  expect(h.t.says()).toContain("This text is yours now");
  const plate = h.t.drawn().find((n) => n.props["data-press"] === "line:ZZ01|12|1")!;
  expect([text(plate).includes("Orrery"), String(plate.props["aria-label"])]).toEqual([false, expect.stringContaining("Orrery 1-1, Common divisors, Step 1")]);
  h.close();
});

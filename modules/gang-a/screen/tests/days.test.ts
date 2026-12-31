/** R95 on the page: the shaft of days beside a homework check. What it says in each state, what it never says, and that a reading that ends touches nothing of his. */
import { afterEach, expect, test } from "bun:test";
import { madeUpDevice } from "../../contract/device/made-up.ts";
import homeworkCheck from "../../contract/job/kinds/homework-check.ts";
import { exampleOf, FACES } from "../faces.ts";
import { inventedBoard } from "../invented/make.ts";
import { Page } from "../page.ts";
import { EVIDENCE, type EvidenceState } from "../transport/invented-evidence.ts";
import { InventedClass } from "../transport/invented.ts";
import { bringWords } from "../words.ts";
import { until, wait } from "./jobs/open.ts";
import { type Small, SmallPage } from "./small-dom.ts";

let closing: (() => void)[] = [];
/** The last opened first: each page gives back the globals that it found, and the second one found those of the first. */
const closeAll = (): void => { while (closing.length) closing.pop()!(); };
afterEach(closeAll);

const VEGA = "p-invented-1", INPUT = { student: VEGA, homework: "h-invented-2", day: "2027-01-11" };
const NOT_DONE = /not done|undone|missing|did not|didn't|안 했|안 함|안 해|미완|미숙제|못 했/i;
async function opened(is: EvidenceState, o: { language?: "en" | "ko"; width?: number; height?: number } = {}) {
  const dom = new SmallPage(), service = new InventedClass(inventedBoard(), exampleOf, () => "2027-01-11T09:45:00Z", [homeworkCheck]);
  bringWords(FACES);
  service.evidence = is;
  const page = new Page({ root: dom.root as unknown as HTMLElement, transport: service, device: madeUpDevice({ shape: { width: o.width ?? 1920, height: o.height ?? 1080, fold: "flat" } }), relief: () => Promise.reject(new Error("none")), room: () => Promise.reject(new Error("none")), look: "bench" }), { desk } = page;
  closing.push(() => { desk.close(); dom.close(); });
  await page.open(); desk.change({ language: o.language ?? "en" });
  const job = (await desk.openJob("homework_check", VEGA, INPUT))!; dom.frame();
  const one = (s: string): Small | null => dom.root.querySelector(s), words = (s = ".d-shaft"): string => (one(s)?.under ?? []).flatMap((e) => e.childNodes.filter((n) => n.nodeType === 3).map((n) => (n as { nodeValue: string }).nodeValue)).join(" ").replace(/\s+/g, " ");
  const plates = (): { said: string; text: string; base: boolean }[] => dom.root.querySelectorAll(".d-lift").map((e) => ({ said: e.getAttribute("aria-label") ?? "", text: e.querySelector(".d-plate")!.textContent, base: e.closest(".d-base") !== null }));
  return { dom, service, desk, job, one, words, plates, draw: async () => { await wait(); dom.frame(); } };
}
const BOTH = ["en", "ko"] as const;

test("R95 the list alone: every test with its section as he names it, its day, right of total and wrong numbers", async () => {
  const t = await opened("list"), said = t.plates().map((p) => p.said);
  expect(said.length).toBe(5);
  expect(said.find((s) => s.startsWith("1-2 Step 1"))).toBe("1-2 Step 1, Common divisors, Thu 7 Jan, 8 of 10 right, wrong: 3, 7");
  expect(said.some((s) => s.startsWith("[DailyTest] 1-1. Prime factors, Sat 9 Jan, 16 of 20 right, wrong: 4, 9, 13, 17"))).toBe(true);
  expect(t.words(".d-head")).toContain("On the LMS since Wed 6 Jan"); expect(t.words(".d-head")).toContain("As of 14:02");
  // The newest stands on top, the oldest on the floor.
  expect(t.dom.root.querySelectorAll(".d-shelf").map((e) => e.getAttribute("aria-label"))).toEqual(["Sun 10 Jan", "Sat 9 Jan", "Thu 7 Jan"]);
  expect([t.one(".d-tag"), t.one(".d-fault"), t.one(".d-clip")]).toEqual([null, null, null]);
});
test("R95 no line of the homework bears anything of a test, and only what the homework names has the clip", async () => {
  const t = await opened("named");
  expect(t.dom.root.querySelectorAll(".hw-tab").some((e) => e.querySelector(".d-ball, .d-plate, .d-clip") !== null)).toBe(false);
  expect(t.plates().filter((p) => p.said.includes("Named in the homework")).map((p) => p.said.split(", ").slice(0, 2).join(", "))).toEqual(["1-1 Prime factors, Step 1", "1-1 Prime factors, Step 2", "1-2 Step 1, Common divisors"]);
  expect(t.dom.root.querySelectorAll(".d-clip").length).toBe(3);
});
test("R95 answers that wait for him: blue, his to mark, and right-of-total says that it is without them", async () => {
  const t = await opened("unmarked"), p = t.plates().find((x) => x.said.includes("wrong: 2"))!;
  expect(p.text).toContain("3/4"); expect(p.text).toContain("of the marked"); expect(p.said).toContain("yours to mark: 4");
  expect(t.dom.root.querySelectorAll(".d-shaft .t-bad").map((e) => e.textContent)).toEqual(["2"]);
  expect(t.dom.root.querySelectorAll(".d-shaft .t-written").map((e) => e.textContent).sort()).toEqual(["1", "2", "3", "4"]);
  // Nothing of it is marked: no result is made up.
  expect(t.plates().find((x) => x.said.includes("yours to mark: 1, 2, 3"))!.text).not.toMatch(/\d\/\d/);
});
test("R95 wrong ones without a number are counted and said to have none", async () => {
  const t = await opened("unlisted");
  expect(t.words()).toContain("+2"); expect(t.words()).toContain("+3"); expect(t.words()).toContain("no number given");
  expect(t.plates().map((p) => p.text).join(" ")).toContain("7/10");
});
for (const language of BOTH) test(`R95 a unit with nothing since: not on the LMS as of then, the last day before, and never "not done" (${language})`, async () => {
  for (const is of Object.keys(EVIDENCE) as EvidenceState[]) { const t = await opened(is, { language }); expect([is, NOT_DONE.exec(t.words())?.[0]]).toEqual([is, undefined]); expect(t.dom.root.querySelectorAll(".d-lift").some((e) => NOT_DONE.test(e.getAttribute("aria-label") ?? ""))).toBe(false); closeAll(); }
  const t = await opened("absent", { language }), tag = t.words(".d-tag");
  expect(tag).toContain(language === "en" ? "not on the LMS as of 14:02" : "14:02 기준 LMS에 없음");
  expect(tag).toContain(language === "en" ? "last before: Mon 4 Jan" : "그 전 마지막: 1월 4일");
  expect(t.words()).toContain(language === "en" ? "Work on paper may not show here." : "종이에 푼 것은 안 나올 수 있습니다.");
  // Also where the LMS has others: the units that it lacks may have been done on paper.
  expect((await opened("failed", { language })).words(".d-tag")).toContain(language === "en" ? "Work on paper may not show here." : "종이에 푼 것은 안 나올 수 있습니다.");
});
test("R95 two sections of one number are told apart by the title of their unit, on the plate and on the slip", async () => {
  const t = await opened("many"), of = (n: string): string[] => t.plates().filter((p) => p.text.includes(n)).map((p) => p.text);
  expect(of("Linear equations").length).toBeGreaterThan(0);
  // Every plate of 1-1 says which one it is; that of 1-2 stands alone and needs no title.
  expect(of("1-1").every((x) => /Prime factors|Linear equations/.test(x))).toBe(true);
  expect((await opened("not_whole")).words(".d-tag")).toContain("Linear equations");
});
test("R95 the same unit in two books in use is told apart by the book", async () => {
  const t = await opened("list"), real = t.desk.pupils.bind(t.desk), one = real().find((p) => p.key === VEGA)!.units.find((u) => u.no === "1.1" && u.title === "Prime factors")!;
  t.desk.pupils = () => real().map((p) => (p.key === VEGA ? { ...p, units: [...p.units, { ...one, key: "ZZ02|11", book: "Second book", sections: [] }] } : p)); t.desk.touch(); await t.draw();
  expect(t.plates().find((p) => p.said.startsWith("1-1"))!.said).toStartWith("1-1 Orrery 1-1, Prime factors, Step 1, "); expect(t.plates().find((p) => p.said.startsWith("1-2 Step 1"))!.said).not.toContain(one.book);
});
test("R95 a test of the lesson day lies below the floor and is nothing since", async () => {
  const t = await opened("that_day");
  expect(t.plates().map((p) => p.base)).toEqual([true]);
  expect(t.words(".d-tag")).toContain("not on the LMS as of 14:02"); expect(t.words(".d-tag")).toContain("one on the lesson day");
  expect(t.words()).toContain("No record since then"); expect(t.words(".d-base")).toContain("on the lesson day");
});
test("R95 the first try is named where a section comes twice; a later one says so, and so does what nobody knows", async () => {
  const t = await opened("twice"), [newer, older] = t.plates();
  expect(older!.said).toContain("first try"); expect(older!.said).not.toContain("not known"); expect(newer!.said).toContain("later try"); expect(newer!.said).not.toContain("not known");
  closeAll();
  expect((await opened("no_day")).plates()[0]!.said).toContain("first try not known");
});
test("R95 a test without a day is only seen on that day, never worked on it", async () => {
  const t = await opened("no_day"), p = t.plates()[0]!;
  expect(p.said).toContain("day not known"); expect(p.said).toContain("seen 8 Jan");
});
test("R95 nothing there, never read, a failed reading and a list that did not come are four different things", async () => {
  const say: Record<string, string> = {};
  for (const is of ["nothing", "never", "failed_and_nothing", "list_failed", "not_whole"] as const) { const t = await opened(is); say[is] = t.words(); closeAll(); }
  expect(new Set(Object.values(say)).size).toBe(5);
  expect(say["nothing"]).toContain("No record since then, as of 14:02");
  for (const is of ["never", "list_failed", "not_whole"]) expect([is, /No record|not on the LMS/.test(say[is]!)]).toEqual([is, false]);
  expect(say["never"]).toContain("never read"); expect(say["never"]).not.toContain("As of");
  expect(say["failed_and_nothing"]).toContain("The newer reading failed."); expect(say["failed_and_nothing"]).toContain("No record since then, as of Sat 9 Jan 14:02");
  expect(say["list_failed"]).toContain("could not be fetched"); expect(say["not_whole"]).toContain("more than is shown"); expect(say["not_whole"]).toContain("not among what is shown");
});
test("R95 a test that the homework itself names has the clip, though it lies in no unit", async () => {
  const t = await opened("named_test");
  expect(t.dom.root.querySelectorAll(".d-clip").length).toBe(1); expect(t.plates().filter((p) => p.said.includes("Named in the homework")).map((p) => p.said).join()).toContain("Prime factors");
});
test("R95 more than may stand beside a draft: the newest are there, it says that there is more, and the check is open", async () => {
  const t = await opened("too_long");
  expect(t.plates().length).toBeGreaterThan(0); expect(t.words()).toContain("more than is shown"); expect(t.job.answer?.code).toBeUndefined(); expect(t.one(".hw-tab")).not.toBeNull();
});
test("R95 a copy says so", async () => { const t = await opened("copy"); expect(t.words(".d-head")).toContain("a copy, up to 10 minutes older"); });
test("R95 more than fits: none is dropped, one key turns to the earlier ones and back", async () => {
  for (const height of [1080, 800]) {
    const t = await opened("many", { width: height === 800 ? 1280 : 1920, height }), all = new Set<string>(), keys = (): void => { for (const e of t.dom.root.querySelectorAll(".d-plate")) all.add(e.parentElement!.getAttribute("aria-label")!); };
    keys(); const first = all.size;
    for (let i = 0; i < 9 && !t.dom.key("days:turn")!.textContent.includes("newest"); i++) { t.dom.key("days:turn")!.click(); await t.draw(); keys(); }
    expect(first).toBeLessThan(20); expect(all.size).toBe(EVIDENCE.many.made.length);
    t.dom.key("days:turn")!.click(); await t.draw();
    expect(t.dom.root.querySelectorAll(".d-lift").length).toBe(first);
    closeAll();
  }
});
test("R95 a low window with nothing since: the check is drawn all the same", async () => {
  for (const is of ["absent", "nothing", "failed_and_nothing"] as const) { const t = await opened(is, { width: 1280, height: 300 }); expect([is, t.one(".hw-tab") !== null, t.one(".d-head") !== null, t.plates().length]).toEqual([is, true, true, 0]); closeAll(); }
});
test("R95 no grade, no percent and no key of a verdict stands in it", async () => {
  for (const is of ["list", "named", "all_wrong"] as const) { const t = await opened(is); expect(t.words()).not.toContain("%"); expect(t.one(".d-shaft")!.querySelectorAll("[data-press]")).toEqual([]); closeAll(); }
});
test("R95 a reading ends while the check is open: the time is new also with nothing new, once for each reading, and what he typed and tore stays", async () => {
  const t = await opened("list"), real = t.service.job.bind(t.service); let asked = 0;
  t.service.job = (...a) => { asked++; return real(...a); };
  t.dom.key("tab:1")!.click(); await until(() => t.job.ready); await t.draw();
  t.dom.key("hw:excuse")!.click(); await t.draw();
  const field = t.dom.root.querySelectorAll("[data-field]")[0]!; field.focus();
  (field as unknown as { value: string }).value = "half a wo"; t.job.typed.set("excuse_text", "half a wo"); t.desk.touch(); await t.draw();
  const edits = JSON.stringify(t.job.edits), before = asked, plates = t.plates().map((p) => p.said);
  await t.service.read(VEGA); await until(() => asked > before); await until(() => t.job.ready); await t.draw();
  expect(t.words(".d-head")).toContain("As of 18:45"); expect(t.plates().map((p) => p.said)).toEqual(plates);
  expect(t.dom.active).toBe(field); expect((field as unknown as { value: string }).value).toBe("half a wo");
  expect(JSON.stringify(t.job.edits)).toBe(edits); expect(t.job.typed.get("excuse_text")).toBe("half a wo");
  // The same reading told once more is no new one, nor is that of another pupil.
  const now = asked; t.service.jobs.tellBeside(); await wait(20); await t.service.read("p-invented-2"); await wait(20);
  expect(asked).toBe(now);
});
test("R95 a reading that fails while the check is open is said, and the older time stays", async () => {
  const t = await opened("list");
  t.service.jobs.beside.results = [{ student: VEGA, at: "2027-01-11T05:02:00Z", code: "owner_account_busy" }]; t.service.jobs.tellBeside();
  await until(() => { t.dom.frame(); return t.words().includes("The newer reading failed"); });
  expect(t.words()).toContain("As of 14:02"); expect(t.words()).toContain("The LMS account is in use.");
});
test("R95 on a narrow page it lies on the paper under his lines, whole and without a turn", async () => {
  const t = await opened("many", { width: 820, height: 1180 });
  expect(t.one(".r-near-beside")).toBeNull(); expect(t.one(".k-sheet")!.querySelector(".d-shaft")).not.toBeNull();
  expect(t.plates().length).toBe(EVIDENCE.many.made.length); expect(t.dom.key("days:turn")).toBeNull();
  // Nothing in a sheet has a body in the room, so it can scroll.
  expect(t.one(".d-shaft")!.under.filter((e) => e.getAttribute("data-b") !== null)).toEqual([]);
});

/** R97 on the page: what was read of the pre-study films, at the line that asked for one and on the shelf of its day. */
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
const closeAll = (): void => { while (closing.length) closing.pop()!(); };
afterEach(closeAll);

const VEGA = "p-invented-1", FILMS = (Object.keys(EVIDENCE) as EvidenceState[]).filter((k) => k.startsWith("film"));
/** Words that would say that there is no film, or judge the pupil. */
const VERDICT = /no film uploaded|not uploaded|did not|didn't|not done|missing|안 올|올리지 않|미제출|영상 없|안 했|안 해|못 했|미숙제/i;
async function opened(is: EvidenceState, o: { language?: "en" | "ko"; width?: number; height?: number } = {}) {
  const dom = new SmallPage(), service = new InventedClass(inventedBoard(), exampleOf, () => "2027-01-11T09:45:00Z", [homeworkCheck]);
  bringWords(FACES);
  service.evidence = is;
  const page = new Page({ root: dom.root as unknown as HTMLElement, transport: service, device: madeUpDevice({ shape: { width: o.width ?? 1280, height: o.height ?? 800, fold: "flat" } }), relief: () => Promise.reject(new Error("none")), room: () => Promise.reject(new Error("none")), look: "bench" }), { desk } = page;
  closing.push(() => { desk.close(); dom.close(); });
  await page.open(); desk.change({ language: o.language ?? "ko" });
  const job = (await desk.openJob("homework_check", VEGA, { student: VEGA, homework: "h-invented-2", day: "2027-01-11" }))!; dom.frame();
  const text = (e: Small | null): string => (e?.under ?? []).flatMap((x) => x.childNodes.filter((n) => n.nodeType === 3).map((n) => (n as { nodeValue: string }).nodeValue)).join(" ").replace(/\s+/g, " ").trim();
  const reels = (): Small[] => dom.root.querySelectorAll(".d-reel"), films = (): { said: string; base: boolean }[] => dom.root.querySelectorAll(".d-film").map((e) => ({ said: e.parentElement!.getAttribute("aria-label") ?? "", base: e.closest(".d-base") !== null }));
  return { dom, service, desk, job, reels, films, text, says: () => text(reels()[0] ?? null), shaft: () => text(dom.root.querySelector(".d-shaft")), draw: async () => { await wait(); dom.frame(); } };
}

test("R97 a film since the homework: its day and name at the line that asked, and on the shelf of its day", async () => {
  const t = await opened("film");
  expect(t.says()).toBe("1월 10일(일) 영상 올림 2-1 Linear equations");
  expect(t.reels().map((e) => e.closest("li")!.querySelector(".hw-tab-text")!.textContent)).toEqual(["Linear equations 예습 및 예습영상 업로드"]);
  expect(t.films()).toEqual([{ said: "예습영상, 2-1 Linear equations, 1월 10일(일)", base: false }]);
  expect(t.dom.root.querySelectorAll(".d-shelf").find((e) => e.querySelector(".d-film") !== null)!.getAttribute("aria-label")).toBe("1월 10일(일)");
});
test("R97 the mark of the LMS is said where it is there, and its absence is not said", async () => {
  const t = await opened("film_marked");
  expect(t.says()).toContain("확인 표시됨"); expect(t.films()[0]!.said).toContain("확인 표시됨"); closeAll();
  const u = await opened("film"); expect(`${u.says()} ${u.shaft()}`).not.toContain("확인 표시");
});
test("R97 a film of the day of the homework: only the day is known, and it lies below the floor", async () => {
  const t = await opened("film_that_day");
  expect(t.says()).toBe("숙제 낸 날(1월 6일) 영상 있음 2-1 Linear equations 숙제 전 것일 수 있음"); expect(t.says()).not.toContain("올림");
  expect(t.films().map((f) => f.base)).toEqual([true]); expect(t.films()[0]!.said).toContain("숙제 전 것일 수 있음");
  // It is nothing that he worked.
  expect(t.shaft()).toContain("수업 날 것"); expect(t.shaft()).not.toContain("수업 날 푼 것");
});
test("R97 read and none since: said with the time of the reading, and work is told apart from films", async () => {
  expect((await opened("film_none")).says()).toBe("숙제 낸 뒤 영상은 안 보임 14:02 기준"); closeAll();
  const t = await opened("film_nothing_at_all"); expect(t.shaft()).toContain("그 뒤 푼 기록 없음"); expect(t.shaft()).not.toContain("그 뒤 기록 없음"); closeAll();
  expect((await opened("film_copy_none")).says()).toBe("숙제 낸 뒤 영상은 안 보임 14:02 기준 · 사본, 최대 10분 전");
});
test("R97 an entry of which the day cannot be read is told by its number, with a film and without", async () => {
  expect((await opened("film_unreadable")).says()).toBe("날짜를 못 읽은 영상 2개 그 밖에는 안 보임 · 14:02 기준"); closeAll();
  const t = await opened("film_and_unreadable"); expect(t.says()).toContain("2-1 Linear equations"); expect(t.says()).toContain("날짜를 못 읽은 영상 2개");
});
test("R97 never read, not read since the homework, a failed reading, no known day and a cut list are each their own, and none reads as no film", async () => {
  const say: Partial<Record<EvidenceState, string>> = {};
  for (const is of ["film_none", "film_never", "film_before", "film_same_day", "film_cut", "film_failed_none", "film_failed_ever", "film_no_given"] as const) { say[is] = (await opened(is)).says(); closeAll(); }
  expect(say).toEqual({
    film_none: "숙제 낸 뒤 영상은 안 보임 14:02 기준",
    film_never: "영상은 아직 안 읽음 올렸는지 알 수 없음",
    film_before: "숙제 낸 뒤로 영상을 안 읽음 올렸는지 알 수 없음 · 마지막 1월 4일(월) 14:02",
    film_same_day: "숙제 낸 뒤로 영상을 안 읽음 올렸는지 알 수 없음 · 마지막 1월 6일(수) 14:02",
    film_cut: "여기에 못 보이는 영상이 있음 14:02 기준",
    film_failed_none: "영상을 새로 읽지 못함 1월 9일(토) 14:02까지는 안 보임",
    film_failed_ever: "영상 목록을 읽지 못함 올렸는지 알 수 없음",
    film_no_given: "어느 영상인지 가릴 수 없음 숙제 낸 날 모름",
  });
});
test("R97 an older reading, a copy and a cut list with films in them say so", async () => {
  const t = await opened("film_failed");
  expect(t.says()).toContain("1월 9일(토) 14:02 뒤로 못 읽음"); expect(t.shaft()).toContain("영상은 1월 9일(토) 14:02 기준"); expect(t.shaft()).toContain("영상을 새로 읽지 못함"); closeAll();
  const c = await opened("film_copy"); expect(c.shaft()).toContain("사본, 최대 10분 전"); expect(c.says()).toContain("사본, 최대 10분 전"); closeAll();
  const m = await opened("film_more"); expect(m.says()).toContain("영상 더 있음"); expect(m.text(m.dom.root.querySelector(".d-head"))).toContain("영상 더 있음");
  // Cut to nothing: there are films, and that is said.
  const real = m.job.beside; Object.defineProperty(m.job, "beside", { get: () => { const e = real!["evidence"] as { films: object }; return { ...real, evidence: { ...e, films: { ...e.films, list: [] } } }; } });
  m.desk.touch(); await m.draw(); expect(m.says()).toBe("여기에 못 보이는 영상이 있음 14:02 기준");
});
test("R97 two lines that ask say the same, so that no film is given to one of them; a name of another section stands as it is", async () => {
  const t = await opened("film_many", { width: 1920, height: 1080 }), all = t.reels();
  expect(all.length).toBe(2); expect(t.text(all[0]!)).toBe(t.text(all[1]!)); expect(t.says()).toContain("외 2개"); expect(t.films().length).toBe(3); closeAll();
  const o = await opened("film_other"); expect(o.says()).toContain("1-2 Common divisors"); expect(o.dom.root.querySelectorAll(".d-clip").length).toBe(0);
});
test("R97 a unit of which only a preview or a film was asked is not called absent from the LMS", async () => {
  const t = await opened("film"); expect(t.dom.root.querySelector(".d-tag")).toBeNull(); expect(t.shaft()).not.toContain("LMS에 없음");
});
test("R97 a homework that asked for no film says nothing of films", async () => {
  for (const is of ["list", "nothing", "never"] as const) { const t = await opened(is); expect([is, t.reels().length, t.films().length, /영상/.test(t.shaft())]).toEqual([is, 0, 0, false]); closeAll(); }
});
test("R97 a state without a film is in sight without scrolling: beside the shelves on the PC, at the head of the paper on the phone", async () => {
  for (const [is, says] of [["film_none", "숙제 낸 뒤 영상은 안 보임"], ["film_never", "영상은 아직 안 읽음"], ["film_failed_ever", "영상 목록을 읽지 못함"], ["film_no_given", "어느 영상인지 가릴 수 없음"], ["film_unreadable", "날짜를 못 읽은 영상 2개"], ["film_same_day", "숙제 낸 뒤로 영상을 안 읽음"], ["film_cut", "여기에 못 보이는 영상이 있음"]] as const) {
    const pc = await opened(is); expect([is, pc.text(pc.dom.root.querySelector(".d-head")).replaceAll("\u00a0", " ").includes(says), pc.dom.root.querySelector(".d-brief")]).toEqual([is, true, null]); closeAll();
    const phone = await opened(is, { width: 360, height: 780 }); expect([is, phone.dom.root.querySelector(".hw-facts .d-brief")?.textContent]).toEqual([is, says]); closeAll();
  }
  // Where one of the first two lines asks, its own piece is in sight.
  expect((await opened("film_many", { width: 360, height: 780 })).dom.root.querySelector(".d-brief")).toBeNull();
});
for (const language of ["en", "ko"] as const) test(`R97 no state judges, ticks a line or proposes a grade, on the PC and the phone (${language})`, async () => {
  for (const is of FILMS) for (const [width, height] of [[1280, 800], [360, 780]] as const) {
    const t = await opened(is, { language, width, height }), all = `${t.reels().map((e) => `${t.text(e)} ${e.getAttribute("aria-label")}`).join(" ")} ${t.shaft()} ${t.films().map((f) => f.said).join(" ")}`;
    expect([is, VERDICT.exec(all)?.[0]]).toEqual([is, undefined]);
    expect([is, t.reels().length > 0, t.reels().some((e) => e.querySelector("[data-press]") !== null || e.closest("[data-press]") !== null)]).toEqual([is, true, false]);
    expect([is, t.dom.root.querySelectorAll(".hw-tab.torn, .hw-stamp.stands").length, JSON.stringify(t.job.edits)]).toEqual([is, 0, "{}"]);
    closeAll();
  }
});
test("R97 a reading brings a film while the check is open: it is said, and the line that he tore stays torn", async () => {
  const t = await opened("film_never");
  t.dom.key("tab:1")!.click(); await until(() => t.job.ready); await t.draw();
  const edits = JSON.stringify(t.job.edits);
  t.service.evidence = "film"; await t.service.read(VEGA); await until(() => { t.dom.frame(); return t.says().includes("영상 올림"); });
  expect(JSON.stringify(t.job.edits)).toBe(edits); expect(t.dom.root.querySelectorAll(".hw-tab.torn").length).toBe(1);
});

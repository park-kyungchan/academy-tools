/**
 * The page of a day without a lesson: today, large, and the road from it to the next lesson. The ball of the bench lies at today, the red peg
 * stands at the next lesson, and there lie the plates of the pupils who come then. What needs no class lies beside it.
 */
import { bedCss } from "../colour.ts";
import type { Desk } from "../desk.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import { waitingFor, type Face } from "../frame.ts";
import type { Layout } from "../layout.ts";
import { dayReason } from "../../contract/vocabulary.ts";
import { classDaysView } from "./class-days.ts";
import { addDays } from "../../contract/rules.ts";

/** A longer road would have no room for its days: then it says how many. */
const ROAD = 8;
const said = (desk: Desk, day: string, o: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat(desk.settings.language === "ko" ? "ko-KR" : "en-US", { ...o, timeZone: "UTC" }).format(Date.parse(day));
const weekday = (desk: Desk, day: string): string => said(desk, day, { weekday: "long" }), date = (desk: Desk, day: string): string => said(desk, day, { month: "long", day: "numeric" });
const daysUntil = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export function opening(desk: Desk, l: Layout, colour: (pupil: string) => string): Node0 {
  const w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill), today = desk.board!.day, next = desk.nextLesson(), why = desk.closedToday(), far = next ? daysUntil(today, next.day) : 0;
  return h("div", { key: "opening", class: desk.hidden ? "opening hidden" : "opening" },
    h("section", { key: "today", class: "od-today" }, h("h1", null, weekday(desk, today)), h("p", { class: "od-date" }, date(desk, today)), h("p", { class: "od-none" }, w("no_lesson_today"))),
    // The sign on the door: that it is closed, and why.
    why !== null && h("p", { key: "sign", class: "od-sign" }, h("b", null, w("closed")), dayReason(why) !== "" && h("span", null, dayReason(why))),
    next && road(desk, today, next.day, far),
    next ? h("section", { key: "next", class: "od-next" }, h("h2", null, h("small", null, w("next_lesson")), h("strong", null, `${weekday(desk, next.day)}, ${date(desk, next.day)}`), h("em", null, far === 1 ? w("tomorrow") : w("in_days_n", { n: far }))),
      ([1, 2] as const).map((n) => { const here = next.pupils.filter((p) => p.part === n), board = desk.pupilsIn(n); return here.length > 0 && h("div", { key: `part${n}`, class: "od-part" }, h("h3", null, w("part_n", { n })), h("div", { class: "od-pupils" }, here.map((p) => {
        const open = board.find((x) => x.key === p.student)?.count ?? 0;
        return h("button", { key: p.student, type: "button", class: "od-pupil", css: bedCss(colour(p.student)), "data-press": `pupil:${p.student}`, press: () => desk.visit(p.student) }, h("strong", null, p.name), open > 0 && h("span", null, w("open_n", { n: open })));
      }))); }))
      : h("p", { key: "none", class: "od-next od-far", role: "status" }, w(desk.board!.next?.length ? "none_ahead" : "next_unknown")),
    wall(desk, today), cards(desk, today), classDaysView(desk));
}

/** One stop for each day. A closed one is crossed by a bar and says why. */
function road(desk: Desk, today: string, until: string, far: number): Node0 {
  const days = Array.from({ length: far + 1 }, (_, i) => addDays(today, i)), long = days.length > ROAD, short = (d: string): string => said(desk, d, { weekday: "short" });
  const shut = days.slice(1, -1).flatMap((d) => { const label = desk.closedOn(d); return label === null ? [] : [{ d, label }]; });
  return h("section", { key: "road", class: "od-road" },
    h("ol", { css: { "--stops": long ? 3 : days.length } }, (long ? [today, "", until] : days).map((d) => h("li", { key: d || "between", class: d === today ? "is-today" : d === until ? "is-next" : d && desk.closedOn(d) !== null ? "is-shut" : "" }, h("i", { "aria-hidden": "true" }), h("span", null, d === today ? desk.word("today") : d ? short(d) : desk.word("days_n", { n: days.length - 2 }))))),
    shut.length > 0 && h("p", null, shut.map((x) => `${date(desk, x.d)} ${desk.word("closed")}${dayReason(x.label) ? `: ${dayReason(x.label)}` : ""}`).join(" · ")));
}

/** The tools that belong to no pupil. The week report is there only while a week waits for it; every other tool of the class comes by itself. */
function wall(desk: Desk, day: string): Child {
  const week = (desk.board?.unfinished ?? []).filter((u) => u.what === "week" && !desk.isLeft("week", u.object)).sort((a, b) => (a.day < b.day ? -1 : 1))[0];
  const tool = (f: Face, input: object, n: number, note: string): Node0 => h("button", { key: f.kind, type: "button", class: n > 0 ? "machine waits" : "machine", "data-press": `open:${f.kind}`, press: () => void desk.openJob(f.kind, desk.classSubject, input) },
    f.sign && h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d: f.sign })), h("span", null, desk.word(f.kind), note && h("small", null, note)), n > 0 && !note && h("b", { "aria-hidden": "true" }, n));
  return h("section", { key: "wall", class: "od-wall" }, h("h2", null, desk.word("without_class")), h("div", { class: "machines" },
    desk.faces.filter((f) => f.of === "class").map((f) => {
      if (f.kind === "cism") return week && tool(f, { teacher: week.object.split("|")[0]!, week: week.day }, 1, `${date(desk, week.day)} – ${date(desk, addDays(week.day, 6))}`);
      const rows = waitingFor(desk, f, null);
      return tool(f, f.input(null, rows[0], day) as object, f.kind === "week_list" ? desk.board?.decisions_due ?? 0 : rows.length, "");
    }),
    desk.hasClassTools && h("button", { key: "class", type: "button", class: "machine", "data-press": "class", press: () => desk.show({ is: "class" }) }, h("span", null, desk.word("the_class")))));
}
/** Everybody by name, whenever they come. */
function cards(desk: Desk, day: string): Child {
  const all = [...new Map((desk.board?.next ?? []).map((p) => [p.student, p.name])).entries()].sort((a, b) => (a[1] < b[1] ? -1 : 1));
  return all.length > 0 && desk.faces.some((f) => f.kind === "pupil_card") && h("section", { key: "cards", class: "od-cards" }, h("h2", null, desk.word("pupil_card")), h("div", null, all.map(([key, name]) => h("button", { key, type: "button", "data-press": `card:${key}`, press: () => void desk.openJob("pupil_card", key, { student: key, day }) }, name))));
}

/** No board yet. After ten seconds, or as soon as it is known, it says what is missing, and he can ask again. */
export function waitsForBoard(desk: Desk): Node0 {
  const why = desk.away() || desk.missing();
  return h("section", { key: "wait", class: "getting", role: "status" }, h("p", null, why || desk.word("getting_board")), why && h("button", { type: "button", class: "yellow key", "data-press": "board-again", press: () => void desk.again() }, h("span", { class: "face" }, desk.word("try_again"))));
}

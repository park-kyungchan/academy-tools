/** The calendar of the class: five weeks on one sheet. A day, or a first and a last one, then what is on it; below, the sentence that parents will read. */
import { choose, classDays, KINDS, reasons, setDays, toldToParents, tooLong, toSet, type ClassDay } from "../class-days.ts";
import type { Desk } from "../desk.ts";
import { h, type Node0 } from "../dom.ts";

const said = (desk: Desk, day: string, o: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat(desk.settings.language === "ko" ? "ko-KR" : "en-US", { ...o, timeZone: "UTC" }).format(Date.parse(day));
const full = (desk: Desk, day: string): string => said(desk, day, { weekday: "short", month: "long", day: "numeric" });
const nameOf = (kind: string): string => (kind === "exam" ? "month_exam" : kind);
/** So many days with a lesson are named with their pupils; more are counted. */
const NAMED = 3;

export function classDaysView(desk: Desk): Node0 {
  const all = classDays(desk), w = (x: string, fill?: Record<string, string | number>): string => desk.word(x, fill);
  const cell = (d: ClassDay): Node0 => h("button", { key: d.day, type: "button", class: ["cd-day", d.kind && `is-${d.kind}`, d.today && "is-today", d.chosen && "is-chosen", d.how && `is-${d.how}`].filter(Boolean).join(" "), "data-press": `day:${d.day}`, "aria-pressed": String(d.chosen), "aria-disabled": d.past ? "true" : undefined,
    "aria-label": [full(desk, d.day), d.today && w("today"), d.kind && [w(nameOf(d.kind)), d.reason].filter(Boolean).join(" "), d.comes.length > 0 && w("days_come_n", { n: d.comes.length }), d.own.join(", "), d.how === "refused" && w("not_done_now"), d.how === "waiting" && w("days_waiting")].filter(Boolean).join(", "), press: () => choose(desk, d.day) },
    h("b", null, d.day.endsWith("-01") || d === all[0] ? said(desk, d.day, { month: "numeric", day: "numeric" }).replace(/\.? ?$/, "").replace(". ", "/") : String(Number(d.day.slice(8)))),
    !d.past && d.comes.length > 0 && h("i", { "aria-hidden": "true" }), d.own.length > 0 && h("u", { "aria-hidden": "true" }),
    d.how === "refused" ? h("span", null, "!") : d.kind && h("span", null, d.reason || w(nameOf(d.kind))));
  return h("section", { key: "class-days", class: "cd" }, h("h2", null, w("class_days")), h("div", { class: "cd-in" },
    h("div", { class: "cd-sheet" }, h("div", { class: "cd-heads", "aria-hidden": "true" }, all.slice(0, 7).map((d) => h("span", { key: d.day }, said(desk, d.day, { weekday: "short" })))), h("div", { class: "cd-grid" }, all.map(cell))),
    form(desk, all)));
}
function form(desk: Desk, all: readonly ClassDay[]): Node0 {
  const w = (x: string, fill?: Record<string, string | number>): string => desk.word(x, fill), { from, to, kind, reason } = desk.plan, days = all.filter((d) => d.chosen);
  if (days.length === 0) return h("div", { key: "cd-do", class: "cd-do" }, h("p", { class: "cd-hint" }, w("days_choose")));
  const taught = days.filter((d) => !d.past && d.comes.length > 0), own = days.filter((d) => d.own.length > 0), no = days.filter((d) => d.how === "refused"), set = toSet(desk), told = toldToParents(desk), keys = reasons(desk), long = tooLong(desk), off = set.length === 0;
  return h("div", { key: "cd-do", class: "cd-do" },
    h("h3", null, from === to ? full(desk, from) : `${full(desk, from)} – ${full(desk, to)}`),
    taught.length > 0 && h("p", { key: "taught", class: "cd-taught" }, h("b", null, w("days_lessons")), taught.length <= NAMED ? taught.map((d) => h("span", { key: d.day }, `${from === to ? "" : `${full(desk, d.day)}: `}${desk.hidden ? w("days_come_n", { n: d.comes.length }) : d.comes.join(", ")}`)) : h("span", null, taught.map((d) => `${full(desk, d.day)} (${d.comes.length})`).join(", "))),
    own.length > 0 && !desk.hidden && h("p", { key: "own" }, own.map((d) => h("span", { key: d.day }, d.own.join(", ")))),
    h("div", { key: "kinds", class: "cd-kinds", role: "group", "aria-label": w("days_what") }, KINDS.map((k) => h("button", { key: k, type: "button", class: `cd-kind is-${k}`, "data-press": `day-kind:${k}`, "aria-pressed": String(kind === k), press: () => desk.plans({ kind: k, ...(kind === k ? {} : { reason: "" }) }) }, w(nameOf(k))))),
    kind !== "" && kind !== "as_usual" && h("div", { key: "why", class: "cd-why" },
      keys.length > 0 && h("div", { class: "cd-reasons" }, keys.map((r) => h("button", { key: r, type: "button", lang: "ko", "data-press": `day-reason:${r}`, "aria-pressed": String(reason.trim() === r), press: () => desk.plans({ reason: reason.trim() === r ? "" : r }) }, r))),
      h("label", null, h("span", null, w("days_reason")), h("input", { type: "text", lang: "ko", "data-field": "day-reason", autocomplete: "off", value: reason, input: (x) => desk.plans({ reason: x }) })), long && h("p", { class: "cd-no", role: "alert" }, w("text_too_long"))),
    kind !== "" && !long && h("div", { key: "told", class: told.length ? "cd-told" : "cd-told none", role: "status" }, h("small", null, w(told.length ? "days_told" : "days_not_told")), told.map((t) => h("p", { key: t, lang: "ko" }, t))),
    no.length > 0 && h("div", { key: "no", class: "cd-no", role: "alert" }, h("b", null, w("not_done_now")), no.map((d) => h("span", { key: d.day }, `${full(desk, d.day)}: ${d.code ? w(d.code) : ""}`))),
    kind !== "" && h("button", { key: "set", type: "button", class: "yellow key cd-set", "data-press": "days-set", "aria-disabled": off ? "true" : undefined, press: () => { if (!off) setDays(desk); } }, h("span", { class: "face" }, days.some((d) => d.how === "waiting") ? w("days_waiting") : off && !long && no.length === 0 ? w("days_stand") : w(set.length === 1 ? "days_set_one" : "days_set_n", { n: set.length || days.length }))));
}

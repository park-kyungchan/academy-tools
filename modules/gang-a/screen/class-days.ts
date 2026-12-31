/** The days of the whole class: what stands in the calendar of the coming weeks, what he is about to set, and what parents will read of it. */
import { BYTES, bytesIn } from "../contract/bounds.ts";
import { calendarNoticesOf } from "../contract/job/kinds/daily-record.ts";
import type { Board } from "../contract/messages/api.ts";
import { addDays } from "../contract/rules.ts";
import { DAY_LABELS, dayReason, WEEKDAYS } from "../contract/vocabulary.ts";
import type { Desk, Said } from "./desk.ts";

export const SHOWN = 35, KINDS = ["closed", "exam", "extra_lesson", "as_usual"] as const;
type Kind = (typeof KINDS)[number];
type Row = Board["days"][number];
/** In the notices of the record a day is told from two weeks before (`calendarNoticesOf`). */
const TOLD_BEFORE = 14;
/** Holidays that have the same date each year: new year, independence movement, children, memorial, liberation, foundation, Hangeul, Christmas. */
const HOLIDAYS: Readonly<Record<string, string>> = { "01-01": "신정", "03-01": "삼일절", "05-05": "어린이날", "06-06": "현충일", "08-15": "광복절", "10-03": "개천절", "10-09": "한글날", "12-25": "성탄절" };
const weekday = (day: string): (typeof WEEKDAYS)[number] => WEEKDAYS[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]!;
const today = (desk: Desk): string => desk.board?.day ?? "";

export interface ClassDay { day: string; past: boolean; today: boolean; chosen: boolean; kind: string; /** His reason, or "". */ reason: string; /** Who comes as it stands now. */ comes: string[]; own: string[]; how: "" | "waiting" | "refused"; code: string }

const lastSaid = (desk: Desk, day: string): Said | undefined => [...desk.said.values()].findLast((s) => s.press.do === "set_day" && s.press.student === undefined && s.press.day === day);
const objectOf = (day: string): string => `calendar_day:${day}|all`;
/** What stands on a day: his own press as soon as he made it, until the calendar brings something newer. */
function standing(desk: Desk, day: string): { kind: string; label: string } | null {
  const row = desk.board?.days.find((d) => d.day === day && d.student === ""), said = lastSaid(desk, day), p = said?.press;
  if (said && p?.do === "set_day" && said.how !== "refused" && said.how !== "question" && (said.how !== "kept" || (row?.revision ?? "") === ((p.saw as Record<string, string>)[objectOf(day)] ?? ""))) return { kind: p.kind, label: p.label };
  return row ?? null;
}
/** Everybody who has a lesson on this day by the class, the calendar and what is set for one alone. */
function comes(desk: Desk, day: string): string[] {
  const all = standing(desk, day)?.kind ?? "", on = weekday(day);
  return (desk.board?.next ?? []).filter((p) => {
    const own = desk.board?.days.find((d) => d.day === day && d.student === p.student)?.kind ?? "", his = p.weekdays.split(" ").includes(on);
    if (own === "closed" || p.from_on > day || (p.until_on !== "" && p.until_on < day)) return false;
    if (own === "extra_lesson" || own === "moved_lesson") return true;
    return all === "closed" ? own === "as_usual" && his : his || all === "extra_lesson" || all === "moved_lesson";
  }).map((p) => p.name);
}
export function classDays(desk: Desk): ClassDay[] {
  const now = today(desk), first = addDays(now, -WEEKDAYS.indexOf(weekday(now))), { from, to } = desk.plan;
  return Array.from({ length: SHOWN }, (_, i) => {
    const day = addDays(first, i), s = standing(desk, day), said = lastSaid(desk, day), a = said?.answer, no = said?.how === "refused" || said?.how === "question", kind = s && s.kind !== "as_usual" ? s.kind : "";
    return { day, past: day < now, today: day === now, chosen: from !== "" && day >= from && day <= to, kind, reason: kind ? dayReason(s!.label) : "", comes: comes(desk, day),
      own: (desk.board?.days ?? []).filter((d) => d.day === day && d.student !== "").map((d) => [desk.nameOf(d.student), desk.word(d.kind), dayReason(d.label)].filter(Boolean).join(" ")),
      how: no ? "refused" : said && said.how !== "kept" ? "waiting" : "", code: no && a && "code" in a ? a.code : "" };
  });
}
/** A first press takes one day, a second one all from the first to it, a third begins anew; the same day again lets go. */
export function choose(desk: Desk, day: string): void {
  const { from, to, kind } = desk.plan;
  if (day < today(desk)) return;
  if (from !== "" && from === to && day !== from) { desk.plans({ from: day < from ? day : from, to: day < from ? from : day }); return; }
  if (from === day && to === day) { desk.plans({ from: "", to: "", kind: "", reason: "" }); return; }
  const s = standing(desk, day), known = KINDS.find((k) => k === s?.kind);
  desk.plans({ from: day, to: day, kind: known && known !== "as_usual" ? known : s || from !== "" ? "" : kind, reason: known ? dayReason(s!.label) : "" });
}
/** The label that goes out: his reason, or the plain Korean word of the kind. Never a word of the page. */
const labelOf = (desk: Desk): string => (desk.plan.kind === "" ? "" : desk.plan.kind === "as_usual" ? DAY_LABELS.as_usual : desk.plan.reason.trim() || DAY_LABELS[desk.plan.kind]);
export const tooLong = (desk: Desk): boolean => desk.plan.kind !== "as_usual" && bytesIn(desk.plan.reason.trim()) > BYTES.title;
/** The chosen days that are not yet as he wants them. */
export function toSet(desk: Desk): string[] {
  const { kind } = desk.plan, label = labelOf(desk);
  if (kind === "" || tooLong(desk)) return [];
  return classDays(desk).filter((d) => d.chosen && !d.past && d.how !== "waiting").map((d) => d.day).filter((day) => { const s = standing(desk, day); return kind === "as_usual" ? s !== null && s.kind !== "as_usual" : s?.kind !== kind || s.label !== label; });
}
/** One press for each day, so that each has its own answer. */
export function setDays(desk: Desk): void {
  const kind = desk.plan.kind as Kind, label = labelOf(desk);
  for (const day of toSet(desk)) {
    const before = lastSaid(desk, day);
    if (before && (before.how === "refused" || before.how === "question")) desk.nod(before.press.tap);
    desk.say({ do: "set_day", day, kind, label, saw: { [objectOf(day)]: desk.revisionOf(objectOf(day)) } });
  }
}
/** What parents read in the memo of a record, with what stands beside the chosen days already. */
export function toldToParents(desk: Desk): string[] {
  const { from, to, kind } = desk.plan, now = today(desk);
  if (from === "" || kind === "" || tooLong(desk)) return [];
  const rows: Row[] = classDays(desk).flatMap((d) => { const s = d.chosen ? { kind, label: labelOf(desk) } : standing(desk, d.day); return s ? [{ key: `${d.day}|all`, revision: "", day: d.day, kind: s.kind as Row["kind"], label: s.label, student: "" }] : []; });
  const early = addDays(from, -TOLD_BEFORE);
  return calendarNoticesOf("", early > now ? early : now, rows).filter((n) => { const [, a = "", b = a] = /(\d{4}-\d\d-\d\d)(?:\.\.(\d{4}-\d\d-\d\d))?$/.exec(n.key) ?? []; return a <= to && b >= from; }).map((n) => n.text);
}
/** Keys, so that he rarely types: the holiday among the days, the exam of the month, then what he used before. */
export function reasons(desk: Desk): string[] {
  const { from, to, kind } = desk.plan;
  if (from === "" || kind === "" || kind === "as_usual") return [];
  const days = classDays(desk).filter((d) => d.chosen).map((d) => d.day);
  return [...new Set([
    ...(kind === "closed" ? days.flatMap((d) => HOLIDAYS[d.slice(5)] ?? []) : []), ...(kind === "exam" ? [`${Number(to.slice(5, 7))}월 ${DAY_LABELS.exam}`] : []),
    ...(desk.board?.day_reasons ?? []).filter((r) => r.kind === kind).map((r) => dayReason(r.label)).filter(Boolean), /* school holidays */ ...(kind === "closed" ? ["방학"] : []),
  ])].slice(0, 6);
}

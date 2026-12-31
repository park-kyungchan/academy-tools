/** "For next time" (R84 of jobs.md) on every pupil's bench: one line, a day, and whom it is for, which keeps it. And the slips that lie there from earlier. */
import { BYTES, bytesIn } from "../../contract/bounds.ts";
import type { Desk } from "../desk.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import { roomOf } from "../frame.ts";
import type { Pupil } from "../model.ts";
import { bar } from "./foot.ts";
import { icon } from "./plate.ts";

const addDays = (day: string, n: number): string => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
export const dayText = (desk: Desk, day: string): string => { try { return new Date(`${day}T00:00:00Z`).toLocaleDateString(desk.settings.language, { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }); } catch { return day; } };
/**
 * The day it begins with: the day his next homework is due, which is the next lesson, else a week from today; never a closed one.
 * The board does not say on which weekdays a pupil comes.
 */
export function nextLesson(desk: Desk, p: Pupil): string {
  const today = desk.board?.day ?? "", due = p.rest.filter((r) => r.part === "homework" && r.day > today).map((r) => r.day).sort()[0];
  return openDay(desk, p, due ?? addDays(today, 7), 1);
}
export function openDay(desk: Desk, p: Pupil, day: string, by: 1 | -1): string {
  const closed = (d: string): boolean => { const of = (who: string): string | undefined => desk.board?.days.find((x) => x.day === d && x.student === who)?.kind; return (of(p.key) ?? of("")) === "closed"; };
  for (let i = 0; i < 31 && closed(day); i++) day = addDays(day, by);
  return day;
}

export function remindSlip(desk: Desk, p: Pupil | null): Node0 {
  const id = p ? p.key : "class", s = desk.slipOf(p), today = desk.board?.day ?? "", w = (x: string): string => desk.word(x);
  const room = roomOf(s.text, BYTES.reminder), over = bytesIn(s.text.trim()) > BYTES.reminder || room.n > room.of, off = s.text.trim() === "" || over;
  if (!s.open) {
    return h("button", { key: "remind", type: "button", class: "bench-key", "data-press": `remind:${id}`, press: () => desk.slip(p, p ? { open: true, due: nextLesson(desk, p), until: "", editing: "" } : { open: true, due: today, until: addDays(today, 14), editing: "" }) },
      icon("M6 3h12v18l-6-4-6 4z"), h("span", null, w(p ? "remind" : "parent_notice")));
  }
  const keep = (kind: "follow_up" | "parent_notice", word: string): Node0 => h("button", { type: "button", class: "yellow key", "data-press": `remind:${kind}:${id}`, "aria-disabled": off ? "true" : undefined, press: () => { if (!off) desk.remind(p, kind); } }, h("span", { class: "face" }, w(word)));
  const minDue = p ? addDays(today, 1) : today;
  const stepDue = (delta: 1 | -1): void => {
    const next = p ? openDay(desk, p, addDays(s.due, delta), delta) : addDays(s.due, delta);
    if (next < minDue) return;
    desk.slip(p, { due: next, ...(!p && s.until && next > s.until ? { until: next } : {}) });
  };
  const stepUntil = (delta: 1 | -1): void => {
    const base = s.until || addDays(s.due, 14), next = addDays(base, delta);
    if (next < s.due) return;
    desk.slip(p, { until: next });
  };
  return h("div", { key: "remind-open", class: "slip-form", role: "group", "aria-label": w("remind") },
    h("label", null, h("b", null, w(p ? "remind" : "parent_notice")), h("textarea", { rows: 2, "data-field": "remind", value: s.text, input: (text) => desk.slip(p, { text }) })),
    h("p", { class: room.n > room.of ? "room over" : "room" }, bar(room.n, room.of), `${w("room_left")} ${room.n} / ${room.of}`, room.n > room.of && h("b", null, w("text_too_long"))),
    h("div", { class: "day-step" },
      !p && h("small", null, w("from_day")),
      h("button", { type: "button", class: "plain", "data-press": `remind:earlier:${id}`, "aria-label": w("day_earlier"), "aria-disabled": s.due <= minDue ? "true" : undefined, press: () => stepDue(-1) }, "\u2212"),
      h("output", null, dayText(desk, s.due)),
      h("button", { type: "button", class: "plain", "data-press": `remind:later:${id}`, "aria-label": w("day_later"), press: () => stepDue(1) }, "+")),
    !p && h("div", { class: "day-step" },
      h("small", null, w("until_day")),
      h("button", { type: "button", class: "plain", "data-press": `remind:until_earlier:${id}`, "aria-label": w("day_earlier"), "aria-disabled": (s.until || addDays(s.due, 14)) <= s.due ? "true" : undefined, press: () => stepUntil(-1) }, "\u2212"),
      h("output", null, dayText(desk, s.until || addDays(s.due, 14))),
      h("button", { type: "button", class: "plain", "data-press": `remind:until_later:${id}`, "aria-label": w("day_later"), press: () => stepUntil(1) }, "+")),
    h("div", { class: "slip-keys" },
      p && keep("follow_up", "follow_up"),
      keep("parent_notice", p ? "parent_notice" : "save"),
      h("button", { type: "button", class: "plain", "data-press": `remind:close:${id}`, press: () => desk.slip(p, { open: false, editing: "" }) }, w("close"))));
}
/** What lies in the book from earlier: on a pupil's bench, `follow_up` has "Done" and `parent_notice` goes with the next record; for the class, notices can be mended or ended ("Done"). */
export function slips(desk: Desk, p: Pupil | null): Child {
  const today = desk.board?.day ?? "", waiting = desk.keptSlips(p);
  const mine = p
    ? p.rest.filter((r) => r.part === "reminder" && desk.remindedAs(r.key) !== "kept").map((r) => ({ key: r.key, text: r.label, kind: r.kind, day: r.day, until: "", kept: desk.remindedAs(r.key) === "" }))
    : (desk.board?.class_notices ?? []).filter((r) => desk.remindedAs(r.key) !== "kept").map((r) => {
      const pending = waiting.find((w) => w.key === r.key);
      return pending
        ? { key: r.key, text: pending.text, kind: pending.kind, day: pending.day, until: pending.until, kept: false }
        : { key: r.key, text: r.text, kind: r.kind, day: r.due, until: r.until_on, kept: desk.remindedAs(r.key) === "" };
    });
  const added = waiting.filter((x) => !mine.some((r) => r.key === x.key)).map((x) => ({ ...x, kept: false }));
  const all = [...mine, ...added].sort((a, b) => a.day.localeCompare(b.day));
  return all.length > 0 && h("ul", { key: "slips", class: "for-next" }, all.map((x) => {
    const until = !p && x.day ? (x.until || addDays(x.day, 14)) : "";
    const span = until ? `${dayText(desk, x.day)} \u2013 ${dayText(desk, until)}` : x.day && dayText(desk, x.day);
    return h("li", { key: x.key, class: x.day && x.day <= today ? "due" : "" },
      h("p", null, x.text),
      h("small", null, [desk.word(x.kind === "parent_notice" ? "parent_notice" : "follow_up"), span, !x.kept && desk.word("not_sent_yet")].filter(Boolean).join(" \u00b7 ")),
      !p && x.kept && h("button", { type: "button", class: "plain", "data-press": `remind:edit:${x.key}`, press: () => desk.slip(null, { open: true, editing: x.key, text: x.text, due: x.day || today, until: x.until || addDays(x.day || today, 14) }) }, desk.word("mend_reminder")),
      x.kept && (!p || x.kind !== "parent_notice") && h("button", { type: "button", class: "plain", "data-press": `reminded:${x.key}`, press: () => desk.reminded(x.key) }, desk.word("done_reminder")));
  }));
}

/** One pupil: the whole way of the book, below it the unit he has opened, plate by plate, and the jobs beside it. */
import { bedCss } from "../colour.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import type { Desk } from "../desk.ts";
import { shelf } from "../frame.ts";
import type { Layout } from "../layout.ts";
import { BEFORE, beforeOf, hasBefore, sectionDays, wayOf, type Pupil, type Section, type Unit } from "../model.ts";
import { absent } from "./absent.ts";
import { tag, tagOf, way } from "./lane.ts";
import { beforePlate, itemPlate, plate, sectionPlate, wasBefore } from "./plate.ts";
import { weeksUp } from "../model.ts";
import { knows } from "../words.ts";
import { reading } from "./reading.ts";
import { dayText, remindSlip, slips } from "./remind.ts";

/** On a narrow page a section shows this many items; the others are one press further in. */
const NARROW_ITEMS = 8;

function sectionRow(desk: Desk, p: Pupil, u: Unit, s: Section, l: Layout): Node0 {
  const alone = desk.at.section === s.key, most = l.width < 700 && !alone ? NARROW_ITEMS : 60;
  const items = s.items.length > most ? [...s.items].sort((a, b) => Number(b.open) - Number(a.open) || b.days - a.days).slice(0, most - 1).sort((a, b) => a.number - b.number) : s.items;
  const more = s.items.length - items.length, under = (x: Child, was = ""): Child => h("span", { class: "under", "aria-hidden": "true" }, x, was && h("s", null, was));
  // Room above for as high as the oldest can stand, also when it lies flat now: nothing slides when it comes up again.
  const high = Math.max(s.known && (s.open || s.own) ? weeksUp(true, s.days, "open") : 0, ...items.map((i) => weeksUp(true, i.days, "open")));
  return h("div", { key: s.key, class: "step", css: { "--high": high } },
    h("div", { class: "spot wide" }, sectionPlate(desk, s, { big: true }), under(s.open ? desk.age(sectionDays(s)) : s.state ? desk.word(s.state) : "\u00a0", wasBefore(desk, s))),
    items.map((i) => h("div", { key: i.key, class: "spot" }, itemPlate(desk, i, { big: true }), under(i.state === "ungraded" ? desk.word("ungraded") : i.open ? desk.age(i.days) : desk.word(i.state), wasBefore(desk, i)))),
    more > 0 && h("div", { key: "more", class: "spot" }, plate({ id: `${s.object}+`, big: true, weeks: weeksUp(true, sectionDays(s), "open"), tone: "", class: "more", label: desk.word("more_n", { n: more }), press: () => desk.goSection(p.key, desk.at.unit === BEFORE ? BEFORE : u.key, s.key) }, h("b", null, `+${more}`)), under("\u00a0")));
}

/** What was open before he taught the pupil: one plate for all of it, and below each section with its answers, so that he can settle one alone. */
function beforeStage(desk: Desk, p: Pupil, l: Layout, inner: number): Child {
  const units = beforeOf(p), only = desk.at.section ? units.flatMap((u) => u.sections).find((s) => s.key === desk.at.section) : undefined;
  return h("section", { key: "stage", class: "stage bed then", "data-solid": "bed", "data-id": `stage:${p.key}:${BEFORE}`, css: { "--wide": `${inner}px` }, "aria-label": desk.word("before_you") },
    h("div", { key: "all", class: "of-unit whole-row" }, only ? h("h2", null, desk.word("before_you")) : plateForAll(desk, p, l)),
    units.filter((u) => !only || u.sections.includes(only)).map((u) => h("div", { key: u.key, class: "of-unit" }, h("h2", null, h("b", null, u.no), ` ${u.title}`), (only ? [only] : u.sections).map((s) => sectionRow(desk, p, u, s, l)))));
}
const plateForAll = (desk: Desk, p: Pupil, l: Layout): Node0 => beforePlate(desk, p, { big: true, all: true, wide: Math.min(l.text * 17, l.width - 60) });

export function pupilPage(desk: Desk, p: Pupil, l: Layout, colour: string): Child {
  const units = wayOf(p), before = hasBefore(p), then = desk.at.unit === BEFORE && before, u = units.find((x) => x.key === desk.at.unit) ?? units.find((x) => x.key === p.today) ?? units[0];
  const only = u?.sections.find((s) => s.key === desk.at.section), sections = u ? (only ? [only] : u.sections) : [];
  const collected = p.rest.filter((r) => r.part !== "reminder" && r.part !== "book" && !desk.faces.some((f) => f.waits(r, desk.board?.day ?? ""))), hidden = desk.hidden && (desk.settings.hide === "all" || desk.present !== p.key);
  const inner = l.width - 32 - (l.aside ? l.aside + 16 : 0);
  // Old work in other units belongs to today as well: where there is room it stands beside or below, the oldest first, without a press.
  const others = l.width >= 700 && !only ? units.filter((x) => x !== u && (x.open || x.sections.some((s) => s.own && !s.early))).sort((a, b) => b.days - a.days) : [];
  // On a narrow page the tools lie far below: what waits first hangs on the bed itself, as it does on the board.
  const hangs = l.width < 700 ? tagOf(desk, p) : null, room = hangs?.sign ? 66 : 0;
  const heading = (x: Unit): Node0 => h("h2", { key: `h:${x.key}` }, h("b", null, x.no), ` ${x.title}`, x.today && h("span", { class: "now" }, desk.word("today")));
  return h("div", { key: `page:${p.key}`, class: hidden ? "one hidden" : "one", css: bedCss(colour) },
    h("section", { key: "track", class: "lane bed track", "data-solid": "bed", "data-id": `bed:${p.key}`, "aria-label": p.book }, way(desk, p, { width: l.width - 32 - room, layout: l, unfolds: false, before: l.width >= 700 }), hangs && room > 0 && tag(desk, p, hangs, room, false)),
    // A narrow way has no room for the words; the plate then stands below it.
    before && l.width < 700 && !then && h("section", { key: "early", class: "early-row bed", "data-solid": "bed", "data-id": `early:${p.key}` }, beforePlate(desk, p, { big: true, wide: l.width - 40 })),
    then ? beforeStage(desk, p, l, inner) :
    h("section", { key: "stage", class: "stage bed", "data-solid": "bed", "data-id": `stage:${p.key}`, css: { "--wide": `${inner}px` }, "aria-label": u ? `${u.no} ${u.title}` : "" },
      u ? h("div", { key: u.key, class: "of-unit" }, heading(u), sections.map((s) => sectionRow(desk, p, u, s, l))) : h("h2", null, desk.word("all_level")),
      others.map((x) => h("div", { key: x.key, class: "of-unit" }, heading(x), x.sections.filter((s) => s.open || (s.own && !s.early) || s.items.some((i) => i.open || i.own)).map((s) => sectionRow(desk, p, x, s, l))))),
    h("aside", { key: "aside" }, shelf(desk, p, desk.faces), h("section", { key: "bench", class: "bench-keys" }, desk.stands !== "no_lesson" && absent(desk, p), remindSlip(desk, p), slips(desk, p)),
      collected.length > 0 && h("section", { key: "collected", class: "slips", "aria-label": desk.word("collected") }, h("h2", null, desk.word("collected")), h("ul", null, collected.map((r) => h("li", { key: r.key }, h("b", null, desk.word(r.part)), ` ${r.part === "photo" ? desk.word(r.kind) : r.label}`)))),
      left(desk, p), results(desk, p)));
}
/** What he said will not be done, each with one press to take it back; a paper is chosen anew instead. */
export function left(desk: Desk, p: Pupil): Child {
  const all = desk.leftOf(p.key);
  return all.length > 0 && h("section", { key: "left", class: "slips left-out" }, h("h2", null, desk.word("left_out")), h("ul", null, all.map((x) => h("li", { key: `${x.what}|${x.object}` }, h("span", null, h("b", null, desk.word(knows(x.what) ? x.what : "other")), ` ${dayText(desk, x.day)}`, !x.sent && h("small", null, ` ${[x.back ? desk.word("cancel") : "", desk.word("not_sent_yet")].filter(Boolean).join(", ")}`)), x.sent && x.what !== "paper" && h("button", { type: "button", class: "plain", "data-press": `left:${p.key}:${x.what}|${x.object}`, press: () => desk.leave(x.what, x.object, p.key, false) }, desk.word("cancel"))))));
}
/** As of when the results stand, and how it goes with reading them: said always (contract R57, R94). */
export function results(desk: Desk, p: Pupil): Child {
  const r = desk.resultsOf(p.key);
  // The store keeps its own marks; which are right he sees on the paper (contract R57).
  const differs = r && r.differs.length > 0 && h("ul", { key: "marks-differ", class: "marks-differ" }, r.differs.map((d) => h("li", { key: d.sitting }, h("b", null, desk.word("marks_differ")), ` ${d.label}: ${d.numbers.join(", ")}`)));
  return [reading(desk, p.key, { id: `read-today:${p.key}` }), differs];
}

/** What is always in sight: where he is, what is not sent yet, and the button that hides the names. */
import { bedCss } from "../colour.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import type { Desk } from "../desk.ts";
import type { Layout } from "../layout.ts";
import { BEFORE, beforeOf, findHeld } from "../model.ts";
import { knows } from "../words.ts";
import { icon } from "./plate.ts";

/** A chalk line on a board that writes GA (his, S5). */
export const GA = "M29 21c-3-5-14-6-17 4-3 11 3 20 11 18 5-1 7-5 7-10h-9M35 43l9-26 9 26M38.5 34h11";
const mark = (): Node0 => h("svg", { class: "ga", viewBox: "0 0 64 64", "aria-hidden": "true" }, h("rect", { x: "3", y: "8", width: "58", height: "46", rx: "6" }), h("path", { d: GA }));

/** A counter with drums, as on a machine. It never goes away, so that its nought is an answer too. */
export function counter(desk: Desk): Node0 {
  const n = desk.outbox.count, word = desk.word(desk.outbox.keeps ? "not_sent_yet" : "not_kept_yet"), away = desk.away();
  return h("button", { type: "button", key: "counter", class: ["counter", n > 0 && "some", away && "away"].filter(Boolean).join(" "), "data-press": "counter", "aria-label": `${word}: ${n}${away ? `. ${away}` : ""}`, press: () => { desk.outbox.wake(); if (!desk.outbox.keeps) { desk.line = { word: "only_while_open" }; desk.changed(); } } },
    h("span", null, word), h("b", { "aria-hidden": "true" }, [...String(n)].map((d) => h("i", null, d))));
}
export const hideButton = (desk: Desk): Node0 => h("button", { type: "button", key: "hide", class: "tool", "data-press": "hide", "aria-pressed": String(desk.hidden), "aria-label": desk.word(desk.hidden ? "show_again" : desk.settings.hide === "all" ? "hide_all" : "hide_others"), press: () => desk.hide() },
  icon(desk.hidden ? "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6" : "M3 9c5 6 13 6 18 0M6 13l-2 3M12 15v4M18 13l2 3"), h("span", null, desk.word(desk.hidden ? "show_again" : desk.settings.hide === "all" ? "hide_all" : "hide_others")));

function crumbs(desk: Desk): Child {
  const p = desk.at.pupil ? desk.pupil() : null, then = desk.at.unit === BEFORE, u = p?.units.find((x) => x.key === desk.at.unit), s = desk.at.section === "" ? undefined : (then && p ? beforeOf(p).flatMap((x) => x.sections) : u?.sections ?? []).find((x) => x.key === desk.at.section);
  if (!p) return null;
  const step = (id: string, text: string, go: () => void, here: boolean): Child => [h("span", { class: "sep", "aria-hidden": "true" }, "/"), h("button", { key: id, type: "button", class: "crumb", "data-press": `crumb:${id}`, "aria-current": here ? "page" : undefined, press: go }, text)];
  return h("nav", { class: "crumbs", key: "crumbs" },
    h("button", { type: "button", class: "out", "data-press": "out", "aria-label": desk.word("go_out"), "aria-keyshortcuts": "Escape", press: () => desk.out() }, icon("M15 5l-7 7 7 7"), h("span", null, desk.word("go_out"))),
    step("pupil", p.name, () => desk.goPupil(p.key), !u && !then), then && step(BEFORE, desk.word("before_you"), () => desk.goUnit(p.key, BEFORE), !s), u && step("unit", `${u.no} ${u.title}`, () => desk.goUnit(p.key, u.key), !s), s && step("section", s.title, () => {}, true));
}

/** Three heads at one table: what belongs to no single pupil. */
const CLASS = "M7 7a2 2 0 1 0 .01 0M17 7a2 2 0 1 0 .01 0M12 4a2 2 0 1 0 .01 0M3 17h18M5 17v-3a2.5 2.5 0 0 1 5 0M14 14a2.5 2.5 0 0 1 5 0v3M10 12a2 2 0 0 1 4 0";
export function head(desk: Desk, l: Layout): Node0 {
  const narrow = l.width < 700, flat = desk.settings.scene === "flat";
  const part = (n: 1 | 2): Child => h("button", { type: "button", key: `part${n}`, class: "part", "data-press": `part:${n}`, "aria-pressed": String(desk.part === n), press: () => desk.goPart(n) }, desk.word("part_n", { n }));
  // Without a lesson today there is no part to choose: from a bench he goes back to the page of the day.
  const other = desk.part === 1 ? 2 : 1, off = desk.stands === "no_lesson";
  return h("header", { key: "head", class: "head" },
    (!narrow || (off && !desk.at.pupil)) && mark(),
    off ? narrow && desk.at.pupil !== "" && h("button", { type: "button", key: "part", class: "part", "data-press": "out", "aria-label": desk.word("go_out"), press: () => desk.out() }, icon("M15 5l-7 7 7 7"), desk.word("today")) : narrow ? h("button", { type: "button", key: "part", class: "part", "data-press": `part:${other}`, "aria-pressed": "true", press: () => desk.goPart(other) }, desk.word("part_n", { n: desk.part })) : h("div", { class: "parts", role: "group", "aria-label": desk.word("pupils") }, part(1), part(2)),
    !narrow && crumbs(desk),
    h("span", { class: "space" }), !narrow && desk.hasClassTools && h("button", { type: "button", key: "class", class: "tool few", "data-press": "class", "aria-label": desk.word("the_class"), press: () => desk.show({ is: "class" }) }, icon(CLASS), h("span", null, desk.word("the_class"))), counter(desk),
    // On a busy day only done and homework are pressed: no question for a reason until the next one (R6 of jobs.md). On a phone it stands under "Look".
    !narrow && (desk.noReasons || (desk.board?.proposals.length ?? 0) > 0) && h("button", { type: "button", key: "reasons", class: "tool few", "data-press": "reasons", "aria-pressed": String(desk.noReasons), "aria-label": desk.word("no_reasons"), press: () => desk.reasons(desk.noReasons) }, icon("M4 5h16v11H9l-5 4zM9 8l6 5M15 8l-6 5"), h("span", null, desk.word("no_reasons"))),
    hideButton(desk),
    !narrow && h("button", { type: "button", key: "scene", class: "tool", "data-press": "scene", "aria-pressed": String(flat), "aria-label": desk.word(flat ? "bench_scene" : "list_scene"), press: () => desk.change({ scene: flat ? "3d" : "flat" }) }, icon(flat ? "M3 17h18M5 17v-5h5v5M13 17V7h6v10" : "M4 6h16M4 12h16M4 18h16"), h("span", null, desk.word(flat ? "bench_scene" : "list_scene"))),
    h("button", { type: "button", key: "look", class: "tool", "data-press": "look", "aria-label": desk.word("look_settings"), press: () => desk.show({ is: "look" }) }, icon("M4 7h9M17 7h3M15 4.5v5M4 17h3M11 17h9M9 14.5v5"), !narrow && h("span", null, desk.word("look_settings"))));
}

/** Something waits for a look of his that has no plate. It is there only then, and it stays until he has looked. */
export function asideBar(desk: Desk): Child {
  const n = desk.toLookAt, x = desk.aside[0], first = desk.restores.length ? desk.word("restore_unseen") : desk.stopped.length ? `${desk.word("rule_stopped")}: ${desk.word(desk.stopped[0]!.rule)}` : [x && [desk.nameOf(x.student) || desk.thingOf(x.object), knows(x.do) && desk.word(x.do)].filter(Boolean).join(", "), desk.word("put_aside_n", { n })].filter(Boolean).join(" · ");
  return n > 0 && h("button", { type: "button", key: "aside-bar", class: "aside-bar", "data-press": "aside", press: () => desk.show({ is: "aside" }) }, icon("M12 3l10 18H2zM12 10v5M12 18v.5"), h("span", null, first), h("b", null, desk.word("look")));
}

/** What he has not saved stands on top of the first screen (R28 of jobs.md); a press opens its tool. */
export function overdueBar(desk: Desk): Child {
  const all = desk.at.pupil ? [] : desk.overdue();
  return all.length > 0 && h("div", { key: "overdue-bar", class: "aside-bar overdue-bar" }, h("span", null, desk.word("unsaved")),
    all.map((x) => h("button", { key: `${x.subject}:${String(x.input["day"])}`, type: "button", class: "plain", "data-press": `overdue:${x.subject}:${String(x.input["day"])}`, press: () => void desk.openJob(x.kind, x.subject, x.input) }, x.name)));
}

/** The pupils of the part on a narrow page: colour, first letters, what is open. The one he is at has the whole name; `whole`: every one has it. */
export function tabs(desk: Desk, colours: ReadonlyMap<string, string>, whole = false): Node0 {
  const now = desk.pupil()?.key, asks = desk.asking().map((a) => a.object);
  return h("nav", { key: "tabs", class: desk.hidden ? "tabs hidden" : "tabs", "aria-label": desk.word("pupils") }, desk.pupils().map((p) => {
    const asked = asks.some((o) => findHeld([p], o) !== null);
    return h("button", { key: p.key, type: "button", class: "tab", "data-press": `tab:${p.key}`, "aria-pressed": String(p.key === now), "aria-label": `${p.name}, ${p.count ? desk.word("open_n", { n: p.count }) : desk.word("all_level")}`, css: bedCss(colours.get(p.key) ?? ""), press: () => desk.goPupil(p.key) },
      h("strong", null, whole || p.key === now ? p.name : [...p.name].slice(0, 2).join("")), h("b", null, asked ? "?" : p.count || ""));
  }), desk.hasClassTools && h("button", { key: "class", type: "button", class: "tab class-tab", "data-press": "class", "aria-label": desk.word("the_class"), press: () => desk.show({ is: "class" }) }, icon(CLASS)));
}

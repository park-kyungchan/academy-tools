/** The list, the closed cover, the question on a plate, and the drawers. */
import { settings as settingsForm, type Settings } from "../../contract/messages/api.ts";
import { bedCss, PART_COLOURS, PASTELS, type PartColour } from "../colour.ts";
import type { Desk } from "../desk.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import { aboutOf, lostList, shelf } from "../frame.ts";
import { type Layout, SMALLEST_TEXT } from "../layout.ts";
import { BEFORE, beforeOf, hasBefore, sectionDays, weeksUp, type Own, type Pupil } from "../model.ts";
import { knows } from "../words.ts";
import { toolDrawer } from "./drawer.ts";
import { outcome, toTell } from "./outcome.ts";
import { plate, told } from "./plate.ts";
import { classDaysView } from "./class-days.ts";
import { remindSlip, slips } from "./remind.ts";

/** The same board in sentences, with the same presses under the same names. */
export function list(desk: Desk, pupils: readonly Pupil[]): Node0 {
  const line = (object: string, text: string, own?: string, weeks = 0, go = (): void => desk.take(object)): Node0 => h("button", { key: object, type: "button", class: ["line", desk.hand === object && "held", weeks > 0 && "open"].filter(Boolean).join(" "), css: { "--weeks": Math.ceil(weeks) }, "data-press": object, "data-object": object, "data-own": own, "aria-pressed": String(desk.hand === object), press: go }, text);
  return h("div", { key: "list", class: "list" }, pupils.map((p) => h("section", { key: p.key, class: desk.hidden && (desk.settings.hide === "all" || desk.present !== p.key) ? "hidden" : "", css: { "--bed": `var(--c-${p.key})` } },
    h("h2", null, h("button", { type: "button", class: "line", "data-press": `pupil:${p.key}`, press: () => desk.goPupil(p.key) }, `${p.name}, ${p.book}, ${p.count ? desk.word("open_n", { n: p.count }) : desk.word("all_level")}`)),
    hasBefore(p) && h("p", null, line(`${BEFORE}:${p.key}`, `${desk.word("before_you")}: ${p.before}`, undefined, p.before ? 1 : 0, () => (desk.at.unit === BEFORE ? desk.take(`${BEFORE}:${p.key}`) : desk.goUnit(p.key, BEFORE)))),
    h("ul", null, (desk.at.unit === BEFORE ? beforeOf(p) : p.units.filter((u) => u.open || u.today || u.key === desk.at.unit || u.sections.some((s) => (s.own && !s.early) || s.items.length))).map((u) => h("li", { key: u.key }, h("h3", null, h("b", null, u.no), ` ${u.title}`, u.today && h("span", { class: "now" }, desk.word("today"))),
      h("ul", null, u.sections.map((s) => h("li", { key: s.key }, line(s.object, told(desk, s), s.own?.how, weeksUp(s.open, sectionDays(s), "open")), s.items.length > 0 && h("ul", { class: "items" }, s.items.map((i) => h("li", { key: i.key }, line(i.object, told(desk, i), i.own?.how, weeksUp(i.open, i.days, "open")))))))))))))); 
}

/** The closed cover: one pupil, one number, one height. A press shows the next. */
export function glance(desk: Desk, p: Pupil, colour: string): Node0 {
  const hidden = desk.hidden, [before = "", after = ""] = desk.word("open_n", { n: "#" }).split("#");
  return h("section", { key: "glance", class: hidden ? "glance bed hidden" : "glance bed", "data-solid": "bed", "data-id": "glance", css: bedCss(colour) },
    h("div", { class: "of" }, h("strong", null, p.name), h("span", null, p.count || p.days ? desk.age(p.days) : desk.word("all_level"))),
    plate({ id: `glance:${p.key}`, weeks: weeksUp(p.units.some((u) => u.open), p.days, "open"), tone: "", class: "whole", label: `${p.name}, ${p.count ? desk.word("open_n", { n: p.count }) : desk.word("all_level")}, ${desk.word("next_pupil")}`, press: () => desk.nextPupil() }, h("span", { class: "count" }, before, h("b", null, p.count), after), h("span", null, desk.word("next_pupil"))));
}

/** On the plate itself: what the service says, and the presses that settle it. */
export function question(desk: Desk, object: string, own: Own): Node0 {
  const a = own.answer, label = (x: string): string => (knows(x) ? desk.word(x) : x);
  // A word on a section also takes answers along: each of them that has moved is said, by its name, before he can take his own.
  const now = a?.is === "question" ? a.now.filter((n) => n.object === object || (/^(attempt_item|section_state):/.test(n.object) && n.revision !== desk.revisionOf(n.object))) : [];
  const choice = (word: "keep_theirs" | "take_mine" | "look" | "close"): Node0 => h("button", { key: word, type: "button", class: "yellow", "data-press": `settle:${word}`, press: () => desk.settle(object, word) }, h("span", { class: "face" }, desk.word(word)));
  const h0 = a && "code" in a ? desk.word(a.code) : "";
  return h("div", { key: `ask:${own.tap}`, class: "ask", role: "group", "aria-label": h0, "data-at": object }, h("p", null, h("b", null, h0), now.map((n) => h("span", null, desk.word("there_now", { what: [n.object === object ? "" : desk.thingOf(n.object), label(n.label)].filter(Boolean).join(": ") }))), a?.is === "question" && h("span", { class: "mine" }, `${desk.word("take_mine")}: ${desk.word(own.mark ?? own.state)}`)),
    h("div", null, a?.is === "question" ? a.choices.map(choice) : choice("close")));
}

/** What the engine could not take, and what went out without the store knowing. */
export function asideDrawer(desk: Desk): Child {
  const word = (x: string): string => (knows(x) ? desk.word(x) : x), clock = (at: string): string => desk.clockAt(at);
  const act = (id: string, name: string, go: () => void, plain = false): Node0 => h("button", { type: "button", class: plain ? "plain" : "yellow", "data-press": id, press: go }, name);
  return [
    lostList(desk), desk.restores.map((r) => h("div", { key: `see:${r.key}`, class: "presses" }, act(`restore:${r.key}`, desk.word("see_restore"), () => desk.seeRestore(r)))),
    desk.stopped.map((x) => h("section", { key: x.rule, class: "block put-aside" }, h("h3", null, `${desk.word("rule_stopped")}: ${word(x.rule)}`), h("p", null, word(x.fault)), h("div", { class: "presses" }, act(`rule:${x.rule}`, desk.word("start_rule"), () => desk.startRule(x))))),
    desk.aside.map((x) => h("section", { key: x.tap, class: "block put-aside" }, h("h3", null, [word(x.do), x.choice && word(x.choice)].filter(Boolean).join(": ")),
      h("p", { class: aboutOf(desk, x.student) }, desk.word("aside_on", { what: [desk.thingOf(x.object, x.student), desk.word(x.device)].filter(Boolean).join(", "), at: clock(x.at) })), h("p", null, `${desk.word("put_aside_why")} (${word(x.code)})`),
      h("div", { class: "presses" }, act(`again:${x.tap}`, desk.word("try_again"), () => void desk.settleAside(x.tap, "again")), act(`let-go:${x.tap}`, desk.word("let_go"), () => void desk.settleAside(x.tap, "let_go"), true)))),
    desk.strays.map((x) => h("section", { key: x.key, class: "block put-aside" }, h("h3", null, `${word(x.kind)}: ${word("stray")}`), h("p", { class: aboutOf(desk, x.subject) }, [desk.nameOf(x.subject), x.day, x.what].filter(Boolean).join(", ")), h("p", null, desk.word("stray_unseen")),
      h("div", { class: "presses" }, act(`stray:${x.key}`, desk.word("see_stray"), () => desk.seeStray(x))))),
    desk.toLookAt === 0 && h("p", null, desk.word("nothing_waits")),
  ];
}

/** Everything of the look he may change (his, S4), at once and without a word of saving. */
export function lookDrawer(desk: Desk, narrow: boolean): Child {
  const s = desk.settings, w = (x: string): string => desk.word(x);
  const pick = (word: string, options: readonly (readonly [string, string])[], now: string, set: (v: string) => void): Node0 => h("fieldset", { key: word }, h("legend", null, w(word)), h("div", { class: "pick" }, options.map(([v, label]) => h("button", { key: v, type: "button", "data-press": `set:${word}:${v}`, "aria-pressed": String(v === now), press: () => set(v) }, label))));
  const step = (word: string, value: number, by: number, low: number, high: number, show: string, set: (v: number) => void): Node0 => h("fieldset", { key: word }, h("legend", null, w(word)), h("div", { class: "pick" },
    h("button", { type: "button", "data-press": `less:${word}`, "aria-label": `${w(word)} \u2212`, press: () => set(Math.max(low, Math.round((value - by) * 100) / 100)) }, "\u2212"), h("output", null, show), h("button", { type: "button", "data-press": `more:${word}`, "aria-label": `${w(word)} +`, press: () => set(Math.min(high, Math.round((value + by) * 100) / 100)) }, "+")));
  const colour = (id: string, name: string, value: string, set: (v: string) => void): Node0 => h("label", { key: id, class: "colour" }, h("input", { type: "color", value, input: set, "aria-label": name }), h("span", null, name));
  const parts = { ...PART_COLOURS, ...s.part_colours }, first = settingsForm.parse({});
  return [
    pick("language", [["en", "English"], ["ko", "한국어"]], s.language, (v) => desk.change({ language: v as Settings["language"] })),
    step("text_size", s.text_px, 1, SMALLEST_TEXT, 28, String(s.text_px), (v) => desk.change({ text_px: v })),
    step("parts_size", s.parts_scale, 0.1, 0.7, 1.6, `${Math.round(s.parts_scale * 100)} %`, (v) => desk.change({ parts_scale: v })),
    pick("look", [["3d", w("bench_scene")], ["flat", w("list_scene")]], s.scene, (v) => desk.change({ scene: v as Settings["scene"] })),
    pick("motion", [["full", w("full")], ["little", w("little")], ["none", w("none")]], s.motion, (v) => desk.change({ motion: v as Settings["motion"] })),
    pick("button_place", [["left", w("place.left")], ["middle", w("place.middle")], ["right", w("place.right")]], s.button_places["verdict"] ?? "middle", (v) => desk.change({ button_places: { ...s.button_places, verdict: v as "left" } })),
    pick("notice_at_22", [["on", w("notice_on")], ["off", w("notice_off")]], s.notice_at_22 ? "on" : "off", (v) => desk.change({ notice_at_22: v === "on" })),
    h("p", { key: "notice_only", class: "hint" }, w("notice_only_open")),
    pick("hide_mode", [["all_but_present", w("hide_others")], ["all", w("hide_all")]], s.hide, (v) => desk.change({ hide: v as Settings["hide"] })),
    narrow && h("fieldset", { key: "reasons" }, h("div", { class: "pick" }, h("button", { type: "button", "data-press": "reasons", "aria-pressed": String(desk.noReasons), press: () => desk.reasons(desk.noReasons) }, w("no_reasons")))),
    h("fieldset", { key: "pupil_colours" }, h("legend", null, w("pupil_colours")), h("div", { class: "colours" }, desk.pupils().map((p, i) => colour(p.key, p.name, s.pupil_colours[p.key] ?? PASTELS[i % PASTELS.length]!, (v) => desk.change({ pupil_colours: { ...s.pupil_colours, [p.key]: v } }))))),
    h("fieldset", { key: "part_colours" }, h("legend", null, w("part_colours")), h("div", { class: "colours" }, (Object.keys(PART_COLOURS) as PartColour[]).map((k) => colour(k, w(k), parts[k], (v) => desk.change({ part_colours: { ...parts, [k]: v } }))))),
    h("button", { key: "room", type: "button", class: "plain", "data-press": "look:bench", press: () => { desk.show(null); desk.change({ look: "bench" }); } }, w("room.look_room")),
    h("button", { key: "first", type: "button", class: "plain", "data-press": "first-colours", press: () => desk.change({ pupil_colours: first.pupil_colours, part_colours: undefined }) }, w("first_colours")),
  ];
}

export function drawer(desk: Desk, l: Layout): Child {
  const s = desk.sheet;
  if (!s) return null;
  if (s.is === "job") return toolDrawer(desk, s.job);
  const title = desk.word(s.is === "look" ? "look_settings" : s.is === "class" ? "the_class" : "to_look_at"), said = toTell(desk);
  return h("dialog", { key: `drawer:${s.is}`, class: `drawer ${s.is}`, "aria-label": title }, h("div", { class: "top" }, h("h2", null, title), h("button", { type: "button", class: "yellow", "data-press": "close", press: () => desk.show(null) }, h("span", { class: "face" }, desk.word("close")))),
    said && outcome(desk, said),
    h("div", { class: "inside" }, s.is === "aside" ? asideDrawer(desk) : s.is === "class" ? [shelf(desk, null, desk.faces), classDaysView(desk), h("section", { key: "class-bench", class: "bench-keys" }, remindSlip(desk, null), slips(desk, null))] : lookDrawer(desk, l.width < 700)));
}

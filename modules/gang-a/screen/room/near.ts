/**
 * He stands before one machine: the sheet with the text on the left, the machine with his keys on the right, and above it for whom it works.
 * Rule: it is the drawer of that tool, with the same foot and the same presses, so nothing about saving or sending is decided here.
 */
import { h, inkOf, type Node0, sheet, sign, word } from "../kit.ts";
import { type Desk, foot, goingOut, leaving, lostList, type OpenJob, outcome, roll, standOf, toTell } from "./door.ts";
import { bodyOf, goTo, opens, type Machine } from "./machines.ts";
import { PAGES, type Spot } from "./pages/all.ts";

export function near(desk: Desk, job: OpenJob, all: readonly Machine[], room: Omit<Spot, "colour"> & { colour: (pupil: string) => string }): Node0 {
  const s = standOf(job), kind = job.face.kind, about = job.face.about?.(job) ?? job.subject, name = desk.nameOf(about) || job.face.whose?.(job) || job.typed.get("whose") || "", whose = name || desk.word(String(job.input["subject"] ?? "").startsWith("teacher:") ? "for_the_teacher" : "the_class"), title = desk.word(kind), hidden = desk.hidden && desk.settings.hide === "all";
  const m = all.find((x) => x.face.kind === kind), page = PAGES.find((x) => x.kind === kind), other = toTell(desk, job.keptSays?.press.tap ?? job.tap), front = m?.thing.front === true, under = page?.under === true, rack = job.face.of === "class" ? [] : desk.pupils(), id = `thing:${kind}`;
  const at: Spot = { ...room, colour: room.colour(about) }, beside = page?.beside?.(job, at);
  const body = m ? bodyOf(m, id) : null, machine = [page?.machine?.(job, s), foot(job, s)], face = front && body ? { ...body.props } : { "data-b": "engine", "data-id": under ? id : "engine", "data-c": m?.thing.body };
  return h("dialog", { key: `drawer:${job.id}`, class: ["drawer", "tool-drawer", kind, "near", front && "front", under && "beneath", beside && "flanked", hidden && "hidden"].filter(Boolean).join(" "), "aria-label": [title, name].filter(Boolean).join(", "), css: name ? { "--bed": `var(--c-${about}, var(--machine))`, "--on-bed": `var(--on-c-${about}, var(--on-machine))` } : { "--bed": "var(--machine)", "--on-bed": "var(--on-machine)" } },
    h("header", { key: "top", class: "r-near-top" }, word("close", () => desk.show(null), { class: "r-out shut", said: desk.word("room.back") }, sign("M15 5l-7 7 7 7"), h("span", null, desk.word("room.back"))),
      h("h2", null, h("strong", null, whose), h("span", null, title), job.day !== desk.board?.day && h("small", null, job.day)),
      leaving(desk, goingOut(desk).filter((g) => g.line.subject !== about)),
      rack.length > 1 && m && h("nav", { key: "rack", class: "r-whom", "aria-label": desk.word("room.for_whom") }, rack.map((p) => word(`whom:${p.key}`, () => goTo(desk, m, p), { pressed: p.key === about, said: p.name, class: m.waits.includes(p) ? "waits" : "", off: p.key !== about && opens(desk, m.face, p) === null }, h("i", { class: "r-dot", css: { "--c": `var(--c-${p.key})` } }), h("span", null, p.name))))),
    sheet(job.id, { class: "r-near-sheet", stack: true, inner: { class: "inside", tabindex: "0", "aria-label": title } }, job.face.above?.(job), other && outcome(desk, other), page?.paper && (job.shown || job.face.bare) && !s.both?.length ? [(job.face.effects?.length ?? 0) > 0 && lostList(desk), page.paper(job, s, at)] : roll(job, s)),
    h("div", { key: "machine", class: "r-near-machine" }, !front && !under && body, h("div", { key: "engine", class: "r-engine", css: { "--on-engine": inkOf(m?.thing.body ?? "desk") }, ...Object.fromEntries(Object.entries(face).filter(([k]) => k.startsWith("data-"))) }, machine)),
    beside,
    h("i", { key: "apron", class: "r-near-apron", "data-b": "apron", "data-id": "apron:near", "aria-hidden": "true" }));
}

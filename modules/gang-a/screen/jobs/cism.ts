/**
 * The face of `cism` (weekly report, R60 to R64 of jobs.md): the academy's own form as one sheet, and the sentences of the week as strips cut
 * from the records (IDEAS.md, "The weekly report"). Red is what the LMS has, black is what this press will write, and a strip in a text is
 * there because the text holds it. Everything that decides lies in `model/cism.ts`.
 */
import { TEACHER } from "../../contract/invented/class.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import { sheets, type Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { standOf } from "../stand.ts";
import { bar } from "../views/foot.ts";
import {
  backNumber, badNumber, cismModel, CISM_WORDS, clearLines, dropNumber, editNarrativeText, enterNumber, formatNumberValue, laidOut, MODE_PRESETS, mondayOf, nameLines, oldestOpenWeek, openNumber, placeLine, readAllMissing, readUntilKnown,
  saveCismWeek, scaleOf, selectOpenNarrative, setNumberValue, toggleDayLayer, typeNumber, type CismLaid, type CismLine, type CismMissing, type CismModel, type CismNarrative, type CismNumber,
} from "./model/cism.ts";

/** Above this many sentences left over, those of one pupil lie there at a time. */
const AT_ONCE = 12;
/** What one field takes, counted in letters as the LMS counts (`weekField`, contract/bounds.ts). */
const LETTERS = 6_000;
const PEN = "M4 20l1-5L16 4l4 4L9 19z", BACK = "M9 5L4 10l5 5M4 10h10a6 6 0 0 1 0 12h-3", CUT = "M6 6l12 12M18 6L6 18";
const icon = (d: string): Node0 => h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d }));
const whose = (student: string): Record<string, string> => ({ "--who": `var(--c-${student}, #9fb2b4)`, "--on-who": `var(--on-c-${student}, #10201f)` });

/** What he has just opened has the keyboard: a text at its end, a number whole, so that the next figure takes its place; after a number the pen beside it. */
function caret(at: string): void {
  const page = (globalThis as { document?: Document }).document;
  if (page) requestAnimationFrame(() => {
    const e = page.querySelector<HTMLElement>(`.tool-drawer ${at}`);
    e?.focus({ preventScroll: e.localName === "button" });
    if (e?.localName === "input") (e as HTMLInputElement).select(); else if (e?.localName === "textarea") { const t = e as HTMLTextAreaElement; t.setSelectionRange(t.value.length, t.value.length); }
  });
}
/** Another pupil: their name in sight in the row, and their first sentence right below it. */
function toFirst(): void {
  const page = (globalThis as { document?: Document }).document, pile = page?.querySelector<HTMLElement>(".tool-drawer .cw-pile"), inside = page?.querySelector(".tool-drawer .inside");
  if (pile && inside) requestAnimationFrame(() => {
    const row = pile.querySelector(".cw-tags"), first = pile.querySelector(".cw-strips");
    if (!row || !first) return;
    const r = row.getBoundingClientRect(), up = first.getBoundingClientRect().top - r.bottom;
    if (up < 0) (pile.scrollHeight > pile.clientHeight + 1 && inside.clientWidth >= 860 ? pile : inside).scrollBy(0, up - 8);
  });
}

/** On a phone the heading he pressed goes to the top, so that its sentences lie under his thumb. */
function toTop(job: OpenJob, field: string): void {
  const page = (globalThis as { document?: Document }).document, inside = page?.querySelector(".tool-drawer .inside");
  if (!inside) return;
  requestAnimationFrame(() => {
    const at = page!.querySelector(`[data-press="cism:open:${field}"]`)?.parentElement, box = inside.getBoundingClientRect(), r = at?.getBoundingClientRect();
    // Beside the week it only has to be whole in sight; there nothing moves without need.
    if (r) inside.scrollBy(0, inside.clientWidth < 860 ? r.top - box.top : Math.min(Math.max(0, r.bottom - box.bottom + 20), r.top - box.top));
    // The page measures at once what has come to lie under his finger; otherwise it would only find it at the next draft, and refuse his next press by then.
    job.desk.touch();
  });
}

/** A sentence laid in the form can push the pile down, on a phone and beside the end of the form: the page goes along, and the next one lies under the same thumb. */
function staysUnder(job: OpenJob, id: string): void {
  const page = (globalThis as { document?: Document }).document, inside = page?.querySelector(".tool-drawer .inside"), now = (): number | undefined => page!.querySelector(`.cw-pile [data-press$=":${id}"]`)?.getBoundingClientRect().top;
  if (!inside) return;
  const was = now();
  requestAnimationFrame(() => { const at = now(); if (was !== undefined && at !== undefined && at !== was) { inside.scrollBy(0, at - was); job.desk.touch(); } });
}

interface Look { job: OpenJob; m: CismModel; laid: CismLaid; off: "true" | undefined; w: (code: string, fill?: Record<string, string | number>) => string; day: (d: string) => string; date: (d: string) => string; can: (f: () => void) => () => void }

function lookOf(job: OpenJob): Look {
  const m = cismModel(job), blocked = !m.loaded || m.held !== "", locale = job.desk.settings.language === "ko" ? "ko-KR" : "en-GB", at = (d: string): Date => new Date(`${d}T00:00:00Z`);
  const week = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }), date = new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", timeZone: "UTC" });
  return {
    job, m, laid: laidOut(job, m), off: blocked ? "true" : undefined, w: (code, fill) => job.desk.word(code, fill), can: (f) => () => { if (!blocked) f(); },
    day: (d) => `${week.format(at(d))} ${Number(d.slice(8))}`, date: (d) => date.format(at(d)),
  };
}

// ---- The head: whose week, and in one line what is still open -----------------------------------------------------

function head(l: Look): Node0 {
  const { m, w, job } = l, waits = job.desk.board?.unfinished.filter((u) => u.what === "week" && u.day !== m.week && !job.desk.isLeft("week", u.object)).length ?? 0;
  const there = { t: m.narratives.filter((n) => n.before !== "").length, n: m.numbers.filter((n) => n.locked).length };
  return h("header", { key: "head", class: "cw-head", "data-n": m.blockIndexes.meta },
    h("h3", null, w("cism.week_of", { day: l.date(m.week) }), waits > 0 && h("small", null, w("cism.weeks_wait", { n: waits }))),
    h("p", { class: "cw-sum" }, h("b", null, w("cism.sum_save", { n: m.changes.length })), m.numbers.length > 0 && h("span", null, w("cism.sum_empty", { n: m.emptyNumbers })), h("span", null, w("cism.sum_free", { n: l.laid.free.length })), m.missing.length > 0 && h("span", null, m.saysMissing)),
    m.alreadyThere && h("p", { class: "cw-there" }, h("b", null, w(there.t > 0 ? "there_already_so" : "cism.on_lms")), ` ${w("cism.there_counts", there)}`),
    h("div", { key: "days", class: "cw-days", "data-n": m.blockIndexes.layers }, m.layers.length > 0 && [h("small", null, w("cism.days_out")), h("div", null, m.layers.map((x) => h("button", { key: x.day, type: "button", "data-press": `cism:layer:${x.day}`, "aria-pressed": String(!x.excluded), "aria-label": `${w(x.excluded ? "cism.layer_toggle_in" : "cism.layer_toggle_out", { day: l.day(x.day) })}, ${x.lineCount}`, "aria-disabled": l.off, press: l.can(() => toggleDayLayer(job, x.day)) }, h("b", null, l.day(x.day)), h("small", null, x.excluded ? w("cism.day_is_out") : x.lineCount))))]),
    m.liveUnreadable && h("div", { class: "cw-warn", role: "alert" }, h("p", null, w("cism.live_unreadable")), h("button", { type: "button", class: "cw-key is-yellow", "data-press": "cism:again", press: () => void job.ask(true) }, w("cism.read_again"))),
    m.prevUnreadable && h("p", { class: "cw-warn" }, w("cism.prev_unreadable")));
}

/** The question after a save that found another text there: field by field, under the names of the form. The frame's own knows only codes. */
function question(l: Look): Node0 | null {
  const { m, w, job } = l, both = standOf(job).both ?? [];
  if (both.length === 0) return null;
  const named = (f: string): string => m.narratives.find((n) => n.field === f)?.label ?? m.numbers.find((n) => n.field === f)?.label ?? w("cism.numbers");
  const said = (f: string, v: string): string => { const n = m.numbers.find((x) => x.field === f); return v === "" ? w("cism.number_empty") : n ? formatNumberValue(job, n.kind, v) : v; };
  const mine = both.filter((b) => b.his !== ""), only = both.filter((b) => b.his === "");
  return h("article", { key: "cw-both", class: "sheet question cw-both" }, h("p", { class: "cw-ask" }, w("cism.drift_say")),
    mine.map((b) => h("section", { key: b.word }, h("h3", null, named(b.word)),
      h("div", null, h("small", null, w("cism.drift_mine")), h("p", null, said(b.word, b.his))), h("div", { class: "is-there" }, h("small", null, w("cism.drift_there")), h("p", null, said(b.word, b.there))))),
    only.length > 0 && h("p", null, w("cism.drift_only_there", { what: only.map((b) => named(b.word)).join(", ") })));
}

// ---- The form: eight headings, and under each what will stand there ------------------------------------------------

function field(l: Look, n: CismNarrative, open: boolean): Node0 {
  const { job, m, laid, w } = l, parts = laid.parts[n.field] ?? [], gone = laid.gone[n.field] ?? [], change = m.changes.findIndex((c) => c.field === n.field), typed = job.typed.get("writing") === n.field;
  const text = laid.texts[n.field] ?? "", strips = parts.filter((p) => p.line), writing = open && (typed || text === ""), room = { n: text.length, of: LETTERS };
  const names = strips.map((p) => `${p.line!.studentName} · ${p.line!.day}`), rest = change < 0 ? [] : m.changes[change]!.evidenceLabels.filter((e) => !names.includes(e));
  const named = strips.length > 0 && strips.every((p) => p.named), guessed = strips.filter((p) => p.guessed).length;
  const allOut = (): Node0 => h("button", { type: "button", class: "cw-key", "data-press": `cism:all-out:${n.field}`, "aria-disabled": l.off, press: l.can(() => clearLines(job, n.field)) }, w("cism.all_out"));
  return h("article", { key: n.field, class: ["cw-field", open && "is-open", text === "" && "is-empty"].filter(Boolean).join(" ") },
    h("button", { type: "button", class: "cw-name", "data-press": `cism:open:${n.field}`, "aria-pressed": String(open), press: () => { job.typed.delete("writing"); if (open && job.desk.kind === "phone") { job.typed.set("open_narrative", "-"); job.desk.touch(); } else { selectOpenNarrative(job, n.field); toTop(job, n.field); } } }, h("b", null, n.label), open ? h("small", null, w("cism.put_here")) : h("i", { "aria-hidden": "true" }, icon(CUT))),
    guessed > 0 && !writing && h("div", { key: "guess", class: "cw-guess" }, h("p", null, w("cism.as_last_week", { n: guessed })), allOut()),
    open && n.previous !== "" && h("p", { class: "cw-before" }, h("small", null, w("cism.last_week")), n.previous),
    // Seen is the text itself, down to its last line and what it takes off the LMS; the keys below it need not be.
    h("div", { key: "stands", class: "cw-stands", "data-n": change < 0 ? undefined : m.blockIndexes.changesStart + change }, writing
      ? h("textarea", { key: "write", rows: Math.max(2, text.split("\n").length + 1), placeholder: w("cism.write_here"), "data-field": `cism:${n.field}`, "aria-label": n.label, spellcheck: "false", value: text, input: (v) => { job.typed.set("writing", n.field); editNarrativeText(job, n.field, v); } })
      : parts.length > 0 && h("ul", { key: "text", class: "cw-text" }, parts.map((p, i) => (p.line
        ? h("li", { key: p.line.id, class: ["cw-strip is-in", p.guessed && "is-guess", job.typed.get("just") === p.line.id && "is-new"].filter(Boolean).join(" "), css: whose(p.line.student) },
          h("button", { type: "button", "data-press": `cism:unplace:${p.line.id}`, "aria-label": `${w("cism.unplace")}: ${p.text}`, "aria-disabled": l.off, press: l.can(() => { job.typed.delete("just"); placeLine(job, p.line!.id, ""); }) },
            h("small", null, !p.named && h("strong", null, p.line.studentName), ` ${l.day(p.line.day)}`), h("span", null, p.named ? [h("b", null, p.line.studentName), p.text.slice(p.line.studentName.length)] : p.text), icon(BACK)))
        : h("li", { key: `t${i}`, class: p.is === "there" ? "cw-own is-there" : "cw-own" }, h("span", null, p.text), h("small", null, w(p.is === "there" ? "cism.on_lms" : "cism.own_line")))))),
    gone.length > 0 && h("div", { class: "cw-gone" }, h("small", null, w("cism.gone")), gone.map((t) => h("s", null, t)))),
    rest.length > 0 && h("p", { class: "cw-source" }, w("cism.sources", { who: rest.join(", ") })),
    room.n > room.of * 0.6 && h("p", { class: room.n > room.of ? "room over" : "room" }, bar(room.n, room.of), `${room.n} / ${room.of}`, room.n > room.of && h("b", null, w("text_too_long"))),
    open && (!writing || text !== "") && h("div", { class: "cw-tools" },
      writing ? h("button", { type: "button", class: "cw-key", "data-press": `cism:written:${n.field}`, press: () => { job.typed.delete("writing"); job.desk.touch(); } }, w("cism.written"))
        : h("button", { type: "button", class: "cw-key", "data-press": `cism:write:${n.field}`, "aria-disabled": l.off, press: l.can(() => { job.typed.set("writing", n.field); job.desk.touch(); caret(`[data-field="cism:${n.field}"]`); }) }, icon(PEN), w("cism.rewrite")),
      !writing && strips.length > 0 && !named && h("small", null, w("cism.no_names")),
      !writing && strips.length > 0 && h("button", { type: "button", class: "cw-key", "data-press": `cism:names:${n.field}`, "aria-pressed": String(named), "aria-disabled": l.off, press: l.can(() => nameLines(job, n.field, !named)) }, w(named ? "cism.names_on" : "cism.with_names")),
      !writing && strips.length > 1 && guessed === 0 && allOut()));
}

// ---- The week: strips of the pupils, holes where a record is missing, and the days --------------------------------

const missingSays = (r: CismMissing): string => (r.readState === "reading" ? "cism.still_reading" : r.readState === "empty" ? "cism.nothing_there" : r.readState === "failed" ? "cism.not_read_short" : "cism.no_record_day");

function hole(l: Look, r: CismMissing): Node0 {
  const { job, w } = l, asks = Boolean(job.typed.get(`asks:${r.object}`)) || r.reading;
  return h("li", { key: `hole:${r.object}`, class: `cw-hole is-${r.readState}`, css: whose(r.student) }, h("p", { role: r.readState === "failed" ? "alert" : undefined }, h("strong", null, r.studentName), ` ${l.day(r.day)} `, h("b", null, w(missingSays(r)))),
    asks ? h("i", { class: "reads", "aria-hidden": "true" }) : r.readState !== "empty" && h("button", { type: "button", class: "cw-key is-yellow", "data-press": `cism:read:${r.object}`, "aria-disabled": l.off, press: l.can(() => void readUntilKnown(job, r.student, r.day)) }, w(r.readState === "idle" ? "cism.read_record" : "cism.read_again")));
}

/** Whose sentences lie below. All names in one row; on the phone, where they do not fit, the pupil at hand between a key back and the next by name, and the next stays under the same thumb. */
function names(l: Look, order: [string, string][], at: string, count: (s: string) => number, lacks: (s: string) => boolean): Node0 {
  const { job, w } = l, colour = (s: string) => (s === "all" ? { class: "is-all" } : { css: whose(s) }), ring: [string, string][] = [...order, ["all", w("cism.all_pupils")]], i = ring.findIndex(([s]) => s === (at || "all")), phone = job.desk.kind === "phone", go = (s: string) => (): void => { job.typed.set("pupil", s); job.desk.touch(); toFirst(); };
  const tag = (key: string, [s, name]: [string, string], on: boolean, ...more: unknown[]): Node0 => h("button", { key, type: "button", ...colour(s), "aria-pressed": String(on), "data-press": `cism:pupil:${s}`, press: go(s) }, h("strong", null, name), s !== "all" && h("b", null, count(s)), s !== "all" && lacks(s) && h("i", { "aria-label": w("cism.no_record_day") }, "!"), ...(more as Node0[]));
  if (!phone) return h("div", { key: "tags", class: "cw-tags" }, ring.map((x) => tag(x[0], x, x === ring[i])));
  const before = ring.at(i - 1)!, next = ring[(i + 1) % ring.length]!;
  return h("div", { key: "tags", class: "cw-tags" },
    h("button", { key: "before", type: "button", ...colour(before[0]), "aria-pressed": "false", "aria-label": w("cism.pupil_before", { name: before[1] }), "data-press": `cism:pupil:${before[0]}`, press: go(before[0]) }, icon("M15 5l-7 7 7 7")),
    tag("at", ring[i]!, true), tag("next", next, false, icon("M9 5l7 7-7 7")));
}

function pile(l: Look, into: string): Node0 {
  const { job, m, laid, w } = l, order = [...new Map([...m.lines, ...m.missing].map((x) => [x.student, x.studentName])).entries()], count = (s: string): number => laid.free.filter((x) => x.student === s).length, lacks = (s: string): boolean => m.missing.some((x) => x.student === s);
  const many = into !== "" && laid.free.length + m.missing.length > AT_ONCE, picked = job.typed.get("pupil") ?? "", first = order.find(([s]) => count(s) > 0)?.[0] ?? order.find(([s]) => lacks(s))?.[0] ?? "", at = picked === "all" || !(many || picked) ? "" : order.some(([s]) => s === picked) ? picked : first;
  const mine = <T extends { student: string }>(list: readonly T[]): T[] => list.filter((x) => at === "" || x.student === at), free = mine(laid.free), holes = mine(m.missing), to = m.narratives.find((n) => n.field === into)?.label ?? "", unread = m.missing.filter((x) => x.readState !== "empty" && !x.reading);
  // A laid sentence leaves its place open: nothing moves under his thumb, and a press on the open place takes it back.
  const lies = new Map(m.narratives.flatMap((n) => (laid.parts[n.field] ?? []).flatMap((p) => (p.line ? [[p.line.id, n] as const] : [])))), rows = mine(m.lines).filter((x) => lies.has(x.id) || laid.free.includes(x));
  const strip = (x: CismLine): Node0 => lies.get(x.id)?.field === into ? h("li", { key: x.id, class: "cw-strip is-used", css: whose(x.student) },
    h("button", { type: "button", "data-press": `cism:back:${x.id}`, "aria-label": `${w("cism.unplace")}: ${x.text}`, "aria-disabled": l.off, press: l.can(() => { staysUnder(job, x.id); placeLine(job, x.id, ""); }) },
      h("small", null, h("strong", null, x.studentName), ` ${l.day(x.day)}`), h("span", null, x.text, h("b", null, lies.get(x.id)!.label)), icon(BACK)))
    // One that lies under another heading comes over by the same single press.
    : h("li", { key: x.id, class: lies.has(x.id) ? "cw-strip is-used is-else" : "cw-strip", css: whose(x.student) },
    h("button", { type: "button", "data-press": `cism:place:${x.id}`, "aria-label": `${lies.has(x.id) ? w("cism.move_in", { name: to }) : into ? w("cism.place_in", { name: to }) : w("cism.pick_field")}: ${x.text}`, "aria-disabled": l.off ?? (into ? undefined : "true"), press: l.can(() => { if (into) { staysUnder(job, x.id); job.typed.set("just", x.id); placeLine(job, x.id, into); } }) },
      h("small", null, h("strong", null, x.studentName), ` ${l.day(x.day)}`), h("span", null, x.text, lies.has(x.id) && h("b", null, lies.get(x.id)!.label)), h("i", { "aria-hidden": "true" }, icon("M15 5l-7 7 7 7"))));
  return h("aside", { key: "pile", class: "cw-pile", "data-n": m.blockIndexes.lines },
    h("h3", { key: "to" }, into ? [h("small", null, w("cism.goes_to")), h("b", null, to)] : [h("b", null, w("cism.sum_free", { n: laid.free.length })), laid.free.length > 0 && h("small", null, w("cism.pick_field"))]),
    into && order.length > 1 && (many || picked !== "") && names(l, order, at, count, lacks),
    into !== "" && h("ul", { key: "strips", class: "cw-strips" }, rows.map(strip)),
    into && free.length === 0 && h("p", { key: "none" }, m.lines.length === 0 ? w("cism.no_lines") : at !== "" ? w("cism.none_free_here", { name: order.find(([s]) => s === at)?.[1] ?? "" }) : w("cism.none_free")),
    h("div", { key: "lacks", class: "cw-lacks", "data-n": m.blockIndexes.missing }, m.missing.length > 0 && [h("p", null, m.saysMissing), unread.length > 1 && h("button", { type: "button", class: "cw-key is-yellow", "data-press": "cism:read-all", "aria-disabled": l.off, press: l.can(() => void readAllMissing(job)) }, w("cism.read_all", { n: unread.length }))]),
    h("ul", { key: "holes" }, holes.map((r) => hole(l, r))));
}

// ---- The numbers: printed on the form, and he rings one --------------------------------------------------------------

function rings(l: Look, n: CismNumber): Node0 {
  const { job, m, w } = l, change = m.changes.findIndex((c) => c.field === n.field), say = (v: string): string => (n.kind === "class_mode" ? w(`cism.mode_${v}`) : v), other = job.typed.get(`num:${n.field}`), err = m.invalidNumberError[n.field];
  const what = n.label, at = { "data-n": change < 0 ? undefined : m.blockIndexes.changesStart + change };
  if (n.locked) return h("p", { key: n.field, class: "cw-rings is-locked", ...at }, h("b", null, formatNumberValue(job, n.kind, n.before)), h("small", null, w("cism.on_lms")),
    n.mine !== undefined && [h("small", null, w("cism.mine_not_kept", { v: formatNumberValue(job, n.kind, n.mine) })), h("button", { type: "button", class: "cw-key", "data-press": `cism:drop-mine:${n.field}`, "aria-disabled": l.off, press: l.can(() => dropNumber(job, n.field)) }, w("cism.drop_mine"))]);
  const scale = n.kind === "class_mode" ? [...MODE_PRESETS].reverse() : scaleOf(m, n);
  if (other !== undefined) return h("div", { key: n.field, class: "cw-rings is-typing", ...at },
    h("input", { key: "in", type: "text", inputmode: "decimal", autocomplete: "off", "data-field": `cism:num:${n.field}`, "data-enter": `cism:num-set:${n.field}`, "aria-invalid": err ? "true" : undefined, "aria-label": `${what}, ${w("cism.number_input")}`, placeholder: "0–100", value: other, input: (v) => typeNumber(job, n.field, v) }),
    h("button", { type: "button", class: "cw-key is-yellow", "data-press": `cism:num-set:${n.field}`, "aria-disabled": l.off, press: l.can(() => { enterNumber(job, n.field); caret(`[data-press="cism:other:${n.field}"]`); }) }, w("cism.number_apply")),
    h("button", { type: "button", class: "cw-key", "data-press": `cism:num-back:${n.field}`, "aria-label": w("cism.clear_number"), press: () => { backNumber(job, n.field); caret(`[data-press="cism:other:${n.field}"]`); } }, icon(CUT)), err && h("small", { class: "cw-bad", role: "alert" }, err));
  return h("div", { key: n.field, class: "cw-rings", role: "group", "aria-label": what, ...at },
    scale.map((v) => { const on = n.value === v, was = n.previous === v; return h("button", { key: v, type: "button", class: was ? "was" : undefined, "data-press": was ? `cism:take-prev:${n.field}` : `cism:num:${n.field}:${v}`, "aria-pressed": String(on), "aria-label": `${what} ${say(v)}${was ? `, ${w("cism.last_week")}` : ""}`, "aria-disabled": l.off, press: l.can(() => setNumberValue(job, n.field, on ? "" : v)) }, say(v)); }),
    n.kind !== "class_mode" && h("button", { key: "other", type: "button", class: "cw-other", "data-press": `cism:other:${n.field}`, "aria-label": `${what}, ${w("cism.other_value")}`, "aria-disabled": l.off, press: l.can(() => { openNumber(job, n.field); caret(`[data-field="cism:num:${n.field}"]`); }) }, icon(PEN)));
}

function numbers(l: Look): Node0 {
  const { m, w } = l, classes = [...new Set(m.numbers.map((n) => n.groupName ?? ""))], kinds = [...new Set(m.numbers.filter((n) => n.studentName !== null).map((n) => n.kind))], title = (n: CismNumber): string => n.label.split(" · ").at(-1) ?? n.label;
  const pending = m.numbers.some((n) => !n.locked && n.value !== "");
  return h("section", { key: "numbers", class: "cw-numbers", "data-n": m.blockIndexes.numbers },
    m.numbers.length > 0 && [h("div", { class: "cw-how" }, h("h3", null, w("cism.numbers")), h("p", null, w("cism.ring_how")), m.numbers.some((n) => n.locked) && h("p", { class: "cw-there" }, w("cism.number_locked"))),
      classes.map((g) => { const here = m.numbers.filter((n) => (n.groupName ?? "") === g), whole = here.filter((n) => n.studentName === null), pupils = [...new Set(here.flatMap((n) => (n.studentName === null ? [] : [n.studentName])))];
        return h("article", { key: `g:${g}`, class: "cw-class" }, h("div", { class: "cw-mood" }, g !== "" && h("h4", null, g), whole.map((n) => h("div", { key: n.field }, h("small", null, title(n)), rings(l, n)))),
          h("div", { class: "cw-pupils" }, pupils.map((p) => h("div", { key: p, class: "cw-pupil", css: whose([...m.lines, ...m.missing].find((x) => x.studentName === p)?.student ?? "") }, h("strong", null, p), kinds.map((k) => here.filter((n) => n.studentName === p && n.kind === k).map((n) => h("div", { key: n.field }, h("small", null, title(n)), rings(l, n)))))))); }),
      h("p", { key: "final", class: pending ? "cw-final is-near" : "cw-final" }, h("span", null, m.saysEmptyNumbers), h("b", null, w("cism.final")))]);
}

/** What was kept for a field that the form of this week does not show, for example while the LMS cannot be read. */
function others(l: Look): Child {
  const { m, w } = l, on = new Set([...m.narratives.map((n) => n.field), ...m.numbers.map((n) => n.field)]);
  return m.changes.map((c, i) => !on.has(c.field) && h("section", { key: `chg:${c.field}`, class: "cw-field", "data-n": m.blockIndexes.changesStart + i }, h("h3", null, c.label), c.before !== "" && h("div", { class: "cw-gone" }, h("small", null, w("cism.stands_there")), h("s", null, c.before)), h("p", null, c.after), h("p", { class: "cw-source" }, w("cism.sources", { who: c.evidenceLabels.join(", ") }))));
}

function drawCism(job: OpenJob): Child {
  // Nothing has come yet, or the job cannot be made: the plain sheet says so, and no empty form pretends to be the week.
  if (!job.shown?.view.pages.some((p) => p.blocks.some((b) => b.word === "cism.meta"))) return sheets(job);
  const l = lookOf(job), { m } = l, chosen = job.typed.get("open_narrative"), into = chosen === undefined && job.desk.kind === "phone" ? "" : chosen === "-" ? "" : m.openNarrative;
  return [question(l), h("article", { key: "cw", class: "sheet cw", "data-keys": true }, head(l),
    h("div", { key: "form", class: into ? "cw-form" : "cw-form is-shut", "data-n": m.blockIndexes.narratives }, m.narratives.flatMap((n) => [field(l, n, n.field === into), n.field === into && pile(l, into)]), !into && pile(l, ""), h("div", { key: "end", class: "cw-end" }, others(l))),
    numbers(l))];
}

const weekOf = (i: Record<string, unknown>): string => { const teacher = typeof i["teacher"] === "string" ? i["teacher"] : "", week = typeof i["week"] === "string" ? i["week"] : ""; return teacher && week ? `${teacher}|${week}` : ""; };

const face: Face = {
  kind: "cism",
  of: "class",
  effects: ["cism"],
  saves: true,
  approves: ["approve_text"],
  // What he must have seen is the text and number of each change, which lies where it will stand; these are the means of the page.
  unseen: ["cism.narratives", "cism.numbers", "cism.layers", "cism.lines", "cism.missing"],
  off: (job) => { const m = cismModel(job), n = badNumber(job, m); return n ? { code: "cism.number_fix", fill: { name: n.label } } : null; },
  leaveAsks: "cism.leave_sure",
  waits: (r) => r.part === "effect" && r.kind === "cism" && !["confirmed", "cancelled", "replaced"].includes(r.state),
  // The week that waits says itself which it is; without one it is the week of the day.
  input: (_p, row, day) => { const cut = row?.about.indexOf("|") ?? -1; return { teacher: cut > 0 ? row!.about.slice(0, cut) : row?.student.startsWith("teacher:") ? row.student.slice(8) : TEACHER, week: mondayOf(row?.day || day) }; },
  there: (job) => { const o = cismModel(job).weekObject; return o ? { what: "cism_week", object: o.slice("cism_week:".length) } : null; },
  leave: (i) => { const object = weekOf(i); return object ? { what: "week", object } : null; },
  next: (job) => {
    const { desk } = job, now = weekOf(job.input), next = oldestOpenWeek((desk.board?.unfinished ?? []).filter((u) => u.object !== now), (o) => desk.isLeft("week", o));
    return next ? { word: "cism", go: () => void desk.openJob("cism", job.subject, next) } : null;
  },
  presses: { approve_text: (job) => saveCismWeek(job) },
  draw: drawCism,
  words: CISM_WORDS,
};

export default face;

/**
 * The face of "next_time" (R18 to R21, R5 to R7, R89, R92 of jobs.md): the stop on the way (IDEAS.md, "Next time"). Above, the evenings until
 * the homework is due, lit as far as the work reaches; in the middle the next sections of the pupil's book, where he presses the last one that goes
 * home; beneath, right above the main key, the slip that parents and pupil read. It only draws: what is known and what a press does stands in
 * model/next-time.ts.
 */
import type { Press } from "../../contract/messages/press.ts";
import { speaksOf } from "../../contract/job/speaks-of.ts";
import { TEXT_LIMIT } from "../../contract/rules.ts";
import type { HomeworkHow } from "../../contract/vocabulary.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import { roomOf, sheets, type Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { icon } from "../views/plate.ts";
import { whySlip } from "../views/why.ts";
import { knows } from "../words.ts";
import { addSentence, amountOf, beganWith, beginWith, canTakeBack, dayText, dueOn, fill, fix, give, inSight, isWriting, keptHisWords, lastHomework, nameIn, leaveOne, seen, setDay, stoppedRule, turnHow, upTo, whyProposed, without, write, type DayKind, type Evening, type Plate, type Run, type Seen, type Tag } from "./model/next-time.ts";

const SIGN = "M4 21V3h11v18M4 21h16M15 5l5 2v14M12 12v1.5", PEN = "M4 20l1-4L16 5l3 3L8 19l-4 1M14 7l3 3", BACK = "M9 6L4 11l5 5M4 11h10a5 5 0 0 1 0 10h-3";
const KINDS: readonly DayKind[] = ["closed", "extra_lesson", "as_usual"], KIND_WORD: Readonly<Record<DayKind, string>> = { closed: "closed", extra_lesson: "lesson_day", as_usual: "as_usual" };
const one = (n: number): string => String(Math.round(n * 10) / 10);
type Say = (code: string, fill?: Readonly<Record<string, string | number>>) => string;
const plain = (id: string, text: Child, press: () => void, more: Record<string, unknown> = {}): Node0 => h("button", { key: id, type: "button", class: "nt-key", "data-press": id, ...more, press: () => { if (more["aria-disabled"] !== "true") press(); } }, h("span", null, text));

/** How a line is to be done, in one short word: that of the pair he writes most, or each of them. */
const HOW_WORD: Readonly<Record<HomeworkHow, string>> = { solve: "hw_how_solve", correct: "hw_how_correct", preview: "hw_how_preview", preview_video: "hw_how_video" };
const howWord = (hows: readonly HomeworkHow[], w: Say): string => hows.map((x) => w(HOW_WORD[x])).join("·");

/** What a press beside the homework has come to, there where it was pressed. */
function became(job: OpenJob, tap: string, kept: string, what: (p: Press) => string): Child {
  const { desk } = job, said = tap ? desk.said.get(tap) : undefined, a = said?.answer;
  if (!said) return null;
  if ((said.how === "refused" || said.how === "question") && a && "code" in a) return h("p", { class: "nt-warn", role: "status" }, desk.word(knows(a.code) ? a.code : "any_other"));
  return said.how === "kept" ? h("p", { role: "status" }, `${desk.word(kept)}: `, h("b", null, what(said.press))) : null;
}

// ---- The evenings --------------------------------------------------------------------------------------------------

/** Is it enough: in items, in evenings at the pupil's pace, and against the evenings there are. */
function enough(s: Seen, w: Say): Child {
  const days = s.free === null ? "" : s.free === 0 ? w("next_time.no_free_day") : w("next_time.free_days_n", { n: s.free });
  if (s.text === "") return h("p", { class: "nt-sum" }, h("span", null, days));
  const spare = s.need === null || s.free === null ? 0 : Math.floor(s.free - s.need + 0.001);
  return h("p", { class: s.over > 0 ? "nt-sum over" : "nt-sum" }, h("b", null, amountOf(s.count, s.unknown, w)),
    s.need !== null && h("span", null, w(s.unknown ? "next_time.evenings_least" : "next_time.evenings_n", { n: one(s.need) })), h("span", null, days),
    s.need !== null && s.free !== null && s.free > 0 && (s.over > 0.05 ? h("strong", null, w("next_time.over_n", { n: one(s.over) })) : !s.unknown && spare > 0 && h("strong", null, w("next_time.spare_n", { n: spare }))),
    s.need === null && s.count > 0 && h("small", null, w("next_time.pace_unknown")));
}
/** For whom a day is another one than usual. */
const whose = (d: Evening, w: Say): string => (d.what !== "closed" && d.kind === "as_usual" ? "" : w(d.scope === "student" ? "next_time.for_pupil" : "next_time.for_all"));
function evening(job: OpenJob, s: Seen, d: Evening, w: Say): Node0 {
  const shut = d.what === "closed" && !d.due, narrow = job.desk.kind === "phone" || s.evenings.length > 7, open = job.typed.get("open_day") === d.day, what = w(d.what === "closed" ? "closed" : d.what === "lesson" ? "lesson_day" : "next_time.ordinary_day"), wait = job.held(`calendar_day:${d.day}|all`) || job.held(`calendar_day:${d.day}|${job.pupil}`);
  return h("button", { key: d.day, type: "button", class: ["nt-day", d.what, d.due && "due", d.free && "free", d.due && s.over > 0.05 && "burns", open && "open", wait && "waits"].filter(Boolean).join(" "), "data-press": `day:${d.day}`, "aria-expanded": String(open),
    "aria-label": [`${dayText(d.day)} ${w(d.weekday)}`, what, whose(d, w), d.due ? w("next_time.due_flag") : "", d.light > 0 ? w("next_time.lit") : "", wait ? w(wait) : ""].filter(Boolean).join(", "),
    css: { "--light": Math.round(d.light * 100) / 100 }, press: () => { job.typed.set("open_day", open ? "" : d.day); job.desk.touch(); } },
    h("small", null, job.desk.kind === "phone" ? w(d.weekday).slice(0, 2) : w(d.weekday)), h("b", null, String(Number(d.day.slice(8)))), h("i", null, shut && h("em", null, narrow ? w("next_time.shut_short") : what)),
    h("span", null, d.due ? w("next_time.due_flag") : shut ? (narrow ? w(d.scope === "student" ? "next_time.pupil_short" : "next_time.all_short") : whose(d, w)) : d.what === "ordinary" ? "" : what));
}
/** What he can do with the day he has pressed: the homework until then, or the day itself another one. */
function dayKeys(job: OpenJob, s: Seen, w: Say): Child {
  const d = s.evenings.find((x) => x.day === job.typed.get("open_day"));
  if (!d) return null;
  const all = (job.typed.get("day_scope") ?? (d.scope === "all" ? "all" : "pupil")) === "all", choice = s.c.due_choices.find((x) => x.day === d.day), off = s.loose ? {} : { "aria-disabled": "true" }, wait = !job.ready || !s.loose && s.phase !== "stored" ? { "aria-disabled": "true" } : {};
  const now = d.what === "closed" ? "closed" : d.kind === "extra_lesson" ? "extra_lesson" : "as_usual";
  const others = d.due ? s.c.due_choices.filter((x) => x.what === "lesson" && x.day !== s.due).slice(0, 3) : [];
  return h("div", { key: "panel", class: "nt-panel" },
    h("div", { class: "nt-keys" }, h("p", null, h("b", null, `${dayText(d.day)} ${w(d.weekday)}`), " ", [w(d.what === "closed" ? "closed" : d.what === "lesson" ? "lesson_day" : "next_time.ordinary_day"), whose(d, w)].filter(Boolean).join(", "), choice?.no_free_day && h("strong", null, w("next_time.no_free_day"))),
      !d.due && choice && plain(`due:${d.day}`, w("next_time.due_this"), () => dueOn(job, d.day), { class: "nt-key first", ...off }), others.map((x) => plain(`due:${x.day}`, w("next_time.due_until", { day: `${dayText(x.day)} ${w(x.weekday)}` }), () => dueOn(job, x.day), off))),
    h("div", { class: "nt-keys" }, KINDS.filter((k) => k !== now && !(k === "extra_lesson" && d.what === "lesson")).map((k) => plain(`set-day:${d.day}:${k}`, w(KIND_WORD[k]), () => setDay(job, d.day, k, all), wait)),
      h("span", { class: "nt-scope" }, (["pupil", "all"] as const).map((x) => plain(`scope:${x}`, w(x === "pupil" ? "next_time.for_pupil" : "next_time.for_all"), () => { job.typed.set("day_scope", x); job.desk.touch(); }, { "aria-pressed": String(all === (x === "all")) })))));
}
function wall(job: OpenJob, s: Seen, w: Say): Node0 {
  const { c } = s, moved = c.next_lesson !== "" && s.due !== c.next_lesson;
  return h("section", { key: "wall", class: s.evenings.length > 7 ? "nt-wall long" : "nt-wall", "aria-label": w("next_time.windows"), "data-n": 0 },
    h("div", { class: "nt-over" }, enough(s, w), moved && s.loose && plain(`due:${c.next_lesson}`, w("next_time.due_next", { day: dayText(c.next_lesson) }), () => dueOn(job, c.next_lesson))),
    c.next_lesson === "" && h("p", { class: "nt-warn" }, w("next_time.no_next_lesson")),
    h("div", { class: "nt-days" }, s.evenings.map((d) => evening(job, s, d, w))),
    dayKeys(job, s, w), became(job, job.typed.get("last_day_tap") ?? "", "next_time.day_updated", (p) => (p.do !== "set_day" ? "" : `${dayText(p.day)} ${w(s.evenings.find((d) => d.day === p.day)?.weekday ?? "")} ${w((KIND_WORD as Readonly<Record<string, string>>)[p.kind] ?? p.kind)}, ${w(p.student ? "next_time.for_pupil" : "next_time.for_all")}`)));
}

// ---- The way through the book -----------------------------------------------------------------------------------------

function plate(job: OpenJob, s: Seen, p: Plate, w: Say): Node0 {
  const count = p.items === null ? w("next_time.items_unknown") : w(p.open ? "next_time.left_over" : "next_time.items_n", { n: p.items });
  return h("button", { key: p.unit, type: "button", class: ["nt-plate", p.open && "open", p.alone && "alone", p.in && "in", p.stop && "stop"].filter(Boolean).join(" "), "data-press": `line:${p.unit}`, "aria-pressed": String(p.in), "aria-disabled": s.loose ? undefined : "true",
    "aria-label": [p.label, count, p.stop ? w("next_time.up_to_here") : "", s.unread ? w("next_time.units_not_read") : ""].filter(Boolean).join(", "), press: () => (p.alone ? leaveOne : upTo)(job, p.unit), hold: () => leaveOne(job, p.unit) },
    h("span", null, h("b", null, p.title), h("small", null, p.items === null ? "?" : count)), p.stop && h("i", null, w("next_time.up_to_here")));
}
/** One small unit is one row: its name, which is a name and nothing to press, and its sections. Where the next lesson begins lies the ball. */
const run = (job: OpenJob, s: Seen, r: Run, w: Say): Node0 => h("li", { key: r.plates[0]!.unit, class: r.whole ? "whole" : "" },
  h("h3", { class: "nt-name" }, h("b", null, r.title), r.here && h("small", null, h("i", { class: "nt-ball", "aria-hidden": "true" }), w("next_time.begins"))),
  // One unit given whole is one long plate on one base, with the seams of its sections in it.
  h("div", r.whole ? { css: { "--n": Math.min(r.plates.length, job.desk.kind === "phone" ? 3 : 5) } } : null, r.plates.map((p) => plate(job, s, p, w)), r.whole && h("i", { key: "whole", class: "nt-whole" }, [w("next_time.whole_unit"), r.plates.some((p) => p.stop) ? w("next_time.up_to_here") : ""].filter(Boolean).join(" · "))));
/** Slips that stick in the bed below the way: tests with open wrong answers, papers nobody has marked, the next preview. One press takes one along or puts it back. */
function tag(job: OpenJob, s: Seen, t: Tag, w: Say): Node0 {
  const how = t.hows.length === 1 && t.hows[0] === "solve" ? w("next_time.not_marked") : howWord(t.hows, w), n = t.items === null ? "" : t.is === "open" && t.hows.join() === "correct" ? w("next_time.wrong_n", { n: t.items }) : t.items > 0 ? w("next_time.items_n", { n: t.items }) : "";
  return h("button", { key: t.unit, type: "button", class: `nt-tag ${t.is}${t.in ? " in" : ""}`, "data-press": `line:${t.unit}`, "aria-pressed": String(t.in), "aria-disabled": s.loose ? undefined : "true", "aria-label": [t.label, how, n, t.again ? w("next_time.again") : ""].filter(Boolean).join(", "), press: () => leaveOne(job, t.unit) },
    h("b", null, t.short), h("small", null, h("em", null, how), n && h("span", null, n), t.again && h("strong", null, w("next_time.again"))));
}
function tags(job: OpenJob, s: Seen, w: Say): Child {
  const all = job.typed.get("more_ready") === "yes", some = all ? s.tags : inSight(s.tags), more = s.tags.length - inSight(s.tags).length;
  return s.tags.length > 0 && h("section", { key: "tags", class: "nt-tags", "aria-label": w("next_time.ready") }, h("h3", null, w("next_time.ready")), h("div", null, some.map((t) => tag(job, s, t, w))),
    more > 0 && plain("more-ready", all ? w("next_time.fewer_lines") : w("next_time.more_ready", { n: more }), () => { job.typed.set("more_ready", all ? "" : "yes"); job.desk.touch(); }, { "aria-expanded": String(all) }));
}
/** What the page must say of the choice beside the slip: a rule that stands still, why it proposed so, where it could not count. */
function notes(job: OpenJob, s: Seen, w: Say): Child {
  const { c } = s, { desk } = job, stop = stoppedRule(job), revealed = job.typed.get("reveal_proposal") ?? "", reason = whyProposed(job, c), next = beganWith(job, c), nextTap = job.typed.get("last_next_tap") ?? "", drafts = s.phase === "draft" && !s.blind && !s.stopped, wait = job.held(`student_book:${c.student_book}`);
  const own = [
    whySlip(desk, nextTap),
    next ? (wait ? h("p", { class: "nt-note" }, w(wait)) : h("div", { class: "nt-note" }, became(job, next.tap, "next_time.next_updated", () => next.title), next.back !== "" && plain(`next:${next.back}`, w("next_time.take_back"), () => beginWith(job, next.back)))) : null,
    s.unread && h("p", { class: "nt-note nt-warn" }, w("next_time.units_not_read")),
    c.book_error === "book_not_in_use" && h("p", { class: "nt-note nt-warn" }, w("next_time.no_book")),
    s.phase === "draft" && stop && h("div", { class: "nt-note" }, h("p", { class: "nt-warn" }, `${w("next_time.stopped_rule")}: ${knows(stop.fault) ? w(stop.fault) : stop.fault}`), plain("start-rule", w("start_rule"), () => desk.startRule(stop))),
    drafts && !stop && c.proposal?.after_excuse && h("p", { class: "nt-note" }, w(c.proposal.after_excuse === "more" ? "next_time.after_excuse_more" : "next_time.after_excuse_same")),
    drafts && knows(reason) && h("p", { class: "nt-note nt-why" }, w(reason)),
    revealed !== "" && desk.why?.tap !== job.tap && h("p", { class: "nt-note" }, w("next_time.show_proposal", { n: revealed })),
    keptHisWords(job) && h("p", { class: "nt-note nt-warn" }, w("next_time.text_is_own")),
  ].filter(Boolean);
  return own.length > 0 && h("div", { key: "notes", class: "nt-notes", role: "status" }, own);
}
function book(job: OpenJob, s: Seen, w: Say): Child {
  const { c } = s, shown = job.typed.get("where_next") === "yes", open = job.typed.get("whole_book") === "yes", wait = !job.ready || job.held(`student_book:${c.student_book}`) !== "";
  if (c.order.length === 0) return null;
  // Another beginning is stored at once, so one slip of the thumb must not reach it: the first press opens the list, only the second one chooses.
  const lid = h("button", { key: "where-next", type: "button", class: "nt-key lid", "data-press": "where-next", "aria-expanded": String(shown), press: () => { job.typed.set("where_next", shown ? "" : "yes"); job.desk.touch(); } }, h("span", null, w("next_time.where_next"), h("small", null, c.order.find((u) => u.present)?.label ?? "")), icon(shown ? "M5 15l7-7 7 7" : "M5 9l7 7 7-7"));
  if (!shown) return h("div", { key: "book", class: "nt-book" }, lid);
  // The unit in which he is lies open, the rest of the book is folded away.
  const groups = [...Map.groupBy(c.order, (u) => u.small_title)].filter(([, units]) => open || units.some((u) => u.present));
  return h("div", { key: "book", class: "nt-book" }, lid, h("p", null, w("next_time.stored_at_once")),
    groups.map(([title, units]) => h("section", { key: units[0]!.key }, h("h4", null, title), h("div", { class: "nt-keys" }, units.map((u) => plain(`next:${u.key}`, [title && u.label.startsWith(`${title}, `) ? u.label.slice(title.length + 2) : u.label, h("small", null, u.present ? w("next_time.here_now") : u.state === "" ? w("next_time.no_result") : w(u.state))], () => beginWith(job, u.key), { class: u.present ? "nt-key at" : "nt-key", ...(wait || u.present || c.student_book === "" ? { "aria-disabled": "true" } : {}) }))))),
    plain("whole-book", w("next_time.whole_book"), () => { job.typed.set("whole_book", open ? "" : "yes"); job.desk.touch(); }, { "aria-expanded": String(open) }));
}
const past = (s: Seen, w: Say): Child => h("p", { key: "past", class: "nt-past" }, h("b", null, w("next_time.last_three")), s.c.past.length === 0 ? h("span", null, w("next_time.no_past")) : s.c.past.map((p) => h("span", { key: p.key }, `${dayText(p.due_on)} ${amountOf(p.item_count, p.unknown_items, w)} `, h("b", null, p.excused ? w(p.absent_reason && knows(p.absent_reason) ? p.absent_reason : "excused") : `${p.done_percent}%`))));

/** One line, and nothing to press: what became of the last homework, and the day that says so; where nobody knows, why not. */
function lastLine(job: OpenJob, w: Say): Child {
  const r = lastHomework(job);
  if (!r) return null;
  const day = r.day === "" ? "" : dayText(r.day), said = (what: string, from: string): Child => h("p", { key: "last", class: "nt-past nt-last" }, h("b", null, w("next_time.last_hw")), h("span", null, h("b", null, what), ` ${from}`));
  if (r.is === "excused") return said(w("hw_excuse"), day && w("next_time.last_checked", { day }));
  if (r.is === "unknown") return said(w("next_time.last_unknown"), w(r.cause === "no_next_lesson" ? "next_time.last_no_lesson" : r.cause === "absent" ? "next_time.last_absent" : "next_time.last_no_grade", { day }));
  const share = r.percent === "" ? "" : w("hw_seal_share", { n: r.percent }).replace(" %", "\xa0%");
  return said([/^[0-5]$/.test(r.grade) ? w(`hw_grade_${r.grade}`) : "", share].filter(Boolean).join(" · "), w(r.by === "check" ? "next_time.last_checked" : "next_time.last_from_record", { day }));
}

// ---- The slip ----------------------------------------------------------------------------------------------------------

/** Yellow while it is in his hand and pressed again it is his; red once the store has it. */
function stamp(job: OpenJob, s: Seen, w: Say): Child {
  if (s.phase === "stored") return h("div", { key: "stored", class: "nt-stamp stored" }, h("b", null, w("next_time.given_stamp")), h("small", null, w("kept")));
  if (s.phase !== "hand") return null;
  const line = job.desk.outbox.line, inside = [h("b", null, w("next_time.given_stamp")), h("small", null, w(line ? "next_time.not_stored" : "next_time.here_only"))];
  return canTakeBack(job) ? h("button", { key: "given", type: "button", class: "nt-stamp given", "data-press": "nt:take-back", press: () => job.desk.takeBack() }, inside, h("span", null, icon(BACK), w("next_time.take_back"))) : h("div", { key: "given", class: "nt-stamp given" }, inside);
}
/** The slip as it goes out. A long one keeps its day and its newest lines in sight, and says how many lie between; one press shows them all. */
function reading(job: OpenJob, s: Seen, w: Say): Child {
  const own = s.phase !== "hand" && s.phase !== "stored" && s.sentence !== "", lines = s.text.split("\n").slice(0, own ? -1 : undefined), asked = job.tap !== "" && job.desk.why?.tap === job.tap;
  const phone = job.desk.kind === "phone", keep = asked ? (phone ? 1 : 3) : phone ? 2 : 5, more = lines.length - 1 - keep, all = job.typed.get("all_lines") === "yes", named = s.loose ? [...s.units].map((unit) => ({ unit, label: s.c.lines.find((l) => l.unit === unit)?.label ?? nameIn(s.c, s.c.order.find((u) => u.key === unit)?.label ?? "") })).filter((x) => x.label !== nameIn(s.c, "")) : [];
  const p = (key: string, some: readonly string[]): Child => {
    const out: Node0[] = [];
    let plainly: string[] = [];
    const flush = (): void => { if (plainly.length > 0) out.push(h("p", { key: `${key}:${out.length}`, class: "nt-text" }, plainly.join("\n"))); plainly = []; };
    for (const raw of some) {
      const at = named.find((x) => speaksOf(raw, x.label, s.c.main_book));
      if (!at) { plainly.push(raw); continue; }
      flush();
      const now = s.hows.get(at.unit) ?? ["solve"];
      // The flap on the line: each press turns it to the next way, as the boards of a station do, and the line reads so at once.
      out.push(h("div", { key: `how:${at.unit}`, class: "nt-line" }, h("p", { class: "nt-text" }, raw), h("button", { type: "button", class: now.join() === "solve" ? "nt-flap" : "nt-flap turned", "data-press": `how:${at.unit}`, "aria-label": `${at.label}: ${howWord(now, w)}. ${w("next_time.how_turn")}`, press: () => turnHow(job, at.unit), hold: () => turnHow(job, at.unit, true) }, h("span", { key: now.join() }, howWord(now, w)))));
    }
    flush();
    return out;
  };
  if (more < 2) return p("text", lines);
  const key = plain("all-lines", all ? w("next_time.fewer_lines") : w("next_time.more_lines", { n: more }), () => { job.typed.set("all_lines", all ? "" : "yes"); job.desk.touch(); }, { class: "nt-key lines", "aria-expanded": String(all) });
  return all ? [p("text", lines), key] : [h("div", { key: "head", class: "nt-head" }, p("day", lines.slice(0, 1)), key), p("text", lines.slice(-keep))];
}
function editor(job: OpenJob, s: Seen, w: Say): Child {
  const room = roomOf(s.text, TEXT_LIMIT, "width");
  return [h("textarea", { key: "text", rows: Math.min(9, Math.max(3, s.text.split("\n").length + 1)), "data-field": "text", "aria-label": w("next_time.text"), spellcheck: "false", value: s.text, input: (v) => write(job, v) }),
    h("p", { key: "room", class: room.n > room.of ? "room over" : "room" }, `${w("room_left")} ${room.n} / ${room.of}`, room.n > room.of && h("b", null, w("text_too_long"))),
    h("div", { key: "keys", class: "nt-keys" }, plain("write-done", w("next_time.write_done"), () => fix(job, false), { class: "nt-key first" }))];
}
/** The way on, under the same thumb: to one who is here and has no homework yet. */
function onward(job: OpenJob, w: Say): Child {
  const left = without(job), next = left[0], { desk } = job;
  if (!next) return h("p", { key: "all", class: "nt-all" }, w("next_time.all_given"));
  return h("button", { key: "on", type: "button", class: "yellow nt-on", "data-press": "next-pupil", press: () => void desk.openJob(job.face.kind, next.key, face.input(next, undefined, job.day)) }, h("span", { class: "face" }, w("next_time.next_who", { who: next.name }), h("small", null, w("next_time.still_n", { n: left.length }))));
}
function slip(job: OpenJob, s: Seen, w: Say): Node0 {
  const { c } = s, writing = isWriting(job) && s.phase !== "hand", was = c.existing, given = s.phase === "hand" || s.phase === "stored";
  const pen = plain("write", [icon(PEN), h("small", null, w("next_time.write"))], () => fix(job, true), { class: "nt-key pen", ...(s.unread || s.phase === "declined" ? { "aria-disabled": "true" } : {}) });
  const body: Child = s.phase === "declined" ? h("div", { key: "none", class: "nt-none" }, h("p", null, h("b", null, w("next_time.declined_today"))), plain("undo-declined", w("next_time.undo_declined"), () => job.desk.leave("homework", `${job.pupil}|${job.day}`, job.pupil, false)))
    : writing ? editor(job, s, w)
    : s.blind ? h("div", { key: "blind", class: "nt-none" }, h("p", null, w("choose_first")), h("div", { class: "nt-keys" }, h("button", { type: "button", class: "yellow", "data-press": "fill", press: () => fill(job, false) }, h("span", { class: "face" }, w("fill"))), plain("paper-first", w("on_paper_first"), () => fill(job, true))))
    : h("div", { key: "read", class: "nt-read" }, s.text === "" ? h("p", { class: "nt-empty" }, w("next_time.press_last")) : reading(job, s, w));
  return h("section", { key: "slip", class: `nt-slip ${s.phase}`, "aria-label": w("next_time.readers"), "data-n": 1 },
    s.phase === "fixing" && was ? h("h3", null, h("small", null, w("next_time.changed_here")), w("next_time.was_given", { n: amountOf(was.item_count, s.was_unknown, w), day: dayText(was.due_on) })) : null,
    was?.copied === 1 && s.phase === "draft" && h("p", { class: "nt-was" }, `${w("from_old_records")}: ${was.text}`),
    body,
    !writing && !s.blind && s.phase !== "declined" && h("div", { key: "row", class: given ? "nt-row given" : "nt-row" }, given ? [stamp(job, s, w), s.phase === "stored" && pen, onward(job, w)] : [
      h("input", { key: "say", type: "text", autocomplete: "off", maxlength: 160, "data-field": "say", "aria-label": w("next_time.say"), placeholder: w("next_time.say"), value: s.sentence, ...(s.unread ? { disabled: true } : {}), input: (v) => addSentence(job, v) }), pen]));
}

function draw(job: OpenJob): Child {
  const s = seen(job), w: Say = (code, f) => job.desk.word(code, f);
  if (!s) return sheets(job);
  return h("article", { key: "nt", class: `sheet nt ${s.phase}${s.blind ? " blind" : ""}${job.tap !== "" && job.desk.why?.tap === job.tap ? " asked" : ""}` }, wall(job, s, w),
    h("section", { key: "way", class: "nt-way", "aria-label": w("next_time.book_order"), "data-n": 2 }, lastLine(job, w), notes(job, s, w), h("ul", { class: "nt-plates" }, s.runs.map((r) => run(job, s, r, w))), tags(job, s, w), book(job, s, w), past(s, w)), slip(job, s, w));
}

const face: Face = {
  kind: "next_time",
  sign: SIGN,
  // From the last part of the lesson, today's record, until homework is given or declined.
  waits: (r) => r.part === "record",
  input: (p, row, day) => {
    if (!p) return null;
    const given = p.rest.find((r) => r.part === "homework" && r.state === "given" && r.day > day);
    if (row?.part === "record" && (row.day !== day || given)) return null;
    if (row) return row.part === "homework" && row.day > day ? { student: p.key, day, homework: row.key } : { student: p.key, day };
    return given ? { student: p.key, day, homework: given.key } : { student: p.key, day };
  },
  // Once homework is given, "not this time" would say the opposite beside it.
  leave: (i) => (typeof i["student"] === "string" && typeof i["day"] === "string" && i["homework"] === undefined ? { what: "homework", object: `${i["student"]}|${i["day"]}` } : null),
  draw,
  presses: { set_homework: give },
  words: {
    "next_time.for_all": ["All pupils", "전체"],
    "next_time.for_pupil": ["This pupil", "이 학생만"],
    "next_time.all_short": ["All", "전체"],
    "next_time.shut_short": ["Off", "휴원"],
    "next_time.pupil_short": ["Pupil", "이 학생"],
    "next_time.evenings_n": ["{n} days of work", "{n}일치"],
    "next_time.evenings_least": ["at least {n} days of work", "{n}일치 이상"],
    "next_time.free_days_n": ["{n} free days", "빈 날 {n}일"],
    "next_time.spare_n": ["{n} days empty", "{n}일은 비어요"],
    "next_time.over_n": ["{n} days too much", "{n}일 넘쳐요"],
    "next_time.pace_unknown": ["Too few checked homeworks to say for how many days", "지난 숙제가 적어 며칠치인지 모름"],
    "next_time.lit": ["work on this evening", "숙제 하는 날"],
    "next_time.due_flag": ["due", "까지"],
    "next_time.due_this": ["Due on this day", "이 날까지"],
    "next_time.due_until": ["Due {day}", "{day}까지"],
    "next_time.due_next": ["Due {day}, next lesson", "다음 수업 {day}까지로"],
    "next_time.day_updated": ["Day updated", "날짜를 바꿨습니다"],
    "next_time.no_next_lesson": ["No lesson in the next 28 days. Press a day.", "28일 안에 수업이 없습니다. 날을 눌러 주세요."],
    "next_time.up_to_here": ["Up to here", "여기까지"],
    "next_time.left_over": ["{n} still open", "남은 {n}문항"],
    "next_time.how_turn": ["Press to turn it to the next way, hold to go back", "누르면 다음 방식, 길게 누르면 처음으로"],
    "next_time.ready": ["Ready to go along", "함께 낼 것"],
    "next_time.not_marked": ["Not marked", "채점 전"],
    "next_time.wrong_n": ["{n} wrong", "틀린 {n}문항"],
    "next_time.again": ["Not done last time", "지난번 안 함"],
    "next_time.more_ready": ["{n} more", "{n}개 더 보기"],
    "next_time.begins": ["Next lesson", "다음 시간"],
    "next_time.where_next": ["Where the next lesson starts", "다음 시간 시작할 곳"],
    "next_time.here_now": ["here now", "지금 여기"],
    "next_time.stored_at_once": ["Press another section: it is saved at once.", "다른 단계를 누르면 바로 저장됩니다."],
    "next_time.whole_unit": ["The whole unit", "소단원 전체"],
    "next_time.whole_book": ["Whole book", "교재 전체"],
    "next_time.no_result": ["Not started", "아직 전"],
    "next_time.next_updated": ["Next unit updated", "다음 진도를 바꿨습니다"],
    "next_time.no_book": ["No book in use", "사용 중인 교재 없음"],
    "next_time.no_past": ["None checked yet", "아직 없음"],
    "next_time.after_excuse_same": ["Absent last time: the same homework again", "지난번 결석이라 같은 숙제를 다시 제안"],
    "next_time.after_excuse_more": ["Told us on the day: the same homework and two more small units", "당일 연락이라 같은 숙제에 소단원 2개를 더 제안"],
    "next_time.stopped_rule": ["Proposal rule stopped", "분량 제안 멈춤"],
    "next_time.show_proposal": ["Proposal was: {n}", "제 제안은 {n}이었습니다"],
    "next_time.text_is_own": ["This text is yours now; this press did not change it.", "직접 고친 글이라 그대로 두었습니다."],
    "next_time.units_not_read": ["Today's homework could not be read yet; it cannot be changed.", "오늘 낸 숙제를 아직 못 읽어 바꿀 수 없습니다."],
    "next_time.readers": ["Parents and pupil read", "학부모님과 학생이 읽는 글"],
    "next_time.more_lines": ["{n} more lines", "{n}줄 더 보기"],
    "next_time.fewer_lines": ["Shorter", "줄여 보기"],
    "next_time.press_last": ["Press the last step that goes home", "숙제로 낼 마지막 단계를 누르세요"],
    "next_time.say": ["Add a sentence", "덧붙일 말"],
    "next_time.write": ["Edit", "고치기"],
    "next_time.write_done": ["Done", "다 고침"],
    "next_time.given_stamp": ["Given", "숙제 냄"],
    "next_time.not_stored": ["Not saved yet", "저장 전"],
    "next_time.here_only": ["Only on this device", "이 기기에만"],
    "next_time.take_back": ["Take back", "되돌리기"],
    "next_time.changed_here": ["Changed, not saved yet", "고침, 저장 전"],
    "next_time.was_given": ["Given: {n}, due {day}", "낸 숙제: {n}, {day}까지"],
    "next_time.given_already": ["Already given", "이미 냈습니다"],
    "next_time.old_text": ["old text", "전의 글"],
    "next_time.new_text": ["new text", "고친 글"],
    "next_time.next_who": ["Next: {who}", "다음 {who}"],
    "next_time.still_n": ["{n} without homework", "아직 {n}명"],
    "next_time.all_given": ["Everyone has homework", "모두 숙제를 받았습니다"],
    "next_time.declined_today": ["No homework for this lesson", "이번 수업은 숙제 없음"],
    "next_time.undo_declined": ["Give homework after all", "숙제 내기"],
  },
};
export default face;

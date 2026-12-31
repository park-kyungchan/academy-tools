/**
 * The face of `lesson_steps` (R77 to R80, R92 of jobs.md): the stair of a chapter (IDEAS.md, "Lesson steps"). The flight shows every unit small,
 * with its four plates and its cracks; the step he has under his thumb lies large below it. A plate goes down with one press and comes up with
 * the next; its latch falls only when the store has it. A paper sinks by steps: chosen, printed, sat; only a marked one lies flat. What stands, and every press, comes from model/lesson-steps.ts; nothing is decided here.
 */
import type { Content, UnitView } from "../../contract/job/kinds/lesson-steps.ts";
import { STUCK_LEVELS } from "../../contract/vocabulary.ts";
import { h, type Child, type Node0 } from "../dom.ts";
import type { Face } from "../frame.ts";
import type { OpenJob } from "../job.ts";
import { icon } from "../views/plate.ts";
import {
  ASK_UNIT_CAP, backStuck, canMend, clearNewStuckForm, footSays, goTo, inView, isLeft, lookedAt, lookUp, openedAnew, startMend, contentOf, cracks, DAY_RE, dailyStand, dayWord, DIGITS, effectiveAskOn, inBookOrder, isArmed, isReadable, letGo, letPaperGo, LEVEL_WORD, lookupFailed, openPrint, pressBoth, pressPaper, pressStep,
  refusedNote, sendAskStuck, sendCloseStuck, sendNoteStuck, sendReopenStuck, stateOf, stepOff, stepStand, stuckObject, syncLookupCache, unitAt, unitNo, type Crack, type DailyStand, type Lies, type SlotStand,
} from "./model/lesson-steps.ts";

type Level = (typeof STUCK_LEVELS)[number];
type Step = "preview" | "blank_test";
const STEPS: readonly Step[] = ["preview", "blank_test"];
const L = (code: string): string => `lesson_steps.${code}`;
/** From a hair to a break: the order in which a finger goes deeper. */
const DEPTHS: readonly Level[] = ["spoken_only", "partly", "nothing"];
const CRACK: Readonly<Record<Level, string>> = { spoken_only: "M11 0l3 6-5 4 2 4", partly: "M11 0l4 7-7 6 6 6-4 7", nothing: "M11 0l4 7-7 6 7 7-6 7 5 7-3 6M8 13l-6 4M15 20l5 3" };
const crack = (level: Level, mended = false): Node0 => h("svg", { class: mended ? "ls-crack mended" : `ls-crack d-${level}`, viewBox: "0 0 22 40", "aria-hidden": "true" }, h("path", { d: CRACK[mended ? "nothing" : level] }), mended && h("path", { class: "stitch", d: "M5 6h12M4 14h12M5 22h12M4 30h12" }));
const CHECK = "M5 13l4 4L19 7";
/** So many steps of the flight have room beside each other. */
const FLIGHT = { pc: 10, phone: 6 } as const;

interface Key { id: string; off?: string | undefined; pressed?: boolean; cls: string; label?: string; press: () => void }
/** A key that says why it is off, in its label too. */
const key = (job: OpenJob, k: Key, ...inside: Child[]): Node0 => h("button", {
  key: k.id, type: "button", class: k.cls, "data-press": k.id, "aria-disabled": k.off ? "true" : undefined, "aria-pressed": k.pressed === undefined ? undefined : String(k.pressed),
  "aria-label": k.off ? `${k.label ?? ""}. ${job.desk.word(k.off)}` : undefined, press: () => { if (!k.off) k.press(); },
}, ...inside);
const yellow = (job: OpenJob, k: Omit<Key, "cls"> & { label: string; cls?: string }): Node0 => key(job, { ...k, cls: `yellow ${k.cls ?? ""}` }, h("span", { class: "face" }, h("span", null, k.label), k.off && h("small", null, job.desk.word(k.off))));
const quiet = (job: OpenJob, k: Omit<Key, "cls"> & { label: string }): Node0 => key(job, { ...k, cls: "ls-quiet" }, h("span", null, k.label));
const field = (job: OpenJob, name: string, more: Record<string, unknown> = {}, after?: () => void): Node0 => h("input", { type: "text", autocomplete: "off", "data-field": name, value: job.typed.get(name) ?? "", input: (v) => { job.typed.set(name, v); after?.(); job.desk.touch(); }, ...more });
const flip = (job: OpenJob, name: string, on: boolean): void => { if (on) job.typed.set(name, "yes"); else job.typed.delete(name); job.desk.touch(); };
const fresh = (name: string): void => { setTimeout(() => { globalThis.document?.querySelector<HTMLElement>(`[data-field="${name}"]`)?.focus(); }, 60); };
/** The line belongs to the unit where he pressed, also when he comes back to it later. */
const writeAt = (job: OpenJob, unit: string | undefined): void => { if (unit) job.typed.set("stuck_unit", unit); flip(job, "stuck_open", true); fresh("stuck_concept"); };

const stepLies = (job: OpenJob, u: UnitView, step: Step): Lies => { const { is } = stepStand(job, u, step); return is === "done" ? "down" : is === "open" ? "up" : "half"; };
const lies = (job: OpenJob, u: UnitView, d: DailyStand): Lies[] => [...STEPS.map((s) => stepLies(job, u, s)), ...d.slots.map((x) => x.lies)];

// ---- The flight -------------------------------------------------------------------------------------------------

function flight(job: OpenJob, c: Content, at: UnitView, all: readonly Crack[], ready: boolean): Node0 {
  const { desk } = job, units = inBookOrder(c), room = units.length <= FLIGHT[job.size] ? FLIGHT[job.size] : FLIGHT[job.size] - 2, here = Math.max(0, units.indexOf(at)), from = units.length <= room ? 0 : Math.min(Math.max(0, here - Math.floor(room / 2)), units.length - room), seen = units.slice(from, from + room), after = units.length - from - seen.length;
  const go = (u: UnitView): void => goTo(job, u.key), looked = lookedAt(job, c), was = units.find((u) => u.key === looked), wasAt = was ? units.indexOf(was) : -1;
  // Where he looked last lies beyond the edge: then the way to it stands there by its number.
  const more = (id: string, n: number, u: UnitView | undefined, word: string, hidden: boolean): Child => n > 0 && u && (hidden && was
    ? key(job, { id, cls: "ls-more", press: () => go(was) }, unitNo(job, was.key, was.printed_no), " ", desk.word(L("was_here")))
    : key(job, { id, cls: "ls-more", press: () => go(u) }, desk.word(L(word), { n })));
  return h("div", { key: "flight", class: "ls-flight", role: "group", "aria-label": desk.word(L("the_stair")), css: { "--n": seen.length } },
    more("stair:before", from, units[from - 1], "units_before", wasAt >= 0 && wasAt < from),
    seen.map((u, i) => {
      const d = dailyStand(job, c, u, ready), up = lies(job, u, d), left = up.filter(isLeft).length, no = unitNo(job, u.key, u.printed_no), today = u.when === "today";
      const broken = all.filter((x) => x.k.unit === u.key && x.is !== "left"), worst = DEPTHS.findLast((l) => broken.some((x) => x.is !== "mended" && x.level === l)), count = broken.filter((x) => x.is !== "mended").length;
      return h("button", {
        key: u.key, type: "button", class: ["ls-step", u === at && "ls-at", u.when === "ahead" && "ls-ahead"].filter(Boolean).join(" "), css: { "--i": i }, "data-press": `stair:${u.key}`, "aria-pressed": String(u === at),
        "aria-label": [no, u.title, today ? desk.word("today") : "", desk.word(L("unit_open_n"), { n: left }), count ? desk.word(L("cracks_n"), { n: count }) : "", u === was ? desk.word(L("was_here")) : ""].filter(Boolean).join(", "), press: () => go(u),
      },
        today && h("svg", { class: "ls-pawn", viewBox: "0 0 24 30", "aria-hidden": "true" }, h("circle", { cx: "12", cy: "7", r: "6" }), h("path", { d: "M12 12c-4 3-4 9-8 16h16c-4-7-4-13-8-16z" })),
        h("span", { class: "ls-minis", "aria-hidden": "true" }, up.map((x) => h("i", { class: x }))),
        h("span", { class: broken.some((x) => x.is === "due" && !x.given) ? "ls-riser due" : "ls-riser" }, h("b", null, no || "·"), worst ? crack(worst) : broken.length > 0 && crack("nothing", true), u === was && h("small", { class: "ls-was" }, desk.word(L("was_here")))));
    }),
    more("stair:after", after, units[from + room], "units_after", wasAt >= from + room));
}

// ---- The step under his thumb -------------------------------------------------------------------------------------

function stepCell(job: OpenJob, u: UnitView, step: Step, ready: boolean): Node0 {
  const { desk } = job, w = (code: string): string => desk.word(code), x = stepStand(job, u, step), off = stepOff(job, ready), name = w(step), id = `step:${u.key}:${step}`, armed = isArmed(job, `${u.key}:${step}`);
  const how = x.is === "done" ? w(L(step === "preview" ? "step_seen" : "step_did")) : x.is === "open" ? w(L("step_left")) : w(L("not_done_today"));
  const under = armed ? w(L("step_unsay")) : x.given ? w(x.given === "line" ? "not_sent_yet" : L("now_kept")) : x.refused ? `${w("not_saved")}` : x.is === "done" ? dayWord(job, x.day) : x.is === "not_done_today" ? w(L("step_rests")) : "";
  return h("div", { key: id, class: `ls-cell of-step ${x.is === "done" ? "down" : x.is === "open" ? "up" : "half"}${x.given ? " given" : ""}${armed ? " armed" : ""}` },
    key(job, { id: `${id}:done`, cls: "ls-plate", off, pressed: x.is === "done", label: x.refused ? `${name}, ${w("not_saved")}: ${w(x.refused)}` : name, press: () => pressStep(job, u, step, true) },
      h("span", { class: "ls-top" }, h("b", null, name), h("small", { class: "ls-so" }, !armed && !x.refused && [h("i", null, how), " "], under && h("i", null, under)))),
    x.is === "done"
      ? h("i", { key: "latch", class: "ls-latch", "aria-hidden": "true" })
      : key(job, { id: `${id}:not_done`, cls: "ls-not", off: off || (x.is === "not_done_today" && !x.own ? "kept" : ""), pressed: x.is === "not_done_today", label: `${name}, ${w("step_not_done")}`, press: () => pressStep(job, u, step, false) }, h("span", null, w("step_not_done"))));
}

/** Chosen, printed, marked: three words, one for each. */
const SLOT_WORD: Readonly<Record<SlotStand["is"], string>> = { scored: "so_marked", ungraded: "so_to_mark", out: "so_printed", registered: "so_chosen", kept: "so_chosen", waiting: "daily_waiting", refused: "daily_failed", ready: "step_left", needs_number: "needs_number" };
function slotWords(job: OpenJob, x: SlotStand): string {
  const w = (code: string): string => job.desk.word(code);
  return x.is === "refused" ? `${w(L("daily_failed"))}: ${w(x.code)}` : w(L(SLOT_WORD[x.is]));
}
/** A paper on the tread. With a number that is known one press takes it; without one the press asks for the number. */
function paperCell(job: OpenJob, u: UnitView, x: SlotStand, d: DailyStand, ready: boolean): Node0 {
  const { desk } = job, w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill), name = w(x.level), armed = isArmed(job, `${u.key}:${x.level}`), chosen = d.toPrint.includes(x), asks = x.open && !x.sure;
  const id = chosen ? `put_back:${u.key}:${x.level}` : asks ? `number:${u.key}:${x.level}` : `daily:${u.key}:${x.level}`, off = asks ? (!ready ? job.why || "being_made_ready" : x.off === "line_away" ? x.off : "") : x.open ? x.off : "";
  const words = armed ? w(L("paper_let_go")) : slotWords(job, x);
  const inside = h("span", { class: "ls-top" }, !armed && !off && x.is !== "refused" && h("small", null, w("daily_test")), h("b", null, name), h("small", { class: "ls-so" }, h("i", null, off ? w(off) : words), x.is === "scored" && icon(CHECK)));
  const cls = `ls-cell of-paper ${x.lies}${x.is === "waiting" ? " given" : ""}${armed ? " armed" : ""}`;
  return h("div", { key: `daily:${u.key}:${x.level}`, class: cls },
    x.open || chosen
      ? key(job, { id, cls: "ls-plate", off, pressed: x.open ? false : true, label: `${w("daily_test")} ${name}`, press: () => { if (chosen) letPaperGo(job, u, x, ready); else if (asks) flip(job, "numbers_open", true); else pressPaper(job, u, x); } }, inside)
      // Printed, sat or marked: nothing is left to press here. What is still to come is told by its height and its word.
      : h("div", { class: "ls-plate" }, inside));
}

function tread(job: OpenJob, c: Content, u: UnitView, here: readonly Crack[], ready: boolean): Node0 {
  const { desk } = job, w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill), d = dailyStand(job, c, u, ready), no = unitNo(job, u.key, u.printed_no);
  const print = d.toPrint.length > 0, names = d.toPrint.length > 1 ? w(L("couple")) : d.toPrint.map((x) => w(x.level)).join("");
  // One place between the papers: it takes both, and then it leads to their print, by name.
  const middle = print
    ? key(job, { id: `print:${u.key}`, cls: "ls-couple prints", label: w(L("print_these"), { what: names }), press: () => openPrint(job, d.toPrint.map((x) => x.paper)) }, h("span", { class: "ls-top" }, h("b", null, w(L("print_these"), { what: names }))))
    : d.both && key(job, { id: `daily:${u.key}:both`, cls: "ls-couple", off: d.bothOff, label: w("both_tests"), press: () => pressBoth(job, u, d) }, h("span", { class: "ls-top" }, h("b", null, w(L("couple")))));
  const papers = [paperCell(job, u, d.slots[0]!, d, ready), middle || h("span", { key: "rod", class: "ls-couple none", "aria-hidden": "true" }), d.slots[1] ? paperCell(job, u, d.slots[1], d, ready) : h("p", { key: "no-advanced", class: "ls-none" }, w(L("advanced_left_out")))];
  // Why a paper was not taken stands beside the plates, not in the foot alone; after "both" the line below says it.
  const says = [...(d.stopped ? [] : d.slots.filter((x) => x.is === "refused").map((x) => `${w(x.level)}: ${w(x.code)}`)), d.stopped && `${w(L("first_failed_stopped"))}: ${w(d.stopped)}`, d.same && d.slots.some((x) => x.open) && w(L("same_number"))].filter((x): x is string => Boolean(x));
  const off = ready ? "" : job.why || "being_made_ready", now = here.find((x) => x.is === "new");
  return h("section", { key: `unit:${u.key}`, class: "ls-tread", "data-today": u.when === "today" ? "true" : undefined },
    h("h3", { key: "name" }, h("b", null, no), h("span", null, u.title), h("small", null, u.when === "today" && h("strong", null, w("today")), u.page !== null && h("i", null, w(L("page_n"), { n: u.page })))),
    h("div", { key: "plates", class: "ls-plates" },
      h("div", { key: "steps", class: "ls-pair" }, STEPS.map((s) => stepCell(job, u, s, ready))),
      h("div", { key: "papers", class: "ls-papers", role: "group", "aria-label": w("daily_test") }, papers)),
    says.length > 0 && h("p", { key: "says", class: "ls-says", role: "status" }, says.join(" ")),
    // What he has just written down stands over the key, where he looks; the others below it.
    now && crackLine(job, c, now, ready, false, true),
    h("div", { key: "front", class: "ls-front" },
      key(job, { id: "stuck:new", cls: "ls-here", off, label: w("stuck_concept"), press: () => writeAt(job, u.key) }, crack("partly"), h("span", null, w(L("here_stuck")))),
      d.slots.some((x) => x.open) && quiet(job, { id: `numbers:${u.key}`, off, label: w(L("numbers")), press: () => flip(job, "numbers_open", true) })),
    here.filter((x) => x !== now).map((x) => crackLine(job, c, x, ready, false)));
}

// ---- What broke -----------------------------------------------------------------------------------------------------

function depths(job: OpenJob, idOf: (l: Level) => string, off: string, pressed: Level | undefined, press: (l: Level) => void): Node0 {
  return h("div", { key: "depths", class: "ls-slab", role: "group", "aria-label": job.desk.word(L("how_deep")) }, DEPTHS.map((l) => key(job, { id: idOf(l), cls: "ls-depth", off, ...(pressed === undefined ? {} : { pressed: pressed === l }), label: job.desk.word(LEVEL_WORD[l]), press: () => press(l) }, crack(l), h("span", null, job.desk.word(LEVEL_WORD[l])))));
}
/** No lesson day is known: he names the day himself, and until then nothing is kept. */
function askDay(job: OpenJob, c: Content, name: string): Child {
  if (c.next_lesson) return null;
  return h("label", { key: "day", class: "ls-day" }, h("span", null, job.desk.word(L("ask_day_unknown")), ". ", job.desk.word(L("pick_ask_day"))), field(job, name, { type: "date" }));
}
/** `slim`: a line of its own unit, just noted, that takes no more room than it needs. */
function crackLine(job: OpenJob, c: Content, x: Crack, ready: boolean, wide: boolean, slim = false): Node0 {
  const { desk } = job, { k } = x, w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill), closing = job.typed.get(`stuck_closing:${k.key}`) === "yes", reason = job.typed.get(`stuck_reason:${k.key}`) ?? "";
  const ended = x.is === "mended" || x.is === "left", held = job.held(stuckObject(k.key)), changes = held !== "" && job.canReplace(stuckObject(k.key)), base = !ready ? job.why || "being_made_ready" : held && !changes ? held : "", askOff = base || (DAY_RE.test(effectiveAskOn(job, c, `stuck_ask_on:${k.key}`)) ? "" : "day_missing");
  const his = job.typed.get("stuck_at") === k.key, long = [...k.concept].length > (job.size === "phone" ? 34 : 60);
  const open = !x.loose && !ended && (closing || (job.typed.has("stuck_at") ? his : wide)), done = (): void => { job.typed.delete("stuck_at"); desk.touch(); };
  const unit = c.units.find((u) => u.key === k.unit), where = [unit ? unitNo(job, unit.key, unit.printed_no) : k.unit_title].filter(Boolean).join(" "), again = k.ask_on === "" ? "" : k.ask_on <= job.day ? "" : w(L("ask_on"), { day: dayWord(job, k.ask_on) });
  const next = !ended && x.given && x.is === "asked" && c.next_lesson ? w(L("ask_on"), { day: dayWord(job, c.next_lesson) }) : again;
  const so = x.is === "mended" ? w(L("wrote_it")) : x.is === "left" ? [w(L("closed_by_him_word")), x.reason].filter(Boolean).join(": ") : x.is === "asked" ? w(L("today_so"), { level: w(LEVEL_WORD[x.level]) }) : x.is === "again" ? w(L("still_stuck")) : x.is === "new" ? [slim ? "" : w(L("found_here")), w(LEVEL_WORD[x.level])].filter(Boolean).join(" · ") : w(L("last_time"), { level: w(LEVEL_WORD[x.level]) });
  const state = x.given === "line" ? w("not_sent_yet") : x.given === "now" ? w(L("now_kept")) : x.refused ? `${w("not_saved")}: ${w(x.refused)}${x.reason ? ` (${x.reason})` : ""}` : "";
  const facts = [slim ? "" : where, so, ended ? "" : next, !ended && k.ask_unit_title && c.all_units.some((u) => u.key === k.ask_unit) && k.ask_unit !== c.current_unit ? w(L("ask_unit"), { unit: k.ask_unit_title }) : "", state].filter(Boolean).join(" · ");
  // Two lines of it are in sight; the whole of a long one with a press on it.
  const text = h("span", { class: his || closing ? "ls-line whole" : "ls-line" }, h("b", null, k.concept), h("small", null, facts));
  return h("div", { key: `stuck:${k.key}`, class: ["ls-broken", `is-${x.is}`, open && "open", x.given && "given"].filter(Boolean).join(" ") },
    h("div", { key: "head", class: "ls-head" },
      crack(x.level, x.is === "mended"),
      x.loose || ended || (open && (his || closing || !long)) ? text : key(job, { id: `stuck:open:${k.key}`, cls: "ls-take", off: base, label: k.concept, press: () => { job.typed.set("stuck_at", k.key); desk.touch(); } }, text),
      !open && (x.back ? quiet(job, { id: `stuck:back:${k.key}`, label: w(L("take_back")), press: () => backStuck(job, k.key) })
        : ended && !x.given ? quiet(job, { id: `stuck:reopen:${k.key}`, off: askOff, label: w(L("still_stuck")), press: () => sendReopenStuck(job, c, k) })
        : canMend(job, x) ? quiet(job, { id: `stuck:mend:${k.key}`, off: base, label: w(L("change")), press: () => { startMend(job, x); fresh("stuck_concept"); } })
        : null)),
    ended && !x.given && askDay(job, c, `stuck_ask_on:${k.key}`),
    open && !closing && [
      askDay(job, c, `stuck_ask_on:${k.key}`),
      h("div", { key: "answers", class: "ls-answers" },
        yellow(job, { id: `stuck:wrote:${k.key}`, off: base, label: w(L("wrote_it")), press: () => { sendCloseStuck(job, k, "wrote_it"); done(); } }),
        depths(job, (l) => `stuck:ask:${k.key}:${l}`, askOff, x.is === "asked" ? x.level : undefined, (l) => { sendAskStuck(job, c, k, l); done(); })),
      quiet(job, { id: `stuck:close:${k.key}`, off: base, label: w("stop_asking"), press: () => flip(job, `stuck_closing:${k.key}`, true) }),
    ],
    open && closing && h("div", { key: "why", class: "ls-why" },
      h("label", null, h("span", null, w(L("close_reason"))), field(job, `stuck_reason:${k.key}`)),
      yellow(job, { id: `stuck:confirm_close:${k.key}`, off: base || (reason.trim() ? "" : "reason_missing"), label: w("stop_asking"), press: () => { sendCloseStuck(job, k, "closed_by_him", reason); done(); } }),
      quiet(job, { id: `stuck:cancel_close:${k.key}`, label: w("never_mind"), press: () => flip(job, `stuck_closing:${k.key}`, false) })));
}

/** He pressed the riser: one line, and how far it went. The line stands above everything, so that a keyboard on the phone covers nothing he needs. */
function newCrack(job: OpenJob, c: Content, u: UnitView | undefined, ready: boolean): Node0 {
  const { desk } = job, w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill), mends = job.typed.get("stuck_mend") ?? "", was = [...c.stuck_due, ...c.stuck_other].find((k) => k.key === mends), concept = (job.typed.get("stuck_concept") ?? "").trim(), ask = job.typed.get("stuck_ask_unit") ?? "", filter = (job.typed.get("stuck_ask_unit_filter") ?? "").trim().toLowerCase();
  const askOn = effectiveAskOn(job, c, "stuck_ask_on"), off = !ready ? job.why || "being_made_ready" : !concept ? "text_empty" : !DAY_RE.test(askOn) ? "day_missing" : "", refused = refusedNote(job);
  // Those that come after this step first: there it will be asked.
  const all = c.all_units.filter((x) => x.key !== u?.key && x.key !== c.current_unit), found = filter ? all.filter((x) => `${unitNo(job, x.key, x.printed_no)} ${x.title}`.toLowerCase().includes(filter)) : all, shown = found.slice(0, job.size === "phone" ? 3 : ASK_UNIT_CAP - 2), chosen = all.find((x) => x.key === ask), list = chosen && !shown.includes(chosen) ? [chosen, ...shown] : shown;
  const pick = (id: string, on: boolean, label: Child, go: () => void): Node0 => key(job, { id, cls: "ls-pick", pressed: on, press: go }, h("span", null, label));
  return h("section", { key: "stuck-new", class: "ls-slip" },
    h("div", { key: "of", class: "ls-slip-head" }, h("h3", null, u && h("b", null, unitNo(job, u.key, u.printed_no)), h("span", null, w(L(was ? "mend_line" : "where_stuck")))), quiet(job, { id: "stuck:cancel_new", label: w("never_mind"), press: () => { if (was) clearNewStuckForm(job); flip(job, "stuck_open", false); } })),
    field(job, "stuck_concept", { "aria-label": w(L("stuck_line")), placeholder: w(L("stuck_line")), maxlength: 200, class: "ls-big" }),
    refused && h("p", { key: "refused", class: "ls-says", role: "status" }, `${w("not_saved")}: ${w(refused)}`),
    askDay(job, c, "stuck_ask_on"),
    h("p", { key: "ask", class: "ls-ask" }, w(L("how_deep"))),
    depths(job, (l) => `stuck:level:${l}`, off, was?.level as Level | undefined, (l) => sendNoteStuck(job, c, l)),
    DAY_RE.test(askOn) && h("p", { key: "when", class: "ls-ask ls-when" }, w(L("ask_again"), { day: dayWord(job, askOn) }), all.length > 0 && ` ${w(L("ask_unit_pick"))}`),
    all.length > 0 && h("div", { key: "units", class: "ls-units" },
      pick("stuck:ask_unit:none", ask === "", w(L("next_lesson_only")), () => { job.typed.delete("stuck_ask_unit"); desk.touch(); }),
      list.map((x) => pick(`stuck:ask_unit:${x.key}`, ask === x.key, [h("b", null, unitNo(job, x.key, x.printed_no)), " ", x.title], () => { job.typed.set("stuck_ask_unit", x.key); desk.touch(); })),
      all.length > shown.length && field(job, "stuck_ask_unit_filter", { "aria-label": w(L("filter_units")), placeholder: `${w(L("filter_units"))} (${all.length})` })));
}

// ---- The numbers of the papers ------------------------------------------------------------------------------------------

function numbers(job: OpenJob, c: Content, u: UnitView, ready: boolean): Node0 {
  const { desk } = job, w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill), d = dailyStand(job, c, u, ready), off = ready ? "" : job.why || "being_made_ready", r = c.lookup_result;
  const row = (x: SlotStand): Node0 => {
    const id = `${u.key}:${x.level}`, types = x.open && (x.slot.number === "" || x.editing), stored = x.slot.number !== "" && x.num === x.slot.number;
    const note = x.armed ? w(L("confirm_unchecked"), { n: x.num }) : x.refused ? w(x.refused) : x.notFound ? w(L("not_in_nearby")) : x.found ? [x.found.title, x.found.items !== null ? w(L("items_n"), { n: x.found.items }) : ""].filter(Boolean).join(" · ") : x.open ? "" : slotWords(job, x);
    return h("div", { key: `slot:${id}`, class: "ls-number" }, h("b", null, w(x.level)),
      types ? field(job, `paper:${id}`, { inputmode: "numeric", maxlength: 32, "aria-label": `${w(x.level)}, ${w("which_paper")}`, placeholder: w(L("needs_number")) }, () => job.typed.delete(`confirm_unchecked:${id}`)) : h("span", { class: "ls-known" }, x.num ? w(L("paper_no"), { n: x.num }) : ""),
      x.open && !stored && DIGITS.test(x.num) && !x.sure && !x.noLine
        ? yellow(job, { id: `find_twin:${id}`, off, label: w(L("find_twin")), press: () => lookUp(job, x.num) })
        : x.open && x.num !== "" && yellow(job, { id: `daily:${id}`, off: x.off, label: x.armed ? w(L("paper_no"), { n: x.num }) : w(L("take")), press: () => pressPaper(job, u, x) }),
      x.open && x.slot.number !== "" && quiet(job, { id: `another:${id}`, off, label: w(L("another_number")), press: () => flip(job, `editing_num:${id}`, !x.editing) }),
      note && h("p", { key: "note", class: x.refused || x.notFound || x.armed ? "ls-says" : "ls-ask" }, note));
  };
  const use = (n: string, level: "basic" | "advanced"): void => { job.typed.set(`paper:${u.key}:${level}`, n); job.typed.delete(`confirm_unchecked:${u.key}:${level}`); desk.touch(); };
  return h("section", { key: `numbers:${u.key}`, class: "ls-slip" },
    h("div", { key: "of", class: "ls-slip-head" }, h("h3", null, h("b", null, unitNo(job, u.key, u.printed_no)), h("span", null, w("which_paper"))), quiet(job, { id: "numbers:close", label: w("close"), press: () => flip(job, "numbers_open", false) })),
    d.slots.map(row),
    d.same && h("p", { key: "same", class: "ls-says", role: "status" }, w(L("same_number"))),
    h("div", { key: "ways", class: "ls-ways" }, d.both && !d.same && d.slots.every((x) => x.num !== "") && yellow(job, { id: `daily:${u.key}:both`, off: d.bothOff, label: w(L("both_take")), press: () => pressBoth(job, u, d) }), quiet(job, { id: `search:${u.key}`, off, label: w(L("find_paper")), press: () => { const query = u.title || u.printed_no; if (query) job.set({ lookup: { by: "search", unit: u.key, query } }); } })),
    r && h("div", { key: "found", class: "ls-found" },
      h("p", { class: "ls-ask" }, r.by === "search" ? w(L("searched_for"), { q: r.query }) : w(L("nearby_only"))),
      r.refused ? h("p", { class: "ls-says" }, w(r.refused)) : r.candidates.length === 0 ? h("p", { class: "ls-ask" }, w(L("not_in_cache")))
        : h("ul", null, r.candidates.map((x) => h("li", { key: x.paperNo }, h("span", { class: "ls-line" }, h("b", null, x.title || w(L("paper_no"), { n: x.paperNo })), h("small", null, [w(L("paper_no"), { n: x.paperNo }), x.subTitle, x.items !== null ? w(L("items_n"), { n: x.items }) : "", x.level ? w(x.level) : ""].filter(Boolean).join(" · "))),
          d.slots.map((s) => key(job, { id: `pick:${u.key}:${s.level}:${x.paperNo}`, cls: "ls-pick", off: s.open ? "" : "test_open_already", pressed: s.num === x.paperNo, label: w(L(`use_${s.level}`)), press: () => use(x.paperNo, s.level) }, h("span", null, w(s.level))))))))); 
}

// ---- All of it ----------------------------------------------------------------------------------------------------------

function stair(job: OpenJob, c: Content, ready: boolean): Child {
  const { desk } = job, w = (code: string): string => desk.word(code), u = unitAt(job, c), x = cracks(job, c, u?.key ?? "");
  const slip = job.typed.get("stuck_open") === "yes" ? newCrack(job, c, c.units.find((q) => q.key === job.typed.get("stuck_unit")) ?? u, ready) : u && job.typed.get("numbers_open") === "yes" && dailyStand(job, c, u, ready).slots.some((s) => s.open) ? numbers(job, c, u, ready) : null;
  if (slip) return h("article", { key: "stair", class: "sheet ls", "data-n": 0 }, slip);
  // The first that still waits for its answer lies open, on a wide screen two; the others are counted, so that the plates keep their place.
  const v = inView(job, x.today), all = job.typed.get("stuck_all") === "yes";
  return h("article", { key: "stair", class: "sheet ls", "data-n": 0 },
    x.today.length > 0 && h("section", { key: "today", class: all ? "ls-today all" : "ls-today" },
      h("div", { key: "of", class: "ls-today-head" }, h("h3", null, w(L("due_stuck"))), v.folded > 0 && quiet(job, { id: "stuck:all", label: all ? w(L("fold")) : desk.word(L("more_n"), { n: v.folded }), press: () => flip(job, "stuck_all", !all) })),
      v.shown.map((k) => crackLine(job, c, k, ready, v.wide.has(k.k.key)))),
    !c.edition ? h("p", { key: "no-book", class: "ls-empty" }, w(L("no_book"))) : !u ? h("p", { key: "no-chapter", class: "ls-empty" }, w(L("no_chapter"))) : [flight(job, c, u, x.all, ready), tread(job, c, u, x.here, ready)],
    !u && h("div", { key: "front", class: "ls-front" }, key(job, { id: "stuck:new", cls: "ls-here", off: ready ? "" : job.why || "being_made_ready", label: w("stuck_concept"), press: () => writeAt(job, undefined) }, crack("partly"), h("span", null, w("stuck_concept")))),
    (x.other.length > 0 || (!u && x.here.length > 0)) && h("section", { key: "other", class: "ls-other" }, h("h3", null, w(L("other_stuck"))), [...(u ? [] : x.here), ...x.other].map((k) => crackLine(job, c, k, ready, false))));
}

function draw(job: OpenJob): Child {
  openedAnew(job);
  const c = contentOf(job), before = stateOf(job).lastContent;
  if (c) { stateOf(job).lastContent = c; syncLookupCache(job, c); return stair(job, c, isReadable(job)); }
  // The LMS gave no answer to the number he asked for: the tread stays, and the number is asked about once.
  if (lookupFailed(job) && before) return stair(job, before, false);
  return h("article", { key: "empty", class: "sheet", "data-n": 0 }, h("p", null, job.desk.word(job.reading ? "reading_lms" : job.answer?.code ?? "not_known_yet")));
}

const face: Face = {
  kind: "lesson_steps",
  waits: (r) => (r.part === "book" && r.state === "in_use" && r.n > 0) || r.part === "stuck",
  input: (p, row, day) => {
    if (!p) return null;
    // A concept hangs out when its day has come, or when the pupil stands at the unit it was kept for (`text` of the row, as the contract names it).
    if (row?.part === "stuck" && row.day !== "" && row.day > day && !(row.text !== "" && p.units.some((u) => u.today && u.key === row.text))) return null;
    if (row?.part === "book") return { student: p.key, day, edition: row.about, ...(row.text ? { unit: row.text } : {}) };
    return { student: p.key, day };
  },
  draw,
  says: footSays,
  takeBack: letGo,
};

export default face;

/**
 * What is known of the homework for the next time, and what each press does (R18 to R21, R5 to R7, R89, R92 of jobs.md). It draws nothing:
 * the face (jobs/next-time.ts) asks "seen" how things stand and calls the presses below it.
 */
import { rewriteDueLine, textLineOf, type NextTimeContent, type NextTimeDay } from "../../../contract/job/kinds/next-time.ts";
import { speaksOf, unnamed } from "../../../contract/job/speaks-of.ts";
import { canonical } from "../../../contract/canonical.ts";
import { decisionKey, homeworkKey } from "../../../contract/keys.ts";
import type { Press } from "../../../contract/messages/press.ts";
import { amountBy, checkOn, howsBy, inOrder, isUnit, isUnitTest, nextHow, type HomeworkResultRow } from "../../../contract/rules.ts";
import { DAY_LABELS, type HomeworkHow } from "../../../contract/vocabulary.ts";
import type { Desk } from "../../desk.ts";
import { OpenJob, type Input } from "../../job.ts";
import type { Pupil } from "../../model.ts";
import { offered } from "../../verdict.ts";

export type DayKind = "closed" | "extra_lesson" | "as_usual";
type Given = Extract<Press, { do: "set_homework" }>;

// ---- What the rule proposes ------------------------------------------------------------------------------------

/** "value": what was proposed, field by field as it came, for the press gives it back untouched. "unknown": there is more than "item_count", and nobody has counted it. */
interface ActiveOffer { rule: string; value: Readonly<Record<string, unknown>>; units: string[]; item_count: number; unknown: boolean; blind: boolean; reason: string }
export const stoppedRule = (job: OpenJob): Desk["stopped"][number] | undefined => job.desk.stopped.find((s) => s.rule === "homework_amount" || s.rule === "homework_amount@1");
function offerOf(job: OpenJob, c: NextTimeContent): ActiveOffer | null {
  if (stoppedRule(job)) return null;
  const him = `student:${job.pupil}`, board = job.desk.offerFor(him, "homework_amount");
  if (board?.rule.startsWith("homework_amount")) {
    const { units, item_count, item_count_known } = board.value, counted = typeof item_count === "number" && item_count >= 0;
    return { rule: board.rule, value: board.value, units: Array.isArray(units) ? (units as string[]) : [], item_count: counted ? item_count : typeof item_count_known === "number" ? item_count_known : 0, unknown: !counted, blind: board.blind, reason: board.reason };
  }
  if (!c.proposal) return null;
  // He decides first: a guess that comes with the draft lies hidden until he presses "Fill" or has chosen (D2). Whether one beside the board is hidden, the service says.
  const { units, item_count } = c.proposal;
  return { rule: c.proposal.rule, value: { units, ...(item_count === undefined ? {} : { item_count }) }, units, item_count: c.proposal.item_count ?? 0, unknown: c.proposal.item_count === undefined, blind: job.desk.paperFirst !== him, reason: c.proposal.reason };
}
/** He has chosen lines or typed himself, so what stands there is his and no proposal. */
const hisOwn = (job: OpenJob): boolean => ["units", "how", "text"].some((k) => job.edits[k] !== undefined);
const isBlind = (job: OpenJob, c: NextTimeContent): boolean => Boolean(offerOf(job, c)?.blind && !c.existing && job.typed.get("filled") !== "yes" && !hisOwn(job));
/** Why the rule proposed it, once he had it filled in; before that even the reason would give the guess away. */
export const whyProposed = (job: OpenJob, c: NextTimeContent): string => { const o = job.typed.get("filled") === "yes" ? offerOf(job, c) : null, own = job.edits["units"]; return o && Array.isArray(own) && [...own].sort().join() === [...o.units].sort().join() ? o.reason : ""; };
/** What a set of units is, by name: the first two, and how many more. */
const namesOf = (c: NextTimeContent, units: Iterable<string>): string => { const all = [...units].map((u) => { const l = c.lines.find((x) => x.unit === u)?.label; return (l && (unnamed(l, c.main_book) ?? l)) || c.order.find((x) => x.key === u)?.label || ""; }).filter(Boolean); return all.slice(0, 2).join(" · ") + (all.length > 2 ? ` +${all.length - 2}` : ""); };
const isStopped = (job: OpenJob, c: NextTimeContent): boolean => stoppedRule(job) !== undefined && !c.existing && !hisOwn(job);
const isDeclined = (job: OpenJob): boolean => job.pupil !== "" && job.day !== "" && job.desk.isLeft("homework", `${job.pupil}|${job.day}`);

// ---- What a text says --------------------------------------------------------------------------------------------

const HEAD = /^\s*-?\s*\d{4}-\d{2}-\d{2}까지\s*[:,]?\s*/;
/**
 * The amount in a text: the sections it names, the sum of what is known, whether there may be more than that, and the lines that are his alone.
 * It stands only until the draft of his last letter is back: from then on the page says what the contract read, and gives that (R96).
 */
interface Read { units: string[]; hows: Map<string, readonly HomeworkHow[]>; count: number; unknown: boolean; own: string[] }
/** A section of the main book that is no line of the list, named as a line would name it. */
export const nameIn = (c: NextTimeContent, label: string): string => (c.main_book ? `${c.main_book}, ${label}` : label);
/** Does it stand anywhere in his words? Behind the name of another book it is the section of that one. */
const speaksIn = (raw: string, label: string, c: NextTimeContent): boolean => { const short = unnamed(label, c.main_book), i = short === null ? -1 : raw.indexOf(short); return raw.includes(label) || (i >= 0 && !raw.slice(0, i).endsWith(", ")); };
function readText(text: string, c: NextTimeContent): Read {
  const out: Read = { units: [], hows: new Map(), count: 0, unknown: false, own: [] }, known = [...c.lines, ...c.order.map((u) => ({ unit: u.key, label: nameIn(c, u.label), whole: u.items, wrong: null }))];
  for (const raw of text.split("\n").map((l, i) => (i === 0 ? l.replace(HEAD, "") : l)).filter((l) => l.trim() !== "")) {
    const hit = known.find((l) => speaksOf(raw, l.label, c.main_book)), read = hit && speaksOf(raw, hit.label, c.main_book), n = hit && read ? read.items ?? amountBy(hit, read.hows) : null;
    // No code can tell a remark from more work ("the sheet from today"): no number in it is counted, and the sum is what it is at least.
    if (!hit || !read) { out.own.push(raw); out.unknown = true; continue; }
    if (!out.units.includes(hit.unit)) out.units.push(hit.unit);
    out.hows.set(hit.unit, inOrder([...(out.hows.get(hit.unit) ?? []), ...read.hows]));
    if (n === null) out.unknown = true; else out.count += n;
  }
  return out;
}

// ---- How things stand ---------------------------------------------------------------------------------------------

/** One section on the way. "open": items of it that are still wrong, and only those go home. */
export interface Plate { unit: string; title: string; label: string; items: number | null; open: boolean; in: boolean; stop: boolean; /** Chosen by itself: the unit test of the chapter. */ alone: boolean }
/** What stands ready below the sections: a test with open wrong answers, a paper that nobody has marked, a preview. "hows": as it is chosen, or as one press gives it. */
export interface Tag { unit: string; label: string; /** Of a whole small unit without its chapter. */ short: string; items: number | null; hows: readonly HomeworkHow[]; is: "open" | "paper" | "preview" | "other"; again: boolean; in: boolean }
/** Sections of one small unit that lie one after the other, what is left open in it first. "here": the next lesson begins in it. */
export interface Run { key: string; title: string; plates: Plate[]; here: boolean; /** It goes home as one unit, with one line in the text. */ whole?: boolean }
/** One day until the homework is due. "light": how much of its evening the work takes, 0 to 1. */
export interface Evening extends NextTimeDay { light: number; due: boolean; free: boolean }
/** draft: nothing is given. hand: given, and still on this device. stored: the store has it. fixing: the store has it, and he has changed it here. */
export type Phase = "draft" | "hand" | "stored" | "fixing" | "declined";
export interface Seen {
  c: NextTimeContent; phase: Phase; blind: boolean; stopped: boolean;
  /** Of the sections, tests and papers, by the names of the lines. */ units: ReadonlySet<string>; /** The same with each whole small unit as its sections: what lies chosen on the way. */ lit: ReadonlySet<string>; /** Small units that are solved whole, with their sections. */ wholes: ReadonlyMap<string, readonly string[]>; /** The one of them that lies ready as a preview, or "". */ film: string; hows: ReadonlyMap<string, readonly HomeworkHow[]>; runs: Run[]; tags: Tag[]; text: string; due: string; count: number; unknown: boolean;
  /** The last line, where it is a sentence of his. */ sentence: string;
  evenings: Evening[]; free: number | null; /** In evenings at the pupil's own pace; null: not known. */ need: number | null; over: number;
  /** Nobody has counted all of what was given. */ was_unknown: boolean;
  /** Lines and days can be changed. */ loose: boolean; /** The units of a stored homework could not be read. */ unread: boolean; off: string;
}
const contentOf = (job: OpenJob): NextTimeContent | null => { const c = job.answer?.content as Partial<NextTimeContent> | undefined; return job.shown && !job.reading && Array.isArray(c?.days) ? (c as NextTimeContent) : null; };
/** His own press on this homework, while it waits here or since it was kept. */
function givenOf(job: OpenJob): { p: Given; kept: boolean } | null {
  const s = job.said;
  if (s?.press.do !== "set_homework" || (job.desk.why?.required && job.ownsTap(job.desk.why.tap))) return null;
  return s.how === "waiting" || s.how === "asking" ? { p: s.press, kept: false } : s.how === "kept" ? { p: s.press, kept: true } : null;
}
/** The stored homework that is his; one out of an old record is only told. */
const storedOf = (c: NextTimeContent): NextTimeContent["existing"] => (c.existing?.copied === 0 ? c.existing : null);
/** Text and day hold all there is of a homework, so nothing else has to be compared. */
const changed = (job: OpenJob, c: NextTimeContent): boolean => { const old = storedOf(c); return old !== null && (job.ready ? c.text !== old.text || c.due_on !== old.due_on : ["units", "how", "text", "due_on"].some((k) => job.edits[k] !== undefined)); };

/** The sections of a small unit in the order of the book, without the unit test; none where the way does not show this unit. */
function sectionsOf(c: NextTimeContent, unit: string): string[] {
  const one = c.lines.find((l) => !l.beside && !l.alone && !l.book_label && l.small === unit), at = one ? c.order.findIndex((u) => u.key === one.unit) : -1;
  if (at < 0) return [];
  const its = (i: number): boolean => { const u = c.order[i]; return u !== undefined && u.small_title === c.order[at]!.small_title && !isUnitTest(u.label); };
  let from = at, to = at;
  while (its(from - 1)) from--;
  while (its(to + 1)) to++;
  return c.order.slice(from, to + 1).map((u) => u.key);
}
/** Small units to be solved whole whose sections lie on the way. The rule and he name such a unit in one line; the way shows its sections, and it is never offered a second time beside them. */
function wholesOf(c: NextTimeContent, hows: ReadonlyMap<string, readonly HomeworkHow[]>): Map<string, string[]> {
  return new Map(c.lines.filter((l) => l.beside && isUnit(l.unit) && l.source !== "open" && (hows.get(l.unit) ?? l.came).includes("solve")).map((l) => [l.unit, sectionsOf(c, l.unit)] as const).filter(([, its]) => its.length > 0));
}
/** What goes home by its smallest parts, each with how it is done: a whole unit and its sections one by one are the same homework. */
function bySection(units: Iterable<string>, how: (unit: string) => readonly HomeworkHow[], wholes: ReadonlyMap<string, readonly string[]>): string {
  return [...new Set([...units].flatMap((u) => (wholes.get(u) ?? [u]).map((x) => `${x} ${how(u).join()}`)))].sort().join("|");
}

function runsOf(c: NextTimeContent, chosen: ReadonlySet<string>): Run[] {
  const at = new Map(c.order.map((u, i) => [u.key, i])), row = new Map(c.order.map((u) => [u.key, u])), runs: Run[] = [], place = (unit: string): number => at.get(unit) ?? -1;
  // The book in its own order, however the lines came in.
  const lines = c.lines.filter((l) => !l.beside).sort((a, b) => place(a.unit) - place(b.unit));
  const last = lines.findLastIndex((l) => chosen.has(l.unit) && !l.alone);
  lines.forEach((l, i) => {
    // The way is that of his main book: its name stands in the text that goes out, not once more on every plate.
    const label = unnamed(l.label, c.main_book) ?? l.label, small = row.get(l.unit)?.small_title ?? "", above = l.alone ? label.split(", ").slice(0, -1).join(", ") : [small, l.book_label ?? ""].find((x) => x !== "" && label.startsWith(`${x}, `)) ?? "", title = above ? label.slice(above.length + 2) : label, key = `${l.book_label ?? ""}|${l.small}`;
    let run = runs.at(-1);
    if (run?.key !== key) { run = { key, title: above, plates: [], here: false }; runs.push(run); }
    run.plates.push({ unit: l.unit, title, label: l.label, items: l.whole, open: l.wrong !== null, in: chosen.has(l.unit), stop: i === last, alone: l.alone === true });
    if (row.get(l.unit)?.present) run.here = true;
  });
  return runs;
}
const FILM: readonly HomeworkHow[] = ["preview", "preview_video"];
/** The unit after the present one that is proposed to be solved, while none of it is chosen: he may want it looked at beforehand instead, with a film. */
const filmOf = (c: NextTimeContent, wholes: ReadonlyMap<string, readonly string[]>, lit: ReadonlySet<string>): string => [...wholes].find(([u]) => u !== c.at_unit)?.[1].every((x) => !lit.has(x)) ? [...wholes.keys()].find((u) => u !== c.at_unit)! : "";
/** The tags in their order, which no press changes: what was not done last time, then the oldest test, the newest paper, the preview. */
const tagsOf = (c: NextTimeContent, chosen: ReadonlySet<string>, hows: ReadonlyMap<string, readonly HomeworkHow[]>, wholes: ReadonlyMap<string, unknown>, film: string): Tag[] => c.lines.filter((l) => l.beside && (!wholes.has(l.unit) || l.unit === film))
  .map((l): Tag => { const how = l.unit === film ? FILM : hows.get(l.unit) ?? l.came; return { unit: l.unit, label: l.label, short: isUnit(l.unit) && !l.book_label && !c.order.some((o) => o.key === l.unit) ? l.label.split(", ").at(-1)! : unnamed(l.label, c.main_book) ?? l.label, items: amountBy(l, how), hows: how, is: l.source === "open" || l.source === "paper" || l.source === "preview" ? l.source : "other", again: l.again === true, in: chosen.has(l.unit) }; })
  .sort((a, b) => Number(b.again) - Number(a.again));
/** The first four that he sees at once; a paper is always among them. */
export function inSight(tags: readonly Tag[], n = 4): Tag[] {
  const first = tags.slice(0, n), paper = tags.find((t) => t.is === "paper");
  return tags.length <= n || !paper || first.includes(paper) ? first : [...tags.slice(0, n - 1), paper];
}

const dayHeld = (job: OpenJob, day: string): string => job.held(`calendar_day:${day}|all`) || job.held(`calendar_day:${day}|${job.pupil}`);
/** Why the main key is off as this part sees it; "" when he may press. The first that holds is said. */
function whyOff(job: OpenJob, c: NextTimeContent, base: string | undefined): string {
  const waits = c.days.map((d) => dayHeld(job, d.day)).find(Boolean) || Object.keys(job.answer?.saw ?? {}).map((o) => job.held(o)).find(Boolean);
  // Kept, and only the fresh draft is still on its way: "being saved" would gainsay the stamp beside it.
  if (waits) return waits === "being_kept" && givenOf(job)?.kept ? "next_time.given_already" : waits;
  if (isDeclined(job)) return "next_time.declined_today";
  // While he types, nothing is said of an older draft.
  if (!job.ready) return job.why || "being_made_ready";
  if (givenOf(job)?.kept || (storedOf(c) && !changed(job, c))) return "next_time.given_already";
  if (isBlind(job, c)) return "choose_first";
  if (isStopped(job, c) || (!c.text_custom && c.units.length + c.extra.length === 0 && c.text.trim() === "")) return "next_time.nothing_chosen";
  // A missing correction is asked for by the frame after the press (R92).
  return [job.answer?.code, base].find((x) => x && x !== "correction_missing") ?? "";
}
const DRAFTED = new WeakMap<object, string | undefined>();
/** The reason goes onto the main key of the frame. What the draft itself says against it is kept apart, for the key also bears what only the page knows. */
function lockMain(job: OpenJob, c: NextTimeContent): string {
  const shown = job.shown!, press = shown.view.presses[0];
  if (!DRAFTED.has(shown)) DRAFTED.set(shown, press?.off);
  const off = whyOff(job, c, DRAFTED.get(shown));
  if (press) { if (off) press.off = off; else delete press.off; }
  return off;
}

export function seen(job: OpenJob): Seen | null {
  const c = contentOf(job);
  if (!c) return null;
  const given = givenOf(job), blind = !given && isBlind(job, c), stopped = !given && isStopped(job, c), none = blind || stopped || (!given && isDeclined(job)), old = storedOf(c);
  const phase: Phase = given ? (given.kept ? "stored" : "hand") : isDeclined(job) ? "declined" : old ? (changed(job, c) ? "fixing" : "stored") : "draft";
  const own = job.edits["text"], picked = job.edits["units"], due = given ? given.p.due_on : typeof job.edits["due_on"] === "string" ? job.edits["due_on"] : c.due_on;
  // Lines he has just pressed stand here before the draft is back: made as the draft makes them.
  const early = !given && !job.ready && typeof own !== "string" && Array.isArray(picked) ? (picked as string[]).flatMap((u) => { const l = c.lines.find((x) => x.unit === u), how = l && (chosenHows(job)[u] ?? l.came); return l && how ? [{ ...l, how, items: amountBy(l, how) }] : []; }) : null;
  const text = given ? given.p.text : none ? "" : typeof own === "string" ? own : early ? (early.length && due ? [`- ${due}까지`, ...early.map((l) => textLineOf(l.label, l.items, l.how))].join("\n") : "") : c.text;
  const said = readText(text, c), byHand = typeof own === "string" || c.text_custom, fromDraft = !given && !none && (job.ready || (!byHand && !early));
  const sent = given ? howsBy(given.p.parts ?? []) : null;
  const units = new Set(given ? [...given.p.units, ...[...sent!.keys()].filter((u) => !isUnit(u))] : none ? [] : fromDraft ? [...c.units, ...c.extra] : byHand ? said.units : early!.map((l) => l.unit));
  const hows = sent ?? (byHand && !fromDraft ? said.hows : new Map(early ? early.map((l) => [l.unit, l.how] as const) : Object.entries(c.hows)));
  const count = given ? given.p.item_count ?? given.p.item_count_known ?? 0 : none ? 0 : fromDraft ? c.item_count : said.count, unknown = given ? given.p.item_count === undefined : fromDraft ? c.unknown_items : said.unknown;
  const need = c.pace !== null && c.pace > 0 && count > 0 ? count / c.pace : null, free = c.free_days;
  // Without a next lesson there is no window yet: he chooses among the days that come.
  const days: NextTimeDay[] = c.days.length ? c.days : [...c.due_choices].sort((a, b) => (a.day < b.day ? -1 : 1)).map((d) => ({ day: d.day, weekday: d.weekday, what: d.what, kind: "as_usual", label: "", scope: "class", key: `${d.day}|all`, revision: "" }));
  let left = need ?? 0;
  const evenings = days.map((d): Evening => { const open = due !== "" && d.what !== "closed" && d.day < due, light = open ? Math.max(0, Math.min(1, left)) : 0; left -= light; return { ...d, free: open, light, due: d.day === due }; });
  const unread = !given && old !== null && !old.units_known, off = lockMain(job, c), waits = c.days.some((d) => dayHeld(job, d.day) !== "");
  const last = text.split("\n").at(-1) ?? "", wholes = wholesOf(c, hows), lit = new Set([...units].flatMap((u) => wholes.get(u) ?? [u])), film = filmOf(c, wholes, lit);
  return {
    c, phase, blind, stopped, units, lit, wholes, film, hows, runs: runsOf(c, lit).map((r) => ({ ...r, whole: r.plates.length > 1 && [...wholes].some(([u, its]) => units.has(u) && r.plates.every((p) => its.includes(p.unit))) })), tags: tagsOf(c, units, hows, wholes, film), text, due, count, unknown, sentence: said.own.length > 0 && said.own.at(-1) === last ? last.replace(/^\s*-\s?/, "") : "",
    evenings, free, need, was_unknown: c.existing?.unknown_items === true, over: need !== null && free !== null ? Math.max(0, need - free) : 0,
    loose: phase !== "declined" && !unread && (phase === "hand" || (job.ready && !waits)), unread, off,
  };
}

// ---- What became of the last one ------------------------------------------------------------------------------------

type HomeworkResult = Pick<HomeworkResultRow, "homework" | "given_on" | "due_on" | "source" | "grade" | "from_day" | "next_day" | "cause" | "done_percent">;
/** "known": the grade or the share, and the day that says so, by his check or by a record. "excused": checked, without a grade. "unknown": nobody knows, and why. */
export type LastHomework = { is: "known"; by: "check" | "record"; grade: string; percent: string; day: string } | { is: "excused"; day: string } | { is: "unknown"; cause: string; day: string };
/** The result of the homework before this lesson, as the store reads it (`sql_homework_results`); null: the draft brings no results, or there was none. Nothing is guessed. */
export function lastHomework(job: OpenJob): LastHomework | null {
  const rows = job.answer?.beside?.["hw_results"];
  if (!Array.isArray(rows)) return null;
  const last = (rows as HomeworkResult[]).filter((r) => r.given_on < job.day).sort((a, b) => (a.given_on === b.given_on ? (a.due_on < b.due_on ? 1 : -1) : a.given_on < b.given_on ? 1 : -1))[0];
  if (!last) return null;
  if (last.cause === "excused") return { is: "excused", day: last.from_day };
  if ((last.source === "check" || last.source === "record") && (/^[0-5]$/.test(last.grade) || last.done_percent !== "")) return { is: "known", by: last.source, grade: last.grade, percent: last.done_percent, day: last.from_day };
  return { is: "unknown", cause: last.cause || "no_grade", day: last.next_day || last.from_day };
}

// ---- Changing it ----------------------------------------------------------------------------------------------------

/**
 * The text of a homework that was given, where it is his: it is another one, by a letter or by the order, than the sections would make (R98).
 * Null: the sections make it, or he has not given it yet and typed nothing.
 */
function hisText(s: Seen): string | null {
  if (s.phase === "draft" || s.text === "") return null;
  const lines = [...s.units].map((u) => { const l = s.c.lines.find((x) => x.unit === u), how = l && (s.hows.get(u) ?? l.came); return l && how ? textLineOf(l.label, amountBy(l, how), how) : null; });
  return !lines.includes(null) && rewriteDueLine(lines.join("\n"), s.due) === s.text ? null : s.text;
}
/** The words that a change goes into: what he has typed here, or the text of the homework that is his. */
const wordsOf = (on: OpenJob, s: Seen): string | null => { const typed = on.edits["text"]; return typeof typed === "string" ? typed : Array.isArray(on.edits["units"]) ? null : hisText(s); };
/** What stands there, as the edits of a tool that does not have it yet. His own words go along as they are, for no section can make them again. */
const asEdits = (s: Seen): Record<string, unknown> => { const text = hisText(s); return { ...(text === null ? { units: [...s.units], how: Object.fromEntries(s.hows) } : { text }), due_on: s.due }; };
/**
 * The tool in which a change belongs. What waits in its six seconds is taken back first and changed as a draft; what was kept is opened as the
 * homework it is, so that the change is a correction of it (R7).
 */
function toChange(job: OpenJob, s: Seen): OpenJob | null {
  job.typed.delete("last_day_tap");
  if (s.phase === "hand") { job.desk.takeBack(); return givenOf(job) ? null : job; }
  const given = givenOf(job);
  if (!given) return job;
  const { desk } = job, input: Input = { student: job.pupil, day: job.day, homework: homeworkKey(given.p.tap) }, id = OpenJob.idOf(job.face.kind, job.subject, input);
  const next = desk.jobs.get(id) ?? new OpenJob(desk, job.face, job.subject, input);
  // Until its own draft is there he goes on seeing what he has just pressed.
  next.shown ??= job.shown;
  next.edits = asEdits(s);
  desk.jobs.set(id, next);
  void desk.openJob(job.face.kind, job.subject, input);
  return next;
}
const NOTICE = "text_own_notice";
/** What he has said himself of how lines are to be done. */
function chosenHows(job: OpenJob): Record<string, readonly HomeworkHow[]> { const own = job.edits["how"]; return typeof own === "object" && own !== null ? (own as Record<string, readonly HomeworkHow[]>) : {}; }
/** Every line that can be chosen, in the order of the text: tests first, as the rule has them, then the way, then papers and the preview. */
const inText = (s: Seen): { unit: string; label: string }[] => {
  const whole = (unit: string): { unit: string; label: string }[] => [...s.wholes].filter(([u, its]) => its.find((x) => s.runs.some((r) => r.plates.some((p) => p.unit === x))) === unit && s.units.has(u)).map(([u]) => ({ unit: u, label: s.c.lines.find((l) => l.unit === u)!.label }));
  return [...s.tags.filter((t) => t.is === "open"), ...s.runs.flatMap((r) => r.plates.flatMap((p) => [...whole(p.unit), p])), ...s.tags.filter((t) => t.is !== "open")];
};
const lineFor = (s: Seen, unit: string, how: readonly HomeworkHow[]): string => { const l = s.c.lines.find((x) => x.unit === unit)!; return textLineOf(l.label, amountBy(l, how), how); };
/** How a section goes on that comes out of a whole unit: as the unit was to be done. */
const outOfWhole = (s: Seen, unit: string): readonly HomeworkHow[] | null => { const u = [...s.wholes].find(([w, its]) => s.units.has(w) && its.includes(unit))?.[0]; return u === undefined ? null : s.hows.get(u) ?? null; };
/** The way after a press, in the names that go home: a whole unit stays one line as long as all of it stays, else the sections of it that he sees stand alone. */
function named(s: Seen, lit: ReadonlySet<string>): Set<string> {
  const next = new Set(lit), onWay = new Set(s.runs.flatMap((r) => r.plates.map((p) => p.unit)));
  for (const [u, its] of s.wholes) {
    if (!s.units.has(u)) continue;
    const all = its.every((x) => next.has(x));
    for (const x of its) if (all || !onWay.has(x)) next.delete(x);
    if (all) next.add(u);
  }
  return next;
}
/** A new choice of sections. Where his own words stand, nothing is written anew: a line goes out or comes in word for word, behind the other sections and before his sentence. */
function choose(job: OpenJob, s: Seen, next: ReadonlySet<string>): void {
  const on = toChange(job, s);
  if (!on) return;
  const order = inText(s), own = wordsOf(on, s);
  on.typed.delete(NOTICE);
  // One that comes out forgets how it was to be done, so that it comes in again as it stands there.
  const how = Object.fromEntries(Object.entries(chosenHows(on)).filter(([u]) => next.has(u)));
  for (const u of next) { const was = s.units.has(u) ? null : outOfWhole(s, u); if (was && was.join() !== s.c.lines.find((l) => l.unit === u)?.came.join()) how[u] = was; }
  if (s.film !== "" && next.has(s.film)) how[s.film] = FILM;
  if (own === null) { on.set({ how, units: [...order.map((p) => p.unit).filter((u) => next.has(u)), ...[...next].filter((u) => !order.some((p) => p.unit === u))] }); return; }
  let lines = own.trim() === "" ? (s.due ? [`- ${s.due}까지`] : []) : own.replace(/\n$/, "").split("\n"), stuck = false;
  const at = (label: string): number => lines.findIndex((l) => speaksOf(l, label, s.c.main_book) !== null), his = readText(own, s.c).own;
  for (const p of order) {
    if (s.units.has(p.unit) === next.has(p.unit)) continue;
    const i = at(p.label);
    if (s.units.has(p.unit)) { if (i >= 0) lines = lines.filter((_, n) => n !== i); else stuck = true; }
    else if (his.some((raw) => speaksIn(raw, p.label, s.c))) stuck = true;
    else lines.splice(Math.max(lines.findIndex((l) => HEAD.test(l)), ...order.map((x) => at(x.label))) + 1, 0, lineFor(s, p.unit, p.unit === s.film ? FILM : outOfWhole(s, p.unit) ?? s.c.lines.find((l) => l.unit === p.unit)!.came));
  }
  // A line in his own words about this very section: nothing is changed, and he is told.
  if (stuck) { on.typed.set(NOTICE, "yes"); on.desk.touch(); return; }
  // A day without any work is no homework: as with the last section, nothing is chosen then.
  if (lines.every((l) => l.replace(HEAD, "").trim() === "")) { delete on.edits["text"]; on.set({ units: [], how: {} }); return; }
  on.set({ text: lines.join("\n") });
}
/** One press on the key of a line: the next way to do it, going round; held, it goes straight back to how the line came. */
export function turnHow(job: OpenJob, unit: string, back = false): void {
  const s = seen(job), l = s?.c.lines.find((x) => x.unit === unit) ?? s?.c.order.filter((u) => u.key === unit).map((u) => ({ label: nameIn(s.c, u.label), whole: u.items, wrong: null, came: ["solve"] as HomeworkHow[], beside: undefined, source: "next" as const }))[0];
  if (!s?.loose || !l || !s.units.has(unit)) return;
  const hows = back ? l.came : nextHow(unit, s.hows.get(unit) ?? l.came, l.beside === true && isUnit(unit) && l.source !== "open"), on = toChange(job, s);
  if (!on) return;
  const own = wordsOf(on, s);
  on.typed.delete(NOTICE);
  // Turned to be solved whole, a small unit takes in those of its sections that were chosen alone: nothing is given twice.
  const its = l.beside && hows.includes("solve") ? sectionsOf(s.c, unit).filter((x) => s.units.has(x)) : [], twice = its.map((x) => s.c.lines.find((y) => y.unit === x)?.label ?? "").filter((x) => x !== "");
  if (own === null) { on.set({ units: [...s.units].filter((u) => !its.includes(u)), how: { ...Object.fromEntries([...s.hows].filter(([u]) => !its.includes(u))), [unit]: hows } }); return; }
  // The line keeps the name that he gave it, with the book or without.
  on.set({ text: own.split("\n").filter((raw) => !twice.some((x) => speaksOf(raw, x, s.c.main_book))).map((raw) => { const read = speaksOf(raw, l.label, s.c.main_book); return read ? textLineOf(read.label, amountBy(l, hows), hows) : raw; }).join("\n") });
}
/** "Up to here": all between the stop and this section goes home as well. On the stop itself it comes off; before the stop this one is the new end. */
export function upTo(job: OpenJob, unit: string): void {
  const s = seen(job);
  if (!s?.loose) return;
  const all = s.runs.flatMap((r) => r.plates).filter((p) => !p.alone), i = all.findIndex((p) => p.unit === unit), stop = all.findIndex((p) => p.stop), next = new Set(s.lit);
  if (i < 0) return;
  if (i === stop) next.delete(unit);
  else if (i > stop) for (const p of all.slice(stop + 1, i + 1)) next.add(p.unit);
  else if (!next.has(unit)) next.add(unit);
  else for (const p of all.slice(i + 1)) next.delete(p.unit);
  choose(job, s, named(s, next));
}
/** This one alone comes out, or goes in again. */
export function leaveOne(job: OpenJob, unit: string): void {
  const s = seen(job);
  if (!s?.loose) return;
  // A slip in the bed is itself and no part of a unit on the way, also where both speak of one section.
  const slip = s.tags.some((t) => t.unit === unit), next = new Set(slip ? s.units : s.lit);
  if (!next.delete(unit)) next.add(unit);
  choose(job, s, slip ? next : named(s, next));
}
export function dueOn(job: OpenJob, day: string): void {
  const s = seen(job), on = s?.loose ? toChange(job, s) : null;
  if (!s || !on) return;
  on.typed.delete("open_day");
  const own = on.edits["text"];
  if (typeof own === "string") on.set({ due_on: day, text: rewriteDueLine(own, day) });
  // What he saw proposed stays: only the day is another one.
  else on.set({ due_on: day, ...(!s.c.existing && s.units.size > 0 ? { units: [...s.units] } : {}) });
}
/** Opens the text for his own words, of a stored homework as a correction. */
export function fix(job: OpenJob, open: boolean): void {
  const s = seen(job), on = s && open ? toChange(job, s) : job;
  if (!on) return;
  if (open) on.typed.set("writing", "yes"); else on.typed.delete("writing");
  on.desk.touch();
}
export const isWriting = (job: OpenJob): boolean => job.typed.get("writing") === "yes";
/** The whole text in his own words. */
export const write = (job: OpenJob, text: string): void => job.set({ text }, true);
/** One sentence more, as the last line. Taken out again, the text is once more the one that the sections make. */
export function addSentence(job: OpenJob, sentence: string): void {
  const s = seen(job);
  if (!s) return;
  const all = s.text === "" ? [] : s.text.split("\n"), lines = s.sentence !== "" ? all.slice(0, -1) : all, text = [...lines, ...(sentence === "" ? [] : [`- ${sentence}`])].join("\n");
  if (readText(text, s.c).own.length > 0 || s.c.existing) { job.set({ text }, true); return; }
  const { text: _t, ...rest } = job.edits;
  job.edits = rest;
  job.set(s.units.size > 0 ? { units: [...s.units] } : {}, true);
}
/** "Fill", or "on paper first": the hiding ends and the proposal lies there. */
export function fill(job: OpenJob, onPaper: boolean): void {
  const s = seen(job), offer = s && offerOf(job, s.c);
  if (!offer) return;
  if (onPaper) job.desk.paperFirst = `student:${job.pupil}`;
  job.typed.set("filled", "yes");
  job.set({ units: [...offer.units] });
}
/** A press on a section met his own words, and they were left as they are. */
export const keptHisWords = (job: OpenJob): boolean => job.typed.get(NOTICE) === "yes";

// ---- Giving it ------------------------------------------------------------------------------------------------------

type Say = (code: string, fill?: Readonly<Record<string, string | number>>) => string;
export const amountOf = (count: number, unknown: boolean, w: Say): string => (unknown ? (count === 0 ? w("next_time.items_unknown") : w("next_time.at_least_n", { n: count })) : w("next_time.items_n", { n: count }));
export const dayText = (day: string): string => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;

const TIMERS = new WeakMap<OpenJob, ReturnType<typeof setTimeout>>();
/** Pressed while he was still typing: it goes with the draft of his last letter, never with an older one. */
function giveWhenReady(job: OpenJob, tries = 0): void {
  clearTimeout(TIMERS.get(job));
  if (tries > 200) return;
  const edits = canonical(job.edits), tick = (): void => {
    if (job.why) return;
    if (!job.ready) { TIMERS.set(job, setTimeout(tick, 25)); return; }
    if (canonical(job.edits) !== edits) { giveWhenReady(job, tries + 1); return; }
    give(job); job.desk.touch();
  };
  TIMERS.set(job, setTimeout(tick, 25));
}
/** For six seconds the frame keeps it here, so that it can be taken back whole (R92). */
export function give(job: OpenJob): void {
  const c = contentOf(job);
  if (!c) return;
  if (!job.ready) { giveWhenReady(job); return; }
  const s = seen(job), made = job.answer!.press, { desk } = job;
  if (!s || s.off || made?.["do"] !== "set_homework") return;
  const w: Say = (code, f) => desk.word(code, f), offer = offerOf(job, c), blind = Boolean(offer?.blind && job.typed.get("filled") !== "yes"), units = [...s.units].filter(isUnit);
  // As it was proposed: the same sections, each done as it stood there. Its number of items may have been counted elsewhere.
  const came = (u: string): readonly HomeworkHow[] => c.lines.find((l) => l.unit === u)?.came ?? ["solve"], countOf = (all: Iterable<string>): number => [...all].reduce((n, u) => { const l = c.lines.find((x) => x.unit === u); return n + (l ? amountBy(l, s.hows.get(u) ?? l.came) ?? 0 : 0); }, 0);
  const wholes = new Map([...wholesOf(c, new Map()), ...s.wholes]);
  const same = offer !== null && units.length === s.units.size && [offer.item_count, countOf(offer.units), countOf(s.units)].includes(s.count) && bySection(s.units, (u) => s.hows.get(u) ?? came(u), wholes) === bySection(offer.units, came, wholes);
  const prior = [...desk.said.values()].findLast((x) => x.how === "kept" && x.press.do === "set_homework" && x.press.student === job.pupil && x.press.given_on === job.day)?.press as Given | undefined;
  const supersedes = c.existing?.decision || (prior && decisionKey(prior.tap)), read_at = desk.board?.read_at ?? desk.now();
  // Where the next lesson begins stands on the sheet; leaving it so is his choice too, and only here it is kept.
  const start = c.order.find((u) => u.present) ?? c.order.find((u) => u.key === c.at_unit);
  const decided = {
    ...(offer ? offered({ rule: offer.rule, value: offer.value, reason: offer.reason, blind }) : { proposal_by: "nobody", blind: false }),
    seen: [{ what: "next_time.next_lesson", value: c.next_lesson, key: c.student_book, revision: c.book_revision, read_at }, { what: "next_time.text", value: [...s.text].slice(0, 300).join(""), key: "text", revision: "", read_at }, ...(start ? [{ what: "next_time.start", value: start.label, key: start.key, revision: "", read_at }] : [])],
    options: ["give_homework", "leave_out"], on_paper_first: desk.paperFirst === `student:${job.pupil}`, expected: "all done", check_on: checkOn("set_homework", job.day, s.due || job.day),
    ...(supersedes ? { supersedes } : {}), ...(c.correction !== undefined ? { correction: c.correction } : {}),
  };
  const was = c.existing ?? prior, now = amountOf(s.count, s.unknown, w), before = c.existing ? amountOf(c.existing.item_count, c.existing.unknown_items, w) : prior ? amountOf(prior.item_count ?? prior.item_count_known ?? 0, prior.item_count === undefined, w) : "";
  // The slip names what is another one: the amount, else the day, else the wording.
  const differs = before !== now ? { was: before, now } : was && was.due_on !== s.due ? { was: dayText(was.due_on), now: dayText(s.due) } : { was: w("next_time.old_text"), now: w("next_time.new_text") };
  // A hidden guess is shown after the press, and only where he chose otherwise: one that agrees would train his next choices.
  const guess = offer ? amountOf(offer.item_count, offer.unknown, w) : "";
  const ask = supersedes && c.correction === undefined ? { is: "correction" as const, ...differs } : offer && !supersedes && !same && !desk.noReasons ? { is: "reason" as const, ...(guess !== now && !offer.unknown ? { was: guess, now } : { was: namesOf(c, offer.units) || guess, now: namesOf(c, s.units) || now }) } : undefined;
  // Units, parts and amount go out as the contract read them; the page states no number of its own (R96).
  const tap = job.give({ ...made, decided, saw: { ...job.answer!.saw } }, ask, undefined, ["due_on", "units", "how", "text", "correction"], undefined, { moment: true });
  if (!tap) return;
  for (const k of ["open_day", "writing", "last_day_tap", NOTICE]) job.typed.delete(k);
  if (blind && offer && !same) job.typed.set("reveal_proposal", [namesOf(c, offer.units), guess].filter(Boolean).join(", ")); else job.typed.delete("reveal_proposal");
}
/** While it is on this device alone it can be taken back whole. */
export const canTakeBack = (job: OpenJob): boolean => givenOf(job)?.kept === false && job.desk.outbox.canCancel(job.tap);
/** Pupils of this part who are here and have neither homework nor his word that there is none, those after this one first. */
export function without(job: OpenJob): Pupil[] {
  const { desk, day } = job, all = desk.pupils(), i = all.findIndex((p) => p.key === job.pupil);
  const has = (p: Pupil): boolean => p.rest.some((r) => r.part === "homework" && r.state === "given" && r.day > day) || desk.isLeft("homework", `${p.key}|${day}`) || [...desk.said.values()].some((x) => x.press.do === "set_homework" && x.press.student === p.key && x.press.given_on === day && (x.how === "kept" || x.how === "waiting" || x.how === "asking"));
  return [...all.slice(i + 1), ...all.slice(0, Math.max(0, i))].filter((p) => desk.absenceOf(p.key) === null && !has(p));
}

// ---- The days, and where the next lesson begins -----------------------------------------------------------------------

/** These two speak where they were pressed; the foot goes on speaking of the homework alone. */
function beside(job: OpenJob, press: Record<string, unknown>, ask: Parameters<OpenJob["give"]>[1], carried: readonly string[]): string {
  const { tap, stopped } = job, own = job.give(press, ask, undefined, carried);
  job.tap = tap; job.stopped = stopped;
  return own;
}
export function setDay(job: OpenJob, day: string, kind: DayKind, all: boolean): void {
  const s = seen(job), key = `${day}|${all ? "all" : job.pupil}`, object = `calendar_day:${key}`;
  if (!s || !job.ready || dayHeld(job, day)) return;
  const row = s.evenings.find((d) => d.day === day), revision = job.desk.revisionOf(object) || (row?.key === key ? row.revision : "");
  // The reading that follows brings the day of the next lesson anew.
  const tap = beside(job, { do: "set_day", day, kind, label: DAY_LABELS[kind], ...(all ? {} : { student: job.pupil }), saw: { [object]: revision } }, undefined, ["due_on"]);
  if (tap) { job.typed.set("last_day_tap", tap); job.typed.delete("open_day"); }
}
const labelOf = (c: NextTimeContent, unit: string): string => c.order.find((u) => u.key === unit)?.label ?? "";
export function beginWith(job: OpenJob, unit: string): void {
  const s = seen(job), c = s?.c, object = `student_book:${c?.student_book}`;
  if (!c?.student_book || !job.ready || job.held(object) || unit === c.at_unit) return;
  const { desk } = job, prior = [...desk.said.values()].findLast((x) => x.how === "kept" && x.press.do === "choose_next" && x.press.student_book === c.student_book)?.press as Extract<Press, { do: "choose_next" }> | undefined;
  const again = prior !== undefined && prior.unit !== unit, for_on = c.due_on || c.next_lesson || job.day, before = c.order.find((u) => u.present)?.key ?? "";
  // The reason is asked by the frame, and nothing goes out without it (R92).
  const tap = beside(job, { do: "choose_next", student_book: c.student_book, unit, for_on, decided: { proposal_by: "nobody", seen: [{ what: "book_unit", value: labelOf(c, before) || desk.word("not_known"), key: c.student_book, revision: c.book_revision, read_at: desk.board?.read_at ?? desk.now() }], options: c.order.map((u) => u.key), blind: false, on_paper_first: false, expected: "next unit in book", check_on: checkOn("choose_next", job.day, for_on), ...(again ? { supersedes: decisionKey(prior.tap) } : {}) }, saw: { [object]: c.book_revision } },
    again ? { is: "correction", was: labelOf(c, prior.unit), now: labelOf(c, unit) } : undefined, ["next_unit"]);
  if (tap) { job.typed.set("last_next_tap", tap); job.typed.set(`next_before:${tap}`, before); for (const k of ["whole_book", "where_next"]) job.typed.delete(k); }
}
/** The last change of the next unit, while its way back is one press: where the pupil stood before. */
export function beganWith(job: OpenJob, c: NextTimeContent): { tap: string; title: string; back: string } | null {
  // One that he let go of before it went out leaves the one before it standing.
  const own = job.typed.get("last_next_tap") ?? "", tap = job.desk.said.has(own) ? own : [...job.desk.said.values()].findLast((x) => x.how === "kept" && x.press.do === "choose_next" && x.press.student_book === c.student_book)?.press.tap ?? "", s = job.desk.said.get(tap);
  if (s?.press.do !== "choose_next") return null;
  const back = job.typed.get(`next_before:${tap}`) ?? "";
  return { tap, title: labelOf(c, s.press.unit), back: s.how === "kept" && s.press.unit === c.at_unit && back !== s.press.unit ? back : "" };
}

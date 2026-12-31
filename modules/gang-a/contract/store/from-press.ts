/**
 * One press becomes one batch of the store: all of it or nothing. The batch's request id is the tap id, always
 * a batch and never a single action, because the engine derives another id for the same tap sent alone.
 * Pure but for the digest (node:crypto): what it must know of the store comes in by `find` and `ask`.
 */
import { approvalDigest, canonical } from "../effect/approval.ts";
import { inTheWay, isOpen, ROW_WAIT_MS, type EffectEvent } from "../effect/states.ts";
import { effectFromStore, move } from "../effect/store.ts";
import { checkKey, decisionKey, effectKey, enrollmentKey, exceptionKey, homeworkKey, isCopied, leftKey, noteKey, ownKey, paperKey, pupilKeyOf, recordKey, reminderKey, stepKey, storeRef as ref, studentBookKey, stuckKey, textKey, type StoreRef } from "../keys.ts";
import { BOUNDS, type PressAnswer } from "../messages/api.ts";
import type { Drawn, PressContext } from "../messages/context.ts";
import { CLINIC_ITEMS, type Decided, type Press } from "../messages/press.ts";
import { paperOf, writesOver } from "../messages/saw.ts";
import { baseVersion, casesFromRows, firstOwnDecisionAt, hasReservedSeen, LEARN_BAR, normalizeHomeworkUnits, offer, offerRows, parseVersion, printVersion, REPLAYABLE, ruleName, ruleRows, type HomeworkBookSection, type RuleCaseRow, type SeenRow } from "../rules.ts";
import { USABLE_TYPES } from "../schema/functions.ts";
import type { EffectKind } from "../vocabulary.ts";
import { contentNow, ownFields } from "./content.ts";
import { dayIn, keyOf, keysOf, making, no, Refused, refs, rows, saw, splitId, the, type Making } from "./making.ts";
import { examReopened, gradeWhatIsChecked, isOut, markAnswers, markPaper, paperMarked, unmarkPaperIfUnchecked } from "./marks.ts";
import type { Batch, BatchAnswer, StoredObject } from "./memory.ts";
import { isDaily, itemsFirst, sharedPlace, wholeSheets } from "./papers.ts";

export type { Drawn, PressContext } from "../messages/context.ts";
/** The log of the store says of each batch who sent it (R56): `agent` is the teacher, `session` the device. */
export type PressBatch = Batch & { agent: string; session: string };
export type Made = { ok: true; batch: PressBatch; note?: string } | { ok: false; code: string; field?: string };

/** The text an approval was made from. Its own change shows in the digest of the fresh plan, not in a revision. */
const SOURCE_OF_TEXT = ["lesson_record", "cism_week"];
/** Kinds whose content is a file of papers; all others make or assign one paper. */
const HOLDS_PAPERS: readonly string[] = ["print", "drive"];
/** What the engine takes in one request, less what goes round the batch. */
const ENGINE_BYTES = 65_000;
const bytes = (v: unknown): number => new TextEncoder().encode(canonical(v)).length;

/**
 * Did he choose what the rule proposed? Field by field; a list agrees as a set, because its order is no choice (R47).
 * For `homework_amount`, whole small units and all their sections are normalized to sections before comparing.
 */
export function agrees(
  press: Readonly<Record<string, unknown>>,
  proposed: Readonly<Record<string, unknown>>,
  opts?: { rule?: string | undefined; book?: readonly Pick<HomeworkBookSection, "unit" | "small" | "test">[] | undefined },
): boolean {
  const isHw = opts?.rule !== undefined && ruleName(opts.rule) === "homework_amount";
  const hwNorm = isHw && opts?.book !== undefined && opts.book.length > 0;
  const same = (k: string, v: unknown): string => {
    if (hwNorm && k === "units" && Array.isArray(v)) {
      return canonical(normalizeHomeworkUnits(v.filter((x): x is string => typeof x === "string"), opts!.book!));
    }
    return canonical(Array.isArray(v) ? [...new Set(v.map((x) => canonical(x)))].sort() : (v ?? null));
  };
  return Object.entries(proposed).every(([k, v]) => {
    if (k === "item_count_known") {
      if (press[k] !== undefined) return same(k, press[k]) === same(k, v);
      if (isHw && press["item_count"] !== undefined) return same(k, press["item_count"]) === same(k, v);
      return same(k, press[k]) === same(k, v);
    }
    if (k === "item_count" && press[k] === undefined && press["item_count_known"] !== undefined) {
      return same(k, press["item_count_known"]) === same(k, v);
    }
    return same(k, press[k]) === same(k, v);
  });
}
function basisBook(basis: string | null): readonly Pick<HomeworkBookSection, "unit" | "small" | "test">[] | undefined {
  if (basis === null) return undefined;
  try {
    const parsed = JSON.parse(basis) as { book?: unknown };
    return Array.isArray(parsed?.book) ? (parsed.book as Pick<HomeworkBookSection, "unit" | "small" | "test">[]) : undefined;
  } catch {
    return undefined;
  }
}
/** The parameters of a proposal behind a press. A rule without its proposal, or the reverse, could never be compared. */
function proposalOf(press: Readonly<Record<string, unknown>>, d: { rule?: string | undefined; proposed?: Record<string, unknown> | undefined }, basis: string | null = null): { rule?: StoreRef; agrees?: boolean } {
  if ((d.rule === undefined) !== (d.proposed === undefined)) no("proposal_missing");
  return d.rule === undefined ? {} : { rule: ref("proposing_rule", ruleName(d.rule)), agrees: agrees(press, d.proposed!, { rule: d.rule, book: basisBook(basis) }) };
}

/** What a draft decides about its press (R34, R48, R49): a button that is off on the page is off here too, for a page can be old, broken or not ours. */
function allowed(p: Extract<Press, { do: "approve_text" | "request_effect" }>, c: PressContext): Drawn {
  const d = c.draft(p) ?? no("draft_missing");
  if (d.digest !== p.digest) no("text_not_shown");
  if (d.stops[0]) no(d.stops[0]);
  if (p.pages_shown < d.pages) no("page_not_shown");
  const named: { decisions: readonly string[]; sittings: readonly string[] } = p.do === "approve_text" ? p : { decisions: [], sittings: [] };
  if (!d.decisions.every((x) => named.decisions.includes(x))) no("decisions_not_named");
  if (!d.sittings.every((x) => named.sittings.includes(x))) no("sittings_not_named");
  return d;
}

/** A book report with holes is not printed before he goes on with exactly these (R70). */
function gapsGoneOn(c: PressContext, key: string): void {
  const r = the(c, "book_report", key).props;
  const accepted = keysOf(r["gaps_accepted"]);
  if (keysOf(r["missing"]).some((k) => !accepted.includes(k))) no("sections_without_result");
}

/** His events on an effect go through the machine, as the runner's do. */
function onEffect(m: Making, key: string, event: EffectEvent): void {
  const o = the(m.c, "effect", key), e = effectFromStore(key, o.props), done = move(e, event, "teacher", m.c.ruleOf(e.kind), Date.parse(m.c.now), m.c.find);
  if (!done.ok) no(done.code);
  else if (done.action) m.made.push(done.action, ...done.also);
}
/** An open effect gives its place only when he names it, and only when it cannot have gone out. */
function takePlace(m: Making, next: { kind: string; subject: string; thing: string; day: string; papers: string[] }, replaces: string | undefined): void {
  if (replaces === undefined) return;
  const e = effectFromStore(replaces, the(m.c, "effect", replaces).props);
  // One that has ended meanwhile has no place to give: he pressed to change it, and it may have gone out (R11).
  if (!isOpen(e.state) || !inTheWay(e, next, m.c.ruleOf(e.kind))) no("replaces_other");
  onEffect(m, replaces, { name: "replace", by: effectKey(m.p.tap) });
}

interface Used { type: string; key: string; revision: string }
/** The records whose text stands in this one: the report and its message tell that of their day, a week those it names as evidence. */
function recordsTold(kind: EffectKind, subject: string, day: string, content: unknown): string[] {
  if (kind === "study_report" || kind === "alimtalk") return [recordKey(subject, day)];
  const changes = kind === "cism" ? (content as { changes?: { evidence?: string[] }[] }).changes : undefined;
  return [...new Set((changes ?? []).flatMap((x) => x.evidence ?? []))];
}
/**
 * What a text or a file was made from, by what he saw. A text that tells a record rests on its newest save, whether or not the page named
 * it: saved once more after the text was drawn, the record says something else, and the text stops (R54). Only a record takes a notice
 * along (R62).
 */
function usesOf(m: Making, kind: EffectKind, decisions: readonly string[], sittings: readonly string[], records: readonly string[] = []): Used[] {
  const counts = (type: string, key: string): boolean => {
    if (type === "effect") {
      const e = m.c.find("effect", key)?.props;
      if (e?.["kind"] !== "daily_record" || e["state"] !== "confirmed") return false;
      if (kind === "cism") return true;
      return (kind === "study_report" || kind === "alimtalk") && records.includes(recordKey(String(e["subject"] ?? ""), String(e["day"] ?? "")));
    }
    if (type === "reminder") return kind === "daily_record";
    return USABLE_TYPES.includes(type) && type !== "lesson_decision" && !SOURCE_OF_TEXT.includes(type);
  };
  // What was not there when he looked has no revision that could change, and "" would never fit again.
  const seen = Object.entries(m.p.saw).filter(([, r]) => r !== "").map(([id, revision]) => { const [type, key] = splitId(id); return { type, key, revision }; }).filter((u) => counts(u.type, u.key));
  const saves = seen.filter((u) => u.type === "effect").map((u) => { const e = m.c.find("effect", u.key)?.props; return recordKey(String(e?.["subject"]), String(e?.["day"])); });
  const told = records.filter((r) => !saves.includes(r)), newest = told.length ? rows<{ key: string; revision: string }>(m.c, "sql_records_saved", { records: told }) : [];
  return [...seen, ...newest.map(({ key, revision }) => ({ type: "effect", key, revision })), ...sittings.filter((key) => !seen.some((u) => u.type === "sitting" && u.key === key)).map((key) => ({ type: "sitting", key, revision: m.c.find("sitting", key)?.revision ?? "" })),
    ...decisions.map((key) => ({ type: "lesson_decision", key, revision: "" }))];
}

/** A section that nobody opened yet gets its state first, so that he can judge what he saw on paper (R63). */
function sectionFirst(m: Making, key: string, on: string): void {
  if (m.c.find("section_state", key)) return;
  const [pupil, section] = [key.slice(0, key.indexOf("|")), key.slice(key.indexOf("|") + 1)];
  the(m.c, "student", pupil);
  const edition = keyOf(the(m.c, "book_unit", section).props["edition"]), sb = edition === undefined ? null : m.c.find("student_book", studentBookKey(pupil, edition));
  if (edition === undefined || !sb || sb.props["state"] === "taken_back") no("unit_of_other_book");
  m.add("open_section", { this: ref("section_state", key), student: ref("student", pupil), section: ref("book_unit", section), since_on: on });
}

/** A choice that takes the place of an earlier clinic takes its paper along, as long as nobody holds it in his hands (R42). */
function oldPaperGoes(m: Making, superseded: string | undefined): void {
  const its = paperOf(superseded), old = its === undefined ? null : m.c.find("paper", its);
  if (!old || old.props["state"] === "waived") return;
  if (old.props["state"] === "printed" || old.props["state"] === "marked" || isOut(m.c, old.key)) no("printed_already");
  const onItsWay = rows<{ kind: string; thing: string }>(m.c, "sql_effects_open", {}).some((e) => e.kind === "clinic" && e.thing === old.key);
  if (old.props["state"] !== "chosen" || onItsWay || ["clinic_attempt", "lms_paper_no", "lms_pool_no"].some((n) => old.props[n] !== undefined)) no("paper_made_already");
  m.add("waive_paper", { this: ref("paper", old.key) });
}

/** The text of a record: a draft goes on under its number, a saved one begins the next. */
function writeRecord(m: Making, student: string, day: string, text: Record<string, unknown>, said: { own?: readonly string[] | undefined; back?: readonly string[] | undefined; notices?: Readonly<Record<string, readonly string[]>> | undefined } = {}): void {
  const o = m.c.find("lesson_record", recordKey(student, day));
  // His own fields only ever join; one goes where he gave it back to the draft. A press that says nothing of them leaves an old record as it is.
  const own = said.own === undefined && said.back === undefined && o?.props["own_fields"] === undefined ? undefined
    : [...new Set([...ownFields(o?.props ?? {}), ...(said.own ?? [])])].filter((f) => !said.back?.includes(f));
  m.add("write_record", { this: ref("lesson_record", recordKey(student, day)), student: ref("student", student), lesson_on: day, ...text, ...(own ? { own_fields: own } : {}), ...(said.notices ? { told_notices: canonical(said.notices) } : {}), version: Number(o?.props["version"] ?? 0) + (o?.props["state"] === "draft" ? 0 : 1), written_at: m.c.now });
}

type Check = { homework: string; correction?: string | undefined; state: "checked" | "excused" } & Record<string, unknown>;
/**
 * A homework keeps what its last word wrote, and the engine clears no text: so each word writes every field, and one that holds no longer
 * says nothing. -1 is the share of an excused one, as `sql_homework_past` says it.
 */
const NOTHING = { checked: { absent_reason: "" }, excused: { done_percent: -1, not_done: [], grade: "" } } as const;
/** Each check is an object of its own (R42). A later one names the one that stands, and he must have seen that one. */
function checkHomework(m: Making, { homework, correction, ...check }: Check): void {
  const standing = the(m.c, "homework", homework).props, waits = standing["state"] === "given";
  if (correction !== undefined && waits) no("correction_of_nothing");
  if (correction !== undefined && !saw(m.p, `homework:${homework}`)) no("judged_already");
  // One that was given back names the entry which gave it back, and that is no correction: it is his first word on the work itself.
  m.add("check_homework", { this: ref("homework", homework), check: ref("homework_check", checkKey(m.p.tap)), corrects: correction === undefined && !waits ? undefined : standing["check"], correction, ...NOTHING[check.state], ...check, ...m.who });
}

function takeIn(m: Making<Extract<Press, { do: "take_in" }>>): void {
  const { p, c } = m, known = (alias: string): string[] => rows<{ key: string }>(c, "sql_student_by_alias", { alias }).map((r) => r.key);
  if (p.student !== undefined) {
    const o = the(c, "student", p.student);
    // The action writes over what is there: a second number would tie him to another pupil of the LMS without a word.
    if (o.props["student_id"] !== undefined || known(p.lms!).some((k) => k !== p.student)) no("student_known_already");
    m.add("register_student", { student: ref("student", p.student), slug: o.props["slug"], status: o.props["status"], student_id: p.lms });
    return;
  }
  // The press schema holds all of these for one who is not here yet.
  const name = p.name!, class_label = p.class_label!, part = p.part!, weekdays = p.weekdays!, from_on = p.from_on!, today = dayIn(c.now), plain = (s: string): string => s.normalize("NFC").replace(/\s+/g, " ").trim();
  if (name.trim() === "" || class_label.trim() === "") no("text_empty");
  if (p.lms !== undefined && known(p.lms).length > 0) no("student_known_already");
  // Every pupil here, also one who pauses or has left and sits in no lesson part.
  if (!p.another && (known(name).length > 0 || rows<{ name: string }>(c, "sql_students", {}).some((r) => plain(r.name) === plain(name)))) no("student_known_already");
  const pupil = pupilKeyOf(p.tap);
  m.add("register_student", { student: ref("student", pupil), slug: pupil, name, student_id: p.lms, status: from_on > today ? "onboarding" : "active" });
  m.add("enroll_student", { this: ref("enrollment", enrollmentKey(pupil, c.teacher, from_on)), student: ref("student", pupil), teacher: ref("teacher", c.teacher), class_label, part, weekdays, from_on });
}

const dayBefore = (day: string): string => new Date(Date.parse(day) - 24 * 3_600_000).toISOString().slice(0, 10);
/** A pupil who is known comes back, or changes class, part or weekdays. A time in a class is never rewritten: the old one ends, a new one begins. */
function joinClass(m: Making<Extract<Press, { do: "join_class" }>>): void {
  const { p, c } = m, pupil = the(c, "student", p.student), today = dayIn(c.now);
  if (p.class_label.trim() === "") no("text_empty");
  const goesOn = (e: StoredObject): boolean => { if (e.props["stayed"] === true) return true; const until = e.props["until_on"]; return until === undefined || String(until) >= p.from_on; };
  // Check all enrollments of the pupil (including ended ones) so backdated joins cannot overlap them (R65).
  const keys = new Set([
    ...rows<{ key: string; teacher: string }>(c, "sql_enrollments", { student: p.student }).filter((r) => r.teacher === c.teacher).map((r) => r.key),
    ...rows<{ part: string; key: string; about: string }>(c, "sql_board", { students: [p.student], today, recent: today }).filter((r) => r.part === "class" && r.about === c.teacher).map((r) => r.key),
  ]);
  const others = [...keys].filter((k) => k !== p.ends).map((k) => the(c, "enrollment", k)).filter(goesOn);
  // Two classes of one teacher at a time would show him twice; which one gives way, only the press can say.
  if (others.some((e) => String(e.props["from_on"] ?? "") <= p.from_on)) no("in_class_already");
  // One that has yet to begin cannot give way the day before: he ends it himself first.
  if (others.length > 0) no("class_begins_later");
  if (p.ends !== undefined) {
    const old = the(c, "enrollment", p.ends);
    if (keyOf(old.props["student"]) !== p.student) no("other_pupil");
    if (keyOf(old.props["teacher"]) !== c.teacher) no("not_yours");
    if (String(old.props["from_on"] ?? "") > p.from_on) no("class_begins_later");
    if (goesOn(old)) m.add("end_enrollment", { this: ref("enrollment", p.ends), until_on: dayBefore(p.from_on) });
  }
  // One who was away stands in no list of a lesson until he is active again.
  if (!["active", "onboarding"].includes(String(pupil.props["status"]))) m.add("register_student", { student: ref("student", p.student), slug: pupil.props["slug"], status: p.from_on > today ? "onboarding" : "active" });
  m.add("enroll_student", { this: ref("enrollment", enrollmentKey(p.student, c.teacher, p.from_on)), student: ref("student", p.student), teacher: ref("teacher", c.teacher), class_label: p.class_label, part: p.part, weekdays: p.weekdays, from_on: p.from_on });
}

function keepCounselling(m: Making<Extract<Press, { do: "keep_counselling" }>>): void {
  const { p, c } = m, off = c.draft(p)?.stops[0];
  if (off) no(off);
  const key = recordKey(p.student, p.day), counseling = ref("counseling", key), status = c.find("counseling", key)?.props["status"];
  const earlier = p.form_of === undefined ? undefined : c.find("counseling", p.form_of)?.props;
  if (earlier && keyOf(earlier["student"]) !== p.student) no("other_pupil");
  const prepare = (form: unknown): void => m.add("prepare_counseling", { counseling, student: ref("student", p.student), date: p.day, purpose: p.purpose ?? earlier?.["purpose"], form });
  // The actions of version 6 would open a closed talk again, or lose a result, without a word.
  if (status === "closed" && (p.step === "prepare" || p.step === "result")) no("counselling_closed");
  if ((p.step === "prepare" || p.step === "result") && p.text.trim() === "") no("text_empty");
  if (p.purpose !== undefined && p.purpose.trim() === "") no("text_empty");
  if (p.left.some((line) => line.trim() === "")) no("text_empty");
  if (p.promise && p.promise.text.trim() === "") no("text_empty");
  if (p.step === "prepare") { if (status !== undefined) no("exists_already"); prepare(p.text); }
  if (p.step === "result") { if (status === undefined) prepare(earlier?.["form"]); m.add("record_counseling", { counseling, result: p.text }); }
  if (p.step === "close") { if (status !== "held") no(status === "closed" ? "counselling_closed" : "not_held"); m.add("close_counseling", { counseling }); }
  if (p.step === "entered") m.add("tick_counseling_entered", { this: counseling, entered_on: dayIn(c.now) });
  const open = (n: number, text: string, due?: string): void => m.add("open_reminder", { reminder: ref("reminder", reminderKey(p.tap, n)), student: ref("student", p.student), text, kind: "follow_up", due, lesson_date: p.day });
  p.left.forEach((line, i) => open(i + 1, line));
  if (p.promise) open(p.left.length + 1, p.promise.text, p.promise.due);
  // A form is no talk: what was left over stays open until a result is kept (R66).
  if (p.step !== "prepare") for (const k of p.closes) {
    const of = keyOf(c.find("reminder", k)?.props["student"]);
    if (of !== undefined && of !== p.student) no("other_pupil");
    m.add("close_reminder", { reminder: ref("reminder", k) });
  }
}

/** Refuses with `not_his_book` (naming the unit) unless `unit` belongs to a book of `student` that is in use or finished within 30 days of `day` (never taken back). A missing unit is left to the store's own refusal. */
function unitInHisBook(c: PressContext, student: string, unit: string, day: string): void {
  const u = c.find("book_unit", unit);
  if (!u) return;
  const edition = keyOf(u.props["edition"]);
  if (edition === undefined) no("not_his_book", unit);
  const sb = c.find("student_book", studentBookKey(student, edition));
  if (!sb) no("not_his_book", unit);
  const state = sb.props["state"];
  if (state === "in_use") return;
  if (state === "finished") {
    const until = sb.props["until_on"];
    if (typeof until === "string" && (Date.parse(day) - Date.parse(until)) / 86_400_000 <= 30) return;
  }
  no("not_his_book", unit);
}

function takeTest(m: Making<Extract<Press, { do: "take_test" }>>): void {
  const { p, c } = m, day = dayIn(c.now);
  if (p.title.trim() === "") no("text_empty");
  unitInHisBook(c, p.student, p.unit, p.on);
  const open = rows<{ part: string; key: string; kind: string }>(c, "sql_board", { students: [p.student], today: day, recent: day }).filter((r) => r.part === "paper" && r.kind === "daily_test").map((r) => c.find("paper", r.key)?.props);
  if (open.some((o) => keyOf(o?.["section"]) === p.unit && o?.["level"] === p.level)) no("test_open_already");
  // One with a result or a marked paper is done: of this unit and level, or any with this number.
  const unitObj = c.find("book_unit", p.unit), edition = keyOf(unitObj?.props["edition"]);
  const scored = edition !== undefined && rows<{ what: string; unit: string; level: string; number: string; state: string }>(c, "sql_daily_tests", { student: p.student, edition })
    .some((r) => (r.what === "sitting" || (r.what === "paper" && r.state === "marked")) && ((r.unit === p.unit && r.level === p.level) || r.number === p.number));
  if (scored || rows(c, "sql_sittings_by_number", { student: p.student, lms_paper_no: p.number }).length > 0) no("test_open_already");
  const taken = rows<{ unit: string; level: string }>(c, "sql_paper_no_taken", { number: p.number, unit: p.unit, level: p.level })[0];
  if (taken) no("paper_no_twice", `${taken.unit} ${taken.level}`);
  const number = p.level === "basic" ? "daily_basic" : "daily_advanced";
  const otherField = p.level === "basic" ? "daily_advanced" : "daily_basic";
  if (unitObj?.props[otherField] === p.number) no("paper_no_twice", `${p.unit} ${p.level === "basic" ? "advanced" : "basic"}`);
  const standing = unitObj?.props[number];
  if (typeof standing === "string" && standing !== "" && standing !== p.number && !p.replaces_no) no("paper_no_differs", `${standing} -> ${p.number}`);
  m.add("register_paper", { this: ref("paper", paperKey(p.tap)), title: p.title, student: ref("student", p.student), section: ref("book_unit", p.unit), level: p.level, lms_paper_no: p.number, made_on: p.on, ...m.who });
  // Found or typed once, it is known for every pupil; replacing a standing number requires `replaces_no: true`.
  if (standing !== p.number) m.add("note_daily_papers", { this: ref("book_unit", p.unit), [number]: p.number, ...(p.replaces_no ? { replaces_no: true } : {}) });
}

function takeOut(m: Making<Extract<Press, { do: "take_out" }>>): void {
  const { p, c } = m, paper = the(c, "paper", p.paper), old = keysOf(paper.props["items"]), out = keysOf(paper.props["dropped"]);
  // A daily test prints whole by its number, and the items of an exam are its numbers.
  if (isDaily(paper) || paper.props["kind"] === "exam") no("not_a_clinic");
  if (p.dropped.some((x) => !p.items.includes(x)) || (old.length > 0 && p.items.some((x) => !old.includes(x) && !out.includes(x)))) no("items_unknown");
  const items = p.items.filter((x) => !p.dropped.includes(x));
  if (items.length === 0) no("clinic_empty");
  itemsFirst(m, p.items);
  m.add("fill_paper", { this: ref("paper", p.paper), items: refs("item", items), dropped: refs("item", [...out.filter((x) => !p.items.includes(x)), ...p.dropped]) });
}

function leaveOut(m: Making<Extract<Press, { do: "leave_out" }>>): void {
  const { p, c } = m, [of, pupil] = [p.object.slice(0, p.object.lastIndexOf("|")), p.object.slice(p.object.lastIndexOf("|") + 1)];
  const student = p.student ?? (p.what === "exam_marks" ? pupil : undefined);
  const key = leftKey(p.what, p.object);
  const takingBack = p.takes_back !== undefined;
  if (takingBack) {
    if (p.in_force || p.takes_back !== key) no("not_backwards");
    const standing = c.find("left_out", key);
    if (!standing || standing.props["in_force"] !== true) no("taken_back_already");
  }
  m.add("leave_out", { this: ref("left_out", key), what: p.what, object: p.object, student: student === undefined ? undefined : ref("student", student), on_day: p.on, in_force: p.in_force, ...(p.takes_back === undefined ? {} : { takes_back: p.takes_back }), ...m.who });
  if (p.what === "paper") {
    const state = the(c, "paper", p.object).props["state"];
    if (state === "marked") no("not_backwards");
    if (takingBack) {
      if (state === "waived") m.add("unwaive_paper", { this: ref("paper", p.object) });
    } else {
      // Without `takes_back`, a paper that was waived stays waived.
      if (!p.in_force) no("not_backwards");
      if (state !== "waived") m.add("waive_paper", { this: ref("paper", p.object) });
    }
  }
  if (p.what === "exam_marks") {
    if (p.in_force && !takingBack) paperMarked(m, the(c, "paper", of), pupil);
    else if (!p.in_force) examReopened(m, the(c, "paper", of), pupil);
  }
}

/** The text that stands on the LMS becomes the saved one here, whole: what it does not have must not stay from ours. */
function keepThere(m: Making<Extract<Press, { do: "keep_there" }>>): void {
  const { p, c } = m, there = c.there(p.what, p.object) ?? no("read_failed"), [owner, day] = [p.object.slice(0, p.object.indexOf("|")), p.object.slice(p.object.indexOf("|") + 1)];
  if (there.digest !== p.digest) no("plan_differs");
  if (p.what === "lesson_record") {
    const ours = c.find("lesson_record", p.object)?.props ?? {}, codes = Object.fromEntries(["attendance", "daily_test", "previous_homework"].filter((n) => ours[n] !== undefined).map((n) => [n, n === "attendance" ? "" : "-1"]));
    writeRecord(m, owner, day, { progress: "", homework: "", lesson_memo: "", ...codes, ...there.fields }, { own: Object.keys(there.fields) });
    m.add("settle_record", { this: ref("lesson_record", p.object), state: "on_lms" });
  } else {
    if (owner !== c.teacher) no("not_yours");
    m.add("write_cism_week", { this: ref("cism_week", p.object), teacher: ref("teacher", owner), week: day, ...there.fields, written_at: c.now });
    m.add("settle_cism_week", { this: ref("cism_week", p.object), state: "on_lms" });
  }
}

/** Presses that say how something was done: what stands there without their page knowing is somebody's word on the same thing. */
const VERDICTS: readonly Press["do"][] = ["judge_section", "judge_item", "check_homework", "uncheck_homework", "mark_answers"];
/** True when the photo already stored under this digest has the same kind, pupil and book as the press (R23). */
function samePhoto(p: Press, c: PressContext): boolean {
  if (p.do !== "keep_photo") return false;
  const o = c.find("photo", p.digest);
  return o !== null && o.props["kind"] === p.kind && keyOf(o.props["student"]) === p.student && keyOf(o.props["edition"]) === p.edition;
}
/**
 * What he writes over he must have seen (R23). `expected` can only hold a revision, so the store cannot say "there was none when I looked":
 * that, and an object the page did not name at all, is asked here. It comes after the making, so that a rule that says no is not hidden behind a question.
 * The same photo with the same content (digest, kind, pupil, book) is no error and no question, whatever the page knew of its revision.
 */
function sawWhatStands({ p, c }: Making): void {
  const skip = samePhoto(p, c) ? `photo:${(p as Extract<Press, { do: "keep_photo" }>).digest}` : "";
  const there = (id: string): boolean => id !== skip && c.find(...splitId(id)) !== null;
  if (writesOver(p, c.teacher).some((id) => p.saw[id] === undefined && there(id))) no(VERDICTS.includes(p.do) ? "judged_already" : "revision_conflict");
  if (Object.entries(p.saw).some(([id, r]) => r === "" && there(id))) no("revision_conflict");
}

/**
 * The revision that a press must find. A record and a week move also when the runner settles them, and then no word of them has changed: what
 * he saw is compared field by field with what stands there, and only another text is a question. The store still looks at the revision, so
 * whatever comes between this reading and the batch is asked about.
 */
function asSeen(c: PressContext, does: Press["do"], id: string, seen: string): string {
  const [type, key] = splitId(id), marked = type === "paper" && does === "mark_paper";
  if (!marked && !SOURCE_OF_TEXT.includes(type)) return seen;
  const now = c.find(type, key);
  if (!now || now.revision === seen) return seen;
  const then = c.was(type, key, seen);
  // The service writes the items of a printed DailyTest behind him (R79). He marks by number, so nothing that he saw is another now.
  if (marked) {
    const bare = (o: StoredObject): string => canonical({ ...o.props, items: null, dropped: null });
    return then && keysOf(then.props["items"]).length === 0 && bare(then) === bare(now) ? now.revision : seen;
  }
  const said = (o: StoredObject): string => canonical(TEXT_OF[type]!.map((n) => o.props[n] ?? null));
  return then && said(then) === said(now) ? now.revision : seen;
}

export function fromPress(p: Press, c: PressContext): Made {
  const m = making(p, c);
  try {
    gather(m);
    sawWhatStands(m);
    if (m.made.length > 64) no("too_many_at_once");
    const skip = samePhoto(p, c) ? `photo:${(p as Extract<Press, { do: "keep_photo" }>).digest}` : "";
    const expected = Object.entries(p.saw).filter(([id, r]) => r !== "" && id !== skip).map(([id, revision]) => ({ id: ref(...splitId(id)), revision: asSeen(c, p.do, id, revision) }));
    const batch: PressBatch = { request_id: p.tap, agent: c.teacher, session: p.device, actions: m.made.map((a, i) => ({ ...a, parameters: Object.fromEntries(Object.entries(a.parameters).filter(([, v]) => v !== undefined)), request_id: String(i + 1), ...(i === 0 && expected.length ? { expected } : {}) })) };
    const seen = "decided" in p ? bytes(p.decided.seen) : 0;
    if ((p.do === "approve_text" || p.do === "request_effect") && bytes(batch) - seen + Math.max(seen, BOUNDS.seen) > BOUNDS.request) no("content_too_long");
    if (bytes(batch) > ENGINE_BYTES) no("too_many_at_once");
    return { ok: true, batch, ...(inRecordToday(p, c.find, c.now) ? { note: "in_record_today" } : {}) };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, code: e.code, ...(e.field !== undefined ? { field: e.field } : {}) };
    throw e;
  }
}

function gather(m: Making): void {
  const { p, c, add, who } = m;
  /** `object`: what the proposal was about; `kept`: rows the service adds, never the page (Q6, Q8, Q9). */
  const core = (d: Decided, choice: string, key = decisionKey(p.tap), object = "", kept: readonly SeenRow[] = []): Record<string, unknown> => {
    if (hasReservedSeen(d.seen)) no("seen_reserved");
    const said = d.rule !== undefined && d.proposed !== undefined;
    const basis = said && object !== "" ? (c.offered?.(object, d.rule!, d.proposed!)?.basis ?? null) : null;
    return {
      this: ref("lesson_decision", key), proposal_by: d.proposal_by, proposal: d.proposal, proposal_version: d.proposal_version, ...proposalOf(p, d, basis),
      seen: [...d.seen, ...(said ? ruleRows(d.rule!, d.proposed, basis, p.at) : []), ...kept], options: d.options, choice, reason_code: d.reason_code, reason: d.reason, blind: d.blind, on_paper_first: d.on_paper_first,
      supersedes: d.supersedes === undefined ? undefined : ref("lesson_decision", d.supersedes), correction: d.correction, ...who,
    };
  };
  const silent: readonly SeenRow[] = c.silent ?? [];
  const check = (d: Decided): Record<string, unknown> => ({ expected: d.expected, check_on: d.check_on });
  const pupil = (key: string | undefined): StoreRef | undefined => (key === undefined ? undefined : ref("student", key));
  const maybe = (type: string, key: string | undefined): StoreRef | undefined => (key === undefined ? undefined : ref(type, key));

  switch (p.do) {
    // ---- Decisions ----
    case "judge_section": {
      sectionFirst(m, p.section_state, p.on);
      for (const [n, item] of p.with_items.entries()) {
        const last = the(c, "attempt_item", item).props["decision"] as StoreRef | undefined;
        // The proposal spoke of the section; counted again with each answer, one hidden case would weigh as many (R47).
        const { supersedes: _s, correction: _c, proposal: _p, proposal_version: _v, rule: _r, proposed: _d, ...own } = p.decided;
        // Taken back as a slip, the word on each answer was the same slip: nothing is to be learnt from it either.
        const slip = p.decided.correction === "typo" && last !== undefined && last.native_key.startsWith(`${p.decided.supersedes}.`);
        add("judge_item", { ...core({ ...own, proposal_by: "nobody", blind: false, ...(last ? { supersedes: last.native_key, correction: slip ? ("typo" as const) : ("new_fact" as const) } : {}) }, p.verdict, `${decisionKey(p.tap)}.${n + 1}`), ...check(p.decided), attempt_item: ref("attempt_item", item), verdict: p.verdict, solved_again: false });
      }
      if (p.verdict === "checked_on_paper") gradeWhatIsChecked(m, p.with_items);
      else unmarkPaperIfUnchecked(m, p.with_items);
      add("judge_section", { ...core(p.decided, p.verdict, decisionKey(p.tap), `section_state:${p.section_state}`, silent), ...check(p.decided), section_state: ref("section_state", p.section_state), verdict: p.verdict, since_on: p.on });
      break;
    }
    case "judge_item":
      add("judge_item", { ...core(p.decided, p.verdict, decisionKey(p.tap), `attempt_item:${p.attempt_item}`, silent), ...check(p.decided), attempt_item: ref("attempt_item", p.attempt_item), verdict: p.verdict, solved_again: p.solved_again });
      if (p.verdict === "checked_on_paper") gradeWhatIsChecked(m, [p.attempt_item]);
      else unmarkPaperIfUnchecked(m, [p.attempt_item]);
      break;
    case "choose_clinic": {
      if (p.items.length > CLINIC_ITEMS || p.dropped.length > CLINIC_ITEMS) no("clinic_too_large");
      if (p.title.trim() === "") no("text_empty");
      if (p.section !== undefined) unitInHisBook(c, p.student, p.section, p.on);
      const sameReplaced = p.replaces !== undefined && p.replaces === paperOf(p.decided.supersedes);
      if (!sameReplaced) oldPaperGoes(m, p.decided.supersedes);
      itemsFirst(m, [...p.items, ...p.dropped]);
      add("choose_clinic", { ...core(p.decided, `${p.kind}: ${p.items.length || p.types.length}`, decisionKey(p.tap), `student:${p.student}`, silent), ...check(p.decided), paper: ref("paper", paperKey(p.tap)), student: ref("student", p.student), kind: p.kind, occasion: p.occasion, title: p.title,
        sources: refs("sitting", p.sources), section: maybe("book_unit", p.section ?? sharedPlace(c, p.sources)), items: refs("item", p.items), types: refs("item_type", p.types), per_type: p.per_type, dropped: refs("item", p.dropped), made_on: p.on, replaces: maybe("paper", p.replaces) });
      if (p.replaces !== undefined) add("waive_paper", { this: ref("paper", p.replaces) });
      break;
    }
    case "set_homework":
      if (p.text.trim() === "") no("text_empty");
      for (const u of p.units) unitInHisBook(c, p.student, u, p.given_on);
      for (const x of p.parts ?? []) {
        if (x.on === "book_unit") { unitInHisBook(c, p.student, x.key, p.given_on); continue; }
        // An exam of a grade belongs to no pupil and names those who sit it.
        const of = the(c, x.on, x.key).props, whose = of["student"] === undefined ? keysOf(of["pupils"]) : [keyOf(of["student"])];
        if (!whose.includes(p.student)) no("other_pupil", x.key);
      }
      add("set_homework", { ...core(p.decided, `${p.item_count ?? "unknown"} items until ${p.due_on}`, decisionKey(p.tap), `student:${p.student}`, silent), ...check(p.decided), homework: ref("homework", homeworkKey(p.tap)), student: ref("student", p.student), given_on: p.given_on, due_on: p.due_on, text: p.text, units: refs("book_unit", p.units), parts: p.parts?.length ? p.parts : undefined, item_count: p.item_count, item_count_known: p.item_count_known, free_days: p.free_days });
      break;
    case "choose_next":
      add("choose_next", { ...core(p.decided, p.unit, decisionKey(p.tap), "", silent), ...check(p.decided), student_book: ref("student_book", p.student_book), unit: ref("book_unit", p.unit), for_on: p.for_on });
      break;
    case "choose_exam_items":
      itemsFirst(m, p.items);
      add("choose_exam_items", { ...core(p.decided, `${p.items.length} items`, decisionKey(p.tap), "", silent), ...check(p.decided), paper: ref("paper", p.paper), items: refs("item", p.items) });
      break;
    case "adopt_standard": {
      if (p.text.trim() === "" || (p.opens && p.opens.title.trim() === "")) no("text_empty");
      if (p.opens) add("open_standard", { this: ref("standard", p.standard), title: p.opens.title, decides: p.opens.decides });
      if (!p.settles) {
        add("adopt_standard", { ...core(p.decided, p.text.slice(0, 200)), standard: ref("standard", p.standard), version: ref("standard_version", `${p.standard}|${p.number}`), number: p.number, text: p.text });
        break;
      }
      const name = ruleName(p.settles.rule);
      const stored = the(c, "proposing_rule", name);
      const currentVersion = String(stored.props["version"] ?? "1");
      const { base, settings: currentSettings } = parseVersion(currentVersion);
      const nextVersion = printVersion(base, p.settles.settings);
      const ruleDef = c.replayable?.(name) ?? REPLAYABLE[name];
      const former = currentSettings ?? ruleDef?.start ?? null;
      if (p.settles.offer.back !== true) {
        const allRows = rows<RuleCaseRow>(c, "sql_rule_cases", { rule: name, since: "" });
        const firstOwn = firstOwnDecisionAt(allRows);
        if (firstOwn === null || Date.parse(c.now) - Date.parse(firstOwn) < LEARN_BAR.min_days_before_adopt * 86_400_000) no("too_early");
        if (!ruleDef) no("offer_moved");
        const countsFrom = String(stored.props["counts_from"] ?? "");
        const sinceRows = countsFrom ? rows<RuleCaseRow>(c, "sql_rule_cases", { rule: name, since: countsFrom }) : allRows;
        const fresh = offer(ruleDef, currentSettings ?? ruleDef.start, casesFromRows(sinceRows), dayIn(c.now));
        const sent = p.settles.offer;
        if (
          !fresh
          || canonical(fresh.settings) !== canonical(p.settles.settings)
          || fresh.met_now !== sent.met_now
          || fresh.met_new !== sent.met_new
          || fresh.of !== sent.of
          || fresh.pupils !== sent.pupils
          || canonical(fresh.cases) !== canonical(sent.cases)
        ) no("offer_moved");
      }
      const keptOffer = offerRows(`${name}@${nextVersion}`, { rule: name, settings: p.settles.settings, former, ...p.settles.offer }, c.now);
      add("adopt_standard", { ...core(p.decided, p.text.slice(0, 200), decisionKey(p.tap), "", keptOffer), standard: ref("standard", p.standard), version: ref("standard_version", `${p.standard}|${p.number}`), number: p.number, text: p.text });
      add("renew_rule", { this: ref("proposing_rule", name), version: nextVersion });
      break;
    }
    case "retire_standard":
      if (p.why.trim() === "") no("reason_missing");
      add("retire_standard", { ...core(p.decided, "retired"), standard: ref("standard", p.standard), why: p.why });
      break;
    case "record_outcome":
      if (p.text !== undefined && p.text.trim() === "") no("text_empty");
      add("record_outcome", { decision: ref("lesson_decision", p.decision), verdict: p.verdict, cause: p.cause, evidence: refs("attempt_item", p.evidence), text: p.text, excused: p.excused, supersedes: maybe("outcome", p.supersedes), correction: p.correction, ...who });
      break;

    // ---- What goes out ----
    case "approve_text": {
      // The digest proves what he was shown; the store must hold that very text, or the runner would stop it later.
      if (approvalDigest({ ...p, thing: "" }) !== p.digest || canonical(contentNow(p, c.find)) !== canonical(p.content)) no("text_not_shown");
      const d = allowed(p, c);
      if (bytes(p.content) > BOUNDS.content) no("content_too_long");
      takePlace(m, { ...p, thing: "", papers: [] }, p.replaces);
      if (p.kind === "daily_record") add("approve_record", { this: ref("lesson_record", recordKey(p.subject, p.day)) });
      if (p.kind === "cism") add("approve_cism_week", { this: ref("cism_week", `${c.teacher}|${p.day}`) });
      add("approve_text", { ...core(p.decided, p.kind, decisionKey(p.tap), "", c.textDiff ?? []), text: ref("text_version", textKey(p.tap)), effect: ref("effect", effectKey(p.tap)), kind: p.kind, job: d.job, subject: p.subject, student: pupil(p.student), day: p.day, recipient: p.recipient, digest: p.digest, base: p.base, content: canonical(p.content),
        uses: usesOf(m, p.kind, p.decisions, p.sittings, recordsTold(p.kind, p.subject, p.day, p.content)), decisions: refs("lesson_decision", p.decisions), sittings: refs("sitting", p.sittings) });
      break;
    }
    case "request_effect": {
      if (approvalDigest(p) !== p.digest) no("text_not_shown");
      if (p.kind === "print" && p.thing.startsWith("report:")) gapsGoneOn(c, p.thing.slice("report:".length));
      else if (p.kind === "drive" && (c.find("book_report", p.thing) !== null || c.draft(p)?.job === "book_report")) gapsGoneOn(c, p.thing);
      const holds = HOLDS_PAPERS.includes(p.kind);
      // Without its paper the number that comes back would have no place to stand.
      if (!holds && p.paper === undefined) no("paper_missing");
      if (holds ? p.papers.length > 0 && p.thing !== p.papers[0] : p.papers.length > 0) no("thing_missing");
      const d = allowed(p, c);
      if (bytes(p.content) > BOUNDS.content) no("content_too_long");
      for (const k of p.papers) { const of = keyOf(the(c, "paper", k).props["student"]); if (of !== undefined && p.student !== undefined && of !== p.student) no("other_pupil"); }
      wholeSheets(c, p.papers);
      takePlace(m, p, p.replaces);
      add("request_effect", { this: ref("effect", effectKey(p.tap)), kind: p.kind, job: d.job, subject: p.subject, student: pupil(p.student), thing: p.thing, day: p.day, recipient: p.recipient, digest: p.digest, base: p.base, content: canonical(p.content),
        uses: usesOf(m, p.kind, [], []), paper: holds ? undefined : maybe("paper", p.paper), papers: refs("paper", p.papers), sheets_total: p.sheets_total, ...who });
      break;
    }
    case "cancel": onEffect(m, p.effect, { name: "cancel" }); break;
    case "still_yes": onEffect(m, p.effect, { name: "still_yes" }); break;
    // Whether a number may be missing, the rule of the kind says (`move`, R35).
    case "his_word": onEffect(m, p.effect, { name: "his_word", happened: p.happened, ...(p.number === undefined ? {} : { number: p.number }), ...(p.no_number === undefined ? {} : { no_number: p.no_number }) }); break;
    case "count_sheets": onEffect(m, p.effect, { name: "sheets_counted", sheets: p.sheets, printer_stopped: p.printer_stopped }); break;
    case "name_first": add("name_first", { this: ref("effect_gate", p.kind), kind: p.kind, subject: p.subject, teacher: ref("teacher", c.teacher) }); break;
    case "open_kind": add("open_kind", { this: ref("effect_gate", p.kind) }); break;
    case "see_stray": add("see_stray", { this: ref("stray_effect", p.stray) }); break;
    case "see_restore": add("see_restore", { this: ref("store_restore", p.restore) }); break;
    case "start_rule": add("start_rule", { this: ref("proposing_rule", ruleName(p.rule)) }); break;

    // ---- The lesson ----
    case "check_homework": {
      // Not every device that checks a homework has a draft open; where there is one, its stops hold.
      const off = c.draft(p)?.stops[0];
      if (off) no(off);
      const done = p.absent_reason !== undefined ? { state: "excused" as const, absent_reason: p.absent_reason }
        : { state: "checked" as const, done_percent: p.all_done ? 100 : p.done_percent, not_done: p.all_done ? [] : p.not_done, grade: p.grade ?? "" };
      checkHomework(m, { homework: p.homework, correction: p.correction, ...done, ...proposalOf(p, p), proposed: p.proposed === undefined ? undefined : canonical(p.proposed), proposal_version: p.rule, blind: p.blind });
      break;
    }
    case "uncheck_homework": {
      const homework = the(c, "homework", p.homework).props;
      if (homework["state"] === "given") no("not_checked_yet");
      if (!saw(p, `homework:${p.homework}`)) no("judged_already");
      const student = keyOf(homework["student"]);
      const standingCheck = c.find("homework_check", keyOf(homework["check"]) ?? "");
      const day = seoulDay(standingCheck?.props["tapped_at"]) || dayIn(c.now);
      const rec = student ? c.find("lesson_record", recordKey(student, day)) : null;
      const prev = rec?.props["previous_homework"];
      if (rec && rec.props["state"] === "draft" && prev !== undefined && prev !== "" && prev !== "-1") {
        // The grade goes with the check it came from, and the field follows the draft again: the next check fills it.
        writeRecord(m, student!, day, { previous_homework: "-1" }, { back: ["previous_homework"] });
      }
      add("give_homework_back", { this: ref("homework", p.homework), check: ref("homework_check", checkKey(p.tap)), corrects: homework["check"], correction: "typo", ...who });
      break;
    }
    case "write_record": writeRecord(m, p.student, p.day, p.text, { own: p.own_fields, back: p.given_back, notices: p.notices }); break;
    case "not_here": {
      if (!p.here && p.reason === undefined) no("excuse_missing");
      writeRecord(m, p.student, p.day, { attendance: p.here ? "Y" : "N", absent_reason: p.here ? "" : p.reason }, { own: ["attendance"] });
      if (p.homework === undefined) break;
      const homework = the(c, "homework", p.homework).props;
      if (p.here) {
        // He came after all: the excuse is taken back and the homework waits for its check again, or it would be gone without a word (R16).
        // One that he checked meanwhile stays checked.
        if (homework["state"] !== "excused") break;
        if (!saw(p, `homework:${p.homework}`)) no("judged_already");
        add("give_homework_back", { this: ref("homework", p.homework), check: ref("homework_check", checkKey(p.tap)), corrects: homework["check"], correction: "new_fact", ...who });
        break;
      }
      checkHomework(m, { homework: p.homework, state: "excused", absent_reason: p.reason, blind: false, correction: homework["state"] === "given" ? undefined : "new_fact" });
      break;
    }
    case "mark_paper": markPaper(m as Making<typeof p>); break;
    case "mark_answers": markAnswers(m as Making<typeof p>); break;
    case "keep_step":
      if (p.takes_back === undefined) unitInHisBook(c, p.student, p.unit, p.on);
      add("keep_step", { this: ref("lesson_step", stepKey(p.tap)), student: ref("student", p.student), unit: ref("book_unit", p.unit), step: p.step, done: p.done, on_day: p.on, ...(p.takes_back === undefined ? {} : { takes_back: ref("lesson_step", p.takes_back) }), ...who });
      break;
    case "note_stuck":
      if (p.concept.trim() === "") no("text_empty");
      if (p.unit !== undefined) unitInHisBook(c, p.student, p.unit, p.on);
      if (p.ask_unit !== undefined) unitInHisBook(c, p.student, p.ask_unit, p.on);
      add("record_stuck_point", { this: ref("stuck_point", stuckKey(p.tap)), student: ref("student", p.student), concept: p.concept, level: p.level, unit: maybe("book_unit", p.unit), found_on: p.on, ask_on: p.ask_on, ask_unit: maybe("book_unit", p.ask_unit), ...who });
      break;
    case "ask_stuck":
      if (p.ask_unit !== undefined) {
        const pupilOf = keyOf(the(c, "stuck_point", p.stuck_point).props["student"]);
        if (pupilOf !== undefined) unitInHisBook(c, pupilOf, p.ask_unit, p.ask_on);
      }
      add("ask_stuck_again", { this: ref("stuck_point", p.stuck_point), level: p.level, ask_on: p.ask_on, ask_unit: maybe("book_unit", p.ask_unit), ...who });
      break;
    case "close_stuck":
      if (p.end === "closed_by_him" && (!p.reason || p.reason.trim() === "")) no("reason_missing");
      add("close_stuck_point", { this: ref("stuck_point", p.stuck_point), end: p.end, end_reason: p.reason, ended_on: p.on, ...who });
      break;
    case "take_test": takeTest(m as Making<typeof p>); break;
    case "take_out": takeOut(m as Making<typeof p>); break;
    case "leave_out": leaveOut(m as Making<typeof p>); break;
    case "call_marked": add("call_marked", { this: ref("paper", p.paper), why: p.why, ...who }); break;
    case "remind":
      if (p.text.trim() === "") no("text_empty");
      if (p.until_on !== undefined && p.until_on < p.due) no("until_before_due");
      if (p.reminder !== undefined) {
        const existing = the(c, "reminder", p.reminder);
        if (existing.props["status"] !== "open") no("reminder_not_open");
        add("edit_reminder", { this: ref("reminder", p.reminder), text: p.text, due: p.due, ...(p.until_on !== undefined ? { until_on: p.until_on } : {}), updated_at: c.now });
      } else {
        const key = reminderKey(p.tap);
        add("open_reminder", { reminder: ref("reminder", key), student: pupil(p.student), text: p.text, kind: p.kind, due: p.due, updated_at: c.now });
        if (p.until_on !== undefined) add("edit_reminder", { this: ref("reminder", key), until_on: p.until_on, updated_at: c.now });
      }
      break;
    case "reminded": add("close_reminder", { reminder: ref("reminder", p.reminder) }); break;

    // ---- On the way ----
    case "keep_note":
      if (p.text.trim() === "") no("text_empty");
      add("keep_field_note", { this: ref("field_note", noteKey(p.tap)), student: pupil(p.student), kind: p.kind, way: p.way, text: p.text, noted_at: p.at, unit: maybe("book_unit", p.unit), teacher: who["teacher"], device: p.device });
      break;
    case "keep_photo": {
      const its = { this: ref("photo", p.digest), student: pupil(p.student), kind: p.kind, edition: maybe("book_edition", p.edition), taken_at: p.at, teacher: who["teacher"], device: p.device };
      // The same bytes have the same key: taken twice it is one photo, not a fault.
      if (c.find("photo", p.digest)) add("keep_photo_again", its);
      else add("keep_photo", { ...its, digest: p.digest, file: `${p.digest.slice(0, 2)}/${p.digest}` });
      break;
    }
    case "mark_read": add(p.what === "photo" ? "see_photo" : "see_field_note", { this: ref(p.what, p.key) }); break;
    case "keep_counselling": keepCounselling(m as Making<typeof p>); break;
    case "write_cism":
      if (bytes(p.fields) > BOUNDS.week) no("content_too_long");
      add("write_cism_week", { this: ref("cism_week", `${c.teacher}|${p.week}`), teacher: ref("teacher", c.teacher), week: p.week, fields: p.fields, written_at: c.now });
      break;
    case "keep_there": keepThere(m as Making<typeof p>); break;

    // ---- Books, exams ----
    case "begin_book": {
      if (p.role.trim() === "" || (p.own && p.own.title.trim() === "")) no("text_empty");
      const own = ownKey(p.tap), edition = p.edition ?? own;
      if (p.own) {
        add("record_book", { this: ref("book", own), title: p.own.title });
        add("record_edition", { this: ref("book_edition", own), book: ref("book", own), label: p.own.title });
        // A section, so that he can judge it before anybody has typed the contents.
        add("record_unit", { this: ref("book_unit", own), edition: ref("book_edition", own), level: "section", title: p.own.title, position: 1, page: p.own.page });
      }
      add("give_book", { this: ref("student_book", studentBookKey(p.student, edition)), student: ref("student", p.student), edition: ref("book_edition", edition), role: p.role, from_on: p.on, role_on: p.on, book_no: p.book_no, at_unit: p.own ? ref("book_unit", own) : undefined, ...who });
      break;
    }
    case "unbegin_book": {
      const book = the(c, "student_book", p.student_book);
      if (book.props["state"] !== "in_use") no("book_not_in_use");
      const hangs = rows<{ what: string; n: number }>(c, "sql_book_hangs", { student_book: p.student_book });
      if (hangs.length > 0) no("book_has_work", hangs.map((h) => BOOK_WORK_WORDS[h.what] ?? h.what).join(", "));
      add("unbegin_book", { this: ref("student_book", p.student_book), ...who });
      break;
    }
    case "set_book_role":
      if (p.role.trim() === "") no("text_empty");
      the(c, "student_book", p.student_book);
      add("set_book_role", { this: ref("student_book", p.student_book), role: p.role, role_on: dayIn(p.at), ...who });
      break;
    case "end_book":
      if (the(c, "student_book", p.student_book).props["state"] !== "in_use") no("book_not_in_use");
      add("end_book", { this: ref("student_book", p.student_book), state: "finished", until_on: p.on });
      break;
    case "check_book_report": {
      const was = c.find("book_report", p.student_book)?.props, same = (k: readonly string[]): string => canonical([...new Set(k)].sort());
      // Read anew with the same holes, his word on it and where its file is stay; a draft is made only of other holes.
      if (was && same(keysOf(was["missing"])) === same(p.missing)) add("redraft_book_report", { this: ref("book_report", p.student_book), made_at: c.now });
      else add("draft_book_report", { this: ref("book_report", p.student_book), student: the(c, "student_book", p.student_book).props["student"], student_book: ref("student_book", p.student_book), missing: refs("book_unit", p.missing), made_at: c.now });
      break;
    }
    case "move_book_report":
      if (p.state === "go_on") add("accept_gaps", { this: ref("book_report", p.book_report), gaps_accepted: refs("book_unit", p.gaps ?? []) });
      else if (p.state === "submitted") {
        const standing = c.find("book_report", p.book_report);
        if (standing && standing.props["state"] !== "submitted") gapsGoneOn(c, p.book_report);
        add("hand_in_report", { this: ref("book_report", p.book_report), submitted_on: p.on });
      }
      else if (p.state === "not_handed_in") add("take_back_report", { this: ref("book_report", p.book_report), state: c.find("book_report", p.book_report)?.props["drive_file"] ? "on_drive" : "printed" });
      else add("hold_back_report", { this: ref("book_report", p.book_report) });
      break;
    case "begin_exam":
      if (p.title.trim() === "") no("text_empty");
      add("draft_exam", { this: ref("paper", p.paper), title: p.title, grade: p.grade, student: pupil(p.student), items: [], types: [], dropped: [], made_on: p.on, pupils: refs("student", p.pupils.length || p.student === undefined ? p.pupils : [p.student]), ...who });
      break;
    case "set_exam_slot":
      if (p.meant_to_catch !== undefined && p.meant_to_catch.trim() === "") no("text_empty");
      itemsFirst(m, [...p.candidates, ...(p.item === undefined ? [] : [p.item])]);
      add("set_exam_slot", { this: ref("exam_slot", `${p.paper}|${p.number}`), paper: ref("paper", p.paper), number: p.number, candidates: refs("item", p.candidates), item: maybe("item", p.item), meant_to_catch: p.meant_to_catch, expected_percent: p.expected_percent, points: p.points, purpose_by: p.purpose_by ?? (p.meant_to_catch === undefined && p.expected_percent === undefined ? undefined : "nobody") });
      break;

    // ---- Pupil, class, days ----
    case "take_in": takeIn(m as Making<typeof p>); break;
    case "join_class": joinClass(m as Making<typeof p>); break;
    case "end_class": {
      const owner = keyOf(c.find("enrollment", p.enrollment)?.props["teacher"]);
      if (owner !== undefined && owner !== c.teacher) no("not_yours");
      add("end_enrollment", { this: ref("enrollment", p.enrollment), until_on: p.until_on });
      break;
    }
    case "stay_in_class": {
      const en = the(c, "enrollment", p.enrollment);
      if (keyOf(en.props["teacher"]) !== c.teacher) no("not_yours");
      if (en.props["until_on"] === undefined || en.props["stayed"] === true) no("not_ended");
      const other = c.ask("sql_other_enrollment", { enrollment: ref("enrollment", p.enrollment) });
      if (typeof other === "number" && other > 0) no("in_class_already");
      add("stay_in_class", { this: ref("enrollment", p.enrollment), stayed_by: ref("teacher", c.teacher), stayed_device: p.device, stayed_at: p.at });
      break;
    }
    case "set_exception":
      if (p.text.trim() === "") no("text_empty");
      if (p.replaces !== undefined) {
        if (keyOf(the(c, "standard_exception", p.replaces).props["student"]) !== p.student) no("other_pupil");
        add("end_exception", { this: ref("standard_exception", p.replaces) });
      }
      add("set_exception", { this: ref("standard_exception", exceptionKey(p.tap)), student: ref("student", p.student), about: p.about, text: p.text, until_book: maybe("student_book", p.until_book) });
      break;
    case "end_exception": add("end_exception", { this: ref("standard_exception", p.exception) }); break;
    case "set_day":
      if (p.label.trim() === "") no("text_empty");
      add("set_calendar_day", { this: ref("calendar_day", `${p.day}|${p.student ?? "all"}`), day: p.day, kind: p.kind, label: p.label, student: pupil(p.student) });
      break;
  }
}

/** The day in Seoul of a time of the store; "" when there is none. */
const seoulDay = (at: unknown): string => (typeof at === "string" && at !== "" ? dayIn(at) : "");

/** Checks whether a record of the check's day is already approved or on the LMS and names a previous homework grade. */
export function inRecordToday(p: Press, find: PressContext["find"], now: string): boolean {
  if (p.do !== "uncheck_homework") return false;
  const homework = find("homework", p.homework)?.props;
  if (!homework) return false;
  const student = keyOf(homework["student"]);
  if (!student) return false;
  const check = find("homework_check", keyOf(homework["check"]) ?? "");
  const prior = check?.props["state"] === "given" ? find("homework_check", keyOf(check.props["corrects"]) ?? "") : check;
  const day = seoulDay(prior?.props["tapped_at"]) || dayIn(now);
  const rec = find("lesson_record", recordKey(student, day));
  if (!rec) return false;
  const prev = rec.props["previous_homework"];
  return (rec.props["state"] === "approved" || rec.props["state"] === "on_lms") && prev !== undefined && prev !== "" && prev !== "-1";
}

/** Refusals that are a question to him, not a rule: something moved since the page was drawn. */
const QUESTIONS: Readonly<Record<string, "changed_since" | "judged_since" | "slot_taken" | "text_not_shown">> = {
  revision_conflict: "changed_since", judged_already: "judged_since", corrected_already: "judged_since", slot_taken: "slot_taken", text_not_shown: "text_not_shown",
};
type Standing = Extract<PressAnswer, { is: "question" }>["now"];
/** Words for what hangs on a book when `unbegin_book` is refused with `book_has_work`. */
const BOOK_WORK_WORDS: Readonly<Record<string, string>> = {
  sitting: "sitting", section: "judged section", item: "judged item", lesson_step: "lesson step",
  homework: "homework", paper: "paper", stuck_point: "stuck point", record: "record",
  report: "book report", next_step: "next step",
};

/** What a press writes over, by the names of the store: he reads it beside his own before one of the two goes. */
const TEXT_OF: Readonly<Record<string, readonly string[]>> = {
  lesson_record: ["progress", "homework", "lesson_memo", "attendance", "daily_test", "previous_homework", "absent_reason"], cism_week: ["fields"], counseling: ["purpose", "form", "result"], book_report: ["state", "missing"],
  exam_slot: ["candidates", "item", "meant_to_catch", "expected_percent", "points"], calendar_day: ["kind", "label"], left_out: ["in_force", "on_day"], effect_gate: ["state", "subject"],
  student_book: ["state", "role", "role_on"], enrollment: ["until_on", "stayed", "part", "weekdays"],
};
const plain = (v: unknown): unknown => (Array.isArray(v) ? v.map(plain) : keyOf(v) ?? v);
/**
 * What stands there now instead of what he saw: for a question, so that he need not guess. `openEffect` is the open effect of his
 * slot (`sql_effects_open`), when that is what is in the way. `ask` finds the outcome that stands on a decision, whose key nobody saw.
 */
export function whatStandsThere(p: Press, c: Pick<PressContext, "teacher" | "find" | "ask">, openEffect: string | null): Standing {
  const { find, ask } = c;
  const line = (type: string, key: string): Standing => {
    const o = find(type, key);
    if (!o) return [];
    const own = (k: string): string => (typeof o.props[k] === "string" ? o.props[k] : "");
    const said = (id: string, x: StoredObject, label: string, by: StoredObject = x): Standing[number] => ({ object: id, revision: x.revision, label,
      ...(isCopied(by.key) ? { at: String(by.props["copied_day"]), device: "", copied: true as const } : { at: String(by.props["tapped_at"] ?? (own("yes_at") || own("written_at"))), device: String(by.props["device"] ?? "") }) });
    const decision = find("lesson_decision", keyOf(o.props["decision"]) ?? ""), check = find("homework_check", keyOf(o.props["check"]) ?? ""), mark = find("answer_mark", keyOf(o.props["mark"]) ?? "");
    // The decision that stands comes with it: a new verdict must name what it corrects, and no board row says that. A checked homework
    // was last touched by its check, not by the choice that gave it; an answer that an old record closed, by his mark if there is one.
    const fields = (TEXT_OF[type] ?? []).filter((n) => o.props[n] !== undefined).map((n) => [n, plain(o.props[n])] as const);
    return [{ ...said(`${type}:${key}`, o, own("state") || own("status") || own("title"), check ?? (decision && mark && isCopied(decision.key) ? mark : decision) ?? mark ?? o), ...(fields.length ? { fields: Object.fromEntries(fields) } : {}) },
      ...(decision ? [said(`lesson_decision:${decision.key}`, decision, String(decision.props["choice"] ?? ""))] : []),
      ...(check ? [said(`homework_check:${check.key}`, check, String(check.props["grade"] || check.props["state"] || ""))] : []),
      ...(mark ? [said(`answer_mark:${mark.key}`, mark, String(mark.props["result"] ?? ""))] : [])];
  };
  if (p.do === "record_outcome") {
    const its = find("lesson_decision", p.decision)?.props, day = String(its?.["copied_day"] ?? seoulDay(its?.["decided_at"])), found = day === "" ? [] : ask("sql_week", { from_on: day, until_on: day });
    const row = Array.isArray(found) ? (found as { key: string; outcome?: string }[]).find((r) => r.key === p.decision) : undefined;
    return row?.outcome ? line("outcome", row.outcome).map((x) => ({ ...x, label: String(find("outcome", row.outcome!)?.props["verdict"] ?? "") })) : [];
  }
  // Also what the page did not name, or saw as nothing.
  const all = [...new Set([...Object.keys(p.saw), ...writesOver(p, c.teacher)])], moved = all.filter((id) => find(...splitId(id)) && find(...splitId(id))?.revision !== (p.saw[id] ?? ""));
  // His second verdict on a fresh page moves nothing: then the first verdict itself is what stands there.
  const shown = moved.length || openEffect ? moved : Object.keys(p.saw);
  return [...(openEffect ? line("effect", openEffect) : []), ...shown.flatMap((id) => line(...splitId(id)))];
}

type First = NonNullable<Extract<PressAnswer, { is: "refused" }>["first"]>;
/** For whom the kind of this press is open while it is open once, and which effect of that one is in the way (R17). For the refusal `kind_first_only`. */
export function whatIsFirst(p: Press, c: Pick<PressContext, "ask">): First | undefined {
  if (p.do !== "approve_text" && p.do !== "request_effect") return undefined;
  const list = <T>(fn: string): T[] => { const a = c.ask(fn, {}); return Array.isArray(a) ? (a as T[]) : []; };
  const gate = list<{ kind: string; state: string; subject: string; confirmed: number }>("sql_gates").find((g) => g.kind === p.kind && g.state === "first");
  if (!gate) return undefined;
  const open = list<{ key: string; kind: string; subject: string; day: string; state: string }>("sql_effects_open").find((e) => e.kind === p.kind && e.subject === gate.subject);
  return { subject: gate.subject, effect: open?.key ?? "", day: open?.day ?? "", state: open?.state ?? (gate.confirmed > 0 ? "confirmed" : "") };
}

/** `first`: `whatIsFirst`, asked only when the code is that one. */
export function answerTo(tap: string, a: BatchAnswer | { ok: false; code: string; field?: string }, seq: number, now: Standing = [], first: () => First | undefined = () => undefined, note?: string): PressAnswer {
  if (a.ok) return { is: "kept", tap, again: a.again, seq, revisions: Object.fromEntries(a.edits.map((e) => [`${e.type}:${e.key}`, e.revision])), ...(a.edits.some((e) => e.type === "effect" && e.key === effectKey(tap)) ? { effect: effectKey(tap) } : {}), ...(note ? { note } : {}) };
  const codes = "failed" in a && a.failed.length ? a.failed : [a.code];
  if (codes.some((x) => ["store_busy", "store_failure", "store_not_found"].includes(x))) return { is: "not_kept", tap, retry_after_s: 3 };
  const asked = codes.find((x) => Object.hasOwn(QUESTIONS, x));
  if (asked) return { is: "question", tap, code: QUESTIONS[asked]!, now, choices: asked === "text_not_shown" ? ["look"] : ["keep_theirs", "take_mine", "look"] };
  const once = codes[0] === "kind_first_only" ? first() : undefined;
  return { is: "refused", tap, code: codes[0]!, ...("field" in a && a.field ? { field: a.field } : {}), ...(once ? { first: once } : {}) };
}

/** The day until which a waiting record goes out by itself. */
export const goesOutUntil = (yesAt: string): string => dayIn(new Date(Date.parse(yesAt) + ROW_WAIT_MS).toISOString());

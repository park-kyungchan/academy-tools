/**
 * From the sources to what the new store should hold: pure, no clock and no store. Each step names the objects it
 * makes with their content, so that the writer can leave out what is there and the comparison can ask for it.
 * What cannot be held without a guess is not entered: it is counted by its kind in `left`.
 */
import { answerKey, copyTap, decisionKey, homeworkKey, paperKey, recordKey, rekey, sectionStateKey, storeRef as ref, studentBookKey } from "../contract/keys.ts";
import type { StoreAction } from "../contract/effect/store.ts";
import { act, bookActions, Books, steadyKey, type Edition, type Unit } from "../contract/store/books.ts";
import { placeOf as placeOfTest, testKind as kindOfTest, testLabel, type Place, type TestRow } from "../contract/store/from-results.ts";
import { dayIn } from "../contract/store/making.ts";
import { chapterIn, mayName, mentions, ofWorkbook, readable, unitsIn } from "./books.ts";
import type { Corrections } from "./corrected.ts";
import { leftText, type Left } from "./left.ts";
import { bookPlace, digest, factsOf, inOrder, sound, type BookFacts, type BookQuestion, type Candidate, type ClinicFacts, type HomeworkLeft, type PaperUnsaid, type Question, type Refused, type SectionSeen, type SheetRow, type TestFacts, type Uncounted, type Why } from "./questions.ts";
import { canStand, couldBeClinic, couldBeTest, isWhole, itemsIn, namedIn, notThere, sentencesOf, whyQuiet, wrongIn, type Known, type Sentence, type Test } from "./said.ts";
import type { Answer, Cache, Days, LmsRecord, Memory, OldObject, PaperFile, Result } from "./sources.ts";

type Props = Record<string, unknown>;
export interface Made { type: string; key: string; props: Props }
export interface Step { of: "version 6" | "sources"; makes: Made[]; actions: StoreAction[] }
/** Rows of the sources, as `tally.ts` counts them a second time. */
export type RowsOf = "tests" | "answers" | "records" | "papers" | "fields";
/** A paper file left out because the ledger called it not printed or replaced. */
export interface PaperLeftOut { file: string; pupil: string; day: string; title: string; why: "not printed" | "replaced"; rows: string[] }
export interface Derived {
  steps: Step[]; left: Map<string, number>; /** Of `left`, how many are rows of a source. */ rows: Map<RowsOf, number>; notes: Map<string, number>;
  /** Sentences without an answer that could close something open. */ questions: Question[]; /** Books that may be finished. */ books: BookQuestion[]; homework: HomeworkLeft[];
  /** Tests that lack answers and that no later reading reaches. `place`: the old word and the number of the test. */ never: { place: string; title: string; day: string; wrong: number | null }[];
  /** Answers without the name of their test, or without a pupil (`place` begins with `|`). `listed`: the pupils who have a test with that number. */ nameless: { place: string; answers: number; wrong: number; listed: string[] }[];
  /** Paper files of which the ledger does not say whether they were printed. */ unsaid: PaperUnsaid[]; /** Ledger rows with a print job speaking about no single file. */ sheetRows: SheetRow[]; /** Paper files left out as not printed or replaced. */ papersOut: PaperLeftOut[]; /** The same of its rows without a file, by their place. */ rowsUnsaid: string[];
  /** Books in use without a registered day. */ undatedBooks: { pupil: string; code: string; label: string }[];
  /** Of `readings.json`: how many entries count, and which do not. */ readings: number; refused: Refused[];
  pupils: Record<string, string>; editions: Map<string, Edition>;
}
/**
 * `readings`: the entries of `readings.json`, as they stand there (`questions.ts`). `corrected`: the latest correction for each answer and section
 * that a copy had closed by his answer and that he then judged anew on the screen (`corrected.ts`).
 */
export interface Sources { memory: Memory; cache: Cache; days: Days; readings?: readonly unknown[]; corrected?: Corrections; books?: Books }

/** The tool that stands on every observation this command makes. */
export const TOOL = "gang-a/copy";
export const TEACHER = "t-1";
/** What he said or did before the screen existed came from there (R56). */
export const DEVICE = "terminal";
/** The clock of the store writes these when the object is made; what the source said about them is not kept. */
export const CLOCKED: Readonly<Record<string, readonly string[]>> = { lesson_decision: ["decided_at"], lesson_record: ["written_at"] };
/** A book nobody bound counts as in use only when the LMS lists it and a record of the last weeks names it; else he is asked, and nothing of it is closed. */
const RECENT_DAYS = 30;
/** What he says of a book holds also when the LMS gave no day for it. */
const LATER = "book of which he answered, without the day it was registered: it stands from the first day on which anything is known of it, else of the pupil";
const CHECK_WEEKS = 3;
/** His own time for a word that something is finished (contract `rules.ts`: 42 days). */
const DONE_WEEKS = 6;
/** The tap of a decision that is carried over, always the same for the same thing: by its key and its `copied_day` the store tells it from a press of his (contract R68). */
const copiedTap = (about: string): string => copyTap(steadyKey("x", about).slice(2));
/** An object whose key the engine gives is known here by the decision whose content it is: there is one for each. */
export const keyIn = (type: string, o: { key: string; props: Props }): string => (/^(item|section)_verdict$/.test(type) ? (o.props["decision"] as { native_key: string }).native_key : o.key);

/** What closes something: a sentence whose meaning he said, or his answer about a book. `source`: the old key of where it stands. */
type Word = Pick<Sentence, "source" | "day" | "words" | "readAt"> & { of: Sentence["of"] | "book" };
const WHERE: Readonly<Record<Word["of"], string>> = { record: "the record", memo: "the memo of the record", note: "the lesson note", book: "the list of his books" };

const clean = (p: Props): Props => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== ""));
export const addDays = (day: string, n: number): string => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
/** A time of the old store in the one form of the new one; undefined when it is no time. */
export const utcTime = (v: unknown): string | undefined => { const t = typeof v === "string" && /T\d{2}:\d{2}/.test(v) ? Date.parse(v) : Number.NaN; return Number.isNaN(t) ? undefined : `${new Date(t).toISOString().slice(0, 19)}Z`; };
const cut = (s: string, bytes: number): string => { let t = s; while (Buffer.byteLength(t) > bytes) t = t.slice(0, -8); return t === s ? s : `${t}…`; };

// ---- Version 6 ---------------------------------------------------------------------------------------------
/** The actions of version 6 that bring one old object back. `pupils` maps the first part of each key. */
export function oldStep(o: OldObject, pupils: Readonly<Record<string, string>>): Step {
  const key = rekey(o.key, pupils), props: Props = { ...o.props };
  for (const n of ["student", "inquiry", "counseling"]) {
    const r = props[n] as { object_type: string; native_key: string } | undefined;
    if (r) props[n] = ref(r.object_type, rekey(r.native_key, pupils));
  }
  const me = ref(o.type, key), actions: StoreAction[] = [];
  const pick = (...names: string[]): Props => Object.fromEntries(names.filter((n) => n in props).map((n) => [n, props[n]]));
  const all = (...not: string[]): Props => Object.fromEntries(Object.entries(props).filter(([n]) => !not.includes(n)));
  // An empty text is content of the old store, so nothing is cleaned here.
  const add = (action_type: string, parameters: Props): void => { actions.push({ action_type, parameters }); };
  switch (o.type) {
    case "student": add("register_student", { student: me, ...props }); break;
    case "textbook_binding": add("bind_textbook", { binding: me, ...props }); break;
    case "observation": add("record_observation", { observation: me, ...props }); break;
    case "lesson_note": add("write_lesson_note", { note: me, ...props }); break;
    case "reminder":
      add("open_reminder", { reminder: me, ...all("status", ...(V7_ONLY.reminder ?? [])) });
      if (props["status"] === "closed") add("close_reminder", { reminder: me, ...pick("updated_at") });
      break;
    case "counseling":
      add("prepare_counseling", { counseling: me, ...all("status", "result", ...(V7_ONLY.counseling ?? [])) });
      if ("result" in props) add("record_counseling", { counseling: me, ...pick("result") });
      if (props["status"] === "closed") add("close_counseling", { counseling: me });
      break;
    case "inquiry":
      add("log_inquiry", { inquiry: me, ...pick("student", "received_on", "channel", "asker_role", "topic", "lesson_date", "summary", "counseling", "updated_at") });
      if (props["approval_needed"]) add("request_approval", { inquiry: me, ...pick("updated_at") });
      if ("approved_role" in props) add("record_approval", { inquiry: me, ...pick("approved_role", "approved_provenance", "approved_channel", "approved_at", "updated_at") });
      if ("decided_role" in props) add("decide_inquiry", { inquiry: me, decision: props["state"] === "done" ? "accepted" : props["state"], ...pick("decided_role", "decided_provenance", "decided_at", "outcome", "updated_at") });
      if (props["state"] === "done") add("complete_inquiry", { inquiry: me, ...pick("outcome", "resolved_on", "updated_at") });
      break;
    case "assessment_grade": {
      const both = pick("test_label", "taken_date");
      add("open_grade", { grade: me, ...pick("student", "ass_no", "testing_no"), ...both });
      if ("server_score" in props) add("record_server_score", { grade: me, ...both, ...pick("server_score", "server_observed_at") });
      if (props["written_items"] === true) add("mark_written_items", { grade: me, ...both, provenance: "teacher_confirmed", ...pick("written_request", "written_at") });
      if (props["written_items"] === false) add("record_no_written_items", { grade: me, ...both });
      if ("final_score" in props) add("record_final_score", { grade: me, ...both, provenance: "teacher_confirmed", ...pick("final_score", "basis", "final_request", "final_at") });
      break;
    }
    default: throw new Error(`no action of version 6 makes a ${o.type}`);
  }
  return { of: "version 6", makes: [{ type: o.type, key, props }], actions };
}
/** What another object points to comes first. */
export const OLD_ORDER = ["student", "textbook_binding", "observation", "lesson_note", "counseling", "inquiry", "reminder", "assessment_grade"] as const;
/** Properties of `OLD_ORDER` types that version 7 added and version 6 has no place for. */
export const V7_ONLY: Readonly<Partial<Record<(typeof OLD_ORDER)[number], readonly string[]>>> = {
  counseling: ["entered_on"],
  reminder: ["until_on"],
};
export const oldSteps = (m: Memory, pupils: Readonly<Record<string, string>>): Step[] =>
  [...m.objects].sort((a, b) => OLD_ORDER.indexOf(a.type as never) - OLD_ORDER.indexOf(b.type as never)).map((o) => oldStep(o, pupils));

// ---- Small readers -----------------------------------------------------------------------------------------
const WEEKDAY: Record<string, string> = { Mon: "mon", Tue: "tue", Wed: "wed", Thu: "thu", Fri: "fri", Sat: "sat", Sun: "sun", 월: "mon", 화: "tue", 수: "wed", 목: "thu", 금: "fri", 토: "sat", 일: "sun" };
export interface ClassTime { label: string; part: number; weekdays: string[] }
export function classTime(group: string | undefined, slot: string | undefined): ClassTime | null {
  const g = /^([월화수목금토일]+)\s?([12])부/.exec(group ?? "");
  if (g) return { label: g[0], part: Number(g[2]), weekdays: [...g[1]!].map((d) => WEEKDAY[d]!) };
  const s = /((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:\/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun))*) Session ([12])/.exec(slot ?? "");
  return s ? { label: slot!, part: Number(s[2]), weekdays: s[1]!.split("/").map((d) => WEEKDAY[d]!) } : null;
}
/** `- 2026-12-28까지`; a day without its year is no day here. */
export const dueDay = (homework: string): string | null => /(\d{4}-\d{2}-\d{2})까지/.exec(homework)?.[1] ?? null;
/** The number of items only when each line names exactly one and none speaks of a rest. */
export function countItems(homework: string): number | null {
  let n = 0;
  for (const line of homework.split("\n").map((x) => x.trim()).filter((x) => x && !/까지$/.test(x))) {
    const found = [...line.matchAll(/(\d+)문항/g)];
    if (found.length !== 1 || /남은|나머지/.test(line)) return null;
    n += Number(found[0]![1]);
  }
  return n || null;
}
/** Sum of the lines that name exactly one number and speak of no rest; null when none does or the sum is 0. */
export function countKnownItems(homework: string): number | null {
  let n = 0;
  for (const line of homework.split("\n").map((x) => x.trim()).filter((x) => x && !/까지$/.test(x))) {
    const found = [...line.matchAll(/(\d+)문항/g)];
    if (found.length === 1 && !/남은|나머지/.test(line)) n += Number(found[0]![1]);
  }
  return n || null;
}
export const confirmed = (r: LmsRecord): boolean => r.cut === 0 && Boolean(r.progress || r.homework || r.memo);

/** The title, the kind and the place of a test are read by the contract, so that the runner reads the same test the same way (R57). */
const rowOf = (r: Result): TestRow => ({ ass_no: r.assNo, testing_no: r.testing, paper_no: r.paper, paper_title: r.title });
export const testKind = (r: Result): string => kindOfTest(rowOf(r));
export const placeOf = (r: Result, label: string, own: readonly Edition[]): Place | null => placeOfTest(rowOf(r), label, own);

// ---- All of it ---------------------------------------------------------------------------------------------
export function derive(s: Sources, pupils: Readonly<Record<string, string>>, today: string): Derived {
  const books = s.books ?? new Books(), left = new Map<string, number>(), rows = new Map<RowsOf, number>(), notes = new Map<string, number>(), questions: Question[] = [], asked: BookQuestion[] = [], homework: HomeworkLeft[] = [], never: Derived["never"] = [], namelessTests: Derived["nameless"] = [], unsaid: PaperUnsaid[] = [], undatedBooks: Derived["undatedBooks"] = [], editions = new Map<string, Edition>();
  /** The one way in which something is left out: by a kind that has a rule (`left.ts`). `of`: these are rows of a source, not something about an object that is there. */
  const miss = (kind: Left, n = 1, of?: RowsOf, detail = ""): void => { if (!n) return; const text = leftText(kind, detail); left.set(text, (left.get(text) ?? 0) + n); if (of) rows.set(of, (rows.get(of) ?? 0) + n); };
  const note = (kind: string, n = 1): void => { if (n) notes.set(kind, (notes.get(kind) ?? 0) + n); };
  const steps: Step[] = oldSteps(s.memory, pupils);
  const one = (type: string, key: string, props: Props, action: string, fixed: Props = {}, extra: StoreAction[] = []): Step => {
    const own = clean(props);
    return { of: "sources", makes: [{ type, key, props: { ...own, ...fixed } }], actions: [act(action, { this: ref(type, key), ...own }), ...extra] };
  };
  const step = (...x: Parameters<typeof one>): void => { steps.push(one(...x)); };
  if (s.memory.withdrawn) miss("withdrawn", s.memory.withdrawn);
  for (const [field, n] of s.memory.hollow) miss("hollow_field", n, "fields", field);

  const students = s.memory.objects.filter((o) => o.type === "student"), { good: readings, refused } = sound(s.readings ?? []);
  /** Entries whose sentence was found; what is left at the end speaks of none. */
  const met = new Set<string>();
  miss("no_lms_number", students.filter((st) => !st.props["student_id"]).length);
  step("teacher", TEACHER, { name: s.cache.teacher?.name || "Teacher", lms_teacher_no: s.cache.teacher?.no, active: true }, "record_teacher");
  for (const c of s.days.closed) step("calendar_day", `${c.day}|all`, { day: c.day, kind: "closed", label: c.label }, "set_calendar_day");
  const closed = new Set(s.days.closed.map((c) => c.day));

  const bindingsOf = (pupil: string): OldObject[] => s.memory.objects.filter((o) => o.type === "textbook_binding" && (o.props["student"] as { native_key: string }).native_key === pupil);
  // Books: every course the LMS names for his pupils, so that an old test still finds its section.
  interface Own { /** Of which the units are known. */ mine: { e: Edition; from: string }[]; /** Books that a source names and nobody knows. */ unknown: { e: Edition; from: string }[]; /** The codes with an active binding. */ bound: Set<string> }
  const ofPupil = new Map<string, Own>(), codeOf = new Map<string, string>();
  // All registrations first: only they give an edition its name on the LMS.
  for (const c of students.flatMap((st) => s.cache.courses.get(String(st.props["student_id"] ?? "")) ?? [])) if (!codeOf.has(c.courseKey)) { const e = books.ofCourse(c); if (e) { codeOf.set(c.courseKey, e.code); if (!editions.has(e.code)) editions.set(e.code, e); } }
  for (const st of students) {
    const lms = String(st.props["student_id"] ?? ""), mine: Own["mine"] = [], unknown: Own["unknown"] = [], bound = new Set<string>();
    const strange = (code: string, name: string, from: string): void => { if (!unknown.some((x) => x.e.code === code)) unknown.push({ e: { ...ofWorkbook({ code, name }), workbook: false }, from }); };
    miss("course_without_key", s.cache.keyless.get(lms) ?? 0);
    for (const c of s.cache.courses.get(lms) ?? []) {
      const e = editions.get(codeOf.get(c.courseKey) ?? "");
      if (!e) { strange(`course:${c.courseKey}`, c.name, c.registered); continue; }
      mine.push({ e, from: c.registered });
    }
    // A book the pupil has left keeps its tests; it counts from the first of them.
    for (const r of s.cache.results.filter((x) => x.pupil === lms && x.paper && x.assNo !== "1005").sort((a, b) => (a.taken ?? "9").localeCompare(b.taken ?? "9"))) {
      if (mine.some((x) => x.e.units.some((u) => u.paper === r.paper))) continue;
      const found = [...editions.values()].find((x) => x.units.some((u) => u.paper === r.paper)) ?? books.ofPaper(r.paper);
      if (found && !mine.some((x) => x.e.code === found.code)) { editions.set(found.code, found); mine.push({ e: found, from: r.taken ?? "" }); }
    }
    for (const w of s.cache.workbooks.get(lms) ?? []) { const e = ofWorkbook(w); editions.set(e.code, e); mine.push({ e, from: "" }); miss("workbook"); }
    // An active binding names a book too, whatever the LMS lists: by its course, else by its label where that means one book of his alone.
    for (const b of bindingsOf(st.key).filter((x) => x.props["status"] === "active")) {
      const courseKey = String(b.props["course_key"] ?? ""), label = String(b.props["book_label"] ?? ""), read = editions.get(codeOf.get(courseKey) ?? "") ?? books.ofCourse({ courseKey, name: label || `Course ${courseKey}` });
      const alike = mentions(label, mine.map((x) => x.e))[0]?.editions ?? [], e = read ? editions.get(read.code) ?? read : alike.length === 1 ? alike[0]! : null;
      const code = e?.code ?? (/^\d+$/.test(courseKey) ? `course:${courseKey}` : `binding:${String(b.props["book_no"] ?? b.key.split("|")[1])}`);
      bound.add(code);
      if (!e) strange(code, label, ""); else if (!mine.some((x) => x.e.code === code)) { editions.set(code, e); mine.push({ e, from: "" }); }
    }
    ofPupil.set(st.key, { mine, unknown, bound });
  }
  const kept = new Set<string>();
  for (const e of editions.values()) {
    for (const a of bookActions(e, (type, key) => kept.has(`${type}|${key}`))) {
      const { this: me, ...props } = a.parameters as { this: { object_type: string; native_key: string } } & Props;
      kept.add(`${me.object_type}|${me.native_key}`);
      steps.push({ of: "sources", makes: [{ type: me.object_type, key: me.native_key, props }], actions: [a] });
    }
    miss("step_unseen", e.skipped);
  }

  const types = new Map<string, string>(), items = new Map<string, Props>();
  const item = (key: string, type: string, typeName: string, difficulty: number | null, written: boolean, unit: string, outer = ""): void => {
    if (type && !types.has(type)) types.set(type, typeName || type);
    if (!items.has(key)) items.set(key, clean({ label: typeName || `Item ${key}`, unit: unit ? ref("book_unit", unit) : undefined, item_type: type ? ref("item_type", type) : undefined, difficulty: difficulty ?? undefined, written, outer_key: outer }));
    else if (outer) items.get(key)!["outer_key"] ??= outer;
  };
  /** What he gave comes before the answers: a similar clinic is refused when its items were met, and these were given before. */
  const gave: Step[] = [], late: Step[] = [];

  for (const st of students) {
    const lms = String(st.props["student_id"] ?? ""), pupil = pupils[st.key]!, who = ref("student", pupil), name = String(st.props["name"] ?? "");
    const observe = (day: string, about: string, at: string, record: string, summary: string): void => {
      const key = `${pupil}|copy|${day}|${steadyKey("o", `${about}|${summary}`).slice(2)}`;
      const props = { student: who, kind: "other", lesson_date: day, observed_at: at, tool: TOOL, record_id: record, summary };
      late.push({ of: "sources", makes: [{ type: "observation", key, props }], actions: [act("record_observation", { observation: ref("observation", key), ...props })] });
    };
    const { mine: own, unknown, bound } = ofPupil.get(st.key)!, here = st.props["status"] !== "archived", records = s.cache.records.filter((r) => r.pupil === lms && confirmed(r)), lessons = s.cache.records.filter((r) => r.pupil === lms);
    miss("record_empty", lessons.filter((r) => r.cut === 0 && !confirmed(r)).length, "records");
    miss("record_cut", lessons.filter((r) => r.cut > 0).length, "records");
    const last = records.at(-1);

    // The class. Its first day is nowhere; the first record is the earliest day the pupil is known to have been here, else the day the old
    // store first held the pupil. Never today: a run after midnight would enrol the pupil again.
    let begins: string | undefined;
    if (!here) note("pupil who left: in no class and so on no board; what is open shows on a return");
    else {
      const time = classTime(s.cache.group.get(lms), st.props["class_slot"] as string | undefined);
      const from = records[0]?.day ?? s.memory.first.get(st.key);
      if (!time) miss("class_unread");
      else if (!from) miss("class_without_day");
      else {
        begins = from;
        step("enrollment", `${pupil}|${TEACHER}|${from}`, { student: who, teacher: ref("teacher", TEACHER), class_label: time.label, part: time.part, weekdays: time.weekdays, from_on: from, lms_membership_no: st.props["membership_id"] }, "enroll_student");
        note(`first day of a class taken from ${records.length ? "the first record that is there" : "the day the old store first held the pupil"}`);
      }
    }

    // The books of the pupil. What the LMS lists only tells him; it neither closes nor finishes anything.
    const listed = s.cache.courses.get(lms), registered = new Set((listed ?? []).map((c) => codeOf.get(c.courseKey) ?? `course:${c.courseKey}`)), whole = listed !== undefined && !s.cache.keyless.get(lms) && ![...registered].some((c) => c.startsWith("course:"));
    const listedAs = (code: string): BookQuestion["listed"] => (registered.has(code) ? "yes" : whole && !code.startsWith("binding:") ? "no" : "not_known");
    miss("retired_binding", bindingsOf(st.key).filter((b) => b.props["status"] !== "active").length);
    const allOf = (r: LmsRecord): string => `${r.progress}\n${r.homework}`;
    /** Where the last record that names a unit of the book left it. */
    const unitOfToday = (e: Edition): { at: Unit; r: LmsRecord; by: "homework" | "progress" } | null => {
      for (const r of [...records].reverse()) {
        const given = unitsOf(e, r.homework)[0], at = given ?? unitsOf(e, r.progress).sort((a, b) => a.position - b.position).at(-1);
        if (at) return { at, r, by: given ? "homework" : "progress" };
      }
      return null;
    };
    /** The book on the board, or, by his word, a finished one. */
    const enter = (e: Edition, from: string, ended?: string): void => {
      const found = ended === undefined ? unitOfToday(e) : null, at = found?.at;
      if (found) observe(found.r.day, `at|${e.code}`, found.r.readAt, recordKey(pupil, found.r.day), `Unit of today for ${e.name}: ${found.at.code} ${found.at.title}. Read from the ${found.by} of the record of ${found.r.day}; the teacher did not press it.`);
      if (!at && ended === undefined) miss("book_without_unit");
      if (!from) { miss("book_without_day"); undatedBooks.push({ pupil: st.key, code: e.code, label: e.label }); return; }
      const key = studentBookKey(pupil, e.code), end = { state: "finished", until_on: (ended ?? "") > from ? ended : from };
      step("student_book", key, { student: who, edition: ref("book_edition", e.code), role: listedAs(e.code) === "yes" ? "registered on the LMS" : "named in the old records", from_on: from, at_unit: at ? ref("book_unit", at.key) : undefined }, "give_book", ended !== undefined ? end : { state: "in_use" }, ended !== undefined ? [act("end_book", { this: ref("student_book", key), ...end })] : []);
    };
    const unitsOf = (e: Edition, text: string): Unit[] => text.split("\n").flatMap((l) => {
      const ms = mentions(l, [e]).filter((m) => m.editions.length === 1), others = mentions(l, own.map((x) => x.e)).some((m) => !m.editions.includes(e));
      return ms.length && !others ? [...unitsIn(ms.reduceRight((t, m) => t.slice(0, m.at) + " ".repeat(m.end - m.at) + t.slice(m.end), l), e)] : [];
    });
    // Records as they stand on the LMS.
    for (const r of records) {
      const key = recordKey(pupil, r.day), code = (c: string): string | undefined => (c && c !== "-1" ? c : undefined);
      step("lesson_record", key, { student: who, lesson_on: r.day, progress: r.progress, homework: r.homework, lesson_memo: r.memo, attendance: r.attendance, daily_test: code(r.dailyTest), previous_homework: code(r.previousHomework), version: 1, written_at: r.readAt }, "write_record", { state: "on_lms" }, [act("settle_record", { this: ref("lesson_record", key), state: "on_lms" })]);
    }

    // A choice of the past: who proposed it and what stood before him is nowhere, so nothing is claimed about it.
    const past = (source: string, day: string, at: string, kind: string, choice: string, checkOn: string, seen: { what: string; value: string; read_at?: string }): Props => ({
      teacher: ref("teacher", TEACHER), proposal_by: "nobody", seen: [{ key: source, revision: "", read_at: at, ...seen }], options: [], choice: cut(choice, 560),
      reason: `Copied from ${kind} of ${day}; not pressed on the screen.`, expected: "Not recorded.", check_on: checkOn, blind: false, on_paper_first: false, device: DEVICE, tapped_at: at, copied_day: day,
    });
    const chosen = (kind: string, tap: string, core: Props, child: Made, action: string, params: Props, more: StoreAction[] = [], also: Made[] = []): void => {
      const decision = decisionKey(tap), own = clean(params);
      gave.push({ of: "sources", makes: [{ type: "lesson_decision", key: decision, props: { kind, student: who, ...core } }, { ...child, props: { ...child.props, decision: ref("lesson_decision", decision) } }, ...also],
        actions: [{ action_type: action, parameters: { this: ref("lesson_decision", decision), [child.type]: ref(child.type, child.key), ...core, ...own } }, ...more] });
    };
    /**
     * An answer with his word on it, or a section of a book that he called finished. Only a verdict keeps an answer closed (R57). Of the five
     * this one is his word without a proof: that he saw the very item solved again (`done`) no record says (R68).
     */
    const judged = (x: Step, by: Word): Step => {
      const a = x.makes[0]!, tap = copiedTap(`finished|${a.key}`), decision = ref("lesson_decision", decisionKey(tap)), verdict = "checked_on_paper", where = WHERE[by.of], item = a.type === "attempt_item";
      const core = past(rekey(by.source, pupils), by.day, `${by.day}T00:00:00Z`, `${where}, as the teacher confirmed its meaning,`, verdict, addDays(by.day, DONE_WEEKS * 7), { what: where, value: cut(by.words, 560), read_at: by.readAt });
      const kind = item ? "judge_item" : "judge_section", own = item ? { attempt_item: ref(a.type, a.key), verdict, solved_again: false } : { section_state: ref(a.type, a.key), verdict, since_on: by.day };
      return { of: "sources", actions: [...x.actions, { action_type: kind, parameters: { this: decision, ...core, ...own } }], makes: [
        { type: "lesson_decision", key: decision.native_key, props: { kind, student: who, ...core } },
        { ...a, props: { ...a.props, state: verdict, decision, ...(item ? {} : { since_on: by.day }) } },
        item ? { type: "item_verdict", key: decision.native_key, props: { decision, student: who, ...own } } : { type: "section_verdict", key: decision.native_key, props: { decision, student: who, section: a.props["section"], verdict } }] };
    };

    // Tests and their open answers.
    const answers = Map.groupBy(s.cache.answers.filter((a) => a.pupil === lms), (a) => a.testing);
    const results = s.cache.results.filter((r) => r.pupil === lms), all = own.map((x) => x.e);
    const grades = new Map(s.memory.objects.filter((o) => o.type === "assessment_grade" && (o.props["student"] as { native_key: string }).native_key === st.key && "final_score" in o.props).map((o) => [String(o.props["testing_no"]), o.props]));
    const until = s.cache.askedUntil.get(lms);
    const dayOf = (r: Result): string | undefined => (r.taken !== null && (s.cache.witness.get(r.testing) === r.taken.slice(5) || (r.taken !== dayIn(r.readAt) && r.taken !== until)) ? r.taken : undefined);
    const tests = results.map((r): Test => { const label = testLabel(r.title, name), final = grades.get(r.testing)?.["final_score"]; return { r, label, kind: testKind(r), place: placeOf(r, label, all), answers: answers.get(r.testing) ?? [], day: dayOf(r), final: final === undefined ? null : Number(final) }; });
    const known = new Set(results.map((r) => r.testing)), nameless = [...answers].filter(([k]) => !known.has(k));
    miss("test_nameless", nameless.length, "tests"); miss("answer_nameless", nameless.reduce((n, [, xs]) => n + xs.length, 0), "answers");
    for (const [testing, xs] of nameless) namelessTests.push({ place: `${st.key}|${testing}`, answers: xs.length, wrong: xs.filter((a) => !a.right).length, listed: [] });
    note("test that the list of tests lacks: its title comes from a reading of the sections of a book, its day is not known", results.filter((r) => r.bySection).length);
    // Papers that are out.
    const papers = s.days.papers.filter((x) => (x.pupil === st.key || x.pupil === lms) && !(x.printed === true && x.replaced === true)), given: PaperFile[] = [];
    for (const p of papers) {
      if (p.printed === false) miss("paper_unprinted", 1, "papers");
      // The ledger says neither, or its rows disagree: it is not taken for one that stayed here, nor entered as one that is out.
      else if (p.printed === null || p.replaced === null) {
        miss("paper_unsaid", 1, "papers");
        const rows = p.rows.length > 1 || (p.rows.length === 1 && p.replaced === null) ? p.rows : [];
        unsaid.push({ pupil: st.key, name, file: p.file, title: p.title, day: p.day, items: p.items.length, lms_paper_no: p.paperNo, ...(rows.length ? { rows } : {}), here });
      }
      else if (occasionOf(p, tests)) given.push(p);
      else {
        miss("paper_unexplained", 1, "papers");
        observe(p.day, `paper|${p.file}`, `${p.day}T00:00:00Z`, `days/${p.file}`, `Printed and not in the new store as a paper: "${p.title}", ${p.items.length} items. Nothing says why it was given.`);
      }
    }
    /** The tests with the number of a paper, but for one from before the paper was made, one of a day not known, and one that cannot be kept. */
    const testsOn = (p: PaperFile): Test[] => (p.paperNo === "" ? [] : tests.filter((x) => canStand(x) && x.r.paper === p.paperNo && x.day !== undefined && x.day >= p.day).sort((a, b) => a.day!.localeCompare(b.day!)));
    miss("clinic_undated", given.filter((p) => p.paperNo !== "" && !testsOn(p).length && tests.some((x) => x.r.paper === p.paperNo && x.day === undefined)).length);

    // What he confirmed an old sentence to mean. Nothing else in this command closes an answer or marks a clinic by a sentence.
    /**
     * A written answer is right on the LMS until somebody marks it; an X was marked by somebody. His final score says that all are marked, but
     * only the points of the LMS under it say that each is right: any other number leaves open which one is not.
     */
    const unmarkedIn = (x: Test): Answer[] => (x.final !== null && x.final === x.r.score ? [] : x.answers.filter((a) => a.right && a.form === "des"));
    const seenOf = (x: Test, corrected = s.corrected): TestFacts => {
      const mine = x.answers.flatMap((a) => { const c = corrected?.get(answerKey(`lms:${x.r.testing}`, a.number)); return c ? [{ n: a.number, ...c }] : []; });
      const reopened = mine.map((m) => m.n), reopened_at = mine.filter((m) => m.by && m.pressed).map((m): [number, string, string] => [m.n, m.by, m.pressed]);
      return { title: x.label, day: x.day ?? "", points: x.r.score, final: x.final, wrong: x.answers.length ? x.answers.filter((a) => !a.right).map((a) => a.number) : null, written: unmarkedIn(x).map((a) => a.number), ...(reopened.length ? { reopened } : {}), ...(reopened_at.length ? { reopened_at } : {}) };
    };
    const NONE: Corrections = new Map();
    const clinicSeen = (p: PaperFile): ClinicFacts => ({ title: p.title, day: p.day, items: p.items.map((i) => i.item) });
    const notesOfHis = s.memory.objects.filter((o) => o.type === "lesson_note" && (o.props["student"] as { native_key: string }).native_key === st.key), sentences = sentencesOf(st.key, records, notesOfHis);
    const done = new Map<string, Map<number, Word>>(), toldBy = new Map<string, Sentence>(), answered = new Set<string>();
    /** The first word on an answer is the one that stands with it. */
    const finish = (test: string, numbers: readonly number[], by: Word): void => { const of = done.get(test) ?? new Map<number, Word>(); done.set(test, of); for (const n of numbers) if (!of.has(n)) of.set(n, by); };
    for (const x of [...sentences].sort((a, b) => a.day.localeCompare(b.day))) {
      const r = readings.get(x.place);
      if (!r) continue;
      met.add(x.place);
      const closes = typeof r.means === "string" ? [] : r.means, why: Why | undefined = r.text !== x.text ? "sentence_changed" : r.means === "finished" ? "not_a_book" : closes.map((c): Why | null => {
        if ("test" in c) { const t = tests.find((y) => y.r.testing === c.test && canStand(y)), f = t && seenOf(t); return !f ? "test_gone" : factsOf(f) !== c.facts ? (factsOf(seenOf(t!, NONE)) === c.facts || f.reopened?.length ? "corrected_since" : "test_changed") : c.numbers.every((n) => f.wrong?.includes(n)) ? null : "number_not_wrong"; }
        const p = given.find((y) => y.file === c.clinic);
        return !p ? "clinic_gone" : factsOf(clinicSeen(p)) !== c.facts ? "clinic_changed" : testsOn(p).length ? "clinic_has_a_test" : null;
      }).find((y) => y !== null) ?? undefined;
      // All of an entry counts or none of it.
      if (why) { refused.push({ place: x.place, why }); continue; }
      // `nothing` and `open` are looked at below, when it is known what he could choose from.
      if (closes.length) answered.add(x.place);
      for (const c of closes) {
        if ("clinic" in c) { if (!toldBy.has(c.clinic)) toldBy.set(c.clinic, x); continue; }
        finish(c.test, c.numbers, x);
      }
    }
    /** The sections of these tests, and what waits in each: `finished` closes exactly those that the question says it closes. */
    const sectionsOf = (xs: readonly Test[]): SectionSeen[] => [...Map.groupBy(xs.filter((x) => x.place!.section && x.place!.section !== x.place!.unit?.key), (x) => x.place!.section)].map(([section, of]) => {
      const u = [...editions.values()].flatMap((e) => e.units).find((y) => y.key === section), unit = of[0]!.place!.unit;
      const waits = of.flatMap((x): SectionSeen["waits"] => { const why = !canStand(x) ? "nobody knows how many were wrong" : !isWhole(x) ? "not every answer was read" : unmarkedIn(x).length ? "a written answer waits for his mark" : null; return why ? [{ title: x.label, day: x.day ?? "", why }] : []; });
      return { section, title: [u?.code, unit?.title, u?.title].filter(Boolean).join(" "), closes: !waits.length && of.some((x) => x.answers.some((a) => !a.right)), waits };
    }).filter((x) => x.closes || x.waits.length).sort((a, b) => a.section.localeCompare(b.section));
    // His books. His word on one is read before anything else, whether or not the pupil is here or the LMS lists the book. Without it nothing of
    // a book is closed: it is in use, or he is asked about it once, and its answers stand open all the same.
    /** `closes`: the sections that the question named. */
    const ended = new Map<string, { by: Word; closes: ReadonlySet<string> }>(), asks: (Omit<BookQuestion, "open"> & { of: Test[] })[] = [];
    for (const { e, from, known } of [...own.filter((x) => !x.e.workbook).map((x) => ({ ...x, known: true })), ...unknown.map((x) => ({ ...x, known: false }))]) {
      const among = known ? all : [...all, e], reads = readable(e), named = (r: LmsRecord, sure: boolean): boolean => allOf(r).split("\n").some((l) => mentions(l, among).some((m) => m.editions.includes(e) && (m.editions.length === 1) === sure) || (!sure && !reads && mayName(l, e)));
      const day = records.findLast((r) => named(r, true))?.day ?? "", maybe = records.findLast((r) => named(r, false))?.day ?? "", may_be_named = maybe > day ? maybe : "";
      const place = bookPlace(st.key, e.code), r = readings.get(place), ofBook = tests.filter((x) => x.place?.edition === e.code), of = ofBook.filter(canStand), list = listedAs(e.code), inUse = known && (bound.has(e.code) || (list === "yes" && day >= addDays(today, -RECENT_DAYS)));
      const uncounted = ofBook.filter((x) => !canStand(x)).map((x): Uncounted => ({ test: x.r.testing, title: x.label, day: x.day ?? "", points: x.r.score })), sections = sectionsOf(ofBook), closes = sections.filter((x) => x.closes).map((x) => x.section);
      // The last day on which anything is known of the book, for no record says that it is finished; and the first one, for his word when the LMS gave none.
      const onDays = [...records.filter((r) => named(r, true)).map((r) => r.day), ...ofBook.map((x) => x.day ?? "")].filter(Boolean).sort(), readOn = ofBook.map((x) => dayIn(x.r.readAt)).sort(), since = from || (onDays[0] ?? readOn[0] ?? s.memory.first.get(st.key) ?? ""), on = onDays.at(-1) ?? readOn.at(-1) ?? since;
      const facts = (corrected: Corrections = NONE): string => {
        const hit = e.units.flatMap((u) => { const k = sectionStateKey(pupil, u.key), c = corrected.get(k); return c ? [{ k, ...c }] : []; });
        const reopened = hit.map((x) => x.k), reopened_at = hit.filter((x) => x.by && x.pressed).map((x): [string, string, string] => [x.k, x.by, x.pressed]);
        const seen: BookFacts = { code: e.code, day, tests: of.map((x): [string, string] => [x.r.testing, factsOf(seenOf(x, corrected))]) };
        return factsOf({ ...seen, ...(may_be_named ? { may_be_named } : {}), ...(bound.has(e.code) ? { bound: true as const } : {}), ...(reopened.length ? { reopened } : {}), ...(reopened_at.length ? { reopened_at } : {}), ...(closes.length ? { closes } : {}), ...(uncounted.length ? { uncounted } : {}) });
      };
      const hasReopened = e.units.some((u) => s.corrected?.has(sectionStateKey(pupil, u.key))) || of.some((x) => x.answers.some((a) => s.corrected?.has(answerKey(`lms:${x.r.testing}`, a.number))));
      const text = facts(s.corrected);
      if (r) {
        met.add(place);
        // That it is still in use closes nothing, so it holds whatever came since.
        const why: Why | null = r.means === "open" ? null : r.means !== "finished" ? "form" : r.text === text ? null : r.text === facts() || hasReopened ? "corrected_since" : inUse ? "book_in_use" : "book_changed";
        if (!why && !known) { note("book whose units nobody knows and of which he answered: nothing of it is in the store"); continue; }
        if (!why && r.means === "open") { enter(e, since); note("book that he said is in use"); if (!from) note(LATER); continue; }
        if (!why) {
          const by: Word = { of: "book", source: `${st.key}|${e.code}`, day: on, words: `${e.name}: finished`, readAt: `${on}T00:00:00Z` };
          for (const x of of) finish(x.r.testing, x.answers.filter((a) => !a.right).map((a) => a.number), by);
          ended.set(e.code, { by, closes: new Set(closes) }); enter(e, since, on); note("book that he called finished"); if (!from) note(LATER); continue;
        }
        refused.push({ place, why });
      }
      if (!here) { miss("book_left"); continue; }
      if (inUse) { enter(e, from); if (!bound.has(e.code)) note("book in use because a recent record names it, without a binding"); }
      if (inUse && from && list !== "no") continue;
      miss(known ? "book_asked" : e.code.startsWith("course:") ? "course_without_units" : "binding_without_book");
      const latest = [...ofBook].sort((a, b) => (a.day ?? "").localeCompare(b.day ?? "")).at(-1);
      asks.push({ place, pupil: st.key, name, code: e.code, book: e.name, label: e.label, known, registered: from, listed: list, listed_on: s.cache.listedOn.get(lms) ?? "", bound: bound.has(e.code), day, may_be_named, readable: reads, uncounted, sections,
        effects: known ? { finished: { ends_on: on > since ? on : since, also: ["its report is asked for", "it cannot be given again"] }, open: { from: since, unit: ((u) => (u ? `${u.code} ${u.title}` : ""))(unitOfToday(e)?.at) } } : { finished: null, open: null },
        last_test: latest ? { title: latest.label, day: latest.day ?? "" } : null, written: of.reduce((n, x) => n + unmarkedIn(x).length, 0), text, tests: of.map((x) => ({ test: x.r.testing, ...seenOf(x) })), of });
    }
    /** The wrong numbers of a test that stand open. */
    const openIn = new Map<string, number[]>();
    const sat = new Map<string, Test>(), graded = new Set<string>(), blocks = new Map<string, { since: string; edition: string }>(), held = new Map<string, Step>();
    for (const x of tests) {
      const { r } = x, wrong = x.answers.filter((a) => !a.right), whole = isWhole(x), total = itemsIn(x), count = wrongIn(x);
      const finished = (a: Answer): Word | undefined => (a.right ? undefined : done.get(r.testing)?.get(a.number));
      // Without all of its answers it is completed by the next reading (R57), and that one begins with the first day of the class, a later one after a return.
      const old = x.day !== undefined && begins !== undefined && x.day < begins;
      if (old) note("test older than the first day of the class: the first reading of the runner begins after it");
      if (!whole && (old || begins === undefined)) { miss("test_never_completed"); never.push({ place: `${st.key}|${r.testing}`, title: x.label, day: x.day ?? "", wrong: count }); }
      if (total === null || count === null) { miss("test_uncounted", 1, "tests"); continue; }
      const taken = x.day, grade = grades.get(r.testing), unmarked = unmarkedIn(x), rest = wrong.filter((a) => !finished(a));
      // Graded is a test of which every answer was read and none waits for his mark; the points do not name the wrong ones, whoever gave them (R48).
      const ungraded = !whole || unmarked.length > 0;
      const key = `lms:${r.testing}`, section = x.place?.section ?? "", entered: Answer[] = [], closed: { a: Answer; by: Word }[] = [];
      sat.set(r.testing, x);
      if (!ungraded) graded.add(r.testing);
      if (grade && whole && !unmarked.length && x.final !== r.score) miss("final_differs");
      if (grade && unmarked.length) note("test with a final score that is not the score of the LMS: each written answer waits, for nothing says which one was wrong");
      if (x.answers.length && !whole) note("test of which only some answers were read");
      if (!x.answers.length) note("test read without its answers");
      if (!x.place && x.kind !== "certification") note(`test without a place in his books (${x.kind})`);
      miss("answer_right", x.answers.length - wrong.length - unmarked.length, "answers");
      for (const a of [...wrong, ...unmarked]) {
        const kind = a.right ? "written answer nobody marked" : "wrong answer", by = finished(a);
        // His word on it, whatever the book and whether or not the pupil is still here: a reading never opens an answer that is there.
        if (by) { closed.push({ a, by }); note(`${kind} closed by his confirmed answer`); continue; }
        // Every other one stands open: no list of the LMS, no silence, no day and no leaving takes an answer away.
        if (!here) note(`${kind} of a pupil who left: open, and on no board until a return`);
        if (!taken) note(`${kind}, of a day not known: open since the day it was read`);
        if (!a.item) note(`${kind} without the number of its item`);
        entered.push(a);
      }
      openIn.set(r.testing, rest.map((a) => a.number));
      const unlisted = count - [...entered, ...closed.map((x) => x.a)].filter((a) => !a.right).length;
      note("wrong answer that only its test counts (`wrong_unlisted`)", unlisted);
      const again = r.paper !== "" && taken !== undefined && tests.some((y) => y.r.paper === r.paper && (y.day ?? "9") < taken), try_state = again ? "later" : "unknown";
      const facts = { student: who, label: x.label, kind: x.kind, section: section ? ref("book_unit", section) : undefined, date_state: taken ? "known" : "unknown", taken_on: taken, read_at: r.readAt, try_state,
        items_total: total, items_wrong: count, wrong_unlisted: unlisted > 0 ? unlisted : undefined, grading: ungraded ? "ungraded" : "graded", lms_points: r.score === null ? undefined : String(r.score), lms_paper_no: r.paper };
      // Kept back until the papers are known: one that was worked on a paper of ours stands with it.
      if (!grade) held.set(r.testing, one("sitting", key, facts, "read_sitting", { source: "lms" }));
      else {
        // The points are his word, given in the terminal (R56).
        const at = utcTime(grade["final_at"]) ?? utcTime(grade["written_at"]);
        if (!at) note("final score without its time: the time of the reading stands for it");
        held.set(r.testing, one("sitting", key, { ...facts, source: "lms", final_points: String(grade["final_score"]), teacher: ref("teacher", TEACHER), device: DEVICE, tapped_at: at ?? r.readAt }, "record_sitting"));
      }
      const since = taken ?? dayIn(r.readAt), answer = (a: Answer): Step => {
        if (a.item) item(a.item, a.type, a.typeName, a.difficulty, a.form === "des", x.place?.unit?.key ?? "", a.outer);
        return one("attempt_item", answerKey(key, a.number), { student: who, sitting: ref("sitting", key), item: a.item ? ref("item", a.item) : undefined, section: section ? ref("book_unit", section) : undefined, number: a.number, label: String(a.number), result: a.right ? "unread" : "wrong",
          try_state, help: "unknown", grading: a.right ? "ungraded" : "graded", opened_on: since, points: a.points === null ? undefined : String(a.points) }, "read_answer", { state: "open" });
      };
      for (const { a, by } of closed) late.push(judged(answer(a), by));
      for (const a of entered) late.push(answer(a));
      // A daily test is of a unit; only a section has a state of its own. One whose answers are all closed stands open too: finishing it is his press.
      if (section && section !== x.place?.unit?.key) {
        if (entered.length + closed.length && (blocks.get(section)?.since ?? "9") > since) blocks.set(section, { since, edition: x.place!.edition });
        if (!count && !unmarked.length) note("test of a section without a wrong answer: it opens no section");
      }
    }
    for (const [section, { since, edition }] of blocks) {
      const opened = one("section_state", sectionStateKey(pupil, section), { student: who, section: ref("book_unit", section), since_on: since }, "open_section", { state: "open" }), book = ended.get(edition), by = book?.closes.has(section) ? book.by : undefined;
      late.push(by ? judged(opened, by) : opened);
    }
    for (const { of, ...q } of asks) asked.push({ ...q, open: of.reduce((n, x) => n + openIn.get(x.r.testing)!.length, 0) });

    // One paper, one test of it (`marked_already`): the first that is graded, else the first. Two papers with one number leave it open which.
    const paperOf = new Map<string, PaperFile>();
    for (const p of given) { const on = testsOn(p), t = on.find((x) => graded.has(x.r.testing)) ?? on[0]; if (t && papers.filter((q) => q.paperNo === p.paperNo).length === 1) paperOf.set(t.r.testing, p); }
    // A test stands with its paper, and a paper after the tests that it was made from; so those papers come first.
    const order: PaperFile[] = [], place = (p: PaperFile, above: PaperFile[]): void => {
      if (order.includes(p)) return;
      for (const t of p.sources) {
        const q = paperOf.get(t);
        if (!q) continue;
        // Made from its own test: that cannot be, so the test names no paper.
        if (q === p || above.includes(q)) paperOf.delete(t); else place(q, [...above, p]);
      }
      order.push(p);
    };
    for (const p of given) place(p, []);
    /** What the tests behind a paper share, when each of them was read. */
    const share = (p: PaperFile, of: (x: Place) => string | undefined): string | undefined => { const all = new Set(p.sources.filter((t) => sat.has(t)).map((t) => { const x = sat.get(t)!.place; return x ? of(x) : undefined; })); return all.size === 1 ? [...all][0] : undefined; };
    const open = new Set<PaperFile>();
    for (const p of order) {
      const tap = copiedTap(`paper|${p.file}`), key = paperKey(tap), itself = p.items.every((i) => i.basis === "wrong_item"), sources = p.sources.filter((t) => sat.has(t)), me = { this: ref("paper", key) };
      miss("clinic_source", p.sources.length - sources.length);
      for (const i of p.items) item(i.item, i.type, i.typeName, i.difficulty, i.form === "des", "");
      if (p.attempts.length > 1) miss("clinic_attempts", p.attempts.length);
      const numbers = clean({ clinic_attempt: p.attempts.length === 1 ? p.attempts[0] : undefined, lms_paper_no: p.paperNo });
      // The section that all its tests share, else their unit (the same as `sharedPlace` of the contract).
      const section = share(p, (x) => x.section) ?? share(p, (x) => x.unit?.key);
      const shared = { title: p.title, kind: itself ? "wrong_items" : "similar_items", occasion: occasionOf(p, tests)!, student: who, sources: sources.map((t) => ref("sitting", `lms:${t}`)), items: p.items.map((i) => ref("item", i.item)), types: [], dropped: [], ...(section ? { section: ref("book_unit", section) } : {}), made_on: p.day };
      // Its own test, which names it; a graded one marks it (R57). Else that a graded test lies on the LMS, or his confirmed word (R8). One test
      // does not mark two sheets of one number, and every sheet counts there of which the ledger does not say that it stayed here.
      const own = [...paperOf].find(([, q]) => q === p)?.[0], on = testsOn(p), done = own ? [] : on.filter((x) => graded.has(x.r.testing)), alike = papers.filter((q) => q.printed !== false && q.paperNo === p.paperNo).length;
      const worked = done.length >= alike ? done[0] : undefined, told = toldBy.get(p.file);
      if (done.length && !worked) miss("clinic_more_sheets");
      const called = (why: string, at: string): [Props, StoreAction[]] => [{ state: "marked", marked_why: why, marked_by: ref("teacher", TEACHER), marked_device: DEVICE, marked_at: at }, [act("call_marked", { ...me, why, teacher: ref("teacher", TEACHER), device: DEVICE, tapped_at: at })]];
      const [state, marking]: [Props, StoreAction[]] = own && graded.has(own) ? [{ state: "marked" }, [act("move_paper", { ...me, state: "marked" })]]
        : worked ? called("test_on_lms", worked.r.readAt) : told ? called("old_record", `${told.day}T00:00:00Z`) : [{ state: "printed" }, []];
      if (state["state"] === "printed") open.add(p);
      if (own) note("test that names the clinic it was worked on");
      if (own && graded.has(own)) note("clinic marked because the graded test on it is there");
      else if (worked) note("clinic called marked because the LMS has a graded test with its number and which paper it was is not certain");
      else if (told) note("clinic called marked by a sentence whose meaning he confirmed");
      const naming = own ? held.get(own) : undefined, paper = me.this;
      if (own) held.delete(own);
      chosen("choose_clinic", tap, past(p.file, p.day, `${p.day}T00:00:00Z`, "the paper file", `${shared.kind}: ${p.items.length}`, addDays(p.day, CHECK_WEEKS * 7), { what: "paper file", value: p.title }),
        { type: "paper", key, props: { ...shared, ...numbers, pupils: [], ...state } }, "choose_clinic", shared,
        [act("move_paper", { ...me, state: "printed", ...numbers }), ...(naming?.actions.map((a) => act(a.action_type, { ...a.parameters, paper })) ?? []), ...marking],
        naming?.makes.map((m) => ({ ...m, props: { ...m.props, paper } })) ?? []);
    }
    steps.push(...held.values());

    // The sentences that are left for him: only what may close something open, and only once.
    const unitOf = (p: PaperFile): string | undefined => (p.sources.every((t) => sat.has(t)) ? share(p, (x) => (x.unit && x.unit.level !== "large" ? x.unit.key : undefined)) : undefined);
    const closedTest = (t: Test): boolean => { const wrong = t.answers.filter((a) => !a.right); return wrong.length > 0 && wrong.length === wrongIn(t) && wrong.every((a) => done.get(t.r.testing)?.has(a.number)); };
    for (const x of sentences) {
      if (answered.has(x.place)) continue;
      const quiet = whyQuiet(x);
      if (quiet) { note(`line of a record, memo or note that is not asked about: ${quiet}`); continue; }
      if (!here) { note("sentence about finished work of a pupil who left: not asked, and what it speaks of stands open"); continue; }
      // In all of his books: one that was registered after that day holds tests from before it too.
      const n = namedIn(x, all, s.cache.paperOfCode);
      const known: Known<Test>[] = tests.filter((t) => couldBeTest(x, n, t)).map((t) => ({ it: t, stands: !canStand(t) ? "not in the cache" : !wrongIn(t) ? "nothing open" : closedTest(t) ? "already closed" : "candidate" }));
      const sheets: Known<PaperFile>[] = papers.filter((p) => (given.includes(p) || (p.printed !== false && (p.printed === null || p.replaced === null))) && couldBeClinic(x, n, p, unitOf(p))).map((p) => ({ it: p, stands: p.printed === null || p.replaced === null ? "not known to be out" : !open.has(p) ? "already closed" : testsOn(p).length ? "nothing open" : "candidate" }));
      const candidates: Candidate[] = [
        ...known.filter((k) => k.stands === "candidate").map(({ it: t }) => { const f = seenOf(t), still = openIn.get(t.r.testing) ?? []; return { test: t.r.testing, facts: factsOf(f), ...f, open: still, closes: still.length }; }),
        ...sheets.filter((k) => k.stands === "candidate").map(({ it: p }) => { const f = clinicSeen(p); return { clinic: p.file, facts: factsOf(f), ...f, items: f.items.length, closes: f.items.length }; })];
      if (!candidates.some((c) => c.closes)) { note("sentence about finished work that could close nothing open: not asked"); continue; }
      // Of all that could be meant, closed or not: an answer to another sentence changes nothing here, a test that is new to the cache does.
      const shown = digest([...known.filter((k) => wrongIn(k.it)).map((k) => `${k.it.r.testing} ${factsOf(seenOf(k.it))}`), ...sheets.filter((k) => k.stands !== "not known to be out").map((k) => `${k.it.file} ${factsOf(clinicSeen(k.it))}`)].sort().join("\n")), r = readings.get(x.place);
      if (r && !refused.some((y) => y.place === x.place)) { if (r.shown === shown) continue; refused.push({ place: x.place, why: "candidates_changed" }); }
      questions.push({ place: x.place, pupil: st.key, name, day: x.day, of: x.of, confirmed: x.confirmed, sentence: x.words, text: x.text, shown, candidates, named: notThere(x, n, tests, known, sheets) });
    }

    // Homework of the last lesson. An older one that is due later still is his to give again on the screen.
    if (!here && last?.homework) miss("homework_left");
    if (last) for (const r of records.slice(0, -1).filter((x) => x.homework)) if (!here || (dueDay(r.homework) ?? "") <= last.day) miss("homework_past"); else { miss("homework_earlier"); homework.push({ pupil: st.key, name, day: r.day, homework: r.homework, why: "of_an_earlier_lesson" }); }
    if (here && last?.homework) {
      const due = dueDay(last.homework), n = countItems(last.homework), tell = (why: HomeworkLeft["why"]): void => { homework.push({ pupil: st.key, name, day: last.day, homework: last.homework, why }); };
      if (!due || due <= last.day) { miss("homework_undated"); tell("no_due_day"); }
      else if (closed.has(due)) { miss("homework_closed_day"); tell("due_on_a_closed_day"); }
      else {
        const known = n === null ? countKnownItems(last.homework) : null;
        if (n === null) note(known !== null ? "homework entered with unknown item count (some lines counted)" : "homework entered with unknown item count");
        const count = n !== null ? { item_count: n } : known !== null ? { item_count_known: known } : {};
        const units = [...new Map(last.homework.split("\n").flatMap((l) => mentions(l, all).filter((m) => m.editions.length === 1).flatMap((m) => [...unitsIn(l.slice(m.end), m.editions[0]!), ...(/대단원\s?총괄/.test(l) ? chapterIn(l.slice(m.end), m.editions[0]!) : [])])).map((u) => [u.key, u])).keys()];
        let free = 0;
        for (let d = addDays(last.day, 1); d < due; d = addDays(d, 1)) if (!closed.has(d)) free++;
        const tap = copiedTap(`homework|${pupil}|${last.day}`), key = homeworkKey(tap);
        const shared = { student: who, given_on: last.day, due_on: due, text: cut(last.homework, 1150), units: units.map((u) => ref("book_unit", u)), ...count, free_days: free };
        chosen("set_homework", tap, past(recordKey(pupil, last.day), last.day, `${last.day}T00:00:00Z`, "the record", last.homework, due, { what: "DailyRecord on the LMS", value: cut(last.homework, 560), read_at: last.readAt }),
          { type: "homework", key, props: { ...shared, state: "given" } }, "set_homework", shared);
      }
    }
  }
  for (const [k, label] of types) step("item_type", k, { label }, "record_item_type");
  for (const [k, props] of items) step("item", k, props, "record_item");
  steps.push(...gave, ...late);
  for (const u of s.days.unread) miss(u.kind, 1, u.of, u.detail);
  for (const x of s.cache.ownerless) {
    miss("answer_ownerless", x.answers, "answers");
    namelessTests.push({ place: `|${x.testing}`, answers: x.answers, wrong: x.wrong, listed: students.filter((st) => s.cache.results.some((r) => r.testing === x.testing && r.pupil === String(st.props["student_id"] ?? ""))).map((st) => st.key) });
  }
  const slugBy = new Map(students.flatMap((st) => [[st.key, st.key], ...(st.props["student_id"] ? [[String(st.props["student_id"]), st.key] as const] : [])]));
  const papersOut: PaperLeftOut[] = [];
  for (const p of s.days.papers) {
    const pupil = slugBy.get(p.pupil);
    if (!pupil) miss("paper_of_nobody", 1, "papers");
    else if (p.printed === false) papersOut.push({ file: p.file, pupil, day: p.day, title: p.title, why: "not printed", rows: p.rows });
    else if (p.printed === true && p.replaced === true) { miss("paper_replaced", 1, "papers"); papersOut.push({ file: p.file, pupil, day: p.day, title: p.title, why: "replaced", rows: p.rows }); }
  }
  const sheetRows: SheetRow[] = s.days.unread.filter((u) => u.kind === "sheet_without_file").map((u) => ({ file: u.file, day: u.day ?? u.file.split("/")[0]!, row: u.row ?? u.file.replace(/^.*row /, ""), note: u.note ?? "" }));
  for (const place of readings.keys()) if (!met.has(place)) refused.push({ place, why: place.endsWith("|book") ? "book_gone" : "no_such_sentence" });
  asked.sort((a, b) => a.place.localeCompare(b.place));
  miss("sentence_asked", questions.length);
  miss("entry_refused", refused.length);
  return { steps, left, rows, notes, questions: inOrder(questions), books: asked, homework, never, nameless: namelessTests, unsaid, sheetRows, papersOut, rowsUnsaid: s.days.unread.filter((u) => u.kind === "row_unsaid").map((u) => u.file), undatedBooks, readings: readings.size - refused.filter((x) => readings.has(x.place)).length, refused, pupils: { ...pupils }, editions };
}

/** Why a clinic was given, only from what its file says about its items; else null. */
export function occasionOf(p: PaperFile, tests: readonly Pick<Test, "r" | "kind">[]): string | null {
  const basis = new Set(p.items.map((i) => i.basis));
  if (basis.has("retest_prep_other_unit") || basis.has("retest")) return "retest_ahead";
  if ([...basis].every((b) => b === "similar_of_book_item")) return "book_or_lesson";
  const kinds = new Set(p.sources.map((t) => tests.find((x) => x.r.testing === t)?.kind));
  if (!kinds.size || kinds.has(undefined)) return null;
  if ([...kinds].every((k) => k === "section" || k === "daily_test")) return "book_or_lesson";
  return [...kinds].every((k) => k === "book_unit_test" || k === "lms_unit_test") ? "unit_test" : null;
}

/** The sources as they stood on the morning of a day, for the comparison with the page of that day. */
export function asOf(s: Sources, day: string, memory: Memory = s.memory): Sources {
  const before = (d: string | null): boolean => d !== null && d < day;
  const results = s.cache.results.filter((r) => before(r.taken)), known = new Set(results.map((r) => `${r.pupil}|${r.testing}`));
  return { ...s, memory, cache: { ...s.cache, results, answers: s.cache.answers.filter((a) => known.has(`${a.pupil}|${a.testing}`)), records: s.cache.records.filter((r) => before(r.day)) }, days: { ...s.days, papers: s.days.papers.filter((p) => before(p.day)) } };
}

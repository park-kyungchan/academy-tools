/**
 * What the LMS says of a pupil's tests, as facts of the store (R57). Pure: one answer and what the store has go in, batches come out.
 * No verdict and no mark of his is ever touched: a known test is written again only where its answers are missing.
 */
import { createHash } from "node:crypto";
import { canonical } from "../canonical.ts";
import type { StoreAction } from "../effect/store.ts";
import { answerKey, sectionStateKey, storeRef as ref, studentBookKey } from "../keys.ts";
import type { PressContext } from "../messages/context.ts";
import { act, bookActions, inBatches, plain, type Edition, type Unit } from "./books.ts";
import { dayIn, isWrong, keyOf } from "./making.ts";
import type { Batch } from "./memory.ts";

type Num = number | string | null | undefined;
export interface ItemRow { ordinal: Num; lectureKey?: Num; outerLectureKey?: Num; patNo?: Num; patName?: string | null; type?: string | null; difficulty?: Num; maxScore?: Num; score?: Num; result: string }
/** One row of `read.tests` (`edu-ops assessments --items`). */
export interface TestRow { ass_no: Num; testing_no: Num; paper_no?: Num; paper_title: string; taken_date?: string | null; score?: Num; correct_count?: Num; item_count?: Num; wrong_ordinals?: readonly Num[] | string | null; items?: readonly ItemRow[] }
/** One row of `read.sections` (`edu-ops textbook-results --items`). Its day has no year, so it is no day. */
export interface SectionRow { testingNo: Num; paperNo?: Num; sourceTitle: string; score?: Num; correctCount?: Num; itemCount?: Num; wrongOrdinals?: readonly Num[]; items?: readonly ItemRow[] }
export const asTest = (s: SectionRow): TestRow => ({ ass_no: "1002", testing_no: s.testingNo, paper_no: s.paperNo, paper_title: s.sourceTitle, taken_date: null, score: s.score, correct_count: s.correctCount, item_count: s.itemCount, wrong_ordinals: s.wrongOrdinals ?? [], items: s.items ?? [] });

export interface Reading {
  student: string; /** The time and the day of the reading: "as of" is this, also when the cache answered. */ now: string; day: string;
  /** The name of the pupil, which the LMS puts at the end of each title. */ name?: string;
  tests: readonly TestRow[]; sections?: readonly SectionRow[];
  /** The books of his courses, those of his tests that he has left, and a finished one whose report is not handed in. */ editions: readonly Edition[];
  /** Every day since the pupil's first was read: only then "never worked before" is known. */ daysWithoutGap: boolean;
  /** His books by course and number on the LMS, where the reading holds them. */ books?: readonly { course: string; book: string }[];
}
export type Known = Pick<PressContext, "find" | "ask">;
export interface FromResults {
  /** In this order, each all or nothing; a reading broken off between two of them is completed by the next one. */ batches: Batch[];
  /** Tests whose marks on the LMS are not those of the store: the board says so, and the store keeps its own. */ differs: { sitting: string; numbers: number[] }[];
  /** Tests that could not be kept yet, with the reason. */ left: { test: string; why: "no_result_yet" | "items_not_read" }[];
}

const text = (v: Num): string => (v === null || v === undefined ? "" : String(v).trim());
const number = (v: Num): number | null => (text(v) === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** The title of a test without the pupil's name, which the LMS puts at its end. */
export const testLabel = (title: string, name = ""): string => (name && title.endsWith(` - ${name}`) ? title.slice(0, -name.length - 3) : title.replace(/ - [^-]*$/, "")).trim();
export function testKind(r: Pick<TestRow, "ass_no" | "paper_title">): string {
  const tag = /^\[([^\]]*)\]/.exec(r.paper_title)?.[1] ?? "", as = text(r.ass_no);
  if (as === "1002") return "section";
  if (as === "1005") return /대단원\s?총괄/.test(r.paper_title) ? "lms_unit_test" : "daily_test";
  if (as === "1000") return "certification";
  if (tag === "강아워크북평가") return "workbook_test";
  if (tag === "단원평가") return "lms_unit_test";
  return tag === "대단원총괄평가" || tag === "대단원 TEST" ? "book_unit_test" : "other";
}
export interface Place { edition: string; unit: Unit | null; section: string }
/** Which section, unit or chapter of his books a test is about: by its paper number, else by code and title together. Two places are none. */
export function placeOf(r: TestRow, label: string, own: readonly Edition[]): Place | null {
  const paper = text(r.paper_no), kind = testKind(r);
  for (const e of own) { const u = paper !== "" && e.units.find((x) => x.paper === paper); if (u) return { edition: e.code, unit: e.units.find((x) => x.key === u.parent) ?? null, section: u.key }; }
  if (kind !== "daily_test" && kind !== "lms_unit_test") return null;
  const body = /^((?:\[[^\]]*\]\s*)+)(.*)$/.exec(label)?.[2] ?? label, m = /^(\d+(?:-\d+){0,2})\.? (.*)$/.exec(body);
  if (!m) return null;
  const parts = m[1]!.split("-"), words = plain(m[2]!.replace(/\s*대단원\s?총괄.*$/, "")), chapter = /대단원\s?총괄/.test(m[2]!);
  const found: Place[] = [];
  for (const e of own) {
    if (!e.id) continue;
    // The LMS writes the term before the chapter for the elementary school and leaves it out for the middle school.
    const code = e.id.middle ? parts.join("-") : Number(parts[0]) === e.id.term ? parts.slice(1).join("-") : "";
    const u = e.units.find((x) => (chapter ? x.level === "large" : x.level === "small" || x.level === "middle") && x.code === code && plain(x.title) === words);
    if (u) found.push({ edition: e.code, unit: u, section: u.key });
  }
  return found.length === 1 ? found[0]! : null;
}

interface Before { day: string; paper: string }
/** The pupil's tests on the paper with this number, whatever they are named by. */
function testsBefore(student: string, paper: string, k: Known): Before[] {
  if (paper === "") return [];
  const found = k.ask("sql_sittings_by_number", { student, lms_paper_no: paper });
  return (Array.isArray(found) ? (found as { taken_on: string }[]) : []).map((t) => ({ day: t.taken_on, paper }));
}
/** A paper of this pupil that waits and has no sitting yet, by its number. The board has left out what is waived or marked by him. */
function waitingPaper(student: string, no: string, day: string, k: Known, claimed: ReadonlySet<string>): { key: string } | null {
  if (no === "") return null;
  const board = k.ask("sql_board", { students: [student], today: day, recent: day });
  for (const r of Array.isArray(board) ? (board as { part: string; key: string }[]) : []) {
    if (r.part !== "paper" || claimed.has(r.key) || k.find("paper", r.key)?.props["lms_paper_no"] !== no) continue;
    const sittings = k.ask("sql_sittings_of_paper", { paper: r.key, student });
    if (!Array.isArray(sittings) || sittings.length === 0) return { key: r.key };
  }
  return null;
}

export function fromResults(r: Reading, k: Known): FromResults {
  const batches: Batch[] = [], differs: FromResults["differs"] = [], left: FromResults["left"] = [];
  const put = (actions: readonly StoreAction[]): void => {
    for (const some of inBatches(actions)) batches.push({ request_id: `read-${createHash("sha256").update(canonical(some)).digest("hex").slice(0, 40)}`, actions: some.map((a, i) => ({ ...a, request_id: String(i + 1) })) });
  };
  const has = (type: string, key: string): boolean => k.find(type, key) !== null;
  const queued = new Set<string>();
  const hasOrQueued = (type: string, key: string): boolean => has(type, key) || queued.has(`${type}:${key}`);
  for (const e of r.editions) {
    const actions = bookActions(e, hasOrQueued);
    for (const a of actions) {
      const t = a.parameters["this"] as { object_type: string; native_key: string } | undefined;
      if (t) queued.add(`${t.object_type}:${t.native_key}`);
    }
    put(actions);
  }
  // The number of a book is kept at the book the pupil has; a book that nobody gave him gets none.
  put((r.books ?? []).flatMap((b) => {
    const e = r.editions.find((x) => x.courseKey === b.course), key = e && studentBookKey(r.student, e.code), there = key ? k.find("student_book", key) : null;
    return there && there.props["state"] !== "taken_back" && b.book !== "" && there.props["book_no"] !== b.book ? [act("note_book_no", { this: ref("student_book", key!), book_no: b.book })] : [];
  }));

  const known = new Set(r.tests.map((t) => text(t.testing_no)));
  const all = [...r.tests, ...(r.sections ?? []).map(asTest).filter((t) => !known.has(text(t.testing_no)))].filter((t, i, xs) => text(t.testing_no) !== "" && xs.findIndex((x) => text(x.testing_no) === text(t.testing_no)) === i)
    .sort((a, b) => (a.taken_date ?? "9").localeCompare(b.taken_date ?? "9"));
  const facts = new Map<string, StoreAction>(), sittings: StoreAction[][] = [], opened = new Set<string>(), claimed = new Set<string>();
  /** Those of this very reading, which the store does not know yet. */
  const read: Before[] = [];
  // edu-ops takes the right answers from the items: one with a score and without them was worked, and its answers did not come.
  for (const t of all) {
    const key = `lms:${text(t.testing_no)}`, label = testLabel(t.paper_title, r.name), place = placeOf(t, label, r.editions), items = t.items ?? [], taken = t.taken_date ?? "", paper_no = text(t.paper_no);
    const total = number(t.item_count) ?? items.length, right = number(t.correct_count), listed = typeof t.wrong_ordinals === "string" ? t.wrong_ordinals.split(",").filter((x) => x.trim() !== "") : (t.wrong_ordinals ?? []);
    const wrongItems = items.filter((i) => i.result === "X").length, wrong = items.length ? wrongItems : right !== null ? total - right : listed.length;
    const stands = k.find("sitting", key)?.props, today = dayIn(r.now);
    if (total === 0 || (items.length === 0 && right === null && listed.length === 0 && number(t.score) !== 100)) { if (!stands) left.push({ test: key, why: number(t.score) === null ? "no_result_yet" : "items_not_read" }); continue; }
    // A written answer is right there until somebody marks it, and nothing there says that it is unmarked; an X was marked by somebody.
    const written = items.filter((i) => i.type === "des"), open = items.filter((i) => i.result === "X" || i.type === "des");
    const there = stands ? new Map(((a) => (Array.isArray(a) ? (a as { number: number; result: string; grading: string }[]) : []))(k.ask("sql_answers_of_sitting", { sitting: key })).map((x) => [Number(x.number), x])) : new Map<number, { result: string; grading: string }>();
    const stood = [...there.values()], unlisted = Number(stands?.["wrong_unlisted"] ?? 0), keptWrong = stood.filter((x) => isWrong(x.result)).length;
    const unmarked = (i: ItemRow): boolean => i.type === "des" && i.result !== "X", graded = items.length > 0 && !written.some(unmarked);
    // Kept without its items, with all of them right or marked while it still counts as ungraded, or lacking an unmarked written answer: this reading completes it.
    const lacks = stands?.["grading"] === "ungraded" && (unlisted > 0 || !stood.some((x) => x.grading === "ungraded"));
    const missingUnmarked = stands?.["grading"] === "ungraded" && items.some((i) => unmarked(i) && !there.has(Number(i.ordinal)));
    const needsAnswers = !stands || lacks || missingUnmarked || keptWrong + unlisted < Number(stands["items_wrong"]);
    if (stands && !needsAnswers) {
      const wrongThere = items.filter((i) => i.result === "X"), missing = wrongThere.filter((i) => !there.has(Number(i.ordinal)));
      // A graded test may count wrong ones that nobody listed; only more than those are a difference.
      const numbers = [...wrongThere.filter((i) => there.get(Number(i.ordinal))?.result === "right"), ...(missing.length > unlisted ? missing : []), ...items.filter((i) => i.type !== "des" && i.result === "O" && isWrong(there.get(Number(i.ordinal))?.result ?? ""))].map((i) => Number(i.ordinal)).sort((a, b) => a - b);
      if (numbers.length) differs.push({ sitting: key, numbers });
      if (items.length === 0) continue;
    } else if (items.length === 0) {
      left.push({ test: key, why: "items_not_read" });
      if (stands) continue;
    }

    const own = stands ? null : waitingPaper(r.student, paper_no, today, k, claimed), since = taken || today;
    if (own) claimed.add(own.key);
    const same = stands ? [] : [...testsBefore(r.student, paper_no, k), ...read.filter((x) => x.paper === paper_no)];
    const try_state = stands ? String(stands["try_state"]) : paper_no === "" ? "unknown" : same.some((x) => x.day !== "" && taken !== "" && x.day < taken) ? "later" : same.length === 0 && r.daysWithoutGap ? "first" : "unknown";
    if (!stands) read.push({ day: taken, paper: paper_no });
    const section = place ? ref("book_unit", place.section) : undefined, actions: StoreAction[] = [];
    if (!stands) actions.push(act("read_sitting", { this: ref("sitting", key), student: ref("student", r.student), label, kind: testKind(t), paper: own ? ref("paper", own.key) : undefined, section, date_state: taken ? "known" : "unknown", taken_on: taken || undefined, read_at: r.now, try_state, items_total: total, items_wrong: wrong, wrong_unlisted: items.length === 0 && wrong > 0 ? wrong : undefined, grading: graded ? "graded" : "ungraded", lms_points: number(t.score) === null ? undefined : String(number(t.score)), lms_paper_no: paper_no }));
    const added = needsAnswers ? open.filter((i) => !there.has(Number(i.ordinal))) : [];
    for (const i of added) {
      const n = Number(i.ordinal), item = text(i.lectureKey), type = text(i.patNo);
      const unit = place?.unit ? ref("book_unit", place.unit.key) : undefined;
      if (type !== "" && !has("item_type", type)) facts.set(`type ${type}`, facts.get(`type ${type}`) ?? act("record_item_type", { this: ref("item_type", type), label: i.patName || type, unit }));
      if (item !== "" && !has("item", item)) facts.set(`item ${item}`, facts.get(`item ${item}`) ?? act("record_item", { this: ref("item", item), label: i.patName || `Item ${item}`, unit, item_type: type === "" ? undefined : ref("item_type", type), difficulty: number(i.difficulty), written: i.type === "des", form: ["obj", "sbj", "des"].includes(i.type ?? "") ? i.type : undefined, outer_key: text(i.outerLectureKey) }));
      actions.push(act("read_answer", { this: ref("attempt_item", answerKey(key, n)), student: ref("student", r.student), sitting: ref("sitting", key), item: item === "" ? undefined : ref("item", item), section, number: n, label: String(n), result: unmarked(i) ? "unread" : "wrong", try_state, help: "unknown", grading: unmarked(i) ? "ungraded" : "graded", opened_on: since, points: number(i.maxScore) === null ? undefined : String(number(i.maxScore)) }));
    }
    const state = place && place.section !== place.unit?.key ? sectionStateKey(r.student, place.section) : "";
    if (state !== "" && !has("section_state", state) && !opened.has(state)) { opened.add(state); actions.push(act("open_section", { this: ref("section_state", state), student: ref("student", r.student), section, since_on: since })); }
    const paper = stands ? k.find("paper", keyOf(stands["paper"]) ?? "") : null;
    const pendingPaper = paper && paper.props["state"] !== "marked" && paper.props["state"] !== "waived" ? paper : null;
    if (stands?.["grading"] === "ungraded" && (added.length > 0 || lacks)) {
      const waits = stood.some((x) => x.grading === "ungraded") || added.some(unmarked);
      actions.push(act("complete_sitting", { this: ref("sitting", key), items_wrong: keptWrong + added.filter((i) => !unmarked(i)).length, grading: waits ? "ungraded" : "graded" }));
      if (!waits && pendingPaper) actions.push(act("move_paper", { this: ref("paper", pendingPaper.key), state: "marked" }));
    } else if (stands && stands["grading"] === "graded" && !stood.some((x) => x.grading === "ungraded") && pendingPaper) {
      actions.push(act("move_paper", { this: ref("paper", pendingPaper.key), state: "marked" }));
    } else if (own && graded) {
      actions.push(act("move_paper", { this: ref("paper", own.key), state: "marked" }));
    }
    if (actions.length) sittings.push(actions);
  }
  // Types stand before the items that name them; both before the first test.
  put([...facts.values()].sort((a, b) => Number(b.action_type === "record_item_type") - Number(a.action_type === "record_item_type")));
  for (const s of sittings) put(s);
  return { batches, differs, left };
}

/**
 * An invented class with about as many rows as the real store had on 2026-12-24, for the time that writes stand still in steps 5 and 6.
 * evening_host.py puts it beside copy/invented/sources.ts, whose small class is in it. Nobody here exists.
 *
 *   bun large.ts write <dir>          the sources
 *   bun large.ts make|compare|back …  the copy tool over them
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { storeRef as ref } from "../../contract/keys.ts";
import { Books, type Course, type Edition } from "../../contract/store/books.ts";
import { asProcess } from "../run.ts";
import type { OldObject } from "../sources.ts";
import { books, OLD, TODAY, writeAll, writeMemory } from "./sources.ts";

const PUPILS = ["altair", "deneb", "rigel", "mizar"].map((s, i) => ({ slug: `${s}-star`, id: `9000000001${10 + i}`, slot: `Class ${1 + (i % 2)} (Tue/Thu Session ${1 + (i % 2)})` }));
const BOOKS = 20, UNITS = 18, STEPS = ["필수예제", "유형다지기", "실력쌓기", "대단원총괄평가"], pad = (n: number, w: number): string => String(n).padStart(w, "0");
const course = (b: number): string => `90000001${pad(b, 4)}`, paperOf = (b: number, u: number, s: number): string => `9100${pad(b, 2)}${pad(u, 2)}${pad(s, 4)}`;
/** Twenty books of the middle school, no two of one grade, term and volume. */
const nameOf = (b: number): string => `중${1 + (b % 3)}-${1 + (Math.floor(b / 3) % 2)} 가우스 ${1 + Math.floor(b / 6)}권 v1`;
const LONG = "An invented line of about the length of the real ones, so that a row weighs what a row there weighs. ";
const day = (n: number): string => new Date(Date.UTC(2026, 9, 1 + n)).toISOString().slice(0, 10);

class Large extends Books {
  readonly #small = books();
  constructor() {
    super({ records: Array.from({ length: BOOKS }, (_, b) => ({ bookCode: `YY${pad(b, 2)}`, courseKeys: [course(b)], units: Array.from({ length: UNITS }, (_, u) => {
      const c = 1 + Math.floor(u / 6), no = 1 + (u % 6);
      return { sunitKey: `7${pad(b, 2)}${pad(u, 2)}`, bunitKey: `8${pad(b, 2)}${c}`, major: { code: String(c), no: c, title: `Invented chapter ${c}` }, middle: { code: `${c}-${no}`, no, title: `Invented unit ${b}-${u}` }, minor: null,
        sections: STEPS.map((name, s) => ({ order: s + 2, name, status: "paper_observed", paperNo: paperOf(b, u, s) })) };
    }) })) }, { records: [] });
  }
  override ofCourse(c: Course): Edition | null { return this.#small.ofCourse(c) ?? super.ofCourse(c); }
  override ofPaper(paper: string): Edition | null { return this.#small.ofPaper(paper) ?? super.ofPaper(paper); }
}

function memory(): OldObject[] {
  const out: OldObject[] = [...OLD], student = (i: number): unknown => ref("student", PUPILS[i % PUPILS.length]!.slug), slug = (i: number): string => PUPILS[i % PUPILS.length]!.slug;
  const add = (n: number, type: string, make: (i: number) => [string, Record<string, unknown>]): void => { for (let i = 0; i < n; i++) { const [key, props] = make(i); out.push({ type, key, props }); } };
  add(4, "student", (i) => [slug(i), { slug: slug(i), name: `Invented ${slug(i)}`, student_id: PUPILS[i]!.id, status: "active", class_slot: PUPILS[i]!.slot, surface: LONG }]);
  add(11, "textbook_binding", (i) => [`${slug(i)}|9000000021${pad(i, 2)}`, { student: student(i), book_no: `9000000021${pad(i, 2)}`, course_key: course(i), book_label: nameOf(i), status: "active", provenance: "server_observed" }]);
  add(385, "observation", (i) => { const on = day(i % 90), at = `${on}T0${1 + (i % 8)}:${pad(Math.floor(i / 90), 2)}:00Z`; return [`${slug(i)}|dailytest|${on}|${at}`, { student: student(i), kind: "dailytest", lesson_date: on, observed_at: at, summary: LONG.repeat(3) + i }]; });
  add(68, "lesson_note", (i) => [`${slug(i)}|${day(i)}`, { student: student(i), lesson_date: day(i), text: LONG.repeat(3) + i, provenance: "teacher_confirmed" }]);
  add(7, "counseling", (i) => [`${slug(i)}|${day(i)}`, { student: student(i), date: day(i), purpose: "pace", form: LONG.repeat(4), result: LONG.repeat(2), status: "held", stored_at: `${day(i)}T09:00:00Z` }]);
  add(76, "reminder", (i) => [`R-${pad(i, 3)}`, { student: student(i), text: LONG + i, status: i % 3 ? "closed" : "open", due: TODAY, kind: "follow_up", provenance: "teacher_confirmed" }]);
  add(134, "assessment_grade", (i) => [`${slug(i)}|1002|92${pad(i, 10)}`, { student: student(i), ass_no: "1002", testing_no: `92${pad(i, 10)}`, test_label: `[유형다지기] ${i}`, taken_date: day(i % 90), server_score: 80, server_observed_at: `${day(i % 90)}T09:00:00Z` }]);
  return out;
}

function cache(file: string): void {
  const db = new Database(file), at = "2027-01-10T09:00:00Z";
  db.run("PRAGMA synchronous = OFF");
  const sitting = db.query("INSERT INTO object_assessment_result VALUES (?,?,?,?,?,?,?,?,?,NULL,?)"), answer = db.query("INSERT INTO object_attempt_item VALUES (?,?,?,?,?,?,?,?,?,?,?)"), record = db.query("INSERT INTO object_lesson_record VALUES (?,?,'Y',?,?,'','5','-1',0,?)");
  for (let i = 0; i < 520; i++) {
    const p = i % PUPILS.length, b = p + PUPILS.length * (Math.floor(i / 7) % (BOOKS / PUPILS.length)), u = Math.floor(i / 4) % UNITS, s = i % 3, testing = `92${pad(i, 10)}`;
    sitting.run(PUPILS[p]!.id, "1002", testing, paperOf(b, u, s), `[${STEPS[s]}] [가우스] ${1 + Math.floor(u / 6)}-${1 + (u % 6)} Invented unit ${b}-${u}`, day(i % 90), 75, 4, 3, at);
    for (let n = 1; n <= 4; n++) answer.run(PUPILS[p]!.id, testing, n, `93${pad(i * 4 + n, 10)}`, `94${pad(i % 230, 10)}`, `Invented type ${i % 230}`, "obj", 2, n === 1 + (i % 4) || (i % 5 && n === 1 + ((i + 1) % 4)) ? "X" : "O", "900000007900", 2.5);
  }
  for (let i = 0; i < 123; i++) record.run(PUPILS[i % PUPILS.length]!.id, day(Math.floor(i / PUPILS.length) * 3), LONG.repeat(2), LONG, at);
  PUPILS.forEach((p, i) => {
    db.query("INSERT INTO cache_payload_envelope VALUES (?,?,?,1)").run(`book:9${i}`, "registered_book", JSON.stringify({ student: { studentKey: p.id }, teachers: [{ isLoggedInTeacher: true, teacher_pri_no: "900000000100", teacher_name: "Teacher One" }], workbooks: [],
      courses: Array.from({ length: BOOKS / PUPILS.length }, (_, n) => ({ course_key: course(i + n * PUPILS.length), course_name: nameOf(i + n * PUPILS.length), regist_datetime: "2026-10-01 10:00:00" })) }));
    db.query("INSERT INTO cache_payload_envelope VALUES (?,?,?,1)").run(`assessment_coverage:x:${p.id}|all`, "coverage", JSON.stringify({ to: "2027-01-12" }));
  });
  db.close();
}

const [verb, dir] = process.argv.slice(2);
if (verb === "write") {
  const { from } = writeAll(dir!);
  await Bun.file(join(from, "academy_memory.sqlite")).delete();
  writeMemory(join(from, "academy_memory.sqlite"), memory());
  cache(join(from, "edu-ops-cache.sqlite"));
} else asProcess(process.argv.slice(2), { books: new Large(), today: TODAY });

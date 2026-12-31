/**
 * The pupil's card inside the invented class (`screen/transport/invented.ts`): its facts, and `begin_book`, `take_in`, `join_class`, `end_class`,
 * `set_exception` and `end_exception` answered as the store would, with new revisions and rows.
 * Nobody in it exists: the pupils and books are those of `contract/invented/class.ts`, and Comet stands on the list of the LMS alone.
 */
import { BOOKS, PUPIL_LIST } from "../../contract/invented/class.ts";
import { enrollmentKey, exceptionKey, ownKey, pupilKeyOf, studentBookKey } from "../../contract/keys.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import type { Press } from "../../contract/messages/press.ts";
import type { BoardRow } from "../../contract/schema/functions.ts";
import { isFinished, type Verdict } from "../../contract/vocabulary.ts";
import type { InventedBoard } from "../invented/make.ts";
import type { JobAsk } from "./port.ts";

export interface InventedPupilCard {
  draw(ask: JobAsk): { facts: Record<string, unknown>; saw: Record<string, string> };
  answer(p: Press): PressAnswer | null;
  /** What another part of the invented class has kept of a pupil's books and class. */
  told(p: Press, revisions: Readonly<Record<string, string>>): void;
}
/** What the card needs of the class around it. */
export interface Around {
  rest: () => BoardRow[]; sections: () => BoardRow[]; revision: () => string; rows: (put: BoardRow[], gone: BoardRow[]) => void; seq: () => number; restored: () => boolean;
  /** A pupil taken in belongs to a lesson part from now on. */
  sits: (student: string, part: 1 | 2) => void;
}

const no = (tap: string, code: string): PressAnswer => ({ is: "refused", tap, code });
/** The list of the LMS, beside the pupils who are here. */
const ROSTER: readonly { user_name: string; user_key: string; group_name: string; courses: { course_key: string; course_name: string; book_no: string }[] }[] = [
  { user_name: "Comet 코멧", user_key: "900000000088", group_name: "Part 1", courses: [{ course_key: BOOKS[0].course, course_name: BOOKS[0].title, book_no: BOOKS[0].no }] },
];

export function inventedPupilCard(from: InventedBoard, on: Around): InventedPupilCard {
  const students = new Map<string, { key: string; revision: string; name: string; slug: string; student_id: string; status: string }>();
  const classes = new Map<string, { key: string; revision: string; student: string; teacher: string; class_label: string; part: number; weekdays: string; from_on: string; until_on: string }>();
  const given = new Map<string, { key: string; revision: string; student: string; edition: string; title: string; label: string; course_key: string; role: string; state: string; from_on: string; until_on: string; at_unit: string; sections: number; done: number }>();
  const editions = new Map<string, { edition: string; title: string; label: string; course_key: string }>(BOOKS.map((b) => [b.code, { edition: b.code, title: b.title, label: b.title, course_key: b.course }]));
  for (const r of [...from.rows[1], ...from.rows[2]]) {
    if (r.part === "pupil") students.set(r.key, { key: r.key, revision: r.revision, name: r.label, slug: r.key, student_id: PUPIL_LIST.find((x) => x.key === r.key)?.lms ?? "", status: r.state || "active" });
    if (r.part === "class") classes.set(r.key, { key: r.key, revision: r.revision, student: r.student, teacher: r.about || "t-1", class_label: r.label, part: r.n || 1, weekdays: r.text, from_on: r.day, until_on: "" });
    if (r.part === "book") {
      const ed = editions.get(r.about);
      given.set(r.key, { key: r.key, revision: r.revision, student: r.student, edition: r.about, title: ed?.title ?? r.label, label: r.label, course_key: ed?.course_key ?? "", role: r.kind || "main", state: r.state || "in_use", from_on: r.day, until_on: "", at_unit: r.text, sections: (from.books[r.about] ?? []).filter((u) => u.level === "section").length, done: 0 });
    }
  }

  return {
    draw(ask: JobAsk): { facts: Record<string, unknown>; saw: Record<string, string> } {
      const studentKey = typeof ask.input["student"] === "string" ? ask.input["student"] : "";
      const stu = studentKey ? students.get(studentKey) ?? null : null;
      const enrollments = studentKey ? [...classes.values()].filter((e) => e.student === studentKey) : [];
      const books = studentKey ? [...given.values()].filter((b) => b.student === studentKey && b.state !== "taken_back").map((b) => ({ ...b, done: on.sections().filter((r) => r.student === studentKey && r.about.startsWith(`${b.edition}|`) && isFinished(r.state as Verdict)).length })) : [];
      const board = studentKey ? on.rest().filter((r) => r.student === studentKey) : [];
      const allEditions = [...editions.values()];
      const lmsStudent = stu?.student_id
        ? {
            student: { studentKey: stu.student_id, studentName: stu.name, onRoster: true },
            courses: BOOKS.map((b) => ({ course_key: Number(b.course), course_name: b.title, book_no: Number(b.no) })),
          }
        : null;
      const inspect = typeof ask.edits["inspect_lms"] === "string" ? ask.edits["inspect_lms"] : "";
      const cand = inspect ? ROSTER.find((r) => r.user_key === inspect) : undefined;
      const saw: Record<string, string> = {};
      if (stu) saw[`student:${stu.key}`] = stu.revision;
      for (const e of enrollments) saw[`enrollment:${e.key}`] = e.revision;
      // One that was taken back stands in the store still.
      for (const b of given.values()) if (b.student === studentKey) saw[`student_book:${b.key}`] = b.revision;
      for (const r of board) if (r.part === "exception") saw[`standard_exception:${r.key}`] = r.revision;
      return {
        facts: {
          students: [...students.values()],
          student: stu ? { key: stu.key, revision: stu.revision, props: { name: stu.name, slug: stu.slug, ...(stu.student_id ? { student_id: stu.student_id } : {}), status: stu.status } } : null,
          enrollments,
          books,
          board,
          editions: allEditions,
          roster: {
            students: ROSTER.map((r) => ({ user_name: r.user_name, user_key: Number(r.user_key) })),
            todayClass: ROSTER.map((r) => ({ student_name: r.user_name, group_name: r.group_name, student_pri_no: Number(r.user_key) })),
          },
          lms_student: lmsStudent,
          ...(cand ? { candidate_student: { student: { studentKey: cand.user_key, studentName: cand.user_name }, courses: cand.courses } } : {}),
        },
        saw,
      };
    },

    told(p: Press, revisions: Readonly<Record<string, string>>): void {
      const book = p.do === "unbegin_book" || p.do === "set_book_role" || p.do === "end_book" ? given.get(p.student_book) : undefined, time = p.do === "end_class" || p.do === "stay_in_class" ? classes.get(p.enrollment) : undefined;
      if (book) {
        book.revision = revisions[`student_book:${book.key}`] ?? book.revision;
        if (p.do === "set_book_role") book.role = p.role; else if (p.do === "unbegin_book") book.state = "taken_back"; else if (p.do === "end_book") { book.state = "finished"; book.until_on = p.on; }
      }
      if (time) { time.revision = revisions[`enrollment:${time.key}`] ?? time.revision; time.until_on = p.do === "end_class" ? p.until_on : ""; }
    },

    answer(p: Press): PressAnswer | null {
      if (!["begin_book", "take_in", "join_class", "set_exception", "end_exception"].includes(p.do)) return null;
      if (on.restored()) return no(p.tap, "store_restored");
      const norm = (s: string): string => s.normalize("NFC").replace(/\s+/g, " ").trim();
      const nextRev = on.revision;
      const mkRow = (r: Partial<BoardRow> & Pick<BoardRow, "part" | "student" | "key">): BoardRow => ({ about: "", label: "", state: "", kind: "", day: "", n: 0, text: "", early: 0, copied: 0, was: "", ...r, revision: nextRev() });
      const rest = on.rest();
      const put: BoardRow[] = [], gone: BoardRow[] = [];
      const revisions: Record<string, string> = {};

      if (p.do === "begin_book") {
        if (!students.has(p.student)) return no(p.tap, "student_missing");
        const editionKey = p.edition ?? ownKey(p.tap);
        if (p.own) {
          editions.set(editionKey, { edition: editionKey, title: p.own.title, label: p.own.title, course_key: "" });
        } else if (!editions.has(editionKey)) {
          return no(p.tap, "edition_missing");
        }
        const ed = editions.get(editionKey)!;
        const sbKey = studentBookKey(p.student, editionKey);
        const rev = nextRev();
        given.set(sbKey, { key: sbKey, revision: rev, student: p.student, edition: editionKey, title: ed.title, label: ed.label, course_key: ed.course_key, role: p.role, state: "in_use", from_on: p.on, until_on: "", at_unit: p.own ? editionKey : "", sections: p.own ? 1 : (from.books[editionKey] ?? []).filter((u) => u.level === "section").length, done: 0 });
        put.push({ ...mkRow({ part: "book", student: p.student, key: sbKey, about: editionKey, label: ed.label, state: "in_use", kind: p.role, day: p.on, n: -1, text: p.own ? editionKey : "" }), revision: rev });
        revisions[`student_book:${sbKey}`] = rev;
      } else if (p.do === "take_in") {
        if (p.student !== undefined) {
          const stu = students.get(p.student);
          if (!stu) return no(p.tap, "student_missing");
          if (stu.student_id !== "" || [...students.values()].some((s) => s.student_id === p.lms && s.key !== stu.key)) return no(p.tap, "student_known_already");
          const rev = nextRev();
          stu.student_id = p.lms!; stu.revision = rev;
          put.push({ ...mkRow({ part: "pupil", student: stu.key, key: stu.key, label: stu.name, state: stu.status }), revision: rev });
          revisions[`student:${stu.key}`] = rev;
        } else {
          const part = p.part!;
          if (part !== 1 && part !== 2) return no(p.tap, "part_unknown");
          if (p.lms !== undefined && [...students.values()].some((s) => s.student_id === p.lms)) return no(p.tap, "student_known_already");
          if (!p.another && [...students.values()].some((s) => norm(s.name) === norm(p.name!))) return no(p.tap, "student_known_already");
          const key = pupilKeyOf(p.tap), rev = nextRev(), status = p.from_on! > from.day ? "onboarding" : "active";
          students.set(key, { key, revision: rev, name: p.name!, slug: key, student_id: p.lms ?? "", status });
          on.sits(key, part);
          const enrKey = enrollmentKey(key, "t-1", p.from_on!), enrRev = nextRev();
          const weekdays = p.weekdays!.join(" ");
          classes.set(enrKey, { key: enrKey, revision: enrRev, student: key, teacher: "t-1", class_label: p.class_label!, part, weekdays, from_on: p.from_on!, until_on: "" });
          put.push({ ...mkRow({ part: "pupil", student: key, key, label: p.name!, state: status }), revision: rev });
          put.push({ ...mkRow({ part: "class", student: key, key: enrKey, about: "t-1", label: p.class_label!, state: p.from_on! > from.day ? "to_come" : "here", day: p.from_on!, n: part, text: weekdays }), revision: enrRev });
          revisions[`student:${key}`] = rev;
          revisions[`enrollment:${enrKey}`] = enrRev;
        }
      } else if (p.do === "join_class") {
        if (p.part !== 1 && p.part !== 2) return no(p.tap, "part_unknown");
        const stu = students.get(p.student);
        if (!stu) return no(p.tap, "student_missing");
        if (p.ends) {
          const old = classes.get(p.ends);
          if (old) {
            old.until_on = new Date(Date.parse(p.from_on) - 86_400_000).toISOString().slice(0, 10);
            old.revision = nextRev();
            const oldRow = rest.find((r) => r.part === "class" && r.key === old.key);
            if (oldRow) gone.push(oldRow);
            revisions[`enrollment:${old.key}`] = old.revision;
          }
        }
        const enrKey = enrollmentKey(p.student, "t-1", p.from_on), rev = nextRev(), weekdays = p.weekdays.join(" ");
        classes.set(enrKey, { key: enrKey, revision: rev, student: p.student, teacher: "t-1", class_label: p.class_label, part: p.part, weekdays, from_on: p.from_on, until_on: "" });
        put.push({ ...mkRow({ part: "class", student: p.student, key: enrKey, about: "t-1", label: p.class_label, state: p.from_on > from.day ? "to_come" : "here", day: p.from_on, n: p.part, text: weekdays }), revision: rev });
        revisions[`enrollment:${enrKey}`] = rev;
      } else if (p.do === "set_exception") {
        if (p.replaces) {
          const old = rest.find((r) => r.part === "exception" && r.key === p.replaces);
          if (old) gone.push(old);
          revisions[`standard_exception:${p.replaces}`] = nextRev();
        }
        const key = exceptionKey(p.tap), rev = nextRev();
        put.push({ ...mkRow({ part: "exception", student: p.student, key, about: p.until_book ?? "", label: p.text, kind: p.about }), revision: rev });
        revisions[`standard_exception:${key}`] = rev;
      } else if (p.do === "end_exception") {
        const old = rest.find((r) => r.part === "exception" && r.key === p.exception);
        if (!old) return no(p.tap, "exception_missing");
        gone.push(old);
        const rev = nextRev();
        revisions[`standard_exception:${p.exception}`] = rev;
      }
      on.rows(put, gone);
      return { is: "kept", tap: p.tap, again: false, seq: on.seq(), revisions };
    },
  };
}

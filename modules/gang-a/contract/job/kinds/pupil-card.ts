/**
 * What a pupil's class stands on: pupil, class, books and exceptions (R86 as shown on the card, R87, Q87 of jobs.md).
 * Works both on a pupil's plate and on the class bench (`student: ""`), and for pupils without an LMS number yet.
 * No external effects: every press (`begin_book`, `take_in`, `join_class`, `end_class`, `set_exception`, `end_exception`) goes to our store.
 */
import { z } from "zod";
import { BOOKS, PUPILS, TODAY } from "../../invented/class.ts";
import { enrollmentKey, studentBookKey } from "../../keys.ts";
import { EXCEPTION_KINDS, WEEKDAYS } from "../../vocabulary.ts";
import { job, type Fixture } from "../kind.ts";
import { failed, objectOf, show, text } from "../parts.ts";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const digits = z.string().regex(/^[0-9]{1,32}$/);
const weekday = z.enum(WEEKDAYS);
const exceptionKind = z.enum(EXCEPTION_KINDS);
const strOrNum = z.union([z.string(), z.number()]).transform(String);

const input = z.object({
  /** Empty string when opened from the class bench (no specific pupil selected). */
  student: z.string().default(""),
  day,
  /** Set when opened automatically after "The book is finished" (R70). */
  finished_book: z.string().optional(),
});

const studentRow = z.object({
  key: z.string(),
  revision: z.string(),
  name: z.string().default(""),
  slug: z.string().default(""),
  student_id: z.string().default(""),
  status: z.string().default("active"),
});
const enrollmentRow = z.object({
  key: z.string(),
  revision: z.string(),
  teacher: z.string().default(""),
  class_label: z.string(),
  part: z.number().int(),
  weekdays: z.string().default(""),
  from_on: z.string(),
  until_on: z.string().default(""),
});
const bookRow = z.object({
  key: z.string(),
  revision: z.string(),
  edition: z.string(),
  title: z.string().default(""),
  label: z.string().default(""),
  course_key: z.string().default(""),
  role: z.string().default("main"),
  state: z.string().default("in_use"),
  from_on: z.string().default(""),
  until_on: z.string().default(""),
  at_unit: z.string().default(""),
  sections: z.number().int().default(0),
  done: z.number().int().default(0),
});
const editionRow = z.object({
  edition: z.string(),
  title: z.string().default(""),
  label: z.string().default(""),
  course_key: z.string(),
});
const boardLite = z.array(z.looseObject({
  part: z.string(),
  key: z.string(),
  revision: z.string(),
  about: z.string().default(""),
  label: z.string().default(""),
  state: z.string().default(""),
  kind: z.string().default(""),
  day: z.string().default(""),
  n: z.number().int().default(0),
  text: z.string().default(""),
  copied: z.number().int().default(0),
}));
const rosterAnswer = z.looseObject({
  students: z.array(z.looseObject({
    user_name: z.string(),
    user_key: strOrNum,
  })).default([]),
  todayClass: z.array(z.looseObject({
    student_name: z.string().default(""),
    group_name: z.string().default(""),
    student_pri_no: strOrNum.nullish(),
    course_group: strOrNum.nullish(),
  })).optional(),
});
const lmsStudentAnswer = z.looseObject({
  student: z.looseObject({
    studentKey: strOrNum.optional(),
    studentName: z.string().nullish(),
    onRoster: z.boolean().optional(),
  }).optional(),
  courses: z.array(z.looseObject({
    course_key: strOrNum,
    course_name: z.string().default(""),
    book_no: strOrNum.nullish(),
    grade_no: strOrNum.nullish(),
    course_status: strOrNum.nullish(),
  })).default([]),
});

const facts = z.object({
  students: z.array(studentRow).default([]),
  student: objectOf({
    name: z.string().optional(),
    slug: z.string().optional(),
    student_id: z.string().optional(),
    status: z.string().optional(),
  }).optional(),
  enrollments: z.array(enrollmentRow).default([]),
  books: z.array(bookRow).default([]),
  board: boardLite.default([]),
  editions: z.array(editionRow).default([]),
  roster: z.union([rosterAnswer, failed]).nullable().optional(),
  lms_student: z.union([lmsStudentAnswer, failed]).nullable().optional(),
  candidate_student: z.union([lmsStudentAnswer, failed]).nullable().optional(),
});

const edits = z.object({
  /** Action mode for direct draft validation / `conform` fixtures. */
  mode: z.enum(["begin_book", "own_book", "take_in", "join_class", "end_class", "set_exception", "end_exception"]).optional(),
  // Book fields
  course_key: z.string().optional(),
  edition: z.string().optional(),
  book_no: z.string().optional(),
  book_title: z.string().optional(),
  book_page: z.string().optional(),
  book_role: z.string().optional(),
  book_on: z.string().optional(),
  // Own book form toggle
  own_book_open: z.boolean().optional(),
  // Take in / class fields
  candidate_lms: z.string().optional(),
  candidate_student: z.string().optional(),
  another: z.boolean().optional(),
  pupil_name: z.string().optional(),
  class_label: z.string().optional(),
  part: z.union([z.number().int(), z.string()]).optional(),
  weekdays: z.array(weekday).optional(),
  from_on: z.string().optional(),
  until_on: z.string().optional(),
  enrollment: z.string().optional(),
  ends_enrollment: z.string().optional(),
  // Candidate LMS key to fetch courses for "The same pupil?"
  inspect_lms: z.string().optional(),
  // Exception fields
  exception_kind: exceptionKind.optional(),
  exception_text: z.string().optional(),
  exception_key: z.string().optional(),
  replaces_exception: z.string().optional(),
  until_book: z.string().optional(),
  // UI form open markers (kept in edits so closing/reopening drawer restores state)
  take_in_open: z.boolean().optional(),
  leave_open: z.string().optional(),
  join_open: z.boolean().optional(),
});

export type Input = z.infer<typeof input>;
export type Facts = z.infer<typeof facts>;
export type Edits = z.infer<typeof edits>;
export type Weekday = (typeof WEEKDAYS)[number];
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];

export interface StudentInfo {
  key: string;
  revision: string;
  name: string;
  lms: string;
  status: string;
  waits_for_list: boolean;
}
export interface EnrollmentInfo {
  key: string;
  revision: string;
  class_label: string;
  part: number;
  weekdays: Weekday[];
  from_on: string;
  until_on: string;
  active: boolean;
  future: boolean;
}
export interface BookInfo {
  key: string;
  revision: string;
  edition: string;
  title: string;
  label: string;
  course_key: string;
  role: string;
  state: string;
  from_on: string;
  until_on: string;
  sections: number;
  done: number;
  sections_known: boolean;
}
export interface NewCourseInfo {
  course_key: string;
  title: string;
  /** Matched `book_edition` key in our store, or null if not yet registered (NEVER filled with `course_key`). */
  edition: string | null;
  edition_label: string | null;
  book_no: string | null;
}
export interface ExceptionInfo {
  key: string;
  revision: string;
  /** Exception kind read from `board.kind` (never `board.about`). */
  about: ExceptionKind;
  text: string;
  /** Bound `student_book` key read from `board.about` (never `board.kind`). */
  until_book: string;
  until_book_title: string;
  /** True when the book this exception is bound to has finished. */
  book_ended: boolean;
}
export interface RosterCandidate {
  lms: string;
  name: string;
  class_names: string[];
  courses: string[];
}
export interface SamePupilMatch {
  student_key: string;
  student_name: string;
  student_revision: string;
  lms: string;
  name: string;
  class_names: string[];
  courses: string[];
  /** True when more than one LMS candidate shares the same normalized name. */
  shared_name: boolean;
}

export interface Content {
  has_pupil: boolean;
  student: StudentInfo | null;
  enrollments: EnrollmentInfo[];
  books: BookInfo[];
  new_courses: NewCourseInfo[];
  exceptions: ExceptionInfo[];
  roster_candidates: RosterCandidate[];
  same_pupil_matches: SamePupilMatch[];
  active_main_book: string | null;
  opened_after_finish: boolean;
  finished_book: string | null;
  roster_error: string | null;
  student_lms_error: string | null;
  inspect_lms: string | null;
  candidate_courses: string[];
  /** All local pupils (only count & minimal info for duplicate checking). */
  known_students: { key: string; name: string; lms: string; revision: string }[];
  today: string;
}

/** Normalize names for surfacing "The same pupil?" (matches `from-press.ts` `plain`). */
export const normalizeName = (s: string): string => s.normalize("NFC").replace(/\s+/g, " ").trim();

const parseWeekdays = (raw: string): Weekday[] =>
  raw.split(/\s+/).filter((w): w is Weekday => (WEEKDAYS as readonly string[]).includes(w));

function studentLmsOf(studentObj: unknown): string {
  if (typeof studentObj !== "object" || studentObj === null) return "";
  const props = (studentObj as { props?: Record<string, unknown> }).props;
  const id = props?.["student_id"];
  return typeof id === "string" && /^\d{1,32}$/.test(id) ? id : "";
}

function courseKeysOf(lmsStudent: unknown): string[] {
  const parsed = lmsStudentAnswer.safeParse(lmsStudent);
  if (!parsed.success) return [];
  return [...new Set(parsed.data.courses.map((c) => c.course_key).filter(Boolean))];
}

function extractRefused(val: unknown): string | null {
  const f = failed.safeParse(val);
  return f.success ? f.data.refused : null;
}

function parsePartNumber(raw: number | string | undefined): number {
  if (typeof raw === "number") return raw;
  if (typeof raw === "string" && raw.trim() !== "") return Number(raw);
  return 1;
}

function deriveStops(i: Input, f: Facts, e: Edits, c: Content): string[] {
  const mode = e.mode;
  if (i.student !== "" && !f.student) return ["pupil_missing"];
  if (mode === "take_in") {
    if (e.candidate_student) {
      const target = c.known_students.find((s) => s.key === e.candidate_student);
      if (!target) return ["pupil_missing"];
      if (!e.candidate_lms || !/^\d{1,32}$/.test(e.candidate_lms)) return ["number_missing"];
      if (target.lms !== "" || c.known_students.some((s) => s.lms === e.candidate_lms && s.key !== target.key)) {
        return ["student_known_already"];
      }
      return [];
    }
    const name = normalizeName(e.pupil_name ?? "");
    const partNum = parsePartNumber(e.part);
    if (partNum !== 1 && partNum !== 2) return ["part_unknown"];
    if (!name) return ["text_empty"];
    if (e.candidate_lms && c.known_students.some((s) => s.lms === e.candidate_lms)) return ["student_known_already"];
    if (!e.another && c.known_students.some((s) => normalizeName(s.name) === name)) return ["student_known_already"];
    return [];
  }
  if (mode === "begin_book") {
    const ed = e.edition ?? "";
    if (!ed) return ["edition_missing"];
    if (c.new_courses.some((nc) => nc.course_key === ed && nc.edition === null)) return ["edition_missing"];
    return [];
  }
  if (mode === "own_book") {
    const title = (e.book_title ?? "").trim();
    const page = Number(e.book_page ?? "0");
    if (!title) return ["text_empty"];
    if (!Number.isInteger(page) || page < 1) return ["counts_wrong"];
    return [];
  }
  if (mode === "join_class") {
    const partNum = parsePartNumber(e.part);
    if (partNum !== 1 && partNum !== 2) return ["part_unknown"];
    return [];
  }
  return [];
}

// ---- Fixtures (using invented class data only) --------------------------------------------------------------
const VEGA = PUPILS.vega.key;
const DENEB = PUPILS.deneb.key;
const vegaStudent = { key: VEGA, revision: "r-vega", props: { name: PUPILS.vega.name, slug: VEGA, student_id: PUPILS.vega.lms, status: "active" } };
const vegaEnrollment = { key: enrollmentKey(VEGA, "t-1", PUPILS.vega.from), revision: "r-enr-vega", teacher: "t-1", class_label: "Part 1", part: 1, weekdays: "mon wed", from_on: PUPILS.vega.from, until_on: "" };
const denebStudent = { key: DENEB, revision: "r-deneb", props: { name: PUPILS.deneb.name, slug: DENEB, student_id: PUPILS.deneb.lms, status: "active" } };
const denebEnrollment = { key: enrollmentKey(DENEB, "t-1", PUPILS.deneb.from), revision: "r-enr-deneb", teacher: "t-1", class_label: "Part 2", part: 2, weekdays: "mon wed", from_on: PUPILS.deneb.from, until_on: "" };

const baseFacts: Facts = {
  students: [
    { key: VEGA, revision: "r-vega", name: PUPILS.vega.name, slug: VEGA, student_id: PUPILS.vega.lms, status: "active" },
    { key: DENEB, revision: "r-deneb", name: PUPILS.deneb.name, slug: DENEB, student_id: PUPILS.deneb.lms, status: "active" },
  ],
  student: vegaStudent,
  enrollments: [vegaEnrollment],
  books: [
    { key: studentBookKey(VEGA, "ZZ01"), revision: "r-b1", edition: "ZZ01", title: BOOKS[0].title, label: BOOKS[0].title, course_key: BOOKS[0].course, role: "main", state: "in_use", from_on: PUPILS.vega.from, until_on: "", at_unit: "ZZ01|12", sections: 6, done: 2 },
  ],
  board: [],
  editions: [
    { edition: "ZZ01", title: BOOKS[0].title, label: BOOKS[0].title, course_key: BOOKS[0].course },
    { edition: "ZZ02", title: BOOKS[1].title, label: BOOKS[1].title, course_key: BOOKS[1].course },
  ],
  roster: { students: [{ user_name: "Comet 코멧", user_key: "900000000088" }], todayClass: [{ student_name: "Comet 코멧", group_name: "Part 1", student_pri_no: "900000000088" }] },
  lms_student: {
    student: { studentKey: PUPILS.vega.lms, studentName: PUPILS.vega.name, onRoster: true },
    courses: [
      { course_key: BOOKS[0].course, course_name: BOOKS[0].title, book_no: BOOKS[0].no },
      { course_key: BOOKS[1].course, course_name: BOOKS[1].title, book_no: BOOKS[1].no },
    ],
  },
};

const okFixture: Fixture<Input, Facts, Edits> = {
  input: { student: VEGA, day: TODAY },
  facts: baseFacts,
  edits: { mode: "begin_book", edition: "ZZ02", book_no: BOOKS[1].no, book_role: "review", book_on: TODAY },
  stops: [],
  ends: "kept",
};

export default job<Input, Facts, Edits, Content>({
  id: "pupil_card",
  input,
  facts,
  edits,
  reads: (i, _dir, e) => [
    { name: "students", from: "store", fn: "sql_students", args: {} },
    { name: "roster", from: "op", call: { op: "read.roster", input: {} } },
    ...(i.student !== ""
      ? [
          { name: "student", from: "object" as const, type: "student", key: i.student },
          { name: "enrollments", from: "store" as const, fn: "sql_enrollments", args: { student: i.student } },
          { name: "books", from: "store" as const, fn: "sql_pupil_books", args: { student: i.student } },
          { name: "board", from: "store" as const, fn: "sql_board", args: { students: [i.student], today: i.day, recent: i.day } },
          {
            name: "lms_student",
            from: "op" as const,
            call: (f: Readonly<Record<string, unknown>>) => {
              const id = studentLmsOf(f["student"]);
              return id ? { op: "read.student" as const, input: { student: id } } : null;
            },
          },
          {
            name: "editions",
            from: "store" as const,
            fn: "sql_editions_by_course",
            args: (f: Readonly<Record<string, unknown>>) => ({ courses: courseKeysOf(f["lms_student"]) }),
          },
        ]
      : []),
    ...(e.inspect_lms && /^\d{1,32}$/.test(e.inspect_lms)
      ? [{ name: "candidate_student", from: "op" as const, call: { op: "read.student" as const, input: { student: e.inspect_lms } } }]
      : []),
  ],
  derive: (i, f, e) => {
    const knownStudents = (f.students ?? []).map((s) => ({
      key: s.key,
      name: s.name || s.slug,
      lms: s.student_id,
      revision: s.revision,
    }));
    const linkedLmsSet = new Set(knownStudents.map((s) => s.lms).filter(Boolean));

    const stuProps = f.student?.props;
    const student: StudentInfo | null = i.student !== "" && f.student
      ? {
          key: f.student.key,
          revision: f.student.revision,
          name: stuProps?.name || stuProps?.slug || "",
          lms: stuProps?.student_id ?? "",
          status: stuProps?.status ?? "active",
          waits_for_list: !stuProps?.student_id,
        }
      : null;

    const enrollments: EnrollmentInfo[] = (f.enrollments ?? []).map((enr) => {
      const future = enr.from_on > i.day;
      const active = enr.until_on === "" || enr.until_on >= i.day;
      return {
        key: enr.key,
        revision: enr.revision,
        class_label: enr.class_label,
        part: enr.part,
        weekdays: parseWeekdays(enr.weekdays),
        from_on: enr.from_on,
        until_on: enr.until_on,
        active,
        future,
      };
    });

    const books: BookInfo[] = (f.books ?? []).map((b) => ({
      key: b.key,
      revision: b.revision,
      edition: b.edition,
      title: b.title || b.label,
      label: b.label || b.title,
      course_key: b.course_key,
      role: b.role,
      state: b.state,
      from_on: b.from_on,
      until_on: b.until_on,
      sections: b.sections,
      done: b.done,
      sections_known: b.sections > 0,
    }));

    const activeMainBook =
      books.find((b) => b.state === "in_use" && b.role === "main")?.key ??
      books.find((b) => b.state === "in_use")?.key ??
      null;
    const finishedKeys = new Set(books.filter((b) => b.state === "finished").map((b) => b.key));
    if (i.finished_book) finishedKeys.add(i.finished_book);
    const openedAfterFinish = Boolean(i.finished_book) || (books.some((b) => b.state === "finished") && !books.some((b) => b.state === "in_use" && b.role === "main"));

    // Resolve LMS courses against local `sql_editions_by_course` (NEVER confuse course_key with edition key).
    const studentLmsError = extractRefused(f.lms_student);
    const lmsStudentParsed = f.lms_student && !studentLmsError ? lmsStudentAnswer.safeParse(f.lms_student) : null;
    const editionByCourse = new Map((f.editions ?? []).map((ed) => [ed.course_key, ed]));
    const ownedCourses = new Set(books.map((b) => b.course_key).filter(Boolean));
    const ownedEditions = new Set(books.map((b) => b.edition));

    const newCourses: NewCourseInfo[] = (lmsStudentParsed?.success ? lmsStudentParsed.data.courses : [])
      .filter((c) => {
        if (ownedCourses.has(c.course_key)) return false;
        const ed = editionByCourse.get(c.course_key);
        if (ed && ownedEditions.has(ed.edition)) return false;
        return true;
      })
      .map((c) => {
        const ed = editionByCourse.get(c.course_key);
        return {
          course_key: c.course_key,
          title: ed?.title || c.course_name || ed?.label || "",
          edition: ed ? ed.edition : null,
          edition_label: ed ? ed.label || ed.title : null,
          book_no: c.book_no ?? null,
        };
      });

    // Exceptions from `sql_board`: `r.kind` is the exception kind, `r.about` is `until_book` key!
    const bookTitleByKey = new Map(books.map((b) => [b.key, b.title || b.label]));
    const exceptions: ExceptionInfo[] = (f.board ?? [])
      .filter((r) => r.part === "exception" && (EXCEPTION_KINDS as readonly string[]).includes(r.kind))
      .map((r) => ({
        key: r.key,
        revision: r.revision,
        about: r.kind as ExceptionKind,
        text: r.label,
        until_book: r.about,
        until_book_title: bookTitleByKey.get(r.about) ?? "",
        book_ended: r.about !== "" && finishedKeys.has(r.about),
      }));

    // Candidate student courses (when inspecting a specific LMS pupil for "The same pupil?").
    const candErr = extractRefused(f.candidate_student);
    const candParsed = f.candidate_student && !candErr ? lmsStudentAnswer.safeParse(f.candidate_student) : null;
    const candidateCourses = candParsed?.success ? candParsed.data.courses.map((c) => c.course_name).filter(Boolean) : [];
    const inspectLms = e.inspect_lms && /^\d{1,32}$/.test(e.inspect_lms) ? e.inspect_lms : null;

    // Unmatched LMS roster candidates.
    const rosterError = extractRefused(f.roster);
    const rosterParsed = f.roster && !rosterError ? rosterAnswer.safeParse(f.roster) : null;
    const classNamesByLms = new Map<string, string[]>();
    if (rosterParsed?.success) {
      for (const tc of rosterParsed.data.todayClass ?? []) {
        const key = tc.student_pri_no ?? "";
        if (!key || !tc.group_name) continue;
        const list = classNamesByLms.get(key) ?? [];
        if (!list.includes(tc.group_name)) list.push(tc.group_name);
        classNamesByLms.set(key, list);
      }
    }
    const rosterCandidates: RosterCandidate[] = (rosterParsed?.success ? rosterParsed.data.students : [])
      .filter((rs) => !linkedLmsSet.has(rs.user_key))
      .map((rs) => ({
        lms: rs.user_key,
        name: rs.user_name,
        class_names: classNamesByLms.get(rs.user_key) ?? [],
        courses: inspectLms === rs.user_key ? candidateCourses : [],
      }));

    // Count duplicate normalized names among roster candidates (Korean names may be equal!).
    const rosterNameCount = new Map<string, number>();
    for (const rc of rosterCandidates) {
      const n = normalizeName(rc.name);
      rosterNameCount.set(n, (rosterNameCount.get(n) ?? 0) + 1);
    }

    // "The same pupil?" matches: NEVER auto-linked even for a single exact match!
    const targetsForMatch = student
      ? (student.waits_for_list ? [student] : [])
      : knownStudents.filter((s) => !s.lms);
    const samePupilMatches: SamePupilMatch[] = targetsForMatch.flatMap((local) => {
      const norm = normalizeName(local.name);
      if (!norm) return [];
      return rosterCandidates
        .filter((rc) => normalizeName(rc.name) === norm)
        .map((rc) => ({
          student_key: local.key,
          student_name: local.name,
          student_revision: local.revision,
          lms: rc.lms,
          name: rc.name,
          class_names: rc.class_names,
          courses: rc.courses,
          shared_name: (rosterNameCount.get(norm) ?? 0) > 1,
        }));
    });

    const content: Content = {
      has_pupil: student !== null,
      student,
      enrollments,
      books,
      new_courses: newCourses,
      exceptions,
      roster_candidates: rosterCandidates,
      same_pupil_matches: samePupilMatches,
      active_main_book: activeMainBook,
      opened_after_finish: openedAfterFinish,
      finished_book: i.finished_book ?? null,
      roster_error: rosterError,
      student_lms_error: studentLmsError,
      inspect_lms: inspectLms,
      candidate_courses: candidateCourses,
      known_students: knownStudents,
      today: i.day,
    };

    const stops = deriveStops(i, f, e, content);
    return {
      subject: student ? student.key : "class",
      ...(student ? { student: student.key } : {}),
      thing: "",
      day: i.day,
      recipient: "",
      content,
      base: "",
      stops,
      decisions: [],
      sittings: [],
    };
  },
  effects: [],
  view: (d, size) => {
    const c = d.content;
    const blocks = [];
    if (c.student) {
      blocks.push(text("pupil_card", c.student.name));
      if (c.student.waits_for_list) blocks.push(text("waiting", ""));
    }
    if (c.enrollments.length > 0) {
      blocks.push({
        is: "list" as const,
        word: "pc_class",
        lines: c.enrollments.map((enr) => ({ text: `${enr.class_label} (${enr.part})` })),
      });
    }
    if (c.books.length > 0) {
      blocks.push({
        is: "list" as const,
        word: "pc_books",
        lines: c.books.map((b) => ({ text: b.title })),
      });
    }
    if (c.new_courses.length > 0) {
      blocks.push({
        is: "list" as const,
        word: "pc_new_books",
        lines: c.new_courses.map((nc) => ({ text: nc.title })),
      });
    }
    if (c.exceptions.length > 0) {
      blocks.push({
        is: "list" as const,
        word: "pc_exceptions",
        lines: c.exceptions.map((ex) => ({ text: ex.text })),
      });
    }
    if (c.same_pupil_matches.length > 0) {
      blocks.push({
        is: "list" as const,
        word: "same_pupil",
        lines: c.same_pupil_matches.map((m) => ({ text: m.name, mark: "warn" as const })),
      });
    }
    if (c.roster_candidates.length > 0) {
      blocks.push({
        is: "list" as const,
        word: "pc_roster",
        lines: c.roster_candidates.map((r) => ({ text: r.name })),
      });
    }
    if (blocks.length === 0) blocks.push(text("pupil_card", ""));
    // All presses live on the card itself, never a blind main foot button.
    return show(size, "pupil_card", blocks, []);
  },
  press: (i, d, f) => {
    const c = d.content;
    // Choose the press matching the fixture's intended action (`conform` runs `fromPress` on it).
    if (i.student === "" || (!c.student && f.enrollments.length === 0)) {
      const name = normalizeName(PUPILS.vega.name);
      return {
        do: "take_in",
        name,
        class_label: "Part 1",
        part: 1,
        weekdays: ["mon"],
        from_on: i.day,
        sees: [],
      };
    }
    if (c.enrollments.length > 0 && d.subject === DENEB) {
      const enr = c.enrollments[0]!;
      return {
        do: "end_class",
        enrollment: enr.key,
        until_on: i.day,
        sees: [`enrollment:${enr.key}`],
      };
    }
    const nextCourse = c.new_courses.find((nc) => nc.edition !== null);
    return {
      do: "begin_book",
      student: i.student,
      edition: nextCourse?.edition ?? "ZZ02",
      ...(nextCourse?.book_no ? { book_no: nextCourse.book_no } : {}),
      role: "review",
      on: i.day,
      // A book whose start was taken back lies in the store still, and beginning it again writes over it.
      sees: c.new_courses.flatMap((nc) => (nc.edition === null ? [] : [`student_book:${studentBookKey(i.student, nc.edition)}`])),
    };
  },
  fixtures: {
    ok: okFixture,
    refused: {
      input: { student: "", day: TODAY },
      facts: { ...baseFacts, student: null, enrollments: [], books: [], lms_student: null, editions: [] },
      edits: { mode: "take_in", pupil_name: PUPILS.vega.name, class_label: "Part 1", part: 1, weekdays: ["mon"], from_on: TODAY },
      stops: ["student_known_already"],
      ends: "stopped",
    },
    drift: {
      input: { student: DENEB, day: TODAY },
      facts: { ...baseFacts, student: denebStudent, enrollments: [denebEnrollment], books: [], lms_student: null },
      edits: { mode: "end_class", enrollment: denebEnrollment.key, until_on: TODAY },
      stops: [],
      ends: "question",
    },
    unverified: { ...okFixture, ends: "not_kept" },
  },
});

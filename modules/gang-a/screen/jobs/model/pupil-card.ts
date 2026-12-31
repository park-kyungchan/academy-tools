/**
 * Pure model and actions for `pupil_card` (R86 as shown on the card, R87, Q87 of jobs.md).
 * Holds everything that is not drawing: `model(job)` returns one plain typed object that `screen/jobs/pupil-card.ts` draws directly.
 */
import type {
  Content,
  ExceptionKind,
  Weekday,
} from "../../../contract/job/kinds/pupil-card.ts";
import { EXCEPTION_KINDS, WEEKDAYS } from "../../../contract/vocabulary.ts";
import type { OpenJob } from "../../job.ts";
import { readingOf } from "../../reading.ts";
import { knows } from "../../words.ts";

export interface KeyModel {
  press: string;
  word: string;
  active?: boolean;
  off?: string;
  offWord?: string;
  plain?: boolean;
  go: () => void;
}
export interface ResultsModel {
  hasTime: boolean;
  /** Why they could not be read; "" when nothing is wrong. */
  reason: string;
  read: () => void;
}
export interface NewBookModel {
  courseKey: string;
  title: string;
  edition: string | null;
  hasEdition: boolean;
  label: string;
  hint: string;
  beginPress: string;
  beginKey: KeyModel;
  /** His press on this book, as far as it has come: never "in use" before the store has it. In its `moment` it can be taken back whole. */
  going: "" | "moment" | "pressed" | "here_only" | "kept";
  /** As what it begins, while it is on its way. */
  goingAs: string;
}
export interface BookCardModel {
  key: string;
  title: string;
  roleText: string;
  stateText: string;
  state: string;
  periodText: string;
  sectionsText: string;
  sectionsKnown: boolean;
  /** "Begun by mistake": while nothing that this page knows of hangs on it. The store knows all of it and refuses with what hangs there. */
  wrongKey: KeyModel | null;
  /** Its role can be changed at any time; the three roles lie under the book, open when he pressed it. */
  openKey: KeyModel | null;
  open: boolean;
  roles: KeyModel[];
  /** How much of it is worked through, 0 to 1; null while nobody knows. */
  worn: number | null;
}
export interface ExceptionKeyModel extends KeyModel {
  kind: ExceptionKind;
  stateText: string;
}
export interface NextBookQuestionModel {
  key: string;
  kind: ExceptionKind;
  title: string;
  prompt: string;
  yesPress: string;
  yesKey: KeyModel;
  noPress: string;
  noKey: KeyModel;
}
export interface EnrollmentModel {
  key: string;
  classLabel: string;
  partText: string;
  weekdaysText: string;
  periodText: string;
  futureText: string;
  active: boolean;
  future: boolean;
  leaveOpen: boolean;
  untilOn: string;
  part: number;
  weekdays: Weekday[];
  untilText: string;
  /** Opens the last day; nothing is sent by it. */
  leavePress: string;
  leaveKey: KeyModel;
  /** Says the day in its own word and ends the class. */
  leaveNowKey: KeyModel;
  stayKey: KeyModel;
  /** His leaving waits in its six seconds: the key that takes it back stands where he pressed. */
  takeBackKey: KeyModel | null;
  /** "Stays in class" for one with a last day: the first day, part and days stay as they were. */
  staysKey: KeyModel | null;
}
/** The name that he types stands on the list of the LMS: this one, or another of the same name? */
export interface TwinQuestionModel { text: string; keys: { name: string; below: string[]; key: KeyModel }[]; otherKey: KeyModel }
/** He said "a different pupil": the question is closed, on this page only, and nothing was sent. Taking that one in is a press of its own. */
export interface ClosedQuestionModel { lms: string; text: string; takeInKey: KeyModel; againKey: KeyModel }
export interface SamePupilPromptModel {
  studentKey: string;
  studentName: string;
  lms: string;
  candidateName: string;
  title: string;
  warning: string;
  sharedNameNote: string;
  /** The end of his number on the LMS: the one thing that tells two of the same name apart. */
  number: string;
  /** What he has to hold side by side, line by line. A line that the LMS says nothing in cannot agree. */
  lines: SamePupilLine[];
  /** The two sheets lie side by side: what the LMS says of him was asked for. */
  laid: boolean;
  loadCoursesKey: KeyModel | null;
  yesPress: string;
  yesKey: KeyModel;
  noPress: string;
  noKey: KeyModel;
  takeBackKey: KeyModel | null;
}
/** `keys` only where both sides say something: with nothing to compare he is not asked, and it counts neither as a fit nor against it.
 * "It is" and "it is not" stand in the order they are drawn. It changes from line to line and from pupil to pupil: he has to read them. */
export interface SamePupilLine { id: "class" | "books"; here: string; there: string; agrees: boolean; differs: boolean; compares: boolean; keys: KeyModel[]; untold: string }
export interface RosterRowModel {
  lms: string;
  name: string;
  classText: string;
  selectPress: string;
  selectKey: KeyModel;
}
export interface OwnBookFormModel {
  open: boolean;
  toggleKey: KeyModel;
  title: string;
  page: string;
  role: string;
  roles: KeyModel[];
  error: string;
  submitKey: KeyModel;
  takeBackKey: KeyModel | null;
}
export interface JoinClassFormModel {
  open: boolean;
  toggleKey: KeyModel;
  classLabel: string;
  part: number;
  parts: KeyModel[];
  weekdays: Weekday[];
  dayKeys: KeyModel[];
  fromOn: string;
  error: string;
  submitKey: KeyModel;
}
export interface TakeInFormModel {
  open: boolean;
  openByNameKey: KeyModel;
  cancelKey: KeyModel | null;
  fromRoster: boolean;
  another: boolean;
  lms: string;
  name: string;
  classLabel: string;
  /** Whether he has to pick the days: some part does not tell them. */
  daysOpen: boolean;
  weekdays: Weekday[];
  dayKeys: KeyModel[];
  fromOn: string;
  fromText: string;
  /** What is missing before any of the two hooks takes him, but for the days. */
  error: string;
  hooks: HookModel[];
  /** Open: the name that he typed is on the list, and he has not said yet whether it is that one. */
  twinQuestion: TwinQuestionModel | null;
}
/** The place of a new pupil at the end of the rail of a lesson part. The days stand on it only when all pupils of that part share them, or when he picked them. */
export interface HookModel { part: 1 | 2; names: string[]; /** Those that all of them share; none when they differ. */ shared: Weekday[]; days: Weekday[]; label: string; key: KeyModel }
export interface RefusalModel {
  code: string;
  text: string;
  hint: string;
  actions: KeyModel[];
}
export interface PupilCardModel {
  ready: boolean;
  hasPupil: boolean;
  openedAfterFinish: boolean;
  afterFinishText: string;
  justKeptText: string;
  lmsStatus: { rosterError: string; studentError: string; retryKey: KeyModel | null };
  results: ResultsModel;
  pupil: {
    key: string;
    name: string;
    statusText: string;
    waitsForList: boolean;
    waitsText: string;
    linkedText: string;
  } | null;
  newBooks: NewBookModel[];
  newBooksHeading: string;
  noNewBooksText: string;
  ownBookForm: OwnBookFormModel;
  books: BookCardModel[];
  booksHeading: string;
  noBooksText: string;
  exceptions: {
    heading: string;
    keys: ExceptionKeyModel[];
    nextBookQuestions: NextBookQuestionModel[];
  };
  enrollments: EnrollmentModel[];
  classHeading: string;
  noEnrollmentsText: string;
  joinClassForm: JoinClassFormModel;
  samePupilPrompts: SamePupilPromptModel[];
  closedQuestions: ClosedQuestionModel[];
  /** His last press still rests on this device: the key that takes it back whole. */
  takeBackKey: KeyModel | null;
  roster: RosterRowModel[];
  rosterHeading: string;
  rosterEmptyText: string;
  takeInForm: TakeInFormModel;
  refusal: RefusalModel | null;
  roleKeys: KeyModel[];
  labels: {
    ownTitle: string;
    ownPage: string;
    takeInTitle: string;
    takeInName: string;
    classLabel: string;
    classPart: string;
    classDays: string;
    classFrom: string;
    classUntil: string;
  };
  setText: (field: string, value: string) => void;
}

const BOOK_ROLES = ["main", "review", "extra"] as const;

const isDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s);
const strEdit = (job: OpenJob, key: string, fallback = ""): string =>
  typeof job.edits[key] === "string" ? (job.edits[key] as string) : fallback;
const boolEdit = (job: OpenJob, key: string): boolean => job.edits[key] === true;
/** 0 while he has not said it. */
const numPart = (job: OpenJob): number => {
  const raw = job.edits["part"];
  if (typeof raw === "number") return raw;
  if (typeof raw === "string" && raw.trim() !== "") return Number(raw);
  return 0;
};
const inWeek = (days: readonly Weekday[]): Weekday[] => WEEKDAYS.filter((d) => days.includes(d));
/** The days he picked himself; null while he has picked none. */
const daysEdit = (job: OpenJob): Weekday[] | null => {
  const raw = job.edits["weekdays"];
  if (Array.isArray(raw)) {
    const valid = raw.filter((x): x is Weekday => (WEEKDAYS as readonly string[]).includes(String(x)));
    return inWeek(valid);
  }
  return null;
};
/** What the pupils of a lesson part have in common. Two who come on different days say nothing about a third, so then nothing is known. */
export function commonOf(job: OpenJob, part: number): { names: string[]; days: Weekday[]; label: string } {
  const rows = job.desk.rows().filter((r) => r.part === "class" && r.n === part), one = (of: string[]): string => (new Set(of).size === 1 ? of[0]! : "");
  return {
    names: rows.map((r) => job.desk.nameOf(r.student)).filter(Boolean).sort((a, b) => a.localeCompare(b)),
    days: one(rows.map((r) => inWeek(r.text.split(/\s+/) as Weekday[]).join(" "))).split(" ").filter((d): d is Weekday => (WEEKDAYS as readonly string[]).includes(d)),
    label: one(rows.map((r) => r.label)),
  };
}
/** "월수", "Mon Wed". */
export const daysText = (job: OpenJob, days: readonly Weekday[]): string => inWeek(days).map((d) => job.desk.word(d)).join(job.desk.settings.language === "ko" ? "" : " ");
/** Korean says 월수로, but 월목으로. */
const ro = (days: readonly Weekday[]): string => (["thu", "fri"].includes(inWeek(days).at(-1) ?? "") ? "으로" : "로");
/** "1월 11일", with the year only when it is another one than that of the lesson day. */
export function dayText(job: OpenJob, day: string): string {
  if (!isDate(day)) return day;
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(job.desk.settings.language, { ...(day.slice(0, 4) === job.day.slice(0, 4) ? {} : { year: "numeric" }), month: job.desk.settings.language === "ko" ? "long" : "short", day: "numeric", timeZone: "UTC" });
}
/** By tool, the last press that carried a slip of his, and the slip as it was. */
const SENT = new WeakMap<OpenJob, { tap: string; was: Record<string, unknown> }>();
/** Gives a press and remembers what it took from the slips: they lie there until the store has it, and are gone with it. */
function give(job: OpenJob, press: Record<string, unknown>, carried: readonly string[], about?: string | readonly string[], moment = false): void {
  // Only his last press can be taken back: what rested before it goes out now.
  for (const m of job.momentObjects()) job.desk.outbox.releaseMoment(m.tap);
  const was = Object.fromEntries(carried.filter((k) => Object.hasOwn(job.edits, k)).map((k) => [k, job.edits[k]])), tap = job.give(press, undefined, undefined, carried, about, { moment });
  if (tap && carried.length > 0) SENT.set(job, { tap, was });
}
/** True while the last slip is on its way: not kept yet, or kept and not read anew. Once it is, what he has not changed since goes. */
function onWay(job: OpenJob): boolean {
  const s = SENT.get(job), how = s && job.desk.said.get(s.tap)?.how;
  if (!s || (how !== "waiting" && how !== "asking" && how !== "kept")) return false;
  if (how !== "kept" || !job.ready) return true;
  SENT.delete(job);
  for (const [k, v] of Object.entries(s.was)) if (JSON.stringify(job.edits[k]) === JSON.stringify(v)) delete job.edits[k];
  return false;
}
/** A new pupil begins with nothing of the one before him. */
function fresh(job: OpenJob, edits: Record<string, unknown>): void {
  const { part: _p, weekdays: _w, class_label: _c, from_on: _f, join_open: _j, ...rest } = job.edits;
  job.edits = rest;
  job.typed.delete("pc_more");
  job.set(edits);
}

const safeWord = (job: OpenJob, code: string, fill?: Record<string, string | number>): string =>
  job.desk.word(knows(code) ? code : "not_known", fill);

function roleText(job: OpenJob, role: string): string {
  if (role === "main") return safeWord(job, "pc_book_role_main");
  if (role === "review") return safeWord(job, "pc_book_role_review");
  if (role === "extra") return safeWord(job, "pc_book_role_extra");
  return safeWord(job, "not_known");
}

function statusText(job: OpenJob, status: string): string {
  if (status === "active") return safeWord(job, "pc_status_active");
  if (status === "onboarding") return safeWord(job, "pc_status_onboarding");
  if (status === "paused") return safeWord(job, "pc_status_paused");
  if (status === "left") return safeWord(job, "pc_status_left");
  return safeWord(job, "not_known");
}

function sawFor(job: OpenJob, objects: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const obj of objects) {
    const fromAnswer = job.answer?.saw?.[obj];
    out[obj] = fromAnswer !== undefined ? fromAnswer : job.desk.revisionOf(obj);
  }
  return out;
}

/** What this page knows newest of it, else as the drawing had it: one who has left stands on no board. */
const sawAs = (job: OpenJob, obj: string, drawn: string): Record<string, string> => ({ [obj]: job.desk.revisionOf(obj) || drawn });

function refusalCodeOf(job: OpenJob): string {
  const ans = job.said?.answer;
  return ans?.is === "refused" ? ans.code : "";
}

function justKeptMessage(job: OpenJob): string {
  if (job.said?.how !== "kept") return "";
  // Do not show "kept" after the teacher begins editing another draft field.
  const dirtyKeys = Object.keys(job.edits).filter((k) => !k.endsWith("_open"));
  if (dirtyKeys.length > 0) return "";
  const d = job.said.press.do;
  if (d === "begin_book") return safeWord(job, "pc_book_begun");
  if (d === "take_in") return job.said.press.student ? safeWord(job, "pc_same_pupil_linked") : safeWord(job, "pc_take_in_done");
  if (d === "join_class") return safeWord(job, "pc_class_joined");
  if (d === "end_class") return safeWord(job, "pc_class_left");
  if (d === "unbegin_book") return safeWord(job, "pc_book_wrong_done");
  if (d === "stay_in_class") return safeWord(job, "pc_class_stays_done");
  if (d === "set_exception" || d === "end_exception" || d === "set_book_role") return safeWord(job, "pc_saved_note");
  return safeWord(job, "kept");
}

export function model(job: OpenJob): PupilCardModel {
  const { desk } = job, going = onWay(job);
  const w = (code: string, fill?: Record<string, string | number>): string => safeWord(job, code, fill);
  const c = job.answer?.content as Partial<Content> | undefined;
  const ready = job.answer !== undefined && job.answer.code !== "reading" && c !== undefined && Array.isArray(c.books);
  const studentKey = String(job.input["student"] ?? "");
  const pupilObj = studentKey ? `student:${studentKey}` : "";
  const day = job.day;

  const heldOf = (obj?: string): string => {
    if (!ready) return "reading";
    if (obj) {
      const h = job.held(obj);
      if (h) return h;
    }
    return pupilObj ? job.held(pupilObj) : "";
  };
  const makeKey = (
    press: string,
    word: string,
    go: () => void,
    opts: { active?: boolean; off?: string; plain?: boolean } = {},
  ): KeyModel => ({
    press,
    word,
    ...(opts.active !== undefined ? { active: opts.active } : {}),
    ...(opts.off ? { off: opts.off, offWord: w(opts.off) } : {}),
    ...(opts.plain !== undefined ? { plain: opts.plain } : {}),
    // The foot speaks of his last press: "Kept" does not stand beside a slip that he has begun since.
    go: () => {
      if (opts.off) return;
      if (job.said?.how === "kept") job.tap = "";
      go();
    },
  });

  // ---- Results (R86) ----
  const res = ready && studentKey ? desk.resultsOf(studentKey) : null;
  const results: ResultsModel = {
    hasTime: Boolean(res?.at),
    reason: ready && studentKey ? readingOf(desk, studentKey).why : "",
    read: makeKey("card:read-today", w("read_today"), () => void desk.read(studentKey || undefined, true)).go,
  };

  // ---- LMS reading errors ----
  const rosterError = ready && c?.roster_error ? w("pc_roster_away") : "";
  const studentError = ready && c?.student_lms_error ? w("pc_student_away") : "";
  const rosterEmptyText = rosterError ? rosterError : w("pc_roster_empty");
  const lmsStatus = {
    rosterError,
    studentError,
    retryKey:
      rosterError || studentError
        ? makeKey("card:retry-lms", w("pc_read_again"), () => void job.ask(), { plain: true })
        : null,
  };

  // ---- Pupil summary ----
  const stu = ready ? c?.student ?? null : null;
  // When a pupil's card is waiting for the class list, LMS courses cannot be read yet; do not claim "No new courses".
  const noNewBooksText = studentError ? w("pc_new_not_read") : stu?.waits_for_list ? w("pc_new_unknown") : w("pc_no_new_books");
  const pupil = stu
    ? {
        key: stu.key,
        name: stu.name,
        statusText: statusText(job, stu.status),
        waitsForList: stu.waits_for_list,
        waitsText: stu.waits_for_list ? w("pc_waits_for_list") : "",
        linkedText: stu.waits_for_list ? w("waiting") : w("pc_lms_linked"),
      }
    : null;

  // ---- Books ----
  const openedAfterFinish = Boolean(ready && c?.opened_after_finish);
  const said = job.said, onItsWay = said !== undefined && (said.how === "waiting" || said.how === "asking" || (said.how === "kept" && job.held(pupilObj) !== "") || (said.how === "kept" && !job.ready)) ? said.press : undefined;
  // What waits on this device, his newest last. Only one of them can still be taken back.
  const waits = [...desk.said.values()].filter((s) => s.how === "waiting" || s.how === "asking").map((s) => s.press);
  const rests = job.momentObjects().map((m) => desk.said.get(m.tap)?.press).find((p) => p !== undefined);
  const takeBackKey = makeKey("card:take-back", w("pc_take_back"), () => void job.takeBack());
  const beginning = waits.flatMap((p) => (p.do === "begin_book" && p.student === studentKey ? [p] : []));
  // A pupil without a main book gets one. A book that has just ended is none, and one that is on its way is.
  const hasMain = (ready ? c?.books ?? [] : []).some((b) => b.state === "in_use" && b.role === "main" && b.key !== job.input["finished_book"]) || beginning.some((p) => p.role === "main") || (onItsWay?.do === "begin_book" && onItsWay.role === "main");
  // The role that he chose was for that book: the next one begins with the usual one again.
  const spent = desk.said.get(job.typed.get("new_role_tap") ?? "")?.how, chosen = spent === "waiting" || spent === "asking" || spent === "kept" ? undefined : BOOK_ROLES.find((r) => r === job.typed.get("new_role"));
  const usual = hasMain ? "review" : "main", role = chosen ?? usual;
  const roleKeys = BOOK_ROLES.map((r) => makeKey(`new-role:${r}`, roleText(job, r), () => { job.typed.set("new_role", r); job.typed.delete("new_role_tap"); desk.touch(); }, { active: role === r, plain: true }));
  const newBooks: NewBookModel[] = (ready ? c?.new_courses ?? [] : []).map((nc) => {
    const canBegin = nc.edition !== null;
    const off = heldOf() || (!canBegin ? "edition_missing" : "");
    const his = nc.edition === null ? undefined : beginning.find((p) => p.edition === nc.edition), kept = nc.edition !== null && onItsWay?.do === "begin_book" && onItsWay.edition === nc.edition && said!.how === "kept" ? onItsWay : undefined;
    return {
      courseKey: nc.course_key,
      title: nc.title,
      edition: nc.edition,
      hasEdition: canBegin,
      label: w("new_book", { title: nc.title }),
      hint: canBegin ? "" : w("pc_book_missing_hint"),
      beginPress: `begin-book:${nc.course_key}`,
      beginKey: makeKey(
        `begin-book:${nc.course_key}`,
        canBegin ? w(`pc_begin_${role}`) : w("begin_book"),
        () => {
          if (!stu || !nc.edition) return;
          give(
            job,
            {
              do: "begin_book",
              student: stu.key,
              edition: nc.edition,
              ...(nc.book_no ? { book_no: nc.book_no } : {}),
              role,
              on: day,
              saw: sawFor(job, [`student_book:${stu.key}|${nc.edition}`]),
            },
            [],
            pupilObj,
            true,
          );
          job.typed.set("new_role_tap", job.tap);
        },
        off ? { off } : {},
      ),
      going: his ? (rests?.tap === his.tap ? "moment" : desk.outbox.line ? "pressed" : "here_only") : kept ? "kept" : "",
      goingAs: his || kept ? roleText(job, (his ?? kept)!.role) : "",
    };
  });

  const ownOpen = boolEdit(job, "own_book_open");
  const ownTitle = strEdit(job, "book_title");
  const ownPage = strEdit(job, "book_page");
  const ownRole = strEdit(job, "book_role", usual);
  const ownPageNum = Number(ownPage);
  const ownErr =
    !ownTitle.trim()
      ? w("pc_book_needs_title")
      : !Number.isInteger(ownPageNum) || ownPageNum < 1
        ? w("pc_book_needs_page")
        : "";
  const ownBookForm: OwnBookFormModel = {
    open: ownOpen,
    toggleKey: makeKey(
      "book:own-open",
      w("pc_book_own_open"),
      () => job.set({ own_book_open: !ownOpen }),
      { plain: true, ...(ready ? {} : { off: "reading" }) },
    ),
    title: ownTitle,
    page: ownPage,
    role: ownRole,
    roles: BOOK_ROLES.map((r) =>
      makeKey(`book:role:${r}`, roleText(job, r), () => job.set({ book_role: r }), { active: ownRole === r, plain: true }),
    ),
    error: ownErr,
    takeBackKey: rests?.do === "begin_book" && rests.own !== undefined ? takeBackKey : null,
    submitKey: makeKey(
      "book:own-submit",
      w("pc_book_own_submit"),
      () => {
        if (!stu || ownErr) return;
        give(
          job,
          {
            do: "begin_book",
            student: stu.key,
            own: { title: ownTitle.trim(), page: ownPageNum },
            role: ownRole,
            on: day,
            saw: {},
          },
          ["book_title", "book_page", "book_role", "own_book_open"],
          pupilObj,
          true,
        );
      },
      { ...(heldOf() ? { off: heldOf() } : beginning.some((p) => p.own !== undefined) ? { off: "pc_being_kept" } : ownErr ? { off: "counts_wrong" } : {}) },
    ),
  };

  // What hangs on a book as far as this page knows: anything read, judged or stuck in it.
  const touched = (edition: string): boolean => desk.rows().some((r) => r.student === studentKey && (r.part === "section" || r.part === "item" || r.part === "stuck") && r.about.startsWith(`${edition}|`));
  const openBook = job.typed.get("book_open") ?? "";
  const bookKeys = (b: Content["books"][number]): Pick<BookCardModel, "wrongKey" | "openKey" | "open" | "roles"> => {
    const obj = `student_book:${b.key}`, his = waits.find((p) => (p.do === "set_book_role" || p.do === "unbegin_book") && p.student_book === b.key), off = heldOf(obj) || (his ? "pc_being_kept" : ""), open = openBook === b.key && b.state === "in_use";
    const as = his?.do === "set_book_role" ? his.role : b.role;
    return {
      open,
      openKey: b.state !== "in_use" ? null : makeKey(`book:open:${b.key}`, roleText(job, b.role), () => { job.typed.set("book_open", open ? "" : b.key); desk.touch(); }, { active: open, plain: true }),
      roles: !open ? [] : BOOK_ROLES.map((r) => makeKey(`book:role:${r}:${b.key}`, roleText(job, r), () => {
        if (r !== as) give(job, { do: "set_book_role", student_book: b.key, role: r, saw: sawAs(job, obj, b.revision) }, [], [pupilObj, obj]);
      }, { active: as === r, plain: true, ...(off ? { off } : {}) })),
      wrongKey: b.state !== "in_use" || b.done > 0 || (!open && b.from_on !== day) || touched(b.edition) ? null : makeKey(`book:wrong:${b.key}`, w("pc_book_wrong"), () => {
        give(job, { do: "unbegin_book", student_book: b.key, saw: sawAs(job, obj, b.revision) }, [], [pupilObj, obj]);
      }, { plain: true, ...(off ? { off } : {}) }),
    };
  };
  const books: BookCardModel[] = (ready ? c?.books ?? [] : []).map((b) => ({
    key: b.key,
    title: b.title,
    roleText: roleText(job, b.role),
    stateText: w(b.state),
    state: b.state,
    periodText: b.until_on
      ? w("pc_book_ended_on", { day: dayText(job, b.until_on) })
      : b.from_on
        ? w("pc_book_since", { day: dayText(job, b.from_on) })
        : "",
    sectionsText: b.sections_known
      ? w("pc_sections_n", { done: b.done, total: b.sections })
      : w("pc_sections_unknown"),
    sectionsKnown: b.sections_known,
    ...bookKeys(b),
    worn: b.sections_known ? Math.min(1, b.done / b.sections) : null,
  }));

  // ---- Exceptions (R87) ----
  const activeExceptions = ready ? c?.exceptions ?? [] : [];
  const activeMainBook = ready ? c?.active_main_book ?? null : null;

  const exceptionKeys: ExceptionKeyModel[] = EXCEPTION_KINDS.map((kind) => {
    const existing = activeExceptions.find((x) => x.about === kind && !x.book_ended);
    const obj = existing ? `standard_exception:${existing.key}` : undefined;
    const off = !ready ? "reading" : !stu ? "pupil_missing" : heldOf(obj);
    return {
      ...makeKey(
        `exception:${kind}`,
        w(kind),
        () => {
          if (!stu) return;
          if (existing) {
            job.give(
              {
                do: "end_exception",
                exception: existing.key,
                saw: sawFor(job, [`standard_exception:${existing.key}`]),
              },
              undefined,
              undefined,
              [],
              [pupilObj, `standard_exception:${existing.key}`],
            );
          } else {
            job.give(
              {
                do: "set_exception",
                student: stu.key,
                about: kind,
                text: w(kind),
                ...(activeMainBook ? { until_book: activeMainBook } : {}),
                saw: {},
              },
              undefined,
              undefined,
              [],
              pupilObj,
            );
          }
        },
        { active: Boolean(existing), plain: !existing, ...(off ? { off } : {}) },
      ),
      kind,
      stateText: existing ? w("pc_exception_on") : w("pc_exception_off"),
    };
  });

  const nextBookQuestions: NextBookQuestionModel[] = activeExceptions
    .filter((x) => x.book_ended)
    .map((x) => {
      const obj = `standard_exception:${x.key}`;
      const off = heldOf(obj);
      return {
        key: x.key,
        kind: x.about,
        title: w(x.about),
        prompt: w("also_next_book"),
        yesPress: `exception-next:yes:${x.key}`,
        yesKey: makeKey(
          `exception-next:yes:${x.key}`,
          w("pc_exception_next_yes"),
          () => {
            if (!stu) return;
            job.give(
              {
                do: "set_exception",
                student: stu.key,
                about: x.about,
                text: x.text || w(x.about),
                ...(activeMainBook ? { until_book: activeMainBook } : {}),
                replaces: x.key,
                saw: sawFor(job, [obj]),
              },
              undefined,
              undefined,
              [],
              [pupilObj, obj],
            );
          },
          off ? { off } : {},
        ),
        noPress: `exception-next:no:${x.key}`,
        noKey: makeKey(
          `exception-next:no:${x.key}`,
          w("pc_exception_next_no"),
          () => {
            job.give(
              {
                do: "end_exception",
                exception: x.key,
                saw: sawFor(job, [obj]),
              },
              undefined,
              undefined,
              [],
              [pupilObj, obj],
            );
          },
          { plain: true, ...(off ? { off } : {}) },
        ),
      };
    });

  // ---- Enrollments & Leave/Change Class ----
  const leaveOpenKey = strEdit(job, "leave_open");
  const untilOn = strEdit(job, "until_on", day);
  const enrollments: EnrollmentModel[] = (ready ? c?.enrollments ?? [] : []).map((enr) => {
    const obj = `enrollment:${enr.key}`;
    const off = heldOf(obj);
    const isLeaveOpen = leaveOpenKey === enr.key;
    const leaveNow = () => {
      if (!isDate(untilOn)) return;
      give(
        job,
        {
          do: "end_class",
          enrollment: enr.key,
          until_on: untilOn,
          saw: sawAs(job, obj, enr.revision),
        },
        ["leave_open", "until_on"],
        [pupilObj, obj],
        true,
      );
    };
    return {
      key: enr.key,
      classLabel: enr.class_label,
      partText: w("part_n", { n: enr.part }),
      part: enr.part,
      weekdays: enr.weekdays,
      weekdaysText: daysText(job, enr.weekdays),
      periodText: w("pc_book_since", { day: dayText(job, enr.from_on) }),
      untilText: enr.until_on ? w("pc_book_until", { day: dayText(job, enr.until_on) }) : "",
      futureText: enr.future ? w("pc_class_future", { day: dayText(job, enr.from_on) }) : "",
      active: enr.active,
      future: enr.future,
      leaveOpen: isLeaveOpen,
      untilOn,
      leavePress: `class:leave:${enr.key}`,
      leaveKey: makeKey(
        `class:leave:${enr.key}`,
        w("pc_class_leave_open"),
        () => job.set({ leave_open: enr.key, until_on: day }),
        { plain: true, ...(off ? { off } : {}) },
      ),
      leaveNowKey: makeKey(
        `class:leave-now:${enr.key}`,
        w("pc_class_leave_confirm", { day: dayText(job, untilOn) }),
        leaveNow,
        off ? { off } : waits.some((p) => p.do === "end_class" && p.enrollment === enr.key) ? { off: "pc_being_kept" } : !isDate(untilOn) ? { off: "day_missing" } : {},
      ),
      takeBackKey: rests?.do === "end_class" && rests.enrollment === enr.key ? takeBackKey : null,
      staysKey: enr.until_on === "" || (c?.enrollments ?? []).some((e) => e.key !== enr.key && e.from_on > enr.from_on) ? null : makeKey(`class:stays:${enr.key}`, w("pc_class_stays"), () => {
        give(job, { do: "stay_in_class", enrollment: enr.key, saw: sawAs(job, obj, enr.revision) }, [], [pupilObj, obj]);
      }, { ...(off ? { off } : waits.some((p) => (p.do === "stay_in_class" || p.do === "end_class") && p.enrollment === enr.key) ? { off: "pc_being_kept" } : {}) }),
      stayKey: makeKey("class:stay", w("pc_leave_as_is"), () => { const { leave_open: _l, until_on: _u, ...rest } = job.edits; job.edits = rest; job.set({}); }, { plain: true }),
    };
  });

  // Join / change class form
  // His own keys turn the tag: the first one he presses makes a draft of it, and until then it says what stands.
  const joinOpen = boolEdit(job, "join_open");
  const activeEnr = (ready ? c?.enrollments ?? [] : []).find((e) => e.active) ?? null;
  const joinPart = (joinOpen && numPart(job)) || activeEnr?.part || 0;
  const joinDays = (joinOpen ? daysEdit(job) : null) ?? activeEnr?.weekdays ?? [];
  const partLabel = (part: number): string => commonOf(job, part).label || (part === 1 || part === 2 ? w(`pc_class_part_${part}`) : "");
  // In another part he sits in another class: its name is that of the pupils there, never the one he leaves.
  const joinLabel = strEdit(job, "class_label", activeEnr && joinPart === activeEnr.part ? activeEnr.class_label : partLabel(joinPart));
  const joinFrom = strEdit(job, "from_on", day);
  const joinErr = !joinLabel.trim()
    ? w("pc_class_needs_label")
    : joinPart !== 1 && joinPart !== 2
      ? w("part_unknown")
      : joinDays.length === 0
        ? w("pc_class_needs_days")
        : !isDate(joinFrom)
          ? w("pc_class_needs_day")
          : "";
  const joinClassForm: JoinClassFormModel = {
    open: joinOpen,
    toggleKey: makeKey(
      "class:join-open",
      w("pc_class_change_open"),
      () => { if (joinOpen) fresh(job, {}); else job.set({ join_open: true }); },
      { plain: true, ...(ready && stu ? {} : { off: ready ? "pupil_missing" : "reading" }) },
    ),
    classLabel: joinLabel,
    part: joinPart,
    parts: [1, 2].map((pt) =>
      makeKey(`class:part:${pt}`, w(`pc_class_part_${pt}`), () => job.set({ join_open: true, part: pt }), { active: joinPart === pt, plain: true, ...(ready ? {} : { off: "reading" }) }),
    ),
    weekdays: joinDays,
    dayKeys: WEEKDAYS.map((wd) =>
      makeKey(
        `class:day:${wd}`,
        w(wd),
        () => {
          const next = joinDays.includes(wd) ? joinDays.filter((x) => x !== wd) : inWeek([...joinDays, wd]);
          job.set({ join_open: true, weekdays: next });
        },
        { active: joinDays.includes(wd), plain: true, ...(ready ? {} : { off: "reading" }) },
      ),
    ),
    fromOn: joinFrom,
    error: joinErr,
    submitKey: makeKey(
      "class:join-submit",
      joinDays.length > 0 && (joinPart === 1 || joinPart === 2) ? w("pc_class_change_to", { day: dayText(job, joinFrom), part: joinPart, days: daysText(job, joinDays) }) : w("pc_class_change_submit"),
      () => {
        if (!stu || joinErr) return;
        const objs = [pupilObj, ...(activeEnr ? [`enrollment:${activeEnr.key}`] : [])];
        give(
          job,
          {
            do: "join_class",
            student: stu.key,
            ...(activeEnr ? { ends: activeEnr.key } : {}),
            class_label: joinLabel.trim(),
            part: joinPart,
            weekdays: joinDays,
            from_on: joinFrom,
            saw: sawFor(job, objs),
          },
          ["join_open", "class_label", "part", "weekdays", "from_on"],
          objs,
        );
      },
      { ...(heldOf(activeEnr ? `enrollment:${activeEnr.key}` : undefined) ? { off: heldOf(activeEnr ? `enrollment:${activeEnr.key}` : undefined) } : joinErr ? { off: joinPart !== 1 && joinPart !== 2 ? "part_unknown" : joinDays.length === 0 ? "pc_class_needs_days" : "text_empty" } : {}) },
    ),
  };

  // ---- "The same pupil?" (NEVER auto-linked!) ----
  // A line is said by him for exactly the words that stood there: when the LMS says something else, he looks again.
  const same = (x: { student_key: string; student_name: string; lms: string; name: string; class_names: readonly string[]; courses: readonly string[] }, note: string, carried: readonly string[], noGo: () => void): SamePupilPromptModel => {
    const targetObj = `student:${x.student_key}`, off = job.held(targetObj), laid = c?.inspect_lms === x.lms, own = stu?.key === x.student_key;
    const rows = desk.rows().filter((r) => r.student === x.student_key), at = (id: string): string => `same:${x.student_key}:${x.lms}:${id}`;
    const classes = own ? (c?.enrollments ?? []).filter((e) => e.active).map((e) => ({ part: e.part, days: e.weekdays })) : rows.filter((r) => r.part === "class").map((r) => ({ part: r.n, days: r.text.split(/\s+/).filter((d): d is Weekday => (WEEKDAYS as readonly string[]).includes(d)) }));
    const titles = own ? (c?.books ?? []).map((b) => b.title) : rows.filter((r) => r.part === "book").map((r) => r.label);
    const line = (id: "class" | "books", n: number, here: string, there: string): SamePupilLine => {
      const said = job.typed.get(at(id)), compares = laid && here !== "" && there !== "", agrees = compares && said === `yes:${here}:${there}`, differs = compares && said === `no:${here}:${there}`;
      const one = (is: "yes" | "no", active: boolean): KeyModel => makeKey(`same:${id}${is === "no" ? "-no" : ""}:${x.lms}`, w(`pc_same_${id}_${is}`), () => { job.typed.set(at(id), active ? "" : `${is}:${here}:${there}`); desk.touch(); }, { active, plain: true });
      const keys = [one("yes", agrees), one("no", differs)];
      return { id, here, there, agrees, differs, compares, keys: !compares ? [] : (n + Number(x.lms.slice(-1))) % 2 === 0 ? keys : keys.reverse(), untold: there === "" ? w(laid ? "pc_same_not_told" : "pc_same_not_read") : "" };
    };
    const lines = [line("class", 0, classes.map((k) => `${w("part_n", { n: k.part })} ${daysText(job, k.days)}`).join(", "), x.class_names.join(", ")), line("books", 1, titles.join(", "), x.courses.join(", "))];
    const told = lines.filter((l) => l.compares), joining = waits.some((p) => p.do === "take_in" && p.student === x.student_key), wants = !laid ? "pc_same_lay_first" : told.length === 0 ? "pc_same_nothing" : told.some((l) => l.differs) ? "pc_same_differs" : told.some((l) => !l.agrees) ? "pc_same_line_first" : "";
    return {
      studentKey: x.student_key, studentName: x.student_name, lms: x.lms, candidateName: x.name,
      title: w("same_pupil"), warning: w("pc_same_pupil_warn"),
      sharedNameNote: note, number: x.lms.slice(-4), lines, laid,
      loadCoursesKey: laid ? null : makeKey(`same:courses:${x.lms}`, w("pc_same_pupil_load_courses"), () => job.set({ inspect_lms: x.lms }), { plain: true, ...(ready ? {} : { off: "reading" }) }),
      yesPress: `same:yes:${x.student_key}:${x.lms}`,
      yesKey: makeKey(`same:yes:${x.student_key}:${x.lms}`, w("pc_same_yes"), () => {
        give(job, { do: "take_in", student: x.student_key, lms: x.lms, saw: sawFor(job, [targetObj]) }, carried, targetObj, true);
      }, off || wants || joining ? { off: off || wants || "pc_being_kept" } : {}),
      takeBackKey: rests?.do === "take_in" && rests.student === x.student_key && rests.lms === x.lms ? takeBackKey : null,
      noPress: `same:no:${x.lms}`,
      noKey: makeKey(`same:no:${x.lms}`, w("pc_same_no"), noGo, { plain: !told.some((l) => l.differs), ...(ready ? {} : { off: "reading" }) }),
    };
  };
  const matches = ready ? c?.same_pupil_matches ?? [] : [];
  // "A different pupil" says no more than that: it closes the question and opens nothing.
  const shut = (m: { student_key: string; lms: string }): string => `same:${m.student_key}:${m.lms}:shut`;
  const closedQuestions: ClosedQuestionModel[] = matches.filter((m) => job.typed.get(shut(m)) === "yes").map((m) => ({
    lms: m.lms, text: w("pc_same_closed", { name: m.name, n: m.lms.slice(-4) }),
    againKey: makeKey(`same:again:${m.lms}`, w("pc_same_again"), () => { job.typed.delete(shut(m)); desk.touch(); }, { plain: true }),
    // On the class bench, so that no key of the other one lies over the card of this pupil.
    takeInKey: makeKey(`same:take-in:${m.lms}`, w("pc_same_take_in"), () => { void desk.openJob("pupil_card", "class", { student: "", day }).then((j) => { if (j) fresh(j, { take_in_open: true, another: true, candidate_lms: m.lms, pupil_name: m.name }); }); }, { plain: true }),
  }));
  const samePupilPrompts: SamePupilPromptModel[] = matches.filter((m) => job.typed.get(shut(m)) !== "yes").map((m, idx) =>
    same(m, m.shared_name ? `${w("pc_duplicate_name_note")} ${w("pc_same_pupil_match_n", { n: idx + 1 })}` : "", ["inspect_lms"], () => { job.typed.set(shut(m), "yes"); desk.touch(); }));

  // ---- LMS Roster list (offered on class bench AND on unlinked pupil's card!) ----
  const showRoster = !stu || stu.waits_for_list;
  const rosterCandidates = ready && showRoster ? c?.roster_candidates ?? [] : [];
  const roster: RosterRowModel[] = rosterCandidates.map((rc) => ({
    lms: rc.lms,
    name: rc.name,
    classText: rc.class_names.join(", "),
    selectPress: `roster:${rc.lms}`,
    selectKey: makeKey(
      `roster:${rc.lms}`,
      stu?.waits_for_list ? w("pc_roster_pick_link") : w("pc_roster_pick_take"),
      () => {
        if (stu?.waits_for_list) {
          // On an unlinked pupil's card: inspect this LMS pupil and ask "The same pupil?" first — never auto-link!
          job.set({ inspect_lms: rc.lms, candidate_lms: rc.lms, candidate_student: stu.key });
        } else {
          // Press 1 of 2: he is in the hand. Part and days come with the hook he is hung on.
          fresh(job, { take_in_open: true, candidate_lms: rc.lms, pupil_name: rc.name, another: false });
        }
      },
      { plain: true, ...(ready ? {} : { off: "reading" }) },
    ),
  }));

  // If teacher picked an LMS pupil on an unlinked card whose name differs, surface an explicit "The same pupil?" prompt!
  const manualCandLms = stu?.waits_for_list && !boolEdit(job, "take_in_open") ? strEdit(job, "candidate_lms") : "";
  if (stu?.waits_for_list && manualCandLms && !samePupilPrompts.some((p) => p.lms === manualCandLms)) {
    const rc = rosterCandidates.find((r) => r.lms === manualCandLms);
    if (rc) samePupilPrompts.push(same({ student_key: stu.key, student_name: stu.name, ...rc }, "", ["candidate_lms", "candidate_student", "inspect_lms"], () => job.set({ candidate_lms: "", candidate_student: "", inspect_lms: "" })));
  }

  // ---- Take in form (from LMS list or typed by name) ----
  const takeInOpen = boolEdit(job, "take_in_open");
  const takeInLms = strEdit(job, "candidate_lms");
  const takeInAnother = boolEdit(job, "another");
  const takeInName = strEdit(job, "pupil_name");
  const takeInClass = strEdit(job, "class_label");
  const takeInDays = daysEdit(job);
  const takeInFrom = strEdit(job, "from_on", day);
  const takeInErr = !takeInName.trim()
    ? w("pc_take_in_needs_name")
    : !isDate(takeInFrom)
      ? w("pc_class_needs_day")
      : "";
  // Typed by hand while the LMS lists that very name: which of them he means is asked before anything is taken in.
  const plainName = (n: string): string => n.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase(), typedName = plainName(takeInName);
  const twins = takeInOpen && !takeInLms && !takeInAnother && typedName !== "" && job.typed.get("name_other") !== typedName ? (ready ? c?.roster_candidates ?? [] : []).filter((r) => plainName(r.name) === typedName) : [];
  const twinQuestion: TwinQuestionModel | null = twins.length === 0 ? null : {
    text: w("pc_twin_ask"),
    keys: twins.map((r) => ({ name: r.name, below: [r.class_names.join(", "), w("pc_same_number", { n: r.lms.slice(-4) })].filter(Boolean), key: makeKey(`take-in:this:${r.lms}`, w("pc_twin_this"), () => job.set({ candidate_lms: r.lms, pupil_name: r.name, another: false })) })),
    otherKey: makeKey("take-in:not-this", w("pc_twin_other"), () => { job.typed.set("name_other", typedName); desk.touch(); }, { plain: true }),
  };
  const hooks: HookModel[] = ([1, 2] as const).map((part) => {
    const common = commonOf(job, part), days = takeInDays ?? common.days, label = takeInClass.trim() || partLabel(part), known = days.length > 0;
    const off = !takeInOpen ? "pc_hang_whom" : going ? "pc_being_kept" : !ready ? "reading" : !takeInName.trim() ? "pc_take_in_needs_name" : twins.length > 0 ? "pc_twin_first" : !isDate(takeInFrom) ? "pc_class_needs_day" : !known ? (takeInDays === null && common.names.length > 0 ? "pc_hang_differ" : "pc_hang_days_first") : "";
    return { part, names: common.names, shared: common.days, days, label, key: makeKey(`take-in:hang:${part}`, known ? w("pc_hang", { part, days: daysText(job, days), ro: ro(days) }) : w("pc_hang_part", { part }), () => {
      give(
        job,
        { do: "take_in", name: takeInName.trim(), ...(takeInLms ? { lms: takeInLms } : {}), ...(takeInAnother ? { another: true as const } : {}), class_label: label, part, weekdays: days, from_on: takeInFrom, saw: {} },
        ["take_in_open", "candidate_lms", "another", "pupil_name", "class_label", "part", "weekdays", "from_on"],
      );
    }, off ? { off } : {}) };
  });

  // He changes the days from those that stand on both hooks; where the two differ there is nothing to begin from.
  const shownDays = takeInDays ?? (daysText(job, hooks[0]!.days) === daysText(job, hooks[1]!.days) ? hooks[0]!.days : []);

  const takeInForm: TakeInFormModel = {
    open: takeInOpen,
    openByNameKey: makeKey(
      "take-in:open-name",
      w("pc_take_in_by_name"),
      () =>
        fresh(job, { take_in_open: true, candidate_lms: "", another: false, pupil_name: "" }),
      { plain: true, ...(ready ? {} : { off: "reading" }) },
    ),
    cancelKey: takeInOpen
      ? makeKey(
          "take-in:cancel",
          w("pc_roster_cancel"),
          () => fresh(job, { take_in_open: false, candidate_lms: "", another: false, pupil_name: "" }),
          { plain: true },
        )
      : null,
    fromRoster: Boolean(takeInLms),
    another: takeInAnother,
    lms: takeInLms,
    name: takeInName,
    classLabel: takeInClass,
    daysOpen: takeInDays !== null || hooks.some((x) => x.days.length === 0),
    weekdays: shownDays,
    dayKeys: WEEKDAYS.map((wd) =>
      makeKey(`take-in:day:${wd}`, w(wd), () => job.set({ weekdays: shownDays.includes(wd) ? shownDays.filter((x) => x !== wd) : inWeek([...shownDays, wd]) }), { active: shownDays.includes(wd), plain: true }),
    ),
    fromOn: takeInFrom,
    fromText: dayText(job, takeInFrom),
    error: takeInErr,
    twinQuestion,
    hooks,
  };

  // ---- Refusals with explicit ways out ----
  const refCode = refusalCodeOf(job);
  let refusal: RefusalModel | null = null;
  if (refCode === "student_known_already") {
    const existing = ready
      ? (c?.known_students ?? []).find(
          (s) => (takeInLms && s.lms === takeInLms) || (takeInName && s.name === takeInName.trim()),
        )
      : undefined;
    refusal = {
      code: refCode,
      text: w(refCode),
      hint: w("pc_take_in_duplicate_hint"),
      actions: [
        ...(existing
          ? [
              makeKey("refusal:open-existing", w("pc_take_in_open_existing"), () => {
                void desk.openJob("pupil_card", existing.key, { student: existing.key, day });
              }),
            ]
          : []),
        makeKey(
          "refusal:different-pupil",
          w("pc_take_in_different"),
          () => job.set({ take_in_open: true, another: true }),
          { plain: true },
        ),
      ],
    };
  } else if (refCode === "edition_missing") {
    refusal = {
      code: refCode,
      text: w(refCode),
      hint: w("pc_book_missing_hint"),
      actions: [
        makeKey(
          "refusal:own-book",
          w("pc_book_own_open"),
          () => job.set({ own_book_open: true }),
        ),
      ],
    };
  } else if (refCode === "book_has_work") {
    // The store names what hangs on it, in English words of its own; here they are said in his.
    const said = job.said?.answer, field = said?.is === "refused" ? said.field ?? "" : "", on = job.said?.press.do === "unbegin_book" ? job.said.press.student_book : "";
    const what = field.split(", ").map((x) => `pc_on_book_${x.replace(/ /g, "_")}`).filter((x) => knows(x)).map((x) => w(x));
    refusal = {
      code: refCode,
      text: w("pc_book_wrong_not"),
      hint: what.length > 0 ? w("pc_book_wrong_on", { what: what.join(", ") }) : "",
      actions: [makeKey("refusal:role", w("pc_book_role_instead"), () => { job.typed.set("book_open", on); job.tap = ""; desk.touch(); })],
    };
  } else if (refCode === "part_unknown") {
    refusal = {
      code: refCode,
      text: w(refCode),
      hint: w("part_unknown"),
      actions: [1, 2].map((pt) =>
        makeKey(
          `refusal:part:${pt}`,
          w(`pc_class_part_${pt}`),
          () => job.set({ part: pt }),
          { plain: true },
        ),
      ),
    };
  }

  return {
    ready,
    hasPupil: stu !== null,
    openedAfterFinish,
    afterFinishText: openedAfterFinish ? w("pc_book_after_finish") : "",
    justKeptText: justKeptMessage(job),
    lmsStatus,
    results,
    pupil,
    newBooks,
    newBooksHeading: w("pc_new_books"),
    noNewBooksText,
    ownBookForm,
    books,
    booksHeading: w("pc_books"),
    noBooksText: w("pc_no_books"),
    exceptions: {
      heading: w("pc_exceptions"),
      keys: exceptionKeys,
      nextBookQuestions,
    },
    enrollments,
    classHeading: w("pc_class"),
    noEnrollmentsText: w("pc_no_enrollments"),
    joinClassForm,
    samePupilPrompts,
    closedQuestions,
    takeBackKey: rests ? takeBackKey : null,
    roster,
    rosterHeading: w("pc_roster"),
    rosterEmptyText,
    takeInForm,
    refusal,
    roleKeys,
    labels: {
      ownTitle: w("pc_book_own_title"),
      ownPage: w("pc_book_own_page"),
      takeInTitle: w("pc_take_in_title"),
      takeInName: w("pc_take_in_name"),
      classLabel: w("pc_class_label"),
      classPart: w("pc_class_part"),
      classDays: w("pc_class_days"),
      classFrom: w("pc_class_from"),
      classUntil: w("pc_class_until"),
    },
    setText: (field: string, value: string) => {
      if (job.said?.how === "kept") job.tap = "";
      job.set({ [field]: value }, true);
    },
  };
}

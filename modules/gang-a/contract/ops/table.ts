/**
 * The words to edu-ops and its two neighbours: a fixed table of typed operations, and the only place where an
 * argument list is made. There is no shell string anywhere; the runner gives the list to Bun.spawn.
 *
 * Read from the source at academy-platform 244cdeec (main with #364, #367, #370 to #372); each line number is one of that commit.
 * S/ = modules/academy-workbench/tools/edu-ops/src/.
 * `seen` says what is known of the real answer: `used` = recorded real use, `tested` = only against the
 * invented server of its tests, `first_use` = the teacher's first real use will show it (rule O5).
 */
import { z } from "zod";
import { BYTES, cutBytes, within } from "../bounds.ts";
import type { EffectKind } from "../vocabulary.ts";

/** What a call did to the world; `local` and `read` can be repeated freely. */
export type OpClass = "local" | "read" | "render" | "effect";
export type Seen = "used" | "tested" | "first_use";
export type Program = "edu-ops" | "academy-gdrive-upload";

// ---- What may stand in an argument ----------------------------------------------------------------------
// A key of the LMS is digits only, so it can never be read as a flag; `--help` in any value would answer
// exit 0 and do nothing (S/cli.ts:1400,1404), therefore no free text ever becomes an argument.
const opt = (flag: string, v: string | number | undefined): string[] => (v === undefined ? [] : [`${flag}=${v}`]);
const digits = z.string().regex(/^[0-9]{1,32}$/, "digits");
export const day = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, "YYYY-MM-DD");
const sha = z.string().regex(/^[0-9a-f]{64}$/, "64 hex digits");
const attemptId = z.string().regex(/^[0-9A-Za-z-]{8,80}$/, "an attempt of edu-ops");
const code = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/, "a code");
/** Absolute, below a directory the worker may read (S/delegate.ts:66-93), no way up. */
const file = z.string().regex(/^\/[A-Za-z0-9._/-]{1,255}$/, "an absolute path").refine((p) => !p.split("/").includes(".."), "no way up");
/** Titles reach a paper or Drive, so they are free text; the form `--flag=value` keeps them from being a flag. */
const title = z.string().min(1).max(120).regex(/^[^\u0000-\u001f-][^\u0000-\u001f]*$/, "one line that does not begin with a dash");

/** The window of one report that exists. The parent's own page (DailyReportView) is refused by the guard of edu-ops for reads (dc-gang-a/src/lms/readModeGuard.ts:30). */
const reportWindow = (i: { report: string; teacher: string; day: string; student: string; record: string; membership: string }): string =>
  `/servlet/controller.cct.common.CourseCommonServlet?reqCmd=DailyReport&tutor_pri_no=${i.teacher}&the_date=${i.day}&report_seq=${i.report}&stu_pri_no=${i.student}&record_seq=${i.record}&cm_seq=${i.membership}`;

const printer = z.string().regex(/^[0-9]{1,3}(\.[0-9]{1,3}){3}$/, "an address");
/** As `print.printers` gives it (S/print.ts:554). A name is not taken: two printers can have the same, and whoever set one up chose it. */
const printerId = z.string().regex(/^p-[0-9a-f]{8}$/, "the id of a printer that was found");
/** By one of the two, and by none is a refusal: edu-ops would take the printer of the host's setting (R39). */
const onePrinter = <T extends z.ZodRawShape>(shape: T) => z.object({ ...shape, printer: printer.optional(), printer_id: printerId.optional() })
  .refine((i) => ((i as { printer?: string }).printer === undefined) !== ((i as { printer_id?: string }).printer_id === undefined), { path: ["printer"], message: "one address or one id" });
/** An unclear print as edu-ops names it: batch, job, and the state in which it stood (S/print.ts:848). */
const printName = z.string().regex(/^[0-9a-f]{12}-[0-9]{1,3}-[0-9a-f]{4}$/, "the name of an earlier print");
/** Plain names joined by "/", as the uploader wants them; none can begin a flag or climb. */
const folder = z.string().max(200).regex(/^[^\u0000-\u001f\\/:*?"<>|.\s-][^\u0000-\u001f\\/:*?"<>|]*(\/[^\u0000-\u001f\\/:*?"<>|.\s-][^\u0000-\u001f\\/:*?"<>|]*){0,3}$/, "one to four plain folder names");
const keys = z.array(digits).min(1).max(32);
const student = z.object({ student: digits });
const onDay = student.extend({ day });
const approved = z.object({ plan: file, approve: sha });

/**
 * The largest pool and the largest exam, as the source of edu-ops in this repository enforces them: MAX_REUSABLE_POOL_ROWS
 * (apps/academy/dc-gang-a/src/lms/reusableTestPoolProtocol.ts:24) and MAX_MONTHLY_EXAM_ITEMS (monthlyExamCuration.ts:58). Job, words and
 * press read them from here.
 */
export const MAX_POOL_ITEMS = 60, MAX_EXAM_ITEMS = 60;

// ---- What comes back ------------------------------------------------------------------------------------
const planned = z.looseObject({ planSha256: sha, expiresAt: z.string().optional() });
const printPapers = z.array(z.looseObject({ state: z.enum(["completed", "unknown", "not_sent"]), printed: z.enum(["yes", "unknown", "no"]) }));

/**
 * Whether the clinic found is the one asked for. An attempt is found by its test or book alone, so it may be another paper; a release
 * that does not say it has not looked, and that counts as no (R35).
 */
const sameChange = z.boolean().default(false);
/** A fresh plan, or the news that an earlier save of the same scope, never settled, had made a paper after all. */
const clinicPlanned = z.union([z.looseObject({ planSha256: sha }), z.looseObject({ status: z.literal("already_persisted"), attemptId: z.string(), sameChange })]);

/** One row of a paper as we keep it: what names the item, never its answer (R61). */
const keyOf = z.union([z.string(), z.number()]).transform(String);
const itemRow = z.object({ exam_no: z.number(), lecture_key: keyOf, outer_lecture_key: keyOf.optional(), pat_no: keyOf.optional(), pat_name: z.string().optional(), sel_type: z.string().optional(), difficulty: z.union([z.string(), z.number()]).nullish(), unit_name: z.string().nullish() });
const paperOf = z.looseObject({ paperNo: z.string(), paperCode: z.string() });
/** One search in the cache of the item bank (job/search.ts). Exactly one of unit, types and items says where. */
const SEARCH = {
  unit: digits.optional(), types: keys.optional(), like: keys.optional(), student: digits.optional(),
  difficulty: z.array(z.number().int().min(1).max(4)).min(1).max(4).optional(), form: z.enum(["obj", "sbj", "des"]).optional(),
  // Free text, as a title is: `--words=<text>` can be no flag, whatever stands in it.
  words: z.string().min(1).max(100).regex(/^[^\u0000-\u001f]*$/, "one line").optional(), count: z.number().int().min(1).max(50).optional(),
};
type Search = z.infer<z.ZodObject<typeof SEARCH>>;
const named = <T extends z.ZodType>(form: T, by: readonly (keyof Search)[]) => form.refine((i) => by.filter((n) => (i as Partial<Search>)[n] !== undefined).length === 1, { path: [by[0]!], message: `one of ${by.join(", ")}` });
const searched = (i: Partial<Search>): string[] => [
  ...opt("--unit", i.unit), ...opt("--type", i.types?.join(",")), ...opt("--like", i.like?.join(",")), ...opt("--for", i.student), ...opt("--difficulty", i.difficulty?.join(",")), ...opt("--form", i.form), ...opt("--words", i.words), ...opt("--count", i.count),
];
/** A number that the cache does not have is the words "not known", never 0. */
const orUnknown = z.union([z.number(), z.string()]);
const found = z.looseObject({
  items: z.array(z.looseObject({ key: z.string(), label: z.string(), type: z.string(),
    // Text, "2" or "not known" (S/item-find.ts:338); `met`: a word, or "<result> <day>" for each time (:340).
    difficulty: z.string(), form: z.string(), met: z.union([z.string(), z.array(z.string())]).optional(), text: z.boolean(), defect: z.union([z.string(), z.array(z.unknown())]) })), totalCount: z.number(),
  missing: z.looseObject({ nothing: z.boolean(), types: z.array(z.looseObject({ type: z.string(), name: z.string().nullable(), items: orUnknown, cached: z.number(), unit: z.string() })),
    attempts: z.looseObject({ daysNotRead: z.union([z.string(), z.array(z.object({ from: day, to: day }))]), sittingsWithoutItems: z.number(), notInLms: z.looseObject({ count: z.number() }).optional(), command: z.string().nullable() }).optional() }),
  /** What the search left out, at most some of them by name (S/item-find.ts:418). */
  leftOut: z.looseObject({ met: z.looseObject({ total: z.number(), items: z.array(z.looseObject({ key: z.string(), type: z.string(), met: z.array(z.string()) })) }).optional() }).optional(),
});
const rendered = z.looseObject({ status: z.string(), pdfs: z.array(z.looseObject({ outputPath: z.string(), sha256: sha, pages: z.number().nullable() })) });
const wasRendered = (a: { status: string }): Verdict => (a.status === "rendered" ? done : { is: "refused", code: `only_${a.status}` });

const PRESTUDY_KEY_RE = /^[0-9]{1,32}$/;
/** Parse an LMS two-digit-year day ("YY.MM.DD", optionally with time) into a calendar-valid YYYY-MM-DD, or null. */
export function prestudyDay(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = /^(\d{2})\.(\d{2})\.(\d{2})(?:\s+\d{2}:\d{2}(?::\d{2})?)?$/.exec(raw.trim());
  if (!m) return null;
  const year = 2000 + Number(m[1]), month = Number(m[2]), dayNum = Number(m[3]);
  if (month < 1 || month > 12 || dayNum < 1 || dayNum > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, dayNum));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== dayNum) return null;
  return `${year}-${m[2]}-${m[3]}`;
}
const prestudyKeyOf = (raw: unknown): string | null => {
  const s = typeof raw === "string" ? raw.trim() : typeof raw === "number" && Number.isInteger(raw) && raw >= 0 ? String(raw) : "";
  return PRESTUDY_KEY_RE.test(s) ? s : null;
};
export const prestudyFilmSchema = z.object({
  key: within(BYTES.thing, 1),
  on: day,
  name: within(BYTES.title, 0),
  looked_at: z.boolean(),
});
export const prestudyCutSchema = z.object({
  at: z.string(),
  copy: z.literal(true).optional(),
  films: z.array(prestudyFilmSchema),
  unreadable: z.number().int().min(1).optional(),
});
export type PrestudyFilm = z.infer<typeof prestudyFilmSchema>;
export type PrestudyCut = z.infer<typeof prestudyCutSchema>;
const prestudyRow = z.object({ prestudyKey: z.unknown().optional(), createDatetime: z.unknown().optional(), sunitName: z.unknown().optional() });
const prestudyCompleted = z.object({ prestudyKey: z.unknown().optional() });
const prestudyRaw = z.object({
  mode: z.literal("list").optional(),
  studentPrestudy: z.array(prestudyRow),
  completed: z.array(prestudyCompleted).nullish(),
  observedAt: z.string().optional(),
});
/** R97: cut a prestudy list answer to `{ at, films, unreadable? }`; no score, person name, sunitKey or file path passes. */
export function cutPrestudy(raw: { studentPrestudy: readonly { prestudyKey?: unknown; createDatetime?: unknown; sunitName?: unknown }[]; completed?: readonly { prestudyKey?: unknown }[] | null | undefined; observedAt?: string | undefined }): PrestudyCut {
  const doneKeys = new Set<string>();
  for (const r of raw.completed ?? []) { const k = prestudyKeyOf(r.prestudyKey); if (k !== null) doneKeys.add(k); }
  const films: PrestudyFilm[] = [];
  let unreadable = 0;
  for (const r of raw.studentPrestudy) {
    const key = prestudyKeyOf(r.prestudyKey), on = prestudyDay(r.createDatetime);
    if (key === null || on === null) { unreadable++; continue; }
    films.push({ key, on, name: cutBytes(typeof r.sunitName === "string" ? r.sunitName.trim() : "", BYTES.title), looked_at: doneKeys.has(key) });
  }
  return { at: typeof raw.observedAt === "string" ? raw.observedAt : "", films, ...(unreadable > 0 ? { unreadable } : {}) };
}
const prestudyAnswer = prestudyRaw.transform((raw) => cutPrestudy(raw));

/** The due notices for `dailyrecord.draft`. edu-ops leaves out an entry of another kind or state without a word (S/dailyrecord-g3.ts:715), so none is written. */
export const memoryFile = z.strictObject({
  lesson_date: day,
  due_notices: z.array(z.strictObject({ id: z.string().min(1), kind: z.literal("parent_notice"), scope: z.enum(["student", "class"]), due: day, lesson_date: day, text: z.string().regex(/\S/), status: z.literal("open") })),
});

/** What an answer means for an exit 0 that is not simply "done". */
export type Verdict = { is: "ok" } | { is: "refused" | "uncertain"; code: string };
const done: Verdict = { is: "ok" };

interface Spec<I extends z.ZodType, A extends z.ZodType> {
  program?: Program;
  /** The value of `command` in a good answer of edu-ops, so that an answer to something else is not taken for this one. */
  command?: string;
  class: OpClass;
  /** The kind that must be unlocked. Reads and drafts have none. */
  effect?: EffectKind;
  input: I;
  argv: (i: z.infer<I>) => string[];
  answer: A;
  judge?: (a: z.infer<A>) => Verdict;
  /** What comes back is for the screen and nowhere else: no store, journal, log, outbox, kept view or file of recordings (R61). */
  screenOnly?: true;
  /** A `local` one that the service may ask for the facts of a job: it reads one file of ours, asks no other side and changes nothing. */
  looks?: true;
  /** Codes that look like a refusal although a write may have begun, beside those of EARLIER_CALL. */
  mayHaveBegun?: readonly string[];
  seen: Seen;
  source: string;
  note: string;
  timeoutS: number;
}
const op = <I extends z.ZodType, A extends z.ZodType>(s: Spec<I, A>): Spec<I, A> => s;
const loose = z.looseObject({});
/** What `reconcile` of a send says of each attempt it knows (S/attempt-ledger.ts). `not_found` comes a minute after the send at the earliest. */
const attempts = z.looseObject({
  status: z.literal("reconciled"), uncertainCount: z.number(),
  attempts: z.array(z.looseObject({ attemptId: z.string(), kind: z.string(), state: z.enum(["not_sent", "uncertain", "confirmed", "not_found", "abandoned"]), reason: z.string().optional(), serverKey: z.string().nullish(), planSha256: z.string().nullish(), abandonSha256: sha.optional() })),
});

const TABLE = {
  // ---- Record -------------------------------------------------------------------------------------------
  "dailyrecord.get": op({
    command: "dailyrecord get", class: "read", input: onDay, argv: (i) => ["dailyrecord", "get", i.student, `--date=${i.day}`, "--for-write"],
    answer: z.looseObject({ records: z.array(z.looseObject({ lessonDate: day, recordStatus: z.enum(["observed", "no_record_on_date", "prior_teacher_scope_forbidden"]) })) }),
    seen: "used", source: "S/cli.ts:2222", timeoutS: 120, note: "Live. No row of that day is exit 0 with no_record_on_date; the record then waits.",
  }),
  "dailyrecord.draft": op({
    command: "dailyrecord draft", class: "read", input: onDay.extend({ notes: file, memory: file.optional(), /** Without it the whole draft is printed and no file is written (S/cli.ts:2132-2161). */ out: file.optional() }),
    argv: (i) => ["dailyrecord", "draft", i.student, `--date=${i.day}`, `--teacher-notes=${i.notes}`, ...opt("--memory-due", i.memory), ...opt("--out", i.out)],
    answer: planned.extend({ out: z.string().optional(), refusals: z.array(z.unknown()), validators: z.unknown(), diff: z.unknown() }),
    seen: "used", source: "S/cli.ts:2091", timeoutS: 180, note: "The fresh plan. Exit 0 also when apply will refuse: look at refusals, validators and an empty diff. The plan holds 15 minutes. `memory` is a file that we write (`memoryFile`); its notices come back as proposals and never stand in the text.",
  }),
  "dailyrecord.check": op({
    command: "dailyrecord check", class: "local", looks: true, input: z.object({ file }), argv: (i) => ["dailyrecord", "check", `--file=${i.file}`],
    answer: z.looseObject({ errors: z.number(), warnings: z.number(), violations: z.array(z.looseObject({ rule: z.string(), severity: z.string(), field: z.string().optional(), line: z.number().optional() })) }), seen: "tested", source: "S/cli.ts:2060", timeoutS: 60,
    note: "The writing rules over a file of fields or a plan, without the LMS. An error is the refusal dailyrecord_rules_failed; a good answer may still hold warnings.",
  }),
  "dailyrecord.apply": op({
    // A save of this very record was begun before: whether by this press is for the look to say.
    mayHaveBegun: ["dailyrecord_attempt_unsettled"],
    command: "dailyrecord apply", class: "effect", effect: "daily_record", input: approved, argv: (i) => ["dailyrecord", "apply", `--plan=${i.plan}`, `--approve=${i.approve}`],
    answer: z.looseObject({ status: z.literal("saved"), readback: z.unknown() }), seen: "used", source: "S/cli.ts:2164", timeoutS: 300,
    note: "Field by field; a part may be saved, then data.fields says which. Single use by a claim file.",
  }),
  "dailyrecord.reconcile": op({
    command: "dailyrecord reconcile", class: "read", input: z.object({ plan: file }), argv: (i) => ["dailyrecord", "reconcile", `--plan=${i.plan}`],
    answer: z.looseObject({ status: z.literal("reconciled"), fields: z.array(z.looseObject({ field: z.string(), outcome: z.enum(["persisted", "not_persisted", "conflict", "unsettled", "settled_before"]), resolutionSha256: sha.optional() })) }),
    seen: "first_use", source: "S/dailyrecord-g3.ts:1524", timeoutS: 180, note: "No uncertain save has ever happened for real.",
  }),
  "dailyrecord.resolve": op({
    command: "dailyrecord reconcile", class: "local", input: approved.extend({ field: z.enum(["progress", "homework", "lessonMemo", "attendance", "dailyTestAssessment", "previousHomeworkAssessment"]), saved: z.boolean() }),
    argv: (i) => ["dailyrecord", "reconcile", `--plan=${i.plan}`, `--resolve=${i.field}`, `--teacher-confirmed=${i.saved ? "persisted" : "not_persisted"}`, `--approve=${i.approve}`],
    answer: z.looseObject({ status: z.literal("resolved") }), seen: "first_use", source: "S/cli.ts:2164", timeoutS: 120, note: "Tells the ledger of edu-ops what he said by `his_word`; without it the field stays blocked there.",
  }),
  // ---- Clinic -------------------------------------------------------------------------------------------
  "clinic.plan": op({
    command: "clinic plan", class: "read",
    input: student.extend({ testing: digits, mode: z.enum(["multiply", "divide"]), count: z.number().int().min(1).max(100), out: file }),
    argv: (i) => ["clinic", "plan", i.student, `--testing-no=${i.testing}`, `--mode=${i.mode}`, `--similar-count=${i.count}`, `--out=${i.out}`],
    answer: clinicPlanned,
    seen: "used", source: "S/cli.ts:3143", timeoutS: 180, note: "A similar clinic. May answer already_persisted without a digest: an earlier save of this test that nobody settled had made a paper; `sameChange` says whether it is this one, and `false` also where that cannot be known. The release installed on 2026-12-24 (4d1f6e8a) does not say it.",
  }),
  "clinic.plan_patterns": op({
    command: "clinic plan", class: "read", input: student.extend({ testing: digits, patterns: file, out: file }),
    argv: (i) => ["clinic", "plan", i.student, `--testing-no=${i.testing}`, "--mode=custom", `--pat-list=${i.patterns}`, `--out=${i.out}`],
    answer: clinicPlanned,
    seen: "used", source: "S/cli.ts:3143", timeoutS: 180, note: "A retest or a chosen mix: the types and how many of each difficulty.",
  }),
  "clinic.plan_wrong": op({
    command: "clinic plan", class: "read", input: student.extend({ course: digits, book: digits, testings: z.array(digits).min(1).max(50), out: file }),
    argv: (i) => ["clinic", "plan", i.student, `--course-key=${i.course}`, `--book-no=${i.book}`, `--testing-nos=${i.testings.join(",")}`, `--out=${i.out}`],
    answer: clinicPlanned,
    seen: "used", source: "S/cli.ts:3143", timeoutS: 180, note: "The wrong items themselves, out of the book.",
  }),
  "clinic.save": op({
    command: "clinic save", class: "effect", effect: "clinic", input: approved, argv: (i) => ["clinic", "save", `--plan=${i.plan}`, `--approve=${i.approve}`],
    answer: z.looseObject({ status: z.literal("saved"), attemptId: z.string(), confirmedItems: z.unknown() }), seen: "used", source: "S/cli.ts:3224", timeoutS: 240,
    note: "attemptId is what pdf.clinic takes. The same approval again gives the first answer again and makes nothing; a new plan is not blocked once the first is settled: the machine's slot is the guard.",
  }),
  "clinic.reconcile": op({
    command: "clinic reconcile", class: "read", input: z.object({ plan: file }), argv: (i) => ["clinic", "reconcile", `--plan=${i.plan}`],
    answer: z.looseObject({ status: z.literal("reconciled"), outcome: z.enum(["persisted", "clear"]), sameChange }), seen: "first_use", source: "S/clinic.ts:637", timeoutS: 180,
    note: "`clear` says only that no attempt is open, not that no paper was made; so it means cannot_tell. `persisted` is the approved clinic only with sameChange.",
  }),
  // ---- Paper and print ----------------------------------------------------------------------------------
  "pdf.clinic": op({
    command: "pdf merge", class: "render", input: z.object({ attempt: z.union([code, z.array(code).min(1).max(10)]), out: file, title }),
    argv: (i) => ["pdf", "merge", `--clinic=${[i.attempt].flat().join(",")}`, "--variant=both", `--title=${i.title}`, `--output=${i.out}`, "--target=pc"],
    answer: z.looseObject({ status: z.string(), pdfs: z.array(z.looseObject({ role: z.string(), outputPath: z.string(), sha256: sha, pages: z.number().nullable() })) }),
    judge: (a) => (a.status === "rendered" ? done : { is: "refused", code: `only_${a.status}` }),
    seen: "used", source: "S/pdf.ts:448", timeoutS: 420, note: "Several clinics of one pupil may go into one file. The answer key is a file of its own; it goes to screen and Drive, never into a print of the pupil. --target=pc, because auto would start a paid machine in the cloud.",
  }),
  "pdf.paper": op({
    command: "pdf merge", class: "render", input: z.object({ paper: digits, out: file, exam: z.enum(["student", "teacher"]).optional() }),
    argv: (i) => ["pdf", "merge", `--paper-no=${i.paper}`, ...opt("--exam-preset", i.exam), `--output=${i.out}`, "--target=pc"],
    answer: z.looseObject({ status: z.string(), pdfs: z.array(z.looseObject({ outputPath: z.string(), sha256: sha, pages: z.number().nullable() })) }),
    judge: (a) => (a.status === "rendered" ? done : { is: "refused", code: `only_${a.status}` }), seen: "used", source: "S/pdf.ts:448", timeoutS: 420, note: "A daily test or an exam, one paper a call.",
  }),
  "pdf.items": op({
    command: "pdf merge", class: "render", input: z.object({ file, exam: z.enum(["student", "teacher"]).optional(), /** Also a sheet of the answers, as a file of its own beside `out`. */ answers: z.literal(true).optional(), title, out: file })
      .refine((i) => !(i.exam && i.answers), { path: ["answers"], message: "an exam has its answers in the copy for the teacher" }),
    argv: (i) => ["pdf", "merge", `--input=${i.file}`, ...opt("--exam-preset", i.exam), ...(i.answers ? ["--variant=both"] : []), `--title=${i.title}`, `--output=${i.out}`, "--target=pc"],
    answer: rendered, judge: wasRendered, seen: "tested", source: "S/pdf.ts:665", timeoutS: 420,
    note: "Exactly the rows of the file, in their order: {exam_list: [...]} of rows of item.rows. An exam wants choice, short answer, written in this order and refuses another. A title with seven digits in a row is refused. With `answers` it makes both files or none (S/pdf.ts:1119), and the answers are those of the rows.",
  }),
  "pdf.clinic_items": op({
    command: "pdf merge", class: "read", input: z.object({ attempt: code }), argv: (i) => ["pdf", "merge", `--clinic=${i.attempt}`, "--dry-run"],
    // Not loose: the answer brings the sheet of answers along, and what this reading says is kept on the paper.
    answer: z.object({ status: z.literal("preview"), studentItem: z.object({ exam_list: z.array(itemRow).min(1) }) }),
    seen: "tested", source: "S/pdf.ts:889", timeoutS: 90, note: "The items of a clinic that the LMS picked, by its attempt and not by a paper number. Out of the copy that clinic.save left on this host; no LMS.",
  }),
  "pdf.report": op({
    command: "pdf report", class: "render", input: z.object({ input: file, out: file, type: z.enum(["course_book", "formative", "cism"]) }),
    argv: (i) => ["pdf", "report", `--input=${i.input}`, `--report-type=${i.type}`, `--output=${i.out}`, "--target=pc"],
    answer: z.looseObject({ status: z.literal("rendered"), outputPath: z.string(), sha256: sha, pages: z.number().nullable() }), seen: "used", source: "S/pdf.ts:68", timeoutS: 300, note: "Without --input it would wait on standard input.",
  }),
  "print.plan": op({
    command: "print plan", class: "local",
    input: onePrinter({ files: z.array(file).min(1).max(40), sides: z.enum(["one-sided", "two-sided-long-edge", "two-sided-short-edge"]), color: z.enum(["color", "monochrome"]), copies: z.number().int().min(1).max(20), out: file, came_out: z.array(z.object({ print: printName, sheets: z.number().int().min(0).max(9999) })).max(40).optional() }),
    argv: (i) => ["print", "plan", ...i.files.map((f) => `--file=${f}`), ...opt("--printer-host", i.printer), ...opt("--printer", i.printer_id), ...(i.came_out ?? []).map((c) => `--came-out=${c.print}=${c.sheets}`), `--sides=${i.sides}`, `--color=${i.color}`, `--copies=${i.copies}`, `--plan-out=${i.out}`],
    answer: planned.extend({ status: z.literal("planned"), totals: z.looseObject({ files: z.number(), pages: z.number(), sheets: z.number() }) }),
    seen: "used", source: "S/cli.ts:3263", timeoutS: 180, note: "totals.sheets is what he approves. Without --printer-host it would take the default printer (S/print.ts:153), so the address is required; it comes from the settings of the host; the installed release knows neither the id nor came_out. While an earlier print of the same papers on another printer is unclear, it refuses with print_earlier_unclear and names that print; his count goes into came_out.",
  }),
  "print.apply": op({
    command: "print apply", class: "effect", effect: "print", input: onePrinter({ plan: file, approve: sha }), argv: (i) => ["print", "apply", `--plan=${i.plan}`, `--approve=${i.approve}`, ...opt("--printer-host", i.printer)],
    answer: z.looseObject({ status: z.enum(["printed", "incomplete"]), stoppedAt: z.looseObject({ reasonCode: z.string() }).optional(), papers: printPapers }),
    judge: (a) => a.status === "printed" ? done
      : a.papers.every((p) => p.state === "not_sent" && p.printed === "no") ? { is: "refused", code: a.stoppedAt?.reasonCode ?? "print_not_sent" }
      : { is: "uncertain", code: a.stoppedAt?.reasonCode ?? "print_incomplete" },
    seen: "used", source: "S/print.ts:1414", timeoutS: 1500, note: "Exit 0 also for a print that stopped half-way. It compares its own printer with that of the plan, so the address goes with it (S/print.ts:1425); a plan made with an id holds the address itself, and the id is asked for here only so that nobody forgets the address of the other kind. --resend-uncertain is not offered: it can print twice without a new approval.",
  }),
  "print.status": op({
    command: "print status", class: "local", input: z.object({ batch: sha.optional(), printer }), argv: (i) => ["print", "status", ...opt("--batch", i.batch), `--printer-host=${i.printer}`],
    answer: z.looseObject({ batches: z.array(z.looseObject({ state: z.enum(["open", "stopped", "completed"]) })) }), seen: "used", source: "S/print.ts:1634", timeoutS: 90, note: "Progress while print.apply runs; without a batch the last 20, which the runner compares with the store after a restore. It reads the queue of this host alone, which nobody brings up to date once print.apply is dead: whether a print has ended is asked by print.at_printer.",
  }),
  "print.at_printer": op({
    // --printer is a switch here and asks the printer itself (S/print.ts:1677).
    command: "print status", class: "read", input: z.object({ batch: sha.optional(), printer: printer.optional() }).refine((i) => i.batch !== undefined || i.printer !== undefined, { path: ["printer"], message: "a batch or an address" }),
    argv: (i) => ["print", "status", ...opt("--batch", i.batch), "--printer", ...opt("--printer-host", i.printer)],
    // An answer without a list of the jobs must say why; else "no open job" would be read out of silence.
    answer: z.union([
      z.looseObject({ batchUnknown: z.string() }),
      z.looseObject({ printerOfBatch: z.looseObject({ is: z.literal("another") }) }),
      z.looseObject({
        batches: z.array(z.looseObject({ batch_sha: sha, jobs: z.array(z.looseObject({ state: z.string(), ippJobId: z.number().nullable() })) })),
        printerJobs: z.looseObject({ notCompleted: z.array(z.looseObject({ jobId: z.number(), name: z.string().nullable() })) }),
        printerOfBatch: z.looseObject({ is: z.enum(["same", "not_known"]) }).optional(),
      }),
    ]),
    seen: "first_use", source: "S/print.ts:1634", timeoutS: 90, note: "The jobs AT the printer (R51). With a batch it asks at the address that batch went to; without one only an address says which printer is meant. A job of somebody else has no name. A printer that is away is a refusal with `away`, never an empty list.",
  }),
  "print.printers": op({
    command: "print printers", class: "read", input: z.object({}), argv: () => ["print", "printers"],
    answer: z.looseObject({ status: z.literal("listed"), printers: z.array(z.looseObject({ id: z.string().nullable(), name: z.string().nullable(), usable: z.boolean(), whyNot: z.looseObject({ code: z.string() }).nullable(), twoSided: z.boolean().nullable(), color: z.boolean().nullable(), ink: z.array(z.looseObject({ name: z.string(), percent: z.number().nullable() })).optional() })), notAsked: z.number().optional() }),
    seen: "first_use", source: "S/printers.ts:248", timeoutS: 60, note: "What the PC reaches now, in at most ten seconds; the printer of the setting is in it also when it is away. One without an id can be named only by an address of this host. `null` in twoSided or color: it did not say.",
  }),
  // ---- What the parent gets -----------------------------------------------------------------------------
  "studyreport.plan": op({
    command: "studyreport plan", class: "read", input: onDay.extend({ total: z.enum(["A+", "A", "B", "C"]), fields: file.optional(), out: file }),
    argv: (i) => ["studyreport", "plan", `--date=${i.day}`, `--student=${i.student}`, `--total-eval=${i.total}`, ...opt("--report-input", i.fields), `--out=${i.out}`],
    answer: planned.extend({ form: z.record(z.string(), z.unknown()), warnings: z.unknown() }), seen: "used", source: "S/cli.ts:2366", timeoutS: 180,
    note: "Only homework 4 and daily test 0 are translated by code; any other code answers report_field_needs_teacher and he picks the word. Overwrites --out silently: give each plan its own name.",
  }),
  "studyreport.save": op({
    command: "studyreport save", class: "effect", effect: "study_report", input: approved, argv: (i) => ["studyreport", "save", `--plan=${i.plan}`, `--approve=${i.approve}`],
    answer: z.looseObject({ status: z.literal("saved"), reportSeq: z.union([z.string(), z.number()]) }), seen: "first_use", source: "S/cli.ts:2402", timeoutS: 240,
    mayHaveBegun: ["study_report_already_created"],
    note: "Creates the report, tells nobody. Its ledger refuses a second send of the same pupil and day until the first is settled; those refusals say that a report may be there.",
  }),
  "studyreport.reconcile": op({
    command: "studyreport reconcile", class: "read", input: onDay, argv: (i) => ["studyreport", "reconcile", `--date=${i.day}`, `--student=${i.student}`],
    answer: attempts, seen: "first_use", source: "S/cli.ts:2432", timeoutS: 180, note: "The look after studyreport.save, without the plan. An empty list says that no send of that day is open, not that no report is there.",
  }),
  "studyreport.abandon": op({
    command: "studyreport reconcile", class: "local", input: onDay.extend({ attempt: attemptId, approve: sha }), argv: (i) => ["studyreport", "reconcile", `--date=${i.day}`, `--student=${i.student}`, `--abandon=${i.attempt}`, `--approve=${i.approve}`],
    answer: attempts, seen: "first_use", source: "S/cli.ts:2432", timeoutS: 180, note: "Tells the ledger of edu-ops his word that no report is there; the digest is the one the last look printed.",
  }),
  "studyreport.view": op({
    command: "studyreport view", class: "read", input: onDay.extend({ report: digits, teacher: digits, record: digits, membership: digits, out: file }),
    argv: (i) => ["studyreport", "view", `--report-seq=${i.report}`, `--get=${reportWindow(i)}`, `--out=${i.out}`],
    answer: z.looseObject({ reportSeq: z.string(), httpStatus: z.literal(200), sha256: sha, bytes: z.number() }), seen: "used", source: "S/cli.ts:2474", timeoutS: 120, note: "The report as it lies there, with every text the parent reads, into a new file. The numbers come from dailyrecord.get.",
  }),
  "alimtalk.plan": op({
    command: "alimtalk plan", class: "read", input: onDay.extend({ out: file }), argv: (i) => ["alimtalk", "plan", `--date=${i.day}`, `--student=${i.student}`, `--out=${i.out}`],
    answer: planned.extend({ mode: z.literal("immediate"), targetCount: z.literal(1) }), seen: "used", source: "S/cli.ts:2533", timeoutS: 180,
    note: "alimtalk_already_sent says that the page of this very report names a message; alimtalk_other_notice_unexplained says that the list has another message of this pupil since the day of the report that nothing explains. That neither is said proves nothing after an uncertain send (R14). One pupil a message (his, M1). --allow-resend, --other-notice and --reserve are not offered: the first passes every guard against a second message, the second is his word about one row of the list, for which the page has no question yet, and the third would go out when nobody looks.",
  }),
  "alimtalk.send": op({
    command: "alimtalk send", class: "effect", effect: "alimtalk", input: approved, argv: (i) => ["alimtalk", "send", `--plan=${i.plan}`, `--approve=${i.approve}`],
    answer: z.looseObject({ dispatch: z.looseObject({ status: z.string(), reasonCode: z.string().optional() }) }),
    mayHaveBegun: ["alimtalk_already_sent"],
    judge: (a) => (a.dispatch.status === "sent_confirmed" ? done : { is: "uncertain", code: a.dispatch.reasonCode ?? a.dispatch.status }),
    seen: "first_use", source: "S/cli.ts:2597", timeoutS: 240,
    note: "Goes out at once, no way back; the 60 seconds are ours, before this call, and `alimtalk cancel` (for a reserved one) is not in this table. The page and the whole list are read again right before the one send; a list that is cut is a refusal then, and nothing went out. One approval is one message in the ledger of edu-ops too. The LMS chooses who receives, no code shows it.",
  }),
  "alimtalk.reconcile": op({
    command: "alimtalk reconcile", class: "read", input: z.object({ day }), argv: (i) => ["alimtalk", "reconcile", `--date=${i.day}`],
    answer: attempts, seen: "first_use", source: "S/cli.ts:2651", timeoutS: 300,
    note: "The look after alimtalk.send, for all messages about reports of this day at once. It closes what it finds and lists afterwards only what is open and the newest closed one, so one answer serves every uncertain message of the day (R14). While the list of messages cannot be read back to the day of the send (`alimtalk_list_cut`) an attempt stays uncertain and has no digest.",
  }),
  "alimtalk.abandon": op({
    command: "alimtalk reconcile", class: "local", input: z.object({ day, attempt: attemptId, approve: sha }), argv: (i) => ["alimtalk", "reconcile", `--date=${i.day}`, `--abandon=${i.attempt}`, `--approve=${i.approve}`],
    answer: attempts, seen: "first_use", source: "S/cli.ts:2651", timeoutS: 300, note: "Tells the ledger of edu-ops his word that this one message is not there. The digest is the one of the last look; it is printed only a minute or more after the send, and not while the list is cut (R38).",
  }),
  "alimtalk.list": op({
    command: "alimtalk list", class: "read", input: onDay, argv: (i) => ["alimtalk", "list", i.student, `--since=${i.day}`, `--end-date=${i.day}`, "--fresh"],
    answer: z.looseObject({ rows: z.array(z.looseObject({ status: z.enum(["sent", "scheduled", "cancelled"]) })) }), seen: "used", source: "S/cli.ts:2515", timeoutS: 120,
    note: "By the day of sending. Rows the LMS cannot tie to a pupil are left out and only counted (unassignedRows), so no row proves nothing; the look after a send is alimtalk.reconcile.",
  }),
  // ---- Exam ---------------------------------------------------------------------------------------------
  "exam.draft": op({
    command: "exam draft", class: "local", input: z.object({ name: title, kind: z.enum(["1161", "1260", "1180", "1261", "1162", "1163", "1550", "1190", "2030"]), candidates: file, out: file }),
    argv: (i) => ["exam", "draft", `--test-name=${i.name}`, `--test-gubun=${i.kind}`, `--candidates=${i.candidates}`, "--preserve-order", `--out=${i.out}`],
    answer: loose, seen: "used", source: "S/cli.ts:2710", timeoutS: 120, note: "The candidates file is written by the job from exam_slot; no command of edu-ops makes it.",
  }),
  "exam.pool_plan": op({
    command: "exam pool-save", class: "local", input: z.object({ draft: file, title, out: file }), argv: (i) => ["exam", "pool-save", `--draft=${i.draft}`, `--title2=${i.title}`, "--dry-run", `--plan-out=${i.out}`],
    answer: planned, seen: "used", source: "S/cli.ts:2784", timeoutS: 120, note: "1 to 60 items (MAX_POOL_ITEMS); the release installed on 2026-12-24 takes exactly 24 and refuses every other number. A row needs the key of its lecture (outerLectureKey) and is sbj or des (S/exam.ts:719).",
  }),
  "exam.pool_save": op({
    command: "exam pool-save", class: "effect", effect: "exam_paper", input: approved.extend({ draft: file, title, journal: file }),
    argv: (i) => ["exam", "pool-save", `--draft=${i.draft}`, `--title2=${i.title}`, `--plan=${i.plan}`, `--approve=${i.approve}`, `--dispatch-out=${i.journal}`],
    answer: z.looseObject({ result: z.looseObject({ status: z.literal("created_readback_verified"), poolNo: z.union([z.string(), z.number()]) }) }), mayHaveBegun: ["exam_pool_already_saved"],
    seen: "first_use", source: "S/cli.ts:2784", timeoutS: 300, note: "Its ledger refuses a second pool of the same content until the first is settled. Always with --plan, or the approval never ends.",
  }),
  "exam.pools": op({
    command: "paper pools", class: "read", input: z.object({ title }), argv: (i) => ["paper", "pools", `--query=${i.title}`, "--fresh"], answer: loose, seen: "used", source: "S/cli.ts:1901", timeoutS: 120, note: "The pools by title. The look after a save is exam.reconcile.",
  }),
  "exam.save_plan": op({
    command: "exam save", class: "local", input: z.object({ draft: file, out: file }), argv: (i) => ["exam", "save", `--draft=${i.draft}`, "--dry-run", `--plan-out=${i.out}`], answer: planned, seen: "used", source: "S/cli.ts:2762", timeoutS: 120, note: "Refuses a total other than 100 points.",
  }),
  "exam.save": op({
    command: "exam save", class: "effect", effect: "exam_paper", input: approved.extend({ draft: file }), argv: (i) => ["exam", "save", `--draft=${i.draft}`, `--plan=${i.plan}`, `--approve=${i.approve}`],
    answer: z.looseObject({ result: z.looseObject({ status: z.literal("saved_unassigned"), paperNo: z.union([z.string(), z.number()]) }) }),
    mayHaveBegun: ["exam_paper_already_saved", "wire_hash_mismatch", "academy_transport_failed", "check_munhang_unreadable", ...[1, 2, 3, 4, 5, 6, 7].map((n) => `check_munhang_${n}`)],
    seen: "first_use", source: "S/cli.ts:2762", timeoutS: 300, note: "Three calls; some refusals come after a paper number was taken. Its ledger refuses a second paper of the same content until the first is settled.",
  }),
  "exam.assign_plan": op({
    command: "exam assign", class: "local", input: z.object({ paper: digits, name: title, items: z.number().int().min(1).max(MAX_EXAM_ITEMS), targets: file, start: z.string().regex(/^[0-9-]{10} [0-9:]{5}$/), end: z.string().regex(/^[0-9-]{10} [0-9:]{5}$/), minutes: z.number().int().min(1).max(300), out: file }),
    argv: (i) => ["exam", "assign", `--paper-no=${i.paper}`, `--test-name=${i.name}`, `--munhang-count=${i.items}`, `--targets=${i.targets}`, `--start=${i.start.replace(" ", "T")}`, `--end=${i.end.replace(" ", "T")}`, `--minutes=${i.minutes}`, "--dry-run", `--plan-out=${i.out}`],
    answer: planned, seen: "tested", source: "S/cli.ts:2809", timeoutS: 120, note: "Single pupils only, at most 40; edu-ops wants a T between day and time (monthlyExamCuration.ts, parseLocalDateTime).",
  }),
  "exam.assign": op({
    command: "exam assign", class: "effect", effect: "exam_assign", input: approved, argv: (i) => ["exam", "assign", `--plan=${i.plan}`, `--approve=${i.approve}`],
    answer: z.looseObject({ result: z.looseObject({ status: z.literal("assigned_confirmed") }) }), mayHaveBegun: ["assign_duplicate"], seen: "first_use", source: "S/cli.ts:2809", timeoutS: 240, note: "Never used for real, and nothing takes an assignment back. assign_duplicate: the pupil has this paper already, perhaps from us.",
  }),
  "exam.reconcile": op({
    command: "exam reconcile", class: "read", input: z.object({ plan: file.optional(), lost: z.literal(true).optional() }).refine((i) => !(i.plan && i.lost), { path: ["lost"], message: "a plan or a lost one" }),
    argv: (i) => ["exam", "reconcile", ...opt("--plan", i.plan), ...(i.lost ? ["--plan-lost"] : [])],
    answer: attempts, seen: "first_use", source: "S/cli.ts:2857", timeoutS: 180, note: "The look after each send of an exam. Without a plan it lists the open attempts of the exam and reads nothing; `lost` (--plan-lost) says that the plan cannot be written again, and only then each has its digest.",
  }),
  "exam.abandon": op({
    command: "exam reconcile", class: "local", input: z.object({ plan: file.optional(), lost: z.literal(true).optional(), attempt: attemptId, approve: sha }).refine((i) => (i.plan === undefined) !== (i.lost === undefined), { path: ["plan"], message: "a plan or a lost one" }),
    argv: (i) => ["exam", "reconcile", ...opt("--plan", i.plan), ...(i.lost ? ["--plan-lost"] : []), `--abandon=${i.attempt}`, `--approve=${i.approve}`],
    answer: attempts, seen: "first_use", source: "S/cli.ts:2857", timeoutS: 180, note: "Tells the ledger of edu-ops his word that nothing is there.",
  }),
  "paper.show": op({
    command: "paper", class: "read", input: z.object({ paper: digits, fresh: z.boolean().optional() }), argv: (i) => ["paper", i.paper, ...(i.fresh ? ["--fresh"] : [])], answer: loose, seen: "used", source: "S/cli.ts:1965", timeoutS: 120, note: "Items of a paper, cache first without `fresh`; also the look after exam.save when a paper number is known.",
  }),
  "paper.search": op({
    command: "paper search", class: "read",
    input: z.object({ unit: title.optional(), query: title.optional(), kind: z.enum(["server_dt_zt", "book_linked", "server_unit_test", "certification", "monthly_exam", "daily_test", "unclassified"]).optional(), grade: title.optional() }),
    argv: (i) => ["paper", "search", ...opt("--unit", i.unit), ...opt("--query", i.query), ...opt("--kind", i.kind), ...opt("--grade", i.grade)],
    answer: z.looseObject({ matches: z.array(paperOf.extend({ kind: z.string(), title: z.string(), subTitle: z.string(), itemCount: z.number(), difficulties: z.array(z.number()) })), totalMatched: z.number(), truncated: z.boolean() }),
    seen: "tested", source: "S/cli.ts:1921", timeoutS: 60, note: "Only the papers that the cache of edu-ops has read before, without the LMS: none found says nothing about the LMS. At most 50, then `truncated`.",
  }),
  "paper.set": op({
    command: "paper set", class: "read", input: z.object({ paper: digits }), argv: (i) => ["paper", "set", i.paper],
    answer: z.looseObject({ paperNo: z.string(), kind: z.string(), title: z.string(), subTitle: z.string(), set: z.array(paperOf.extend({ items: z.number() })), notFound: z.array(z.string()) }),
    seen: "tested", source: "S/cli.ts:1866", timeoutS: 300, note: "The papers of the same title around a known one, up to eight numbers on each side, the known one among them. A paper that is not cached is read from the LMS.",
  }),
  "item.rows": op({
    command: "item-bank lectures", class: "read", input: z.object({ items: keys }), argv: (i) => ["item-bank", "lectures", ...i.items],
    answer: z.looseObject({ items: z.array(z.looseObject({ lectureKey: z.string() })), totalCount: z.number() }), seen: "tested", source: "S/cli.ts:3504", timeoutS: 180,
    note: "The whole print row of each item, for pdf.items, `answer` among its fields. Sorted by key and not in the order asked; an unknown key fails the call (nativePaperReadProtocol.ts:186). The LMS client takes at most 24 a call (`rowCalls`).",
  }),
  "item.answers": op({
    command: "items", class: "read", screenOnly: true, input: z.object({ items: keys }), argv: (i) => ["items", ...i.items],
    answer: z.looseObject({ answers: z.array(z.looseObject({ label: z.string(), answerLiteral: z.string().nullable() })), notFoundLabels: z.array(z.string()) }), seen: "tested", source: "S/readers.ts:2329", timeoutS: 180,
    note: "The answers for marking, live or from the cache of edu-ops. One without an answer has null or stands in notFoundLabels.",
  }),
  "item_bank.find": op({
    command: "item-bank find", class: "read", input: named(z.object(SEARCH), ["unit", "types", "like"]), argv: (i) => ["item-bank", "find", ...searched(i)], answer: found,
    seen: "tested", source: "S/cli.ts:3421", timeoutS: 60,
    note: "Which items of a unit or of types, from the cache alone and without the LMS. With `student` it leaves out what he met and lists it in `leftOut`; `met` is \"not known\" as long as his history is not read whole. What the cache lacks stands in `missing`, never as `no such item`.",
  }),
  "item_bank.fill": op({
    // Up to ten pages of the item bank and the texts of what is shown. It writes nothing on the LMS.
    command: "item-bank find", class: "read", input: named(z.object({ ...SEARCH, limit: z.number().int().min(50).max(100) }).omit({ unit: true }), ["types", "like"]), argv: (i) => ["item-bank", "find", ...searched(i), "--fill", `--fill-limit=${i.limit}`],
    answer: found.extend({ fill: z.looseObject({ limit: z.number(), fetchedItems: z.number(), left: z.looseObject({ items: z.number() }) }) }),
    seen: "tested", source: "S/item-find.ts:466", timeoutS: 600, note: "The same answer after fetching the missing pages of the named types into the cache, by his press only. A whole unit is refused there (fill_type_required). `fill.left` is what one more press would fetch.",
  }),
  // ---- CISM ---------------------------------------------------------------------------------------------
  "cism.get": op({ command: "cism get", class: "read", input: z.object({ day }), argv: (i) => ["cism", "get", `--date=${i.day}`], answer: loose, seen: "used", source: "S/cli.ts:2259", timeoutS: 120, note: "The week as it stands." }),
  "cism.plan": op({
    command: "cism plan", class: "read", input: z.object({ day, input: file, out: file }), argv: (i) => ["cism", "plan", `--date=${i.day}`, `--input=${i.input}`, `--out=${i.out}`], answer: planned, seen: "tested", source: "S/cli.ts:2273", timeoutS: 180,
    note: "1 to 80 fields, each with evidence; a filled number field cannot be changed.",
  }),
  "cism.save": op({
    command: "cism save", class: "effect", effect: "cism", input: approved, argv: (i) => ["cism", "save", `--plan=${i.plan}`, `--approve=${i.approve}`],
    // Another write of one of these fields was begun and is not settled (S/cism.ts:871).
    mayHaveBegun: ["cism_uncertain_dispatch"],
    answer: z.looseObject({ status: z.literal("persisted"), results: z.array(z.unknown()) }), seen: "first_use", source: "S/cli.ts:2297", timeoutS: 600, note: "One call a field; stops at the first that is not proven. Never used for real by edu-ops.",
  }),
  "cism.reconcile": op({
    command: "cism reconcile", class: "read", input: z.object({ plan: file.optional(), day: day.optional() }).refine((i) => (i.plan === undefined) !== (i.day === undefined), { path: ["plan"], message: "a plan or a day" }),
    argv: (i) => ["cism", "reconcile", ...opt("--plan", i.plan), ...opt("--date", i.day)],
    answer: z.looseObject({ status: z.literal("reconciled"), uncertainCount: z.number(), dispatches: z.array(z.looseObject({ fieldName: z.string(), dispatchFile: z.string(), planSha256: z.string().nullable(), status: z.enum(["persisted", "uncertain", "abandoned"]), abandonSha256: sha.optional() })) }), seen: "first_use", source: "S/cli.ts:2315", timeoutS: 180,
    note: "By a plan it lists the fields of that plan, by a day those of the week; only fields whose call was begun, also by other plans. A field of ours that is not in the list was never sent (S/cism.ts:1040-1091).",
  }),
  "cism.abandon": op({
    command: "cism reconcile", class: "local", input: z.object({ plan: file.optional(), day: day.optional(), attempt: z.string().regex(/^[0-9A-Za-z][0-9A-Za-z._-]{20,199}$/, "a dispatch file"), approve: sha }).refine((i) => (i.plan === undefined) !== (i.day === undefined), { path: ["plan"], message: "a plan or a day" }),
    argv: (i) => ["cism", "reconcile", ...opt("--plan", i.plan), ...opt("--date", i.day), `--abandon=${i.attempt}`, `--approve=${i.approve}`],
    answer: z.looseObject({ status: z.literal("reconciled") }), seen: "first_use", source: "S/cli.ts:2315", timeoutS: 180, note: "Tells the ledger of edu-ops his word that a field was not saved.",
  }),
  // ---- Reports and Drive --------------------------------------------------------------------------------
  "report.book": op({
    command: "report book", class: "read", input: student.extend({ course: digits, book: digits, out: file }), argv: (i) => ["report", "book", i.student, `--course-key=${i.course}`, `--book-no=${i.book}`, `--out=${i.out}`],
    answer: loose, seen: "used", source: "S/cli.ts:3349", timeoutS: 180, note: "The input of pdf.report. Nothing here stops a report with sections missing; the job does.",
  }),
  "report.formative": op({ command: "report formative", class: "read", input: student.extend({ testing: digits, out: file }), argv: (i) => ["report", "formative", i.student, `--testing-no=${i.testing}`, `--out=${i.out}`], answer: loose, seen: "used", source: "S/cli.ts:3366", timeoutS: 180, note: "The LMS chooses the type of the report." }),
  "drive.upload": op({
    program: "academy-gdrive-upload", class: "effect", effect: "drive", input: z.object({ file, name: title, title, version: code, day }),
    argv: (i) => ["--kind", "student_paper", "--file", i.file, "--student", i.name, "--title", i.title, "--version", i.version, "--date", i.day],
    answer: z.looseObject({ status: z.literal("uploaded"), driveFileId: z.string(), sha256: sha }), seen: "first_use", source: "modules/academy-workbench/tools/edu-ops/scripts/academy-gdrive-upload.ts", timeoutS: 750,
    note: "Finds the folder by the pupil's name, so the name is an argument here and must not be logged. Source below the artifacts directory or /tmp, not where the worker writes. An equal name is refused, the content is not compared.",
  }),
  "drive.upload_class": op({
    program: "academy-gdrive-upload", class: "effect", effect: "drive", input: z.object({ file, folder, title, version: code }),
    argv: (i) => ["--kind", "class_pdf", "--file", i.file, "--folder", i.folder, "--title", i.title, "--version", i.version],
    answer: z.looseObject({ status: z.literal("uploaded"), driveFileId: z.string(), sha256: sha }), seen: "first_use", source: "modules/academy-workbench/tools/edu-ops/scripts/academy-gdrive-upload.ts", timeoutS: 750,
    note: "A file of the class or of the teacher, below the folder of the papers. His own copy, with the answers, goes into a folder of its own: the program does not look into the file.",
  }),
  // ---- Reads for the board ------------------------------------------------------------------------------
  "read.roster": op({ command: "student", class: "read", input: z.object({}), argv: () => ["student", "list"], answer: loose, seen: "used", source: "S/cli.ts:1700", timeoutS: 120, note: "The pupils of his classes." }),
  "read.student": op({ command: "student", class: "read", input: student.extend({ course: digits.optional() }), argv: (i) => ["student", "show", i.student, "--units", ...opt("--course-key", i.course)], answer: loose, seen: "used", source: "S/cli.ts:1700", timeoutS: 180, note: "Courses and units, with the unit keys of the LMS; at most 8 courses." }),
  "read.brief": op({ command: "brief", class: "read", input: onDay, argv: (i) => ["brief", i.student, `--date=${i.day}`], answer: loose, seen: "used", source: "S/cli.ts:1730", timeoutS: 180, note: "wrongItems is a history; what is still open only our store knows." }),
  "read.tests": op({ command: "assessments", class: "read", input: student.extend({ since: day, fresh: z.boolean().optional() }), argv: (i) => ["assessments", i.student, `--since=${i.since}`, "--items", ...(i.fresh ? ["--fresh"] : [])], answer: loose, seen: "used", source: "S/cli.ts:1794", timeoutS: 300, note: "Without `fresh` the cache may answer, and says so (cache.hit). At most 50 tests a call with their items. Never an --end-date before today." }),
  "read.tests_fill": op({
    command: "assessments", class: "read", input: student.extend({ since: day.optional() }), argv: (i) => ["assessments", `--student-key=${i.student}`, ...opt("--since", i.since), "--fill"],
    answer: z.looseObject({ sittings: z.number(), sittingsWithItems: z.number(), firstClassDay: z.string() }), seen: "tested", source: "S/readers.ts:2005", timeoutS: 1800,
    note: "His whole history into the cache in one run, so that a search can say what he has not met. Counts come back, no rows; days that are still unread stand in daysNotRead. Up to today always: it takes no end.",
  }),
  "read.sections": op({ command: "textbook-results", class: "read", input: student.extend({ course: digits, book: digits, fresh: z.boolean().optional() }), argv: (i) => ["textbook-results", i.student, `--course-key=${i.course}`, `--book-no=${i.book}`, "--items", ...(i.fresh ? ["--fresh"] : [])], answer: loose, seen: "used", source: "S/cli.ts:1754", timeoutS: 300, note: "Without `fresh` the cache may answer, and says so (cache.hit). At most 20 sections a call." }),
  "read.prestudy": op({
    command: "prestudy", class: "read", input: student.extend({ fresh: z.boolean().optional() }),
    argv: (i) => ["prestudy", `--student-key=${i.student}`, "--status=all", "--json", ...(i.fresh ? ["--fresh"] : [])],
    answer: prestudyAnswer, seen: "first_use", source: "S/cli.ts:2125", timeoutS: 120,
    note: "Without `fresh` the cache may answer (10 min, S/cache.ts:440), and says so (cache.hit). Answer is cut to { at, films, unreadable? } with no score, person name, sunitKey or file path (R97).",
  }),
  "read.catalog": op({ command: "catalog", class: "read", input: z.object({ book_code: code }), argv: (i) => ["catalog", `--book-code=${i.book_code}`], answer: loose, seen: "used", source: "S/cli.ts:2010", timeoutS: 90, note: "The structure of an edition, without a call to the LMS." }),
} as const;

export type OpId = keyof typeof TABLE;
export type OpInput<K extends OpId> = z.input<(typeof TABLE)[K]["input"]>;
type AnySpec = Spec<z.ZodType, z.ZodType>;
const spec = (id: string): AnySpec | undefined => (Object.hasOwn(TABLE, id) ? (TABLE as unknown as Record<string, AnySpec>)[id] : undefined);

export const OP_IDS = Object.keys(TABLE) as OpId[];
/** What everybody may know of an operation. The maker of its arguments stays in this file. */
export function describeOp(id: OpId): { program: Program; class: OpClass; effect: EffectKind | null; seen: Seen; source: string; note: string; timeoutS: number; screenOnly: boolean; looks: boolean } {
  const s = spec(id)!;
  return { program: s.program ?? "edu-ops", class: s.class, effect: s.effect ?? null, seen: s.seen, source: s.source, note: s.note, timeoutS: s.timeoutS, screenOnly: s.screenOnly ?? false, looks: s.looks ?? false };
}

export type Built = { ok: true; program: Program; argv: string[]; timeoutS: number } | { ok: false; code: "unknown_operation" | "kind_locked" | "input_invalid"; field: string };

/**
 * The only way to an argument list. An effect needs its kind among the unlocked ones: the caller puts it there only when
 * `sql_gate` lets this very effect go and the host setting `effects` is on (R17).
 */
export function buildArgv(id: string, input: unknown, unlocked: ReadonlySet<EffectKind>): Built {
  const s = spec(id);
  if (!s) return { ok: false, code: "unknown_operation", field: id };
  if (s.class === "effect" && !(s.effect && unlocked.has(s.effect))) return { ok: false, code: "kind_locked", field: s.effect ?? id };
  const parsed = s.input.safeParse(input);
  if (!parsed.success) return { ok: false, code: "input_invalid", field: parsed.error.issues[0]?.path.join(".") ?? "" };
  return { ok: true, program: s.program ?? "edu-ops", argv: s.argv(parsed.data), timeoutS: s.timeoutS };
}

// ---- What an answer means -------------------------------------------------------------------------------

export interface Ended {
  /** null when the process was killed or ran out of time. */
  exit: number | null;
  stdout: string;
  stderr: string;
}
/** A print of the same papers of which nobody knows what came out, and how many sheets it had. */
export interface EarlierPrint { print: string; sheets: number }
export type Outcome =
  | { is: "ok"; data: unknown; /** True unless `cache` proves a live read (`hit: false`, `source: "lms_live"`); always checked for `read.tests` and `read.sections`. */ copy?: true }
  /** Proven: nothing happened. `away`: the other side gave no answer at all, so for a reading this says nothing; ask again. `items`: the items the refusal is about. */
  | { is: "refused"; code: string; away?: true; items?: string[]; /** With print_earlier_unclear: the prints he must count, for `came_out`. */ earlier?: EarlierPrint[]; /** What the refusal says beside its code, of the members that the answer of the operation names. */ data?: Record<string, unknown> }
  /** Nothing happened, because the world is not what the plan was made on: show both, he presses again. */
  | { is: "drift"; code: string }
  /** It may have happened: from now on only looking. */
  | { is: "uncertain"; code: string }
  /** Nothing happened, someone else holds the account or the printer: the same call again, a little later. */
  | { is: "busy"; code: string };

/**
 * Refusals that speak of an earlier call of the same thing: no answer to THIS call says what became of that one, and it may have been
 * ours. So for every effect they mean "only look" (R19). `dispatch_fenced` is what a message gets where the host keeps the older ledger.
 */
export const EARLIER_CALL: readonly string[] = ["reconcile_blocks_retry", "approval_already_used", "dispatch_fenced"];
export const BUSY_CODES: readonly string[] = ["owner_account_busy", "print_queue_busy", "cism_save_busy", "attempt_already_open", "pc_busy"];
export const DRIFT_CODES: readonly string[] = [
  "dailyrecord_drift", "cism_report_drift", "cism_wire_drift", "report_target_drift", "wire_hash_mismatch",
  "print_file_changed", "print_raster_changed", "print_printer_changed", "approval_expired",
];
/** Unavailable with exit 3, but known to come before any write. All other such codes of an effect are uncertain. */
export const BEFORE_ANY_WRITE: readonly string[] = [
  "authentication_required", "lms_credentials_unavailable", "worker_spawn_failed", "worker_entry_missing", "ledger_unavailable",
  "clinic_source_failed", "source_http_failed", "no_record_on_date", "study_report_not_created", "report_control_missing",
  // `alimtalk send` reads the list and the page anew before its one request; what fails in the readings after it is `unverified` (dailyReportAlimtalkProtocol.ts:1810-1888).
  "alimtalk_list_unreadable", "alimtalk_target_page_unreadable",
];
/** Unavailable by its status, but an answer: the LMS was asked and has no such thing. */
const SAYS_NO: readonly string[] = ["no_record_on_date", "study_report_not_created", "student_not_found"];
/** Drive says exit 1 for everything; these come before the copy (academy-gdrive-upload.ts). */
const DRIVE_BEFORE = /^(source_|gdrive_folders_config_|usage$|duplicate_option$|paper_file_before_use_date$|drive_file_exists$)|_(required|invalid)$/;

const envelope = z.looseObject({ ok: z.boolean(), status: z.string(), command: z.string().optional(), reasonCode: z.string().optional(), checked: z.unknown().optional(), cache: z.unknown().optional(), data: z.unknown().optional(), nothingWritten: z.boolean().optional() });
const PROVEN_LIVE = z.looseObject({ hit: z.literal(false), source: z.literal("lms_live") });
const REPORTS_CACHE: ReadonlySet<OpId> = new Set(["read.tests", "read.sections", "read.prestudy"]);

/** `<print>: <files> (<n> sheets)`, one for each (S/print.ts:889). Read whole or not at all, so that he is never asked about half of them. */
function earlierOf(checked: unknown): EarlierPrint[] | null {
  const lines = z.array(z.string()).min(1).safeParse(checked).data?.map((l) => /^([0-9a-f]{12}-[0-9]{1,3}-[0-9a-f]{4}): .* \(([0-9]+) sheets\)$/s.exec(l));
  return lines?.every((m) => m !== null) ? lines.map((m) => ({ print: m![1]!, sheets: Number(m![2]) })) : null;
}

/** One judge for every answer. An effect whose answer cannot be read is uncertain, never refused. */
/** The members of `v` that the schema names and allows, and nothing else; undefined: none. */
function membersOf(schema: z.ZodType, v: unknown): unknown {
  const def = (schema as unknown as { _zod: { def: { type: string; shape?: Record<string, z.ZodType>; element?: z.ZodType; innerType?: z.ZodType } } })._zod.def;
  if (def.innerType) return membersOf(def.innerType, v);
  if (def.shape) {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
    const got = Object.entries(def.shape).flatMap(([k, s]) => { const x = Object.hasOwn(v, k) ? membersOf(s, (v as Record<string, unknown>)[k]) : undefined; return x === undefined ? [] : [[k, x] as const]; });
    return got.length ? Object.fromEntries(got) : undefined;
  }
  if (def.element) return Array.isArray(v) ? v.map((x) => membersOf(def.element!, x)).filter((x) => x !== undefined) : undefined;
  // A form of several shapes, or of any members, names none that could be kept apart.
  if (def.type === "pipe" || def.type === "union" || def.type === "record" || def.type === "unknown" || def.type === "any") return undefined;
  return schema.safeParse(v).success ? v : undefined;
}
export function judge(id: OpId, e: Ended): Outcome {
  const s = spec(id)!;
  const effect = s.class === "effect";
  const lost = (code: string): Outcome => (effect ? { is: "uncertain", code } : { is: "refused", code, away: true });
  if (e.exit === null) return lost("killed_or_timed_out");
  let json: unknown;
  try { json = JSON.parse(e.stdout); } catch { return lost("answer_unreadable"); }
  if (s.program === "academy-gdrive-upload") {
    const good = s.answer.safeParse(json);
    if (e.exit === 0 && good.success) return { is: "ok", data: good.data };
    const code = z.looseObject({ reasonCode: z.string() }).safeParse(json);
    return code.success && DRIVE_BEFORE.test(code.data.reasonCode) ? { is: "refused", code: code.data.reasonCode } : lost(code.success ? code.data.reasonCode : "answer_unreadable");
  }
  const env = envelope.safeParse(json);
  if (!env.success) return lost("answer_unreadable");
  const { ok, status, command, data } = env.data;
  const code = env.data.reasonCode ?? "no_reason_code";
  if (ok) {
    if (e.exit !== 0) return lost("exit_and_answer_differ");
    if (command !== s.command) return lost("answer_to_other_command");
    const good = s.answer.safeParse(data);
    if (!good.success) return lost("answer_changed_its_form");
    const v = s.judge?.(good.data) ?? done;
    const copy = (env.data.cache !== undefined || REPORTS_CACHE.has(id)) && !PROVEN_LIVE.safeParse(env.data.cache).success;
    return v.is === "ok" ? { is: "ok", data: good.data, ...(copy ? { copy: true as const } : {}) } : v;
  }
  if (e.exit === 0) return lost("exit_and_answer_differ");
  if (status === "unverified") return { is: "uncertain", code };
  if (effect && (EARLIER_CALL.includes(code) || s.mayHaveBegun?.includes(code))) return { is: "uncertain", code };
  if (BUSY_CODES.includes(code)) return { is: "busy", code };
  if (DRIFT_CODES.includes(code)) return { is: "drift", code };
  const beforeWrite = (status === "unavailable" && env.data.nothingWritten === true) || BEFORE_ANY_WRITE.includes(code);
  if (effect && status !== "refused" && !beforeWrite) return { is: "uncertain", code };
  const earlier = code === "print_earlier_unclear" ? earlierOf(env.data.checked) : null, kept = membersOf(s.answer, data) as Record<string, unknown> | undefined;
  return { is: "refused", code, ...(status === "unavailable" && !SAYS_NO.includes(code) ? { away: true as const } : {}), ...(earlier ? { earlier } : {}), ...(kept ? { data: kept } : {}) };
}

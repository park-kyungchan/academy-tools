/** Model for `study_report` (R45 to R49). Holds every state, line, key, and action; drawing decides nothing. */
import { TOTAL_GRADES, type TotalGrade } from "../../../contract/job/kinds/study-report.ts";
import type { OpenJob } from "../../job.ts";
import { lineText } from "../../frame.ts";
import { dayText, readable, warnedOf, type Readable, type Warned } from "../../views/parent-page.ts";

export interface ParentField { key: string; label: string; value: string }
export interface GradeKey { press: string; grade: TotalGrade; chosen: boolean; off: boolean; offWhy: string }
export type WordField = "homework_rate" | "daily_test";
/** One of the two words that edu-ops does not always fill. `own`: he writes it himself. `outdated`: he took it from the record, and the record says another one now. */
export interface WordChoice { field: WordField; label: string; value: string; suggested: string | null; suggestPress: string; editField: string; own: boolean; off: boolean; outdated: boolean }
export interface Cell { field: WordField; label: string; value: string; choice: WordChoice | null }

export interface StudyReportModel {
  is: Readable["is"]; blocks: Readable["blocks"]; code: string; loaded: boolean; late: boolean; onPhone: boolean; phoneNotice: string | null;
  alreadyCreated: boolean; reportMissingNumber: boolean; recordNotOnLms: boolean; ambiguous: boolean; scoreNotMarked: boolean; needsWords: boolean; absent: boolean;
  /** Why there is no page of the parent to show, as a code; "" while there is one. */
  noPage: string;
  /** His approval is on its way or at its end: nothing on the page can be changed any more. */
  gone: boolean;
  unmarkedTests: { key: string; text: string }[];
  parent: { total: TotalGrade | ""; day: string; academy: string; fields: ParentField[]; cells: Cell[] };
  teacher: { lastGrade: { total: TotalGrade; day: string } | null; lastGradeText: string; gradeKeys: GradeKey[]; wordChoices: WordChoice[]; warnings: string[]; warned: Warned[]; decisions: { text: string; warn: boolean }[] };
  pressGrade: (grade: TotalGrade) => void; takeGradeOut: () => void;
  pressSuggestedWord: (field: WordField, value: string) => void; typeWord: (field: WordField, value: string) => void; writeOwn: (field: WordField) => void; takeWordOut: (field: WordField) => void;
}
interface Beside { last?: { total: TotalGrade; day: string } | null; unmarked?: { key: string; text: string }[]; suggestions?: { field: string; word: string }[]; reportMissingNumber?: boolean; ambiguous?: boolean; absent?: boolean; outdated?: string[]; needs?: string[]; fills?: { field: string; word: string }[] }
const FIELDS = ["homework_rate", "daily_test"] as const, TEXTS = ["progress", "homework", "lessonMemo"] as const;

function setWord(job: OpenJob, field: WordField, value: string, typing: boolean): void {
  const next: Record<string, string> = { ...((job.edits["words"] as Record<string, string> | undefined) ?? {}) };
  if (value === "") delete next[field]; else next[field] = value;
  job.set({ words: Object.keys(next).length > 0 ? next : undefined }, typing);
}

export function model(job: OpenJob): StudyReportModel {
  const { desk } = job, w = (code: string, fill?: Record<string, string | number>): string => desk.word(code, fill), lang = desk.settings.language;
  const read = readable(job), b = read.beside as Beside, onPhone = desk.kind === "phone", late = read.is === "late", loaded = read.is === "read" || late;
  const codes = [...(job.shown?.view.presses.map((p) => p.off ?? "") ?? []), job.answer?.code ?? "", job.line?.state === "refused" ? job.line.code : ""], is = (code: string): boolean => codes.includes(code);
  const textOf = (word: string): string | null => { const x = read.blocks.findLast((x) => x.b.is === "text" && x.b.word === word)?.b; return x?.is === "text" ? x.text : null; };
  const listOf = (word: string) => { const x = read.blocks.find((x) => x.b.is === "list" && x.b.word === word)?.b; return x?.is === "list" ? x.lines : []; };

  const reportMissingNumber = b.reportMissingNumber === true, alreadyCreated = is("study_report_already_created") || reportMissingNumber, recordNotOnLms = is("record_not_on_lms"), ambiguous = b.ambiguous === true || is("report_target_ambiguous");
  const state = job.line?.state ?? "", gone = ["sending", "uncertain", "confirmed"].includes(state);
  const held = job.held(job.subject), blocked = !loaded || held !== "" || alreadyCreated || recordNotOnLms || ambiguous || gone;
  const offWhy = !loaded ? w("reading_lms") : held ? w(held) : alreadyCreated ? w("study_report_already_created") : recordNotOnLms ? w("record_not_on_lms") : "";
  const raw = job.edits["total"], total: TotalGrade | "" = typeof raw === "string" && (TOTAL_GRADES as readonly string[]).includes(raw) ? (raw as TotalGrade) : "";

  const words = (job.edits["words"] as Record<string, string> | undefined) ?? {}, needsWords = is("report_field_needs_teacher");
  const cells = FIELDS.map((field): Cell => {
    const said = words[field] ?? "", there = textOf(field), suggested = b.suggestions?.find((s) => s.field === field)?.word ?? null, fills = b.fills?.find((f) => f.field === field)?.word ?? "";
    // A plan that filled the place needs no word of his; before there is one, the code of the record tells whether it will.
    const asks = said !== "" || (there === null && ((b.needs ?? []).includes(field) || (needsWords && (fills === "" || !(b.needs ?? []).length))));
    const typing = job.typed.get(`sr:own:${field}`) === "yes";
    return {
      field, label: w(field), value: said || there || (asks ? "" : fills),
      choice: asks ? { field, label: w(field), value: said, suggested, suggestPress: `sr:word:${field}`, editField: `sr_word_${field}`, own: typing || (said === "" && suggested === null), off: blocked || onPhone, outdated: said !== "" && (b.outdated ?? []).includes(field) } : null,
    };
  });
  const warnings = listOf("warnings").map((l) => l.text), unmarkedTests = (b.unmarked ?? []).map((u) => ({ key: u.key, text: u.text || w("study_report.unmarked_unknown") }));
  const last = b.last ?? null, day = textOf("day") ?? job.day, academy = textOf("academy") ?? "";

  return {
    is: read.is, blocks: read.blocks, code: read.code, loaded, late, onPhone, phoneNotice: onPhone ? w("study_report.phone_read_only") : null,
    alreadyCreated, reportMissingNumber, recordNotOnLms, ambiguous, scoreNotMarked: is("score_not_marked") || unmarkedTests.length > 0, needsWords, absent: b.absent === true, gone, unmarkedTests,
    // What the record says today is no report once one stands there: the parent reads that one (R46).
    noPage: read.is === "failed" ? read.code || "read_failed" : ambiguous ? "report_target_ambiguous" : alreadyCreated && state !== "confirmed" ? "study_report_already_created" : recordNotOnLms ? "record_not_on_lms" : "",
    parent: {
      total, day: dayText(day, lang), academy, cells,
      fields: [...TEXTS.flatMap((key) => { const value = textOf(key); return value === null ? [] : [{ key, label: w(key), value }]; }), ...(academy ? [{ key: "academy", label: w("academy"), value: academy }] : [])],
    },
    teacher: {
      lastGrade: last, lastGradeText: last ? w("study_report.last_grade_on", { grade: last.total, day: dayText(last.day, lang) }) : w("study_report.last_grade_none"),
      // He sends from the PC, so he chooses there: a grade pressed on the phone would go nowhere.
      gradeKeys: onPhone ? [] : TOTAL_GRADES.map((grade) => ({ press: `sr:grade:${grade}`, grade, chosen: total === grade, off: blocked, offWhy })),
      wordChoices: cells.flatMap((c) => (c.choice ? [c.choice] : [])), warnings, warned: warnings.map((x) => warnedOf(desk, x)),
      decisions: listOf("decisions").map((l) => ({ text: lineText(desk, l), warn: l.mark === "warn" })),
    },
    pressGrade: (grade) => { if (!blocked) job.set({ total: grade }); },
    takeGradeOut: () => { if (!blocked) job.set({ total: undefined }); },
    pressSuggestedWord: (field, value) => { if (!blocked && value) { job.typed.delete(`sr:own:${field}`); setWord(job, field, value, false); } },
    typeWord: (field, value) => { if (!blocked) { job.typed.set(`sr:own:${field}`, "yes"); setWord(job, field, value, true); } },
    writeOwn: (field) => { if (!blocked) { job.typed.set(`sr:own:${field}`, "yes"); desk.touch(); } },
    takeWordOut: (field) => { if (!blocked) { job.typed.delete(`sr:own:${field}`); setWord(job, field, "", false); } },
  };
}

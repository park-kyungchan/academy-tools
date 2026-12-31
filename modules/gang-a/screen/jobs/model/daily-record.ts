/**
 * Everything of `daily_record` that is not drawing (order record6, point 12):
 * - `model(o)` returns one plain typed object with every field, code, offered line, unified `needs` list,
 *   evidence, last record, keys, next unsaved pupil, and words in both languages.
 * - `press(o, name)` and `typeField(o, field, value)` perform every action without touching the DOM.
 * - `daily-record.ts` draws this object with plain elements and decides nothing.
 */
import { canonical } from "../../../contract/canonical.ts";
import { effectKey, recordKey } from "../../../contract/keys.ts";
import type { EffectLine, ViewBlock } from "../../../contract/messages/api.ts";
import { dashed, TEXT_LIMIT, textWidth } from "../../../contract/rules.ts";
import { tellsSameWork } from "../../../contract/job/kinds/daily-record.ts";
import { lineText, roomOf } from "../../frame.ts";
import { KEEP_AFTER_MS, type OpenJob } from "../../job.ts";
import { allItems, findHeld, type Pupil } from "../../model.ts";
import { standOf } from "../../stand.ts";
import { knows, wordOf } from "../../words.ts";

export { KEEP_AFTER_MS };

export const TEXT_FIELDS = ["progress", "homework", "lessonMemo"] as const;
export type TextField = (typeof TEXT_FIELDS)[number];
export const CODE_FIELDS = ["attendance", "dailyTestAssessment", "previousHomeworkAssessment"] as const;
export type CodeField = (typeof CODE_FIELDS)[number];
export type Field = TextField | CodeField;
const FIELDS: readonly Field[] = [...TEXT_FIELDS, ...CODE_FIELDS];

const SNAKE: Readonly<Record<string, string>> = {
  progress: "progress", homework: "homework", lessonMemo: "lesson_memo",
  attendance: "attendance", dailyTestAssessment: "daily_test", previousHomeworkAssessment: "previous_homework",
};
const FIELD_OF: Readonly<Record<string, Field>> = Object.fromEntries(Object.entries(SNAKE).map(([camel, snake]) => [snake, camel as Field]));
/** Grades as the LMS has them; the one that is a word of its language is said in his. */
const HW_GRADES: readonly [string, string][] = [["0", "daily_record.hw_not_done"], ["1", "C"], ["2", "B"], ["3", "B+"], ["4", "A"], ["5", "A+"]];
const ATTENDANCE: Readonly<Record<string, string>> = { Y: "daily_record.attendance_present", L: "daily_record.attendance_late", N: "daily_record.attendance_absent" };

/** "Absent, so he had no lesson." The text goes to the parent, so it has one language. */
export const ABSENT_LINE = "결석하여 수업을 받지 못했습니다.";

export interface RecordWords { readonly en: string; readonly ko: string }
export interface RecordKey {
  readonly press: string;
  readonly word: string;
  readonly words: RecordWords;
  readonly off: boolean;
  readonly offCode: string;
  readonly offWhy: string;
  readonly offWords: RecordWords | null;
  readonly go: () => void;
}
export interface RecordLine {
  readonly text: string;
  readonly lit: boolean;
  readonly litCode: string;
  readonly litWhy: string;
  readonly litWords: RecordWords | null;
}
/** What he took out with one press, as it stood: it lies there struck through until he puts it back, or the record is read back without it. */
export interface RecordStruck {
  readonly id: string;
  readonly text: string;
  readonly press: string;
  readonly go: () => void;
}
/** The text from top to bottom: what is written, and between it what was struck out. What he types in a part changes only that part. */
export type RecordPart =
  | { readonly is: "ink"; readonly text: string; readonly lines: readonly RecordLine[]; readonly input: (value: string) => void }
  | ({ readonly is: "struck" } & RecordStruck);
export interface RecordFieldModel {
  readonly field: TextField;
  readonly label: string;
  readonly words: RecordWords;
  readonly text: string;
  readonly his: boolean;
  readonly n: number;
  readonly width: number;
  readonly limit: number;
  readonly over: boolean;
  readonly lines: readonly RecordLine[];
  readonly parts: readonly RecordPart[];
  readonly joinHint: {
    readonly label: string;
    readonly words: RecordWords;
    readonly longest: string;
    readonly joinable: readonly string[];
  } | null;
  readonly takeDraftKey: RecordKey | null;
  readonly ruleIssues: readonly string[];
  readonly input: (value: string) => void;
}
export interface RecordCodeChoice {
  readonly value: string;
  readonly label: string;
  readonly words: RecordWords;
  readonly selected: boolean;
  readonly press: string;
  readonly go: () => void;
}
export interface RecordCodeModel {
  readonly field: CodeField;
  readonly label: string;
  readonly words: RecordWords;
  readonly value: string;
  readonly valueLabel: string;
  readonly valueWords: RecordWords;
  readonly his: boolean;
  readonly empty: boolean;
  readonly lit: boolean;
  readonly litWhy: string;
  readonly litWords: RecordWords | null;
  readonly open: boolean;
  readonly press: string;
  readonly toggle: () => void;
  readonly choices: readonly RecordCodeChoice[];
  readonly takeDraftKey: RecordKey | null;
  /** What the marks of today say where it is another value than this one ("by the marks of today it is 90 points"), and the press that takes it. It never stops "Save". */
  readonly remark: { readonly text: string; readonly words: RecordWords; readonly key: RecordKey } | null;
  /** What becomes of the code that stands on the LMS, wherever this save does not simply repeat it. The page clears none; the line says where he can. */
  readonly onLms: { readonly text: string; readonly words: RecordWords } | null;
}
export interface RecordOfferedLine {
  readonly id: string;
  readonly kind: "clinic" | "notice" | "maybe" | "proposal" | "absent" | "carryover";
  readonly field: TextField;
  readonly text: string;
  readonly lineText: string;
  readonly added: boolean;
  readonly badge: string;
  readonly badgeWords: RecordWords | null;
  readonly press: string;
  readonly n: number;
  readonly toggle: () => void;
  readonly inTextKey: RecordKey | null;
  readonly doneKey?: RecordKey | null;
}
export interface RecordNeed {
  readonly id: string;
  readonly kind: "empty" | "unmarked" | "contradiction" | "assumed" | "first_day_hw" | "rule";
  readonly blocking: boolean;
  readonly text: string;
  readonly words: RecordWords;
  /** What it is about, without the verdict on it ("1.4 …, type 03"); "" where `text` says all. */
  readonly about: string;
  readonly presses: readonly RecordKey[];
}
export interface RecordEvidenceGroup {
  readonly word: string;
  readonly label: string;
  readonly words: RecordWords;
  readonly n: number;
  readonly items: readonly {
    readonly key: string;
    readonly text: string;
    readonly mark: string;
    readonly plateObject: string | null;
    readonly press: string | null;
    readonly go: (() => void) | null;
  }[];
}
/** A record that he left behind him: it is not read back yet, or something is to be done for it. */
export interface RecordOnWay {
  readonly key: string;
  readonly name: string;
  readonly says: string;
  /** "" where nothing can be pressed, as while it is being sent. */
  readonly press: "" | "way:cancel" | "way:open";
  readonly word: string;
  readonly off: string;
  readonly go: () => void;
  /** How many others there are. */
  readonly more: number;
}
export interface RecordEnding {
  readonly press: string;
  readonly text: string;
  /** The line it goes on, where it is no line of its own. */
  readonly on: string;
  readonly added: boolean;
  readonly toggle: () => void;
  readonly count: { readonly press: string; readonly label: string; readonly go: () => void } | null;
}
export interface RecordNextPupil {
  readonly key: string;
  readonly name: string;
  readonly label: string;
  readonly words: RecordWords;
  readonly press: string;
  readonly go: () => void;
}
export interface DailyRecordModel {
  readonly language: "en" | "ko";
  readonly student: string;
  readonly day: string;
  readonly noNumber: boolean;
  readonly noNumberText: string;
  readonly noNumberWords: RecordWords;
  readonly unkept: boolean;
  readonly unkeptText: string;
  readonly unkeptWords: RecordWords;
  readonly stand: {
    readonly is: string;
    readonly says: string;
    readonly confirmed: boolean;
    readonly cancelled: boolean;
    readonly savedUnchanged: boolean;
  };
  readonly fields: readonly RecordFieldModel[];
  readonly codes: {
    readonly label: string;
    readonly words: RecordWords;
    readonly n: number;
    readonly items: readonly RecordCodeModel[];
    readonly unknownTestWarning: string | null;
    readonly unknownTestWords: RecordWords | null;
  };
  readonly offered: {
    readonly clinics: readonly RecordOfferedLine[];
    readonly carryover: readonly RecordOfferedLine[];
    readonly notices: readonly RecordOfferedLine[];
    readonly maybe: readonly RecordOfferedLine[];
    readonly proposal: readonly RecordOfferedLine[];
    readonly clinicsLabel: string;
    readonly clinicsWords: RecordWords;
    readonly carryoverLabel: string;
    readonly carryoverWords: RecordWords;
    readonly noticesLabel: string;
    readonly noticesWords: RecordWords;
    readonly maybeLabel: string;
    readonly maybeWords: RecordWords;
    readonly proposalLabel: string;
    readonly proposalWords: RecordWords;
    readonly addLabel: string;
    readonly addWords: RecordWords;
    readonly clinicsN: number;
    readonly carryoverN: number;
    readonly noticesN: number;
    readonly maybeN: number;
    readonly proposalN: number;
    readonly takeAllNoticesKey: RecordKey | null;
  };
  readonly needs: readonly RecordNeed[];
  /** For a pupil who was not there: one line for the memo. */
  readonly absent: RecordOfferedLine | null;
  /** Codes and guesses that he took out of the record; a struck line stands in its text. */
  readonly leftOut: readonly RecordStruck[];
  /** His frequent endings of the progress, at most four; null for whoever was not there. */
  readonly endings: { readonly open: boolean; readonly toggle: () => void; readonly items: readonly RecordEnding[] } | null;
  readonly onWay: RecordOnWay | null;
  readonly evidence: readonly RecordEvidenceGroup[];
  readonly decisions: {
    readonly n: number;
    readonly label: string;
    readonly words: RecordWords;
    readonly items: readonly { readonly key: string; readonly text: string; /** On what, and his verdict in one word. */ readonly about: string; readonly choice: string; readonly mark: string }[];
  } | null;
  readonly lastRecord: { readonly n: number; readonly label: string; readonly words: RecordWords; readonly text: string } | null;
  readonly rowOnLms: { readonly n: number; readonly label: string; readonly words: RecordWords; readonly his: string; readonly there: string } | null;
  readonly recipient: { readonly n: number; readonly label: string; readonly words: RecordWords } | null;
  readonly ruleIssues: readonly { readonly word: string; readonly label: string; readonly words: RecordWords; readonly n: number; readonly lines: readonly string[] }[];
  readonly saveNote: { readonly text: string; readonly words: RecordWords } | null;
  readonly keys: {
    readonly save: RecordKey | null;
    readonly editHomework: RecordKey | null;
    readonly nextPupil: RecordKey | null;
  };
  readonly nextPupil: RecordNextPupil | null;
  readonly allSaved: boolean;
  readonly allSavedText: string;
  readonly allSavedWords: RecordWords;
  readonly roomLeftLabel: string;
  readonly tooLongLabel: string;
  readonly presses: Readonly<Record<string, () => void>>;
}

// ---- Word helpers ---------------------------------------------------------------------------------------------------

type Fill = Readonly<Record<string, string | number>>;
const fmt = (template: string, fill?: Fill): string => (fill ? template.replace(/\{(\w+)\}/g, (_, k: string) => String(fill[k] ?? "")) : template);
const wordsOf = (code: string, fill?: Fill): RecordWords => (knows(code)
  ? { en: fmt(wordOf(code, "en"), fill), ko: fmt(wordOf(code, "ko"), fill) }
  : { en: fmt(code, fill), ko: fmt(code, fill) });
const pick = (lang: "en" | "ko", w: RecordWords): string => w[lang];
const wordFn = (lang: "en" | "ko") => (c: string, fill?: Fill): string => pick(lang, wordsOf(c, fill));
const joinedWords = (a: RecordWords, sep: string, b: RecordWords): RecordWords => ({ en: `${a.en}${sep}${b.en}`, ko: `${a.ko}${sep}${b.ko}` });

function codeLabelWords(f: CodeField, v: string): RecordWords {
  if (v.trim() === "" || v === "-1") return wordsOf("daily_record.code_empty");
  if (f === "attendance") return wordsOf(ATTENDANCE[v] ?? "daily_record.code_empty");
  if (f === "previousHomeworkAssessment") return wordsOf(HW_GRADES.find(([c]) => c === v)?.[1] ?? "daily_record.code_empty");
  return v === "0" ? wordsOf("daily_record.no_test") : wordsOf("daily_record.points_n", { n: Number(v) * 10 });
}

/** What the draft says of the codes that stand on the LMS now: left or written by this save. */
interface CodeOnLms { readonly field: string; readonly on_lms: string; readonly this_save: "stays" | "writes"; readonly text: string }
const onLmsOf = (job: OpenJob): readonly CodeOnLms[] => (job.answer?.beside?.["codes_on_lms"] ?? []) as readonly CodeOnLms[];

// ---- Low-level record helpers ---------------------------------------------------------------------------------------

const recObject = (job: OpenJob): string => `lesson_record:${recordKey(job.subject, job.day)}`;
const blockByWord = (job: OpenJob, word: string): { block: ViewBlock; n: number } | null => {
  const all = job.shown?.view.pages.flatMap((p) => p.blocks) ?? [];
  const n = all.findIndex((b) => b.word === word);
  return n < 0 ? null : { block: all[n]!, n };
};
const listsUnder = (job: OpenJob, prefix: string): { word: string; lines: readonly { key?: string | undefined; text: string; mark?: string | undefined }[]; n: number }[] =>
  (job.shown?.view.pages.flatMap((p) => p.blocks) ?? []).flatMap((b, n) => (b.is === "list" && b.word.startsWith(prefix) ? [{ word: b.word, lines: b.lines, n }] : []));
const listOf = (job: OpenJob, word: string): { lines: readonly { key?: string | undefined; text: string; mark?: string | undefined }[]; n: number } | null => {
  const hit = blockByWord(job, word);
  return hit?.block.is === "list" ? { lines: hit.block.lines, n: hit.n } : null;
};

const touchedOf = (job: OpenJob): Field[] => (job.edits["touched"] as Field[] | undefined) ?? [];
const givenOf = (job: OpenJob): Field[] => (job.edits["given_back"] as Field[] | undefined) ?? [];
const ownOf = (job: OpenJob): string[] => (listOf(job, "daily_record.own")?.lines ?? []).map((l) => l.key ?? "");
const his = (job: OpenJob, field: Field): boolean => touchedOf(job).includes(field) || (ownOf(job).includes(field) && !givenOf(job).includes(field));
const mine = (job: OpenJob, field: Field): Record<string, unknown> => ({ touched: [...new Set([...touchedOf(job), field])], given_back: givenOf(job).filter((f) => f !== field) });

const currentText = (job: OpenJob, field: TextField): string => {
  const own = job.edits[field];
  if (typeof own === "string") return own;
  const c = job.answer?.content[field];
  return typeof c === "string" ? c : "";
};
const currentCode = (job: OpenJob, field: CodeField): string => {
  const own = field === "dailyTestAssessment" && !touchedOf(job).includes(field) ? undefined : job.edits[field];
  if (typeof own === "string") return own === "-1" ? "" : own;
  const c = job.answer?.content[field];
  return typeof c === "string" && c !== "-1" ? c : "";
};
const currentContent = (job: OpenJob) => ({
  progress: dashed(currentText(job, "progress")),
  homework: dashed(currentText(job, "homework")),
  lessonMemo: dashed(currentText(job, "lessonMemo")),
  attendance: currentCode(job, "attendance") || undefined,
  dailyTestAssessment: currentCode(job, "dailyTestAssessment") || undefined,
  previousHomeworkAssessment: currentCode(job, "previousHomeworkAssessment") || undefined,
});

const linesOf = (text: string): string[] => dashed(text).split("\n").filter(Boolean);
const hasLine = (value: string, line: string): boolean => {
  const want = linesOf(line);
  if (want.length === 0) return false;
  const there = linesOf(value);
  return want.every((l) => there.includes(l));
};
/** Removes every occurrence of every line in `gone`, keeping every surrounding line verbatim. */
function removeLinesAll(value: string, gone: string): string {
  const drop = new Set(linesOf(gone));
  return value.split("\n").filter((x) => !drop.has(dashed(x))).join("\n");
}

const toldOf = (job: OpenJob): Record<string, string[]> => Object.fromEntries((listOf(job, "daily_record.told")?.lines ?? []).map((l) => [l.key ?? "", l.text.split("\n")]));
const takenOf = (job: OpenJob): string[] => (job.edits["taken_notices"] as string[] | undefined) ?? Object.keys(toldOf(job));
const noticeLines = (job: OpenJob): Record<string, string[]> => ({ ...toldOf(job), ...(job.edits["notice_lines"] as Record<string, string[]> | undefined) });
function textEdits(job: OpenJob, field: TextField, next: string): Record<string, unknown> {
  if (field !== "lessonMemo") return { [field]: next };
  const there = new Set(linesOf(next)), lines = noticeLines(job), taken = takenOf(job);
  const kept = taken.filter((k) => (lines[k] ?? []).every((l) => there.has(l)));
  return { [field]: next, ...(kept.length < taken.length ? { taken_notices: kept, notice_lines: lines } : {}) };
}

function takeLine(job: OpenJob, field: TextField, line: string, extraEdits: Record<string, unknown> = {}): void {
  const now = currentText(job, field);
  if (hasLine(now, line)) {
    if (Object.keys(extraEdits).length) { job.set(extraEdits); job.keep({ [field]: now }); }
    return;
  }
  const next = dashed(now ? `${now}\n${line}` : line);
  job.set({ ...textEdits(job, field, next), ...mine(job, field), ...extraEdits });
  job.keep({ [field]: next });
}

// ---- What he struck out, and Ctrl+Z ---------------------------------------------------------------------------------

/** `at`: so many written lines stand above it. */
interface Struck { id: string; lines: { field: TextField; at: number; text: string }[]; code?: { field: CodeField; was: string }; decision?: { key: string; text: string } }
const struckOf = (job: OpenJob): Struck[] => JSON.parse(job.typed.get("struck") ?? "[]") as Struck[];
const keepStruck = (job: OpenJob, all: readonly Struck[]): void => { job.typed.set("struck", JSON.stringify(all)); };
/** What Ctrl+Z takes back, the last at the end; each says whether there was still something to take back. */
const undos = new WeakMap<OpenJob, { id: string; back: () => boolean }[]>();
const undosOf = (job: OpenJob): { id: string; back: () => boolean }[] => { let l = undos.get(job); if (!l) undos.set(job, l = []); return l; };
const did = (job: OpenJob, id: string, back: () => boolean): void => { forget(job, id); undosOf(job).push({ id, back }); };
function forget(job: OpenJob, id: string): void { const l = undosOf(job), i = l.findIndex((x) => x.id === id); if (i >= 0) l.splice(i, 1); }
export function takeBackOf(job: OpenJob): boolean {
  for (let u = undosOf(job).pop(); u; u = undosOf(job).pop()) if (u.back()) return true;
  return false;
}

/** The written lines of a field with the struck ones between them. */
type Piece = { ink: string } | { id: string; text: string };
function piecesOf(job: OpenJob, field: TextField): Piece[] {
  const ink = currentText(job, field).split("\n"), out: Piece[] = [], struck = struckOf(job).flatMap((s) => s.lines.filter((l) => l.field === field).map((l) => ({ ...l, id: s.id }))).sort((a, b) => a.at - b.at);
  for (let i = 0; i <= ink.length; i++) {
    for (const s of struck) if (Math.min(s.at, ink.length) === i) out.push({ id: s.id, text: s.text });
    if (i < ink.length) out.push({ ink: ink[i]! });
  }
  return out;
}
/** Where the struck lines lie once the field looks like this. */
function placed(all: readonly Struck[], field: TextField, pieces: readonly Piece[]): Struck[] {
  let at = 0;
  const places = pieces.flatMap((p) => { if ("ink" in p) { at++; return []; } return [{ id: p.id, field, at, text: p.text }]; });
  return all.map((s) => ({ ...s, lines: [...s.lines.filter((l) => l.field !== field), ...places.filter((p) => p.id === s.id).map(({ field: f, at: a, text }) => ({ field: f, at: a, text }))] }));
}
const inkIn = (pieces: readonly Piece[]): string => pieces.flatMap((p) => ("ink" in p ? [p.ink] : [])).join("\n");

/** One press takes this out; it stays there struck through. */
function strike(job: OpenJob, id: string, gone: readonly { field: TextField; lines: readonly string[] }[], more: Pick<Struck, "code" | "decision"> = {}): void {
  let all: Struck[] = [...struckOf(job).filter((s) => s.id !== id), { id, lines: [], ...more }];
  const edits: Record<string, unknown> = {}, kept: Record<string, string> = {}, touched: Field[] = [];
  for (const { field, lines } of gone) {
    const drop = new Set(lines.flatMap(linesOf)), pieces = piecesOf(job, field).map((p): Piece => ("ink" in p && drop.has(dashed(p.ink)) ? { id, text: p.ink } : p));
    all = placed(all, field, pieces);
    kept[field] = inkIn(pieces);
    Object.assign(edits, textEdits(job, field, kept[field]));
    touched.push(field);
  }
  if (more.code) { edits[more.code.field] = kept[more.code.field] = ""; touched.push(more.code.field); }
  if (more.decision) edits["not_told"] = [...new Set([...notToldOf(job), more.decision.key])];
  keepStruck(job, all);
  job.set({ ...edits, ...(touched.length ? { touched: [...new Set([...touchedOf(job), ...touched])], given_back: givenOf(job).filter((f) => !touched.includes(f)) } : {}) });
  if (Object.keys(kept).length) job.keep(kept);
  did(job, id, () => ink(job, id));
}
/** And one press puts all of it back where it stood. */
function ink(job: OpenJob, id: string): boolean {
  const all = struckOf(job), s = all.find((x) => x.id === id);
  forget(job, id);
  if (!s) return false;
  const edits: Record<string, unknown> = {}, kept: Record<string, string> = {}, touched: Field[] = [];
  let rest = all;
  for (const field of new Set(s.lines.map((l) => l.field))) {
    // An empty text is one empty line on the page; it is none beside a line that comes back.
    const back = piecesOf(job, field).map((p): Piece => ("ink" in p || p.id !== id ? p : { ink: p.text })), empty = currentText(job, field) === "", pieces = empty ? back.filter((p) => !("ink" in p) || p.ink !== "") : back;
    rest = placed(rest, field, pieces);
    kept[field] = inkIn(pieces);
    Object.assign(edits, textEdits(job, field, kept[field]));
    touched.push(field);
  }
  if (s.code) { edits[s.code.field] = kept[s.code.field] = s.code.was; touched.push(s.code.field); }
  if (s.decision) edits["not_told"] = notToldOf(job).filter((k) => k !== s.decision!.key);
  keepStruck(job, rest.filter((x) => x.id !== id));
  job.set({ ...edits, ...(touched.length ? { touched: [...new Set([...touchedOf(job), ...touched])], given_back: givenOf(job).filter((f) => !touched.includes(f)) } : {}) });
  if (Object.keys(kept).length) job.keep(kept);
  return true;
}
const notToldOf = (job: OpenJob): string[] => (job.edits["not_told"] as string[] | undefined) ?? [];

const proposalOf = (job: OpenJob): { key?: string | undefined; text: string }[] => [...(listOf(job, "daily_record.proposal_lines")?.lines ?? [])];
const offOf = (job: OpenJob): string => job.shown?.view.presses[0]?.off ?? "";
const stopped = (job: OpenJob, code: string): boolean => offOf(job) === code || (listOf(job, "daily_record.stops")?.lines ?? []).some((l) => l.key === code);

/** For a pale unmarked DailyTest line, make sure the inserted line is whole ("미채점" / not marked). */
const wholePaleLine = (text: string): string => {
  if (/DailyTest|데일리테스트/i.test(text) && !/미채점|not marked/i.test(text)) {
    return /\s*풀이$/.test(text) ? text.replace(/\s*풀이$/, " 미채점") : `${text} 미채점`;
  }
  return text;
};
/** Detects a half DailyTest line ("DailyTest 기본" with nothing after it). */
const HALF_DT_RE = /(?:DailyTest|데일리테스트)(?:\s+(?:기본|발전))?\s*$/i;

/** Whether a line of a text names an assumed decision by its label. */
const plain = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[\s.,·~:()\-_]/g, "");
function linesNaming(text: string, label: string): string[] {
  const want = plain(label);
  if (!want || want.length < 2) return [];
  return text.split("\n").filter((line) => plain(line).includes(want));
}

/** R26: lines of one unit of one book can be joined. */
function longHints(text: string): { longest: string; joinable: Set<string> } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let longest = "", maxW = 0;
  const byUnit = new Map<string, string[]>();
  for (const l of lines) {
    const w = textWidth(l);
    if (w > maxW) { maxW = w; longest = l; }
    const m = /^-\s*([^,]+),\s*(.*)$/.exec(l), unit = m?.[2]!.split(/(?:^|\s+)(?:DailyTest|개념백지테스트|오답클리닉|유사클리닉|재시험클리닉|클리닉|풀이|완료|\d+문항)/)[0]!.trim();
    const named = unit && (/^\d+(?:-\d+)+/.exec(unit)?.[0] ?? unit);
    if (m && named) { const at = `${m[1]!.trim()}|${named}`; byUnit.set(at, [...(byUnit.get(at) ?? []), l]); }
  }
  const joinable = new Set<string>();
  for (const list of byUnit.values()) if (list.length > 1) for (const l of list) joinable.add(l);
  return { longest, joinable };
}

function readable(json: string, w: (c: string, fill?: Fill) => string): string {
  let o: Record<string, unknown>;
  try { o = JSON.parse(json) as Record<string, unknown>; } catch { return ""; }
  return [...TEXT_FIELDS, ...CODE_FIELDS].flatMap((f) => {
    const v = o[f];
    if (typeof v !== "string" || v.trim() === "" || v === "-1") return [];
    return (CODE_FIELDS as readonly string[]).includes(f) ? [`${w(f)}: ${pick("en", codeLabelWords(f as CodeField, v))}`] : [`${w(f)}:`, v];
  }).join("\n");
}

function readableWithLang(json: string, lang: "en" | "ko"): string {
  const w = wordFn(lang);
  let o: Record<string, unknown>;
  try { o = JSON.parse(json) as Record<string, unknown>; } catch { return ""; }
  return [...TEXT_FIELDS, ...CODE_FIELDS].flatMap((f) => {
    const v = o[f];
    if (typeof v !== "string" || v.trim() === "" || v === "-1") return [];
    return (CODE_FIELDS as readonly string[]).includes(f) ? [`${w(f)}: ${pick(lang, codeLabelWords(f as CodeField, v))}`] : [`${w(f)}:`, v];
  }).join("\n");
}

function toPlate(job: OpenJob, object: string): boolean {
  const { desk } = job, pupil = desk.pupils().find((p) => p.key === job.subject);
  for (const unit of pupil?.units ?? []) for (const section of unit.sections) {
    if (section.object !== object && !allItems(section).some((i) => i.object === object)) continue;
    desk.goSection(job.subject, unit.key, section.key);
    desk.take(object);
    return true;
  }
  return false;
}
const plateOf = (job: OpenJob, decision: string): string =>
  job.desk.pupils().find((p) => p.key === job.subject)?.units.flatMap((u) => u.sections).find((s) => s.decision === decision)?.object ?? "";
const lineTextWords = (x: { text: string; kind?: string | undefined; choice?: string | undefined }): RecordWords => {
  if (x.kind === undefined) return { en: x.text, ko: x.text };
  const k = knows(x.kind) ? wordsOf(x.kind) : wordsOf("not_known");
  const c = x.choice !== undefined && knows(x.choice) ? wordsOf(x.choice) : wordsOf("not_known");
  return joinedWords(k, ": ", c);
};
const evidenceTextWords = (d: Parameters<typeof lineText>[1]): RecordWords => {
  const lt = lineTextWords(d);
  return d.text ? joinedWords({ en: d.text, ko: d.text }, ": ", lt) : lt;
};
const evidenceText = (desk: OpenJob["desk"], d: Parameters<typeof lineText>[1]): string => pick(desk.settings.language, evidenceTextWords(d));

/** The verdict alone, in his language; "" where the line bears none. */
const wOfChoice = (lang: "en" | "ko", d: Parameters<typeof lineText>[1]): string => (d.choice !== undefined && knows(d.choice) ? pick(lang, wordsOf(d.choice)) : "");

// ---- Confirmed-save snapshot (point 11) -----------------------------------------------------------------------------

const confirmedSnapshot = new WeakMap<OpenJob, { effect: string; content: string }>();
/** The store has a text that he wrote on after the last approval: a write makes a draft of it again, and only the runner says "on the LMS". */
const reopened = (desk: OpenJob["desk"], student: string, day: string): boolean =>
  desk.rows().some((r) => r.part === "record" && r.student === student && r.day === day && r.state === "draft");
function recordConfirmed(job: OpenJob): boolean {
  const l = job.line;
  if (!l || l.state !== "confirmed") return false;
  const now = canonical(currentContent(job)), toKeep = listOf(job, "daily_record.to_keep")?.lines ?? [];
  // After a "Save" that was cut short another device may have saved a text of its own: what the store has not is not what was read back.
  if (job.cut !== "" && toKeep.length > 0) return false;
  const had = confirmedSnapshot.get(job);
  if (!had || had.effect !== l.effect) {
    if (!job.unkept && toKeep.length === 0 && !reopened(job.desk, job.subject, job.day)) confirmedSnapshot.set(job, { effect: l.effect, content: now });
    else if (!had) return false;
  }
  const snap = confirmedSnapshot.get(job);
  return snap !== undefined && snap.effect === l.effect && snap.content === now && !job.unkept;
}

// ---- Next unsaved pupil (point 11) ----------------------------------------------------------------------------------

/** Where the record of this pupil stands. One on its way is not saved, but nothing is to be done for it; one that asks him something, or may have failed, is open. */
function recordStands(job: OpenJob, p: Pupil): "saved" | "on_its_way" | "open" {
  const { desk } = job, lines = desk.linesOf(job.face, p.key, { student: p.key, day: job.day });
  if (p.rest.some((r) => r.part === "record" && r.day === job.day && r.state === "on_lms") || (lines.at(-1)?.state === "confirmed" && !reopened(desk, p.key, job.day))) return "saved";
  if (lines.some((l) => ["queued", "waiting", "sending"].includes(l.state) && l.ask === "nothing")) return "on_its_way";
  const pressed = [...desk.said.values()].some(({ press: x, how }) => (how === "waiting" || how === "asking") && x.do === "approve_text" && x.kind === "daily_record" && x.subject === p.key && x.day === job.day);
  return pressed ? "on_its_way" : "open";
}
function findNextPupil(job: OpenJob): { next: RecordNextPupil | null; allSaved: boolean } {
  const { desk } = job, pupils = desk.pupils(), stands = pupils.map((p) => recordStands(job, p));
  const idx = Math.max(0, pupils.findIndex((p) => p.key === job.subject));
  const p = pupils.map((_, i) => (idx + i) % pupils.length).slice(1).filter((i) => stands[i] === "open").map((i) => pupils[i]!)[0];
  if (!p) return { next: null, allSaved: stands.every((s) => s === "saved") };
  const words = wordsOf("daily_record.next_unsaved", { name: p.name });
  return {
    allSaved: false,
    next: {
      key: p.key,
      name: p.name,
      label: pick(desk.settings.language, words),
      words,
      press: "next_pupil",
      go: () => {
        desk.goPupil(p.key);
        void desk.openJob("daily_record", p.key, { student: p.key, day: job.day });
      },
    },
  };
}

/** What stands here is another text than the one that waits, goes or was read back. */
export function movedOf(job: OpenJob): string {
  const l = job.line;
  if (!l || !job.shown || job.reading) return "";
  const moved = l.state === "confirmed" ? !recordConfirmed(job)
    // Only of a save of this page is it known what it said.
    : ["queued", "waiting", "sending"].includes(l.state) && job.tap !== "" && l.effect === effectKey(job.tap) && (job.unkept || (job.ready && !job.went));
  return moved ? "daily_record.not_out_yet" : "";
}

/** One line on the records behind him: first what asks him, then what he has just taken back here, then the newest on its way. */
function onWayOf(job: OpenJob): RecordOnWay | null {
  const { desk } = job, lang = desk.settings.language, w = wordFn(lang), order = [...desk.effects.keys()], here = job.typed.get("way.cancelled") ?? "";
  const pupils = [...new Set(desk.rows().filter((r) => r.part === "pupil").map((r) => r.student))].filter((p) => p !== job.subject);
  interface Row { student: string; l: EffectLine; says: string; rank: number; press: RecordOnWay["press"] }
  const found = pupils.flatMap((student): Row[] => {
    const l = desk.linesOf(job.face, student, { student, day: job.day }).at(-1);
    if (!l) return [];
    const open = (says: string, rank: number): Row[] => [{ student, l, says, rank, press: "way:open" }];
    if (l.state === "refused") return open(w("not_saved"), 0);
    if (l.state === "uncertain" || l.ask !== "nothing") return open(w("uncertain"), 0);
    if (l.state === "cancelled") return open(w("stopped_nothing_sent"), l.effect === here ? 1 : 3);
    if (l.state === "confirmed") return reopened(desk, student, job.day) ? open(w("daily_record.not_out_yet"), 0) : [];
    if (l.state === "sending") return [{ student, l, says: w("sending"), rank: 2, press: "" }];
    return l.state === "queued" || l.state === "waiting" ? [{ student, l, says: w(l.state), rank: 2, press: "way:cancel" }] : [];
  }).sort((a, b) => a.rank - b.rank || order.indexOf(b.l.effect) - order.indexOf(a.l.effect));
  const x = found[0];
  if (!x) return null;
  const online = desk.outbox.line && desk.device.online();
  return {
    key: x.student, name: desk.nameOf(x.student), says: x.says, press: x.press, more: found.length - 1,
    word: x.press === "way:cancel" ? w("cancel") : x.press === "way:open" ? w("daily_record.open_leaf") : "",
    off: x.press === "way:cancel" && !online ? w("line_away") : "",
    go: () => {
      if (x.press === "way:cancel") { if (!online) return; job.typed.set("way.cancelled", x.l.effect); desk.say({ do: "cancel", effect: x.l.effect }); return; }
      desk.goPupil(x.student);
      void desk.openJob("daily_record", x.student, { student: x.student, day: job.day });
    },
  };
}

// ---- His frequent endings (as his saved records have them) -----------------------------------------------------------

const HAVRUTA = /^-?\s*하브루타(?:\s+(\d+)문항)?\s*완료$/; // havruta, n items, done
const HAVRUTA_MOST = 20;
const havruta = (n: number): string => (n > 0 ? `- 하브루타 ${n}문항 완료` : "- 하브루타 완료");
const WRONG_TOO = ", 오답풀이까지 완료"; // the wrong answers worked too
const DONE = "완료", ONGOING = "진행 중"; // done, in progress
/** A test, a section or a clinic of today, as the record writes them: it ends with its points or with "done". */
const tellsWork = (line: string): boolean => /(?:\d점|완료)$/.test(line.trim()) && !/오답풀이|하브루타/.test(line);
const tellsUnit = (line: string): boolean => tellsWork(line) && line.trim().endsWith(` ${DONE}`) && !/클리닉|테스트|DailyTest|문항/i.test(line);
/** The line stands there with another ending of his: the draft's own is not missing, and offered again it would stand twice. */
const endedAnew = (text: string, line: string): boolean => hasLine(text, `${line}${WRONG_TOO}`) || (line.endsWith(DONE) && hasLine(text, line.slice(0, -DONE.length) + ONGOING));
const ENDINGS_MOST = 4;

function endingsOf(job: OpenJob, presses: Record<string, () => void>): DailyRecordModel["endings"] {
  if (currentCode(job, "attendance") === "N") return null;
  const lang = job.desk.settings.language, w = wordFn(lang), open = job.typed.get("ends.open") === "yes";
  const toggleOpen = (): void => { job.typed.set("ends.open", open ? "" : "yes"); job.desk.touch(); };
  presses["ends"] = toggleOpen;
  if (!open) return { open, toggle: toggleOpen, items: [] };
  const lines = (): string[] => currentText(job, "progress").split("\n");
  const put = (next: readonly string[]): void => { const text = next.join("\n"); job.set({ progress: text, ...mine(job, "progress") }); job.keep({ progress: text }); };
  const swap = (was: string, now: string): boolean => { const l = lines(), i = l.indexOf(was); if (i < 0) return false; put(l.map((x, j) => (j === i ? now : x))); return true; };
  // What he added here, by the line as it stands now: another line that says it already is not his press.
  const added = JSON.parse(job.typed.get("ends.added") ?? "[]") as { now: string; was: string }[];
  const note = (next: readonly { now: string; was: string }[]): void => { job.typed.set("ends.added", JSON.stringify(next)); };

  const at = lines().findIndex((l) => HAVRUTA.test(l)), said = at < 0 ? null : lines()[at]!, n = said === null ? Number(job.typed.get("ends.n") ?? "0") : Number(HAVRUTA.exec(said)![1] ?? "0");
  const outHavruta = (): boolean => { const l = lines(), i = l.findIndex((x) => HAVRUTA.test(x)); if (i < 0) return false; put(l.filter((_, j) => j !== i)); return true; };
  const first: RecordEnding = {
    press: "end:havruta", text: havruta(n).slice(2), on: "", added: said !== null,
    toggle: () => {
      if (said !== null) { forget(job, "end:havruta"); outHavruta(); return; }
      put([...lines().filter((l, i, all) => l !== "" || i < all.length - 1), havruta(n)]);
      did(job, "end:havruta", outHavruta);
    },
    count: { press: "end:count", label: n > 0 ? w("daily_record.count_n", { n }) : w("daily_record.count_none"), go: () => {
      const next = n >= HAVRUTA_MOST ? 0 : n + 1;
      job.typed.set("ends.n", String(next));
      if (said === null) job.desk.touch(); else swap(said, havruta(next));
    } },
  };
  const onRow = (line: string, i: number, kind: "wrong" | "ongoing", now: string, text: string): RecordEnding & { i: number } => {
    const mark = added.find((x) => x.now === line), press = `end:${kind}:${i}`;
    return {
      i, press, text, on: (mark?.was ?? line).replace(/^-\s*/, ""), added: mark !== undefined, count: null,
      toggle: () => {
        if (mark) { forget(job, press); if (swap(mark.now, mark.was)) note(added.filter((x) => x !== mark)); return; }
        swap(line, now); note([...added, { now, was: line }]);
        did(job, press, () => { const a = JSON.parse(job.typed.get("ends.added") ?? "[]") as { now: string; was: string }[]; note(a.filter((x) => x.now !== now)); return swap(now, line); });
      },
    };
  };
  const wrong = lines().flatMap((l, i) => { const mark = added.find((x) => x.now === l); return tellsWork(l) || mark?.now.endsWith(WRONG_TOO) ? [onRow(l, i, "wrong", `${l.trimEnd()}${WRONG_TOO}`, WRONG_TOO.slice(2))] : []; });
  const ongoing = lines().flatMap((l, i) => { const mark = added.find((x) => x.now === l); return tellsUnit(l) || mark?.now.endsWith(ONGOING) ? [onRow(l, i, "ongoing", l.trimEnd().slice(0, -DONE.length) + ONGOING, ONGOING)] : []; });
  // The lines that are open come before those that he has settled here, and of them the latest.
  const latest = <T extends { added: boolean; i: number }>(l: readonly T[]): T[] => [...l].sort((a, b) => Number(a.added) - Number(b.added) || b.i - a.i);
  const units = latest(ongoing).slice(0, 1), works = latest(wrong).slice(0, ENDINGS_MOST - 1 - units.length).sort((a, b) => a.i - b.i);
  const items = [first, ...works, ...units];
  for (const x of items) { presses[x.press] = x.toggle; if (x.count) presses[x.count.press] = x.count.go; }
  return { open, toggle: toggleOpen, items };
}

// ---- Face callbacks exported for `daily-record.ts` ------------------------------------------------------------------

/** Point 1: never copies draft proposal lines into `job.edits` and never calls `job.keep`. */
export function arrived(job: OpenJob): void {
  if (["queued", "waiting", "sending", "uncertain"].includes(job.line?.state ?? "")) return;
  const edits: Record<string, unknown> = {}, own = ownOf(job), touched = touchedOf(job), given = givenOf(job);
  const back = job.unkept ? given : given.filter((f) => own.includes(f));
  if (back.length < given.length) edits["given_back"] = back;
  for (const f of FIELDS) if (job.edits[f] !== undefined && !touched.includes(f) && (his(job, f) || (given.includes(f) && !job.unkept))) edits[f] = undefined;
  if (Object.keys(edits).length) job.set(edits);
  // Read back without them: what he struck out is settled, and Ctrl+Z reaches no further back than what the parent can read.
  if (job.line?.state === "confirmed" && recordConfirmed(job)) { job.typed.delete("struck"); job.typed.delete("ends.added"); undos.delete(job); }
}

/** Builds the `write_record` press for the given changed fields. */
export function writeRecordPress(job: OpenJob, fields: Readonly<Record<string, string>>): Record<string, unknown> {
  const text: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields)) {
    const key = SNAKE[k];
    if (!key) continue;
    text[key] = (TEXT_FIELDS as readonly string[]).includes(k) ? dashed(v) : v;
  }
  const obj = recObject(job);
  const names = (of: readonly Field[]): string[] => Object.keys(fields).filter((k) => (of as readonly string[]).includes(k)).map((k) => SNAKE[k]!);
  const memo = "lessonMemo" in fields && job.edits["taken_notices"] !== undefined;
  return {
    do: "write_record",
    student: job.subject,
    day: job.day,
    text,
    own_fields: names(touchedOf(job)),
    ...(givenOf(job).length ? { given_back: names(givenOf(job)) } : {}),
    ...(memo ? { notices: Object.fromEntries(takenOf(job).map((k) => [k, noticeLines(job)[k] ?? []])) } : {}),
    saw: { [obj]: job.beganOn(Object.keys(fields), obj) },
  };
}

export const wholeOf = (job: OpenJob): Record<string, string> =>
  Object.fromEntries((listOf(job, "daily_record.to_keep")?.lines ?? []).map((l) => [l.key ?? "", l.text]));

export function fieldOf(name: string, value: string, desk: OpenJob["desk"]): [string, string] {
  const f = FIELD_OF[name] ?? (name as Field);
  return [f, (CODE_FIELDS as readonly string[]).includes(f) && value !== "" ? pick(desk.settings.language, codeLabelWords(f as CodeField, value)) : value];
}

export const overdueOf = (pupils: readonly Pupil[], day: string): { subject: string; input: Readonly<Record<string, unknown>>; name: string }[] =>
  pupils.flatMap((p) => {
    const records = p.rest.filter((r) => r.part === "record"), open = records.filter((r) => r.state !== "on_lms").map((r) => r.day);
    const judged = !records.some((r) => r.day === day) && p.units.some((u) => u.sections.some((s) => s.known && s.days === 0 && !s.early && s.decision !== ""));
    return [...open, ...(judged ? [day] : [])].map((d) => ({ subject: p.key, input: { student: p.key, day: d }, name: p.name }));
  });

export function saveOffOf(job: OpenJob): { code: string; fill?: Fill } | null {
  if (recordConfirmed(job)) return { code: "daily_record.saved_unchanged" };
  return null;
}

export function saveNoteOf(job: OpenJob): string {
  if (!job.shown) return "";
  return dashed(currentText(job, "homework")) === "" ? pick(job.desk.settings.language, wordsOf("daily_record.empty_homework")) : "";
}

export function nextOf(job: OpenJob): { word: string; go: () => void } | null {
  const { next } = findNextPupil(job);
  return next ? { word: "next_pupil", go: next.go } : null;
}

// ---- Actions --------------------------------------------------------------------------------------------------------

export function typeField(job: OpenJob, field: TextField, value: string): void {
  job.set({ ...textEdits(job, field, value), ...mine(job, field) }, true);
  job.keep({ [field]: value });
}

function makeKey(lang: "en" | "ko", press: string, words: RecordWords, go: () => void, off?: { code: string; words: RecordWords }): RecordKey {
  return {
    press,
    word: pick(lang, words),
    words,
    off: Boolean(off),
    offCode: off?.code ?? "",
    offWhy: off ? pick(lang, off.words) : "",
    offWords: off?.words ?? null,
    go,
  };
}

// ---- Main model builder ---------------------------------------------------------------------------------------------

export function model(job: OpenJob): DailyRecordModel {
  const { desk } = job, lang = desk.settings.language, w = wordFn(lang);
  const all = job.shown?.view.pages.flatMap((p) => p.blocks) ?? [];
  const idx = (word: string, fallback: number): number => {
    const i = all.findIndex((b) => b.word === word);
    return i < 0 ? fallback : i;
  };
  const presses: Record<string, () => void> = {};
  const reg = (k: RecordKey): RecordKey => { presses[k.press] = k.go; return k; };

  const s = standOf(job);
  const savedUnchanged = recordConfirmed(job);
  const cancelled = job.line?.state === "cancelled";

  // Helper: "Take the draft's" button for a touched field whose draft differs.
  const takeDraftKeyFor = (field: Field): RecordKey | null => {
    const l = proposalOf(job).find((x) => x.key === field || x.key === `code:${field}`);
    if (!l || !his(job, field)) return null;
    const isText = (TEXT_FIELDS as readonly string[]).includes(field);
    const next = isText ? dashed(l.text) : l.text;
    const cur = isText ? currentText(job, field as TextField) : currentCode(job, field as CodeField);
    if (next === cur) return null;
    const base = wordsOf("daily_record.take_draft");
    const words = isText ? base : joinedWords(base, ": ", joinedWords(wordsOf(field), ", ", codeLabelWords(field as CodeField, next)));
    return reg(makeKey(lang, `draft:${field}`, words, () => {
      const baseEdits = isText ? textEdits(job, field as TextField, next) : { [field]: next };
      // The draft's text stands there whole again: nothing is struck out of it.
      if (isText) keepStruck(job, struckOf(job).map((s) => ({ ...s, lines: s.lines.filter((l) => l.field !== field) })).filter((s) => s.lines.length > 0 || s.code || s.decision));
      job.set({
        ...baseEdits,
        [field]: undefined,
        touched: touchedOf(job).filter((f) => f !== field),
        given_back: [...new Set([...givenOf(job), field])],
      });
      job.keep({ [field]: next });
    }));
  };

  const struckKey = (id: string, was: string): RecordStruck => { const p = `ink:${id}`, go = (): void => { ink(job, id); }; presses[p] = go; return { id, text: was, press: p, go }; };
  const unmarked = listOf(job, "daily_record.unmarked_lines")?.lines ?? [], unmarkedOpen = unmarked.length > 0 || stopped(job, "score_not_marked");

  // Rule issues grouped by block
  const ruleBlocks = listsUnder(job, "daily_record.breaks.");
  const ruleIssues = ruleBlocks.map((r) => ({
    word: r.word,
    label: pick(lang, wordsOf(r.word)),
    words: wordsOf(r.word),
    n: r.n,
    lines: r.lines.map((l) => l.text),
  }));

  // Fields (progress, homework, lessonMemo)
  const fields: RecordFieldModel[] = TEXT_FIELDS.map((field, fi) => {
    const text = currentText(job, field);
    const room = roomOf(text, TEXT_LIMIT, "width");
    const over = room.n > room.of;
    const hints = over ? longHints(text) : null;
    const asLines = (of: string): RecordLine[] => of.split("\n").map((line) => {
      if (field === "progress" && HALF_DT_RE.test(line)) {
        const nm = wordsOf("daily_record.not_marked_yet");
        return { text: line, lit: true, litCode: "not_marked_yet", litWhy: pick(lang, nm), litWords: nm };
      }
      return { text: line, lit: false, litCode: "", litWhy: "", litWords: null };
    });
    const lines = asLines(text), pieces = piecesOf(job, field), parts: RecordPart[] = [];
    for (let i = 0; i < pieces.length;) {
      const p = pieces[i]!;
      if ("id" in p) { parts.push({ is: "struck", ...struckKey(p.id, p.text) }); i++; continue; }
      const from = i;
      while (i < pieces.length && "ink" in pieces[i]!) i++;
      const to = i, own = inkIn(pieces.slice(from, to));
      parts.push({ is: "ink", text: own, lines: asLines(own), input: (v: string) => {
        const next: Piece[] = [...pieces.slice(0, from), ...v.split("\n").map((x) => ({ ink: x })), ...pieces.slice(to)];
        keepStruck(job, placed(struckOf(job), field, next));
        typeField(job, field, inkIn(next));
      } });
    }
    const ownRules = ruleBlocks.find((r) => r.word === `daily_record.breaks.${field}`)?.lines.map((l) => l.text) ?? [];
    const fieldWords = wordsOf(field);
    return {
      field,
      label: pick(lang, fieldWords),
      words: fieldWords,
      text,
      his: his(job, field),
      n: idx(field, fi + 1),
      width: room.n,
      limit: room.of,
      over,
      lines,
      parts,
      joinHint: hints ? {
        label: pick(lang, wordsOf("daily_record.join_hint")),
        words: wordsOf("daily_record.join_hint"),
        longest: hints.longest,
        joinable: [...hints.joinable],
      } : null,
      takeDraftKey: takeDraftKeyFor(field),
      ruleIssues: ownRules,
      input: (v: string) => typeField(job, field, v),
    };
  });

  // Codes (attendance, dailyTestAssessment, previousHomeworkAssessment)
  const openCode = job.typed.get("code.open") ?? "";
  const dailyUnknown = currentCode(job, "dailyTestAssessment") === "";
  const choicesFor = (f: CodeField): readonly [string, RecordWords][] => {
    if (f === "attendance") return [["Y", wordsOf("daily_record.attendance_present")], ["L", wordsOf("daily_record.attendance_late")], ["N", wordsOf("daily_record.attendance_absent")], ["", wordsOf("daily_record.clear_code")]];
    if (f === "dailyTestAssessment") return [["", wordsOf("daily_record.clear_code")], ["0", wordsOf("daily_record.no_test")], ...Array.from({ length: 10 }, (_, i) => [String(i + 1), codeLabelWords(f, String(i + 1))] as [string, RecordWords])];
    return [...HW_GRADES.map(([v, label]): [string, RecordWords] => [v, wordsOf(label)]), ["", wordsOf("daily_record.clear_code")]];
  };
  const chooseCode = (f: CodeField, v: string): void => {
    job.typed.delete("code.open");
    // "": he emptied it. No draft fills it again, and the LMS keeps what it has.
    job.set({ [f]: v, ...mine(job, f) });
    job.keep({ [f]: v });
    desk.touch();
  };
  const codeItems: RecordCodeModel[] = CODE_FIELDS.map((f) => {
    const val = currentCode(job, f);
    const valWords = codeLabelWords(f, val);
    const fieldWords = wordsOf(f);
    const proposed = proposalOf(job).find((x) => x.key === `code:${f}`)?.text ?? "";
    const differs = proposed !== "" && val !== proposed;
    const proposedLabel = differs ? codeLabelWords(f, proposed) : null;
    const litWords = differs && proposedLabel
      ? {
        en: fmt(wordOf("daily_record.by_marks_of_today", "en"), { code: proposedLabel.en }),
        ko: fmt(wordOf("daily_record.by_marks_of_today", "ko"), { code: proposedLabel.ko }),
      }
      : f === "dailyTestAssessment" && dailyUnknown ? wordsOf("daily_record.unknown_test") : null;
    // The quiet word on it, and the one press that takes what the marks of today say. "Save" never waits for it (R27).
    // Which of two values it is cannot be asked while one of them rests on work that nobody has marked.
    const takeDraftKey = f === "dailyTestAssessment" && unmarkedOpen ? null : takeDraftKeyFor(f);
    const remark = differs && proposedLabel && litWords && takeDraftKey
      ? { text: pick(lang, litWords), words: litWords, key: makeKey(lang, takeDraftKey.press, { en: fmt(wordOf("daily_record.use_value", "en"), { v: proposedLabel.en }), ko: fmt(wordOf("daily_record.use_value", "ko"), { v: proposedLabel.ko }) }, takeDraftKey.go) }
      : null;
    const lms = onLmsOf(job).find((x) => x.field === f);
    const lmsWords = !lms || (lms.this_save === "writes" && lms.text === lms.on_lms) ? null : wordsOf(`daily_record.lms_${lms.this_save}`), lmsFill = (l: "en" | "ko"): string => fmt(lmsWords![l], { code: codeLabelWords(f, lms!.on_lms)[l], to: codeLabelWords(f, lms!.text)[l] });
    const onLms = lmsWords && {
      words: { en: lmsFill("en"), ko: lmsFill("ko") }, text: lmsFill(lang),
    };
    const toggle = (): void => { job.typed.set("code.open", openCode === f ? "" : f); desk.touch(); };
    presses[`code:${f}`] = toggle;
    const choices: RecordCodeChoice[] = choicesFor(f).map(([cv, cw]) => {
      const pName = `choice:${f}:${cv || "empty"}`;
      const go = (): void => chooseCode(f, cv);
      presses[pName] = go;
      return { value: cv, label: pick(lang, cw), words: cw, selected: val === cv, press: pName, go };
    });
    return {
      field: f,
      label: pick(lang, fieldWords),
      words: fieldWords,
      value: val,
      valueLabel: pick(lang, valWords),
      valueWords: valWords,
      his: his(job, f),
      empty: val === "",
      lit: differs || (f === "dailyTestAssessment" && dailyUnknown),
      litWhy: litWords ? pick(lang, litWords) : "",
      litWords,
      open: openCode === f,
      press: `code:${f}`,
      toggle,
      choices,
      takeDraftKey,
      remark,
      onLms,
    };
  });

  // Offered lines: pale clinics (point 7 & 8), pale notices (point 8), maybe told, proposal lines
  const paleClinicsBlock = listOf(job, "daily_record.pale_clinics");
  const notMarkedWords = wordsOf("daily_record.not_marked_yet");
  const clinics: RecordOfferedLine[] = (paleClinicsBlock?.lines ?? []).map((c) => {
    const key = c.key ?? c.text;
    const lineTextVal = wholePaleLine(c.text);
    const added = hasLine(currentText(job, "homework"), lineTextVal) || hasLine(currentText(job, "homework"), c.text);
    const pName = `clinic:${key}`;
    const toggle = (): void => {
      const now = currentText(job, "homework");
      const taken = (job.edits["taken_clinics"] as string[] | undefined) ?? [];
      if (hasLine(now, lineTextVal) || hasLine(now, c.text)) {
        const next = removeLinesAll(removeLinesAll(now, lineTextVal), c.text);
        job.set({ ...textEdits(job, "homework", next), ...mine(job, "homework"), taken_clinics: taken.filter((k) => k !== key) });
        job.keep({ homework: next });
        return;
      }
      takeLine(job, "homework", lineTextVal, { taken_clinics: [...new Set([...taken, key].filter(Boolean))] });
    };
    presses[pName] = toggle;
    return {
      id: key,
      kind: "clinic",
      field: "homework",
      text: c.text,
      lineText: lineTextVal,
      added,
      badge: pick(lang, notMarkedWords),
      badgeWords: notMarkedWords,
      press: pName,
      n: paleClinicsBlock?.n ?? 0,
      toggle,
      inTextKey: null,
    };
  });

  const paleCarryoverBlock = listOf(job, "daily_record.pale_carryover");
  const asDoneLine = (raw: string): string => {
    if (/진행\s*중\.?$/.test(raw)) return raw.replace(/진행\s*중\.?$/, "완료");
    if (/까지\s*진행\.?$/.test(raw)) return raw.replace(/진행\.?$/, "완료");
    if (/이월(?:\s*예정)?/.test(raw)) return raw.replace(/이월(?:\s*예정)?/, "완료");
    return raw;
  };
  const progNow = currentText(job, "progress"), progLinesNow = linesOf(progNow);
  const carryover: RecordOfferedLine[] = (paleCarryoverBlock?.lines ?? []).flatMap((c, i) => {
    const key = c.key ?? `carry:${i}`;
    const asIs = dashed(c.text), asDone = dashed(asDoneLine(c.text));
    const hasAsIs = hasLine(progNow, asIs), hasAsDone = asDone !== asIs && hasLine(progNow, asDone);
    const added = hasAsIs || hasAsDone;
    // Never offer a line whose section or test today's typed progress already tells (unless taken via this pale line).
    if (!added && progLinesNow.some((l) => tellsSameWork(asIs, l))) return [];
    const pName = `carry:${i}`;
    const toggle = (): void => {
      const now = currentText(job, "progress");
      if (hasLine(now, asIs) || (asDone !== asIs && hasLine(now, asDone))) {
        const next = removeLinesAll(removeLinesAll(now, asIs), asDone);
        job.set({ progress: next, ...mine(job, "progress") });
        job.keep({ progress: next });
        return;
      }
      takeLine(job, "progress", asIs);
    };
    presses[pName] = toggle;
    const doneKey = asDone !== asIs && !hasAsDone
      ? reg(makeKey(lang, `carry:done:${i}`, wordsOf("daily_record.take_as_done"), () => {
        const now = currentText(job, "progress");
        const base = hasLine(now, asIs) ? removeLinesAll(now, asIs) : now;
        const next = hasLine(base, asDone) ? base : dashed(base ? `${base}\n${asDone}` : asDone);
        job.set({ progress: next, ...mine(job, "progress") });
        job.keep({ progress: next });
      }))
      : null;
    return [{
      id: key,
      kind: "carryover" as const,
      field: "progress" as const,
      text: asIs,
      lineText: asIs,
      added,
      badge: "",
      badgeWords: null,
      press: pName,
      n: paleCarryoverBlock?.n ?? 0,
      toggle,
      inTextKey: null,
      doneKey,
    }];
  });

  const paleNoticesBlock = listOf(job, "daily_record.pale_notices");
  const notices: RecordOfferedLine[] = (paleNoticesBlock?.lines ?? []).map((n) => {
    const key = n.key ?? "";
    const taken = takenOf(job), memo = currentText(job, "lessonMemo"), there = new Set(linesOf(memo));
    const added = taken.includes(key) && (noticeLines(job)[key] ?? linesOf(n.text)).every((l) => there.has(l));
    const counted = (lines: string[]): Record<string, unknown> => ({ taken_notices: [...new Set([...taken, key])].filter(Boolean), notice_lines: { ...noticeLines(job), [key]: lines } });
    const pName = `notice:${key || n.text}`;
    const toggle = (): void => {
      if (!added) { takeLine(job, "lessonMemo", n.text, counted(linesOf(n.text))); return; }
      const own = canonical(noticeLines(job)[key] ?? linesOf(n.text)) === canonical(linesOf(n.text));
      const next = own ? removeLinesAll(memo, n.text) : memo;
      job.set({ lessonMemo: next, taken_notices: taken.filter((k) => k !== key), notice_lines: noticeLines(job), ...(next === memo ? {} : mine(job, "lessonMemo")) });
      job.keep({ lessonMemo: next });
    };
    presses[pName] = toggle;
    const inTextKey = !added && memo !== ""
      ? reg(makeKey(lang, `said:${key}`, wordsOf("daily_record.in_the_text"), () => { job.set(counted(linesOf(memo))); job.keep({ lessonMemo: memo }); }))
      : null;
    return {
      id: key || n.text,
      kind: "notice",
      field: "lessonMemo",
      text: n.text,
      lineText: n.text,
      added,
      badge: "",
      badgeWords: null,
      press: pName,
      n: paleNoticesBlock?.n ?? 0,
      toggle,
      inTextKey,
    };
  });
  const pendingNotices = notices.filter((n) => !n.added);
  const takeAllNoticesKey = pendingNotices.length >= 2
    ? reg(makeKey(lang, "notices:take_all", wordsOf("daily_record.take_all_notices"), () => {
      let memo = currentText(job, "lessonMemo");
      const nextTaken = new Set(takenOf(job));
      const nextLines: Record<string, string[]> = { ...noticeLines(job) };
      for (const n of pendingNotices) {
        if (!hasLine(memo, n.text)) memo = dashed(memo ? `${memo}\n${n.text}` : n.text);
        if (n.id) { nextTaken.add(n.id); nextLines[n.id] = linesOf(n.text); }
      }
      job.set({ ...textEdits(job, "lessonMemo", memo), ...mine(job, "lessonMemo"), taken_notices: [...nextTaken], notice_lines: nextLines });
      job.keep({ lessonMemo: memo });
    }))
    : null;

  const maybeBlock = listOf(job, "daily_record.maybe_told");
  const maybe: RecordOfferedLine[] = (maybeBlock?.lines ?? [])
    .filter((l) => !hasLine(currentText(job, "progress"), l.text))
    .map((l) => {
      const pName = `maybe:${l.key}`;
      const toggle = (): void => takeLine(job, "progress", l.text);
      presses[pName] = toggle;
      return {
        id: l.key ?? l.text,
        kind: "maybe",
        field: "progress",
        text: l.text,
        lineText: l.text,
        added: false,
        badge: "",
        badgeWords: null,
        press: pName,
        n: maybeBlock?.n ?? 0,
        toggle,
        inTextKey: null,
      };
    });

  const proposalBlock = listOf(job, "daily_record.proposal_lines");
  const proposal: RecordOfferedLine[] = proposalOf(job).flatMap((l) => {
    const field = TEXT_FIELDS.find((f) => f === l.key);
    return field && his(job, field)
      ? dashed(l.text).split("\n").filter((line) => !hasLine(currentText(job, field), line) && !endedAnew(currentText(job, field), line) && !struckOf(job).some((s) => s.lines.some((x) => x.field === field && dashed(x.text) === line))).map((text) => ({ field, text }))
      : [];
  }).map((l, i) => {
    const pName = `proposal:${l.field}:${i}`;
    const toggle = (): void => takeLine(job, l.field, l.text);
    presses[pName] = toggle;
    return {
      id: `${l.field}:${l.text}`,
      kind: "proposal",
      field: l.field,
      text: l.text,
      lineText: l.text,
      added: false,
      badge: "",
      badgeWords: null,
      press: pName,
      n: proposalBlock?.n ?? 0,
      toggle,
      inTextKey: null,
    };
  });

  // Unified `needs` list (empty, first day hw, unmarked, half line, assumed, rule)
  const needs: RecordNeed[] = [];
  if (stopped(job, "text_empty")) {
    const tw = wordsOf("text_empty");
    needs.push({ id: "empty", kind: "empty", blocking: true, text: pick(lang, tw), words: tw, about: "", presses: [] });
  }
  if (stopped(job, "first_day_has_no_homework_grade")) {
    const tw = wordsOf("first_day_has_no_homework_grade");
    const k = reg(makeKey(lang, "fix:clear_hw_grade", wordsOf("daily_record.remove_hw_grade"), () => {
      job.set({ previousHomeworkAssessment: "", ...mine(job, "previousHomeworkAssessment") });
      job.keep({ previousHomeworkAssessment: "" });
    }));
    needs.push({ id: "first_day_hw", kind: "first_day_hw", blocking: true, text: pick(lang, tw), words: tw, about: "", presses: [k] });
  }
  if (unmarkedOpen) {
    const tw = wordsOf("score_not_marked");
    const fixPresses: RecordKey[] = [];
    if (desk.faces.some((f) => f.kind === "marks")) {
      fixPresses.push(reg(makeKey(lang, "fix:mark_it", wordsOf("daily_record.mark_it"), () => void desk.openJob("marks", job.subject, { student: job.subject, day: job.day }))));
    }
    for (const l of unmarked) {
      const id = l.key ?? "", isCode = id === "code:dailyTestAssessment", field = TEXT_FIELDS.find((f) => id.startsWith(`${f}:`));
      const labelWords = joinedWords(wordsOf("daily_record.leave_out_line"), ": ", isCode ? joinedWords(wordsOf("daily_record.blank.dailyTestAssessment"), ", ", codeLabelWords("dailyTestAssessment", l.text)) : { en: l.text, ko: l.text });
      fixPresses.push(reg(makeKey(lang, `fix:take_line:${id}`, labelWords, () => {
        if (isCode) strike(job, id, [], { code: { field: "dailyTestAssessment", was: currentCode(job, "dailyTestAssessment") } });
        else strike(job, struckOf(job).some((s) => s.id === id) ? `${id}:${struckOf(job).length}` : id, [{ field: field!, lines: [l.text] }]);
      })));
    }
    needs.push({ id: "unmarked", kind: "unmarked", blocking: true, text: pick(lang, tw), words: tw, about: "", presses: fixPresses });
  }
  // Assumed decisions (point 9): "Leave it out" strikes the lines that name it; "Leave out of the record" touches no letter, for none names it
  for (const d of (listOf(job, "decisions")?.lines ?? []).filter((x) => x.mark === "warn" && x.key)) {
    if (notToldOf(job).includes(d.key!)) continue;
    const said = evidenceText(desk, d), saidWords = evidenceTextWords(d);
    const namedIn = TEXT_FIELDS.flatMap((field) => {
      const matches = linesNaming(currentText(job, field), d.text);
      return matches.length > 0 ? [{ field, matches }] : [];
    });
    const isNamed = namedIn.length > 0;
    const leaveLabel = joinedWords(wordsOf(isNamed ? "daily_record.leave_out_line" : "daily_record.save_without_it"), ": ", saidWords);
    const leaveKey = reg(makeKey(lang, `fix:leave_out:${d.key}`, leaveLabel, () =>
      strike(job, `decision:${d.key}`, namedIn.map(({ field, matches }) => ({ field, lines: matches })), { decision: { key: d.key!, text: d.text } })));
    const checkLabel = joinedWords(wordsOf("daily_record.check_it"), ": ", saidWords);
    const checkKey = reg(makeKey(lang, `fix:check_it:${d.key}`, checkLabel, () => {
      const object = listOf(job, "daily_record.plates")?.lines.find((x) => x.key === d.key)?.text || plateOf(job, d.key!);
      desk.show(null);
      if (!object || !toPlate(job, object)) desk.goPupil(job.subject);
    }));
    needs.push({ id: `assumed:${d.key}`, kind: "assumed", blocking: true, text: said, words: saidWords, about: d.text, presses: [leaveKey, checkKey] });
  }
  for (const r of ruleIssues) {
    needs.push({ id: `rule:${r.word}`, kind: "rule", blocking: true, text: r.label, words: r.words, about: "", presses: [] });
  }

  // First what one press settles: a strip that only asks him to write would hide those keys behind it on a phone.
  needs.sort((a, b) => Number(a.kind === "empty") - Number(b.kind === "empty"));

  const leftOut: RecordStruck[] = struckOf(job).flatMap((s) => (s.code
    ? [struckKey(s.id, pick(lang, joinedWords(wordsOf(s.code.field), ", ", codeLabelWords(s.code.field, s.code.was))))]
    : s.decision && s.lines.length === 0 ? [struckKey(s.id, s.decision.text)] : []));
  const absentIn = hasLine(currentText(job, "lessonMemo"), ABSENT_LINE);
  const outAbsent = (): boolean => {
    const now = currentText(job, "lessonMemo");
    if (!hasLine(now, ABSENT_LINE)) return false;
    const next = removeLinesAll(now, ABSENT_LINE);
    job.set({ ...textEdits(job, "lessonMemo", next), ...mine(job, "lessonMemo") }); job.keep({ lessonMemo: next });
    return true;
  };
  const absent: RecordOfferedLine | null = currentCode(job, "attendance") !== "N" ? null : {
    id: "absent", kind: "absent", field: "lessonMemo", text: ABSENT_LINE, lineText: ABSENT_LINE, added: absentIn, badge: "", badgeWords: null, press: "absent", n: idx("lessonMemo", 3), inTextKey: null,
    toggle: () => { if (absentIn) { forget(job, "absent"); outAbsent(); } else { takeLine(job, "lessonMemo", ABSENT_LINE); did(job, "absent", outAbsent); } },
  };
  if (absent) presses["absent"] = absent.toggle;
  const endings = endingsOf(job, presses);

  // Side: evidence, decisions, last record, compare, recipient
  const evidence: RecordEvidenceGroup[] = listsUnder(job, "daily_record.evidence.").map((e) => {
    const ew = joinedWords(wordsOf("daily_record.evidence"), ": ", wordsOf(e.word));
    return {
      word: e.word,
      label: pick(lang, ew),
      words: ew,
      n: e.n,
      items: e.lines.map((l) => {
        const object = [`section_state:${l.key}`, `attempt_item:${l.key}`].find((o) => findHeld(desk.pupils(), o) !== null) ?? null;
        const pName = object ? `evidence:${object}` : null;
        const go = object ? (): void => { desk.show(null); toPlate(job, object); } : null;
        if (pName && go) presses[pName] = go;
        return { key: l.key ?? l.text, text: l.text, mark: l.mark ?? "", plateObject: object, press: pName, go };
      }),
    };
  });
  const decBlock = listOf(job, "decisions");
  const decisions = decBlock ? {
    n: decBlock.n,
    label: pick(lang, wordsOf("decisions")),
    words: wordsOf("decisions"),
    items: decBlock.lines.map((l) => ({ key: l.key ?? l.text, text: evidenceText(desk, l), about: l.text, choice: wOfChoice(lang, l), mark: l.mark ?? "" })),
  } : null;
  const lastBlock = all.map((b, n) => ({ block: b, n })).find((x) => x.block.word.startsWith("daily_record.last_record"));
  const lastRecord = lastBlock && lastBlock.block.is === "text" ? {
    n: lastBlock.n,
    label: pick(lang, wordsOf(lastBlock.block.word)),
    words: wordsOf(lastBlock.block.word),
    text: lastBlock.block.text,
  } : null;
  const rowBlock = blockByWord(job, "row_on_lms");
  const rowOnLms = rowBlock && rowBlock.block.is === "compare" ? {
    n: rowBlock.n,
    label: pick(lang, wordsOf("row_on_lms")),
    words: wordsOf("row_on_lms"),
    his: readableWithLang(rowBlock.block.his, lang),
    there: readableWithLang(rowBlock.block.there, lang),
  } : null;
  void readable;
  const recBlock = blockByWord(job, "to_record");
  const recipient = recBlock ? { n: recBlock.n, label: pick(lang, wordsOf("to_record")), words: wordsOf("to_record") } : null;

  // Keys: save, editHomework, nextPupil
  const mainPress = job.shown?.view.presses[0];
  let saveKey: RecordKey | null = null;
  if (mainPress) {
    const off = job.off(mainPress);
    const faceOff = saveOffOf(job);
    const offWords = off ? (faceOff && faceOff.code === off ? wordsOf(off, faceOff.fill) : wordsOf(off)) : null;
    saveKey = reg(makeKey(lang, `does:${mainPress.word}`, wordsOf(mainPress.word, mainPress.fill), () => job.press(mainPress), off ? { code: off, words: offWords! } : undefined));
  }
  // Register stand keys too so `press(o, "stand:cancel")` etc. work from tests.
  for (const sk of s.keys) presses[`stand:${sk.id}`] = sk.go;

  const hasNextTime = desk.faces.some((f) => f.kind === "next_time");
  const editHomework = hasNextTime
    ? reg(makeKey(lang, "fix:edit_homework", wordsOf("daily_record.edit_homework"), () => void desk.openJob("next_time", job.subject, { student: job.subject, day: job.day })))
    : null;
  const { next: nextPupil, allSaved } = findNextPupil(job);
  const nextPupilKey = nextPupil ? reg(makeKey(lang, nextPupil.press, nextPupil.words, nextPupil.go)) : null;

  const emptyHw = job.shown && dashed(currentText(job, "homework")) === "";
  const emptyHwWords = wordsOf("daily_record.empty_homework");
  const noNumberWords = wordsOf("daily_record.waits_for_number");
  const unkeptWords = wordsOf("daily_record.not_saved_yet");
  const allSavedWords = wordsOf("daily_record.all_saved");
  const unknownTestWords = dailyUnknown && !codeItems.some((c) => c.field === "dailyTestAssessment" && c.remark) ? wordsOf("daily_record.unknown_test") : null;
  const clinicsWords = wordsOf("daily_record.pale_clinics");
  // The day of the record that the lines under way come from, where the draft tells it: ours or that of the LMS, whichever lesson is newer.
  const from = job.answer?.beside?.["carryover_day"], [, fromM, fromD] = (typeof from === "string" ? /^\d{4}-(\d{2})-(\d{2})$/.exec(from) : null) ?? [];
  const carryoverWords = fromM && fromD ? wordsOf("daily_record.pale_carryover_of", { day: `${Number(fromM)}/${Number(fromD)}` }) : wordsOf("daily_record.pale_carryover");
  const noticesWords = wordsOf("daily_record.pale_notices");
  const maybeWords = wordsOf("daily_record.maybe_told");
  const proposalWords = wordsOf("daily_record.proposal_lines");
  const addWords = wordsOf("daily_record.add_line");
  const codesWords = wordsOf("record_codes");

  return {
    language: lang,
    student: job.subject,
    day: job.day,
    noNumber: blockByWord(job, "daily_record.waits_for_number") !== null,
    noNumberText: pick(lang, noNumberWords),
    noNumberWords,
    unkept: job.unkept,
    unkeptText: pick(lang, unkeptWords),
    unkeptWords,
    stand: {
      is: s.is,
      says: s.says,
      confirmed: job.line?.state === "confirmed",
      cancelled,
      savedUnchanged,
    },
    fields,
    codes: {
      label: pick(lang, codesWords),
      words: codesWords,
      n: idx("record_codes", 0),
      items: codeItems,
      unknownTestWarning: unknownTestWords ? pick(lang, unknownTestWords) : null,
      unknownTestWords,
    },
    offered: {
      clinics,
      carryover,
      notices,
      maybe,
      proposal,
      clinicsLabel: pick(lang, clinicsWords),
      clinicsWords,
      carryoverLabel: pick(lang, carryoverWords),
      carryoverWords,
      noticesLabel: pick(lang, noticesWords),
      noticesWords,
      maybeLabel: pick(lang, maybeWords),
      maybeWords,
      proposalLabel: pick(lang, proposalWords),
      proposalWords,
      addLabel: pick(lang, addWords),
      addWords,
      clinicsN: paleClinicsBlock?.n ?? 0,
      carryoverN: paleCarryoverBlock?.n ?? 0,
      noticesN: paleNoticesBlock?.n ?? 0,
      maybeN: maybeBlock?.n ?? 0,
      proposalN: proposalBlock?.n ?? 0,
      takeAllNoticesKey,
    },
    needs,
    absent,
    leftOut,
    endings,
    onWay: onWayOf(job),
    evidence,
    decisions,
    lastRecord,
    rowOnLms,
    recipient,
    ruleIssues,
    saveNote: emptyHw ? { text: pick(lang, emptyHwWords), words: emptyHwWords } : null,
    keys: { save: saveKey, editHomework, nextPupil: nextPupilKey },
    nextPupil,
    allSaved,
    allSavedText: pick(lang, allSavedWords),
    allSavedWords,
    roomLeftLabel: w("room_left"),
    tooLongLabel: w("text_too_long"),
    presses,
  };
}

/** Runs a press by its `data-press` name on `job` without needing a DOM. */
export function press(job: OpenJob, name: string): boolean {
  const m = model(job);
  const fn = m.presses[name];
  if (!fn) return false;
  fn();
  return true;
}

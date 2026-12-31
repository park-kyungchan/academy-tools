/**
 * The old sentences that may speak of finished work, and what each of them could mean. This is a list for him to choose from and nothing
 * more: no code reads a sentence as a fact ("미완료", not done, holds the word for done). So a name only narrows where it is certain, and
 * points and numbers of a sentence rule nothing out. What closes something is his answer alone (`questions.ts`). Pure.
 */
import { plain, type Edition } from "../contract/store/books.ts";
import type { Place } from "../contract/store/from-results.ts";
import { chapterIn, mentions, unitsIn } from "./books.ts";
import { digest, HIS, type NotThere } from "./questions.ts";
import type { Answer, LmsRecord, OldObject, PaperFile, Result } from "./sources.ts";

/** `day`: absent when nobody knows it. `final`: the points he gave himself. */
export interface Test { r: Result; label: string; kind: string; place: Place | null; answers: Answer[]; day: string | undefined; final: number | null }
/** Numbers that the LMS calls wrong and whose answers are not there. */
const unread = ({ r, answers }: Pick<Test, "r" | "answers">): number => (r.wrongNumbers ?? []).filter((n) => !answers.some((a) => a.number === n)).length;
/** Whether the points say that no answer is missing: those of the answers that were read make 100, and those of the right ones the score. */
function pointsMeet({ r, answers }: Pick<Test, "r" | "answers">): boolean {
  const sum = (xs: readonly Answer[]): number => xs.reduce((n, a) => n + (a.points ?? Number.NaN), 0);
  return r.score !== null && Math.abs(sum(answers) - 100) < 1 && Math.abs(sum(answers.filter((a) => a.right)) - r.score) < 1;
}
/**
 * Whether each answer of the test is there: as many as the LMS counts items. Without that count only the points can say it; else some may be
 * missing, the test stays ungraded, and the next reading completes it.
 */
export const isWhole = (x: Pick<Test, "r" | "answers">): boolean => x.answers.length > 0 && unread(x) === 0 && (x.r.items !== null ? x.answers.length >= x.r.items : pointsMeet(x));
/** How many items it has: as the LMS says, else as many as are known, which is how the runner counts; null when nobody knows. */
export const itemsIn = (x: Pick<Test, "r" | "answers">): number | null => x.r.items ?? (x.answers.length ? x.answers.length + unread(x) : null);
/** Whether the test can stand in the new store: with any answer read it always can. */
export const canStand = (x: Pick<Test, "r" | "answers">): boolean => itemsIn(x) !== null && wrongIn(x) !== null;
/** How many were wrong, and never more than there are items, or the engine would refuse the test; null when nobody knows. Where only some of the answers are there, what the LMS counted says how many more there are. */
export function wrongIn(x: Pick<Test, "r" | "answers">): number | null {
  const { r, answers } = x, counted = r.correct !== null && r.items !== null ? r.items - r.correct : r.wrongNumbers?.length ? r.wrongNumbers.length : null, here = answers.filter((a) => !a.right).length;
  return isWhole(x) ? here : answers.length ? Math.max(here, Math.min(itemsIn(x)!, Math.max(counted ?? 0, here + unread(x)))) : counted ?? (r.score === 100 ? 0 : null);
}

/**
 * One line of a record, of its memo or of a note. `place` stays the same as long as the line stands where it stood; `text` is the digest of
 * its words, and `source` the old key of the record or note. `confirmed`: the words themselves are his, which a note of a session need not be.
 */
export interface Sentence { place: string; source: string; day: string; of: "record" | "memo" | "note"; words: string; text: string; readAt: string; confirmed: boolean }
export function sentencesOf(word: string, records: readonly LmsRecord[], notes: readonly OldObject[]): Sentence[] {
  const lines = (all: string, of: Omit<Sentence, "place" | "words" | "text">): Sentence[] => all.split("\n").flatMap((x, i) => { const words = x.trim(); return words ? [{ ...of, place: `${of.source}|${of.of}|${i + 1}`, words, text: digest(words) }] : []; });
  return [...records.flatMap((r) => (["record", "memo"] as const).flatMap((of) => lines(of === "record" ? r.progress : r.memo, { source: `${word}|${r.day}`, of, day: r.day, readAt: r.readAt, confirmed: true }))),
    ...notes.flatMap((o) => { const day = String(o.props["lesson_date"]); return lines(String(o.props["text"] ?? ""), { source: o.key, of: "note", day, readAt: `${day}T00:00:00Z`, confirmed: o.props["provenance"] === HIS }); })];
}
/** Why a line is not looked at any further, for the count; null when it may speak of something finished. Its work stays open. */
export const whyQuiet = (s: Sentence): string | null => (!/완료|마무리|마쳤|마침|끝|해결|다\s?(했|함|풀|풂|품|맞)/.test(s.words) ? "it holds no word for finished"
  : s.of === "record" && !/오답|유사|클리닉/.test(s.words) ? "it speaks of finished work, but neither of wrong answers nor of a clinic" : null);

interface Kind { word: RegExp; kinds: readonly string[]; /** Of a whole chapter, or of no unit at all. */ of: "unit" | "chapter" | "none" }
const KINDS: readonly Kind[] = [
  { word: /Daily\s?Test|\bDT\b/i, kinds: ["daily_test"], of: "unit" }, { word: /대단원\s?총괄(\s?평가)?|단원\s?평가/, kinds: ["book_unit_test", "lms_unit_test"], of: "chapter" },
  { word: /학력인증평가/, kinds: ["certification"], of: "none" }, { word: /워크북/, kinds: ["workbook_test"], of: "none" },
  { word: /필수예제|유형다지기|실력쌓기|실력다지기|실력올리기|만점도전|기본문제|개념예제/g, kinds: ["section"], of: "unit" },
];
interface Unit { key: string; edition: string; chapter: string; code: string; title: string }
export interface Named {
  /** `paper`: absent when nobody knows whose code it is. */ codes: { code: string; paper: string | undefined }[];
  units: Unit[]; chapters: Unit[]; kinds: string[]; words: { word: string; kinds: readonly string[]; of: Kind["of"] }[]; tests: boolean; clinics: boolean;
  /** What it calls its clinics, and how many sheets. */ sheets: { word: string; n: number };
}
export function namedIn(s: Sentence, own: readonly Edition[], paperOfCode: ReadonlyMap<string, string>): Named {
  // Older records put each part of a name in brackets of its own.
  const said = s.words.replace(/\[([^\]]*)\]/g, "$1 ").replace(/  +/g, " "), books = mentions(said, own), his = [...new Set(books.flatMap((m) => m.editions))], among = his.length ? his : own;
  const text = books.reduceRight((t, m) => t.slice(0, m.at) + " ".repeat(m.end - m.at) + t.slice(m.end), said);
  const words = KINDS.flatMap(({ word, kinds, of }) => [...new Set([...said.matchAll(new RegExp(word, word.flags.includes("g") ? word.flags : `${word.flags}g`))].map((m) => m[0]))].map((w) => ({ word: w, kinds, of })));
  const unit = (e: Edition) => (u: Edition["units"][number]): Unit => ({ key: u.key, edition: e.code, chapter: u.chapter, code: u.code, title: u.title });
  const sheets = [...said.matchAll(/[가-힣]*(?:유사|클리닉)[가-힣]*(?:\s?(\d+)\s?(?:장|세트))?/g)].map((m) => ({ word: m[0], n: Number(m[1] ?? 1) })).sort((a, b) => b.n - a.n)[0];
  return {
    codes: [...text.matchAll(/#\s?([0-9A-Z]{5})(?![0-9A-Z])/g)].map((m) => ({ code: m[1]!, paper: paperOfCode.get(m[1]!) })),
    units: among.flatMap((e) => unitsIn(text, e, true).map(unit(e))), chapters: among.flatMap((e) => chapterIn(text, e).map(unit(e))),
    kinds: [...new Set(words.flatMap((w) => w.kinds))], words, tests: s.of !== "record" || /오답/.test(said), clinics: sheets !== undefined, sheets: sheets ?? { word: "", n: 0 },
  };
}
/** Of that day or before; one whose day nobody knows may have been. */
const before = (day: string | null | undefined, s: Sentence): boolean => !day || day <= s.day;
/** The title of a test without a place names this unit or chapter, by its number or by its words. */
const entitled = (label: string, u: Unit): boolean => new RegExp(`(?<!\\d)${u.code}(?!\\d)`).test(label) || label.includes(u.title);
export function couldBeTest(s: Sentence, n: Named, x: Test): boolean {
  if (!n.tests || !before(x.day, s)) return false;
  if (x.r.paper !== "" && n.codes.some((c) => c.paper === x.r.paper)) return true;
  if (x.kind === "certification") return n.kinds.includes(x.kind);
  const unit = x.place?.unit;
  // Where the sentence names no kind, every test of the chapter may be meant.
  if (unit) return n.units.some((u) => u.key === unit.key || u.key === unit.parent || (u.edition === x.place!.edition && u.chapter === unit.chapter && /_unit_test$/.test(x.kind) && n.kinds.includes(x.kind)))
    || (n.chapters.some((c) => c.edition === x.place!.edition && c.chapter === unit.chapter) && (!n.kinds.length || /_unit_test$/.test(x.kind) || n.kinds.includes(x.kind)));
  // One without a place is not known to be another one, unless its title names another unit.
  if (!n.units.length && !n.chapters.length || (n.kinds.length && !n.kinds.includes(x.kind))) return false;
  return !/\d-\d/.test(x.label) || [...n.units, ...n.chapters].some((u) => entitled(x.label, u));
}
/** `unit`: the one unit that all tests behind the clinic share; absent when that is not known. */
export const couldBeClinic = (s: Sentence, n: Named, p: PaperFile, unit: string | undefined): boolean => n.clinics && before(p.day, s)
  && ((p.paperNo !== "" && n.codes.some((c) => c.paper === p.paperNo)) || !n.units.length || unit === undefined || n.units.some((u) => u.key === unit));

/** What is known of a test or clinic that could be meant: he can still choose it, his answer closed it, or there is nothing to close. */
export interface Known<T> { it: T; stands: "candidate" | "already closed" | "nothing open" | "not in the cache" | "not known to be out" }
/**
 * What the sentence names and no candidate answers for, each with why, so that he sees why a test is missing. It closes nothing and rules
 * nothing out. `tests` and `sheets`: those that could be meant. `all`: every test of the pupil.
 */
export function notThere(s: Sentence, n: Named, all: readonly Test[], tests: readonly Known<Test>[], sheets: readonly Known<PaperFile>[]): NotThere[] {
  const out: NotThere[] = [], add = (what: string, why: NotThere["why"], day = ""): void => { if (!out.some((x) => x.what === what && x.day === day)) out.push({ what, day, why }); };
  for (const { it, stands } of tests) if (stands !== "candidate") add(it.label, stands, it.day);
  for (const { it, stands } of sheets) if (stands !== "candidate") add(it.title, stands, it.day);
  const then = all.filter((x) => before(x.day, s));
  for (const c of n.codes) if (c.paper === undefined || !(then.some((x) => x.r.paper === c.paper) || sheets.some((x) => x.it.paperNo === c.paper))) add(`#${c.code}`, "not in the cache");
  if (n.tests) {
    const fits = (x: Test, w: Named["words"][number] | null): boolean => w === null || (w.kinds.includes(x.kind) && (x.kind !== "section" || plain(x.label).includes(plain(w.word))));
    const of = (x: Test, u: Unit, chapter: boolean): boolean => { const at = x.place?.unit; return at ? x.place!.edition === u.edition && (chapter ? at.chapter === u.chapter : at.key === u.key) : x.kind !== "certification" && entitled(x.label, u); };
    // One number can be a unit in two of his books: only when none of them has a test, it is missing.
    for (const [units, level] of [[n.units, "unit"], [n.chapters, "chapter"]] as const) for (const alike of Map.groupBy(units, (u) => u.code).values()) {
      // The closing test is asked of the chapter, where the sentence names one.
      const words = n.words.filter((w) => w.of === "unit" || (w.of === "chapter" && (level === "chapter" || !n.chapters.length)));
      for (const w of words.length ? words : [null]) if (!alike.some((u) => then.some((x) => fits(x, w) && of(x, u, level === "chapter" || w?.of === "chapter")))) add(`${alike[0]!.code} ${alike[0]!.title}${w ? ` ${w.word}` : ""}`, "no test of this unit");
    }
    for (const w of n.words) if ((w.of === "none" || !(n.units.length || n.chapters.length || n.codes.length)) && !then.some((x) => fits(x, w))) add(w.word, "not in the cache");
  }
  if (n.clinics && sheets.length < n.sheets.n) add(n.sheets.word, "not in the cache");
  return out;
}
